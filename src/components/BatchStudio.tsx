"use client";

import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Film,
  GripVertical,
  Layers,
  Loader2,
  Plus,
  Scissors,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { BRAND_PRESETS, CAPTION_PRESETS, PLAN_ENTITLEMENTS, formatBytes, formatTime } from "@/lib/presets";
import { AspectRatio, BatchTransition, PlanTier, Resolution } from "@/lib/types";

interface QueuedClip {
  id: string;
  file: File;
  thumb?: string;
  duration?: number;
  probing: boolean;
}

function getFileExt(name: string): string {
  const m = /\.([a-z0-9]{2,5})$/i.exec(name);
  return m ? m[1].toUpperCase() : "VID";
}

function probeVideoFile(file: File): Promise<{ thumb?: string; duration?: number }> {
  return new Promise((resolve) => {
    if (typeof window === "undefined" || typeof document === "undefined") {
      resolve({});
      return;
    }
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    let settled = false;

    const finish = (res: { thumb?: string; duration?: number }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.pause();
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
      resolve(res);
    };

    const timer = window.setTimeout(() => finish({}), 5000);

    video.muted = true;
    video.playsInline = true;
    video.preload = "metadata";

    video.onerror = () => finish({});

    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : undefined;
      const targetTime = duration ? Math.min(0.4, duration * 0.2) : 0;
      try {
        video.currentTime = targetTime;
      } catch {
        finish({ duration });
      }
    };

    video.onseeked = () => {
      const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : undefined;
      try {
        const vw = video.videoWidth || 320;
        const vh = video.videoHeight || 180;
        const maxSide = 240;
        const scale = Math.min(1, maxSide / Math.max(vw, vh));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(vw * scale));
        canvas.height = Math.max(1, Math.round(vh * scale));
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const thumb = canvas.toDataURL("image/jpeg", 0.72);
          finish({ thumb, duration });
          return;
        }
      } catch {
        // Fallback below if canvas extraction fails
      }
      finish({ duration });
    };

    video.src = url;
  });
}

function getPresetAccent(captionPresetId: string): string {
  const found = CAPTION_PRESETS.find((c) => c.id === captionPresetId);
  return found?.style.highlightColor ?? "#f59e0b";
}

function getPresetShortDesc(id: string): string {
  switch (id) {
    case "merge_full_clips":
      return "100% of every clip · no trimming";
    case "ugc_snappy":
      return "Tight 0.35s trim · bold amber captions";
    case "affiliate_cta":
      return "Fast pacing · 2-word punch captions";
    case "editorial_review":
      return "Natural 0.55s pauses · pill captions";
    case "raw_minimal":
      return "Light silence cleanup · subtle captions";
    default:
      return "Auto-cut + captions";
  }
}

