#!/usr/bin/env python3
"""
EarSub Remote Cloud Dubbing Engine (runs inside a Google Colab GPU/CPU VM via google-colab-cli).

Features:
- Downloads video once via yt-dlp (supports X/Twitter /video/1, YouTube, Bilibili, local/Drive files)
- Reuses existing subtitles or runs GPU faster-whisper (large-v3-turbo) automatically
- Resilient 1-to-1 spoken translation (OpenAI / Gemini / Claude / DeepSeek / Free Google)
- Renders one OR multiple voice variants in a single pass (sharing download + ASR + translation):
    * Doubao Seed TTS 3.0 (voice.cn-beijing.volces.com streaming JSONL + 429 retry)
    * Doubao Seed TTS 2.0 (openspeech.bytedance.com fallback)
    * Qwen3-TTS 1.7B / 0.6B GPU length-sorted batched parallel voice cloning (pure x-vector, zero English bleed)
    * Google Gemini 3.8 Native TTS / ChatGPT gpt-audio-mini / Edge Free TTS
- Strict zero-overlap 24kHz PCM mixer + synced SRT + lossless MP4 with Apple-default Chinese soft subtitles
- Persistent Drive ledger (completed_urls.json) so batch runs auto-skip already-finished videos
"""

import argparse
import asyncio
import base64
import concurrent.futures
import datetime
import hashlib
import html
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import threading
import time
import uuid
import wave
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
import requests
from requests.adapters import HTTPAdapter
import soundfile as sf

MIX_SAMPLE_RATE = 24000
_HTTP_TLS = threading.local()


def get_http_session() -> requests.Session:
    """Thread-local persistent HTTP Keep-Alive session (eliminates 300+ cross-Pacific TLS handshakes!)."""
    sess = getattr(_HTTP_TLS, "session", None)
    if sess is None:
        sess = requests.Session()
        adapter = HTTPAdapter(pool_connections=16, pool_maxsize=16)
        sess.mount("https://", adapter)
        sess.mount("http://", adapter)
        _HTTP_TLS.session = sess
    return sess

LANG_MAP = {
    "zh-CN": ("Chinese (Simplified)", "简体中文", "zh-CN", "Chinese", "zh"),
    "zh-TW": ("Chinese (Traditional)", "繁體中文", "zh-TW", "Chinese", "zh"),
    "en-US": ("English", "英语", "en", "English", "en"),
    "ja-JP": ("Japanese", "日语", "ja", "Japanese", "ja"),
    "ko-KR": ("Korean", "韩语", "ko", "Korean", "ko"),
    "es-ES": ("Spanish", "西班牙语", "es", "Spanish", "es"),
    "fr-FR": ("French", "法语", "fr", "French", "fr"),
    "de-DE": ("German", "德语", "de", "German", "de"),
    "pt-BR": ("Portuguese", "葡萄牙语", "pt", "Portuguese", "pt"),
    "ru-RU": ("Russian", "俄语", "ru", "Russian", "ru"),
    "it-IT": ("Italian", "意大利语", "it", "Italian", "it"),
    "ar-SA": ("Arabic", "阿拉伯语", "ar", "Arabic", "ar"),
    "hi-IN": ("Hindi", "印地语", "hi", "Hindi", "hi"),
    "vi-VN": ("Vietnamese", "越南语", "vi", "Vietnamese", "vi"),
    "id-ID": ("Indonesian", "印尼语", "id", "Indonesian", "id"),
}

LLM_DEFAULTS = {
    "gemini": ("openai", "https://generativelanguage.googleapis.com/v1beta/openai", "gemini-3.5-flash-lite", "GEMINI_API_KEY"),
    "openai": ("openai", "https://api.openai.com/v1", "gpt-6-luna", "OPENAI_API_KEY"),
    "claude": ("anthropic", "https://api.anthropic.com/v1", "claude-haiku-5-5", "CLAUDE_API_KEY"),
    "deepseek": ("openai", "https://api.deepseek.com/v1", "deepseek-flash", "DEEPSEEK_API_KEY"),
    "qwen": ("openai", "https://dashscope.aliyuncs.com/compatible-mode/v1", "qwen4-35b-a3b", "DASHSCOPE_API_KEY"),
}

_WHISPER_MODEL_CACHE = None
_QWEN_CLONE_CACHE = {}


def log(msg: str):
    ts = datetime.datetime.now().strftime("%H:%M:%S")
    print(f"[{ts}] {msg}", flush=True)


def format_eta(sec: float) -> str:
    if sec <= 0 or not np.isfinite(sec):
        return "即将完成"
    s = int(round(sec))
    if s < 60:
        return f"约 {s} 秒"
    return f"约 {s // 60} 分 {s % 60} 秒"


def get_secret(*aliases: str) -> str:
    for name in aliases:
        v = os.environ.get(name, "").strip()
        if v:
            return v
    return ""


# ----------------- 1. Subtitles & Merging -----------------
def clean_caption_text(raw: str) -> str:
    t = re.sub(r"<[^>]+>", "", raw)
    t = html.unescape(t)
    t = re.sub(r"\[[^\]]*(?:music|applause|laughter|音乐|掌声|笑声)[^\]]*\]", "", t, flags=re.I)
    t = re.sub(r"\s+", " ", t).strip()
    return t


def parse_ts(ts: str) -> float:
    parts = ts.strip().replace(",", ".").split(":")
    if len(parts) == 3:
        return float(parts[0]) * 3600 + float(parts[1]) * 60 + float(parts[2])
    if len(parts) == 2:
        return float(parts[0]) * 60 + float(parts[1])
    return 0.0


def parse_vtt_or_srt(content: str) -> List[dict]:
    blocks = re.split(r"\r?\n\s*\r?\n", content.strip())
    cues = []
    for block in blocks:
        lines = [l.strip() for l in block.splitlines() if l.strip()]
        ts_idx = next((i for i, l in enumerate(lines) if "-->" in l), -1)
        if ts_idx == -1:
            continue
        m = re.match(r"([\d:,.]+)\s*-->\s*([\d:,.]+)", lines[ts_idx])
        if not m:
            continue
        start, end = parse_ts(m.group(1)), parse_ts(m.group(2))
        text = clean_caption_text(" ".join(lines[ts_idx + 1 :]))
        if not text or end <= start:
            continue
        if cues:
            prev = cues[-1]
            if text == prev["text"] and abs(start - prev["end"]) < 0.8:
                prev["end"] = max(prev["end"], end)
                continue
            if text.startswith(prev["text"]) and start - prev["start"] < 2.5:
                suffix = text[len(prev["text"]) :].strip()
                if suffix:
                    cues.append({"start": start, "end": end, "text": suffix})
                else:
                    prev["end"] = max(prev["end"], end)
                continue
        cues.append({"start": start, "end": end, "text": text})
    return cues


def split_oversized_cues(cues: List[dict], max_dur: float = 7.2, max_chars: int = 95) -> List[dict]:
    """
    Splits long subtitle/ASR chunks (e.g., 20-30s blocks) into crisp 1-sentence 4-7s cues
    using sentence punctuation and character-proportional timestamps so subtitles stay 1-2 lines
    and dubbed audio stays tightly synced to video duration.
    """
    out: List[dict] = []
    for c in cues:
        txt = re.sub(r"\s+", " ", (c.get("text") or "").strip())
        st, en = float(c["start"]), float(c["end"])
        dur = en - st
        if not txt or dur <= 0:
            continue
        if dur <= max_dur and len(txt) <= max_chars:
            out.append({"start": round(st, 3), "end": round(en, 3), "text": txt})
            continue

        # 1. Split on sentence-ending punctuation first
        raw_parts = [p.strip() for p in re.split(r"(?<=[.!?。！？])\s+", txt) if p.strip()]
        # 2. If any single sentence is still too long, split cleanly on clause pauses (, ; : —)
        parts: List[str] = []
        for p in raw_parts:
            if len(p) <= max_chars:
                parts.append(p)
            else:
                sub = [s.strip() for s in re.split(r"(?<=[,;，；:：—])\s+", p) if s.strip()]
                buf = ""
                for piece in sub:
                    cand = f"{buf} {piece}".strip() if buf else piece
                    if buf and len(cand) > max_chars:
                        parts.append(buf)
                        buf = piece
                    else:
                        buf = cand
                if buf:
                    # Final hard word-wrap safety for unpunctuated walls of text
                    words = buf.split(" ")
                    cur = ""
                    for w in words:
                        cand = f"{cur} {w}".strip() if cur else w
                        if cur and len(cand) > max_chars:
                            parts.append(cur)
                            cur = w
                        else:
                            cur = cand
                    if cur:
                        parts.append(cur)

        total_w = sum(max(1, len(p)) for p in parts)
        cursor = st
        for idx, p in enumerate(parts):
            frac = max(1, len(p)) / total_w
            p_end = en if idx == len(parts) - 1 else min(en, cursor + dur * frac)
            if p_end > cursor + 0.15:
                out.append({"start": round(cursor, 3), "end": round(p_end, 3), "text": p})
            cursor = p_end
    return out


def merge_cues(cues: List[dict], max_dur=7.0, min_dur=2.0, pause_thresh=0.85, max_chars=95) -> List[dict]:
    cues = split_oversized_cues(
        sorted([c for c in cues if c["text"].strip() and c["end"] > c["start"]], key=lambda x: x["start"]),
        max_dur=max_dur,
        max_chars=max_chars,
    )
    if not cues:
        return []
    segs = []
    b_start, b_end, b_texts = 0.0, 0.0, []

    def join_parts(parts):
        out = ""
        for p in parts:
            p = p.strip()
            if not p:
                continue
            if not out:
                out = p
                continue
            is_cjk = bool(re.search(r"[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]", out[-1] + p[0]))
            out += p if is_cjk else " " + p
        return re.sub(r"\s+", " ", out).strip()

    def flush():
        nonlocal b_texts
        if not b_texts:
            return
        joined = join_parts(b_texts)
        if joined:
            segs.append({
                "id": len(segs),
                "start": round(b_start, 3),
                "end": round(max(b_end, b_start + 0.5), 3),
                "sourceText": joined,
            })
        b_texts = []

    for c in cues:
        if not b_texts:
            b_start, b_end, b_texts = c["start"], c["end"], [c["text"]]
        else:
            gap = c["start"] - b_end
            cand_dur = c["end"] - b_start
            cand_len = sum(len(x) for x in b_texts) + len(c["text"]) + len(b_texts)
            prev_text = b_texts[-1]
            cur_dur = b_end - b_start
            should_split = (
                gap >= pause_thresh
                or cand_dur > max_dur
                or cand_len > max_chars
                or (bool(re.search(r"[.!?。！？…]$", prev_text)) and cur_dur >= min_dur)
                or (bool(re.search(r"[,;，；、]$", prev_text)) and cand_dur > max_dur * 0.8)
            )
            if should_split:
                flush()
                b_start, b_end, b_texts = c["start"], c["end"], [c["text"]]
            else:
                b_end = max(b_end, c["end"])
                b_texts.append(c["text"])
        if re.search(r"[.!?。！？…]$", c["text"]) and (b_end - b_start) >= min_dur:
            flush()
    flush()
    return segs


