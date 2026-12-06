import type { EarSubSettings } from '@earsub/core';
import { resolveSiteAdapter, type SiteAdapter } from '../adapters/index.js';
import { DubbingSession } from '../engine/dubbingSession.js';
import {
  IDLE_LIVE_TRANSLATE_STATE,
  sendBackgroundMessage,
  type LiveTranslateActionResponse,
  type LiveTranslateStateSnapshot,
  type SendToStudioResponse,
} from '../shared/messages.js';
import { loadSettings, saveSettings, subscribeSettings } from '../shared/storage.js';
import { FloatingCapsule } from '../ui/FloatingCapsule.js';

function isLiveStatusActive(status: LiveTranslateStateSnapshot['status']): boolean {
  return (
    status === 'connecting' ||
    status === 'live' ||
    status === 'paused-silence' ||
    status === 'reconnecting'
  );
}

interface MountedVideoEntry {
  video: HTMLVideoElement;
  container: HTMLElement;
  capsule: FloatingCapsule;
  session: DubbingSession;
}

class EarSubContentController {
  private adapter: SiteAdapter | null = null;
  private settings: EarSubSettings | null = null;
  private entries = new Map<HTMLVideoElement, MountedVideoEntry>();
  private activeEntry: MountedVideoEntry | null = null;
  private liveState: LiveTranslateStateSnapshot = { ...IDLE_LIVE_TRANSLATE_STATE };
  private scanTimer: number | null = null;
  private lastUrl = location.href;

  public async init(): Promise<void> {
    this.adapter = resolveSiteAdapter(location.href);
    if (!this.adapter) return;

    this.settings = await loadSettings();

    const liveRes = await sendBackgroundMessage<LiveTranslateActionResponse>({
      type: 'GET_LIVE_TRANSLATE_STATUS',
    });
    if (liveRes.ok && liveRes.isThisTab) {
      this.liveState = liveRes.state;
    }

    subscribeSettings((next) => {
      this.settings = next;
      for (const entry of this.entries.values()) {
        entry.capsule.updateSettings(next);
        entry.session.updateSettings(next);
      }
    });

    chrome.runtime.onMessage.addListener(
      (message: { type?: string; state?: LiveTranslateStateSnapshot }, _sender, sendResponse) => {
        if (message?.type === 'TOGGLE_DUBBING') {
          this.togglePrimaryVideo();
          sendResponse({ ok: true, active: Boolean(this.activeEntry?.session.isActive()) });
          return true;
        }
        if (message?.type === 'STOP_SUBTITLE_DUBBING') {
          if (this.activeEntry?.session.isActive()) {
            this.activeEntry.session.stop();
            this.activeEntry = null;
          }
          sendResponse({ ok: true });
          return true;
        }
        if (message?.type === 'LIVE_TRANSLATE_STATE' && message.state) {
          this.liveState = message.state;
          for (const entry of this.entries.values()) {
            entry.capsule.updateLiveState(this.liveState);
          }
          sendResponse({ ok: true });
          return true;
        }
        if (message?.type === 'GET_TAB_STATUS') {
          sendResponse({
            ok: true,
            site: this.adapter?.displayName ?? null,
            videoCount: this.entries.size,
            active: Boolean(this.activeEntry?.session.isActive()),
            status: this.activeEntry?.session.getSnapshot().status ?? 'idle',
            liveActive: isLiveStatusActive(this.liveState.status),
          });
          return true;
        }
        return false;
      },
    );

    // Observe SPA route changes & dynamically loaded feed videos (Twitter/X, YouTube, Bilibili)
    const observer = new MutationObserver(() => this.scheduleScan());
    observer.observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener('scroll', () => this.scheduleScan(), { passive: true });
    window.addEventListener('yt-navigate-finish', () => this.handleRouteChange());
    window.addEventListener('popstate', () => this.handleRouteChange());

    this.scanVideos();
    window.setInterval(() => {
      if (location.href !== this.lastUrl) {
        this.handleRouteChange();
      }
      this.scanVideos();
    }, 1500);
  }

  private handleRouteChange(): void {
    this.lastUrl = location.href;
    // Stop active session if navigating to a different watch page on YouTube/Bilibili
    if (this.activeEntry && (this.adapter?.id === 'youtube' || this.adapter?.id === 'bilibili')) {
      this.activeEntry.session.stop();
      this.activeEntry = null;
    }
    this.scheduleScan();
  }

  private scheduleScan(): void {
    if (this.scanTimer !== null) return;
    this.scanTimer = window.setTimeout(() => {
      this.scanTimer = null;
      this.scanVideos();
    }, 280);
  }

  private scanVideos(): void {
    if (!this.adapter || !this.settings) return;

    // Clean up detached videos
    for (const [video, entry] of this.entries.entries()) {
      if (!document.contains(video) || !document.contains(entry.container)) {
        entry.session.stop();
        entry.capsule.destroy();
        this.entries.delete(video);
        if (this.activeEntry === entry) this.activeEntry = null;
      }
    }

    const videos = this.adapter.findVideos();
    for (const video of videos) {
      if (this.entries.has(video)) continue;
      const container = this.adapter.getMountContainer(video);
      if (!container) continue;
      this.mountVideo(video, container);
    }
  }

