import {
  parseVttOrSrt,
  parseYouTubeJson3,
  parseYouTubeXml,
  type SubtitleCue,
  type TargetLanguage,
} from '@earsub/core';
import { callPageBridge } from './bridgeClient.js';
import type { SiteAdapter, SubtitleExtraction } from './types.js';

interface YouTubeBridgeResult {
  ok: boolean;
  raw?: string;
  url?: string;
  languageCode?: string;
  error?: string;
}

function getYouTubeVideoId(): string {
  const url = new URL(location.href);
  const v = url.searchParams.get('v');
  if (v) return v;
  const shorts = url.pathname.match(/\/shorts\/([A-Za-z0-9_-]+)/);
  if (shorts?.[1]) return shorts[1];
  const live = url.pathname.match(/\/live\/([A-Za-z0-9_-]+)/);
  if (live?.[1]) return live[1];
  return location.pathname + location.search;
}

function parseRawYouTubeCaptions(raw: string): SubtitleCue[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('{')) {
    try {
      return parseYouTubeJson3(JSON.parse(trimmed));
    } catch {
      return [];
    }
  }
  if (trimmed.startsWith('WEBVTT') || trimmed.includes('-->')) {
    return parseVttOrSrt(trimmed);
  }
  if (trimmed.includes('<text') || trimmed.includes('<p ') || trimmed.includes('<timedtext')) {
    return parseYouTubeXml(trimmed);
  }
  return [];
}

export const youtubeAdapter: SiteAdapter = {
  id: 'youtube',
  displayName: 'YouTube',

  matches(url: URL) {
    return url.hostname.toLowerCase().includes('youtube.com');
  },

  findVideos() {
    const main = document.querySelector('#movie_player video.html5-main-video') as
      | HTMLVideoElement
      | null;
    if (main) {
      const rect = main.getBoundingClientRect();
      if (rect.width >= 200 && rect.height >= 120) return [main];
    }

    // Shorts or mobile player
    const candidates = Array.from(document.querySelectorAll('video')).filter((v) => {
      const rect = v.getBoundingClientRect();
      return rect.width >= 200 && rect.height >= 150 && rect.bottom > 0 && rect.top < window.innerHeight;
    });
    return candidates.slice(0, 1);
  },

  getMountContainer(video: HTMLVideoElement) {
    return (
      (video.closest('#movie_player') as HTMLElement | null) ||
      (video.closest('.html5-video-player') as HTMLElement | null) ||
      (video.closest('ytd-reel-video-renderer') as HTMLElement | null) ||
      video.parentElement
    );
  },

  getVideoKey() {
    return `yt:${getYouTubeVideoId()}`;
  },

  getShareableVideoUrl() {
    return location.href;
  },

  async extractSubtitles(
    _video: HTMLVideoElement,
    targetLanguage: TargetLanguage,
  ): Promise<SubtitleExtraction> {
    const videoId = getYouTubeVideoId();
    const videoKey = `yt:${videoId}`;

    try {
      const res = await callPageBridge<YouTubeBridgeResult>(
        'GET_YOUTUBE_SUBTITLES',
        { videoId, targetLanguage },
        6000,
      );

      if (!res?.ok || !res.raw) {
        return {
          ok: false,
          reason: res?.error === 'NO_CAPTIONS' ? 'no-subtitles' : 'no-subtitles',
          message: res?.error,
        };
      }

      const cues = parseRawYouTubeCaptions(res.raw);
      if (cues.length === 0) {
        return { ok: false, reason: 'no-subtitles' };
      }

      return {
        ok: true,
        cues,
        sourceLanguage: res.languageCode,
        videoKey,
      };
    } catch (err) {
      return {
        ok: false,
        reason: 'error',
        message: err instanceof Error ? err.message : String(err),
      };
    }
  },
};