# ----------------- 2. Turbo GPU Whisper ASR (faster-whisper INT8 C++ -> PyTorch SDPA fallback) -----------------
def _preload_cuda12_libs():
    """Ensure pip-installed nvidia-cublas-cu12 / cudnn-cu12 shared libs are visible to CTranslate2."""
    import ctypes, glob, site
    lib_dirs = []
    for sp in list(site.getsitepackages()) + sys.path:
        if sp and os.path.isdir(sp):
            lib_dirs.extend(glob.glob(os.path.join(sp, "nvidia", "*", "lib")))
    seen = set()
    for d in lib_dirs:
        if d in seen:
            continue
        seen.add(d)
        for pat in ("libcublasLt.so.12*", "libcublas.so.12*", "libcudnn*.so.9*"):
            for so_path in sorted(glob.glob(os.path.join(d, pat))):
                try:
                    ctypes.CDLL(so_path, mode=ctypes.RTLD_GLOBAL)
                except OSError:
                    pass


def transcribe_gpu_whisper(audio_wav_16k: str) -> List[dict]:
    global _WHISPER_MODEL_CACHE
    import gc
    import torch

    t0 = time.monotonic()
    audio_np, sr = sf.read(audio_wav_16k, dtype="float32", always_2d=False)
    if audio_np.ndim > 1:
        audio_np = audio_np.mean(axis=1)
    audio_np = np.ascontiguousarray(audio_np, dtype=np.float32)
    total_audio_sec = len(audio_np) / float(sr or 16000)
    vram_gb = (torch.cuda.get_device_properties(0).total_memory / 1e9) if torch.cuda.is_available() else 0.0

    # Primary fast engine: C++ faster-whisper large-v3-turbo (INT8, ~2GB VRAM, 4x faster than PyTorch!)
    if torch.cuda.is_available():
        try:
            _preload_cuda12_libs()
            from faster_whisper import WhisperModel
            try:
                from faster_whisper import BatchedInferencePipeline
            except ImportError:
                BatchedInferencePipeline = None

            fw_repo = "deepdml/faster-whisper-large-v3-turbo-ct2"
            fw_batch = 16 if vram_gb >= 20 else 8
            log(f"⚡ 加载 C++ 极速 faster-whisper large-v3-turbo (int8_float16 · batch={fw_batch} · 仅占 ~2GB 显存)...")
            fw_model = WhisperModel(fw_repo, device="cuda", compute_type="int8_float16")
            log(f"   正在 GPU 极速听写 {total_audio_sec / 60:.1f} 分钟音频（VAD 自动去静音 + 批量推理）...")
            if BatchedInferencePipeline is not None:
                batched = BatchedInferencePipeline(model=fw_model)
                seg_iter, info = batched.transcribe(audio_np, batch_size=fw_batch, beam_size=1, vad_filter=True)
            else:
                seg_iter, info = fw_model.transcribe(audio_np, beam_size=1, vad_filter=True)

            cues = []
            for seg in seg_iter:
                txt = clean_caption_text(getattr(seg, "text", "") or "")
                st, en = float(seg.start), float(seg.end)
                if txt and en > st:
                    cues.append({"start": round(st, 3), "end": round(en, 3), "text": txt})

            del fw_model
            gc.collect()
            torch.cuda.empty_cache()
            log(f"✅ C++ faster-whisper 听写完成：{len(cues)} 句（语种 {getattr(info, 'language', '?')}），耗时 {time.monotonic() - t0:.1f}s")
            return cues
        except Exception as fw_err:
            log(f"   ℹ️ faster-whisper 暂不可用 ({str(fw_err)[:110]})，自动回退 PyTorch SDPA Whisper...")
            gc.collect()
            torch.cuda.empty_cache()

    # Fallback engine: PyTorch-native transformers Whisper SDPA (CUDA 12/13 universal)
    from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor, pipeline

    device = "cuda:0" if torch.cuda.is_available() else "cpu"
    dtype = torch.float16 if torch.cuda.is_available() else torch.float32
    model_id = "openai/whisper-large-v3-turbo"
    if _WHISPER_MODEL_CACHE is None:
        log(f"🎙️ 加载 PyTorch 原生 Whisper large-v3-turbo ({device}/{dtype}, sdpa)...")
        load_kw = {"low_cpu_mem_usage": True, "attn_implementation": "sdpa"}
        try:
            model = AutoModelForSpeechSeq2Seq.from_pretrained(model_id, dtype=dtype, **load_kw)
        except TypeError:
            try:
                model = AutoModelForSpeechSeq2Seq.from_pretrained(model_id, torch_dtype=dtype, **load_kw)
            except Exception:
                model = AutoModelForSpeechSeq2Seq.from_pretrained(model_id, torch_dtype=dtype, low_cpu_mem_usage=True)
        model.to(device)
        processor = AutoProcessor.from_pretrained(model_id)
        try:
            _WHISPER_MODEL_CACHE = pipeline(
                "automatic-speech-recognition",
                model=model,
                tokenizer=processor.tokenizer,
                feature_extractor=processor.feature_extractor,
                dtype=dtype,
                device=device,
            )
        except TypeError:
            _WHISPER_MODEL_CACHE = pipeline(
                "automatic-speech-recognition",
                model=model,
                tokenizer=processor.tokenizer,
                feature_extractor=processor.feature_extractor,
                torch_dtype=dtype,
                device=device,
            )

    safe_batch = 16 if vram_gb >= 32 else (8 if vram_gb >= 20 else (4 if torch.cuda.is_available() else 1))
    log(f"   正在 GPU 批量听写 {total_audio_sec / 60:.1f} 分钟音频（SDPA 省显存模式 · batch={safe_batch} · 显存 {vram_gb:.0f}GB）...")

    cues = []
    result = None
    for bsz in (safe_batch, 2, 1):
        try:
            with torch.inference_mode():
                result = _WHISPER_MODEL_CACHE(
                    {"array": audio_np, "sampling_rate": int(sr or 16000)},
                    chunk_length_s=30,
                    stride_length_s=5,
                    batch_size=bsz,
                    return_timestamps=True,
                )
            break
        except RuntimeError as oom_err:
            if "out of memory" in str(oom_err).lower() and bsz > 1:
                log(f"   ⚠️ batch={bsz} 显存紧张，清空显存并自动降级为 batch={1 if bsz == 2 else 2}...")
                gc.collect()
                if torch.cuda.is_available():
                    torch.cuda.empty_cache()
                continue
            raise

    for ch in (result or {}).get("chunks") or []:
        ts = ch.get("timestamp") or (None, None)
        st = float(ts[0]) if ts[0] is not None else (cues[-1]["end"] if cues else 0.0)
        en = float(ts[1]) if ts[1] is not None else min(total_audio_sec, st + 4.0)
        txt = clean_caption_text(ch.get("text") or "")
        if txt and en > st:
            cues.append({"start": round(st, 3), "end": round(en, 3), "text": txt})

    _WHISPER_MODEL_CACHE = None
    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()

    log(f"✅ GPU Whisper 听写完成：{len(cues)} 句，耗时 {format_eta(time.monotonic() - t0)}")
    return cues


# ----------------- 3. Resilient Translation & Title -----------------
def free_google_translate(texts: List[str], target_lang: str) -> List[str]:
    tl = LANG_MAP.get(target_lang, LANG_MAP["zh-CN"])[2]
    out = []
    for t in texts:
        try:
            r = requests.get(
                "https://translate.googleapis.com/translate_a/single",
                params={"client": "gtx", "sl": "auto", "tl": tl, "dt": "t", "q": t},
                timeout=15,
            )
            data = r.json()
            out.append("".join(part[0] for part in data[0] if part and part[0]).strip() or t)
        except Exception:
            out.append(t)
    return out


def call_llm_raw(translator_key: str, system_prompt: str, user_content: str, model_override: str = "") -> Tuple[str, int, int]:
    proto, base_url, default_model, secret_name = LLM_DEFAULTS[translator_key]
    aliases = {
        "GEMINI_API_KEY": ("GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GENAI_API_KEY"),
        "OPENAI_API_KEY": ("OPENAI_API_KEY", "CHATGPT_API_KEY"),
        "CLAUDE_API_KEY": ("CLAUDE_API_KEY", "ANTHROPIC_API_KEY"),
        "DEEPSEEK_API_KEY": ("DEEPSEEK_API_KEY",),
        "DASHSCOPE_API_KEY": ("DASHSCOPE_API_KEY", "QWEN_API_KEY"),
    }.get(secret_name, (secret_name,))
    api_key = get_secret(*aliases)
    if not api_key:
        raise RuntimeError(f"缺少翻译密钥 {secret_name}")
    model = model_override.strip() or default_model
    sess = get_http_session()
    if proto == "anthropic":
        r = sess.post(
            f"{base_url}/messages",
            headers={
                "Content-Type": "application/json",
                "x-api-key": api_key,
                "anthropic-version": "2023-06-01",
            },
            json={
                "model": model,
                "max_tokens": 4096,
                "system": system_prompt,
                "messages": [{"role": "user", "content": user_content}],
            },
            timeout=90,
        )
        if not r.ok:
            raise RuntimeError(f"Claude HTTP {r.status_code}: {r.text[:240]}")
        d = r.json()
        txt = "".join(b.get("text", "") for b in d.get("content", []) if b.get("type") == "text")
        u = d.get("usage", {})
        return txt, int(u.get("input_tokens", 0)), int(u.get("output_tokens", 0))
    else:
        r = sess.post(
            f"{base_url}/chat/completions",
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"},
            json={
                "model": model,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_content},
                ],
            },
            timeout=90,
        )
        if not r.ok:
            raise RuntimeError(f"{translator_key} LLM HTTP {r.status_code}: {r.text[:240]}")
        d = r.json()
        txt = d["choices"][0]["message"]["content"]
        u = d.get("usage", {})
        return txt, int(u.get("prompt_tokens", 0)), int(u.get("completion_tokens", 0))


def parse_indexed_translation(raw: str, expected: int) -> Tuple[Dict[int, str], Optional[List[str]]]:
    matched = {}
    unfenced = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw.strip(), flags=re.I).strip()
    candidates = [unfenced]
    m_obj = re.search(r"\{[\s\S]*\}", unfenced)
    if m_obj:
        candidates.append(m_obj.group(0))
    m_arr = re.search(r"\[[\s\S]*\]", unfenced)
    if m_arr:
        candidates.append(m_arr.group(0))
    for cand in candidates:
        try:
            parsed = json.loads(cand)
            items = (
                parsed.get("items")
                if isinstance(parsed, dict)
                else (parsed if isinstance(parsed, list) and all(isinstance(x, dict) and "id" in x for x in parsed) else None)
            )
            if isinstance(items, list):
                for entry in items:
                    idx = int(entry.get("id", -1))
                    val = str(entry.get("text") or entry.get("translation") or "").strip()
                    if 0 <= idx < expected and val:
                        matched[idx] = val
                if len(matched) == expected:
                    return matched, [matched[i] for i in range(expected)]
            arr = parsed if isinstance(parsed, list) else (parsed.get("translations") if isinstance(parsed, dict) else None)
            if isinstance(arr, list) and len(arr) == expected and all(isinstance(x, str) for x in arr):
                return {i: x.strip() for i, x in enumerate(arr)}, [x.strip() for x in arr]
        except Exception:
            pass
    if expected == 1 and unfenced and not unfenced.startswith("{"):
        c = unfenced.strip("\"'")
        return {0: c}, [c]
    return matched, None


