"use client";

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Minus, Plus, RotateCcw, Scissors, SplitSquareHorizontal } from "lucide-react";
import { PlaybackClock } from "@/lib/playbackClock";
import { FILMSTRIP_FRAMES, formatTime } from "@/lib/presets";
import { trimBounds } from "@/lib/timelineOps";
import { Segment } from "@/lib/types";

interface Props {
  clock: PlaybackClock;
  duration: number;
  segments: Segment[];
  peaks: number[];
  filmstripUrl: string;
  selectedId: string | null;
  visibleOnMobile: boolean;
  onSelect: (id: string | null) => void;
  onSeek: (t: number) => void;
  onToggle: (id: string) => void;
  onTrim: (id: string, edge: "start" | "end", t: number) => void;
  onSplit: () => void;
}

const REASON_LABELS: Record<string, string> = {
  silence: "Pause",
  filler: "Filler",
  retake: "Retake",
  manual_cut: "Cut",
};
const TICK_STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];

/** Mirrored waveform outline in a viewBox one unit wide per peak. */
function waveformPath(peaks: number[]): string {
  const top = peaks.map((p, i) => `L${i + 0.5} ${(50 - p * 44).toFixed(1)}`);
  const bottom = peaks.map((p, i) => `L${i + 0.5} ${(50 + p * 44).toFixed(1)}`).reverse();
  return `M0 50${top.join("")}L${peaks.length} 50${bottom.join("")}Z`;
}

/** Repeats the nearest frame at a fixed size, so zooming never stretches pictures. */
const Filmstrip = memo(function Filmstrip({ url, width }: { url: string; width: number }) {
  const count = Math.max(1, Math.ceil(width / Math.max(52, width / 400)));
  return (
    <div className="filmstrip" aria-hidden>
      {Array.from({ length: count }, (_, i) => {
        const frame = Math.min(
          FILMSTRIP_FRAMES - 1,
          Math.floor(((i + 0.5) / count) * FILMSTRIP_FRAMES)
        );
        return (
          <span
            key={i}
            style={{
              backgroundImage: `url("${url}")`,
              backgroundPosition: `${(frame / (FILMSTRIP_FRAMES - 1)) * 100}% 50%`,
            }}
          />
        );
      })}
    </div>
  );
});

