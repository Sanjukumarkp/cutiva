"use client";

import { useRouter } from "next/navigation";
import {
  Camera,
  ChevronDown,
  ChevronUp,
  FileText,
  FlipHorizontal,
  Loader2,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Upload,
  Video,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { BRAND_PRESETS, CAPTION_PRESETS } from "@/lib/presets";

const SAMPLE_SCRIPT = `Stop scrolling if your skin feels dull every morning.

I tried this amber glass vitamin C serum for thirty days straight, and the glow is honestly unreal.

It absorbs in five seconds with zero sticky feeling, layers right under SPF, and my dark spots look way softer.

Grab yours with the affiliate link below before the restock sells out!`;

function getPresetAccent(captionPresetId: string): string {
  const found = CAPTION_PRESETS.find((c) => c.id === captionPresetId);
  return found?.style.highlightColor ?? "#f59e0b";
}

function getPresetShortDesc(id: string): string {
  switch (id) {
    case "ugc_snappy":
      return "Tight 0.35s trim · bold amber captions";
    case "editorial_review":
      return "Natural 0.55s pauses · pill captions";
    case "affiliate_cta":
      return "Fast pacing · 2-word punch captions";
    case "raw_minimal":
      return "Light silence cleanup · subtle captions";
    case "merge_full_clips":
      return "Keep 100% of clip · no trimming";
    default:
      return "Auto-cut + captions";
  }
}

export function TeleprompterStudio() {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
  const offsetRef = useRef(0);
  const lastTsRef = useRef<number | null>(null);
  const videoFileInputRef = useRef<HTMLInputElement>(null);
  const scriptFileInputRef = useRef<HTMLInputElement>(null);

  const [script, setScript] = useState(SAMPLE_SCRIPT);
  const [title, setTitle] = useState("Teleprompter UGC Take");
  const [presetId, setPresetId] = useState("ugc_snappy");
  const [speed, setSpeed] = useState(38); // px/sec
  const [fontSize, setFontSize] = useState(28);
  const [mirrored, setMirrored] = useState(true);
  const [scrolling, setScrolling] = useState(false);
  const [showDisplayControls, setShowDisplayControls] = useState(false);
  const [videoDragging, setVideoDragging] = useState(false);

  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [countdown, setCountdown] = useState<number | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedUrl, setRecordedUrl] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [recSeconds, setRecSeconds] = useState(0);

  const startCamera = async () => {
    setCameraError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 1080 }, height: { ideal: 1920 } },
        audio: true,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      setCameraReady(true);
    } catch {
      setCameraError(
        "No camera/mic access detected in this browser. Rehearse your script here, or import a recorded video file."
      );
      setCameraReady(false);
    }
  };

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (recordedUrl) URL.revokeObjectURL(recordedUrl);
    };
  }, [recordedUrl]);

  // Smooth teleprompter auto-scroll loop
  useEffect(() => {
    if (!scrolling) {
      lastTsRef.current = null;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      return;
    }
    const tick = (ts: number) => {
      if (lastTsRef.current === null) lastTsRef.current = ts;
      const dt = (ts - lastTsRef.current) / 1000;
      lastTsRef.current = ts;
      offsetRef.current += speed * dt;
      if (scrollRef.current) {
        scrollRef.current.style.transform = `translateY(-${offsetRef.current}px)`;
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [scrolling, speed]);

  useEffect(() => {
    if (!recording) return;
    const id = setInterval(() => setRecSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [recording]);

  const resetScroll = () => {
    offsetRef.current = 0;
    if (scrollRef.current) {
      scrollRef.current.style.transform = "translateY(0px)";
    }
  };

  const beginRecording = () => {
    if (!streamRef.current) return;
    chunksRef.current = [];
    setRecordedBlob(null);
    if (recordedUrl) {
      URL.revokeObjectURL(recordedUrl);
      setRecordedUrl("");
    }
    setRecSeconds(0);
    resetScroll();

    const mr = new MediaRecorder(streamRef.current, {
      mimeType: MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
        ? "video/webm;codecs=vp9,opus"
        : "video/webm",
    });
    mr.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunksRef.current.push(ev.data);
    };
    mr.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: "video/webm" });
      setRecordedBlob(blob);
      setRecordedUrl(URL.createObjectURL(blob));
      setScrolling(false);
    };
    recorderRef.current = mr;
    mr.start(250);
    setRecording(true);
    setScrolling(true);
  };

  const handleStartWithCountdown = () => {
    if (!cameraReady) {
      setScrolling((s) => !s);
      return;
    }
    let c = 3;
    setCountdown(c);
    const timer = setInterval(() => {
      c -= 1;
      if (c <= 0) {
        clearInterval(timer);
        setCountdown(null);
        beginRecording();
      } else {
        setCountdown(c);
      }
    }, 800);
  };

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
    setRecording(false);
    setScrolling(false);
  };

  const handleImportScriptFile = async (file: File | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      if (text.trim()) {
        setScript(text.trim());
        if (title === "Teleprompter UGC Take" || !title.trim()) {
          setTitle(file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " "));
        }
        resetScroll();
      }
    } catch {
      setUploadError("Could not read script file.");
    } finally {
      if (scriptFileInputRef.current) scriptFileInputRef.current.value = "";
    }
  };

  const sendToEditor = async (fileOverride?: File) => {
    const file =
      fileOverride ??
      (recordedBlob
        ? new File([recordedBlob], `teleprompter_${Date.now()}.webm`, {
            type: recordedBlob.type || "video/webm",
          })
        : null);
    if (!file) return;
    setUploading(true);
    setUploadError("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("title", title || "Teleprompter UGC Take");
      fd.append("script", script);
      fd.append("brandPresetId", presetId);
      fd.append("sourceType", "teleprompter");

      const res = await fetch("/api/projects", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        setUploadError(data.error ?? "Upload failed.");
        return;
      }
      router.push(`/editor/${data.project.id}`);
    } catch {
      setUploadError("Network error while sending take to editor.");
    } finally {
      setUploading(false);
      if (videoFileInputRef.current) videoFileInputRef.current.value = "";
    }
  };

  const wordCount = script.trim() ? script.trim().split(/\s+/).length : 0;
  const estSeconds = Math.max(1, Math.round((wordCount / 145) * 60));

  return (
    <div className="tele-layout">
      {/* Hidden file inputs shared by stage + right panel */}
      <input
        ref={videoFileInputRef}
        type="file"
        accept="video/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void sendToEditor(f);
        }}
      />
      <input
        ref={scriptFileInputRef}
        type="file"
        accept=".txt,.md,.srt,text/plain"
        hidden
        onChange={(e) => {
          void handleImportScriptFile(e.target.files?.[0] ?? null);
        }}
      />

      {/* Left: Camera Viewfinder Stage + Prompter Playback Controls */}
      <section className="tele-stage-col">
        <div className="tele-stage">
          {!recordedUrl && (
            <>
              <span className="vf-corner vf-tl" aria-hidden="true" />
              <span className="vf-corner vf-tr" aria-hidden="true" />
              <span className="vf-corner vf-bl" aria-hidden="true" />
              <span className="vf-corner vf-br" aria-hidden="true" />
              <div className={`tele-tally${recording ? " recording" : ""}`}>
                <span className="tele-tally-dot" />
                <span>
                  {recording
                    ? `REC ${String(Math.floor(recSeconds / 60)).padStart(2, "0")}:${String(recSeconds % 60).padStart(2, "0")}`
                    : cameraReady
                      ? "LIVE"
                      : scrolling
                        ? "REHEARSE"
                        : "STANDBY"}
                </span>
              </div>
            </>
          )}

          {recordedUrl ? (
            <video src={recordedUrl} controls playsInline className="tele-video" />
          ) : (
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              className={`tele-video${mirrored ? " mirrored" : ""}`}
              style={{ opacity: cameraReady ? 1 : 0.14 }}
            />
          )}

          {!cameraReady && !recordedUrl && !scrolling && (
            <div className="tele-permission-card">
              <span className="tele-cam-ring">
                <Camera size={22} />
              </span>
              <div className="tele-perm-title">Record Live or Import Video</div>
              <p className="tele-perm-sub">
                {cameraError ||
                  "Script floats right below your lens — or upload a pre-recorded take."}
              </p>
              <div className="tele-perm-actions">
                <button
                  type="button"
                  className="btn btn-primary touch-btn"
                  onClick={() => void startCamera()}
                >
                  <Video size={15} />
                  Enable Camera
                </button>
                <button
                  type="button"
                  className="btn btn-secondary touch-btn"
                  disabled={uploading}
                  onClick={() => videoFileInputRef.current?.click()}
                >
                  {uploading ? <Loader2 size={14} className="spin" /> : <Upload size={14} />}
                  Import Video
                </button>
              </div>
            </div>
          )}

          {!recordedUrl && (cameraReady || scrolling) && (
            <div className="tele-overlay" aria-label="Teleprompter script overlay">
              <div className="tele-focus-line" />
              <div
                ref={scrollRef}
                className="tele-scroll-inner"
                style={{ fontSize: `${fontSize}px` }}
              >
                {script.split(/\n+/).map((para, i) => (
                  <p key={i} style={{ marginBottom: 24 }}>
                    {para}
                  </p>
                ))}
              </div>
            </div>
          )}

          {countdown !== null && <div className="tele-countdown">{countdown}</div>}
        </div>

        {/* Transport & Prompter Controls Bar (belongs right beneath the stage) */}
        <div className="tele-dock-wrap">
          <div className="tele-controls-bar">
            {!recordedUrl ? (
              <>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm touch-btn"
                  onClick={() => setMirrored((m) => !m)}
                  title="Mirror camera"
                >
                  <FlipHorizontal size={14} />
                  Mirror
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm touch-btn"
                  onClick={resetScroll}
                >
                  <RotateCcw size={14} />
                  Top
                </button>
                {recording ? (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm touch-btn"
                    onClick={stopRecording}
                  >
                    <span className="rec-dot" />
                    Stop ({recSeconds}s)
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm touch-btn"
                    id="tele-start-btn"
                    onClick={handleStartWithCountdown}
                  >
                    <Play size={14} />
                    {cameraReady
                      ? "Record Take"
                      : scrolling
                        ? "Pause Scroll"
                        : "Rehearse Scroll"}
                  </button>
                )}
                {cameraReady && !recording && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm touch-btn"
                    onClick={() => setScrolling((s) => !s)}
                  >
                    {scrolling ? <Square size={12} /> : <Play size={12} />}
                    {scrolling ? "Stop" : "Scroll"}
                  </button>
                )}
                <button
                  type="button"
                  className={`btn btn-ghost btn-sm touch-btn${showDisplayControls ? " active-chip" : ""}`}
                  aria-expanded={showDisplayControls}
                  onClick={() => setShowDisplayControls((v) => !v)}
                >
                  <SlidersHorizontal size={14} />
                  Text
                  {showDisplayControls ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm touch-btn"
                  onClick={() => {
                    setRecordedBlob(null);
                    URL.revokeObjectURL(recordedUrl);
                    setRecordedUrl("");
                    resetScroll();
                  }}
                >
                  <RotateCcw size={14} />
                  Retake
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm touch-btn"
                  disabled={uploading}
                  onClick={() => void sendToEditor()}
                >
                  {uploading ? (
                    <>
                      <Loader2 size={14} className="spin" />
                      Sending…
                    </>
                  ) : (
                    <>
                      <Upload size={14} />
                      Send Take + Script to AI Editor
                    </>
                  )}
                </button>
              </>
            )}
          </div>

          {/* Inline Prompter Display Settings (Speed & Size directly below stage) */}
          {showDisplayControls && !recordedUrl && (
            <div className="tele-display-strip">
              <div className="range-row">
                <div className="range-label">
                  <span>Scroll speed</span>
                  <span>{speed} px/s</span>
                </div>
                <input
                  type="range"
                  min={16}
                  max={96}
                  step={2}
                  value={speed}
                  onChange={(e) => setSpeed(Number(e.target.value))}
                />
              </div>

              <div className="range-row">
                <div className="range-label">
                  <span>Text size</span>
                  <span>{fontSize}px</span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={44}
                  step={2}
                  value={fontSize}
                  onChange={(e) => setFontSize(Number(e.target.value))}
                />
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Right: Creator Setup Panel (Title -> Script -> Import -> Editing Style) */}
      <aside className="panel-card tele-side-panel">
        <div className="tele-side-head">
          <h1 style={{ fontSize: 18, fontWeight: 700, letterSpacing: "-0.02em" }}>
            Script &amp; Take
          </h1>
          <span className="badge badge-neutral mono-badge">
            {wordCount} words · ~{estSeconds}s
          </span>
        </div>

        {/* 1. Take Title */}
        <div className="field">
          <label htmlFor="tele-title">Take Title</label>
          <input
            id="tele-title"
            className="input touch-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Serum Review Take 1"
          />
        </div>

        {/* 2. Script + Import .txt helper right in the header */}
        <div className="field">
          <div className="tele-field-head">
            <label htmlFor="tele-script">Script</label>
            <div className="tele-script-tools">
              <button
                type="button"
                className="mini-text-btn"
                id="btn-import-script"
                onClick={() => scriptFileInputRef.current?.click()}
              >
                <FileText size={12} />
                Import .txt
              </button>
              <button
                type="button"
                className="mini-text-btn"
                onClick={() => {
                  setScript(SAMPLE_SCRIPT);
                  resetScroll();
                }}
              >
                Sample
              </button>
              {script.trim() && (
                <button
                  type="button"
                  className="mini-text-btn muted"
                  onClick={() => {
                    setScript("");
                    resetScroll();
                  }}
                >
                  Clear
                </button>
              )}
            </div>
          </div>
          <textarea
            id="tele-script"
            className="textarea tele-script-box"
            value={script}
            onChange={(e) => setScript(e.target.value)}
            placeholder="Type or paste your talking-head script, or click Import .txt above…"
          />
        </div>

        {/* 3. Prominent Import Recorded Video Card (right after Script — impossible to miss!) */}
        <div
          className={`tele-import-card${videoDragging ? " dragging" : ""}`}
          onClick={() => !uploading && videoFileInputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setVideoDragging(true);
          }}
          onDragLeave={() => setVideoDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setVideoDragging(false);
            const f = e.dataTransfer.files?.[0];
            if (f) void sendToEditor(f);
          }}
          role="button"
          tabIndex={0}
          id="tele-import-video-btn"
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              if (!uploading) videoFileInputRef.current?.click();
            }
          }}
          aria-label="Import already-recorded video with this script"
        >
          <span className="tele-import-icon">
            {uploading ? <Loader2 size={18} className="spin" /> : <Upload size={18} />}
          </span>
          <div className="tele-import-copy">
            <strong>
              {uploading ? "Uploading to AI Editor…" : "Import Recorded Video"}
            </strong>
            <span>Drop or tap MP4 / MOV / WebM · attaches this script</span>
          </div>
        </div>

        {uploadError && (
          <div className="inline-alert error" role="alert">
            {uploadError}
          </div>
        )}

        {/* 4. Visual Editing Style Picker (replaces cryptic dropdown) */}
        <div className="field">
          <label>Editing Style After Recording / Import</label>
          <div className="preset-list" role="radiogroup" aria-label="Editing Style">
            {BRAND_PRESETS.map((pr) => {
              const active = presetId === pr.id;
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
                    style={{ background: getPresetAccent(pr.captionPresetId) }}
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
      </aside>
    </div>
  );
}
