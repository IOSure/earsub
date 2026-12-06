import type {
  EarSubSettings,
  LlmPreset,
  TargetLanguage,
  TargetLanguageInfo,
  VoiceOption,
} from './types.js';

export function formatTtsProviderLabel(settings: EarSubSettings, isZh: boolean): string {
  if (settings.ttsMode === 'volcengine') {
    const resId = settings.volcengine.resourceId;
    const voiceId = settings.volcengine.customVoiceType || settings.volcengine.voiceType;
    if (resId === 'doubao-seed-tts-3.0' || voiceId.includes('_v3_uranus_bigtts')) {
      return isZh ? '豆包 3.0' : 'Doubao 3.0';
    }
    if (resId === 'seed-tts-2.0') {
      return isZh ? '豆包 2.0' : 'Doubao 2.0';
    }
    return `${isZh ? '豆包' : 'Doubao'} ${settings.volcengine.apiVersion.toUpperCase()}`;
  }
  if (settings.ttsMode === 'openai') {
    return settings.openaiTts.model || 'ChatGPT TTS';
  }
  if (settings.ttsMode === 'gemini') {
    return settings.geminiTts.model || 'Gemini TTS';
  }
  return isZh ? '免费语音' : 'Free Voice';
}

export const TARGET_LANGUAGES: TargetLanguageInfo[] = [
  {
    code: 'zh-CN',
    labelZh: '简体中文',
    labelEn: 'Chinese (Simplified)',
    googleCode: 'zh-CN',
    defaultEdgeVoice: 'zh-CN-XiaoxiaoNeural',
    sampleSourceText:
      'Running outdoors while listening to great tech talks should never require staring at tiny subtitles.',
    samplePreviewText:
      '你好，欢迎使用 EarSub 耳译！现在你听到的就是当前语音引擎的实时配音效果，跑步时也能轻松盲听外语视频。',
  },
  {
    code: 'zh-TW',
    labelZh: '繁體中文',
    labelEn: 'Chinese (Traditional)',
    googleCode: 'zh-TW',
    defaultEdgeVoice: 'zh-TW-HsiaoChenNeural',
    sampleSourceText:
      'Running outdoors while listening to great tech talks should never require staring at tiny subtitles.',
    samplePreviewText:
      '你好，歡迎使用 EarSub！現在你聽到的就是目前語音引擎的即時配音效果，不用盯著螢幕也能輕鬆收聽外語影片。',
  },
  {
    code: 'en-US',
    labelZh: '英语 (English)',
    labelEn: 'English',
    googleCode: 'en',
    defaultEdgeVoice: 'en-US-JennyNeural',
    sampleSourceText:
      '在户外跑步时听高质量的外语分享，完全不应该一直盯着屏幕上的小字幕。',
    samplePreviewText:
      'Hello from EarSub! You are now listening to a live voice preview so you can enjoy foreign videos completely eyes-free.',
  },
  {
    code: 'ja-JP',
    labelZh: '日语 (日本語)',
    labelEn: 'Japanese (日本語)',
    googleCode: 'ja',
    defaultEdgeVoice: 'ja-JP-NanamiNeural',
    sampleSourceText:
      'Running outdoors while listening to great tech talks should never require staring at tiny subtitles.',
    samplePreviewText:
      'こんにちは、EarSubの音声プレビューです。画面を見ずに外国語動画を楽しめます。',
  },
  {
    code: 'ko-KR',
    labelZh: '韩语 (한국어)',
    labelEn: 'Korean (한국어)',
    googleCode: 'ko',
    defaultEdgeVoice: 'ko-KR-SunHiNeural',
    sampleSourceText:
      'Running outdoors while listening to great tech talks should never require staring at tiny subtitles.',
    samplePreviewText:
      '안녕하세요, EarSub 음성 미리듣기입니다. 자막을 보지 않고도 영상을 편하게 들을 수 있습니다.',
  },
  {
    code: 'es-ES',
    labelZh: '西班牙语 (Español)',
    labelEn: 'Spanish (Español)',
    googleCode: 'es',
    defaultEdgeVoice: 'es-ES-ElviraNeural',
    sampleSourceText:
      'Running outdoors while listening to great tech talks should never require staring at tiny subtitles.',
    samplePreviewText:
      'Hola desde EarSub. Ahora puedes escuchar vídeos en otros idiomas sin mirar los subtítulos.',
  },
  {
    code: 'fr-FR',
    labelZh: '法语 (Français)',
    labelEn: 'French (Français)',
    googleCode: 'fr',
    defaultEdgeVoice: 'fr-FR-DeniseNeural',
    sampleSourceText:
      'Running outdoors while listening to great tech talks should never require staring at tiny subtitles.',
    samplePreviewText:
      'Bonjour depuis EarSub. Vous pouvez désormais écouter vos vidéos sans lire les sous-titres.',
  },
  {
    code: 'de-DE',
    labelZh: '德语 (Deutsch)',
    labelEn: 'German (Deutsch)',
    googleCode: 'de',
    defaultEdgeVoice: 'de-DE-KatjaNeural',
    sampleSourceText:
      'Running outdoors while listening to great tech talks should never require staring at tiny subtitles.',
    samplePreviewText:
      'Hallo von EarSub. Du kannst fremdsprachige Videos jetzt ganz ohne Untertitel anhören.',
  },
  {
    code: 'pt-BR',
    labelZh: '葡萄牙语 (Português)',
    labelEn: 'Portuguese (Português)',
    googleCode: 'pt',
    defaultEdgeVoice: 'pt-BR-FranciscaNeural',
    sampleSourceText:
      'Running outdoors while listening to great tech talks should never require staring at tiny subtitles.',
    samplePreviewText:
      'Olá do EarSub! Agora você pode ouvir vídeos em outros idiomas sem precisar ler legendas.',
  },
  {
    code: 'ru-RU',
    labelZh: '俄语 (Русский)',
    labelEn: 'Russian (Русский)',
    googleCode: 'ru',
    defaultEdgeVoice: 'ru-RU-SvetlanaNeural',
    sampleSourceText:
      'Running outdoors while listening to great tech talks should never require staring at tiny subtitles.',
    samplePreviewText:
      'Привет от EarSub! Теперь вы можете слушать видео на других языках без чтения субтитров.',
  },
  {
    code: 'it-IT',
    labelZh: '意大利语 (Italiano)',
    labelEn: 'Italian (Italiano)',
    googleCode: 'it',
    defaultEdgeVoice: 'it-IT-ElsaNeural',
    sampleSourceText:
      'Running outdoors while listening to great tech talks should never require staring at tiny subtitles.',
    samplePreviewText:
      'Ciao da EarSub! Ora puoi ascoltare video in altre lingue senza dover leggere i sottotitoli.',
  },
  {
    code: 'ar-SA',
    labelZh: '阿拉伯语 (العربية)',
    labelEn: 'Arabic (العربية)',
    googleCode: 'ar',
    defaultEdgeVoice: 'ar-SA-ZariyahNeural',
    sampleSourceText:
      'Running outdoors while listening to great tech talks should never require staring at tiny subtitles.',
    samplePreviewText:
      'مرحباً بك في EarSub! يمكنك الآن الاستماع إلى الفيديوهات الأجنبية بسهولة دون قراءة الترجمة.',
  },
  {
    code: 'hi-IN',
    labelZh: '印地语 (हिन्दी)',
    labelEn: 'Hindi (हिन्दी)',
    googleCode: 'hi',
    defaultEdgeVoice: 'hi-IN-SwaraNeural',
    sampleSourceText:
      'Running outdoors while listening to great tech talks should never require staring at tiny subtitles.',
    samplePreviewText:
      'EarSub में आपका स्वागत है! अब आप बिना सबटाइटल पढ़े विदेशी वीडियो आसानी से सुन सकते हैं।',
  },
  {
    code: 'vi-VN',
    labelZh: '越南语 (Tiếng Việt)',
    labelEn: 'Vietnamese (Tiếng Việt)',
    googleCode: 'vi',
    defaultEdgeVoice: 'vi-VN-HoaiMyNeural',
    sampleSourceText:
      'Running outdoors while listening to great tech talks should never require staring at tiny subtitles.',
    samplePreviewText:
      'Xin chào từ EarSub! Giờ bạn có thể nghe video nước ngoài dễ dàng mà không cần đọc phụ đề.',
  },
  {
    code: 'id-ID',
    labelZh: '印尼语 (Bahasa Indonesia)',
    labelEn: 'Indonesian (Bahasa Indonesia)',
    googleCode: 'id',
    defaultEdgeVoice: 'id-ID-GadisNeural',
    sampleSourceText:
      'Running outdoors while listening to great tech talks should never require staring at tiny subtitles.',
    samplePreviewText:
      'Halo dari EarSub! Sekarang kamu bisa mendengarkan video berbahasa asing tanpa membaca subtitle.',
  },
];

