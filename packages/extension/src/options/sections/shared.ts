import type { EarSubSettings } from '@earsub/core';
import type { Dict } from '../../shared/i18n.js';

export const CUSTOM_MODEL_SENTINEL = '__custom__';

export interface SectionCommonProps {
  settings: EarSubSettings;
  updateSettings: (updater: (prev: EarSubSettings) => EarSubSettings) => void;
  isZh: boolean;
  t: Dict;
}

/**
 * Requests optional HTTPS origin permission when a user configures a custom third-party
 * OpenAI-compatible Base URL outside the built-in official host_permissions list.
 */
export async function ensureOriginPermissionIfNeeded(rawUrl: string): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.contains) return;
  let originPattern: string;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return;
    originPattern = `${parsed.origin}/*`;
  } catch {
    return;
  }
  try {
    const already = await chrome.permissions.contains({ origins: [originPattern] });
    if (!already) {
      await chrome.permissions.request({ origins: [originPattern] });
    }
  } catch {
    // User declined or browser ignored; downstream fetch will surface a clear diagnostic if blocked
  }
}
