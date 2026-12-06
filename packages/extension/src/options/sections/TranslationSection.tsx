import React, { useState } from 'react';
import { LLM_PRESETS } from '@earsub/core';
import { sendBackgroundMessage, type TranslateBatchResponse } from '../../shared/messages.js';
import {
  CUSTOM_MODEL_SENTINEL,
  ensureOriginPermissionIfNeeded,
  type SectionCommonProps,
} from './shared.js';

interface Props extends SectionCommonProps {
  sampleSource: string;
  onSampleSourceChange: (value: string) => void;
  onFillPreviewText: (translated: string) => void;
}

interface TranslateTestState {
  status: 'idle' | 'loading' | 'ok' | 'err';
  output?: string;
  provider?: string;
  latencyMs?: number;
  error?: string;
}

export function TranslationSection({
  settings,
  updateSettings,
  isZh,
  t,
  sampleSource,
  onSampleSourceChange,
  onFillPreviewText,
}: Props) {
  const activeLlmPreset =
    LLM_PRESETS.find((p) => p.id === settings.llm.presetId) ?? LLM_PRESETS[0];
  const hasPresetModels = activeLlmPreset.models.length > 0;

  const [useCustomModelInput, setUseCustomModelInput] = useState(
    !hasPresetModels || !activeLlmPreset.models.some((m) => m.id === settings.llm.model),
  );
  const [showLlmKey, setShowLlmKey] = useState(false);
  const [translateTest, setTranslateTest] = useState<TranslateTestState>({ status: 'idle' });

  const dropdownModelValue = useCustomModelInput
    ? CUSTOM_MODEL_SENTINEL
    : activeLlmPreset.models.some((m) => m.id === settings.llm.model)
      ? settings.llm.model
      : CUSTOM_MODEL_SENTINEL;

  const handleLlmPresetSelect = (presetId: string) => {
    const preset = LLM_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setUseCustomModelInput(preset.models.length === 0);
    updateSettings((prev) => ({
      ...prev,
      llm: {
        ...prev.llm,
        presetId,
        protocol: preset.protocol,
        baseUrl: preset.baseUrl || (presetId === 'custom' ? '' : prev.llm.baseUrl),
        model: preset.defaultModel || (presetId === 'custom' ? '' : prev.llm.model),
      },
    }));
  };

  const handleModelDropdownChange = (value: string) => {
    if (value === CUSTOM_MODEL_SENTINEL) {
      setUseCustomModelInput(true);
      return;
    }
    setUseCustomModelInput(false);
    updateSettings((p) => ({
      ...p,
      llm: { ...p.llm, model: value },
    }));
  };

  const handleTestTranslation = async () => {
    const input = sampleSource.trim();
    if (!input) return;
    if (settings.translatorMode === 'openai' && settings.llm.baseUrl) {
      await ensureOriginPermissionIfNeeded(settings.llm.baseUrl);
    }
    setTranslateTest({ status: 'loading' });

    const res = await sendBackgroundMessage<TranslateBatchResponse>({
      type: 'TRANSLATE_BATCH',
      texts: [input],
      settingsOverride: settings,
    });

    if (!res.ok) {
      setTranslateTest({ status: 'err', error: res.error });
      return;
    }

    setTranslateTest({
      status: 'ok',
      output: res.translatedTexts[0] ?? '',
      provider: res.provider === 'openai' ? settings.llm.model : t.transModeFree,
      latencyMs: res.latencyMs,
    });
  };

  return (
    <section className="card">
      <div className="card-header">
        <h2 className="card-title">{t.sectionTranslation}</h2>
        <p className="card-desc">{t.sectionTranslationDesc}</p>
      </div>

      <div className="segment-grid cols-2">
        <button
          type="button"
          className={`segment-btn ${settings.translatorMode === 'free' ? 'active' : ''}`}
          onClick={() => updateSettings((p) => ({ ...p, translatorMode: 'free' }))}
        >
          <span className="segment-btn-title">{t.transModeFree}</span>
          <span className="segment-btn-hint">{t.transModeFreeHint}</span>
        </button>
        <button
          type="button"
          className={`segment-btn ${settings.translatorMode === 'openai' ? 'active' : ''}`}
          onClick={() => updateSettings((p) => ({ ...p, translatorMode: 'openai' }))}
        >
          <span className="segment-btn-title">{t.transModeOpenai}</span>
          <span className="segment-btn-hint">{t.transModeOpenaiHint}</span>
        </button>
      </div>

      {settings.translatorMode === 'free' ? (
        <div className="notice-box">{t.freeTransNote}</div>
      ) : (
        <div className="field-stack">
          <div className="field">
            <div className="field-label-row">
              <span className="field-label">{t.providerPreset}</span>
              {activeLlmPreset.docUrl && (
                <a
                  className="link-subtle"
                  href={activeLlmPreset.docUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t.getApiKeyLink}
                </a>
              )}
            </div>
            <div className="chip-row">
              {LLM_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`chip ${settings.llm.presetId === preset.id ? 'active' : ''}`}
                  onClick={() => handleLlmPresetSelect(preset.id)}
                >
                  {isZh ? preset.nameZh : preset.nameEn}
                </button>
              ))}
            </div>
          </div>

          <div className="field-grid-2">
            <div className="field">
              <label className="field-label" htmlFor="llm-model-select">
                {hasPresetModels ? t.modelName : t.customModelInputLabel}
              </label>
              {hasPresetModels ? (
                <select
                  id="llm-model-select"
                  className="select"
                  value={dropdownModelValue}
                  onChange={(e) => handleModelDropdownChange(e.target.value)}
                >
                  {activeLlmPreset.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {isZh ? m.labelZh : m.labelEn}
                    </option>
                  ))}
                  <option value={CUSTOM_MODEL_SENTINEL}>{t.customModelOption}</option>
                </select>
              ) : (
                <input
                  id="llm-model-select"
                  type="text"
                  className="input mono"
                  value={settings.llm.model}
                  placeholder="e.g. gpt-6-luna / qwen4-35b-a3b"
                  onChange={(e) =>
                    updateSettings((p) => ({
                      ...p,
                      llm: { ...p.llm, model: e.target.value },
                    }))
                  }
                />
              )}
            </div>

            <div className="field">
              <label className="field-label" htmlFor="llm-api-key">
                {t.apiKey}
              </label>
              <div className="input-group">
                <input
                  id="llm-api-key"
                  type={showLlmKey ? 'text' : 'password'}
                  className="input mono"
                  value={settings.llm.apiKey}
                  placeholder={activeLlmPreset.placeholderKey || 'sk-...'}
                  onChange={(e) =>
                    updateSettings((p) => ({
                      ...p,
                      llm: { ...p.llm, apiKey: e.target.value },
                    }))
                  }
                />
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowLlmKey((v) => !v)}
                >
                  {showLlmKey ? t.hideKey : t.showKey}
                </button>
              </div>
            </div>
          </div>

          {hasPresetModels && dropdownModelValue === CUSTOM_MODEL_SENTINEL && (
            <div className="field">
              <label className="field-label" htmlFor="llm-custom-model">
                {t.customModelInputLabel}
              </label>
              <input
                id="llm-custom-model"
                type="text"
                className="input mono"
                value={settings.llm.model}
                placeholder={activeLlmPreset.defaultModel}
                onChange={(e) =>
                  updateSettings((p) => ({
                    ...p,
                    llm: { ...p.llm, model: e.target.value },
                  }))
                }
              />
            </div>
          )}

          <div className="field-grid-2">
            <div className="field">
              <label className="field-label" htmlFor="llm-base-url">
                {t.baseUrl}
              </label>
              <input
                id="llm-base-url"
                type="text"
                className="input mono"
                value={settings.llm.baseUrl}
                placeholder="https://api.openai.com/v1"
                onChange={(e) =>
                  updateSettings((p) => ({
                    ...p,
                    llm: { ...p.llm, baseUrl: e.target.value },
                  }))
                }
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="llm-custom-prompt">
                {t.customPrompt}
              </label>
              <input
                id="llm-custom-prompt"
                type="text"
                className="input"
                value={settings.llm.customPrompt}
                placeholder={t.customPromptPlaceholder}
                onChange={(e) =>
                  updateSettings((p) => ({
                    ...p,
                    llm: { ...p.llm, customPrompt: e.target.value },
                  }))
                }
              />
            </div>
          </div>
        </div>
      )}

      <div className="test-box">
        <div className="test-box-head">
          <span className="field-label">{t.testTranslationTitle}</span>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={translateTest.status === 'loading'}
            onClick={handleTestTranslation}
          >
            {translateTest.status === 'loading' ? t.testing : t.testTranslationBtn}
          </button>
        </div>
        <input
          type="text"
          className="input"
          aria-label={t.sourceTextLabel}
          value={sampleSource}
          onChange={(e) => onSampleSourceChange(e.target.value)}
        />
        {translateTest.status === 'ok' && (
          <div className="test-result ok">
            <div className="test-result-meta">
              <span>
                {t.testSuccess} · {translateTest.provider}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="tabular">
                  {t.latencyLabel} {translateTest.latencyMs}ms
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    if (translateTest.output) onFillPreviewText(translateTest.output);
                  }}
                >
                  {isZh ? '填入下方试听 ↓' : 'Send to Voice Preview ↓'}
                </button>
              </div>
            </div>
            <div>{translateTest.output}</div>
          </div>
        )}
        {translateTest.status === 'err' && (
          <div className="test-result err">
            <div className="test-result-meta">{t.testFailed}</div>
            <div className="mono">{translateTest.error}</div>
          </div>
        )}
      </div>
    </section>
  );
}
