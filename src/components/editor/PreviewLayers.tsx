"use client";

import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { groupWordsIntoChunks, mapWordsToOutputTimeline } from "@/lib/captions";
import { PlaybackClock } from "@/lib/playbackClock";
import { formatTime } from "@/lib/presets";
import { CaptionStyleConfig, OverlayItem, Segment, WordToken } from "@/lib/types";

export const Timecode = memo(function Timecode({
  clock,
  duration,
}: {
  clock: PlaybackClock;
  duration: number;
}) {
  const label = useSyncExternalStore(
    clock.subscribe,
    () => formatTime(clock.get()),
    () => formatTime(0)
  );
  return (
    <div className="timecode">
      {label} <span className="timecode-total">/ {formatTime(duration)}</span>
    </div>
  );
});

/** Live captions, grouped and sized by the same rules as the exported MP4. */
export const CaptionPreview = memo(function CaptionPreview({
  clock,
  words,
  segments,
  style,
}: {
  clock: PlaybackClock;
  words: WordToken[];
  segments: Segment[];
  style: CaptionStyleConfig;
}) {
  const entries = useMemo(
    () =>
      groupWordsIntoChunks(mapWordsToOutputTimeline(words, segments), style.wordsPerLine)
        .flatMap((chunk) => chunk.words.map((word, index) => ({ chunk, word, index })))
        .sort((a, b) => a.word.start - b.word.start),
    [words, segments, style.wordsPerLine]
  );

  const active = useSyncExternalStore(
    clock.subscribe,
    () => {
      const t = clock.get();
      let lo = 0;
      let hi = entries.length - 1;
      let found = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (entries[mid].word.start <= t + 0.06) {
          found = mid;
          lo = mid + 1;
        } else hi = mid - 1;
      }
      if (found < 0) return -1;
      const { chunk, word, index } = entries[found];
      // Inside a phrase the word stays lit until the next one starts.
      if (index < chunk.words.length - 1) return found;
      return t <= word.end + 0.14 ? found : -1;
    },
    () => -1
  );

  if (!style.enabled || active < 0 || !entries[active]) return null;
  const { chunk, index } = entries[active];

  return (
    <div
      className="caption-overlay"
      style={{
        top: `${style.positionY * 100}%`,
        // Export uses fontSize * 1.15 on a 1280-high frame, measured as line height.
        fontSize: `${((style.fontSize * 1.15) / 1280 / 1.16) * 100}cqh`,
        fontWeight: style.fontWeight,
      }}
    >
      <span
        className={style.boxBackground ? "caption-box-bg" : ""}
        style={style.boxBackground ? { background: style.boxColor } : undefined}
      >
        {chunk.words.map((w, i) => (
          <span
            key={w.id}
            className={`caption-word${i === index ? " current" : ""}`}
            style={{
              color: i === index ? style.highlightColor : style.textColor,
              // Same outline width as the export: 4.5px on each side at 1280 high.
              WebkitTextStroke: style.boxBackground
                ? undefined
                : `${(9 / 1280) * 100}cqh ${style.outlineColor}`,
            }}
          >
            {style.uppercase ? w.text.toUpperCase() : w.text}
          </span>
        ))}
      </span>
    </div>
  );
});

/** Images and badges on the video. Drag one to place it. */
export const OverlayLayer = memo(function OverlayLayer({
  clock,
  overlays,
  selectedId,
  onSelect,
  onMove,
}: {
  clock: PlaybackClock;
  overlays: OverlayItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onMove: (id: string, x: number, y: number) => void;
}) {
  const visible = useSyncExternalStore(
    clock.subscribe,
    () => {
      const t = clock.get();
      return overlays
        .filter((o) => t >= o.start && t <= o.end)
        .map((o) => o.id)
        .join("|");
    },
    () => ""
  );
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  const grab = useRef({ dx: 0, dy: 0 });
  const ids = visible ? visible.split("|") : [];

  const pointAt = (e: React.PointerEvent<HTMLElement>) => {
    const frame = e.currentTarget.parentElement!.getBoundingClientRect();
    return {
      x: (e.clientX - frame.left) / frame.width,
      y: (e.clientY - frame.top) / frame.height,
    };
  };
  const clamp = (n: number) => Number(Math.max(0.05, Math.min(0.95, n)).toFixed(3));

  return (
    <>
      {overlays
        .filter((o) => ids.includes(o.id))
        .map((ov) => {
          const pos = drag?.id === ov.id ? drag : ov;
          const isBadge = ov.type === "symbol" && ov.srcOrGlyph.length > 1;
          return (
            <div
              key={ov.id}
              className={`live-overlay-item${selectedId === ov.id ? " selected" : ""}`}
              style={{
                left: `${pos.x * 100}%`,
                top: `${pos.y * 100}%`,
                width: ov.type === "image" ? `${Math.round(ov.scale * 100)}%` : undefined,
              }}
              onPointerDown={(e) => {
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                const p = pointAt(e);
                grab.current = { dx: ov.x - p.x, dy: ov.y - p.y };
                onSelect(ov.id);
                setDrag({ id: ov.id, x: ov.x, y: ov.y });
              }}
              onPointerMove={(e) => {
                if (drag?.id !== ov.id) return;
                const p = pointAt(e);
                setDrag({
                  id: ov.id,
                  x: clamp(p.x + grab.current.dx),
                  y: clamp(p.y + grab.current.dy),
                });
              }}
              onPointerUp={() => {
                if (drag && (drag.x !== ov.x || drag.y !== ov.y)) onMove(ov.id, drag.x, drag.y);
                setDrag(null);
              }}
              onPointerCancel={() => setDrag(null)}
            >
              {ov.type === "image" ? (
                <img
                  src={ov.srcOrGlyph}
                  alt={ov.label ?? "Overlay"}
                  draggable={false}
                  style={{ width: "100%", height: "auto", display: "block" }}
                />
              ) : (
                <span
                  className={isBadge ? "live-overlay-badge" : "live-overlay-glyph"}
                  style={{ fontSize: `${6.5 * Math.max(0.3, Math.min(2.2, ov.scale))}cqh` }}
                >
                  {ov.srcOrGlyph}
                </span>
              )}
            </div>
          );
        })}
    </>
  );
});

