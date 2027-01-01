import fs from "fs/promises";
import path from "path";
import { applyAutoCut, applyDeadSpaceRemoval, detectHighlights } from "./adapters/llm";
import { isR2Configured, uploadFileToR2 } from "./adapters/storage";
import { transcribeMedia } from "./adapters/stt";
import { runBatchExportInBackground } from "./batchExport";
import {
  buildBRollRangesFromSceneChanges,
  computeWaveformPeaks,
  detectSceneChanges,
  detectSilences,
  extractAudioWav,
  generateThumbnail,
  normalizeAndCreateProxy,
  probeVideo,
} from "./ffmpeg";
import {
  PLAN_ENTITLEMENTS,
  computeOutputDuration,
  getBrandPreset,
  getCaptionPreset,
} from "./presets";
import {
  AUDIO_DIR,
  PROXIES_DIR,
  THUMBS_DIR,
  UPLOADS_DIR,
  ensureDataDirs,
  getBatch,
  getSettings,
  saveProject,
  updateBatch,
  updateProject,
} from "./store";
import { BatchItem, BatchJob, ProjectRecord, TimelineState } from "./types";

export interface IngestOptions {
  projectId: string;
  title: string;
  originalFilename: string;
  savedUploadPath: string;
  sourceType: "upload" | "teleprompter" | "demo";
  script?: string;
  brandPresetId?: string;
  batchId?: string;
  onProgress?: (progress: number, message: string) => Promise<void> | void;
}

