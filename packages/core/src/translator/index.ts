import type { EarSubSettings, TranslationResult } from '../types.js';
import { buildAnthropicRequest, translateWithAnthropic } from './anthropic.js';
import { translateWithFreeFallback } from './free.js';
import {
  buildDubbingSystemPrompt,
  buildDubbingUserPayload,
  executeResilientBatchTranslation,
  parseBatchTranslationAttempt,
  parseBatchTranslationOutput,
  translateWithOpenAi,
} from './openai.js';
import {
  buildDatedFilenameBase,
  cleanTitleSlug,
  formatLocalDate,
  summarizeVideoTitle,
} from './title.js';

export {
  buildAnthropicRequest,
  buildDatedFilenameBase,
  buildDubbingSystemPrompt,
  buildDubbingUserPayload,
  cleanTitleSlug,
  executeResilientBatchTranslation,
  formatLocalDate,
  parseBatchTranslationAttempt,
  parseBatchTranslationOutput,
  summarizeVideoTitle,
  translateWithAnthropic,
  translateWithFreeFallback,
  translateWithOpenAi,
};

export async function translateTexts(options: {
  texts: string[];
  durationsSec?: number[];
  settings: Pick<EarSubSettings, 'translatorMode' | 'targetLanguage' | 'llm'>;
  signal?: AbortSignal;
}): Promise<TranslationResult> {
  const { texts, durationsSec, settings, signal } = options;

  if (settings.translatorMode === 'openai') {
    const useAnthropic =
      settings.llm.protocol === 'anthropic' ||
      settings.llm.baseUrl.toLowerCase().includes('anthropic.com');

    if (useAnthropic) {
      return translateWithAnthropic({
        texts,
        durationsSec,
        targetLanguage: settings.targetLanguage,
        config: settings.llm,
        signal,
      });
    }

    return translateWithOpenAi({
      texts,
      durationsSec,
      targetLanguage: settings.targetLanguage,
      config: settings.llm,
      signal,
    });
  }

  return translateWithFreeFallback({
    texts,
    targetLanguage: settings.targetLanguage,
    signal,
  });
}
