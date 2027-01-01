"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Film,
  Layers,
  Loader2,
  Mic,
  Scissors,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { BRAND_PRESETS, computeOutputDuration, formatTime } from "@/lib/presets";
import { ProjectRecord } from "@/lib/types";

export function StudioHub() {
  const router = useRouter();
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [script, setScript] = useState("");
  const [presetId, setPresetId] = useState("ugc_snappy");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadProjects = async () => {
    try {
      const res = await fetch("/api/projects");
      if (res.ok) {
        const data = await res.json();
        setProjects(data.projects ?? []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadProjects();
  }, []);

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

  return (
    <div className="page-container">
      <div className="hub-header">
        <div>
          <h1 className="hub-title">Creator Studio</h1>
          <p className="hub-subtitle">
            Turn raw talking-head UGC and affiliate clips into punchy, captioned
            shorts with auto-cut, dead-space removal, highlights, and 4K
            watermark-free exports.
          </p>
        </div>
        <div className="hub-actions">
          <Link href="/teleprompter" className="btn btn-secondary" id="hub-teleprompter-btn">
            <Mic size={15} />
            Record w/ Teleprompter
          </Link>
          <button
            type="button"
            className="btn btn-primary"
            id="hub-upload-btn"
            onClick={() => setUploadOpen(true)}
          >
            <Upload size={15} />
            New Video
          </button>
        </div>
      </div>

      <div className="quick-strip">
        <button
          type="button"
          className="action-tile"
          id="tile-new-upload"
          onClick={() => setUploadOpen(true)}
        >
          <span className="action-tile-icon">
            <Scissors size={18} />
          </span>
          <div>
            <h3>Auto-Cut Single Clip</h3>
            <p>
              Upload raw footage. FFmpeg strips dead air, scores viral hooks, and
              syncs animated captions.
            </p>
          </div>
        </button>

        <Link href="/batch" className="action-tile" id="tile-batch-edit">
          <span className="action-tile-icon">
            <Layers size={18} />
          </span>
          <div>
            <h3>Batch Edit (Up to 10)</h3>
            <p>
              Drop up to 10 affiliate clips with one Brand Preset and process them
              concurrently.
            </p>
          </div>
        </Link>

        <Link href="/teleprompter" className="action-tile" id="tile-teleprompter">
          <span className="action-tile-icon">
            <Mic size={18} />
          </span>
          <div>
            <h3>Teleprompter Recorder</h3>
            <p>
              Read scripts right next to the camera lens. Your script auto-syncs
              for sharper cuts & captions.
            </p>
          </div>
        </Link>
      </div>

      <div className="section-bar">
        <h2>Your Projects ({projects.length})</h2>
        <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
          Click any clip to open the AI timeline &amp; transcript editor
        </span>
      </div>

      {loading ? (
        <div
          style={{
            padding: 48,
            textAlign: "center",
            color: "var(--text-muted)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
          }}
        >
          <Loader2 size={16} className="animate-spin" />
          Loading studio projects...
        </div>
      ) : projects.length === 0 ? (
        <div className="panel-card" style={{ alignItems: "center", padding: 48, textAlign: "center" }}>
          <Film size={28} color="var(--amber)" />
          <h3>No projects yet</h3>
          <p style={{ color: "var(--text-muted)", maxWidth: 380 }}>
            Upload your first talking-head clip or record with the built-in
            teleprompter to get started.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setUploadOpen(true)}
          >
            <Upload size={15} />
            Upload Video
          </button>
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
                  <div className="project-thumb-overlay">
                    <span className="project-duration-pill">
                      {formatTime(outDur)}
                      {savedPct > 0 ? ` (-${savedPct}%)` : ""}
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
                          ? "Teleprompter"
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
                      className="btn btn-secondary btn-sm"
                      id={`open-${p.id}`}
                    >
                      Open Editor
                      <ArrowRight size={13} />
                    </Link>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm btn-icon"
                      aria-label={`Delete ${p.title}`}
                      onClick={() => void handleDelete(p.id, p.title)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              </article>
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
              <h2>Upload Video to AI Editor</h2>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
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
                    <div style={{ fontWeight: 600 }}>{selectedFile.name}</div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
                      {(selectedFile.size / (1024 * 1024)).toFixed(1)} MB · Click to change
                    </div>
                  </div>
                ) : (
                  <div>
                    <div style={{ fontWeight: 600 }}>Drop MP4, MOV, or WebM here</div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
                      Normalized automatically to constant 30fps + 720p editing proxy
                    </div>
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
                <label htmlFor="upload-title">Project Title</label>
                <input
                  id="upload-title"
                  className="input"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Vitamin C Serum Review Take 2"
                />
              </div>

              <div className="field">
                <label htmlFor="upload-preset">Auto-Edit Preset</label>
                <select
                  id="upload-preset"
                  className="select"
                  value={presetId}
                  onChange={(e) => setPresetId(e.target.value)}
                >
                  {BRAND_PRESETS.map((pr) => (
                    <option key={pr.id} value={pr.id}>
                      {pr.name} — {pr.description}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="upload-script">
                  Optional Script (improves local caption sync &amp; retake cuts)
                </label>
                <textarea
                  id="upload-script"
                  className="textarea"
                  value={script}
                  onChange={(e) => setScript(e.target.value)}
                  placeholder="Paste your spoken script here if you don't have a cloud STT key connected yet..."
                />
              </div>

              {uploadError && (
                <div className="badge badge-coral" style={{ padding: "8px 12px", borderRadius: 8 }}>
                  {uploadError}
                </div>
              )}
            </div>
            <div className="modal-foot">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={uploading}
                onClick={() => setUploadOpen(false)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={uploading || !selectedFile}
              >
                {uploading ? (
                  <>
                    <Loader2 size={14} className="spin" />
                    Processing with FFmpeg...
                  </>
                ) : (
                  <>
                    <Scissors size={14} />
                    Ingest &amp; Auto-Edit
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
