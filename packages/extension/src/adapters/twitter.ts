import {
  cleanSubtitleText,
  parseVttOrSrt,
  type SubtitleCue,
  type TargetLanguage,
} from '@earsub/core';
import { sendBackgroundMessage, type FetchTextResponse } from '../shared/messages.js';
import { callPageBridge } from './bridgeClient.js';
import type { SiteAdapter, SubtitleExtraction } from './types.js';

interface CapturedResource {
  url: string;
  body: string;
  capturedAt: number;
  mediaId?: string;
}

interface TwitterBridgeHints {
  ok: boolean;
  capturedM3u8: CapturedResource[];
  capturedVtt: CapturedResource[];
  perfUrls: string[];
}

interface HlsSubtitleTrack {
  language: string;
  name: string;
  uri: string;
  isDefault: boolean;
}

function extractMediaIdFromString(input: string): string | undefined {
  if (!input) return undefined;
  const m = input.match(
    /(?:amplify_video|ext_tw_video|tweet_video|subtitles)[/_-](?:thumb\/)?(\d{10,})/,
  );
  if (m) return m[1];
  const generic = input.match(/\/(\d{15,22})\//);
  return generic?.[1];
}

function extractVideoMediaId(video: HTMLVideoElement): string | undefined {
  if (video.poster) {
    const id = extractMediaIdFromString(video.poster);
    if (id) return id;
  }
  const src = video.currentSrc || video.src;
  if (src) {
    const id = extractMediaIdFromString(src);
    if (id) return id;
  }
  // Check nearby poster image inside X videoPlayer
  const player = video.closest('[data-testid="videoPlayer"], [data-testid="videoComponent"]');
  const img = player?.querySelector('img[src*="twimg.com"]') as HTMLImageElement | null;
  if (img?.src) {
    const id = extractMediaIdFromString(img.src);
    if (id) return id;
  }
  return undefined;
}

function parseHlsSubtitleTracks(masterContent: string, masterUrl: string): HlsSubtitleTrack[] {
  const tracks: HlsSubtitleTrack[] = [];
  const lines = masterContent.split(/\r?\n/);

  for (const line of lines) {
    if (!line.startsWith('#EXT-X-MEDIA:')) continue;
    if (!/TYPE=SUBTITLES/i.test(line)) continue;

    const uriMatch = line.match(/URI="([^"]+)"/i);
    if (!uriMatch?.[1]) continue;

    const langMatch = line.match(/LANGUAGE="([^"]+)"/i);
    const nameMatch = line.match(/NAME="([^"]+)"/i);
    const isDefault = /DEFAULT=YES/i.test(line);

    let resolvedUri = uriMatch[1];
    try {
      resolvedUri = new URL(uriMatch[1], masterUrl).href;
    } catch {
      // keep raw
    }

    tracks.push({
      language: langMatch?.[1] || '',
      name: nameMatch?.[1] || '',
      uri: resolvedUri,
      isDefault,
    });
  }

  return tracks;
}

function pickBestHlsTrack(
  tracks: HlsSubtitleTrack[],
  targetLanguage: TargetLanguage,
): HlsSubtitleTrack | null {
  if (tracks.length === 0) return null;
  const targetPrefix = targetLanguage.split('-')[0].toLowerCase();
  const nonTarget = tracks.filter(
    (t) => t.language && !t.language.toLowerCase().startsWith(targetPrefix),
  );
  const pool = nonTarget.length > 0 ? nonTarget : tracks;
  return pool.find((t) => t.isDefault) ?? pool[0] ?? null;
}

async function fetchRemoteText(url: string): Promise<string | null> {
  const res = await sendBackgroundMessage<FetchTextResponse>({
    type: 'FETCH_TEXT',
    url,
  });
  return res.ok ? res.text : null;
}

