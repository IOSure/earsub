import {
  base64ToBytes,
  buildGeminiLiveTranslateSetupMessage,
  buildGeminiLiveTranslateWsUrl,
  bytesToBase64,
  estimateGeminiLiveTranslateCost,
  resolveGeminiLiveApiKey,
  synthesizeWithEdgeTts,
  type EarSubSettings,
} from '@earsub/core';
import {
  IDLE_LIVE_TRANSLATE_STATE,
  type LiveTranslateStateSnapshot,
  type LiveTranslateStatus,
} from '../shared/messages.js';

const OUTPUT_SAMPLE_RATE = 24000;
const TAB_SOUND_RMS_THRESHOLD = 45;
const SILENCE_PAUSE_MS = 4500;
const CAPTION_CLEAR_MS = 6500;
const MAX_RECONNECT_ATTEMPTS = 5;

interface OffscreenStartMessage {
  target: 'offscreen';
  type: 'OFFSCREEN_START_LIVE';
  tabId: number;
  streamId: string;
  tabTitle?: string;
  settings: EarSubSettings;
}

interface OffscreenStopMessage {
  target: 'offscreen';
  type: 'OFFSCREEN_STOP_LIVE';
}

interface OffscreenUpdateSettingsMessage {
  target: 'offscreen';
  type: 'OFFSCREEN_UPDATE_SETTINGS';
  settings: EarSubSettings;
}

interface OffscreenTestConnectionMessage {
  target: 'offscreen';
  type: 'OFFSCREEN_TEST_LIVE_CONNECTION';
  settings: EarSubSettings;
}

interface OffscreenSynthesizeEdgeMessage {
  target: 'offscreen';
  type: 'OFFSCREEN_SYNTHESIZE_EDGE';
  text: string;
  voice: string;
}

type OffscreenInboundMessage =
  | OffscreenStartMessage
  | OffscreenStopMessage
  | OffscreenUpdateSettingsMessage
  | OffscreenTestConnectionMessage
  | OffscreenSynthesizeEdgeMessage;

function trimRollingCaption(raw: string, maxChars = 54): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  const tail = clean.slice(-maxChars);
  // Prefer starting cleanly right after a sentence/clause boundary inside the first half
  const boundaryIdx = tail.search(/[。！？!?；;，,]\s*/);
  if (boundaryIdx >= 0 && boundaryIdx < Math.floor(maxChars * 0.55)) {
    const sliced = tail.slice(boundaryIdx + 1).trim();
    if (sliced.length >= 8) return sliced;
  }
  return tail.trim();
}

function buildVoiceLabel(settings: EarSubSettings): string {
  if (settings.liveTranslate.voiceMode === 'preset') {
    return (
      settings.liveTranslate.customVoice.trim() ||
      settings.liveTranslate.presetVoice ||
      'zh-cn-techagent-1'
    );
  }
  return '原声复刻';
}

class LiveTranslateOffscreenEngine {
  private running = false;
  private tabId: number | null = null;
  private tabTitle = '';
  private settings: EarSubSettings | null = null;
  private status: LiveTranslateStatus = 'idle';

  private mediaStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private originalGain: GainNode | null = null;
  private dubGain: GainNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private silentSink: GainNode | null = null;

  private ws: WebSocket | null = null;
  private wsReady = false;
  private wsConnecting = false;
  private resumptionHandle: string | undefined;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private statsTimer: number | null = null;
  private lastEmitAt = 0;

  private startedAt = 0;
  private lastTabSoundAt = 0;
  private pausedBySilence = false;
  private lastVoicedOutputAt = 0;
  private nextPlayTime = 0;
  private activePlaybackSources = new Set<AudioBufferSourceNode>();

  private captionRaw = '';
  private sourceRaw = '';
  private lastCaptionAt = 0;

  private inputTokens = 0;
  private outputTokens = 0;
  private errorMessage: string | undefined;

