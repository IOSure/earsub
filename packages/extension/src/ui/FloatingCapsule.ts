import { formatTtsProviderLabel, type EarSubSettings } from '@earsub/core';
import type { DubbingStateSnapshot } from '../engine/dubbingSession.js';
import { resolveLocale } from '../shared/i18n.js';
import {
  IDLE_LIVE_TRANSLATE_STATE,
  type LiveTranslateStateSnapshot,
} from '../shared/messages.js';

export interface FloatingCapsuleCallbacks {
  onToggleDubbing: () => void;
  onToggleLiveTranslate: () => Promise<{ ok: boolean; error?: string; code?: string }>;
  onPlayWithStudioAsr: () => void;
  onChangeOriginalVolume: (volume: number) => void;
  onChangeBaseRate: (rate: number) => void;
  onToggleCaption: (show: boolean) => void;
  onSendToStudio: (options: {
    forceAsr: boolean;
    syncToCloud: boolean;
    cloneOriginalVoice: boolean;
  }) => Promise<{ ok: boolean; studioUrl?: string; error?: string }>;
  onOpenSettings: () => void;
}

const CAPSULE_CSS = `
:host {
  all: initial;
  position: absolute;
  inset: 0;
  z-index: 2147483640;
  pointer-events: none;
  font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Noto Sans SC', sans-serif;
  -webkit-font-smoothing: antialiased;
}

* {
  box-sizing: border-box;
}

.es-anchor {
  position: absolute;
  top: 12px;
  right: 12px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  pointer-events: auto;
}

.es-pill-row {
  display: inline-flex;
  align-items: center;
  border-radius: 999px;
  background: rgba(17, 20, 24, 0.78);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.28);
  color: #f8fafc;
  opacity: 0.84;
  transition: opacity 0.18s ease, border-color 0.18s ease, background 0.18s ease;
}

.es-pill-row:hover,
.es-pill-row.active,
.es-pill-row.expanded {
  opacity: 1;
}

.es-pill-row.active {
  background: rgba(15, 118, 110, 0.92);
  border-color: rgba(94, 234, 212, 0.55);
}

.es-pill-row.warn {
  background: rgba(146, 64, 14, 0.9);
  border-color: rgba(253, 230, 138, 0.45);
}

.es-pill-row.error {
  background: rgba(153, 27, 27, 0.92);
  border-color: rgba(254, 202, 202, 0.45);
}

.es-main-btn {
  appearance: none;
  background: transparent;
  border: none;
  color: inherit;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 6px 11px 6px 12px;
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: 0.01em;
  cursor: pointer;
  white-space: nowrap;
  font-family: inherit;
}

.es-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #2dd4bf;
  flex-shrink: 0;
}

.es-pill-row.active .es-dot {
  background: #ffffff;
  box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.26);
}

.es-pill-row.loading .es-dot {
  background: #fde047;
  animation: es-pulse 1s infinite ease-in-out;
}

.es-pill-row.warn .es-dot {
  background: #fde68a;
}

.es-pill-row.error .es-dot {
  background: #fecaca;
}

@keyframes es-pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.4; transform: scale(0.75); }
}

.es-expand-btn {
  appearance: none;
  background: transparent;
  border: none;
  border-left: 1px solid rgba(255, 255, 255, 0.16);
  color: rgba(255, 255, 255, 0.86);
  padding: 6px 10px 6px 8px;
  font-size: 11px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-family: inherit;
}

.es-expand-btn:hover {
  color: #ffffff;
}

.es-panel {
  width: 268px;
  padding: 12px 13px;
  border-radius: 14px;
  background: rgba(17, 20, 24, 0.94);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
  color: #f1f5f9;
  display: none;
  flex-direction: column;
  gap: 10px;
}

.es-panel.open {
  display: flex;
}

.es-panel-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11.5px;
  color: #cbd5e1;
  padding-bottom: 6px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}

.es-divider {
  border-top: 1px solid rgba(255, 255, 255, 0.1);
  padding-top: 9px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.es-section-label {
  font-size: 11px;
  font-weight: 650;
  color: #94a3b8;
  letter-spacing: 0.02em;
}

.es-error-note {
  font-size: 11.5px;
  line-height: 1.45;
  padding: 8px 9px;
  border-radius: 8px;
  background: rgba(185, 28, 28, 0.28);
  border: 1px solid rgba(248, 113, 113, 0.35);
  color: #fecaca;
  word-break: break-word;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.es-error-title {
  font-weight: 700;
  color: #ffffff;
}

.es-warn-note {
  font-size: 11.5px;
  line-height: 1.45;
  padding: 8px 9px;
  border-radius: 8px;
  background: rgba(180, 83, 9, 0.28);
  border: 1px solid rgba(251, 191, 36, 0.35);
  color: #fde68a;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.es-row {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.es-row-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11.5px;
  color: #cbd5e1;
}

.es-slider-line {
  display: flex;
  align-items: center;
  gap: 8px;
}

.es-slider-line input[type='range'] {
  flex: 1;
  accent-color: #2dd4bf;
  cursor: pointer;
}

.es-mini-btn {
  appearance: none;
  background: rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(255, 255, 255, 0.14);
  color: #f8fafc;
  border-radius: 6px;
  padding: 3px 8px;
  font-size: 11px;
  font-weight: 550;
  cursor: pointer;
  font-family: inherit;
}

.es-mini-btn:hover {
  background: rgba(255, 255, 255, 0.18);
}

.es-mini-btn.active {
  background: #0f766e;
  border-color: #2dd4bf;
}

.es-chip-row {
  display: flex;
  gap: 6px;
}

.es-chip-row .es-mini-btn {
  flex: 1;
  text-align: center;
}

.es-toggle-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11.8px;
  color: #e2e8f0;
  cursor: pointer;
}

.es-toggle-line input[type='checkbox'] {
  accent-color: #2dd4bf;
  width: 14px;
  height: 14px;
  cursor: pointer;
  flex-shrink: 0;
}

.es-footer-btn {
  appearance: none;
  width: 100%;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: #e2e8f0;
  border-radius: 8px;
  padding: 6px 10px;
  font-size: 12px;
  font-weight: 550;
  cursor: pointer;
  font-family: inherit;
}

.es-footer-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.15);
}

.es-studio-btn {
  appearance: none;
  width: 100%;
  background: rgba(15, 118, 110, 0.92);
  border: 1px solid rgba(94, 234, 212, 0.5);
  color: #ffffff;
  border-radius: 8px;
  padding: 7px 10px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  font-family: inherit;
}

.es-studio-btn:hover:not(:disabled) {
  background: #0f766e;
}

.es-studio-btn:disabled,
.es-footer-btn:disabled {
  opacity: 0.58;
  cursor: not-allowed;
}

.es-studio-status {
  font-size: 11.5px;
  line-height: 1.45;
  padding: 6px 8px;
  border-radius: 8px;
  background: rgba(15, 118, 110, 0.25);
  border: 1px solid rgba(94, 234, 212, 0.35);
  color: #ccfbf1;
}

.es-studio-status a {
  color: #5eead4;
  font-weight: 600;
}

.es-caption-wrap {
  position: absolute;
  left: 50%;
  bottom: 52px;
  transform: translateX(-50%);
  max-width: 86%;
  pointer-events: none;
  display: none;
  justify-content: center;
  z-index: 2147483639;
}

.es-caption-wrap.visible {
  display: flex;
}

.es-caption-box {
  background: rgba(14, 16, 20, 0.8);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  color: #ffffff;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 10px;
  padding: 7px 14px;
  font-size: 16px;
  line-height: 1.45;
  font-weight: 500;
  text-align: center;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
}
`;

