import {
  base64ToBytes,
  computeAdaptivePlaybackRate,
  diagnoseError,
  estimateUsageCost,
  formatTtsProviderLabel,
  mergeSubtitleCues,
  type DiagnosticAdvice,
  type EarSubSettings,
  type MergedSegment,
} from '@earsub/core';
import type { SiteAdapter } from '../adapters/types.js';
import {
  sendBackgroundMessage,
  type SynthesizeSegmentResponse,
  type TranscribeViaStudioResponse,
  type TranslateBatchResponse,
} from '../shared/messages.js';
import { resolveLocale } from '../shared/i18n.js';
import {
  isChromeTranslatorSupported,
  prepareChromeTranslatorPair,
  translateWithChromeLocal,
} from '../shared/chromeTranslator.js';
import { speakWithWebSpeech, stopWebSpeech } from '../shared/webSpeech.js';

export type DubbingStatus =
  | 'idle'
  | 'extracting'
  | 'transcribing'
  | 'buffering'
  | 'playing'
  | 'paused'
  | 'no-subtitles'
  | 'error';

export interface DubbingStateSnapshot {
  status: DubbingStatus;
  detail?: string;
  diagnostic?: DiagnosticAdvice;
  activeCaption: string;
  activeRate: number;
  providerLabel?: string;
  edgeFallbackError?: string;
  segmentCount: number;
  currentSegmentIndex: number;
  sessionTokens?: number;
  sessionTtsChars?: number;
  sessionEstCny?: number;
}

interface CachedAudio {
  kind: 'blob' | 'web-speech';
  blobUrl?: string;
  durationSec?: number;
  provider: string;
}

interface SharedVideoCache {
  segments: MergedSegment[];
  translations: Map<number, string>;
  audio: Map<number, CachedAudio>;
}

const STARTUP_BATCH_SIZE = 2;
const TRANSLATE_BATCH_SIZE = 10;
const TRANSLATE_LOOKAHEAD_SEC = 100;
const TTS_LOOKAHEAD_COUNT = 6;
const TTS_CONCURRENCY = 3;
const MAX_CACHED_VIDEOS = 4;

function buildCacheFingerprint(videoKey: string, settings: EarSubSettings): string {
  const voiceKey =
    settings.ttsMode === 'volcengine'
      ? `${settings.volcengine.apiVersion}:${settings.volcengine.customVoiceType || settings.volcengine.voiceType}`
      : settings.ttsMode === 'openai'
        ? `${settings.openaiTts.model}:${settings.openaiTts.customVoice || settings.openaiTts.voice}`
        : settings.ttsMode === 'gemini'
          ? `${settings.geminiTts.model}:${settings.geminiTts.customVoice || settings.geminiTts.voice}`
          : `${settings.freeTts.preferEdge}:${settings.freeTts.edgeVoice}:${settings.freeTts.webSpeechVoice}`;
  const transKey =
    settings.translatorMode === 'openai'
      ? `${settings.llm.presetId}:${settings.llm.model}`
      : settings.translatorMode === 'chrome'
        ? 'chrome'
        : `free:${settings.freeTranslator?.preferChromeLocal !== false ? 'local' : 'online'}`;
  return `${videoKey}|${settings.targetLanguage}|${transKey}|${settings.ttsMode}:${voiceKey}`;
}

function measureAudioDuration(blobUrl: string): Promise<number> {
  return new Promise((resolve) => {
    const probe = new Audio();
    probe.preload = 'metadata';
    const done = (val: number) => {
      probe.onloadedmetadata = null;
      probe.onerror = null;
      probe.src = '';
      resolve(Number.isFinite(val) && val > 0 ? val : 0);
    };
    probe.onloadedmetadata = () => done(probe.duration);
    probe.onerror = () => done(0);
    probe.src = blobUrl;
  });
}

// Persist cache across stop/start toggles within the page tab (LRU-capped to avoid Blob memory leaks)
const sessionCacheStore = new Map<string, SharedVideoCache>();

function revokeCacheBlobs(cache: SharedVideoCache): void {
  for (const entry of cache.audio.values()) {
    if (entry.blobUrl) {
      try {
        URL.revokeObjectURL(entry.blobUrl);
      } catch {
        // Ignore
      }
    }
  }
  cache.audio.clear();
}

function getOrTouchCache(key: string): SharedVideoCache | undefined {
  const existing = sessionCacheStore.get(key);
  if (!existing) return undefined;
  // Refresh LRU recency order
  sessionCacheStore.delete(key);
  sessionCacheStore.set(key, existing);
  return existing;
}

