import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { MergedSegment } from '@earsub/core';

export const MIX_SAMPLE_RATE = 24000;

export function runCommandAsync(
  cmd: string,
  args: string[],
  options?: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    onLog?: (line: string) => void;
    signal?: AbortSignal;
  },
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: options?.cwd,
      env: options?.env ?? process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let aborted = false;
    const onAbort = () => {
      aborted = true;
      try {
        child.kill('SIGTERM');
        setTimeout(() => {
          if (!child.killed) child.kill('SIGKILL');
        }, 1500);
      } catch {
        // ignore
      }
    };
    if (options?.signal) {
      if (options.signal.aborted) {
        onAbort();
      } else {
        options.signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stdout += text;
      if (options?.onLog) {
        for (const line of text.split(/\r?\n/)) {
          if (line.trim()) options.onLog(line.trim());
        }
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stderr += text;
      if (options?.onLog) {
        for (const line of text.split(/\r?\n/)) {
          if (line.trim()) options.onLog(line.trim());
        }
      }
    });

    child.on('error', (err) => {
      options?.signal?.removeEventListener('abort', onAbort);
      reject(err);
    });
    child.on('close', (code) => {
      options?.signal?.removeEventListener('abort', onAbort);
      if (aborted) {
        reject(new Error('JOB_CANCELLED'));
        return;
      }
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(
          new Error(
            `${path.basename(cmd)} exited with code ${code}: ${(stderr || stdout).slice(-400)}`,
          ),
        );
      }
    });
  });
}

/**
 * Probes media duration in seconds using ffmpeg stderr output (no ffprobe binary required).
 */
export async function probeMediaDuration(ffmpegPath: string, filePath: string): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(ffmpegPath, ['-i', filePath], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (c: Buffer) => {
      stderr += c.toString('utf8');
    });
    child.on('close', () => {
      const match = stderr.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/);
      if (!match) {
        resolve(0);
        return;
      }
      const hours = Number(match[1]);
      const mins = Number(match[2]);
      const secs = Number(match[3]);
      resolve(hours * 3600 + mins * 60 + secs);
    });
    child.on('error', () => resolve(0));
  });
}

/**
 * Selects the cleanest continuous 10-16 second spoken segment window (skipping intro music
 * when possible) and extracts a normalized 24kHz mono WAV reference clip for voice cloning.
 */
export function pickBestSpeechWindow(
  segments: MergedSegment[],
  totalDurationSec: number,
): { startSec: number; durationSec: number; sampleText: string } {
  if (segments.length === 0) {
    return {
      startSec: totalDurationSec > 25 ? 5 : 0,
      durationSec: Math.min(14, Math.max(5, totalDurationSec)),
      sampleText: '',
    };
  }

  // Prefer starting slightly after intro jingles on videos longer than 45s
  const minPreferredStart = totalDurationSec > 45 ? Math.min(10, totalDurationSec * 0.06) : 0;
  let bestScore = -1;
  let best = { startSec: segments[0].start, durationSec: 12, sampleText: segments[0].sourceText };

  for (let i = 0; i < segments.length; i++) {
    const start = segments[i].start;
    let end = segments[i].end;
    let speechDur = Math.max(0.5, end - start);
    const texts = [segments[i].sourceText];

    for (let j = i + 1; j < segments.length; j++) {
      const next = segments[j];
      const candidateTotal = next.end - start;
      if (candidateTotal > 17) break;
      const gap = next.start - end;
      if (gap > 1.8) break; // avoid big silent gaps or music breaks
      end = next.end;
      speechDur += Math.max(0.5, next.end - next.start);
      texts.push(next.sourceText);
      if (candidateTotal >= 11) break;
    }

    const span = Math.max(1, end - start);
    const density = speechDur / span;
    const durationBonus = span >= 10 && span <= 17 ? 1.25 : span >= 7 ? 1.0 : 0.6;
    const introPenalty = start < minPreferredStart ? 0.8 : 1.0;
    const score = density * durationBonus * introPenalty * Math.min(15, span);

    if (score > bestScore) {
      bestScore = score;
      best = {
        startSec: Math.max(0, start),
        durationSec: Math.min(16, Math.max(6, span)),
        sampleText: texts.join(' ').trim(),
      };
    }
  }

  return best;
}

export async function extractSpeakerSampleWav(params: {
  ffmpegPath: string;
  videoPath: string;
  startSec: number;
  durationSec: number;
  outWavPath: string;
}): Promise<void> {
  const { ffmpegPath, videoPath, startSec, durationSec, outWavPath } = params;
  await runCommandAsync(ffmpegPath, [
    '-y',
    '-ss',
    startSec.toFixed(2),
    '-t',
    durationSec.toFixed(2),
    '-i',
    videoPath,
    '-vn',
    '-af',
    'highpass=f=80,lowpass=f=8000',
    '-ar',
    '24000',
    '-ac',
    '1',
    '-c:a',
    'pcm_s16le',
    outWavPath,
  ]);
}

