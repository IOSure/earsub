import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  getTargetLanguageInfo,
  resolveGeminiLiveApiKey,
  type EarSubSettings,
  type TargetLanguage,
  type UiLanguage,
} from '@earsub/core';
import { EarSubMark } from '../shared/BrandMark.js';
import { getDictionary } from '../shared/i18n.js';
import { loadSettings, saveSettings } from '../shared/storage.js';
import { LiveTranslateSection } from './sections/LiveTranslateSection.js';
import { PlaybackSection } from './sections/PlaybackSection.js';
import { StudioSection } from './sections/StudioSection.js';
import { TranslationSection } from './sections/TranslationSection.js';
import { TtsSection } from './sections/TtsSection.js';

export function OptionsApp() {
  const [settings, setSettings] = useState<EarSubSettings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [saveState, setSaveState] = useState<'saved' | 'saving'>('saved');

  const [sampleSource, setSampleSource] = useState(
    getTargetLanguageInfo(DEFAULT_SETTINGS.targetLanguage).sampleSourceText,
  );
  const [previewText, setPreviewText] = useState(
    getTargetLanguageInfo(DEFAULT_SETTINGS.targetLanguage).samplePreviewText,
  );

  const saveTimerRef = useRef<number | null>(null);
  const { locale, t } = useMemo(() => getDictionary(settings.uiLanguage), [settings.uiLanguage]);
  const isZh = locale === 'zh-CN';

  useEffect(() => {
    loadSettings().then((loadedSettings) => {
      setSettings(loadedSettings);
      const langInfo = getTargetLanguageInfo(loadedSettings.targetLanguage);
      setSampleSource(langInfo.sampleSourceText);
      setPreviewText(langInfo.samplePreviewText);
      setLoaded(true);
    });
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  const updateSettings = (updater: (prev: EarSubSettings) => EarSubSettings) => {
    setSettings((prev) => {
      const next = updater(prev);
      setSaveState('saving');
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        saveSettings(next).then(() => setSaveState('saved'));
      }, 220);
      return next;
    });
  };

  const handleTargetLanguageChange = (nextLang: TargetLanguage) => {
    const langInfo = getTargetLanguageInfo(nextLang);
    setSampleSource(langInfo.sampleSourceText);
    setPreviewText(langInfo.samplePreviewText);
    updateSettings((prev) => ({
      ...prev,
      targetLanguage: nextLang,
      freeTts: { ...prev.freeTts, edgeVoice: langInfo.defaultEdgeVoice },
    }));
  };

  const handleToggleUiLanguage = () => {
    const nextUi: UiLanguage = isZh ? 'en' : 'zh-CN';
    updateSettings((prev) => ({ ...prev, uiLanguage: nextUi }));
  };

  const hasCustomApi =
    (settings.translatorMode === 'openai' && Boolean(settings.llm.apiKey.trim())) ||
    (settings.ttsMode === 'volcengine' &&
      Boolean(settings.volcengine.apiKey.trim() || settings.volcengine.accessToken.trim())) ||
    (settings.ttsMode === 'openai' &&
      Boolean(
        settings.openaiTts.apiKey.trim() ||
          (settings.llm.presetId === 'openai' && settings.llm.apiKey.trim()),
      )) ||
    (settings.ttsMode === 'gemini' &&
      Boolean(
        settings.geminiTts.apiKey.trim() ||
          (settings.llm.presetId === 'gemini' && settings.llm.apiKey.trim()),
      )) ||
    Boolean(resolveGeminiLiveApiKey(settings));

  if (!loaded) {
    return null;
  }

  const sectionProps = { settings, updateSettings, isZh, t };

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-lockup">
            <EarSubMark size={36} />
            <div>
              <h1 className="brand-title">
                {t.brandName}
                <span className="brand-sub">{t.brandSubtitle}</span>
              </h1>
              <p className="brand-tagline">{t.tagline}</p>
            </div>
          </div>

          <div className="topbar-actions">
            <span className={`pill ${hasCustomApi ? 'pill-teal' : 'pill-amber'}`}>
              <span className="status-dot" />
              {hasCustomApi ? t.modeCustomApi : t.modeFree}
            </span>
            <span className="pill pill-neutral tabular">
              {saveState === 'saving' ? t.saving : t.saved}
            </span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleToggleUiLanguage}>
              {isZh ? 'EN' : '中文'}
            </button>
          </div>
        </div>
      </header>

      <main className="page-shell">
        <TranslationSection
          {...sectionProps}
          sampleSource={sampleSource}
          onSampleSourceChange={setSampleSource}
          onFillPreviewText={setPreviewText}
        />

        <TtsSection
          {...sectionProps}
          previewText={previewText}
          onPreviewTextChange={setPreviewText}
        />

        <PlaybackSection {...sectionProps} onTargetLanguageChange={handleTargetLanguageChange} />

        <LiveTranslateSection {...sectionProps} />

        <StudioSection {...sectionProps} />

        <footer className="page-footer">{t.privacyNote}</footer>
      </main>
    </>
  );
}