  public async start(msg: OffscreenStartMessage): Promise<LiveTranslateStateSnapshot> {
    await this.stop(false);

    const apiKey = resolveGeminiLiveApiKey(msg.settings);
    if (!apiKey) {
      const errMsg = '未配置 Gemini API Key，请在 EarSub 设置页填写后再开启实时同传。';
      this.emitErrorState(msg.tabId, errMsg);
      throw new Error(errMsg);
    }

    this.running = true;
    this.tabId = msg.tabId;
    this.tabTitle = msg.tabTitle || '';
    this.settings = msg.settings;
    this.status = 'connecting';
    this.errorMessage = undefined;
    this.startedAt = Date.now();
    this.lastTabSoundAt = Date.now();
    this.pausedBySilence = false;
    this.resumptionHandle = undefined;
    this.reconnectAttempts = 0;
    this.captionRaw = '';
    this.sourceRaw = '';
    this.lastCaptionAt = 0;
    this.inputTokens = 0;
    this.outputTokens = 0;
    this.nextPlayTime = 0;
    this.emitState(true);

    try {
      await this.setupAudioPipeline(msg.streamId, msg.settings);
      await this.connectWebSocket(apiKey, msg.settings);

      this.statsTimer = window.setInterval(() => {
        if (!this.running) return;
        if (this.captionRaw && Date.now() - this.lastCaptionAt > CAPTION_CLEAR_MS) {
          this.captionRaw = '';
          this.sourceRaw = '';
          this.emitState(true);
        } else {
          this.emitState(false);
        }
      }, 1000);

      return this.getSnapshot();
    } catch (err) {
      const errText = err instanceof Error ? err.message : String(err);
      await this.stop(false);
      this.emitErrorState(msg.tabId, errText);
      throw new Error(errText);
    }
  }

  public updateSettings(next: EarSubSettings): void {
    this.settings = next;
    if (!this.running || !this.audioCtx) return;

    const now = this.audioCtx.currentTime;
    if (this.originalGain) {
      this.originalGain.gain.setTargetAtTime(
        Math.max(0, Math.min(1, next.playback.originalVolume)),
        now,
        0.04,
      );
    }
    if (this.dubGain) {
      this.dubGain.gain.setTargetAtTime(
        Math.max(0, Math.min(1.5, next.playback.dubVolume)),
        now,
        0.04,
      );
    }
    if (!next.liveTranslate.autoPauseOnSilence && this.pausedBySilence) {
      this.pausedBySilence = false;
      this.lastTabSoundAt = Date.now();
      if (this.wsReady) {
        this.status = 'live';
        this.emitState(true);
      }
    }
  }

  public async stop(broadcastIdle = true): Promise<LiveTranslateStateSnapshot> {
    this.running = false;
    this.wsReady = false;
    this.wsConnecting = false;
    this.pausedBySilence = false;

    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.statsTimer !== null) {
      window.clearInterval(this.statsTimer);
      this.statsTimer = null;
    }

    if (this.ws) {
      const sock = this.ws;
      this.ws = null;
      sock.onopen = null;
      sock.onmessage = null;
      sock.onerror = null;
      sock.onclose = null;
      try {
        if (sock.readyState === WebSocket.OPEN) {
          sock.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
        }
        sock.close(1000, 'Stopped by user');
      } catch {
        // Ignore close errors
      }
    }

