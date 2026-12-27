import { getTargetLanguageInfo } from '../presets.js';
import type { TargetLanguage, TranslationResult } from '../types.js';

const SEPARATOR = '\n\n[[EARSUB_SEP]]\n\n';
const COOLDOWN_MS = 5 * 60 * 1000;

interface ProviderCooldowns {
  edgeUntil: number;
  googleGtxUntil: number;
  myMemoryUntil: number;
}

const cooldowns: ProviderCooldowns = {
  edgeUntil: 0,
  googleGtxUntil: 0,
  myMemoryUntil: 0,
};

function mapTargetLanguageToMicrosoftCode(lang: TargetLanguage): string {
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

function mapTargetLanguageToMyMemoryCode(lang: TargetLanguage): string {
  switch (lang) {
    case 'zh-CN':
      return 'zh-CN';
    case 'zh-TW':
      return 'zh-TW';
    case 'pt-BR':
      return 'pt-BR';
    default:
      return lang.split('-')[0];
  }
}

function decodeBasicEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'");
}

/**
 * Microsoft Edge's current direct unauthenticated translation endpoint.
 * Accepts a JSON string array and returns native batched neural translations.
 */
async function translateBatchEdgeDirect(
  texts: string[],
  targetLanguage: TargetLanguage,
  signal?: AbortSignal,
): Promise<string[]> {
  const toCode = mapTargetLanguageToMicrosoftCode(targetLanguage);
  const endpoint = `https://edge.microsoft.com/translate/translatetext?from=&to=${encodeURIComponent(toCode)}&isEnterpriseClient=false`;

  let res: Response | null = null;
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(texts),
        signal,
      });
      break;
    } catch (err) {
      lastErr = err;
      if (signal?.aborted || attempt === 1) throw err;
    }
  }
  if (!res) {
    throw lastErr instanceof Error ? lastErr : new Error('Edge Translate request failed.');
  }

  if (!res.ok) {
    throw new Error(`Edge Translate HTTP ${res.status}: ${res.statusText}`);
  }

  const data = (await res.json()) as Array<{
    translations?: Array<{ text?: string }>;
  }>;
  if (!Array.isArray(data) || data.length !== texts.length) {
    throw new Error('Edge Translate returned mismatched batch length.');
  }

  return data.map((item, idx) => item?.translations?.[0]?.text?.trim() || texts[idx]);
}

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

  const res = await fetch(url.toString(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
    },
    body: new URLSearchParams({ q: text }).toString(),
    signal,
  });
  if (!res.ok) {
    throw new Error(`Google Translate HTTP ${res.status}: ${res.statusText}`);
  }

  const data = (await res.json()) as unknown[];
  const sentences = Array.isArray(data?.[0]) ? (data[0] as unknown[]) : [];
  const joined = sentences
    .map((item) => (Array.isArray(item) && typeof item[0] === 'string' ? item[0] : ''))
    .join('')
    .trim();

  return joined || text;
}

async function translateBatchGoogle(
  texts: string[],
  targetLanguage: TargetLanguage,
  signal?: AbortSignal,
): Promise<string[]> {
  const langInfo = getTargetLanguageInfo(targetLanguage);
  const combined = texts.join(SEPARATOR);

  if (texts.length === 1 || combined.length <= 2600) {
    const translatedCombined = await translateSingleGoogle(combined, langInfo.googleCode, signal);
    if (texts.length === 1) {
      return [translatedCombined];
    }
    const parts = translatedCombined
      .split(/\s*\[\[\s*EARSUB_SEP\s*\]\]\s*/i)
      .map((s) => s.trim());
    if (parts.length === texts.length && parts.every(Boolean)) {
      return parts;
    }
  }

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
  return results;
}

