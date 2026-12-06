import type { AsrMode, TranslatorMode, TtsMode, VoiceCloneProvider } from '../types.js';

export const USD_TO_CNY = 7.25;

// Reference public pay-as-you-go rates (USD per 1M tokens)
const LLM_RATES_USD_PER_1M: Record<string, { input: number; output: number }> = {
  'gpt-6-luna': { input: 0.1, output: 0.5 },
  'gpt-6.1-terra': { input: 1.0, output: 5.0 },
  'gpt-6.2-sol': { input: 2.0, output: 10.0 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'claude-sonnet-5-5': { input: 2.0, output: 10.0 },
  'claude-opus-5-5': { input: 4.0, output: 20.0 },
  'gemini-3.5-flash-lite': { input: 0.3, output: 2.5 },
  'gemini-3.1-flash-lite': { input: 0.25, output: 1.5 },
  'gemini-3.8-flash': { input: 0.75, output: 3.75 },
  'deepseek-flash': { input: 0.15, output: 0.6 },
  'deepseek-v4-pro': { input: 0.66, output: 1.98 },
  'deepseek-chat': { input: 0.15, output: 0.6 },
  'qwen4-35b-a3b': { input: 0.06, output: 0.36 },
  'qwen-plus': { input: 0.12, output: 0.36 },
};

export interface UsageMetrics {
  asrProvider?: AsrMode | 'soft-subtitles';
  asrModel?: string;
  asrMinutes: number;
  translatorMode: TranslatorMode;
  llmModel?: string;
  llmInputTokens: number;
  llmOutputTokens: number;
  ttsMode: TtsMode;
  ttsChars: number;
  cloneTrainCount: number;
  cloneProvider?: VoiceCloneProvider;
}

export interface EstimatedCostBreakdown {
  asrCostCny: number;
  llmCostCny: number;
  ttsCostCny: number;
  totalCostCny: number;
  totalCostUsd: number;
  cloneNoteZh?: string;
  cloneNoteEn?: string;
}

export function estimateUsageCost(metrics: UsageMetrics): EstimatedCostBreakdown {
  // 1. ASR Cost
  let asrCostCny = 0;
  if (metrics.asrMinutes > 0 && metrics.asrProvider && metrics.asrProvider !== 'soft-subtitles') {
    if (metrics.asrProvider === 'local-whisper') {
      asrCostCny = 0;
    } else if (metrics.asrProvider === 'volcengine') {
      // Volcengine Doubao ASR ~ ¥0.80 / hour
      asrCostCny = (metrics.asrMinutes / 60) * 0.8;
    } else if (metrics.asrProvider === 'openai') {
      const m = (metrics.asrModel || 'whisper-1').toLowerCase();
      const usdPerMin = m.includes('mini') ? 0.003 : m.includes('gpt-transcribe') ? 0.0045 : 0.006;
      asrCostCny = metrics.asrMinutes * usdPerMin * USD_TO_CNY;
    }
  }

  // 2. LLM Translation Cost
  let llmCostCny = 0;
  if (metrics.translatorMode === 'openai' && (metrics.llmInputTokens > 0 || metrics.llmOutputTokens > 0)) {
    const key = (metrics.llmModel || '').trim().toLowerCase();
    const rate = LLM_RATES_USD_PER_1M[key] ?? { input: 0.25, output: 1.0 };
    const usd =
      (metrics.llmInputTokens / 1_000_000) * rate.input +
      (metrics.llmOutputTokens / 1_000_000) * rate.output;
    llmCostCny = usd * USD_TO_CNY;
  }

  // 3. TTS Cost
  let ttsCostCny = 0;
  if (metrics.ttsChars > 0 && metrics.cloneProvider !== 'local-mlx') {
    if (metrics.ttsMode === 'volcengine') {
      // Volcengine Doubao Seed TTS 3.0 (¥1.5 / 10k billed chars; 1 Chinese char = 2 billed chars ≈ ¥3.0 / 10k Hanzi) & 2.0
      ttsCostCny = (metrics.ttsChars / 10_000) * 3.0;
    } else if (metrics.ttsMode === 'openai') {
      // OpenAI gpt-audio-mini / tts-1 approximate ~$15 / 1M chars
      ttsCostCny = (metrics.ttsChars / 1_000_000) * 15 * USD_TO_CNY;
    } else if (metrics.ttsMode === 'gemini') {
      // Gemini 3.8 Flash-Lite TTS approximate ~$8 / 1M chars (often covered by free/grant credits)
      ttsCostCny = (metrics.ttsChars / 1_000_000) * 8 * USD_TO_CNY;
    }
  }

  const totalCostCny = asrCostCny + llmCostCny + ttsCostCny;
  const totalCostUsd = totalCostCny / USD_TO_CNY;

  let cloneNoteZh: string | undefined;
  let cloneNoteEn: string | undefined;
  if (metrics.cloneProvider === 'local-mlx') {
    cloneNoteZh = '本机 Apple Silicon MLX 免费克隆合成（¥0 · 无限次换音色 · 不消耗云端槽位）';
    cloneNoteEn = 'Local Apple Silicon MLX voice cloning (Free · Unlimited speakers)';
  } else if (metrics.cloneTrainCount > 0) {
    cloneNoteZh = `已消耗 ${metrics.cloneTrainCount} 次 S_ 音色槽位复刻训练（槽位按个购买约 ¥138 或使用控制台试用额度；合成费按 ¥3/万字已计入配音费）`;
    cloneNoteEn = `Used ${metrics.cloneTrainCount} S_ slot clone upload (slot billed separately by Volcengine; synthesis fee included above)`;
  }

  return {
    asrCostCny: Number(asrCostCny.toFixed(4)),
    llmCostCny: Number(llmCostCny.toFixed(4)),
    ttsCostCny: Number(ttsCostCny.toFixed(4)),
    totalCostCny: Number(totalCostCny.toFixed(4)),
    totalCostUsd: Number(totalCostUsd.toFixed(4)),
    cloneNoteZh,
    cloneNoteEn,
  };
}