    for (const src of this.activePlaybackSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Ignore
      }
    }
    this.activePlaybackSources.clear();

    try {
      this.workletNode?.port.close();
      this.workletNode?.disconnect();
    } catch {
      // Ignore
    }
    this.workletNode = null;

    try {
      this.sourceNode?.disconnect();
      this.originalGain?.disconnect();
      this.dubGain?.disconnect();
      this.silentSink?.disconnect();
    } catch {
      // Ignore
    }
    this.sourceNode = null;
    this.originalGain = null;
    this.dubGain = null;
    this.silentSink = null;

    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore
        }
      }
      this.mediaStream = null;
    }

    if (this.audioCtx) {
      const ctx = this.audioCtx;
      this.audioCtx = null;
      try {
        await ctx.close();
      } catch {
        // Ignore
      }
    }

    this.status = 'idle';
    this.tabId = null;
    this.captionRaw = '';
    this.sourceRaw = '';
    this.errorMessage = undefined;

    const snap = { ...IDLE_LIVE_TRANSLATE_STATE };
    if (broadcastIdle) {
      this.broadcastSnapshot(snap);
    }
    return snap;
  }

  private async setupAudioPipeline(streamId: string, settings: EarSubSettings): Promise<void> {
    const constraints = {
      audio: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: streamId,
        },
      },
      video: false,
    } as unknown as MediaStreamConstraints;

    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    this.mediaStream = stream;

    const [audioTrack] = stream.getAudioTracks();
    if (!audioTrack) {
      throw new Error('未能获取到当前标签页的音频轨道。');
    }
    audioTrack.addEventListener('ended', () => {
      if (this.running) {
        void this.stop(true);
      }
    });

    const audioCtx = new AudioContext();
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume();
    }
    this.audioCtx = audioCtx;

    const workletUrl = chrome.runtime.getURL('live-pcm-worklet.js');
    await audioCtx.audioWorklet.addModule(workletUrl);

    const sourceNode = audioCtx.createMediaStreamSource(stream);
    const originalGain = audioCtx.createGain();
    originalGain.gain.value = Math.max(0, Math.min(1, settings.playback.originalVolume));

    const dubGain = audioCtx.createGain();
    dubGain.gain.value = Math.max(0, Math.min(1.5, settings.playback.dubVolume));

    const silentSink = audioCtx.createGain();
    silentSink.gain.value = 0;

    const workletNode = new AudioWorkletNode(audioCtx, 'earsub-pcm-processor');
    workletNode.port.onmessage = (ev: MessageEvent<{ pcmBuffer: ArrayBuffer; rms: number }>) => {
      if (!this.running || !ev.data?.pcmBuffer) return;
      this.handleCapturedPcmChunk(ev.data.pcmBuffer, ev.data.rms);
    };

    // Route 1: Original tab audio -> user speakers at ducked volume (e.g. 12% or 0%)
    sourceNode.connect(originalGain);
    originalGain.connect(audioCtx.destination);

    // Route 2: Clean raw original tab audio -> AudioWorklet (16kHz PCM) -> muted sink
    sourceNode.connect(workletNode);
    workletNode.connect(silentSink);
    silentSink.connect(audioCtx.destination);

    // Route 3: Gemini 24kHz translated audio -> dubGain -> user speakers
    dubGain.connect(audioCtx.destination);

    this.sourceNode = sourceNode;
    this.originalGain = originalGain;
    this.dubGain = dubGain;
    this.silentSink = silentSink;
    this.workletNode = workletNode;
  }

  private handleCapturedPcmChunk(pcmBuffer: ArrayBuffer, rms: number): void {
    if (!this.settings) return;
    const now = Date.now();
    const hasSound = rms >= TAB_SOUND_RMS_THRESHOLD;

    if (hasSound) {
      this.lastTabSoundAt = now;
      if (this.pausedBySilence) {
        this.pausedBySilence = false;
        if (this.wsReady && this.ws?.readyState === WebSocket.OPEN) {
          this.status = 'live';
          this.emitState(true);
        } else if (!this.ws && !this.wsConnecting && this.running) {
          const apiKey = resolveGeminiLiveApiKey(this.settings);
          if (apiKey) {
            this.status = 'reconnecting';
            this.emitState(true);
            void this.connectWebSocket(apiKey, this.settings).catch(() => {
              if (this.running) this.scheduleReconnect();
            });
          }
        }
      }
    } else if (
      this.settings.liveTranslate.autoPauseOnSilence &&
      !this.pausedBySilence &&
      now - this.lastTabSoundAt > SILENCE_PAUSE_MS
    ) {
      this.pausedBySilence = true;
      if (this.wsReady && this.ws?.readyState === WebSocket.OPEN) {
        try {
          this.ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
        } catch {
          // Ignore send errors
        }
      }
      if (this.status === 'live') {
        this.status = 'paused-silence';
        this.emitState(true);
      }
      return;
    }

    if (this.pausedBySilence) return;
    if (!this.wsReady || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    const bytes = new Uint8Array(pcmBuffer);
    const b64 = bytesToBase64(bytes);
    try {
      this.ws.send(
        JSON.stringify({
          realtimeInput: {
            audio: {
              mimeType: 'audio/pcm;rate=16000',
              data: b64,
            },
          },
        }),
      );
    } catch {
      // Ignore transient send error; onclose will trigger reconnect
    }
  }

  private connectWebSocket(apiKey: string, settings: EarSubSettings): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.running) {
        reject(new Error('Session stopped.'));
        return;
      }

      const url = buildGeminiLiveTranslateWsUrl(apiKey);
      const ws = new WebSocket(url);
      this.ws = ws;
      this.wsReady = false;
      this.wsConnecting = true;

      let settled = false;
      const setupTimeout = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          this.wsConnecting = false;
          try {
            ws.close();
          } catch {
            // Ignore
          }
          reject(new Error('连接 Gemini 4 实时同传超时（请检查网络/代理及 Gemini API Key）。'));
        }
      }, 15000);

      ws.onopen = () => {
        if (!this.running || this.ws !== ws) {
          ws.close();
          return;
        }
        const setupPayload = buildGeminiLiveTranslateSetupMessage(settings, this.resumptionHandle);
        ws.send(JSON.stringify(setupPayload));
      };

      ws.onmessage = async (event: MessageEvent) => {
        if (!this.running || this.ws !== ws) return;
        let text = '';
        try {
          if (typeof event.data === 'string') {
            text = event.data;
          } else if (event.data instanceof Blob) {
            text = await event.data.text();
          } else if (event.data instanceof ArrayBuffer) {
            text = new TextDecoder().decode(event.data);
          } else {
            return;
          }
        } catch {
          return;
        }

        let payload: Record<string, unknown>;
        try {
          payload = JSON.parse(text) as Record<string, unknown>;
        } catch {
          return;
        }

        if (payload.setupComplete !== undefined) {
          if (!settled) {
            settled = true;
            window.clearTimeout(setupTimeout);
            this.wsConnecting = false;
            this.wsReady = true;
            this.reconnectAttempts = 0;
            this.status = this.pausedBySilence ? 'paused-silence' : 'live';
            this.emitState(true);
            resolve();
          }
          return;
        }

        this.handleServerPayload(payload);
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          this.wsConnecting = false;
          window.clearTimeout(setupTimeout);
          reject(new Error('WebSocket 连接失败，请确认网络可直连/代理访问 Google Gemini API。'));
        }
      };

      ws.onclose = (ev: CloseEvent) => {
        window.clearTimeout(setupTimeout);
        const wasCurrent = this.ws === ws;
        if (wasCurrent) {
          this.ws = null;
          this.wsReady = false;
          this.wsConnecting = false;
        }
        if (!settled) {
          settled = true;
          const reason = ev.reason ? `（${ev.reason}）` : '';
          reject(new Error(`Gemini 同传连接被关闭 [code ${ev.code}]${reason}`));
          return;
        }
        if (!this.running || !wasCurrent) return;

        // Fatal auth / invalid argument codes should not spin-retry
        if (ev.code === 1007 || ev.code === 1008 || ev.code === 4003) {
          const reason = ev.reason || `code ${ev.code}`;
          const tabId = this.tabId;
          void this.stop(false).then(() => {
            this.emitErrorState(tabId, `Gemini API 拒绝连接：${reason}`);
          });
          return;
        }

        // If the video is paused/silent, stay asleep cleanly until playback resumes
        if (this.pausedBySilence) {
          this.status = 'paused-silence';
          this.emitState(true);
          return;
        }

        this.scheduleReconnect();
      };
    });
  }

  private handleServerPayload(payload: Record<string, unknown>): void {
    // 1. Session resumption handle update (for seamless >15min sessions)
    const resumption = payload.sessionResumptionUpdate as
      | { newHandle?: string; resumable?: boolean }
      | undefined;
    if (resumption?.newHandle) {
      this.resumptionHandle = resumption.newHandle;
    }

    // 2. Server goAway warning -> proactively reconnect cleanly
    if (payload.goAway) {
      this.scheduleReconnect(100);
      return;
    }

    // 3. Usage billing telemetry
    const usage = payload.usageMetadata as
      | { promptTokenCount?: number; responseTokenCount?: number }
      | undefined;
    if (usage) {
      if (typeof usage.promptTokenCount === 'number') {
        this.inputTokens += usage.promptTokenCount;
      }
      if (typeof usage.responseTokenCount === 'number') {
        this.outputTokens += usage.responseTokenCount;
      }
      this.emitState(false);
    }

    // 4. Server content: transcripts + 24kHz translated audio chunks
    const sc = payload.serverContent as
      | {
          inputTranscription?: { text?: string };
          outputTranscription?: { text?: string };
          modelTurn?: {
            parts?: Array<{
              inlineData?: { mimeType?: string; data?: string };
            }>;
          };
        }
      | undefined;
    if (!sc) return;

    let captionChanged = false;
    if (sc.inputTranscription?.text) {
      this.sourceRaw = (this.sourceRaw + sc.inputTranscription.text).slice(-240);
    }
    if (sc.outputTranscription?.text) {
      this.captionRaw = (this.captionRaw + sc.outputTranscription.text).slice(-240);
      this.lastCaptionAt = Date.now();
      captionChanged = true;
    }

    const parts = sc.modelTurn?.parts;
    if (Array.isArray(parts)) {
      for (const part of parts) {
        const b64 = part.inlineData?.data;
        if (b64) {
          this.enqueuePcm24kAudio(b64);
        }
      }
    }

    if (captionChanged) {
      this.emitState(true);
    }
  }

  private enqueuePcm24kAudio(base64Data: string): void {
    if (!this.audioCtx || !this.dubGain) return;
    const bytes = base64ToBytes(base64Data);
    const sampleCount = Math.floor(bytes.byteLength / 2);
    if (sampleCount <= 0) return;

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const floats = new Float32Array(sampleCount);
    let sumSq = 0;
    for (let i = 0; i < sampleCount; i += 1) {
      const int16 = view.getInt16(i * 2, true);
      sumSq += int16 * int16;
      floats[i] = int16 / 32768;
    }

    const rms = Math.sqrt(sumSq / sampleCount);
    const nowMs = Date.now();
    const isVoiced = rms >= 28;
    if (isVoiced) {
      this.lastVoicedOutputAt = nowMs;
    } else if (nowMs - this.lastVoicedOutputAt > 500) {
      // Skip continuous silent filler chunks when no speech is playing to keep latency razor-low
      return;
    }

    const buffer = this.audioCtx.createBuffer(1, sampleCount, OUTPUT_SAMPLE_RATE);
    buffer.copyToChannel(floats, 0);

    const src = this.audioCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.dubGain);

    const now = this.audioCtx.currentTime;
    // Clamp runaway lag (>1.8s behind live) so audio stays synchronized with the video
    if (this.nextPlayTime < now + 0.02 || this.nextPlayTime > now + 1.8) {
      this.nextPlayTime = now + 0.035;
    }
    src.start(this.nextPlayTime);
    this.nextPlayTime += buffer.duration;

    this.activePlaybackSources.add(src);
    src.onended = () => {
      this.activePlaybackSources.delete(src);
    };
  }

  private scheduleReconnect(delayOverrideMs?: number): void {
    if (!this.running || !this.settings) return;
    if (this.reconnectTimer !== null) return;

    if (this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      const tabId = this.tabId;
      void this.stop(false).then(() => {
        this.emitErrorState(tabId, 'Gemini 实时同传连接中断且重试失败，请重新开启。');
      });
      return;
    }

    this.reconnectAttempts += 1;
    this.status = 'reconnecting';
    this.emitState(true);

    const delayMs = delayOverrideMs ?? Math.min(4000, 600 * this.reconnectAttempts);
    this.reconnectTimer = window.setTimeout(async () => {
      this.reconnectTimer = null;
      if (!this.running || !this.settings) return;
      const apiKey = resolveGeminiLiveApiKey(this.settings);
      if (!apiKey) return;

      // Close old socket if still open (e.g. proactive goAway)
      if (this.ws) {
        const old = this.ws;
        this.ws = null;
        this.wsReady = false;
        old.onclose = null;
        try {
          old.close(1000, 'Proactive reconnect');
        } catch {
          // Ignore
        }
      }

      try {
        await this.connectWebSocket(apiKey, this.settings);
      } catch {
        if (this.running) {
          this.scheduleReconnect();
        }
      }
    }, delayMs);
  }

  private getSnapshot(): LiveTranslateStateSnapshot {
    const cost = estimateGeminiLiveTranslateCost(this.inputTokens, this.outputTokens);
    return {
      status: this.status,
      tabId: this.tabId,
      tabTitle: this.tabTitle,
      model: this.settings?.liveTranslate.model || 'gemini-4-live-translate',
      voiceLabel: this.settings ? buildVoiceLabel(this.settings) : '原声复刻',
      caption: trimRollingCaption(this.captionRaw),
      sourceText: trimRollingCaption(this.sourceRaw, 90),
      elapsedSec: this.startedAt ? Math.max(0, Math.floor((Date.now() - this.startedAt) / 1000)) : 0,
      inputTokens: this.inputTokens,
      outputTokens: this.outputTokens,
      estCny: cost.cny,
      error: this.errorMessage,
    };
  }

  private emitState(force: boolean): void {
    const now = Date.now();
    if (!force && now - this.lastEmitAt < 350) return;
    this.lastEmitAt = now;
    this.broadcastSnapshot(this.getSnapshot());
  }

  private emitErrorState(tabId: number | null, error: string): void {
    this.broadcastSnapshot({
      ...IDLE_LIVE_TRANSLATE_STATE,
      status: 'error',
      tabId,
      error,
    });
  }

  private broadcastSnapshot(state: LiveTranslateStateSnapshot): void {
    chrome.runtime
      .sendMessage({
        type: 'OFFSCREEN_LIVE_STATE',
        state,
      })
      .catch(() => {
        // Ignore if background is momentarily waking up
      });
  }
}