function splitForMyMemory(text: string, maxChars = 420): string[] {
  if (text.length <= maxChars) return [text];
  const chunks: string[] = [];
  let remaining = text.trim();
  while (remaining.length > maxChars) {
    let splitAt = remaining.lastIndexOf('. ', maxChars);
    if (splitAt < maxChars * 0.4) splitAt = remaining.lastIndexOf(' ', maxChars);
    if (splitAt < maxChars * 0.4) splitAt = maxChars;
    chunks.push(remaining.slice(0, splitAt + 1).trim());
    remaining = remaining.slice(splitAt + 1).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

async function translateSingleMyMemory(
  text: string,
  targetCode: string,
  signal?: AbortSignal,
): Promise<string> {
  const chunks = splitForMyMemory(text);
  const outParts: string[] = [];

  for (const chunk of chunks) {
    const url = new URL('https://api.mymemory.translated.net/get');
    url.searchParams.set('q', chunk);
    url.searchParams.set('langpair', `autodetect|${targetCode}`);

    const res = await fetch(url.toString(), { signal });
    if (!res.ok) {
      throw new Error(`MyMemory HTTP ${res.status}: ${res.statusText}`);
    }
    const data = (await res.json()) as {
      responseStatus?: number | string;
      responseDetails?: string;
      quotaFinished?: boolean;
      responseData?: { translatedText?: string };
    };
    const statusNum = Number(data.responseStatus ?? 200);
    if (data.quotaFinished || statusNum === 429) {
      throw new Error(`MyMemory quota limit reached: ${data.responseDetails || 'HTTP 429'}`);
    }
    if (statusNum >= 400) {
      throw new Error(`MyMemory error ${statusNum}: ${data.responseDetails || 'Translation failed'}`);
    }
    const translated = decodeBasicEntities(String(data.responseData?.translatedText ?? '')).trim();
    if (!translated || /^MYMEMORY WARNING/i.test(translated)) {
      throw new Error(`MyMemory rejected request: ${translated || 'Empty translation'}`);
    }
    outParts.push(translated);
  }

  return outParts.join(' ').trim() || text;
}

async function translateBatchMyMemory(
  texts: string[],
  targetLanguage: TargetLanguage,
  signal?: AbortSignal,
): Promise<string[]> {
  const targetCode = mapTargetLanguageToMyMemoryCode(targetLanguage);
  const results = new Array<string>(texts.length);
  const concurrency = 3;
  let cursor = 0;

  async function worker() {
    while (cursor < texts.length) {
      const idx = cursor++;
      results[idx] = await translateSingleMyMemory(texts[idx], targetCode, signal);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, texts.length) }, () => worker()));
  return results;
}

/**
 * Zero-config free online machine translation with automatic multi-provider fallback:
 * 1. Microsoft Edge Translate direct API (native JSON batching, no auth required)
 * 2. Google Translate public endpoint
 * 3. MyMemory public translation API
 * Failed/rate-limited providers enter a 5-minute cooldown so subsequent batches stay fast.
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
  const now = Date.now();

  const providers: Array<{
    name: string;
    cooldownKey: keyof ProviderCooldowns;
    run: () => Promise<string[]>;
  }> = [
    {
      name: 'Edge',
      cooldownKey: 'edgeUntil',
      run: () => translateBatchEdgeDirect(texts, targetLanguage, signal),
    },
    {
      name: 'Google',
      cooldownKey: 'googleGtxUntil',
      run: () => translateBatchGoogle(texts, targetLanguage, signal),
    },
    {
      name: 'MyMemory',
      cooldownKey: 'myMemoryUntil',
      run: () => translateBatchMyMemory(texts, targetLanguage, signal),
    },
  ];

  // Try healthy providers first; if all are on cooldown, retry all of them once
  const activeProviders = providers.filter((p) => now >= cooldowns[p.cooldownKey]);
  const ordered = activeProviders.length > 0 ? activeProviders : providers;
  const errors: string[] = [];

  for (const p of ordered) {
    if (signal?.aborted) {
      throw new Error('Free translation aborted.');
    }
    try {
      const translatedTexts = await p.run();
      cooldowns[p.cooldownKey] = 0;
      return {
        translatedTexts,
        provider: 'free',
        latencyMs: Date.now() - startedAt,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${p.name}: ${msg}`);
      cooldowns[p.cooldownKey] = Date.now() + COOLDOWN_MS;
    }
  }

  throw new Error(`Free translation failed across all endpoints (${errors.join(' | ')}).`);
}
