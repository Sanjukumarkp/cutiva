import { CAPTION_PRESETS, FILLER_WORDS, computeOutputDuration } from "../presets";
import {
  AgentRunResult,
  AutoCutSettings,
  HighlightClip,
  Segment,
  TimelineState,
  WordToken,
} from "../types";

function norm(w: string): string {
  return w.toLowerCase().replace(/[^a-z0-9']/g, "");
}

/**
 * Splits a base range [0, duration] into enabled/disabled segments around dead-space silences
 * while keeping pre/post padding so spoken words never clip abruptly.
 */
export function applyDeadSpaceRemoval(
  timeline: TimelineState,
  settings?: Partial<AutoCutSettings>
): { timeline: TimelineState; removedSec: number; cutCount: number } {
  const autoCut = { ...timeline.autoCut, ...settings };
  const threshold = autoCut.silenceThresholdSec;
  const padSec = autoCut.silencePaddingMs / 1000;
  const dur = timeline.duration;

  const candidateSilences = timeline.silences
    .filter((s) => s.end - s.start >= threshold)
    .map((s) => ({
      start: Math.max(0, Number((s.start + padSec).toFixed(3))),
      end: Math.min(dur, Number((s.end - padSec).toFixed(3))),
    }))
    .filter((s) => s.end - s.start >= 0.14)
    .sort((a, b) => a.start - b.start);

  if (candidateSilences.length === 0) {
    return {
      timeline: { ...timeline, autoCut },
      removedSec: 0,
      cutCount: 0,
    };
  }

  const segments: Segment[] = [];
  let cursor = 0;
  let removedSec = 0;

  candidateSilences.forEach((s, idx) => {
    if (s.start - cursor >= 0.08) {
      segments.push({
        id: `seg_keep_${idx}`,
        sourceStart: Number(cursor.toFixed(3)),
        sourceEnd: Number(s.start.toFixed(3)),
        enabled: true,
        reason: "speech",
      });
    }
    segments.push({
      id: `seg_sil_${idx}`,
      sourceStart: s.start,
      sourceEnd: s.end,
      enabled: false,
      reason: "silence",
      label: `Silence ${(s.end - s.start).toFixed(1)}s`,
    });
    removedSec += s.end - s.start;
    cursor = s.end;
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

  const updatedWords = timeline.words.map((w) => {
    const mid = (w.start + w.end) / 2;
    const inDisabled = segments.some(
      (s) => !s.enabled && mid >= s.sourceStart && mid < s.sourceEnd
    );
    return { ...w, deleted: inDisabled ? true : w.isRetake || w.isFiller ? w.deleted : false };
  });

  return {
    timeline: {
      ...timeline,
      autoCut,
      segments,
      words: updatedWords,
    },
    removedSec: Number(removedSec.toFixed(2)),
    cutCount: candidateSilences.length,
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
 * (keeping the cleanest/last take), then softly disables those timeline ranges.
 */
export function applyAutoCut(
  timeline: TimelineState,
  opts?: { removeFillers?: boolean; removeRetakes?: boolean }
): { timeline: TimelineState; fillersCut: number; retakesCut: number } {
  const removeFillers = opts?.removeFillers ?? timeline.autoCut.removeFillers;
  const removeRetakes = opts?.removeRetakes ?? timeline.autoCut.removeRetakes;

  let words: WordToken[] = timeline.words.map((w) => ({
    ...w,
    isFiller: FILLER_WORDS.has(norm(w.text)),
    isRetake: false,
  }));

  // Detect repeated 3-word phrases / false starts within an 8-second window (keep later take!)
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

  let segments = [...timeline.segments];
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
      segments = splitWordRangeOutOfSegments(segments, rStart, rEnd, "retake", "Retake");
      for (let k = startIdx; k < idx; k++) {
        words[k] = { ...words[k], deleted: true };
      }
      retakesCut++;
    }
  }

  if (removeFillers) {
    words = words.map((w) => {
      if (w.isFiller && !w.deleted) {
        segments = splitWordRangeOutOfSegments(
          segments,
          w.start,
          w.end,
          "filler",
          `Filler: "${w.text}"`
        );
        fillersCut++;
        return { ...w, deleted: true };
      }
      return w;
    });
  }

  return {
    timeline: {
      ...timeline,
      words,
      segments,
      autoCut: {
        ...timeline.autoCut,
        removeFillers,
        removeRetakes,
      },
    },
    fillersCut,
    retakesCut,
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
    const start = Math.max(0, Number(first.start.toFixed(2)));
    const clampedEnd = Math.min(duration, Number(Math.max(end, start + 2.5).toFixed(2)));
    const key = `${Math.round(start)}-${Math.round(clampedEnd)}`;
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
      duration: Number((clampedEnd - start).toFixed(1)),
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

/**
 * Optional Gemini cloud command interpreter when GEMINI_API_KEY is configured.
 */
async function tryGeminiAgentAction(
  prompt: string,
  timeline: TimelineState
): Promise<{
  action: "dead_space" | "auto_cut" | "find_highlights" | "restore_all" | "style_captions" | "keep_hook";
  silenceThresholdSec?: number;
  captionPresetId?: string;
  reply?: string;
} | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const sysPrompt = `You are a UGC video editor agent. Map the user's editing request to ONE JSON action:
{"action":"dead_space"|"auto_cut"|"find_highlights"|"restore_all"|"style_captions"|"keep_hook","silenceThresholdSec":number|null,"captionPresetId":"ugc_bold_amber"|"clean_pill"|"affiliate_punch"|"minimal_white"|null,"reply":"short 1-sentence confirmation"}
Current duration: ${timeline.duration.toFixed(1)}s. Output JSON only.`;

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: `${sysPrompt}\nRequest: ${prompt}` }] }],
        generationConfig: { responseMimeType: "application/json" },
      }),
    }
  );
  if (!res.ok) return null;
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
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
    return {
      actionSummary: `Removed ${res.cutCount} silent gaps (-${res.removedSec.toFixed(1)}s)`,
      replyText:
        res.cutCount > 0
          ? `Cut ${res.cutCount} dead-space pauses (threshold ${res.timeline.autoCut.silenceThresholdSec.toFixed(2)}s, ${res.timeline.autoCut.silencePaddingMs}ms padding). New runtime: ${outDur.toFixed(1)}s.`
          : `No silences longer than ${res.timeline.autoCut.silenceThresholdSec.toFixed(2)}s were found. Try lowering the threshold slider.`,
      changedSegments: res.cutCount > 0,
      changedCaptions: false,
      changedExport: false,
      timeline: res.timeline,
    };
  }

  if (command.type === "auto_cut") {
    const ds = applyDeadSpaceRemoval(timeline, command.autoCutSettings);
    const ac = applyAutoCut(ds.timeline, {
      removeFillers: command.autoCutSettings?.removeFillers,
      removeRetakes: command.autoCutSettings?.removeRetakes,
    });
    const hl = detectHighlights(ac.timeline);
    const finalTimeline = { ...ac.timeline, highlights: hl };
    const outDur = computeOutputDuration(finalTimeline.segments);
    return {
      actionSummary: `Auto-cut: ${ds.cutCount} pauses, ${ac.retakesCut} retakes, ${ac.fillersCut} fillers`,
      replyText: `Tightened pacing to ${outDur.toFixed(1)}s — removed ${ds.cutCount} dead-space gaps, ${ac.retakesCut} retake phrase(s), and ${ac.fillersCut} filler word(s). Refreshed ${hl.length} highlight clips.`,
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
    return {
      actionSummary: `Isolated "${clip.title}" (${clip.duration}s)`,
      replyText: `Trimmed the timeline to "${clip.title}" (${clip.start.toFixed(1)}s–${clip.end.toFixed(1)}s). You can restore the full clip anytime.`,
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
      return runAgentCommand(timeline, {
        type: "dead_space",
        autoCutSettings: cloudPlan.silenceThresholdSec
          ? { silenceThresholdSec: cloudPlan.silenceThresholdSec }
          : undefined,
      });
    }
    if (cloudPlan.action === "auto_cut") {
      return runAgentCommand(timeline, { type: "auto_cut" });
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
        return {
          actionSummary: `Isolated top hook (${hl[0].hookScore}/100)`,
          replyText: cloudPlan.reply ?? `Isolated "${hl[0].title}" as your main clip.`,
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
    if (
      lower.includes("tight") ||
      lower.includes("snapp") ||
      lower.includes("dead") ||
      lower.includes("silence") ||
      lower.includes("pause") ||
      lower.includes("fast") ||
      lower.includes("punch")
    ) {
      const thresh = lower.includes("ultra") || lower.includes("super") ? 0.25 : 0.32;
      const ds = applyDeadSpaceRemoval(next, {
        silenceThresholdSec: thresh,
        silencePaddingMs: 85,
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
  return {
    actionSummary: notes.join(" · "),
    replyText: `Done — ${notes.join(", ")}. Active timeline is now ${outDur.toFixed(1)}s.`,
    changedSegments,
    changedCaptions,
    changedExport,
    timeline: next,
  };
}
