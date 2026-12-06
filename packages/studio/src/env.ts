import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export interface StudioEnvironment {
  ffmpegPath: string | null;
  ytDlpPath: string | null;
  localWhisper: {
    available: boolean;
    runner: 'mlx_whisper' | 'uvx-mlx-whisper' | 'whisper-cli' | 'whisper' | null;
    binaryPath: string | null;
    note: string;
  };
  localVoiceClone: {
    available: boolean;
    runner: 'uvx-mlx-audio' | null;
    binaryPath: string | null;
    note: string;
  };
  icloud: {
    available: boolean;
    dir: string | null;
  };
  gdrive: {
    available: boolean;
    method: 'gdrive-cli' | 'desktop-folder' | 'rclone' | null;
    detail: string;
    binaryOrDir: string | null;
  };
  colabCli: {
    available: boolean;
    binaryPath: string | null;
    rcloneDriveReady: boolean;
    note: string;
  };
  lanUrls: string[];
  chipInfo: string;
}

function findExecutable(names: string[], extraPaths: string[] = []): string | null {
  for (const p of extraPaths) {
    if (p && fs.existsSync(p)) {
      try {
        fs.accessSync(p, fs.constants.X_OK);
        return p;
      } catch {
        // continue
      }
    }
  }
  for (const name of names) {
    try {
      const resolved = execFileSync('which', [name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      if (resolved) return resolved;
    } catch {
      // not found
    }
  }
  return null;
}

export function resolveFfmpegPath(): string | null {
  const sys = findExecutable(['ffmpeg'], ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg']);
  if (sys) return sys;
  try {
    const staticPath = require('ffmpeg-static') as string | null;
    if (staticPath && fs.existsSync(staticPath)) return staticPath;
  } catch {
    // ignore
  }
  return null;
}

export function resolveYtDlpPath(): string | null {
  const home = os.homedir();
  return findExecutable(['yt-dlp'], [
    path.join(home, '.local/bin/yt-dlp'),
    '/opt/homebrew/bin/yt-dlp',
    '/usr/local/bin/yt-dlp',
  ]);
}

function detectLocalWhisper(): StudioEnvironment['localWhisper'] {
  const home = os.homedir();
  const isAppleSilicon = process.platform === 'darwin' && process.arch === 'arm64';

  const mlxDirect = findExecutable(['mlx_whisper'], [path.join(home, '.local/bin/mlx_whisper')]);
  if (mlxDirect) {
    return {
      available: true,
      runner: 'mlx_whisper',
      binaryPath: mlxDirect,
      note: 'Apple Silicon GPU (mlx_whisper)',
    };
  }

  const uvxBin = findExecutable(['uvx'], [path.join(home, '.local/bin/uvx')]);
  if (isAppleSilicon && uvxBin) {
    return {
      available: true,
      runner: 'uvx-mlx-whisper',
      binaryPath: uvxBin,
      note: 'Apple Silicon GPU via uvx (mlx-whisper · auto-installs on first run)',
    };
  }

  const whisperCpp = findExecutable(['whisper-cli', 'whisper-cpp'], [
    '/opt/homebrew/bin/whisper-cli',
    path.join(home, '.local/bin/whisper-cli'),
  ]);
  if (whisperCpp) {
    return {
      available: true,
      runner: 'whisper-cli',
      binaryPath: whisperCpp,
      note: 'whisper.cpp CLI',
    };
  }

  const pyWhisper = findExecutable(['whisper'], [path.join(home, '.local/bin/whisper')]);
  if (pyWhisper) {
    return {
      available: true,
      runner: 'whisper',
      binaryPath: pyWhisper,
      note: 'OpenAI Whisper Python CLI',
    };
  }

  return {
    available: false,
    runner: null,
    binaryPath: null,
    note: 'Install uv (recommended on Mac) or openai-whisper to enable local free ASR',
  };
}

function detectLocalVoiceClone(): StudioEnvironment['localVoiceClone'] {
  const home = os.homedir();
  const isAppleSilicon = process.platform === 'darwin' && process.arch === 'arm64';
  const uvxBin = findExecutable(['uvx'], [path.join(home, '.local/bin/uvx')]);
  if (isAppleSilicon && uvxBin) {
    return {
      available: true,
      runner: 'uvx-mlx-audio',
      binaryPath: uvxBin,
      note: 'Apple Silicon GPU via uvx (mlx-audio · Qwen3-TTS free unlimited cloning)',
    };
  }
  return {
    available: false,
    runner: null,
    binaryPath: null,
    note: 'Requires Apple Silicon Mac + uv (uvx) for local MLX voice cloning',
  };
}

function detectIcloud(): StudioEnvironment['icloud'] {
  const home = os.homedir();
  const root = path.join(home, 'Library/Mobile Documents/com~apple~CloudDocs');
  if (fs.existsSync(root)) {
    return {
      available: true,
      dir: path.join(root, 'EarSub'),
    };
  }
  return { available: false, dir: null };
}

function detectGdrive(): StudioEnvironment['gdrive'] {
  // 1. Check gdrive CLI on PATH (including Antigravity connected gdrive CLI)
  const gdriveCli = findExecutable(['gdrive']);
  if (gdriveCli) {
    return {
      available: true,
      method: 'gdrive-cli',
      detail: 'Google Drive CLI (auto-upload to EarSub/)',
      binaryOrDir: gdriveCli,
    };
  }

  // 2. Check Google Drive for Desktop CloudStorage folder on macOS
  const cloudStorage = path.join(os.homedir(), 'Library/CloudStorage');
  if (fs.existsSync(cloudStorage)) {
    try {
      const dirs = fs.readdirSync(cloudStorage);
      const gd = dirs.find((d) => d.startsWith('GoogleDrive-'));
      if (gd) {
        const myDrive = path.join(cloudStorage, gd, 'My Drive');
        if (fs.existsSync(myDrive)) {
          return {
            available: true,
            method: 'desktop-folder',
            detail: `Google Drive Desktop (${gd})`,
            binaryOrDir: path.join(myDrive, 'EarSub'),
          };
        }
      }
    } catch {
      // ignore
    }
  }

  // 3. Check rclone
  const rcloneCli = findExecutable(['rclone'], [
    path.join(os.homedir(), '.local/bin/rclone'),
    '/opt/homebrew/bin/rclone',
    '/usr/local/bin/rclone',
  ]);
  if (rcloneCli) {
    return {
      available: true,
      method: 'rclone',
      detail: 'rclone (remote: gdrive:EarSub)',
      binaryOrDir: rcloneCli,
    };
  }

  return {
    available: false,
    method: null,
    detail: 'Install Google Drive Desktop or gdrive CLI to enable sync',
    binaryOrDir: null,
  };
}

function detectColabCli(): StudioEnvironment['colabCli'] {
  const home = os.homedir();
  const colabBin = findExecutable(['colab'], [
    path.join(home, '.local/bin/colab'),
    '/opt/homebrew/bin/colab',
    '/usr/local/bin/colab',
  ]);
  const rcloneConf = path.join(home, '.config/rclone/rclone.conf');
  let rcloneDriveReady = false;
  try {
    if (fs.existsSync(rcloneConf)) {
      const content = fs.readFileSync(rcloneConf, 'utf8');
      rcloneDriveReady = content.includes('[gdrive]');
    }
  } catch {
    rcloneDriveReady = false;
  }

  if (colabBin) {
    return {
      available: true,
      binaryPath: colabBin,
      rcloneDriveReady,
      note: rcloneDriveReady
        ? 'Google Colab CLI + rclone 3秒机房直传 Google Drive 已就绪'
        : 'Google Colab CLI 已就绪（未配置 rclone，将自动使用纯音频极速回传）',
    };
  }

  return {
    available: false,
    binaryPath: null,
    rcloneDriveReady,
    note: '未安装 google-colab-cli（运行 uv tool install google-colab-cli && colab auth 即可开启云端一键执行）',
  };
}

export function getLanUrls(port: number): string[] {
  const urls: string[] = [];
  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family === 'IPv4' && !info.internal) {
        urls.push(`http://${info.address}:${port}`);
      }
    }
  }
  return urls;
}

export function detectEnvironment(port: number): StudioEnvironment {
  let chipInfo = `${process.platform} ${process.arch}`;
  if (process.platform === 'darwin') {
    try {
      chipInfo = execFileSync('sysctl', ['-n', 'machdep.cpu.brand_string'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch {
      // keep default
    }
  }

  return {
    ffmpegPath: resolveFfmpegPath(),
    ytDlpPath: resolveYtDlpPath(),
    localWhisper: detectLocalWhisper(),
    localVoiceClone: detectLocalVoiceClone(),
    icloud: detectIcloud(),
    gdrive: detectGdrive(),
    colabCli: detectColabCli(),
    lanUrls: getLanUrls(port),
    chipInfo,
  };
}