export function detectDefaultTargetLanguage(browserLocale?: string): TargetLanguage {
  const raw = (browserLocale || '').trim().toLowerCase();
  if (!raw) return 'en-US';
  if (raw.startsWith('zh-tw') || raw.startsWith('zh-hk') || raw.startsWith('zh-mo') || raw.includes('hant')) {
    return 'zh-TW';
  }
  if (raw.startsWith('zh')) return 'zh-CN';
  if (raw.startsWith('ja')) return 'ja-JP';
  if (raw.startsWith('ko')) return 'ko-KR';
  if (raw.startsWith('es')) return 'es-ES';
  if (raw.startsWith('fr')) return 'fr-FR';
  if (raw.startsWith('de')) return 'de-DE';
  if (raw.startsWith('pt')) return 'pt-BR';
  if (raw.startsWith('ru')) return 'ru-RU';
  if (raw.startsWith('it')) return 'it-IT';
  if (raw.startsWith('ar')) return 'ar-SA';
  if (raw.startsWith('hi')) return 'hi-IN';
  if (raw.startsWith('vi')) return 'vi-VN';
  if (raw.startsWith('id')) return 'id-ID';
  return 'en-US';
}

export function getTargetLanguageInfo(code: TargetLanguage): TargetLanguageInfo {
  return TARGET_LANGUAGES.find((item) => item.code === code) ?? TARGET_LANGUAGES[0];
}