async function fetchSubtitlesFromUri(uri: string): Promise<SubtitleCue[]> {
  const body = await fetchRemoteText(uri);
  if (!body) return [];

  if (body.trimStart().startsWith('WEBVTT') || body.includes('-->')) {
    return parseVttOrSrt(body);
  }

  // Subtitle sub-playlist (.m3u8) containing multiple .vtt segments
  if (body.includes('#EXTM3U')) {
    const vttUrls: string[] = [];
    for (const rawLine of body.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      try {
        vttUrls.push(new URL(line, uri).href);
      } catch {
        // skip invalid line
      }
    }
    if (vttUrls.length === 0) return [];

    // Fetch VTT chunks with bounded concurrency
    const allCues: SubtitleCue[] = [];
    const concurrency = 6;
    let cursor = 0;
    const results: SubtitleCue[][] = new Array(vttUrls.length);

    async function worker() {
      while (cursor < vttUrls.length) {
        const idx = cursor++;
        const vttText = await fetchRemoteText(vttUrls[idx]);
        results[idx] = vttText ? parseVttOrSrt(vttText) : [];
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(concurrency, vttUrls.length) }, () => worker()),
    );
    for (const list of results) {
      if (list) allCues.push(...list);
    }

    return allCues.sort((a, b) => a.start - b.start);
  }

  return [];
}

function readNativeTextTracks(video: HTMLVideoElement): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  const tracks = video.textTracks;
  if (!tracks || tracks.length === 0) return cues;

  for (let i = 0; i < tracks.length; i++) {
    const track = tracks[i];
    if (track.kind !== 'subtitles' && track.kind !== 'captions') continue;
    if (track.mode === 'disabled') {
      track.mode = 'hidden';
    }
    if (!track.cues || track.cues.length === 0) continue;

    for (let j = 0; j < track.cues.length; j++) {
      const c = track.cues[j] as VTTCue;
      const text = cleanSubtitleText(c.text || '');
      if (text && Number.isFinite(c.startTime) && c.endTime > c.startTime) {
        cues.push({ start: c.startTime, end: c.endTime, text });
      }
    }
    if (cues.length > 0) return cues;
  }

  return cues;
}