function putCacheWithLru(key: string, cache: SharedVideoCache): void {
  if (sessionCacheStore.has(key)) {
    sessionCacheStore.delete(key);
  }
  sessionCacheStore.set(key, cache);
  while (sessionCacheStore.size > MAX_CACHED_VIDEOS) {
    const oldestKey = sessionCacheStore.keys().next().value;
    if (!oldestKey) break;
    const evicted = sessionCacheStore.get(oldestKey);
    sessionCacheStore.delete(oldestKey);
    if (evicted && evicted !== cache) {
      revokeCacheBlobs(evicted);
    }
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    for (const cache of sessionCacheStore.values()) {
      revokeCacheBlobs(cache);
    }
    sessionCacheStore.clear();
  });
}

export class DubbingSession {
  private readonly video: HTMLVideoElement;
  private readonly adapter: SiteAdapter;
  private settings: EarSubSettings;
  private readonly onStateChange: (snapshot: DubbingStateSnapshot) => void;

  private active = false;
  private destroyed = false;
  private segments: MergedSegment[] = [];
  private cache: SharedVideoCache | null = null;

  private translatingIds = new Set<number>();
  private synthesizingIds = new Set<number>();
  private activeTtsWorkers = 0;
  private consecutiveTranslateFailures = 0;
  private sourceLanguageHint?: string;

  private audioEl: HTMLAudioElement | null = null;
  private speakingSegmentId = -1;
  private speakingSegmentIndex = -1;
  private lastTriggeredSegmentId = -1;
  private lastTriggeredIndex = -1;
  private lastTickTime = 0;
  private tickTimer: number | null = null;
  private activeWebSpeech = false;

  private savedOriginalVolume = 1;
  private savedOriginalMuted = false;
  private sessionInputTokens = 0;
  private sessionOutputTokens = 0;
  private sessionTtsChars = 0;

  private snapshot: DubbingStateSnapshot = {
    status: 'idle',
    activeCaption: '',
    activeRate: 1,
    segmentCount: 0,
    currentSegmentIndex: -1,
  };

  constructor(params: {
    video: HTMLVideoElement;
    adapter: SiteAdapter;
    settings: EarSubSettings;
    onStateChange: (snapshot: DubbingStateSnapshot) => void;
  }) {
    this.video = params.video;
    this.adapter = params.adapter;
    this.settings = params.settings;
    this.onStateChange = params.onStateChange;
  }

  public isActive(): boolean {
    return this.active;
  }

  public getSnapshot(): DubbingStateSnapshot {
    return this.snapshot;
  }

  public updateSettings(next: EarSubSettings): void {
    const prevKey = this.cache ? buildCacheFingerprint(this.adapter.getVideoKey(this.video), this.settings) : '';
    this.settings = next;
    if (!this.active) return;

    this.applyOriginalAudioDucking();
    if (this.audioEl) {
      this.audioEl.volume = this.settings.playback.dubVolume;
    }

    const nextKey = buildCacheFingerprint(this.adapter.getVideoKey(this.video), next);
    if (prevKey && prevKey !== nextKey && this.segments.length > 0) {
      // Engine/voice/language changed while active: switch to a clean cache for new config
      let existing = getOrTouchCache(nextKey);
      if (!existing) {
        existing = {
          segments: this.segments,
          translations: new Map(),
          audio: new Map(),
        };
        putCacheWithLru(nextKey, existing);
      }
      this.cache = existing;
      this.translatingIds.clear();
      this.synthesizingIds.clear();
      this.stopCurrentVoiceover();
      this.lastTriggeredSegmentId = -1;
      this.lastTriggeredIndex = -1;
      this.schedulePrefetch();
    }
  }