/**
 * Extracts compact 16kHz mono MP3 audio from a video file for ASR transcription.
 */
export async function extractFullAudioMp3(
  ffmpegPath: string,
  videoPath: string,
  outAudioPath: string,
): Promise<void> {
  await runCommandAsync(ffmpegPath, [
    '-y',
    '-i',
    videoPath,
    '-vn',
    '-ar',
    '16000',
    '-ac',
    '1',
    '-b:a',
    '64k',
    outAudioPath,
  ]);
}

/**
 * Slices an audio file into fixed-length MP3 chunks for cloud ASR APIs (OpenAI / Volcengine).
 */
export async function sliceAudioForCloudAsr(
  ffmpegPath: string,
  audioPath: string,
  outDir: string,
  chunkDurationSec: number,
): Promise<Array<{ filePath: string; offsetSec: number }>> {
  fs.mkdirSync(outDir, { recursive: true });
  const pattern = path.join(outDir, 'chunk_%03d.mp3');
  await runCommandAsync(ffmpegPath, [
    '-y',
    '-i',
    audioPath,
    '-f',
    'segment',
    '-segment_time',
    String(chunkDurationSec),
    '-c:a',
    'libmp3lame',
    '-ar',
    '16000',
    '-ac',
    '1',
    '-b:a',
    '64k',
    pattern,
  ]);

  const files = fs
    .readdirSync(outDir)
    .filter((f) => f.startsWith('chunk_') && f.endsWith('.mp3'))
    .sort();

  const chunks: Array<{ filePath: string; offsetSec: number }> = [];
  let offset = 0;
  for (const name of files) {
    const filePath = path.join(outDir, name);
    chunks.push({ filePath, offsetSec: offset });
    const dur = await probeMediaDuration(ffmpegPath, filePath);
    offset += dur > 0 ? dur : chunkDurationSec;
  }
  return chunks;
}

/**
 * Applies pitch-preserving tempo adjustment and decodes a dubbed MP3 segment into
 * uniform 24kHz mono 16-bit signed LE PCM samples.
 */
export async function decodeSegmentToPcm24k(
  ffmpegPath: string,
  inputAudioPath: string,
  playbackRate: number,
): Promise<Int16Array> {
  const clampedRate = Math.min(2.0, Math.max(0.5, playbackRate));
  const args = ['-y', '-i', inputAudioPath];
  if (Math.abs(clampedRate - 1.0) > 0.015) {
    args.push('-filter:a', `atempo=${clampedRate.toFixed(3)}`);
  }
  args.push('-ar', String(MIX_SAMPLE_RATE), '-ac', '1', '-f', 's16le', 'pipe:1');

  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let stderr = '';
    child.stdout.on('data', (c: Buffer) => chunks.push(c));
    child.stderr.on('data', (c: Buffer) => {
      stderr += c.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`ffmpeg PCM decode failed (${code}): ${stderr.slice(-240)}`));
        return;
      }
      const buf = Buffer.concat(chunks);
      const sampleCount = Math.floor(buf.byteLength / 2);
      const samples = new Int16Array(sampleCount);
      for (let i = 0; i < sampleCount; i++) {
        samples[i] = buf.readInt16LE(i * 2);
      }
      resolve(samples);
    });
  });
}

export interface PositionedSegmentPcm {
  segmentId: number;
  startSec: number;
  endSec: number;
  samples: Int16Array;
}

export interface PlacedSegmentTiming {
  segmentId: number;
  startSec: number;
  endSec: number;
}

/**
 * Places every dubbed segment onto an exact sample-accurate 24kHz timeline WAV file
 * with a strict ZERO-OVERLAP guarantee: a sentence ALWAYS finishes speaking completely
 * (plus a clean 80ms breath gap) before the next sentence begins, letting later pauses
 * naturally absorb any slight offset.
 */