export const LLM_PRESETS: LlmPreset[] = [
  {
    id: 'openai',
    protocol: 'openai',
    nameZh: 'ChatGPT (OpenAI)',
    nameEn: 'ChatGPT (OpenAI)',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-6-luna',
    models: [
      {
        id: 'gpt-6-luna',
        labelZh: 'gpt-6-luna（最新轻量低价 · 推荐翻译）',
        labelEn: 'gpt-6-luna (Latest Cheapest · Recommended)',
      },
      {
        id: 'gpt-6.1-terra',
        labelZh: 'gpt-6.1-terra（口语表达更细腻）',
        labelEn: 'gpt-6.1-terra (Richer Writing)',
      },
      {
        id: 'gpt-6.2-sol',
        labelZh: 'gpt-6.2-sol（均衡主力）',
        labelEn: 'gpt-6.2-sol (Balanced Flagship)',
      },
    ],
    placeholderKey: 'sk-...',
    docUrl: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'claude',
    protocol: 'anthropic',
    nameZh: 'Claude (Anthropic)',
    nameEn: 'Claude (Anthropic)',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-haiku-5-5',
    models: [
      {
        id: 'claude-haiku-5-5',
        labelZh: 'claude-haiku-5-5（最新轻量低价 · 推荐翻译）',
        labelEn: 'claude-haiku-5-5 (Latest Cheapest · Recommended)',
      },
      {
        id: 'claude-sonnet-5-5',
        labelZh: 'claude-sonnet-5-5（自然口语质感极佳）',
        labelEn: 'claude-sonnet-5-5 (Premium Spoken Tone)',
      },
      {
        id: 'claude-opus-5-5',
        labelZh: 'claude-opus-5-5（旗舰高阶）',
        labelEn: 'claude-opus-5-5 (Flagship)',
      },
    ],
    placeholderKey: 'sk-ant-...',
    docUrl: 'https://console.anthropic.com/settings/keys',
  },
  {
    id: 'gemini',
    protocol: 'openai',
    nameZh: 'Gemini (Google)',
    nameEn: 'Gemini (Google)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-3.5-flash-lite',
    models: [
      {
        id: 'gemini-3.5-flash-lite',
        labelZh: 'gemini-3.5-flash-lite（最新轻量低价 · 推荐翻译）',
        labelEn: 'gemini-3.5-flash-lite (Latest Cheapest · Recommended)',
      },
      {
        id: 'gemini-3.1-flash-lite',
        labelZh: 'gemini-3.1-flash-lite（极速低价）',
        labelEn: 'gemini-3.1-flash-lite (Ultra-budget)',
      },
      {
        id: 'gemini-3.8-flash',
        labelZh: 'gemini-3.8-flash（高速均衡主力）',
        labelEn: 'gemini-3.8-flash (Balanced Fast)',
      },
    ],
    placeholderKey: 'AIza...',
    docUrl: 'https://aistudio.google.com/apikey',
  },
  {
    id: 'deepseek',
    protocol: 'openai',
    nameZh: 'DeepSeek',
    nameEn: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-flash',
    models: [
      {
        id: 'deepseek-flash',
        labelZh: 'deepseek-flash（最新 V4.1 极速低价 · 推荐翻译）',
        labelEn: 'deepseek-flash (Latest V4.1 Fast · Recommended)',
      },
      {
        id: 'deepseek-v4-pro',
        labelZh: 'deepseek-v4-pro（深度理解）',
        labelEn: 'deepseek-v4-pro (Deep Understanding)',
      },
      {
        id: 'deepseek-chat',
        labelZh: 'deepseek-chat（官方自动路由别名）',
        labelEn: 'deepseek-chat (Auto-routed Alias)',
      },
    ],
    placeholderKey: 'sk-...',
    docUrl: 'https://platform.deepseek.com/api_keys',
  },
  {
    id: 'qwen',
    protocol: 'openai',
    nameZh: '通义千问 (Qwen)',
    nameEn: 'Alibaba Qwen (DashScope)',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen4-35b-a3b',
    models: [
      {
        id: 'qwen4-35b-a3b',
        labelZh: 'qwen4-35b-a3b（最新开源 MoE · 中文地道极低价 · 推荐）',
        labelEn: 'qwen4-35b-a3b (Latest Open MoE · Natural Chinese & Ultra-Budget)',
      },
      {
        id: 'qwen-plus',
        labelZh: 'qwen-plus（官方自动路由主力）',
        labelEn: 'qwen-plus (Managed Flagship Alias)',
      },
    ],
    placeholderKey: 'sk-...',
    docUrl: 'https://bailian.console.aliyun.com/',
  },
  {
    id: 'custom',
    protocol: 'openai',
    nameZh: '自定义 (OpenAI 兼容)',
    nameEn: 'Custom (OpenAI-Compatible)',
    baseUrl: '',
    defaultModel: '',
    models: [],
    placeholderKey: 'sk-...',
  },
];

