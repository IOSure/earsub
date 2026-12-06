import React, { useState } from 'react';
import {
  GEMINI_LIVE_TRANSLATE_MODELS,
  GEMINI_LIVE_TRANSLATE_VOICES,
  type GeminiLiveVoiceMode,
} from '@earsub/core';
import { sendBackgroundMessage, type TestLiveTranslateResponse } from '../../shared/messages.js';
import type { SectionCommonProps } from './shared.js';

export function LiveTranslateSection({ settings, updateSettings, isZh, t }: SectionCommonProps) {
  const [showKey, setShowKey] = useState(false);
  const [liveTest, setLiveTest] = useState<{
    status: 'idle' | 'loading' | 'ok' | 'err';
    model?: string;
    latencyMs?: number;
    error?: string;
  }>({ status: 'idle' });

  const handleTest = async () => {
    setLiveTest({ status: 'loading' });
    const res = await sendBackgroundMessage<TestLiveTranslateResponse>({
      type: 'TEST_LIVE_TRANSLATE_CONNECTION',
      settingsOverride: settings,
    });
    if (!res.ok) {
      setLiveTest({ status: 'err', error: res.error });
      return;
    }
    setLiveTest({ status: 'ok', model: res.model, latencyMs: res.latencyMs });
  };

  return (
    <section className="card">
      <div className="card-header">
        <div className="field-label-row">
          <h2 className="card-title">{t.sectionLiveTranslate}</h2>
          <a
            className="link-subtle"
            href="https://aistudio.google.com/apikey"
            target="_blank"
            rel="noreferrer"
          >
            {t.getApiKeyLink}
          </a>
        </div>
        <p className="card-desc">{t.sectionLiveTranslateDesc}</p>
      </div>

      <div className="field-stack">
        <div className="field-grid-2">
          <div className="field">
            <label className="field-label" htmlFor="live-model">
              {t.liveModelLabel}
            </label>
            <select
              id="live-model"
              className="select"
              value={settings.liveTranslate.model}
              onChange={(e) =>
                updateSettings((p) => ({
                  ...p,
                  liveTranslate: { ...p.liveTranslate, model: e.target.value },
                }))
              }
            >
              {GEMINI_LIVE_TRANSLATE_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {isZh ? m.labelZh : m.labelEn}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="live-api-key">
              {t.liveKeyLabel}
            </label>
            <div className="input-group">
              <input
                id="live-api-key"
                type={showKey ? 'text' : 'password'}
                className="input mono"
                value={settings.liveTranslate.apiKey}
                placeholder="AIza... (留空自动复用 Gemini Key)"
                onChange={(e) =>
                  updateSettings((p) => ({
                    ...p,
                    liveTranslate: { ...p.liveTranslate, apiKey: e.target.value },
                  }))
                }
              />
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowKey((v) => !v)}
              >
                {showKey ? t.hideKey : t.showKey}
              </button>
            </div>
            <p className="field-hint">{t.liveKeyHint}</p>
          </div>
        </div>

        <div className="field">
          <span className="field-label">{t.liveVoiceModeLabel}</span>
          <div className="segment-grid cols-2" style={{ marginBottom: 0 }}>
            <button
              type="button"
              className={`segment-btn ${settings.liveTranslate.voiceMode === 'clone' ? 'active' : ''}`}
              onClick={() =>
                updateSettings((p) => ({
                  ...p,
                  liveTranslate: {
                    ...p.liveTranslate,
                    voiceMode: 'clone' as GeminiLiveVoiceMode,
                  },
                }))
              }
            >
              <span className="segment-btn-title">{t.liveVoiceClone}</span>
              <span className="segment-btn-hint">{t.liveVoiceCloneHint}</span>
            </button>
            <button
              type="button"
              className={`segment-btn ${settings.liveTranslate.voiceMode === 'preset' ? 'active' : ''}`}
              onClick={() =>
                updateSettings((p) => ({
                  ...p,
                  liveTranslate: {
                    ...p.liveTranslate,
                    voiceMode: 'preset' as GeminiLiveVoiceMode,
                  },
                }))
              }
            >
              <span className="segment-btn-title">{t.liveVoicePreset}</span>
              <span className="segment-btn-hint">{t.liveVoicePresetHint}</span>
            </button>
          </div>
        </div>

        {settings.liveTranslate.voiceMode === 'preset' && (
          <div className="field-grid-2">
            <div className="field">
              <label className="field-label" htmlFor="live-preset-voice">
                {t.livePresetVoiceLabel}
              </label>
              <select
                id="live-preset-voice"
                className="select"
                value={settings.liveTranslate.presetVoice}
                onChange={(e) =>
                  updateSettings((p) => ({
                    ...p,
                    liveTranslate: { ...p.liveTranslate, presetVoice: e.target.value },
                  }))
                }
              >
                {GEMINI_LIVE_TRANSLATE_VOICES.map((v) => (
                  <option key={v.id} value={v.id}>
                    {isZh ? v.labelZh : v.labelEn}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="live-custom-voice">
                {t.liveCustomVoiceLabel}
              </label>
              <input
                id="live-custom-voice"
                type="text"
                className="input mono"
                value={settings.liveTranslate.customVoice}
                placeholder={t.liveCustomVoicePlaceholder}
                onChange={(e) =>
                  updateSettings((p) => ({
                    ...p,
                    liveTranslate: { ...p.liveTranslate, customVoice: e.target.value },
                  }))
                }
              />
            </div>
          </div>
        )}

        <div className="field">
          <label className="field-label" htmlFor="live-sys-prompt">
            {t.liveSysPromptLabel}
          </label>
          <input
            id="live-sys-prompt"
            type="text"
            className="input"
            value={settings.liveTranslate.systemInstruction}
            placeholder={t.liveSysPromptPlaceholder}
            onChange={(e) =>
              updateSettings((p) => ({
                ...p,
                liveTranslate: { ...p.liveTranslate, systemInstruction: e.target.value },
              }))
            }
          />
        </div>

        <label className="toggle-row">
          <div>
            <div className="field-label">{t.liveAutoPauseLabel}</div>
            <p className="field-hint">{t.liveAutoPauseHint}</p>
          </div>
          <input
            type="checkbox"
            checked={settings.liveTranslate.autoPauseOnSilence}
            onChange={(e) =>
              updateSettings((p) => ({
                ...p,
                liveTranslate: { ...p.liveTranslate, autoPauseOnSilence: e.target.checked },
              }))
            }
          />
        </label>

        <label className="toggle-row">
          <div>
            <div className="field-label">{t.liveEchoTargetLabel}</div>
            <p className="field-hint">{t.liveEchoTargetHint}</p>
          </div>
          <input
            type="checkbox"
            checked={settings.liveTranslate.echoTargetLanguage}
            onChange={(e) =>
              updateSettings((p) => ({
                ...p,
                liveTranslate: { ...p.liveTranslate, echoTargetLanguage: e.target.checked },
              }))
            }
          />
        </label>

        <div className="notice-box">{t.liveCostNote}</div>
      </div>

      <div className="test-box">
        <div className="test-box-head">
          <span className="field-label">{t.liveTestTitle}</span>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={liveTest.status === 'loading'}
            onClick={handleTest}
          >
            {liveTest.status === 'loading' ? t.testing : t.liveTestBtn}
          </button>
        </div>
        {liveTest.status === 'ok' && (
          <div className="test-result ok">
            <div className="test-result-meta">
              <span>
                {t.liveTestOk} · <span className="mono">{liveTest.model}</span>
              </span>
              {typeof liveTest.latencyMs === 'number' && (
                <span className="tabular">
                  {t.latencyLabel} {liveTest.latencyMs}ms
                </span>
              )}
            </div>
          </div>
        )}
        {liveTest.status === 'err' && (
          <div className="test-result err">
            <div className="test-result-meta">{t.testFailed}</div>
            <div className="mono">{liveTest.error}</div>
          </div>
        )}
      </div>
    </section>
  );
}
