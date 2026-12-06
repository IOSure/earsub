import type { MergedSegment, SubtitleCue } from '../types.js';

export interface MergeOptions {
  /** Target max duration for a single spoken segment (seconds). Default 12s */
  maxDurationSec?: number;
  /** Minimum duration before splitting on terminal punctuation (seconds). Default 3.5s */
  minDurationSec?: number;
  /** Silence gap threshold that always starts a new segment (seconds). Default 1.1s */
  pauseThresholdSec?: number;
  /** Max characters in a single merged source segment. Default 220 */
  maxChars?: number;
}

const SENTENCE_END_RE = /[.!?。！？…]$/;
const CLAUSE_BREAK_RE = /[,;，；、]$/;

/**
 * Merges fragmented subtitle cues (e.g. 1-2s YouTube auto-captions) into coherent,
 * natural spoken segments suitable for conversational LLM translation & TTS dubbing.
 */
export function mergeSubtitleCues(cues: SubtitleCue[], options: MergeOptions = {}): MergedSegment[] {
  const maxDurationSec = options.maxDurationSec ?? 12;
  const minDurationSec = options.minDurationSec ?? 3.5;
  const pauseThresholdSec = options.pauseThresholdSec ?? 1.1;
  const maxChars = options.maxChars ?? 220;

  if (cues.length === 0) return [];

  const sorted = [...cues]
    .filter((c) => c.text.trim().length > 0 && c.end > c.start)
    .sort((a, b) => a.start - b.start);

  const segments: MergedSegment[] = [];
  let bufStart = 0;
  let bufEnd = 0;
  let bufTexts: string[] = [];
  let bufLen = 0;

  const flush = () => {
    if (bufTexts.length === 0) return;
    const joined = joinCueTexts(bufTexts);
    if (joined) {
      segments.push({
        id: segments.length,
        start: Number(bufStart.toFixed(3)),
        end: Number(Math.max(bufEnd, bufStart + 0.5).toFixed(3)),
        sourceText: joined,
      });
    }
    bufTexts = [];
    bufLen = 0;
  };

  for (let i = 0; i < sorted.length; i++) {
    const cue = sorted[i];
    if (bufTexts.length === 0) {
      bufStart = cue.start;
      bufEnd = cue.end;
      bufTexts = [cue.text];
      bufLen = cue.text.length;
    } else {
      const gap = cue.start - bufEnd;
      const candidateDuration = cue.end - bufStart;
      const candidateLen = bufLen + cue.text.length + 1;
      const prevText = bufTexts[bufTexts.length - 1];
      const currentDuration = bufEnd - bufStart;

      const shouldSplitBefore =
        gap >= pauseThresholdSec ||
        candidateDuration > maxDurationSec ||
        candidateLen > maxChars ||
        (SENTENCE_END_RE.test(prevText) && currentDuration >= minDurationSec) ||
        (CLAUSE_BREAK_RE.test(prevText) && candidateDuration > maxDurationSec * 0.8);

      if (shouldSplitBefore) {
        flush();
        bufStart = cue.start;
        bufEnd = cue.end;
        bufTexts = [cue.text];
        bufLen = cue.text.length;
      } else {
        bufEnd = Math.max(bufEnd, cue.end);
        bufTexts.push(cue.text);
        bufLen = candidateLen;
      }
    }

    // If the cue itself ends a full sentence and we already have enough length, flush early
    const currentDuration = bufEnd - bufStart;
    if (SENTENCE_END_RE.test(cue.text) && currentDuration >= minDurationSec) {
      flush();
    }
  }

  flush();
  return segments;
}

function joinCueTexts(parts: string[]): string {
  let out = '';
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (!out) {
      out = trimmed;
      continue;
    }
    const prevLast = out[out.length - 1];
    const nextFirst = trimmed[0];
    const isCjkBoundary = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(prevLast) ||
      /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(nextFirst);
    out += isCjkBoundary ? trimmed : ` ${trimmed}`;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/**
 * Computes the adaptive playback speed for a dubbed audio segment so it stays
 * smoothly aligned with the video timeline without pausing or clipping abruptly.
 */
export function computeAdaptivePlaybackRate(params: {
  audioDurationSec: number;
  segmentStartSec: number;
  segmentEndSec: number;
  nextSegmentStartSec?: number;
  basePlaybackRate?: number;
  maxAdaptiveSpeed?: number;
}): number {
  const baseRate = params.basePlaybackRate ?? 1.0;
  const maxSpeed = params.maxAdaptiveSpeed ?? 1.45;
  const { audioDurationSec, segmentStartSec, segmentEndSec, nextSegmentStartSec } = params;

  if (!Number.isFinite(audioDurationSec) || audioDurationSec <= 0) {
    return baseRate;
  }

  // Allow borrowing up to 0.6s of silence gap before the next segment begins
  const naturalSlot = Math.max(0.6, segmentEndSec - segmentStartSec);
  const gapBudget =
    nextSegmentStartSec !== undefined && nextSegmentStartSec > segmentEndSec
      ? Math.min(0.6, Math.max(0, nextSegmentStartSec - segmentEndSec - 0.1))
      : 0.4;
  const availableDuration = naturalSlot + gapBudget;

  const effectiveDurationAtBase = audioDurationSec / baseRate;
  if (effectiveDurationAtBase <= availableDuration) {
    return Number(baseRate.toFixed(3));
  }

  const neededRate = audioDurationSec / availableDuration;
  const clamped = Math.min(Math.max(neededRate, baseRate), Math.max(baseRate, maxSpeed));
  return Number(clamped.toFixed(3));
}
