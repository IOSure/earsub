import type { TargetLanguage } from '@earsub/core';

export type ChromeAiAvailability = 'available' | 'downloadable' | 'downloading' | 'unavailable';

interface ChromeDownloadProgressEvent extends Event {
  loaded?: number;
  total?: number;
}

interface ChromeMonitor {
  addEventListener(type: 'downloadprogress', listener: (ev: ChromeDownloadProgressEvent) => void): void;
}

interface ChromeTranslatorInstance {
  translate(input: string): Promise<string>;
  destroy?: () => void;
}

interface ChromeTranslatorStatic {
  availability(options: { sourceLanguage: string; targetLanguage: string }): Promise<ChromeAiAvailability>;
  create(options: {
    sourceLanguage: string;
    targetLanguage: string;
    monitor?: (m: ChromeMonitor) => void;
  }): Promise<ChromeTranslatorInstance>;
}

interface ChromeLanguageDetectorInstance {
  detect(input: string): Promise<Array<{ detectedLanguage: string; confidence: number }>>;
}

interface ChromeLanguageDetectorStatic {
  availability(): Promise<ChromeAiAvailability>;
  create(options?: { monitor?: (m: ChromeMonitor) => void }): Promise<ChromeLanguageDetectorInstance>;
}

const translatorCache = new Map<string, Promise<ChromeTranslatorInstance>>();
let detectorPromise: Promise<ChromeLanguageDetectorInstance> | null = null;

function getTranslatorGlobal(): ChromeTranslatorStatic | null {
  if (typeof globalThis === 'undefined') return null;
  const api = (globalThis as { Translator?: ChromeTranslatorStatic }).Translator;
  if (!api || typeof api.create !== 'function' || typeof api.availability !== 'function') {
    return null;
  }
  return api;
}

function getLanguageDetectorGlobal(): ChromeLanguageDetectorStatic | null {
  if (typeof globalThis === 'undefined') return null;
  const api = (globalThis as { LanguageDetector?: ChromeLanguageDetectorStatic }).LanguageDetector;
  if (!api || typeof api.create !== 'function' || typeof api.availability !== 'function') {
    return null;
  }
  return api;
}

export function isChromeTranslatorSupported(): boolean {
  return getTranslatorGlobal() !== null;
}

export function normalizeBcp47ForChrome(raw?: string): string {
  const clean = (raw || '').trim().replace(/_/g, '-');
  if (!clean) return '';
  const lower = clean.toLowerCase();
  if (lower === 'zh-cn' || lower === 'zh-sg' || lower === 'zh-hans' || lower.startsWith('zh-hans')) {
    return 'zh-Hans';
  }
  if (lower === 'zh-tw' || lower === 'zh-hk' || lower === 'zh-mo' || lower === 'zh-hant' || lower.startsWith('zh-hant')) {
    return 'zh-Hant';
  }
  if (lower === 'zh') return 'zh';
  // Drop region subtag for Chrome Translator (e.g. en-US -> en, ja-JP -> ja)
  return lower.split('-')[0];
}

function getTargetCandidates(targetLanguage: TargetLanguage): string[] {
  switch (targetLanguage) {
    case 'zh-CN':
      return ['zh-Hans', 'zh'];
    case 'zh-TW':
      return ['zh-Hant', 'zh-TW', 'zh'];
    default:
      return [normalizeBcp47ForChrome(targetLanguage) || 'en'];
  }
}

function heuristicDetectLanguage(sample: string): string {
  const text = sample.trim();
  if (!text) return 'en';
  if (/[\u3040-\u30ff]/.test(text)) return 'ja';
  if (/[\uac00-\ud7af]/.test(text)) return 'ko';
  if (/[\u0400-\u04ff]/.test(text)) return 'ru';
  if (/[\u0600-\u06ff]/.test(text)) return 'ar';
  if (/[\u0900-\u097f]/.test(text)) return 'hi';
  if (/[\u4e00-\u9fff]/.test(text)) return 'zh';
  return 'en';
}

