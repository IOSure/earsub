import type { OpenAiTtsConfig, TtsAudioResult } from '../types.js';
import { base64ToBytes, normalizeBaseUrl } from '../utils/encoding.js';

export function isChatAudioModel(model: string): boolean {
  const lower = model.trim().toLowerCase();
  return lower.startsWith('gpt-audio') || lower.includes('-audio-preview');
}

export async function synthesizeWithOpenAiTts(options: {
  text: string;
  config: OpenAiTtsConfig;
  fallbackApiKey?: string;
  signal?: AbortSignal;
}): Promise<TtsAudioResult> {
  const { text, config, fallbackApiKey, signal } = options;
  const baseUrl = normalizeBaseUrl(config.baseUrl) || 'https://api.openai.com/v1';
  const apiKey = (config.apiKey || fallbackApiKey || '').trim();
  if (!apiKey) {
    throw new Error('Missing ChatGPT / OpenAI API Key for TTS.');
  }

  const startedAt = Date.now();
  const model = config.model.trim() || 'gpt-audio-mini';
  const voice = config.customVoice?.trim() || config.voice?.trim() || 'nova';

  // Newer OpenAI gpt-audio / gpt-audio-mini models use /v1/chat/completions with modalities:["text","audio"]
  if (isChatAudioModel(model)) {
    const endpoint = baseUrl.endsWith('/chat/completions')
      ? baseUrl
      : `${baseUrl}/chat/completions`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        modalities: ['text', 'audio'],
        audio: {
          voice,
          format: 'mp3',
        },
        messages: [
          {
            role: 'system',
            content:
              'You are a voiceover narrator. Read the user text aloud verbatim, naturally and clearly. Do not add, omit, or explain anything.',
          },
          {
            role: 'user',
            content: text,
          },
        ],
      }),
      signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`OpenAI Audio HTTP ${res.status}: ${errText.slice(0, 260) || res.statusText}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { audio?: { data?: string } } }>;
      error?: { message?: string };
    };
    if (data.error?.message) {
      throw new Error(`OpenAI Audio API Error: ${data.error.message}`);
    }
    const audioB64 = data.choices?.[0]?.message?.audio?.data;
    if (!audioB64) {
      throw new Error('OpenAI Audio model returned no audio data.');
    }

    return {
      audioBytes: base64ToBytes(audioB64),
      mimeType: 'audio/mpeg',
      provider: 'openai',
      latencyMs: Date.now() - startedAt,
    };
  }

  // Legacy / OpenAI-compatible /v1/audio/speech endpoint (gpt-4o-mini-tts, tts-1, custom)
  const endpoint = baseUrl.endsWith('/audio/speech') ? baseUrl : `${baseUrl}/audio/speech`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      input: text,
      voice,
      response_format: 'mp3',
    }),
    signal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`OpenAI TTS HTTP ${res.status}: ${errText.slice(0, 260) || res.statusText}`);
  }

  const buffer = await res.arrayBuffer();
  if (buffer.byteLength === 0) {
    throw new Error('OpenAI TTS returned empty audio.');
  }

  return {
    audioBytes: new Uint8Array(buffer),
    mimeType: 'audio/mpeg',
    provider: 'openai',
    latencyMs: Date.now() - startedAt,
  };
}
