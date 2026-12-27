import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { bytesToBase64, synthesizeWithEdgeTts } from '@earsub/core';
import { detectEnvironment } from './env.js';
import { StudioManager, type CreateJobInput, type QuickTranscribeInput } from './pipeline.js';
import { renderStudioHtml } from './webUi.js';

const PORT = Number(process.env.EARSUB_STUDIO_PORT || 3456);
const HOST = process.env.EARSUB_STUDIO_HOST || '0.0.0.0';

const env = detectEnvironment(PORT);
const manager = new StudioManager(env);

function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

function readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 5_000_000) {
        reject(new Error('Request body too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? (JSON.parse(raw) as T) : ({} as T));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function serveMediaWithRange(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  filePath: string,
): void {
  if (!fs.existsSync(filePath)) {
    res.statusCode = 404;
    res.end('File not found');
    return;
  }

  const stat = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const contentType =
    ext === '.mp4'
      ? 'video/mp4'
      : ext === '.mp3'
        ? 'audio/mpeg'
        : ext === '.srt'
          ? 'text/plain; charset=utf-8'
          : 'application/octet-stream';

  const range = req.headers.range;
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);

  if (range) {
    const match = range.match(/bytes=(\d*)-(\d*)/);
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(stat.size - 1, Number(match[2])) : stat.size - 1;
      if (start <= end && start < stat.size) {
        res.statusCode = 206;
        res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
        res.setHeader('Content-Length', String(end - start + 1));
        fs.createReadStream(filePath, { start, end }).pipe(res);
        return;
      }
    }
  }

  res.statusCode = 200;
  res.setHeader('Content-Length', String(stat.size));
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  // Allow Chrome Extension and local browser access cleanly
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  const urlObj = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  const pathname = urlObj.pathname;

  try {
    if (req.method === 'GET' && pathname === '/') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(renderStudioHtml(env, PORT));
      return;
    }

    if (req.method === 'GET' && pathname === '/api/status') {
      sendJson(res, 200, {
        ok: true,
        env,
        settings: manager.getSettings(),
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/jobs') {
      sendJson(res, 200, manager.listJobs());
      return;
    }

    if (req.method === 'POST' && pathname === '/api/tts/edge') {
      const body = await readJsonBody<{ text?: string; voice?: string }>(req);
      const text = String(body.text || '').trim();
      const voice = String(body.voice || 'zh-CN-XiaoxiaoNeural').trim() || 'zh-CN-XiaoxiaoNeural';
      if (!text) {
        sendJson(res, 400, { ok: false, error: 'Missing text for Edge TTS.' });
        return;
      }
      const audio = await synthesizeWithEdgeTts({ text, voice });
      sendJson(res, 200, {
        ok: true,
        audioBase64: bytesToBase64(audio.audioBytes),
        mimeType: audio.mimeType,
        provider: audio.provider,
        voice,
        latencyMs: audio.latencyMs,
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/transcribe') {
      const body = await readJsonBody<QuickTranscribeInput>(req);
      const result = await manager.quickTranscribeUrl(body);
      sendJson(res, 200, { ok: true, ...result });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/jobs') {
      const body = await readJsonBody<CreateJobInput>(req);
      const job = manager.createAndRunJob(body);
      sendJson(res, 201, { ok: true, job, studioUrl: `http://127.0.0.1:${PORT}` });
      return;
    }

    if (req.method === 'POST' && pathname.startsWith('/api/jobs/') && pathname.endsWith('/cancel')) {
      const id = decodeURIComponent(pathname.slice('/api/jobs/'.length, -'/cancel'.length));
      const job = manager.cancelJob(id);
      sendJson(res, 200, { ok: true, job });
      return;
    }

    if (req.method === 'POST' && pathname.startsWith('/api/jobs/') && (pathname.endsWith('/resume') || pathname.endsWith('/retry'))) {
      const suffix = pathname.endsWith('/resume') ? '/resume' : '/retry';
      const id = decodeURIComponent(pathname.slice('/api/jobs/'.length, -suffix.length));
      const body = await readJsonBody<{
        ttsMode?: 'free' | 'volcengine' | 'openai' | 'gemini';
        cloneOriginalVoice?: boolean;
        cloneProvider?: 'local-mlx' | 'volcengine';
      }>(req).catch(() => ({}));
      const job = manager.resumeJob(id, body);
      sendJson(res, 200, { ok: true, job });
      return;
    }

    if (req.method === 'DELETE' && pathname.startsWith('/api/jobs/')) {
      const id = decodeURIComponent(pathname.slice('/api/jobs/'.length));
      const deleted = manager.deleteJob(id);
      sendJson(res, deleted ? 200 : 404, { ok: deleted });
      return;
    }

    if (req.method === 'POST' && pathname.startsWith('/api/jobs/') && pathname.endsWith('/sync')) {
      const id = decodeURIComponent(pathname.slice('/api/jobs/'.length, -'/sync'.length));
      const job = await manager.resyncJobToClouds(id);
      sendJson(res, 200, { ok: true, job });
      return;
    }

    if (req.method === 'GET' && pathname.startsWith('/api/files/')) {
      const rest = pathname.slice('/api/files/'.length);
      const slash = rest.indexOf('/');
      if (slash === -1) {
        res.statusCode = 400;
        res.end('Bad file path');
        return;
      }
      const jobId = decodeURIComponent(rest.slice(0, slash));
      const fileName = path.basename(decodeURIComponent(rest.slice(slash + 1)));
      const job = manager.getJob(jobId);
      if (!job) {
        res.statusCode = 404;
        res.end('Job not found');
        return;
      }
      const targetPath = path.join(job.outputDir, fileName);
      // On-the-fly SRT -> WebVTT conversion so HTML5 <video><track> works in Chrome & iPad Safari!
      if (urlObj.searchParams.get('format') === 'vtt' && fileName.toLowerCase().endsWith('.srt')) {
        if (!fs.existsSync(targetPath)) {
          res.statusCode = 404;
          res.end('Subtitle file not found');
          return;
        }
        const srtText = fs.readFileSync(targetPath, 'utf8').replace(/\r\n/g, '\n');
        const vttText =
          'WEBVTT\n\n' +
          srtText.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
        res.end(vttText);
        return;
      }
      serveMediaWithRange(req, res, targetPath);
      return;
    }

    res.statusCode = 404;
    res.end('Not found');
  } catch (err) {
    sendJson(res, 400, {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`\n🎧 EarSub Studio is running!`);
  console.log(`   Local (Mac):  http://127.0.0.1:${PORT}`);
  for (const lan of env.lanUrls) {
    console.log(`   iPad (Wi-Fi): ${lan}`);
  }
  console.log(`   yt-dlp:       ${env.ytDlpPath ?? 'MISSING'}`);
  console.log(`   ffmpeg:       ${env.ffmpegPath ?? 'MISSING'}`);
  console.log(`   Local ASR:    ${env.localWhisper.note}`);
  console.log(`   Local Clone:  ${env.localVoiceClone.note}`);
  console.log(`   iCloud Drive: ${env.icloud.available ? env.icloud.dir : 'Not detected'}`);
  console.log(`   Google Drive: ${env.gdrive.available ? env.gdrive.detail : 'Not detected'}`);
  console.log(`   Colab Cloud:  ${env.colabCli.note}\n`);
});
