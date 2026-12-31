import fs from "fs/promises";
import path from "path";
import JSZip from "jszip";
import { generateSrtSubtitles } from "./captions";
import { renderTimelineToMp4 } from "./ffmpeg";
import { PLAN_ENTITLEMENTS } from "./presets";
import {
  EXPORTS_DIR,
  ensureDataDirs,
  getProject,
  getSettings,
  updateBatch,
  updateProject,
} from "./store";
import { BatchJob, Resolution } from "./types";

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || "clip"
  );
}

/**
 * Renders every ready clip in a batch (bounded concurrency = 2), saves each export
 * on its project record, and bundles all MP4s + synced SRT files into one ZIP archive.
 */
export async function runBatchExportInBackground(
  batch: BatchJob,
  opts: { resolution: Resolution; burnCaptions: boolean }
): Promise<void> {
  await ensureDataDirs();
  const settings = await getSettings();
  const entitlements = PLAN_ENTITLEMENTS[settings.planTier];
  const watermark = !entitlements.watermarkFree;

  const readyItems = batch.items.filter((i) => i.status === "ready");
  if (readyItems.length === 0) {
    await updateBatch(batch.id, (b) => ({
      ...b,
      exportStatus: "error",
      exportProgress: 0,
      exportMessage: "No ready clips available to export.",
    }));
    return;
  }

  await updateBatch(batch.id, (b) => ({
    ...b,
    targetResolution: opts.resolution,
    exportStatus: "exporting",
    exportProgress: 5,
    exportMessage: `Rendering 0/${readyItems.length} clips (${opts.resolution.toUpperCase()})...`,
    zipUrl: undefined,
    zipFilename: undefined,
    zipSizeBytes: undefined,
  }));

  let doneCount = 0;
  let cursor = 0;
  const renderedFiles: Array<{
    projectId: string;
    safeBase: string;
    mp4Path: string;
    mp4Filename: string;
    srtContent: string;
  }> = [];

  const worker = async () => {
    while (cursor < readyItems.length) {
      const item = readyItems[cursor++];
      try {
        const project = await getProject(item.projectId);
        if (!project) continue;

        const rendered = await renderTimelineToMp4({
          projectId: project.id,
          sourcePath: project.originalPath,
          segments: project.timeline.segments,
          words: project.timeline.words,
          captionStyle: project.timeline.captionStyle,
          audio: project.timeline.audio,
          aspectRatio: project.timeline.exportConfig.aspectRatio,
          resolution: opts.resolution,
          burnCaptions: opts.burnCaptions,
          watermark,
        });

        const exportRecord = {
          id: `exp_${Date.now()}_${doneCount}`,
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

        const srtContent = generateSrtSubtitles(
          project.timeline.words,
          project.timeline.segments,
          project.timeline.captionStyle.wordsPerLine
        );

        renderedFiles.push({
          projectId: project.id,
          safeBase: `${String(renderedFiles.length + 1).padStart(2, "0")}_${slugify(project.title)}`,
          mp4Path: rendered.outputPath,
          mp4Filename: rendered.filename,
          srtContent,
        });

        doneCount++;
        const pct = Math.min(88, Math.round((doneCount / readyItems.length) * 85));
        await updateBatch(batch.id, (b) => ({
          ...b,
          exportProgress: pct,
          exportMessage: `Rendered ${doneCount}/${readyItems.length} clips (${opts.resolution.toUpperCase()})...`,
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

  await Promise.all(
    Array.from({ length: Math.min(2, readyItems.length) }, () => worker())
  );

  if (renderedFiles.length === 0) {
    await updateBatch(batch.id, (b) => ({
      ...b,
      exportStatus: "error",
      exportProgress: 0,
      exportMessage: "All batch exports failed.",
    }));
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
