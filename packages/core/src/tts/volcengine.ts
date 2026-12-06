import type { TargetLanguage, TtsAudioResult, VolcengineTtsConfig } from '../types.js';
import { base64ToBytes, concatUint8Arrays, randomUuid } from '../utils/encoding.js';

export const VOLCENGINE_V1_ENDPOINT = 'https://openspeech.bytedance.com/api/v1/tts';
export const VOLCENGINE_V3_ENDPOINT = 'https://openspeech.bytedance.com/api/v3/tts/unidirectional';
export const VOLCENGINE_TTS30_BASE_ENDPOINT =
  'https://voice.cn-beijing.volces.com/api/v3/text-to-speech';

export function resolveVolcengineVoice(config: VolcengineTtsConfig): string {
  return (
    config.customVoiceType?.trim() ||
    config.voiceType?.trim() ||
    'multi_female_tuanzi_v3_uranus_bigtts'
  );
}

export function isVolcengineTts30(config: VolcengineTtsConfig): boolean {
  if (config.apiVersion === 'v1') return false;
  const rid = (config.resourceId || '').trim().toLowerCase();
  if (rid === 'doubao-seed-tts-3.0' || rid === 'seed-tts-3.0') return true;
  if (rid.startsWith('seed-icl-') || rid.includes('megatts')) return false;
  const voice = resolveVolcengineVoice(config).toLowerCase();
  return voice.includes('_v3_uranus_bigtts');
}

export function mapTargetLanguageToVolc30(targetLanguage?: TargetLanguage): string {
  switch (targetLanguage) {
    case 'zh-CN':
      return 'zh';
    case 'en-US':
      return 'en';
    case 'ja-JP':
      return 'ja';
    case 'ko-KR':
      return 'ko';
    case 'es-ES':
      return 'es';
    case 'fr-FR':
      return 'fr';
    case 'de-DE':
      return 'de';
    default:
      return 'auto';
  }
}

export function buildVolcengineTts30Request(
  text: string,
  config: VolcengineTtsConfig,
  targetLanguage?: TargetLanguage,
) {
  const voiceId = resolveVolcengineVoice(config);
  const apiKey = config.apiKey.trim() || config.accessToken.trim();
  const url = `${VOLCENGINE_TTS30_BASE_ENDPOINT}/${encodeURIComponent(voiceId)}/streaming`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Api-Key': apiKey,
    'X-Request-Id': randomUuid(),
  };
  const body = {
    text,
    model_id: 'doubao-seed-tts-3.0',
    language_code: mapTargetLanguageToVolc30(targetLanguage),
    output_format: {
      format: 'mp3',
      sample_rate: 24000,
      bit_rate: 160000,
    },
    voice_settings: {
      speed: 1.0,
      volume: 1.0,
      pitch: 0,
    },
  };
  return { url, headers, body };
}

/**
 * Parses JSONL streaming events returned by Volcengine Seed TTS 3.0 HTTP API:
 * {"event":"ready",...} / {"event":"audio","audio":"<base64>"} / {"event":"final",...} / {"event":"error",...}
 */
export function parseVolcengineTts30ResponseText(rawText: string): Uint8Array {
  const chunks: Uint8Array[] = [];
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.replace(/^data:\s*/i, '').trim())
    .filter(Boolean);

  for (const line of lines) {
    let parsed: {
      event?: string;
      audio?: string | null;
      data?: string | null;
      error?: { type?: string; code?: string | number; message?: string };
    };
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }

    if (parsed.event === 'error' || parsed.error) {
      const code = parsed.error?.code ?? 'error';
      const msg = parsed.error?.message || 'Unknown TTS 3.0 error';
      throw new Error(`Volcengine Seed TTS 3.0 error [${code}]: ${msg}`);
    }

    const b64 = typeof parsed.audio === 'string' ? parsed.audio : parsed.data;
    if (typeof b64 === 'string' && b64.length > 0) {
      chunks.push(base64ToBytes(b64));
    }
  }

  if (chunks.length === 0) {
    throw new Error(
      `Volcengine Seed TTS 3.0 returned no audio chunks. Raw response: ${rawText.slice(0, 260)}`,
    );
  }

  return concatUint8Arrays(chunks);
}