export const VOLCENGINE_RESOURCE_IDS = [
  {
    id: 'doubao-seed-tts-3.0',
    labelZh: 'doubao-seed-tts-3.0（豆包语音大模型 3.0 · 最新旗舰推荐）',
    labelEn: 'doubao-seed-tts-3.0 (Doubao Seed TTS 3.0 · Recommended)',
  },
  {
    id: 'seed-tts-2.0',
    labelZh: 'seed-tts-2.0（豆包语音大模型 2.0）',
    labelEn: 'seed-tts-2.0 (Doubao TTS 2.0)',
  },
  {
    id: 'seed-tts-1.0',
    labelZh: 'seed-tts-1.0（豆包语音大模型 1.0）',
    labelEn: 'seed-tts-1.0 (Doubao TTS 1.0)',
  },
  {
    id: 'seed-icl-2.0',
    labelZh: 'seed-icl-2.0（豆包声音复刻 2.0 · 克隆音色）',
    labelEn: 'seed-icl-2.0 (Doubao Voice Cloning 2.0)',
  },
  {
    id: 'seed-icl-1.0',
    labelZh: 'seed-icl-1.0（豆包声音复刻 1.0 · 克隆音色）',
    labelEn: 'seed-icl-1.0 (Doubao Voice Cloning 1.0)',
  },
  {
    id: 'volc.service_type.10029',
    labelZh: 'volc.service_type.10029（大模型语音合成旧版资源 ID）',
    labelEn: 'volc.service_type.10029 (Legacy BigTTS Resource ID)',
  },
  {
    id: 'volc.megatts.default',
    labelZh: 'volc.megatts.default（声音复刻旧版默认资源 ID）',
    labelEn: 'volc.megatts.default (Legacy Voice Cloning)',
  },
];

