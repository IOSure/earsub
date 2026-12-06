import type { SubtitleCue, TargetLanguage } from '@earsub/core';

export type SiteId = 'youtube' | 'bilibili' | 'twitter';

export interface SubtitleExtractResult {
  ok: true;
  cues: SubtitleCue[];
  sourceLanguage?: string;
  videoKey: string;
}

export interface SubtitleExtractFailure {
  ok: false;
  reason: 'no-subtitles' | 'error';
  message?: string;
}

export type SubtitleExtraction = SubtitleExtractResult | SubtitleExtractFailure;

export interface SiteAdapter {
  readonly id: SiteId;
  readonly displayName: string;
  matches(url: URL): boolean;
  findVideos(): HTMLVideoElement[];
  getMountContainer(video: HTMLVideoElement): HTMLElement | null;
  getVideoKey(video: HTMLVideoElement): string;
  getShareableVideoUrl(video: HTMLVideoElement): string;
  extractSubtitles(
    video: HTMLVideoElement,
    targetLanguage: TargetLanguage,
  ): Promise<SubtitleExtraction>;
}
