import React, { useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  formatTtsProviderLabel,
  getTargetLanguageInfo,
  resolveGeminiLiveApiKey,
  TARGET_LANGUAGES,
  type EarSubSettings,
  type TargetLanguage,
} from '@earsub/core';
import { EarSubMark } from '../shared/BrandMark.js';
import { getDictionary } from '../shared/i18n.js';
import {
  IDLE_LIVE_TRANSLATE_STATE,
  sendBackgroundMessage,
  type LiveTranslateActionResponse,
  type LiveTranslateStateSnapshot,
} from '../shared/messages.js';
import { loadSettings, saveSettings } from '../shared/storage.js';

function detectSupportedSite(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.includes('youtube.com')) return 'YouTube';
    if (host.includes('bilibili.com')) return 'Bilibili';
    if (host === 'x.com' || host.endsWith('.x.com') || host.includes('twitter.com')) {
      return 'X / Twitter';
    }
    return null;
  } catch {
    return null;
  }
}

function isCapturableUrl(url: string | undefined): boolean {
  if (!url) return false;
  return url.startsWith('http://') || url.startsWith('https://');
}

function formatElapsed(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function isLiveRunning(status: LiveTranslateStateSnapshot['status']): boolean {
  return (
    status === 'connecting' ||
    status === 'live' ||
    status === 'paused-silence' ||
    status === 'reconnecting'
  );
}

export function PopupApp() {
  const [settings, setSettings] = useState<EarSubSettings>(DEFAULT_SETTINGS);
  const [siteName, setSiteName] = useState<string | null>(null);
  const [activeTabId, setActiveTabId] = useState<number | null>(null);
  const [activeTabTitle, setActiveTabTitle] = useState<string>('');
  const [canCaptureTab, setCanCaptureTab] = useState(false);
  const [isDubbing, setIsDubbing] = useState(false);
  const [needsRefresh, setNeedsRefresh] = useState(false);

  const [liveState, setLiveState] = useState<LiveTranslateStateSnapshot>(IDLE_LIVE_TRANSLATE_STATE);
  const [liveBusy, setLiveBusy] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);

  const { locale, t } = useMemo(() => getDictionary(settings.uiLanguage), [settings.uiLanguage]);
  const isZh = locale === 'zh-CN';
  const hasGeminiLiveKey = Boolean(resolveGeminiLiveApiKey(settings));

  useEffect(() => {
    loadSettings().then(setSettings);

    sendBackgroundMessage<LiveTranslateActionResponse>({
      type: 'GET_LIVE_TRANSLATE_STATUS',
    }).then((res) => {
      if (res.ok) setLiveState(res.state);
    });

    const onMsg = (message: { type?: string; state?: LiveTranslateStateSnapshot }) => {
      if (message?.type === 'LIVE_TRANSLATE_STATE' && message.state) {
        setLiveState(message.state);
        if (message.state.status === 'error' && message.state.error) {
          setLiveError(message.state.error);
        } else if (message.state.status === 'live') {
          setLiveError(null);
        }
      }
    };

    if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener(onMsg);
    }

    if (typeof chrome !== 'undefined' && chrome.tabs?.query) {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const tab = tabs[0];
        const detected = detectSupportedSite(tab?.url);
        setSiteName(detected);
        setCanCaptureTab(isCapturableUrl(tab?.url));
        if (typeof tab?.id === 'number') {
          setActiveTabId(tab.id);
          setActiveTabTitle(tab.title || '');
        }
        if (tab?.id && detected) {
          chrome.tabs.sendMessage(
            tab.id,
            { type: 'GET_TAB_STATUS' },
            (resp?: { ok?: boolean; active?: boolean }) => {
              if (chrome.runtime.lastError || !resp?.ok) {
                setNeedsRefresh(true);
              } else {
                setIsDubbing(Boolean(resp.active));
                setNeedsRefresh(false);
              }
            },
          );
        }
      });
    }

    return () => {
      if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
        chrome.runtime.onMessage.removeListener(onMsg);
      }
    };
  }, []);

  const updateAndSave = (updater: (prev: EarSubSettings) => EarSubSettings) => {
    setSettings((prev) => {
      const next = updater(prev);
      saveSettings(next);
      return next;
    });
  };

  const handleToggleCurrentTab = () => {
    if (!activeTabId) return;
    chrome.tabs.sendMessage(
      activeTabId,
      { type: 'TOGGLE_DUBBING' },
      (resp?: { ok?: boolean; active?: boolean }) => {
        if (chrome.runtime.lastError || !resp?.ok) {
          setNeedsRefresh(true);
          return;
        }
        setIsDubbing(Boolean(resp.active));
      },
    );
  };

  const handleStartLiveTranslate = () => {
    if (!activeTabId || !canCaptureTab || liveBusy) return;
    setLiveError(null);
    if (!hasGeminiLiveKey) {
      setLiveError(t.popupLiveMissingKey);
      return;
    }

    setLiveBusy(true);

    // Call chrome.tabCapture.getMediaStreamId directly inside user click gesture!
    if (typeof chrome !== 'undefined' && chrome.tabCapture?.getMediaStreamId) {
      chrome.tabCapture.getMediaStreamId({ targetTabId: activeTabId }, async (streamId) => {
        const err = chrome.runtime.lastError;
        if (err || !streamId) {
          setLiveBusy(false);
          setLiveError(err?.message || '未能获取当前标签页音频权限。');
          return;
        }

        const res = await sendBackgroundMessage<LiveTranslateActionResponse>({
          type: 'START_LIVE_TRANSLATE',
          tabId: activeTabId,
          streamId,
          tabTitle: activeTabTitle,
        });
        setLiveBusy(false);
        if (res.ok) {
          setLiveState(res.state);
          setIsDubbing(false);
        } else {
          setLiveError(res.error);
        }
      });
      return;
    }

    sendBackgroundMessage<LiveTranslateActionResponse>({
      type: 'START_LIVE_TRANSLATE',
      tabId: activeTabId,
      tabTitle: activeTabTitle,
    }).then((res) => {
      setLiveBusy(false);
      if (res.ok) {
        setLiveState(res.state);
        setIsDubbing(false);
      } else {
        setLiveError(res.error);
      }
    });
  };

  const handleStopLiveTranslate = async () => {
    setLiveBusy(true);
    setLiveError(null);
    const res = await sendBackgroundMessage<LiveTranslateActionResponse>({
      type: 'STOP_LIVE_TRANSLATE',
    });
    setLiveBusy(false);
    if (res.ok) {
      setLiveState(res.state);
    } else {
      setLiveError(res.error);
    }
  };

  const openOptions = () => {
    if (typeof chrome !== 'undefined' && chrome.runtime?.openOptionsPage) {
      chrome.runtime.openOptionsPage();
    } else {
      window.open('options.html', '_blank');
    }
  };

  const liveRunning = isLiveRunning(liveState.status);
  const liveOnCurrentTab = liveRunning && liveState.tabId === activeTabId;
  const liveOnOtherTab = liveRunning && liveState.tabId !== activeTabId;

  const liveStatusPillText =
    liveState.status === 'live'
      ? `${t.popupLiveActive} · ${formatElapsed(liveState.elapsedSec)}`
      : liveState.status === 'paused-silence'
        ? t.popupLiveSilence
        : liveState.status === 'connecting'
          ? t.popupLiveConnecting
          : liveState.status === 'reconnecting'
            ? t.popupLiveReconnecting
            : t.popupLiveReady;

  const transLabel =
    settings.translatorMode === 'openai'
      ? settings.llm.model || 'LLM API'
      : settings.translatorMode === 'chrome'
        ? t.transModeChrome
        : t.transModeFree;

  const ttsLabel = formatTtsProviderLabel(settings, isZh);

  return (
    <div className="popup-shell">
      <div className="popup-header">
        <div className="brand-lockup" style={{ gap: 10 }}>
          <EarSubMark size={28} />
          <div>
            <div className="brand-title" style={{ fontSize: 16 }}>
              {t.brandName}
              <span className="brand-sub" style={{ fontSize: 12 }}>
                {t.brandSubtitle}
              </span>
            </div>
          </div>
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => updateAndSave((p) => ({ ...p, uiLanguage: isZh ? 'en' : 'zh-CN' }))}
        >
          {isZh ? 'EN' : '中文'}
        </button>
      </div>

      {/* Card 1: Gemini 4 Live Translate (Works on ANY tab!) */}
      <div
        className="popup-card"
        style={
          liveRunning
            ? {
                borderColor: 'var(--accent)',
                background: 'var(--accent-soft)',
              }
            : undefined
        }
      >
        <div className="field-label-row">
          <span className="field-label">{t.popupLiveTitle}</span>
          <span
            className={`pill ${
              liveState.status === 'live'
                ? 'pill-teal'
                : liveState.status === 'paused-silence' || liveState.status === 'reconnecting'
                  ? 'pill-amber'
                  : 'pill-neutral'
            }`}
            style={{ fontSize: 11, padding: '2px 8px' }}
          >
            <span className="status-dot" />
            {liveStatusPillText}
          </span>
        </div>

        {liveRunning && (
          <div className="popup-meta-row" style={{ fontSize: 11.5 }}>
            <span style={{ color: 'var(--ink-secondary)' }}>
              {liveState.voiceLabel || (isZh ? '原声复刻' : 'Voice Clone')}
            </span>
            <strong className="tabular">
              {isZh
                ? `本次约 ¥${liveState.estCny.toFixed(3)}`
                : `~$${(liveState.estCny / 7.25).toFixed(3)}`}
            </strong>
          </div>
        )}

        {liveRunning && liveState.caption && (
          <div
            style={{
              fontSize: 12,
              lineHeight: 1.45,
              padding: '7px 9px',
              borderRadius: 8,
              background: 'rgba(255, 255, 255, 0.88)',
              border: '1px solid var(--border-hairline)',
              color: 'var(--ink-primary)',
            }}
          >
            {liveState.caption}
          </div>
        )}

        {liveOnOtherTab && (
          <p className="field-hint" style={{ color: 'var(--amber-ink)' }}>
            {t.popupLiveRunningOtherTab}
          </p>
        )}

        {liveError && (
          <div className="test-result err" style={{ padding: '7px 9px', fontSize: 12 }}>
            {liveError}
          </div>
        )}

        <div style={{ display: 'flex', gap: 8 }}>
          {liveOnCurrentTab ? (
            <button
              type="button"
              className="btn btn-secondary"
              style={{ flex: 1 }}
              disabled={liveBusy}
              onClick={handleStopLiveTranslate}
            >
              {t.popupLiveStop}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-primary"
                style={{ flex: 1 }}
                disabled={liveBusy || !canCaptureTab}
                onClick={handleStartLiveTranslate}
              >
                {liveBusy ? t.popupLiveConnecting : t.popupLiveStart}
              </button>
              {liveOnOtherTab && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={liveBusy}
                  onClick={handleStopLiveTranslate}
                >
                  {isZh ? '停止' : 'Stop'}
                </button>
              )}
            </>
          )}
        </div>

        {!hasGeminiLiveKey && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ alignSelf: 'flex-start', padding: '2px 0' }}
            onClick={openOptions}
          >
            {isZh ? '去设置 Gemini API Key ↗' : 'Configure Gemini API Key ↗'}
          </button>
        )}
      </div>

      {/* Card 2: Subtitle Dubbing (YouTube / Bilibili / X) */}
      <div className="popup-card">
        <div>
          <span className={`pill ${siteName ? 'pill-teal' : 'pill-neutral'}`}>
            <span className="status-dot" />
            {siteName ? `${siteName} · ${t.popupSupported}` : t.popupUnsupported}
          </span>
        </div>

        <div className="popup-meta-row">
          <span style={{ color: 'var(--ink-secondary)' }}>{t.popupTransSummary}</span>
          <strong className="mono">{transLabel}</strong>
        </div>
        <div className="popup-meta-row">
          <span style={{ color: 'var(--ink-secondary)' }}>{t.popupTtsSummary}</span>
          <strong className="mono">{ttsLabel}</strong>
        </div>

        {siteName && !needsRefresh && (
          <button
            type="button"
            className={`btn ${isDubbing ? 'btn-secondary' : 'btn-primary'}`}
            onClick={handleToggleCurrentTab}
          >
            {isDubbing ? t.popupToggleStop : t.popupToggleStart}
          </button>
        )}

        {siteName && needsRefresh && (
          <p className="field-hint" style={{ color: 'var(--amber-ink)' }}>
            {t.popupRefreshHint}
          </p>
        )}
      </div>

      {/* Card 3: Quick Audio & Subtitles */}
      <div className="popup-card">
        <span className="field-label">{t.popupQuickControls}</span>

        <label className="toggle-row" style={{ padding: '8px 10px' }}>
          <span className="field-label" style={{ fontSize: 12.5 }}>
            {t.popupShowCaption}
          </span>
          <input
            type="checkbox"
            checked={settings.playback.showLiveCaption}
            onChange={(e) =>
              updateAndSave((p) => ({
                ...p,
                playback: { ...p.playback, showLiveCaption: e.target.checked },
              }))
            }
          />
        </label>

        <div className="field">
          <label className="field-hint" htmlFor="popup-lang">
            {t.targetLanguage}
          </label>
          <select
            id="popup-lang"
            className="select"
            style={{ padding: '7px 10px' }}
            value={settings.targetLanguage}
            onChange={(e) => {
              const nextLang = e.target.value as TargetLanguage;
              const info = getTargetLanguageInfo(nextLang);
              updateAndSave((p) => ({
                ...p,
                targetLanguage: nextLang,
                freeTts: { ...p.freeTts, edgeVoice: info.defaultEdgeVoice },
              }));
            }}
          >
            {TARGET_LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {isZh ? lang.labelZh : lang.labelEn}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <div className="field-label-row">
            <span className="field-hint">{t.originalVolume}</span>
            <span className="tabular" style={{ fontSize: 12, fontWeight: 600 }}>
              {Math.round(settings.playback.originalVolume * 100)}%
            </span>
          </div>
          <div className="slider-row">
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={Math.round(settings.playback.originalVolume * 100)}
              onChange={(e) =>
                updateAndSave((p) => ({
                  ...p,
                  playback: { ...p.playback, originalVolume: Number(e.target.value) / 100 },
                }))
              }
            />
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() =>
                updateAndSave((p) => ({
                  ...p,
                  playback: {
                    ...p.playback,
                    originalVolume: p.playback.originalVolume === 0 ? 0.12 : 0,
                  },
                }))
              }
            >
              {settings.playback.originalVolume === 0 ? '12%' : '0%'}
            </button>
          </div>
        </div>

        <div className="field">
          <span className="field-hint">{t.baseSpeed}</span>
          <div className="chip-row">
            {[0.9, 1.0, 1.15, 1.25].map((speed) => (
              <button
                key={speed}
                type="button"
                className={`chip tabular ${settings.playback.basePlaybackRate === speed ? 'active' : ''}`}
                onClick={() =>
                  updateAndSave((p) => ({
                    ...p,
                    playback: { ...p.playback, basePlaybackRate: speed },
                  }))
                }
              >
                {speed}x
              </button>
            ))}
          </div>
        </div>
      </div>

      <button type="button" className="btn btn-secondary" onClick={openOptions}>
        {t.popupOpenSettings}
      </button>

      <div style={{ textAlign: 'center', fontSize: 11.5, color: 'var(--ink-muted)' }}>
        {t.popupShortcutHint}
      </div>
    </div>
  );
}
