"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TimelineState } from "@/lib/types";

export type SaveStatus = "saved" | "saving" | "error";

const SAVE_DELAY_MS = 600;
const RETRY_DELAY_MS = 5000;
/** Browsers reject keepalive requests with bodies over 64 KB. */
const KEEPALIVE_MAX_BYTES = 60_000;

/**
 * Saves the newest timeline shortly after the last edit. Saves never overlap,
 * so an older save can't land after a newer one.
 */
export function useAutosave(projectId: string) {
  const [status, setStatus] = useState<SaveStatus>("saved");
  const pending = useRef<TimelineState | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const running = useRef<Promise<boolean> | null>(null);
  const flushRef = useRef<() => Promise<boolean>>(async () => true);

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  const flush = useCallback((): Promise<boolean> => {
    clearTimer();
    if (running.current) return running.current;
    if (!pending.current) return Promise.resolve(true);

    const run = (async () => {
      setStatus("saving");
      while (pending.current) {
        const next = pending.current;
        pending.current = null;
        let retryable = true;
        try {
          const res = await fetch(`/api/projects/${projectId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ timeline: next }),
          });
          if (res.ok) continue;
          retryable = res.status >= 500;
        } catch {
          // Offline or server restarting: keep the edit and try again.
        }
        pending.current ??= next;
        setStatus("error");
        clearTimer();
        if (retryable) {
          timer.current = setTimeout(() => void flushRef.current(), RETRY_DELAY_MS);
        }
        return false;
      }
      setStatus("saved");
      return true;
    })().finally(() => {
      running.current = null;
    });
    running.current = run;
    return run;
  }, [projectId]);

  useEffect(() => {
    flushRef.current = flush;
  }, [flush]);

  const schedule = useCallback(
    (timeline: TimelineState) => {
      pending.current = timeline;
      setStatus("saving");
      clearTimer();
      timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS);
    },
    [flush]
  );

  const isDirty = useCallback(() => Boolean(pending.current || running.current), []);

  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => {
      if (!pending.current) return;
      const body = JSON.stringify({ timeline: pending.current });
      if (new Blob([body]).size <= KEEPALIVE_MAX_BYTES && !running.current) {
        void fetch(`/api/projects/${projectId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body,
          keepalive: true,
        });
      } else {
        void flushRef.current();
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", onLeave);
    return () => {
      window.removeEventListener("beforeunload", onLeave);
      void flushRef.current();
    };
  }, [projectId]);

  return useMemo(
    () => ({ status, schedule, flush, isDirty }),
    [status, schedule, flush, isDirty]
  );
}