def translate_batch_resilient(
    translator_key: str,
    texts: List[str],
    durations: List[float],
    target_lang: str,
    model_override: str,
    custom_prompt: str,
) -> Tuple[List[str], int, int]:
    if translator_key == "free":
        return free_google_translate(texts, target_lang), 0, 0
    en_lang, zh_lang, _, _, _ = LANG_MAP.get(target_lang, LANG_MAP["zh-CN"])
    sys_prompt = (
        f"You are an expert video dubbing scriptwriter translating video subtitles into natural, spoken {en_lang} ({zh_lang}).\n"
        "Rules:\n"
        "1. Make every line sound natural when read aloud by a human voiceover—conversational and easy to follow.\n"
        "2. Keep translations concise to match each item's durationSec.\n"
        "3. NEVER merge or skip items. Translate EVERY input item 1-to-1 preserving its exact numeric id.\n"
        '4. Output ONLY valid JSON: {"items":[{"id":0,"text":"..."}]}. No markdown fences.'
    )
    if custom_prompt.strip():
        sys_prompt += f"\nExtra style instructions: {custom_prompt.strip()}"

    total_in, total_out = 0, 0

    def run_sub(sub_t, sub_d):
        nonlocal total_in, total_out
        payload = json.dumps(
            {"items": [{"id": i, "durationSec": round(sub_d[i], 1), "text": sub_t[i]} for i in range(len(sub_t))]},
            ensure_ascii=False,
        )
        raw, ti, to = call_llm_raw(translator_key, sys_prompt, payload, model_override)
        total_in += ti
        total_out += to
        matched, complete = parse_indexed_translation(raw, len(sub_t))
        if complete is not None:
            return complete
        if 0 < len(matched) < len(sub_t):
            missing = [i for i in range(len(sub_t)) if i not in matched]
            filled = run_sub([sub_t[i] for i in missing], [sub_d[i] for i in missing])
            for k, orig_i in enumerate(missing):
                matched[orig_i] = filled[k]
            return [matched.get(i, sub_t[i]) for i in range(len(sub_t))]
        if len(sub_t) > 1:
            mid = (len(sub_t) + 1) // 2
            return run_sub(sub_t[:mid], sub_d[:mid]) + run_sub(sub_t[mid:], sub_d[mid:])
        return [re.sub(r"^```(?:json)?|```$", "", raw, flags=re.I).strip() or sub_t[0]]

    return run_sub(texts, durations), total_in, total_out


def clean_title_slug(raw: str, max_len: int = 28) -> str:
    first = next((l.strip() for l in str(raw or "").splitlines() if l.strip()), "")
    s = re.sub(r"^(?:标题|主题|文件名|Title|Topic)\s*[:：\-—]\s*", "", first, flags=re.I)
    s = re.sub(r"^[\"'“”‘’《》【】\[\]「」『』]+|[\"'“”‘’《》【】\[\]「」『』]+$", "", s)
    s = re.sub(r"[\\/:*?\"<>|#%{}[\]^`~]", " ", s)
    s = re.sub(r"[。！？!?,，；;：:]+$", "", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s[:max_len].rstrip(" -_，,、")


def summarize_dated_title(orig_title: str, sample_lines: List[str], translator_key: str, target_lang: str, model_override: str) -> str:
    today = datetime.datetime.now().strftime("%Y-%m-%d")
    is_url = orig_title.startswith("http://") or orig_title.startswith("https://")
    snippet = "\n".join(sample_lines[:14])[:1200]
    if translator_key != "free":
        try:
            sys_p = (
                "你是一个视频归档命名助手。请根据视频原标题和前几句字幕，提炼一个简洁、自然、一眼能看懂的中文主题文件名（8～18个字）。"
                "去掉网址、博主名、引号、emoji和标点，保留常见英文简称（如AI、Claude、YouTube、GPT、iPad）。只输出这一行纯文本标题，不要加前缀。"
                if target_lang == "zh-CN"
                else "Summarize the video into a short, clear 4-9 word title for a media library. Output ONLY the clean title."
            )
            user_c = ("" if is_url else f"原标题: {orig_title}\n\n") + f"前几句字幕:\n{snippet}"
            raw, _, _ = call_llm_raw(translator_key, sys_p, user_c, model_override)
            cleaned = clean_title_slug(raw, 26)
            if cleaned:
                return f"{today} {cleaned}"
        except Exception:
            pass
    if not is_url and orig_title:
        tr = clean_title_slug(free_google_translate([orig_title], target_lang)[0], 24)
        if tr:
            return f"{today} {tr}"
    first_good = next((clean_title_slug(x, 22) for x in sample_lines if len(clean_title_slug(x, 22)) >= 4), "外语视频配音")
    return f"{today} {first_good}"


# ----------------- 4. TTS & GPU Batched Voice Cloning -----------------
def probe_duration(file_path: str) -> float:
    r = subprocess.run(["ffmpeg", "-i", file_path], capture_output=True, text=True)
    m = re.search(r"Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)", r.stderr)
    if not m:
        return 0.0
    return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))


def has_video_stream(file_path: str) -> bool:
    r = subprocess.run(["ffmpeg", "-i", file_path], capture_output=True, text=True)
    return "Video:" in (r.stderr or "")


def pick_best_speech_window(segments: List[dict], total_dur: float) -> Tuple[float, float]:
    if not segments:
        return (5.0 if total_dur > 25 else 0.0, min(11.0, max(5.0, total_dur)))
    min_start = min(10.0, total_dur * 0.06) if total_dur > 45 else 0.0
    best_score, best_w = -1.0, (segments[0]["start"], 10.0)
    for i in range(len(segments)):
        st, en = segments[i]["start"], segments[i]["end"]
        speech = max(0.5, en - st)
        for j in range(i + 1, len(segments)):
            nxt = segments[j]
            if nxt["end"] - st > 13.0 or nxt["start"] - en > 1.8:
                break
            en = nxt["end"]
            speech += max(0.5, nxt["end"] - nxt["start"])
            if en - st >= 9.0:
                break
        span = max(1.0, en - st)
        score = (speech / span) * (1.25 if 8 <= span <= 13 else 0.9) * (0.8 if st < min_start else 1.0) * min(12.0, span)
        if score > best_score:
            best_score = score
            best_w = (max(0.0, st), min(12.0, max(6.0, span)))
    return best_w


def normalize_tts_sentence(text: str, lang_name: str) -> str:
    t = re.sub(r"\s+", " ", (text or "").strip())
    if not t:
        return ""
    if lang_name == "Chinese":
        t = re.sub(r"[,，、;；:：\-—]+$", "。", t)
        if not re.search(r"[。！？.!?]$", t):
            t += "。"
    else:
        t = re.sub(r"[,;:]+$", ".", t)
        if not re.search(r"[.!?。！？]$", t):
            t += "."
    return t


def synthesize_qwen3_gpu_clone(model_repo: str, sample_wav: str, items: List[dict], target_lang: str) -> List[int]:
    global _WHISPER_MODEL_CACHE
    import gc
    import torch
    from qwen_tts import Qwen3TTSModel

    if _WHISPER_MODEL_CACHE is not None:
        _WHISPER_MODEL_CACHE = None
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()

    lang_name = LANG_MAP.get(target_lang, LANG_MAP["zh-CN"])[3]
    if model_repo not in _QWEN_CLONE_CACHE:
        log(f"🧬 加载 {model_repo} 到云端 GPU...")
        dtype = torch.bfloat16 if torch.cuda.is_available() and torch.cuda.is_bf16_supported() else torch.float16
        load_kw = {"device_map": "cuda:0" if torch.cuda.is_available() else "cpu", "dtype": dtype}
        try:
            _QWEN_CLONE_CACHE[model_repo] = Qwen3TTSModel.from_pretrained(model_repo, attn_implementation="sdpa", **load_kw)
        except Exception:
            _QWEN_CLONE_CACHE[model_repo] = Qwen3TTSModel.from_pretrained(model_repo, **load_kw)
    model = _QWEN_CLONE_CACHE[model_repo]

    log("🎙️ 提取原博主声纹向量（纯音色 x-vector 模式，绝不先念英文）...")
    voice_prompt = model.create_voice_clone_prompt(ref_audio=sample_wav, x_vector_only_mode=True)

    vram_gb = (torch.cuda.get_device_properties(0).total_memory / 1e9) if torch.cuda.is_available() else 8.0
    batch_size = 20 if vram_gb >= 35 else (12 if vram_gb >= 20 else 6)

    pending = [it for it in items if not (os.path.exists(it["outPath"]) and os.path.getsize(it["outPath"]) > 100)]
    done_total = len(items) - len(pending)
    if done_total > 0:
        log(f"   ♻️ 复用 {done_total}/{len(items)} 句已克隆音频")

    pending.sort(key=lambda x: len((x.get("text") or "").strip()))
    log(f"🚀 开启 GPU 并发批量克隆（待合成 {len(pending)} 句 · 每批同步 {batch_size} 句 · 显存 {vram_gb:.0f}GB）...")

    t_start = time.monotonic()
    completed_now = 0
    skipped = []
    prompt_needs_repeat = None

    def run_gpu_batch(texts_list, langs_list, max_new_toks):
        nonlocal prompt_needs_repeat
        if prompt_needs_repeat is True and isinstance(voice_prompt, list) and len(voice_prompt) == 1:
            vp = voice_prompt * len(texts_list)
            return model.generate_voice_clone(text=texts_list, language=langs_list, voice_clone_prompt=vp, max_new_tokens=max_new_toks)
        try:
            res = model.generate_voice_clone(text=texts_list, language=langs_list, voice_clone_prompt=voice_prompt, max_new_tokens=max_new_toks)
            prompt_needs_repeat = False
            return res
        except Exception:
            if isinstance(voice_prompt, list) and len(voice_prompt) == 1 and len(texts_list) > 1:
                vp = voice_prompt * len(texts_list)
                res = model.generate_voice_clone(text=texts_list, language=langs_list, voice_clone_prompt=vp, max_new_tokens=max_new_toks)
                prompt_needs_repeat = True
                return res
            raise

    for start_idx in range(0, len(pending), batch_size):
        chunk = pending[start_idx : start_idx + batch_size]
        texts = [normalize_tts_sentence(x["text"], lang_name) for x in chunk]
        langs = [lang_name] * len(chunk)
        max_len = max(len(t) for t in texts)
        max_new_tokens = min(512, max(140, int(max_len * 5.0) + 64))

        try:
            with torch.inference_mode():
                wavs, sr = run_gpu_batch(texts, langs, max_new_tokens)
            for item, wav in zip(chunk, wavs):
                arr = np.asarray(wav, dtype=np.float32).reshape(-1)
                if arr.size < 200:
                    skipped.append(item["id"])
                    continue
                tmp = item["outPath"] + ".tmp.wav"
                sf.write(tmp, np.clip(arr, -1.0, 1.0), int(sr), subtype="PCM_16")
                os.replace(tmp, item["outPath"])
        except Exception as batch_err:
            log(f"   ⚠️ 本批并发异常 ({str(batch_err)[:110]})，改单句重试...")
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
            for item, txt in zip(chunk, texts):
                try:
                    with torch.inference_mode():
                        wavs, sr = model.generate_voice_clone(
                            text=txt,
                            language=lang_name,
                            voice_clone_prompt=voice_prompt,
                            max_new_tokens=min(480, max(140, int(len(txt) * 5.0) + 64)),
                        )
                    arr = np.asarray(wavs[0], dtype=np.float32).reshape(-1)
                    tmp = item["outPath"] + ".tmp.wav"
                    sf.write(tmp, np.clip(arr, -1.0, 1.0), int(sr), subtype="PCM_16")
                    os.replace(tmp, item["outPath"])
                except Exception:
                    skipped.append(item["id"])

        completed_now += len(chunk)
        elapsed = time.monotonic() - t_start
        rate = completed_now / max(elapsed, 0.1)
        eta = (len(pending) - completed_now) / max(rate, 0.01)
        log(f"   ✅ GPU 克隆进度：{done_total + completed_now}/{len(items)} 句（均速 {rate:.1f} 句/秒 · 预计还剩 {format_eta(eta)}）")

    return skipped


