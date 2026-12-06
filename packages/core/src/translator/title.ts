import { getTargetLanguageInfo } from '../presets.js';
import type { EarSubSettings, TokenUsage } from '../types.js';
import { normalizeBaseUrl } from '../utils/encoding.js';
import { translateWithFreeFallback } from './free.js';

export function formatLocalDate(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Cleans an LLM-generated or translated title into a crisp, readable, filesystem-safe filename stem.
 */
export function cleanTitleSlug(raw: string, maxLen = 28): string {
  const firstLine =
    String(raw || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean) || '';

  const stripped = firstLine
    .replace(/^(?:标题|主题|文件名|Title|Topic)\s*[:：\-—]\s*/i, '')
    .replace(/^["'“”‘’《》【】\[\]「」『』]+|["'“”‘’《》【】\[\]「」『』]+$/g, '')
    .replace(/[\\/:*?"<>|#%{}[\]^`~]/g, ' ')
    .replace(/[。！？!?,，；;：:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!stripped) return '';
  if (stripped.length <= maxLen) return stripped;
  return stripped.slice(0, maxLen).replace(/[\s\-_，,、]+$/g, '').trim();
}

/**
 * Formats a clean dated filename base: "YYYY-MM-DD Concise Topic Title"
 * (without duplicating the date if the title already starts with YYYY-MM-DD).
 */
export function buildDatedFilenameBase(title: string, date: Date = new Date()): string {
  const datePrefix = formatLocalDate(date);
  const cleaned = cleanTitleSlug(title, 30);
  if (!cleaned) {
    return `${datePrefix} 视频配音`;
  }
  if (/^\d{4}-\d{2}-\d{2}\s+/.test(cleaned)) {
    return cleaned;
  }
  return `${datePrefix} ${cleaned}`;
}

export async function summarizeVideoTitle(options: {
  originalTitle: string;
  sampleLines: string[];
  settings: Pick<EarSubSettings, 'translatorMode' | 'targetLanguage' | 'llm'>;
  signal?: AbortSignal;
}): Promise<{ title: string; usage?: TokenUsage }> {
  const { originalTitle, sampleLines, settings, signal } = options;
  const isZh = settings.targetLanguage === 'zh-CN';
  const langInfo = getTargetLanguageInfo(settings.targetLanguage);
  const cleanOrig = (originalTitle || '').trim();
  const isUrlTitle = /^https?:\/\//i.test(cleanOrig);
  const snippet = sampleLines
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 14)
    .join('\n')
    .slice(0, 1200);

  // 1. Prefer LLM concise topic title when user configured an LLM API Key
  if (settings.translatorMode === 'openai' && settings.llm.apiKey.trim() && settings.llm.model.trim()) {
    const systemPrompt = isZh
      ? [
          '你是一个视频归档命名助手。请根据视频原标题和前几句中文字幕，提炼一个简洁、自然、一眼能看懂的中文主题文件名。',
          '严格要求：',
          '1. 长度控制在 8～18 个字之间，直接概括核心主题，方便在网盘和 Infuse 播放器里一眼认出视频内容。',
          '2. 去掉网址、博主用户名、频道广告、日期、书名号、引号、emoji 和标点符号。',
          '3. 可保留常见英文简称（如 AI、YouTube、GPT、iPad、Tesla）。',
          '4. 只输出最终标题这一行纯文本，不要加“标题：”前缀，不要解释。',
        ].join('\n')
      : [
          `You are a media library naming assistant. Summarize the video into a short, clear, readable title in ${langInfo.labelEn} (4-9 words).`,
          'Rules:',
          '1. Capture the main topic clearly for a video library (like Infuse / Google Drive).',
          '2. Remove URLs, clickbait fluff, quotes, emojis, and filesystem-unsafe punctuation.',
          '3. Output ONLY the clean title on a single line with no prefix or explanation.',
        ].join('\n');

    const userContent = [
      !isUrlTitle && cleanOrig ? `原标题: ${cleanOrig}` : '',
      snippet ? `前几句字幕:\n${snippet}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    if (userContent) {
      try {
        const useAnthropic =
          settings.llm.protocol === 'anthropic' ||
          settings.llm.baseUrl.toLowerCase().includes('anthropic.com');

        if (useAnthropic) {
          const baseUrl = normalizeBaseUrl(settings.llm.baseUrl) || 'https://api.anthropic.com/v1';
          const endpoint = baseUrl.endsWith('/messages') ? baseUrl : `${baseUrl}/messages`;
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-api-key': settings.llm.apiKey.trim(),
              'anthropic-version': '2023-06-01',
              'anthropic-dangerous-direct-browser-access': 'true',
            },
            body: JSON.stringify({
              model: settings.llm.model.trim(),
              max_tokens: 120,
              system: systemPrompt,
              messages: [{ role: 'user', content: userContent }],
            }),
            signal,
          });
          if (res.ok) {
            const data = (await res.json()) as {
              content?: Array<{ type?: string; text?: string }>;
              usage?: { input_tokens?: number; output_tokens?: number };
            };
            const rawText = data.content?.find((c) => c.type === 'text' && c.text)?.text || '';
            const cleaned = cleanTitleSlug(rawText, 26);
            if (cleaned) {
              return {
                title: cleaned,
                usage: data.usage
                  ? {
                      inputTokens: Number(data.usage.input_tokens ?? 0),
                      outputTokens: Number(data.usage.output_tokens ?? 0),
                    }
                  : undefined,
              };
            }
          }
        } else {
          const baseUrl = normalizeBaseUrl(settings.llm.baseUrl);
          if (baseUrl) {
            const endpoint = baseUrl.endsWith('/chat/completions')
              ? baseUrl
              : `${baseUrl}/chat/completions`;
            const res = await fetch(endpoint, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${settings.llm.apiKey.trim()}`,
              },
              body: JSON.stringify({
                model: settings.llm.model.trim(),
                messages: [
                  { role: 'system', content: systemPrompt },
                  { role: 'user', content: userContent },
                ],
              }),
              signal,
            });
            if (res.ok) {
              const data = (await res.json()) as {
                choices?: Array<{ message?: { content?: string } }>;
                usage?: { prompt_tokens?: number; completion_tokens?: number };
              };
              const rawText = data.choices?.[0]?.message?.content || '';
              const cleaned = cleanTitleSlug(rawText, 26);
              if (cleaned) {
                return {
                  title: cleaned,
                  usage: data.usage
                    ? {
                        inputTokens: Number(data.usage.prompt_tokens ?? 0),
                        outputTokens: Number(data.usage.completion_tokens ?? 0),
                      }
                    : undefined,
                };
              }
            }
          }
        }
      } catch {
        // Non-fatal: gracefully fall back to free title translation below
      }
    }
  }

  // 2. Free fallback: translate original title (if readable) or pick first translated line
  if (!isUrlTitle && cleanOrig) {
    try {
      const translated = await translateWithFreeFallback({
        texts: [cleanOrig],
        targetLanguage: settings.targetLanguage,
        signal,
      });
      const cleaned = cleanTitleSlug(translated.translatedTexts[0] || cleanOrig, 24);
      if (cleaned) return { title: cleaned };
    } catch {
      // continue to snippet fallback
    }
  }

  const firstLine = sampleLines.map((s) => cleanTitleSlug(s, 22)).find((s) => s.length >= 4);
  if (firstLine) {
    return { title: firstLine };
  }

  const fallback = !isUrlTitle ? cleanTitleSlug(cleanOrig, 24) : '';
  return { title: fallback || (isZh ? '外语视频配音' : 'Dubbed Video') };
}