/** The transcript. Only the words whose look changes re-render during playback. */
export const TranscriptFlow = memo(function TranscriptFlow({
  clock,
  words,
  mode,
  onSeek,
  onToggleCut,
  onSaveText,
}: {
  clock: PlaybackClock;
  words: WordToken[];
  mode: "seek" | "cut" | "edit";
  onSeek: (t: number) => void;
  onToggleCut: (wordId: string) => void;
  onSaveText: (wordId: string, text: string) => void;
}) {
  const [editing, setEditing] = useState<{ id: string; draft: string } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const activeId = useSyncExternalStore(
    clock.subscribe,
    () => {
      const t = clock.get();
      return words.find((w) => t >= w.start - 0.04 && t <= w.end + 0.08)?.id ?? "";
    },
    () => ""
  );

  // Keep the spoken word in view, without moving anything outside the panel.
  useEffect(() => {
    if (!activeId || editing) return;
    const el = rootRef.current?.querySelector<HTMLElement>(".word-chip.active");
    const panel = el?.closest<HTMLElement>(".pane-scroll");
    if (!el || !panel) return;
    const a = el.getBoundingClientRect();
    const b = panel.getBoundingClientRect();
    const offset = a.top - b.top;
    if (clock.get() > 0.2 && (offset < 8 || a.bottom > b.bottom - 24)) {
      panel.scrollTo({ top: panel.scrollTop + offset - b.height * 0.35, behavior: "smooth" });
    }
  }, [activeId, clock, editing]);

  const save = () => {
    if (editing) onSaveText(editing.id, editing.draft);
    setEditing(null);
  };

  const wordAt = (e: React.MouseEvent) => {
    const id = (e.target as HTMLElement).closest<HTMLElement>("[data-word]")?.dataset.word;
    return words.find((w) => w.id === id);
  };

  return (
    <div
      ref={rootRef}
      className={`transcript-flow mode-${mode}`}
      onClick={(e) => {
        const w = wordAt(e);
        if (!w) return;
        if (mode === "edit") setEditing({ id: w.id, draft: w.text });
        else if (mode === "cut" || e.shiftKey) onToggleCut(w.id);
        else onSeek(w.start);
      }}
      onDoubleClick={(e) => {
        const w = wordAt(e);
        if (w && mode === "seek" && !e.shiftKey) onToggleCut(w.id);
      }}
    >
      {words.map((w) =>
        editing?.id === w.id && mode === "edit" ? (
          <input
            key={w.id}
            autoFocus
            aria-label={`Edit word ${w.text}`}
            className="word-inline-input"
            style={{ width: `${Math.max(4, editing.draft.length + 1)}ch` }}
            value={editing.draft}
            onChange={(e) => setEditing({ id: w.id, draft: e.target.value })}
            onBlur={save}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                e.currentTarget.blur();
              } else if (e.key === "Escape") {
                setEditing(null);
              }
            }}
          />
        ) : (
          <WordChip key={w.id} word={w} active={w.id === activeId} mode={mode} />
        )
      )}
    </div>
  );
});

const WordChip = memo(function WordChip({
  word: w,
  active,
  mode,
}: {
  word: WordToken;
  active: boolean;
  mode: "seek" | "cut" | "edit";
}) {
  const cls = [
    "word-chip",
    mode === "edit" ? "edit-mode" : "",
    active ? "active" : "",
    w.isFiller && !w.deleted ? "filler" : "",
    w.deleted ? "deleted" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <button type="button" className={cls} data-word={w.id} title={formatTime(w.start)}>
      {w.text}
    </button>
  );
});
