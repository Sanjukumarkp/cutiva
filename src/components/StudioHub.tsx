"use client";

import Link from "next/link";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Search,
  Download,
  Film,
  Layers,
  Loader2,
  Mic,
  Play,
  Scissors,
  Subtitles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { LibraryClip } from "@/lib/library";
import { ClipCard } from "./hub/ClipCard";
import { UploadDialog } from "./hub/UploadDialog";
import { ConfirmDialog, Dialog } from "./ui/Dialog";
import {
  BRAND_PRESETS,
  formatBytes,
  formatTime,
} from "@/lib/presets";
import { AspectRatio, BatchJob, BatchTransition, PlanTier, Resolution } from "@/lib/types";

type HubTab = "clips" | "merged";
type MergedFilter = "all" | "merged" | "active" | "issues";

function formatShortDate(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  } catch {
    return "";
  }
}

export function StudioHub() {
  const [hubTab, setHubTab] = useState<HubTab>("clips");
  const [mergedFilter, setMergedFilter] = useState<MergedFilter>("all");
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [projects, setProjects] = useState<LibraryClip[]>([]);
  const [batches, setBatches] = useState<BatchJob[]>([]);
  const [planTier, setPlanTier] = useState<PlanTier>("pro");
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [notice, setNotice] = useState("");
  const [dragging, setDragging] = useState(false);
  const [query, setQuery] = useState("");
  const [confirming, setConfirming] = useState<{
    title: string;
    body: string;
    run: () => void;
  } | null>(null);
  const [exportResByBatch, setExportResByBatch] = useState<Record<string, Resolution>>({});
  const [exportAspectByBatch, setExportAspectByBatch] = useState<Record<string, AspectRatio>>({});
  const [exportTransitionByBatch, setExportTransitionByBatch] = useState<Record<string, BatchTransition>>({});
  const [exportingError, setExportingError] = useState<Record<string, string>>({});
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("tab") !== "merged") return;
    const id = setTimeout(() => setHubTab("merged"));
    return () => clearTimeout(id);
  }, []);

  const loadData = useCallback(async () => {
    try {
      const [pRes, bRes, sRes] = await Promise.all([
        fetch("/api/projects?view=library"),
        fetch("/api/batches"),
        fetch("/api/settings"),
      ]);
      if (pRes.ok) {
        const data = await pRes.json();
        setProjects(data.clips ?? []);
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
      setLoadFailed(!pRes.ok || !bRes.ok);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const id = setTimeout(() => void loadData());
    return () => clearTimeout(id);
  }, [loadData]);

  // Poll while a clip or batch is being worked on
  useEffect(() => {
    const active =
      projects.some((p) => p.status === "processing" || p.status === "exporting") ||
      batches.some(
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
  }, [batches, loadData, projects]);

  const pickFiles = (files: FileList | null) => {
    setDragging(false);
    const file = files?.[0];
    if (!file) return;
    if (files.length > 1) {
      setNotice("Add one video here. To join several videos into one, use Merge clips.");
      return;
    }
    if (!file.type.startsWith("video/") && !/\.(mp4|mov|webm|mkv|m4v)$/i.test(file.name)) {
      setNotice("That file isn't a video. Choose an MP4, MOV or WebM file.");
      return;
    }
    setNotice("");
    setUploadFile(file);
  };

  const handleDelete = (clip: LibraryClip) =>
    setConfirming({
      title: `Delete "${clip.title}"?`,
      body: "This deletes the video, its edits and its exports. It can't be undone.",
      run: async () => {
        const res = await fetch(`/api/projects/${clip.id}`, { method: "DELETE" }).catch(() => null);
        if (res?.ok) setProjects((prev) => prev.filter((p) => p.id !== clip.id));
        else setNotice(`Couldn't delete "${clip.title}". Try again.`);
      },
    });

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

  const handleDeleteBatch = (id: string, name: string) =>
    setConfirming({
      title: `Delete "${name}"?`,
      body: "This deletes the merged video and its files. The original clips stay in your library.",
      run: async () => {
        const res = await fetch(`/api/batches/${id}`, { method: "DELETE" }).catch(() => null);
        if (res?.ok) {
          setBatches((prev) => prev.filter((b) => b.id !== id));
          setSelectedBatchId((prev) => (prev === id ? null : prev));
        } else setNotice(`Couldn't delete "${name}". Try again.`);
      },
    });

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

  const needle = query.trim().toLowerCase();
  const shownClips = needle
    ? projects.filter((p) => p.title.toLowerCase().includes(needle))
    : projects;
  const isNew = !loading && !loadFailed && projects.length === 0 && batches.length === 0;

  return (
    <div className="page-container hub">
      <h1 className="sr-only">Home</h1>

      <input
        ref={fileInputRef}
        type="file"
        accept="video/*"
        hidden
        onChange={(e) => {
          pickFiles(e.target.files);
          e.target.value = "";
        }}
      />

      <section className={`create${isNew ? " first-run" : ""}`} aria-label="Create">
        <div
          className={`create-main${dragging ? " dragging" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            pickFiles(e.dataTransfer.files);
          }}
        >
          <div className="create-copy">
            <h2>{dragging ? "Drop it here" : "Edit a video"}</h2>
            <p>
              Cutiva cuts the pauses and mistakes, then adds captions.
              <span className="desktop-only"> Drop a video here to start.</span>
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-lg"
            id="hub-upload-btn"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={17} />
            Choose video
          </button>
        </div>

        <Link href="/teleprompter" className="create-alt">
          <Mic size={19} />
          <span>
            <strong>Record</strong>
            <span>Read your script on camera</span>
          </span>
          <ChevronRight size={16} className="create-alt-arrow" />
        </Link>
        <Link href="/batch" className="create-alt">
          <Layers size={19} />
          <span>
            <strong>Merge clips</strong>
            <span>Join up to 10 into one video</span>
          </span>
          <ChevronRight size={16} className="create-alt-arrow" />
        </Link>
      </section>

      {notice && (
        <div className="inline-alert error hub-notice" role="alert">
          <span>{notice}</span>
          <button
            type="button"
            className="btn btn-ghost btn-icon touch-icon"
            aria-label="Dismiss"
            onClick={() => setNotice("")}
          >
            <X size={15} />
          </button>
        </div>
      )}

      {!isNew && (
        <div className="library-bar">
          <h2>Your videos</h2>
          <div className="segmented library-tabs" role="group" aria-label="Show">
            <button
              type="button"
              aria-pressed={hubTab === "clips"}
              id="hub-tab-clips"
              className={hubTab === "clips" ? "active" : ""}
              onClick={() => {
                setHubTab("clips");
                setNotice("");
              }}
            >
              Clips <span>{projects.length}</span>
            </button>
            <button
              type="button"
              aria-pressed={hubTab === "merged"}
              id="hub-tab-merged"
              className={hubTab === "merged" ? "active" : ""}
              onClick={() => {
                setHubTab("merged");
                setNotice("");
              }}
            >
              Merged <span>{batches.length}</span>
            </button>
          </div>
          {hubTab === "clips" && projects.length > 6 && (
            <label className="library-search">
              <Search size={15} />
              <input
                type="search"
                aria-label="Search your clips"
                placeholder="Search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
          )}
        </div>
      )}

      {loading ? (
        <div className="clip-grid" role="status" aria-label="Loading your videos">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="clip-card skeleton">
              <div className="clip-thumb" />
              <div className="clip-info">
                <span />
                <span />
              </div>
            </div>
          ))}
        </div>
      ) : loadFailed && projects.length === 0 && batches.length === 0 ? (
        <div className="library-empty">
          <h3>Couldn&apos;t load your videos</h3>
          <p>They are still saved. Check your connection and try again.</p>
          <button
            type="button"
            className="btn btn-secondary touch-btn"
            onClick={() => {
              setLoading(true);
              void loadData();
            }}
          >
            Try again
          </button>
        </div>
      ) : isNew ? (
        <ol className="first-steps">
          <li>
            <strong>Choose a video</strong>
            <span>One of you talking works best.</span>
          </li>
          <li>
            <strong>Check the cut</strong>
            <span>Nothing is lost. You can put any part back.</span>
          </li>
          <li>
            <strong>Export</strong>
            <span>Download it with captions, ready to post.</span>
          </li>
        </ol>
      ) : hubTab === "clips" ? (
        shownClips.length === 0 ? (
          <div className="library-empty">
            <h3>{needle ? `No clips match "${query.trim()}"` : "No clips yet"}</h3>
            {needle ? (
              <button
                type="button"
                className="btn btn-secondary touch-btn"
                onClick={() => setQuery("")}
              >
                Clear search
              </button>
            ) : (
              <p>Videos you upload or record appear here.</p>
            )}
          </div>
        ) : (
          <div className="clip-grid">
            {shownClips.map((clip) => (
              <ClipCard key={clip.id} clip={clip} onDelete={() => handleDelete(clip)} />
            ))}
          </div>
        )
      ) : batches.length === 0 ? (
        <div className="library-empty">
          <h3>No merged videos yet</h3>
          <p>Join several clips into one video and it appears here.</p>
          <Link href="/batch" className="btn btn-secondary touch-btn">
            <Layers size={15} />
            Merge clips
          </Link>
        </div>
      ) : (() => {
        const isBatchActive = (b: BatchJob) =>
          b.status === "queued" || b.status === "processing" || b.exportStatus === "exporting";
        const isBatchIssue = (b: BatchJob) =>
          b.status === "partial_error" || b.exportStatus === "error" || b.items.some((i) => i.missing);

        const countFinal = batches.filter((b) => Boolean(b.mergedUrl)).length;
        const countActive = batches.filter(isBatchActive).length;
        const countIssues = batches.filter(isBatchIssue).length;

        const filteredBatches = batches.filter((b) => {
          if (mergedFilter === "merged") return Boolean(b.mergedUrl);
          if (mergedFilter === "active") return isBatchActive(b);
          if (mergedFilter === "issues") return isBatchIssue(b);
          return true;
        });

        return (
          <div className="merged-section">
            <div className="merged-toolbar">
              <div className="merged-filter-pills" role="group" aria-label="Filter merged videos">
                <button
                  type="button"
                  className={`filter-pill touch-btn${mergedFilter === "all" ? " active" : ""}`}
                  onClick={() => setMergedFilter("all")}
                >
                  All <span>{batches.length}</span>
                </button>
                <button
                  type="button"
                  className={`filter-pill touch-btn${mergedFilter === "merged" ? " active" : ""}`}
                  onClick={() => setMergedFilter("merged")}
                >
                  Final <span>{countFinal}</span>
                </button>
                {countActive > 0 && (
                  <button
                    type="button"
                    className={`filter-pill touch-btn${mergedFilter === "active" ? " active" : ""}`}
                    onClick={() => setMergedFilter("active")}
                  >
                    Active <span>{countActive}</span>
                  </button>
                )}
                {countIssues > 0 && (
                  <button
                    type="button"
                    className={`filter-pill touch-btn${mergedFilter === "issues" ? " active" : ""}`}
                    onClick={() => setMergedFilter("issues")}
                  >
                    Issues <span>{countIssues}</span>
                  </button>
                )}
              </div>

              <Link href="/batch" className="btn btn-secondary btn-sm touch-btn">
                <Layers size={14} />
                New Merge
              </Link>
            </div>

            {filteredBatches.length === 0 ? (
              <div className="panel-card empty-state">
                <Layers size={24} color="var(--amber)" />
                <h3>No matches in this filter</h3>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm touch-btn"
                  onClick={() => setMergedFilter("all")}
                >
                  Show all ({batches.length})
                </button>
              </div>
            ) : (
              <div className="merged-grid">
                {filteredBatches.map((b) => {
                  const selectedExportRes = exportResByBatch[b.id] ?? b.targetResolution;
                  const selectedAspect =
                    exportAspectByBatch[b.id] ??
                    b.aspectRatio ??
                    BRAND_PRESETS.find((p) => p.id === b.presetId)?.aspectRatio ??
                    "9:16";
                  const isExporting = b.exportStatus === "exporting";
                  const active = isBatchActive(b);
                  const missingCount = b.items.filter((i) => i.missing).length;
                  const validThumbs = b.items
                    .filter((i) => !i.missing && i.thumbnailUrl)
                    .map((i) => i.thumbnailUrl)
                    .slice(0, 3);
                  const dateStr = formatShortDate(b.createdAt);

                  const statusLabel = isExporting
                    ? `Merging ${b.exportProgress ?? 0}%`
                    : b.mergedUrl
                      ? "Final"
                      : b.status === "partial_error"
                        ? "Issues"
                        : b.status === "completed"
                          ? missingCount > 0
                            ? `${missingCount} missing`
                            : "Ready"
                          : b.status;

                  const statusClass = isExporting
                    ? "badge-amber"
                    : b.mergedUrl
                      ? "badge-emerald"
                      : b.status === "partial_error" || missingCount > 0
                        ? "badge-coral"
                        : "badge-neutral";

                  return (
                    <article
                      key={b.id}
                      className="merged-gallery-card"
                      id={`merged-card-${b.id}`}
                    >
                      <button
                        type="button"
                        className="merged-card-cover"
                        onClick={() => setSelectedBatchId(b.id)}
                        aria-label={`Open ${b.name}`}
                      >
                        {validThumbs.length > 0 ? (
                          <div
                            className={`merged-collage cols-${Math.min(3, validThumbs.length)}`}
                          >
                            {validThumbs.map((src, ti) => (
                              <img
                                key={`${b.id}-t-${ti}`}
                                src={src}
                                alt=""
                                loading="lazy"
                              />
                            ))}
                          </div>
                        ) : (
                          <div className="merged-cover-empty">
                            <Film size={22} />
                          </div>
                        )}
                        <span className="merged-cover-play" aria-hidden="true">
                          {active ? (
                            <Loader2 size={17} className="spin" />
                          ) : (
                            <Play size={16} fill="currentColor" />
                          )}
                        </span>
                        <div className="merged-cover-badges">
                          <span className="project-duration-pill">
                            {b.mergedDuration
                              ? formatTime(b.mergedDuration)
                              : `${b.items.length} clips`}
                          </span>
                          <span className={`badge ${statusClass}`}>{statusLabel}</span>
                        </div>
                      </button>

                      <div className="merged-card-body">
                        <button
                          type="button"
                          className="merged-card-title-btn"
                          onClick={() => setSelectedBatchId(b.id)}
                        >
                          <span className="clamp-2 merged-title">{b.name}</span>
                        </button>

                        <div className="merged-card-meta">
                          <span>{b.items.length} clips</span>
                          <span>·</span>
                          <span>{selectedAspect}</span>
                          <span>·</span>
                          <span>{(b.mergedResolution ?? selectedExportRes).toUpperCase()}</span>
                          {dateStr && (
                            <>
                              <span>·</span>
                              <span>{dateStr}</span>
                            </>
                          )}
                        </div>

                        {active && (
                          <div className="progress-track">
                            <div
                              className="progress-fill"
                              style={{
                                width: `${isExporting ? (b.exportProgress ?? 5) : 35}%`,
                              }}
                            />
                          </div>
                        )}

                        <div className="merged-card-footer">
                          <button
                            type="button"
                            className={`btn ${b.mergedUrl ? "btn-primary" : "btn-secondary"} btn-sm touch-btn`}
                            id={`btn-open-merged-${b.id}`}
                            onClick={() => setSelectedBatchId(b.id)}
                          >
                            {b.mergedUrl ? <Play size={13} fill="currentColor" /> : <Film size={13} />}
                            {b.mergedUrl ? "Watch" : "Open"}
                          </button>

                          <div className="row-actions" style={{ gap: 2 }}>
                            {b.mergedUrl && (
                              <a
                                href={`${b.mergedUrl}?download=1`}
                                id={`btn-download-merged-${b.id}`}
                                className="btn btn-ghost btn-icon touch-icon"
                                aria-label={`Download ${b.name} MP4`}
                                title="Download MP4"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <Download size={15} />
                              </a>
                            )}
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon touch-icon"
                              aria-label={`Delete batch ${b.name}`}
                              title="Delete batch"
                              disabled={isExporting}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteBatch(b.id, b.name);
                              }}
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

      {/* Merged Theater / Inspector Modal */}
      {(() => {
        const b = selectedBatchId ? batches.find((x) => x.id === selectedBatchId) : null;
        if (!b) return null;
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
          <Dialog label={b.name} onClose={() => setSelectedBatchId(null)}>
            <div className="modal-card merged-theater-modal">
              <div className="modal-head">
                <div className="min-w-0">
                  <h2 className="clamp-2" style={{ fontSize: 16 }}>{b.name}</h2>
                  <div className="row-meta">
                    {b.items.length} clips → 1 · {selectedAspect} · {selectedExportRes.toUpperCase()}
                    {b.mergedDuration ? ` · ${formatTime(b.mergedDuration)}` : ""}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon touch-icon"
                  aria-label="Close merged video details"
                  onClick={() => setSelectedBatchId(null)}
                >
                  <X size={18} />
                </button>
              </div>

              <div className="merged-theater-body">
                {/* Left: Player Stage */}
                <div className="merged-theater-stage">
                  {b.mergedUrl ? (
                    <>
                      <div className="merged-player-wrap" id={`merged-output-${b.id}`}>
                        <video
                          key={b.mergedUrl}
                          src={b.mergedUrl}
                          controls
                          playsInline
                          preload="metadata"
                          className="merged-theater-video"
                        />
                      </div>
                      <div className="merged-theater-downloads">
                        <a
                          href={`${b.mergedUrl}?download=1`}
                          className="btn btn-primary btn-sm touch-btn"
                        >
                          <Download size={14} />
                          Download MP4
                          {b.mergedSizeBytes ? ` (${formatBytes(b.mergedSizeBytes)})` : ""}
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
                        {b.zipUrl && (
                          <a
                            href={`${b.zipUrl}?download=1`}
                            className="btn btn-secondary btn-sm touch-btn"
                          >
                            <Archive size={14} />
                            ZIP
                          </a>
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="merged-stage-empty">
                      <Film size={32} color="var(--amber)" />
                      <strong>Not merged yet</strong>
                      <span className="row-meta">
                        {availableCount} of {b.items.length} clips ready to combine
                      </span>
                      {availableCount > 0 && (
                        <button
                          type="button"
                          className="btn btn-primary touch-btn"
                          disabled={isExporting}
                          onClick={() => void triggerBatchExport(b, "merge")}
                        >
                          {isExporting ? (
                            <>
                              <Loader2 size={14} className="spin" />
                              Merging {b.exportProgress ?? 0}%
                            </>
                          ) : (
                            <>
                              <Film size={14} />
                              Merge {availableCount} Clips Now
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Right: Clip Sequence & Re-Merge Inspector */}
                <div className="merged-theater-inspector">
                  <div className="inspector-section">
                    <div className="batch-card-head">
                      <span className="batch-card-label">
                        Clip Order ({readyCount}/{b.items.length})
                      </span>
                    </div>
                    <div className="sequence-list">
                      {b.items.map((item, idx) => (
                        <div key={item.projectId} className="sequence-row merged-seq-row">
                          <div className="row-lead min-w-0">
                            <span className="sequence-index">
                              {String(idx + 1).padStart(2, "0")}
                            </span>
                            {item.thumbnailUrl && !item.missing && (
                              <img
                                src={item.thumbnailUrl}
                                alt=""
                                className="seq-thumb"
                                loading="lazy"
                              />
                            )}
                            <div className="min-w-0">
                              <div className="clamp-2 row-title">{item.title}</div>
                              <div className="row-meta">
                                {item.missing
                                  ? "Source deleted"
                                  : item.status === "ready"
                                    ? formatTime(item.editedDuration)
                                    : item.statusMessage}
                              </div>
                            </div>
                          </div>

                          {item.missing ? (
                            <span className="badge badge-coral">Deleted</span>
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
                                Edit
                              </Link>
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>

                  {availableCount > 0 && (
                    <div className="inspector-section inspector-box">
                      <span className="batch-card-label">Re-Merge Settings</span>
                      <div className="pill-segmented cols-3" role="group" aria-label="Aspect Ratio">
                        {(["9:16", "1:1", "16:9"] as AspectRatio[]).map((ar) => (
                          <button
                            key={ar}
                            type="button"
                            className={`pill-seg-btn touch-btn${selectedAspect === ar ? " active" : ""}`}
                            disabled={isExporting}
                            onClick={() =>
                              setExportAspectByBatch((prev) => ({ ...prev, [b.id]: ar }))
                            }
                          >
                            {ar}
                          </button>
                        ))}
                      </div>

                      <div className="pill-segmented" role="group" aria-label="Transition">
                        {(["cut", "fade"] as BatchTransition[]).map((tr) => (
                          <button
                            key={tr}
                            type="button"
                            className={`pill-seg-btn touch-btn${selectedTransition === tr ? " active" : ""}`}
                            disabled={isExporting}
                            onClick={() =>
                              setExportTransitionByBatch((prev) => ({ ...prev, [b.id]: tr }))
                            }
                          >
                            {tr === "cut" ? "Cut" : "Fade 0.25s"}
                          </button>
                        ))}
                      </div>

                      <div className="pill-segmented cols-3" role="group" aria-label="Resolution">
                        {(["720p", "1080p", "4k"] as Resolution[]).map((res) => {
                          const locked = res === "4k" && planTier !== "pro";
                          return (
                            <button
                              key={res}
                              type="button"
                              className={`pill-seg-btn touch-btn${selectedExportRes === res ? " active" : ""}`}
                              disabled={isExporting || locked}
                              onClick={() =>
                                setExportResByBatch((prev) => ({ ...prev, [b.id]: res }))
                              }
                            >
                              {res === "4k" ? (locked ? "4K Pro" : "4K") : res}
                            </button>
                          );
                        })}
                      </div>

                      <div className="action-wrap">
                        <button
                          type="button"
                          className="btn btn-primary touch-btn"
                          style={{ flex: 1 }}
                          disabled={isExporting}
                          id={`btn-merge-batch-${b.id}`}
                          onClick={() => void triggerBatchExport(b, "merge")}
                        >
                          {isExporting && b.exportMode !== "zip" ? (
                            <>
                              <Loader2 size={14} className="spin" />
                              Merging {b.exportProgress ?? 0}%
                            </>
                          ) : (
                            <>
                              <Film size={14} />
                              {b.mergedUrl
                                ? `Re-Merge (${availableCount})`
                                : `Merge (${availableCount})`}
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary touch-btn"
                          disabled={isExporting}
                          onClick={() => void triggerBatchExport(b, "zip")}
                        >
                          <Archive size={14} />
                          ZIP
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

                  <div className="merged-theater-danger">
                    <button
                      type="button"
                      className="btn btn-danger btn-sm touch-btn"
                      disabled={isExporting}
                      onClick={() => handleDeleteBatch(b.id, b.name)}
                    >
                      <Trash2 size={14} />
                      Delete Batch
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </Dialog>
        );
      })()}

      {uploadFile && (
        <UploadDialog
          key={`${uploadFile.name}-${uploadFile.size}-${uploadFile.lastModified}`}
          file={uploadFile}
          onChangeFile={() => fileInputRef.current?.click()}
          onClose={() => setUploadFile(null)}
        />
      )}

      {confirming && (
        <ConfirmDialog
          title={confirming.title}
          body={confirming.body}
          confirmLabel="Delete"
          onConfirm={confirming.run}
          onClose={() => setConfirming(null)}
        />
      )}
    </div>
  );
}