export function assembleTimelineWav(
  items: PositionedSegmentPcm[],
  totalDurationSec: number,
  outWavPath: string,
): PlacedSegmentTiming[] {
  const gapSamples = Math.floor(0.08 * MIX_SAMPLE_RATE); // 80ms crisp breath pause
  const fadeSamples = Math.floor(0.02 * MIX_SAMPLE_RATE); // 20ms anti-click fade

  // Pass 1: compute guaranteed non-overlapping start sample for every segment
  const scheduled: Array<{
    item: PositionedSegmentPcm;
    startSample: number;
    endSample: number;
  }> = [];
  let cursorEndSample = 0;

  for (const item of items) {
    const idealStart = Math.max(0, Math.round(item.startSec * MIX_SAMPLE_RATE));
    const startSample =
      cursorEndSample === 0
        ? idealStart
        : Math.max(idealStart, cursorEndSample + gapSamples);
    const endSample = startSample + item.samples.length;
    scheduled.push({ item, startSample, endSample });
    cursorEndSample = endSample;
  }

  const finalEndSec = Math.max(totalDurationSec, cursorEndSample / MIX_SAMPLE_RATE);
  const totalSamples = Math.max(MIX_SAMPLE_RATE, Math.ceil((finalEndSec + 0.5) * MIX_SAMPLE_RATE));
  const timeline = new Float32Array(totalSamples);

  // Pass 2: render non-overlapping samples with gentle fade edges
  const placedTimings: PlacedSegmentTiming[] = [];
  for (const entry of scheduled) {
    const { item, startSample, endSample } = entry;
    const len = item.samples.length;
    for (let i = 0; i < len; i++) {
      const dst = startSample + i;
      if (dst >= totalSamples) break;
      let env = 1.0;
      if (i < fadeSamples) env = i / fadeSamples;
      else if (i > len - fadeSamples) env = Math.max(0, (len - i) / fadeSamples);

      timeline[dst] += (item.samples[i] / 32768) * env;
    }

    placedTimings.push({
      segmentId: item.segmentId,
      startSec: Number((startSample / MIX_SAMPLE_RATE).toFixed(3)),
      endSec: Number((endSample / MIX_SAMPLE_RATE).toFixed(3)),
    });
  }

  // Write standard 16-bit mono 24kHz RIFF WAVE
  const dataByteLength = totalSamples * 2;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataByteLength, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(MIX_SAMPLE_RATE, 24);
  header.writeUInt32LE(MIX_SAMPLE_RATE * 2, 28); // byte rate
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write('data', 36);
  header.writeUInt32LE(dataByteLength, 40);

  const pcmBuf = Buffer.allocUnsafe(dataByteLength);
  for (let i = 0; i < totalSamples; i++) {
    const v = Math.max(-0.98, Math.min(0.98, timeline[i]));
    pcmBuf.writeInt16LE(Math.round(v * 32767), i * 2);
  }

  fs.writeFileSync(outWavPath, Buffer.concat([header, pcmBuf]));
  return placedTimings;
}