export const VOLCENGINE_VOICES: VoiceOption[] = [
  // V3 3.0 (doubao-seed-tts-3.0) — Official live-verified flagship voices
  {
    id: 'multi_female_tuanzi_v3_uranus_bigtts',
    labelZh: '团子 3.0（首选女声 · 自然大气 · 豆包/剪映同款）',
    labelEn: 'Tuanzi 3.0 (Top Female · Natural & Crisp)',
    group: 'v3-3.0',
    recommendedResourceId: 'doubao-seed-tts-3.0',
  },
  {
    id: 'multi_male_taocheng_v3_uranus_bigtts',
    labelZh: '小天 3.0（首选男声 · 自然大气 · 科技/科普绝佳）',
    labelEn: 'Xiaotian 3.0 (Top Male · Natural & Clear)',
    group: 'v3-3.0',
    recommendedResourceId: 'doubao-seed-tts-3.0',
  },
  {
    id: 'multi_female_xiaohe_taiwan_v3_uranus_bigtts',
    labelZh: '小何 3.0（清新柔和 · 长视频舒适女声）',
    labelEn: 'Xiaohe 3.0 (Clear & Gentle Female)',
    group: 'v3-3.0',
    recommendedResourceId: 'doubao-seed-tts-3.0',
  },
  {
    id: 'multi_male_m191_v3_uranus_bigtts',
    labelZh: '云舟 3.0（沉稳大气 · 科技/财经解说旗舰男声）',
    labelEn: 'Yunzhou 3.0 (Calm Tech/Finance Narrator Male)',
    group: 'v3-3.0',
    recommendedResourceId: 'doubao-seed-tts-3.0',
  },
  {
    id: 'multi_male_shenyeboke_v3_uranus_bigtts',
    labelZh: '深夜播客 3.0（剪映同款 · 磁性低沉故事感男声）',
    labelEn: 'Late Night Podcast 3.0 (Warm Deep Podcast Male)',
    group: 'v3-3.0',
    recommendedResourceId: 'doubao-seed-tts-3.0',
  },
  {
    id: 'multi_female_vv_xi_v3_uranus_bigtts',
    labelZh: 'Vivi 3.0（经典 Vivi 升级 · 自然双语女声）',
    labelEn: 'Vivi 3.0 (Upgraded Bilingual Natural Female)',
    group: 'v3-3.0',
    recommendedResourceId: 'doubao-seed-tts-3.0',
  },
  {
    id: 'multi_female_cancan_v3_uranus_bigtts',
    labelZh: '灿灿 3.0（知性清晰 · 资讯解说女声）',
    labelEn: 'Cancan 3.0 (Crisp Informative Female)',
    group: 'v3-3.0',
    recommendedResourceId: 'doubao-seed-tts-3.0',
  },
  {
    id: 'multi_female_zhixingnv_v3_uranus_bigtts',
    labelZh: '知性女声 3.0（沉稳优雅 · 商业深度女声）',
    labelEn: 'Intellectual Female 3.0 (Composed Business Female)',
    group: 'v3-3.0',
    recommendedResourceId: 'doubao-seed-tts-3.0',
  },
  {
    id: 'multi_female_mizai_v3_uranus_bigtts',
    labelZh: '黑猫侦探社咪仔 3.0（抖音/剪映同款 · 故事感极强）',
    labelEn: 'Mizai 3.0 (Expressive Storytelling Female)',
    group: 'v3-3.0',
    recommendedResourceId: 'doubao-seed-tts-3.0',
  },
  {
    id: 'multi_female_wenrouxiaoya_v3_uranus_bigtts',
    labelZh: '温柔小雅 3.0（有声阅读 · 温柔耐听女声）',
    labelEn: 'Gentle Xiaoya 3.0 (Soft Audiobook Female)',
    group: 'v3-3.0',
    recommendedResourceId: 'doubao-seed-tts-3.0',
  },
  {
    id: 'multi_female_wenroushunv_v3_uranus_bigtts',
    labelZh: '温柔淑女 3.0（番茄/豆包同款 · 叙事感女声）',
    labelEn: 'Gentle Lady 3.0 (Warm Narrative Female)',
    group: 'v3-3.0',
    recommendedResourceId: 'doubao-seed-tts-3.0',
  },
  {
    id: 'multi_female_liuchangnv_v3_uranus_bigtts',
    labelZh: '流畅女声 3.0（视频配音 · 吐字干脆利落）',
    labelEn: 'Fluent Female 3.0 (Crisp Video Dubbing Female)',
    group: 'v3-3.0',
    recommendedResourceId: 'doubao-seed-tts-3.0',
  },
  {
    id: 'multi_male_ruyayichen_v3_uranus_bigtts',
    labelZh: '儒雅逸辰 3.0（温润书卷 · 深度人文男声）',
    labelEn: 'Yichen 3.0 (Warm Documentary Male)',
    group: 'v3-3.0',
    recommendedResourceId: 'doubao-seed-tts-3.0',
  },
  {
    id: 'multi_male_dayi_v3_uranus_bigtts',
    labelZh: '大壹 3.0（松弛自然 · 播客对谈男声）',
    labelEn: 'Dayi 3.0 (Relaxed Conversational Podcast Male)',
    group: 'v3-3.0',
    recommendedResourceId: 'doubao-seed-tts-3.0',
  },
  {
    id: 'multi_male_qingcang_v3_uranus_bigtts',
    labelZh: '擎苍 3.0（番茄/抖音同款 · 浑厚有声书男声）',
    labelEn: 'Qingcang 3.0 (Rich Deep Audiobook Male)',
    group: 'v3-3.0',
    recommendedResourceId: 'doubao-seed-tts-3.0',
  },
  {
    id: 'multi_male_xuanyijieshuo_v3_uranus_bigtts',
    labelZh: '悬疑解说 3.0（抖音/剪映同款 · 强节奏叙事男声）',
    labelEn: 'Suspense Narrator 3.0 (Dynamic Storyteller Male)',
    group: 'v3-3.0',
    recommendedResourceId: 'doubao-seed-tts-3.0',
  },
  {
    id: 'multi_male_yangguangqingnian_v3_uranus_bigtts',
    labelZh: '阳光青年 3.0（活力明快 · 轻松教程男声）',
    labelEn: 'Sunny Youth 3.0 (Energetic Tutorial Male)',
    group: 'v3-3.0',
    recommendedResourceId: 'doubao-seed-tts-3.0',
  },
  // V3 2.0 (uranus) — Classic 2.0 voices
  {
    id: 'zh_female_vv_uranus_bigtts',
    labelZh: 'Vivi 2.0（自然亲和女声 · 2.0）',
    labelEn: 'Vivi 2.0 (Natural Female · 2.0)',
    group: 'v3-2.0',
    recommendedResourceId: 'seed-tts-2.0',
  },
  {
    id: 'zh_male_m191_uranus_bigtts',
    labelZh: '云舟 2.0（热门播客 · 沉稳磁性男声）',
    labelEn: 'Yunzhou 2.0 (Popular Podcast · Calm Male)',
    group: 'v3-2.0',
    recommendedResourceId: 'seed-tts-2.0',
  },
  {
    id: 'zh_female_xiaohe_uranus_bigtts',
    labelZh: '小何 2.0（吐字清晰 · 知性女声）',
    labelEn: 'Xiaohe 2.0 (Clear & Crisp Female)',
    group: 'v3-2.0',
    recommendedResourceId: 'seed-tts-2.0',
  },
  {
    id: 'zh_male_taocheng_uranus_bigtts',
    labelZh: '小天 2.0（阳光爽朗 · 年轻男声）',
    labelEn: 'Xiaotian 2.0 (Bright Young Male)',
    group: 'v3-2.0',
    recommendedResourceId: 'seed-tts-2.0',
  },
  {
    id: 'zh_male_ruyayichen_uranus_bigtts',
    labelZh: '儒雅逸辰 2.0（温润书卷 · 深度解说男声）',
    labelEn: 'Yichen 2.0 (Warm Documentary Male)',
    group: 'v3-2.0',
    recommendedResourceId: 'seed-tts-2.0',
  },
  {
    id: 'en_male_tim_uranus_bigtts',
    labelZh: 'Tim 2.0（纯正英文男声）',
    labelEn: 'Tim 2.0 (Natural English Male)',
    group: 'v3-2.0',
    recommendedResourceId: 'seed-tts-2.0',
  },
  {
    id: 'en_female_dacey_uranus_bigtts',
    labelZh: 'Dacey 2.0（表现力英文女声）',
    labelEn: 'Dacey 2.0 (Expressive English Female)',
    group: 'v3-2.0',
    recommendedResourceId: 'seed-tts-2.0',
  },
  // V3 1.0 (mars / moon)
  {
    id: 'zh_female_cancan_mars_bigtts',
    labelZh: '知性灿灿（1.0 热门女声）',
    labelEn: 'Cancan (Popular Female · 1.0)',
    group: 'v3-1.0',
    recommendedResourceId: 'seed-tts-1.0',
  },
  {
    id: 'zh_female_shuangkuaisisi_moon_bigtts',
    labelZh: '爽快思思（1.0 干脆女声）',
    labelEn: 'Sisi (Crisp Female · 1.0)',
    group: 'v3-1.0',
    recommendedResourceId: 'seed-tts-1.0',
  },
  {
    id: 'zh_male_yangguangqingnian_moon_bigtts',
    labelZh: '阳光青年（1.0 热门男声）',
    labelEn: 'Sunny Youth (Popular Male · 1.0)',
    group: 'v3-1.0',
    recommendedResourceId: 'seed-tts-1.0',
  },
  {
    id: 'zh_male_wennuanahu_moon_bigtts',
    labelZh: '温暖阿虎（1.0 亲和男声）',
    labelEn: 'Warm Ahu (Friendly Male · 1.0)',
    group: 'v3-1.0',
    recommendedResourceId: 'seed-tts-1.0',
  },
  // V1 Classic
  {
    id: 'BV001_streaming',
    labelZh: '通用女声（BV001 · 经典 V1）',
    labelEn: 'General Female (BV001 · V1)',
    group: 'v1',
    recommendedCluster: 'volcano_tts',
  },
  {
    id: 'BV002_streaming',
    labelZh: '通用男声（BV002 · 经典 V1）',
    labelEn: 'General Male (BV002 · V1)',
    group: 'v1',
    recommendedCluster: 'volcano_tts',
  },
  {
    id: 'BV700_V2_streaming',
    labelZh: '灿灿 2.0（BV700 · 经典 V1）',
    labelEn: 'Cancan V2 (BV700 · V1)',
    group: 'v1',
    recommendedCluster: 'volcano_tts',
  },
  {
    id: 'BV102_streaming',
    labelZh: '儒雅青年（BV102 · 经典 V1）',
    labelEn: 'Gentle Youth (BV102 · V1)',
    group: 'v1',
    recommendedCluster: 'volcano_tts',
  },
];