async function detectSourceLanguage(
  sample: string,
  hint?: string,
  allowDetectorDownload = false,
): Promise<string> {
  const fromHint = normalizeBcp47ForChrome(hint);
  if (fromHint) return fromHint;

  const detectorApi = getLanguageDetectorGlobal();
  if (detectorApi && sample.trim().length >= 4) {
    try {
      const avail = await detectorApi.availability();
      if (avail === 'available' || (allowDetectorDownload && avail === 'downloadable')) {
        if (!detectorPromise) {
          detectorPromise = detectorApi.create().catch((err) => {
            detectorPromise = null;
            throw err;
          });
        }
        const detector = await detectorPromise;
        const hits = await detector.detect(sample.slice(0, 500));
        const best = hits?.[0];
        if (best?.detectedLanguage && best.detectedLanguage !== 'und' && best.confidence >= 0.45) {
          const normalized = normalizeBcp47ForChrome(best.detectedLanguage);
          if (normalized) return normalized;
        }
      }
    } catch {
      // Fall back to script heuristic cleanly
    }
  }

  return heuristicDetectLanguage(sample);
}

export async function checkChromeTranslatorAvailability(
  targetLanguage: TargetLanguage,
  sourceLanguage = 'en',
): Promise<{
  supported: boolean;
  availability: ChromeAiAvailability;
  sourceLanguage: string;
  targetLanguage: string;
}> {
  const api = getTranslatorGlobal();
  const src = normalizeBcp47ForChrome(sourceLanguage) || 'en';
  const targetCandidates = getTargetCandidates(targetLanguage);
  if (!api) {
    return {
      supported: false,
      availability: 'unavailable',
      sourceLanguage: src,
      targetLanguage: targetCandidates[0],
    };
  }

  // Try each candidate (e.g. zh-Hans then zh) and prefer 'available' over 'downloadable'
  let best: { availability: ChromeAiAvailability; target: string } = {
    availability: 'unavailable',
    target: targetCandidates[0],
  };

  for (const cand of targetCandidates) {
    if (src === cand) {
      return {
        supported: true,
        availability: 'available',
        sourceLanguage: src,
        targetLanguage: cand,
      };
    }
    try {
      const status = await api.availability({ sourceLanguage: src, targetLanguage: cand });
      if (status === 'available') {
        return {
          supported: true,
          availability: 'available',
          sourceLanguage: src,
          targetLanguage: cand,
        };
      }
      if (
        (status === 'downloading' || status === 'downloadable') &&
        best.availability === 'unavailable'
      ) {
        best = { availability: status, target: cand };
      }
    } catch {
      // Try next candidate
    }
  }

  return {
    supported: true,
    availability: best.availability,
    sourceLanguage: src,
    targetLanguage: best.target,
  };
}

async function getOrCreateTranslator(options: {
  sourceLanguage: string;
  targetLanguage: string;
  onProgress?: (pct: number) => void;
}): Promise<ChromeTranslatorInstance> {
  const api = getTranslatorGlobal();
  if (!api) {
    throw new Error('Chrome Built-in Translator API is unavailable in this browser (requires Chrome 138+).');
  }

  const key = `${options.sourceLanguage}->${options.targetLanguage}`;
  const existing = translatorCache.get(key);
  if (existing) {
    return existing;
  }

  const promise = api
    .create({
      sourceLanguage: options.sourceLanguage,
      targetLanguage: options.targetLanguage,
      monitor(m) {
        if (!options.onProgress) return;
        m.addEventListener('downloadprogress', (e) => {
          const loaded = typeof e.loaded === 'number' ? e.loaded : 0;
          const total = typeof e.total === 'number' && e.total > 0 ? e.total : 1;
          const ratio = loaded > 1 && total === 1 ? loaded / 100 : loaded / total;
          const pct = Math.max(0, Math.min(100, Math.round(ratio * 100)));
          options.onProgress?.(pct);
        });
      },
    })
    .catch((err) => {
      translatorCache.delete(key);
      throw err;
    });

  translatorCache.set(key, promise);
  return promise;
}

