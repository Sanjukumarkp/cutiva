"use client";

import Link from "next/link";
import {
  ArrowLeft,
  Captions,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  FileText,
  Flame,
  ImagePlus,
  Loader2,
  Pause,
  Play,
  Redo2,
  RotateCcw,
  Scissors,
  Send,
  ShieldAlert,
  Sparkles,
  Subtitles,
  SkipBack,
  SkipForward,
  Trash2,
  Undo2,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CaptionPreview, OverlayLayer, Timecode, TranscriptFlow } from "./editor/PreviewLayers";
import { TimelineDock } from "./editor/TimelineDock";
import { useAutosave } from "./editor/useAutosave";
import { createPlaybackClock } from "@/lib/playbackClock";
import { nextKeptTime, toggleSegmentAt, trimSegment, uid } from "@/lib/timelineOps";
import {
  CAPTION_PRESETS,
  CUT_MODE_PRESETS,
  PLAN_ENTITLEMENTS,
  computeOutputDuration,
  formatBytes,
  formatTime,
  getCutModeSettings,
  resolutionAllowed,
} from "@/lib/presets";
import {
  AspectRatio,
  CutMode,
  HighlightClip,
  OverlayItem,
  PlanTier,
  ProjectRecord,
  Resolution,
  Segment,
  TimelineState,
} from "@/lib/types";

type LeftTab = "transcript" | "autocut" | "captions" | "overlays";
type MobileTab = "preview" | "autocut" | "transcript" | "overlays" | "captions" | "agent";

const QUICK_SYMBOLS = [
  { glyph: "★", label: "Star" },
  { glyph: "✓", label: "Check" },
  { glyph: "→", label: "Arrow Right" },
  { glyph: "↑", label: "Arrow Up" },
  { glyph: "↓", label: "Arrow Down" },
  { glyph: "♥", label: "Heart" },
  { glyph: "NEW", label: "NEW badge" },
  { glyph: "SALE", label: "SALE badge" },
  { glyph: "TIP", label: "TIP badge" },
];

