"use client";

import { useEffect, useRef } from "react";

/**
 * Modal built on the native dialog element, which keeps keyboard focus inside,
 * closes on Escape and returns focus to the control that opened it.
 */
export function Dialog({
  label,
  locked = false,
  sheet = false,
  onClose,
  children,
}: {
  label: string;
  /** While true, Escape and clicks outside do nothing. */
  locked?: boolean;
  /** Attach to the bottom edge on phones. */
  sheet?: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
      el?.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={`modal-backdrop modal-dialog${sheet ? " sheet" : ""}`}
      aria-label={label}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return; // a file picker inside was cancelled
        e.preventDefault();
        if (!locked) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          if (!locked) onClose();
        }
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !locked) onClose();
      }}
    >
      {children}
    </dialog>
  );
}

export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog label={title} onClose={onClose}>
      <div className="modal-card confirm-card">
        <h2>{title}</h2>
        <p>{body}</p>
        <div className="confirm-actions">
          <button type="button" className="btn btn-secondary touch-btn" autoFocus onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-danger touch-btn"
            onClick={() => {
              onClose();
              onConfirm();
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
