import type { SubtitleCue } from '../types.js';

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

export function cleanSubtitleText(raw: string): string {
  const decoded = decodeHtmlEntities(raw);
  return decoded
    .replace(/<[^>]+>/g, '') // Strip WebVTT/HTML tags like <c>, <i>
    .replace(/\[(?:music|applause|laughter|cheering|silence|音乐|掌声|笑声)\]/gi, ' ')
    .replace(/[♪♫]+/g, ' ')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseTimestampToSeconds(ts: string): number {
  const clean = ts.trim().replace(',', '.');
  const parts = clean.split(':').map(Number);
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  return parts[0] ?? 0;
}

/**
 * Parses WebVTT (.vtt) or SRT (.srt) subtitle text into normalized cues.
 */
export function parseVttOrSrt(content: string): SubtitleCue[] {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;
    if (lines[0].startsWith('WEBVTT') || lines[0].startsWith('NOTE') || lines[0].startsWith('STYLE')) {
      continue;
    }

    const timeLineIdx = lines.findIndex((line) => line.includes('-->'));
    if (timeLineIdx === -1) continue;

    const timeLine = lines[timeLineIdx];
    const match = timeLine.match(/(\d{1,2}:)?\d{2}:\d{2}[.,]\d{3}\s*-->\s*(\d{1,2}:)?\d{2}:\d{2}[.,]\d{3}/);
    if (!match) continue;

    const [startRaw, endRaw] = match[0].split('-->').map((s) => s.trim());
    const start = parseTimestampToSeconds(startRaw);
    const end = parseTimestampToSeconds(endRaw);
    const text = cleanSubtitleText(lines.slice(timeLineIdx + 1).join(' '));

    if (!text || end <= start) continue;
    cues.push({ start, end, text });
  }

  return deduplicateRollingCues(cues);
}

/**
 * Parses YouTube timedtext JSON3 payload.
 */
export function parseYouTubeJson3(payload: unknown): SubtitleCue[] {
  if (!payload || typeof payload !== 'object') return [];
  const events = (payload as { events?: unknown[] }).events;
  if (!Array.isArray(events)) return [];

  const cues: SubtitleCue[] = [];
  for (const ev of events) {
    if (!ev || typeof ev !== 'object') continue;
    const event = ev as {
      tStartMs?: number;
      dDurationMs?: number;
      segs?: Array<{ utf8?: string }>;
    };
    if (typeof event.tStartMs !== 'number' || !Array.isArray(event.segs)) continue;

    const text = cleanSubtitleText(event.segs.map((s) => s.utf8 ?? '').join(''));
    if (!text) continue;

    const start = event.tStartMs / 1000;
    const duration = typeof event.dDurationMs === 'number' && event.dDurationMs > 0 ? event.dDurationMs / 1000 : 2.5;
    cues.push({
      start,
      end: start + duration,
      text,
    });
  }

  return deduplicateRollingCues(cues);
}

/**
 * Parses YouTube XML timedtext:
 * - Legacy format: <transcript><text start="2.5" dur="1.5">...</text></transcript>
 * - Modern srv3 format: <timedtext format="3"><body><p t="2500" d="1500"><s>...</s></p></body></timedtext>
 */
export function parseYouTubeXml(xml: string): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  const legacyRegex = /<text\s+[^>]*start="([^"]+)"(?:[^>]*dur="([^"]+)")?[^>]*>([\s\S]*?)<\/text>/g;
  let match: RegExpExecArray | null;
  while ((match = legacyRegex.exec(xml)) !== null) {
    const start = Number(match[1]);
    const dur = match[2] ? Number(match[2]) : 2.5;
    const text = cleanSubtitleText(match[3]);
    if (!Number.isFinite(start) || !text) continue;
    cues.push({
      start,
      end: start + (Number.isFinite(dur) && dur > 0 ? dur : 2.5),
      text,
    });
  }

  if (cues.length === 0 && xml.includes('<p')) {
    const srv3Regex = /<p\s+[^>]*\bt="(\d+)"(?:[^>]*\bd="(\d+)")?[^>]*>([\s\S]*?)<\/p>/g;
    while ((match = srv3Regex.exec(xml)) !== null) {
      const startMs = Number(match[1]);
      const durMs = match[2] ? Number(match[2]) : 2500;
      const text = cleanSubtitleText(match[3]);
      if (!Number.isFinite(startMs) || !text) continue;
      const start = startMs / 1000;
      const dur = Number.isFinite(durMs) && durMs > 0 ? durMs / 1000 : 2.5;
      cues.push({
        start,
        end: start + dur,
        text,
      });
    }
  }

  return deduplicateRollingCues(cues);
}

/**
 * Parses Bilibili subtitle JSON ({ body: [{ from, to, content }] }).
 */
export function parseBilibiliJson(payload: unknown): SubtitleCue[] {
  if (!payload || typeof payload !== 'object') return [];
  const body = (payload as { body?: unknown[] }).body;
  if (!Array.isArray(body)) return [];

  const cues: SubtitleCue[] = [];
  for (const item of body) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as { from?: number; to?: number; content?: string };
    if (typeof entry.from !== 'number' || typeof entry.to !== 'number' || typeof entry.content !== 'string') {
      continue;
    }
    const text = cleanSubtitleText(entry.content);
    if (!text || entry.to <= entry.from) continue;
    cues.push({
      start: entry.from,
      end: entry.to,
      text,
    });
  }
  return deduplicateRollingCues(cues);
}

/**
 * Auto-generated captions (especially YouTube VTT) often repeat the previous line
 * as a rolling 2-line buffer. This cleans obvious consecutive duplicates/overlaps.
 */
function deduplicateRollingCues(cues: SubtitleCue[]): SubtitleCue[] {
  if (cues.length <= 1) return cues;
  const sorted = [...cues].sort((a, b) => a.start - b.start);
  const result: SubtitleCue[] = [];

  for (const cue of sorted) {
    const prev = result[result.length - 1];
    if (!prev) {
      result.push({ ...cue });
      continue;
    }

    if (prev.text === cue.text && cue.start - prev.end < 0.5) {
      prev.end = Math.max(prev.end, cue.end);
      continue;
    }

    // If current cue starts with exact previous cue text (rolling caption), trim duplicated prefix
    if (cue.text.startsWith(prev.text) && cue.text.length > prev.text.length + 1 && cue.start <= prev.end + 0.3) {
      const remainder = cue.text.slice(prev.text.length).trim();
      if (remainder) {
        result.push({ start: cue.start, end: cue.end, text: remainder });
        continue;
      }
    }

    result.push({ ...cue });
  }

  return result;
}
