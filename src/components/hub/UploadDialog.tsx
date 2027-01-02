"use client";

import { useRouter } from "next/navigation";
import { ChevronDown, Loader2, Scissors, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { BRAND_PRESETS, formatBytes } from "@/lib/presets";
import { LibraryClip } from "@/lib/library";
import { Dialog } from "../ui/Dialog";

/** Plain-language summaries of each preset for one uploaded video. */
const STYLES: Record<string, { name?: string; summary: string }> = {
  ugc_snappy: { summary: "Cuts pauses, filler words and repeats. Bold captions." },
  affiliate_cta: { summary: "Fastest pace, with captions two words at a time." },
  editorial_review: { summary: "Cuts long pauses only. Captions on a dark box." },
  raw_minimal: { summary: "Light cleanup, with small captions." },
  merge_full_clips: { name: "Keep everything", summary: "No cuts. Captions only." },
};
const STYLE_ORDER = Object.keys(STYLES);
const PRESETS = [...BRAND_PRESETS].sort(
  (a, b) => (STYLE_ORDER.indexOf(a.id) + 99) % 99 - ((STYLE_ORDER.indexOf(b.id) + 99) % 99)
);

/** Sends the form and reports how much of the file has left the device. */
function postWithProgress(
  form: FormData,
  onSent: (fraction: number) => void
): Promise<{ ok: boolean; data: { error?: string; project?: { id: string } } }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/projects");
    xhr.responseType = "json";
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onSent(e.loaded / e.total);
    };
    xhr.upload.onload = () => onSent(1);
    xhr.onload = () =>
      resolve({ ok: xhr.status >= 200 && xhr.status < 300, data: xhr.response ?? {} });
    xhr.onerror = () => reject(new Error("network"));
    xhr.send(form);
  });
}

export function UploadDialog({
  file,
  onChangeFile,
  onClose,
}: {
  file: File;
  onChangeFile: () => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const [title, setTitle] = useState(() =>
    file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ")
  );
  const [presetId, setPresetId] = useState("ugc_snappy");
  const [script, setScript] = useState("");
  const [scriptOpen, setScriptOpen] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState<number | null>(null);
  const [serverProgress, setServerProgress] = useState(0);
  const videoRef = useRef<HTMLVideoElement>(null);
  const busy = sent !== null;
  const processing = sent === 1;

  useEffect(() => {
    const url = URL.createObjectURL(file);
    if (videoRef.current) videoRef.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // The upload request answers only when editing is done, so read real progress from the library.
  useEffect(() => {
    if (!processing) return;
    const since = Date.now() - 10 * 60 * 1000;
    const id = setInterval(async () => {
      try {
        const res = await fetch("/api/projects?view=library");
        const clips: LibraryClip[] = (await res.json()).clips ?? [];
        const mine = clips.find(
          (c) =>
            c.status === "processing" &&
            c.originalFilename === file.name &&
            new Date(c.createdAt).getTime() > since
        );
        if (mine) setServerProgress(mine.progress);
      } catch {
        // Progress is a nicety; the upload itself reports failures.
      }
    }, 1000);
    return () => clearInterval(id);
  }, [processing, file.name]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError("");
    setSent(0);
    setServerProgress(0);
    const fd = new FormData();
    fd.append("file", file);
    fd.append("title", title);
    fd.append("script", script);
    fd.append("brandPresetId", presetId);
    try {
      const { ok, data } = await postWithProgress(fd, setSent);
      if (ok && data.project) {
        router.push(`/editor/${data.project.id}`);
        return;
      }
      setError(data.error ?? "The upload didn't work. Try again.");
    } catch {
      setError("The connection dropped. Check your internet and try again.");
    }
    setSent(null);
  };

  const percent = Math.round(processing ? serverProgress : (sent ?? 0) * 100);

  return (
    <Dialog label="New video" locked={busy} sheet onClose={onClose}>
      <form className="modal-card upload-card" onSubmit={submit}>
        <div className="modal-head">
          <h2>New video</h2>
          <button
            type="button"
            className="btn btn-ghost btn-icon touch-icon"
            aria-label="Close"
            disabled={busy}
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <div className="upload-file">
            <video ref={videoRef} muted playsInline preload="metadata" aria-hidden />
            <div className="field min-w-0">
              <label htmlFor="upload-title">Name</label>
              <input
                id="upload-title"
                className="input touch-input"
                value={title}
                disabled={busy}
                onChange={(e) => setTitle(e.target.value)}
              />
              <div className="upload-file-meta">
                <span>{formatBytes(file.size)}</span>
                {!busy && (
                  <button type="button" className="link-btn" onClick={onChangeFile}>
                    Change video
                  </button>
                )}
              </div>
            </div>
          </div>

          {busy ? (
            <div className="upload-progress" aria-live="polite">
              <strong>{processing ? "Making your first cut" : "Uploading"}</strong>
              <span
                className="progress-track"
                role="progressbar"
                aria-label={processing ? "Editing progress" : "Upload progress"}
                aria-valuenow={percent}
              >
                <span className="progress-fill" style={{ width: `${Math.max(3, percent)}%` }} />
              </span>
              <span className="upload-progress-note">
                {processing
                  ? "The editor opens by itself when it's ready."
                  : `${percent}% sent. Keep this page open.`}
              </span>
            </div>
          ) : (
            <>
              <fieldset className="style-picker">
                <legend>Editing style</legend>
                {PRESETS.map((p) => (
                  <label key={p.id} className="style-option">
                    <input
                      type="radio"
                      name="upload-preset"
                      value={p.id}
                      checked={presetId === p.id}
                      onChange={() => setPresetId(p.id)}
                    />
                    <span>
                      <strong>{STYLES[p.id]?.name ?? p.name}</strong>
                      <span>{STYLES[p.id]?.summary ?? p.description}</span>
                    </span>
                  </label>
                ))}
              </fieldset>

              <div className="upload-script">
                <button
                  type="button"
                  className="upload-script-toggle"
                  aria-expanded={scriptOpen}
                  onClick={() => setScriptOpen((o) => !o)}
                >
                  <span>
                    Add your script <em>Optional. Makes captions more accurate.</em>
                  </span>
                  <ChevronDown size={16} className={scriptOpen ? "flip" : ""} />
                </button>
                {scriptOpen && (
                  <textarea
                    id="upload-script"
                    aria-label="Script"
                    className="textarea"
                    autoFocus
                    value={script}
                    onChange={(e) => setScript(e.target.value)}
                    placeholder="Paste the words you say in the video"
                  />
                )}
              </div>
            </>
          )}

          {error && (
            <div className="inline-alert error" role="alert">
              {error}
            </div>
          )}
        </div>

        <div className="modal-foot">
          <button type="submit" className="btn btn-primary btn-lg upload-submit" disabled={busy}>
            {busy ? <Loader2 size={16} className="spin" /> : <Scissors size={16} />}
            {busy ? (processing ? "Editing" : "Uploading") : "Create first cut"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
