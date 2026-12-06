import { getTargetLanguageInfo } from '../presets.js';
import type { TargetLanguage, TranslationResult } from '../types.js';

const SEPARATOR = '\n\n[[EARSUB_SEP]]\n\n';

async function translateSingleGoogle(
  text: string,
  googleTargetCode: string,
  signal?: AbortSignal,
): Promise<string> {
  const url = new URL('https://translate.googleapis.com/translate_a/single');
  url.searchParams.set('client', 'gtx');
  url.searchParams.set('sl', 'auto');
  url.searchParams.set('tl', googleTargetCode);
  url.searchParams.set('dt', 't');
  url.searchParams.set('q', text);

  const res = await fetch(url.toString(), { signal });
  if (!res.ok) {
    throw new Error(`Free translator HTTP ${res.status}: ${res.statusText}`);
  }

  const data = (await res.json()) as unknown[];
  const sentences = Array.isArray(data?.[0]) ? (data[0] as unknown[]) : [];
  const joined = sentences
    .map((item) => (Array.isArray(item) && typeof item[0] === 'string' ? item[0] : ''))
    .join('')
    .trim();

  return joined || text;
}

/**
 * Zero-config free machine translation fallback using Google Translate public endpoint.
 * Batches lines with a delimiter and gracefully falls back to individual calls if split drifts.
 */
export async function translateWithFreeFallback(options: {
  texts: string[];
  targetLanguage: TargetLanguage;
  signal?: AbortSignal;
}): Promise<TranslationResult> {
  const { texts, targetLanguage, signal } = options;
  if (texts.length === 0) {
    return { translatedTexts: [], provider: 'free', latencyMs: 0 };
  }

  const startedAt = Date.now();
  const langInfo = getTargetLanguageInfo(targetLanguage);

  // If single text or short batch, try combined call first
  const combined = texts.join(SEPARATOR);
  if (texts.length === 1 || combined.length <= 2600) {
    try {
      const translatedCombined = await translateSingleGoogle(combined, langInfo.googleCode, signal);
      if (texts.length === 1) {
        return {
          translatedTexts: [translatedCombined],
          provider: 'free',
          latencyMs: Date.now() - startedAt,
        };
      }
      const parts = translatedCombined
        .split(/\s*\[\[\s*EARSUB_SEP\s*\]\]\s*/i)
        .map((s) => s.trim());
      if (parts.length === texts.length && parts.every(Boolean)) {
        return {
          translatedTexts: parts,
          provider: 'free',
          latencyMs: Date.now() - startedAt,
        };
      }
    } catch {
      if (texts.length === 1) throw new Error('Free translation request failed. Please check your network.');
    }
  }

  // Fallback: translate items individually with bounded concurrency
  const results = new Array<string>(texts.length);
  const concurrency = 4;
  let cursor = 0;

  async function worker() {
    while (cursor < texts.length) {
      const idx = cursor++;
      results[idx] = await translateSingleGoogle(texts[idx], langInfo.googleCode, signal);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, texts.length) }, () => worker()));

  return {
    translatedTexts: results,
    provider: 'free',
    latencyMs: Date.now() - startedAt,
  };
}
