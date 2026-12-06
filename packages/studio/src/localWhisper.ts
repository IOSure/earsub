import fs from 'node:fs';
import path from 'node:path';
import { parseVttOrSrt, type LocalWhisperConfig, type SubtitleCue } from '@earsub/core';
import type { StudioEnvironment } from './env.js';
import { runCommandAsync } from './audioMixer.js';

/**
 * Runs local free Whisper transcription on the user's machine.
 * On Apple Silicon (M1-M5), automatically leverages MLX GPU acceleration (mlx-whisper)
 * via direct binary or uvx, achieving ~20-35x realtime speed at zero API cost.
 */
export async function transcribeWithLocalWhisper(options: {
  audioPath: string;
  outDir: string;
  ffmpegPath: string;
  config: LocalWhisperConfig;
  localWhisperEnv: StudioEnvironment['localWhisper'];
  onLog?: (line: string) => void;
}): Promise<SubtitleCue[]> {
  const { audioPath, outDir, ffmpegPath, config, localWhisperEnv, onLog } = options;
  if (!localWhisperEnv.available || !localWhisperEnv.binaryPath || !localWhisperEnv.runner) {
    throw new Error(
      'Local Whisper is not available on this machine. Switch ASR to OpenAI / Volcengine, or install uv / whisper.',
    );
  }

  fs.mkdirSync(outDir, { recursive: true });
  const ffmpegDir = path.dirname(ffmpegPath);
  const envWithFfmpeg: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${ffmpegDir}${path.delimiter}${process.env.PATH || ''}`,
  };

  const model = config.model?.trim() || 'mlx-community/whisper-large-v3-turbo';
  const lang = config.language?.trim();

  if (localWhisperEnv.runner === 'mlx_whisper' || localWhisperEnv.runner === 'uvx-mlx-whisper') {
    const args: string[] = [];
    if (localWhisperEnv.runner === 'uvx-mlx-whisper') {
      args.push('--python', '3.12', '--from', 'mlx-whisper', 'mlx_whisper');
    }
    args.push(
      audioPath,
      '--model',
      model,
      '--output-format',
      'srt',
      '--output-dir',
      outDir,
    );
    if (lang) {
      args.push('--language', lang);
    }

    onLog?.(`Running Apple Silicon GPU Whisper (${model})... First run downloads ~800MB model once.`);
    await runCommandAsync(localWhisperEnv.binaryPath, args, {
      env: envWithFfmpeg,
      onLog,
    });
  } else if (localWhisperEnv.runner === 'whisper') {
    const pyModel = model.includes('/') ? 'turbo' : model;
    const args = [audioPath, '--model', pyModel, '--output_format', 'srt', '--output_dir', outDir];
    if (lang) args.push('--language', lang);
    onLog?.(`Running local OpenAI Whisper CLI (${pyModel})...`);
    await runCommandAsync(localWhisperEnv.binaryPath, args, {
      env: envWithFfmpeg,
      onLog,
    });
  } else if (localWhisperEnv.runner === 'whisper-cli') {
    const outPrefix = path.join(outDir, 'transcript');
    const args = ['-f', audioPath, '-osrt', '-of', outPrefix];
    if (lang) args.push('-l', lang);
    onLog?.('Running local whisper.cpp CLI...');
    await runCommandAsync(localWhisperEnv.binaryPath, args, {
      env: envWithFfmpeg,
      onLog,
    });
  }

  const srtFile = fs
    .readdirSync(outDir)
    .find((f) => f.toLowerCase().endsWith('.srt') || f.toLowerCase().endsWith('.vtt'));
  if (!srtFile) {
    throw new Error('Local Whisper finished without producing an .srt/.vtt subtitle file.');
  }

  const raw = fs.readFileSync(path.join(outDir, srtFile), 'utf8');
  return parseVttOrSrt(raw);
}
