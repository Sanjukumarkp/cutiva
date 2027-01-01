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
  Trash2,
  Undo2,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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

function buildPreviewCaptionChunk(
  timeline: TimelineState,
  currentTime: number
): { words: TimelineState["words"]; activeIndex: number } | null {
  if (!timeline.captionStyle.enabled || timeline.words.length === 0) return null;
  const activeWords = timeline.words.filter((w) => !w.deleted);
  if (activeWords.length === 0) return null;

  const wpl = Math.max(1, Math.min(6, timeline.captionStyle.wordsPerLine));
  let idx = activeWords.findIndex(
    (w) => currentTime >= w.start - 0.06 && currentTime <= w.end + 0.14
  );
  if (idx < 0) return null;

  const chunkStart = Math.floor(idx / wpl) * wpl;
  const chunk = activeWords.slice(chunkStart, chunkStart + wpl);
  return { words: chunk, activeIndex: idx - chunkStart };
}

export function VideoEditor({ projectId }: { projectId: string }) {
  const [project, setProject] = useState<ProjectRecord | null>(null);
  const [timeline, setTimeline] = useState<TimelineState | null>(null);
  const [history, setHistory] = useState<TimelineState[]>([]);
  const [future, setFuture] = useState<TimelineState[]>([]);
  const [planTier, setPlanTier] = useState<PlanTier>("pro");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [leftTab, setLeftTab] = useState<LeftTab>("autocut");
  const [mobileTab, setMobileTab] = useState<MobileTab>("preview");
  const [titleDraft, setTitleDraft] = useState("");

  // Playback state
  const videoRef = useRef<HTMLVideoElement>(null);
  const timelineWrapRef = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [muted, setMuted] = useState(false);
  const [showSafeZone, setShowSafeZone] = useState(false);
  const [zoom, setZoom] = useState(1);

  // Agent state
  const agentLogRef = useRef<HTMLDivElement>(null);
  const [agentPrompt, setAgentPrompt] = useState("");
  const [agentBusy, setAgentBusy] = useState(false);
  const [agentWarning, setAgentWarning] = useState("");
  const [toast, setToast] = useState<string>("");

  // Transcript inline text editing
  const [transcriptMode, setTranscriptMode] = useState<"cut" | "edit">("cut");
  const [editingWordId, setEditingWordId] = useState<string | null>(null);
  const [editingWordDraft, setEditingWordDraft] = useState("");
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

  const persistTimeline = useCallback(
    async (nextTimeline: TimelineState, nextTitle?: string) => {
      setSaving(true);
      try {
        const res = await fetch(`/api/projects/${projectId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            timeline: nextTimeline,
            ...(nextTitle !== undefined ? { title: nextTitle } : {}),
          }),
        });
        if (res.ok) {
          const data = await res.json();
          setProject(data.project);
        }
      } finally {
        setSaving(false);
      }
    },
    [projectId]
  );

  const commitTimeline = useCallback(
    (next: TimelineState, pushUndo = true) => {
      if (!timeline) return;
      if (pushUndo) {
        setHistory((h) => [...h.slice(-24), timeline]);
        setFuture([]);
      }
      setTimeline(next);
      void persistTimeline(next);
    },
    [persistTimeline, timeline]
  );

  const undo = useCallback(() => {
    if (!timeline || history.length === 0) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setFuture((f) => [timeline, ...f.slice(0, 24)]);
    setTimeline(prev);
    void persistTimeline(prev);
    showToast("Undid last change");
  }, [history, persistTimeline, showToast, timeline]);

  const redo = useCallback(() => {
    if (!timeline || future.length === 0) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setHistory((h) => [...h.slice(-24), timeline]);
    setTimeline(next);
    void persistTimeline(next);
    showToast("Redid change");
  }, [future, persistTimeline, showToast, timeline]);

  // Auto-skip disabled/cut segments during real proxy playback
  const handleTimeUpdate = useCallback(() => {
    const v = videoRef.current;
    if (!v || !timeline) return;
    const t = v.currentTime;
    setCurrentTime(t);

    if (!v.paused) {
      const insideDisabled = timeline.segments.find(
        (s) => !s.enabled && t >= s.sourceStart + 0.02 && t < s.sourceEnd - 0.04
      );
      if (insideDisabled) {
        const nextEnabled = timeline.segments
          .filter((s) => s.enabled && s.sourceStart >= insideDisabled.sourceEnd - 0.05)
          .sort((a, b) => a.sourceStart - b.sourceStart)[0];
        if (nextEnabled) {
          v.currentTime = nextEnabled.sourceStart;
          setCurrentTime(nextEnabled.sourceStart);
        } else {
          v.pause();
          setPlaying(false);
        }
      }
    }
  }, [timeline]);

  const seekTo = useCallback((t: number) => {
    const v = videoRef.current;
    if (!v) return;
    const clamped = Math.max(0, Math.min(v.duration || 9999, t));
    v.currentTime = clamped;
    setCurrentTime(clamped);
  }, []);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v || !timeline) return;
    if (v.paused) {
      // Jump to first enabled segment if parked at a cut or the end
      const activeAtNow = timeline.segments.some(
        (s) => s.enabled && v.currentTime >= s.sourceStart && v.currentTime < s.sourceEnd - 0.05
      );
      if (!activeAtNow) {
        const next =
          timeline.segments
            .filter((s) => s.enabled && s.sourceEnd > v.currentTime + 0.05)
            .sort((a, b) => a.sourceStart - b.sourceStart)[0] ??
          timeline.segments.find((s) => s.enabled);
        if (next) v.currentTime = next.sourceStart;
      }
      void v.play();
      setPlaying(true);
    } else {
      v.pause();
      setPlaying(false);
    }
  }, [timeline]);

  const splitAtPlayhead = useCallback(() => {
    if (!timeline) return;
    const t = Number(currentTime.toFixed(3));
    const idx = timeline.segments.findIndex(
      (s) => t > s.sourceStart + 0.15 && t < s.sourceEnd - 0.15
    );
    if (idx < 0) {
      showToast("Move playhead inside a segment to split");
      return;
    }
    const target = timeline.segments[idx];
    const left: Segment = {
      ...target,
      id: `${target.id}_l_${Date.now()}`,
      sourceEnd: t,
    };
    const right: Segment = {
      ...target,
      id: `${target.id}_r_${Date.now()}`,
      sourceStart: t,
    };
    const nextSegs = [...timeline.segments];
    nextSegs.splice(idx, 1, left, right);
    commitTimeline({ ...timeline, segments: nextSegs });
    showToast(`Split clip at ${formatTime(t)}`);
  }, [commitTimeline, currentTime, showToast, timeline]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.key.toLowerCase() === "s" && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        splitAtPlayhead();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [redo, splitAtPlayhead, togglePlay, undo]);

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
      if (!timeline) return;
      setAgentBusy(true);
      try {
        const res = await fetch(`/api/projects/${projectId}/agent`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...payload,
            autoCutSettings: timeline.autoCut,
            timeline,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          showToast(data.error ?? "Agent command failed");
          return;
        }
        setHistory((h) => [...h.slice(-24), timeline]);
        setFuture([]);
        setProject(data.project);
        setTimeline(data.project.timeline);
        setAgentWarning(data.result.warning ?? "");
        showToast(data.result.warning ? "Warning: >75% words cut" : data.result.actionSummary);
      } finally {
        setAgentBusy(false);
      }
    },
    [projectId, showToast, timeline]
  );

  const toggleSegment = (segId: string) => {
    if (!timeline) return;
    const nextSegs = timeline.segments.map((s) =>
      s.id === segId ? { ...s, enabled: !s.enabled } : s
    );
    const updatedWords = timeline.words.map((w) => {
      const mid = (w.start + w.end) / 2;
      const seg = nextSegs.find((s) => mid >= s.sourceStart && mid < s.sourceEnd);
      if (!seg) return w;
      return { ...w, deleted: !seg.enabled };
    });
    commitTimeline({ ...timeline, segments: nextSegs, words: updatedWords });
  };

  const toggleWordCut = (wordId: string) => {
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
            id: `${seg.id}_wl_${rebuilt.length}`,
            sourceEnd: Number(word.start.toFixed(3)),
          });
        }
        rebuilt.push({
          id: `seg_mcut_${Date.now()}_${rebuilt.length}`,
          sourceStart: Number(Math.max(seg.sourceStart, word.start).toFixed(3)),
          sourceEnd: Number(Math.min(seg.sourceEnd, word.end).toFixed(3)),
          enabled: false,
          reason: "manual_cut",
          label: `"${word.text}"`,
        });
        if (seg.sourceEnd - word.end >= 0.08) {
          rebuilt.push({
            ...seg,
            id: `${seg.id}_wr_${rebuilt.length}`,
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
  };

  const saveWordText = (wordId: string, nextRaw: string) => {
    setEditingWordId(null);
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
  };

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
      id: `ov_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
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
        id: `ov_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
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

  const updateOverlay = (id: string, patch: Partial<OverlayItem>) => {
    if (!timeline) return;
    const next = overlays.map((o) => (o.id === id ? { ...o, ...patch } : o));
    commitTimeline({ ...timeline, overlays: next });
  };

  const removeOverlay = (id: string) => {
    if (!timeline) return;
    const next = overlays.filter((o) => o.id !== id);
    commitTimeline({ ...timeline, overlays: next });
    if (selectedOverlayId === id) {
      setSelectedOverlayId(next[0]?.id ?? null);
    }
  };

  const activeCaption = useMemo(
    () => (timeline ? buildPreviewCaptionChunk(timeline, currentTime) : null),
    [timeline, currentTime]
  );

  const outputDuration = useMemo(
    () => (timeline ? computeOutputDuration(timeline.segments) : 0),
    [timeline]
  );

  const entitlements = PLAN_ENTITLEMENTS[planTier];

  if (loading) {
    return (
      <div style={{ padding: 64, textAlign: "center", color: "var(--text-muted)" }}>
        <Loader2 size={20} style={{ margin: "0 auto 10px" }} />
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
  const tickStep = dur > 45 ? 5 : dur > 18 ? 2 : 1;
  const ticks: number[] = [];
  for (let t = 0; t <= Math.ceil(dur); t += tickStep) ticks.push(t);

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
                void persistTimeline(timeline, titleDraft.trim());
              }
            }}
          />
          <span className="badge badge-neutral">
            {saving ? "Saving…" : `${formatTime(outputDuration)} output`}
          </span>
          {savedPct > 0 && (
            <span className="badge badge-emerald">-{savedPct}% trimmed</span>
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
            className="btn btn-secondary btn-sm"
            onClick={() => setShowSafeZone((s) => !s)}
          >
            {showSafeZone ? "Hide Safe Zone" : "Safe Zone"}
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
      <div className="editor-main">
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
                            setTimeline({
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
                          setTimeline({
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
                            setTimeline({
                              ...timeline,
                              autoCut: {
                                ...timeline.autoCut,
                                silenceThresholdSec: Number(e.target.value),
                              },
                            })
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
                            setTimeline({
                              ...timeline,
                              autoCut: {
                                ...timeline.autoCut,
                                startPaddingMs: Number(e.target.value),
                              },
                            })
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
                            setTimeline({
                              ...timeline,
                              autoCut: {
                                ...timeline.autoCut,
                                endPaddingMs: Number(e.target.value),
                              },
                            })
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
                      id="transcript-mode-cut"
                      className={transcriptMode === "cut" ? "active" : ""}
                      onClick={() => {
                        setTranscriptMode("cut");
                        setEditingWordId(null);
                      }}
                    >
                      Seek / Cut
                    </button>
                    <button
                      type="button"
                      id="transcript-mode-edit"
                      className={transcriptMode === "edit" ? "active" : ""}
                      onClick={() => setTranscriptMode("edit")}
                    >
                      Edit Text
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
                    ? "Click any word to fix brand spelling, prices, or discount codes. Press Enter to save directly to captions & SRT."
                    : "Click to seek, double-click (or Shift+click) any word to soft-cut or restore it from the video."}
                </p>

                <div className="transcript-flow">
                  {timeline.words.map((w) => {
                    const isActive =
                      currentTime >= w.start - 0.04 && currentTime <= w.end + 0.08;
                    const isEditing = editingWordId === w.id;

                    if (isEditing) {
                      return (
                        <input
                          key={w.id}
                          autoFocus
                          className="word-inline-input"
                          style={{
                            width: `${Math.max(4, editingWordDraft.length + 1)}ch`,
                          }}
                          value={editingWordDraft}
                          onChange={(e) => setEditingWordDraft(e.target.value)}
                          onBlur={() => saveWordText(w.id, editingWordDraft)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              saveWordText(w.id, editingWordDraft);
                            } else if (e.key === "Escape") {
                              setEditingWordId(null);
                            }
                          }}
                        />
                      );
                    }

                    const cls = [
                      "word-chip",
                      transcriptMode === "edit" ? "edit-mode" : "",
                      isActive ? "active" : "",
                      w.isFiller && !w.deleted ? "filler" : "",
                      w.deleted ? "deleted" : "",
                    ]
                      .filter(Boolean)
                      .join(" ");

                    return (
                      <button
                        key={w.id}
                        type="button"
                        className={cls}
                        title={
                          transcriptMode === "edit"
                            ? `Click to edit "${w.text}"`
                            : `${formatTime(w.start)} — Double-click to ${w.deleted ? "restore" : "cut"}`
                        }
                        onClick={(e) => {
                          if (transcriptMode === "edit") {
                            setEditingWordId(w.id);
                            setEditingWordDraft(w.text);
                          } else if (e.shiftKey) {
                            toggleWordCut(w.id);
                          } else {
                            seekTo(w.start);
                          }
                        }}
                        onDoubleClick={() => {
                          if (transcriptMode === "cut") toggleWordCut(w.id);
                        }}
                      >
                        {w.text}
                      </button>
                    );
                  })}
                </div>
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
                        })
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
                        })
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
                        })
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
                        <Loader2 size={15} />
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
          className={`editor-stage${mobileTab === "preview" ? " mobile-visible" : ""}`}
        >
          <div className={`video-frame-wrap ${aspectClass}`}>
            <video
              ref={videoRef}
              src={project.proxyUrl}
              className="video-el"
              muted={muted}
              playsInline
              onTimeUpdate={handleTimeUpdate}
              onEnded={() => setPlaying(false)}
              onClick={togglePlay}
            />

            {activeCaption && (
              <div
                className="caption-overlay"
                style={{
                  top: `${timeline.captionStyle.positionY * 100}%`,
                  fontSize: `${Math.max(14, Math.round(timeline.captionStyle.fontSize * 0.48))}px`,
                  fontWeight: timeline.captionStyle.fontWeight,
                }}
              >
                <span
                  className={timeline.captionStyle.boxBackground ? "caption-box-bg" : ""}
                  style={
                    timeline.captionStyle.boxBackground
                      ? { background: timeline.captionStyle.boxColor }
                      : undefined
                  }
                >
                  {activeCaption.words.map((w, i) => {
                    const isCurrent = i === activeCaption.activeIndex;
                    return (
                      <span
                        key={w.id}
                        className="caption-word"
                        style={{
                          color: isCurrent
                            ? timeline.captionStyle.highlightColor
                            : timeline.captionStyle.textColor,
                          transform: isCurrent ? "scale(1.07)" : "scale(1)",
                          textShadow: timeline.captionStyle.boxBackground
                            ? "none"
                            : `0 2px 6px rgba(0,0,0,0.95), 0 0 3px ${timeline.captionStyle.outlineColor}`,
                        }}
                      >
                        {timeline.captionStyle.uppercase ? w.text.toUpperCase() : w.text}
                      </span>
                    );
                  })}
                </span>
              </div>
            )}

            {overlays
              .filter((ov) => currentTime >= ov.start && currentTime <= ov.end)
              .map((ov) => {
                const isSelected = selectedOverlay?.id === ov.id;
                const isBadge = ov.type === "symbol" && ov.srcOrGlyph.length > 1;
                return (
                  <div
                    key={ov.id}
                    className={`live-overlay-item${isSelected ? " selected" : ""}`}
                    style={{
                      left: `${ov.x * 100}%`,
                      top: `${ov.y * 100}%`,
                      width: ov.type === "image" ? `${Math.round(ov.scale * 100)}%` : undefined,
                    }}
                  >
                    {ov.type === "image" ? (
                      <img
                        src={ov.srcOrGlyph}
                        alt={ov.label ?? "Overlay"}
                        style={{ width: "100%", height: "auto", display: "block", borderRadius: 6 }}
                      />
                    ) : (
                      <span
                        className={isBadge ? "live-overlay-badge" : "live-overlay-glyph"}
                        style={{ fontSize: `${Math.max(16, Math.round(28 * ov.scale))}px` }}
                      >
                        {ov.srcOrGlyph}
                      </span>
                    )}
                  </div>
                );
              })}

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
              className="btn btn-primary btn-icon"
              style={{ borderRadius: "50%", width: 30, height: 30 }}
              onClick={togglePlay}
              aria-label={playing ? "Pause" : "Play"}
            >
              {playing ? <Pause size={14} /> : <Play size={14} />}
            </button>
            <div className="timecode">
              {formatTime(currentTime)} / {formatTime(dur)}
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={() => setMuted((m) => !m)}
              aria-label={muted ? "Unmute" : "Mute"}
            >
              {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={splitAtPlayhead}
              title="Split segment at playhead (S)"
            >
              <Scissors size={13} />
              Split
            </button>
          </div>

          {toast && (
            <div
              style={{
                position: "absolute",
                top: 18,
                left: "50%",
                transform: "translateX(-50%)",
                background: "rgba(19, 21, 26, 0.94)",
                border: "1px solid var(--amber)",
                color: "var(--text)",
                padding: "7px 14px",
                borderRadius: 999,
                fontSize: 12.5,
                fontWeight: 600,
                zIndex: 25,
                boxShadow: "0 10px 30px rgba(0,0,0,0.45)",
              }}
            >
              {toast}
            </div>
          )}
        </section>

        {/* Right AI Agent Command Bar */}
        <aside
          className={`editor-pane editor-pane-right${mobileTab === "agent" ? " mobile-visible" : ""}`}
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
            <span className="badge badge-neutral">Live</span>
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
              {agentBusy ? <Loader2 size={14} /> : <Send size={14} />}
            </button>
          </form>
        </aside>
      </div>

      {/* Bottom Interactive Timeline Dock */}
      <div
        className={`timeline-dock${mobileTab === "preview" ? " mobile-visible" : ""}`}
      >
        <div className="timeline-toolbar">
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span style={{ fontWeight: 600, color: "var(--text)" }}>Timeline</span>
            <span>
              Click a segment to cut/restore · <kbd style={{ fontFamily: "var(--font-mono)" }}>S</kbd> split ·{" "}
              <kbd style={{ fontFamily: "var(--font-mono)" }}>Space</kbd> play
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span>Zoom</span>
            <input
              type="range"
              min={1}
              max={3}
              step={0.25}
              value={zoom}
              style={{ width: 90 }}
              onChange={(e) => setZoom(Number(e.target.value))}
            />
          </div>
        </div>

        <div className="timeline-scroll" ref={timelineWrapRef}>
          <div
            className="timeline-canvas"
            style={{ width: `${Math.round(zoom * 100)}%` }}
            onClick={(e) => {
              if ((e.target as HTMLElement).closest(".seg-block")) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              seekTo(ratio * dur);
            }}
          >
            <div className="timeline-ruler">
              {ticks.map((t) => (
                <div
                  key={t}
                  className="ruler-tick"
                  style={{ left: `${(t / dur) * 100}%` }}
                >
                  {formatTime(t)}
                </div>
              ))}
            </div>

            <div className="timeline-track">
              {timeline.segments.map((seg) => {
                const leftPct = (seg.sourceStart / dur) * 100;
                const widthPct = Math.max(0.6, ((seg.sourceEnd - seg.sourceStart) / dur) * 100);
                return (
                  <button
                    key={seg.id}
                    type="button"
                    className={`seg-block ${seg.enabled ? "enabled" : "cut"}`}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                    title={`${seg.enabled ? "Kept" : "Cut"} (${seg.reason}): ${formatTime(seg.sourceStart)}–${formatTime(seg.sourceEnd)} — Click to toggle`}
                    onClick={() => toggleSegment(seg.id)}
                  >
                    {widthPct >= 4.5
                      ? seg.enabled
                        ? formatTime(seg.sourceEnd - seg.sourceStart)
                        : seg.label ?? seg.reason
                      : ""}
                  </button>
                );
              })}
            </div>

            <div className="waveform-track">
              {(timeline.waveformPeaks.length > 0
                ? timeline.waveformPeaks
                : Array(120).fill(0.2)
              ).map((peak, idx, arr) => {
                const tAtBar = (idx / arr.length) * dur;
                const isCut = timeline.segments.some(
                  (s) => !s.enabled && tAtBar >= s.sourceStart && tAtBar < s.sourceEnd
                );
                const isPast = tAtBar <= currentTime;
                return (
                  <span
                    key={idx}
                    className={`wave-bar${isCut ? " cut" : isPast ? " active" : ""}`}
                    style={{ height: `${Math.max(12, Math.round(peak * 92))}%` }}
                  />
                );
              })}
            </div>

            <div
              className="playhead-line"
              style={{ left: `${Math.min(100, (currentTime / dur) * 100)}%` }}
            >
              <span className="playhead-cap" />
            </div>
          </div>
        </div>
      </div>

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
              <a href={`/api/projects/${project.id}/srt`} className="btn btn-ghost btn-sm">
                <Subtitles size={13} />
                SRT
              </a>
              <a
                href={`/api/projects/${project.id}/otio`}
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
                    <Loader2 size={14} />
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
