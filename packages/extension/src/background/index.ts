import {
  buildGeminiLiveTranslateSetupMessage,
  buildGeminiLiveTranslateWsUrl,
  bytesToBase64,
  getTargetLanguageInfo,
  queryVoiceCloneStatus,
  randomUuid,
  resolveGeminiLiveApiKey,
  synthesizeSpeech,
  translateTexts,
  type EarSubSettings,
} from '@earsub/core';
import {
  IDLE_LIVE_TRANSLATE_STATE,
  type BackgroundRequest,
  type CheckVoiceCloneResponse,
  type FetchTextResponse,
  type LiveTranslateActionResponse,
  type LiveTranslateStateSnapshot,
  type SendToStudioResponse,
  type SynthesizeSegmentResponse,
  type TestLiveTranslateResponse,
  type TranscribeViaStudioResponse,
  type TranslateBatchResponse,
} from '../shared/messages.js';
import { loadSettings, saveSettings } from '../shared/storage.js';

const OFFSCREEN_DOCUMENT_PATH = 'offscreen.html';

let currentLiveState: LiveTranslateStateSnapshot = { ...IDLE_LIVE_TRANSLATE_STATE };
let creatingOffscreen: Promise<void> | null = null;
let activeEdgeTtsRequests = 0;
let edgeMuidEnsured = false;
let studioEdgeOfflineUntil = 0;

