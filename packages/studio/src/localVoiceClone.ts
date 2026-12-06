import fs from 'node:fs';
import path from 'node:path';
import type { TargetLanguage } from '@earsub/core';
import type { StudioEnvironment } from './env.js';
import { runCommandAsync } from './audioMixer.js';

export interface LocalCloneTaskItem {
  id: number;
  text: string;
  outPath: string;
}

export interface LocalCloneBatchResult {
  succeededIds: number[];
  skippedIds: number[];
}

function mapTargetLanguageToMlx(targetLanguage: TargetLanguage): string {
  switch (targetLanguage) {
    case 'zh-CN':
      return 'Chinese';
    case 'en-US':
      return 'English';
    case 'ja-JP':
      return 'Japanese';
    case 'ko-KR':
      return 'Korean';
    case 'es-ES':
      return 'Spanish';
    case 'fr-FR':
      return 'French';
    case 'de-DE':
      return 'German';
    default:
      return 'Chinese';
  }
}

function formatEtaZh(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '即将完成';
  const s = Math.round(seconds);
  if (s < 60) return `约 ${s} 秒`;
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return rem > 0 ? `约 ${mins} 分 ${rem} 秒` : `约 ${mins} 分钟`;
}

const MLX_CLONE_RUNNER_PY = `
import inspect
import json
import os
import re
import sys
import time
import wave
import numpy as np

def normalize_tts_text(text, lang_name):
    t = re.sub(r"\\s+", " ", (text or "").strip())
    if not t:
        return ""
    # Replace dangling trailing commas/colons with crisp terminal punctuation so
    # autoregressive TTS models (like Qwen3-TTS) cleanly emit EOS instead of looping!
    if lang_name == "Chinese":
        t = re.sub(r"[,，、;；:：\\-—]+$", "。", t)
        if not re.search(r"[。！？.!?]$", t):
            t += "。"
    else:
        t = re.sub(r"[,;:]+$", ".", t)
        if not re.search(r"[.!?。！？]$", t):
            t += "."
    return t

def estimate_max_tokens(text, lang_name):
    # Qwen3-TTS 12Hz generates ~12 audio tokens/sec (~0.24s per CJK char -> ~3 tokens/char).
    # Capping max_tokens prevents endless EOS-miss loops while leaving generous headroom.
    n = len(text)
    if lang_name in ("Chinese", "Japanese", "Korean"):
        return min(480, max(120, int(n * 5.0) + 48))
    words = max(1, len(text.split()))
    return min(520, max(120, int(words * 10) + 48))

def write_wav_int16(path, audio_f32, sample_rate):
    arr = np.asarray(audio_f32, dtype=np.float32).reshape(-1)
    if arr.size == 0:
        raise RuntimeError("Empty audio generated")
    arr = np.clip(arr, -1.0, 1.0)
    pcm = (arr * 32767.0).astype(np.int16)
    tmp_path = path + ".tmp"
    with wave.open(tmp_path, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(int(sample_rate))
        wf.writeframes(pcm.tobytes())
    os.replace(tmp_path, path)

def main():
    manifest_path = sys.argv[1]
    with open(manifest_path, "r", encoding="utf-8") as f:
        manifest = json.load(f)

    model_id = manifest["model"]
    ref_audio_path = manifest["ref_audio"]
    ref_text = (manifest.get("ref_text") or "").strip()
    lang_name = manifest.get("language") or "Chinese"
    items = manifest.get("items") or []

    print(f"[CLONE_INFO] Loading MLX voice clone model: {model_id}", flush=True)
    import mlx.core as mx
    from mlx_audio.tts.utils import load_model
    model = load_model(model_id)
    default_sr = int(getattr(model, "sample_rate", 24000) or 24000)

    gen_sig = inspect.signature(model.generate)
    accepted = set(gen_sig.parameters.keys())
    has_var_kw = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in gen_sig.parameters.values())

    def accept(name):
        return has_var_kw or (name in accepted)

    # Detect cross-lingual cloning (e.g. English ref_audio -> Chinese target speech).
    # For Qwen3-TTS, passing English ref_text activates ICL continuation mode, which can
    # cause the model to speak leftover English before switching to Chinese AND doubles latency.
    # Omitting ref_text (pure x-vector speaker embedding mode) clones vocal timbre cleanly
    # in the target language with ZERO English bleed and ~2x faster speed!
    has_cjk_ref = bool(re.search(r"[\\u4e00-\\u9fff\\u3040-\\u30ff\\uac00-\\ud7af]", ref_text))
    is_cross_lingual = (lang_name == "Chinese" and not has_cjk_ref) or (lang_name == "English" and has_cjk_ref)
    use_ref_text = bool(ref_text) and not is_cross_lingual
    if is_cross_lingual:
        print("[CLONE_INFO] Cross-lingual cloning detected: using pure speaker-embedding (x-vector) mode to prevent English bleed & boost speed.", flush=True)

    # Pre-load reference audio once so we don't re-decode WAV on every segment
    ref_audio_arg = ref_audio_path
    try:
        from mlx_audio.utils import load_audio
        ref_audio_arg = load_audio(ref_audio_path, sample_rate=default_sr)
    except Exception:
        ref_audio_arg = ref_audio_path

    total = len(items)
    succeeded = 0
    skipped = 0

    for idx, item in enumerate(items, start=1):
        seg_id = item["id"]
        raw_text = (item.get("text") or "").strip()
        text = normalize_tts_text(raw_text, lang_name)
        out_path = item["outPath"]

        if os.path.exists(out_path) and os.path.getsize(out_path) > 100:
            succeeded += 1
            print(f"[CLONE_PROGRESS] {idx}/{total} id={seg_id} dur=0.0 cached=1", flush=True)
            continue

        if not text:
            skipped += 1
            print(f"[CLONE_SKIP] id={seg_id} reason=empty_text", flush=True)
            continue

        t0 = time.monotonic()
        max_toks = estimate_max_tokens(text, lang_name)
        kwargs = {"text": text}
        if accept("ref_audio"):
            kwargs["ref_audio"] = ref_audio_arg
        if use_ref_text and accept("ref_text"):
            kwargs["ref_text"] = ref_text
        if accept("lang_code"):
            kwargs["lang_code"] = lang_name
        elif accept("language"):
            kwargs["language"] = lang_name
        if accept("max_tokens"):
            kwargs["max_tokens"] = max_toks
        if accept("repetition_penalty"):
            kwargs["repetition_penalty"] = 1.08
        if accept("verbose"):
            kwargs["verbose"] = False

        try:
            results = list(model.generate(**kwargs))
        except TypeError:
            min_kw = {"text": text}
            if accept("ref_audio"):
                min_kw["ref_audio"] = ref_audio_arg
            if use_ref_text and accept("ref_text"):
                min_kw["ref_text"] = ref_text
            try:
                results = list(model.generate(**min_kw))
            except Exception as err:
                skipped += 1
                print(f"[CLONE_SKIP] id={seg_id} err={str(err)[:180]}", flush=True)
                continue
        except Exception as err:
            if not isinstance(ref_audio_arg, str):
                try:
                    ref_audio_arg = ref_audio_path
                    kwargs["ref_audio"] = ref_audio_arg
                    results = list(model.generate(**kwargs))
                except Exception as err2:
                    skipped += 1
                    print(f"[CLONE_SKIP] id={seg_id} err={str(err2)[:180]}", flush=True)
                    continue
            else:
                skipped += 1
                print(f"[CLONE_SKIP] id={seg_id} err={str(err)[:180]}", flush=True)
                continue

        if not results:
            skipped += 1
            print(f"[CLONE_SKIP] id={seg_id} reason=no_audio_chunks", flush=True)
            continue

        chunks = []
        sr = default_sr
        for r in results:
            chunk = getattr(r, "audio", None)
            if chunk is None:
                continue
            r_sr = getattr(r, "sample_rate", None)
            if r_sr:
                sr = int(r_sr)
            chunks.append(np.asarray(chunk, dtype=np.float32).reshape(-1))

        if not chunks:
            skipped += 1
            print(f"[CLONE_SKIP] id={seg_id} reason=empty_chunks", flush=True)
            continue

        merged = np.concatenate(chunks)
        write_wav_int16(out_path, merged, sr)
        try:
            mx.clear_cache()
        except Exception:
            pass

        elapsed = time.monotonic() - t0
        audio_sec = merged.size / float(sr)
        succeeded += 1
        print(f"[CLONE_PROGRESS] {idx}/{total} id={seg_id} sec={elapsed:.1f} audio={audio_sec:.1f}", flush=True)

    print(f"[CLONE_DONE] succeeded={succeeded} skipped={skipped}", flush=True)

if __name__ == "__main__":
    main()
`.trimStart();

