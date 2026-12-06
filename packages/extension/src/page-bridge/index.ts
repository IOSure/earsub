// Runs in the page's MAIN world (document_start) to observe player subtitle tracks
// and HLS/timedtext network requests without breaking any native site behavior.

interface CapturedResource {
  url: string;
  body: string;
  capturedAt: number;
  mediaId?: string;
}

interface YouTubeCaptionTrack {
  baseUrl: string;
  languageCode: string;
  name?: { simpleText?: string; runs?: Array<{ text?: string }> };
  kind?: string;
}

interface BridgeRequestMessage {
  source: 'EARSUB_CONTENT';
  requestId: string;
  action:
    | 'GET_TWITTER_HINTS'
    | 'GET_YOUTUBE_SUBTITLES'
    | 'GET_BILIBILI_SUBTITLES';
  payload?: Record<string, unknown>;
}

(() => {
  if ((window as unknown as Record<string, boolean>).__EARSUB_BRIDGE_INSTALLED__) {
    return;
  }
  (window as unknown as Record<string, boolean>).__EARSUB_BRIDGE_INSTALLED__ = true;

  const MAX_CAPTURED = 80;
  const capturedM3u8: CapturedResource[] = [];
  const capturedVtt: CapturedResource[] = [];
  const capturedYtTimedtext: CapturedResource[] = [];
  let latestYtTracks: { videoId: string; tracks: YouTubeCaptionTrack[] } | null = null;

  function extractTwitterMediaId(url: string): string | undefined {
    const m = url.match(
      /(?:amplify_video|ext_tw_video|tweet_video|subtitles)[/_-](?:thumb\/)?(\d{10,})/,
    );
    if (m) return m[1];
    const generic = url.match(/\/(\d{15,22})\//);
    return generic?.[1];
  }

  function pushCapped(list: CapturedResource[], item: CapturedResource) {
    const existingIdx = list.findIndex((x) => x.url === item.url);
    if (existingIdx !== -1) {
      list[existingIdx] = item;
      return;
    }
    list.push(item);
    if (list.length > MAX_CAPTURED) {
      list.shift();
    }
  }

  function shouldInspectUrl(url: string): 'm3u8' | 'vtt' | 'yt-timedtext' | 'yt-player' | null {
    if (!url) return null;
    const lower = url.toLowerCase();
    if (lower.includes('twimg.com') && lower.includes('.m3u8')) return 'm3u8';
    if ((lower.includes('twimg.com') || lower.includes('twitter') || lower.includes('x.com')) && lower.includes('.vtt')) {
      return 'vtt';
    }
    if (lower.includes('youtube.com/api/timedtext')) return 'yt-timedtext';
    if (lower.includes('youtube.com/youtubei/v1/player')) return 'yt-player';
    return null;
  }

  function recordCaptured(kind: 'm3u8' | 'vtt' | 'yt-timedtext' | 'yt-player', url: string, body: string) {
    if (!body || body.trim().length === 0) return;
    const now = Date.now();

    if (kind === 'm3u8') {
      pushCapped(capturedM3u8, {
        url,
        body,
        capturedAt: now,
        mediaId: extractTwitterMediaId(url),
      });
    } else if (kind === 'vtt') {
      pushCapped(capturedVtt, {
        url,
        body,
        capturedAt: now,
        mediaId: extractTwitterMediaId(url),
      });
    } else if (kind === 'yt-timedtext') {
      pushCapped(capturedYtTimedtext, {
        url,
        body,
        capturedAt: now,
      });
    } else if (kind === 'yt-player') {
      try {
        const json = JSON.parse(body) as {
          videoDetails?: { videoId?: string };
          captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: YouTubeCaptionTrack[] } };
        };
        const videoId = json.videoDetails?.videoId;
        const tracks = json.captions?.playerCaptionsTracklistRenderer?.captionTracks;
        if (videoId && Array.isArray(tracks)) {
          latestYtTracks = { videoId, tracks };
        }
      } catch {
        // ignore parse errors
      }
    }
  }

  // Hook window.fetch passively
  const origFetch = window.fetch.bind(window);
  window.fetch = async function (...args: Parameters<typeof fetch>): Promise<Response> {
    const response = await origFetch(...args);
    try {
      const input = args[0];
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const kind = shouldInspectUrl(url);
      if (kind && response.ok) {
        response
          .clone()
          .text()
          .then((text) => recordCaptured(kind, url, text))
          .catch(() => {});
      }
    } catch {
      // never interfere with site fetch
    }
    return response;
  };

  // Hook XMLHttpRequest passively
  const origXhrOpen = XMLHttpRequest.prototype.open;
  const origXhrSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (
    this: XMLHttpRequest & { __earsubUrl?: string },
    method: string,
    url: string | URL,
    ...rest: unknown[]
  ) {
    this.__earsubUrl = typeof url === 'string' ? url : url.href;
    return (origXhrOpen as (...a: unknown[]) => void).call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (
    this: XMLHttpRequest & { __earsubUrl?: string },
    body?: Document | XMLHttpRequestBodyInit | null,
  ) {
    const url = this.__earsubUrl;
    const kind = url ? shouldInspectUrl(url) : null;
    if (kind && url) {
      this.addEventListener('load', () => {
        try {
          if (this.status >= 200 && this.status < 300 && typeof this.responseText === 'string') {
            recordCaptured(kind, url, this.responseText);
          }
        } catch {
          // ignore non-text responseType
        }
      });
    }
    return origXhrSend.call(this, body);
  };

  function getPerformanceTwimgResources() {
    try {
      const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
      const urls: string[] = [];
      for (const e of entries) {
        const name = e.name || '';
        const lower = name.toLowerCase();
        if (lower.includes('twimg.com') && (lower.includes('.m3u8') || lower.includes('.vtt'))) {
          urls.push(name);
        }
      }
      return urls;
    } catch {
      return [];
    }
  }

  function getYouTubePlayerTracks(videoId: string): YouTubeCaptionTrack[] {
    // 1. Live movie_player.getPlayerResponse()
    try {
      const player = document.querySelector('#movie_player') as
        | (HTMLElement & { getPlayerResponse?: () => unknown })
        | null;
      const resp = player?.getPlayerResponse?.() as
        | {
            videoDetails?: { videoId?: string };
            captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: YouTubeCaptionTrack[] } };
          }
        | undefined;
      if (resp?.captions?.playerCaptionsTracklistRenderer?.captionTracks) {
        if (!videoId || resp.videoDetails?.videoId === videoId) {
          return resp.captions.playerCaptionsTracklistRenderer.captionTracks;
        }
      }
    } catch {
      // ignore
    }

    // 2. Intercepted youtubei/v1/player
    if (latestYtTracks && (!videoId || latestYtTracks.videoId === videoId)) {
      return latestYtTracks.tracks;
    }

    // 3. Initial ytInitialPlayerResponse
    try {
      const init = (window as unknown as {
        ytInitialPlayerResponse?: {
          videoDetails?: { videoId?: string };
          captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: YouTubeCaptionTrack[] } };
        };
      }).ytInitialPlayerResponse;
      if (
        init?.captions?.playerCaptionsTracklistRenderer?.captionTracks &&
        (!videoId || init.videoDetails?.videoId === videoId)
      ) {
        return init.captions.playerCaptionsTracklistRenderer.captionTracks;
      }
    } catch {
      // ignore
    }

    return [];
  }

  function pickPreferredTrack(
    tracks: YouTubeCaptionTrack[],
    targetLang: string,
  ): YouTubeCaptionTrack | null {
    if (tracks.length === 0) return null;
    const targetPrefix = targetLang.split('-')[0].toLowerCase();
    // Prefer a human-authored foreign track first, then auto-generated foreign track, then any track
    const nonTarget = tracks.filter(
      (t) => !t.languageCode.toLowerCase().startsWith(targetPrefix),
    );
    const pool = nonTarget.length > 0 ? nonTarget : tracks;
    const manual = pool.find((t) => t.kind !== 'asr');
    return manual ?? pool[0] ?? null;
  }

  async function resolveYouTubeSubtitles(videoId: string, targetLang: string) {
    // 1. Check already intercepted live timedtext for this videoId
    const matchedCaptured = [...capturedYtTimedtext]
      .reverse()
      .find((item) => !videoId || item.url.includes(`v=${videoId}`));
    if (matchedCaptured) {
      return {
        ok: true,
        raw: matchedCaptured.body,
        url: matchedCaptured.url,
        source: 'intercepted-timedtext',
      };
    }

    const tracks = getYouTubePlayerTracks(videoId);
    const chosen = pickPreferredTrack(tracks, targetLang);

    // 2. Try fetching track baseUrl directly in MAIN world (with page cookies/origin)
    if (chosen?.baseUrl) {
      try {
        const json3Url = chosen.baseUrl.includes('fmt=')
          ? chosen.baseUrl
          : `${chosen.baseUrl}&fmt=json3`;
        const res = await origFetch(json3Url, { credentials: 'include' });
        const text = await res.text();
        if (res.ok && text.trim().length > 10) {
          return {
            ok: true,
            raw: text,
            url: json3Url,
            languageCode: chosen.languageCode,
            source: 'direct-track',
          };
        }
      } catch {
        // fallback below (PO Token protected)
      }
    }

    // 3. PO-Token safe trigger: ask YouTube's own player to load captions briefly so our hook catches the signed timedtext!
    try {
      const player = document.querySelector('#movie_player') as
        | (HTMLElement & {
            loadModule?: (m: string) => void;
            setOption?: (m: string, k: string, v: unknown) => void;
          })
        | null;
      const ccBtn = document.querySelector('.ytp-subtitles-button') as HTMLButtonElement | null;
      const wasPressed = ccBtn?.getAttribute('aria-pressed') === 'true';

      const beforeCount = capturedYtTimedtext.length;
      if (player?.loadModule) {
        player.loadModule('captions');
      }
      if (ccBtn && !wasPressed) {
        ccBtn.click();
      } else if (player?.setOption && chosen) {
        player.setOption('captions', 'track', { languageCode: chosen.languageCode });
      }

      // Wait up to 2200ms for YouTube player to fetch signed timedtext
      const deadline = Date.now() + 2200;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 150));
        if (capturedYtTimedtext.length > beforeCount) {
          const newest = [...capturedYtTimedtext]
            .reverse()
            .find((item) => !videoId || item.url.includes(`v=${videoId}`));
          if (newest) {
            // Restore CC button if user originally had it off
            if (ccBtn && !wasPressed && ccBtn.getAttribute('aria-pressed') === 'true') {
              ccBtn.click();
            }
            return {
              ok: true,
              raw: newest.body,
              url: newest.url,
              languageCode: chosen?.languageCode,
              source: 'player-triggered-timedtext',
            };
          }
        }
      }

      if (ccBtn && !wasPressed && ccBtn.getAttribute('aria-pressed') === 'true') {
        ccBtn.click();
      }
    } catch {
      // ignore
    }

    return {
      ok: false,
      error: tracks.length === 0 ? 'NO_CAPTIONS' : 'CAPTION_FETCH_EMPTY',
      trackCount: tracks.length,
    };
  }

  async function resolveBilibiliSubtitles(targetLang: string) {
    try {
      const state = (window as unknown as {
        __INITIAL_STATE__?: {
          aid?: number;
          bvid?: string;
          cid?: number;
          p?: number;
          videoData?: {
            aid?: number;
            bvid?: string;
            cid?: number;
            pages?: Array<{ page?: number; cid?: number }>;
          };
        };
      }).__INITIAL_STATE__;

      const urlMatch = location.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/);
      const bvid = urlMatch?.[1] || state?.bvid || state?.videoData?.bvid || '';
      const pParam = Number(new URLSearchParams(location.search).get('p') || state?.p || 1);
      let cid =
        state?.videoData?.pages?.find((pg) => pg.page === pParam)?.cid ||
        state?.cid ||
        state?.videoData?.cid ||
        0;
      const aid = state?.aid || state?.videoData?.aid || 0;

      // Refresh cid via view API on SPA navigation where __INITIAL_STATE__ might be stale
      if (bvid) {
        try {
          const viewRes = await origFetch(
            `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`,
            { credentials: 'include' },
          );
          const viewJson = (await viewRes.json()) as {
            data?: { cid?: number; pages?: Array<{ page?: number; cid?: number }> };
          };
          const freshCid =
            viewJson.data?.pages?.find((pg) => pg.page === pParam)?.cid || viewJson.data?.cid;
          if (freshCid) cid = freshCid;
        } catch {
          // keep initial state cid
        }
      }

      if (!cid || (!bvid && !aid)) {
        return { ok: false, error: 'NO_VIDEO_ID' };
      }

      const query = bvid
        ? `bvid=${encodeURIComponent(bvid)}&cid=${cid}`
        : `aid=${aid}&cid=${cid}`;

      let subtitles: Array<{ lan?: string; lan_doc?: string; subtitle_url?: string }> = [];
      for (const endpoint of [
        `https://api.bilibili.com/x/player/wbi/v2?${query}`,
        `https://api.bilibili.com/x/player/v2?${query}`,
      ]) {
        try {
          const res = await origFetch(endpoint, { credentials: 'include' });
          const json = (await res.json()) as {
            data?: {
              subtitle?: {
                subtitles?: Array<{ lan?: string; lan_doc?: string; subtitle_url?: string }>;
              };
            };
          };
          const list = json.data?.subtitle?.subtitles;
          if (Array.isArray(list) && list.length > 0) {
            subtitles = list;
            break;
          }
        } catch {
          // try next endpoint
        }
      }

      if (subtitles.length === 0) {
        return { ok: false, error: 'NO_CAPTIONS' };
      }

      const targetPrefix = targetLang.split('-')[0].toLowerCase();
      // Prefer non-target subtitle so we translate foreign -> target; fallback to any subtitle
      const nonTarget = subtitles.filter(
        (s) => s.subtitle_url && !(s.lan || '').toLowerCase().includes(targetPrefix),
      );
      const valid = subtitles.filter((s) => Boolean(s.subtitle_url));
      const chosen = nonTarget[0] ?? valid[0];
      if (!chosen?.subtitle_url) {
        return { ok: false, error: 'NO_CAPTIONS' };
      }

      const fullUrl = chosen.subtitle_url.startsWith('//')
        ? `https:${chosen.subtitle_url}`
        : chosen.subtitle_url;

      return {
        ok: true,
        subtitleUrl: fullUrl,
        languageCode: chosen.lan || '',
        languageLabel: chosen.lan_doc || '',
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  window.addEventListener('message', async (event: MessageEvent<BridgeRequestMessage>) => {
    if (event.source !== window || event.data?.source !== 'EARSUB_CONTENT') return;
    const { requestId, action, payload } = event.data;

    let result: unknown = { ok: false, error: 'Unknown bridge action' };
    try {
      if (action === 'GET_TWITTER_HINTS') {
        result = {
          ok: true,
          capturedM3u8: capturedM3u8.slice(-30),
          capturedVtt: capturedVtt.slice(-30),
          perfUrls: getPerformanceTwimgResources().slice(-50),
        };
      } else if (action === 'GET_YOUTUBE_SUBTITLES') {
        result = await resolveYouTubeSubtitles(
          String(payload?.videoId || ''),
          String(payload?.targetLanguage || 'zh-CN'),
        );
      } else if (action === 'GET_BILIBILI_SUBTITLES') {
        result = await resolveBilibiliSubtitles(String(payload?.targetLanguage || 'zh-CN'));
      }
    } catch (err) {
      result = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }

    window.postMessage(
      {
        source: 'EARSUB_BRIDGE',
        requestId,
        result,
      },
      '*',
    );
  });
})();