export function BatchStudio() {
  const [planTier, setPlanTier] = useState<PlanTier>("pro");
  const [clips, setClips] = useState<QueuedClip[]>([]);
  const [batchName, setBatchName] = useState("");
  const [presetId, setPresetId] = useState("merge_full_clips");
  const [targetRes, setTargetRes] = useState<Resolution>("1080p");
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>("9:16");
  const [transition, setTransition] = useState<BatchTransition>("cut");
  const [submitting, setSubmitting] = useState(false);
  const [creatingDemo, setCreatingDemo] = useState(false);
  const [queuedNotice, setQueuedNotice] = useState<string>("");
  const [error, setError] = useState("");
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const idCounter = useRef(0);

  useEffect(() => {
    fetch("/api/settings")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.settings?.planTier) setPlanTier(d.settings.planTier);
      })
      .catch(() => {});
  }, []);

  const maxAllowed = Math.min(10, PLAN_ENTITLEMENTS[planTier].maxBatchSize);

  const totals = useMemo(() => {
    let bytes = 0;
    let duration = 0;
    let hasAnyDuration = false;
    for (const c of clips) {
      bytes += c.file.size;
      if (c.duration && c.duration > 0) {
        duration += c.duration;
        hasAnyDuration = true;
      }
    }
    return { bytes, duration: hasAnyDuration ? duration : 0 };
  }, [clips]);

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const incoming = Array.from(list).filter(
      (f) => f.type.startsWith("video/") || /\.(mp4|mov|webm|m4v|mkv)$/i.test(f.name)
    );
    if (incoming.length === 0) return;

    const newEntries: QueuedClip[] = incoming.map((file) => {
      idCounter.current += 1;
      return {
        id: `clip-${Date.now()}-${idCounter.current}`,
        file,
        probing: true,
      };
    });

    setClips((prev) => {
      const merged = [...prev, ...newEntries];
      if (merged.length > 10) {
        setError("Max 10 videos per merge. Extras skipped.");
        return merged.slice(0, 10);
      }
      setError("");
      setQueuedNotice("");
      return merged;
    });

    // Extract client-side thumbnails & durations asynchronously
    newEntries.forEach((entry) => {
      void probeVideoFile(entry.file).then(({ thumb, duration }) => {
        setClips((prev) =>
          prev.map((c) =>
            c.id === entry.id ? { ...c, thumb, duration, probing: false } : c
          )
        );
      });
    });

    // Allow re-picking the same file
    if (inputRef.current) inputRef.current.value = "";
  };

  const moveClip = (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex) return;
    setClips((prev) => {
      if (
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= prev.length ||
        toIndex >= prev.length
      ) {
        return prev;
      }
      const copy = [...prev];
      const [moved] = copy.splice(fromIndex, 1);
      copy.splice(toIndex, 0, moved);
      return copy;
    });
  };

  const removeClip = (id: string) => {
    setClips((prev) => prev.filter((c) => c.id !== id));
  };

  const clearAll = () => {
    setClips([]);
    setError("");
    setQueuedNotice("");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (clips.length === 0) {
      setError("Select 1–10 clips first.");
      return;
    }
    if (clips.length > maxAllowed) {
      setError(`${PLAN_ENTITLEMENTS[planTier].name} limit: ${maxAllowed} clips.`);
      return;
    }
    setSubmitting(true);
    setError("");
    setQueuedNotice("");
    try {
      const fd = new FormData();
      fd.append("name", batchName);
      fd.append("presetId", presetId);
      fd.append("targetResolution", targetRes);
      fd.append("aspectRatio", aspectRatio);
      fd.append("transition", transition);
      clips.forEach((c) => fd.append("files", c.file));
      const res = await fetch("/api/batches", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to queue batch.");
        return;
      }
      const clipCount = clips.length;
      setClips([]);
      setBatchName("");
      setQueuedNotice(
        `${clipCount} clip${clipCount === 1 ? "" : "s"} queued — rendering your final MP4 now.`
      );
    } catch {
      setError("Network error submitting batch.");
    } finally {
      setSubmitting(false);
    }
  };

  const createDemoBatch = async () => {
    setCreatingDemo(true);
    setError("");
    setQueuedNotice("");
    try {
      const res = await fetch("/api/batches/demo", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not create sample batch.");
        return;
      }
      setQueuedNotice("Sample 3-clip batch is ready in Studio → Merged.");
    } catch {
      setError("Network error creating sample batch.");
    } finally {
      setCreatingDemo(false);
    }
  };

  const canAddMore = clips.length < maxAllowed;

  return (
    <div className="page-container batch-studio-wrap">
      <div className="hub-header compact-header">
        <div className="min-w-0">
          <h1 className="hub-title">Batch Merge</h1>
          <p className="hub-subtitle">
            Arrange up to {maxAllowed} clips into one seamless MP4.
          </p>
        </div>
        <div className="batch-head-actions">
          <button
            type="button"
            className="btn btn-secondary btn-sm touch-btn"
            id="btn-demo-batch"
            disabled={creatingDemo}
            onClick={() => void createDemoBatch()}
          >
            {creatingDemo ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
            Sample 3 Clips
          </button>
          <Link href="/?tab=merged" className="btn btn-ghost btn-sm touch-btn">
            <Layers size={14} />
            Merged Library
          </Link>
        </div>
      </div>

      <form className="batch-grid" onSubmit={handleSubmit}>
        {/* Left: Sequence Stage */}
        <section className="panel-card batch-stage-card">
          <div className="batch-card-head">
            <div className="batch-head-left">
              <span className="batch-card-label">
                <Layers size={14} />
                Clip Sequence
              </span>
              <span className="badge badge-neutral mono-badge">
                {clips.length}/{maxAllowed}
              </span>
              {clips.length > 0 && (
                <span className="row-meta mono-meta">
                  {totals.duration > 0 ? `~${formatTime(totals.duration)} · ` : ""}
                  {formatBytes(totals.bytes)}
                </span>
              )}
            </div>
            {clips.length > 0 && (
              <button
                type="button"
                className="btn btn-ghost btn-sm touch-btn"
                onClick={clearAll}
                disabled={submitting}
              >
                Clear
              </button>
            )}
          </div>

          <input
            ref={inputRef}
            type="file"
            multiple
            accept="video/*"
            hidden
            onChange={(e) => addFiles(e.target.files)}
          />

          {clips.length === 0 ? (
            <div
              className={`dropzone batch-hero-dropzone${draggingFiles ? " dragging" : ""}`}
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDraggingFiles(true);
              }}
              onDragLeave={() => setDraggingFiles(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDraggingFiles(false);
                addFiles(e.dataTransfer.files);
              }}
            >
              <div className="dropzone-icon-ring lg">
                <Upload size={24} />
              </div>
              <div className="dropzone-hero-title">Drop videos to stitch together</div>
              <div className="dropzone-sub">
                Select 1–{maxAllowed} clips (MP4, MOV, WebM) · Drag to reorder
              </div>
              <div className="dropzone-cta-row">
                <span className="btn btn-primary btn-sm touch-btn">
                  <Plus size={14} />
                  Choose Clips
                </span>
              </div>
            </div>
          ) : (
            <>
              {/* Visual Storyboard Filmstrip */}
              <div className="storyboard-wrap" aria-label="Merge timeline preview">
                <div className="storyboard-track">
                  {clips.map((c, idx) => (
                    <div key={`sb-${c.id}`} className="storyboard-node">
                      <div className="storyboard-chip">
                        {c.thumb ? (
                          <img src={c.thumb} alt="" />
                        ) : (
                          <span className="storyboard-placeholder">
                            {c.probing ? (
                              <Loader2 size={12} className="spin" />
                            ) : (
                              <Film size={12} />
                            )}
                          </span>
                        )}
                        <span className="storyboard-idx">
                          {String(idx + 1).padStart(2, "0")}
                        </span>
                        {c.duration && c.duration > 0 && (
                          <span className="storyboard-dur">{formatTime(c.duration)}</span>
                        )}
                      </div>
                      {idx < clips.length - 1 && (
                        <span
                          className={`storyboard-connector${transition === "fade" ? " fade" : ""}`}
                          title={transition === "fade" ? "0.25s dip fade" : "Instant cut"}
                        >
                          {transition === "fade" ? "◐" : <Scissors size={10} />}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Drag-and-drop Clip Cards */}
              <div className="sequence-list">
                {clips.map((c, idx) => {
                  const isDragged = dragIndex === idx;
                  const isOver = dragOverIndex === idx && dragIndex !== null && dragIndex !== idx;
                  return (
                    <div
                      key={c.id}
                      className={`clip-seq-card${isDragged ? " dragging" : ""}${isOver ? " drag-over" : ""}`}
                      draggable={!submitting}
                      onDragStart={() => setDragIndex(idx)}
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (dragIndex !== null && dragOverIndex !== idx) {
                          setDragOverIndex(idx);
                        }
                      }}
                      onDragLeave={() => {
                        if (dragOverIndex === idx) setDragOverIndex(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (dragIndex !== null) {
                          moveClip(dragIndex, idx);
                        }
                        setDragIndex(null);
                        setDragOverIndex(null);
                      }}
                      onDragEnd={() => {
                        setDragIndex(null);
                        setDragOverIndex(null);
                      }}
                    >
                      <div className="clip-seq-main">
                        <span className="drag-grip" aria-hidden="true" title="Drag to reorder">
                          <GripVertical size={15} />
                        </span>
                        <span className="sequence-index">
                          {String(idx + 1).padStart(2, "0")}
                        </span>
                        <div className="clip-thumb-box">
                          {c.thumb ? (
                            <img src={c.thumb} alt="" />
                          ) : c.probing ? (
                            <Loader2 size={14} className="spin" />
                          ) : (
                            <Film size={15} />
                          )}
                          {c.duration && c.duration > 0 && (
                            <span className="clip-thumb-dur">{formatTime(c.duration)}</span>
                          )}
                        </div>
                        <div className="min-w-0 clip-seq-info">
                          <div className="clamp-2 row-title">{c.file.name}</div>
                          <div className="clip-seq-meta">
                            <span className="ext-pill">{getFileExt(c.file.name)}</span>
                            <span>{(c.file.size / (1024 * 1024)).toFixed(1)} MB</span>
                          </div>
                        </div>
                      </div>

                      <div className="clip-seq-actions">
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon touch-icon"
                          aria-label={`Move ${c.file.name} up`}
                          disabled={idx === 0 || submitting}
                          onClick={() => moveClip(idx, idx - 1)}
                        >
                          <ArrowUp size={15} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon touch-icon"
                          aria-label={`Move ${c.file.name} down`}
                          disabled={idx === clips.length - 1 || submitting}
                          onClick={() => moveClip(idx, idx + 1)}
                        >
                          <ArrowDown size={15} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon touch-icon"
                          aria-label={`Remove ${c.file.name}`}
                          disabled={submitting}
                          onClick={() => removeClip(c.id)}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Compact Add-More Strip */}
              {canAddMore && (
                <button
                  type="button"
                  className={`add-more-strip touch-btn${draggingFiles ? " dragging" : ""}`}
                  onClick={() => inputRef.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDraggingFiles(true);
                  }}
                  onDragLeave={() => setDraggingFiles(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDraggingFiles(false);
                    addFiles(e.dataTransfer.files);
                  }}
                >
                  <Plus size={16} />
                  <span>Add more clips ({clips.length}/{maxAllowed})</span>
                </button>
              )}
            </>
          )}
        </section>

        {/* Right: Output Inspector */}
        <aside className="panel-card batch-inspector">
          <div className="batch-card-head">
            <span className="batch-card-label">
              <Film size={14} />
              Output Settings
            </span>
            <span className="badge badge-amber">1 MP4</span>
          </div>

          {/* Live Output Summary Chip */}
          <div className="output-summary-bar" aria-live="polite">
            <span>{aspectRatio}</span>
            <span className="sum-dot">·</span>
            <span>{targetRes.toUpperCase()}</span>
            <span className="sum-dot">·</span>
            <span>{transition === "fade" ? "Fade" : "Cut"}</span>
            {clips.length > 0 && (
              <>
                <span className="sum-dot">·</span>
                <span>
                  {clips.length} clip{clips.length === 1 ? "" : "s"}
                </span>
              </>
            )}
            {totals.duration > 0 && (
              <>
                <span className="sum-dot">·</span>
                <span className="sum-accent">~{formatTime(totals.duration)}</span>
              </>
            )}
          </div>

          <div className="field min-w-0">
            <label htmlFor="batch-name">Title (optional)</label>
            <input
              id="batch-name"
              className="input touch-input"
              value={batchName}
              onChange={(e) => setBatchName(e.target.value)}
              placeholder="e.g., Product Launch Montage"
            />
          </div>

          <div className="field min-w-0">
            <label>Aspect Ratio</label>
            <div className="aspect-picker" role="group" aria-label="Aspect Ratio">
              {(
                [
                  { id: "9:16", label: "9:16", sub: "Reels", w: 12, h: 20 },
                  { id: "1:1", label: "1:1", sub: "Square", w: 16, h: 16 },
                  { id: "16:9", label: "16:9", sub: "Wide", w: 22, h: 12 },
                ] as const
              ).map((opt) => {
                const active = aspectRatio === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className={`aspect-option touch-btn${active ? " active" : ""}`}
                    onClick={() => setAspectRatio(opt.id)}
                    aria-pressed={active}
                  >
                    <span
                      className="aspect-frame-glyph"
                      style={{ width: opt.w, height: opt.h }}
                    />
                    <span className="aspect-opt-label">{opt.label}</span>
                    <span className="aspect-opt-sub">{opt.sub}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="inspector-split">
            <div className="field min-w-0">
              <label>Transition</label>
              <div className="pill-segmented" role="group" aria-label="Transition">
                <button
                  type="button"
                  className={`pill-seg-btn touch-btn${transition === "cut" ? " active" : ""}`}
                  onClick={() => setTransition("cut")}
                  aria-pressed={transition === "cut"}
                >
                  Cut
                </button>
                <button
                  type="button"
                  className={`pill-seg-btn touch-btn${transition === "fade" ? " active" : ""}`}
                  onClick={() => setTransition("fade")}
                  aria-pressed={transition === "fade"}
                >
                  Fade
                </button>
              </div>
            </div>

            <div className="field min-w-0">
              <label>Resolution</label>
              <div className="pill-segmented cols-3" role="group" aria-label="Resolution">
                {(["720p", "1080p", "4k"] as Resolution[]).map((res) => {
                  const locked = res === "4k" && planTier !== "pro";
                  const active = targetRes === res;
                  return (
                    <button
                      key={res}
                      type="button"
                      className={`pill-seg-btn touch-btn${active ? " active" : ""}`}
                      disabled={locked}
                      onClick={() => setTargetRes(res)}
                      aria-pressed={active}
                    >
                      {res === "4k" ? (locked ? "4K*" : "4K") : res}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Visual Editing Style Picker */}
          <div className="field min-w-0">
            <label>Editing Style</label>
            <div className="preset-list" role="radiogroup" aria-label="Editing Style">
              {BRAND_PRESETS.map((pr) => {
                const active = presetId === pr.id;
                const dotColor = getPresetAccent(pr.captionPresetId);
                return (
                  <button
                    key={pr.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`batch-preset-card touch-btn${active ? " active" : ""}`}
                    onClick={() => setPresetId(pr.id)}
                  >
                    <span
                      className="preset-swatch"
                      style={{ background: dotColor }}
                      aria-hidden="true"
                    />
                    <span className="batch-preset-copy">
                      <strong>{pr.name}</strong>
                      <span>{getPresetShortDesc(pr.id)}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {error && (
            <div className="inline-alert error" role="alert">
              {error}
            </div>
          )}

          {queuedNotice && (
            <div className="batch-success-card" role="status">
              <div className="batch-success-top">
                <CheckCircle2 size={17} />
                <span>{queuedNotice}</span>
              </div>
              <Link href="/?tab=merged" className="btn btn-secondary btn-sm touch-btn">
                Watch Progress in Merged
                <ArrowRight size={14} />
              </Link>
            </div>
          )}

          <button
            type="submit"
            className="btn btn-primary btn-lg touch-btn batch-submit-btn"
            id="btn-submit-batch"
            disabled={submitting || clips.length === 0}
          >
            {submitting ? (
              <>
                <Loader2 size={16} className="spin" />
                Queueing Merge…
              </>
            ) : (
              <>
                <Film size={16} />
                Merge into 1 Video{clips.length > 0 ? ` (${clips.length})` : ""}
              </>
            )}
          </button>
        </aside>
      </form>
    </div>
  );
}
