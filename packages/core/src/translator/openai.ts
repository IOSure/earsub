import { getTargetLanguageInfo } from '../presets.js';
import type { LlmConfig, TargetLanguage, TranslationResult } from '../types.js';
import { normalizeBaseUrl } from '../utils/encoding.js';

export interface LlmTranslateOptions {
  texts: string[];
  durationsSec?: number[];
  targetLanguage: TargetLanguage;
  config: LlmConfig;
  signal?: AbortSignal;
}

export function buildDubbingSystemPrompt(targetLanguage: TargetLanguage, customPrompt?: string): string {
  const langInfo = getTargetLanguageInfo(targetLanguage);
  const base = [
    `You are an expert video dubbing scriptwriter translating video subtitles into natural, spoken ${langInfo.labelEn} (${langInfo.labelZh}).`,
    'Rules:',
    '1. Make every line sound natural when read aloud by a human voiceover—conversational, clear, and easy to follow without looking at the screen.',
    '2. Keep translations concise to match each item\'s target durationSec (if provided) so the voiceover stays naturally synced with the video.',
    '3. Keep technical terms/product names accurate and idiomatic; remove filler stutters.',
    '4. NEVER merge or skip items. Translate EVERY input item 1-to-1 preserving its exact numeric "id".',
    '5. Output ONLY valid JSON in the exact format {"items":[{"id":0,"text":"..."},{"id":1,"text":"..."}]}. No markdown code fences, no commentary.',
  ].join('\n');

  const extra = customPrompt?.trim();
  return extra ? `${base}\n\nAdditional user style instructions:\n${extra}` : base;
}

export function buildDubbingUserPayload(texts: string[], durationsSec?: number[]): string {
  return JSON.stringify({
    items: texts.map((text, idx) => ({
      id: idx,
      ...(durationsSec && durationsSec[idx] !== undefined
        ? { durationSec: Number(durationsSec[idx].toFixed(1)) }
        : {}),
      text,
    })),
  });
}

export interface ParsedBatchAttempt {
  matched: Map<number, string>;
  complete: string[] | null;
}

/**
 * Parses indexed JSON {"items":[{"id":0,"text":"..."}]}, legacy {"translations":["..."]},
 * bare JSON arrays, or numbered fallback lines. Returns partial ID matches when available
 * so callers can retry only missing indices rather than failing the whole batch.
 */
export function parseBatchTranslationAttempt(
  rawContent: string,
  expectedCount: number,
): ParsedBatchAttempt {
  const matched = new Map<number, string>();
  const trimmed = rawContent.trim();
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const jsonCandidates = [unfenced];
  const objMatch = unfenced.match(/\{[\s\S]*\}/);
  if (objMatch) jsonCandidates.push(objMatch[0]);
  const arrMatch = unfenced.match(/\[[\s\S]*\]/);
  if (arrMatch) jsonCandidates.push(arrMatch[0]);

  for (const candidate of jsonCandidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);

      // Format A: {"items": [{"id": 0, "text": "..."}]}
      const itemsList =
        parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown[] }).items)
          ? (parsed as { items: unknown[] }).items
          : Array.isArray(parsed) && parsed.every((x) => x && typeof x === 'object' && 'id' in x)
            ? parsed
            : null;

      if (itemsList) {
        for (const entry of itemsList) {
          if (!entry || typeof entry !== 'object') continue;
          const rec = entry as { id?: number | string; text?: string; translation?: string };
          const id = Number(rec.id);
          const val = String(rec.text ?? rec.translation ?? '').trim();
          if (Number.isInteger(id) && id >= 0 && id < expectedCount && val) {
            matched.set(id, val);
          }
        }
        if (matched.size === expectedCount) {
          return {
            matched,
            complete: Array.from({ length: expectedCount }, (_, i) => matched.get(i)!),
          };
        }
      }

      // Format B: {"translations": ["...", "..."]} or bare string[]
      const strList = Array.isArray(parsed)
        ? parsed
        : parsed &&
            typeof parsed === 'object' &&
            Array.isArray((parsed as { translations?: unknown[] }).translations)
          ? (parsed as { translations: unknown[] }).translations
          : null;

      if (strList && strList.every((v) => typeof v === 'string')) {
        if (strList.length === expectedCount) {
          const complete = strList.map((v) => String(v).trim());
          complete.forEach((v, i) => matched.set(i, v));
          return { matched, complete };
        }
      }
    } catch {
      // continue trying fallbacks
    }
  }

  // Single-item request: accept clean plain text response
  if (expectedCount === 1) {
    const cleaned = unfenced.replace(/^["']|["']$/g, '').trim();
    if (cleaned && !cleaned.startsWith('{') && !cleaned.startsWith('[')) {
      matched.set(0, cleaned);
      return { matched, complete: [cleaned] };
    }
  }

  // Fallback: numbered/line-separated output
  const lines = unfenced
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:\[\d+\]|\d+[.)、])\s*/, '').trim())
    .filter(Boolean);
  if (lines.length === expectedCount) {
    lines.forEach((v, i) => matched.set(i, v));
    return { matched, complete: lines };
  }

  return { matched, complete: null };
}

