import { bilibiliAdapter } from './bilibili.js';
import { twitterAdapter } from './twitter.js';
import type { SiteAdapter } from './types.js';
import { youtubeAdapter } from './youtube.js';

export type { SiteAdapter, SiteId, SubtitleExtraction } from './types.js';

const ALL_ADAPTERS: SiteAdapter[] = [twitterAdapter, youtubeAdapter, bilibiliAdapter];

export function resolveSiteAdapter(urlStr = location.href): SiteAdapter | null {
  try {
    const url = new URL(urlStr);
    return ALL_ADAPTERS.find((adapter) => adapter.matches(url)) ?? null;
  } catch {
    return null;
  }
}
