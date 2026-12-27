import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  base64ToBytes,
  EDGE_TTS_VOICES,
  GEMINI_TTS_MODELS,
  GEMINI_TTS_VOICES,
  OPENAI_TTS_MODELS,
  OPENAI_TTS_PRESETS,
  VOLCENGINE_RESOURCE_IDS,
  VOLCENGINE_VOICES,
} from '@earsub/core';
import { sendBackgroundMessage, type SynthesizeSegmentResponse } from '../../shared/messages.js';
import {
  listWebSpeechVoices,
  speakWithWebSpeech,
  stopWebSpeech,
  type BrowserVoiceItem,
} from '../../shared/webSpeech.js';
import {
  CUSTOM_MODEL_SENTINEL,
  ensureOriginPermissionIfNeeded,
  type SectionCommonProps,
} from './shared.js';

interface Props extends SectionCommonProps {
  previewText: string;
  onPreviewTextChange: (value: string) => void;
}

interface VoiceTestState {
  status: 'idle' | 'loading' | 'playing' | 'ok' | 'warn' | 'err';
  message?: string;
  detail?: string;
  latencyMs?: number;
}

export function TtsSection({
  settings,
  updateSettings,
  isZh,
  t,
  previewText,
  onPreviewTextChange,
}: Props) {
  const [useCustomOpenaiTtsModel, setUseCustomOpenaiTtsModel] = useState(false);
  const [useCustomGeminiTtsModel, setUseCustomGeminiTtsModel] = useState(false);
  const [showVolcKey, setShowVolcKey] = useState(false);
  const [showOpenaiTtsKey, setShowOpenaiTtsKey] = useState(false);
  const [showGeminiTtsKey, setShowGeminiTtsKey] = useState(false);
  const [voiceTest, setVoiceTest] = useState<VoiceTestState>({ status: 'idle' });
  const [browserVoices, setBrowserVoices] = useState<BrowserVoiceItem[]>([]);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  const stopAudioPlayback = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = '';
      audioRef.current = null;
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    stopWebSpeech();
  };

  useEffect(() => {
    listWebSpeechVoices().then(setBrowserVoices);
    return () => stopAudioPlayback();
  }, []);

  const activeOpenAiTtsPreset =
    OPENAI_TTS_PRESETS.find((p) => p.id === settings.openaiTts.presetId) ?? OPENAI_TTS_PRESETS[0];

  const filteredEdgeVoices = useMemo(() => {
    const matched = EDGE_TTS_VOICES.filter((v) => v.language === settings.targetLanguage);
    return matched.length > 0 ? matched : EDGE_TTS_VOICES;
  }, [settings.targetLanguage]);

  const filteredVolcVoices = useMemo(
    () =>
      VOLCENGINE_VOICES.filter((v) =>
        settings.volcengine.apiVersion === 'v1' ? v.group === 'v1' : v.group !== 'v1',
      ),
    [settings.volcengine.apiVersion],
  );

  const handleVolcVersionChange = (apiVersion: 'v3' | 'v1') => {
    const matchingVoices = VOLCENGINE_VOICES.filter((v) =>
      apiVersion === 'v1' ? v.group === 'v1' : v.group !== 'v1',
    );
    updateSettings((prev) => {
      const stillValid = matchingVoices.some((v) => v.id === prev.volcengine.voiceType);
      const nextVoice = stillValid
        ? prev.volcengine.voiceType
        : matchingVoices[0]?.id ?? prev.volcengine.voiceType;
      const voiceObj = matchingVoices.find((v) => v.id === nextVoice);
      return {
        ...prev,
        volcengine: {
          ...prev.volcengine,
          apiVersion,
          voiceType: nextVoice,
          resourceId: voiceObj?.recommendedResourceId ?? prev.volcengine.resourceId,
          cluster: voiceObj?.recommendedCluster ?? prev.volcengine.cluster,
        },
      };
    });
  };

  const handleVolcVoiceChange = (voiceId: string) => {
    const voiceObj = VOLCENGINE_VOICES.find((v) => v.id === voiceId);
    updateSettings((prev) => ({
      ...prev,
      volcengine: {
        ...prev.volcengine,
        voiceType: voiceId,
        v3AuthMode: voiceObj?.group === 'v3-3.0' ? 'api-key' : prev.volcengine.v3AuthMode,
        resourceId: voiceObj?.recommendedResourceId ?? prev.volcengine.resourceId,
        cluster: voiceObj?.recommendedCluster ?? prev.volcengine.cluster,
      },
    }));
  };

  const handleVolcResourceChange = (resourceId: string) => {
    updateSettings((prev) => {
      const currentVoiceObj = VOLCENGINE_VOICES.find((v) => v.id === prev.volcengine.voiceType);
      let nextVoiceType = prev.volcengine.voiceType;
      if (resourceId === 'doubao-seed-tts-3.0' && currentVoiceObj?.group !== 'v3-3.0') {
        nextVoiceType =
          VOLCENGINE_VOICES.find((v) => v.group === 'v3-3.0')?.id ?? prev.volcengine.voiceType;
      } else if (resourceId === 'seed-tts-2.0' && currentVoiceObj?.group !== 'v3-2.0') {
        nextVoiceType =
          VOLCENGINE_VOICES.find((v) => v.group === 'v3-2.0')?.id ?? prev.volcengine.voiceType;
      } else if (
        (resourceId === 'seed-tts-1.0' || resourceId === 'volc.service_type.10029') &&
        currentVoiceObj?.group !== 'v3-1.0'
      ) {
        nextVoiceType =
          VOLCENGINE_VOICES.find((v) => v.group === 'v3-1.0')?.id ?? prev.volcengine.voiceType;
      }
      return {
        ...prev,
        volcengine: {
          ...prev.volcengine,
          resourceId,
          v3AuthMode: resourceId === 'doubao-seed-tts-3.0' ? 'api-key' : prev.volcengine.v3AuthMode,
          voiceType: nextVoiceType,
        },
      };
    });
  };

  const handleOpenAiTtsPreset = (presetId: string) => {
    const preset = OPENAI_TTS_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    updateSettings((prev) => ({
      ...prev,
      openaiTts: {
        ...prev.openaiTts,
        presetId,
        baseUrl: preset.baseUrl || prev.openaiTts.baseUrl,
        model: preset.defaultModel || prev.openaiTts.model,
        voice: preset.defaultVoice || prev.openaiTts.voice,
      },
    }));
  };

  const handlePreviewVoice = async () => {
    const text = previewText.trim();
    if (!text) return;

    if (settings.ttsMode === 'openai' && settings.openaiTts.baseUrl) {
      await ensureOriginPermissionIfNeeded(settings.openaiTts.baseUrl);
    }

    stopAudioPlayback();
    setVoiceTest({ status: 'loading' });

    const res = await sendBackgroundMessage<SynthesizeSegmentResponse>({
      type: 'SYNTHESIZE_SEGMENT',
      text,
      settingsOverride: settings,
    });

    if (!res.ok) {
      setVoiceTest({ status: 'err', message: t.testFailed, detail: res.error });
      return;
    }

    if (res.fallbackToWebSpeech) {
      const isDegraded = Boolean(res.edgeError);
      setVoiceTest({
        status: isDegraded ? 'warn' : 'playing',
        message: isDegraded ? t.previewFallbackWebSpeech : t.previewViaWebSpeech,
        detail: res.edgeError,
      });
      try {
        await speakWithWebSpeech({
          text,
          targetLanguage: settings.targetLanguage,
          voiceName: settings.freeTts.webSpeechVoice || undefined,
          rate: settings.playback.basePlaybackRate,
          volume: settings.playback.dubVolume,
        });
        setVoiceTest((prev) => ({ ...prev, status: isDegraded ? 'warn' : 'ok' }));
      } catch (err) {
        setVoiceTest({
          status: 'err',
          message: t.testFailed,
          detail: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    if (!res.audioBase64) {
      setVoiceTest({ status: 'err', message: t.testFailed, detail: 'Empty audio response.' });
      return;
    }

    const bytes = base64ToBytes(res.audioBase64);
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: res.mimeType || 'audio/mpeg' });
    const url = URL.createObjectURL(blob);
    objectUrlRef.current = url;

    const audio = new Audio(url);
    audio.playbackRate = settings.playback.basePlaybackRate;
    audio.volume = settings.playback.dubVolume;
    audioRef.current = audio;

    const providerMsg =
      res.provider === 'volcengine'
        ? t.previewViaVolc
        : res.provider === 'openai'
          ? t.previewViaOpenai
          : res.provider === 'gemini'
            ? t.previewViaGemini
            : `${t.previewViaEdge} · ${settings.freeTts.edgeVoice}`;

    setVoiceTest({ status: 'playing', message: providerMsg, latencyMs: res.latencyMs });

    audio.onended = () => {
      setVoiceTest({ status: 'ok', message: providerMsg, latencyMs: res.latencyMs });
      stopAudioPlayback();
    };
    audio.onerror = () => {
      setVoiceTest({
        status: 'err',
        message: t.testFailed,
        detail: 'Browser failed to decode returned audio.',
      });
      stopAudioPlayback();
    };
    audio.play().catch((err) => {
      setVoiceTest({
        status: 'err',
        message: t.testFailed,
        detail: err instanceof Error ? err.message : String(err),
      });
    });
  };

  const handleStopPreview = () => {
    stopAudioPlayback();
    setVoiceTest((prev) => (prev.status === 'playing' ? { ...prev, status: 'ok' } : prev));
  };

  return (
    <section className="card">
      <div className="card-header">
        <h2 className="card-title">{t.sectionTts}</h2>
        <p className="card-desc">{t.sectionTtsDesc}</p>
      </div>

      <div className="segment-grid cols-2">
        <button
          type="button"
          className={`segment-btn ${settings.ttsMode === 'free' ? 'active' : ''}`}
          onClick={() => updateSettings((p) => ({ ...p, ttsMode: 'free' }))}
        >
          <span className="segment-btn-title">{t.ttsModeFree}</span>
          <span className="segment-btn-hint">{t.ttsModeFreeHint}</span>
        </button>
        <button
          type="button"
          className={`segment-btn ${settings.ttsMode === 'volcengine' ? 'active' : ''}`}
          onClick={() => updateSettings((p) => ({ ...p, ttsMode: 'volcengine' }))}
        >
          <span className="segment-btn-title">{t.ttsModeVolc}</span>
          <span className="segment-btn-hint">{t.ttsModeVolcHint}</span>
        </button>
        <button
          type="button"
          className={`segment-btn ${settings.ttsMode === 'openai' ? 'active' : ''}`}
          onClick={() => updateSettings((p) => ({ ...p, ttsMode: 'openai' }))}
        >
          <span className="segment-btn-title">{t.ttsModeOpenai}</span>
          <span className="segment-btn-hint">{t.ttsModeOpenaiHint}</span>
        </button>
        <button
          type="button"
          className={`segment-btn ${settings.ttsMode === 'gemini' ? 'active' : ''}`}
          onClick={() => updateSettings((p) => ({ ...p, ttsMode: 'gemini' }))}
        >
          <span className="segment-btn-title">{t.ttsModeGemini}</span>
          <span className="segment-btn-hint">{t.ttsModeGeminiHint}</span>
        </button>
      </div>

      {settings.ttsMode === 'free' && (
        <div className="field-stack">
          <label className="toggle-row">
            <div>
              <div className="field-label">{t.preferEdgeLabel}</div>
              <p className="field-hint">{t.preferEdgeHint}</p>
            </div>
            <input
              type="checkbox"
              checked={settings.freeTts.preferEdge}
              onChange={(e) =>
                updateSettings((p) => ({
                  ...p,
                  freeTts: { ...p.freeTts, preferEdge: e.target.checked },
                }))
              }
            />
          </label>

          <div className="field-grid-2">
            <div className="field">
              <label className="field-label" htmlFor="edge-voice">
                {t.edgeVoiceLabel}
              </label>
              <select
                id="edge-voice"
                className="select"
                disabled={!settings.freeTts.preferEdge}
                value={settings.freeTts.edgeVoice}
                onChange={(e) =>
                  updateSettings((p) => ({
                    ...p,
                    freeTts: { ...p.freeTts, edgeVoice: e.target.value },
                  }))
                }
              >
                {filteredEdgeVoices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {isZh ? v.labelZh : v.labelEn}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="webspeech-voice">
                {t.webSpeechVoiceLabel}
              </label>
              <select
                id="webspeech-voice"
                className="select"
                value={settings.freeTts.webSpeechVoice}
                onChange={(e) =>
                  updateSettings((p) => ({
                    ...p,
                    freeTts: { ...p.freeTts, webSpeechVoice: e.target.value },
                  }))
                }
              >
                <option value="">{t.webSpeechAuto}</option>
                {browserVoices.map((v) => (
                  <option key={`${v.name}-${v.lang}`} value={v.name}>
                    {v.name} ({v.lang})
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      )}

      {settings.ttsMode === 'volcengine' && (
        <div className="field-stack">
          {!settings.targetLanguage.startsWith('zh') && (
            <div className="test-result warn">
              {isZh
                ? '提示：豆包语音主打中文及中英混合；如果你要配英语、日语、西班牙语、法语、德语等其他全球语言，更推荐切换到上方的「Google Gemini 语音」、「ChatGPT TTS」或「免费 Edge 神经语音」。'
                : 'Tip: Volcengine Doubao is optimized for Chinese & ZH⇄EN. For English, Japanese, Spanish, French, German, and other global languages, Google Gemini TTS, ChatGPT TTS, or Free Edge Neural Voices are recommended.'}
            </div>
          )}
          <div className="field">
            <div className="field-label-row">
              <span className="field-label">{t.volcApiVersion}</span>
              <a
                className="link-subtle"
                href="https://docs.volcengine.com/docs/doubao-voice/voice-list-3-0-1"
                target="_blank"
                rel="noreferrer"
              >
                {t.volcDocsLink}
              </a>
            </div>
            <div className="chip-row">
              <button
                type="button"
                className={`chip ${settings.volcengine.apiVersion === 'v3' ? 'active' : ''}`}
                onClick={() => handleVolcVersionChange('v3')}
              >
                {t.volcV3Label}
              </button>
              <button
                type="button"
                className={`chip ${settings.volcengine.apiVersion === 'v1' ? 'active' : ''}`}
                onClick={() => handleVolcVersionChange('v1')}
              >
                {t.volcV1Label}
              </button>
            </div>
          </div>

          {settings.volcengine.apiVersion === 'v3' && (
            <>
              <div className="field">
                <span className="field-label">{t.volcV3AuthMode}</span>
                <div className="chip-row">
                  <button
                    type="button"
                    className={`chip ${settings.volcengine.v3AuthMode === 'app-access' ? 'active' : ''}`}
                    onClick={() =>
                      updateSettings((p) => ({
                        ...p,
                        volcengine: { ...p.volcengine, v3AuthMode: 'app-access' },
                      }))
                    }
                  >
                    {t.volcAuthAppAccess}
                  </button>
                  <button
                    type="button"
                    className={`chip ${settings.volcengine.v3AuthMode === 'api-key' ? 'active' : ''}`}
                    onClick={() =>
                      updateSettings((p) => ({
                        ...p,
                        volcengine: { ...p.volcengine, v3AuthMode: 'api-key' },
                      }))
                    }
                  >
                    {t.volcAuthApiKey}
                  </button>
                </div>
              </div>

              {settings.volcengine.v3AuthMode === 'api-key' ? (
                <div className="field">
                  <label className="field-label" htmlFor="volc-api-key">
                    {t.volcApiKey}
                  </label>
                  <div className="input-group">
                    <input
                      id="volc-api-key"
                      type={showVolcKey ? 'text' : 'password'}
                      className="input mono"
                      value={settings.volcengine.apiKey}
                      placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                      onChange={(e) =>
                        updateSettings((p) => ({
                          ...p,
                          volcengine: { ...p.volcengine, apiKey: e.target.value },
                        }))
                      }
                    />
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setShowVolcKey((v) => !v)}
                    >
                      {showVolcKey ? t.hideKey : t.showKey}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="field-grid-2">
                  <div className="field">
                    <label className="field-label" htmlFor="volc-v3-appid">
                      {t.volcAppId}
                    </label>
                    <input
                      id="volc-v3-appid"
                      type="text"
                      className="input mono"
                      value={settings.volcengine.appId}
                      placeholder="e.g. 1234567890"
                      onChange={(e) =>
                        updateSettings((p) => ({
                          ...p,
                          volcengine: { ...p.volcengine, appId: e.target.value },
                        }))
                      }
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="volc-v3-token">
                      {t.volcAccessToken}
                    </label>
                    <div className="input-group">
                      <input
                        id="volc-v3-token"
                        type={showVolcKey ? 'text' : 'password'}
                        className="input mono"
                        value={settings.volcengine.accessToken}
                        placeholder="Access Token / Key"
                        onChange={(e) =>
                          updateSettings((p) => ({
                            ...p,
                            volcengine: { ...p.volcengine, accessToken: e.target.value },
                          }))
                        }
                      />
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => setShowVolcKey((v) => !v)}
                      >
                        {showVolcKey ? t.hideKey : t.showKey}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="field">
                <label className="field-label" htmlFor="volc-resource-id">
                  {t.volcResourceId}
                </label>
                <select
                  id="volc-resource-id"
                  className="select mono"
                  value={settings.volcengine.resourceId}
                  onChange={(e) => handleVolcResourceChange(e.target.value)}
                >
                  {VOLCENGINE_RESOURCE_IDS.map((item) => (
                    <option key={item.id} value={item.id}>
                      {isZh ? item.labelZh : item.labelEn}
                    </option>
                  ))}
                </select>
                {settings.volcengine.resourceId === 'doubao-seed-tts-3.0' && (
                  <p className="field-hint">
                    {isZh
                      ? '已启用豆包语音合成 3.0（doubao-seed-tts-3.0），使用单串 X-Api-Key 直连最新流式节点，支持 100+ 语种与 3.0 旗舰音色。'
                      : 'Doubao Seed TTS 3.0 enabled (single X-Api-Key via voice.cn-beijing.volces.com streaming endpoint).'}
                  </p>
                )}
              </div>
            </>
          )}

          {settings.volcengine.apiVersion === 'v1' && (
            <div className="field-grid-2">
              <div className="field">
                <label className="field-label" htmlFor="volc-v1-appid">
                  {t.volcAppId}
                </label>
                <input
                  id="volc-v1-appid"
                  type="text"
                  className="input mono"
                  value={settings.volcengine.appId}
                  placeholder="e.g. 1234567890"
                  onChange={(e) =>
                    updateSettings((p) => ({
                      ...p,
                      volcengine: { ...p.volcengine, appId: e.target.value },
                    }))
                  }
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="volc-v1-token">
                  {t.volcAccessToken}
                </label>
                <div className="input-group">
                  <input
                    id="volc-v1-token"
                    type={showVolcKey ? 'text' : 'password'}
                    className="input mono"
                    value={settings.volcengine.accessToken}
                    placeholder="Access Token"
                    onChange={(e) =>
                      updateSettings((p) => ({
                        ...p,
                        volcengine: { ...p.volcengine, accessToken: e.target.value },
                      }))
                    }
                  />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setShowVolcKey((v) => !v)}
                  >
                    {showVolcKey ? t.hideKey : t.showKey}
                  </button>
                </div>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="volc-v1-cluster">
                  {t.volcCluster}
                </label>
                <input
                  id="volc-v1-cluster"
                  type="text"
                  className="input mono"
                  value={settings.volcengine.cluster}
                  placeholder="volcano_tts"
                  onChange={(e) =>
                    updateSettings((p) => ({
                      ...p,
                      volcengine: { ...p.volcengine, cluster: e.target.value },
                    }))
                  }
                />
              </div>
            </div>
          )}

          <div className="field-grid-2">
            <div className="field">
              <label className="field-label" htmlFor="volc-voice-preset">
                {t.volcVoicePreset}
              </label>
              <select
                id="volc-voice-preset"
                className="select"
                value={settings.volcengine.voiceType}
                onChange={(e) => handleVolcVoiceChange(e.target.value)}
              >
                {settings.volcengine.apiVersion === 'v1' ? (
                  filteredVolcVoices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {isZh ? v.labelZh : v.labelEn}
                    </option>
                  ))
                ) : (
                  <>
                    <optgroup
                      label={
                        isZh
                          ? '豆包 3.0 旗舰音色（doubao-seed-tts-3.0 · 推荐）'
                          : 'Doubao 3.0 Flagship Voices (Recommended)'
                      }
                    >
                      {filteredVolcVoices
                        .filter((v) => v.group === 'v3-3.0')
                        .map((v) => (
                          <option key={v.id} value={v.id}>
                            {isZh ? v.labelZh : v.labelEn}
                          </option>
                        ))}
                    </optgroup>
                    <optgroup
                      label={isZh ? '豆包 2.0 经典音色（seed-tts-2.0）' : 'Doubao 2.0 Classic Voices'}
                    >
                      {filteredVolcVoices
                        .filter((v) => v.group === 'v3-2.0')
                        .map((v) => (
                          <option key={v.id} value={v.id}>
                            {isZh ? v.labelZh : v.labelEn}
                          </option>
                        ))}
                    </optgroup>
                    <optgroup label={isZh ? '豆包 1.0 音色（seed-tts-1.0）' : 'Doubao 1.0 Voices'}>
                      {filteredVolcVoices
                        .filter((v) => v.group === 'v3-1.0')
                        .map((v) => (
                          <option key={v.id} value={v.id}>
                            {isZh ? v.labelZh : v.labelEn}
                          </option>
                        ))}
                    </optgroup>
                  </>
                )}
              </select>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="volc-custom-voice">
                {t.volcCustomVoice}
              </label>
              <input
                id="volc-custom-voice"
                type="text"
                className="input mono"
                value={settings.volcengine.customVoiceType}
                placeholder={t.volcCustomVoicePlaceholder}
                onChange={(e) =>
                  updateSettings((p) => ({
                    ...p,
                    volcengine: { ...p.volcengine, customVoiceType: e.target.value },
                  }))
                }
              />
            </div>
          </div>

          <details className="guide-details">
            <summary>{t.volcGuideToggle}</summary>
            <p>{t.volcGuideStep1}</p>
            <p>{t.volcGuideStep2}</p>
            <p>{t.volcGuideStep3}</p>
          </details>
        </div>
      )}

      {settings.ttsMode === 'openai' && (
        <div className="field-stack">
          <div className="field">
            <span className="field-label">{t.openaiTtsPreset}</span>
            <div className="chip-row">
              {OPENAI_TTS_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`chip ${settings.openaiTts.presetId === preset.id ? 'active' : ''}`}
                  onClick={() => handleOpenAiTtsPreset(preset.id)}
                >
                  {isZh ? preset.nameZh : preset.nameEn}
                </button>
              ))}
            </div>
          </div>

          <div className="field-grid-2">
            <div className="field">
              <label className="field-label" htmlFor="oai-tts-url">
                {t.baseUrl}
              </label>
              <input
                id="oai-tts-url"
                type="text"
                className="input mono"
                value={settings.openaiTts.baseUrl}
                placeholder="https://api.openai.com/v1"
                onChange={(e) =>
                  updateSettings((p) => ({
                    ...p,
                    openaiTts: { ...p.openaiTts, baseUrl: e.target.value },
                  }))
                }
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="oai-tts-model">
                {t.modelName}
              </label>
              <select
                id="oai-tts-model"
                className="select"
                value={
                  !useCustomOpenaiTtsModel &&
                  OPENAI_TTS_MODELS.some((m) => m.id === settings.openaiTts.model)
                    ? settings.openaiTts.model
                    : CUSTOM_MODEL_SENTINEL
                }
                onChange={(e) => {
                  if (e.target.value === CUSTOM_MODEL_SENTINEL) {
                    setUseCustomOpenaiTtsModel(true);
                  } else {
                    setUseCustomOpenaiTtsModel(false);
                    updateSettings((p) => ({
                      ...p,
                      openaiTts: { ...p.openaiTts, model: e.target.value },
                    }));
                  }
                }}
              >
                {OPENAI_TTS_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {isZh ? m.labelZh : m.labelEn}
                  </option>
                ))}
                <option value={CUSTOM_MODEL_SENTINEL}>{t.customModelOption}</option>
              </select>
              {(useCustomOpenaiTtsModel ||
                !OPENAI_TTS_MODELS.some((m) => m.id === settings.openaiTts.model)) && (
                <input
                  type="text"
                  className="input mono"
                  style={{ marginTop: 6 }}
                  value={settings.openaiTts.model}
                  placeholder="gpt-audio-mini"
                  onChange={(e) =>
                    updateSettings((p) => ({
                      ...p,
                      openaiTts: { ...p.openaiTts, model: e.target.value },
                    }))
                  }
                />
              )}
            </div>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="oai-tts-key">
              {t.apiKey}
            </label>
            <div className="input-group">
              <input
                id="oai-tts-key"
                type={showOpenaiTtsKey ? 'text' : 'password'}
                className="input mono"
                value={settings.openaiTts.apiKey}
                placeholder={t.openaiTtsKeyHint}
                onChange={(e) =>
                  updateSettings((p) => ({
                    ...p,
                    openaiTts: { ...p.openaiTts, apiKey: e.target.value },
                  }))
                }
              />
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowOpenaiTtsKey((v) => !v)}
              >
                {showOpenaiTtsKey ? t.hideKey : t.showKey}
              </button>
            </div>
          </div>

          <div className="field-grid-2">
            <div className="field">
              <label className="field-label" htmlFor="oai-tts-voice">
                {t.openaiTtsVoice}
              </label>
              <select
                id="oai-tts-voice"
                className="select mono"
                value={settings.openaiTts.voice}
                onChange={(e) =>
                  updateSettings((p) => ({
                    ...p,
                    openaiTts: { ...p.openaiTts, voice: e.target.value },
                  }))
                }
              >
                {activeOpenAiTtsPreset.voices.map((voice) => (
                  <option key={voice} value={voice}>
                    {voice}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="oai-tts-custom-voice">
                {t.openaiTtsCustomVoice}
              </label>
              <input
                id="oai-tts-custom-voice"
                type="text"
                className="input mono"
                value={settings.openaiTts.customVoice}
                onChange={(e) =>
                  updateSettings((p) => ({
                    ...p,
                    openaiTts: { ...p.openaiTts, customVoice: e.target.value },
                  }))
                }
              />
            </div>
          </div>
        </div>
      )}

      {settings.ttsMode === 'gemini' && (
        <div className="field-stack">
          <div className="notice-box">{t.geminiTtsHint}</div>

          <div className="field-grid-2">
            <div className="field">
              <div className="field-label-row">
                <label className="field-label" htmlFor="gemini-tts-model">
                  {t.geminiTtsModel}
                </label>
                <a
                  className="link-subtle"
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noreferrer"
                >
                  {t.getApiKeyLink}
                </a>
              </div>
              <select
                id="gemini-tts-model"
                className="select"
                value={
                  !useCustomGeminiTtsModel &&
                  GEMINI_TTS_MODELS.some((m) => m.id === settings.geminiTts.model)
                    ? settings.geminiTts.model
                    : CUSTOM_MODEL_SENTINEL
                }
                onChange={(e) => {
                  if (e.target.value === CUSTOM_MODEL_SENTINEL) {
                    setUseCustomGeminiTtsModel(true);
                  } else {
                    setUseCustomGeminiTtsModel(false);
                    updateSettings((p) => ({
                      ...p,
                      geminiTts: { ...p.geminiTts, model: e.target.value },
                    }));
                  }
                }}
              >
                {GEMINI_TTS_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {isZh ? m.labelZh : m.labelEn}
                  </option>
                ))}
                <option value={CUSTOM_MODEL_SENTINEL}>{t.customModelOption}</option>
              </select>
              {(useCustomGeminiTtsModel ||
                !GEMINI_TTS_MODELS.some((m) => m.id === settings.geminiTts.model)) && (
                <input
                  type="text"
                  className="input mono"
                  style={{ marginTop: 6 }}
                  value={settings.geminiTts.model}
                  placeholder="gemini-3.8-flash-lite-tts"
                  onChange={(e) =>
                    updateSettings((p) => ({
                      ...p,
                      geminiTts: { ...p.geminiTts, model: e.target.value },
                    }))
                  }
                />
              )}
            </div>

            <div className="field">
              <label className="field-label" htmlFor="gemini-tts-key">
                {t.apiKey}
              </label>
              <div className="input-group">
                <input
                  id="gemini-tts-key"
                  type={showGeminiTtsKey ? 'text' : 'password'}
                  className="input mono"
                  value={settings.geminiTts.apiKey}
                  placeholder={t.geminiTtsKeyHint}
                  onChange={(e) =>
                    updateSettings((p) => ({
                      ...p,
                      geminiTts: { ...p.geminiTts, apiKey: e.target.value },
                    }))
                  }
                />
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowGeminiTtsKey((v) => !v)}
                >
                  {showGeminiTtsKey ? t.hideKey : t.showKey}
                </button>
              </div>
            </div>
          </div>

          <div className="field-grid-2">
            <div className="field">
              <label className="field-label" htmlFor="gemini-tts-voice">
                {t.geminiTtsVoice}
              </label>
              <select
                id="gemini-tts-voice"
                className="select"
                value={settings.geminiTts.voice}
                onChange={(e) =>
                  updateSettings((p) => ({
                    ...p,
                    geminiTts: { ...p.geminiTts, voice: e.target.value },
                  }))
                }
              >
                {GEMINI_TTS_VOICES.map((v) => (
                  <option key={v.id} value={v.id}>
                    {isZh ? v.labelZh : v.labelEn}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="gemini-tts-custom-voice">
                {t.geminiTtsCustomVoice}
              </label>
              <input
                id="gemini-tts-custom-voice"
                type="text"
                className="input mono"
                value={settings.geminiTts.customVoice}
                placeholder="e.g. Kore / Zephyr / Puck"
                onChange={(e) =>
                  updateSettings((p) => ({
                    ...p,
                    geminiTts: { ...p.geminiTts, customVoice: e.target.value },
                  }))
                }
              />
            </div>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="gemini-tts-style">
              {t.geminiTtsStyle}
            </label>
            <input
              id="gemini-tts-style"
              type="text"
              className="input"
              value={settings.geminiTts.styleInstruction}
              placeholder={t.geminiTtsStylePlaceholder}
              onChange={(e) =>
                updateSettings((p) => ({
                  ...p,
                  geminiTts: { ...p.geminiTts, styleInstruction: e.target.value },
                }))
              }
            />
          </div>
        </div>
      )}

      <div className="test-box">
        <div className="test-box-head">
          <span className="field-label">{t.previewVoiceTitle}</span>
          <div style={{ display: 'flex', gap: 8 }}>
            {voiceTest.status === 'playing' && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleStopPreview}>
                {t.stopPreviewBtn}
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={voiceTest.status === 'loading'}
              onClick={handlePreviewVoice}
            >
              {voiceTest.status === 'loading'
                ? t.synthesizing
                : voiceTest.status === 'playing'
                  ? t.playingAudio
                  : t.previewVoiceBtn}
            </button>
          </div>
        </div>
        <textarea
          className="textarea"
          aria-label={t.previewTextLabel}
          value={previewText}
          onChange={(e) => onPreviewTextChange(e.target.value)}
        />
        {voiceTest.status === 'loading' && (
          <div className="test-result" style={{ background: 'var(--bg-subtle)', color: 'var(--ink-secondary)' }}>
            <div className="test-result-meta">
              <span>{t.synthesizing}</span>
            </div>
          </div>
        )}
        {voiceTest.status !== 'idle' && voiceTest.status !== 'loading' && (
          <div
            className={`test-result ${
              voiceTest.status === 'err' ? 'err' : voiceTest.status === 'warn' ? 'warn' : 'ok'
            }`}
          >
            <div className="test-result-meta">
              <span>{voiceTest.message}</span>
              {typeof voiceTest.latencyMs === 'number' && voiceTest.latencyMs > 0 && (
                <span className="tabular">
                  {t.latencyLabel} {voiceTest.latencyMs}ms
                </span>
              )}
            </div>
            {voiceTest.detail && <div className="mono">{voiceTest.detail}</div>}
          </div>
        )}
      </div>
    </section>
  );
}