export async function processIngestedVideo(
  opts: IngestOptions
): Promise<ProjectRecord> {
  await ensureDataDirs();
  const preset = getBrandPreset(opts.brandPresetId ?? "ugc_snappy");
  const settings = await getSettings();
  const entitlements = PLAN_ENTITLEMENTS[settings.planTier];

  const proxyFile = `${opts.projectId}_proxy.mp4`;
  const wavFile = `${opts.projectId}.wav`;
  const thumbFile = `${opts.projectId}.jpg`;
  const uploadRel = path.basename(opts.savedUploadPath);

  const proxyPath = path.join(PROXIES_DIR, proxyFile);
  const wavPath = path.join(AUDIO_DIR, wavFile);
  const thumbPath = path.join(THUMBS_DIR, thumbFile);

  const report = async (progress: number, message: string) => {
    await updateProject(opts.projectId, (p) => ({
      ...p,
      status: "processing",
      progress,
      statusMessage: message,
    }));
    if (opts.onProgress) await opts.onProgress(progress, message);
  };

  const now = new Date().toISOString();
  const placeholder: ProjectRecord = {
    id: opts.projectId,
    title: opts.title,
    createdAt: now,
    updatedAt: now,
    status: "processing",
    statusMessage: "Inspecting video stream...",
    progress: 10,
    sourceType: opts.sourceType,
    originalFilename: opts.originalFilename,
    originalUrl: `/api/media/uploads/${uploadRel}`,
    proxyUrl: `/api/media/proxies/${proxyFile}`,
    thumbnailUrl: `/api/media/thumbs/${thumbFile}`,
    originalPath: opts.savedUploadPath,
    proxyPath,
    thumbnailPath: thumbPath,
    wavPath,
    script: opts.script ?? "",
    sttProvider: "pending",
    batchId: opts.batchId,
    brandPresetId: preset.id,
    timeline: {
      duration: 0,
      width: 1080,
      height: 1920,
      fps: 30,
      segments: [],
      words: [],
      silences: [],
      highlights: [],
      captionStyle: getCaptionPreset(preset.captionPresetId),
      audio: {
        normalizeLufs: -14,
        crossfadeMs: 25,
        volume: 1,
        denoise: false,
      },
      autoCut: {
        silenceThresholdSec: preset.silenceThresholdSec,
        silencePaddingMs: preset.silencePaddingMs,
        preserveBRoll: true,
        noiseDb: -32,
        removeFillers: preset.removeFillers,
        removeRetakes: preset.removeRetakes,
      },
      exportConfig: {
        aspectRatio: preset.aspectRatio,
        resolution: entitlements.maxResolution === "4k" ? "1080p" : "1080p",
        watermark: !entitlements.watermarkFree,
        burnCaptions: true,
      },
      waveformPeaks: [],
    },
    exports: [],
    agentLog: [],
  };

  await saveProject(placeholder);

  try {
    const probe = await probeVideo(opts.savedUploadPath);
    const duration = Math.max(0.5, probe.duration);

    await report(25, "Normalizing to constant 30fps & building proxy...");
    await normalizeAndCreateProxy(opts.savedUploadPath, proxyPath, probe.hasAudio);

    await report(45, "Extracting thumbnail & 16kHz audio waveform...");
    await generateThumbnail(proxyPath, thumbPath, Math.min(0.6, duration * 0.2));
    await extractAudioWav(proxyPath, wavPath);
    const waveformPeaks = await computeWaveformPeaks(wavPath, 180);

    await report(65, "Detecting dead-space pauses & scene changes via FFmpeg...");
    const [silences, sceneChanges] = await Promise.all([
      detectSilences(wavPath, -32, 0.28),
      detectSceneChanges(proxyPath, 0.28),
    ]);
    const bRollRanges = buildBRollRangesFromSceneChanges(sceneChanges, duration);

    await report(80, "Transcribing & syncing word-level timestamps...");
    const stt = await transcribeMedia({
      wavPath,
      duration,
      silences,
      script: opts.script,
    });

    let timeline: TimelineState = {
      ...placeholder.timeline,
      duration: Number(duration.toFixed(3)),
      width: probe.width,
      height: probe.height,
      fps: 30,
      segments: [
        {
          id: "seg_full",
          sourceStart: 0,
          sourceEnd: Number(duration.toFixed(3)),
          enabled: true,
          reason: "speech",
        },
      ],
      words: stt.words,
      silences,
      bRollRanges,
      waveformPeaks,
    };

    await report(92, `Applying "${preset.name}" preset & scoring highlights...`);
    const notes: string[] = [];
    if (preset.autoApplyDeadSpace) {
      const ds = applyDeadSpaceRemoval(timeline);
      timeline = ds.timeline;
      if (ds.cutCount > 0) notes.push(`removed ${ds.cutCount} dead-space gaps`);
      if (ds.keptBRollCount > 0) {
        notes.push(
          `kept ${ds.keptBRollCount} silent B-roll segment${ds.keptBRollCount > 1 ? "s" : ""}`
        );
      }
    }
    if (preset.autoApplyAutoCut) {
      const ac = applyAutoCut(timeline);
      timeline = ac.timeline;
      if (ac.retakesCut > 0 || ac.fillersCut > 0) {
        notes.push(`auto-cut ${ac.retakesCut} retake(s) & ${ac.fillersCut} filler(s)`);
      }
    }
    timeline.highlights = detectHighlights(timeline);
    const editedDuration = computeOutputDuration(timeline.segments);

    const ready = await saveProject({
      ...placeholder,
      status: "ready",
      progress: 100,
      statusMessage: "Ready to edit",
      sttProvider: stt.provider,
      timeline,
      agentLog: [
        {
          id: `log_${Date.now()}`,
          timestamp: new Date().toISOString(),
          role: "agent",
          text:
            notes.length > 0
              ? `Ingested ${duration.toFixed(1)}s clip with "${preset.name}" — ${notes.join(", ")}. Active runtime is ${editedDuration.toFixed(1)}s with ${timeline.highlights.length} ranked highlight clips.`
              : `Ingested ${duration.toFixed(1)}s clip and synced ${timeline.words.length} word timestamps.`,
          summary: notes.join(" · ") || "Ingest complete",
        },
      ],
    });

    if (isR2Configured()) {
      await Promise.all([
        uploadFileToR2({
          key: `uploads/${uploadRel}`,
          localPath: opts.savedUploadPath,
          contentType: "video/mp4",
        }).catch((err) => console.warn("R2 upload mirror failed:", err)),
        uploadFileToR2({
          key: `proxies/${proxyFile}`,
          localPath: proxyPath,
          contentType: "video/mp4",
        }).catch((err) => console.warn("R2 proxy mirror failed:", err)),
        uploadFileToR2({
          key: `thumbs/${thumbFile}`,
          localPath: thumbPath,
          contentType: "image/jpeg",
        }).catch((err) => console.warn("R2 thumb mirror failed:", err)),
      ]);
    }

    return ready;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Processing failed";
    await updateProject(opts.projectId, (p) => ({
      ...p,
      status: "error",
      statusMessage: "Processing failed",
      error: message,
    }));
    throw err;
  }
}

