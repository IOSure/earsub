import { cleanSubtitleText } from '../subtitle/parser.js';
import type { AsrTranscriptionResult, SubtitleCue, VolcengineAsrConfig } from '../types.js';
import { bytesToBase64, randomUuid } from '../utils/encoding.js';

export const VOLCENGINE_FLASH_ASR_ENDPOINT =
  'https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash';

export interface VolcengineFlashAsrResponse {
  result?: {
    text?: string;
    utterances?: Array<{
      start_time?: number; // ms
      end_time?: number; // ms
      text?: string;
    }>;
  };
  audio_info?: {
    duration?: number; // ms
  };
  header?: {
    code?: number;
    message?: string;
  };
  code?: number;
  message?: string;
}

export function buildVolcengineFlashAsrRequest(params: {
  audioBytes: Uint8Array;
  format?: 'mp3' | 'wav' | 'ogg';
  config: VolcengineAsrConfig;
}) {
  const { audioBytes, format = 'mp3', config } = params;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Api-Resource-Id': config.resourceId.trim() || 'volc.bigasr.auc_turbo',
    'X-Api-Request-Id': randomUuid(),
    'X-Api-Sequence': '-1',
  };

  if (config.authMode === 'api-key') {
    headers['X-Api-Key'] = config.apiKey.trim();
  } else {
    headers['X-Api-App-Id'] = config.appId.trim();
    headers['X-Api-Access-Key'] = config.accessToken.trim();
  }

  const body = {
    user: {
      uid: 'earsub-studio',
    },
    audio: {
      format,
      data: bytesToBase64(audioBytes),
    },
    request: {
      model_name: 'bigmodel',
      enable_itn: true,
      enable_punc: true,
      show_utterances: true,
    },
  };

  return { url: VOLCENGINE_FLASH_ASR_ENDPOINT, headers, body };
}

export function parseVolcengineFlashAsrResponse(
  payload: VolcengineFlashAsrResponse,
  offsetSec = 0,
): SubtitleCue[] {
  const utterances = payload.result?.utterances;
  const cues: SubtitleCue[] = [];

  if (Array.isArray(utterances) && utterances.length > 0) {
    for (const u of utterances) {
      const text = cleanSubtitleText(u.text ?? '');
      const start = (Number(u.start_time ?? 0) / 1000) + offsetSec;
      const end = (Number(u.end_time ?? 0) / 1000) + offsetSec;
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

  const fullText = cleanSubtitleText(payload.result?.text ?? '');
  if (!fullText) return [];
  const totalSec = (Number(payload.audio_info?.duration ?? 0) / 1000) || Math.max(4, fullText.length * 0.2);
  return [
    {
      start: Number(offsetSec.toFixed(3)),
      end: Number((offsetSec + totalSec).toFixed(3)),
      text: fullText,
    },
  ];
}

export async function transcribeWithVolcengineFlash(options: {
  audioBytes: Uint8Array;
  format?: 'mp3' | 'wav' | 'ogg';
  offsetSec?: number;
  config: VolcengineAsrConfig;
  signal?: AbortSignal;
}): Promise<AsrTranscriptionResult> {
  const { audioBytes, format = 'mp3', offsetSec = 0, config, signal } = options;
  if (config.authMode === 'api-key') {
    if (!config.apiKey.trim()) {
      throw new Error('Volcengine Flash ASR (API Key mode) requires an X-Api-Key.');
    }
  } else if (!config.appId.trim() || !config.accessToken.trim()) {
    throw new Error('Volcengine Flash ASR requires App ID and Access Key.');
  }

  const startedAt = Date.now();
  const req = buildVolcengineFlashAsrRequest({ audioBytes, format, config });

  const res = await fetch(req.url, {
    method: 'POST',
    headers: req.headers,
    body: JSON.stringify(req.body),
    signal,
  });

  const apiStatusCode = res.headers.get('X-Api-Status-Code');
  const apiMessage = res.headers.get('X-Api-Message');
  const rawText = await res.text();

  if (!res.ok) {
    throw new Error(
      `Volcengine ASR HTTP ${res.status} (${apiStatusCode || ''} ${apiMessage || ''}): ${rawText.slice(0, 260)}`,
    );
  }

  if (apiStatusCode && apiStatusCode !== '20000000') {
    throw new Error(
      `Volcengine ASR error [${apiStatusCode}]: ${apiMessage || rawText.slice(0, 220)}`,
    );
  }

  const json = JSON.parse(rawText) as VolcengineFlashAsrResponse;
  const cues = parseVolcengineFlashAsrResponse(json, offsetSec);

  return {
    cues,
    provider: 'volcengine',
    latencyMs: Date.now() - startedAt,
  };
}
