import {
  DEFAULT_SETTINGS,
  detectDefaultTargetLanguage,
  getTargetLanguageInfo,
  LLM_PRESETS,
  type EarSubSettings,
} from '@earsub/core';

function createInitialSettings(): EarSubSettings {
  const base = structuredClone(DEFAULT_SETTINGS);
  const browserLang =
    (typeof chrome !== 'undefined' && chrome.i18n?.getUILanguage?.()) ||
    (typeof navigator !== 'undefined' ? navigator.language : 'en-US');
  const detectedLang = detectDefaultTargetLanguage(browserLang);
  const info = getTargetLanguageInfo(detectedLang);
  base.targetLanguage = detectedLang;
  base.freeTts.edgeVoice = info.defaultEdgeVoice;
  return base;
}

const STORAGE_KEY = 'earsub_settings_v2';
const LEGACY_V1_KEY = 'earsub_settings_v1';

const LEGACY_MODEL_UPGRADES: Record<string, string> = {
  'gpt-4o-mini': 'gpt-6-luna',
  'gemini-2.5-flash': 'gemini-3.5-flash-lite',
  'deepseek-chat': 'deepseek-flash',
};

function mergeSettings(raw: Partial<EarSubSettings> | undefined): EarSubSettings {
  if (!raw) return structuredClone(DEFAULT_SETTINGS);
  return {
    ...DEFAULT_SETTINGS,
    ...raw,
    freeTranslator: { ...DEFAULT_SETTINGS.freeTranslator, ...(raw.freeTranslator ?? {}) },
    llm: { ...DEFAULT_SETTINGS.llm, ...(raw.llm ?? {}) },
    volcengine: { ...DEFAULT_SETTINGS.volcengine, ...(raw.volcengine ?? {}) },
    openaiTts: { ...DEFAULT_SETTINGS.openaiTts, ...(raw.openaiTts ?? {}) },
    geminiTts: { ...DEFAULT_SETTINGS.geminiTts, ...(raw.geminiTts ?? {}) },
    liveTranslate: { ...DEFAULT_SETTINGS.liveTranslate, ...(raw.liveTranslate ?? {}) },
    freeTts: { ...DEFAULT_SETTINGS.freeTts, ...(raw.freeTts ?? {}) },
    playback: { ...DEFAULT_SETTINGS.playback, ...(raw.playback ?? {}) },
    asr: {
      ...DEFAULT_SETTINGS.asr,
      ...(raw.asr ?? {}),
      openai: { ...DEFAULT_SETTINGS.asr.openai, ...(raw.asr?.openai ?? {}) },
      volcengine: { ...DEFAULT_SETTINGS.asr.volcengine, ...(raw.asr?.volcengine ?? {}) },
      localWhisper: { ...DEFAULT_SETTINGS.asr.localWhisper, ...(raw.asr?.localWhisper ?? {}) },
    },
    voiceClone: { ...DEFAULT_SETTINGS.voiceClone, ...(raw.voiceClone ?? {}) },
    studio: {
      ...DEFAULT_SETTINGS.studio,
      ...(raw.studio ?? {}),
      // Preserve existing power-user setups that already enabled Colab Cloud before studio.enabled existed
      enabled:
        raw.studio?.enabled !== undefined
          ? Boolean(raw.studio.enabled)
          : Boolean(raw.studio?.useColabCloud),
    },
  };
}

function migrateLegacyV1(v1: Partial<EarSubSettings>): EarSubSettings {
  const merged = mergeSettings(v1);
  // Ensure live caption defaults to ON after v1 -> v2 upgrade
  merged.playback.showLiveCaption = true;

  // Migrate removed provider presets cleanly
  const validPreset = LLM_PRESETS.find((p) => p.id === merged.llm.presetId);
  if (!validPreset) {
    if (merged.llm.apiKey.trim()) {
      merged.llm.presetId = 'custom';
      merged.llm.protocol = 'openai';
    } else {
      merged.llm = { ...DEFAULT_SETTINGS.llm };
    }
  } else {
    merged.llm.protocol = validPreset.protocol;
    if (LEGACY_MODEL_UPGRADES[merged.llm.model]) {
      merged.llm.model = LEGACY_MODEL_UPGRADES[merged.llm.model];
    }
  }
  return merged;
}

export async function loadSettings(): Promise<EarSubSettings> {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    const result = await chrome.storage.local.get([STORAGE_KEY, LEGACY_V1_KEY]);
    if (result[STORAGE_KEY]) {
      return mergeSettings(result[STORAGE_KEY] as Partial<EarSubSettings>);
    }
    if (result[LEGACY_V1_KEY]) {
      const migrated = migrateLegacyV1(result[LEGACY_V1_KEY] as Partial<EarSubSettings>);
      await chrome.storage.local.set({ [STORAGE_KEY]: migrated });
      return migrated;
    }
    return createInitialSettings();
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw
      ? mergeSettings(JSON.parse(raw) as Partial<EarSubSettings>)
      : createInitialSettings();
  } catch {
    return createInitialSettings();
  }
}

export async function saveSettings(settings: EarSubSettings): Promise<void> {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    await chrome.storage.local.set({ [STORAGE_KEY]: settings });
    return;
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
}

export function subscribeSettings(listener: (next: EarSubSettings) => void): () => void {
  if (typeof chrome === 'undefined' || !chrome.storage?.onChanged) {
    return () => {};
  }
  const handler = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && changes[STORAGE_KEY]?.newValue) {
      listener(mergeSettings(changes[STORAGE_KEY].newValue as Partial<EarSubSettings>));
    }
  };
  chrome.storage.onChanged.addListener(handler);
  return () => chrome.storage.onChanged.removeListener(handler);
}