export const OPENAI_TTS_MODELS = [
  {
    id: 'gpt-audio-mini',
    labelZh: 'gpt-audio-mini（最新高性价比 · 长期支持 · 推荐）',
    labelEn: 'gpt-audio-mini (Latest Budget · Recommended)',
  },
  {
    id: 'gpt-audio',
    labelZh: 'gpt-audio（旗舰语音模型 · 表现力更强）',
    labelEn: 'gpt-audio (Flagship Audio Model)',
  },
  {
    id: 'gpt-4o-mini-tts',
    labelZh: 'gpt-4o-mini-tts（旧版接口 · 2027-01 下线）',
    labelEn: 'gpt-4o-mini-tts (Legacy Speech API)',
  },
  {
    id: 'tts-1',
    labelZh: 'tts-1（经典快速接口 · 2027-01 下线）',
    labelEn: 'tts-1 (Classic Fast Speech API)',
  },
];

export const OPENAI_TTS_PRESETS = [
  {
    id: 'openai',
    nameZh: 'ChatGPT (OpenAI)',
    nameEn: 'ChatGPT (OpenAI)',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-audio-mini',
    defaultVoice: 'nova',
    voices: ['nova', 'alloy', 'ash', 'coral', 'echo', 'fable', 'onyx', 'sage', 'shimmer'],
  },
  {
    id: 'custom',
    nameZh: '自定义 OpenAI 兼容 TTS',
    nameEn: 'Custom OpenAI-Compatible TTS',
    baseUrl: '',
    defaultModel: 'tts-1',
    defaultVoice: 'alloy',
    voices: ['alloy', 'nova', 'echo', 'onyx'],
  },
];

export const GEMINI_TTS_MODELS = [
  {
    id: 'gemini-3.8-flash-lite-tts',
    labelZh: 'gemini-3.8-flash-lite-tts（最新轻量低价 · 推荐）',
    labelEn: 'gemini-3.8-flash-lite-tts (Latest Budget · Recommended)',
  },
  {
    id: 'gemini-3.8-flash-tts',
    labelZh: 'gemini-3.8-flash-tts（最新旗舰高拟真情感）',
    labelEn: 'gemini-3.8-flash-tts (Latest Flagship Expressive)',
  },
];

