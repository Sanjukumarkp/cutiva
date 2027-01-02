"use client";

import Link from "next/link";
import { AlertTriangle, Download, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { LibraryClip } from "@/lib/library";

function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function editedAgo(iso: string): string {
  const then = new Date(iso);
  const min = Math.floor((Date.now() - then.getTime()) / 60000);
  if (!Number.isFinite(min)) return "";
  if (min < 1) return "Edited just now";
  if (min < 60) return `Edited ${min} min ago`;
  if (min < 24 * 60) return `Edited ${Math.floor(min / 60)} hr ago`;
  if (min < 48 * 60) return "Edited yesterday";
  return `Edited ${then.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}

export function ClipCard({ clip, onDelete }: { clip: LibraryClip; onDelete: () => void }) {
  const working = clip.status === "processing" || clip.status === "uploading";
  const failed = clip.status === "error";
  const href = `/editor/${clip.id}`;
  const shorter =
    clip.duration > 0 && clip.finalDuration < clip.duration - 0.1
      ? Math.round((1 - clip.finalDuration / clip.duration) * 100)
      : 0;

  const thumb = (
    <>
      {working || failed ? (
        <span className="clip-thumb-state">
          {failed ? <AlertTriangle size={20} /> : <span className="clip-percent">{clip.progress}%</span>}
        </span>
      ) : (
        <>
          <img src={clip.thumbnailUrl} alt="" loading="lazy" />
          <span className="clip-length">{clock(clip.finalDuration)}</span>
          {clip.sourceType === "demo" && <span className="clip-tag">Sample</span>}
        </>
      )}
    </>
  );

  return (
    <article className={`clip-card${failed ? " failed" : ""}`} id={`project-${clip.id}`}>
      {working || failed ? (
        <div className="clip-thumb">{thumb}</div>
      ) : (
        <Link href={href} className="clip-thumb" tabIndex={-1} aria-hidden>
          {thumb}
        </Link>
      )}

      <div className="clip-info">
        {working || failed ? (
          <span className="clip-title">{clip.title}</span>
        ) : (
          <Link href={href} className="clip-title" id={`open-${clip.id}`}>
            {clip.title}
          </Link>
        )}
        {working ? (
          <>
            <span className="clip-meta">Making your first cut</span>
            <span
              className="progress-track"
              role="progressbar"
              aria-label={`Progress for ${clip.title}`}
              aria-valuenow={clip.progress}
            >
              <span className="progress-fill" style={{ width: `${clip.progress}%` }} />
            </span>
          </>
        ) : failed ? (
          <span className="clip-meta">This video couldn&apos;t be processed. Delete it and upload it again.</span>
        ) : (
          <span className="clip-meta">
            {editedAgo(clip.updatedAt)}
            {clip.status === "exporting" ? (
              <span className="clip-note">Exporting</span>
            ) : clip.exportCount > 0 ? (
              <span className="clip-note good">Exported</span>
            ) : shorter > 0 ? (
              <span className="clip-note">{shorter}% shorter</span>
            ) : null}
          </span>
        )}
      </div>

      <ClipMenu clip={clip} href={working || failed ? undefined : href} onDelete={onDelete} />
    </article>
  );
}

function ClipMenu({
  clip,
  href,
  onDelete,
}: {
  clip: LibraryClip;
  href?: string;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    root.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    return () => window.removeEventListener("pointerdown", onDown);
  }, [open]);

  return (
    <div
      className="clip-menu"
      ref={root}
      onKeyDown={(e) => {
        if (!open) return;
        if (e.key === "Escape") {
          setOpen(false);
          trigger.current?.focus();
        } else if (e.key === "Tab") {
          setOpen(false);
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const items = [...root.current!.querySelectorAll<HTMLElement>("[role=menuitem]")];
          const at = items.indexOf(document.activeElement as HTMLElement);
          items[(at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="clip-menu-btn"
        aria-label={`More options for ${clip.title}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <MoreHorizontal size={18} />
      </button>
      {open && (
        <div className="clip-menu-list" role="menu">
          {href && (
            <Link href={href} role="menuitem">
              <Pencil size={15} />
              Edit
            </Link>
          )}
          {clip.latestExportUrl && (
            <a
              href={`${clip.latestExportUrl}?download=1`}
              role="menuitem"
              onClick={() => setOpen(false)}
            >
              <Download size={15} />
              Download latest export
            </a>
          )}
          <button
            type="button"
            role="menuitem"
            className="danger"
            aria-label={`Delete ${clip.title}`}
            onClick={() => {
              setOpen(false);
              trigger.current?.focus();
              onDelete();
            }}
          >
            <Trash2 size={15} />
            Delete
          </button>
        </div>
      )}
    </div>
  );
}
