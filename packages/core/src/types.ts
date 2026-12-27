export type UiLanguage = 'auto' | 'zh-CN' | 'en';

export type TargetLanguage =
  | 'zh-CN'
  | 'zh-TW'
  | 'en-US'
  | 'ja-JP'
  | 'ko-KR'
  | 'es-ES'
  | 'fr-FR'
  | 'de-DE'
  | 'pt-BR'
  | 'ru-RU'
  | 'it-IT'
  | 'ar-SA'
  | 'hi-IN'
  | 'vi-VN'
  | 'id-ID';

export type TranslatorMode = 'free' | 'chrome' | 'openai';

export interface FreeTranslatorConfig {
  preferChromeLocal: boolean; // In free mode, prefer Chrome Built-in Local Translator when available
}
export type LlmApiProtocol = 'openai' | 'anthropic';
export type TtsMode = 'free' | 'volcengine' | 'openai' | 'gemini';
export type VolcengineApiVersion = 'v3' | 'v1';
export type VolcengineV3AuthMode = 'api-key' | 'app-access';
export type VolcengineCloneGeneration = 'icl-2.0' | 'icl-1.0';
export type VoiceCloneProvider = 'local-mlx' | 'volcengine';
export type AsrMode = 'local-whisper' | 'openai' | 'volcengine';

export interface LlmConfig {
  presetId: string;
  protocol: LlmApiProtocol;
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature: number;
  customPrompt: string;
}

export interface VolcengineTtsConfig {
  apiVersion: VolcengineApiVersion;
  v3AuthMode: VolcengineV3AuthMode;
  apiKey: string;
  appId: string;
  accessToken: string;
  cluster: string;
  resourceId: string;
  voiceType: string;
  customVoiceType: string;
}

export interface OpenAiTtsConfig {
  presetId: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  voice: string;
  customVoice: string;
}

export interface GeminiTtsConfig {
  apiKey: string; // Optional override; auto-reuses Gemini LLM Key when blank
  model: string; // e.g. gemini-3.8-flash-lite-tts | gemini-3.8-flash-tts
  voice: string; // e.g. Kore | Zephyr | Puck | Charon
  customVoice: string;
  styleInstruction: string; // Optional speech_metadata style e.g. "natural and conversational"
}

export type GeminiLiveVoiceMode = 'clone' | 'preset';

export interface GeminiLiveTranslateConfig {
  apiKey: string; // Optional override; auto-reuses Gemini TTS / Gemini LLM Key when blank
  model: string; // e.g. gemini-4-live-translate
  voiceMode: GeminiLiveVoiceMode; // 'clone' (preserve original speaker) | 'preset' (fixed voice)
  presetVoice: string; // e.g. zh-cn-techagent-1 | zh-cn-concierge-1 | Kore
  customVoice: string; // Optional override for any of Google's 2,150 prebuilt voices
  echoTargetLanguage: boolean; // Whether to repeat speech already in target language (default false)
  systemInstruction: string; // Optional glossary / style prompt passed at session setup
  autoPauseOnSilence: boolean; // Pause upstream PCM sending during video pause/silence to save tokens
}

export interface FreeTtsConfig {
  preferEdge: boolean;
  edgeVoice: string;
  webSpeechVoice: string;
}

export interface OpenAiAsrConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  language: string;
}

export interface VolcengineAsrConfig {
  authMode: VolcengineV3AuthMode;
  apiKey: string;
  appId: string;
  accessToken: string;
  resourceId: string;
}

export interface LocalWhisperConfig {
  model: string;
  language: string;
}

export interface AsrConfig {
  mode: AsrMode;
  openai: OpenAiAsrConfig;
  volcengine: VolcengineAsrConfig;
  localWhisper: LocalWhisperConfig;
}

export interface VolcengineVoiceCloneConfig {
  enabled: boolean;
  provider: VoiceCloneProvider; // 'local-mlx' (free unlimited on Apple Silicon) | 'volcengine'
  localModel: string; // e.g. mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit
  generation: VolcengineCloneGeneration;
  speakerId: string; // Allocated S_xxx voice slot from Volcengine Console
  appId: string; // Optional override; falls back to volcengine.appId
  accessToken: string; // Optional override; falls back to volcengine.accessToken
}

export type ColabGpuTier = 'auto' | 'T4' | 'L4' | 'A100';

export interface StudioPreferences {
  enabled?: boolean; // Optional power-user mode: show local EarSub Studio / Colab export buttons in video capsule
  studioUrl: string;
  useColabCloud?: boolean;
  colabGpu?: ColabGpuTier;
  syncIcloud: boolean;
  syncGdrive: boolean;
  outputMp4: boolean;
  outputMp3: boolean;
  embedSubtitles: boolean;
  burnSubtitles: boolean; // Hardcode large Chinese subtitles into video frames for Google Drive online preview
  cloneOriginalVoice: boolean;
}

export interface PlaybackPreferences {
  originalVolume: number; // 0.0 - 1.0, default 0.12
  dubVolume: number; // 0.0 - 1.0, default 1.0
  basePlaybackRate: number; // 0.75 - 1.5, default 1.0
  maxAdaptiveSpeed: number; // 1.1 - 1.75, default 1.45
  showLiveCaption: boolean; // default true
}