export const GEMINI_TTS_VOICES = [
  { id: 'Kore', labelZh: 'Kore（知性清晰女声 · 推荐）', labelEn: 'Kore (Clear Female · Recommended)' },
  { id: 'Zephyr', labelZh: 'Zephyr（温暖亲和女声）', labelEn: 'Zephyr (Warm Female)' },
  { id: 'Puck', labelZh: 'Puck（自然阳光男声）', labelEn: 'Puck (Natural Male)' },
  { id: 'Charon', labelZh: 'Charon（沉稳磁性播客男声）', labelEn: 'Charon (Deep Podcast Male)' },
  { id: 'Aoede', labelZh: 'Aoede（流畅叙事女声）', labelEn: 'Aoede (Smooth Narrator Female)' },
  { id: 'Fenrir', labelZh: 'Fenrir（有力解说男声）', labelEn: 'Fenrir (Bold Narrator Male)' },
  { id: 'Leda', labelZh: 'Leda（柔和年轻女声）', labelEn: 'Leda (Gentle Female)' },
  { id: 'Orus', labelZh: 'Orus（稳重专业男声）', labelEn: 'Orus (Steady Professional Male)' },
  { id: 'Sulafat', labelZh: 'Sulafat（松弛对话女声）', labelEn: 'Sulafat (Conversational Female)' },
  { id: 'Enceladus', labelZh: 'Enceladus（温和播报男声）', labelEn: 'Enceladus (Warm Announcer Male)' },
];

export const GEMINI_LIVE_TRANSLATE_MODELS = [
  {
    id: 'gemini-4-live-translate',
    labelZh: 'gemini-4-live-translate（最新 4 代同传 · <2s 延迟 · 推荐）',
    labelEn: 'gemini-4-live-translate (Latest Gen-4 Live · <2s Latency · Recommended)',
  },
  {
    id: 'gemini-3.5-live-translate-preview',
    labelZh: 'gemini-3.5-live-translate-preview（旧版预览）',
    labelEn: 'gemini-3.5-live-translate-preview (Legacy Preview)',
  },
];

export const GEMINI_LIVE_TRANSLATE_VOICES = [
  {
    id: 'zh-cn-techagent-1',
    labelZh: 'Tech Advisor 1（原生普通话年轻女声 · zh-CN）',
    labelEn: 'Tech Advisor 1 (Native Mandarin Female · zh-CN)',
  },
  {
    id: 'zh-cn-concierge-1',
    labelZh: 'Concierge 1（原生普通话沉稳男声 · zh-CN）',
    labelEn: 'Concierge 1 (Native Mandarin Male · zh-CN)',
  },
  { id: 'Kore', labelZh: 'Kore（知性清晰女声 · 通用多语）', labelEn: 'Kore (Clear Female · Multilingual)' },
  { id: 'Zephyr', labelZh: 'Zephyr（温暖亲和女声 · 通用多语）', labelEn: 'Zephyr (Warm Female · Multilingual)' },
  { id: 'Aoede', labelZh: 'Aoede（流畅叙事女声 · 通用多语）', labelEn: 'Aoede (Smooth Female · Multilingual)' },
  { id: 'Puck', labelZh: 'Puck（自然阳光男声 · 通用多语）', labelEn: 'Puck (Natural Male · Multilingual)' },
  { id: 'Charon', labelZh: 'Charon（沉稳播客男声 · 通用多语）', labelEn: 'Charon (Deep Male · Multilingual)' },
];

export const LOCAL_MLX_CLONE_MODELS = [
  {
    id: 'mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit',
    labelZh: 'Qwen3-TTS 1.7B Base 8-bit（最强中英跨语种克隆 · Apache 2.0 · 推荐）',
    labelEn: 'Qwen3-TTS 1.7B Base 8-bit (Best ZH⇄EN Cloning · Recommended)',
  },
  {
    id: 'mlx-community/Qwen3-TTS-12Hz-0.6B-Base-8bit',
    labelZh: 'Qwen3-TTS 0.6B Base 8-bit（更轻量极速 · 约 700MB）',
    labelEn: 'Qwen3-TTS 0.6B Base 8-bit (Faster & Lighter · ~700MB)',
  },
];

