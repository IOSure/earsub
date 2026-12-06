import { parseBilibiliJson, type TargetLanguage } from '@earsub/core';
import { sendBackgroundMessage, type FetchTextResponse } from '../shared/messages.js';
import { callPageBridge } from './bridgeClient.js';
import type { SiteAdapter, SubtitleExtraction } from './types.js';

interface BilibiliBridgeResult {
  ok: boolean;
  subtitleUrl?: string;
  languageCode?: string;
  languageLabel?: string;
  error?: string;
}

export const bilibiliAdapter: SiteAdapter = {
  id: 'bilibili',
  displayName: 'Bilibili',

  matches(url: URL) {
    return url.hostname.toLowerCase().includes('bilibili.com');
  },

  findVideos() {
    const primary = document.querySelector(
      '.bpx-player-video-wrap video, #bilibili-player video',
    ) as HTMLVideoElement | null;
    if (primary) {
      const rect = primary.getBoundingClientRect();
      if (rect.width >= 200 && rect.height >= 120) return [primary];
    }
    return [];
  },

  getMountContainer(video: HTMLVideoElement) {
    return (
      (video.closest('.bpx-player-video-area') as HTMLElement | null) ||
      (video.closest('.bpx-player-video-wrap') as HTMLElement | null) ||
      (video.closest('#bilibili-player') as HTMLElement | null) ||
      video.parentElement
    );
  },

  getVideoKey() {
    const p = new URLSearchParams(location.search).get('p') || '1';
    return `bili:${location.pathname}?p=${p}`;
  },

  getShareableVideoUrl() {
    return location.href;
  },

  async extractSubtitles(
    _video: HTMLVideoElement,
    targetLanguage: TargetLanguage,
  ): Promise<SubtitleExtraction> {
    const videoKey = this.getVideoKey(_video);

    try {
      const res = await callPageBridge<BilibiliBridgeResult>(
        'GET_BILIBILI_SUBTITLES',
        { targetLanguage },
        6000,
      );

      if (!res?.ok || !res.subtitleUrl) {
        return { ok: false, reason: 'no-subtitles', message: res?.error };
      }

      const fetched = await sendBackgroundMessage<FetchTextResponse>({
        type: 'FETCH_TEXT',
        url: res.subtitleUrl,
      });

      if (!fetched.ok) {
        return { ok: false, reason: 'error', message: fetched.error };
      }

      const payload = JSON.parse(fetched.text) as unknown;
      const cues = parseBilibiliJson(payload);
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