def wrap_pcm_wav(pcm_bytes: bytes, sample_rate: int = 24000) -> bytes:
    header = struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF", 36 + len(pcm_bytes), b"WAVE", b"fmt ", 16, 1, 1,
        sample_rate, sample_rate * 2, 2, 16, b"data", len(pcm_bytes),
    )
    return header + pcm_bytes


def synthesize_cloud_one(
    voice_engine: str,
    voice_id: str,
    text: str,
    out_base: str,
    target_lang: str,
    speed: float = 1.0,
) -> str:
    sess = get_http_session()
    if voice_engine == "volcengine":
        vkey = get_secret("VOLC_API_KEY", "VOLCENGINE_API_KEY", "DOUBAO_API_KEY")
        use_tts30 = "_v3_uranus_bigtts" in voice_id or os.environ.get("VOLC_RESOURCE_ID", "doubao-seed-tts-3.0") in ("doubao-seed-tts-3.0", "seed-tts-3.0")
        if use_tts30:
            if not vkey:
                raise RuntimeError("缺少 VOLC_API_KEY")
            lang_code = LANG_MAP.get(target_lang, LANG_MAP["zh-CN"])[4]
            url30 = f"https://voice.cn-beijing.volces.com/api/v3/text-to-speech/{voice_id}/streaming"
            clamped_speed = round(min(1.35, max(0.8, float(speed or 1.0))), 2)
            for attempt in range(5):
                r = sess.post(
                    url30,
                    headers={"Content-Type": "application/json", "X-Api-Key": vkey, "X-Request-Id": str(uuid.uuid4())},
                    json={
                        "text": text,
                        "model_id": "doubao-seed-tts-3.0",
                        "language_code": lang_code,
                        "output_format": {"format": "mp3", "sample_rate": 24000, "bit_rate": 160000},
                        "voice_settings": {"speed": clamped_speed, "volume": 1.0, "pitch": 0},
                    },
                    timeout=60,
                )
                if r.status_code == 429 and attempt < 4:
                    time.sleep(0.5 * (2 ** attempt))
                    continue
                if not r.ok:
                    raise RuntimeError(f"豆包 3.0 HTTP {r.status_code}: {r.text[:220]}")
                chunks = []
                for line in r.text.splitlines():
                    line = line.strip()
                    if not line:
                        continue
                    obj = json.loads(line)
                    if obj.get("event") == "error" or obj.get("error"):
                        err = obj.get("error") or {}
                        raise RuntimeError(f"豆包 3.0 错误 [{err.get('code')}]: {err.get('message')}")
                    b64 = obj.get("audio") or obj.get("data")
                    if b64:
                        chunks.append(base64.b64decode(b64))
                if not chunks:
                    raise RuntimeError(f"豆包 3.0 未返回音频：{r.text[:180]}")
                out = out_base + ".mp3"
                with open(out, "wb") as f:
                    f.write(b"".join(chunks))
                return out
        # 2.0 fallback
        headers = {"Content-Type": "application/json", "X-Api-Resource-Id": "seed-tts-2.0", "X-Api-Request-Id": str(uuid.uuid4())}
        if vkey:
            headers["X-Api-Key"] = vkey
        else:
            headers["X-Api-App-Id"] = get_secret("VOLC_APP_ID")
            headers["X-Api-Access-Key"] = get_secret("VOLC_ACCESS_TOKEN")
        r = sess.post(
            "https://openspeech.bytedance.com/api/v3/tts/unidirectional",
            headers=headers,
            json={"user": {"uid": "earsub-cli"}, "req_params": {"text": text, "speaker": voice_id, "audio_params": {"format": "mp3", "sample_rate": 24000}}},
            timeout=60,
        )
        if not r.ok:
            raise RuntimeError(f"豆包 2.0 HTTP {r.status_code}: {r.text[:220]}")
        chunks = [base64.b64decode(json.loads(l)["data"]) for l in r.text.splitlines() if l.strip() and json.loads(l).get("data")]
        out = out_base + ".mp3"
        with open(out, "wb") as f:
            f.write(b"".join(chunks))
        return out

    if voice_engine == "gemini":
        api_key = get_secret("GEMINI_API_KEY", "GOOGLE_API_KEY")
        r = sess.post(
            "https://generativelanguage.googleapis.com/v1beta/interactions",
            headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
            json={
                "model": "gemini-3.8-flash-lite-tts",
                "input": [{"type": "user_input", "content": [{"type": "text", "text": text}]}],
                "response_format": {"type": "audio"},
                "generation_config": {"speech_config": [{"voice": voice_id or "Kore"}]},
            },
            timeout=60,
        )
        r.raise_for_status()
        d = r.json()
        b64, mime = None, "audio/wav"
        for col in (d.get("steps"), d.get("outputs")):
            for it in (col or []):
                for p in ([it] + (it.get("content") or [] if isinstance(it.get("content"), list) else [])):
                    if isinstance(p, dict) and p.get("type") == "audio" and p.get("data"):
                        b64, mime = p["data"], p.get("mime_type", mime)
                        break
        raw = base64.b64decode(b64)
        if ("l16" in mime.lower() or "pcm" in mime.lower()) and not raw.startswith(b"RIFF"):
            raw = wrap_pcm_wav(raw, 24000)
        out = out_base + ".wav"
        with open(out, "wb") as f:
            f.write(raw)
        return out

    if voice_engine == "openai":
        api_key = get_secret("OPENAI_API_KEY")
        r = sess.post(
            "https://api.openai.com/v1/chat/completions",
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"},
            json={
                "model": "gpt-audio-mini",
                "modalities": ["text", "audio"],
                "audio": {"voice": voice_id or "nova", "format": "mp3"},
                "messages": [
                    {"role": "system", "content": "Read the user text aloud verbatim, naturally and clearly."},
                    {"role": "user", "content": text},
                ],
            },
            timeout=60,
        )
        r.raise_for_status()
        raw = base64.b64decode(r.json()["choices"][0]["message"]["audio"]["data"])
        out = out_base + ".mp3"
        with open(out, "wb") as f:
            f.write(raw)
        return out

    import edge_tts
    out = out_base + ".mp3"
    async def _run():
        await edge_tts.Communicate(text, voice_id or "zh-CN-XiaoxiaoNeural").save(out)
    loop = asyncio.new_event_loop()
    try:
        loop.run_until_complete(_run())
    finally:
        loop.close()
    return out


# ----------------- 5. Zero-Overlap 24kHz Mixer & Muxer -----------------
def compute_adaptive_rate(audio_dur: float, start_s: float, end_s: float, next_start: Optional[float], base_speed=1.0, max_speed=1.45) -> float:
    if audio_dur <= 0:
        return base_speed
    natural = max(0.6, end_s - start_s)
    gap = min(0.6, max(0.0, next_start - end_s - 0.1)) if (next_start is not None and next_start > end_s) else 0.4
    avail = natural + gap
    if audio_dur / base_speed <= avail:
        return round(base_speed, 3)
    return round(min(max(audio_dur / avail, base_speed), max(base_speed, max_speed)), 3)


def decode_pcm_24k(audio_path: str, rate: float = 1.0) -> Tuple[np.ndarray, bool]:
    """Decode an audio clip to 24kHz mono int16 PCM. Returns (samples, used_in_memory)."""
    clamped = min(2.0, max(0.5, rate))
    if abs(clamped - 1.0) <= 0.015:
        try:
            data, sr = sf.read(audio_path, dtype="int16", always_2d=True)
            if sr == MIX_SAMPLE_RATE and data.size > 0:
                if data.shape[1] == 1:
                    return np.ascontiguousarray(data[:, 0]), True
                mono = np.mean(data.astype(np.float32), axis=1)
                return np.clip(mono, -32768, 32767).astype(np.int16), True
        except Exception:
            pass

    cmd = ["ffmpeg", "-nostdin", "-loglevel", "error", "-threads", "1", "-y", "-i", audio_path]
    if abs(clamped - 1.0) > 0.015:
        cmd += ["-filter:a", f"atempo={clamped:.3f}"]
    cmd += ["-ar", str(MIX_SAMPLE_RATE), "-ac", "1", "-f", "s16le", "pipe:1"]
    res = subprocess.run(cmd, capture_output=True)
    if res.returncode != 0:
        raise RuntimeError(f"ffmpeg decode failed: {res.stderr.decode(errors='ignore')[-200:]}")
    return np.frombuffer(res.stdout, dtype=np.int16).copy(), False


def extract_orig_audio_24k_pcm(video_path: str, work_dir: str) -> np.ndarray:
    """Extract original media audio once to cached 24kHz mono s16le PCM (~1.5s for 30-min video)."""
    cache_path = os.path.join(work_dir, "orig_audio_24k.s16")
    if os.path.exists(cache_path) and os.path.getsize(cache_path) > 1024:
        return np.fromfile(cache_path, dtype=np.int16)
    cmd = [
        "ffmpeg", "-nostdin", "-loglevel", "error", "-y",
        "-i", video_path, "-vn",
        "-ar", str(MIX_SAMPLE_RATE), "-ac", "1", "-f", "s16le", cache_path,
    ]
    res = subprocess.run(cmd, capture_output=True)
    if res.returncode != 0 or not os.path.exists(cache_path):
        return np.zeros(0, dtype=np.int16)
    return np.fromfile(cache_path, dtype=np.int16)


def assemble_and_mix_pcm(
    positioned: List[dict],
    total_dur: float,
    orig_pcm: Optional[np.ndarray] = None,
    duck_volume: float = 0.0,
) -> Tuple[Dict[int, Tuple[float, float]], np.ndarray]:
    gap_samples = int(0.08 * MIX_SAMPLE_RATE)
    fade_samples = int(0.02 * MIX_SAMPLE_RATE)
    scheduled = []
    cursor = 0
    for item in positioned:
        ideal = max(0, int(round(item["startSec"] * MIX_SAMPLE_RATE)))
        start_s = ideal if cursor == 0 else max(ideal, cursor + gap_samples)
        end_s = start_s + len(item["samples"])
        scheduled.append((item, start_s, end_s))
        cursor = end_s

    orig_len = len(orig_pcm) if orig_pcm is not None else 0
    final_end = max(total_dur, cursor / MIX_SAMPLE_RATE, orig_len / MIX_SAMPLE_RATE)
    total_samples = max(MIX_SAMPLE_RATE, int(np.ceil((final_end + 0.5) * MIX_SAMPLE_RATE)))
    timeline = np.zeros(total_samples, dtype=np.float32)

    # Vectorized NumPy background audio ducking (replaces slow ffmpeg 48kHz stereo amix!)
    if orig_pcm is not None and orig_len > 0 and duck_volume > 0.005:
        n_copy = min(total_samples, orig_len)
        timeline[:n_copy] = (orig_pcm[:n_copy].astype(np.float32) / 32768.0) * float(duck_volume)

    placed = {}
    fade_in = np.linspace(0.0, 1.0, fade_samples, dtype=np.float32)
    fade_out = np.linspace(1.0, 0.0, fade_samples, dtype=np.float32)

    for item, start_s, end_s in scheduled:
        arr = item["samples"].astype(np.float32) / 32768.0
        n = len(arr)
        if n > fade_samples * 2:
            arr[:fade_samples] *= fade_in
            arr[-fade_samples:] *= fade_out
        end_clip = min(total_samples, start_s + n)
        timeline[start_s:end_clip] += arr[: end_clip - start_s]
        placed[item["id"]] = (round(start_s / MIX_SAMPLE_RATE, 3), round(end_s / MIX_SAMPLE_RATE, 3))

    pcm = (np.clip(timeline, -0.98, 0.98) * 32767.0).astype(np.int16)
    return placed, pcm


