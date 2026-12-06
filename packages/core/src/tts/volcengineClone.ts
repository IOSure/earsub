import type { VolcengineCloneGeneration, VolcengineVoiceCloneConfig } from '../types.js';
import { bytesToBase64 } from '../utils/encoding.js';

export const VOLCENGINE_CLONE_UPLOAD_ENDPOINT =
  'https://openspeech.bytedance.com/api/v1/mega_tts/audio/upload';
export const VOLCENGINE_CLONE_STATUS_ENDPOINT =
  'https://openspeech.bytedance.com/api/v1/mega_tts/status';

export interface VolcengineCloneStatusResult {
  speakerId: string;
  status: number; // 0=NotFound, 1=Training, 2=Success, 3=Failed, 4=Active
  statusLabel: 'not-found' | 'training' | 'ready' | 'failed' | 'unknown';
  version?: string;
  raw: Record<string, unknown>;
}

export function getVolcengineCloneParams(generation: VolcengineCloneGeneration): {
  modelType: number;
  uploadResourceId: string;
  ttsResourceId: string;
} {
  if (generation === 'icl-2.0') {
    return {
      modelType: 4,
      uploadResourceId: 'seed-icl-2.0',
      ttsResourceId: 'seed-icl-2.0',
    };
  }
  return {
    modelType: 1,
    uploadResourceId: 'volc.megatts.voiceclone',
    ttsResourceId: 'seed-icl-1.0',
  };
}

/**
 * Infers Volcengine mega_tts language code from source transcript text:
 * 0 = Chinese, 1 = English, 2 = Japanese, 3 = Spanish
 */
export function detectVolcengineLanguageCode(sampleText: string): number {
  const s = sampleText.trim();
  if (!s) return 1; // default English for foreign videos
  const cjkCount = (s.match(/[\u4e00-\u9fff]/g) || []).length;
  const kanaCount = (s.match(/[\u3040-\u30ff]/g) || []).length;
  const latinCount = (s.match(/[A-Za-z]/g) || []).length;
  if (kanaCount >= 4) return 2;
  if (cjkCount > latinCount && cjkCount >= 4) return 0;
  return 1;
}

export function buildVolcengineCloneUploadRequest(params: {
  audioBytes: Uint8Array;
  audioFormat?: 'wav' | 'mp3' | 'm4a' | 'ogg';
  sampleText?: string;
  config: VolcengineVoiceCloneConfig;
}) {
  const { audioBytes, audioFormat = 'wav', sampleText = '', config } = params;
  const gen = getVolcengineCloneParams(config.generation);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer;${config.accessToken.trim()}`,
    'Resource-Id': gen.uploadResourceId,
  };

  const body = {
    appid: config.appId.trim(),
    speaker_id: config.speakerId.trim(),
    audios: [
      {
        audio_bytes: bytesToBase64(audioBytes),
        audio_format: audioFormat,
        ...(sampleText.trim() ? { text: sampleText.trim().slice(0, 300) } : {}),
      },
    ],
    source: 2,
    language: detectVolcengineLanguageCode(sampleText),
    model_type: gen.modelType,
  };

  return {
    url: VOLCENGINE_CLONE_UPLOAD_ENDPOINT,
    headers,
    body,
    ttsResourceId: gen.ttsResourceId,
  };
}

export function buildVolcengineCloneStatusRequest(config: VolcengineVoiceCloneConfig) {
  const gen = getVolcengineCloneParams(config.generation);
  return {
    url: VOLCENGINE_CLONE_STATUS_ENDPOINT,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer;${config.accessToken.trim()}`,
      'Resource-Id': gen.uploadResourceId,
    },
    body: {
      appid: config.appId.trim(),
      speaker_id: config.speakerId.trim(),
    },
  };
}

function assertCloneCredentials(config: VolcengineVoiceCloneConfig): void {
  if (!config.appId.trim() || !config.accessToken.trim()) {
    throw new Error(
      'Volcengine Voice Cloning requires App ID and Access Token (reuses your Volcengine TTS credentials if filled).',
    );
  }
  if (!config.speakerId.trim()) {
    throw new Error(
      'Volcengine Voice Cloning requires an allocated Speaker ID (e.g. S_xxxxxxxx) from your Volcengine Console.',
    );
  }
}