export class FloatingCapsule {
  private readonly host: HTMLDivElement;
  private readonly shadow: ShadowRoot;
  private readonly container: HTMLElement;
  private readonly callbacks: FloatingCapsuleCallbacks;
  private settings: EarSubSettings;
  private state: DubbingStateSnapshot;
  private liveState: LiveTranslateStateSnapshot = { ...IDLE_LIVE_TRANSLATE_STATE };
  private liveHint: { tone: 'warn' | 'err'; text: string } | null = null;
  private liveBusy = false;
  private expanded = false;

  // Independent toggles for export section
  private exportSyncCloud = true;
  private exportForceAsr = false;
  private exportCloneVoice = false;

  private pillRow!: HTMLDivElement;
  private mainLabel!: HTMLSpanElement;
  private panel!: HTMLDivElement;
  private panelMetaLeft!: HTMLSpanElement;
  private panelMetaRight!: HTMLSpanElement;
  private usageBar!: HTMLDivElement;
  private noticeSlot!: HTMLDivElement;
  private volSlider!: HTMLInputElement;
  private volText!: HTMLSpanElement;
  private muteBtn!: HTMLButtonElement;
  private speedBtns: HTMLButtonElement[] = [];
  private captionCheckbox!: HTMLInputElement;
  private liveTranslateBtn!: HTMLButtonElement;
  private liveHintSlot!: HTMLDivElement;
  private inPageAsrBtn!: HTMLButtonElement;
  private exportSection!: HTMLDivElement;
  private syncCloudCheckbox!: HTMLInputElement;
  private forceAsrCheckbox!: HTMLInputElement;
  private cloneVoiceCheckbox!: HTMLInputElement;
  private studioExportBtn!: HTMLButtonElement;
  private studioStatusSlot!: HTMLDivElement;
  private studioStatus: {
    state: 'idle' | 'sending' | 'ok' | 'offline' | 'err';
    url?: string;
    error?: string;
  } = { state: 'idle' };
  private captionWrap!: HTMLDivElement;
  private captionBox!: HTMLDivElement;

