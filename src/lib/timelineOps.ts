import { Segment, WordToken } from "./types";

/** Shortest clip a trim may leave behind, in seconds. */
export const MIN_CLIP_SEC = 0.1;
const TOUCH_EPS = 0.02;

const round3 = (n: number) => Number(n.toFixed(3));

export function uid(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Re-derives `deleted` for words whose midpoint falls inside [from, to).
 * Words outside the edited range keep their own state.
 */
export function syncWordsInRange(
  words: WordToken[],
  segments: Segment[],
  from: number,
  to: number
): WordToken[] {
  return words.map((w) => {
    const mid = (w.start + w.end) / 2;
    if (mid < from || mid >= to) return w;
    const seg = segments.find((s) => mid >= s.sourceStart && mid < s.sourceEnd);
    if (!seg || w.deleted === !seg.enabled) return w;
    return { ...w, deleted: !seg.enabled };
  });
}

export function toggleSegmentAt(
  segments: Segment[],
  words: WordToken[],
  segId: string
): { segments: Segment[]; words: WordToken[] } {
  const target = segments.find((s) => s.id === segId);
  if (!target) return { segments, words };
  const next = segments.map((s) => (s.id === segId ? { ...s, enabled: !s.enabled } : s));
  return {
    segments: next,
    words: syncWordsInRange(words, next, target.sourceStart, target.sourceEnd),
  };
}

/** How far one edge of a kept clip may be dragged, in source seconds. */
export function trimBounds(
  segments: Segment[],
  segId: string,
  edge: "start" | "end"
): { min: number; max: number } | null {
  const i = segments.findIndex((s) => s.id === segId);
  if (i < 0) return null;
  const seg = segments[i];
  if (edge === "start") {
    const prev = segments[i - 1];
    const canGrow =
      prev && !prev.enabled && Math.abs(prev.sourceEnd - seg.sourceStart) < TOUCH_EPS;
    return {
      min: canGrow ? prev.sourceStart : seg.sourceStart,
      max: Math.max(seg.sourceStart, seg.sourceEnd - MIN_CLIP_SEC),
    };
  }
  const nextSeg = segments[i + 1];
  const canGrow =
    nextSeg && !nextSeg.enabled && Math.abs(nextSeg.sourceStart - seg.sourceEnd) < TOUCH_EPS;
  return {
    min: Math.min(seg.sourceEnd, seg.sourceStart + MIN_CLIP_SEC),
    max: canGrow ? nextSeg.sourceEnd : seg.sourceEnd,
  };
}

/**
 * Moves one edge of a kept clip. Footage trimmed off becomes a restorable cut,
 * and growing a clip only takes back footage from the cut next to it, so the
 * source is never lost and kept neighbours are never overwritten.
 */
export function trimSegment(
  segments: Segment[],
  words: WordToken[],
  segId: string,
  edge: "start" | "end",
  time: number
): { segments: Segment[]; words: WordToken[] } {
  const bounds = trimBounds(segments, segId, edge);
  const i = segments.findIndex((s) => s.id === segId);
  if (!bounds || i < 0) return { segments, words };
  const seg = segments[i];
  const t = round3(Math.max(bounds.min, Math.min(bounds.max, time)));
  const old = edge === "start" ? seg.sourceStart : seg.sourceEnd;
  if (Math.abs(t - old) < 0.005) return { segments, words };

  const next = [...segments];
  next[i] = edge === "start" ? { ...seg, sourceStart: t } : { ...seg, sourceEnd: t };

  const j = edge === "start" ? i - 1 : i + 1;
  const neighbour = segments[j];
  const neighbourEdge = edge === "start" ? neighbour?.sourceEnd : neighbour?.sourceStart;
  if (neighbour && !neighbour.enabled && Math.abs(neighbourEdge - old) < TOUCH_EPS) {
    const resized =
      edge === "start" ? { ...neighbour, sourceEnd: t } : { ...neighbour, sourceStart: t };
    if (resized.sourceEnd - resized.sourceStart < 0.005) next.splice(j, 1);
    else next[j] = resized;
  } else {
    const cut: Segment = {
      id: uid("seg_trim"),
      sourceStart: Math.min(t, old),
      sourceEnd: Math.max(t, old),
      enabled: false,
      reason: "manual_cut",
      label: "Trimmed",
    };
    next.splice(edge === "start" ? i : i + 1, 0, cut);
  }

  return {
    segments: next,
    words: syncWordsInRange(words, next, Math.min(t, old), Math.max(t, old)),
  };
}

/**
 * While playing at `t`, returns where playback should jump to when `t` is in
 * footage that will not be exported: a time, "end" if nothing kept is left,
 * or null if `t` is in a kept clip.
 */
export function nextKeptTime(segments: Segment[], t: number): number | "end" | null {
  let next = Infinity;
  for (const s of segments) {
    if (!s.enabled) continue;
    if (t >= s.sourceStart - 0.005 && t < s.sourceEnd - 0.005) return null;
    if (s.sourceStart > t && s.sourceStart < next) next = s.sourceStart;
  }
  if (next === Infinity) return "end";
  // Neighbouring kept clips can have sub-frame gaps; seeking over them only stutters.
  return next - t < 0.03 ? null : next;
}