/**
 * Explicitly prepares / downloads a Chrome on-device language pair.
 * Must be triggered from a user gesture (click) when availability is 'downloadable'.
 */
export async function prepareChromeTranslatorPair(options: {
  targetLanguage: TargetLanguage;
  sourceLanguage?: string;
  onProgress?: (pct: number) => void;
}): Promise<{ sourceLanguage: string; targetLanguage: string }> {
  const check = await checkChromeTranslatorAvailability(
    options.targetLanguage,
    options.sourceLanguage || 'en',
  );
  if (!check.supported) {
    throw new Error('当前浏览器不支持 Chrome 内置 Translator API（需要桌面版 Chrome 138+）。');
  }
  if (check.availability === 'unavailable') {
    throw new Error(
      `Chrome 本地翻译暂不支持该语言对（${check.sourceLanguage} → ${check.targetLanguage}）。`,
    );
  }
  if (check.sourceLanguage !== check.targetLanguage) {
    await getOrCreateTranslator({
      sourceLanguage: check.sourceLanguage,
      targetLanguage: check.targetLanguage,
      onProgress: options.onProgress,
    });
  }
  return {
    sourceLanguage: check.sourceLanguage,
    targetLanguage: check.targetLanguage,
  };
}

/**
 * Translates a batch of subtitle texts locally using Chrome's built-in on-device Translator API.
 * Runs in window contexts (Options Page or Content Script) with zero network requests & zero 429 limits.
 */
export async function translateWithChromeLocal(options: {
  texts: string[];
  targetLanguage: TargetLanguage;
  sourceLanguageHint?: string;
  allowDownload?: boolean;
  onProgress?: (pct: number) => void;
}): Promise<{
  translatedTexts: string[];
  latencyMs: number;
  sourceLanguage: string;
  targetLanguage: string;
}> {
  const { texts, targetLanguage, sourceLanguageHint, allowDownload = false, onProgress } = options;
  if (texts.length === 0) {
    return { translatedTexts: [], latencyMs: 0, sourceLanguage: 'en', targetLanguage };
  }

  const startedAt = Date.now();
  const sample = texts.slice(0, 3).join(' ');
  const detectedSource = await detectSourceLanguage(sample, sourceLanguageHint, allowDownload);
  const check = await checkChromeTranslatorAvailability(targetLanguage, detectedSource);

  if (!check.supported) {
    throw new Error('当前浏览器不支持 Chrome 内置 Translator API（需要桌面版 Chrome 138+）。');
  }
  if (check.availability === 'unavailable') {
    throw new Error(
      `Chrome 本地翻译不支持语言对 ${check.sourceLanguage} → ${check.targetLanguage}。`,
    );
  }

  const sameLang =
    check.sourceLanguage === check.targetLanguage ||
    (check.sourceLanguage === 'zh' && check.targetLanguage === 'zh-Hans');
  if (sameLang) {
    return {
      translatedTexts: [...texts],
      latencyMs: Date.now() - startedAt,
      sourceLanguage: check.sourceLanguage,
      targetLanguage: check.targetLanguage,
    };
  }

  if (!allowDownload && check.availability !== 'available') {
    throw new Error(
      `CHROME_MODEL_NEEDS_DOWNLOAD: Chrome 本地翻译语言包（${check.sourceLanguage} → ${check.targetLanguage}）尚未下载，请先在设置页第 1 节点击「下载/预热语言包」或「一键测试翻译」。`,
    );
  }

  const translator = await getOrCreateTranslator({
    sourceLanguage: check.sourceLanguage,
    targetLanguage: check.targetLanguage,
    onProgress,
  });

  const translatedTexts: string[] = [];
  for (const text of texts) {
    const trimmed = text.trim();
    if (!trimmed) {
      translatedTexts.push('');
      continue;
    }
    const out = (await translator.translate(trimmed)).trim();
    translatedTexts.push(out || trimmed);
  }

  return {
    translatedTexts,
    latencyMs: Date.now() - startedAt,
    sourceLanguage: check.sourceLanguage,
    targetLanguage: check.targetLanguage,
  };
}
