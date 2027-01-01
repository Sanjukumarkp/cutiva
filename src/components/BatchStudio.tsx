"use client";

import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Film,
  Layers,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { BRAND_PRESETS, PLAN_ENTITLEMENTS } from "@/lib/presets";
import { AspectRatio, BatchTransition, PlanTier, Resolution } from "@/lib/types";

export function BatchStudio() {
  const [planTier, setPlanTier] = useState<PlanTier>("pro");
  const [files, setFiles] = useState<File[]>([]);
  const [batchName, setBatchName] = useState("");
  const [presetId, setPresetId] = useState("ugc_snappy");
  const [targetRes, setTargetRes] = useState<Resolution>("1080p");
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>("9:16");
  const [transition, setTransition] = useState<BatchTransition>("cut");
  const [submitting, setSubmitting] = useState(false);
  const [creatingDemo, setCreatingDemo] = useState(false);
  const [queuedNotice, setQueuedNotice] = useState<string>("");
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetch("/api/settings")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.settings?.planTier) setPlanTier(d.settings.planTier);
      })
      .catch(() => {});
  }, []);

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
        setError("Max 10 videos per merge. Extras skipped.");
        return merged.slice(0, 10);
      }
      setError("");
      setQueuedNotice("");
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (files.length === 0) {
      setError("Select 1–10 clips first.");
      return;
    }
    if (files.length > maxAllowed) {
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
      files.forEach((f) => fd.append("files", f));
      const res = await fetch("/api/batches", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to queue batch.");
        return;
      }
      const clipCount = files.length;
      setFiles([]);
      setBatchName("");
      setQueuedNotice(
        `${clipCount} clip${clipCount === 1 ? "" : "s"} queued to merge.`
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
      setQueuedNotice("Sample 3-clip batch ready in Projects → Merged.");
    } catch {
      setError("Network error creating sample batch.");
    } finally {
      setCreatingDemo(false);
    }
  };

  return (
    <div className="page-container batch-studio-wrap">
      <div className="hub-header compact-header">
        <div className="min-w-0">
          <h1 className="hub-title">Batch Merge</h1>
          <p className="hub-subtitle">
            Stitch up to {maxAllowed} clips into one polished MP4.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm touch-btn"
          id="btn-demo-batch"
          disabled={creatingDemo}
          onClick={() => void createDemoBatch()}
        >
          {creatingDemo ? <Loader2 size={14} /> : <Sparkles size={14} />}
          Sample 3 Clips
        </button>
      </div>

      <form className="batch-grid" onSubmit={handleSubmit}>
        {/* Left: Sequence Stage */}
        <section className="panel-card batch-stage-card">
          <div className="batch-card-head">
            <span className="batch-card-label">
              <Layers size={14} />
              Clip Sequence
            </span>
            <span className="badge badge-neutral mono-badge">
              {files.length} / {maxAllowed}
            </span>
          </div>

          <div
            className={`dropzone batch-dropzone${dragging ? " dragging" : ""}`}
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
            <div className="dropzone-icon-ring">
              <Upload size={22} />
            </div>
            <div className="dropzone-title">
              {files.length === 0
                ? "Drop or tap to add clips"
                : `Add more clips (${files.length}/${maxAllowed})`}
            </div>
            <div className="dropzone-sub">MP4, MOV, or WebM · Reorder below</div>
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
            <div className="sequence-list">
              {files.map((f, idx) => (
                <div key={`${f.name}-${idx}`} className="sequence-row">
                  <div className="row-lead min-w-0">
                    <span className="sequence-index">
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                    <div className="min-w-0">
                      <div className="clamp-2 row-title">{f.name}</div>
                      <div className="row-meta">
                        {(f.size / (1024 * 1024)).toFixed(1)} MB
                      </div>
                    </div>
                  </div>
                  <div className="row-actions">
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon touch-icon"
                      aria-label={`Move ${f.name} up`}
                      disabled={idx === 0}
                      onClick={() => moveQueuedFile(idx, -1)}
                    >
                      <ArrowUp size={15} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon touch-icon"
                      aria-label={`Move ${f.name} down`}
                      disabled={idx === files.length - 1}
                      onClick={() => moveQueuedFile(idx, 1)}
                    >
                      <ArrowDown size={15} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon touch-icon"
                      aria-label={`Remove ${f.name}`}
                      onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Right: Output Inspector */}
        <aside className="panel-card batch-inspector">
          <div className="batch-card-head">
            <span className="batch-card-label">
              <Film size={14} />
              Output Settings
            </span>
          </div>

          <div className="field min-w-0">
            <label htmlFor="batch-name">Title (optional)</label>
            <input
              id="batch-name"
              className="input touch-input"
              value={batchName}
              onChange={(e) => setBatchName(e.target.value)}
              placeholder="e.g., Product Montage"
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

          <div className="field min-w-0">
            <label>Transition</label>
            <div className="pill-segmented" role="group" aria-label="Transition">
              <button
                type="button"
                className={`pill-seg-btn touch-btn${transition === "cut" ? " active" : ""}`}
                onClick={() => setTransition("cut")}
                aria-pressed={transition === "cut"}
              >
                Cut · Instant
              </button>
              <button
                type="button"
                className={`pill-seg-btn touch-btn${transition === "fade" ? " active" : ""}`}
                onClick={() => setTransition("fade")}
                aria-pressed={transition === "fade"}
              >
                Fade · 0.25s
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
                    {res === "4k" ? (locked ? "4K Pro" : "4K") : res}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="field min-w-0">
            <label htmlFor="batch-preset">Brand Preset</label>
            <select
              id="batch-preset"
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

          {error && (
            <div className="inline-alert error" role="alert">
              {error}
            </div>
          )}

          {queuedNotice && (
            <div className="inline-alert success" role="status">
              <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                <CheckCircle2 size={16} style={{ flexShrink: 0 }} />
                <span>{queuedNotice}</span>
              </div>
              <Link href="/?tab=merged" className="btn btn-secondary btn-sm touch-btn">
                View Merged
                <ArrowRight size={14} />
              </Link>
            </div>
          )}

          <button
            type="submit"
            className="btn btn-primary btn-lg touch-btn batch-submit-btn"
            id="btn-submit-batch"
            disabled={submitting || files.length === 0}
          >
            {submitting ? (
              <>
                <Loader2 size={16} />
                Queueing…
              </>
            ) : (
              <>
                <Film size={16} />
                Merge into 1 Video{files.length > 0 ? ` (${files.length})` : ""}
              </>
            )}
          </button>

          <Link
            href="/?tab=merged"
            className="btn btn-ghost btn-sm touch-btn"
            style={{ alignSelf: "center" }}
          >
            <Layers size={14} />
            View Merged in Studio
            <ArrowRight size={13} />
          </Link>
        </aside>
      </form>
    </div>
  );
}