def encode_parallel_aac_adts(pcm_int16: np.ndarray, work_dir: str, tag_slug: str) -> str:
    """
    Parallel multi-core fast AAC-LC encoding split on exact 1024-sample AAC frame boundaries.
    100% gapless ADTS frame concatenation -> instant `-c:a copy -bsf:a aac_adtstoasc` MP4 mux!
    """
    n_samples = len(pcm_int16)
    n_workers = min(4, max(2, os.cpu_count() or 2))
    if n_samples < MIX_SAMPLE_RATE * 45:
        n_workers = 1

    # Compute exact 1024-sample-aligned boundaries
    bounds = [0]
    for i in range(1, n_workers):
        cut = ((n_samples * i // n_workers) // 1024) * 1024
        if cut > bounds[-1] and cut < n_samples:
            bounds.append(cut)
    bounds.append(n_samples)

    chunk_jobs = []
    for i in range(len(bounds) - 1):
        s_path = os.path.join(work_dir, f"aac_in_{tag_slug}_{i}.s16")
        a_path = os.path.join(work_dir, f"aac_out_{tag_slug}_{i}.aac")
        pcm_int16[bounds[i] : bounds[i + 1]].tofile(s_path)
        chunk_jobs.append((s_path, a_path))

    def _enc_one(pair):
        s_path, a_path = pair
        cmd = [
            "ffmpeg", "-nostdin", "-loglevel", "error", "-threads", "1", "-y",
            "-f", "s16le", "-ar", str(MIX_SAMPLE_RATE), "-ac", "1", "-i", s_path,
            "-c:a", "aac", "-aac_coder", "fast", "-b:a", "128k", "-f", "adts", a_path,
        ]
        subprocess.check_call(cmd)
        return a_path

    if len(chunk_jobs) == 1:
        _enc_one(chunk_jobs[0])
    else:
        with concurrent.futures.ThreadPoolExecutor(max_workers=len(chunk_jobs)) as ex:
            list(ex.map(_enc_one, chunk_jobs))

    merged_aac = os.path.join(work_dir, f"mixed_{tag_slug}.aac")
    with open(merged_aac, "wb") as wf:
        for s_path, a_path in chunk_jobs:
            with open(a_path, "rb") as rf:
                shutil.copyfileobj(rf, wf)
            try:
                os.remove(s_path)
                os.remove(a_path)
            except OSError:
                pass
    return merged_aac


def spoken_text_weight(text: str, target_lang: str = "zh-CN") -> float:
    t = (text or "").strip()
    if not t:
        return 1.0
    if target_lang.startswith("zh"):
        cjk = len(re.findall(r"[\u4e00-\u9fff]", t))
        eng_words = len(re.findall(r"[A-Za-z0-9]+", t))
        punct = len(re.findall(r"[，。！？、；：,.!?;:]", t))
        return max(1.0, cjk + eng_words * 1.55 + punct * 0.35)
    return max(1.0, len(t) * 0.35)


def estimate_doubao_speed(text: str, avail_sec: float, target_lang: str = "zh-CN") -> float:
    """Pre-compute native Doubao 3.0 speed (1.00..1.30) to eliminate robotic post-hoc atempo!"""
    if avail_sec <= 0.5:
        return 1.0
    units = spoken_text_weight(text, target_lang)
    # Live-calibrated 团子/小天 3.0 rate (~4.85 Chinese spoken units/sec)
    rate_per_sec = 4.85 if target_lang.startswith("zh") else 13.5
    est_sec = units / rate_per_sec
    if est_sec <= avail_sec * 1.04:
        return 1.0
    return round(min(1.30, max(1.04, est_sec / avail_sec)), 2)


def join_paragraph_text(lines: List[str], target_lang: str = "zh-CN") -> str:
    cleaned = []
    for raw in lines:
        t = (raw or "").strip()
        if not t:
            continue
        if target_lang.startswith("zh") and not re.search(r"[。！？!?，,；;：:]$", t):
            t += "，"
        cleaned.append(t)
    if not cleaned:
        return ""
    joined = ("".join(cleaned) if target_lang.startswith("zh") else " ".join(cleaned)).strip()
    if target_lang.startswith("zh") and joined.endswith(("，", ",")):
        joined = joined[:-1] + "。"
    return joined


def build_speech_paragraphs(
    segments: List[dict],
    max_dur: float = 14.0,
    max_segs: int = 4,
    max_gap: float = 0.75,
) -> List[dict]:
    """
    Group consecutive continuous-speech segments into natural 10-14s spoken paragraphs
    so Doubao 3.0 speaks with smooth podcast prosody while cutting HTTP requests by ~70%!
    """
    paras: List[dict] = []
    cur: List[dict] = []
    for seg in segments:
        if not cur:
            cur = [seg]
            continue
        gap = seg["start"] - cur[-1]["end"]
        cand_dur = seg["end"] - cur[0]["start"]
        if gap >= max_gap or len(cur) >= max_segs or cand_dur > max_dur:
            paras.append({
                "id": len(paras),
                "start": cur[0]["start"],
                "end": cur[-1]["end"],
                "segs": cur,
            })
            cur = [seg]
        else:
            cur.append(seg)
    if cur:
        paras.append({
            "id": len(paras),
            "start": cur[0]["start"],
            "end": cur[-1]["end"],
            "segs": cur,
        })
    return paras


def fmt_srt_ts(sec: float) -> str:
    sec = max(0.0, sec)
    h = int(sec // 3600)
    m = int((sec % 3600) // 60)
    s = int(sec % 60)
    ms = min(999, int(round((sec - int(sec)) * 1000)))
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def write_srt_from_units(
    units: List[dict],
    translations: Dict[int, str],
    placed: Dict[int, Tuple[float, float]],
    out_srt: str,
    target_lang: str = "zh-CN",
):
    """Write crisp 1-line short subtitles synced proportionally inside each placed audio unit."""
    blocks = []
    seq = 0
    for u in units:
        u_start, u_end = placed.get(u["id"], (u["start"], u["end"]))
        u_end = max(u_start + 0.35, u_end)
        segs = u.get("segs") or [u]
        active = []
        for s in segs:
            txt = (translations.get(s["id"]) or s.get("sourceText") or "").strip()
            if txt:
                active.append((s, txt, spoken_text_weight(txt, target_lang)))
        if not active:
            continue
        if len(active) == 1:
            seq += 1
            blocks.append(f"{seq}\n{fmt_srt_ts(u_start)} --> {fmt_srt_ts(u_end)}\n{active[0][1]}")
            continue
        total_w = sum(x[2] for x in active) or 1.0
        span = max(0.35 * len(active), u_end - u_start)
        cur_t = u_start
        for idx, (_, txt, w) in enumerate(active):
            seg_end = u_end if idx == len(active) - 1 else min(u_end, cur_t + span * (w / total_w))
            seg_end = max(cur_t + 0.35, seg_end)
            seq += 1
            blocks.append(f"{seq}\n{fmt_srt_ts(cur_t)} --> {fmt_srt_ts(seg_end)}\n{txt}")
            cur_t = seg_end
    with open(out_srt, "w", encoding="utf-8") as f:
        f.write("\n\n".join(blocks) + "\n")


def ensure_linux_rclone() -> str:
    found = shutil.which("rclone")
    if found:
        return found
    import platform, zipfile
    arch = "arm64" if platform.machine().lower() in ("aarch64", "arm64") else "amd64"
    log("📦 正在 Colab 机房秒装 rclone（用于极速内网直传 Google Drive）...")
    zip_path = "/tmp/rc.zip"
    subprocess.check_call(
        ["curl", "-fsSL", f"https://downloads.rclone.org/rclone-current-linux-{arch}.zip", "-o", zip_path],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    dst_bin = "/usr/local/bin/rclone"
    with zipfile.ZipFile(zip_path, "r") as zf:
        member = next(n for n in zf.namelist() if n.endswith("/rclone"))
        with zf.open(member) as src, open(dst_bin, "wb") as dst:
            shutil.copyfileobj(src, dst)
    os.chmod(dst_bin, 0o755)
    os.remove(zip_path)
    return dst_bin


def upload_via_rclone_direct(local_file: str, remote_dir: str, conf_path: str) -> float:
    rclone_bin = ensure_linux_rclone()
    fname = os.path.basename(local_file)
    dst = f"{remote_dir.rstrip('/')}/{fname}"
    mb = os.path.getsize(local_file) / (1024 * 1024)
    log(f"⚡ [Google 机房内网直传] 正在将 {fname} ({mb:.1f} MB) 直传至 {dst} ...")
    t0 = time.monotonic()
    res = subprocess.run(
        [
            rclone_bin,
            "--config", conf_path,
            "copyto", local_file, dst,
            "--drive-chunk-size", "128M",
            "--transfers", "4",
        ],
        capture_output=True,
        text=True,
    )
    if res.returncode != 0:
        raise RuntimeError(f"rclone 直传失败：{(res.stderr or res.stdout)[-300:]}")
    dt = time.monotonic() - t0
    speed = mb / max(dt, 0.1)
    log(f"   ✅ 机房内网直传完成！{fname} ({mb:.1f} MB) 仅用 {dt:.1f} 秒（{speed:.1f} MB/s）")
    return dt


def mix_and_mux(
    video_path: str,
    audio_source_path: str,
    units: List[dict],
    translations: Dict[int, str],
    unit_audio_paths: Dict[int, str],
    total_dur: float,
    work_dir: str,
    out_dir: str,
    file_base: str,
    original_volume: float,
    output_mp4: bool,
    output_mp3: bool,
    burn_subtitles: bool,
    audio_only_return: bool = False,
    target_lang: str = "zh-CN",
) -> dict:
    t_mix = time.monotonic()
    log(f"🎛️ [{file_base}] 正在内存极速解码 + 零重叠 24kHz 混音 + 多核并行快编码...")

    # 1. Pure-C in-memory decode via libsndfile (~0.3s for 100 paragraphs!)
    t_dec = time.monotonic()
    valid_units = [(idx, u, unit_audio_paths[u["id"]]) for idx, u in enumerate(units) if u["id"] in unit_audio_paths]
    pcm_1x: Dict[int, np.ndarray] = {}
    mem_cnt = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
        futs = {ex.submit(decode_pcm_24k, ap, 1.0): u["id"] for _, u, ap in valid_units}
        for fut in concurrent.futures.as_completed(futs):
            arr, used_mem = fut.result()
            pcm_1x[futs[fut]] = arr
            if used_mem:
                mem_cnt += 1
    dt_dec = time.monotonic() - t_dec

    # 2. Check adaptive overflow; thanks to native Doubao speed, only rare overflow clips need atempo!
    t_tempo = time.monotonic()
    redecode_jobs = []
    running_cursor = 0.0
    for idx, u, apath in valid_units:
        samples = pcm_1x.get(u["id"])
        if samples is None:
            continue
        adur = len(samples) / float(MIX_SAMPLE_RATE)
        eff_start = u["start"] if running_cursor == 0 else max(u["start"], running_cursor + 0.08)
        eff_end = max(eff_start + 0.6, u["end"])
        nxt_start = units[idx + 1]["start"] if idx + 1 < len(units) else None
        rate = compute_adaptive_rate(adur, eff_start, eff_end, nxt_start)
        est_dur = (adur / rate) if adur > 0 else 0.0
        running_cursor = eff_start + est_dur
        if abs(rate - 1.0) > 0.04:
            redecode_jobs.append((u["id"], apath, rate))

    if redecode_jobs:
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
            futs = {ex.submit(decode_pcm_24k, ap, rt): uid for uid, ap, rt in redecode_jobs}
            for fut in concurrent.futures.as_completed(futs):
                arr, _ = fut.result()
                pcm_1x[futs[fut]] = arr
    dt_tempo = time.monotonic() - t_tempo

    positioned = [
        {"id": u["id"], "startSec": u["start"], "endSec": u["end"], "samples": pcm_1x[u["id"]]}
        for _, u, _ in valid_units
        if u["id"] in pcm_1x
    ]

    # 3. Single-pass in-memory NumPy mix (zero 80MB WAV write!) + synced short SRT
    t_blend = time.monotonic()
    duck = max(0.0, min(1.0, float(original_volume)))
    orig_pcm = extract_orig_audio_24k_pcm(audio_source_path, work_dir) if duck > 0.005 else None
    tag_slug = hashlib.md5(file_base.encode("utf-8")).hexdigest()[:8]
    placed, mixed_pcm = assemble_and_mix_pcm(positioned, total_dur, orig_pcm=orig_pcm, duck_volume=duck)
    srt_local = f"{work_dir}/subs_{tag_slug}.srt"
    write_srt_from_units(units, translations, placed, srt_local, target_lang=target_lang)
    dt_blend = time.monotonic() - t_blend

    os.makedirs(out_dir, exist_ok=True)
    result_entry = {"fileBase": file_base, "files": [], "audioFile": None, "srtFile": None}

    # 4. Multi-core parallel fast AAC encoding (gapless 1024-sample ADTS split -> instant copy mux!)
    t_enc = time.monotonic()
    merged_aac = encode_parallel_aac_adts(mixed_pcm, work_dir, tag_slug) if (audio_only_return or output_mp4) else None
    dt_enc = time.monotonic() - t_enc

    if audio_only_return:
        t_mux = time.monotonic()
        out_m4a = os.path.join(out_dir, f"{file_base}.m4a")
        out_srt = os.path.join(out_dir, f"{file_base}.srt")
        cmd = [
            "ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-i", merged_aac,
            "-c:a", "copy", "-bsf:a", "aac_adtstoasc", "-movflags", "+faststart", out_m4a,
        ]
        subprocess.check_call(cmd)
        shutil.copy2(srt_local, out_srt)
        dt_mux = time.monotonic() - t_mux
        mb = os.path.getsize(out_m4a) / (1024 * 1024)
        log(
            f"   ✅ 极速输出配音轨：{out_m4a} ({mb:.1f} MB)｜总混音 {time.monotonic() - t_mix:.1f}s"
            f"（解码 {mem_cnt}/{len(valid_units)} {dt_dec:.1f}s · 变速 {len(redecode_jobs)} {dt_tempo:.1f}s · 混音 {dt_blend:.1f}s · AAC并编 {dt_enc:.1f}s · 封装 {dt_mux:.1f}s）"
        )
        result_entry["audioFile"] = out_m4a
        result_entry["srtFile"] = out_srt
        result_entry["files"] = [out_m4a, out_srt]
        return result_entry

    if output_mp4:
        t_mux = time.monotonic()
        dst = os.path.join(out_dir, f"{file_base}.mp4")
        if burn_subtitles:
            style = "FontName=Noto Sans CJK SC,FontSize=24,Bold=1,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BackColour=&H90000000,BorderStyle=4,Outline=1,Shadow=0,MarginV=24"
            cmd = [
                "ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-i", video_path, "-i", merged_aac,
                "-vf", f"subtitles={os.path.basename(srt_local)}:force_style='{style}'",
                "-map", "0:v:0", "-map", "1:a:0",
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p",
                "-c:a", "copy", "-bsf:a", "aac_adtstoasc", "-movflags", "+faststart", dst,
            ]
            subprocess.check_call(cmd, cwd=work_dir)
        else:
            cmd = [
                "ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-i", video_path, "-i", merged_aac, "-i", srt_local,
                "-map", "0:v:0", "-map", "1:a:0", "-map", "2:0",
                "-c:v", "copy", "-c:a", "copy", "-bsf:a", "aac_adtstoasc",
                "-c:s", "mov_text", "-disposition:s:0", "default+forced",
                "-metadata:s:s:0", "language=zho", "-metadata:s:s:0", "title=中文",
                "-movflags", "+faststart", dst,
            ]
            subprocess.check_call(cmd)
        dt_mux = time.monotonic() - t_mux
        mb = os.path.getsize(dst) / (1024 * 1024)
        log(
            f"   ✅ 生成 MP4：{dst} ({mb:.1f} MB)｜总混音封装仅 {time.monotonic() - t_mix:.1f}s"
            f"（解码 {mem_cnt}/{len(valid_units)} {dt_dec:.1f}s · 变速 {len(redecode_jobs)} {dt_tempo:.1f}s · 混音 {dt_blend:.1f}s · AAC并编 {dt_enc:.1f}s · 封装 {dt_mux:.1f}s）"
        )
        result_entry["files"].append(dst)

    if output_mp3:
        dst_mp3 = os.path.join(out_dir, f"{file_base}.mp3")
        raw_s16 = os.path.join(work_dir, f"mp3_in_{tag_slug}.s16")
        mixed_pcm.tofile(raw_s16)
        cmd = [
            "ffmpeg", "-nostdin", "-loglevel", "error", "-y",
            "-f", "s16le", "-ar", str(MIX_SAMPLE_RATE), "-ac", "1", "-i", raw_s16,
            "-c:a", "libmp3lame", "-b:a", "128k", dst_mp3,
        ]
        subprocess.check_call(cmd)
        try:
            os.remove(raw_s16)
        except OSError:
            pass
        mb = os.path.getsize(dst_mp3) / (1024 * 1024)
        log(f"   ✅ 生成 MP3：{dst_mp3} ({mb:.1f} MB)")
        result_entry["files"].append(dst_mp3)

    if merged_aac and os.path.exists(merged_aac):
        try:
            os.remove(merged_aac)
        except OSError:
            pass

    return result_entry


def parse_variant_spec(spec: str) -> dict:
    """
    Format: '<label>=<mode>:<voice_or_model>'
    Examples:
      '豆包3.0-深夜播客=volcengine:multi_male_shenyeboke_v3_uranus_bigtts'
      '豆包3.0-团子=volcengine:multi_female_tuanzi_v3_uranus_bigtts'
      '原声克隆-Qwen3=clone:1.7b'
    """
    if "=" in spec:
        label, rest = spec.split("=", 1)
    else:
        label, rest = "", spec
    engine, voice = rest.split(":", 1) if ":" in rest else (rest, "")
    return {"label": label.strip(), "engine": engine.strip(), "voice": voice.strip()}


def process_video(
    url: str,
    variants: List[dict],
    translator_key: str,
    llm_model: str,
    target_lang: str,
    out_dir: str,
    force_asr: bool,
    original_volume: float,
    output_mp4: bool,
    output_mp3: bool,
    burn_subtitles: bool,
    audio_only_return: bool = False,
    rclone_gdrive_dir: str = "",
    title_suffix: str = "",
) -> dict:
    t_job = time.monotonic()
    job_hash = hashlib.sha256(url.encode("utf-8")).hexdigest()[:12]
    work_dir = f"/content/earsub_work/{job_hash}"
    os.makedirs(work_dir, exist_ok=True)

    log("=" * 66)
    log(f"🎬 开始处理：{url}" + (" [极速纯音频回传模式]" if audio_only_return else " [满配极限提速模式]"))
    log("=" * 66)

    # 1. Split Audio-First Download (2s) + Background Parallel 1080p Video Download (0s perceived!)
    orig_title = url
    audio_exts = (".m4a", ".mp3", ".opus", ".wav", ".aac")
    video_exts = (".mp4", ".mkv", ".webm", ".mov")
    media_exts = audio_exts + video_exts

    existing_vid = [f for f in os.listdir(work_dir) if f.startswith("source.") and f.lower().endswith(video_exts)]
    existing_aud = [f for f in os.listdir(work_dir) if f.startswith(("audio_src.", "source.")) and f.lower().endswith(media_exts)]

    video_dl_pool = None
    video_dl_future = None
    title_probe_pool = None
    title_probe_future = None

    def _download_full_video() -> str:
        t_v = time.monotonic()
        cmd_v = [
            "yt-dlp", "--no-playlist", "-N", "8",
            "-f", "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b",
            "--merge-output-format", "mp4",
            "-o", f"{work_dir}/source.%(ext)s",
            url,
        ]
        dl_v = subprocess.run(cmd_v, capture_output=True, text=True)
        if dl_v.returncode != 0:
            raise RuntimeError(f"后台原视频下载失败：{(dl_v.stderr or dl_v.stdout)[-300:]}")
        vfiles = [f for f in os.listdir(work_dir) if f.startswith("source.") and f.lower().endswith(video_exts)]
        vp = os.path.join(work_dir, vfiles[0])
        mb = os.path.getsize(vp) / (1024 * 1024)
        log(f"⬇️ [后台并行] 1080p 原视频已就绪 ({mb:.1f} MB，耗时 {time.monotonic() - t_v:.1f}s，未阻塞主流程)")
        return vp

    if existing_vid:
        video_path = os.path.join(work_dir, existing_vid[0])
        audio_path = video_path
        log(f"♻️ 复用已下载视频：{existing_vid[0]}")
    else:
        # Probe title concurrently while grabbing lightweight audio + subs!
        title_probe_pool = concurrent.futures.ThreadPoolExecutor(max_workers=1)
        title_probe_future = title_probe_pool.submit(
            lambda: subprocess.run(["yt-dlp", "--no-playlist", "--print", "%(title)s", url], capture_output=True, text=True)
        )

        if existing_aud:
            audio_path = os.path.join(work_dir, existing_aud[0])
            log(f"♻️ 复用已下载音频：{existing_aud[0]}")
        else:
            t_dl_a = time.monotonic()
            dl_cmd = [
                "yt-dlp", "--no-playlist", "-N", "8",
                "-f", "ba[ext=m4a]/ba/b",
                "-o", f"{work_dir}/audio_src.%(ext)s",
            ]
            if not force_asr:
                dl_cmd += ["--write-subs", "--write-auto-subs", "--sub-format", "vtt", "--convert-subs", "vtt"]
            dl_cmd.append(url)
            dl = subprocess.run(dl_cmd, capture_output=True, text=True)
            if dl.returncode != 0:
                raise RuntimeError(f"yt-dlp 音轨下载失败：{(dl.stderr or dl.stdout)[-300:]}")
            afiles = [f for f in os.listdir(work_dir) if f.startswith("audio_src.") and f.lower().endswith(media_exts)]
            audio_path = os.path.join(work_dir, afiles[0])
            log(f"⚡ 音轨+字幕先行就绪：{afiles[0]} ({os.path.getsize(audio_path) / (1024 * 1024):.1f} MB，仅用 {time.monotonic() - t_dl_a:.1f}s)")

        # Verify via ffmpeg if audio_src actually contains a video stream (Twitter audio-only uses .mp4 container!)
        if has_video_stream(audio_path):
            video_path = audio_path
        elif (not audio_only_return) and output_mp4:
            video_path = ""
            video_dl_pool = concurrent.futures.ThreadPoolExecutor(max_workers=1)
            video_dl_future = video_dl_pool.submit(_download_full_video)
        else:
            video_path = audio_path

        try:
            t_res = title_probe_future.result(timeout=15)
            if t_res.returncode == 0 and t_res.stdout.strip():
                orig_title = t_res.stdout.strip().splitlines()[0]
                log(f"📌 原标题：{orig_title[:100]}")
        except Exception:
            pass
        if title_probe_pool is not None:
            title_probe_pool.shutdown(wait=False)

    total_dur = probe_duration(audio_path)
    log(f"⏱️ 媒体时长：{total_dur:.1f} 秒 ({total_dur / 60:.1f} 分钟)")

    # Pre-extract cached 24kHz background PCM in background if ducking is enabled
    orig_pcm_pool = None
    if original_volume > 0.005:
        orig_pcm_pool = concurrent.futures.ThreadPoolExecutor(max_workers=1)
        orig_pcm_pool.submit(extract_orig_audio_24k_pcm, audio_path, work_dir)

    # 2. Subtitles or Turbo GPU Whisper (faster-whisper INT8 -> SDPA fallback)
    seg_ckpt = f"{work_dir}/segments.json"
    if os.path.exists(seg_ckpt):
        segments = json.load(open(seg_ckpt, "r", encoding="utf-8"))
        log(f"♻️ 复用字幕断点：{len(segments)} 个短句分段")
    else:
        cues = []
        if not force_asr:
            tgt_prefix = target_lang.split("-")[0].lower()
            vtts = [f for f in os.listdir(work_dir) if f.lower().endswith(".vtt")]
            pick = next((f for f in vtts if f".{tgt_prefix}" not in f.lower()), vtts[0] if vtts else None)
            if pick:
                cues = parse_vtt_or_srt(open(os.path.join(work_dir, pick), "r", encoding="utf-8").read())
                if cues:
                    log(f"📝 复用原视频软字幕（{len(cues)} 条，免 GPU 听写！）")
        if not cues:
            audio_16k = f"{work_dir}/audio_16k.wav"
            subprocess.check_call(
                ["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-i", audio_path, "-vn", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", audio_16k]
            )
            cues = transcribe_gpu_whisper(audio_16k)
        segments = merge_cues(cues)
        json.dump(segments, open(seg_ckpt, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
        log(f"✅ 短字幕就绪：切分为 {len(segments)} 个精炼短句（均长 {total_dur / max(1, len(segments)):.1f}s）")

    # 3 + 4. Streaming Pipeline: 8-thread Keep-Alive LLM Translation <-> 9-thread Doubao 3.0 Paragraph TTS Overlap!
    tr_ckpt = f"{work_dir}/translations.json"
    translations: Dict[int, str] = {}
    if os.path.exists(tr_ckpt):
        translations = {int(k): v for k, v in json.load(open(tr_ckpt, "r", encoding="utf-8")).items()}

    def _translate_one_batch(sl):
        try:
            res_t, _, _ = translate_batch_resilient(
                translator_key,
                [x["sourceText"] for x in sl],
                [max(0.8, x["end"] - x["start"]) for x in sl],
                target_lang,
                llm_model,
                "",
            )
        except Exception as err:
            if "401" in str(err) or "缺少" in str(err) or "quota" in str(err).lower():
                raise
            log(f"   ⚠️ 本批翻译波动 ({str(err)[:80]})，自动重试/补齐...")
            res_t = free_google_translate([x["sourceText"] for x in sl], target_lang)
        return list(zip(sl, res_t))

    # Fast-path streaming overlap for single-variant Volcengine Doubao 3.0 Paragraph Continuous Reading!
    single_volc_stream = (len(variants) == 1 and variants[0]["engine"] == "volcengine")
    pre_rendered_units: Optional[List[dict]] = None
    pre_rendered_audio: Dict[int, str] = {}
    dated_title = ""
    title_ckpt = f"{work_dir}/title.txt"
    if os.path.exists(title_ckpt):
        dated_title = open(title_ckpt, "r", encoding="utf-8").read().strip()

    if single_volc_stream:
        var = variants[0]
        voice = var["voice"]
        tts_dir = f"{work_dir}/tts_1_volc_para"
        os.makedirs(tts_dir, exist_ok=True)

        paragraphs = build_speech_paragraphs(segments, max_dur=14.0, max_segs=4, max_gap=0.75)
        pre_rendered_units = paragraphs
        log(
            f"🚀 启动「8 线程翻 + 9 线程豆包段落连读」流水线并行："
            f"{len(segments)} 句 → {len(paragraphs)} 个自然语段（请求直降 {100 - int(len(paragraphs) * 100 / max(1, len(segments)))}% · HTTP 长连接 + 原生语速自适应）！"
        )

        # Build paragraph-aligned translation batches (~18-22 segments per LLM call)
        tr_batches: List[Tuple[int, List[dict], List[dict]]] = []
        cur_ps: List[dict] = []
        cur_segs: List[dict] = []
        for p_obj in paragraphs:
            if cur_segs and len(cur_segs) + len(p_obj["segs"]) > 20:
                tr_batches.append((len(tr_batches), cur_ps, cur_segs))
                cur_ps, cur_segs = [], []
            cur_ps.append(p_obj)
            cur_segs.extend(p_obj["segs"])
        if cur_ps:
            tr_batches.append((len(tr_batches), cur_ps, cur_segs))

        t_pipe = time.monotonic()
        tts_futs = []
        title_fut = None
        native_speed_cnt = 0
        speed_lock = threading.Lock()

        def _synth_para(p_idx: int, p_obj: dict):
            nonlocal native_speed_cnt
            pid = p_obj["id"]
            base = f"{tts_dir}/para_{pid:04d}"
            if os.path.exists(base + ".mp3") and os.path.getsize(base + ".mp3") > 100:
                return pid, base + ".mp3"
            lines = [(translations.get(s["id"]) or s["sourceText"]).strip() for s in p_obj["segs"]]
            para_txt = join_paragraph_text(lines, target_lang)
            if not para_txt:
                return pid, None
            nxt_start = paragraphs[p_idx + 1]["start"] if p_idx + 1 < len(paragraphs) else None
            gap_after = min(0.55, max(0.0, nxt_start - p_obj["end"] - 0.1)) if (nxt_start is not None and nxt_start > p_obj["end"]) else 0.4
            avail_sec = max(1.0, (p_obj["end"] - p_obj["start"]) + gap_after)
            spd = estimate_doubao_speed(para_txt, avail_sec, target_lang)
            if spd > 1.01:
                with speed_lock:
                    native_speed_cnt += 1
            for attempt in range(3):
                try:
                    return pid, synthesize_cloud_one("volcengine", voice, para_txt, base, target_lang, speed=spd)
                except Exception as e:
                    if "缺少" in str(e) or "401" in str(e):
                        raise
                    if attempt == 2:
                        log(f"   ⚠️ 第 {pid+1} 语段合成失败已跳过：{str(e)[:100]}")
                        return pid, None
                    time.sleep(1.0 * (attempt + 1))

        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as llm_ex, \
             concurrent.futures.ThreadPoolExecutor(max_workers=9) as tts_ex, \
             concurrent.futures.ThreadPoolExecutor(max_workers=1) as title_ex:
            llm_fut_map = {}
            for b_idx, b_ps, b_segs in tr_batches:
                need_tr = [s for s in b_segs if s["id"] not in translations]
                if not need_tr:
                    for p_obj in b_ps:
                        tts_futs.append(tts_ex.submit(_synth_para, p_obj["id"], p_obj))
                else:
                    llm_fut_map[llm_ex.submit(_translate_one_batch, need_tr)] = (b_idx, b_ps)

            done_tr_batches = 0
            for lfut in concurrent.futures.as_completed(llm_fut_map):
                b_idx, b_ps = llm_fut_map[lfut]
                for seg_item, tr_line in lfut.result():
                    translations[seg_item["id"]] = tr_line or seg_item["sourceText"]
                # Immediately kick off TTS for every paragraph in this just-translated batch!
                for p_obj in b_ps:
                    tts_futs.append(tts_ex.submit(_synth_para, p_obj["id"], p_obj))
                # Kick off title generation in parallel as soon as batch 0 completes!
                if b_idx == 0 and not dated_title and title_fut is None:
                    sample_lines = [translations.get(s["id"], s["sourceText"]) for s in segments[:14]]
                    title_fut = title_ex.submit(summarize_dated_title, orig_title, sample_lines, translator_key, target_lang, llm_model)
                done_tr_batches += 1
                if done_tr_batches % 4 == 0 or done_tr_batches == len(llm_fut_map):
                    log(f"   🌐 翻译进度：{len(translations)}/{len(segments)} ({time.monotonic() - t_pipe:.1f}s · 豆包已同步开配 {len(tts_futs)} 段)")

            json.dump({str(k): v for k, v in translations.items()}, open(tr_ckpt, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
            t_tr_done = time.monotonic() - t_pipe
            log(f"   ✅ 全部 {len(segments)} 句翻译完成（用时 {t_tr_done:.1f}s），豆包 9 并发长连接收尾中...")

            if not dated_title and title_fut is None:
                sample_lines = [translations.get(s["id"], s["sourceText"]) for s in segments[:14]]
                title_fut = title_ex.submit(summarize_dated_title, orig_title, sample_lines, translator_key, target_lang, llm_model)

            done_tts = 0
            for tfut in concurrent.futures.as_completed(tts_futs):
                pid, path_out = tfut.result()
                if path_out:
                    pre_rendered_audio[pid] = path_out
                done_tts += 1
                if done_tts % 25 == 0 or done_tts == len(tts_futs):
                    log(f"   🎵 段落连读进度：{done_tts}/{len(paragraphs)} 段 ({time.monotonic() - t_pipe:.1f}s 已用)")

            if title_fut is not None:
                dated_title = title_fut.result()
                open(title_ckpt, "w", encoding="utf-8").write(dated_title)

        log(
            f"✅ 「翻译 + 豆包 3.0 段落连读」并行总耗时仅 {time.monotonic() - t_pipe:.1f}s"
            f"（{len(paragraphs)} 个自然语段 · {native_speed_cnt} 段启用豆包原生微调语速）"
        )
    else:
        # Multi-variant or non-Volcengine path: 8-thread Keep-Alive translation first
        pending_tr = [s for s in segments if s["id"] not in translations]
        if pending_tr:
            log(f"🌐 开始 8 线程并发翻译 {len(pending_tr)}/{len(segments)} 段（{translator_key}:{llm_model}）...")
            t_tr = time.monotonic()
            batches = [pending_tr[i : i + 20] for i in range(0, len(pending_tr), 20)]
            with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
                futs = [ex.submit(_translate_one_batch, b) for b in batches]
                done_b = 0
                for fut in concurrent.futures.as_completed(futs):
                    for seg_item, tr_line in fut.result():
                        translations[seg_item["id"]] = tr_line or seg_item["sourceText"]
                    done_b += 1
                    if done_b % 4 == 0 or done_b == len(batches):
                        json.dump({str(k): v for k, v in translations.items()}, open(tr_ckpt, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
                        log(f"   翻译进度：{len(translations)}/{len(segments)} ({time.monotonic() - t_tr:.1f}s 已用)")
        else:
            log(f"♻️ 复用全部 {len(segments)} 段译文")

        if not dated_title:
            sample_lines = [translations.get(s["id"], s["sourceText"]) for s in segments[:14]]
            dated_title = summarize_dated_title(orig_title, sample_lines, translator_key, target_lang, llm_model)
            open(title_ckpt, "w", encoding="utf-8").write(dated_title)

    log(f"🏷️ 生成归档标题：{dated_title}")

    # Ensure background 1080p video download & background orig_pcm extraction are finished before mux
    if video_dl_future is not None:
        video_path = video_dl_future.result()
    if video_dl_pool is not None:
        video_dl_pool.shutdown(wait=False)
    if orig_pcm_pool is not None:
        orig_pcm_pool.shutdown(wait=True)

    # 4. Render each requested voice variant cleanly sharing the same media + translations!
    all_saved = []
    manifest_variants = []
    for v_idx, var in enumerate(variants, start=1):
        engine = var["engine"]
        voice = var["voice"]
        label = var["label"]
        suffix = f" [{title_suffix}]" if title_suffix else (f" [{label}]" if (len(variants) > 1 and label) else "")
        file_base = f"{dated_title}{suffix}"

        if single_volc_stream and pre_rendered_units is not None:
            units_to_mix = pre_rendered_units
            audio_map_to_mix = pre_rendered_audio
        else:
            tts_dir = f"{work_dir}/tts_{v_idx}_{engine}"
            os.makedirs(tts_dir, exist_ok=True)
            audio_map_to_mix = {}
            log(f"\n--- 🎵 音色版本 {v_idx}/{len(variants)}：{label or engine} ({voice}) ---")

            if engine == "clone":
                units_to_mix = [{"id": s["id"], "start": s["start"], "end": s["end"], "segs": [s]} for s in segments]
                model_repo = "Qwen/Qwen3-TTS-12Hz-0.6B-Base" if "0.6" in voice else "Qwen/Qwen3-TTS-12Hz-1.7B-Base"
                sample_wav = f"{work_dir}/speaker_sample.wav"
                if not os.path.exists(sample_wav):
                    st, dur = pick_best_speech_window(segments, total_dur)
                    subprocess.check_call([
                        "ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-ss", f"{st:.2f}", "-t", f"{dur:.2f}", "-i", audio_path,
                        "-vn", "-af", "highpass=f=80,lowpass=f=8000", "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", sample_wav
                    ])
                    log(f"🎤 已截取 {dur:.1f}s 原博主清晰人声样本（从 {st:.1f}s 起）")
                clone_items = [
                    {"id": s["id"], "text": translations.get(s["id"], s["sourceText"]), "outPath": f"{tts_dir}/seg_{s['id']:04d}.wav"}
                    for s in segments
                ]
                synthesize_qwen3_gpu_clone(model_repo, sample_wav, clone_items, target_lang)
                for it in clone_items:
                    if os.path.exists(it["outPath"]) and os.path.getsize(it["outPath"]) > 100:
                        audio_map_to_mix[it["id"]] = it["outPath"]
            elif engine == "volcengine":
                paragraphs = build_speech_paragraphs(segments, max_dur=14.0, max_segs=4, max_gap=0.75)
                units_to_mix = paragraphs
                t_tts = time.monotonic()

                def _volc_para_worker(p_idx, p_obj):
                    pid = p_obj["id"]
                    base = f"{tts_dir}/para_{pid:04d}"
                    if os.path.exists(base + ".mp3") and os.path.getsize(base + ".mp3") > 100:
                        return pid, base + ".mp3"
                    lines = [(translations.get(s["id"]) or s["sourceText"]).strip() for s in p_obj["segs"]]
                    para_txt = join_paragraph_text(lines, target_lang)
                    if not para_txt:
                        return pid, None
                    nxt_start = paragraphs[p_idx + 1]["start"] if p_idx + 1 < len(paragraphs) else None
                    gap_after = min(0.55, max(0.0, nxt_start - p_obj["end"] - 0.1)) if (nxt_start is not None and nxt_start > p_obj["end"]) else 0.4
                    avail_sec = max(1.0, (p_obj["end"] - p_obj["start"]) + gap_after)
                    spd = estimate_doubao_speed(para_txt, avail_sec, target_lang)
                    for attempt in range(3):
                        try:
                            return pid, synthesize_cloud_one("volcengine", voice, para_txt, base, target_lang, speed=spd)
                        except Exception as e:
                            if "缺少" in str(e) or "401" in str(e):
                                raise
                            if attempt == 2:
                                return pid, None
                            time.sleep(1.0 * (attempt + 1))

                with concurrent.futures.ThreadPoolExecutor(max_workers=9) as ex:
                    futs = [ex.submit(_volc_para_worker, i, p) for i, p in enumerate(paragraphs)]
                    done_cnt = 0
                    for fut in concurrent.futures.as_completed(futs):
                        pid, pout = fut.result()
                        if pout:
                            audio_map_to_mix[pid] = pout
                        done_cnt += 1
                        if done_cnt % 25 == 0 or done_cnt == len(paragraphs):
                            log(f"   段落连读进度：{done_cnt}/{len(paragraphs)} ({time.monotonic() - t_tts:.1f}s 已用)")
            else:
                units_to_mix = [{"id": s["id"], "start": s["start"], "end": s["end"], "segs": [s]} for s in segments]
                pending_tts = []
                for s in segments:
                    base = f"{tts_dir}/seg_{s['id']:04d}"
                    if os.path.exists(base + ".wav") and os.path.getsize(base + ".wav") > 100:
                        audio_map_to_mix[s["id"]] = base + ".wav"
                    elif os.path.exists(base + ".mp3") and os.path.getsize(base + ".mp3") > 100:
                        audio_map_to_mix[s["id"]] = base + ".mp3"
                    else:
                        pending_tts.append(s)

                t_tts = time.monotonic()
                def _worker(seg_obj):
                    txt = (translations.get(seg_obj["id"]) or seg_obj["sourceText"]).strip()
                    if not txt:
                        return seg_obj["id"], None
                    base = f"{tts_dir}/seg_{seg_obj['id']:04d}"
                    for attempt in range(3):
                        try:
                            return seg_obj["id"], synthesize_cloud_one(engine, voice, txt, base, target_lang)
                        except Exception as e:
                            if "缺少" in str(e) or "401" in str(e):
                                raise
                            if attempt == 2:
                                log(f"   ⚠️ 第 {seg_obj['id']+1} 句合成失败已跳过：{str(e)[:100]}")
                                return seg_obj["id"], None
                            time.sleep(1.2 * (attempt + 1))

                done_cnt = len(audio_map_to_mix)
                with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
                    futs = [ex.submit(_worker, s) for s in pending_tts]
                    for fut in concurrent.futures.as_completed(futs):
                        sid, path_out = fut.result()
                        if path_out:
                            audio_map_to_mix[sid] = path_out
                        done_cnt += 1
                        if done_cnt % 40 == 0 or done_cnt == len(segments):
                            log(f"   配音进度：{done_cnt}/{len(segments)} ({time.monotonic() - t_tts:.1f}s 已用)")

        res_entry = mix_and_mux(
            video_path=video_path,
            audio_source_path=audio_path,
            units=units_to_mix,
            translations=translations,
            unit_audio_paths=audio_map_to_mix,
            total_dur=total_dur,
            work_dir=work_dir,
            out_dir=out_dir,
            file_base=file_base,
            original_volume=original_volume,
            output_mp4=output_mp4,
            output_mp3=output_mp3,
            burn_subtitles=burn_subtitles,
            audio_only_return=audio_only_return,
            target_lang=target_lang,
        )
        all_saved.extend(res_entry["files"])
        manifest_variants.append(res_entry)

    # Optional 3-second datacenter fiber direct upload to Google Drive via rclone!
    rclone_conf_text = os.environ.get("RCLONE_GDRIVE_CONF", "").strip()
    rclone_uploaded = []
    if rclone_conf_text and rclone_gdrive_dir and not audio_only_return:
        conf_path = "/tmp/earsub_rclone.conf"
        try:
            with open(conf_path, "w", encoding="utf-8") as cf:
                cf.write(rclone_conf_text)
            os.chmod(conf_path, 0o600)
            for fpath in all_saved:
                upload_via_rclone_direct(fpath, rclone_gdrive_dir, conf_path)
                rclone_uploaded.append(os.path.basename(fpath))
        finally:
            if os.path.exists(conf_path):
                os.remove(conf_path)

    # Record per-video manifest
    video_manifest = {
        "url": url,
        "title": dated_title,
        "audioOnlyReturn": audio_only_return,
        "rcloneUploaded": rclone_uploaded,
        "files": all_saved,
        "variants": manifest_variants,
        "elapsedSec": round(time.monotonic() - t_job, 1),
    }
    manifest_path = os.path.join(out_dir, "last_run_manifest.json")
    json.dump(
        video_manifest,
        open(manifest_path, "w", encoding="utf-8"),
        ensure_ascii=False,
        indent=2,
    )
    log(f"\n🎉 云端处理全部完毕！总耗时 {format_eta(time.monotonic() - t_job)}，共输出 {len(all_saved)} 个文件。")
    return video_manifest


def main():
    p = argparse.ArgumentParser(description="EarSub Colab CLI Remote Runner")
    p.add_argument("--url", action="append", required=True, help="Video URL (repeatable)")
    p.add_argument("--translator", default="openai:gpt-6-luna", help="e.g. openai:gpt-6-luna or gemini:gemini-3.5-flash-lite")
    p.add_argument("--variant", action="append", required=True, help="e.g. '豆包3.0-团子=volcengine:multi_female_tuanzi_v3_uranus_bigtts'")
    p.add_argument("--target-lang", default="zh-CN")
    p.add_argument("--out-dir", default="/content/earsub_out")
    p.add_argument("--force-asr", action="store_true")
    p.add_argument("--original-volume", type=float, default=0.12)
    p.add_argument("--no-mp4", action="store_true", help="Skip MP4 output (e.g. MP3-only job)")
    p.add_argument("--output-mp3", action="store_true")
    p.add_argument("--burn-subtitles", action="store_true")
    p.add_argument("--audio-only-return", action="store_true", help="Download audio only on Colab and return tiny mixed .m4a + .srt for instant local mux")
    p.add_argument("--rclone-gdrive-dir", default="", help="e.g. gdrive:EarSub for 3-second datacenter direct upload")
    p.add_argument("--suffix", default="", help="Optional bracketed filename suffix e.g. '段落连读'")
    args = p.parse_args()

    tr_key, llm_model = args.translator.split(":", 1) if ":" in args.translator else (args.translator, "")
    variants = [parse_variant_spec(v) for v in args.variant]

    out_dir = args.out_dir
    os.makedirs(out_dir, exist_ok=True)
    log(f"📂 输出目录：{out_dir}")

    results = []
    for url in args.url:
        res = process_video(
            url=url,
            variants=variants,
            translator_key=tr_key,
            llm_model=llm_model,
            target_lang=args.target_lang,
            out_dir=out_dir,
            force_asr=args.force_asr,
            original_volume=args.original_volume,
            output_mp4=not args.no_mp4,
            output_mp3=args.output_mp3,
            burn_subtitles=args.burn_subtitles,
            audio_only_return=args.audio_only_return,
            rclone_gdrive_dir=args.rclone_gdrive_dir,
            title_suffix=args.suffix,
        )
        results.append(res)

    if len(results) > 1:
        merged = {
            "url": results[-1]["url"],
            "title": results[-1]["title"],
            "audioOnlyReturn": args.audio_only_return,
            "rcloneUploaded": [f for r in results for f in r.get("rcloneUploaded", [])],
            "files": [f for r in results for f in r.get("files", [])],
            "variants": [v for r in results for v in r.get("variants", [])],
            "videos": results,
            "elapsedSec": round(sum(r.get("elapsedSec", 0) for r in results), 1),
        }
        json.dump(
            merged,
            open(os.path.join(out_dir, "last_run_manifest.json"), "w", encoding="utf-8"),
            ensure_ascii=False,
            indent=2,
        )


if __name__ == "__main__":
    main()
