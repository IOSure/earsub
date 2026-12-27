import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDatedFilenameBase,
  computeAdaptivePlaybackRate,
  DEFAULT_SETTINGS,
  diagnoseError,
  estimateUsageCost,
  mergeSubtitleCues,
  parseVttOrSrt,
  randomUuid,
  summarizeVideoTitle,
  synthesizeSpeech,
  transcribeWithOpenAi,
  transcribeWithVolcengineFlash,
  translateTexts,
  translateWithFreeFallback,
  uploadVoiceCloneSample,
  waitForVoiceCloneReady,
  type AsrMode,
  type DiagnosticAdvice,
  type EarSubSettings,
  type EstimatedCostBreakdown,
  type MergedSegment,
  type SubtitleCue,
  type TtsMode,
  type UsageMetrics,
  type VoiceCloneProvider,
} from '@earsub/core';
import {
  assembleTimelineWav,
  decodeSegmentToPcm24k,
  extractFullAudioMp3,
  extractSpeakerSampleWav,
  MIX_SAMPLE_RATE,
  pickBestSpeechWindow,
  probeMediaDuration,
  remuxMp4WithDefaultSubtitles,
  renderFinalOutputs,
  runCommandAsync,
  sliceAudioForCloudAsr,
  writeSrtFile,
  type PlacedSegmentTiming,
  type PositionedSegmentPcm,
} from './audioMixer.js';
import { syncOutputsToClouds, type CloudSyncResult } from './cloudSync.js';
import type { StudioEnvironment } from './env.js';
import { synthesizeSegmentsWithLocalMlxClone } from './localVoiceClone.js';
import { transcribeWithLocalWhisper } from './localWhisper.js';

export type StudioJobStage =
  | 'queued'
  | 'downloading'
  | 'transcribing'
  | 'translating'
  | 'cloning'
  | 'synthesizing'
  | 'mixing'
  | 'syncing'
  | 'done'
  | 'error';

export interface StudioJobOutput {
  mp4File?: string;
  mp3File?: string;
  srtFile?: string;
  durationSec?: number;
  segmentCount?: number;
  subtitleSource?: string;
  clonedSpeakerId?: string;
  skippedTranslateCount?: number;
  skippedTtsCount?: number;
  usage?: UsageMetrics;
  cost?: EstimatedCostBreakdown;
  cloudSync?: CloudSyncResult;
}

export interface StudioJobRecord {
  id: string;
  url: string;
  title: string;
  stage: StudioJobStage;
  progress: number; // 0..100
  asrMode: AsrMode;
  ttsMode?: TtsMode;
  forceAsr: boolean;
  cloneOriginalVoice: boolean;
  cloneProvider?: VoiceCloneProvider;
  syncIcloud: boolean;
  syncGdrive: boolean;
  outputMp4: boolean;
  outputMp3: boolean;
  embedSubtitles: boolean;
  burnSubtitles?: boolean;
  useColabCloud?: boolean;
  colabGpu?: string;
  createdAt: string;
  updatedAt: string;
  error?: string;
  diagnostic?: DiagnosticAdvice;
  logs: string[];
  outputDir: string;
  output?: StudioJobOutput;
}

export interface CreateJobInput {
  url: string;
  settings?: Partial<EarSubSettings>;
  asrMode?: AsrMode;
  ttsMode?: TtsMode;
  forceAsr?: boolean;
  cloneOriginalVoice?: boolean;
  cloneProvider?: VoiceCloneProvider;
  syncIcloud?: boolean;
  syncGdrive?: boolean;
  outputMp4?: boolean;
  outputMp3?: boolean;
  embedSubtitles?: boolean;
  burnSubtitles?: boolean;
  useColabCloud?: boolean;
  colabGpu?: string;
}

export interface QuickTranscribeInput {
  url: string;
  asrMode?: AsrMode;
  settings?: Partial<EarSubSettings>;
}

const STUDIO_HOME = path.join(os.homedir(), '.earsub-studio');
const JOBS_DB_PATH = path.join(STUDIO_HOME, 'jobs.json');
const SETTINGS_DB_PATH = path.join(STUDIO_HOME, 'settings.json');
const OUTPUTS_ROOT = path.join(STUDIO_HOME, 'outputs');
const ASR_CACHE_ROOT = path.join(STUDIO_HOME, 'asr-cache');

function deepMergeSettings(
  base: EarSubSettings,
  override?: Partial<EarSubSettings>,
): EarSubSettings {
  if (!override) return structuredClone(base);
  return {
    ...base,
    ...override,
    freeTranslator: { ...base.freeTranslator, ...(override.freeTranslator ?? {}) },
    llm: { ...base.llm, ...(override.llm ?? {}) },
    volcengine: { ...base.volcengine, ...(override.volcengine ?? {}) },
    openaiTts: { ...base.openaiTts, ...(override.openaiTts ?? {}) },
    geminiTts: { ...base.geminiTts, ...(override.geminiTts ?? {}) },
    liveTranslate: { ...base.liveTranslate, ...(override.liveTranslate ?? {}) },
    freeTts: { ...base.freeTts, ...(override.freeTts ?? {}) },
    playback: { ...base.playback, ...(override.playback ?? {}) },
    asr: {
      ...base.asr,
      ...(override.asr ?? {}),
      openai: { ...base.asr.openai, ...(override.asr?.openai ?? {}) },
      volcengine: { ...base.asr.volcengine, ...(override.asr?.volcengine ?? {}) },
      localWhisper: { ...base.asr.localWhisper, ...(override.asr?.localWhisper ?? {}) },
    },
    voiceClone: { ...base.voiceClone, ...(override.voiceClone ?? {}) },
    studio: { ...base.studio, ...(override.studio ?? {}) },
  };
}

