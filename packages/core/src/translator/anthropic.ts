import type { TranslationResult } from '../types.js';
import { normalizeBaseUrl } from '../utils/encoding.js';
import {
  buildDubbingSystemPrompt,
  buildDubbingUserPayload,
  executeResilientBatchTranslation,
  type LlmTranslateOptions,
} from './openai.js';

export function buildAnthropicRequest(options: LlmTranslateOptions) {
  const baseUrl = normalizeBaseUrl(options.config.baseUrl) || 'https://api.anthropic.com/v1';
  const endpoint = baseUrl.endsWith('/messages') ? baseUrl : `${baseUrl}/messages`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-api-key': options.config.apiKey.trim(),
    'anthropic-version': '2023-06-01',
    'anthropic-dangerous-direct-browser-access': 'true',
  };
  const body = {
    model: options.config.model.trim(),
    max_tokens: 4096,
    system: buildDubbingSystemPrompt(options.targetLanguage, options.config.customPrompt),
    messages: [
      {
        role: 'user',
        content: buildDubbingUserPayload(options.texts, options.durationsSec),
      },
    ],
  };
  return { url: endpoint, headers, body };
}

export async function translateWithAnthropic(
  options: LlmTranslateOptions,
): Promise<TranslationResult> {
  const { texts, durationsSec, config, signal } = options;
  if (texts.length === 0) {
    return { translatedTexts: [], provider: 'openai', latencyMs: 0 };
  }
  if (!config.apiKey.trim()) {
    throw new Error('Missing Claude API Key. Please configure your Anthropic API Key in Settings.');
  }
  if (!config.model.trim()) {
    throw new Error('Missing Claude Model name. Please select or enter a Claude model in Settings.');
  }

  const startedAt = Date.now();
  let totalInputTokens = 0;
  let totalOutputTokens = 0;

  const callOnce = async (subTexts: string[], subDurations?: number[]): Promise<string> => {
    const req = buildAnthropicRequest({
      ...options,
      texts: subTexts,
      durationsSec: subDurations,
    });
    const response = await fetch(req.url, {
      method: 'POST',
      headers: req.headers,
      body: JSON.stringify(req.body),
      signal,
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      throw new Error(
        `Claude HTTP ${response.status}: ${errBody.slice(0, 260) || response.statusText}`,
      );
    }

    const data = (await response.json()) as {
      content?: Array<{ type?: string; text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
      error?: { message?: string };
    };

    if (data.error?.message) {
      throw new Error(`Claude API Error: ${data.error.message}`);
    }

    if (data.usage) {
      totalInputTokens += Number(data.usage.input_tokens ?? 0);
      totalOutputTokens += Number(data.usage.output_tokens ?? 0);
    }

    const textBlock = data.content?.find(
      (item) => item.type === 'text' && typeof item.text === 'string',
    );
    if (!textBlock?.text) {
      throw new Error('Claude API returned an empty message.');
    }
    return textBlock.text;
  };

  const translatedTexts = await executeResilientBatchTranslation({
    texts,
    durationsSec,
    callOnce,
  });

  return {
    translatedTexts,
    provider: 'openai',
    latencyMs: Date.now() - startedAt,
    usage: {
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
    },
  };
}
