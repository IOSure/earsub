import type { AsrMode, EarSubSettings, SubtitleCue, TokenUsage, TranslatorMode } from '@earsub/core';

export type LiveTranslateStatus =
  | 'idle'
  | 'connecting'
  | 'live'
  | 'paused-silence'
  | 'reconnecting'
  | 'error';

export interface LiveTranslateStateSnapshot {
  status: LiveTranslateStatus;
  tabId: number | null;
  tabTitle?: string;
  model?: string;
  voiceLabel?: string;
  caption: string;
  sourceText: string;
  elapsedSec: number;
  inputTokens: number;
  outputTokens: number;
  estCny: number;
  error?: string;
}

export const IDLE_LIVE_TRANSLATE_STATE: LiveTranslateStateSnapshot = {
  status: 'idle',
  tabId: null,
  caption: '',
  sourceText: '',
  elapsedSec: 0,
  inputTokens: 0,
  outputTokens: 0,
  estCny: 0,
};

export type BackgroundRequest =
  | { type: 'GET_SETTINGS' }
  | { type: 'SAVE_SETTINGS'; settings: EarSubSettings }
  | {
      type: 'TRANSLATE_BATCH';
      texts: string[];
      durationsSec?: number[];
      settingsOverride?: EarSubSettings;
    }
  | { type: 'SYNTHESIZE_SEGMENT'; text: string; settingsOverride?: EarSubSettings }
  | { type: 'FETCH_TEXT'; url: string }
  | {
      type: 'SEND_TO_STUDIO';
      videoUrl: string;
      forceAsr?: boolean;
      syncToCloud?: boolean;
      cloneOriginalVoice?: boolean;
    }
  | { type: 'TRANSCRIBE_VIA_STUDIO'; videoUrl: string }
  | { type: 'CHECK_VOICE_CLONE'; settingsOverride?: EarSubSettings }
  | {
      type: 'START_LIVE_TRANSLATE';
      tabId?: number;
      streamId?: string;
      tabTitle?: string;
    }
  | { type: 'STOP_LIVE_TRANSLATE' }
  | { type: 'GET_LIVE_TRANSLATE_STATUS' }
  | { type: 'TEST_LIVE_TRANSLATE_CONNECTION'; settingsOverride?: EarSubSettings }
  | { type: 'OPEN_OPTIONS' };

export interface TranslateBatchResponse {
  ok: true;
  translatedTexts: string[];
  provider: TranslatorMode;
  latencyMs: number;
  usage?: TokenUsage;
}

export interface SynthesizeSegmentResponse {
  ok: true;
  audioBase64?: string;
  mimeType?: string;
  provider: 'volcengine' | 'openai' | 'gemini' | 'edge' | 'web-speech';
  latencyMs: number;
  fallbackToWebSpeech?: boolean;
  edgeError?: string;
}

export interface FetchTextResponse {
  ok: true;
  text: string;
}

export interface SendToStudioResponse {
  ok: true;
  jobId: string;
  studioUrl: string;
}

export interface TranscribeViaStudioResponse {
  ok: true;
  cues: SubtitleCue[];
  provider: AsrMode;
  cached: boolean;
}

export interface CheckVoiceCloneResponse {
  ok: true;
  speakerId: string;
  status: number;
  statusLabel: string;
}

export interface LiveTranslateActionResponse {
  ok: true;
  state: LiveTranslateStateSnapshot;
  isThisTab?: boolean;
}

export interface TestLiveTranslateResponse {
  ok: true;
  model: string;
  latencyMs: number;
}

export interface ErrorResponse {
  ok: false;
  error: string;
  code?: 'NEEDS_USER_GESTURE' | 'MISSING_API_KEY';
}

export type BackgroundResponse<T> = T | ErrorResponse;

export async function sendBackgroundMessage<T>(
  message: BackgroundRequest,
): Promise<BackgroundResponse<T>> {
  if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(message, (response: BackgroundResponse<T>) => {
        const lastError = chrome.runtime.lastError;
        if (lastError) {
          resolve({ ok: false, error: lastError.message || 'Extension messaging error.' });
          return;
        }
        resolve(response ?? { ok: false, error: 'Empty response from background worker.' });
      });
    });
  }

  return { ok: false, error: 'Chrome extension runtime is not available.' };
}