  constructor(
    container: HTMLElement,
    settings: EarSubSettings,
    callbacks: FloatingCapsuleCallbacks,
  ) {
    this.container = container;
    this.callbacks = callbacks;
    this.settings = settings;
    this.exportSyncCloud = settings.studio.syncIcloud || settings.studio.syncGdrive;
    this.exportCloneVoice = settings.voiceClone.enabled;
    this.state = {
      status: 'idle',
      activeCaption: '',
      activeRate: 1,
      segmentCount: 0,
      currentSegmentIndex: -1,
    };

    const computedPos = window.getComputedStyle(container).position;
    if (computedPos === 'static') {
      container.style.position = 'relative';
    }

    this.host = document.createElement('div');
    this.host.setAttribute('data-earsub-host', 'true');
    this.shadow = this.host.attachShadow({ mode: 'open' });

    const styleEl = document.createElement('style');
    styleEl.textContent = CAPSULE_CSS;
    this.shadow.appendChild(styleEl);

    this.buildDom(callbacks);
    this.container.appendChild(this.host);
    this.render();
  }

  public updateState(state: DubbingStateSnapshot): void {
    this.state = state;
    if (state.status === 'no-subtitles' || state.status === 'error') {
      this.expanded = true;
    }
    this.render();
  }

  public updateLiveState(liveState: LiveTranslateStateSnapshot): void {
    this.liveState = liveState;
    if (liveState.status === 'live' || liveState.status === 'paused-silence') {
      this.liveHint = null;
    } else if (liveState.status === 'error' && liveState.error) {
      this.liveHint = { tone: 'err', text: liveState.error };
      this.expanded = true;
    }
    this.render();
  }

  public updateSettings(settings: EarSubSettings): void {
    this.settings = settings;
    this.render();
  }

  private isLiveActive(): boolean {
    return (
      this.liveState.status === 'connecting' ||
      this.liveState.status === 'live' ||
      this.liveState.status === 'paused-silence' ||
      this.liveState.status === 'reconnecting'
    );
  }

  private async triggerLiveTranslate(): Promise<void> {
    if (this.liveBusy) return;
    this.liveBusy = true;
    this.liveHint = null;
    this.render();
    try {
      const res = await this.callbacks.onToggleLiveTranslate();
      if (!res.ok && res.error) {
        this.liveHint = {
          tone: res.code === 'NEEDS_USER_GESTURE' ? 'warn' : 'err',
          text: res.error,
        };
        this.expanded = true;
      }
    } finally {
      this.liveBusy = false;
      this.render();
    }
  }

  public destroy(): void {
    this.host.remove();
  }

  private isZh(): boolean {
    return resolveLocale(this.settings.uiLanguage) === 'zh-CN';
  }

  private stopAllBubble(el: HTMLElement): void {
    for (const evName of ['click', 'mousedown', 'pointerdown', 'mouseup', 'dblclick']) {
      el.addEventListener(evName, (e) => {
        e.stopPropagation();
      });
    }
  }

  private async triggerExport(
    forceAsr: boolean,
    syncToCloud: boolean,
    cloneOriginalVoice = this.exportCloneVoice,
  ): Promise<void> {
    this.studioStatus = { state: 'sending' };
    this.render();
    const res = await this.callbacks.onSendToStudio({
      forceAsr,
      syncToCloud,
      cloneOriginalVoice,
    });
    if (res.ok) {
      this.studioStatus = { state: 'ok', url: res.studioUrl };
    } else if (res.error === 'STUDIO_OFFLINE') {
      this.studioStatus = { state: 'offline' };
    } else {
      this.studioStatus = { state: 'err', error: res.error };
    }
    this.render();
  }

