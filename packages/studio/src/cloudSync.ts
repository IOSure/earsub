import fs from 'node:fs';
import path from 'node:path';
import type { StudioEnvironment } from './env.js';
import { runCommandAsync } from './audioMixer.js';

export interface CloudSyncResult {
  icloudPaths: string[];
  gdriveFolderUrl?: string;
  gdriveFiles: Array<{ name: string; id?: string; url?: string; localPath?: string }>;
  warnings: string[];
}

export async function syncOutputsToClouds(options: {
  files: string[];
  syncIcloud: boolean;
  syncGdrive: boolean;
  env: StudioEnvironment;
  onLog?: (line: string) => void;
}): Promise<CloudSyncResult> {
  const { files, syncIcloud, syncGdrive, env, onLog } = options;
  const result: CloudSyncResult = {
    icloudPaths: [],
    gdriveFiles: [],
    warnings: [],
  };

  // 1. iCloud Drive Sync (Native macOS -> iPad Files app)
  if (syncIcloud) {
    if (env.icloud.available && env.icloud.dir) {
      fs.mkdirSync(env.icloud.dir, { recursive: true });
      for (const src of files) {
        const dest = path.join(env.icloud.dir, path.basename(src));
        fs.copyFileSync(src, dest);
        result.icloudPaths.push(dest);
      }
      onLog?.(`Synced ${files.length} file(s) to iCloud Drive: ${env.icloud.dir}`);
    } else {
      result.warnings.push('iCloud Drive folder not detected on this machine.');
    }
  }

  // 2. Google Drive Sync (gdrive CLI / Google Drive Desktop / rclone)
  if (syncGdrive) {
    if (!env.gdrive.available || !env.gdrive.method || !env.gdrive.binaryOrDir) {
      result.warnings.push(
        'Google Drive sync not detected (connect gdrive CLI or install Google Drive Desktop).',
      );
      return result;
    }

    if (env.gdrive.method === 'desktop-folder') {
      fs.mkdirSync(env.gdrive.binaryOrDir, { recursive: true });
      for (const src of files) {
        const dest = path.join(env.gdrive.binaryOrDir, path.basename(src));
        fs.copyFileSync(src, dest);
        result.gdriveFiles.push({ name: path.basename(src), localPath: dest });
      }
      onLog?.(`Copied ${files.length} file(s) to Google Drive Desktop: ${env.gdrive.binaryOrDir}`);
    } else if (env.gdrive.method === 'gdrive-cli') {
      try {
        const folderId = await ensureGdriveFolder(env.gdrive.binaryOrDir, 'EarSub');
        result.gdriveFolderUrl = `https://drive.google.com/drive/folders/${folderId}`;
        onLog?.(`Uploading to Google Drive folder EarSub (${folderId})...`);

        for (const src of files) {
          const { stdout } = await runCommandAsync(env.gdrive.binaryOrDir, [
            'mutate',
            'upload',
            src,
            '--parent',
            folderId,
            '--json',
          ]);
          const parsed = tryExtractJson(stdout) as { id?: string; webViewLink?: string } | null;
          const fileId = parsed?.id || extractIdFromText(stdout);
          result.gdriveFiles.push({
            name: path.basename(src),
            id: fileId,
            url: parsed?.webViewLink || (fileId ? `https://drive.google.com/file/d/${fileId}/view` : undefined),
          });
        }
        onLog?.(`Uploaded ${files.length} file(s) to Google Drive.`);
      } catch (err) {
        result.warnings.push(
          `Google Drive CLI upload failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    } else if (env.gdrive.method === 'rclone') {
      try {
        for (const src of files) {
          await runCommandAsync(env.gdrive.binaryOrDir, ['copy', src, 'gdrive:EarSub']);
          result.gdriveFiles.push({ name: path.basename(src) });
        }
        onLog?.(`Uploaded ${files.length} file(s) via rclone to gdrive:EarSub.`);
      } catch (err) {
        result.warnings.push(
          `rclone Google Drive upload failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  return result;
}

function tryExtractJson(raw: string): unknown {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const match = trimmed.match(/[\[{][\s\S]*[\]}]/);
    if (match) {
      try {
        return JSON.parse(match[0]);
      } catch {
        return null;
      }
    }
    return null;
  }
}

function extractIdFromText(raw: string): string | undefined {
  const m = raw.match(/(?:\(ID:\s*|ID:\s*)([A-Za-z0-9_-]{10,})/i);
  return m?.[1];
}

async function ensureGdriveFolder(gdriveBin: string, folderName: string): Promise<string> {
  const { stdout } = await runCommandAsync(gdriveBin, [
    'readonly',
    'search',
    '--name-exact',
    folderName,
    '--type',
    'folder',
    '--json',
  ]);

  const parsed = tryExtractJson(stdout) as
    | Array<{ id?: string; name?: string }>
    | { files?: Array<{ id?: string; name?: string }> }
    | null;

  const list = Array.isArray(parsed) ? parsed : parsed?.files ?? [];
  const existing = list.find((f) => f.id);
  if (existing?.id) return existing.id;

  const fallbackSearchId = extractIdFromText(stdout);
  if (fallbackSearchId) return fallbackSearchId;

  const created = await runCommandAsync(gdriveBin, ['mutate', 'mkdir', folderName, '--json']);
  const createdJson = tryExtractJson(created.stdout) as { id?: string } | null;
  const createdId = createdJson?.id || extractIdFromText(created.stdout);
  if (!createdId) {
    throw new Error(`Could not determine created Google Drive folder ID from output: ${created.stdout}`);
  }
  return createdId;
}
