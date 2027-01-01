import {
  CAPTION_PRESETS,
  DEFAULT_END_PADDING_MS,
  DEFAULT_START_PADDING_MS,
  FILLER_WORDS,
  computeOutputDuration,
  getCutModeSettings,
} from "../presets";
import {
  AgentRunResult,
  AutoCutSettings,
  CutMode,
  HighlightClip,
  Segment,
  TimelineState,
  WordToken,
} from "../types";

const REMOVAL_WARNING_THRESHOLD = 0.75;

function norm(w: string): string {
  return w.toLowerCase().replace(/[^a-z0-9']/g, "");
}

function resolveAutoCutSettings(
  base: AutoCutSettings,
  overrides?: Partial<AutoCutSettings>
): AutoCutSettings & {
  startPaddingMs: number;
  endPaddingMs: number;
  preserveBRoll: boolean;
} {
  const modeDefaults = overrides?.cutMode
    ? getCutModeSettings(overrides.cutMode)
    : undefined;
  const merged: AutoCutSettings = {
    ...base,
    ...modeDefaults,
    ...overrides,
  };
  return {
    ...merged,
    startPaddingMs: merged.startPaddingMs ?? DEFAULT_START_PADDING_MS,
    endPaddingMs: merged.endPaddingMs ?? DEFAULT_END_PADDING_MS,
    preserveBRoll: merged.preserveBRoll ?? true,
  };
}

function clampAndMergeIntervals(
  intervals: Array<{ start: number; end: number }>,
  duration: number
): Array<{ start: number; end: number }> {
  const clamped = intervals
    .map((r) => ({
      start: Math.max(0, Math.min(duration, Number(r.start.toFixed(3)))),
      end: Math.max(0, Math.min(duration, Number(r.end.toFixed(3)))),
    }))
    .filter((r) => r.end > r.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const merged: Array<{ start: number; end: number }> = [];
  for (const curr of clamped) {
    const prev = merged[merged.length - 1];
    if (prev && curr.start <= prev.end) {
      prev.end = Math.max(prev.end, curr.end);
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

function normalizeSegments(segments: Segment[], duration: number): Segment[] {
  const sorted = segments
    .map((seg) => ({
      ...seg,
      sourceStart: Math.max(0, Math.min(duration, Number(seg.sourceStart.toFixed(3)))),
      sourceEnd: Math.max(0, Math.min(duration, Number(seg.sourceEnd.toFixed(3)))),
    }))
    .filter((seg) => seg.sourceEnd > seg.sourceStart)
    .sort((a, b) => a.sourceStart - b.sourceStart || a.sourceEnd - b.sourceEnd);

  const out: Segment[] = [];
  for (const seg of sorted) {
    const prev = out[out.length - 1];
    if (prev && seg.sourceStart < prev.sourceEnd) {
      const adjustedStart = Number(prev.sourceEnd.toFixed(3));
      if (seg.sourceEnd > adjustedStart) {
        out.push({ ...seg, sourceStart: adjustedStart });
      }
    } else {
      out.push(seg);
    }
  }
  return out;
}

function evaluateRemovalSafety(words: WordToken[]): {
  removedWords: number;
  totalWords: number;
  removedWordPercent: number;
  warning?: string;
} {
  const totalWords = words.length;
  const removedWords = words.filter((w) => w.deleted).length;
  const ratio = totalWords > 0 ? removedWords / totalWords : 0;
  const removedWordPercent = Math.round(ratio * 100);
  const warning =
    ratio > REMOVAL_WARNING_THRESHOLD
      ? `Warning: This edit would remove ${removedWordPercent}% of spoken words (${removedWords}/${totalWords}). Review the timeline or switch to Balanced/Conservative before rendering.`
      : undefined;
  return { removedWords, totalWords, removedWordPercent, warning };
}

/**
 * Splits a base range [0, duration] into enabled/disabled segments around dead-space silences
 * while keeping asymmetric safety padding (-startPaddingMs before speech starts,
 * +endPaddingMs after speech ends) and preserving silent B-roll windows when preserveBRoll is enabled.
 */
export function applyDeadSpaceRemoval(
  timeline: TimelineState,
  settings?: Partial<AutoCutSettings>
): {
  timeline: TimelineState;
  removedSec: number;
  cutCount: number;
  keptBRollCount: number;
  removedWordPercent: number;
  warning?: string;
} {
  const autoCut = resolveAutoCutSettings(timeline.autoCut, settings);
  const threshold = autoCut.silenceThresholdSec;
  const startPadSec = autoCut.startPaddingMs / 1000;
  const endPadSec = autoCut.endPaddingMs / 1000;
  const dur = timeline.duration;
  const bRollRanges = autoCut.preserveBRoll ? (timeline.bRollRanges ?? []) : [];

  const overlapsBRoll = (s: { start: number; end: number }) =>
    bRollRanges.some((br) => s.start < br.end && s.end > br.start);

  const qualifyingSilences = timeline.silences.filter(
    (s) => s.end - s.start >= threshold
  );

  const preservedBRollSilences: Array<{ start: number; end: number }> = [];
  const rawCuts: Array<{ start: number; end: number }> = [];

  for (const s of qualifyingSilences) {
    if (bRollRanges.length > 0 && overlapsBRoll(s)) {
      preservedBRollSilences.push({
        start: Math.max(0, Math.min(dur, Number(s.start.toFixed(3)))),
        end: Math.max(0, Math.min(dur, Number(s.end.toFixed(3)))),
      });
      continue;
    }
    const start = s.start > 0 ? Math.min(dur, s.start + endPadSec) : 0;
    const end = s.end < dur ? Math.max(0, s.end - startPadSec) : dur;
    if (end - start >= 0.14) {
      rawCuts.push({ start, end });
    }
  }

  const keptBRollSpans = clampAndMergeIntervals(preservedBRollSilences, dur);
  const candidateSilences = clampAndMergeIntervals(rawCuts, dur);
  const keptBRollCount = keptBRollSpans.length;

  if (candidateSilences.length === 0 && keptBRollSpans.length === 0) {
    const safety = evaluateRemovalSafety(timeline.words);
    return {
      timeline: { ...timeline, autoCut },
      removedSec: 0,
      cutCount: 0,
      keptBRollCount: 0,
      removedWordPercent: safety.removedWordPercent,
      warning: safety.warning,
    };
  }

  const events = [
    ...candidateSilences.map((s) => ({ ...s, kind: "cut" as const })),
    ...keptBRollSpans.map((s) => ({ ...s, kind: "broll" as const })),
  ].sort((a, b) => a.start - b.start || a.end - b.end);

  const segments: Segment[] = [];
  let cursor = 0;
  let removedSec = 0;

  events.forEach((ev, idx) => {
    if (ev.start - cursor >= 0.08) {
      segments.push({
        id: `seg_keep_${idx}`,
        sourceStart: Number(cursor.toFixed(3)),
        sourceEnd: Number(ev.start.toFixed(3)),
        enabled: true,
        reason: "speech",
      });
    }
    if (ev.kind === "broll") {
      segments.push({
        id: `seg_broll_${idx}`,
        sourceStart: ev.start,
        sourceEnd: ev.end,
        enabled: true,
        reason: "speech",
        label: "B-roll preserved",
      });
    } else {
      segments.push({
        id: `seg_sil_${idx}`,
        sourceStart: ev.start,
        sourceEnd: ev.end,
        enabled: false,
        reason: "silence",
        label: `Silence ${(ev.end - ev.start).toFixed(1)}s`,
      });
      removedSec += ev.end - ev.start;
    }
    cursor = Math.max(cursor, ev.end);
  });

  if (dur - cursor >= 0.08) {
    segments.push({
      id: "seg_tail",
      sourceStart: Number(cursor.toFixed(3)),
      sourceEnd: Number(dur.toFixed(3)),
      enabled: true,
      reason: "speech",
    });
  }

  const normalizedSegments = normalizeSegments(segments, dur);
  const totalEnabledSec = normalizedSegments
    .filter((s) => s.enabled)
    .reduce((acc, s) => acc + (s.sourceEnd - s.sourceStart), 0);

  // Never wipe out an entire silent B-roll / ambient clip
  if (totalEnabledSec < 0.15 && dur > 0) {
    const fullBRollSegment: Segment = {
      id: "seg_broll_full",
      sourceStart: 0,
      sourceEnd: Number(dur.toFixed(3)),
      enabled: true,
      reason: "speech",
      label: "B-roll preserved",
    };
    const preservedWords = timeline.words.map((w) => ({ ...w, deleted: false }));
    const safety = evaluateRemovalSafety(preservedWords);
    return {
      timeline: {
        ...timeline,
        autoCut,
        segments: [fullBRollSegment],
        words: preservedWords,
      },
      removedSec: 0,
      cutCount: 0,
      keptBRollCount: Math.max(1, keptBRollCount),
      removedWordPercent: safety.removedWordPercent,
      warning: safety.warning,
    };
  }

  const updatedWords = timeline.words.map((w) => {
    const mid = (w.start + w.end) / 2;
    const inDisabled = normalizedSegments.some(
      (s) => !s.enabled && mid >= s.sourceStart && mid < s.sourceEnd
    );
    return { ...w, deleted: inDisabled ? true : w.isRetake || w.isFiller ? w.deleted : false };
  });
  const safety = evaluateRemovalSafety(updatedWords);

  return {
    timeline: {
      ...timeline,
      autoCut,
      segments: normalizedSegments,
      words: updatedWords,
    },
    removedSec: Number(removedSec.toFixed(2)),
    cutCount: candidateSilences.length,
    keptBRollCount,
    removedWordPercent: safety.removedWordPercent,
    warning: safety.warning,
  };
}

function splitWordRangeOutOfSegments(
  segments: Segment[],
  cutStart: number,
  cutEnd: number,
  reason: "filler" | "retake" | "manual_cut",
  label: string
): Segment[] {
  const next: Segment[] = [];
  for (const seg of segments) {
    if (cutEnd <= seg.sourceStart || cutStart >= seg.sourceEnd) {
      next.push(seg);
      continue;
    }
    if (cutStart - seg.sourceStart >= 0.08) {
      next.push({
        ...seg,
        id: `${seg.id}_a_${next.length}`,
        sourceEnd: Number(cutStart.toFixed(3)),
      });
    }
    const midStart = Math.max(seg.sourceStart, cutStart);
    const midEnd = Math.min(seg.sourceEnd, cutEnd);
    if (midEnd - midStart >= 0.08) {
      next.push({
        id: `seg_${reason}_${next.length}`,
        sourceStart: Number(midStart.toFixed(3)),
        sourceEnd: Number(midEnd.toFixed(3)),
        enabled: false,
        reason,
        label,
      });
    }
    if (seg.sourceEnd - cutEnd >= 0.08) {
      next.push({
        ...seg,
        id: `${seg.id}_b_${next.length}`,
        sourceStart: Number(cutEnd.toFixed(3)),
      });
    }
  }
  return next;
}

/**
 * Flags filler words ("um", "uh", "like", etc.) and repeated-phrase retakes
 * (keeping the cleanest/last take), then softly disables those timeline ranges
 * while preserving asymmetric speech padding (-startPaddingMs / +endPaddingMs).
 */
export function applyAutoCut(
  timeline: TimelineState,
  opts?: {
    cutMode?: CutMode;
    removeFillers?: boolean;
    removeRetakes?: boolean;
    startPaddingMs?: number;
    endPaddingMs?: number;
    silenceThresholdSec?: number;
    preserveBRoll?: boolean;
  }
): {
  timeline: TimelineState;
  fillersCut: number;
  retakesCut: number;
  keptBRollCount: number;
  removedWordPercent: number;
  warning?: string;
} {
  const autoCut = resolveAutoCutSettings(timeline.autoCut, opts);
  const removeFillers = autoCut.removeFillers;
  const removeRetakes = autoCut.removeRetakes;
  const startPadSec = autoCut.startPaddingMs / 1000;
  const endPadSec = autoCut.endPaddingMs / 1000;
  const dur = timeline.duration;

  // Apply asymmetric dead-space removal first if caller invoked applyAutoCut directly
  let workingTimeline: TimelineState = { ...timeline, autoCut };
  let keptBRollCount = workingTimeline.segments.filter(
    (s) => s.label === "B-roll preserved"
  ).length;
  if (
    timeline.silences.length > 0 &&
    !timeline.segments.some(
      (s) => s.reason === "silence" || s.label === "B-roll preserved"
    )
  ) {
    const dsRes = applyDeadSpaceRemoval(workingTimeline, autoCut);
    workingTimeline = dsRes.timeline;
    keptBRollCount = dsRes.keptBRollCount;
  }

  let words: WordToken[] = workingTimeline.words.map((w) => ({
    ...w,
    isFiller: FILLER_WORDS.has(norm(w.text)),
    isRetake: false,
  }));

  // Detect repeated 3-word phrases / false starts within a 12-second window (keep later take!)
  if (removeRetakes) {
    for (let i = 0; i < words.length - 3; i++) {
      const trigram = `${norm(words[i].text)} ${norm(words[i + 1].text)} ${norm(words[i + 2].text)}`;
      if (trigram.trim().length < 7) continue;
      for (let j = i + 3; j < Math.min(words.length - 2, i + 18); j++) {
        const later = `${norm(words[j].text)} ${norm(words[j + 1].text)} ${norm(words[j + 2].text)}`;
        if (later === trigram && words[j].start - words[i].start <= 12) {
          for (let k = i; k < j; k++) {
            words[k] = { ...words[k], isRetake: true };
          }
          i = j - 1;
          break;
        }
      }
    }

    // Detect explicit retake cue phrases ("wait let me", "sorry take two", "let me restart")
    const cuePhrases = ["wait let me", "let me redo", "let me restart", "take two", "sorry cut"];
    for (let i = 0; i < words.length - 2; i++) {
      const phrase = `${norm(words[i].text)} ${norm(words[i + 1].text)} ${norm(words[i + 2].text)}`;
      if (cuePhrases.some((cue) => phrase.includes(cue))) {
        const endIdx = Math.min(words.length - 1, i + 4);
        for (let k = i; k <= endIdx; k++) {
          words[k] = { ...words[k], isRetake: true };
        }
      }
    }
  }

  const willKeep = (w: WordToken) =>
    !w.deleted &&
    !(removeRetakes && w.isRetake) &&
    !(removeFillers && w.isFiller);

  const clampCutWithSpeechPadding = (rawStart: number, rawEnd: number) => {
    let prevKeptEnd: number | null = null;
    let nextKeptStart: number | null = null;
    for (const w of words) {
      if (!willKeep(w)) continue;
      if (w.end <= rawStart + 0.001) {
        if (prevKeptEnd === null || w.end > prevKeptEnd) prevKeptEnd = w.end;
      }
      if (w.start >= rawEnd - 0.001) {
        if (nextKeptStart === null || w.start < nextKeptStart) nextKeptStart = w.start;
      }
    }
    const minStart = prevKeptEnd !== null ? Math.min(dur, prevKeptEnd + endPadSec) : 0;
    const maxEnd = nextKeptStart !== null ? Math.max(0, nextKeptStart - startPadSec) : dur;
    const cutStart = Math.max(0, Math.min(dur, Math.max(rawStart, minStart)));
    const cutEnd = Math.max(0, Math.min(dur, Math.min(rawEnd, maxEnd)));
    return { cutStart, cutEnd };
  };

  let segments = [...workingTimeline.segments];
  let fillersCut = 0;
  let retakesCut = 0;

  if (removeRetakes) {
    let idx = 0;
    while (idx < words.length) {
      if (!words[idx].isRetake) {
        idx++;
        continue;
      }
      const startIdx = idx;
      while (idx < words.length && words[idx].isRetake) idx++;
      const rStart = words[startIdx].start;
      const rEnd = words[idx - 1].end;
      const { cutStart, cutEnd } = clampCutWithSpeechPadding(rStart, rEnd);
      if (cutEnd - cutStart >= 0.08) {
        segments = splitWordRangeOutOfSegments(segments, cutStart, cutEnd, "retake", "Retake");
      }
      for (let k = startIdx; k < idx; k++) {
        words[k] = { ...words[k], deleted: true };
      }
      retakesCut++;
    }
  }

  if (removeFillers) {
    words = words.map((w) => {
      if (w.isFiller && !w.deleted) {
        const { cutStart, cutEnd } = clampCutWithSpeechPadding(w.start, w.end);
        if (cutEnd - cutStart >= 0.08) {
          segments = splitWordRangeOutOfSegments(
            segments,
            cutStart,
            cutEnd,
            "filler",
            `Filler: "${w.text}"`
          );
        }
        fillersCut++;
        return { ...w, deleted: true };
      }
      return w;
    });
  }

  const normalizedSegments = normalizeSegments(segments, dur);
  const safety = evaluateRemovalSafety(words);

  return {
    timeline: {
      ...workingTimeline,
      words,
      segments: normalizedSegments,
      autoCut,
    },
    fillersCut,
    retakesCut,
    keptBRollCount,
    removedWordPercent: safety.removedWordPercent,
    warning: safety.warning,
  };
}

const HOOK_KEYWORDS = [
  "stop",
  "secret",
  "honest",
  "mistake",
  "obsessed",
  "never",
  "wait",
  "finally",
  "tried",
  "shocked",
  "worth",
  "before",
  "hack",
  "game",
  "changer",
  "results",
  "saved",
];

const CTA_KEYWORDS = [
  "link",
  "bio",
  "cart",
  "grab",
  "code",
  "discount",
  "shop",
  "below",
  "try",
  "comment",
  "check",
];

export function detectHighlights(timeline: TimelineState): HighlightClip[] {
  const activeWords = timeline.words.filter((w) => !w.deleted && !w.isRetake);
  if (activeWords.length === 0) return [];

  const duration = timeline.duration;
  // Build sentence-like chunks
  const sentences: Array<{ start: number; end: number; text: string }> = [];
  let bucket: WordToken[] = [];

  for (let i = 0; i < activeWords.length; i++) {
    const w = activeWords[i];
    bucket.push(w);
    const next = activeWords[i + 1];
    const gap = next ? next.start - w.end : 99;
    if (/[.!?]$/.test(w.text) || gap > 0.6 || bucket.length >= 16) {
      sentences.push({
        start: bucket[0].start,
        end: bucket[bucket.length - 1].end,
        text: bucket.map((t) => t.text).join(" "),
      });
      bucket = [];
    }
  }
  if (bucket.length > 0) {
    sentences.push({
      start: bucket[0].start,
      end: bucket[bucket.length - 1].end,
      text: bucket.map((t) => t.text).join(" "),
    });
  }

  const clips: HighlightClip[] = [];
  const targetWindows = [
    { startIdx: 0, maxDur: Math.min(20, duration), label: "Viral Hook Opener" },
    {
      startIdx: Math.floor(sentences.length / 3),
      maxDur: Math.min(18, duration),
      label: "Key Product Proof",
    },
    {
      startIdx: Math.max(0, sentences.length - 2),
      maxDur: Math.min(14, duration),
      label: "Strong Affiliate CTA",
    },
  ];

  const seenKeys = new Set<string>();
  targetWindows.forEach((win, idx) => {
    const first = sentences[win.startIdx];
    if (!first) return;
    let end = first.end;
    const textParts = [first.text];
    for (let j = win.startIdx + 1; j < sentences.length; j++) {
      if (sentences[j].end - first.start > win.maxDur) break;
      end = sentences[j].end;
      textParts.push(sentences[j].text);
    }
    if (duration <= 0) return;
    const rawStart = Math.max(0, Number(first.start.toFixed(2)));
    const start = Math.min(rawStart, Math.max(0, Number((duration - 0.1).toFixed(2))));
    const clampedEnd = Math.min(
      duration,
      Number(Math.max(end, start + Math.min(2.5, duration - start)).toFixed(2))
    );
    if (clampedEnd <= start + 0.05) return;
    const key = `${Math.round(start * 10)}-${Math.round(clampedEnd * 10)}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);

    const joined = textParts.join(" ");
    const lower = joined.toLowerCase();
    const hookHits = HOOK_KEYWORDS.filter((kw) => lower.includes(kw)).length;
    const ctaHits = CTA_KEYWORDS.filter((kw) => lower.includes(kw)).length;
    const baseScore = idx === 0 ? 84 : idx === 2 ? 78 : 74;
    const hookScore = Math.min(98, baseScore + hookHits * 4 + ctaHits * 3);

    const reason =
      ctaHits > 0 && hookHits > 0
        ? "Pairs an attention-grabbing hook with a clear conversion CTA"
        : ctaHits > 0
          ? "Contains high-intent affiliate call-to-action phrasing"
          : hookHits > 0
            ? "Strong scroll-stopping opener with creator proof language"
            : "Clean self-contained talking-head beat with strong pacing";

    clips.push({
      id: `hl_${idx + 1}`,
      title: win.label,
      start,
      end: clampedEnd,
      duration: Number(Math.max(0.1, clampedEnd - start).toFixed(1)),
      hookScore,
      openingLine: first.text.slice(0, 96),
      reason,
      hasCta: ctaHits > 0,
    });
  });

  return clips.sort((a, b) => b.hookScore - a.hookScore);
}

export function applyHighlightRange(
  timeline: TimelineState,
  clip: HighlightClip
): TimelineState {
  const segments = timeline.segments.map((seg) => {
    const mid = (seg.sourceStart + seg.sourceEnd) / 2;
    const inside = mid >= clip.start - 0.15 && mid <= clip.end + 0.15;
    if (!inside) {
      return { ...seg, enabled: false };
    }
    return {
      ...seg,
      enabled: seg.reason === "silence" || seg.reason === "retake" ? false : true,
    };
  });

  const words = timeline.words.map((w) => {
    const mid = (w.start + w.end) / 2;
    const inside = mid >= clip.start - 0.15 && mid <= clip.end + 0.15;
    return {
      ...w,
      deleted: inside ? w.isRetake || w.isFiller : true,
    };
  });

  return { ...timeline, segments, words };
}

export function restoreAllSegments(timeline: TimelineState): TimelineState {
  return {
    ...timeline,
    segments: [
      {
        id: "seg_full",
        sourceStart: 0,
        sourceEnd: Number(timeline.duration.toFixed(3)),
        enabled: true,
        reason: "speech",
      },
    ],
    words: timeline.words.map((w) => ({ ...w, deleted: false })),
  };
}

const VALID_GEMINI_ACTIONS = new Set([
  "dead_space",
  "auto_cut",
  "find_highlights",
  "restore_all",
  "style_captions",
  "keep_hook",
]);
const VALID_CUT_MODES = new Set<CutMode>(["conservative", "balanced", "tight"]);

/**
 * Optional Gemini cloud command interpreter when GEMINI_API_KEY is configured.
 * Uses gemini-3.5-flash-lite (replacement for deprecated gemini-2.5-flash)
 * with x-goog-api-key header auth.
 */
async function tryGeminiAgentAction(
  prompt: string,
  timeline: TimelineState
): Promise<{
  action: "dead_space" | "auto_cut" | "find_highlights" | "restore_all" | "style_captions" | "keep_hook";
  cutMode?: CutMode;
  silenceThresholdSec?: number;
  captionPresetId?: string;
  reply?: string;
} | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const model = (process.env.GEMINI_MODEL || "gemini-3.5-flash-lite").trim();
  const transcriptPreview = timeline.words
    .filter((w) => !w.deleted)
    .map((w) => w.text)
    .join(" ")
    .slice(0, 1200);

  const sysPrompt = `You are Cutiva's UGC video editor agent. Map the creator's editing request to ONE JSON action:
{"action":"dead_space"|"auto_cut"|"find_highlights"|"restore_all"|"style_captions"|"keep_hook","cutMode":"conservative"|"balanced"|"tight"|null,"silenceThresholdSec":number|null,"captionPresetId":"ugc_bold_amber"|"clean_pill"|"affiliate_punch"|"minimal_white"|null,"reply":"short 1-sentence confirmation"}
Context: duration=${timeline.duration.toFixed(1)}s, pauses=${timeline.silences.length}, currentCutMode=${timeline.autoCut.cutMode ?? "balanced"}, bRollRanges=${timeline.bRollRanges?.length ?? 0}.
${transcriptPreview ? `Transcript excerpt: "${transcriptPreview}"` : "No speech transcript available."}
Output JSON only.`;

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: `${sysPrompt}\nRequest: ${prompt}` }] }],
          generationConfig: { responseMimeType: "application/json" },
        }),
        signal: AbortSignal.timeout(15_000),
      }
    );
    if (!res.ok) {
      console.warn(`Gemini API fallback triggered: HTTP ${res.status}`);
      return null;
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return null;
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (typeof parsed.action !== "string" || !VALID_GEMINI_ACTIONS.has(parsed.action)) {
      return null;
    }
    const cutMode =
      typeof parsed.cutMode === "string" && VALID_CUT_MODES.has(parsed.cutMode as CutMode)
        ? (parsed.cutMode as CutMode)
        : undefined;
    const silenceThresholdSec =
      typeof parsed.silenceThresholdSec === "number" &&
      parsed.silenceThresholdSec >= 0.2 &&
      parsed.silenceThresholdSec <= 1.2
        ? parsed.silenceThresholdSec
        : undefined;
    const captionPresetId =
      typeof parsed.captionPresetId === "string" ? parsed.captionPresetId : undefined;
    const reply = typeof parsed.reply === "string" ? parsed.reply : undefined;

    return {
      action: parsed.action as "dead_space" | "auto_cut" | "find_highlights" | "restore_all" | "style_captions" | "keep_hook",
      cutMode,
      silenceThresholdSec,
      captionPresetId,
      reply,
    };
  } catch (err) {
    console.warn("Gemini request failed, using local rules engine:", err);
    return null;
  }
}

export async function runAgentCommand(
  timeline: TimelineState,
  command: {
    type:
      | "dead_space"
      | "auto_cut"
      | "find_highlights"
      | "apply_highlight"
      | "restore_all"
      | "prompt";
    prompt?: string;
    highlightId?: string;
    autoCutSettings?: Partial<AutoCutSettings>;
  }
): Promise<AgentRunResult> {
  let next = timeline;
  let changedSegments = false;
  let changedCaptions = false;
  let changedExport = false;

  if (command.type === "restore_all") {
    next = restoreAllSegments(timeline);
    return {
      actionSummary: "Restored full raw clip",
      replyText: `Restored the full ${timeline.duration.toFixed(1)}s source clip and re-enabled all soft-cut words.`,
      changedSegments: true,
      changedCaptions: false,
      changedExport: false,
      timeline: next,
    };
  }

  if (command.type === "dead_space") {
    const res = applyDeadSpaceRemoval(timeline, command.autoCutSettings);
    const outDur = computeOutputDuration(res.timeline.segments);
    const startPad = res.timeline.autoCut.startPaddingMs ?? DEFAULT_START_PADDING_MS;
    const endPad = res.timeline.autoCut.endPaddingMs ?? DEFAULT_END_PADDING_MS;
    const bRollNote =
      res.keptBRollCount > 0
        ? ` Kept ${res.keptBRollCount} silent B-roll segment${res.keptBRollCount > 1 ? "s" : ""}.`
        : "";
    const baseReply =
      res.cutCount > 0
        ? `Cut ${res.cutCount} dead-space pauses (threshold ${res.timeline.autoCut.silenceThresholdSec.toFixed(2)}s, -${startPad}ms/+${endPad}ms padding).${bRollNote} New runtime: ${outDur.toFixed(1)}s.`
        : res.keptBRollCount > 0
          ? `Kept ${res.keptBRollCount} silent B-roll segment${res.keptBRollCount > 1 ? "s" : ""}. No other dead-space pauses exceeded ${res.timeline.autoCut.silenceThresholdSec.toFixed(2)}s.`
          : `No silences longer than ${res.timeline.autoCut.silenceThresholdSec.toFixed(2)}s were found. Try lowering the threshold slider.`;
    return {
      actionSummary:
        res.keptBRollCount > 0
          ? `Removed ${res.cutCount} gaps (-${res.removedSec.toFixed(1)}s), kept ${res.keptBRollCount} B-roll`
          : `Removed ${res.cutCount} silent gaps (-${res.removedSec.toFixed(1)}s)`,
      replyText: res.warning ? `${baseReply} ${res.warning}` : baseReply,
      warning: res.warning,
      removedWordPercent: res.removedWordPercent,
      changedSegments: res.cutCount > 0 || res.keptBRollCount > 0,
      changedCaptions: false,
      changedExport: false,
      timeline: res.timeline,
    };
  }

  if (command.type === "auto_cut") {
    const ds = applyDeadSpaceRemoval(timeline, command.autoCutSettings);
    const ac = applyAutoCut(ds.timeline, command.autoCutSettings);
    const hl = detectHighlights(ac.timeline);
    const finalTimeline = { ...ac.timeline, highlights: hl };
    const outDur = computeOutputDuration(finalTimeline.segments);
    const bRollNote =
      ds.keptBRollCount > 0
        ? ` Kept ${ds.keptBRollCount} silent B-roll segment${ds.keptBRollCount > 1 ? "s" : ""}.`
        : "";
    const baseReply = `Tightened pacing to ${outDur.toFixed(1)}s — removed ${ds.cutCount} dead-space gaps, ${ac.retakesCut} retake phrase(s), and ${ac.fillersCut} filler word(s).${bRollNote} Refreshed ${hl.length} highlight clips.`;
    return {
      actionSummary:
        ds.keptBRollCount > 0
          ? `Auto-cut: ${ds.cutCount} pauses, ${ac.retakesCut} retakes, ${ac.fillersCut} fillers, kept ${ds.keptBRollCount} B-roll`
          : `Auto-cut: ${ds.cutCount} pauses, ${ac.retakesCut} retakes, ${ac.fillersCut} fillers`,
      replyText: ac.warning ? `${baseReply} ${ac.warning}` : baseReply,
      warning: ac.warning,
      removedWordPercent: ac.removedWordPercent,
      changedSegments: true,
      changedCaptions: false,
      changedExport: false,
      timeline: finalTimeline,
    };
  }

  if (command.type === "find_highlights") {
    const hl = detectHighlights(timeline);
    return {
      actionSummary: `Found ${hl.length} highlight clips`,
      replyText:
        hl.length > 0
          ? `Ranked ${hl.length} short-form clip candidates. Top hook scored ${hl[0].hookScore}/100: "${hl[0].title}".`
          : "Need more speech segments to detect highlights.",
      changedSegments: false,
      changedCaptions: false,
      changedExport: false,
      timeline: { ...timeline, highlights: hl },
    };
  }

  if (command.type === "apply_highlight" && command.highlightId) {
    const clip = timeline.highlights.find((h) => h.id === command.highlightId);
    if (!clip) {
      return {
        actionSummary: "Highlight not found",
        replyText: "Could not find that highlight clip on the timeline.",
        changedSegments: false,
        changedCaptions: false,
        changedExport: false,
        timeline,
      };
    }
    const applied = applyHighlightRange(timeline, clip);
    const safety = evaluateRemovalSafety(applied.words);
    const baseReply = `Trimmed the timeline to "${clip.title}" (${clip.start.toFixed(1)}s–${clip.end.toFixed(1)}s). You can restore the full clip anytime.`;
    return {
      actionSummary: `Isolated "${clip.title}" (${clip.duration}s)`,
      replyText: safety.warning ? `${baseReply} ${safety.warning}` : baseReply,
      warning: safety.warning,
      removedWordPercent: safety.removedWordPercent,
      changedSegments: true,
      changedCaptions: false,
      changedExport: false,
      timeline: applied,
    };
  }

  // Natural language prompt handling (Gemini API if configured, smart deterministic parser otherwise)
  const rawPrompt = (command.prompt ?? "").trim();
  const lower = rawPrompt.toLowerCase();

  const cloudPlan = await tryGeminiAgentAction(rawPrompt, timeline).catch(() => null);
  if (cloudPlan) {
    if (cloudPlan.action === "restore_all") {
      return runAgentCommand(timeline, { type: "restore_all" });
    }
    if (cloudPlan.action === "dead_space") {
      const overrides: Partial<AutoCutSettings> = {
        ...(cloudPlan.cutMode ? { cutMode: cloudPlan.cutMode } : {}),
        ...(cloudPlan.silenceThresholdSec
          ? { silenceThresholdSec: cloudPlan.silenceThresholdSec }
          : {}),
      };
      return runAgentCommand(timeline, {
        type: "dead_space",
        autoCutSettings: Object.keys(overrides).length > 0 ? overrides : undefined,
      });
    }
    if (cloudPlan.action === "auto_cut") {
      const overrides: Partial<AutoCutSettings> = {
        ...(cloudPlan.cutMode ? { cutMode: cloudPlan.cutMode } : {}),
        ...(cloudPlan.silenceThresholdSec
          ? { silenceThresholdSec: cloudPlan.silenceThresholdSec }
          : {}),
      };
      return runAgentCommand(timeline, {
        type: "auto_cut",
        autoCutSettings: Object.keys(overrides).length > 0 ? overrides : undefined,
      });
    }
    if (cloudPlan.action === "find_highlights") {
      return runAgentCommand(timeline, { type: "find_highlights" });
    }
    if (cloudPlan.action === "style_captions" && cloudPlan.captionPresetId) {
      const preset = CAPTION_PRESETS.find((p) => p.id === cloudPlan.captionPresetId);
      if (preset) {
        return {
          actionSummary: `Applied "${preset.name}" captions`,
          replyText: cloudPlan.reply ?? `Switched captions to ${preset.name}.`,
          changedSegments: false,
          changedCaptions: true,
          changedExport: false,
          timeline: { ...timeline, captionStyle: preset.style },
        };
      }
    }
    if (cloudPlan.action === "keep_hook") {
      const hl = detectHighlights(timeline);
      if (hl[0]) {
        const applied = applyHighlightRange({ ...timeline, highlights: hl }, hl[0]);
        const safety = evaluateRemovalSafety(applied.words);
        const baseReply = cloudPlan.reply ?? `Isolated "${hl[0].title}" as your main clip.`;
        return {
          actionSummary: `Isolated top hook (${hl[0].hookScore}/100)`,
          replyText: safety.warning ? `${baseReply} ${safety.warning}` : baseReply,
          warning: safety.warning,
          removedWordPercent: safety.removedWordPercent,
          changedSegments: true,
          changedCaptions: false,
          changedExport: false,
          timeline: applied,
        };
      }
    }
  }

  // Deterministic creator command parser
  const notes: string[] = [];
  if (lower.includes("restore") || lower.includes("reset") || lower.includes("undo all")) {
    next = restoreAllSegments(next);
    changedSegments = true;
    notes.push("Restored full source clip");
  } else {
    const requestedMode: CutMode | undefined = lower.includes("conservative")
      ? "conservative"
      : lower.includes("balanced")
        ? "balanced"
        : lower.includes("tight")
          ? "tight"
          : undefined;

    if (requestedMode) {
      const modeSettings = getCutModeSettings(requestedMode);
      const ds = applyDeadSpaceRemoval(next, modeSettings);
      const ac = applyAutoCut(ds.timeline, modeSettings);
      next = ac.timeline;
      changedSegments = true;
      notes.push(
        `applied ${requestedMode} mode (${ds.cutCount} pauses, ${ac.retakesCut} retakes, ${ac.fillersCut} fillers)`
      );
    } else {
      if (
        lower.includes("snapp") ||
        lower.includes("dead") ||
        lower.includes("silence") ||
        lower.includes("pause") ||
        lower.includes("fast") ||
        lower.includes("punch")
      ) {
        const thresh = lower.includes("ultra") || lower.includes("super") ? 0.25 : 0.3;
        const ds = applyDeadSpaceRemoval(next, {
          silenceThresholdSec: thresh,
          startPaddingMs: DEFAULT_START_PADDING_MS,
          endPaddingMs: DEFAULT_END_PADDING_MS,
        });
        next = ds.timeline;
        changedSegments = true;
        notes.push(`trimmed ${ds.cutCount} pauses (-${ds.removedSec.toFixed(1)}s)`);
      }

      if (
        lower.includes("retake") ||
        lower.includes("filler") ||
        lower.includes("auto") ||
        lower.includes("um") ||
        lower.includes("stumble") ||
        lower.includes("clean")
      ) {
        const ac = applyAutoCut(next, { removeFillers: true, removeRetakes: true });
        next = ac.timeline;
        changedSegments = true;
        notes.push(`cut ${ac.retakesCut} retakes & ${ac.fillersCut} fillers`);
      }
    }

    if (lower.includes("hook") || lower.includes("highlight") || lower.includes("best")) {
      const hl = detectHighlights(next);
      next = { ...next, highlights: hl };
      if ((lower.includes("keep") || lower.includes("only") || lower.includes("trim")) && hl[0]) {
        next = applyHighlightRange(next, hl[0]);
        changedSegments = true;
        notes.push(`isolated top hook "${hl[0].title}" (${hl[0].hookScore}/100)`);
      } else {
        notes.push(`ranked ${hl.length} highlight clips`);
      }
    }
  }

  if (lower.includes("amber") || lower.includes("gold") || lower.includes("yellow")) {
    const p = CAPTION_PRESETS.find((c) => c.id === "ugc_bold_amber")!;
    next = { ...next, captionStyle: p.style };
    changedCaptions = true;
    notes.push(`switched captions to ${p.name}`);
  } else if (lower.includes("pill") || lower.includes("editorial") || lower.includes("emerald")) {
    const p = CAPTION_PRESETS.find((c) => c.id === "clean_pill")!;
    next = { ...next, captionStyle: p.style };
    changedCaptions = true;
    notes.push(`switched captions to ${p.name}`);
  } else if (lower.includes("coral") || lower.includes("affiliate") || lower.includes("2 word")) {
    const p = CAPTION_PRESETS.find((c) => c.id === "affiliate_punch")!;
    next = { ...next, captionStyle: p.style };
    changedCaptions = true;
    notes.push(`switched captions to ${p.name}`);
  } else if (lower.includes("minimal") || lower.includes("subtle")) {
    const p = CAPTION_PRESETS.find((c) => c.id === "minimal_white")!;
    next = { ...next, captionStyle: p.style };
    changedCaptions = true;
    notes.push(`switched captions to ${p.name}`);
  } else if (lower.includes("hide caption") || lower.includes("no caption") || lower.includes("caption off")) {
    next = { ...next, captionStyle: { ...next.captionStyle, enabled: false } };
    changedCaptions = true;
    notes.push("turned captions off");
  } else if (lower.includes("caption")) {
    next = { ...next, captionStyle: { ...next.captionStyle, enabled: true } };
    changedCaptions = true;
    notes.push("enabled auto captions");
  }

  if (lower.includes("4k")) {
    next = {
      ...next,
      exportConfig: { ...next.exportConfig, resolution: "4k", watermark: false },
    };
    changedExport = true;
    notes.push("set export target to 4K watermark-free");
  } else if (lower.includes("1080")) {
    next = { ...next, exportConfig: { ...next.exportConfig, resolution: "1080p" } };
    changedExport = true;
    notes.push("set export target to 1080p");
  }

  if (notes.length === 0) {
    // Helpful default pass when prompt is ambiguous
    const ac = applyAutoCut(applyDeadSpaceRemoval(next).timeline);
    const hl = detectHighlights(ac.timeline);
    next = { ...ac.timeline, highlights: hl };
    changedSegments = true;
    notes.push(`ran smart UGC cleanup & ranked ${hl.length} highlights`);
  }

  const outDur = computeOutputDuration(next.segments);
  const safety = evaluateRemovalSafety(next.words);
  const baseReply = `Done — ${notes.join(", ")}. Active timeline is now ${outDur.toFixed(1)}s.`;
  return {
    actionSummary: notes.join(" · "),
    replyText: safety.warning ? `${baseReply} ${safety.warning}` : baseReply,
    warning: safety.warning,
    removedWordPercent: safety.removedWordPercent,
    changedSegments,
    changedCaptions,
    changedExport,
    timeline: next,
  };
}