export function VideoEditor({ projectId }: { projectId: string }) {
  const [project, setProject] = useState<ProjectRecord | null>(null);
  const [timeline, setTimeline] = useState<TimelineState | null>(null);
  const [history, setHistory] = useState<TimelineState[]>([]);
  const [future, setFuture] = useState<TimelineState[]>([]);
  const [planTier, setPlanTier] = useState<PlanTier>("pro");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [leftTab, setLeftTab] = useState<LeftTab>("autocut");
  const [mobileTab, setMobileTab] = useState<MobileTab>("preview");
  const [titleDraft, setTitleDraft] = useState("");

  // Playback state
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [clock] = useState(createPlaybackClock);
  const [selectedSegId, setSelectedSegId] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [showSafeZone, setShowSafeZone] = useState(false);
  const [agentOpen, setAgentOpen] = useState(false);

  // Newest timeline, readable from event handlers that must stay stable
  const timelineRef = useRef<TimelineState | null>(null);
  const lastEdit = useRef({ key: "", at: 0 });
  const pendingSeek = useRef<number | null>(null);
  const autosave = useAutosave(projectId);

  // Agent state
  const agentLogRef = useRef<HTMLDivElement>(null);
  const [agentPrompt, setAgentPrompt] = useState("");
  const [agentBusy, setAgentBusy] = useState(false);
  const [agentWarning, setAgentWarning] = useState("");
  const [toast, setToast] = useState<string>("");

  // Transcript inline text editing
  const [transcriptMode, setTranscriptMode] = useState<"seek" | "cut" | "edit">("seek");
  const [findText, setFindText] = useState("");
  const [replaceText, setReplaceText] = useState("");

  // AI Cut & Overlay UI state
  const [showCutAdvanced, setShowCutAdvanced] = useState(false);
  const [selectedOverlayId, setSelectedOverlayId] = useState<string | null>(null);
  const [overlayUploading, setOverlayUploading] = useState(false);
  const [overlayError, setOverlayError] = useState("");
  const overlayInputRef = useRef<HTMLInputElement>(null);

  // Export modal
  const [exportOpen, setExportOpen] = useState(false);
  const [exportRes, setExportRes] = useState<Resolution>("1080p");
  const [exportBurnCaptions, setExportBurnCaptions] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? "" : curr)), 3200);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [projRes, setRes] = await Promise.all([
        fetch(`/api/projects/${projectId}`),
        fetch("/api/settings"),
      ]);
      if (!projRes.ok) {
        setError("Project not found.");
        return;
      }
      const projData = await projRes.json();
      setProject(projData.project);
      setTimeline(projData.project.timeline);
      setTitleDraft(projData.project.title);
      setExportRes(projData.project.timeline.exportConfig.resolution);
      setExportBurnCaptions(projData.project.timeline.exportConfig.burnCaptions);

      if (setRes.ok) {
        const setData = await setRes.json();
        if (setData?.settings?.planTier) setPlanTier(setData.settings.planTier);
      }
    } catch {
      setError("Failed to load editor project.");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    timelineRef.current = timeline;
  }, [timeline]);

  const saveTitle = useCallback(
    async (title: string) => {
      try {
        const res = await fetch(`/api/projects/${projectId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title }),
        });
        if (!res.ok) throw new Error("save failed");
        setProject((p) => (p ? { ...p, title } : p));
      } catch {
        showToast("Couldn't save the title. Try again.");
      }
    },
    [projectId, showToast]
  );

  /**
   * Applies an edit and queues a save. Edits sharing a mergeKey within a second,
   * such as one slider drag, become a single undo step.
   */
  const commitTimeline = useCallback(
    (next: TimelineState, mergeKey = "") => {
      const prev = timelineRef.current;
      if (!prev || next === prev) return;
      const now = Date.now();
      const merge =
        mergeKey !== "" && lastEdit.current.key === mergeKey && now - lastEdit.current.at < 1000;
      lastEdit.current = { key: mergeKey, at: now };
      if (!merge) setHistory((h) => [...h.slice(-49), prev]);
      setFuture([]);
      timelineRef.current = next;
      setTimeline(next);
      autosave.schedule(next);
    },
    [autosave]
  );

  const travel = useCallback(
    (dir: "undo" | "redo") => {
      const current = timelineRef.current;
      const from = dir === "undo" ? history : future;
      if (!current || from.length === 0) return;
      const target = dir === "undo" ? from[from.length - 1] : from[0];
      if (dir === "undo") {
        setHistory(from.slice(0, -1));
        setFuture((f) => [current, ...f.slice(0, 49)]);
      } else {
        setFuture(from.slice(1));
        setHistory((h) => [...h.slice(-49), current]);
      }
      lastEdit.current = { key: "", at: 0 };
      timelineRef.current = target;
      setTimeline(target);
      autosave.schedule(target);
      showToast(dir === "undo" ? "Undid last change" : "Redid change");
    },
    [autosave, future, history, showToast]
  );
  const undo = useCallback(() => travel("undo"), [travel]);
  const redo = useCallback(() => travel("redo"), [travel]);

  /** Jumps over footage that won't be exported, so playback matches the final cut. */
  const syncPlayback = useCallback(() => {
    const v = videoRef.current;
    const tl = timelineRef.current;
    if (!v || !tl || v.seeking || pendingSeek.current !== null) return;
    const t = v.currentTime;
    if (!v.paused) {
      const jump = nextKeptTime(tl.segments, t);
      if (jump === "end") {
        v.pause();
      } else if (jump !== null) {
        v.currentTime = jump;
        clock.set(jump);
        return;
      }
    }
    clock.set(t);
  }, [clock]);

  // Follow the video on every screen refresh while it plays
  useEffect(() => {
    if (!playing) return;
    let frame = requestAnimationFrame(function tick() {
      syncPlayback();
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, syncPlayback]);

  // While scrubbing, only the newest position is sent to the video decoder
  const seekTo = useCallback(
    (t: number) => {
      const v = videoRef.current;
      if (!v) return;
      const max = Number.isFinite(v.duration) ? v.duration : timelineRef.current?.duration ?? 0;
      const clamped = Math.max(0, Math.min(max, t));
      clock.set(clamped);
      if (v.seeking) pendingSeek.current = clamped;
      else v.currentTime = clamped;
    },
    [clock]
  );

  const handleSeeked = useCallback(() => {
    const v = videoRef.current;
    if (!v || pendingSeek.current === null) return;
    const t = pendingSeek.current;
    pendingSeek.current = null;
    v.currentTime = t;
  }, []);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    const tl = timelineRef.current;
    if (!v || !tl) return;
    if (!v.paused) {
      v.pause();
      return;
    }
    const atEnd = v.ended || v.currentTime >= tl.duration - 0.05;
    const jump = nextKeptTime(tl.segments, atEnd ? 0 : v.currentTime);
    const start =
      jump === "end" ? tl.segments.find((s) => s.enabled)?.sourceStart : jump ?? (atEnd ? 0 : null);
    if (start !== null && start !== undefined) {
      v.currentTime = start;
      clock.set(start);
    }
    v.play().catch(() => showToast("Your browser blocked playback. Press play again."));
  }, [clock, showToast]);

  const splitAtPlayhead = useCallback(() => {
    const tl = timelineRef.current;
    if (!tl) return;
    const t = Number(clock.get().toFixed(3));
    const idx = tl.segments.findIndex(
      (s) => t > s.sourceStart + 0.15 && t < s.sourceEnd - 0.15
    );
    if (idx < 0) {
      showToast("Move the playhead inside a clip to split it");
      return;
    }
    const target = tl.segments[idx];
    const left: Segment = { ...target, id: uid("seg"), sourceEnd: t };
    const right: Segment = { ...target, id: uid("seg"), sourceStart: t };
    const nextSegs = [...tl.segments];
    nextSegs.splice(idx, 1, left, right);
    commitTimeline({ ...tl, segments: nextSegs });
    setSelectedSegId(right.id);
    showToast(`Split clip at ${formatTime(t)}`);
  }, [clock, commitTimeline, showToast]);

  const toggleSegment = useCallback(
    (segId: string) => {
      const tl = timelineRef.current;
      if (tl) commitTimeline({ ...tl, ...toggleSegmentAt(tl.segments, tl.words, segId) });
    },
    [commitTimeline]
  );

  const handleTrim = useCallback(
    (segId: string, edge: "start" | "end", t: number) => {
      const tl = timelineRef.current;
      if (!tl) return;
      const next = trimSegment(tl.segments, tl.words, segId, edge, t);
      if (next.segments !== tl.segments) commitTimeline({ ...tl, ...next });
    },
    [commitTimeline]
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing =
        el.tagName === "TEXTAREA" ||
        el.tagName === "SELECT" ||
        (el.tagName === "INPUT" &&
          !["range", "checkbox"].includes((el as HTMLInputElement).type));
      if (typing || exportOpen) return;
      const onSlider = el.tagName === "INPUT";
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && key === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod || e.altKey) {
        return;
      } else if (e.code === "Space" && (el as HTMLInputElement).type !== "checkbox") {
        e.preventDefault();
        if (!e.repeat) togglePlay();
      } else if (key === "s") {
        e.preventDefault();
        splitAtPlayhead();
      } else if ((key === "arrowleft" || key === "arrowright") && !onSlider) {
        e.preventDefault();
        seekTo(clock.get() + (key === "arrowleft" ? -1 : 1) * (e.shiftKey ? 5 : 1));
      } else if (key === "delete" || key === "backspace") {
        const seg = timelineRef.current?.segments.find((s) => s.id === selectedSegId);
        if (seg?.enabled) {
          e.preventDefault();
          toggleSegment(seg.id);
        }
      } else if (key === "escape") {
        setSelectedSegId(null);
      }
    };
    // A focused button also "clicks" on Space keyup; Space is play/pause here.
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space" && (e.target as HTMLElement).tagName === "BUTTON" && !exportOpen) {
        e.preventDefault();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [
    clock,
    exportOpen,
    redo,
    seekTo,
    selectedSegId,
    splitAtPlayhead,
    togglePlay,
    toggleSegment,
    undo,
  ]);

  const runAgent = useCallback(
    async (payload: {
      type:
        | "dead_space"
        | "auto_cut"
        | "find_highlights"
        | "apply_highlight"
        | "restore_all"
        | "prompt";
      prompt?: string;
      highlightId?: string;
    }) => {
      const sent = timelineRef.current;
      if (!sent) return;
      setAgentBusy(true);
      try {
        await autosave.flush();
        const res = await fetch(`/api/projects/${projectId}/agent`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...payload,
            autoCutSettings: sent.autoCut,
            timeline: sent,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          showToast(data.error ?? "Agent command failed");
          return;
        }
        const before = timelineRef.current ?? sent;
        setHistory((h) => [...h.slice(-49), before]);
        setFuture([]);
        setProject(data.project);
        timelineRef.current = data.project.timeline;
        setTimeline(data.project.timeline);
        // If something else was edited while the agent worked, make its result win.
        if (autosave.isDirty()) autosave.schedule(data.project.timeline);
        setAgentWarning(data.result.warning ?? "");
        showToast(data.result.warning ? "Warning: >75% words cut" : data.result.actionSummary);
      } catch {
        showToast("Couldn't reach the server. Try again.");
      } finally {
        setAgentBusy(false);
      }
    },
    [autosave, projectId, showToast]
  );

  const toggleWordCut = useCallback((wordId: string) => {
    const timeline = timelineRef.current;
    if (!timeline) return;
    const word = timeline.words.find((w) => w.id === wordId);
    if (!word) return;
    const nextDeleted = !word.deleted;
    const updatedWords = timeline.words.map((w) =>
      w.id === wordId ? { ...w, deleted: nextDeleted } : w
    );

    // If cutting a word, carve out its segment range softly
    let nextSegs = [...timeline.segments];
    if (nextDeleted) {
      const rebuilt: Segment[] = [];
      for (const seg of nextSegs) {
        if (word.end <= seg.sourceStart || word.start >= seg.sourceEnd) {
          rebuilt.push(seg);
          continue;
        }
        if (word.start - seg.sourceStart >= 0.08) {
          rebuilt.push({
            ...seg,
            id: uid("seg"),
            sourceEnd: Number(word.start.toFixed(3)),
          });
        }
        rebuilt.push({
          id: uid("seg_mcut"),
          sourceStart: Number(Math.max(seg.sourceStart, word.start).toFixed(3)),
          sourceEnd: Number(Math.min(seg.sourceEnd, word.end).toFixed(3)),
          enabled: false,
          reason: "manual_cut",
          label: `"${word.text}"`,
        });
        if (seg.sourceEnd - word.end >= 0.08) {
          rebuilt.push({
            ...seg,
            id: uid("seg"),
            sourceStart: Number(word.end.toFixed(3)),
          });
        }
      }
      nextSegs = rebuilt;
    } else {
      // Restoring a word re-enables its overlapping segment
      const mid = (word.start + word.end) / 2;
      nextSegs = nextSegs.map((s) =>
        mid >= s.sourceStart - 0.03 && mid <= s.sourceEnd + 0.03
          ? { ...s, enabled: true }
          : s
      );
    }

    commitTimeline({ ...timeline, words: updatedWords, segments: nextSegs });
  }, [commitTimeline]);

  const saveWordText = useCallback((wordId: string, nextRaw: string) => {
    const timeline = timelineRef.current;
    if (!timeline) return;
    const cleaned = nextRaw.trim();
    if (!cleaned) return;
    const existing = timeline.words.find((w) => w.id === wordId);
    if (!existing || existing.text === cleaned) return;
    const updatedWords = timeline.words.map((w) =>
      w.id === wordId ? { ...w, text: cleaned } : w
    );
    commitTimeline({ ...timeline, words: updatedWords });
    showToast(`Updated caption word → "${cleaned}"`);
  }, [commitTimeline, showToast]);

  const applyFindReplace = () => {
    if (!timeline || !findText.trim()) return;
    const needle = findText.trim().toLowerCase();
    const replacement = replaceText.trim();
    let count = 0;
    const updatedWords = timeline.words.map((w) => {
      if (w.text.toLowerCase().includes(needle)) {
        const regex = new RegExp(
          findText.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
          "gi"
        );
        const nextText = w.text.replace(regex, replacement);
        if (nextText !== w.text) {
          count++;
          return { ...w, text: nextText.trim() || w.text };
        }
      }
      return w;
    });
    if (count === 0) {
      showToast(`No matches for "${findText.trim()}"`);
      return;
    }
    commitTimeline({ ...timeline, words: updatedWords });
    setFindText("");
    setReplaceText("");
    showToast(`Replaced ${count} word${count > 1 ? "s" : ""} across captions`);
  };

  useEffect(() => {
    const el = agentLogRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [project?.agentLog.length]);

  const handleExport = async () => {
    if (!timeline) return;
    setExporting(true);
    setExportError("");
    try {
      await autosave.flush();
      const res = await fetch(`/api/projects/${projectId}/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          aspectRatio: timeline.exportConfig.aspectRatio,
          resolution: exportRes,
          burnCaptions: exportBurnCaptions,
          timeline,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setExportError(data.error ?? "Export failed.");
        return;
      }
      setProject(data.project);
      showToast(`Exported ${exportRes.toUpperCase()} MP4 (${formatBytes(data.export.fileSizeBytes)})`);
    } catch {
      setExportError("Network error while rendering video.");
    } finally {
      setExporting(false);
    }
  };

  const overlays = useMemo(() => timeline?.overlays ?? [], [timeline]);
  const selectedOverlay = useMemo(
    () => overlays.find((o) => o.id === selectedOverlayId) ?? overlays[0] ?? null,
    [overlays, selectedOverlayId]
  );

  const addSymbolOverlay = (glyph: string, label: string) => {
    if (!timeline) return;
    const item: OverlayItem = {
      id: uid("ov"),
      type: "symbol",
      srcOrGlyph: glyph,
      label,
      x: 0.5,
      y: 0.22,
      scale: glyph.length > 1 ? 0.65 : 1.0,
      start: 0,
      end: Number(Math.max(0.5, timeline.duration).toFixed(2)),
    };
    commitTimeline({ ...timeline, overlays: [...overlays, item] });
    setSelectedOverlayId(item.id);
    showToast(`Added ${label} overlay`);
  };

  const handleOverlayUpload = async (file: File | null) => {
    if (!file || !timeline) return;
    setOverlayUploading(true);
    setOverlayError("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`/api/projects/${projectId}/overlay`, {
        method: "POST",
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) {
        setOverlayError(data.error ?? "Overlay upload failed.");
        return;
      }
      const item: OverlayItem = {
        id: uid("ov"),
        type: "image",
        srcOrGlyph: data.url,
        label: data.label || file.name,
        x: 0.5,
        y: 0.22,
        scale: 0.32,
        start: 0,
        end: Number(Math.max(0.5, timeline.duration).toFixed(2)),
      };
      commitTimeline({ ...timeline, overlays: [...overlays, item] });
      setSelectedOverlayId(item.id);
      showToast("Image overlay added");
    } catch {
      setOverlayError("Network error uploading overlay image.");
    } finally {
      setOverlayUploading(false);
    }
  };

  const updateOverlay = useCallback(
    (id: string, patch: Partial<OverlayItem>) => {
      const tl = timelineRef.current;
      if (!tl) return;
      const next = (tl.overlays ?? []).map((o) => (o.id === id ? { ...o, ...patch } : o));
      commitTimeline({ ...tl, overlays: next }, `overlay:${id}:${Object.keys(patch).join()}`);
    },
    [commitTimeline]
  );
  const selectOverlay = useCallback((id: string) => {
    setSelectedOverlayId(id);
    setLeftTab("overlays");
  }, []);
  const moveOverlay = useCallback(
    (id: string, x: number, y: number) => updateOverlay(id, { x, y }),
    [updateOverlay]
  );

  /** SRT and OTIO files are built from the saved project, so save first. */
  const downloadAfterSave = async (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!autosave.isDirty()) return;
    e.preventDefault();
    const href = e.currentTarget.href;
    if (await autosave.flush()) window.location.assign(href);
    else showToast("Couldn't save your latest edits, so the download was stopped.");
  };

  const removeOverlay = (id: string) => {
    if (!timeline) return;
    const next = overlays.filter((o) => o.id !== id);
    commitTimeline({ ...timeline, overlays: next });
    if (selectedOverlayId === id) {
      setSelectedOverlayId(next[0]?.id ?? null);
    }
  };

  const outputDuration = useMemo(
    () => (timeline ? computeOutputDuration(timeline.segments) : 0),
    [timeline]
  );

  const entitlements = PLAN_ENTITLEMENTS[planTier];

  if (loading) {
    return (
      <div style={{ padding: 64, textAlign: "center", color: "var(--text-muted)" }}>
        <Loader2 size={20} className="spin" style={{ margin: "0 auto 10px" }} />
        <div>Loading AI Video Editor...</div>
      </div>
    );
  }

  if (error || !project || !timeline) {
    return (
      <div className="page-container" style={{ textAlign: "center", paddingTop: 80 }}>
        <h2>{error || "Project unavailable"}</h2>
        <div style={{ marginTop: 16 }}>
          <Link href="/" className="btn btn-secondary">
            Back to Studio
          </Link>
        </div>
      </div>
    );
  }

  const dur = Math.max(0.5, timeline.duration);
  const aspectClass =
    timeline.exportConfig.aspectRatio === "1:1"
      ? "aspect-1-1"
      : timeline.exportConfig.aspectRatio === "16:9"
        ? "aspect-16-9"
        : "aspect-9-16";

  const savedSec = Math.max(0, dur - outputDuration);
  const savedPct = dur > 0 ? Math.round((savedSec / dur) * 100) : 0;
  const mobilePanel = mobileTab !== "preview";

  return (
    <div className="editor-shell">
      {/* Editor Top Bar */}
      <div className="editor-topbar">
        <div className="editor-topbar-left">
          <Link href="/" className="btn btn-ghost btn-sm btn-icon" title="Back to Studio">
            <ArrowLeft size={16} />
          </Link>
          <input
            className="editor-title-input"
            value={titleDraft}
            aria-label="Project title"
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={() => {
              if (titleDraft.trim() && titleDraft !== project.title) {
                void saveTitle(titleDraft.trim());
              }
            }}
          />
          <button
            type="button"
            className={`save-status ${autosave.status}`}
            disabled={autosave.status !== "error"}
            onClick={() => void autosave.flush()}
            aria-live="polite"
          >
            {autosave.status === "error" ? (
              <ShieldAlert size={13} />
            ) : autosave.status === "saving" ? (
              <Loader2 size={13} className="spin" />
            ) : (
              <Check size={13} />
            )}
            <span>
              {autosave.status === "error"
                ? "Not saved. Retry"
                : autosave.status === "saving"
                  ? "Saving"
                  : "Saved"}
            </span>
          </button>
          <span className="badge badge-neutral">{formatTime(outputDuration)} final</span>
          {savedPct > 0 && (
            <span className="badge badge-emerald">{savedPct}% trimmed</span>
          )}
        </div>

        <div className="editor-topbar-center">
          <button
            type="button"
            className="btn btn-ghost btn-sm btn-icon"
            title="Undo (Ctrl+Z)"
            disabled={history.length === 0}
            onClick={undo}
          >
            <Undo2 size={15} />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm btn-icon"
            title="Redo (Ctrl+Shift+Z)"
            disabled={future.length === 0}
            onClick={redo}
          >
            <Redo2 size={15} />
          </button>

          <div className="segmented" aria-label="Aspect ratio">
            {(["9:16", "1:1", "16:9"] as AspectRatio[]).map((ratio) => (
              <button
                key={ratio}
                type="button"
                className={timeline.exportConfig.aspectRatio === ratio ? "active" : ""}
                onClick={() =>
                  commitTimeline({
                    ...timeline,
                    exportConfig: { ...timeline.exportConfig, aspectRatio: ratio },
                  })
                }
              >
                {ratio}
              </button>
            ))}
          </div>
        </div>

        <div className="editor-topbar-right">
          <button
            type="button"
            className={`btn btn-secondary btn-sm agent-toggle${agentOpen ? " on" : ""}`}
            aria-expanded={agentOpen}
            onClick={() => setAgentOpen((o) => !o)}
          >
            <Sparkles size={14} />
            AI Agent
          </button>
          <button
            type="button"
            className={`btn btn-secondary btn-sm${showSafeZone ? " on" : ""}`}
            aria-pressed={showSafeZone}
            title="Show where TikTok, Reels and Shorts buttons cover the video"
            onClick={() => setShowSafeZone((s) => !s)}
          >
            Safe zone
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            id="editor-export-btn"
            onClick={() => {
              setExportError("");
              setExportOpen(true);
            }}
          >
            <Download size={14} />
            Export {entitlements.watermarkFree ? "" : "(WM)"}
          </button>
        </div>
      </div>

      {/* Main 3-Pane Workspace */}
      <div className={`editor-main${mobilePanel ? " mobile-panel-open" : ""}`}>
        {/* Left Inspector */}
        <aside
          className={`editor-pane editor-pane-left${
            mobileTab === "autocut" ||
            mobileTab === "transcript" ||
            mobileTab === "captions" ||
            mobileTab === "overlays"
              ? " mobile-visible"
              : ""
          }`}
        >
          <div className="pane-tabs">
            <button
              type="button"
              className={`pane-tab${leftTab === "autocut" ? " active" : ""}`}
              onClick={() => setLeftTab("autocut")}
            >
              <Wand2 size={14} />
              AI Cut
            </button>
            <button
              type="button"
              className={`pane-tab${leftTab === "transcript" ? " active" : ""}`}
              onClick={() => setLeftTab("transcript")}
            >
              <FileText size={14} />
              Script
            </button>
            <button
              type="button"
              className={`pane-tab${leftTab === "overlays" ? " active" : ""}`}
              onClick={() => setLeftTab("overlays")}
            >
              <ImagePlus size={14} />
              Overlay
            </button>
            <button
              type="button"
              className={`pane-tab${leftTab === "captions" ? " active" : ""}`}
              onClick={() => setLeftTab("captions")}
            >
              <Captions size={14} />
              Captions
            </button>
          </div>

          <div className="pane-scroll">
            {leftTab === "autocut" && (
              <>
                <div className="ctrl-group">
                  <div className="ctrl-group-title">
                    <span>AI Cut</span>
                    <span className="badge badge-neutral">
                      {timeline.silences.length} pause{timeline.silences.length === 1 ? "" : "s"}
                    </span>
                  </div>

                  <div className="cut-mode-pills" role="group" aria-label="Cut aggressiveness mode">
                    {(
                      [
                        { mode: "conservative" as CutMode, label: "Light" },
                        { mode: "balanced" as CutMode, label: "Balanced" },
                        { mode: "tight" as CutMode, label: "Tight" },
                      ] as const
                    ).map(({ mode, label }) => {
                      const active = (timeline.autoCut.cutMode ?? "balanced") === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          id={`cut-mode-${mode}`}
                          className={`cut-pill touch-btn${active ? " active" : ""}`}
                          onClick={() =>
                            commitTimeline({
                              ...timeline,
                              autoCut: {
                                ...timeline.autoCut,
                                ...getCutModeSettings(mode),
                              },
                            })
                          }
                        >
                          <Scissors size={13} />
                          <span>{label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <label className="toggle-row">
                    <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <input
                        id="toggle-preserve-broll"
                        type="checkbox"
                        checked={timeline.autoCut.preserveBRoll ?? true}
                        onChange={(e) =>
                          commitTimeline({
                            ...timeline,
                            autoCut: {
                              ...timeline.autoCut,
                              preserveBRoll: e.target.checked,
                            },
                          })
                        }
                      />
                      Preserve B-Roll
                    </span>
                    <span className="row-meta">
                      {timeline.bRollRanges?.length
                        ? `${timeline.bRollRanges.length} found`
                        : "On"}
                    </span>
                  </label>

                  <button
                    type="button"
                    className="btn btn-ghost btn-sm advanced-toggle touch-btn"
                    aria-expanded={showCutAdvanced}
                    onClick={() => setShowCutAdvanced((s) => !s)}
                  >
                    <span>Advanced</span>
                    {showCutAdvanced ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  </button>

                  {showCutAdvanced && (
                    <div className="advanced-drawer">
                      <span className="row-meta">
                        {CUT_MODE_PRESETS[timeline.autoCut.cutMode ?? "balanced"].description}
                      </span>
                      <div className="range-row">
                        <div className="range-label">
                          <span>Silence threshold</span>
                          <span>{timeline.autoCut.silenceThresholdSec.toFixed(2)}s</span>
                        </div>
                        <input
                          type="range"
                          min={0.2}
                          max={1.2}
                          step={0.05}
                          value={timeline.autoCut.silenceThresholdSec}
                          onChange={(e) =>
                            commitTimeline({
                              ...timeline,
                              autoCut: {
                                ...timeline.autoCut,
                                silenceThresholdSec: Number(e.target.value),
                              },
                            }, "silence")
                          }
                        />
                      </div>

                      <div className="range-row">
                        <div className="range-label">
                          <span>Start padding</span>
                          <span>-{timeline.autoCut.startPaddingMs ?? 120}ms</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={400}
                          step={20}
                          value={timeline.autoCut.startPaddingMs ?? 120}
                          onChange={(e) =>
                            commitTimeline({
                              ...timeline,
                              autoCut: {
                                ...timeline.autoCut,
                                startPaddingMs: Number(e.target.value),
                              },
                            }, "startPad")
                          }
                        />
                      </div>

                      <div className="range-row">
                        <div className="range-label">
                          <span>End padding</span>
                          <span>+{timeline.autoCut.endPaddingMs ?? 200}ms</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={450}
                          step={20}
                          value={timeline.autoCut.endPaddingMs ?? 200}
                          onChange={(e) =>
                            commitTimeline({
                              ...timeline,
                              autoCut: {
                                ...timeline.autoCut,
                                endPaddingMs: Number(e.target.value),
                              },
                            }, "endPad")
                          }
                        />
                      </div>
                    </div>
                  )}

                  {agentWarning && (
                    <div
                      id="agent-warning-banner"
                      role="alert"
                      style={{
                        background: "var(--coral-soft)",
                        border: "1px solid rgba(239, 68, 68, 0.35)",
                        borderRadius: "var(--radius-sm)",
                        padding: "8px 10px",
                        fontSize: 12,
                        color: "#fca5a5",
                        display: "flex",
                        alignItems: "flex-start",
                        gap: 8,
                        lineHeight: 1.4,
                      }}
                    >
                      <ShieldAlert size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                      <span style={{ flex: 1 }}>{agentWarning}</span>
                      <button
                        type="button"
                        aria-label="Dismiss warning"
                        onClick={() => setAgentWarning("")}
                        style={{ color: "#fca5a5", flexShrink: 0 }}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  )}

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={agentBusy}
                      id="btn-dead-space"
                      onClick={() => void runAgent({ type: "dead_space" })}
                    >
                      <Scissors size={13} />
                      Cut Dead Air
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={agentBusy}
                      id="btn-auto-cut"
                      onClick={() => void runAgent({ type: "auto_cut" })}
                    >
                      <Wand2 size={13} />
                      Auto-Cut All
                    </button>
                  </div>

                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={agentBusy}
                    onClick={() => void runAgent({ type: "restore_all" })}
                  >
                    <RotateCcw size={13} />
                    Restore Full Raw Clip
                  </button>
                </div>

                <div className="ctrl-group">
                  <div className="ctrl-group-title">
                    <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
                      <Flame size={13} color="var(--amber)" />
                      Highlight Clips
                    </span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ padding: "2px 6px" }}
                      disabled={agentBusy}
                      onClick={() => void runAgent({ type: "find_highlights" })}
                    >
                      Refresh
                    </button>
                  </div>

                  {timeline.highlights.length === 0 ? (
                    <p style={{ fontSize: 12, color: "var(--text-muted)" }}>
                      Run &ldquo;Refresh&rdquo; to score the best hook and CTA segments.
                    </p>
                  ) : (
                    timeline.highlights.map((hl: HighlightClip) => {
                      const safeStart = Math.max(
                        0,
                        Math.min(hl.start, Math.max(0, dur - 0.1))
                      );
                      const safeEnd = Math.max(
                        safeStart,
                        Math.min(hl.end, dur)
                      );
                      const safeDur = Number(
                        Math.max(0.1, safeEnd - safeStart).toFixed(1)
                      );
                      return (
                      <div key={hl.id} className="highlight-card">
                        <div className="highlight-card-head">
                          <span style={{ fontWeight: 600, fontSize: 13 }}>{hl.title}</span>
                          <span className="highlight-score">{hl.hookScore}</span>
                        </div>
                        <p style={{ fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.4 }}>
                          &ldquo;{hl.openingLine}&rdquo;
                        </p>
                        <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                          {formatTime(safeStart)} → {formatTime(safeEnd)} ({safeDur}s) ·{" "}
                          {hl.reason}
                        </div>
                        <div style={{ display: "flex", gap: 6, marginTop: 2 }}>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => seekTo(safeStart)}
                          >
                            Jump
                          </button>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={agentBusy}
                            onClick={() =>
                              void runAgent({ type: "apply_highlight", highlightId: hl.id })
                            }
                          >
                            Use Clip
                          </button>
                        </div>
                      </div>
                      );
                    })
                  )}
                </div>
              </>
            )}

            {leftTab === "transcript" && (
              <div className="ctrl-group">
                <div className="ctrl-group-title">
                  <span>Word-Level Editor</span>
                  <span style={{ fontWeight: 500, textTransform: "none", fontSize: 11 }}>
                    {project.sttProvider}
                  </span>
                </div>

                <div className="transcript-tools">
                  <div className="segmented" style={{ width: "fit-content" }}>
                    <button
                      type="button"
                      id="transcript-mode-seek"
                      className={transcriptMode === "seek" ? "active" : ""}
                      onClick={() => setTranscriptMode("seek")}
                    >
                      Jump to
                    </button>
                    <button
                      type="button"
                      id="transcript-mode-cut"
                      className={transcriptMode === "cut" ? "active" : ""}
                      onClick={() => setTranscriptMode("cut")}
                    >
                      Cut words
                    </button>
                    <button
                      type="button"
                      id="transcript-mode-edit"
                      className={transcriptMode === "edit" ? "active" : ""}
                      onClick={() => setTranscriptMode("edit")}
                    >
                      Fix text
                    </button>
                  </div>

                  {transcriptMode === "edit" && (
                    <form
                      className="find-replace-row"
                      onSubmit={(e) => {
                        e.preventDefault();
                        applyFindReplace();
                      }}
                    >
                      <input
                        className="input"
                        style={{ padding: "5px 8px", fontSize: 12 }}
                        placeholder="Find word…"
                        value={findText}
                        onChange={(e) => setFindText(e.target.value)}
                      />
                      <input
                        className="input"
                        style={{ padding: "5px 8px", fontSize: 12 }}
                        placeholder="Replace w/…"
                        value={replaceText}
                        onChange={(e) => setReplaceText(e.target.value)}
                      />
                      <button
                        type="submit"
                        className="btn btn-secondary btn-sm"
                        disabled={!findText.trim()}
                      >
                        Fix
                      </button>
                    </form>
                  )}
                </div>

                <p style={{ fontSize: 12, color: "var(--text-muted)" }}>
                  {transcriptMode === "edit"
                    ? "Select a word to correct its spelling in the captions. Press Enter to save."
                    : transcriptMode === "cut"
                      ? "Select a word to cut it from the video. Select it again to put it back."
                      : "Select a word to jump to that moment."}
                </p>

                <TranscriptFlow
                  clock={clock}
                  words={timeline.words}
                  mode={transcriptMode}
                  onSeek={seekTo}
                  onToggleCut={toggleWordCut}
                  onSaveText={saveWordText}
                />
              </div>
            )}

            {leftTab === "captions" && (
              <>
                <div className="ctrl-group">
                  <div className="ctrl-group-title">
                    <span>Auto Captions</span>
                    <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer", textTransform: "none", color: "var(--text)" }}>
                      <input
                        type="checkbox"
                        checked={timeline.captionStyle.enabled}
                        onChange={(e) =>
                          commitTimeline({
                            ...timeline,
                            captionStyle: {
                              ...timeline.captionStyle,
                              enabled: e.target.checked,
                            },
                          })
                        }
                      />
                      On
                    </label>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {CAPTION_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        className={`preset-option${timeline.captionStyle.presetId === preset.id ? " active" : ""}`}
                        onClick={() =>
                          commitTimeline({
                            ...timeline,
                            captionStyle: preset.style,
                          })
                        }
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <span style={{ fontWeight: 600, fontSize: 13 }}>{preset.name}</span>
                          <span
                            style={{
                              width: 12,
                              height: 12,
                              borderRadius: "50%",
                              background: preset.style.highlightColor,
                            }}
                          />
                        </div>
                        <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                          {preset.description}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="ctrl-group">
                  <div className="ctrl-group-title">Typography &amp; Safe Position</div>

                  <div className="range-row">
                    <div className="range-label">
                      <span>Words per burst</span>
                      <span>{timeline.captionStyle.wordsPerLine}</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={6}
                      step={1}
                      value={timeline.captionStyle.wordsPerLine}
                      onChange={(e) =>
                        commitTimeline({
                          ...timeline,
                          captionStyle: {
                            ...timeline.captionStyle,
                            wordsPerLine: Number(e.target.value),
                          },
                        }, "wordsPerLine")
                      }
                    />
                  </div>

                  <div className="range-row">
                    <div className="range-label">
                      <span>Font size</span>
                      <span>{timeline.captionStyle.fontSize}px</span>
                    </div>
                    <input
                      type="range"
                      min={24}
                      max={68}
                      step={2}
                      value={timeline.captionStyle.fontSize}
                      onChange={(e) =>
                        commitTimeline({
                          ...timeline,
                          captionStyle: {
                            ...timeline.captionStyle,
                            fontSize: Number(e.target.value),
                          },
                        }, "fontSize")
                      }
                    />
                  </div>

                  <div className="range-row">
                    <div className="range-label">
                      <span>Vertical position</span>
                      <span>{Math.round(timeline.captionStyle.positionY * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={0.85}
                      step={0.01}
                      value={timeline.captionStyle.positionY}
                      onChange={(e) =>
                        commitTimeline({
                          ...timeline,
                          captionStyle: {
                            ...timeline.captionStyle,
                            positionY: Number(e.target.value),
                          },
                        }, "positionY")
                      }
                    />
                  </div>

                  <div style={{ display: "flex", gap: 14, fontSize: 12.5 }}>
                    <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={timeline.captionStyle.uppercase}
                        onChange={(e) =>
                          commitTimeline({
                            ...timeline,
                            captionStyle: {
                              ...timeline.captionStyle,
                              uppercase: e.target.checked,
                            },
                          })
                        }
                      />
                      Uppercase
                    </label>
                    <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={timeline.captionStyle.boxBackground}
                        onChange={(e) =>
                          commitTimeline({
                            ...timeline,
                            captionStyle: {
                              ...timeline.captionStyle,
                              boxBackground: e.target.checked,
                            },
                          })
                        }
                      />
                      Pill Box
                    </label>
                  </div>

                  <a
                    href={`/api/projects/${project.id}/srt`}
                onClick={(e) => void downloadAfterSave(e)}
                    className="btn btn-secondary btn-sm touch-btn"
                  >
                    <Subtitles size={13} />
                    Download Synced SRT
                  </a>
                </div>
              </>
            )}

            {leftTab === "overlays" && (
              <>
                <div className="ctrl-group">
                  <div className="ctrl-group-title">
                    <span>Image Overlay</span>
                    <span className="badge badge-neutral">PNG · JPG · WebP</span>
                  </div>
                  <input
                    ref={overlayInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0] ?? null;
                      void handleOverlayUpload(f);
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary touch-btn"
                    id="btn-upload-overlay"
                    disabled={overlayUploading}
                    onClick={() => overlayInputRef.current?.click()}
                  >
                    {overlayUploading ? (
                      <>
                        <Loader2 size={15} className="spin" />
                        Uploading…
                      </>
                    ) : (
                      <>
                        <ImagePlus size={15} />
                        Upload Image Overlay
                      </>
                    )}
                  </button>
                  {overlayError && <div className="inline-alert error">{overlayError}</div>}
                </div>

                <div className="ctrl-group">
                  <div className="ctrl-group-title">
                    <span>Symbols &amp; Badges</span>
                  </div>
                  <div className="symbol-grid">
                    {QUICK_SYMBOLS.map((sym) => (
                      <button
                        key={sym.glyph}
                        type="button"
                        className="symbol-chip touch-btn"
                        aria-label={`Add ${sym.label}`}
                        onClick={() => addSymbolOverlay(sym.glyph, sym.label)}
                      >
                        {sym.glyph}
                      </button>
                    ))}
                  </div>
                </div>

                {overlays.length > 0 && (
                  <div className="ctrl-group">
                    <div className="ctrl-group-title">
                      <span>Active Overlays ({overlays.length})</span>
                    </div>
                    <div className="table-list">
                      {overlays.map((ov) => (
                        <div
                          key={ov.id}
                          className={`list-row overlay-row${
                            selectedOverlay?.id === ov.id ? " active" : ""
                          }`}
                          onClick={() => setSelectedOverlayId(ov.id)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") setSelectedOverlayId(ov.id);
                          }}
                        >
                          <div className="row-lead min-w-0">
                            {ov.type === "image" ? (
                              <img
                                src={ov.srcOrGlyph}
                                alt={ov.label ?? "Overlay"}
                                className="overlay-thumb"
                              />
                            ) : (
                              <span className="overlay-glyph-badge">{ov.srcOrGlyph}</span>
                            )}
                            <div className="min-w-0">
                              <div className="clamp-2 row-title">
                                {ov.label ?? (ov.type === "image" ? "Image" : ov.srcOrGlyph)}
                              </div>
                              <div className="row-meta">
                                {ov.start.toFixed(1)}s → {ov.end.toFixed(1)}s
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon touch-icon"
                            aria-label="Delete overlay"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeOverlay(ov.id);
                            }}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      ))}
                    </div>

                    {selectedOverlay && (
                      <div className="overlay-controls">
                        <div className="range-row">
                          <div className="range-label">
                            <span>Horizontal (X)</span>
                            <span>{Math.round(selectedOverlay.x * 100)}%</span>
                          </div>
                          <input
                            type="range"
                            min={0.05}
                            max={0.95}
                            step={0.01}
                            value={selectedOverlay.x}
                            onChange={(e) =>
                              updateOverlay(selectedOverlay.id, { x: Number(e.target.value) })
                            }
                          />
                        </div>
                        <div className="range-row">
                          <div className="range-label">
                            <span>Vertical (Y)</span>
                            <span>{Math.round(selectedOverlay.y * 100)}%</span>
                          </div>
                          <input
                            type="range"
                            min={0.05}
                            max={0.95}
                            step={0.01}
                            value={selectedOverlay.y}
                            onChange={(e) =>
                              updateOverlay(selectedOverlay.id, { y: Number(e.target.value) })
                            }
                          />
                        </div>
                        <div className="range-row">
                          <div className="range-label">
                            <span>Scale</span>
                            <span>{Math.round(selectedOverlay.scale * 100)}%</span>
                          </div>
                          <input
                            type="range"
                            min={selectedOverlay.type === "image" ? 0.12 : 0.4}
                            max={selectedOverlay.type === "image" ? 0.9 : 2.0}
                            step={0.02}
                            value={selectedOverlay.scale}
                            onChange={(e) =>
                              updateOverlay(selectedOverlay.id, { scale: Number(e.target.value) })
                            }
                          />
                        </div>
                        <div className="batch-preset-row">
                          <div className="field min-w-0">
                            <label htmlFor="ov-start">Start (s)</label>
                            <input
                              id="ov-start"
                              type="number"
                              min={0}
                              max={dur}
                              step={0.1}
                              className="input touch-input"
                              value={selectedOverlay.start}
                              onChange={(e) => {
                                const val = Math.max(0, Math.min(dur, Number(e.target.value) || 0));
                                updateOverlay(selectedOverlay.id, {
                                  start: Number(val.toFixed(2)),
                                  end: Math.max(val + 0.1, selectedOverlay.end),
                                });
                              }}
                            />
                          </div>
                          <div className="field min-w-0">
                            <label htmlFor="ov-end">End (s)</label>
                            <input
                              id="ov-end"
                              type="number"
                              min={0.1}
                              max={dur}
                              step={0.1}
                              className="input touch-input"
                              value={selectedOverlay.end}
                              onChange={(e) => {
                                const val = Math.max(
                                  selectedOverlay.start + 0.1,
                                  Math.min(dur, Number(e.target.value) || dur)
                                );
                                updateOverlay(selectedOverlay.id, { end: Number(val.toFixed(2)) });
                              }}
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </aside>

        {/* Center Video Preview Stage */}
        <section
          className={`editor-stage${mobileTab === "preview" ? " mobile-visible" : ""}${
            ["autocut", "captions", "overlays"].includes(mobileTab) ? " mobile-compact" : ""
          }`}
        >
          <div className={`video-frame-wrap ${aspectClass}`}>
            <video
              ref={videoRef}
              src={project.proxyUrl}
              className="video-el"
              muted={muted}
              playsInline
              poster={project.thumbnailUrl}
              preload="auto"
              onTimeUpdate={syncPlayback}
              onSeeked={handleSeeked}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onEnded={() => setPlaying(false)}
              onClick={togglePlay}
            />

            {!playing && (
              <span className="stage-play" aria-hidden>
                <Play size={22} fill="currentColor" />
              </span>
            )}

            <CaptionPreview
              clock={clock}
              words={timeline.words}
              segments={timeline.segments}
              style={timeline.captionStyle}
            />

            <OverlayLayer
              clock={clock}
              overlays={overlays}
              selectedId={leftTab === "overlays" ? selectedOverlay?.id ?? null : null}
              onSelect={selectOverlay}
              onMove={moveOverlay}
            />

            {showSafeZone && (
              <div className="safezone-overlay">
                <div className="safezone-right" />
                <div className="safezone-bottom" />
              </div>
            )}

            {!entitlements.watermarkFree && (
              <div className="watermark-overlay">Cutiva FREE</div>
            )}
          </div>

          <div className="transport-bar">
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={() => seekTo(clock.get() - 5)}
              aria-label="Back 5 seconds"
              title="Back 5 seconds (Shift+Left)"
            >
              <SkipBack size={15} />
            </button>
            <button
              type="button"
              className="btn btn-primary btn-icon transport-play"
              onClick={togglePlay}
              aria-label={playing ? "Pause" : "Play"}
              title="Play or pause (Space)"
            >
              {playing ? (
                <Pause size={16} fill="currentColor" />
              ) : (
                <Play size={16} fill="currentColor" />
              )}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={() => seekTo(clock.get() + 5)}
              aria-label="Forward 5 seconds"
              title="Forward 5 seconds (Shift+Right)"
            >
              <SkipForward size={15} />
            </button>
            <Timecode clock={clock} duration={dur} />
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={() => setMuted((m) => !m)}
              aria-label={muted ? "Unmute" : "Mute"}
            >
              {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
          </div>

          {toast && (
            <div className="editor-toast" role="status">
              {toast}
            </div>
          )}
        </section>

        {/* Right AI Agent Command Bar */}
        <aside
          className={`editor-pane editor-pane-right${mobileTab === "agent" ? " mobile-visible" : ""}${
            agentOpen ? " open" : ""
          }`}
        >
          <div
            style={{
              padding: "12px 14px",
              borderBottom: "1px solid var(--border)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <span style={{ fontWeight: 600, fontSize: 13, display: "flex", alignItems: "center", gap: 6 }}>
              <Sparkles size={14} color="var(--amber)" />
              AI Edit Agent
            </span>
            {agentBusy && <span className="badge badge-amber">Working</span>}
          </div>

          <div className="agent-log" ref={agentLogRef}>
            {project.agentLog.map((entry) => (
              <div key={entry.id} className={`agent-msg ${entry.role}`}>
                <div>{entry.text}</div>
                {entry.summary && (
                  <div className="agent-msg-summary">{entry.summary}</div>
                )}
              </div>
            ))}
          </div>

          <div className="agent-chips">
            {[
              "Trim dead space tighter",
              "Auto-cut retakes & fillers",
              "Keep best hook",
              "Affiliate punch captions",
              "Set 4K export",
            ].map((chip) => (
              <button
                key={chip}
                type="button"
                className="agent-chip"
                disabled={agentBusy}
                onClick={() => void runAgent({ type: "prompt", prompt: chip })}
              >
                {chip}
              </button>
            ))}
          </div>

          <form
            className="agent-composer"
            onSubmit={(e) => {
              e.preventDefault();
              if (!agentPrompt.trim()) return;
              const p = agentPrompt;
              setAgentPrompt("");
              void runAgent({ type: "prompt", prompt: p });
            }}
          >
            <input
              className="input"
              style={{ flex: 1, minWidth: 0, padding: "8px 10px", fontSize: 12.5 }}
              value={agentPrompt}
              onChange={(e) => setAgentPrompt(e.target.value)}
              placeholder="e.g., make pacing faster…"
              disabled={agentBusy}
            />
            <button
              type="submit"
              className="btn btn-primary btn-icon"
              disabled={agentBusy || !agentPrompt.trim()}
              aria-label="Send command"
            >
              {agentBusy ? <Loader2 size={14} className="spin" /> : <Send size={14} />}
            </button>
          </form>
        </aside>
      </div>

      {/* Bottom Interactive Timeline Dock */}
      <TimelineDock
        clock={clock}
        duration={dur}
        segments={timeline.segments}
        peaks={timeline.waveformPeaks}
        filmstripUrl={`/api/projects/${project.id}/filmstrip`}
        selectedId={selectedSegId}
        visibleOnMobile={mobileTab === "preview"}
        onSelect={setSelectedSegId}
        onSeek={seekTo}
        onToggle={toggleSegment}
        onTrim={handleTrim}
        onSplit={splitAtPlayhead}
      />

      {/* Mobile Bottom Tab Bar */}
      <nav className="mobile-editor-tabs" aria-label="Mobile editor panels">
        <button
          type="button"
          id="mobile-tab-preview"
          className={`mobile-editor-tab${mobileTab === "preview" ? " active" : ""}`}
          onClick={() => setMobileTab("preview")}
        >
          <Play size={16} />
          <span>Preview</span>
        </button>
        <button
          type="button"
          id="mobile-tab-autocut"
          className={`mobile-editor-tab${mobileTab === "autocut" ? " active" : ""}`}
          onClick={() => {
            setLeftTab("autocut");
            setMobileTab("autocut");
          }}
        >
          <Wand2 size={16} />
          <span>Cut</span>
        </button>
        <button
          type="button"
          id="mobile-tab-transcript"
          className={`mobile-editor-tab${mobileTab === "transcript" ? " active" : ""}`}
          onClick={() => {
            setLeftTab("transcript");
            setMobileTab("transcript");
          }}
        >
          <FileText size={16} />
          <span>Script</span>
        </button>
        <button
          type="button"
          id="mobile-tab-overlays"
          className={`mobile-editor-tab${mobileTab === "overlays" ? " active" : ""}`}
          onClick={() => {
            setLeftTab("overlays");
            setMobileTab("overlays");
          }}
        >
          <ImagePlus size={16} />
          <span>Overlay</span>
        </button>
        <button
          type="button"
          id="mobile-tab-captions"
          className={`mobile-editor-tab${mobileTab === "captions" ? " active" : ""}`}
          onClick={() => {
            setLeftTab("captions");
            setMobileTab("captions");
          }}
        >
          <Captions size={16} />
          <span>Captions</span>
        </button>
        <button
          type="button"
          id="mobile-tab-agent"
          className={`mobile-editor-tab${mobileTab === "agent" ? " active" : ""}`}
          onClick={() => setMobileTab("agent")}
        >
          <Sparkles size={16} />
          <span>Agent</span>
        </button>
      </nav>

      {/* Export Modal */}
      {exportOpen && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget && !exporting) setExportOpen(false);
          }}
        >
          <div className="modal-card">
            <div className="modal-head">
              <h2>Export Video ({timeline.exportConfig.aspectRatio})</h2>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                disabled={exporting}
                onClick={() => setExportOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <div className="field">
                <label>Resolution (relinks automatically to original source)</label>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
                  {(["720p", "1080p", "4k"] as Resolution[]).map((res) => {
                    const allowed = resolutionAllowed(planTier, res);
                    return (
                      <button
                        key={res}
                        type="button"
                        className={`preset-option${exportRes === res ? " active" : ""}`}
                        disabled={!allowed}
                        onClick={() => setExportRes(res)}
                      >
                        <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                          {res.toUpperCase()}
                        </div>
                        <div style={{ fontSize: 11, color: allowed ? "var(--text-muted)" : "var(--amber)" }}>
                          {allowed ? (res === "4k" ? "2160×3840" : res === "1080p" ? "Full HD" : "Fast preview") : "Pro 4K plan"}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={exportBurnCaptions}
                  onChange={(e) => setExportBurnCaptions(e.target.checked)}
                />
                Burn in animated word-highlight captions
              </label>

              <div className="list-row">
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>
                    Watermark Status ({entitlements.name} Plan)
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                    {entitlements.watermarkFree
                      ? "Watermark-free exports unlocked on your plan."
                      : "Free plan includes a corner watermark. Switch plan in Settings to remove."}
                  </div>
                </div>
                <span className={`badge ${entitlements.watermarkFree ? "badge-emerald" : "badge-amber"}`}>
                  {entitlements.watermarkFree ? (
                    <>
                      <Check size={12} /> No Watermark
                    </>
                  ) : (
                    <>
                      <ShieldAlert size={12} /> Watermarked
                    </>
                  )}
                </span>
              </div>

              {agentWarning && (
                <div
                  role="alert"
                  style={{
                    background: "var(--coral-soft)",
                    border: "1px solid rgba(239, 68, 68, 0.35)",
                    borderRadius: "var(--radius-sm)",
                    padding: "8px 12px",
                    fontSize: 12,
                    color: "#fca5a5",
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 8,
                  }}
                >
                  <ShieldAlert size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>{agentWarning}</span>
                </div>
              )}

              {exportError && (
                <div className="badge badge-coral" style={{ padding: "8px 12px", borderRadius: 8 }}>
                  {exportError}
                </div>
              )}

              {project.exports.length > 0 && (
                <div className="field">
                  <label>Recent Exports</label>
                  <div className="table-list">
                    {project.exports.slice(0, 4).map((ex) => (
                      <div key={ex.id} className="list-row">
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 12.5 }}>
                            {ex.resolution.toUpperCase()} · {ex.aspectRatio} ·{" "}
                            {ex.outputDuration}s ({formatBytes(ex.fileSizeBytes)})
                          </div>
                          <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                            {ex.watermark ? "Watermarked" : "Watermark-free"} ·{" "}
                            {new Date(ex.createdAt).toLocaleTimeString()}
                          </div>
                        </div>
                        <a
                          href={`${ex.url}?download=1`}
                          className="btn btn-secondary btn-sm"
                        >
                          <Download size={12} />
                          MP4
                        </a>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="modal-foot">
              <a href={`/api/projects/${project.id}/srt`}
                onClick={(e) => void downloadAfterSave(e)} className="btn btn-ghost btn-sm">
                <Subtitles size={13} />
                SRT
              </a>
              <a
                href={`/api/projects/${project.id}/otio`}
                onClick={(e) => void downloadAfterSave(e)}
                id="btn-export-otio"
                className="btn btn-ghost btn-sm"
                title="Download OpenTimelineIO (.otio) timeline for DaVinci Resolve / Premiere"
              >
                <FileText size={13} />
                Export .otio
              </a>
              <button
                type="button"
                className="btn btn-primary"
                disabled={exporting}
                id="modal-render-export-btn"
                onClick={() => void handleExport()}
              >
                {exporting ? (
                  <>
                    <Loader2 size={14} className="spin" />
                    Rendering {exportRes.toUpperCase()}…
                  </>
                ) : (
                  <>
                    <Download size={14} />
                    Render &amp; Save MP4
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