export const twitterAdapter: SiteAdapter = {
  id: 'twitter',
  displayName: 'X / Twitter',

  matches(url: URL) {
    const host = url.hostname.toLowerCase();
    return host === 'x.com' || host.endsWith('.x.com') || host.includes('twitter.com');
  },

  findVideos() {
    const all = Array.from(document.querySelectorAll('video'));
    return all.filter((v) => {
      const rect = v.getBoundingClientRect();
      return rect.width >= 180 && rect.height >= 100;
    });
  },

  getMountContainer(video: HTMLVideoElement) {
    return (
      (video.closest('[data-testid="videoPlayer"]') as HTMLElement | null) ||
      (video.closest('[data-testid="videoComponent"]') as HTMLElement | null) ||
      video.parentElement
    );
  },

  getVideoKey(video: HTMLVideoElement) {
    const mediaId = extractVideoMediaId(video);
    if (mediaId) return `x:${mediaId}`;
    const articleLink = video
      .closest('article')
      ?.querySelector('a[href*="/status/"]') as HTMLAnchorElement | null;
    if (articleLink?.href) return `x:${articleLink.href}`;
    return `x:${location.pathname}:${video.poster || video.currentSrc || 'video'}`;
  },

  getShareableVideoUrl(video: HTMLVideoElement) {
    const articleLink = video
      .closest('article')
      ?.querySelector('a[href*="/status/"]') as HTMLAnchorElement | null;
    if (articleLink?.href) return articleLink.href;
    return location.href;
  },

  async extractSubtitles(
    video: HTMLVideoElement,
    targetLanguage: TargetLanguage,
  ): Promise<SubtitleExtraction> {
    const videoKey = this.getVideoKey(video);
    const mediaId = extractVideoMediaId(video);

    // 1. Check browser native <video>.textTracks first
    const nativeCues = readNativeTextTracks(video);
    if (nativeCues.length > 0) {
      return { ok: true, cues: nativeCues, videoKey };
    }

    // 2. Ask MAIN-world bridge for intercepted HLS playlists, VTTs, and resource timing URLs
    let hints: TwitterBridgeHints | null = null;
    try {
      hints = await callPageBridge<TwitterBridgeHints>('GET_TWITTER_HINTS');
    } catch {
      hints = null;
    }

    if (hints?.ok) {
      // 2a. Check directly captured .vtt bodies
      const vttCandidates = mediaId
        ? hints.capturedVtt.filter((v) => v.mediaId === mediaId)
        : hints.capturedVtt;
      if (vttCandidates.length > 0) {
        const mergedVttCues: SubtitleCue[] = [];
        for (const item of vttCandidates) {
          mergedVttCues.push(...parseVttOrSrt(item.body));
        }
        if (mergedVttCues.length > 0) {
          return {
            ok: true,
            cues: mergedVttCues.sort((a, b) => a.start - b.start),
            videoKey,
          };
        }
      }

      // 2b. Check directly captured .m3u8 master playlists containing TYPE=SUBTITLES
      const orderedM3u8 = [...hints.capturedM3u8].reverse();
      const matchedM3u8 = mediaId
        ? [
            ...orderedM3u8.filter((m) => m.mediaId === mediaId),
            ...orderedM3u8.filter((m) => m.mediaId !== mediaId && location.pathname.includes('/status/')),
          ]
        : orderedM3u8;

      for (const playlist of matchedM3u8) {
        const tracks = parseHlsSubtitleTracks(playlist.body, playlist.url);
        const chosen = pickBestHlsTrack(tracks, targetLanguage);
        if (chosen) {
          const cues = await fetchSubtitlesFromUri(chosen.uri);
          if (cues.length > 0) {
            return { ok: true, cues, sourceLanguage: chosen.language, videoKey };
          }
        }
      }

      // 2c. Scan performance resource entries (catches videos that loaded before interaction)
      const perfUrls = [...hints.perfUrls].reverse();
      const matchingPerfVtt = perfUrls.filter(
        (u) => u.toLowerCase().includes('.vtt') && (!mediaId || u.includes(mediaId)),
      );
      if (matchingPerfVtt.length > 0) {
        const cues = await fetchSubtitlesFromUri(matchingPerfVtt[0]);
        if (cues.length > 0) {
          return { ok: true, cues, videoKey };
        }
      }

      const matchingPerfM3u8 = perfUrls.filter(
        (u) =>
          u.toLowerCase().includes('.m3u8') &&
          (!mediaId || u.includes(mediaId) || location.pathname.includes('/status/')),
      );
      const checkedUrls = new Set<string>();
      for (const m3u8Url of matchingPerfM3u8.slice(0, 6)) {
        if (checkedUrls.has(m3u8Url)) continue;
        checkedUrls.add(m3u8Url);
        const m3u8Text = await fetchRemoteText(m3u8Url);
        if (!m3u8Text) continue;
        const tracks = parseHlsSubtitleTracks(m3u8Text, m3u8Url);
        const chosen = pickBestHlsTrack(tracks, targetLanguage);
        if (chosen) {
          const cues = await fetchSubtitlesFromUri(chosen.uri);
          if (cues.length > 0) {
            return { ok: true, cues, sourceLanguage: chosen.language, videoKey };
          }
        }
      }
    }

    // 3. Last resort: check if X player has a native CC toggle button and wait briefly for textTracks/.vtt
    const playerRoot = this.getMountContainer(video);
    const ccBtn = playerRoot?.querySelector(
      'button[aria-label*="caption" i], button[aria-label*="字幕" i], [data-testid="captions"]',
    ) as HTMLButtonElement | null;
    if (ccBtn) {
      ccBtn.click();
      await new Promise((r) => setTimeout(r, 900));
      const postClickNative = readNativeTextTracks(video);
      if (postClickNative.length > 0) {
        return { ok: true, cues: postClickNative, videoKey };
      }
      try {
        const refreshed = await callPageBridge<TwitterBridgeHints>('GET_TWITTER_HINTS');
        const newestVtt = [...(refreshed.capturedVtt || [])]
          .reverse()
          .find((v) => !mediaId || v.mediaId === mediaId);
        if (newestVtt) {
          const cues = parseVttOrSrt(newestVtt.body);
          if (cues.length > 0) return { ok: true, cues, videoKey };
        }
      } catch {
        // ignore
      }
    }

    return { ok: false, reason: 'no-subtitles' };
  },
};
