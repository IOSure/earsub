import type { TtsAudioResult } from '../types.js';
import { concatUint8Arrays, randomUuid } from '../utils/encoding.js';

const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const CHROMIUM_FULL_VERSION = '130.0.2849.68';
const SEC_MS_GEC_VERSION = `1-${CHROMIUM_FULL_VERSION}`;
const WIN_EPOCH_OFFSET_SEC = 11644473600;
const WINDOW_SEC = 300;
const EDGE_WSS_BASE =
  'wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1';

/**
 * Generates Microsoft Edge TTS Sec-MS-GEC token using standard Web Crypto API
 * so it runs identically in Chrome Extension Service Workers and Node.js.
 */
export async function generateSecMsGec(unixSeconds?: number): Promise<string> {
  let ticksSec = (unixSeconds ?? Date.now() / 1000) + WIN_EPOCH_OFFSET_SEC;
  ticksSec -= ticksSec % WINDOW_SEC;
  const ticks = Math.floor(ticksSec * 1e7);
  const strToHash = `${ticks}${TRUSTED_CLIENT_TOKEN}`;

  const data = new TextEncoder().encode(strToHash);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = new Uint8Array(hashBuffer);
  return Array.from(hashArray)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

function escapeXml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildEdgeSsml(text: string, voice: string): string {
  const langMatch = voice.match(/^([a-z]{2}-[A-Z]{2})/);
  const xmlLang = langMatch ? langMatch[1] : 'zh-CN';
  return `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${xmlLang}'><voice name='${escapeXml(voice)}'><prosody pitch='+0Hz' rate='+0%' volume='+0%'>${escapeXml(text)}</prosody></voice></speak>`;
}

/**
 * Synthesizes MP3 audio using Microsoft Edge's free neural Read Aloud WebSocket endpoint.
 * Note: Callers should always wrap this with automatic fallback to browser Web Speech API
 * since Microsoft periodically updates WebSocket anti-abuse headers.
 */
export async function synthesizeWithEdgeTts(options: {
  text: string;
  voice: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<TtsAudioResult> {
  const { text, voice, timeoutMs = 12000, signal } = options;
  if (typeof WebSocket === 'undefined') {
    throw new Error('WebSocket is unavailable in this environment.');
  }

  const startedAt = Date.now();
  const connectionId = randomUuid().replace(/-/g, '');
  const secMsGec = await generateSecMsGec();
  const wsUrl = `${EDGE_WSS_BASE}?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}&Sec-MS-GEC=${secMsGec}&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}&ConnectionId=${connectionId}`;

  return new Promise<TtsAudioResult>((resolve, reject) => {
    const audioChunks: Uint8Array[] = [];
    let settled = false;

    const ws = new WebSocket(wsUrl);
    ws.binaryType = 'arraybuffer';

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      try {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      } catch {
        // ignore close error
      }
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const succeed = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (audioChunks.length === 0) {
        reject(new Error('Edge TTS returned empty audio stream.'));
        return;
      }
      resolve({
        audioBytes: concatUint8Arrays(audioChunks),
        mimeType: 'audio/mpeg',
        provider: 'edge',
        latencyMs: Date.now() - startedAt,
      });
    };

    const onAbort = () => fail(new Error('Edge TTS aborted.'));
    signal?.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      fail(new Error(`Edge TTS timed out after ${timeoutMs}ms.`));
    }, timeoutMs);

    ws.onopen = () => {
      const timestamp = new Date().toUTCString();
      const configMsg =
        `X-Timestamp:${timestamp}\r\n` +
        'Content-Type:application/json; charset=utf-8\r\n' +
        'Path:speech.config\r\n\r\n' +
        JSON.stringify({
          context: {
            synthesis: {
              audio: {
                metadataoptions: {
                  sentenceBoundaryEnabled: 'false',
                  wordBoundaryEnabled: 'false',
                },
                outputFormat: 'audio-24khz-48kbitrate-mono-mp3',
              },
            },
          },
        });
      ws.send(configMsg);

      const requestId = randomUuid().replace(/-/g, '');
      const ssml = buildEdgeSsml(text, voice);
      const ssmlMsg =
        `X-RequestId:${requestId}\r\n` +
        'Content-Type:application/ssml+xml\r\n' +
        `X-Timestamp:${timestamp}Z\r\n` +
        'Path:ssml\r\n\r\n' +
        ssml;
      ws.send(ssmlMsg);
    };

    ws.onmessage = async (event) => {
      if (typeof event.data === 'string') {
        if (event.data.includes('Path:turn.end')) {
          succeed();
        }
        return;
      }

      let buffer: ArrayBuffer;
      if (event.data instanceof ArrayBuffer) {
        buffer = event.data;
      } else if (event.data instanceof Blob) {
        buffer = await event.data.arrayBuffer();
      } else {
        return;
      }

      if (buffer.byteLength < 2) return;
      const view = new DataView(buffer);
      const headerLen = view.getUint16(0);
      const dataStart = 2 + headerLen;
      if (dataStart >= buffer.byteLength) return;

      const headerBytes = new Uint8Array(buffer, 2, headerLen);
      const headerText = new TextDecoder().decode(headerBytes);
      if (headerText.includes('Path:audio')) {
        audioChunks.push(new Uint8Array(buffer.slice(dataStart)));
      }
    };

    ws.onerror = () => {
      fail(new Error('Edge TTS WebSocket connection failed (Microsoft endpoint may be blocked or rotated).'));
    };

    ws.onclose = (ev) => {
      if (!settled) {
        if (audioChunks.length > 0 && ev.code === 1000) {
          succeed();
        } else {
          fail(new Error(`Edge TTS WebSocket closed unexpectedly (code ${ev.code}).`));
        }
      }
    };
  });
}