export function parseBatchTranslationOutput(rawContent: string, expectedCount: number): string[] {
  const attempt = parseBatchTranslationAttempt(rawContent, expectedCount);
  if (attempt.complete) return attempt.complete;
  throw new Error(
    `LLM returned mismatched translation count (matched ${attempt.matched.size}/${expectedCount}). Raw snippet: ${rawContent.trim().slice(0, 180)}`,
  );
}

/**
 * Shared resilient runner: calls a single-request LLM completion function, repairs any
 * missing IDs, and recursively splits the batch in half if an LLM merges or truncates lines.
 */
export async function executeResilientBatchTranslation(params: {
  texts: string[];
  durationsSec?: number[];
  callOnce: (subTexts: string[], subDurations?: number[]) => Promise<string>;
}): Promise<string[]> {
  const { texts, durationsSec, callOnce } = params;
  if (texts.length === 0) return [];

  const raw = await callOnce(texts, durationsSec);
  const attempt = parseBatchTranslationAttempt(raw, texts.length);
  if (attempt.complete) {
    return attempt.complete;
  }

  // If we got most items by explicit ID, only retry the few missing ones!
  if (attempt.matched.size > 0 && attempt.matched.size < texts.length) {
    const missingIndices: number[] = [];
    for (let i = 0; i < texts.length; i++) {
      if (!attempt.matched.has(i)) missingIndices.push(i);
    }
    if (missingIndices.length < texts.length) {
      const retryTexts = missingIndices.map((i) => texts[i]);
      const retryDurations = durationsSec ? missingIndices.map((i) => durationsSec[i]) : undefined;
      const filled = await executeResilientBatchTranslation({
        texts: retryTexts,
        durationsSec: retryDurations,
        callOnce,
      });
      missingIndices.forEach((origIdx, k) => {
        attempt.matched.set(origIdx, filled[k]);
      });
      return Array.from({ length: texts.length }, (_, i) => attempt.matched.get(i) ?? texts[i]);
    }
  }

  // Otherwise split batch in half and recurse (e.g. 12 -> 6 + 6 -> 3 + 3 -> 1)
  if (texts.length > 1) {
    const mid = Math.ceil(texts.length / 2);
    const left = await executeResilientBatchTranslation({
      texts: texts.slice(0, mid),
      durationsSec: durationsSec?.slice(0, mid),
      callOnce,
    });
    const right = await executeResilientBatchTranslation({
      texts: texts.slice(mid),
      durationsSec: durationsSec?.slice(mid),
      callOnce,
    });
    return [...left, ...right];
  }

  // Single line fallback: extract any usable text even from malformed JSON
  const extracted = raw.match(/"(?:text|translations)"\s*:\s*(?:\[\s*)?"([^"]+)"/)?.[1];
  if (extracted) return [extracted.trim()];
  const stripped = raw.replace(/^```(?:json)?|```$/gi, '').trim();
  if (stripped) return [stripped];

  throw new Error(
    `LLM failed to return a valid translation for line. Raw snippet: ${raw.slice(0, 180)}`,
  );
}

export async function translateWithOpenAi(options: LlmTranslateOptions): Promise<TranslationResult> {
  const { texts, durationsSec, targetLanguage, config, signal } = options;
  if (texts.length === 0) {
    return { translatedTexts: [], provider: 'openai', latencyMs: 0 };
  }

  const baseUrl = normalizeBaseUrl(config.baseUrl);
  if (!baseUrl) {
    throw new Error('Missing LLM Base URL. Please configure your LLM API endpoint in Settings.');
  }
  if (!config.apiKey.trim()) {
    throw new Error('Missing LLM API Key. Please configure your API Key in Settings.');
  }
  if (!config.model.trim()) {
    throw new Error('Missing LLM Model name. Please select or enter a model in Settings.');
  }

  const startedAt = Date.now();
  const endpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
  const systemPrompt = buildDubbingSystemPrompt(targetLanguage, config.customPrompt);
  let totalInputTokens = 0;
  let totalOutputTokens = 0;

  const callOnce = async (subTexts: string[], subDurations?: number[]): Promise<string> => {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: config.model.trim(),
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: buildDubbingUserPayload(subTexts, subDurations) },
        ],
      }),
      signal,
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      throw new Error(
        `LLM HTTP ${response.status}: ${errBody.slice(0, 260) || response.statusText}`,
      );
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
      error?: { message?: string };
    };

    if (data.error?.message) {
      throw new Error(`LLM API Error: ${data.error.message}`);
    }

    if (data.usage) {
      totalInputTokens += Number(data.usage.prompt_tokens ?? 0);
      totalOutputTokens += Number(data.usage.completion_tokens ?? 0);
    }

    const content = data.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error('LLM API returned an empty completion.');
    }
    return content;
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