async function synthesizeEdgeViaStudio(
  text: string,
  voice: string,
  studioUrl?: string,
  ignoreCooldown = false,
): Promise<{ audioBase64: string; mimeType: string; latencyMs: number }> {
  if (!ignoreCooldown && Date.now() < studioEdgeOfflineUntil) {
    throw new Error('STUDIO_OFFLINE');
  }

  const studioBase = (studioUrl || 'http://127.0.0.1:3456').replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14000);
  try {
    const res = await fetch(`${studioBase}/api/tts/edge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, voice }),
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => null)) as
      | {
          ok?: boolean;
          audioBase64?: string;
          mimeType?: string;
          latencyMs?: number;
          error?: string;
        }
      | null;

    if (!res.ok || !data?.ok || !data.audioBase64) {
      throw new Error(data?.error || `Studio Edge TTS HTTP ${res.status}`);
    }

    studioEdgeOfflineUntil = 0;
    return {
      audioBase64: data.audioBase64,
      mimeType: data.mimeType || 'audio/mpeg',
      latencyMs: data.latencyMs ?? 0,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (
      msg === 'STUDIO_OFFLINE' ||
      msg.toLowerCase().includes('failed to fetch') ||
      msg.toLowerCase().includes('networkerror') ||
      msg.toLowerCase().includes('abort')
    ) {
      studioEdgeOfflineUntil = Date.now() + 15_000;
      throw new Error('STUDIO_OFFLINE');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function ensureEdgeMuidCookie(): Promise<void> {
  if (edgeMuidEnsured) return;
  let muid = '';
  if (chrome.cookies?.get && chrome.cookies?.set) {
    try {
      const existing = await chrome.cookies.get({
        url: 'https://speech.platform.bing.com/',
        name: 'muid',
      });
      if (existing?.value) {
        muid = existing.value;
      } else {
        muid = randomUuid().replace(/-/g, '').toUpperCase();
        await chrome.cookies.set({
          url: 'https://speech.platform.bing.com/',
          name: 'muid',
          value: muid,
          path: '/',
          secure: true,
          sameSite: 'no_restriction',
          expirationDate: Math.floor(Date.now() / 1000) + 86400 * 30,
        });
      }
    } catch {
      // Fall through to session DNR fallback below
    }
  }

  if (!muid) {
    muid = randomUuid().replace(/-/g, '').toUpperCase();
  }

  // Belt-and-suspenders: also try attaching muid via an isolated session DNR rule
  // so it works even if third-party cookies are restricted, without risking static Rule #1.
  if (chrome.declarativeNetRequest?.updateSessionRules) {
    try {
      await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [9002],
        addRules: [
          {
            id: 9002,
            priority: 2,
            action: {
              type: chrome.declarativeNetRequest.RuleActionType.MODIFY_HEADERS,
              requestHeaders: [
                {
                  header: 'Cookie',
                  operation: chrome.declarativeNetRequest.HeaderOperation.SET,
                  value: `muid=${muid};`,
                },
              ],
            },
            condition: {
              urlFilter: '||speech.platform.bing.com/',
              resourceTypes: [
                chrome.declarativeNetRequest.ResourceType.WEBSOCKET,
                chrome.declarativeNetRequest.ResourceType.XMLHTTPREQUEST,
              ],
            },
          },
        ],
      });
    } catch {
      // Ignore if Chrome rejects Cookie set in DNR; chrome.cookies.set above handles it
    }
  }

  edgeMuidEnsured = true;
}

async function synthesizeEdgeViaOffscreen(
  text: string,
  voice: string,
): Promise<{ audioBase64: string; mimeType: string; latencyMs: number }> {
  await ensureEdgeMuidCookie();
  await ensureOffscreenDocument();
  activeEdgeTtsRequests += 1;
  try {
    const resp = (await chrome.runtime.sendMessage({
      target: 'offscreen',
      type: 'OFFSCREEN_SYNTHESIZE_EDGE',
      text,
      voice,
    })) as
      | {
          ok?: boolean;
          audioBase64?: string;
          mimeType?: string;
          latencyMs?: number;
          error?: string;
        }
      | undefined;

    if (!resp?.ok || !resp.audioBase64) {
      throw new Error(resp?.error || 'Offscreen Edge TTS failed.');
    }
    return {
      audioBase64: resp.audioBase64,
      mimeType: resp.mimeType || 'audio/mpeg',
      latencyMs: resp.latencyMs ?? 0,
    };
  } finally {
    activeEdgeTtsRequests = Math.max(0, activeEdgeTtsRequests - 1);
  }
}

function isLiveActiveStatus(status: LiveTranslateStateSnapshot['status']): boolean {
  return (
    status === 'connecting' ||
    status === 'live' ||
    status === 'paused-silence' ||
    status === 'reconnecting'
  );
}

async function hasOffscreenDocument(): Promise<boolean> {
  if (!chrome.offscreen) return false;
  const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_DOCUMENT_PATH);
  if (typeof chrome.runtime.getContexts === 'function') {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType],
      documentUrls: [offscreenUrl],
    });
    return contexts.length > 0;
  }
  return false;
}

async function ensureOffscreenDocument(): Promise<void> {
  if (!chrome.offscreen) {
    throw new Error('当前 Chrome 版本不支持 Offscreen API，请升级 Chrome 后重试。');
  }
  if (await hasOffscreenDocument()) return;
  if (creatingOffscreen) {
    await creatingOffscreen;
    return;
  }
  creatingOffscreen = chrome.offscreen
    .createDocument({
      url: OFFSCREEN_DOCUMENT_PATH,
      reasons: [
        chrome.offscreen.Reason.USER_MEDIA,
        chrome.offscreen.Reason.AUDIO_PLAYBACK,
      ],
      justification:
        'Capture active tab audio and play low-latency Gemini 4 Live Translate speech without CORS restrictions.',
    })
    .finally(() => {
      creatingOffscreen = null;
    });
  await creatingOffscreen;
}

async function closeOffscreenDocumentSafely(): Promise<void> {
  if (activeEdgeTtsRequests > 0) return;
  try {
    if (await hasOffscreenDocument()) {
      await chrome.offscreen.closeDocument();
    }
  } catch {
    // Ignore if already closed
  }
}

function getTabCaptureStreamId(targetTabId: number): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!chrome.tabCapture?.getMediaStreamId) {
      reject(new Error('当前浏览器不支持 chrome.tabCapture.getMediaStreamId。'));
      return;
    }
    chrome.tabCapture.getMediaStreamId({ targetTabId }, (streamId) => {
      const err = chrome.runtime.lastError;
      if (err) {
        reject(new Error(err.message || 'tabCapture failed'));
        return;
      }
      if (!streamId) {
        reject(new Error('未能获取标签页音频流 ID。'));
        return;
      }
      resolve(streamId);
    });
  });
}

function updateLiveBadge(state: LiveTranslateStateSnapshot): void {
  if (!chrome.action?.setBadgeText) return;
  if (state.status === 'live' || state.status === 'connecting' || state.status === 'reconnecting') {
    chrome.action.setBadgeText({ text: 'LIVE' }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ color: '#0f766e' }).catch(() => {});
  } else if (state.status === 'paused-silence') {
    chrome.action.setBadgeText({ text: 'IDLE' }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ color: '#b45309' }).catch(() => {});
  } else {
    chrome.action.setBadgeText({ text: '' }).catch(() => {});
  }
}

function broadcastLiveState(state: LiveTranslateStateSnapshot, previousTabId?: number | null): void {
  updateLiveBadge(state);

  const notifyTabIds = new Set<number>();
  if (typeof state.tabId === 'number') notifyTabIds.add(state.tabId);
  if (typeof previousTabId === 'number') notifyTabIds.add(previousTabId);

  for (const tid of notifyTabIds) {
    chrome.tabs.sendMessage(tid, { type: 'LIVE_TRANSLATE_STATE', state }).catch(() => {
      // Tab may not run our content script (e.g. Twitch / news sites)
    });
  }

  chrome.runtime.sendMessage({ type: 'LIVE_TRANSLATE_STATE', state }).catch(() => {
    // Popup may not be open
  });
}

async function startLiveTranslate(params: {
  tabId?: number;
  streamId?: string;
  tabTitle?: string;
}): Promise<
  | LiveTranslateActionResponse
  | { ok: false; error: string; code?: 'NEEDS_USER_GESTURE' | 'MISSING_API_KEY' }
> {
  const settings = await loadSettings();
  const apiKey = resolveGeminiLiveApiKey(settings);
  if (!apiKey) {
    return {
      ok: false,
      code: 'MISSING_API_KEY',
      error:
        '未配置 Gemini API Key：请打开 EarSub 设置页第 4 节填写 Gemini API Key（或在上方 Gemini 语音/翻译中填写后自动复用）。',
    };
  }

  let targetTabId = params.tabId;
  let tabTitle = params.tabTitle || '';
  if (typeof targetTabId !== 'number') {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    targetTabId = activeTab?.id;
    tabTitle = tabTitle || activeTab?.title || '';
    const url = activeTab?.url || '';
    if (url.startsWith('chrome://') || url.startsWith('chrome-extension://') || url.startsWith('edge://')) {
      return { ok: false, error: 'Chrome 系统页面不支持抓取音频，请切换到视频或直播网页后再试。' };
    }
  } else if (!tabTitle) {
    const tab = await chrome.tabs.get(targetTabId).catch(() => null);
    tabTitle = tab?.title || '';
  }

  if (typeof targetTabId !== 'number') {
    return { ok: false, error: '未找到当前活动标签页。' };
  }

  // Stop any existing live session first cleanly
  if (isLiveActiveStatus(currentLiveState.status)) {
    await stopLiveTranslate();
  }

  let streamId = params.streamId;
  if (!streamId) {
    try {
      streamId = await getTabCaptureStreamId(targetTabId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        msg.toLowerCase().includes('not been invoked') ||
        msg.toLowerCase().includes('activetab') ||
        msg.toLowerCase().includes('user gesture')
      ) {
        return {
          ok: false,
          code: 'NEEDS_USER_GESTURE',
          error:
            'Chrome 安全限制：网页内按钮无法直接开启音频抓取，请按 ⌘⇧L（Win: Ctrl+Shift+L）或点击浏览器右上角 EarSub 图标一键开启实时同传。',
        };
      }
      return { ok: false, error: msg };
    }
  }

  // Stop subtitle-based dubbing on the target tab so audio never doubles up
  chrome.tabs.sendMessage(targetTabId, { type: 'STOP_SUBTITLE_DUBBING' }).catch(() => {});

  await ensureOffscreenDocument();

  const resp = (await chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'OFFSCREEN_START_LIVE',
    tabId: targetTabId,
    streamId,
    tabTitle,
    settings,
  })) as { ok?: boolean; state?: LiveTranslateStateSnapshot; error?: string } | undefined;

  if (!resp?.ok || !resp.state) {
    await closeOffscreenDocumentSafely();
    return { ok: false, error: resp?.error || '启动 Gemini 4 实时同传引擎失败。' };
  }

  currentLiveState = resp.state;
  broadcastLiveState(currentLiveState);
  return { ok: true, state: currentLiveState };
}

async function stopLiveTranslate(): Promise<LiveTranslateActionResponse> {
  const prevTabId = currentLiveState.tabId;
  if (await hasOffscreenDocument()) {
    await chrome.runtime
      .sendMessage({ target: 'offscreen', type: 'OFFSCREEN_STOP_LIVE' })
      .catch(() => {});
  }
  await closeOffscreenDocumentSafely();
  currentLiveState = { ...IDLE_LIVE_TRANSLATE_STATE };
  broadcastLiveState(currentLiveState, prevTabId);
  return { ok: true, state: currentLiveState };
}

async function forwardSettingsToOffscreen(settings: EarSubSettings): Promise<void> {
  if (!isLiveActiveStatus(currentLiveState.status)) return;
  if (!(await hasOffscreenDocument())) return;
  chrome.runtime
    .sendMessage({ target: 'offscreen', type: 'OFFSCREEN_UPDATE_SETTINGS', settings })
    .catch(() => {});
}

function testGeminiLiveHandshake(
  settings: EarSubSettings,
): Promise<TestLiveTranslateResponse | { ok: false; error: string }> {
  const apiKey = resolveGeminiLiveApiKey(settings);
  if (!apiKey) {
    return Promise.resolve({
      ok: false,
      error:
        '请先填写 Gemini API Key（如果上方 Gemini TTS 或 Gemini 翻译已填过 Key，这里留空即可自动复用）。',
    });
  }

  const model = (settings.liveTranslate.model || 'gemini-4-live-translate').trim();
  const startedAt = Date.now();

  return new Promise((resolve) => {
    let settled = false;
    const ws = new WebSocket(buildGeminiLiveTranslateWsUrl(apiKey));

    const finish = (res: TestLiveTranslateResponse | { ok: false; error: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close(1000, 'Test done');
      } catch {
        // Ignore
      }
      resolve(res);
    };

    const timer = setTimeout(() => {
      finish({ ok: false, error: '握手超时（12 秒），请检查网络或代理是否可访问 Google Gemini API。' });
    }, 12000);

    ws.onopen = () => {
      ws.send(JSON.stringify(buildGeminiLiveTranslateSetupMessage(settings)));
    };

    ws.onmessage = async (event: MessageEvent) => {
      try {
        const text =
          typeof event.data === 'string'
            ? event.data
            : event.data instanceof Blob
              ? await event.data.text()
              : new TextDecoder().decode(event.data as ArrayBuffer);
        const parsed = JSON.parse(text) as Record<string, unknown>;
        if (parsed.setupComplete !== undefined) {
          finish({ ok: true, model, latencyMs: Date.now() - startedAt });
        } else if (parsed.error) {
          finish({ ok: false, error: JSON.stringify(parsed.error) });
        }
      } catch (err) {
        finish({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    };

    ws.onerror = () => {
      finish({ ok: false, error: 'WebSocket 握手失败，请核对 Gemini API Key 与网络连通性。' });
    };

    ws.onclose = (ev: CloseEvent) => {
      if (!settled) {
        finish({
          ok: false,
          error: `连接被关闭 [code ${ev.code}]${ev.reason ? `：${ev.reason}` : ''}`,
        });
      }
    };
  });
}

// Relay live state pushed by offscreen engine
chrome.runtime.onMessage.addListener(
  (
    message: BackgroundRequest | { type: 'OFFSCREEN_LIVE_STATE'; state: LiveTranslateStateSnapshot },
    sender,
    sendResponse,
  ) => {
    // Ignore messages addressed specifically to offscreen
    if ((message as { target?: string })?.target === 'offscreen') {
      return false;
    }

    if (message?.type === 'OFFSCREEN_LIVE_STATE') {
      const prevTabId = currentLiveState.tabId;
      currentLiveState = message.state;
      broadcastLiveState(currentLiveState, prevTabId);
      if (currentLiveState.status === 'idle' || currentLiveState.status === 'error') {
        setTimeout(() => {
          if (!isLiveActiveStatus(currentLiveState.status)) {
            void closeOffscreenDocumentSafely();
          }
        }, 300);
      }
      sendResponse({ ok: true });
      return false;
    }

    handleMessage(message as BackgroundRequest, sender)
      .then((result) => sendResponse(result))
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        sendResponse({ ok: false, error: msg });
      });
    return true;
  },
);

// Automatically stop Live Translate if the captured tab is closed (never leak tokens!)
chrome.tabs.onRemoved.addListener((removedTabId) => {
  if (currentLiveState.tabId === removedTabId && isLiveActiveStatus(currentLiveState.status)) {
    void stopLiveTranslate();
  }
});

// Forward live volume/setting edits from popup/options/capsule immediately into Offscreen
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.earsub_settings_v2?.newValue) {
    void loadSettings().then((merged) => forwardSettingsToOffscreen(merged));
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!activeTab?.id) return;

  if (command === 'toggle-dubbing') {
    chrome.tabs.sendMessage(activeTab.id, { type: 'TOGGLE_DUBBING' }).catch(() => {
      // Tab may not be on a supported video site
    });
    return;
  }

  if (command === 'toggle-live-translate') {
    if (isLiveActiveStatus(currentLiveState.status) && currentLiveState.tabId === activeTab.id) {
      await stopLiveTranslate();
    } else {
      await startLiveTranslate({ tabId: activeTab.id, tabTitle: activeTab.title || '' });
    }
  }
});

async function handleMessage(
  message: BackgroundRequest,
  sender: chrome.runtime.MessageSender,
): Promise<unknown> {
  switch (message.type) {
    case 'GET_SETTINGS': {
      const settings = await loadSettings();
      return { ok: true, settings };
    }

    case 'SAVE_SETTINGS': {
      await saveSettings(message.settings);
      await forwardSettingsToOffscreen(message.settings);
      return { ok: true };
    }

    case 'OPEN_OPTIONS': {
      await chrome.runtime.openOptionsPage();
      return { ok: true };
    }

    case 'START_LIVE_TRANSLATE': {
      return startLiveTranslate({
        tabId: message.tabId ?? sender.tab?.id,
        streamId: message.streamId,
        tabTitle: message.tabTitle ?? sender.tab?.title,
      });
    }

    case 'STOP_LIVE_TRANSLATE': {
      return stopLiveTranslate();
    }

    case 'GET_LIVE_TRANSLATE_STATUS': {
      // Sanity check: if offscreen vanished while SW restarted, reset state cleanly
      if (isLiveActiveStatus(currentLiveState.status) && !(await hasOffscreenDocument())) {
        currentLiveState = { ...IDLE_LIVE_TRANSLATE_STATE };
        updateLiveBadge(currentLiveState);
      }
      const out: LiveTranslateActionResponse = {
        ok: true,
        state: currentLiveState,
        isThisTab: Boolean(
          typeof sender.tab?.id === 'number' && currentLiveState.tabId === sender.tab.id,
        ),
      };
      return out;
    }

    case 'TEST_LIVE_TRANSLATE_CONNECTION': {
      const settings = message.settingsOverride ?? (await loadSettings());
      return testGeminiLiveHandshake(settings);
    }

    case 'SEND_TO_STUDIO': {
      const settings = await loadSettings();
      const studioBase = (settings.studio?.studioUrl || 'http://127.0.0.1:3456').replace(/\/+$/, '');
      const syncToCloud = message.syncToCloud ?? true;
      try {
        const res = await fetch(`${studioBase}/api/jobs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: message.videoUrl,
            forceAsr: Boolean(message.forceAsr),
            useColabCloud: Boolean(settings.studio.useColabCloud),
            colabGpu: settings.studio.colabGpu || 'auto',
            cloneOriginalVoice: message.cloneOriginalVoice ?? settings.voiceClone.enabled,
            cloneProvider: settings.voiceClone.provider,
            syncIcloud: syncToCloud ? settings.studio.syncIcloud : false,
            syncGdrive: syncToCloud ? settings.studio.syncGdrive : false,
            outputMp4: settings.studio.outputMp4,
            outputMp3: settings.studio.outputMp3,
            burnSubtitles: settings.studio.burnSubtitles,
            settings,
          }),
        });
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          job?: { id?: string };
          studioUrl?: string;
          error?: string;
        } | null;
        if (!res.ok || !data?.ok) {
          return { ok: false, error: data?.error || `EarSub Studio HTTP ${res.status}` };
        }
        const out: SendToStudioResponse = {
          ok: true,
          jobId: data.job?.id || '',
          studioUrl: data.studioUrl || studioBase,
        };
        return out;
      } catch {
        return {
          ok: false,
          error: 'STUDIO_OFFLINE',
        };
      }
    }

    case 'TRANSCRIBE_VIA_STUDIO': {
      const settings = await loadSettings();
      const studioBase = (settings.studio?.studioUrl || 'http://127.0.0.1:3456').replace(/\/+$/, '');
      try {
        const res = await fetch(`${studioBase}/api/transcribe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: message.videoUrl,
            asrMode: settings.asr.mode,
            settings,
          }),
        });
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          cues?: TranscribeViaStudioResponse['cues'];
          provider?: TranscribeViaStudioResponse['provider'];
          cached?: boolean;
          error?: string;
        } | null;
        if (!res.ok || !data?.ok || !Array.isArray(data.cues)) {
          return { ok: false, error: data?.error || `EarSub Studio ASR HTTP ${res.status}` };
        }
        const out: TranscribeViaStudioResponse = {
          ok: true,
          cues: data.cues,
          provider: data.provider || settings.asr.mode,
          cached: Boolean(data.cached),
        };
        return out;
      } catch {
        return {
          ok: false,
          error: 'STUDIO_OFFLINE',
        };
      }
    }

    case 'CHECK_VOICE_CLONE': {
      const settings = message.settingsOverride ?? (await loadSettings());
      const cloneCfg = {
        ...settings.voiceClone,
        appId: settings.voiceClone.appId || settings.volcengine.appId,
        accessToken:
          settings.voiceClone.accessToken ||
          settings.volcengine.accessToken ||
          settings.volcengine.apiKey,
      };
      const st = await queryVoiceCloneStatus({ config: cloneCfg });
      const out: CheckVoiceCloneResponse = {
        ok: true,
        speakerId: st.speakerId,
        status: st.status,
        statusLabel: st.statusLabel,
      };
      return out;
    }

    case 'FETCH_TEXT': {
      const url = message.url?.trim();
      if (!url || (!url.startsWith('https://') && !url.startsWith('http://'))) {
        return { ok: false, error: 'Invalid fetch URL.' };
      }
      const res = await fetch(url);
      if (!res.ok) {
        return { ok: false, error: `HTTP ${res.status} fetching ${url}` };
      }
      const text = await res.text();
      const out: FetchTextResponse = { ok: true, text };
      return out;
    }

    case 'TRANSLATE_BATCH': {
      const settings = message.settingsOverride ?? (await loadSettings());
      const res = await translateTexts({
        texts: message.texts,
        durationsSec: message.durationsSec,
        settings,
      });
      const response: TranslateBatchResponse = {
        ok: true,
        translatedTexts: res.translatedTexts,
        provider: res.provider,
        latencyMs: res.latencyMs,
        usage: res.usage,
      };
      return response;
    }

    case 'SYNTHESIZE_SEGMENT': {
      const settings = message.settingsOverride ?? (await loadSettings());
      const text = message.text.trim();
      if (!text) {
        return { ok: false, error: 'Cannot synthesize empty text.' };
      }

      if (settings.ttsMode === 'free' && !settings.freeTts.preferEdge) {
        const res: SynthesizeSegmentResponse = {
          ok: true,
          provider: 'web-speech',
          fallbackToWebSpeech: true,
          latencyMs: 0,
        };
        return res;
      }

      try {
        if (settings.ttsMode === 'free') {
          const langInfo = getTargetLanguageInfo(settings.targetLanguage);
          const edgeVoice = settings.freeTts.edgeVoice || langInfo.defaultEdgeVoice;

          // 1. Prefer local EarSub Studio Edge TTS relay when running (bypasses Chrome WS Origin/Cookie restrictions)
          let studioErrMsg = '';
          try {
            const studioAudio = await synthesizeEdgeViaStudio(
              text,
              edgeVoice,
              settings.studio?.studioUrl,
              Boolean(message.settingsOverride && !sender.tab),
            );
            const res: SynthesizeSegmentResponse = {
              ok: true,
              audioBase64: studioAudio.audioBase64,
              mimeType: studioAudio.mimeType,
              provider: 'edge',
              latencyMs: studioAudio.latencyMs,
            };
            return res;
          } catch (studioErr) {
            studioErrMsg = studioErr instanceof Error ? studioErr.message : String(studioErr);
          }

          // 2. Fallback to Chrome offscreen direct Edge WebSocket
          if (chrome.offscreen) {
            try {
              const offscreenAudio = await synthesizeEdgeViaOffscreen(text, edgeVoice);
              const res: SynthesizeSegmentResponse = {
                ok: true,
                audioBase64: offscreenAudio.audioBase64,
                mimeType: offscreenAudio.mimeType,
                provider: 'edge',
                latencyMs: offscreenAudio.latencyMs,
              };
              return res;
            } catch (directErr) {
              const directMsg = directErr instanceof Error ? directErr.message : String(directErr);
              if (studioErrMsg === 'STUDIO_OFFLINE') {
                throw new Error(
                  `Chrome 直连 Edge 语音被拦截（${directMsg}）。请在本机启动 EarSub Studio（node packages/studio/dist/server.js）后即可使用全部微软 Edge 音色。`,
                );
              }
              throw new Error(`${studioErrMsg} | ${directMsg}`);
            }
          }
        }

        const audio = await synthesizeSpeech({ text, settings });
        const res: SynthesizeSegmentResponse = {
          ok: true,
          audioBase64: bytesToBase64(audio.audioBytes),
          mimeType: audio.mimeType,
          provider: audio.provider,
          latencyMs: audio.latencyMs,
        };
        return res;
      } catch (err) {
        if (settings.ttsMode === 'free') {
          const edgeError = err instanceof Error ? err.message : String(err);
          const res: SynthesizeSegmentResponse = {
            ok: true,
            provider: 'web-speech',
            fallbackToWebSpeech: true,
            edgeError,
            latencyMs: 0,
          };
          return res;
        }
        throw err;
      }
    }

    default:
      return { ok: false, error: 'Unsupported background message type.' };
  }
}