export const EDGE_TTS_VOICES: VoiceOption[] = [
  { id: 'zh-CN-XiaoxiaoNeural', labelZh: '晓晓（温暖自然女声）', labelEn: 'Xiaoxiao (Warm Female · ZH)', language: 'zh-CN' },
  { id: 'zh-CN-YunxiNeural', labelZh: '云希（阳光播客男声）', labelEn: 'Yunxi (Natural Male · ZH)', language: 'zh-CN' },
  { id: 'zh-CN-YunjianNeural', labelZh: '云健（沉稳解说男声）', labelEn: 'Yunjian (Deep Narrator · ZH)', language: 'zh-CN' },
  { id: 'zh-CN-XiaoyiNeural', labelZh: '晓伊（活泼清晰女声）', labelEn: 'Xiaoyi (Lively Female · ZH)', language: 'zh-CN' },
  { id: 'zh-CN-YunyangNeural', labelZh: '云扬（新闻专业男声）', labelEn: 'Yunyang (Broadcast Male · ZH)', language: 'zh-CN' },
  { id: 'zh-TW-HsiaoChenNeural', labelZh: '曉臻（繁體自然女声）', labelEn: 'HsiaoChen (Natural Female · ZH-TW)', language: 'zh-TW' },
  { id: 'zh-TW-YunJheNeural', labelZh: '雲哲（繁體沉穩男声）', labelEn: 'YunJhe (Warm Male · ZH-TW)', language: 'zh-TW' },
  { id: 'en-US-JennyNeural', labelZh: 'Jenny（美式自然女声）', labelEn: 'Jenny (US Natural Female)', language: 'en-US' },
  { id: 'en-US-GuyNeural', labelZh: 'Guy（美式沉稳男声）', labelEn: 'Guy (US Calm Male)', language: 'en-US' },
  { id: 'en-US-AriaNeural', labelZh: 'Aria（美式清晰女声）', labelEn: 'Aria (US Crisp Female)', language: 'en-US' },
  { id: 'ja-JP-NanamiNeural', labelZh: 'Nanami（日语自然女声）', labelEn: 'Nanami (Japanese Female)', language: 'ja-JP' },
  { id: 'ja-JP-KeitaNeural', labelZh: 'Keita（日语男声）', labelEn: 'Keita (Japanese Male)', language: 'ja-JP' },
  { id: 'ko-KR-SunHiNeural', labelZh: 'SunHi（韩语女声）', labelEn: 'SunHi (Korean Female)', language: 'ko-KR' },
  { id: 'ko-KR-InJoonNeural', labelZh: 'InJoon（韩语男声）', labelEn: 'InJoon (Korean Male)', language: 'ko-KR' },
  { id: 'es-ES-ElviraNeural', labelZh: 'Elvira（西语女声）', labelEn: 'Elvira (Spanish Female)', language: 'es-ES' },
  { id: 'es-ES-AlvaroNeural', labelZh: 'Alvaro（西语男声）', labelEn: 'Alvaro (Spanish Male)', language: 'es-ES' },
  { id: 'fr-FR-DeniseNeural', labelZh: 'Denise（法语女声）', labelEn: 'Denise (French Female)', language: 'fr-FR' },
  { id: 'fr-FR-HenriNeural', labelZh: 'Henri（法语男声）', labelEn: 'Henri (French Male)', language: 'fr-FR' },
  { id: 'de-DE-KatjaNeural', labelZh: 'Katja（德语女声）', labelEn: 'Katja (German Female)', language: 'de-DE' },
  { id: 'de-DE-ConradNeural', labelZh: 'Conrad（德语男声）', labelEn: 'Conrad (German Male)', language: 'de-DE' },
  { id: 'pt-BR-FranciscaNeural', labelZh: 'Francisca（葡语女声）', labelEn: 'Francisca (Portuguese Female)', language: 'pt-BR' },
  { id: 'pt-BR-AntonioNeural', labelZh: 'Antonio（葡语男声）', labelEn: 'Antonio (Portuguese Male)', language: 'pt-BR' },
  { id: 'ru-RU-SvetlanaNeural', labelZh: 'Svetlana（俄语女声）', labelEn: 'Svetlana (Russian Female)', language: 'ru-RU' },
  { id: 'ru-RU-DmitryNeural', labelZh: 'Dmitry（俄语男声）', labelEn: 'Dmitry (Russian Male)', language: 'ru-RU' },
  { id: 'it-IT-ElsaNeural', labelZh: 'Elsa（意语女声）', labelEn: 'Elsa (Italian Female)', language: 'it-IT' },
  { id: 'it-IT-DiegoNeural', labelZh: 'Diego（意语男声）', labelEn: 'Diego (Italian Male)', language: 'it-IT' },
  { id: 'ar-SA-ZariyahNeural', labelZh: 'Zariyah（阿语女声）', labelEn: 'Zariyah (Arabic Female)', language: 'ar-SA' },
  { id: 'ar-SA-HamedNeural', labelZh: 'Hamed（阿语男声）', labelEn: 'Hamed (Arabic Male)', language: 'ar-SA' },
  { id: 'hi-IN-SwaraNeural', labelZh: 'Swara（印地语女声）', labelEn: 'Swara (Hindi Female)', language: 'hi-IN' },
  { id: 'hi-IN-MadhurNeural', labelZh: 'Madhur（印地语男声）', labelEn: 'Madhur (Hindi Male)', language: 'hi-IN' },
  { id: 'vi-VN-HoaiMyNeural', labelZh: 'HoaiMy（越语女声）', labelEn: 'HoaiMy (Vietnamese Female)', language: 'vi-VN' },
  { id: 'vi-VN-NamMinhNeural', labelZh: 'NamMinh（越语男声）', labelEn: 'NamMinh (Vietnamese Male)', language: 'vi-VN' },
  { id: 'id-ID-GadisNeural', labelZh: 'Gadis（印尼语女声）', labelEn: 'Gadis (Indonesian Female)', language: 'id-ID' },
  { id: 'id-ID-ArdiNeural', labelZh: 'Ardi（印尼语男声）', labelEn: 'Ardi (Indonesian Male)', language: 'id-ID' },
];