function sanitizeFileSlug(input: string): string {
  const cleaned = input
    .replace(/[\\/:*?"<>|#%{}[\]^`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64);
  return cleaned || `video_${Date.now()}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class StudioManager {
  private readonly env: StudioEnvironment;
  private jobs: StudioJobRecord[] = [];
  private settings: EarSubSettings = structuredClone(DEFAULT_SETTINGS);
  private runningJobIds = new Set<string>();
  private runningControllers = new Map<string, AbortController>();

  constructor(env: StudioEnvironment) {
    this.env = env;
    fs.mkdirSync(STUDIO_HOME, { recursive: true });
    fs.mkdirSync(OUTPUTS_ROOT, { recursive: true });
    fs.mkdirSync(ASR_CACHE_ROOT, { recursive: true });
    this.loadState();
  }

  public getSettings(): EarSubSettings {
    return this.settings;
  }

  public updateSettings(patch: Partial<EarSubSettings>): EarSubSettings {
    this.settings = deepMergeSettings(this.settings, patch);
    fs.writeFileSync(SETTINGS_DB_PATH, JSON.stringify(this.settings, null, 2), 'utf8');
    return this.settings;
  }

  public listJobs(): StudioJobRecord[] {
    return this.jobs;
  }

  public getJob(id: string): StudioJobRecord | undefined {
    return this.jobs.find((j) => j.id === id);
  }

  public deleteJob(id: string): boolean {
    const idx = this.jobs.findIndex((j) => j.id === id);
    if (idx === -1) return false;
    const [removed] = this.jobs.splice(idx, 1);
    try {
      if (removed.outputDir && removed.outputDir.startsWith(OUTPUTS_ROOT)) {
        fs.rmSync(removed.outputDir, { recursive: true, force: true });
      }
    } catch {
      // ignore fs cleanup errors
    }
    this.saveJobs();
    return true;
  }

  /**
   * Resumes an existing paused/errored job IN PLACE from its saved disk checkpoints
   * (reusing downloaded video, ASR segments, translated lines, and synthesized MP3 clips!).
   */
  public async resyncJobToClouds(id: string): Promise<StudioJobRecord> {
    const job = this.getJob(id);
    if (!job || !job.output) {
      throw new Error('Completed job outputs not found.');
    }
    const mp4Path = job.output.mp4File ? path.join(job.outputDir, job.output.mp4File) : undefined;
    const mp3Path = job.output.mp3File ? path.join(job.outputDir, job.output.mp3File) : undefined;
    const srtPath = job.output.srtFile ? path.join(job.outputDir, job.output.srtFile) : undefined;

    // Refresh embedded MP4 subtitle flags (default+forced for Apple iPad Files App) in <1s
    // Skip if subtitles were already burned directly into the video frames to prevent double subs
    if (
      !job.burnSubtitles &&
      mp4Path &&
      srtPath &&
      this.env.ffmpegPath &&
      fs.existsSync(mp4Path) &&
      fs.existsSync(srtPath)
    ) {
      this.logJob(job, 'Refreshing MP4 default Chinese subtitle track for iPad Files App...');
      await remuxMp4WithDefaultSubtitles(this.env.ffmpegPath, mp4Path, srtPath);
    }

    const files = [mp4Path, mp3Path].filter((f): f is string => Boolean(f && fs.existsSync(f)));

    if (files.length === 0) {
      throw new Error('No output media files found to sync.');
    }

    this.logJob(job, 'Re-syncing completed media files to cloud drives...');
    const cloudSync = await syncOutputsToClouds({
      files,
      syncIcloud: job.syncIcloud,
      syncGdrive: job.syncGdrive,
      env: this.env,
      onLog: (line) => this.logJob(job, line),
    });
    job.output.cloudSync = cloudSync;
    for (const w of cloudSync.warnings) {
      this.logJob(job, `Warning: ${w}`);
    }
    this.saveJobs();
    return job;
  }

  public cancelJob(id: string): StudioJobRecord {
    const job = this.getJob(id);
    if (!job) {
      throw new Error('Job not found.');
    }
    const ctrl = this.runningControllers.get(job.id);
    if (ctrl) {
      ctrl.abort();
      this.runningControllers.delete(job.id);
    }
    if (job.stage !== 'done') {
      job.stage = 'error';
      job.error = '已手动暂停（已完成进度已自动保存在断点中，可随时继续或更换配音引擎）。';
      job.diagnostic = undefined;
      this.logJob(job, '任务已手动暂停，已完成的分段文件已安全保留。');
    }
    return job;
  }

  public resumeJob(
    id: string,
    override?: { ttsMode?: TtsMode; cloneOriginalVoice?: boolean; cloneProvider?: VoiceCloneProvider },
  ): StudioJobRecord {
    const job = this.getJob(id);
    if (!job) {
      throw new Error('Job not found.');
    }
    if (this.runningJobIds.has(job.id)) {
      return job;
    }

    // If user chose to switch voice engine on resume, clear only partial TTS clips
    // (keeping downloaded video, ASR/subtitles, and all translated lines intact!)
    if (override && (override.ttsMode !== undefined || override.cloneOriginalVoice !== undefined)) {
      const voiceChanged =
        (override.ttsMode !== undefined && override.ttsMode !== job.ttsMode) ||
        (override.cloneOriginalVoice !== undefined &&
          override.cloneOriginalVoice !== job.cloneOriginalVoice) ||
        (override.cloneProvider !== undefined && override.cloneProvider !== job.cloneProvider);

      if (voiceChanged) {
        const ttsDir = path.join(job.outputDir, 'work', 'tts');
        if (fs.existsSync(ttsDir)) {
          fs.rmSync(ttsDir, { recursive: true, force: true });
        }
        const cloneMarker = path.join(job.outputDir, 'work', 'cloned_voice.json');
        if (fs.existsSync(cloneMarker)) fs.rmSync(cloneMarker, { force: true });
      }
      if (override.ttsMode !== undefined) job.ttsMode = override.ttsMode;
      if (override.cloneOriginalVoice !== undefined) {
        job.cloneOriginalVoice = override.cloneOriginalVoice;
      }
      if (override.cloneProvider !== undefined) job.cloneProvider = override.cloneProvider;
    }

    job.error = undefined;
    job.diagnostic = undefined;
    job.stage = 'queued';
    this.logJob(job, '--- 从断点继续运行（复用已下载视频与已完成译文/分段） ---');

    this.launchJob(job, structuredClone(this.settings));
    return job;
  }

  public createAndRunJob(input: CreateJobInput): StudioJobRecord {
    const url = input.url?.trim();
    if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) {
      throw new Error('Please provide a valid http(s) video URL.');
    }

    if (input.settings) {
      this.updateSettings(input.settings);
    }

    const effectiveSettings = this.settings;
    const id = randomUuid().slice(0, 8);
    const outputDir = path.join(OUTPUTS_ROOT, id);
    fs.mkdirSync(outputDir, { recursive: true });

    const nowIso = new Date().toISOString();
    const job: StudioJobRecord = {
      id,
      url,
      title: url,
      stage: 'queued',
      progress: 0,
      asrMode: input.asrMode ?? effectiveSettings.asr.mode,
      ttsMode: input.ttsMode,
      forceAsr: Boolean(input.forceAsr),
      cloneOriginalVoice:
        input.cloneOriginalVoice ??
        (effectiveSettings.voiceClone.enabled && effectiveSettings.studio.cloneOriginalVoice),
      cloneProvider: input.cloneProvider ?? effectiveSettings.voiceClone.provider ?? 'local-mlx',
      syncIcloud: input.syncIcloud ?? effectiveSettings.studio.syncIcloud,
      syncGdrive: input.syncGdrive ?? effectiveSettings.studio.syncGdrive,
      outputMp4: input.outputMp4 ?? effectiveSettings.studio.outputMp4,
      outputMp3: input.outputMp3 ?? effectiveSettings.studio.outputMp3,
      embedSubtitles: input.embedSubtitles ?? effectiveSettings.studio.embedSubtitles,
      burnSubtitles: input.burnSubtitles ?? effectiveSettings.studio.burnSubtitles,
      useColabCloud: input.useColabCloud ?? Boolean(effectiveSettings.studio.useColabCloud),
      colabGpu: input.colabGpu ?? effectiveSettings.studio.colabGpu ?? 'auto',
      createdAt: nowIso,
      updatedAt: nowIso,
      logs: [`Job ${id} queued for ${url}`],
      outputDir,
    };

    this.jobs.unshift(job);
    this.saveJobs();
    this.launchJob(job, structuredClone(effectiveSettings));
    return job;
  }

  /**
   * Lightweight audio-only ASR endpoint used by the Chrome extension to dub
   * uncaptioned videos DIRECTLY inside the active browser tab (without cloud export!).
   */
  public async quickTranscribeUrl(
    input: QuickTranscribeInput,
  ): Promise<{ cues: SubtitleCue[]; provider: AsrMode; cached: boolean }> {
    const url = input.url?.trim();
    if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) {
      throw new Error('Please provide a valid video URL.');
    }
    if (input.settings) {
      this.updateSettings(input.settings);
    }
    if (!this.env.ytDlpPath || !this.env.ffmpegPath) {
      throw new Error('yt-dlp or ffmpeg is unavailable in EarSub Studio.');
    }

    const effectiveSettings = this.settings;
    const asrMode = input.asrMode ?? effectiveSettings.asr.mode;
    const cacheKey = crypto.createHash('sha256').update(`${url}|${asrMode}`).digest('hex').slice(0, 20);
    const cacheFile = path.join(ASR_CACHE_ROOT, `${cacheKey}.json`);

    if (fs.existsSync(cacheFile)) {
      try {
        const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8')) as { cues?: SubtitleCue[] };
        if (Array.isArray(cached.cues) && cached.cues.length > 0) {
          return { cues: cached.cues, provider: asrMode, cached: true };
        }
      } catch {
        // regenerate cache
      }
    }

    const tmpDir = path.join(ASR_CACHE_ROOT, `tmp_${randomUuid().slice(0, 8)}`);
    fs.mkdirSync(tmpDir, { recursive: true });
    try {
      const audioTemplate = path.join(tmpDir, 'audio.%(ext)s');
      await runCommandAsync(this.env.ytDlpPath, [
        '--no-playlist',
        '--ffmpeg-location',
        path.dirname(this.env.ffmpegPath),
        '-x',
        '--audio-format',
        'mp3',
        '--audio-quality',
        '6',
        '-o',
        audioTemplate,
        url,
      ]);

      const rawAudioFile = fs
        .readdirSync(tmpDir)
        .find((f) => f.startsWith('audio.') && /\.(mp3|m4a|opus|webm|wav)$/i.test(f));
      if (!rawAudioFile) {
        throw new Error('Failed to download audio track for transcription.');
      }

      const compactAudio = path.join(tmpDir, 'speech_16k.mp3');
      await extractFullAudioMp3(this.env.ffmpegPath, path.join(tmpDir, rawAudioFile), compactAudio);

      const cues = await this.runAsrOnAudio({
        audioPath: compactAudio,
        workDir: tmpDir,
        asrMode,
        settings: effectiveSettings,
      });

      if (cues.length === 0) {
        throw new Error('No speech was detected in this video.');
      }

      fs.writeFileSync(cacheFile, JSON.stringify({ url, asrMode, cues }, null, 2), 'utf8');
      return { cues, provider: asrMode, cached: false };
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  private launchJob(job: StudioJobRecord, settings: EarSubSettings): void {
    const controller = new AbortController();
    this.runningJobIds.add(job.id);
    this.runningControllers.set(job.id, controller);
    this.executeJob(job, settings, controller.signal)
      .catch((err) => {
        if (controller.signal.aborted || (err instanceof Error && err.message === 'JOB_CANCELLED')) {
          return;
        }
        this.failJob(job, err);
      })
      .finally(() => {
        this.runningJobIds.delete(job.id);
        this.runningControllers.delete(job.id);
      });
  }

  private loadState(): void {
    try {
      if (fs.existsSync(SETTINGS_DB_PATH)) {
        const raw = JSON.parse(fs.readFileSync(SETTINGS_DB_PATH, 'utf8')) as Partial<EarSubSettings>;
        this.settings = deepMergeSettings(DEFAULT_SETTINGS, raw);
      }
    } catch {
      this.settings = structuredClone(DEFAULT_SETTINGS);
    }

    try {
      if (fs.existsSync(JOBS_DB_PATH)) {
        const raw = JSON.parse(fs.readFileSync(JOBS_DB_PATH, 'utf8')) as StudioJobRecord[];
        if (Array.isArray(raw)) {
          this.jobs = raw.map((j) =>
            j.stage !== 'done' && j.stage !== 'error'
              ? {
                  ...j,
                  stage: 'error',
                  error: 'Studio restarted while job was running.',
                  diagnostic: diagnoseError('Studio restarted while job was running.'),
                }
              : j,
          );
        }
      }
    } catch {
      this.jobs = [];
    }
  }

  private saveJobs(): void {
    try {
      fs.writeFileSync(JOBS_DB_PATH, JSON.stringify(this.jobs.slice(0, 60), null, 2), 'utf8');
    } catch {
      // ignore
    }
  }

  private logJob(job: StudioJobRecord, line: string): void {
    const stamp = new Date().toLocaleTimeString('en-GB', { hour12: false });
    job.logs.push(`[${stamp}] ${line}`);
    if (job.logs.length > 180) {
      job.logs = job.logs.slice(-180);
    }
    job.updatedAt = new Date().toISOString();
    this.saveJobs();
  }

  private setStage(job: StudioJobRecord, stage: StudioJobStage, progress: number, note?: string): void {
    job.stage = stage;
    job.progress = progress;
    if (note) this.logJob(job, note);
    else {
      job.updatedAt = new Date().toISOString();
      this.saveJobs();
    }
  }

  private failJob(job: StudioJobRecord, err: unknown): void {
    const diagnostic = diagnoseError(err);
    job.stage = 'error';
    job.error = diagnostic.rawSanitized;
    job.diagnostic = diagnostic;
    this.logJob(job, `PAUSED (${diagnostic.titleZh}): ${diagnostic.rawSanitized}`);
  }

  private async runAsrOnAudio(params: {
    audioPath: string;
    workDir: string;
    asrMode: AsrMode;
    settings: EarSubSettings;
    onLog?: (line: string) => void;
    onProgress?: (ratio: number) => void;
  }): Promise<SubtitleCue[]> {
    const { audioPath, workDir, asrMode, settings, onLog, onProgress } = params;
    const ffmpegPath = this.env.ffmpegPath!;

    if (asrMode === 'local-whisper') {
      return transcribeWithLocalWhisper({
        audioPath,
        outDir: path.join(workDir, 'whisper'),
        ffmpegPath,
        config: settings.asr.localWhisper,
        localWhisperEnv: this.env.localWhisper,
        onLog,
      });
    }

    const cues: SubtitleCue[] = [];
    if (asrMode === 'openai') {
      const chunks = await sliceAudioForCloudAsr(
        ffmpegPath,
        audioPath,
        path.join(workDir, 'asr_chunks'),
        600,
      );
      onLog?.(`Sending ${chunks.length} audio chunk(s) to OpenAI ASR...`);
      for (let i = 0; i < chunks.length; i++) {
        const bytes = new Uint8Array(fs.readFileSync(chunks[i].filePath));
        const res = await transcribeWithOpenAi({
          audioBytes: bytes,
          fileName: path.basename(chunks[i].filePath),
          offsetSec: chunks[i].offsetSec,
          config: settings.asr.openai,
          fallbackApiKey:
            settings.llm.presetId === 'openai' ? settings.llm.apiKey : settings.openaiTts.apiKey,
        });
        cues.push(...res.cues);
        onProgress?.((i + 1) / chunks.length);
        onLog?.(`OpenAI ASR chunk ${i + 1}/${chunks.length} done (${res.cues.length} cues).`);
      }
      return cues;
    }

    // Volcengine Flash ASR
    const chunks = await sliceAudioForCloudAsr(
      ffmpegPath,
      audioPath,
      path.join(workDir, 'asr_chunks'),
      300,
    );
    const volcAsrConfig = {
      ...settings.asr.volcengine,
      apiKey: settings.asr.volcengine.apiKey || settings.volcengine.apiKey,
      appId: settings.asr.volcengine.appId || settings.volcengine.appId,
      accessToken: settings.asr.volcengine.accessToken || settings.volcengine.accessToken,
    };
    onLog?.(`Sending ${chunks.length} audio chunk(s) to Volcengine Flash ASR...`);
    for (let i = 0; i < chunks.length; i++) {
      const bytes = new Uint8Array(fs.readFileSync(chunks[i].filePath));
      const res = await transcribeWithVolcengineFlash({
        audioBytes: bytes,
        format: 'mp3',
        offsetSec: chunks[i].offsetSec,
        config: volcAsrConfig,
      });
      cues.push(...res.cues);
      onProgress?.((i + 1) / chunks.length);
      onLog?.(`Volcengine ASR chunk ${i + 1}/${chunks.length} done (${res.cues.length} cues).`);
    }
    return cues;
  }

  private async executeJob(
    job: StudioJobRecord,
    baseSettings: EarSubSettings,
    signal?: AbortSignal,
  ): Promise<void> {
    const settings: EarSubSettings = job.ttsMode
      ? { ...baseSettings, ttsMode: job.ttsMode }
      : baseSettings;
    const assertNotCancelled = () => {
      if (signal?.aborted) throw new Error('JOB_CANCELLED');
    };
    assertNotCancelled();

    if (job.useColabCloud) {
      await this.executeColabJob(job, settings, signal);
      return;
    }

    if (!this.env.ytDlpPath) {
      throw new Error('yt-dlp not found. Please install yt-dlp to download videos.');
    }
    if (!this.env.ffmpegPath) {
      throw new Error('ffmpeg not found. Please run pnpm install so ffmpeg-static is available.');
    }

    const ffmpegPath = this.env.ffmpegPath;
    const ytDlpPath = this.env.ytDlpPath;
    const workDir = path.join(job.outputDir, 'work');
    fs.mkdirSync(workDir, { recursive: true });

    const segmentsCheckpointPath = path.join(workDir, 'segments.json');
    const translationsCheckpointPath = path.join(workDir, 'translations.json');
    const usageCheckpointPath = path.join(workDir, 'usage.json');
    const ttsDir = path.join(workDir, 'tts');
    fs.mkdirSync(ttsDir, { recursive: true });

    let usage: UsageMetrics = {
      asrProvider: 'soft-subtitles',
      asrModel: settings.asr.mode === 'openai' ? settings.asr.openai.model : settings.asr.localWhisper.model,
      asrMinutes: 0,
      translatorMode: settings.translatorMode,
      llmModel: settings.translatorMode === 'openai' ? settings.llm.model : undefined,
      llmInputTokens: 0,
      llmOutputTokens: 0,
      ttsMode: settings.ttsMode,
      ttsChars: 0,
      cloneTrainCount: 0,
    };
    if (fs.existsSync(usageCheckpointPath)) {
      try {
        usage = { ...usage, ...(JSON.parse(fs.readFileSync(usageCheckpointPath, 'utf8')) as Partial<UsageMetrics>) };
      } catch {
        // ignore corrupted usage checkpoint
      }
    }
    const persistUsage = () => {
      fs.writeFileSync(usageCheckpointPath, JSON.stringify(usage, null, 2), 'utf8');
    };

    // =========================================================================
    // STAGE 1: Download Video (Checkpoint-aware!)
    // =========================================================================
    let sourceVideo = fs
      .readdirSync(workDir)
      .find(
        (f) =>
          f.startsWith('source.') &&
          /\.(mp4|mkv|webm|mov)$/i.test(f) &&
          fs.statSync(path.join(workDir, f)).size > 10_000,
      );

    if (sourceVideo) {
      this.setStage(job, 'downloading', 18, `Checkpoint hit: reused downloaded video (${sourceVideo}).`);
    } else {
      this.setStage(job, 'downloading', 5, 'Fetching video metadata & downloading media via yt-dlp...');
      try {
        const titleRes = await runCommandAsync(ytDlpPath, [
          '--no-playlist',
          '--print',
          '%(title)s',
          job.url,
        ]);
        const probedTitle = titleRes.stdout.trim().split(/\r?\n/)[0]?.trim();
        if (probedTitle) {
          job.title = probedTitle;
          this.logJob(job, `Video title: ${probedTitle}`);
        }
      } catch {
        // keep URL as title fallback
      }

      const dlArgs = [
        '--no-playlist',
        '--ffmpeg-location',
        path.dirname(ffmpegPath),
        '-f',
        'bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b',
        '--merge-output-format',
        'mp4',
        '-o',
        path.join(workDir, 'source.%(ext)s'),
      ];
      if (!job.forceAsr) {
        dlArgs.push('--write-subs', '--write-auto-subs', '--sub-format', 'vtt', '--convert-subs', 'vtt');
      }
      dlArgs.push(job.url);

      await runCommandAsync(ytDlpPath, dlArgs, {
        onLog: (line) => {
          if (line.includes('[download]') || line.includes('Destination') || line.includes('Subtitles')) {
            this.logJob(job, line);
          }
        },
      });

      sourceVideo = fs
        .readdirSync(workDir)
        .find((f) => f.startsWith('source.') && /\.(mp4|mkv|webm|mov)$/i.test(f));
      if (!sourceVideo) {
        throw new Error('yt-dlp completed but no downloaded video file was found.');
      }
    }

    const videoPath = path.join(workDir, sourceVideo);
    const totalDurationSec = await probeMediaDuration(ffmpegPath, videoPath);
    this.logJob(job, `Media duration: ${totalDurationSec.toFixed(1)}s.`);

    // =========================================================================
    // STAGE 2: Subtitle Resolution OR 3-Engine ASR (Checkpoint-aware!)
    // =========================================================================
    let segments: MergedSegment[] = [];
    let subtitleSource = '';

    if (fs.existsSync(segmentsCheckpointPath)) {
      const saved = JSON.parse(fs.readFileSync(segmentsCheckpointPath, 'utf8')) as {
        segments: MergedSegment[];
        subtitleSource: string;
      };
      segments = saved.segments || [];
      subtitleSource = saved.subtitleSource || 'cached';
      this.setStage(
        job,
        'transcribing',
        40,
        `Checkpoint hit: reused ${segments.length} cached segments (${subtitleSource}).`,
      );
    } else {
      this.setStage(job, 'transcribing', 20);
      let cues: SubtitleCue[] = [];

      if (!job.forceAsr) {
        const targetPrefix = settings.targetLanguage.split('-')[0].toLowerCase();
        const vttFiles = fs.readdirSync(workDir).filter((f) => f.toLowerCase().endsWith('.vtt'));
        const preferredVtt =
          vttFiles.find((f) => !f.toLowerCase().includes(`.${targetPrefix}`)) ?? vttFiles[0];
        if (preferredVtt) {
          const rawVtt = fs.readFileSync(path.join(workDir, preferredVtt), 'utf8');
          cues = parseVttOrSrt(rawVtt);
          if (cues.length > 0) {
            subtitleSource = `soft-subtitles (${preferredVtt})`;
            this.logJob(job, `Found soft subtitles (${cues.length} cues) — skipping ASR!`);
          }
        }
      }

      if (cues.length === 0) {
        const fullAudioPath = path.join(workDir, 'source_audio_16k.mp3');
        this.logJob(job, `Extracting audio for ASR (${job.asrMode})...`);
        await extractFullAudioMp3(ffmpegPath, videoPath, fullAudioPath);
        subtitleSource = `asr:${job.asrMode}`;
        usage.asrProvider = job.asrMode;
        usage.asrMinutes = Number((totalDurationSec / 60).toFixed(2));
        persistUsage();

        cues = await this.runAsrOnAudio({
          audioPath: fullAudioPath,
          workDir,
          asrMode: job.asrMode,
          settings,
          onLog: (line) => this.logJob(job, line),
          onProgress: (ratio) => this.setStage(job, 'transcribing', 22 + Math.round(ratio * 18)),
        });
      }

      if (cues.length === 0) {
        throw new Error('Could not extract or transcribe any speech from this video.');
      }

      segments = mergeSubtitleCues(cues);
      fs.writeFileSync(
        segmentsCheckpointPath,
        JSON.stringify({ segments, subtitleSource }, null, 2),
        'utf8',
      );
      this.logJob(job, `Saved checkpoint: ${segments.length} merged spoken segments.`);
    }

    // =========================================================================
    // STAGE 3: Checkpointed + Fault-Tolerant Spoken Translation
    // =========================================================================
    const translations = new Map<number, string>();
    if (fs.existsSync(translationsCheckpointPath)) {
      try {
        const savedObj = JSON.parse(
          fs.readFileSync(translationsCheckpointPath, 'utf8'),
        ) as Record<string, string>;
        for (const [k, v] of Object.entries(savedObj)) {
          translations.set(Number(k), v);
        }
      } catch {
        // ignore corrupted checkpoint
      }
    }

    const persistTranslations = () => {
      const obj: Record<string, string> = {};
      for (const [k, v] of translations.entries()) obj[String(k)] = v;
      fs.writeFileSync(translationsCheckpointPath, JSON.stringify(obj, null, 2), 'utf8');
    };

    let skippedTranslateCount = 0;
    const pendingSegments = segments.filter((s) => !translations.has(s.id));
    if (pendingSegments.length === 0) {
      this.setStage(
        job,
        'translating',
        60,
        `Checkpoint hit: reused all ${segments.length} translated segments.`,
      );
    } else {
      this.setStage(
        job,
        'translating',
        42,
        `Translating ${pendingSegments.length}/${segments.length} remaining segments (${settings.translatorMode === 'openai' ? settings.llm.model : 'free'})...`,
      );

      const batchSize = 12;
      for (let i = 0; i < pendingSegments.length; i += batchSize) {
        const slice = pendingSegments.slice(i, i + batchSize);
        try {
          const res = await translateTexts({
            texts: slice.map((s) => s.sourceText),
            durationsSec: slice.map((s) => Math.max(0.8, s.end - s.start)),
            settings,
          });
          slice.forEach((seg, idx) => {
            translations.set(seg.id, res.translatedTexts[idx] || seg.sourceText);
          });
          if (res.usage) {
            usage.llmInputTokens += res.usage.inputTokens;
            usage.llmOutputTokens += res.usage.outputTokens;
            persistUsage();
          }
          persistTranslations();
        } catch (err) {
          const diag = diagnoseError(err);
          // Only pause the whole job on fatal auth/quota errors (checkpoints already saved!)
          if (diag.fatalForBatch) {
            throw err;
          }

          // Non-fatal error (e.g. content filter / transient format glitch): fallback per-line cleanly!
          this.logJob(
            job,
            `Batch warning (${diag.titleZh}), trying free fallback / graceful skip so job continues...`,
          );
          try {
            const fallbackRes = await translateWithFreeFallback({
              texts: slice.map((s) => s.sourceText),
              targetLanguage: settings.targetLanguage,
            });
            slice.forEach((seg, idx) => {
              translations.set(seg.id, fallbackRes.translatedTexts[idx] || seg.sourceText);
            });
          } catch {
            slice.forEach((seg) => {
              translations.set(seg.id, seg.sourceText);
              skippedTranslateCount++;
            });
          }
          persistTranslations();
        }

        const doneCount = translations.size;
        this.setStage(
          job,
          'translating',
          42 + Math.round((doneCount / segments.length) * 18),
          `Translated ${doneCount}/${segments.length} segments.`,
        );
      }
    }

    // =========================================================================
    // STAGE 3.2: Generate Concise Dated Chinese Topic Title (Checkpoint-aware!)
    // =========================================================================
    const titleCheckpointPath = path.join(workDir, 'title.json');
    let finalDatedTitle = '';
    if (fs.existsSync(titleCheckpointPath)) {
      try {
        const savedTitle = JSON.parse(fs.readFileSync(titleCheckpointPath, 'utf8')) as {
          datedTitle?: string;
        };
        if (savedTitle.datedTitle) {
          finalDatedTitle = savedTitle.datedTitle;
          job.title = finalDatedTitle;
        }
      } catch {
        // regenerate below
      }
    }
    if (!finalDatedTitle) {
      try {
        const sampleLines = segments
          .slice(0, 14)
          .map((s) => (translations.get(s.id) || s.sourceText).trim())
          .filter(Boolean);
        const titleRes = await summarizeVideoTitle({
          originalTitle: job.title,
          sampleLines,
          settings,
        });
        if (titleRes.usage) {
          usage.llmInputTokens += titleRes.usage.inputTokens;
          usage.llmOutputTokens += titleRes.usage.outputTokens;
          persistUsage();
        }
        finalDatedTitle = buildDatedFilenameBase(titleRes.title);
      } catch {
        finalDatedTitle = buildDatedFilenameBase(job.title);
      }
      job.title = finalDatedTitle;
      fs.writeFileSync(titleCheckpointPath, JSON.stringify({ datedTitle: finalDatedTitle }, null, 2), 'utf8');
      this.logJob(job, `Generated clean library title: ${finalDatedTitle}`);
    }

    // =========================================================================
    // STAGE 3.5 (Optional): Original Speaker Voice Cloning (Local MLX OR Doubao Cloud)
    // =========================================================================
    let synthesisSettings = settings;
    let clonedSpeakerId: string | undefined;
    const effectiveCloneProvider: VoiceCloneProvider =
      job.cloneProvider ?? settings.voiceClone.provider ?? 'local-mlx';
    const useLocalMlxClone = job.cloneOriginalVoice && effectiveCloneProvider === 'local-mlx';
    let localCloneRefAudioPath = '';
    let localCloneRefText = '';

    const cloneCheckpointPath = path.join(workDir, 'cloned_voice.json');
    const localSampleCheckpointPath = path.join(workDir, 'local_clone_sample.json');

    if (useLocalMlxClone) {
      const sampleWavPath = path.join(workDir, 'speaker_sample.wav');
      if (fs.existsSync(localSampleCheckpointPath) && fs.existsSync(sampleWavPath)) {
        const savedSample = JSON.parse(fs.readFileSync(localSampleCheckpointPath, 'utf8')) as {
          sampleText: string;
          durationSec: number;
        };
        localCloneRefAudioPath = sampleWavPath;
        localCloneRefText = savedSample.sampleText || '';
        this.setStage(
          job,
          'cloning',
          60,
          `Checkpoint hit: reused extracted ${savedSample.durationSec.toFixed(1)}s reference sample for local MLX clone.`,
        );
      } else {
        this.setStage(
          job,
          'cloning',
          56,
          'Extracting clean 8-13s speech sample from original speaker for local MLX voice cloning (free)...',
        );
        const sampleWindow = pickBestSpeechWindow(segments, totalDurationSec);
        const clippedDur = Math.min(13, Math.max(5, sampleWindow.durationSec));
        await extractSpeakerSampleWav({
          ffmpegPath,
          videoPath,
          startSec: sampleWindow.startSec,
          durationSec: clippedDur,
          outWavPath: sampleWavPath,
        });
        localCloneRefAudioPath = sampleWavPath;
        localCloneRefText = sampleWindow.sampleText;
        fs.writeFileSync(
          localSampleCheckpointPath,
          JSON.stringify(
            {
              startSec: sampleWindow.startSec,
              durationSec: clippedDur,
              sampleText: sampleWindow.sampleText,
            },
            null,
            2,
          ),
          'utf8',
        );
        this.setStage(
          job,
          'cloning',
          60,
          `Extracted ${clippedDur.toFixed(1)}s speaker sample (from ${sampleWindow.startSec.toFixed(1)}s). Ready for local Apple Silicon MLX synthesis (¥0).`,
        );
      }
      const shortModel = settings.voiceClone.localModel.split('/').pop() || 'Qwen3-TTS';
      clonedSpeakerId = `local-mlx:${shortModel}`;
      usage.cloneProvider = 'local-mlx';
      persistUsage();
    } else if (job.cloneOriginalVoice) {
      if (fs.existsSync(cloneCheckpointPath)) {
        const savedClone = JSON.parse(fs.readFileSync(cloneCheckpointPath, 'utf8')) as {
          speakerId: string;
          ttsResourceId: string;
        };
        clonedSpeakerId = savedClone.speakerId;
        usage.cloneProvider = 'volcengine';
        this.setStage(
          job,
          'cloning',
          60,
          `Checkpoint hit: reused cloned original speaker (${savedClone.speakerId}).`,
        );
        synthesisSettings = {
          ...settings,
          ttsMode: 'volcengine',
          volcengine: {
            ...settings.volcengine,
            apiVersion: 'v3',
            resourceId: savedClone.ttsResourceId,
            customVoiceType: savedClone.speakerId,
          },
        };
      } else {
        this.setStage(
          job,
          'cloning',
          56,
          'Extracting clean 10-16s speech clip from original speaker for Doubao Voice Cloning...',
        );
        const cloneConfig = {
          ...settings.voiceClone,
          appId: settings.voiceClone.appId || settings.volcengine.appId,
          accessToken:
            settings.voiceClone.accessToken ||
            settings.volcengine.accessToken ||
            settings.volcengine.apiKey,
        };
        const sampleWindow = pickBestSpeechWindow(segments, totalDurationSec);
        const sampleWavPath = path.join(workDir, 'speaker_sample.wav');
        await extractSpeakerSampleWav({
          ffmpegPath,
          videoPath,
          startSec: sampleWindow.startSec,
          durationSec: sampleWindow.durationSec,
          outWavPath: sampleWavPath,
        });
        this.logJob(
          job,
          `Extracted ${sampleWindow.durationSec.toFixed(1)}s reference sample (from ${sampleWindow.startSec.toFixed(1)}s). Uploading to Doubao Voice Cloning (${cloneConfig.generation})...`,
        );

        const sampleBytes = new Uint8Array(fs.readFileSync(sampleWavPath));
        const uploaded = await uploadVoiceCloneSample({
          audioBytes: sampleBytes,
          audioFormat: 'wav',
          sampleText: sampleWindow.sampleText,
          config: cloneConfig,
        });

        this.setStage(
          job,
          'cloning',
          58,
          `Voice sample uploaded to slot ${uploaded.speakerId}. Waiting for Doubao clone training...`,
        );

        await waitForVoiceCloneReady({
          config: cloneConfig,
          onStatus: (st) => {
            this.logJob(job, `Doubao Voice Clone status [${st.speakerId}]: ${st.statusLabel} (${st.status})`);
          },
        });

        clonedSpeakerId = uploaded.speakerId;
        usage.cloneTrainCount += 1;
        usage.cloneProvider = 'volcengine';
        usage.ttsMode = 'volcengine';
        persistUsage();
        fs.writeFileSync(
          cloneCheckpointPath,
          JSON.stringify(
            {
              speakerId: uploaded.speakerId,
              ttsResourceId: uploaded.ttsResourceId,
              sampleStartSec: sampleWindow.startSec,
              sampleDurationSec: sampleWindow.durationSec,
            },
            null,
            2,
          ),
          'utf8',
        );
        this.logJob(
          job,
          `Voice cloning succeeded! Synthesizing video with cloned original voice (${uploaded.speakerId}).`,
        );

        synthesisSettings = {
          ...settings,
          ttsMode: 'volcengine',
          volcengine: {
            ...settings.volcengine,
            apiVersion: 'v3',
            appId: cloneConfig.appId,
            accessToken: cloneConfig.accessToken,
            resourceId: uploaded.ttsResourceId,
            customVoiceType: uploaded.speakerId,
          },
        };
      }
    }

    // =========================================================================
    // STAGE 4: Checkpointed + Fault-Tolerant Voice Synthesis
    // =========================================================================
    this.setStage(
      job,
      'synthesizing',
      60,
      `Synthesizing voiceover (${clonedSpeakerId ? `cloned:${clonedSpeakerId}` : synthesisSettings.ttsMode})...`,
    );

    const segmentAudioPaths = new Map<number, string>();
    const pendingTts: MergedSegment[] = [];

    for (const seg of segments) {
      const base = path.join(ttsDir, `seg_${String(seg.id).padStart(4, '0')}`);
      const wavFile = `${base}.wav`;
      const mp3File = `${base}.mp3`;
      if (fs.existsSync(wavFile) && fs.statSync(wavFile).size > 100) {
        segmentAudioPaths.set(seg.id, wavFile);
      } else if (fs.existsSync(mp3File) && fs.statSync(mp3File).size > 100) {
        segmentAudioPaths.set(seg.id, mp3File);
      } else {
        pendingTts.push(seg);
      }
    }

    if (segmentAudioPaths.size > 0) {
      this.logJob(
        job,
        `Checkpoint hit: reused ${segmentAudioPaths.size}/${segments.length} already-synthesized voice clips.`,
      );
    }

    let synthDone = segmentAudioPaths.size;
    let skippedTtsCount = 0;

    if (useLocalMlxClone) {
      if (pendingTts.length > 0) {
        const cloneItems = pendingTts
          .map((seg) => ({
            id: seg.id,
            text: (translations.get(seg.id) || seg.sourceText).trim(),
            outPath: path.join(ttsDir, `seg_${String(seg.id).padStart(4, '0')}.wav`),
          }))
          .filter((item) => Boolean(item.text));

        const initialDone = segmentAudioPaths.size;
        const batchResult = await synthesizeSegmentsWithLocalMlxClone({
          model: settings.voiceClone.localModel,
          refAudioPath: localCloneRefAudioPath,
          refText: localCloneRefText,
          targetLanguage: settings.targetLanguage,
          items: cloneItems,
          workDir,
          ffmpegPath,
          localVoiceCloneEnv: this.env.localVoiceClone,
          signal,
          onLog: (line) => this.logJob(job, line),
          onProgress: (done, _total) => {
            const totalDone = initialDone + done;
            this.setStage(
              job,
              'synthesizing',
              60 + Math.round((totalDone / Math.max(1, segments.length)) * 22),
            );
          },
        });

        for (const item of cloneItems) {
          if (batchResult.succeededIds.includes(item.id)) {
            segmentAudioPaths.set(item.id, item.outPath);
            usage.ttsChars += item.text.length;
          }
        }
        skippedTtsCount += batchResult.skippedIds.length;
        persistUsage();

        if (segmentAudioPaths.size === 0) {
          throw new Error(
            'Local MLX voice cloning produced 0 audio segments. Check mlx-audio logs above.',
          );
        }
      }
    } else {
      let fatalTtsError: unknown = null;
      let cursor = 0;

      const synthWorker = async () => {
        while (cursor < pendingTts.length && !fatalTtsError && !signal?.aborted) {
          const seg = pendingTts[cursor++];
          const text = (translations.get(seg.id) || seg.sourceText).trim();
          if (!text) continue;
          const basePath = path.join(ttsDir, `seg_${String(seg.id).padStart(4, '0')}`);

          let succeeded = false;
          let lastErr: unknown = null;

          for (let attempt = 0; attempt < 3; attempt++) {
            if (signal?.aborted) return;
            try {
              const audio = await synthesizeSpeech({ text, settings: synthesisSettings, signal });
              const ext = audio.mimeType.toLowerCase().includes('wav') ? '.wav' : '.mp3';
              const outFile = `${basePath}${ext}`;
              fs.writeFileSync(outFile, audio.audioBytes);
              segmentAudioPaths.set(seg.id, outFile);
              usage.ttsChars += text.length;
              succeeded = true;
              break;
            } catch (err) {
              lastErr = err;
              const diag = diagnoseError(err);
              if (diag.fatalForBatch && synthesisSettings.ttsMode !== 'free') {
                fatalTtsError = err;
                return;
              }
              if (synthesisSettings.ttsMode === 'free' && process.platform === 'darwin') {
                try {
                  const outFile = `${basePath}.mp3`;
                  const aiffPath = `${basePath}.aiff`;
                  const macVoice = settings.targetLanguage.startsWith('zh') ? 'Tingting' : 'Samantha';
                  await runCommandAsync('say', ['-v', macVoice, '-o', aiffPath, text]);
                  await runCommandAsync(ffmpegPath, [
                    '-y',
                    '-i',
                    aiffPath,
                    '-c:a',
                    'libmp3lame',
                    '-b:a',
                    '96k',
                    outFile,
                  ]);
                  segmentAudioPaths.set(seg.id, outFile);
                  succeeded = true;
                  break;
                } catch (sayErr) {
                  lastErr = sayErr;
                }
              }
              await sleep(1200 * (attempt + 1));
            }
          }

          if (!succeeded) {
            skippedTtsCount++;
            const diag = diagnoseError(lastErr);
            this.logJob(
              job,
              `Skipped voice for segment #${seg.id + 1} after retries (${diag.titleZh}) — continuing video.`,
            );
          }

          synthDone++;
          if (synthDone % 5 === 0 || synthDone === segments.length) {
            this.setStage(
              job,
              'synthesizing',
              60 + Math.round((synthDone / segments.length) * 22),
              `Synthesized ${synthDone}/${segments.length} voice segments.`,
            );
          }
        }
      };

      await Promise.all(Array.from({ length: Math.min(3, pendingTts.length) }, () => synthWorker()));
      persistUsage();
      assertNotCancelled();
      if (fatalTtsError) {
        throw fatalTtsError;
      }
    }

    assertNotCancelled();

    // =========================================================================
    // STAGE 5: Sample-Accurate Zero-Overlap PCM Timeline Mixing + MP4 & MP3 Output
    // =========================================================================
    this.setStage(job, 'mixing', 84, 'Aligning non-overlapping voice track and mixing final outputs...');

    const positioned: PositionedSegmentPcm[] = [];
    let runningCursorSec = 0;
    const breathGapSec = 0.08;

    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      const audioPath = segmentAudioPaths.get(seg.id);
      if (!audioPath) continue;

      const audioDurationSec = await probeMediaDuration(ffmpegPath, audioPath);
      const effectiveStartSec =
        runningCursorSec === 0 ? seg.start : Math.max(seg.start, runningCursorSec + breathGapSec);
      const effectiveEndSec = Math.max(effectiveStartSec + 0.6, seg.end);

      const rate = computeAdaptivePlaybackRate({
        audioDurationSec,
        segmentStartSec: effectiveStartSec,
        segmentEndSec: effectiveEndSec,
        nextSegmentStartSec: segments[i + 1]?.start,
        basePlaybackRate: settings.playback.basePlaybackRate,
        maxAdaptiveSpeed: settings.playback.maxAdaptiveSpeed,
      });

      const pcm = await decodeSegmentToPcm24k(ffmpegPath, audioPath, rate);
      const actualDurSec = pcm.length / MIX_SAMPLE_RATE;
      runningCursorSec = effectiveStartSec + actualDurSec;

      positioned.push({
        segmentId: seg.id,
        startSec: seg.start,
        endSec: seg.end,
        samples: pcm,
      });
    }

    const dubWavPath = path.join(workDir, 'dub_track.wav');
    const placedTimings = assembleTimelineWav(positioned, totalDurationSec, dubWavPath);
    const placedTimingMap = new Map<number, PlacedSegmentTiming>(
      placedTimings.map((t) => [t.segmentId, t]),
    );

    const slug = sanitizeFileSlug(finalDatedTitle || job.title);
    const srtName = `${slug}.srt`;
    const mp4Name = `${slug}.mp4`;
    const mp3Name = `${slug}.mp3`;

    const srtPath = path.join(job.outputDir, srtName);
    const mp4Path = job.outputMp4 ? path.join(job.outputDir, mp4Name) : undefined;
    const mp3Path = job.outputMp3 ? path.join(job.outputDir, mp3Name) : undefined;

    writeSrtFile(segments, translations, srtPath, placedTimingMap);

    await renderFinalOutputs({
      ffmpegPath,
      videoPath,
      dubWavPath,
      srtPath,
      originalVolume: settings.playback.originalVolume,
      outputMp4Path: mp4Path,
      outputMp3Path: mp3Path,
      embedSubtitles: job.embedSubtitles,
      burnSubtitles: Boolean(job.burnSubtitles),
      onLog: (line) => this.logJob(job, line),
    });

    // =========================================================================
    // STAGE 6: Cloud Sync (iCloud Drive + Google Drive)
    // =========================================================================
    // Sync only media outputs (.mp4 & .mp3) to clouds since subtitles are embedded inside .mp4
    const filesToSync = [mp4Path, mp3Path].filter((f): f is string =>
      Boolean(f && fs.existsSync(f)),
    );
    let cloudSync: CloudSyncResult | undefined;

    if (job.syncIcloud || job.syncGdrive) {
      this.setStage(job, 'syncing', 93, 'Syncing dubbed files to selected cloud drives...');
      cloudSync = await syncOutputsToClouds({
        files: filesToSync,
        syncIcloud: job.syncIcloud,
        syncGdrive: job.syncGdrive,
        env: this.env,
        onLog: (line) => this.logJob(job, line),
      });
      for (const w of cloudSync.warnings) {
        this.logJob(job, `Warning: ${w}`);
      }
    }

    // Ensure ttsChars reflects full spoken script even if segments were resumed from disk
    if (usage.ttsChars === 0 && segmentAudioPaths.size > 0) {
      for (const seg of segments) {
        if (segmentAudioPaths.has(seg.id)) {
          usage.ttsChars += (translations.get(seg.id) || seg.sourceText).trim().length;
        }
      }
    }
    const cost = estimateUsageCost(usage);

    // Only delete checkpoint work directory once final outputs & sync succeeded!
    fs.rmSync(workDir, { recursive: true, force: true });

    job.output = {
      mp4File: mp4Path ? mp4Name : undefined,
      mp3File: mp3Path ? mp3Name : undefined,
      srtFile: srtName,
      durationSec: totalDurationSec,
      segmentCount: segments.length,
      subtitleSource,
      clonedSpeakerId,
      skippedTranslateCount,
      skippedTtsCount,
      usage,
      cost,
      cloudSync,
    };
    const skipSummary =
      skippedTranslateCount || skippedTtsCount
        ? ` (tolerated ${skippedTranslateCount} translation & ${skippedTtsCount} voice skips)`
        : '';
    this.setStage(job, 'done', 100, `Completed${skipSummary}! Ready on Mac & iPad.`);
  }

  /**
   * Executes the full dubbing pipeline headlessly on Google Colab via `colab/run_on_colab.py`,
   * auto-selecting the cheapest sufficient tier (CPU -> T4 -> L4 -> G4 -> A100),
   * uploading straight to Google Drive over Google's datacenter fiber when rclone is authorized,
   * and strictly stopping the Colab VM immediately on completion OR cancellation.
   */
  private async executeColabJob(
    job: StudioJobRecord,
    settings: EarSubSettings,
    signal?: AbortSignal,
  ): Promise<void> {
    if (!this.env.colabCli.available || !this.env.colabCli.binaryPath) {
      throw new Error(
        '本机未检测到 google-colab-cli，请先安装并执行 colab auth，或在界面取消勾选「Google Colab 云端执行」改用本机运行。',
      );
    }

    const thisDir = path.dirname(fileURLToPath(import.meta.url));
    const runnerScript = path.resolve(thisDir, '../../../colab/run_on_colab.py');
    if (!fs.existsSync(runnerScript)) {
      throw new Error(`找不到 Colab 调度脚本：${runnerScript}`);
    }

    // Build translator spec
    let translatorSpec = 'free';
    if (settings.translatorMode === 'openai') {
      const preset = (settings.llm.presetId || 'openai').toLowerCase();
      const trKey =
        preset === 'gemini' || preset === 'claude' || preset === 'deepseek' ? preset : 'openai';
      translatorSpec = `${trKey}:${settings.llm.model || 'gpt-6-luna'}`;
    }

    // Build voice variant spec
    let variantSpec = '';
    if (job.cloneOriginalVoice) {
      const is06b = (settings.voiceClone.localModel || '').toLowerCase().includes('0.6b');
      variantSpec = is06b ? '原声克隆-Qwen3=clone:0.6b' : '原声克隆-Qwen3=clone:1.7b';
    } else if (settings.ttsMode === 'volcengine') {
      const voiceId = (
        settings.volcengine.customVoiceType ||
        settings.volcengine.voiceType ||
        'multi_female_tuanzi_v3_uranus_bigtts'
      ).trim();
      variantSpec = `豆包配音=volcengine:${voiceId}`;
    } else if (settings.ttsMode === 'gemini') {
      const voiceId = (settings.geminiTts.customVoice || settings.geminiTts.voice || 'Kore').trim();
      variantSpec = `Gemini=gemini:${voiceId}`;
    } else if (settings.ttsMode === 'openai') {
      const voiceId = (settings.openaiTts.customVoice || settings.openaiTts.voice || 'nova').trim();
      variantSpec = `OpenAI=openai:${voiceId}`;
    } else {
      const voiceId = (settings.freeTts.edgeVoice || 'zh-CN-XiaoxiaoNeural').trim();
      variantSpec = `Edge=edge:${voiceId}`;
    }

    const sessionName = `earsub-${job.id}`;
    const manifestPath = path.join(job.outputDir, 'colab_manifest.json');
    const args: string[] = [
      '-u',
      runnerScript,
      '--gpu',
      job.colabGpu || 'auto',
      '--session',
      sessionName,
      '--url',
      job.url,
      '--translator',
      translatorSpec,
      '--variant',
      variantSpec,
      '--target-lang',
      settings.targetLanguage || 'zh-CN',
      '--original-volume',
      String(settings.playback.originalVolume ?? 0.12),
      '--manifest-out',
      manifestPath,
    ];
    if (job.forceAsr) args.push('--force-asr');
    if (!job.outputMp4) args.push('--no-mp4');
    if (job.outputMp3) args.push('--output-mp3');
    if (job.burnSubtitles) args.push('--burn-subtitles');
    if (job.syncIcloud) args.push('--sync-icloud');
    if (!job.syncGdrive) args.push('--skip-gdrive');

    this.setStage(
      job,
      'downloading',
      5,
      `☁️ 已切入 Google Colab 云端调度（会话 ${sessionName} · 翻译 ${translatorSpec} · 配音 ${variantSpec}）`,
    );

    const colabBin = this.env.colabCli.binaryPath;
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: `${path.join(os.homedir(), '.local/bin')}:${process.env.PATH || ''}`,
      PYTHONUNBUFFERED: '1',
    };

    await new Promise<void>((resolve, reject) => {
      const child = spawn('python3', args, {
        env: childEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let stderrTail = '';
      let lineBuf = '';
      let aborted = false;

      const handleLine = (rawLine: string) => {
        const line = rawLine.trim();
        if (!line) return;
        this.logJob(job, line);

        // Parse live title & progress markers from run_on_colab.py / remote_dub_job.py
        const titleMatch = line.match(/生成归档标题[:：]\s*(.+)$/);
        if (titleMatch?.[1]) {
          job.title = titleMatch[1].trim();
        }
        if (line.includes('正在申请 Google Colab')) {
          this.setStage(job, 'downloading', Math.max(job.progress, 8));
        } else if (line.includes('成功分配到 Google Colab')) {
          this.setStage(job, 'downloading', Math.max(job.progress, 14));
        } else if (line.includes('在云端安装依赖') || line.includes('上传云端配音引擎')) {
          this.setStage(job, 'downloading', Math.max(job.progress, 18));
        } else if (line.includes('媒体时长：')) {
          this.setStage(job, 'transcribing', Math.max(job.progress, 26));
        } else if (line.includes('复用原视频软字幕') || line.includes('短字幕就绪：')) {
          this.setStage(job, 'transcribing', Math.max(job.progress, 38));
        } else if (line.includes('开始 3 线程并发翻译')) {
          this.setStage(job, 'translating', Math.max(job.progress, 42));
        } else if (line.includes('翻译进度：')) {
          const m = line.match(/翻译进度[:：]\s*(\d+)\s*\/\s*(\d+)/);
          if (m) {
            const ratio = Math.min(1, Number(m[1]) / Math.max(1, Number(m[2])));
            this.setStage(job, 'translating', Math.max(job.progress, 42 + Math.round(ratio * 16)));
          }
        } else if (line.includes('音色版本')) {
          this.setStage(job, job.cloneOriginalVoice ? 'cloning' : 'synthesizing', Math.max(job.progress, 60));
        } else if (line.includes('配音进度：') || line.includes('GPU 克隆进度：')) {
          const m = line.match(/(?:配音进度|GPU 克隆进度)[:：]\s*(\d+)\s*\/\s*(\d+)/);
          if (m) {
            const ratio = Math.min(1, Number(m[1]) / Math.max(1, Number(m[2])));
            this.setStage(job, 'synthesizing', Math.max(job.progress, 60 + Math.round(ratio * 26)));
          }
        } else if (line.includes('混音与字幕对齐') || line.includes('生成 MP4：') || line.includes('极速输出配音轨')) {
          this.setStage(job, 'mixing', Math.max(job.progress, 89));
        } else if (line.includes('机房内网直传') || line.includes('正在从本机上传') || line.includes('已直传 Google Drive')) {
          this.setStage(job, 'syncing', Math.max(job.progress, 95));
        }
      };

      const feedChunk = (chunk: Buffer, isErr: boolean) => {
        const text = chunk.toString('utf8');
        if (isErr) {
          stderrTail = (stderrTail + text).slice(-1600);
        }
        lineBuf += text;
        const parts = lineBuf.split(/\r?\n/);
        lineBuf = parts.pop() || '';
        for (const p of parts) handleLine(p);
      };

      child.stdout?.on('data', (c: Buffer) => feedChunk(c, false));
      child.stderr?.on('data', (c: Buffer) => feedChunk(c, true));

      const onAbort = () => {
        aborted = true;
        try {
          child.kill('SIGTERM');
          setTimeout(() => {
            try {
              child.kill('SIGKILL');
            } catch {
              // already exited
            }
          }, 2000);
        } catch {
          // ignore
        }
        // Guarantee Colab VM stops immediately on user cancel!
        spawn(colabBin, ['stop', '-s', sessionName], { env: childEnv, stdio: 'ignore' });
      };

      if (signal) {
        if (signal.aborted) {
          onAbort();
          reject(new Error('JOB_CANCELLED'));
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      child.on('error', (err) => {
        signal?.removeEventListener('abort', onAbort);
        reject(err);
      });

      child.on('close', (code) => {
        signal?.removeEventListener('abort', onAbort);
        if (lineBuf.trim()) handleLine(lineBuf);
        if (aborted || signal?.aborted) {
          reject(new Error('JOB_CANCELLED'));
          return;
        }
        if (code !== 0) {
          reject(
            new Error(
              `Google Colab 云端执行失败 (exit ${code}): ${stderrTail.trim() || '请展开上方实时日志查看详情'}`,
            ),
          );
          return;
        }
        resolve();
      });
    });

    // Read manifest & build Studio output metadata
    let manifest: {
      title?: string;
      rcloneUploaded?: string[];
      files?: string[];
      elapsedSec?: number;
    } | null = null;
    if (fs.existsSync(manifestPath)) {
      try {
        manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      } catch {
        manifest = null;
      }
    }
    if (manifest?.title) {
      job.title = manifest.title;
    }

    const dirFiles = fs.existsSync(job.outputDir) ? fs.readdirSync(job.outputDir) : [];
    const localMp4 = dirFiles.find((f) => f.toLowerCase().endsWith('.mp4'));
    const localMp3 = dirFiles.find((f) => f.toLowerCase().endsWith('.mp3'));
    const localSrt = dirFiles.find((f) => f.toLowerCase().endsWith('.srt'));

    const gdriveFiles = (manifest?.rcloneUploaded || []).map((name) => ({ name }));
    if (gdriveFiles.length === 0 && job.syncGdrive) {
      if (localMp4) gdriveFiles.push({ name: localMp4 });
      if (localMp3) gdriveFiles.push({ name: localMp3 });
    }

    const icloudPaths: string[] = [];
    if (job.syncIcloud && this.env.icloud.dir) {
      if (localMp4) icloudPaths.push(path.join(this.env.icloud.dir, localMp4));
      if (localMp3) icloudPaths.push(path.join(this.env.icloud.dir, localMp3));
    }

    const gdriveFolderId = (process.env.EARSUB_GDRIVE_FOLDER_ID || '').trim();
    const cloudSync: CloudSyncResult = {
      icloudPaths,
      gdriveFolderUrl: job.syncGdrive
        ? gdriveFolderId
          ? `https://drive.google.com/drive/folders/${gdriveFolderId}`
          : 'https://drive.google.com/drive/my-drive'
        : undefined,
      gdriveFiles,
      warnings: [],
    };

    job.output = {
      mp4File: localMp4,
      mp3File: localMp3,
      srtFile: localSrt,
      subtitleSource: 'Colab 云端全自动处理',
      cloudSync,
    };

    const uploadedText =
      gdriveFiles.length > 0
        ? `（已直传 Google Drive/EarSub：${gdriveFiles.map((f) => f.name).join('、')}）`
        : '';
    this.setStage(job, 'done', 100, `☁️ Google Colab 云端配音完成并已自动关机${uploadedText}`);
  }
}