export function buildVolcengineV1Request(text: string, config: VolcengineTtsConfig) {
  const voiceType = resolveVolcengineVoice(config);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer;${config.accessToken.trim()}`,
  };
  const body = {
    app: {
      appid: config.appId.trim(),
      token: 'access_token',
      cluster: config.cluster.trim() || 'volcano_tts',
    },
    user: {
      uid: 'earsub-user',
    },
    audio: {
      voice_type: voiceType,
      encoding: 'mp3',
      speed_ratio: 1.0,
      volume_ratio: 1.0,
      pitch_ratio: 1.0,
    },
    request: {
      reqid: randomUuid(),
      text,
      text_type: 'plain',
      operation: 'query',
      with_frontend: 1,
      frontend_type: 'unitTson',
    },
  };
  return { url: VOLCENGINE_V1_ENDPOINT, headers, body };
}

export function buildVolcengineV3Request(text: string, config: VolcengineTtsConfig) {
  const speaker = resolveVolcengineVoice(config);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Api-Resource-Id': config.resourceId.trim() || 'seed-tts-2.0',
    'X-Api-Request-Id': randomUuid(),
  };

  if (config.v3AuthMode === 'api-key') {
    headers['X-Api-Key'] = config.apiKey.trim();
  } else {
    headers['X-Api-App-Id'] = config.appId.trim();
    headers['X-Api-Access-Key'] = config.accessToken.trim();
  }

  const body = {
    user: {
      uid: 'earsub-user',
    },
    req_params: {
      text,
      speaker,
      audio_params: {
        format: 'mp3',
        sample_rate: 24000,
      },
    },
  };
  return { url: VOLCENGINE_V3_ENDPOINT, headers, body };
}

/**
 * Parses NDJSON / line-delimited JSON audio chunks returned by Volcengine V3 unidirectional API.
 */
export function parseVolcengineV3ResponseText(rawText: string): Uint8Array {
  const chunks: Uint8Array[] = [];
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.replace(/^data:\s*/i, '').trim())
    .filter(Boolean);

  for (const line of lines) {
    let parsed: { code?: number; message?: string; data?: string | null };
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }

    if (typeof parsed.code === 'number' && parsed.code !== 0 && parsed.code !== 20000000) {
      throw new Error(formatVolcengineError(parsed.code, parsed.message));
    }

    if (typeof parsed.data === 'string' && parsed.data.length > 0) {
      chunks.push(base64ToBytes(parsed.data));
    }
  }

  if (chunks.length === 0) {
    throw new Error(
      `Volcengine V3 returned no audio chunks. Raw response: ${rawText.slice(0, 260)}`,
    );
  }

  return concatUint8Arrays(chunks);
}

function formatVolcengineError(code: number, message?: string): string {
  const detail = message || 'Unknown error';
  const hint =
    code === 55000000 || detail.toLowerCase().includes('resource') || detail.toLowerCase().includes('speaker')
      ? ' (Hint: Make sure Model/Resource ID matches the voice generation: doubao-seed-tts-3.0 for *_v3_uranus_bigtts, seed-tts-2.0 for *_uranus_bigtts, or seed-tts-1.0 for *_mars_bigtts / *_moon_bigtts.)'
      : '';
  return `Volcengine TTS error [${code}]: ${detail}${hint}`;
}

async function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw new Error('Request aborted');
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Request aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function synthesizeWithVolcengine(options: {
  text: string;
  config: VolcengineTtsConfig;
  targetLanguage?: TargetLanguage;
  signal?: AbortSignal;
}): Promise<TtsAudioResult> {
  const { text, config, targetLanguage, signal } = options;
  const startedAt = Date.now();

  if (config.apiVersion === 'v1') {
    if (!config.appId.trim() || !config.accessToken.trim()) {
      throw new Error('Volcengine V1 requires both App ID and Access Token.');
    }
    const req = buildVolcengineV1Request(text, config);
    const res = await fetch(req.url, {
      method: 'POST',
      headers: req.headers,
      body: JSON.stringify(req.body),
      signal,
    });

    const data = (await res.json().catch(() => null)) as {
      code?: number;
      message?: string;
      data?: string;
    } | null;

    if (!res.ok) {
      throw new Error(
        `Volcengine V1 HTTP ${res.status}: ${data?.message || res.statusText}`,
      );
    }

    if (!data || data.code !== 3000 || !data.data) {
      throw new Error(
        `Volcengine V1 failed [${data?.code ?? 'unknown'}]: ${data?.message || 'Empty audio data'}`,
      );
    }

    return {
      audioBytes: base64ToBytes(data.data),
      mimeType: 'audio/mpeg',
      provider: 'volcengine',
      latencyMs: Date.now() - startedAt,
    };
  }

  // Doubao Seed TTS 3.0 HTTP Streaming (voice.cn-beijing.volces.com)
  if (isVolcengineTts30(config)) {
    const apiKey = config.apiKey.trim() || config.accessToken.trim();
    if (!apiKey) {
      throw new Error(
        'Volcengine Seed TTS 3.0 requires an X-Api-Key (copy from Volcengine Console → Doubao Speech → API Keys).',
      );
    }

    const maxAttempts = 4;
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const req = buildVolcengineTts30Request(text, config, targetLanguage);
      const res = await fetch(req.url, {
        method: 'POST',
        headers: req.headers,
        body: JSON.stringify(req.body),
        signal,
      });

      const rawText = await res.text();
      if (res.status === 429 && attempt < maxAttempts - 1) {
        const delayMs = 500 * Math.pow(2, attempt) + Math.floor(Math.random() * 250);
        await sleepWithSignal(delayMs, signal);
        continue;
      }

      if (!res.ok) {
        lastError = new Error(
          `Volcengine Seed TTS 3.0 HTTP ${res.status}: ${rawText.slice(0, 300) || res.statusText}`,
        );
        break;
      }

      const audioBytes = parseVolcengineTts30ResponseText(rawText);
      return {
        audioBytes,
        mimeType: 'audio/mpeg',
        provider: 'volcengine',
        latencyMs: Date.now() - startedAt,
      };
    }
    throw lastError ?? new Error('Volcengine Seed TTS 3.0 failed after retries.');
  }

  // V3 Unidirectional HTTP (Seed TTS 2.0 / 1.0 / ICL 2.0)
  if (config.v3AuthMode === 'api-key') {
    if (!config.apiKey.trim()) {
      throw new Error('Volcengine V3 (API Key mode) requires an X-Api-Key.');
    }
  } else if (!config.appId.trim() || !config.accessToken.trim()) {
    throw new Error('Volcengine V3 (AppID + Access Key mode) requires both App ID and Access Key.');
  }

  const req = buildVolcengineV3Request(text, config);
  const res = await fetch(req.url, {
    method: 'POST',
    headers: req.headers,
    body: JSON.stringify(req.body),
    signal,
  });

  const rawText = await res.text();
  if (!res.ok) {
    throw new Error(
      `Volcengine V3 HTTP ${res.status}: ${rawText.slice(0, 300) || res.statusText}`,
    );
  }

  const audioBytes = parseVolcengineV3ResponseText(rawText);
  return {
    audioBytes,
    mimeType: 'audio/mpeg',
    provider: 'volcengine',
    latencyMs: Date.now() - startedAt,
  };
}