  private mountVideo(video: HTMLVideoElement, container: HTMLElement): void {
    if (!this.adapter || !this.settings) return;

    const persistSettingsPatch = (updater: (prev: EarSubSettings) => EarSubSettings) => {
      if (!this.settings) return;
      const next = updater(this.settings);
      this.settings = next;
      saveSettings(next);
      for (const e of this.entries.values()) {
        e.capsule.updateSettings(next);
        e.session.updateSettings(next);
      }
    };

    let entry!: MountedVideoEntry;

    const capsule = new FloatingCapsule(container, this.settings, {
      onToggleDubbing: () => this.toggleEntry(entry),
      onToggleLiveTranslate: () => this.toggleLiveTranslate(),
      onPlayWithStudioAsr: () => this.startEntryWithAsr(entry),
      onChangeOriginalVolume: (volume) =>
        persistSettingsPatch((p) => ({
          ...p,
          playback: { ...p.playback, originalVolume: volume },
        })),
      onChangeBaseRate: (rate) =>
        persistSettingsPatch((p) => ({
          ...p,
          playback: { ...p.playback, basePlaybackRate: rate },
        })),
      onToggleCaption: (show) =>
        persistSettingsPatch((p) => ({
          ...p,
          playback: { ...p.playback, showLiveCaption: show },
        })),
      onSendToStudio: async ({ forceAsr, syncToCloud, cloneOriginalVoice }) => {
        const videoUrl = this.adapter?.getShareableVideoUrl(video) || location.href;
        const res = await sendBackgroundMessage<SendToStudioResponse>({
          type: 'SEND_TO_STUDIO',
          videoUrl,
          forceAsr,
          syncToCloud,
          cloneOriginalVoice,
        });
        if (res.ok) {
          return { ok: true, studioUrl: res.studioUrl };
        }
        return { ok: false, error: res.error };
      },
      onOpenSettings: () => {
        sendBackgroundMessage({ type: 'OPEN_OPTIONS' });
      },
    });

    const session = new DubbingSession({
      video,
      adapter: this.adapter,
      settings: this.settings,
      onStateChange: (snapshot) => {
        capsule.updateState(snapshot);
      },
    });

    entry = { video, container, capsule, session };
    if (isLiveStatusActive(this.liveState.status)) {
      capsule.updateLiveState(this.liveState);
    }
    this.entries.set(video, entry);
  }

  private async toggleLiveTranslate(): Promise<{
    ok: boolean;
    error?: string;
    code?: string;
  }> {
    if (isLiveStatusActive(this.liveState.status)) {
      const res = await sendBackgroundMessage<LiveTranslateActionResponse>({
        type: 'STOP_LIVE_TRANSLATE',
      });
      if (res.ok) {
        this.liveState = res.state;
        for (const e of this.entries.values()) {
          e.capsule.updateLiveState(this.liveState);
        }
        return { ok: true };
      }
      return { ok: false, error: res.error, code: res.code };
    }

    if (this.activeEntry?.session.isActive()) {
      this.activeEntry.session.stop();
      this.activeEntry = null;
    }

    const res = await sendBackgroundMessage<LiveTranslateActionResponse>({
      type: 'START_LIVE_TRANSLATE',
      tabTitle: document.title,
    });
    if (res.ok) {
      this.liveState = res.state;
      for (const e of this.entries.values()) {
        e.capsule.updateLiveState(this.liveState);
      }
      return { ok: true };
    }
    return { ok: false, error: res.error, code: res.code };
  }

  private toggleEntry(entry: MountedVideoEntry): void {
    if (entry.session.isActive()) {
      entry.session.stop();
      if (this.activeEntry === entry) this.activeEntry = null;
      return;
    }

    if (isLiveStatusActive(this.liveState.status)) {
      void sendBackgroundMessage<LiveTranslateActionResponse>({ type: 'STOP_LIVE_TRANSLATE' });
    }

    // Stop any other active video (e.g. scrolling past a previous tweet)
    if (this.activeEntry && this.activeEntry !== entry) {
      this.activeEntry.session.stop();
    }

    this.activeEntry = entry;
    entry.session.start();
  }

  private startEntryWithAsr(entry: MountedVideoEntry): void {
    if (isLiveStatusActive(this.liveState.status)) {
      void sendBackgroundMessage<LiveTranslateActionResponse>({ type: 'STOP_LIVE_TRANSLATE' });
    }
    if (entry.session.isActive()) {
      entry.session.stop();
    }
    if (this.activeEntry && this.activeEntry !== entry) {
      this.activeEntry.session.stop();
    }
    this.activeEntry = entry;
    entry.session.start({ useStudioAsr: true });
  }

  private togglePrimaryVideo(): void {
    this.scanVideos();
    if (this.activeEntry?.session.isActive()) {
      this.activeEntry.session.stop();
      this.activeEntry = null;
      return;
    }

    // Prefer currently playing video, otherwise largest visible video in viewport
    const entries = Array.from(this.entries.values());
    if (entries.length === 0) return;

    const playing = entries.find((e) => !e.video.paused);
    if (playing) {
      this.toggleEntry(playing);
      return;
    }

    const visible = entries
      .map((e) => {
        const rect = e.video.getBoundingClientRect();
        const visibleHeight =
          Math.max(0, Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0));
        return { entry: e, area: visibleHeight * rect.width };
      })
      .sort((a, b) => b.area - a.area);

    if (visible[0]) {
      this.toggleEntry(visible[0].entry);
    }
  }
}

const controller = new EarSubContentController();
controller.init().catch((err) => {
  console.warn('[EarSub] Failed to initialize content controller:', err);
});
