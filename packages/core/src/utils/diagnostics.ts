export interface DiagnosticAdvice {
  category:
    | 'auth'
    | 'quota'
    | 'rate-limit'
    | 'volcengine-mismatch'
    | 'network'
    | 'download'
    | 'studio-offline'
    | 'llm-format'
    | 'unknown';
  /** Whether a batch job should pause cleanly instead of skipping line-by-line */
  fatalForBatch: boolean;
  titleZh: string;
  titleEn: string;
  actionZh: string;
  actionEn: string;
  rawSanitized: string;
}

/**
 * Masks sensitive API keys or bearer tokens before showing or copying error logs.
 */
export function sanitizeErrorText(raw: string): string {
  return String(raw || '')
    .replace(/sk-[a-zA-Z0-9_-]{10,}/g, 'sk-***')
    .replace(/AIza[a-zA-Z0-9_-]{10,}/g, 'AIza***')
    .replace(/Bearer[;\s]+[a-zA-Z0-9._-]{8,}/gi, 'Bearer ***');
}

/**
 * Translates raw technical API / CLI errors into plain-language explanations and
 * concrete next steps for non-technical open-source users.
 */
export function diagnoseError(err: unknown): DiagnosticAdvice {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  const rawSanitized = sanitizeErrorText(raw);
  const lower = rawSanitized.toLowerCase();

  if (lower.includes('studio_offline')) {
    return {
      category: 'studio-offline',
      fatalForBatch: true,
      titleZh: '本机 EarSub Studio 离线伴侣尚未启动',
      titleEn: 'Local EarSub Studio is not running',
      actionZh: '请在项目目录运行 pnpm studio 启动离线伴侣，然后直接再点一次即可。',
      actionEn: 'Run "pnpm studio" in your project folder to start the local companion, then click again.',
      rawSanitized,
    };
  }

  if (
    lower.includes('http 401') ||
    lower.includes('invalid_api_key') ||
    lower.includes('incorrect api key') ||
    lower.includes('authentication') ||
    lower.includes('missing llm api key') ||
    lower.includes('missing openai api key') ||
    lower.includes('missing chatgpt / openai api key') ||
    lower.includes('missing google gemini api key') ||
    lower.includes('missing claude api key') ||
    lower.includes('requires both app id') ||
    lower.includes('requires an x-api-key') ||
    lower.includes('unauthorized')
  ) {
    return {
      category: 'auth',
      fatalForBatch: true,
      titleZh: 'API Key 鉴权失败（未填写、填错或选错厂商）',
      titleEn: 'API authentication failed',
      actionZh:
        '请打开插件「设置」，核对 API Key 是否完整无多余空格，且与所选厂商一致（如把 OpenAI Key 填在 ChatGPT 下）。修正后点击「断点继续」即可接着跑，无需重头来。',
      actionEn:
        'Open EarSub Settings and verify your API Key matches the selected provider with no extra spaces. Then click "Resume from Checkpoint".',
      rawSanitized,
    };
  }

  if (
    lower.includes('http 402') ||
    lower.includes('insufficient_quota') ||
    lower.includes('exceeded your current quota') ||
    lower.includes('credit balance is too low') ||
    lower.includes('insufficient balance') ||
    lower.includes('余额不足')
  ) {
    return {
      category: 'quota',
      fatalForBatch: true,
      titleZh: 'API 账户余额不足或额度已用完',
      titleEn: 'Insufficient API balance or quota exceeded',
      actionZh:
        '请前往对应服务商控制台充值，或在插件「设置」中临时切回「免费机翻 / 免费语音」，再点击「断点继续」，已完成的进度会自动保留。',
      actionEn:
        'Top up your provider account, or switch temporarily to Free Translation / Free Voices in Settings, then click "Resume from Checkpoint".',
      rawSanitized,
    };
  }

  if (
    lower.includes('mlx-audio') ||
    lower.includes('mlx_audio') ||
    lower.includes('local mlx voice')
  ) {
    return {
      category: 'network',
      fatalForBatch: true,
      titleZh: '本机 MLX 声音克隆运行或首次下载模型遇到异常',
      titleEn: 'Local MLX voice cloning failed or could not download model',
      actionZh:
        '首次使用本机 MLX 克隆会自动通过 uvx 安装 mlx-audio 并从 Hugging Face 下载 Qwen3-TTS 权重（约 1.8GB）。请确认终端网络能访问 Hugging Face，或暂时在设置里改用更轻量的 0.6B 模型，然后点「断点继续」。',
      actionEn:
        'First run auto-installs mlx-audio via uvx and downloads Qwen3-TTS weights from Hugging Face (~1.8GB). Check network/proxy access or switch to the lighter 0.6B model, then click "Resume from Checkpoint".',
      rawSanitized,
    };
  }

  if (
    lower.includes('voice clone') ||
    lower.includes('speaker_id') ||
    lower.includes('allocated speaker id')
  ) {
    return {
      category: 'volcengine-mismatch',
      fatalForBatch: true,
      titleZh: '豆包声音复刻配置或音频样本未通过校验',
      titleEn: 'Doubao Voice Cloning configuration or sample audio error',
      actionZh:
        '请确认：① 在火山控制台「豆包语音 → 声音复刻大模型」已开通服务并复制了 S_ 开头的专属 Speaker ID；② 代次（2.0 / 1.0）与该音色槽位匹配；③ 视频人声清晰无过强背景音乐。',
      actionEn:
        'Verify your S_xxx Speaker ID in Volcengine Console matches the selected ICL 2.0 / 1.0 generation and the source video has clear speech.',
      rawSanitized,
    };
  }

  if (
    lower.includes('resource') &&
    (lower.includes('volcengine') || lower.includes('55000000') || lower.includes('speaker') || lower.includes('403'))
  ) {
    return {
      category: 'volcengine-mismatch',
      fatalForBatch: true,
      titleZh: '火山引擎音色与资源 ID 代次不匹配（或未开通该服务）',
      titleEn: 'Volcengine voice and Resource ID mismatch',
      actionZh:
        '请检查：3.0 音色（*_v3_uranus_bigtts）需选 doubao-seed-tts-3.0 并使用单串 X-Api-Key；2.0 音色（*_uranus_bigtts）需选 seed-tts-2.0；1.0 音色需选 seed-tts-1.0；豆包极速识别需在火山控制台开通 volc.bigasr.auc_turbo。改好后点「断点继续」。',
      actionEn:
        'Match 3.0 voices (*_v3_uranus_bigtts) with doubao-seed-tts-3.0 + X-Api-Key, 2.0 voices (*_uranus_bigtts) with seed-tts-2.0, 1.0 voices with seed-tts-1.0, and ensure the service is enabled in Volcengine Console.',
      rawSanitized,
    };
  }

  if (
    lower.includes('chrome_model_needs_download') ||
    lower.includes('chrome built-in translator') ||
    lower.includes('chrome 内置 translator') ||
    lower.includes('chrome 本地翻译') ||
    lower.includes('notallowederror')
  ) {
    return {
      category: 'unknown',
      fatalForBatch: true,
      titleZh: 'Chrome 本地离线翻译尚未就绪或需先下载语言包',
      titleEn: 'Chrome Built-in Translator is not ready yet',
      actionZh:
        '请打开插件「设置」第 1 节，点击「下载 / 预热语言包」完成首次下载；若当前浏览器不支持（需 Chrome 138+），可切换回「免费机翻（自动切换）」或「自带大模型 API」。',
      actionEn:
        'Open EarSub Settings Section 1 and click "Download / Warm Up Pack" once, or switch to "Free Auto-Switch" / "Bring Your Own LLM" if your browser does not support Chrome 138+ Translator API.',
      rawSanitized,
    };
  }

  if (lower.includes('http 429') || lower.includes('rate limit') || lower.includes('too many requests')) {
    return {
      category: 'rate-limit',
      fatalForBatch: false,
      titleZh: '请求频率过快触发了官方限流',
      titleEn: 'API rate limit reached',
      actionZh: '等待 15～30 秒后点击「断点继续」，已完成的分段会自动跳过，不会重复扣费。',
      actionEn: 'Wait 15-30 seconds and click "Resume from Checkpoint". Completed segments are cached.',
      rawSanitized,
    };
  }

  if (
    lower.includes('yt-dlp') ||
    lower.includes('sign in to confirm') ||
    lower.includes('private video') ||
    lower.includes('video unavailable')
  ) {
    return {
      category: 'download',
      fatalForBatch: true,
      titleZh: '视频下载受限（需要登录态、地区限制或链接失效）',
      titleEn: 'Could not download video',
      actionZh:
        '请确认该视频链接在浏览器中可正常打开且不是私密视频；若是 YouTube/X 网络受限，请检查终端代理设置后再点「断点继续」。',
      actionEn:
        'Verify the video URL is publicly viewable and your terminal network/proxy can reach the site, then click "Resume from Checkpoint".',
      rawSanitized,
    };
  }

  if (
    lower.includes('failed to fetch') ||
    lower.includes('econnrefused') ||
    lower.includes('enotfound') ||
    lower.includes('etimedout') ||
    lower.includes('network')
  ) {
    return {
      category: 'network',
      fatalForBatch: false,
      titleZh: '网络连接超时或无法访问目标接口',
      titleEn: 'Network request failed or timed out',
      actionZh: '请检查网络或代理是否稳定，恢复后点「断点继续」接着处理剩余部分即可。',
      actionEn: 'Check your network or proxy connection, then click "Resume from Checkpoint".',
      rawSanitized,
    };
  }

  if (lower.includes('mismatched translation') || lower.includes('empty completion')) {
    return {
      category: 'llm-format',
      fatalForBatch: false,
      titleZh: '大模型偶尔返回了不规范格式',
      titleEn: 'Model returned an unexpected response format',
      actionZh: '系统会自动尝试拆批与跳过容错；若频繁出现，建议在设置里换用 gpt-6-luna、claude-haiku-5-5 或 deepseek-flash。',
      actionEn: 'EarSub auto-splits and skips bad lines; if persistent, switch to gpt-6-luna, claude-haiku-5-5, or deepseek-flash.',
      rawSanitized,
    };
  }

  return {
    category: 'unknown',
    fatalForBatch: false,
    titleZh: '处理过程中遇到异常',
    titleEn: 'Unexpected processing error',
    actionZh: '你可以先点「断点继续」尝试接着完成（不会丢失已完成进度），或点下方按钮复制脱敏诊断信息反馈给开发者。',
    actionEn: 'Try clicking "Resume from Checkpoint" (completed progress is kept), or copy the sanitized diagnostic info below.',
    rawSanitized,
  };
}
