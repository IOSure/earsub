import { cleanSubtitleText, parseVttOrSrt } from '../subtitle/parser.js';
import type { AsrTranscriptionResult, OpenAiAsrConfig, SubtitleCue } from '../types.js';
import { normalizeBaseUrl } from '../utils/encoding.js';

export interface OpenAiAsrVerboseResponse {
  text?: string;
  language?: string;
  duration?: number;
  segments?: Array<{
    start?: number;
    end?: number;
    text?: string;
  }>;
}

export function parseOpenAiVerboseJson(
  payload: OpenAiAsrVerboseResponse,
  offsetSec = 0,
): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  if (Array.isArray(payload.segments) && payload.segments.length > 0) {
    for (const seg of payload.segments) {
      const start = Number(seg.start ?? 0) + offsetSec;
      const end = Number(seg.end ?? start + 2) + offsetSec;
      const text = cleanSubtitleText(seg.text ?? '');
      if (text && end > start) {
        cues.push({
          start: Number(start.toFixed(3)),
          end: Number(end.toFixed(3)),
          text,
        });
      }
    }
    return cues;
  }

  // Fallback if a model returned only plain text without segment timestamps
  const plain = cleanSubtitleText(payload.text ?? '');
  if (!plain) return [];
  const duration = Number(payload.duration ?? 0) || Math.max(4, plain.length * 0.08);
  const sentences = plain
    .split(/(?<=[.!?。！？])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const totalChars = sentences.reduce((sum, s) => sum + s.length, 0) || 1;
  let cursor = offsetSec;
  for (const s of sentences) {
    const segDur = Math.max(0.8, (s.length / totalChars) * duration);
    cues.push({
      start: Number(cursor.toFixed(3)),
      end: Number((cursor + segDur).toFixed(3)),
      text: s,
    });
    cursor += segDur;
  }
  return cues;
}

export async function transcribeWithOpenAi(options: {
  audioBytes: Uint8Array;
  fileName?: string;
  mimeType?: string;
  offsetSec?: number;
  config: OpenAiAsrConfig;
  fallbackApiKey?: string;
  signal?: AbortSignal;
}): Promise<AsrTranscriptionResult> {
  const {
    audioBytes,
    fileName = 'audio.mp3',
    mimeType = 'audio/mpeg',
    offsetSec = 0,
    config,
    fallbackApiKey,
    signal,
  } = options;

  const baseUrl = normalizeBaseUrl(config.baseUrl) || 'https://api.openai.com/v1';
  const apiKey = (config.apiKey || fallbackApiKey || '').trim();
  if (!apiKey) {
    throw new Error('Missing OpenAI API Key for ASR transcription.');
  }

  const startedAt = Date.now();
  const endpoint = baseUrl.endsWith('/audio/transcriptions')
    ? baseUrl
    : `${baseUrl}/audio/transcriptions`;
  const model = config.model.trim() || 'whisper-1';

  const makeForm = (responseFormat: 'verbose_json' | 'json') => {
    const form = new FormData();
    const blob = new Blob([audioBytes.buffer as ArrayBuffer], { type: mimeType });
    form.append('file', blob, fileName);
    form.append('model', model);
    form.append('response_format', responseFormat);
    if (responseFormat === 'verbose_json') {
      form.append('timestamp_granularities[]', 'segment');
    }
    if (config.language?.trim()) {
      form.append('language', config.language.trim());
    }
    return form;
  };

  let res = await fetch(endpoint, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: makeForm('verbose_json'),
    signal,
  });

  // Newer models like gpt-transcribe may reject verbose_json; gracefully retry with json
  if (!res.ok && res.status === 400) {
    const errPreview = await res.text().catch(() => '');
    if (errPreview.toLowerCase().includes('response_format') || errPreview.toLowerCase().includes('verbose_json')) {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: makeForm('json'),
        signal,
      });
    } else {
      throw new Error(`OpenAI ASR HTTP 400: ${errPreview.slice(0, 260)}`);
    }
  }

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`OpenAI ASR HTTP ${res.status}: ${errBody.slice(0, 260) || res.statusText}`);
  }

  const rawText = await res.text();
  let cues: SubtitleCue[] = [];
  let language: string | undefined;

  if (rawText.trimStart().startsWith('{')) {
    const json = JSON.parse(rawText) as OpenAiAsrVerboseResponse;
    language = json.language;
    cues = parseOpenAiVerboseJson(json, offsetSec);
  } else {
    cues = parseVttOrSrt(rawText).map((c) => ({
      start: Number((c.start + offsetSec).toFixed(3)),
      end: Number((c.end + offsetSec).toFixed(3)),
      text: c.text,
    }));
  }

  return {
    cues,
    provider: 'openai',
    latencyMs: Date.now() - startedAt,
    language,
  };
}
