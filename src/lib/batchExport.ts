import fs from "fs/promises";
import path from "path";
import JSZip from "jszip";
import { downloadR2ToLocalFile, isR2Configured, uploadFileToR2 } from "./adapters/storage";
import {
  generateSrtSubtitles,
  groupWordsIntoChunks,
  mapWordsToOutputTimeline,
} from "./captions";
import { concatVideosToMp4, probeVideo, renderTimelineToMp4 } from "./ffmpeg";
import { PLAN_ENTITLEMENTS, getBrandPreset } from "./presets";
import {
  EXPORTS_DIR,
  ensureDataDirs,
  getProject,
  getSettings,
  updateBatch,
  updateProject,
} from "./store";
import { BatchJob, ProjectRecord, Resolution } from "./types";

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || "clip"
  );
}

function formatSrtTime(sec: number): string {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const whole = Math.floor(rem);
  const ms = Math.floor((rem - whole) * 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(whole).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

function buildCombinedSrt(
  slots: Array<{ project: ProjectRecord; durationSec: number }>
): string {
  const cues: string[] = [];
  let offset = 0;
  let cueIndex = 1;

  for (const slot of slots) {
    const mapped = mapWordsToOutputTimeline(
      slot.project.timeline.words,
      slot.project.timeline.segments
    );
    const chunks = groupWordsIntoChunks(
      mapped,
      slot.project.timeline.captionStyle.wordsPerLine
    );
    for (const chunk of chunks) {
      const text = chunk.words.map((w) => w.text).join(" ");
      if (!text.trim()) continue;
      cues.push(
        `${cueIndex++}\n${formatSrtTime(offset + chunk.start)} --> ${formatSrtTime(offset + chunk.end)}\n${text}\n`
      );
    }
    offset += slot.durationSec;
  }

  return cues.join("\n");
}

function orderReadyItems(batch: BatchJob, projectOrder?: string[]) {
  const ready = batch.items.filter((i) => i.status === "ready");
  if (!projectOrder || projectOrder.length === 0) return ready;
  const rank = new Map(projectOrder.map((id, idx) => [id, idx]));
  return [...ready].sort((a, b) => {
    const ra = rank.has(a.projectId) ? (rank.get(a.projectId) as number) : 9999;
    const rb = rank.has(b.projectId) ? (rank.get(b.projectId) as number) : 9999;
    return ra - rb;
  });
}

const globalForExports = globalThis as typeof globalThis & {
  __cutivaActiveBatchExports?: Set<string>;
};
const activeBatchExports =
  globalForExports.__cutivaActiveBatchExports ??
  (globalForExports.__cutivaActiveBatchExports = new Set<string>());

export function isBatchExportActive(batchId: string): boolean {
  return activeBatchExports.has(batchId);
}

/**
 * Exports a batch either by:
 * - "merge" (default): normalizing/trimming each ready clip in order and concatenating
 *   all of them into ONE single final MP4 (+ combined synced SRT).
 * - "zip": rendering individual MP4s + SRTs and bundling them into a ZIP archive.
 */
export async function runBatchExportInBackground(
  batch: BatchJob,
  opts: {
    resolution: Resolution;
    burnCaptions: boolean;
    mode?: "merge" | "zip";
    projectOrder?: string[];
    aspectRatio?: BatchJob["aspectRatio"];
    transition?: BatchJob["transition"];
  }
): Promise<void> {
  if (activeBatchExports.has(batch.id)) return;
  activeBatchExports.add(batch.id);
  try {
    await executeBatchExport(batch, opts);
  } finally {
    activeBatchExports.delete(batch.id);
  }
}

async function executeBatchExport(
  batch: BatchJob,
  opts: {
    resolution: Resolution;
    burnCaptions: boolean;
    mode?: "merge" | "zip";
    projectOrder?: string[];
    aspectRatio?: BatchJob["aspectRatio"];
    transition?: BatchJob["transition"];
  }
): Promise<void> {
  await ensureDataDirs();
  const mode = opts.mode ?? "merge";
  const settings = await getSettings();
  const entitlements = PLAN_ENTITLEMENTS[settings.planTier];
  const watermark = !entitlements.watermarkFree;
  const preset = getBrandPreset(batch.presetId);
  const sharedAspectRatio = opts.aspectRatio ?? batch.aspectRatio ?? preset.aspectRatio;
  const transition = opts.transition ?? batch.transition ?? "cut";

  const readyItems = orderReadyItems(batch, opts.projectOrder);
  if (readyItems.length === 0) {
    await updateBatch(batch.id, (b) => ({
      ...b,
      exportMode: mode,
      exportStatus: "error",
      exportProgress: 0,
      exportMessage: "No ready clips available to merge.",
    }));
    return;
  }

  await updateBatch(batch.id, (b) => ({
    ...b,
    targetResolution: opts.resolution,
    aspectRatio: sharedAspectRatio,
    transition,
    exportMode: mode,
    exportStatus: "exporting",
    exportProgress: 5,
    exportMessage:
      mode === "merge"
        ? `Preparing 0/${readyItems.length} clips to merge into 1 video (${opts.resolution.toUpperCase()})...`
        : `Rendering 0/${readyItems.length} clips (${opts.resolution.toUpperCase()})...`,
    items: opts.projectOrder?.length
      ? [
          ...readyItems,
          ...b.items.filter((i) => i.status !== "ready"),
        ]
      : b.items,
    ...(mode === "merge"
      ? {
          mergedUrl: undefined,
          mergedFilename: undefined,
          mergedDuration: undefined,
          mergedSizeBytes: undefined,
          mergedResolution: undefined,
          mergedSrtUrl: undefined,
          mergedWatermark: undefined,
        }
      : {
          zipUrl: undefined,
          zipFilename: undefined,
          zipSizeBytes: undefined,
        }),
  }));

  let doneCount = 0;
  let cursor = 0;

  type SlotResult = {
    project: ProjectRecord;
    safeBase: string;
    mp4Path: string;
    mp4Filename: string;
    srtContent: string;
    actualDuration: number;
  };
  const slots: Array<SlotResult | null> = Array(readyItems.length).fill(null);

  const worker = async () => {
    while (cursor < readyItems.length) {
      const idx = cursor++;
      const item = readyItems[idx];
      try {
        const project = await getProject(item.projectId);
        if (!project) {
          doneCount++;
          await updateBatch(batch.id, (b) => ({
            ...b,
            items: b.items.map((it) =>
              it.projectId === item.projectId
                ? { ...it, error: "Source clip was deleted.", missing: true }
                : it
            ),
          }));
          continue;
        }

        const hasEnabledSegment = project.timeline.segments.some(
          (s) => s.enabled && s.sourceEnd - s.sourceStart >= 0.08
        );
        const safeSegments =
          hasEnabledSegment || project.timeline.duration <= 0
            ? project.timeline.segments
            : [
                {
                  id: "seg_broll_fallback",
                  sourceStart: 0,
                  sourceEnd: Number(project.timeline.duration.toFixed(3)),
                  enabled: true,
                  reason: "speech" as const,
                  label: "B-roll preserved",
                },
              ];
        const hasRealCaptions =
          project.timeline.words.length > 0 &&
          !(
            project.sttProvider === "local-silence-align" &&
            !project.script.trim()
          );

        const rendered = await renderTimelineToMp4({
          projectId: project.id,
          sourcePath: project.originalPath,
          segments: safeSegments,
          words: hasRealCaptions ? project.timeline.words : [],
          captionStyle: project.timeline.captionStyle,
          audio: project.timeline.audio,
          // Merge mode enforces one shared aspect ratio so every clip matches dimensions for concat
          aspectRatio:
            mode === "merge"
              ? sharedAspectRatio
              : project.timeline.exportConfig.aspectRatio,
          resolution: opts.resolution,
          burnCaptions: opts.burnCaptions && hasRealCaptions,
          // In merge mode, apply Free-tier watermark once across the final combined video
          watermark: mode === "merge" ? false : watermark,
          overlays: project.timeline.overlays ?? [],
          fadeEdgesSec: mode === "merge" && transition === "fade" && readyItems.length > 1 ? 0.25 : 0,
        });

        const probed = await probeVideo(rendered.outputPath).catch(() => null);
        const actualDuration =
          probed && probed.duration > 0 ? probed.duration : rendered.outputDuration;

        const srtContent = hasRealCaptions
          ? generateSrtSubtitles(
              project.timeline.words,
              safeSegments,
              project.timeline.captionStyle.wordsPerLine
            )
          : "";

        slots[idx] = {
          project: hasRealCaptions
            ? { ...project, timeline: { ...project.timeline, segments: safeSegments } }
            : {
                ...project,
                timeline: { ...project.timeline, segments: safeSegments, words: [] },
              },
          safeBase: `${String(idx + 1).padStart(2, "0")}_${slugify(project.title)}`,
          mp4Path: rendered.outputPath,
          mp4Filename: rendered.filename,
          srtContent,
          actualDuration,
        };

        // Clear any stale per-item error and keep editedDuration accurate
        await updateBatch(batch.id, (b) => ({
          ...b,
          items: b.items.map((it) =>
            it.projectId === item.projectId
              ? {
                  ...it,
                  error: undefined,
                  editedDuration: Number(actualDuration.toFixed(2)),
                }
              : it
          ),
        }));

        if (mode === "zip") {
          const exportRecord = {
            id: `exp_${Date.now()}_${idx}`,
            createdAt: new Date().toISOString(),
            resolution: opts.resolution,
            aspectRatio: project.timeline.exportConfig.aspectRatio,
            watermark,
            outputDuration: rendered.outputDuration,
            fileSizeBytes: rendered.fileSizeBytes,
            url: `/api/media/exports/${rendered.filename}`,
            filename: rendered.filename,
          };

          await updateProject(project.id, (curr) => ({
            ...curr,
            exports: [exportRecord, ...curr.exports].slice(0, 10),
          }));

          await updateBatch(batch.id, (b) => ({
            ...b,
            items: b.items.map((it) =>
              it.projectId === item.projectId
                ? {
                    ...it,
                    exportUrl: exportRecord.url,
                    exportFilename: exportRecord.filename,
                    exportedResolution: opts.resolution,
                    exportSizeBytes: rendered.fileSizeBytes,
                  }
                : it
            ),
          }));
        }

        doneCount++;
        const pct = Math.min(84, Math.round((doneCount / readyItems.length) * 80));
        await updateBatch(batch.id, (b) => ({
          ...b,
          exportProgress: pct,
          exportMessage:
            mode === "merge"
              ? `Prepared ${doneCount}/${readyItems.length} clips — combining next...`
              : `Rendered ${doneCount}/${readyItems.length} clips (${opts.resolution.toUpperCase()})...`,
        }));
      } catch (err) {
        doneCount++;
        await updateBatch(batch.id, (b) => ({
          ...b,
          items: b.items.map((it) =>
            it.projectId === item.projectId
              ? {
                  ...it,
                  error: err instanceof Error ? err.message : "Export failed",
                }
              : it
          ),
        }));
      }
    }
  };

  // Render sequentially (1 FFmpeg process at a time) to avoid OOM kills on standard cloud containers
  await worker();

  const renderedFiles = slots.filter((s): s is SlotResult => s !== null);
  if (renderedFiles.length === 0) {
    await updateBatch(batch.id, (b) => ({
      ...b,
      exportStatus: "error",
      exportProgress: 0,
      exportMessage: "All clip renders failed.",
    }));
    return;
  }

  if (mode === "merge") {
    try {
      await updateBatch(batch.id, (b) => ({
        ...b,
        exportProgress: 90,
        exportMessage: `Merging ${renderedFiles.length} clips into 1 single video...`,
      }));

      const stamp = Date.now();
      const baseName = `cutiva_${slugify(batch.name)}_merged_${opts.resolution}_${stamp}`;
      const mergedFilename = `${baseName}.mp4`;
      const mergedPath = path.join(EXPORTS_DIR, mergedFilename);

      const merged = await concatVideosToMp4({
        inputPaths: renderedFiles.map((f) => f.mp4Path),
        outputPath: mergedPath,
        aspectRatio: sharedAspectRatio,
        resolution: opts.resolution,
        watermark,
      });

      const combinedSrt = buildCombinedSrt(
        renderedFiles.map((f) => ({
          project: f.project,
          durationSec: f.actualDuration,
        }))
      );
      let mergedSrtUrl: string | undefined;
      if (combinedSrt.trim()) {
        const srtFilename = `${baseName}.srt`;
        const srtPath = path.join(EXPORTS_DIR, srtFilename);
        await fs.writeFile(srtPath, combinedSrt, "utf8");
        if (isR2Configured()) {
          const upSrt = await uploadFileToR2({
            key: `exports/${srtFilename}`,
            localPath: srtPath,
            contentType: "text/plain; charset=utf-8",
          }).catch((err) => {
            console.warn("R2 merged SRT upload failed:", err);
            return null;
          });
          if (upSrt) await fs.unlink(srtPath).catch(() => {});
        }
        mergedSrtUrl = `/api/media/exports/${srtFilename}`;
      }

      if (isR2Configured()) {
        const upMp4 = await uploadFileToR2({
          key: `exports/${mergedFilename}`,
          localPath: mergedPath,
          contentType: "video/mp4",
        }).catch((err) => {
          console.warn("R2 merged MP4 upload failed, keeping local copy:", err);
          return null;
        });
        if (upMp4) await fs.unlink(mergedPath).catch(() => {});
      }

      await updateBatch(batch.id, (b) => ({
        ...b,
        exportStatus: "ready",
        exportProgress: 100,
        exportMessage: `Merged ${renderedFiles.length} clip${renderedFiles.length > 1 ? "s" : ""} into 1 final video (${merged.outputDuration.toFixed(1)}s, ${watermark ? "watermarked" : "watermark-free"})`,
        mergedUrl: `/api/media/exports/${mergedFilename}`,
        mergedFilename,
        mergedDuration: merged.outputDuration,
        mergedSizeBytes: merged.fileSizeBytes,
        mergedResolution: opts.resolution,
        mergedSrtUrl,
        mergedWatermark: watermark,
      }));
    } catch (err) {
      await updateBatch(batch.id, (b) => ({
        ...b,
        exportStatus: "error",
        exportProgress: 0,
        exportMessage:
          err instanceof Error ? `Merge failed: ${err.message}` : "Merge failed",
      }));
    } finally {
      // Remove temporary intermediate per-clip MP4s so only the single combined final video remains
      for (const file of renderedFiles) {
        await fs.unlink(file.mp4Path).catch(() => {});
      }
    }
    return;
  }

  try {
    await updateBatch(batch.id, (b) => ({
      ...b,
      exportProgress: 92,
      exportMessage: `Bundling ${renderedFiles.length} MP4s + SRTs into ZIP...`,
    }));

    const zip = new JSZip();
    for (const file of renderedFiles) {
      const mp4Buf = await fs.readFile(file.mp4Path);
      zip.file(`${file.safeBase}_${opts.resolution}.mp4`, mp4Buf, {
        compression: "STORE",
      });
      if (file.srtContent.trim()) {
        zip.file(`${file.safeBase}.srt`, file.srtContent);
      }
    }

    const zipBuffer = await zip.generateAsync({ type: "nodebuffer" });
    const zipFilename = `cutiva_${slugify(batch.name)}_${opts.resolution}_${Date.now()}.zip`;
    const zipPath = path.join(EXPORTS_DIR, zipFilename);
    await fs.writeFile(zipPath, zipBuffer);

    if (isR2Configured()) {
      const upZip = await uploadFileToR2({
        key: `exports/${zipFilename}`,
        localPath: zipPath,
        contentType: "application/zip",
      }).catch((err) => {
        console.warn("R2 ZIP upload failed, keeping local copy:", err);
        return null;
      });
      if (upZip) await fs.unlink(zipPath).catch(() => {});
    }

    await updateBatch(batch.id, (b) => ({
      ...b,
      exportStatus: "ready",
      exportProgress: 100,
      exportMessage: `Ready: ${renderedFiles.length} clip${renderedFiles.length > 1 ? "s" : ""} bundled (${watermark ? "watermarked" : "watermark-free"})`,
      zipUrl: `/api/media/exports/${zipFilename}`,
      zipFilename,
      zipSizeBytes: zipBuffer.byteLength,
    }));
  } catch (err) {
    await updateBatch(batch.id, (b) => ({
      ...b,
      exportStatus: "error",
      exportProgress: 0,
      exportMessage:
        err instanceof Error ? `ZIP bundle failed: ${err.message}` : "ZIP failed",
    }));
  }
}
