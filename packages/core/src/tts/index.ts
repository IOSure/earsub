import { getTargetLanguageInfo } from '../presets.js';
import type { EarSubSettings, TtsAudioResult } from '../types.js';
import { synthesizeWithEdgeTts } from './edge.js';
import { synthesizeWithGeminiTts } from './gemini.js';
import { synthesizeWithOpenAiTts } from './openai.js';
import { synthesizeWithVolcengine } from './volcengine.js';

export { generateSecMsGec, synthesizeWithEdgeTts } from './edge.js';
export {
  buildGeminiTtsRequest,
  extractGeminiAudioFromResponse,
  GEMINI_INTERACTIONS_ENDPOINT,
  synthesizeWithGeminiTts,
} from './gemini.js';
export { isChatAudioModel, synthesizeWithOpenAiTts } from './openai.js';
export {
  buildVolcengineTts30Request,
  buildVolcengineV1Request,
  buildVolcengineV3Request,
  isVolcengineTts30,
  mapTargetLanguageToVolc30,
  parseVolcengineTts30ResponseText,
  parseVolcengineV3ResponseText,
  resolveVolcengineVoice,
  synthesizeWithVolcengine,
  VOLCENGINE_TTS30_BASE_ENDPOINT,
  VOLCENGINE_V1_ENDPOINT,
  VOLCENGINE_V3_ENDPOINT,
} from './volcengine.js';
export {
  buildVolcengineCloneStatusRequest,
  buildVolcengineCloneUploadRequest,
  detectVolcengineLanguageCode,
  getVolcengineCloneParams,
  queryVoiceCloneStatus,
  uploadVoiceCloneSample,
  VOLCENGINE_CLONE_STATUS_ENDPOINT,
  VOLCENGINE_CLONE_UPLOAD_ENDPOINT,
  waitForVoiceCloneReady,
  type VolcengineCloneStatusResult,
} from './volcengineClone.js';

export async function synthesizeSpeech(options: {
  text: string;
  settings: Pick<
    EarSubSettings,
    'ttsMode' | 'targetLanguage' | 'llm' | 'volcengine' | 'openaiTts' | 'geminiTts' | 'freeTts'
  >;
  signal?: AbortSignal;
}): Promise<TtsAudioResult> {
  const { text, settings, signal } = options;

  if (settings.ttsMode === 'volcengine') {
    return synthesizeWithVolcengine({
      text,
      config: settings.volcengine,
      targetLanguage: settings.targetLanguage,
      signal,
    });
  }

  if (settings.ttsMode === 'openai') {
    const fallbackOpenAiKey =
      settings.llm.presetId === 'openai' ? settings.llm.apiKey : undefined;
    return synthesizeWithOpenAiTts({
      text,
      config: settings.openaiTts,
      fallbackApiKey: fallbackOpenAiKey,
      signal,
    });
  }

  if (settings.ttsMode === 'gemini') {
    const fallbackGeminiKey =
      settings.llm.presetId === 'gemini' ? settings.llm.apiKey : undefined;
    return synthesizeWithGeminiTts({
      text,
      config: settings.geminiTts,
      fallbackApiKey: fallbackGeminiKey,
      signal,
    });
  }

  // Free mode: attempt Edge neural TTS first (caller falls back to browser voice if this fails)
  const langInfo = getTargetLanguageInfo(settings.targetLanguage);
  const edgeVoice = settings.freeTts.edgeVoice || langInfo.defaultEdgeVoice;
  return synthesizeWithEdgeTts({
    text,
    voice: edgeVoice,
    signal,
  });
}