export interface EarSubSettings {
  uiLanguage: UiLanguage;
  targetLanguage: TargetLanguage;
  translatorMode: TranslatorMode;
  freeTranslator: FreeTranslatorConfig;
  ttsMode: TtsMode;
  llm: LlmConfig;
  volcengine: VolcengineTtsConfig;
  openaiTts: OpenAiTtsConfig;
  geminiTts: GeminiTtsConfig;
  liveTranslate: GeminiLiveTranslateConfig;
  freeTts: FreeTtsConfig;
  playback: PlaybackPreferences;
  asr: AsrConfig;
  voiceClone: VolcengineVoiceCloneConfig;
  studio: StudioPreferences;
}

export interface SubtitleCue {
  start: number; // seconds
  end: number; // seconds
  text: string;
}

export interface MergedSegment {
  id: number;
  start: number; // seconds
  end: number; // seconds
  sourceText: string;
  translatedText?: string;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface TranslationResult {
  translatedTexts: string[];
  provider: TranslatorMode;
  latencyMs: number;
  usage?: TokenUsage;
}

export interface TtsAudioResult {
  audioBytes: Uint8Array;
  mimeType: string;
  provider: 'volcengine' | 'openai' | 'gemini' | 'edge';
  latencyMs: number;
}

export interface AsrTranscriptionResult {
  cues: SubtitleCue[];
  provider: AsrMode;
  latencyMs: number;
  language?: string;
}

export interface LlmModelOption {
  id: string;
  labelZh: string;
  labelEn: string;
}

export interface LlmPreset {
  id: string;
  protocol: LlmApiProtocol;
  nameZh: string;
  nameEn: string;
  baseUrl: string;
  defaultModel: string;
  models: LlmModelOption[];
  placeholderKey: string;
  docUrl?: string;
}

export interface VoiceOption {
  id: string;
  labelZh: string;
  labelEn: string;
  group?: 'v3-3.0' | 'v3-2.0' | 'v3-1.0' | 'v1';
  language?: TargetLanguage;
  recommendedResourceId?: string;
  recommendedCluster?: string;
}

export interface TargetLanguageInfo {
  code: TargetLanguage;
  labelZh: string;
  labelEn: string;
  googleCode: string;
  defaultEdgeVoice: string;
  sampleSourceText: string;
  samplePreviewText: string;
}

export const DEFAULT_SETTINGS: EarSubSettings = {
  uiLanguage: 'auto',
  targetLanguage: 'zh-CN',
  translatorMode: 'free',
  freeTranslator: {
    preferChromeLocal: true,
  },
  ttsMode: 'free',
  llm: {
    presetId: 'openai',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-6-luna',
    temperature: 0.3,
    customPrompt: '',
  },
  volcengine: {
    apiVersion: 'v3',
    v3AuthMode: 'api-key',
    apiKey: '',
    appId: '',
    accessToken: '',
    cluster: 'volcano_tts',
    resourceId: 'doubao-seed-tts-3.0',
    voiceType: 'multi_female_tuanzi_v3_uranus_bigtts',
    customVoiceType: '',
  },
  openaiTts: {
    presetId: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-audio-mini',
    voice: 'nova',
    customVoice: '',
  },
  geminiTts: {
    apiKey: '',
    model: 'gemini-3.8-flash-lite-tts',
    voice: 'Kore',
    customVoice: '',
    styleInstruction: 'natural, clear, conversational podcast narrator',
  },
  liveTranslate: {
    apiKey: '',
    model: 'gemini-4-live-translate',
    voiceMode: 'clone',
    presetVoice: 'zh-cn-techagent-1',
    customVoice: '',
    echoTargetLanguage: false,
    systemInstruction:
      'Translate naturally and concisely for video listening. Keep tech terms and product names like AI, API, Agent, LLM, Claude, OpenAI, Anthropic, and GitHub untranslated when natural.',
    autoPauseOnSilence: true,
  },
  freeTts: {
    preferEdge: true,
    edgeVoice: 'zh-CN-XiaoxiaoNeural',
    webSpeechVoice: '',
  },
  playback: {
    originalVolume: 0.12,
    dubVolume: 1.0,
    basePlaybackRate: 1.0,
    maxAdaptiveSpeed: 1.45,
    showLiveCaption: true,
  },
  asr: {
    mode: 'local-whisper',
    openai: {
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      model: 'whisper-1',
      language: '',
    },
    volcengine: {
      authMode: 'app-access',
      apiKey: '',
      appId: '',
      accessToken: '',
      resourceId: 'volc.bigasr.auc_turbo',
    },
    localWhisper: {
      model: 'mlx-community/whisper-large-v3-turbo',
      language: '',
    },
  },
  voiceClone: {
    enabled: false,
    provider: 'local-mlx',
    localModel: 'mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit',
    generation: 'icl-2.0',
    speakerId: '',
    appId: '',
    accessToken: '',
  },
  studio: {
    enabled: false,
    studioUrl: 'http://127.0.0.1:3456',
    useColabCloud: false,
    colabGpu: 'auto',
    syncIcloud: false,
    syncGdrive: true,
    outputMp4: true,
    outputMp3: false,
    embedSubtitles: true,
    burnSubtitles: false,
    cloneOriginalVoice: false,
  },
};
