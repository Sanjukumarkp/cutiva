"use client";

import { useRouter } from "next/navigation";
import {
  Camera,
  FlipHorizontal,
  Loader2,
  Play,
  RotateCcw,
  Square,
  Upload,
  Video,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { BRAND_PRESETS } from "@/lib/presets";

const SAMPLE_SCRIPT = `Stop scrolling if your skin feels dull every morning.

I tried this amber glass vitamin C serum for thirty days straight, and the glow is honestly unreal.

It absorbs in five seconds with zero sticky feeling, layers right under SPF, and my dark spots look way softer.

Grab yours with the affiliate link below before the restock sells out!`;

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

  const [script, setScript] = useState(SAMPLE_SCRIPT);
  const [title, setTitle] = useState("Teleprompter UGC Take");
  const [presetId, setPresetId] = useState("ugc_snappy");
  const [speed, setSpeed] = useState(38); // px/sec
  const [fontSize, setFontSize] = useState(28);
  const [mirrored, setMirrored] = useState(true);
  const [scrolling, setScrolling] = useState(false);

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
        "No camera/mic access detected in this browser session. You can still rehearse the scrolling script or attach a recorded video file below."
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
    }
  };

  const wordCount = script.trim() ? script.trim().split(/\s+/).length : 0;
  const estSeconds = Math.max(1, Math.round((wordCount / 145) * 60));

  return (
    <div className="tele-layout">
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
              <div className="tele-perm-title">Camera Ready When You Are</div>
              <p className="tele-perm-sub">
                {cameraError ||
                  "Script floats right below your lens for natural eye contact."}
              </p>
              <button
                type="button"
                className="btn btn-primary touch-btn"
                onClick={() => void startCamera()}
              >
                <Video size={15} />
                Enable Camera &amp; Mic
              </button>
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

        <div className="tele-controls-bar">
          {!recordedUrl ? (
            <>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setMirrored((m) => !m)}
                title="Mirror camera"
              >
                <FlipHorizontal size={14} />
                Mirror
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={resetScroll}
              >
                <RotateCcw size={14} />
                Top
              </button>
              {recording ? (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={stopRecording}
                >
                  <span className="rec-dot" />
                  Stop ({recSeconds}s)
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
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
                  className="btn btn-secondary btn-sm"
                  onClick={() => setScrolling((s) => !s)}
                >
                  {scrolling ? <Square size={12} /> : <Play size={12} />}
                  {scrolling ? "Stop" : "Scroll"}
                </button>
              )}
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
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
                className="btn btn-primary btn-sm"
                disabled={uploading}
                onClick={() => void sendToEditor()}
              >
                {uploading ? (
                  <>
                    <Loader2 size={14} />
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
      </section>

      <aside className="panel-card">
        <div className="tele-side-head">
          <h1 style={{ fontSize: 17, fontWeight: 700 }}>Script</h1>
          <span className="badge badge-neutral mono-badge">
            {wordCount} words · ~{estSeconds}s
          </span>
        </div>

        <div className="field">
          <label htmlFor="tele-title">Take Title</label>
          <input
            id="tele-title"
            className="input touch-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="tele-script">Script</label>
          <textarea
            id="tele-script"
            className="textarea"
            style={{ minHeight: 160 }}
            value={script}
            onChange={(e) => setScript(e.target.value)}
          />
        </div>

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

        <div className="field">
          <label htmlFor="tele-preset">Auto-Edit Preset After Recording</label>
          <select
            id="tele-preset"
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

        <div style={{ borderTop: "1px solid var(--border)", paddingTop: 14 }}>
          <label className="btn btn-secondary btn-sm touch-btn" style={{ width: "100%", cursor: "pointer" }}>
            <Upload size={14} />
            Or Import Recorded Take w/ This Script
            <input
              type="file"
              accept="video/*"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void sendToEditor(f);
              }}
            />
          </label>
        </div>

        {uploadError && (
          <div className="badge badge-coral" style={{ padding: "8px 12px", borderRadius: 8 }}>
            {uploadError}
          </div>
        )}
      </aside>
    </div>
  );
}