async function testGeminiLiveConnection(
  settings: EarSubSettings,
): Promise<{ ok: true; model: string; latencyMs: number } | { ok: false; error: string }> {
  const apiKey = resolveGeminiLiveApiKey(settings);
  if (!apiKey) {
    return {
      ok: false,
      error: '请先填写 Gemini API Key（留空时仅在上方已填 Gemini TTS / Gemini 翻译 Key 时自动复用）。',
    };
  }
  const model = (settings.liveTranslate.model || 'gemini-4-live-translate').trim();
  const started = Date.now();

  return new Promise((resolve) => {
    let done = false;
    const finish = (
      res: { ok: true; model: string; latencyMs: number } | { ok: false; error: string },
    ) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      try {
        ws.close(1000, 'Connection test complete');
      } catch {
        // Ignore
      }
      resolve(res);
    };

    const ws = new WebSocket(buildGeminiLiveTranslateWsUrl(apiKey));
    const timer = window.setTimeout(() => {
      finish({ ok: false, error: '连接超时（12s），请检查网络或代理设置。' });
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
          finish({ ok: true, model, latencyMs: Date.now() - started });
        } else if (parsed.error) {
          finish({ ok: false, error: JSON.stringify(parsed.error) });
        }
      } catch (err) {
        finish({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    };

    ws.onerror = () => {
      finish({ ok: false, error: 'WebSocket 握手失败，请检查 API Key 与网络连通性。' });
    };

    ws.onclose = (ev: CloseEvent) => {
      if (!done) {
        finish({
          ok: false,
          error: `连接被服务端关闭 [code ${ev.code}]${ev.reason ? `: ${ev.reason}` : ''}`,
        });
      }
    };
  });
}

const engine = new LiveTranslateOffscreenEngine();

chrome.runtime.onMessage.addListener(
  (message: OffscreenInboundMessage, _sender, sendResponse) => {
    if (!message || message.target !== 'offscreen') return false;

    if (message.type === 'OFFSCREEN_START_LIVE') {
      engine
        .start(message)
        .then((state) => sendResponse({ ok: true, state }))
        .catch((err: unknown) =>
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
        );
      return true;
    }

    if (message.type === 'OFFSCREEN_STOP_LIVE') {
      engine
        .stop(true)
        .then((state) => sendResponse({ ok: true, state }))
        .catch((err: unknown) =>
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
        );
      return true;
    }

    if (message.type === 'OFFSCREEN_UPDATE_SETTINGS') {
      engine.updateSettings(message.settings);
      sendResponse({ ok: true });
      return true;
    }

    if (message.type === 'OFFSCREEN_TEST_LIVE_CONNECTION') {
      testGeminiLiveConnection(message.settings)
        .then((res) => sendResponse(res))
        .catch((err: unknown) =>
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
        );
      return true;
    }

    if (message.type === 'OFFSCREEN_SYNTHESIZE_EDGE') {
      synthesizeWithEdgeTts({ text: message.text, voice: message.voice })
        .then((audio) =>
          sendResponse({
            ok: true,
            audioBase64: bytesToBase64(audio.audioBytes),
            mimeType: audio.mimeType,
            provider: audio.provider,
            latencyMs: audio.latencyMs,
          }),
        )
        .catch((err: unknown) =>
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
        );
      return true;
    }

    return false;
  },
);