  public async start(options?: { useStudioAsr?: boolean }): Promise<void> {
    if (this.active) return;
    this.active = true;
    this.destroyed = false;

    const useStudioAsr = Boolean(options?.useStudioAsr);

    // Create audio element synchronously inside user click gesture to unlock browser autoplay
    this.audioEl = new Audio();
    this.audioEl.volume = this.settings.playback.dubVolume;
    this.audioEl.preservesPitch = true;

    // Warm up Chrome local Translator inside the user gesture window when enabled
    const shouldWarmChrome =
      isChromeTranslatorSupported() &&
      (this.settings.translatorMode === 'chrome' ||
        (this.settings.translatorMode === 'free' &&
          this.settings.freeTranslator?.preferChromeLocal !== false));
    if (shouldWarmChrome) {
      const defaultSrc = this.settings.targetLanguage.startsWith('en') ? 'zh-Hans' : 'en';
      void prepareChromeTranslatorPair({
        targetLanguage: this.settings.targetLanguage,
        sourceLanguage: defaultSrc,
      }).catch(() => {
        // Non-blocking warm-up; errors are handled during actual translation
      });
    }

    this.savedOriginalVolume = this.video.volume;
    this.savedOriginalMuted = this.video.muted;
    const wasPlaying = !this.video.paused;

    this.emit({
      status: useStudioAsr ? 'transcribing' : 'extracting',
      detail: undefined,
      diagnostic: undefined,
      activeCaption: '',
    });

    const videoKey = `${this.adapter.getVideoKey(this.video)}${useStudioAsr ? ':asr' : ''}`;
    const cacheKey = buildCacheFingerprint(videoKey, this.settings);
    let cached = getOrTouchCache(cacheKey);

    if (!cached) {
      let extractedCues;
      if (useStudioAsr) {
        if (wasPlaying) this.video.pause();
        const videoUrl = this.adapter.getShareableVideoUrl(this.video);
        const asrRes = await sendBackgroundMessage<TranscribeViaStudioResponse>({
          type: 'TRANSCRIBE_VIA_STUDIO',
          videoUrl,
        });
        if (!this.active) return;
        if (!asrRes.ok) {
          this.active = false;
          const diag = diagnoseError(asrRes.error);
          this.emit({
            status: 'error',
            detail: diag.rawSanitized,
            diagnostic: diag,
            activeCaption: '',
          });
          return;
        }
        extractedCues = asrRes.cues;
      } else {
        const extracted = await this.adapter.extractSubtitles(
          this.video,
          this.settings.targetLanguage,
        );
        if (!this.active) return;

        if (!extracted.ok) {
          this.active = false;
          const diag = extracted.message ? diagnoseError(extracted.message) : undefined;
          this.emit({
            status: extracted.reason === 'no-subtitles' ? 'no-subtitles' : 'error',
            detail: extracted.message,
            diagnostic: extracted.reason === 'error' ? diag : undefined,
            activeCaption: '',
          });
          return;
        }
        extractedCues = extracted.cues;
        this.sourceLanguageHint = extracted.sourceLanguage;
      }

      const merged = mergeSubtitleCues(extractedCues);
      if (merged.length === 0) {
        this.active = false;
        this.emit({ status: 'no-subtitles', activeCaption: '' });
        return;
      }

      cached = {
        segments: merged,
        translations: new Map(),
        audio: new Map(),
      };
      putCacheWithLru(cacheKey, cached);
    }

    this.cache = cached;
    this.segments = cached.segments;
    this.lastTriggeredSegmentId = -1;
    this.lastTriggeredIndex = -1;
    this.lastTickTime = this.video.currentTime;
    this.consecutiveTranslateFailures = 0;

    this.emit({
      status: 'buffering',
      segmentCount: this.segments.length,
      activeCaption: '',
    });

    // Briefly pause during initial 1-3s first-segment buffering so short X clips don't race ahead
    let pausedForStartup = useStudioAsr && wasPlaying;
    const startIdx = this.findSegmentIndexAt(this.video.currentTime);
    const hasInitialAudio = startIdx >= 0 && cached.audio.has(this.segments[startIdx].id);
    if (wasPlaying && !hasInitialAudio && !pausedForStartup) {
      this.video.pause();
      pausedForStartup = true;
    }

    this.applyOriginalAudioDucking();
    this.bindVideoEvents();

    // Ensure the first upcoming segment is translated & synthesized before resuming
    if (startIdx >= 0) {
      try {
        await this.ensureSegmentReady(startIdx);
      } catch (err) {
        if (!this.active) return;
        const diag = diagnoseError(err);
        this.stop();
        this.emit({
          status: 'error',
          detail: diag.rawSanitized,
          diagnostic: diag,
          activeCaption: '',
        });
        return;
      }
    }

    if (!this.active) return;

    if (pausedForStartup || (!wasPlaying && this.video.currentTime < 1)) {
      this.video.play().catch(() => {
        // User can press play manually if autoplay blocked
      });
    }

    this.emit({
      status: this.video.paused ? 'paused' : 'playing',
      segmentCount: this.segments.length,
    });

    this.schedulePrefetch();
    if (!this.video.paused) {
      this.startClockLoop();
    }
    this.onTick();
  }