export const TimelineDock = memo(function TimelineDock({
  clock,
  duration: dur,
  segments,
  peaks,
  filmstripUrl,
  selectedId,
  visibleOnMobile,
  onSelect,
  onSeek,
  onToggle,
  onTrim,
  onSplit,
}: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const playedRef = useRef<SVGSVGElement>(null);
  const scrubbing = useRef(false);
  const [viewWidth, setViewWidth] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [trim, setTrim] = useState<{ id: string; edge: "start" | "end"; t: number } | null>(null);

  // Full zoom shows about 8 seconds, however long the video is.
  const maxZoom = Math.max(3, Math.ceil(dur / 8));
  const width = Math.max(1, viewWidth * zoom);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const style = getComputedStyle(el);
      setViewWidth(
        Math.max(0, el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight))
      );
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Move the playhead straight on the DOM node: no React work per frame.
  useEffect(() => {
    const paint = () => {
      const x = Math.min(1, clock.get() / dur) * width;
      if (playheadRef.current) playheadRef.current.style.transform = `translateX(${x}px)`;
      if (playedRef.current) {
        playedRef.current.style.clipPath = `inset(0 ${Math.max(0, width - x)}px 0 0)`;
      }
      const scroller = scrollRef.current;
      if (scroller && zoom > 1 && !scrubbing.current) {
        const view = scroller.clientWidth;
        if (x < scroller.scrollLeft || x > scroller.scrollLeft + view) {
          scroller.scrollLeft = x - view * 0.15;
        }
      }
    };
    paint();
    return clock.subscribe(paint);
  }, [clock, dur, width, zoom]);

  // Zoom around the playhead so the spot being edited stays in place.
  const prevWidth = useRef(0);
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (scroller && prevWidth.current > 1 && width > 1) {
      const ratio = Math.min(1, clock.get() / dur);
      scroller.scrollLeft += ratio * (width - prevWidth.current);
    }
    prevWidth.current = width;
  }, [clock, dur, width]);

  const ticks = useMemo(() => {
    const step = TICK_STEPS.find((s) => (s / dur) * width >= 62) ?? 900;
    const out: number[] = [];
    for (let t = 0; t <= dur; t += step) out.push(t);
    return out;
  }, [dur, width]);

  const path = useMemo(() => waveformPath(peaks.length ? peaks : Array(120).fill(0.2)), [peaks]);
  const peakCount = peaks.length || 120;

  const timeAt = (clientX: number) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) * dur;
  };

  const shown = trim
    ? segments.map((s) =>
        s.id === trim.id
          ? { ...s, [trim.edge === "start" ? "sourceStart" : "sourceEnd"]: trim.t }
          : s
      )
    : segments;
  const selected = segments.find((s) => s.id === selectedId) ?? null;

  const handle = (seg: Segment, edge: "start" | "end") => (
    <span
      className={`trim-handle ${edge}`}
      aria-hidden
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        setTrim({ id: seg.id, edge, t: edge === "start" ? seg.sourceStart : seg.sourceEnd });
      }}
      onPointerMove={(e) => {
        if (!trim) return;
        const b = trimBounds(segments, seg.id, edge);
        if (!b) return;
        const t = Math.max(b.min, Math.min(b.max, timeAt(e.clientX)));
        setTrim({ id: seg.id, edge, t });
        onSeek(edge === "start" ? t : Math.max(0, t - 0.04));
      }}
      onPointerUp={() => {
        if (trim) onTrim(trim.id, trim.edge, trim.t);
        setTrim(null);
      }}
      onPointerCancel={() => setTrim(null)}
      onClick={(e) => e.stopPropagation()}
    />
  );

  return (
    <div className={`timeline-dock${visibleOnMobile ? " mobile-visible" : ""}`}>
      <div className="timeline-toolbar">
        <div className="timeline-tools">
          <button
            type="button"
            className="tool-btn"
            onClick={onSplit}
            title="Split the clip at the playhead (S)"
          >
            <SplitSquareHorizontal size={15} />
            Split
          </button>
          <button
            type="button"
            className={`tool-btn${selected && !selected.enabled ? " restore" : ""}`}
            disabled={!selected}
            onClick={() => selected && onToggle(selected.id)}
            title={
              selected
                ? selected.enabled
                  ? "Cut the selected clip (Delete)"
                  : "Put this footage back"
                : "Select a clip first"
            }
          >
            {selected && !selected.enabled ? <RotateCcw size={15} /> : <Scissors size={15} />}
            {selected && !selected.enabled ? "Restore clip" : "Cut clip"}
          </button>
          <span className="timeline-hint">
            {trim
              ? `Trimming to ${formatTime(trim.t)}`
              : selected
                ? `${selected.enabled ? "Kept" : REASON_LABELS[selected.reason] ?? "Cut"} · ${formatTime(selected.sourceStart)} to ${formatTime(selected.sourceEnd)}`
                : "Select a clip, then drag its edges to trim"}
          </span>
        </div>
        <div className="timeline-zoom">
          <button
            type="button"
            className="tool-btn icon"
            aria-label="Zoom out"
            disabled={zoom <= 1}
            onClick={() => setZoom((z) => Math.max(1, z / 1.5))}
          >
            <Minus size={15} />
          </button>
          <input
            type="range"
            aria-label="Timeline zoom"
            min={1}
            max={maxZoom}
            step={0.1}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
          />
          <button
            type="button"
            className="tool-btn icon"
            aria-label="Zoom in"
            disabled={zoom >= maxZoom}
            onClick={() => setZoom((z) => Math.min(maxZoom, z * 1.5))}
          >
            <Plus size={15} />
          </button>
        </div>
      </div>

      <div className="timeline-scroll" ref={scrollRef}>
        <div
          className="timeline-canvas"
          ref={canvasRef}
          style={{ width: `${width}px` }}
          onPointerDown={(e) => {
            // On touch, only the ruler scrubs, so a swipe on the clips can scroll.
            const inRuler = (e.target as HTMLElement).closest(".timeline-ruler");
            if (e.button !== 0 || (e.pointerType === "touch" && !inRuler)) return;
            scrubbing.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            onSeek(timeAt(e.clientX));
          }}
          onPointerMove={(e) => {
            if (scrubbing.current) onSeek(timeAt(e.clientX));
          }}
          onPointerUp={() => {
            scrubbing.current = false;
          }}
          onPointerCancel={() => {
            scrubbing.current = false;
          }}
          onClick={(e) => {
            if (e.detail === 0) return; // keyboard click, handled by the clip itself
            const t = timeAt(e.clientX);
            onSeek(t);
            const rect = canvasRef.current!.getBoundingClientRect();
            if (e.clientY - rect.top > 22) {
              onSelect(segments.find((s) => t >= s.sourceStart && t < s.sourceEnd)?.id ?? null);
            }
          }}
          onDoubleClick={(e) => {
            const t = timeAt(e.clientX);
            const seg = segments.find((s) => t >= s.sourceStart && t < s.sourceEnd);
            if (seg) onToggle(seg.id);
          }}
        >
          <div className="timeline-ruler">
            {ticks.map((t) => (
              <div
                key={t}
                className={`ruler-tick${(t / dur) * width > width - 44 ? " last" : ""}`}
                style={{ left: `${(t / dur) * 100}%` }}
              >
                {formatTime(t).replace(/\.0$/, "")}
              </div>
            ))}
          </div>

          <div className="timeline-track">
            <Filmstrip url={filmstripUrl} width={width} />
            <div className="waveform-track">
              <svg viewBox={`0 0 ${peakCount} 100`} preserveAspectRatio="none" aria-hidden>
                <path d={path} />
              </svg>
              <svg
                ref={playedRef}
                className="played"
                viewBox={`0 0 ${peakCount} 100`}
                preserveAspectRatio="none"
                aria-hidden
              >
                <path d={path} />
              </svg>
            </div>

            {shown.map((seg) => {
              const len = seg.sourceEnd - seg.sourceStart;
              const px = (len / dur) * width;
              const isSelected = seg.id === selectedId;
              return (
                <button
                  key={seg.id}
                  type="button"
                  className={`seg-block ${seg.enabled ? "enabled" : "cut"}${isSelected ? " selected" : ""}`}
                  style={{
                    left: `${(seg.sourceStart / dur) * 100}%`,
                    width: `${Math.max(0.15, (len / dur) * 100)}%`,
                  }}
                  aria-pressed={isSelected}
                  aria-label={`${seg.enabled ? "Kept clip" : "Cut section"}, ${formatTime(seg.sourceStart)} to ${formatTime(seg.sourceEnd)}`}
                  onClick={(e) => {
                    if (e.detail !== 0) return;
                    e.stopPropagation();
                    onSelect(seg.id);
                    onSeek(seg.sourceStart);
                  }}
                >
                  {px >= 44 && (
                    <span className="seg-label">
                      {seg.enabled
                        ? `${len.toFixed(1)}s`
                        : seg.label ?? REASON_LABELS[seg.reason] ?? "Cut"}
                    </span>
                  )}
                  {isSelected && seg.enabled && (px >= 16 || trim?.id === seg.id) && (
                    <>
                      {handle(seg, "start")}
                      {handle(seg, "end")}
                    </>
                  )}
                </button>
              );
            })}
          </div>

          <div className="playhead-line" ref={playheadRef}>
            <span className="playhead-cap" />
          </div>
        </div>
      </div>
    </div>
  );
});
