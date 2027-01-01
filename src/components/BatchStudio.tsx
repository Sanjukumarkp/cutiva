"use client";

import Link from "next/link";
import {
  Archive,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Download,
  Film,
  Layers,
  Loader2,
  Sparkles,
  Subtitles,
  Trash2,
  Upload,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  BRAND_PRESETS,
  PLAN_ENTITLEMENTS,
  formatBytes,
  formatTime,
} from "@/lib/presets";
import { BatchJob, PlanTier, Resolution } from "@/lib/types";

export function BatchStudio() {
  const [batches, setBatches] = useState<BatchJob[]>([]);
  const [planTier, setPlanTier] = useState<PlanTier>("pro");
  const [files, setFiles] = useState<File[]>([]);
  const [batchName, setBatchName] = useState("");
  const [presetId, setPresetId] = useState("ugc_snappy");
  const [targetRes, setTargetRes] = useState<Resolution>("1080p");
  const [submitting, setSubmitting] = useState(false);
  const [creatingDemo, setCreatingDemo] = useState(false);
  const [exportResByBatch, setExportResByBatch] = useState<Record<string, Resolution>>({});
  const [exportingError, setExportingError] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const loadState = async () => {
    const [bRes, sRes] = await Promise.all([
      fetch("/api/batches"),
      fetch("/api/settings"),
    ]);
    if (bRes.ok) {
      const bData = await bRes.json();
      setBatches((prev) => {
        const incoming: BatchJob[] = bData.batches ?? [];
        // Preserve any unsaved local clip reordering while not actively exporting
        return incoming.map((b) => {
          const existing = prev.find((p) => p.id === b.id);
          if (
            existing &&
            b.status === "completed" &&
            b.exportStatus !== "exporting" &&
            existing.items.length === b.items.length &&
            existing.items.every((ei) => b.items.some((bi) => bi.projectId === ei.projectId))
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
  };

  useEffect(() => {
    void loadState();
  }, []);

  // Auto-poll while any batch is ingesting or merging/exporting
  useEffect(() => {
    const active = batches.some(
      (b) =>
        b.status === "queued" ||
        b.status === "processing" ||
        b.exportStatus === "exporting"
    );
    if (!active) return;
    const id = setInterval(() => {
      void loadState();
    }, 1800);
    return () => clearInterval(id);
  }, [batches]);

  const maxAllowed = Math.min(10, PLAN_ENTITLEMENTS[planTier].maxBatchSize);

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const incoming = Array.from(list).filter(
      (f) =>
        f.type.startsWith("video/") || /\.(mp4|mov|webm|m4v|mkv)$/i.test(f.name)
    );
    setFiles((prev) => {
      const merged = [...prev, ...incoming];
      if (merged.length > 10) {
        setError(
          "Batch merge supports up to 10 videos per batch. Extra files were skipped."
        );
        return merged.slice(0, 10);
      }
      setError("");
      return merged;
    });
  };

  const moveQueuedFile = (index: number, delta: -1 | 1) => {
    setFiles((prev) => {
      const nextIndex = index + delta;
      if (nextIndex < 0 || nextIndex >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(nextIndex, 0, moved);
      return copy;
    });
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (files.length === 0) {
      setError("Add between 1 and 10 video clips to combine into one video.");
      return;
    }
    if (files.length > maxAllowed) {
      setError(
        `Your ${PLAN_ENTITLEMENTS[planTier].name} plan allows up to ${maxAllowed} videos per batch.`
      );
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const fd = new FormData();
      fd.append("name", batchName);
      fd.append("presetId", presetId);
      fd.append("targetResolution", targetRes);
      files.forEach((f) => fd.append("files", f));
      const res = await fetch("/api/batches", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to queue batch.");
        return;
      }
      setFiles([]);
      setBatchName("");
      setBatches((prev) => [data.batch, ...prev]);
    } catch {
      setError("Network error submitting batch.");
    } finally {
      setSubmitting(false);
    }
  };

  const createDemoBatch = async () => {
    setCreatingDemo(true);
    setError("");
    try {
      const res = await fetch("/api/batches/demo", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not create sample batch.");
        return;
      }
      setBatches((prev) => [data.batch, ...prev]);
    } catch {
      setError("Network error creating sample batch.");
    } finally {
      setCreatingDemo(false);
    }
  };

  const triggerBatchExport = async (batch: BatchJob, mode: "merge" | "zip") => {
    const resChoice = exportResByBatch[batch.id] ?? batch.targetResolution;
    setExportingError((prev) => ({ ...prev, [batch.id]: "" }));
    try {
      const res = await fetch(`/api/batches/${batch.id}/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resolution: resChoice,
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
                exportMode: mode,
                exportStatus: "exporting",
                exportProgress: 5,
                exportMessage:
                  mode === "merge"
                    ? `Combining clips into 1 ${resChoice.toUpperCase()} video...`
                    : `Starting ${resChoice.toUpperCase()} ZIP export...`,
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
      <div className="hub-header">
        <div>
          <h1 className="hub-title">Batch Editing Studio</h1>
          <p className="hub-subtitle">
            Upload up to 10 raw clips in order—Cutiva trims dead air, applies
            your Brand Preset and captions to each clip, and automatically
            merges all of them into <strong>one single final video</strong>.
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            id="btn-demo-batch"
            disabled={creatingDemo}
            onClick={() => void createDemoBatch()}
          >
            {creatingDemo ? <Loader2 size={13} /> : <Sparkles size={13} />}
            Try Sample Batch (3 Clips)
          </button>
          <span className="badge badge-amber">
            <Layers size={12} />
            Plan limit: {maxAllowed} videos / merge
          </span>
        </div>
      </div>

      <div className="two-col">
        <form className="panel-card" onSubmit={handleSubmit}>
          <h2 style={{ fontSize: 15, fontWeight: 600 }}>
            Upload &amp; Combine Clips
          </h2>

          <div
            className={`dropzone${dragging ? " dragging" : ""}`}
            onClick={() => inputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              addFiles(e.dataTransfer.files);
            }}
          >
            <Upload size={26} className="dropzone-icon" />
            <div style={{ fontWeight: 600 }}>
              Drop up to 10 videos ({files.length}/10 selected)
            </div>
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
              All clips are trimmed &amp; merged in order into 1 single MP4
            </div>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept="video/*"
              hidden
              onChange={(e) => addFiles(e.target.files)}
            />
          </div>

          {files.length > 0 && (
            <div className="table-list">
              {files.map((f, idx) => (
                <div key={`${f.name}-${idx}`} className="list-row">
                  <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                    <span
                      className="badge badge-neutral"
                      style={{ fontFamily: "var(--font-mono)", flexShrink: 0 }}
                    >
                      {idx + 1}
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontWeight: 500,
                          fontSize: 13,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {f.name}
                      </div>
                      <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                        {(f.size / (1024 * 1024)).toFixed(1)} MB
                      </div>
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 2, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon btn-sm"
                      aria-label={`Move ${f.name} up`}
                      disabled={idx === 0}
                      onClick={() => moveQueuedFile(idx, -1)}
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon btn-sm"
                      aria-label={`Move ${f.name} down`}
                      disabled={idx === files.length - 1}
                      onClick={() => moveQueuedFile(idx, 1)}
                    >
                      <ArrowDown size={13} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon btn-sm"
                      aria-label={`Remove ${f.name}`}
                      onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="field">
            <label htmlFor="batch-name">Final Video Title</label>
            <input
              id="batch-name"
              className="input"
              value={batchName}
              onChange={(e) => setBatchName(e.target.value)}
              placeholder="e.g., Full UGC Product Compilation"
            />
          </div>

          <div className="batch-preset-row">
            <div className="field" style={{ minWidth: 0 }}>
              <label htmlFor="batch-preset">Shared Brand Preset</label>
              <select
                id="batch-preset"
                className="select"
                style={{ width: "100%", minWidth: 0 }}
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
            <div className="field" style={{ minWidth: 0 }}>
              <label htmlFor="batch-res">Target Export</label>
              <select
                id="batch-res"
                className="select"
                style={{ width: "100%", minWidth: 0 }}
                value={targetRes}
                onChange={(e) => setTargetRes(e.target.value as Resolution)}
              >
                <option value="720p">720p Fast</option>
                <option value="1080p">1080p HD</option>
                <option value="4k" disabled={planTier !== "pro"}>
                  4K UHD {planTier !== "pro" ? "(Pro)" : ""}
                </option>
              </select>
            </div>
          </div>

          {error && (
            <div className="badge badge-coral" style={{ padding: "8px 12px", borderRadius: 8 }}>
              {error}
            </div>
          )}

          <button
            type="submit"
            className="btn btn-primary btn-lg"
            id="btn-submit-batch"
            style={{ width: "100%", whiteSpace: "normal", textAlign: "center" }}
            disabled={submitting || files.length === 0}
          >
            {submitting ? (
              <>
                <Loader2 size={15} />
                Uploading &amp; Merging…
              </>
            ) : (
              <>
                <Film size={15} />
                Upload &amp; Merge into 1 Video ({files.length})
              </>
            )}
          </button>
        </form>

        <section className="panel-card">
          <h2 style={{ fontSize: 15, fontWeight: 600 }}>
            Merged Videos &amp; Batch History
          </h2>

          {batches.length === 0 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <p style={{ fontSize: 13, color: "var(--text-muted)" }}>
                No batches yet. Drop multiple talking-head videos on the left—or
                load the 3 sample demo clips to test merging them into 1 single
                final MP4 right away.
              </p>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ width: "fit-content" }}
                disabled={creatingDemo}
                onClick={() => void createDemoBatch()}
              >
                <Sparkles size={13} />
                Load 3 Sample Clips as Batch
              </button>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              {batches.map((b) => {
                const readyCount = b.items.filter((i) => i.status === "ready").length;
                const selectedExportRes = exportResByBatch[b.id] ?? b.targetResolution;
                const isExporting = b.exportStatus === "exporting";
                const batchErr = exportingError[b.id];

                return (
                  <div
                    key={b.id}
                    style={{
                      background: "var(--bg-input)",
                      border: "1px solid var(--border)",
                      borderRadius: 10,
                      padding: 14,
                      display: "flex",
                      flexDirection: "column",
                      gap: 12,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 8,
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 13.5 }}>{b.name}</div>
                        <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                          {b.items.length} clips → 1 video · {selectedExportRes.toUpperCase()} ·{" "}
                          {BRAND_PRESETS.find((p) => p.id === b.presetId)?.name ?? b.presetId}
                        </div>
                      </div>
                      <span
                        className={`badge ${
                          b.mergedUrl
                            ? "badge-emerald"
                            : b.status === "completed"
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
                    </div>

                    {/* Merged Final Single Video Player & Download */}
                    {b.mergedUrl && (
                      <div
                        id={`merged-output-${b.id}`}
                        style={{
                          background: "var(--bg-panel)",
                          border: "1px solid rgba(16, 185, 129, 0.4)",
                          borderRadius: 10,
                          padding: 12,
                          display: "flex",
                          flexDirection: "column",
                          gap: 10,
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: 8,
                            flexWrap: "wrap",
                          }}
                        >
                          <span style={{ fontWeight: 600, fontSize: 13, color: "var(--emerald)" }}>
                            Final Combined Video ({readyCount} clips merged)
                          </span>
                          <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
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
                          style={{
                            width: "100%",
                            maxHeight: 280,
                            borderRadius: 8,
                            background: "#000",
                          }}
                        />
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                          <a
                            href={`${b.mergedUrl}?download=1`}
                            id={`btn-download-merged-${b.id}`}
                            className="btn btn-primary btn-sm"
                          >
                            <Download size={13} />
                            Download Final MP4
                            {b.mergedSizeBytes ? ` (${formatBytes(b.mergedSizeBytes)})` : ""}
                          </a>
                          {b.mergedSrtUrl && (
                            <a
                              href={`${b.mergedSrtUrl}?download=1`}
                              className="btn btn-secondary btn-sm"
                            >
                              <Subtitles size={13} />
                              Combined SRT
                            </a>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Source Clips List (in exact merge order) */}
                    <div className="table-list">
                      {b.items.map((item, idx) => (
                        <div
                          key={item.projectId}
                          className="list-row"
                          style={{
                            flexDirection: "column",
                            alignItems: "stretch",
                            gap: 6,
                          }}
                        >
                          <div
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: 8,
                              flexWrap: "wrap",
                            }}
                          >
                            <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flex: 1 }}>
                              <span
                                className="badge badge-neutral"
                                style={{ fontFamily: "var(--font-mono)", fontSize: 10.5, flexShrink: 0 }}
                              >
                                {idx + 1}
                              </span>
                              <span
                                className="clamp-2"
                                style={{ fontWeight: 500, fontSize: 12.5, minWidth: 0, wordBreak: "break-word" }}
                              >
                                {item.title}
                              </span>
                            </div>
                            {item.status === "ready" ? (
                              <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-icon btn-sm"
                                  aria-label={`Move ${item.title} earlier`}
                                  disabled={idx === 0 || isExporting}
                                  onClick={() => moveBatchItem(b.id, idx, -1)}
                                >
                                  <ArrowUp size={12} />
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-icon btn-sm"
                                  aria-label={`Move ${item.title} later`}
                                  disabled={idx === b.items.length - 1 || isExporting}
                                  onClick={() => moveBatchItem(b.id, idx, 1)}
                                >
                                  <ArrowDown size={12} />
                                </button>
                                <Link
                                  href={`/editor/${item.projectId}`}
                                  className="btn btn-ghost btn-sm"
                                >
                                  Edit ({formatTime(item.editedDuration)})
                                  <ArrowRight size={12} />
                                </Link>
                              </div>
                            ) : (
                              <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                                {item.statusMessage}
                              </span>
                            )}
                          </div>
                          <div className="progress-track">
                            <div
                              className={`progress-fill${item.status === "ready" ? " done" : ""}`}
                              style={{ width: `${item.progress}%` }}
                            />
                          </div>
                          {item.error && (
                            <span style={{ fontSize: 11.5, color: "#fca5a5" }}>
                              {item.error}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>

                    {/* Merge Action Bar */}
                    {readyCount > 0 && (
                      <div
                        style={{
                          paddingTop: 10,
                          borderTop: "1px solid var(--border)",
                          display: "flex",
                          flexDirection: "column",
                          gap: 8,
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 8,
                            flexWrap: "wrap",
                            justifyContent: "space-between",
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                            <select
                              className="select"
                              aria-label="Merge export resolution"
                              style={{ padding: "5px 8px", fontSize: 12 }}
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
                              className="btn btn-primary btn-sm"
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
                                    ? `Re-Merge (${readyCount}) into 1 Video`
                                    : `Merge All (${readyCount}) into 1 Video`}
                                </>
                              )}
                            </button>
                          </div>

                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            {b.zipUrl && (
                              <a
                                href={`${b.zipUrl}?download=1`}
                                className="btn btn-ghost btn-sm"
                              >
                                <Download size={12} />
                                ZIP
                              </a>
                            )}
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={isExporting}
                              title="Download individual clip MP4s in a ZIP instead"
                              onClick={() => void triggerBatchExport(b, "zip")}
                            >
                              <Archive size={12} />
                              {isExporting && b.exportMode === "zip"
                                ? `ZIP ${b.exportProgress ?? 0}%`
                                : "Individual ZIP"}
                            </button>
                          </div>
                        </div>

                        {(isExporting || b.exportMessage) && (
                          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                            <span style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                              {b.exportMessage}
                            </span>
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

                        {batchErr && (
                          <div
                            className="badge badge-coral"
                            style={{ padding: "6px 10px", borderRadius: 6 }}
                          >
                            {batchErr}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
