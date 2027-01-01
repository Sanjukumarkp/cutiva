"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Archive,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  ChevronRight,
  Download,
  Film,
  Layers,
  Loader2,
  Mic,
  Play,
  Scissors,
  Sparkles,
  Subtitles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  BRAND_PRESETS,
  computeOutputDuration,
  formatBytes,
  formatTime,
} from "@/lib/presets";
import { AspectRatio, BatchJob, BatchTransition, PlanTier, ProjectRecord, Resolution } from "@/lib/types";

type HubTab = "clips" | "merged";

export function StudioHub() {
  const router = useRouter();
  const [hubTab, setHubTab] = useState<HubTab>("clips");
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [batches, setBatches] = useState<BatchJob[]>([]);
  const [planTier, setPlanTier] = useState<PlanTier>("pro");
  const [loading, setLoading] = useState(true);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [script, setScript] = useState("");
  const [presetId, setPresetId] = useState("ugc_snappy");
  const [exportResByBatch, setExportResByBatch] = useState<Record<string, Resolution>>({});
  const [exportAspectByBatch, setExportAspectByBatch] = useState<Record<string, AspectRatio>>({});
  const [exportTransitionByBatch, setExportTransitionByBatch] = useState<Record<string, BatchTransition>>({});
  const [exportingError, setExportingError] = useState<Record<string, string>>({});
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("tab") === "merged") {
      setHubTab("merged");
    }
  }, []);

  const loadData = async () => {
    try {
      const [pRes, bRes, sRes] = await Promise.all([
        fetch("/api/projects"),
        fetch("/api/batches"),
        fetch("/api/settings"),
      ]);
      if (pRes.ok) {
        const data = await pRes.json();
        setProjects(data.projects ?? []);
      }
      if (bRes.ok) {
        const bData = await bRes.json();
        setBatches((prev) => {
          const incoming: BatchJob[] = bData.batches ?? [];
          return incoming.map((b) => {
            const existing = prev.find((p) => p.id === b.id);
            if (
              existing &&
              b.status === "completed" &&
              b.exportStatus !== "exporting" &&
              existing.items.length === b.items.length &&
              existing.items.every((ei) =>
                b.items.some((bi) => bi.projectId === ei.projectId)
              )
            ) {
              const byId = new Map(b.items.map((bi) => [bi.projectId, bi]));
              return {
                ...b,
                items: existing.items.map((ei) => byId.get(ei.projectId) ?? ei),
              };
            }
            return b;
          });
        });
      }
      if (sRes.ok) {
        const sData = await sRes.json();
        if (sData?.settings?.planTier) setPlanTier(sData.settings.planTier);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  // Poll while any batch is processing or merging
  useEffect(() => {
    const active = batches.some(
      (b) =>
        b.status === "queued" ||
        b.status === "processing" ||
        b.exportStatus === "exporting"
    );
    if (!active) return;
    const id = setInterval(() => {
      void loadData();
    }, 1800);
    return () => clearInterval(id);
  }, [batches]);

  const handleFilePick = (file: File | null) => {
    if (!file) return;
    setSelectedFile(file);
    setUploadError("");
    if (!title) {
      setTitle(file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " "));
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      setUploadError("Please choose a video file first.");
      return;
    }
    setUploading(true);
    setUploadError("");
    try {
      const fd = new FormData();
      fd.append("file", selectedFile);
      fd.append("title", title);
      fd.append("script", script);
      fd.append("brandPresetId", presetId);
      const res = await fetch("/api/projects", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        setUploadError(data.error ?? "Upload failed.");
        return;
      }
      router.push(`/editor/${data.project.id}`);
    } catch {
      setUploadError("Network error while processing video.");
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (id: string, projTitle: string) => {
    if (!confirm(`Delete "${projTitle}" and its generated media?`)) return;
    const res = await fetch(`/api/projects/${id}`, { method: "DELETE" });
    if (res.ok) {
      setProjects((prev) => prev.filter((p) => p.id !== id));
    }
  };

  const moveBatchItem = (batchId: string, index: number, delta: -1 | 1) => {
    setBatches((prev) =>
      prev.map((b) => {
        if (b.id !== batchId) return b;
        const nextIndex = index + delta;
        if (nextIndex < 0 || nextIndex >= b.items.length) return b;
        const items = [...b.items];
        const [moved] = items.splice(index, 1);
        items.splice(nextIndex, 0, moved);
        return { ...b, items };
      })
    );
  };

  const handleDeleteBatch = async (id: string, name: string) => {
    if (!confirm(`Delete batch "${name}" and its merged export files?`)) return;
    const res = await fetch(`/api/batches/${id}`, { method: "DELETE" });
    if (res.ok) {
      setBatches((prev) => prev.filter((b) => b.id !== id));
    }
  };

  const triggerBatchExport = async (batch: BatchJob, mode: "merge" | "zip") => {
    const resChoice = exportResByBatch[batch.id] ?? batch.targetResolution;
    const aspectChoice =
      exportAspectByBatch[batch.id] ??
      batch.aspectRatio ??
      BRAND_PRESETS.find((p) => p.id === batch.presetId)?.aspectRatio ??
      "9:16";
    const transitionChoice = exportTransitionByBatch[batch.id] ?? batch.transition ?? "cut";
    setExportingError((prev) => ({ ...prev, [batch.id]: "" }));
    try {
      const res = await fetch(`/api/batches/${batch.id}/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resolution: resChoice,
          aspectRatio: aspectChoice,
          transition: transitionChoice,
          burnCaptions: true,
          mode,
          projectOrder: batch.items.map((i) => i.projectId),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setExportingError((prev) => ({
          ...prev,
          [batch.id]: data.error ?? "Failed to start export.",
        }));
        return;
      }
      setBatches((prev) =>
        prev.map((b) =>
          b.id === batch.id
            ? {
                ...b,
                aspectRatio: aspectChoice,
                transition: transitionChoice,
                exportMode: mode,
                exportStatus: "exporting",
                exportProgress: 5,
                exportMessage:
                  mode === "merge"
                    ? `Merging into 1 ${resChoice.toUpperCase()} (${aspectChoice}) video...`
                    : `Bundling ${resChoice.toUpperCase()} ZIP...`,
              }
            : b
        )
      );
    } catch {
      setExportingError((prev) => ({
        ...prev,
        [batch.id]: "Network error starting export.",
      }));
    }
  };

  return (
    <div className="page-container">
      <div className="hub-header compact-header">
        <div className="min-w-0">
          <h1 className="hub-title">Studio</h1>
          <p className="hub-subtitle">
            {projects.length} clip{projects.length === 1 ? "" : "s"} · {batches.length} merged
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary touch-btn"
          id="hub-upload-btn"
          onClick={() => setUploadOpen(true)}
        >
          <Upload size={15} />
          New Video
        </button>
      </div>

      {/* Quick-Create Command Strip */}
      <div className="quick-strip" aria-label="Quick actions">
        <button
          type="button"
          className="action-tile touch-btn"
          onClick={() => setUploadOpen(true)}
        >
          <span className="action-tile-icon">
            <Scissors size={18} />
          </span>
          <span className="action-tile-copy">
            <strong>Auto-Cut Video</strong>
            <span>Trim pauses &amp; add captions</span>
          </span>
          <ChevronRight size={15} className="action-tile-arrow" />
        </button>

        <Link href="/batch" className="action-tile touch-btn">
          <span className="action-tile-icon">
            <Layers size={18} />
          </span>
          <span className="action-tile-copy">
            <strong>Batch Merge</strong>
            <span>Combine up to 10 clips</span>
          </span>
          <ChevronRight size={15} className="action-tile-arrow" />
        </Link>

        <Link href="/teleprompter" className="action-tile touch-btn">
          <span className="action-tile-icon">
            <Mic size={18} />
          </span>
          <span className="action-tile-copy">
            <strong>Teleprompter</strong>
            <span>Record with scrolling script</span>
          </span>
          <ChevronRight size={15} className="action-tile-arrow" />
        </Link>
      </div>

      {/* Library Bar: Clips / Merged Tabs */}
      <div className="hub-library-bar">
        <div className="hub-tabs" role="tablist" aria-label="Projects view">
          <button
            type="button"
            role="tab"
            aria-selected={hubTab === "clips"}
            id="hub-tab-clips"
            className={`hub-tab touch-btn${hubTab === "clips" ? " active" : ""}`}
            onClick={() => setHubTab("clips")}
          >
            <Film size={15} />
            <span>Clips ({projects.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={hubTab === "merged"}
            id="hub-tab-merged"
            className={`hub-tab touch-btn${hubTab === "merged" ? " active" : ""}`}
            onClick={() => setHubTab("merged")}
          >
            <Layers size={15} />
            <span>Merged ({batches.length})</span>
          </button>
        </div>
      </div>

      {loading ? (
        <div className="loading-state">
          <Loader2 size={16} />
          Loading projects...
        </div>
      ) : hubTab === "clips" ? (
        projects.length === 0 ? (
          <div className="panel-card empty-state">
            <Film size={28} color="var(--amber)" />
            <h3>No clips yet</h3>
            <div className="hub-actions" style={{ justifyContent: "center" }}>
              <button
                type="button"
                className="btn btn-primary touch-btn"
                onClick={() => setUploadOpen(true)}
              >
                <Upload size={15} />
                Upload Video
              </button>
              <Link href="/teleprompter" className="btn btn-secondary touch-btn">
                <Mic size={15} />
                Record
              </Link>
            </div>
          </div>
        ) : (
          <div className="projects-grid">
            {projects.map((p) => {
              const rawDur = p.timeline.duration;
              const outDur = computeOutputDuration(p.timeline.segments);
              const savedPct =
                rawDur > 0 && outDur < rawDur - 0.1
                  ? Math.round(((rawDur - outDur) / rawDur) * 100)
                  : 0;
              const exportCount = p.exports.length;

              return (
                <article key={p.id} className="project-card" id={`project-${p.id}`}>
                  <Link href={`/editor/${p.id}`} className="project-thumb-wrap">
                    <img
                      src={p.thumbnailUrl}
                      alt={p.title}
                      className="project-thumb"
                      loading="lazy"
                    />
                    <span className="project-play-badge" aria-hidden="true">
                      <Play size={18} fill="currentColor" />
                    </span>
                    <div className="project-thumb-overlay">
                      <span className="project-duration-pill">
                        {formatTime(outDur)}
                        {savedPct > 0 ? (
                          <span className="saved-pill-accent"> -{savedPct}%</span>
                        ) : null}
                      </span>
                      <span
                        className={`badge ${
                          p.sourceType === "demo"
                            ? "badge-amber"
                            : p.sourceType === "teleprompter"
                              ? "badge-emerald"
                              : "badge-neutral"
                        }`}
                      >
                        {p.sourceType === "demo"
                          ? "Demo"
                          : p.sourceType === "teleprompter"
                            ? "Record"
                            : "Upload"}
                      </span>
                    </div>
                  </Link>

                  <div className="project-body">
                    <Link href={`/editor/${p.id}`} className="project-title">
                      {p.title}
                    </Link>
                    <div className="project-meta">
                      <span>{p.timeline.exportConfig.aspectRatio}</span>
                      <span>•</span>
                      <span>
                        {p.timeline.silences.length} pause
                        {p.timeline.silences.length === 1 ? "" : "s"}
                      </span>
                      <span>•</span>
                      <span>
                        {p.timeline.highlights.length} hook
                        {p.timeline.highlights.length === 1 ? "" : "s"}
                      </span>
                      {exportCount > 0 && (
                        <>
                          <span>•</span>
                          <span style={{ color: "var(--emerald)" }}>
                            {exportCount} export{exportCount > 1 ? "s" : ""}
                          </span>
                        </>
                      )}
                    </div>
                    <div className="project-footer">
                      <Link
                        href={`/editor/${p.id}`}
                        className="btn btn-secondary btn-sm touch-btn"
                        id={`open-${p.id}`}
                      >
                        Edit
                        <ArrowRight size={13} />
                      </Link>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm btn-icon touch-icon"
                        aria-label={`Delete ${p.title}`}
                        onClick={() => void handleDelete(p.id, p.title)}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : batches.length === 0 ? (
        <div className="panel-card empty-state">
          <Layers size={28} color="var(--amber)" />
          <h3>No merged videos yet</h3>
          <Link href="/batch" className="btn btn-primary touch-btn">
            <Layers size={15} />
            Go to Batch Merge
          </Link>
        </div>
      ) : (
        <div className="merged-list">
          {batches.map((b) => {
            const readyCount = b.items.filter((i) => i.status === "ready").length;
            const availableCount = b.items.filter((i) => i.status === "ready" && !i.missing).length;
            const selectedExportRes = exportResByBatch[b.id] ?? b.targetResolution;
            const selectedAspect =
              exportAspectByBatch[b.id] ??
              b.aspectRatio ??
              BRAND_PRESETS.find((p) => p.id === b.presetId)?.aspectRatio ??
              "9:16";
            const selectedTransition = exportTransitionByBatch[b.id] ?? b.transition ?? "cut";
            const isExporting = b.exportStatus === "exporting";
            const batchErr = exportingError[b.id];

            return (
              <div key={b.id} className="panel-card merged-card">
                <div className="merged-card-head">
                  <div className="min-w-0">
                    <div className="clamp-2 merged-title">{b.name}</div>
                    <div className="row-meta">
                      {b.items.length} clips → 1 · {selectedAspect} · {selectedExportRes.toUpperCase()} ·{" "}
                      {selectedTransition === "fade" ? "Fade" : "Cut"}
                    </div>
                  </div>
                  <div className="row-actions" style={{ gap: 4 }}>
                    <span
                      className={`badge ${
                        b.mergedUrl || b.status === "completed"
                          ? "badge-emerald"
                          : b.status === "partial_error"
                            ? "badge-coral"
                            : "badge-amber"
                      }`}
                    >
                      {b.mergedUrl ? (
                        <>
                          <CheckCircle2 size={12} /> Merged
                        </>
                      ) : b.status === "completed" ? (
                        <>
                          <CheckCircle2 size={12} /> Ready
                        </>
                      ) : (
                        b.status
                      )}
                    </span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon touch-icon"
                      aria-label={`Delete batch ${b.name}`}
                      disabled={isExporting}
                      onClick={() => void handleDeleteBatch(b.id, b.name)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>

                {b.mergedUrl && (
                  <div className="merged-output-box" id={`merged-output-${b.id}`}>
                    <div className="merged-output-meta">
                      <span style={{ fontWeight: 600, fontSize: 13, color: "var(--emerald)" }}>
                        Final Video ({readyCount} merged)
                      </span>
                      <span className="row-meta">
                        {b.mergedResolution?.toUpperCase()} ·{" "}
                        {b.mergedDuration ? formatTime(b.mergedDuration) : "—"} ·{" "}
                        {b.mergedSizeBytes ? formatBytes(b.mergedSizeBytes) : ""}
                      </span>
                    </div>
                    <video
                      src={b.mergedUrl}
                      controls
                      playsInline
                      preload="metadata"
                      className="merged-video"
                    />
                    <div className="action-wrap">
                      <a
                        href={`${b.mergedUrl}?download=1`}
                        id={`btn-download-merged-${b.id}`}
                        className="btn btn-primary btn-sm touch-btn"
                      >
                        <Download size={14} />
                        Download MP4
                      </a>
                      {b.mergedSrtUrl && (
                        <a
                          href={`${b.mergedSrtUrl}?download=1`}
                          className="btn btn-secondary btn-sm touch-btn"
                        >
                          <Subtitles size={14} />
                          SRT
                        </a>
                      )}
                    </div>
                  </div>
                )}

                <div className="table-list">
                  {b.items.map((item, idx) => (
                    <div key={item.projectId} className="list-row list-row-col">
                      <div className="merged-item-top">
                        <div className="row-lead min-w-0">
                          <span className="badge badge-neutral mono-badge">
                            #{idx + 1}
                          </span>
                          <span className="clamp-2 row-title">{item.title}</span>
                        </div>
                        {item.missing ? (
                          <span className="badge badge-coral">Source deleted</span>
                        ) : item.status === "ready" ? (
                          <div className="row-actions">
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon touch-icon"
                              aria-label={`Move ${item.title} earlier`}
                              disabled={idx === 0 || isExporting}
                              onClick={() => moveBatchItem(b.id, idx, -1)}
                            >
                              <ArrowUp size={13} />
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon touch-icon"
                              aria-label={`Move ${item.title} later`}
                              disabled={idx === b.items.length - 1 || isExporting}
                              onClick={() => moveBatchItem(b.id, idx, 1)}
                            >
                              <ArrowDown size={13} />
                            </button>
                            <Link
                              href={`/editor/${item.projectId}`}
                              className="btn btn-ghost btn-sm touch-btn"
                            >
                              Edit ({formatTime(item.editedDuration)})
                            </Link>
                          </div>
                        ) : (
                          <span className="row-meta">{item.statusMessage}</span>
                        )}
                      </div>
                      <div className="progress-track">
                        <div
                          className={`progress-fill${item.status === "ready" && !item.missing ? " done" : ""}`}
                          style={{ width: `${item.progress}%` }}
                        />
                      </div>
                      {item.error && !item.missing && (
                        <span style={{ fontSize: 11.5, color: "#fca5a5" }}>
                          {item.error}
                        </span>
                      )}
                    </div>
                  ))}
                </div>

                {availableCount > 0 && (
                  <div className="merged-action-bar">
                    <div className="action-wrap">
                      <select
                        className="select touch-input"
                        aria-label="Merge aspect ratio"
                        style={{ padding: "6px 10px", fontSize: 12 }}
                        value={selectedAspect}
                        disabled={isExporting}
                        onChange={(e) =>
                          setExportAspectByBatch((prev) => ({
                            ...prev,
                            [b.id]: e.target.value as AspectRatio,
                          }))
                        }
                      >
                        <option value="9:16">9:16</option>
                        <option value="1:1">1:1</option>
                        <option value="16:9">16:9</option>
                      </select>

                      <select
                        className="select touch-input"
                        aria-label="Merge transition"
                        style={{ padding: "6px 10px", fontSize: 12 }}
                        value={selectedTransition}
                        disabled={isExporting}
                        onChange={(e) =>
                          setExportTransitionByBatch((prev) => ({
                            ...prev,
                            [b.id]: e.target.value as BatchTransition,
                          }))
                        }
                      >
                        <option value="cut">Cut</option>
                        <option value="fade">Fade</option>
                      </select>

                      <select
                        className="select touch-input"
                        aria-label="Merge export resolution"
                        style={{ padding: "6px 10px", fontSize: 12 }}
                        value={selectedExportRes}
                        disabled={isExporting}
                        onChange={(e) =>
                          setExportResByBatch((prev) => ({
                            ...prev,
                            [b.id]: e.target.value as Resolution,
                          }))
                        }
                      >
                        <option value="720p">720p</option>
                        <option value="1080p">1080p</option>
                        <option value="4k" disabled={planTier !== "pro"}>
                          4K {planTier !== "pro" ? "(Pro)" : ""}
                        </option>
                      </select>

                      <button
                        type="button"
                        className="btn btn-primary btn-sm touch-btn"
                        disabled={isExporting}
                        id={`btn-merge-batch-${b.id}`}
                        onClick={() => void triggerBatchExport(b, "merge")}
                      >
                        {isExporting && b.exportMode !== "zip" ? (
                          <>
                            <Loader2 size={13} />
                            Merging {b.exportProgress ?? 0}%
                          </>
                        ) : (
                          <>
                            <Film size={13} />
                            {b.mergedUrl
                              ? `Re-Merge (${availableCount})`
                              : `Merge (${availableCount})`}
                          </>
                        )}
                      </button>

                      {b.zipUrl && (
                        <a
                          href={`${b.zipUrl}?download=1`}
                          className="btn btn-ghost btn-sm touch-btn"
                        >
                          <Download size={12} />
                          ZIP
                        </a>
                      )}
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm touch-btn"
                        disabled={isExporting}
                        onClick={() => void triggerBatchExport(b, "zip")}
                      >
                        <Archive size={12} />
                        {isExporting && b.exportMode === "zip"
                          ? `ZIP ${b.exportProgress ?? 0}%`
                          : "ZIP"}
                      </button>
                    </div>

                    {(isExporting || b.exportMessage) && (
                      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                        <span className="row-meta">{b.exportMessage}</span>
                        {isExporting && (
                          <div className="progress-track">
                            <div
                              className="progress-fill"
                              style={{ width: `${b.exportProgress ?? 0}%` }}
                            />
                          </div>
                        )}
                      </div>
                    )}

                    {batchErr && <div className="inline-alert error">{batchErr}</div>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {uploadOpen && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget && !uploading) setUploadOpen(false);
          }}
        >
          <form className="modal-card" onSubmit={handleUploadSubmit}>
            <div className="modal-head">
              <h2>Upload Video</h2>
              <button
                type="button"
                className="btn btn-ghost btn-icon touch-icon"
                disabled={uploading}
                onClick={() => setUploadOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <div
                className={`dropzone${dragging ? " dragging" : ""}`}
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  handleFilePick(e.dataTransfer.files?.[0] ?? null);
                }}
              >
                <Upload size={26} className="dropzone-icon" />
                {selectedFile ? (
                  <div>
                    <div className="dropzone-title">{selectedFile.name}</div>
                    <div className="dropzone-sub">
                      {(selectedFile.size / (1024 * 1024)).toFixed(1)} MB · Tap to change
                    </div>
                  </div>
                ) : (
                  <div>
                    <div className="dropzone-title">Tap to pick video</div>
                    <div className="dropzone-sub">MP4, MOV, or WebM</div>
                  </div>
                )}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="video/*"
                  hidden
                  onChange={(e) => handleFilePick(e.target.files?.[0] ?? null)}
                />
              </div>

              <div className="field">
                <label htmlFor="upload-title">Title</label>
                <input
                  id="upload-title"
                  className="input touch-input"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Serum Review Take 2"
                />
              </div>

              <div className="field">
                <label htmlFor="upload-preset">Preset</label>
                <select
                  id="upload-preset"
                  className="select touch-input"
                  value={presetId}
                  onChange={(e) => setPresetId(e.target.value)}
                >
                  {BRAND_PRESETS.map((pr) => (
                    <option key={pr.id} value={pr.id}>
                      {pr.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="upload-script">Script (optional)</label>
                <textarea
                  id="upload-script"
                  className="textarea"
                  value={script}
                  onChange={(e) => setScript(e.target.value)}
                  placeholder="Paste script for tighter cuts & captions..."
                />
              </div>

              {uploadError && <div className="inline-alert error">{uploadError}</div>}
            </div>
            <div className="modal-foot">
              <button
                type="button"
                className="btn btn-secondary touch-btn"
                disabled={uploading}
                onClick={() => setUploadOpen(false)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-primary touch-btn"
                disabled={uploading || !selectedFile}
              >
                {uploading ? (
                  <>
                    <Loader2 size={14} />
                    Processing…
                  </>
                ) : (
                  <>
                    <Scissors size={14} />
                    Auto-Edit
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