  private buildDom(cb: FloatingCapsuleCallbacks): void {
    const anchor = document.createElement('div');
    anchor.className = 'es-anchor';
    this.stopAllBubble(anchor);

    this.pillRow = document.createElement('div');
    this.pillRow.className = 'es-pill-row';

    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'es-main-btn';
    const dot = document.createElement('span');
    dot.className = 'es-dot';
    this.mainLabel = document.createElement('span');
    mainBtn.append(dot, this.mainLabel);
    mainBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.isLiveActive()) {
        void this.triggerLiveTranslate();
      } else {
        cb.onToggleDubbing();
      }
    });

    const expandBtn = document.createElement('button');
    expandBtn.type = 'button';
    expandBtn.className = 'es-expand-btn';
    expandBtn.textContent = '▾';
    expandBtn.title = 'EarSub Controls';
    expandBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.expanded = !this.expanded;
      this.render();
    });

    this.pillRow.append(mainBtn, expandBtn);

    // Popover panel
    this.panel = document.createElement('div');
    this.panel.className = 'es-panel';

    const meta = document.createElement('div');
    meta.className = 'es-panel-meta';
    this.panelMetaLeft = document.createElement('span');
    this.panelMetaRight = document.createElement('span');
    meta.append(this.panelMetaLeft, this.panelMetaRight);

    this.usageBar = document.createElement('div');
    this.usageBar.style.cssText =
      'font-size:11px; color:#94a3b8; font-variant-numeric:tabular-nums; display:none;';

    this.noticeSlot = document.createElement('div');

    // Original volume
    const volRow = document.createElement('div');
    volRow.className = 'es-row';
    const volHead = document.createElement('div');
    volHead.className = 'es-row-head';
    const volLabel = document.createElement('span');
    volLabel.dataset.role = 'vol-label';
    this.volText = document.createElement('span');
    volHead.append(volLabel, this.volText);

    const sliderLine = document.createElement('div');
    sliderLine.className = 'es-slider-line';
    this.volSlider = document.createElement('input');
    this.volSlider.type = 'range';
    this.volSlider.min = '0';
    this.volSlider.max = '100';
    this.volSlider.step = '1';
    this.volSlider.addEventListener('input', () => {
      cb.onChangeOriginalVolume(Number(this.volSlider.value) / 100);
    });

    this.muteBtn = document.createElement('button');
    this.muteBtn.type = 'button';
    this.muteBtn.className = 'es-mini-btn';
    this.muteBtn.addEventListener('click', (e) => {
      e.preventDefault();
      const next = this.settings.playback.originalVolume <= 0.001 ? 0.12 : 0;
      cb.onChangeOriginalVolume(next);
    });
    sliderLine.append(this.volSlider, this.muteBtn);
    volRow.append(volHead, sliderLine);

    // Base speed
    const speedRow = document.createElement('div');
    speedRow.className = 'es-row';
    const speedHead = document.createElement('div');
    speedHead.className = 'es-row-head';
    const speedLabel = document.createElement('span');
    speedLabel.dataset.role = 'speed-label';
    speedHead.append(speedLabel);

    const chipRow = document.createElement('div');
    chipRow.className = 'es-chip-row';
    for (const rate of [0.9, 1.0, 1.15, 1.25]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'es-mini-btn';
      btn.textContent = `${rate}x`;
      btn.dataset.rate = String(rate);
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        cb.onChangeBaseRate(rate);
      });
      this.speedBtns.push(btn);
      chipRow.appendChild(btn);
    }
    speedRow.append(speedHead, chipRow);

    // Live caption toggle
    const captionToggle = document.createElement('label');
    captionToggle.className = 'es-toggle-line';
    const captionLabel = document.createElement('span');
    captionLabel.dataset.role = 'caption-label';
    this.captionCheckbox = document.createElement('input');
    this.captionCheckbox.type = 'checkbox';
    this.captionCheckbox.addEventListener('change', () => {
      cb.onToggleCaption(this.captionCheckbox.checked);
    });
    captionToggle.append(captionLabel, this.captionCheckbox);

    // Section A: Gemini 4 Live Translate (no subtitles needed) + In-page ASR playback
    this.liveTranslateBtn = document.createElement('button');
    this.liveTranslateBtn.type = 'button';
    this.liveTranslateBtn.className = 'es-studio-btn';
    this.liveTranslateBtn.addEventListener('click', (e) => {
      e.preventDefault();
      void this.triggerLiveTranslate();
    });
    this.liveHintSlot = document.createElement('div');

    this.inPageAsrBtn = document.createElement('button');
    this.inPageAsrBtn.type = 'button';
    this.inPageAsrBtn.className = 'es-footer-btn';
    this.inPageAsrBtn.addEventListener('click', (e) => {
      e.preventDefault();
      cb.onPlayWithStudioAsr();
    });

    // Section B: Export / Send to iPad (shown only when power-user Local Studio integration is enabled)
    this.exportSection = document.createElement('div');
    this.exportSection.className = 'es-divider';
    const exportSection = this.exportSection;
    const exportTitle = document.createElement('div');
    exportTitle.className = 'es-section-label';
    exportTitle.dataset.role = 'export-title';

    const syncToggle = document.createElement('label');
    syncToggle.className = 'es-toggle-line';
    const syncLabel = document.createElement('span');
    syncLabel.dataset.role = 'sync-cloud-label';
    this.syncCloudCheckbox = document.createElement('input');
    this.syncCloudCheckbox.type = 'checkbox';
    this.syncCloudCheckbox.checked = this.exportSyncCloud;
    this.syncCloudCheckbox.addEventListener('change', () => {
      this.exportSyncCloud = this.syncCloudCheckbox.checked;
      this.render();
    });
    syncToggle.append(syncLabel, this.syncCloudCheckbox);

    const asrToggle = document.createElement('label');
    asrToggle.className = 'es-toggle-line';
    const asrLabel = document.createElement('span');
    asrLabel.dataset.role = 'force-asr-label';
    this.forceAsrCheckbox = document.createElement('input');
    this.forceAsrCheckbox.type = 'checkbox';
    this.forceAsrCheckbox.checked = this.exportForceAsr;
    this.forceAsrCheckbox.addEventListener('change', () => {
      this.exportForceAsr = this.forceAsrCheckbox.checked;
      this.render();
    });
    asrToggle.append(asrLabel, this.forceAsrCheckbox);

    const cloneToggle = document.createElement('label');
    cloneToggle.className = 'es-toggle-line';
    const cloneLabel = document.createElement('span');
    cloneLabel.dataset.role = 'clone-voice-label';
    this.cloneVoiceCheckbox = document.createElement('input');
    this.cloneVoiceCheckbox.type = 'checkbox';
    this.cloneVoiceCheckbox.checked = this.exportCloneVoice;
    this.cloneVoiceCheckbox.addEventListener('change', () => {
      this.exportCloneVoice = this.cloneVoiceCheckbox.checked;
      this.render();
    });
    cloneToggle.append(cloneLabel, this.cloneVoiceCheckbox);

    this.studioExportBtn = document.createElement('button');
    this.studioExportBtn.type = 'button';
    this.studioExportBtn.className = 'es-studio-btn';
    this.studioExportBtn.addEventListener('click', (e) => {
      e.preventDefault();
      this.triggerExport(this.exportForceAsr, this.exportSyncCloud, this.exportCloneVoice);
    });

    this.studioStatusSlot = document.createElement('div');
    exportSection.append(
      exportTitle,
      syncToggle,
      asrToggle,
      cloneToggle,
      this.studioExportBtn,
      this.studioStatusSlot,
    );

    // Settings button
    const settingsBtn = document.createElement('button');
    settingsBtn.type = 'button';
    settingsBtn.className = 'es-footer-btn';
    settingsBtn.dataset.role = 'settings-btn';
    settingsBtn.addEventListener('click', (e) => {
      e.preventDefault();
      cb.onOpenSettings();
    });

    this.panel.append(
      meta,
      this.usageBar,
      this.noticeSlot,
      volRow,
      speedRow,
      captionToggle,
      this.liveTranslateBtn,
      this.liveHintSlot,
      this.inPageAsrBtn,
      exportSection,
      settingsBtn,
    );
    anchor.append(this.pillRow, this.panel);

    this.captionWrap = document.createElement('div');
    this.captionWrap.className = 'es-caption-wrap';
    this.captionBox = document.createElement('div');
    this.captionBox.className = 'es-caption-box';
    this.captionWrap.appendChild(this.captionBox);

    this.shadow.append(anchor, this.captionWrap);
  }

  private render(): void {
    const zh = this.isZh();
    const { status, detail, diagnostic, activeCaption, activeRate, providerLabel } = this.state;
    const liveActive = this.isLiveActive();

    this.pillRow.className = 'es-pill-row';
    if (this.expanded) this.pillRow.classList.add('expanded');
    if (liveActive) {
      if (this.liveState.status === 'connecting' || this.liveState.status === 'reconnecting') {
        this.pillRow.classList.add('loading');
      } else if (this.liveState.status === 'paused-silence') {
        this.pillRow.classList.add('warn');
      } else {
        this.pillRow.classList.add('active');
      }
    } else if (status === 'playing' || status === 'paused') {
      this.pillRow.classList.add('active');
    } else if (status === 'extracting' || status === 'transcribing' || status === 'buffering') {
      this.pillRow.classList.add('loading');
    } else if (status === 'no-subtitles') {
      this.pillRow.classList.add('warn');
    } else if (status === 'error') {
      this.pillRow.classList.add('error');
    }

    if (liveActive) {
      if (this.liveState.status === 'connecting') {
        this.mainLabel.textContent = zh ? '⚡ 连接同传中...' : '⚡ Connecting...';
      } else if (this.liveState.status === 'reconnecting') {
        this.mainLabel.textContent = zh ? '⚡ 同传重连中...' : '⚡ Reconnecting...';
      } else if (this.liveState.status === 'paused-silence') {
        this.mainLabel.textContent = zh ? '⚡ 静音待机' : '⚡ Standby';
      } else {
        this.mainLabel.textContent = zh ? '⚡ 实时同传中' : '⚡ Live Translate';
      }
    } else if (status === 'idle') {
      this.mainLabel.textContent = zh ? 'EarSub 听配音' : 'EarSub Dub';
    } else if (status === 'extracting') {
      this.mainLabel.textContent = zh ? '读取字幕中...' : 'Reading captions...';
    } else if (status === 'transcribing') {
      this.mainLabel.textContent = zh ? '语音听写中...' : 'Transcribing audio...';
    } else if (status === 'buffering') {
      this.mainLabel.textContent = zh ? '准备配音中...' : 'Preparing voice...';
    } else if (status === 'playing') {
      const rateTag = activeRate > 1.03 ? ` · ${activeRate.toFixed(2)}x` : '';
      this.mainLabel.textContent = zh ? `配音中${rateTag}` : `Dubbing${rateTag}`;
    } else if (status === 'paused') {
      this.mainLabel.textContent = zh ? '已暂停' : 'Paused';
    } else if (status === 'no-subtitles') {
      this.mainLabel.textContent = zh ? '无原字幕' : 'No captions';
    } else {
      this.mainLabel.textContent = zh ? '配音暂停' : 'Paused (Error)';
    }

    this.panel.classList.toggle('open', this.expanded);
    this.panelMetaLeft.textContent = zh ? 'EarSub 耳译' : 'EarSub';
    this.panelMetaRight.textContent = liveActive
      ? zh
        ? `Gemini 4 同传 · ${this.liveState.voiceLabel || '原声复刻'}`
        : `Gemini 4 Live · ${this.liveState.voiceLabel || 'Clone'}`
      : providerLabel || formatTtsProviderLabel(this.settings, zh);

    const tokens = this.state.sessionTokens ?? 0;
    const chars = this.state.sessionTtsChars ?? 0;
    if (liveActive) {
      const m = Math.floor(this.liveState.elapsedSec / 60);
      const s = this.liveState.elapsedSec % 60;
      const clock = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      this.usageBar.style.display = 'block';
      this.usageBar.textContent = zh
        ? `实时同传：${clock} · 约 ¥${this.liveState.estCny.toFixed(3)}（快捷键 ⌘⇧L）`
        : `Live Translate: ${clock} · ~$${(this.liveState.estCny / 7.25).toFixed(3)} (⌘⇧L)`;
    } else if (tokens > 0 || chars > 0) {
      const cny = (this.state.sessionEstCny ?? 0).toFixed(3);
      const usd = ((this.state.sessionEstCny ?? 0) / 7.25).toFixed(3);
      this.usageBar.style.display = 'block';
      this.usageBar.textContent = zh
        ? `本片已用：${tokens.toLocaleString()} tok · ${chars.toLocaleString()} 字 · 约 ¥${cny}`
        : `Session: ${tokens.toLocaleString()} tok · ${chars.toLocaleString()} chars · ~$${usd}`;
    } else {
      this.usageBar.style.display = 'none';
    }

    const studioEnabled = Boolean(this.settings.studio?.enabled);

    // Clear notice slot and render clear choices when no soft captions exist, or plain diagnostic when error
    this.noticeSlot.innerHTML = '';
    if (status === 'no-subtitles') {
      const box = document.createElement('div');
      box.className = 'es-warn-note';

      const msg = document.createElement('div');
      msg.textContent = zh
        ? studioEnabled
          ? '该视频没有自带软字幕。请选择实时同传或本机 Studio 听写：'
          : '该视频没有自带软字幕，推荐直接开启 Gemini 4 实时同传（免字幕，延迟约 1.8 秒）：'
        : studioEnabled
          ? 'This video has no built-in captions. Use Live Translate or Local Studio ASR:'
          : 'This video has no built-in captions. Start Gemini 4 Live Translate (~1.8s latency):';

      const liveNowBtn = document.createElement('button');
      liveNowBtn.type = 'button';
      liveNowBtn.className = 'es-studio-btn';
      liveNowBtn.textContent = zh
        ? '⚡ 直接开启 Gemini 4 实时同传（免字幕）'
        : '⚡ Start Gemini 4 Live Translate (No Subtitles)';
      liveNowBtn.addEventListener('click', (e) => {
        e.preventDefault();
        void this.triggerLiveTranslate();
      });

      box.append(msg, liveNowBtn);

      if (studioEnabled) {
        const playHereBtn = document.createElement('button');
        playHereBtn.type = 'button';
        playHereBtn.className = 'es-footer-btn';
        playHereBtn.textContent = zh ? '听写并在当前网页直接听' : 'Transcribe & Play Right Here';
        playHereBtn.addEventListener('click', (e) => {
          e.preventDefault();
          this.callbacks.onPlayWithStudioAsr();
        });

        const sendIpadBtn = document.createElement('button');
        sendIpadBtn.type = 'button';
        sendIpadBtn.className = 'es-footer-btn';
        sendIpadBtn.textContent = zh
          ? '听写并同步到 iPad / 网盘 ↗'
          : 'Transcribe & Sync to iPad / Cloud ↗';
        sendIpadBtn.addEventListener('click', (e) => {
          e.preventDefault();
          this.triggerExport(true, true);
        });
        box.append(playHereBtn, sendIpadBtn);
      }

      this.noticeSlot.appendChild(box);
    } else if (status === 'error') {
      const box = document.createElement('div');
      box.className = 'es-error-note';

      const titleEl = document.createElement('div');
      titleEl.className = 'es-error-title';
      titleEl.textContent = diagnostic
        ? zh
          ? diagnostic.titleZh
          : diagnostic.titleEn
        : zh
          ? '配音遇到问题'
          : 'Playback error';

      const actionEl = document.createElement('div');
      actionEl.textContent = diagnostic
        ? zh
          ? diagnostic.actionZh
          : diagnostic.actionEn
        : detail || (zh ? '请检查插件设置中的 API 配置。' : 'Please check API settings.');

      box.append(titleEl, actionEl);
      this.noticeSlot.appendChild(box);
    } else if (this.state.edgeFallbackError && (status === 'playing' || status === 'paused')) {
      const box = document.createElement('div');
      box.className = 'es-warn-note';
      box.textContent = zh
        ? `微软 Edge 语音暂不可用，已降级为系统语音（切换 Edge 音色暂不生效）：${this.state.edgeFallbackError}`
        : `Microsoft Edge TTS unavailable, using system voice fallback: ${this.state.edgeFallbackError}`;
      this.noticeSlot.appendChild(box);
    }

    const volLabel = this.shadow.querySelector('[data-role="vol-label"]');
    if (volLabel) volLabel.textContent = zh ? '原视频音量' : 'Original volume';
    const volPct = Math.round(this.settings.playback.originalVolume * 100);
    this.volSlider.value = String(volPct);
    this.volText.textContent = `${volPct}%`;
    this.muteBtn.textContent = volPct === 0 ? '12%' : zh ? '静音' : 'Mute';

    const speedLabel = this.shadow.querySelector('[data-role="speed-label"]');
    if (speedLabel) speedLabel.textContent = zh ? '基础语速' : 'Base speed';
    for (const btn of this.speedBtns) {
      const r = Number(btn.dataset.rate);
      btn.classList.toggle('active', Math.abs(this.settings.playback.basePlaybackRate - r) < 0.02);
    }

    const captionLabel = this.shadow.querySelector('[data-role="caption-label"]');
    if (captionLabel) captionLabel.textContent = zh ? '显示译文字幕' : 'Show subtitles';
    this.captionCheckbox.checked = this.settings.playback.showLiveCaption;

    this.liveTranslateBtn.disabled = this.liveBusy;
    this.liveTranslateBtn.className = liveActive ? 'es-footer-btn' : 'es-studio-btn';
    this.liveTranslateBtn.textContent = this.liveBusy
      ? zh
        ? '正在切换实时同传...'
        : 'Switching Live Translate...'
      : liveActive
        ? zh
          ? '⏹ 停止 Gemini 4 实时同传'
          : '⏹ Stop Gemini 4 Live Translate'
        : zh
          ? '⚡ Gemini 4 实时同传（免字幕 · ⌘⇧L）'
          : '⚡ Gemini 4 Live Translate (No Captions · ⌘⇧L)';

    this.liveHintSlot.innerHTML = '';
    if (this.liveHint) {
      const box = document.createElement('div');
      box.className = this.liveHint.tone === 'warn' ? 'es-warn-note' : 'es-error-note';
      box.textContent = this.liveHint.text;
      this.liveHintSlot.appendChild(box);
    }

    this.inPageAsrBtn.style.display = studioEnabled ? '' : 'none';
    this.exportSection.style.display = studioEnabled ? '' : 'none';
    this.inPageAsrBtn.textContent = zh
      ? '用语音听写并在本页听（不传网盘）'
      : 'ASR Transcribe & Play In-Page';
    this.inPageAsrBtn.disabled = status === 'transcribing';

    const exportTitle = this.shadow.querySelector('[data-role="export-title"]');
    if (exportTitle) {
      exportTitle.textContent = zh
        ? '离线导出（带字幕默认复用原字幕，无字幕自动听写）'
        : 'Offline Export (reuses captions if present, else ASR)';
    }
    const syncLabel = this.shadow.querySelector('[data-role="sync-cloud-label"]');
    if (syncLabel) {
      syncLabel.textContent = zh ? '同步到 iPad 网盘 (iCloud / Google Drive)' : 'Sync to iPad Cloud (iCloud / Drive)';
    }
    const asrLabel = this.shadow.querySelector('[data-role="force-asr-label"]');
    if (asrLabel) {
      asrLabel.textContent = zh ? '忽略原字幕，改用语音听写' : 'Ignore captions, force ASR';
    }
    const cloneLabel = this.shadow.querySelector('[data-role="clone-voice-label"]');
    if (cloneLabel) {
      const isLocalClone = this.settings.voiceClone?.provider !== 'volcengine';
      cloneLabel.textContent = isLocalClone
        ? zh
          ? '克隆原博主音色（本机 MLX 免费）'
          : 'Clone speaker (Local MLX Free)'
        : zh
          ? '克隆原博主音色（豆包云端复刻）'
          : 'Clone speaker (Doubao Cloud)';
    }

    const useColab = Boolean(this.settings.studio?.useColabCloud);
    const sending = this.studioStatus.state === 'sending';
    this.studioExportBtn.disabled = sending;
    this.studioExportBtn.textContent = sending
      ? zh
        ? useColab
          ? '正在唤醒 Google Colab 云端...'
          : '正在推送给 EarSub Studio...'
        : useColab
          ? 'Sending to Google Colab Cloud...'
          : 'Sending to EarSub Studio...'
      : this.exportSyncCloud
        ? zh
          ? useColab
            ? '☁️ Colab 云端配音并直传 Drive ↗'
            : '生成配音版并同步 iPad 网盘 ↗'
          : useColab
            ? '☁️ Colab Dub & Direct-Upload to Drive ↗'
            : 'Export & Sync to iPad Cloud ↗'
        : zh
          ? useColab
            ? '☁️ 交给 Colab 云端生成离线版 ↗'
            : '仅在本机生成离线配音版 ↗'
          : useColab
            ? '☁️ Generate Offline Dub on Colab ↗'
            : 'Generate Local Offline Dub ↗';

    this.studioStatusSlot.innerHTML = '';
    if (this.studioStatus.state === 'ok') {
      const box = document.createElement('div');
      box.className = 'es-studio-status';
      const link = document.createElement('a');
      link.href = this.studioStatus.url || 'http://127.0.0.1:3456';
      link.target = '_blank';
      link.rel = 'noreferrer';
      link.textContent = zh
        ? useColab
          ? '已提交给 Colab 云端制作！点此查看进度 ↗'
          : '已开始制作！点此查看进度 ↗'
        : useColab
          ? 'Queued on Colab Cloud! Track progress ↗'
          : 'Queued! Open Studio progress ↗';
      box.appendChild(link);
      this.studioStatusSlot.appendChild(box);
    } else if (this.studioStatus.state === 'offline') {
      const box = document.createElement('div');
      box.className = 'es-warn-note';
      box.textContent = zh
        ? '本机 EarSub Studio 未启动，请在项目目录运行 pnpm studio 后重试。'
        : 'EarSub Studio is offline. Run "pnpm studio" locally and try again.';
      this.studioStatusSlot.appendChild(box);
    } else if (this.studioStatus.state === 'err') {
      const box = document.createElement('div');
      box.className = 'es-error-note';
      box.textContent = this.studioStatus.error || (zh ? '推送失败' : 'Failed to send');
      this.studioStatusSlot.appendChild(box);
    }

    const settingsBtn = this.shadow.querySelector('[data-role="settings-btn"]');
    if (settingsBtn) settingsBtn.textContent = zh ? '打开完整设置 ↗' : 'Open Settings ↗';

    const displayedCaption = liveActive ? this.liveState.caption : activeCaption;
    const shouldShowCaption =
      this.settings.playback.showLiveCaption &&
      (liveActive || status === 'playing' || status === 'paused') &&
      Boolean(displayedCaption.trim());
    this.captionWrap.classList.toggle('visible', shouldShowCaption);
    this.captionBox.textContent = displayedCaption;
  }
}