export interface BatchQueuedUpload {
  projectId: string;
  title: string;
  filename: string;
  savedUploadPath: string;
  script?: string;
}

/**
 * Processes up to 10 uploaded videos in the background with bounded concurrency (2 workers).
 */
export async function runBatchInBackground(
  batch: BatchJob,
  uploads: BatchQueuedUpload[]
): Promise<void> {
  const concurrency = 2;
  let cursor = 0;

  const updateItem = async (
    projectId: string,
    patch: Partial<BatchItem>
  ): Promise<void> => {
    await updateBatch(batch.id, (b) => {
      const items = b.items.map((item) =>
        item.projectId === projectId ? { ...item, ...patch } : item
      );
      const allDone = items.every(
        (i) => i.status === "ready" || i.status === "error"
      );
      const hasError = items.some((i) => i.status === "error");
      return {
        ...b,
        status: allDone
          ? hasError
            ? "partial_error"
            : "completed"
          : "processing",
        items,
      };
    });
  };

  await updateBatch(batch.id, (b) => ({ ...b, status: "processing" }));

  const worker = async () => {
    while (cursor < uploads.length) {
      const idx = cursor++;
      const upload = uploads[idx];
      try {
        await updateItem(upload.projectId, {
          status: "processing",
          progress: 8,
          statusMessage: "Starting FFmpeg ingest...",
        });
        const project = await processIngestedVideo({
          projectId: upload.projectId,
          title: upload.title,
          originalFilename: upload.filename,
          savedUploadPath: upload.savedUploadPath,
          sourceType: "upload",
          script: upload.script,
          brandPresetId: batch.presetId,
          batchId: batch.id,
          onProgress: (progress, message) =>
            updateItem(upload.projectId, {
              progress,
              statusMessage: message,
            }),
        });
        await updateItem(upload.projectId, {
          status: "ready",
          progress: 100,
          statusMessage: "Ready",
          thumbnailUrl: project.thumbnailUrl,
          originalDuration: project.timeline.duration,
          editedDuration: computeOutputDuration(project.timeline.segments),
        });
      } catch (err) {
        await updateItem(upload.projectId, {
          status: "error",
          progress: 0,
          statusMessage: "Error",
          error: err instanceof Error ? err.message : "Failed",
        });
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, uploads.length) }, () => worker())
  );

  // Automatically combine & merge all completed clips into ONE final MP4 video
  if (batch.autoMerge !== false) {
    const latest = await getBatch(batch.id);
    if (latest && latest.items.some((i) => i.status === "ready")) {
      await runBatchExportInBackground(latest, {
        resolution: latest.targetResolution,
        burnCaptions: true,
        mode: "merge",
      });
    }
  }
}

export async function saveUploadedFile(
  file: File,
  projectId: string
): Promise<string> {
  await ensureDataDirs();
  const ext = path.extname(file.name).toLowerCase() || ".mp4";
  const safeExt = [".mp4", ".mov", ".webm", ".mkv", ".m4v"].includes(ext)
    ? ext
    : ".mp4";
  const dest = path.join(UPLOADS_DIR, `${projectId}${safeExt}`);
  const buffer = Buffer.from(await file.arrayBuffer());
  await fs.writeFile(dest, buffer);
  return dest;
}