export async function uploadVoiceCloneSample(params: {
  audioBytes: Uint8Array;
  audioFormat?: 'wav' | 'mp3' | 'm4a' | 'ogg';
  sampleText?: string;
  config: VolcengineVoiceCloneConfig;
  signal?: AbortSignal;
}): Promise<{ speakerId: string; ttsResourceId: string }> {
  assertCloneCredentials(params.config);
  const req = buildVolcengineCloneUploadRequest(params);

  const res = await fetch(req.url, {
    method: 'POST',
    headers: req.headers,
    body: JSON.stringify(req.body),
    signal: params.signal,
  });

  const data = (await res.json().catch(() => null)) as {
    BaseResp?: { StatusCode?: number; StatusMessage?: string };
    speaker_id?: string;
    message?: string;
  } | null;

  if (!res.ok) {
    throw new Error(
      `Volcengine Voice Clone upload HTTP ${res.status}: ${data?.BaseResp?.StatusMessage || data?.message || res.statusText}`,
    );
  }

  const statusCode = data?.BaseResp?.StatusCode;
  if (typeof statusCode === 'number' && statusCode !== 0) {
    throw new Error(
      `Volcengine Voice Clone upload failed [${statusCode}]: ${data?.BaseResp?.StatusMessage || 'Unknown error'}`,
    );
  }

  return {
    speakerId: data?.speaker_id || params.config.speakerId.trim(),
    ttsResourceId: req.ttsResourceId,
  };
}

export async function queryVoiceCloneStatus(params: {
  config: VolcengineVoiceCloneConfig;
  signal?: AbortSignal;
}): Promise<VolcengineCloneStatusResult> {
  assertCloneCredentials(params.config);
  const req = buildVolcengineCloneStatusRequest(params.config);

  const res = await fetch(req.url, {
    method: 'POST',
    headers: req.headers,
    body: JSON.stringify(req.body),
    signal: params.signal,
  });

  const data = (await res.json().catch(() => ({}))) as {
    BaseResp?: { StatusCode?: number; StatusMessage?: string };
    speaker_id?: string;
    status?: number;
    version?: string;
  };

  if (!res.ok) {
    throw new Error(
      `Volcengine Voice Clone status HTTP ${res.status}: ${data?.BaseResp?.StatusMessage || res.statusText}`,
    );
  }

  const code = data?.BaseResp?.StatusCode;
  if (typeof code === 'number' && code !== 0) {
    throw new Error(
      `Volcengine Voice Clone status error [${code}]: ${data?.BaseResp?.StatusMessage || 'Unknown error'}`,
    );
  }

  const st = Number(data.status ?? -1);
  const statusLabel: VolcengineCloneStatusResult['statusLabel'] =
    st === 0
      ? 'not-found'
      : st === 1
        ? 'training'
        : st === 2 || st === 4
          ? 'ready'
          : st === 3
            ? 'failed'
            : 'unknown';

  return {
    speakerId: data.speaker_id || params.config.speakerId.trim(),
    status: st,
    statusLabel,
    version: data.version,
    raw: data as Record<string, unknown>,
  };
}

export async function waitForVoiceCloneReady(params: {
  config: VolcengineVoiceCloneConfig;
  timeoutMs?: number;
  pollIntervalMs?: number;
  onStatus?: (status: VolcengineCloneStatusResult) => void;
  signal?: AbortSignal;
}): Promise<VolcengineCloneStatusResult> {
  const { config, timeoutMs = 120_000, pollIntervalMs = 2500, onStatus, signal } = params;
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (signal?.aborted) {
      throw new Error('Voice clone polling aborted.');
    }
    const status = await queryVoiceCloneStatus({ config, signal });
    onStatus?.(status);

    if (status.statusLabel === 'ready') {
      return status;
    }
    if (status.statusLabel === 'failed') {
      throw new Error(
        `Volcengine Voice Clone training failed for speaker ${status.speakerId}. The extracted clip may have loud background music or low speech clarity.`,
      );
    }

    await new Promise((r) => setTimeout(r, pollIntervalMs));
  }

  throw new Error(`Volcengine Voice Clone timed out after ${Math.round(timeoutMs / 1000)}s.`);
}
