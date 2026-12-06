import type { EarSubSettings, TargetLanguage } from '../types.js';
import { USD_TO_CNY } from '../utils/costEstimator.js';

// Verified Google AI Studio paid rates for gemini-4-live-translate:
// Audio input: $3.50 / 1M tokens (~25 tok/s = 1,500 tok/min = $0.00525/min)
// Audio output: $21.00 / 1M tokens (~25 tok/s = 1,500 tok/min = $0.03150/min)
export const GEMINI_LIVE_TRANSLATE_INPUT_USD_PER_1M = 3.5;
export const GEMINI_LIVE_TRANSLATE_OUTPUT_USD_PER_1M = 21.0;

export function resolveGeminiLiveApiKey(settings: EarSubSettings): string {
  const ownKey = settings.liveTranslate?.apiKey?.trim();
  if (ownKey) return ownKey;
  const ttsKey = settings.geminiTts?.apiKey?.trim();
  if (ttsKey) return ttsKey;
  if (settings.llm?.presetId === 'gemini' && settings.llm?.apiKey?.trim()) {
    return settings.llm.apiKey.trim();
  }
  return '';
}

export function mapTargetLanguageToGeminiLiveCode(lang: TargetLanguage): string {
  switch (lang) {
    case 'zh-CN':
      return 'zh-Hans';
    case 'zh-TW':
      return 'zh-Hant';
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
    case 'pt-BR':
      return 'pt';
    case 'ru-RU':
      return 'ru';
    case 'it-IT':
      return 'it';
    case 'ar-SA':
      return 'ar';
    case 'hi-IN':
      return 'hi';
    case 'vi-VN':
      return 'vi';
    case 'id-ID':
      return 'id';
    default:
      return 'en';
  }
}

export function buildGeminiLiveTranslateWsUrl(apiKey: string): string {
  return `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(apiKey.trim())}`;
}

export interface GeminiLiveTranslateSetupPayload {
  setup: {
    model: string;
    generationConfig: {
      responseModalities: ['AUDIO'];
      translationConfig: {
        targetLanguageCode: string;
        echoTargetLanguage: boolean;
      };
      speechConfig?: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: string;
          };
        };
      };
    };
    inputAudioTranscription: Record<string, never>;
    outputAudioTranscription: Record<string, never>;
    contextWindowCompression: {
      slidingWindow: Record<string, never>;
    };
    sessionResumption: {
      handle?: string;
    };
    systemInstruction?: {
      parts: Array<{ text: string }>;
    };
  };
}

export function buildGeminiLiveTranslateSetupMessage(
  settings: EarSubSettings,
  sessionResumptionHandle?: string,
): GeminiLiveTranslateSetupPayload {
  const cfg = settings.liveTranslate;
  const rawModel = (cfg.model || 'gemini-4-live-translate').trim();
  const model = rawModel.startsWith('models/') ? rawModel : `models/${rawModel}`;
  const targetLanguageCode = mapTargetLanguageToGeminiLiveCode(settings.targetLanguage);

  const generationConfig: GeminiLiveTranslateSetupPayload['setup']['generationConfig'] = {
    responseModalities: ['AUDIO'],
    translationConfig: {
      targetLanguageCode,
      echoTargetLanguage: Boolean(cfg.echoTargetLanguage),
    },
  };

  if (cfg.voiceMode === 'preset') {
    const voiceName = (cfg.customVoice || cfg.presetVoice || 'zh-cn-techagent-1').trim();
    if (voiceName) {
      generationConfig.speechConfig = {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName,
          },
        },
      };
    }
  }

  const setup: GeminiLiveTranslateSetupPayload['setup'] = {
    model,
    generationConfig,
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    contextWindowCompression: {
      slidingWindow: {},
    },
    sessionResumption: sessionResumptionHandle ? { handle: sessionResumptionHandle } : {},
  };

  const sysText = cfg.systemInstruction?.trim();
  if (sysText) {
    setup.systemInstruction = {
      parts: [{ text: sysText }],
    };
  }

  return { setup };
}

export function estimateGeminiLiveTranslateCost(
  inputAudioTokens: number,
  outputAudioTokens: number,
): { usd: number; cny: number } {
  const safeIn = Math.max(0, inputAudioTokens);
  const safeOut = Math.max(0, outputAudioTokens);
  const usd =
    (safeIn / 1_000_000) * GEMINI_LIVE_TRANSLATE_INPUT_USD_PER_1M +
    (safeOut / 1_000_000) * GEMINI_LIVE_TRANSLATE_OUTPUT_USD_PER_1M;
  const cny = usd * USD_TO_CNY;
  return {
    usd: Number(usd.toFixed(5)),
    cny: Number(cny.toFixed(4)),
  };
}