  public stop(): void {
    if (!this.active && this.snapshot.status === 'idle') return;
    this.active = false;
    this.destroyed = true;

    this.stopClockLoop();
    this.unbindVideoEvents();
    this.stopCurrentVoiceover();

    if (this.audioEl) {
      this.audioEl.src = '';
      this.audioEl = null;
    }

    // Restore original video volume & mute state
    try {
      this.video.volume = this.savedOriginalVolume;
      this.video.muted = this.savedOriginalMuted;
    } catch {
      // ignore if detached
    }

    this.speakingSegmentId = -1;
    this.speakingSegmentIndex = -1;
    this.lastTriggeredSegmentId = -1;
    this.lastTriggeredIndex = -1;
    this.emit({
      status: 'idle',
      detail: undefined,
      activeCaption: '',
      currentSegmentIndex: -1,
    });
  }

  private emit(partial: Partial<DubbingStateSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...partial };
    this.onStateChange(this.snapshot);
  }

  private emitUsageSnapshot(): void {
    const cost = estimateUsageCost({
      asrProvider: 'soft-subtitles',
      asrMinutes: 0,
      translatorMode: this.settings.translatorMode,
      llmModel: this.settings.llm.model,
      llmInputTokens: this.sessionInputTokens,
      llmOutputTokens: this.sessionOutputTokens,
      ttsMode: this.settings.ttsMode,
      ttsChars: this.sessionTtsChars,
      cloneTrainCount: 0,
    });
    this.emit({
      sessionTokens: this.sessionInputTokens + this.sessionOutputTokens,
      sessionTtsChars: this.sessionTtsChars,
      sessionEstCny: cost.totalCostCny,
    });
  }

  private applyOriginalAudioDucking(): void {
    try {
      const targetVol = Math.max(0, Math.min(1, this.settings.playback.originalVolume));
      if (targetVol <= 0.001) {
        this.video.muted = true;
      } else {
        this.video.muted = false;
        this.video.volume = targetVol;
      }
    } catch {
      // ignore
    }
  }

  private handleVideoPlay = () => {
    if (!this.active) return;
    this.applyOriginalAudioDucking();
    if (this.audioEl && this.audioEl.src && this.audioEl.paused && !this.audioEl.ended) {
      this.audioEl.play().catch(() => {});
    }
    this.emit({ status: 'playing' });
    this.startClockLoop();
    this.schedulePrefetch();
    this.onTick();
  };

  private handleVideoPause = () => {
    if (!this.active) return;
    this.stopClockLoop();
    if (this.audioEl && !this.audioEl.paused) {
      this.audioEl.pause();
    }
    if (this.activeWebSpeech) {
      stopWebSpeech();
      this.activeWebSpeech = false;
    }
    if (this.snapshot.status === 'playing') {
      this.emit({ status: 'paused' });
    }
  };

  private handleVideoSeeking = () => {
    if (!this.active) return;
    this.stopCurrentVoiceover();
    this.lastTriggeredSegmentId = -1;
    this.lastTriggeredIndex = -1;
    this.emit({ activeCaption: '' });
  };

  private handleVideoSeeked = () => {
    if (!this.active) return;
    this.lastTickTime = this.video.currentTime;
    if (!this.video.paused) {
      this.startClockLoop();
    }
    this.schedulePrefetch();
    this.onTick();
  };

  private handleVideoEnded = () => {
    if (!this.active) return;
    this.stopClockLoop();
    this.stopCurrentVoiceover();
    this.lastTriggeredSegmentId = -1;
    this.lastTriggeredIndex = -1;
    this.emit({ activeCaption: '' });
  };

  private handleVideoRateChange = () => {
    if (!this.active) return;
    // Recompute current speaking segment rate cleanly if playing
    if (this.speakingSegmentId >= 0 && this.audioEl && !this.audioEl.paused && this.cache) {
      const idx =
        this.speakingSegmentIndex >= 0 &&
        this.segments[this.speakingSegmentIndex]?.id === this.speakingSegmentId
          ? this.speakingSegmentIndex
          : this.segments.findIndex((s) => s.id === this.speakingSegmentId);
      const seg = idx >= 0 ? this.segments[idx] : undefined;
      const cached = this.cache.audio.get(this.speakingSegmentId);
      if (seg && cached?.durationSec) {
        const rate = computeAdaptivePlaybackRate({
          audioDurationSec: cached.durationSec,
          segmentStartSec: seg.start,
          segmentEndSec: seg.end,
          nextSegmentStartSec: this.segments[idx + 1]?.start,
          basePlaybackRate: this.settings.playback.basePlaybackRate * (this.video.playbackRate || 1),
          maxAdaptiveSpeed:
            this.settings.playback.maxAdaptiveSpeed * (this.video.playbackRate || 1),
        });
        this.audioEl.playbackRate = Math.min(2.0, Math.max(0.5, rate));
        this.emit({ activeRate: rate });
      }
    }
  };

  private bindVideoEvents(): void {
    this.video.addEventListener('play', this.handleVideoPlay);
    this.video.addEventListener('pause', this.handleVideoPause);
    this.video.addEventListener('seeking', this.handleVideoSeeking);
    this.video.addEventListener('seeked', this.handleVideoSeeked);
    this.video.addEventListener('ended', this.handleVideoEnded);
    this.video.addEventListener('ratechange', this.handleVideoRateChange);
  }

  private unbindVideoEvents(): void {
    this.video.removeEventListener('play', this.handleVideoPlay);
    this.video.removeEventListener('pause', this.handleVideoPause);
    this.video.removeEventListener('seeking', this.handleVideoSeeking);
    this.video.removeEventListener('seeked', this.handleVideoSeeked);
    this.video.removeEventListener('ended', this.handleVideoEnded);
    this.video.removeEventListener('ratechange', this.handleVideoRateChange);
  }

  private startClockLoop(): void {
    this.stopClockLoop();
    this.tickTimer = window.setInterval(() => this.onTick(), 100);
  }

  private stopClockLoop(): void {
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  private stopCurrentVoiceover(): void {
    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl.currentTime = 0;
    }
    if (this.activeWebSpeech) {
      stopWebSpeech();
      this.activeWebSpeech = false;
    }
    this.speakingSegmentId = -1;
    this.speakingSegmentIndex = -1;
  }

  private findSegmentIndexAt(timeSec: number): number {
    const n = this.segments.length;
    if (n === 0) return -1;

    // Binary search for the first segment with end + 0.35 >= timeSec
    let lo = 0;
    let hi = n - 1;
    let candidate = n;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (this.segments[mid].end + 0.35 >= timeSec) {
        candidate = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }

    if (candidate >= n) return -1;
    // Check if candidate (or immediate neighbor) covers timeSec, else return upcoming segment
    const seg = this.segments[candidate];
    if (timeSec >= seg.start - 0.15 && timeSec <= seg.end + 0.35) {
      return candidate;
    }
    if (seg.start >= timeSec) {
      return candidate;
    }
    for (let i = candidate + 1; i < n; i++) {
      if (this.segments[i].start >= timeSec) return i;
    }
    return -1;
  }

  private async ensureSegmentReady(startIndex: number): Promise<void> {
    if (!this.cache || startIndex < 0 || startIndex >= this.segments.length) return;
    // Fast 2-sentence startup batch cuts time-to-first-audio by 2-3x while full batch prefetches in parallel
    await this.translateBatchStartingAt(startIndex, STARTUP_BATCH_SIZE, true);
    if (!this.active) return;
    // Kick off background lookahead translation + 2nd segment synthesis while awaiting 1st segment audio
    this.schedulePrefetch();
    await this.synthesizeSingleSegment(this.segments[startIndex]);
  }

  private schedulePrefetch(): void {
    if (!this.active || !this.cache || this.segments.length === 0) return;

    const now = this.video.currentTime;
    const baseIdx = this.findSegmentIndexAt(now);
    if (baseIdx < 0) return;

    // 1. Trigger translation batch for any untranslated segments within lookahead window
    const untranslatedIdx = this.segments.findIndex(
      (seg, idx) =>
        idx >= baseIdx &&
        seg.start <= now + TRANSLATE_LOOKAHEAD_SEC &&
        !this.cache!.translations.has(seg.id) &&
        !this.translatingIds.has(seg.id),
    );
    if (untranslatedIdx !== -1) {
      this.translateBatchStartingAt(untranslatedIdx)
        .then(() => this.schedulePrefetch())
        .catch((err) => {
          console.warn('[EarSub] Prefetch translation error:', err);
          if (!this.active) return;
          const diag = diagnoseError(err);
          this.stop();
          this.emit({
            status: 'error',
            detail: diag.rawSanitized,
            diagnostic: diag,
            activeCaption: '',
          });
        });
    }

    // 2. Synthesize audio for the next N translated segments with bounded concurrency
    for (
      let i = baseIdx;
      i < Math.min(this.segments.length, baseIdx + TTS_LOOKAHEAD_COUNT);
      i++
    ) {
      if (this.activeTtsWorkers >= TTS_CONCURRENCY) break;
      const seg = this.segments[i];
      if (
        this.cache.translations.has(seg.id) &&
        !this.cache.audio.has(seg.id) &&
        !this.synthesizingIds.has(seg.id)
      ) {
        this.synthesizeSingleSegment(seg)
          .then(() => this.schedulePrefetch())
          .catch((err) => {
            console.warn('[EarSub] Prefetch TTS warning:', err);
          });
      }
    }
  }

  private async translateBatchStartingAt(
    startIndex: number,
    maxBatchSize = TRANSLATE_BATCH_SIZE,
    throwOnError = false,
  ): Promise<void> {
    if (!this.cache) return;
    const batch: MergedSegment[] = [];
    for (let i = startIndex; i < this.segments.length && batch.length < maxBatchSize; i++) {
      const seg = this.segments[i];
      if (!this.cache.translations.has(seg.id) && !this.translatingIds.has(seg.id)) {
        batch.push(seg);
      }
    }
    if (batch.length === 0) return;

    for (const seg of batch) this.translatingIds.add(seg.id);
    try {
      const sourceTexts = batch.map((s) => s.sourceText);
      const mode = this.settings.translatorMode;
      const preferChromeLocal = this.settings.freeTranslator?.preferChromeLocal !== false;

      // Mode 1: Explicit Chrome Built-in Local Translator
      if (mode === 'chrome') {
        try {
          const localRes = await translateWithChromeLocal({
            texts: sourceTexts,
            targetLanguage: this.settings.targetLanguage,
            sourceLanguageHint: this.sourceLanguageHint,
            allowDownload: throwOnError,
          });
          this.consecutiveTranslateFailures = 0;
          batch.forEach((seg, idx) => {
            this.cache?.translations.set(seg.id, localRes.translatedTexts[idx] || seg.sourceText);
          });
          return;
        } catch (err) {
          this.consecutiveTranslateFailures += 1;
          const msg = err instanceof Error ? err.message : String(err);
          if (throwOnError || this.consecutiveTranslateFailures >= 2) {
            throw new Error(msg);
          }
          return;
        }
      }

      // Mode 2 (Free auto-switch): Prefer Chrome local when already downloaded & ready
      if (mode === 'free' && preferChromeLocal && isChromeTranslatorSupported()) {
        try {
          const localRes = await translateWithChromeLocal({
            texts: sourceTexts,
            targetLanguage: this.settings.targetLanguage,
            sourceLanguageHint: this.sourceLanguageHint,
            allowDownload: false,
          });
          this.consecutiveTranslateFailures = 0;
          batch.forEach((seg, idx) => {
            this.cache?.translations.set(seg.id, localRes.translatedTexts[idx] || seg.sourceText);
          });
          return;
        } catch {
          // Silently fall through to online free endpoints (Edge / Google / MyMemory)
        }
      }

      const res = await sendBackgroundMessage<TranslateBatchResponse>({
        type: 'TRANSLATE_BATCH',
        texts: sourceTexts,
        durationsSec: batch.map((s) => Math.max(0.8, s.end - s.start)),
        settingsOverride: this.settings,
      });

      if (!res.ok) {
        // Mode 2 (Free auto-switch): If online endpoints failed (e.g. 429), try Chrome local as last resort
        if (mode === 'free' && !preferChromeLocal && isChromeTranslatorSupported()) {
          try {
            const localRes = await translateWithChromeLocal({
              texts: sourceTexts,
              targetLanguage: this.settings.targetLanguage,
              sourceLanguageHint: this.sourceLanguageHint,
              allowDownload: false,
            });
            this.consecutiveTranslateFailures = 0;
            batch.forEach((seg, idx) => {
              this.cache?.translations.set(seg.id, localRes.translatedTexts[idx] || seg.sourceText);
            });
            return;
          } catch {
            // Keep original online error below
          }
        }

        this.consecutiveTranslateFailures += 1;
        const diag = diagnoseError(res.error);
        // Never silently swallow startup failures or repeated translation failures as untranslated English
        if (throwOnError || diag.fatalForBatch || this.consecutiveTranslateFailures >= 2) {
          throw new Error(res.error);
        }
        // Single transient mid-video glitch: leave segment uncached for retry on next tick instead of poisoning cache
        return;
      }

      this.consecutiveTranslateFailures = 0;
      batch.forEach((seg, idx) => {
        const translated = res.translatedTexts[idx] || seg.sourceText;
        this.cache?.translations.set(seg.id, translated);
      });
      if (res.usage) {
        this.sessionInputTokens += res.usage.inputTokens;
        this.sessionOutputTokens += res.usage.outputTokens;
        this.emitUsageSnapshot();
      }
    } finally {
      for (const seg of batch) this.translatingIds.delete(seg.id);
    }
  }

  private async synthesizeSingleSegment(seg: MergedSegment): Promise<void> {
    if (!this.cache) return;
    if (this.cache.audio.has(seg.id) || this.synthesizingIds.has(seg.id)) return;
    const text = this.cache.translations.get(seg.id);
    if (!text) return;

    this.synthesizingIds.add(seg.id);
    this.activeTtsWorkers++;
    try {
      const res = await sendBackgroundMessage<SynthesizeSegmentResponse>({
        type: 'SYNTHESIZE_SEGMENT',
        text,
        settingsOverride: this.settings,
      });

      if (!res.ok) {
        const diag = diagnoseError(res.error);
        if (diag.fatalForBatch) {
          throw new Error(res.error);
        }
        // Non-fatal TTS glitch during live playback: gracefully fall back to browser voice for this line
        this.cache.audio.set(seg.id, {
          kind: 'web-speech',
          provider: 'web-speech',
        });
        return;
      }

      if (res.fallbackToWebSpeech || !res.audioBase64) {
        this.cache.audio.set(seg.id, {
          kind: 'web-speech',
          provider: 'web-speech',
        });
        if (res.edgeError && this.snapshot.edgeFallbackError !== res.edgeError) {
          this.emit({ edgeFallbackError: res.edgeError });
        }
        return;
      }
      if (this.snapshot.edgeFallbackError) {
        this.emit({ edgeFallbackError: undefined });
      }

      const bytes = base64ToBytes(res.audioBase64);
      const blob = new Blob([bytes.buffer as ArrayBuffer], {
        type: res.mimeType || 'audio/mpeg',
      });
      const blobUrl = URL.createObjectURL(blob);
      const durationSec = await measureAudioDuration(blobUrl);

      this.cache.audio.set(seg.id, {
        kind: 'blob',
        blobUrl,
        durationSec,
        provider: res.provider,
      });
      this.sessionTtsChars += text.length;
      this.emitUsageSnapshot();
    } finally {
      this.synthesizingIds.delete(seg.id);
      this.activeTtsWorkers = Math.max(0, this.activeTtsWorkers - 1);
    }
  }

  private isCurrentlySpeaking(): boolean {
    if (this.activeWebSpeech) return true;
    return Boolean(this.audioEl && !this.audioEl.paused && !this.audioEl.ended && this.speakingSegmentId >= 0);
  }

  private onTick(): void {
    if (!this.active || this.destroyed || !this.cache || this.segments.length === 0) return;

    const now = this.video.currentTime;

    // Detect Twitter/X automatic video loop (time jumped backwards without seek event)
    if (now < this.lastTickTime - 1.5) {
      this.stopCurrentVoiceover();
      this.lastTriggeredSegmentId = -1;
      this.lastTriggeredIndex = -1;
      this.emit({ activeCaption: '' });
    }
    this.lastTickTime = now;

    // Keep original volume ducked (Twitter feed sometimes resets volume/muted on replay)
    if (!this.video.paused) {
      const targetVol = this.settings.playback.originalVolume;
      if (targetVol <= 0.001 && !this.video.muted) {
        this.video.muted = true;
      } else if (targetVol > 0.001 && (this.video.muted || Math.abs(this.video.volume - targetVol) > 0.04)) {
        this.video.muted = false;
        this.video.volume = targetVol;
      }
    }

    if (this.video.paused) return;

    this.schedulePrefetch();

    // STRICT ZERO-OVERLAP & ZERO-CUTOFF RULE:
    // Never overlap two voices and never cut off an unfinished sentence mid-word!
    // Always let the current sentence finish cleanly; upcoming pauses & gentle adaptive speed catch up naturally.
    if (this.isCurrentlySpeaking()) {
      return;
    }

    // Prefer the next sequential unplayed segment (O(1) cursor!) if it is already due and not wildly stale (>6s behind)
    let dueIndex = -1;
    if (this.lastTriggeredSegmentId >= 0) {
      const lastIdx =
        this.lastTriggeredIndex >= 0 &&
        this.segments[this.lastTriggeredIndex]?.id === this.lastTriggeredSegmentId
          ? this.lastTriggeredIndex
          : this.segments.findIndex((s) => s.id === this.lastTriggeredSegmentId);
      const nextIdx = lastIdx + 1;
      if (nextIdx >= 0 && nextIdx < this.segments.length) {
        const nextSeg = this.segments[nextIdx];
        if (now >= nextSeg.start - 0.12 && now <= nextSeg.end + 6.0) {
          dueIndex = nextIdx;
        }
      }
    }

    // Otherwise locate the segment matching current playback time via O(log N) binary search
    if (dueIndex === -1) {
      const idx = this.findSegmentIndexAt(now);
      if (idx >= 0) {
        const seg = this.segments[idx];
        if (now >= seg.start - 0.12 && now <= seg.end + 0.6) {
          dueIndex = idx;
        }
      }
    }

    if (dueIndex === -1) {
      // Clear caption during long silent gaps once audio finished
      if (this.snapshot.activeCaption) {
        this.emit({ activeCaption: '' });
      }
      return;
    }

    const dueSeg = this.segments[dueIndex];
    if (dueSeg.id === this.lastTriggeredSegmentId) return;

    const translatedText = this.cache.translations.get(dueSeg.id);
    const audioEntry = this.cache.audio.get(dueSeg.id);
    if (!translatedText || !audioEntry) {
      // Show translated text immediately if ready while audio finishes synthesizing
      if (translatedText && this.snapshot.activeCaption !== translatedText) {
        this.emit({ activeCaption: translatedText });
      }
      return;
    }

    this.playSegment(dueIndex, dueSeg, translatedText, audioEntry);
  }

  private playSegment(
    idx: number,
    seg: MergedSegment,
    translatedText: string,
    audioEntry: CachedAudio,
  ): void {
    this.lastTriggeredSegmentId = seg.id;
    this.lastTriggeredIndex = idx;
    this.speakingSegmentId = seg.id;
    this.speakingSegmentIndex = idx;

    const videoRate = this.video.playbackRate || 1;
    const baseRate = this.settings.playback.basePlaybackRate * videoRate;
    const maxSpeed = this.settings.playback.maxAdaptiveSpeed * videoRate;

    const isZhUi = resolveLocale(this.settings.uiLanguage) === 'zh-CN';
    const providerLabel =
      audioEntry.provider === 'edge'
        ? 'Edge'
        : audioEntry.provider === 'web-speech'
          ? 'System'
          : formatTtsProviderLabel(this.settings, isZhUi);

    if (audioEntry.kind === 'web-speech' || !audioEntry.blobUrl || !this.audioEl) {
      // Estimate duration (~0.21s per CJK char vs ~0.068s per Latin/space char) for Web Speech rate
      const isCjkTarget =
        this.settings.targetLanguage.startsWith('zh') ||
        this.settings.targetLanguage === 'ja-JP' ||
        this.settings.targetLanguage === 'ko-KR';
      const estDuration = Math.max(0.8, translatedText.length * (isCjkTarget ? 0.21 : 0.068));
      const rate = computeAdaptivePlaybackRate({
        audioDurationSec: estDuration,
        segmentStartSec: seg.start,
        segmentEndSec: seg.end,
        nextSegmentStartSec: this.segments[idx + 1]?.start,
        basePlaybackRate: baseRate,
        maxAdaptiveSpeed: maxSpeed,
      });

      this.activeWebSpeech = true;
      this.emit({
        status: 'playing',
        activeCaption: translatedText,
        activeRate: rate,
        providerLabel,
        currentSegmentIndex: idx,
      });

      speakWithWebSpeech({
        text: translatedText,
        targetLanguage: this.settings.targetLanguage,
        voiceName: this.settings.freeTts.webSpeechVoice || undefined,
        rate,
        volume: this.settings.playback.dubVolume,
      })
        .catch(() => {})
        .finally(() => {
          if (this.speakingSegmentId === seg.id) {
            this.activeWebSpeech = false;
            this.speakingSegmentId = -1;
          }
        });
      return;
    }

    // Account for any slight lag since seg.start so adaptive speed smoothly catches up during pauses
    const effectiveStartSec = Math.max(seg.start, this.video.currentTime);
    const effectiveEndSec = Math.max(effectiveStartSec + 0.6, seg.end);

    const rate = computeAdaptivePlaybackRate({
      audioDurationSec: audioEntry.durationSec || 0,
      segmentStartSec: effectiveStartSec,
      segmentEndSec: effectiveEndSec,
      nextSegmentStartSec: this.segments[idx + 1]?.start,
      basePlaybackRate: baseRate,
      maxAdaptiveSpeed: maxSpeed,
    });

    const el = this.audioEl;
    el.pause();
    el.src = audioEntry.blobUrl;
    el.volume = this.settings.playback.dubVolume;
    el.playbackRate = Math.min(2.0, Math.max(0.5, rate));
    el.preservesPitch = true;

    el.onended = () => {
      if (this.speakingSegmentId === seg.id) {
        this.speakingSegmentId = -1;
      }
    };

    this.emit({
      status: 'playing',
      activeCaption: translatedText,
      activeRate: rate,
      providerLabel,
      currentSegmentIndex: idx,
    });

    el.play().catch((err) => {
      console.warn('[EarSub] Audio playback error:', err);
    });
  }
}
