import React from 'react';
import { TARGET_LANGUAGES, type TargetLanguage, type UiLanguage } from '@earsub/core';
import type { SectionCommonProps } from './shared.js';

interface Props extends SectionCommonProps {
  onTargetLanguageChange: (nextLang: TargetLanguage) => void;
}

export function PlaybackSection({
  settings,
  updateSettings,
  isZh,
  t,
  onTargetLanguageChange,
}: Props) {
  return (
    <section className="card">
      <div className="card-header">
        <h2 className="card-title">{t.sectionPlayback}</h2>
        <p className="card-desc">{t.sectionPlaybackDesc}</p>
      </div>

      <div className="field-stack">
        <label className="toggle-row">
          <div>
            <div className="field-label">{t.showLiveCaption}</div>
            <p className="field-hint">{t.showLiveCaptionHint}</p>
          </div>
          <input
            type="checkbox"
            checked={settings.playback.showLiveCaption}
            onChange={(e) =>
              updateSettings((p) => ({
                ...p,
                playback: { ...p.playback, showLiveCaption: e.target.checked },
              }))
            }
          />
        </label>

        <div className="field-grid-2">
          <div className="field">
            <label className="field-label" htmlFor="target-language">
              {t.targetLanguage}
            </label>
            <select
              id="target-language"
              className="select"
              value={settings.targetLanguage}
              onChange={(e) => onTargetLanguageChange(e.target.value as TargetLanguage)}
            >
              {TARGET_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {isZh ? lang.labelZh : lang.labelEn}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="ui-language">
              {t.uiLanguage}
            </label>
            <select
              id="ui-language"
              className="select"
              value={settings.uiLanguage}
              onChange={(e) =>
                updateSettings((p) => ({ ...p, uiLanguage: e.target.value as UiLanguage }))
              }
            >
              <option value="auto">{t.uiLangAuto}</option>
              <option value="zh-CN">简体中文</option>
              <option value="en">English</option>
            </select>
          </div>
        </div>

        <div className="field">
          <div className="field-label-row">
            <label className="field-label" htmlFor="orig-volume">
              {t.originalVolume}
            </label>
            <div className="chip-row">
              <button
                type="button"
                className={`chip ${settings.playback.originalVolume === 0 ? 'active' : ''}`}
                onClick={() =>
                  updateSettings((p) => ({
                    ...p,
                    playback: { ...p.playback, originalVolume: 0 },
                  }))
                }
              >
                {t.muteChip}
              </button>
              <button
                type="button"
                className={`chip ${Math.round(settings.playback.originalVolume * 100) === 12 ? 'active' : ''}`}
                onClick={() =>
                  updateSettings((p) => ({
                    ...p,
                    playback: { ...p.playback, originalVolume: 0.12 },
                  }))
                }
              >
                {t.ambientChip}
              </button>
            </div>
          </div>
          <div className="slider-row">
            <input
              id="orig-volume"
              type="range"
              min={0}
              max={100}
              step={1}
              value={Math.round(settings.playback.originalVolume * 100)}
              onChange={(e) =>
                updateSettings((p) => ({
                  ...p,
                  playback: { ...p.playback, originalVolume: Number(e.target.value) / 100 },
                }))
              }
            />
            <span className="slider-value tabular">
              {Math.round(settings.playback.originalVolume * 100)}%
            </span>
          </div>
          <p className="field-hint">{t.originalVolumeHint}</p>
        </div>

        <div className="field-grid-2">
          <div className="field">
            <label className="field-label" htmlFor="base-speed">
              {t.baseSpeed}
            </label>
            <div className="slider-row">
              <input
                id="base-speed"
                type="range"
                min={0.8}
                max={1.5}
                step={0.05}
                value={settings.playback.basePlaybackRate}
                onChange={(e) =>
                  updateSettings((p) => ({
                    ...p,
                    playback: { ...p.playback, basePlaybackRate: Number(e.target.value) },
                  }))
                }
              />
              <span className="slider-value tabular">
                {settings.playback.basePlaybackRate.toFixed(2)}x
              </span>
            </div>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="max-adaptive-speed">
              {t.maxAdaptiveSpeed}
            </label>
            <div className="slider-row">
              <input
                id="max-adaptive-speed"
                type="range"
                min={1.15}
                max={1.75}
                step={0.05}
                value={settings.playback.maxAdaptiveSpeed}
                onChange={(e) =>
                  updateSettings((p) => ({
                    ...p,
                    playback: { ...p.playback, maxAdaptiveSpeed: Number(e.target.value) },
                  }))
                }
              />
              <span className="slider-value tabular">
                {settings.playback.maxAdaptiveSpeed.toFixed(2)}x
              </span>
            </div>
            <p className="field-hint">{t.maxAdaptiveSpeedHint}</p>
          </div>
        </div>
      </div>
    </section>
  );
}
