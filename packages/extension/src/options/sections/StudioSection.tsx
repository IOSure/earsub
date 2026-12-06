import React, { useState } from 'react';
import { LOCAL_MLX_CLONE_MODELS, type VoiceCloneProvider } from '@earsub/core';
import { sendBackgroundMessage, type CheckVoiceCloneResponse } from '../../shared/messages.js';
import { CUSTOM_MODEL_SENTINEL, type SectionCommonProps } from './shared.js';

export function StudioSection({ settings, updateSettings, isZh, t }: SectionCommonProps) {
  const [cloneTest, setCloneTest] = useState<{
    status: 'idle' | 'loading' | 'ok' | 'err';
    message?: string;
  }>({ status: 'idle' });

  const handleCheckVoiceClone = async () => {
    setCloneTest({ status: 'loading' });
    const res = await sendBackgroundMessage<CheckVoiceCloneResponse>({
      type: 'CHECK_VOICE_CLONE',
      settingsOverride: settings,
    });
    if (!res.ok) {
      setCloneTest({ status: 'err', message: res.error });
      return;
    }
    setCloneTest({
      status: 'ok',
      message: isZh
        ? `槽位 ${res.speakerId} 连接成功！当前状态：${res.statusLabel}（code=${res.status}）`
        : `Slot ${res.speakerId} connected! Status: ${res.statusLabel} (code=${res.status})`,
    });
  };

  const studioEnabled = Boolean(settings.studio.enabled);

  return (
    <section className="card">
      <div className="card-header">
        <div className="field-label-row">
          <h2 className="card-title">{t.sectionStudio}</h2>
          {studioEnabled && (
            <a
              className="btn btn-secondary btn-sm"
              href={settings.studio.studioUrl || 'http://127.0.0.1:3456'}
              target="_blank"
              rel="noreferrer"
              style={{ textDecoration: 'none' }}
            >
              {t.openStudioBtn}
            </a>
          )}
        </div>
        <p className="card-desc">{t.sectionStudioDesc}</p>
      </div>

      <div className="field-stack">
        <label className="toggle-row">
          <div>
            <div className="field-label">{t.studioEnableLabel}</div>
            <p className="field-hint">{t.studioEnableHint}</p>
          </div>
          <input
            type="checkbox"
            checked={studioEnabled}
            onChange={(e) =>
              updateSettings((p) => ({
                ...p,
                studio: { ...p.studio, enabled: e.target.checked },
              }))
            }
          />
        </label>

        {studioEnabled && (
          <>
            <div className="segment-grid cols-3" style={{ marginBottom: 0 }}>
              <button
                type="button"
                className={`segment-btn ${settings.asr.mode === 'local-whisper' ? 'active' : ''}`}
                onClick={() =>
                  updateSettings((p) => ({ ...p, asr: { ...p.asr, mode: 'local-whisper' } }))
                }
              >
                <span className="segment-btn-title">{t.asrModeLocal}</span>
                <span className="segment-btn-hint">{t.asrModeLocalHint}</span>
              </button>
              <button
                type="button"
                className={`segment-btn ${settings.asr.mode === 'openai' ? 'active' : ''}`}
                onClick={() => updateSettings((p) => ({ ...p, asr: { ...p.asr, mode: 'openai' } }))}
              >
                <span className="segment-btn-title">{t.asrModeOpenai}</span>
                <span className="segment-btn-hint">{t.asrModeOpenaiHint}</span>
              </button>
              <button
                type="button"
                className={`segment-btn ${settings.asr.mode === 'volcengine' ? 'active' : ''}`}
                onClick={() =>
                  updateSettings((p) => ({ ...p, asr: { ...p.asr, mode: 'volcengine' } }))
                }
              >
                <span className="segment-btn-title">{t.asrModeVolc}</span>
                <span className="segment-btn-hint">{t.asrModeVolcHint}</span>
              </button>
            </div>

            {settings.asr.mode === 'local-whisper' && (
              <div className="field">
                <label className="field-label" htmlFor="asr-local-model">
                  {t.asrLocalModel}
                </label>
                <select
                  id="asr-local-model"
                  className="select mono"
                  value={settings.asr.localWhisper.model}
                  onChange={(e) =>
                    updateSettings((p) => ({
                      ...p,
                      asr: {
                        ...p.asr,
                        localWhisper: { ...p.asr.localWhisper, model: e.target.value },
                      },
                    }))
                  }
                >
                  <option value="mlx-community/whisper-large-v3-turbo">
                    mlx-community/whisper-large-v3-turbo (推荐 · 速度精度最佳平衡)
                  </option>
                  <option value="mlx-community/whisper-large-v3-mlx">
                    mlx-community/whisper-large-v3-mlx (最高精度)
                  </option>
                  <option value="mlx-community/whisper-medium-mlx">
                    mlx-community/whisper-medium-mlx (更轻量)
                  </option>
                </select>
                <p className="field-hint">{t.asrLocalHint}</p>
              </div>
            )}

            {settings.asr.mode === 'openai' && (
              <div className="field-grid-2">
                <div className="field">
                  <label className="field-label" htmlFor="asr-oai-model">
                    {t.asrOpenaiModel}
                  </label>
                  <select
                    id="asr-oai-model"
                    className="select mono"
                    value={settings.asr.openai.model}
                    onChange={(e) =>
                      updateSettings((p) => ({
                        ...p,
                        asr: { ...p.asr, openai: { ...p.asr.openai, model: e.target.value } },
                      }))
                    }
                  >
                    <option value="whisper-1">whisper-1 (精准句级时间戳 · 推荐)</option>
                    <option value="gpt-transcribe">gpt-transcribe (新版默认)</option>
                    <option value="gpt-4o-mini-transcribe">gpt-4o-mini-transcribe (更低价)</option>
                  </select>
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="asr-oai-key">
                    {t.apiKey}
                  </label>
                  <input
                    id="asr-oai-key"
                    type="password"
                    className="input mono"
                    value={settings.asr.openai.apiKey}
                    placeholder={t.asrOpenaiKeyHint}
                    onChange={(e) =>
                      updateSettings((p) => ({
                        ...p,
                        asr: { ...p.asr, openai: { ...p.asr.openai, apiKey: e.target.value } },
                      }))
                    }
                  />
                </div>
              </div>
            )}

            {settings.asr.mode === 'volcengine' && (
              <div className="field-grid-2">
                <div className="field">
                  <label className="field-label" htmlFor="asr-volc-res">
                    {t.volcResourceId}
                  </label>
                  <input
                    id="asr-volc-res"
                    type="text"
                    className="input mono"
                    value={settings.asr.volcengine.resourceId}
                    onChange={(e) =>
                      updateSettings((p) => ({
                        ...p,
                        asr: {
                          ...p.asr,
                          volcengine: { ...p.asr.volcengine, resourceId: e.target.value },
                        },
                      }))
                    }
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="asr-volc-key">
                    {t.volcApiKey} / Access Key
                  </label>
                  <input
                    id="asr-volc-key"
                    type="password"
                    className="input mono"
                    value={settings.asr.volcengine.apiKey}
                    placeholder={t.asrVolcKeyHint}
                    onChange={(e) =>
                      updateSettings((p) => ({
                        ...p,
                        asr: {
                          ...p.asr,
                          volcengine: { ...p.asr.volcengine, apiKey: e.target.value },
                        },
                      }))
                    }
                  />
                </div>
              </div>
            )}

            <div className="field">
              <span className="field-label">{t.studioSyncTargets}</span>
              <label
                className="toggle-row"
                style={{
                  marginBottom: 8,
                  background: 'var(--accent-soft)',
                  borderColor: 'var(--accent-border)',
                }}
              >
                <div>
                  <div className="field-label" style={{ fontWeight: 600 }}>
                    {t.studioUseColabCloud}
                  </div>
                  <p className="field-hint">{t.studioUseColabCloudHint}</p>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(settings.studio.useColabCloud)}
                  onChange={(e) =>
                    updateSettings((p) => ({
                      ...p,
                      studio: { ...p.studio, useColabCloud: e.target.checked },
                    }))
                  }
                />
              </label>
              <div className="field-grid-2">
                <label className="toggle-row">
                  <span className="field-label" style={{ fontWeight: 500 }}>
                    {t.studioSyncIcloud}
                  </span>
                  <input
                    type="checkbox"
                    checked={settings.studio.syncIcloud}
                    onChange={(e) =>
                      updateSettings((p) => ({
                        ...p,
                        studio: { ...p.studio, syncIcloud: e.target.checked },
                      }))
                    }
                  />
                </label>
                <label className="toggle-row">
                  <span className="field-label" style={{ fontWeight: 500 }}>
                    {t.studioSyncGdrive}
                  </span>
                  <input
                    type="checkbox"
                    checked={settings.studio.syncGdrive}
                    onChange={(e) =>
                      updateSettings((p) => ({
                        ...p,
                        studio: { ...p.studio, syncGdrive: e.target.checked },
                      }))
                    }
                  />
                </label>
                <label className="toggle-row">
                  <span className="field-label" style={{ fontWeight: 500 }}>
                    {t.studioOutputMp4}
                  </span>
                  <input
                    type="checkbox"
                    checked={settings.studio.outputMp4}
                    onChange={(e) =>
                      updateSettings((p) => ({
                        ...p,
                        studio: { ...p.studio, outputMp4: e.target.checked },
                      }))
                    }
                  />
                </label>
                <label className="toggle-row">
                  <span className="field-label" style={{ fontWeight: 500 }}>
                    {t.studioOutputMp3}
                  </span>
                  <input
                    type="checkbox"
                    checked={settings.studio.outputMp3}
                    onChange={(e) =>
                      updateSettings((p) => ({
                        ...p,
                        studio: { ...p.studio, outputMp3: e.target.checked },
                      }))
                    }
                  />
                </label>
              </div>
              <label className="toggle-row" style={{ marginTop: 8 }}>
                <div>
                  <div className="field-label" style={{ fontWeight: 500 }}>
                    {t.studioBurnSubtitles}
                  </div>
                  <p className="field-hint">{t.studioBurnSubtitlesHint}</p>
                </div>
                <input
                  type="checkbox"
                  checked={settings.studio.burnSubtitles}
                  onChange={(e) =>
                    updateSettings((p) => ({
                      ...p,
                      studio: { ...p.studio, burnSubtitles: e.target.checked },
                    }))
                  }
                />
              </label>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="studio-url">
                {t.studioUrlLabel}
              </label>
              <input
                id="studio-url"
                type="text"
                className="input mono"
                value={settings.studio.studioUrl}
                onChange={(e) =>
                  updateSettings((p) => ({
                    ...p,
                    studio: { ...p.studio, studioUrl: e.target.value },
                  }))
                }
              />
            </div>

            <div
              className="test-box"
              style={{ borderStyle: 'solid', borderColor: 'var(--border-hairline)', marginTop: 4 }}
            >
              <div className="test-box-head">
                <span className="field-label">{t.cloneSectionTitle}</span>
                {settings.voiceClone.provider === 'volcengine' && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={cloneTest.status === 'loading'}
                    onClick={handleCheckVoiceClone}
                  >
                    {cloneTest.status === 'loading' ? t.cloneChecking : t.cloneCheckBtn}
                  </button>
                )}
              </div>

              <label className="toggle-row">
                <div>
                  <div className="field-label">{t.cloneEnableLabel}</div>
                  <p className="field-hint">{t.cloneEnableHint}</p>
                </div>
                <input
                  type="checkbox"
                  checked={settings.voiceClone.enabled}
                  onChange={(e) =>
                    updateSettings((p) => ({
                      ...p,
                      voiceClone: { ...p.voiceClone, enabled: e.target.checked },
                      studio: { ...p.studio, cloneOriginalVoice: e.target.checked },
                    }))
                  }
                />
              </label>

              <div className="field">
                <span className="field-label">{t.cloneProviderLabel}</span>
                <div className="segment-grid cols-2">
                  <button
                    type="button"
                    className={`segment-btn ${settings.voiceClone.provider !== 'volcengine' ? 'active' : ''}`}
                    onClick={() =>
                      updateSettings((p) => ({
                        ...p,
                        voiceClone: { ...p.voiceClone, provider: 'local-mlx' as VoiceCloneProvider },
                      }))
                    }
                  >
                    <span className="segment-btn-title">{t.cloneProviderLocal}</span>
                    <span className="segment-btn-hint">{t.cloneProviderLocalHint}</span>
                  </button>
                  <button
                    type="button"
                    className={`segment-btn ${settings.voiceClone.provider === 'volcengine' ? 'active' : ''}`}
                    onClick={() =>
                      updateSettings((p) => ({
                        ...p,
                        voiceClone: { ...p.voiceClone, provider: 'volcengine' as VoiceCloneProvider },
                      }))
                    }
                  >
                    <span className="segment-btn-title">{t.cloneProviderVolc}</span>
                    <span className="segment-btn-hint">{t.cloneProviderVolcHint}</span>
                  </button>
                </div>
              </div>

              {settings.voiceClone.provider !== 'volcengine' ? (
                <>
                  <div className="field-grid-2">
                    <div className="field">
                      <label className="field-label" htmlFor="clone-local-model">
                        {t.cloneLocalModelLabel}
                      </label>
                      <select
                        id="clone-local-model"
                        className="select"
                        value={
                          LOCAL_MLX_CLONE_MODELS.some((m) => m.id === settings.voiceClone.localModel)
                            ? settings.voiceClone.localModel
                            : CUSTOM_MODEL_SENTINEL
                        }
                        onChange={(e) => {
                          if (e.target.value !== CUSTOM_MODEL_SENTINEL) {
                            updateSettings((p) => ({
                              ...p,
                              voiceClone: { ...p.voiceClone, localModel: e.target.value },
                            }));
                          }
                        }}
                      >
                        {LOCAL_MLX_CLONE_MODELS.map((m) => (
                          <option key={m.id} value={m.id}>
                            {isZh ? m.labelZh : m.labelEn}
                          </option>
                        ))}
                        <option value={CUSTOM_MODEL_SENTINEL}>{t.customModelOption}</option>
                      </select>
                    </div>

                    <div className="field">
                      <label className="field-label" htmlFor="clone-local-custom">
                        {t.cloneLocalCustomModel}
                      </label>
                      <input
                        id="clone-local-custom"
                        type="text"
                        className="input mono"
                        value={settings.voiceClone.localModel}
                        placeholder="mlx-community/Qwen3-TTS-12Hz-1.7B-Base-8bit"
                        onChange={(e) =>
                          updateSettings((p) => ({
                            ...p,
                            voiceClone: { ...p.voiceClone, localModel: e.target.value },
                          }))
                        }
                      />
                    </div>
                  </div>
                  <p className="field-hint">{t.cloneLocalHint}</p>

                  <details className="guide-details">
                    <summary>{t.cloneLocalGuideToggle}</summary>
                    <p>{t.cloneLocalGuide1}</p>
                    <p>{t.cloneLocalGuide2}</p>
                    <p>{t.cloneLocalGuide3}</p>
                  </details>
                </>
              ) : (
                <>
                  <div className="field-grid-2">
                    <div className="field">
                      <label className="field-label" htmlFor="clone-gen">
                        {t.cloneGenLabel}
                      </label>
                      <select
                        id="clone-gen"
                        className="select"
                        value={settings.voiceClone.generation}
                        onChange={(e) =>
                          updateSettings((p) => ({
                            ...p,
                            voiceClone: {
                              ...p.voiceClone,
                              generation: e.target.value as 'icl-2.0' | 'icl-1.0',
                            },
                          }))
                        }
                      >
                        <option value="icl-2.0">{t.cloneGen20}</option>
                        <option value="icl-1.0">{t.cloneGen10}</option>
                      </select>
                    </div>

                    <div className="field">
                      <label className="field-label" htmlFor="clone-speaker-id">
                        {t.cloneSpeakerIdLabel}
                      </label>
                      <input
                        id="clone-speaker-id"
                        type="text"
                        className="input mono"
                        value={settings.voiceClone.speakerId}
                        placeholder={t.cloneSpeakerIdPlaceholder}
                        onChange={(e) =>
                          updateSettings((p) => ({
                            ...p,
                            voiceClone: { ...p.voiceClone, speakerId: e.target.value },
                          }))
                        }
                      />
                    </div>
                  </div>

                  {cloneTest.status === 'ok' && (
                    <div className="test-result ok">{cloneTest.message}</div>
                  )}
                  {cloneTest.status === 'err' && (
                    <div className="test-result err mono">{cloneTest.message}</div>
                  )}

                  <details className="guide-details">
                    <summary>{t.cloneGuideToggle}</summary>
                    <p>{t.cloneGuide1}</p>
                    <p>{t.cloneGuide2}</p>
                    <p>{t.cloneGuide3}</p>
                  </details>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
