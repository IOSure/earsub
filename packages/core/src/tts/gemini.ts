import type { GeminiTtsConfig, TtsAudioResult } from '../types.js';
import { base64ToBytes } from '../utils/encoding.js';

export const GEMINI_INTERACTIONS_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/interactions';

export function buildGeminiTtsRequest(text: string, config: GeminiTtsConfig, apiKey: string) {
  const model = config.model.trim() || 'gemini-3.8-flash-lite-tts';
  const voice = config.customVoice?.trim() || config.voice?.trim() || 'Kore';
  const style = config.styleInstruction?.trim();

  const textPart: Record<string, unknown> = {
    type: 'text',
    text,
  };
  if (style) {
    textPart.annotations = [
      {
        type: 'speech_metadata',
        style,
      },
    ];
  }

  return {
    url: GEMINI_INTERACTIONS_ENDPOINT,
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey.trim(),
    },
    body: {
      model,
      input: [
        {
          type: 'user_input',
          content: [textPart],
        },
      ],
      response_format: {
        type: 'audio',
      },
      generation_config: {
        speech_config: [
          {
            voice,
          },
        ],
      },
    },
  };
}

function wrapPcm24kAsWav(pcmBytes: Uint8Array, sampleRate = 24000): Uint8Array {
  const header = new Uint8Array(44);
  const view = new DataView(header.buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) header[offset + i] = s.charCodeAt(i);
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcmBytes.byteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, pcmBytes.byteLength, true);

  const out = new Uint8Array(44 + pcmBytes.byteLength);
  out.set(header, 0);
  out.set(pcmBytes, 44);
  return out;
}

export function extractGeminiAudioFromResponse(payload: unknown): {
  audioBytes: Uint8Array;
  mimeType: string;
} {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Gemini TTS returned an invalid JSON response.');
  }

  const root = payload as Record<string, unknown>;
  let rawBase64: string | undefined;
  let mimeType = 'audio/wav';

  // 1. Standard v1beta/interactions steps[].content[] or outputs[]
  const collections = [root.steps, root.outputs];
  for (const col of collections) {
    if (!Array.isArray(col)) continue;
    for (const item of col) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (obj.type === 'audio' && typeof obj.data === 'string' && obj.data.length > 0) {
        rawBase64 = obj.data;
        if (typeof obj.mime_type === 'string') mimeType = obj.mime_type;
        break;
      }
      if (Array.isArray(obj.content)) {
        for (const part of obj.content) {
          if (!part || typeof part !== 'object') continue;
          const p = part as Record<string, unknown>;
          if (p.type === 'audio' && typeof p.data === 'string' && p.data.length > 0) {
            rawBase64 = p.data;
            if (typeof p.mime_type === 'string') mimeType = p.mime_type;
            break;
          }
        }
      }
      if (rawBase64) break;
    }
    if (rawBase64) break;
  }

  // 2. Direct output_audio or legacy candidates[].content.parts[].inlineData
  if (!rawBase64 && root.output_audio && typeof root.output_audio === 'object') {
    const oa = root.output_audio as Record<string, unknown>;
    if (typeof oa.data === 'string') {
      rawBase64 = oa.data;
      if (typeof oa.mime_type === 'string') mimeType = oa.mime_type;
    }
  }

  if (!rawBase64 && Array.isArray(root.candidates)) {
    for (const c of root.candidates) {
      const parts = (c as { content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> } })
        ?.content?.parts;
      const hit = parts?.find((p) => p.inlineData?.data);
      if (hit?.inlineData?.data) {
        rawBase64 = hit.inlineData.data;
        if (hit.inlineData.mimeType) mimeType = hit.inlineData.mimeType;
        break;
      }
    }
  }

  if (!rawBase64) {
    throw new Error(
      `Gemini TTS returned no audio payload. Snippet: ${JSON.stringify(payload).slice(0, 240)}`,
    );
  }

  let audioBytes = base64ToBytes(rawBase64);
  const lowerMime = mimeType.toLowerCase();
  const hasRiffHeader =
    audioBytes.byteLength >= 4 &&
    audioBytes[0] === 0x52 &&
    audioBytes[1] === 0x49 &&
    audioBytes[2] === 0x46 &&
    audioBytes[3] === 0x46;

  // If Gemini returned raw PCM (audio/l16 or audio/pcm) without a WAV header, wrap cleanly so browser <audio> plays it!
  if ((lowerMime.includes('l16') || lowerMime.includes('pcm')) && !hasRiffHeader) {
    const rateMatch = lowerMime.match(/rate=(\d+)/);
    const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
    audioBytes = wrapPcm24kAsWav(audioBytes, sampleRate);
    mimeType = 'audio/wav';
  }

  return { audioBytes, mimeType };
}

export async function synthesizeWithGeminiTts(options: {
  text: string;
  config: GeminiTtsConfig;
  fallbackApiKey?: string;
  signal?: AbortSignal;
}): Promise<TtsAudioResult> {
  const { text, config, fallbackApiKey, signal } = options;
  const apiKey = (config.apiKey || fallbackApiKey || '').trim();
  if (!apiKey) {
    throw new Error(
      'Missing Google Gemini API Key for TTS. Enter it in Voice Settings or configure Gemini in Translation Settings.',
    );
  }

  const startedAt = Date.now();
  const req = buildGeminiTtsRequest(text, config, apiKey);

  const res = await fetch(req.url, {
    method: 'POST',
    headers: req.headers,
    body: JSON.stringify(req.body),
    signal,
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`Gemini TTS HTTP ${res.status}: ${errBody.slice(0, 280) || res.statusText}`);
  }

  const json = (await res.json()) as unknown;
  const { audioBytes, mimeType } = extractGeminiAudioFromResponse(json);

  return {
    audioBytes,
    mimeType,
    provider: 'gemini',
    latencyMs: Date.now() - startedAt,
  };
}