function formatSrtTime(sec: number): string {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(Math.min(999, ms)).padStart(3, '0')}`;
}

export function writeSrtFile(
  segments: MergedSegment[],
  translations: Map<number, string>,
  outSrtPath: string,
  placedTimings?: Map<number, PlacedSegmentTiming>,
): void {
  const blocks: string[] = [];
  let seq = 0;
  let prevEnd = 0;
  for (const seg of segments) {
    const text = (translations.get(seg.id) || seg.sourceText).trim();
    if (!text) continue;
    const placed = placedTimings?.get(seg.id);
    const startSec = placed ? placed.startSec : Math.max(seg.start, prevEnd);
    const endSec = placed
      ? Math.max(startSec + 0.35, placed.endSec)
      : Math.max(startSec + 0.5, seg.end);
    prevEnd = endSec;
    seq += 1;
    blocks.push(`${seq}\n${formatSrtTime(startSec)} --> ${formatSrtTime(endSec)}\n${text}`);
  }
  fs.writeFileSync(outSrtPath, blocks.join('\n\n') + '\n', 'utf8');
}

export async function renderFinalOutputs(params: {
  ffmpegPath: string;
  videoPath: string;
  dubWavPath: string;
  srtPath: string;
  originalVolume: number;
  outputMp4Path?: string;
  outputMp3Path?: string;
  embedSubtitles: boolean;
  burnSubtitles?: boolean;
  onLog?: (line: string) => void;
}): Promise<void> {
  const {
    ffmpegPath,
    videoPath,
    dubWavPath,
    srtPath,
    originalVolume,
    outputMp4Path,
    outputMp3Path,
    embedSubtitles,
    burnSubtitles = false,
    onLog,
  } = params;

  const duck = Math.max(0, Math.min(1, originalVolume));
  const audioFilter =
    duck <= 0.005
      ? '[1:a]volume=1.0[aout]'
      : `[0:a]volume=${duck.toFixed(2)}[orig];[1:a]volume=1.0[dub];[orig][dub]amix=inputs=2:duration=longest:dropout_transition=2:normalize=0[aout]`;

  if (outputMp3Path) {
    onLog?.('Encoding pure audio MP3 for eyes-free podcast listening...');
    const mp3Args = [
      '-y',
      '-i',
      videoPath,
      '-i',
      dubWavPath,
      '-filter_complex',
      audioFilter,
      '-map',
      '[aout]',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '128k',
      outputMp3Path,
    ];
    try {
      await runCommandAsync(ffmpegPath, mp3Args);
    } catch {
      // Fallback if source video had no audio track at all
      await runCommandAsync(ffmpegPath, [
        '-y',
        '-i',
        dubWavPath,
        '-c:a',
        'libmp3lame',
        '-b:a',
        '128k',
        outputMp3Path,
      ]);
    }
  }

  if (outputMp4Path) {
    const hasSrt = fs.existsSync(srtPath);
    if (burnSubtitles && hasSrt) {
      onLog?.(
        'Burning large Chinese subtitles into MP4 frames (Apple VideoToolbox hardware encode for Google Drive preview)...',
      );
      const workDir = path.dirname(dubWavPath);
      const safeSrtName = 'burn_subs.srt';
      fs.copyFileSync(srtPath, path.join(workDir, safeSrtName));

      const subStyle =
        "FontName=PingFang SC,FontSize=24,Bold=1,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BackColour=&H90000000,BorderStyle=4,Outline=1,Shadow=0,MarginV=24";
      const videoEncoderArgs =
        process.platform === 'darwin'
          ? ['-c:v', 'h264_videotoolbox', '-q:v', '68', '-pix_fmt', 'yuv420p']
          : ['-c:v', 'libx264', '-preset', 'fast', '-crf', '21', '-pix_fmt', 'yuv420p'];

      const burnArgs = [
        '-y',
        '-i',
        videoPath,
        '-i',
        dubWavPath,
        '-filter_complex',
        `${audioFilter};[0:v:0]subtitles=${safeSrtName}:force_style='${subStyle}'[vout]`,
        '-map',
        '[vout]',
        '-map',
        '[aout]',
        ...videoEncoderArgs,
        '-c:a',
        'aac',
        '-b:a',
        '160k',
        '-movflags',
        '+faststart',
        outputMp4Path,
      ];

      try {
        await runCommandAsync(ffmpegPath, burnArgs, { cwd: workDir });
        return;
      } catch (burnErr) {
        onLog?.(
          `Warning: Hardware burn-in subtitles failed (${burnErr instanceof Error ? burnErr.message.slice(-160) : String(burnErr)}), falling back to lossless soft subtitles.`,
        );
      }
    }

    onLog?.('Muxing dubbed MP4 video (lossless video stream copy + faststart for iPad)...');
    const mp4Args = ['-y', '-i', videoPath, '-i', dubWavPath];
    if (embedSubtitles && hasSrt) {
      mp4Args.push('-i', srtPath);
    }
    mp4Args.push(
      '-filter_complex',
      audioFilter,
      '-map',
      '0:v:0',
      '-map',
      '[aout]',
    );
    if (embedSubtitles && hasSrt) {
      mp4Args.push(
        '-map',
        '2:0',
        '-c:s',
        'mov_text',
        '-disposition:s:0',
        'default+forced',
        '-metadata:s:s:0',
        'language=zho',
        '-metadata:s:s:0',
        'title=中文',
      );
    }
    mp4Args.push(
      '-c:v',
      'copy',
      '-c:a',
      'aac',
      '-b:a',
      '160k',
      '-movflags',
      '+faststart',
      outputMp4Path,
    );

    try {
      await runCommandAsync(ffmpegPath, mp4Args);
    } catch {
      // Fallback without original audio mix or subtitle mux if source stream was unusual
      const fallbackArgs = [
        '-y',
        '-i',
        videoPath,
        '-i',
        dubWavPath,
        '-map',
        '0:v:0',
        '-map',
        '1:a:0',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '160k',
        '-movflags',
        '+faststart',
        outputMp4Path,
      ];
      await runCommandAsync(ffmpegPath, fallbackArgs);
    }
  }
}

/**
 * Losslessly re-muxes an existing MP4 with Apple-friendly default+forced Chinese soft subtitles
 * in <1s without re-encoding video or audio (so old finished jobs update iCloud instantly).
 */
export async function remuxMp4WithDefaultSubtitles(
  ffmpegPath: string,
  mp4Path: string,
  srtPath: string,
): Promise<void> {
  if (!fs.existsSync(mp4Path) || !fs.existsSync(srtPath)) return;
  const tmpOut = mp4Path.replace(/\.mp4$/i, '.remux.tmp.mp4');
  try {
    await runCommandAsync(ffmpegPath, [
      '-y',
      '-i',
      mp4Path,
      '-i',
      srtPath,
      '-map',
      '0:v:0',
      '-map',
      '0:a:0',
      '-map',
      '1:0',
      '-c:v',
      'copy',
      '-c:a',
      'copy',
      '-c:s',
      'mov_text',
      '-disposition:s:0',
      'default+forced',
      '-metadata:s:s:0',
      'language=zho',
      '-metadata:s:s:0',
      'title=中文',
      '-movflags',
      '+faststart',
      tmpOut,
    ]);
    fs.renameSync(tmpOut, mp4Path);
  } catch {
    if (fs.existsSync(tmpOut)) fs.rmSync(tmpOut, { force: true });
  }
}