/**
 * Runs free, unlimited cross-lingual voice cloning locally on Apple Silicon (M1-M5)
 * using mlx-audio (Qwen3-TTS Base 8-bit by default) inside a single GPU-loaded Python process.
 */
export async function synthesizeSegmentsWithLocalMlxClone(options: {
  model: string;
  refAudioPath: string;
  refText: string;
  targetLanguage: TargetLanguage;
  items: LocalCloneTaskItem[];
  workDir: string;
  ffmpegPath: string;
  localVoiceCloneEnv: StudioEnvironment['localVoiceClone'];
  signal?: AbortSignal;
  onLog?: (line: string) => void;
  onProgress?: (done: number, total: number) => void;
}): Promise<LocalCloneBatchResult> {
  const {
    model,
    refAudioPath,
    refText,
    targetLanguage,
    items,
    workDir,
    ffmpegPath,
    localVoiceCloneEnv,
    signal,
    onLog,
    onProgress,
  } = options;

  if (!localVoiceCloneEnv.available || !localVoiceCloneEnv.binaryPath) {
    throw new Error(
      'Local MLX voice cloning requires an Apple Silicon Mac with uv (uvx) installed.',
    );
  }

  if (items.length === 0) {
    return { succeededIds: [], skippedIds: [] };
  }

  const resolvedModel = model.trim() || 'mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit';
  const scriptPath = path.join(workDir, 'run_mlx_clone.py');
  const manifestPath = path.join(workDir, 'mlx_clone_manifest.json');

  fs.writeFileSync(scriptPath, MLX_CLONE_RUNNER_PY, 'utf8');
  fs.writeFileSync(
    manifestPath,
    JSON.stringify(
      {
        model: resolvedModel,
        ref_audio: refAudioPath,
        ref_text: refText,
        language: mapTargetLanguageToMlx(targetLanguage),
        items,
      },
      null,
      2,
    ),
    'utf8',
  );

  const ffmpegDir = path.dirname(ffmpegPath);
  const envWithFfmpeg: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${ffmpegDir}${path.delimiter}${process.env.PATH || ''}`,
    PYTHONUNBUFFERED: '1',
  };

  onLog?.(
    `启动本机 Apple Silicon MLX 克隆 (${resolvedModel})，共 ${items.length} 句（已开启防死循环上限 + 逐句进度汇报）...`,
  );

  const args = ['--python', '3.12', '--from', 'mlx-audio', 'python', scriptPath, manifestPath];
  const recentDurations: number[] = [];

  await runCommandAsync(localVoiceCloneEnv.binaryPath, args, {
    env: envWithFfmpeg,
    signal,
    onLog: (line) => {
      const progMatch = line.match(/^\[CLONE_PROGRESS\]\s*(\d+)\/(\d+)(.*)$/);
      if (progMatch) {
        const done = Number(progMatch[1]);
        const total = Number(progMatch[2]);
        const rest = progMatch[3] || '';
        const secMatch = rest.match(/sec=([\d.]+)/);
        const audioMatch = rest.match(/audio=([\d.]+)/);
        if (secMatch) {
          recentDurations.push(Number(secMatch[1]));
          if (recentDurations.length > 8) recentDurations.shift();
        }
        const avgSec =
          recentDurations.length > 0
            ? recentDurations.reduce((a, b) => a + b, 0) / recentDurations.length
            : 0;
        const remainingSec = avgSec * Math.max(0, total - done);
        const etaStr = avgSec > 0 && done < total ? ` · 预计还剩 ${formatEtaZh(remainingSec)}` : '';
        const speedStr = secMatch && audioMatch ? `（耗时 ${secMatch[1]}s，生成 ${audioMatch[1]}s 音频）` : '';

        onProgress?.(done, total);
        onLog?.(`本机 MLX 已完成 ${done}/${total} 句${speedStr}${etaStr}`);
        return;
      }
      if (
        line.startsWith('[CLONE_') ||
        line.includes('Downloading') ||
        line.includes('Fetching') ||
        line.includes('Installing') ||
        line.includes('Error') ||
        line.includes('Exception')
      ) {
        onLog?.(line);
      }
    },
  });

  const succeededIds: number[] = [];
  const skippedIds: number[] = [];
  for (const item of items) {
    if (fs.existsSync(item.outPath) && fs.statSync(item.outPath).size > 100) {
      succeededIds.push(item.id);
    } else {
      skippedIds.push(item.id);
    }
  }

  return { succeededIds, skippedIds };
}
