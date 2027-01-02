import { execFile } from "child_process";
import fs from "fs/promises";
import path from "path";
import { promisify } from "util";
import { generateAssSubtitles } from "./captions";
import { FILMSTRIP_FRAMES, getOutputDimensions } from "./presets";
import { EXPORTS_DIR, OVERLAYS_DIR, THUMBS_DIR, ensureDataDirs } from "./store";
import {
  AspectRatio,
  AudioConfig,
  BRollRange,
  CaptionStyleConfig,
  OverlayItem,
  Resolution,
  Segment,
  WordToken,
} from "./types";

const execFileAsync = promisify(execFile);

export interface ProbeInfo {
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  codec: string;
}

export interface SilenceRange {
  start: number;
  end: number;
}

function parseFps(rate?: string): number {
  if (!rate) return 30;
  const parts = rate.split("/");
  if (parts.length === 2) {
    const n = Number(parts[0]);
    const d = Number(parts[1]);
    if (d > 0 && Number.isFinite(n / d)) {
      return Math.max(12, Math.min(120, Math.round(n / d)));
    }
  }
  const num = Number(rate);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : 30;
}

export async function probeVideo(filePath: string): Promise<ProbeInfo> {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v",
    "quiet",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    filePath,
  ]);
  const info = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      r_frame_rate?: string;
      duration?: string;
    }>;
  };
  const vStream = info.streams?.find((s) => s.codec_type === "video");
  const aStream = info.streams?.find((s) => s.codec_type === "audio");
  const duration = Number(
    info.format?.duration ?? vStream?.duration ?? aStream?.duration ?? 0
  );
  return {
    duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
    width: vStream?.width ?? 1080,
    height: vStream?.height ?? 1920,
    fps: parseFps(vStream?.avg_frame_rate ?? vStream?.r_frame_rate),
    hasAudio: Boolean(aStream),
    codec: vStream?.codec_name ?? "h264",
  };
}

/**
 * Normalizes uploads / MediaRecorder WebM files to constant frame rate (30fps)
 * and creates a lightweight 720p proxy for smooth in-browser previewing.
 */
export async function normalizeAndCreateProxy(
  inputPath: string,
  proxyPath: string,
  hasAudio: boolean
): Promise<void> {
  const args = ["-y", "-i", inputPath];
  if (!hasAudio) {
    args.push("-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100");
  }
  args.push(
    "-vf",
    "scale='min(720,iw)':'-2',fps=30,format=yuv420p",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "25",
    "-g",
    "30",
    "-movflags",
    "+faststart",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-ar",
    "44100",
    "-shortest",
    proxyPath
  );
  await execFileAsync("ffmpeg", args, { maxBuffer: 1024 * 1024 * 16 });
}

export async function extractAudioWav(
  inputPath: string,
  wavPath: string
): Promise<void> {
  await execFileAsync(
    "ffmpeg",
    [
      "-y",
      "-i",
      inputPath,
      "-vn",
      "-acodec",
      "pcm_s16le",
      "-ar",
      "16000",
      "-ac",
      "1",
      wavPath,
    ],
    { maxBuffer: 1024 * 1024 * 16 }
  );
}

/**
 * Extracts normalized waveform peak amplitudes [0..1] from 16-bit mono PCM WAV.
 */
export async function computeWaveformPeaks(
  wavPath: string,
  numBuckets = 160
): Promise<number[]> {
  try {
    const buf = await fs.readFile(wavPath);
    const dataOffset = 44; // standard PCM WAV header
    const sampleCount = Math.floor((buf.length - dataOffset) / 2);
    if (sampleCount <= 0) return Array(numBuckets).fill(0.08);
    const bucketSize = Math.max(1, Math.floor(sampleCount / numBuckets));
    const peaks: number[] = [];
    let maxPeak = 0.01;
    for (let i = 0; i < numBuckets; i++) {
      const start = dataOffset + i * bucketSize * 2;
      const end = Math.min(buf.length - 2, start + bucketSize * 2);
      let peak = 0;
      for (let off = start; off < end; off += 4) {
        const sample = Math.abs(buf.readInt16LE(off)) / 32768;
        if (sample > peak) peak = sample;
      }
      if (peak > maxPeak) maxPeak = peak;
      peaks.push(peak);
    }
    return peaks.map((p) => Number(Math.max(0.04, Math.min(1, p / maxPeak)).toFixed(3)));
  } catch {
    return Array(numBuckets).fill(0.15);
  }
}

export async function detectSilences(
  inputPath: string,
  noiseDb = -32,
  minDurationSec = 0.35
): Promise<SilenceRange[]> {
  try {
    const { stderr } = await execFileAsync(
      "ffmpeg",
      [
        "-i",
        inputPath,
        "-af",
        `silencedetect=noise=${noiseDb}dB:d=${minDurationSec.toFixed(2)}`,
        "-f",
        "null",
        "-",
      ],
      { maxBuffer: 1024 * 1024 * 16 }
    );
    const ranges: SilenceRange[] = [];
    let currentStart: number | null = null;
    for (const line of stderr.split("\n")) {
      const startMatch = line.match(/silence_start:\s*([0-9.]+)/);
      if (startMatch) {
        currentStart = Number(startMatch[1]);
        continue;
      }
      const endMatch = line.match(/silence_end:\s*([0-9.]+)/);
      if (endMatch && currentStart !== null) {
        const end = Number(endMatch[1]);
        if (end > currentStart) {
          ranges.push({
            start: Number(currentStart.toFixed(3)),
            end: Number(end.toFixed(3)),
          });
        }
        currentStart = null;
      }
    }
    return ranges;
  } catch {
    return [];
  }
}

/**
 * Detects visual scene-change timestamps (seconds) using FFmpeg's built-in
 * select='gt(scene,threshold)',showinfo filter while skipping audio decoding (-an).
 * Fails gracefully returning [] for audio-only inputs or FFmpeg errors.
 */
export async function detectSceneChanges(
  videoPath: string,
  threshold = 0.28
): Promise<number[]> {
  try {
    const safeThreshold = Math.max(0.05, Math.min(0.95, threshold));
    const { stderr } = await execFileAsync(
      "ffmpeg",
      [
        "-i",
        videoPath,
        "-an",
        "-vf",
        `select='gt(scene,${safeThreshold.toFixed(2)})',showinfo`,
        "-f",
        "null",
        "-",
      ],
      { maxBuffer: 1024 * 1024 * 16 }
    );
    const timestamps: number[] = [];
    for (const line of stderr.split("\n")) {
      const m = line.match(/pts_time:([0-9.]+)/);
      if (!m) continue;
      const t = Number(m[1]);
      if (!Number.isFinite(t) || t < 0) continue;
      const last = timestamps[timestamps.length - 1];
      if (last === undefined || t - last >= 0.15) {
        timestamps.push(Number(t.toFixed(3)));
      }
    }
    return timestamps;
  } catch {
    return [];
  }
}

/**
 * Converts scene-change timestamps into merged, clamped B-roll protection windows.
 */
export function buildBRollRangesFromSceneChanges(
  timestamps: number[],
  duration: number,
  padBeforeSec = 0.5,
  padAfterSec = 1.5
): BRollRange[] {
  if (!timestamps.length || duration <= 0) return [];
  const raw = timestamps
    .map((t) => ({
      start: Math.max(0, Number((t - padBeforeSec).toFixed(3))),
      end: Math.min(duration, Number((t + padAfterSec).toFixed(3))),
      reason: "scene_change" as const,
    }))
    .filter((r) => r.end > r.start)
    .sort((a, b) => a.start - b.start);

  const merged: BRollRange[] = [];
  for (const curr of raw) {
    const prev = merged[merged.length - 1];
    if (prev && curr.start <= prev.end) {
      prev.end = Math.max(prev.end, curr.end);
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

export async function generateThumbnail(
  inputPath: string,
  outPath: string,
  atSec = 0.5
): Promise<void> {
  await execFileAsync(
    "ffmpeg",
    [
      "-y",
      "-ss",
      Math.max(0, atSec).toFixed(2),
      "-i",
      inputPath,
      "-frames:v",
      "1",
      "-vf",
      "scale=540:-2",
      "-q:v",
      "3",
      outPath,
    ],
    { maxBuffer: 1024 * 1024 * 8 }
  );
}

export function filmstripPath(projectId: string): string {
  return path.join(THUMBS_DIR, `${path.basename(projectId)}_strip.jpg`);
}

/**
 * Tiles evenly spaced frames into one image for the editor timeline.
 * Decodes keyframes only (the proxy has one per second), so long clips stay cheap.
 */
export async function generateFilmstrip(
  proxyPath: string,
  outPath: string,
  duration: number
): Promise<void> {
  const rate = (FILMSTRIP_FRAMES / Math.max(0.5, duration)).toFixed(5);
  const tmp = `${outPath}.${process.pid}.${Date.now()}.tmp.jpg`;
  try {
    await execFileAsync(
      "ffmpeg",
      [
        "-y",
        ...(duration >= FILMSTRIP_FRAMES ? ["-skip_frame", "nokey"] : []),
        "-i",
        proxyPath,
        "-an",
        "-vf",
        `fps=${rate}:start_time=0,tpad=stop_mode=clone:stop=${FILMSTRIP_FRAMES},scale=96:96:force_original_aspect_ratio=increase,crop=96:96,tile=${FILMSTRIP_FRAMES}x1`,
        "-frames:v",
        "1",
        "-q:v",
        "5",
        tmp,
      ],
      { maxBuffer: 1024 * 1024 * 8 }
    );
    await fs.rename(tmp, outPath);
  } catch (err) {
    await fs.unlink(tmp).catch(() => {});
    throw err;
  }
}

function escapeFilterPath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

export interface RenderOptions {
  projectId: string;
  sourcePath: string;
  segments: Segment[];
  words: WordToken[];
  captionStyle: CaptionStyleConfig;
  audio: AudioConfig;
  aspectRatio: AspectRatio;
  resolution: Resolution;
  burnCaptions: boolean;
  watermark: boolean;
  overlays?: OverlayItem[];
  fadeEdgesSec?: number;
}

function escapeDrawtextValue(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/:/g, "\\:")
    .replace(/'/g, "\\'")
    .replace(/%/g, "\\%");
}

function mapSourceRangeToOutput(
  start: number,
  end: number,
  active: Segment[]
): { outStart: number; outEnd: number } | null {
  let cursor = 0;
  let outStart: number | null = null;
  let outEnd: number | null = null;
  for (const seg of active) {
    const segLen = seg.sourceEnd - seg.sourceStart;
    const ovStart = Math.max(start, seg.sourceStart);
    const ovEnd = Math.min(end, seg.sourceEnd);
    if (ovEnd > ovStart) {
      const s = cursor + (ovStart - seg.sourceStart);
      const e = cursor + (ovEnd - seg.sourceStart);
      outStart = outStart === null ? s : Math.min(outStart, s);
      outEnd = outEnd === null ? e : Math.max(outEnd, e);
    }
    cursor += segLen;
  }
  if (outStart === null || outEnd === null || outEnd <= outStart) return null;
  return {
    outStart: Number(outStart.toFixed(3)),
    outEnd: Number(outEnd.toFixed(3)),
  };
}

export async function renderTimelineToMp4(opts: RenderOptions): Promise<{
  filename: string;
  outputPath: string;
  fileSizeBytes: number;
  outputDuration: number;
}> {
  await ensureDataDirs();
  const active = opts.segments
    .filter((s) => s.enabled && s.sourceEnd - s.sourceStart >= 0.08)
    .sort((a, b) => a.sourceStart - b.sourceStart);

  if (active.length === 0) {
    throw new Error("No enabled segments left to export.");
  }

  const probe = await probeVideo(opts.sourcePath);
  const { width, height } = getOutputDimensions(opts.aspectRatio, opts.resolution);
  const fadeSec = Math.max(0, Math.min(0.06, opts.audio.crossfadeMs / 1000));
  const exportId = `exp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const filename = `${opts.projectId}_${opts.resolution}_${exportId}.mp4`;
  const outputPath = path.join(EXPORTS_DIR, filename);

  // Resolve valid image overlay inputs stored inside OVERLAYS_DIR
  const imageOverlays: Array<{
    item: OverlayItem;
    filePath: string;
    outStart: number;
    outEnd: number;
  }> = [];
  const symbolOverlays: Array<{
    item: OverlayItem;
    outStart: number;
    outEnd: number;
  }> = [];

  for (const ov of opts.overlays ?? []) {
    const mapped = mapSourceRangeToOutput(ov.start, ov.end, active);
    if (!mapped) continue;
    if (ov.type === "image" && ov.srcOrGlyph.startsWith("/api/media/overlays/")) {
      const baseName = path.basename(ov.srcOrGlyph);
      const resolved = path.resolve(OVERLAYS_DIR, baseName);
      if (resolved.startsWith(OVERLAYS_DIR + path.sep)) {
        try {
          await fs.access(resolved);
          imageOverlays.push({ item: ov, filePath: resolved, ...mapped });
        } catch {
          // Skip missing overlay file cleanly
        }
      }
    } else if (ov.type === "symbol" && ov.srcOrGlyph.trim()) {
      symbolOverlays.push({ item: ov, ...mapped });
    }
  }

  let assPath: string | null = null;
  try {
    if (opts.burnCaptions && opts.captionStyle.enabled && opts.words.length > 0) {
      assPath = path.join(EXPORTS_DIR, `${exportId}.ass`);
      const assContent = generateAssSubtitles(
        opts.words,
        active,
        opts.captionStyle,
        width,
        height
      );
      await fs.writeFile(assPath, assContent, "utf8");
    }

    const filterParts: string[] = [];
    const concatInputs: string[] = [];

    active.forEach((seg, idx) => {
      const start = Math.max(0, seg.sourceStart);
      const end = Math.min(probe.duration || seg.sourceEnd, seg.sourceEnd);
      const len = Math.max(0.08, end - start);
      filterParts.push(
        `[0:v]trim=start=${start.toFixed(3)}:end=${end.toFixed(3)},setpts=PTS-STARTPTS[v${idx}]`
      );
      if (probe.hasAudio) {
        const fadeOutStart = Math.max(0, len - fadeSec);
        const fadeFilter =
          fadeSec > 0 && len > fadeSec * 3
            ? `,afade=t=in:st=0:d=${fadeSec.toFixed(3)},afade=t=out:st=${fadeOutStart.toFixed(3)}:d=${fadeSec.toFixed(3)}`
            : "";
        filterParts.push(
          `[0:a]atrim=start=${start.toFixed(3)}:end=${end.toFixed(3)},asetpts=PTS-STARTPTS${fadeFilter}[a${idx}]`
        );
      } else {
        filterParts.push(
          `anullsrc=channel_layout=stereo:sample_rate=44100:d=${len.toFixed(3)}[a${idx}]`
        );
      }
      concatInputs.push(`[v${idx}][a${idx}]`);
    });

    filterParts.push(
      `${concatInputs.join("")}concat=n=${active.length}:v=1:a=1[vcat][acat]`
    );

    const videoPost: string[] = [
      `scale=${width}:${height}:force_original_aspect_ratio=increase`,
      `crop=${width}:${height}`,
      `fps=30`,
      `format=yuv420p`,
    ];

    if (assPath) {
      videoPost.push(`ass='${escapeFilterPath(assPath)}'`);
    }

    // Symbol / badge overlays via drawtext
    for (const sym of symbolOverlays) {
      const fontSize = Math.max(
        20,
        Math.round(height * 0.065 * Math.max(0.3, Math.min(2.2, sym.item.scale)))
      );
      const xExpr = `max(0,min(w-tw,w*${sym.item.x.toFixed(3)}-tw/2))`;
      const yExpr = `max(0,min(h-th,h*${sym.item.y.toFixed(3)}-th/2))`;
      const enableExpr = `between(t,${sym.outStart.toFixed(3)},${sym.outEnd.toFixed(3)})`;
      const isBadge = sym.item.srcOrGlyph.length > 1;
      const boxPart = isBadge
        ? `:box=1:boxcolor=0xf59e0b@0.92:boxborderw=${Math.round(fontSize * 0.28)}:fontcolor=0x111215`
        : `:fontcolor=white:shadowcolor=black@0.75:shadowx=2:shadowy=2`;
      videoPost.push(
        `drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf:text='${escapeDrawtextValue(sym.item.srcOrGlyph)}':fontsize=${fontSize}:x='${xExpr}':y='${yExpr}'${boxPart}:enable='${enableExpr}'`
      );
    }

    if (opts.watermark) {
      const wmSize = Math.round(height * 0.022);
      const pad = Math.round(width * 0.045);
      videoPost.push(
        `drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf:text='Cutiva FREE':x=w-tw-${pad}:y=${pad}:fontsize=${wmSize}:fontcolor=white@0.82:box=1:boxcolor=black@0.48:boxborderw=${Math.round(wmSize * 0.35)}`
      );
    }

    const totalOutSec = active.reduce(
      (acc, s) =>
        acc +
        Math.max(
          0.08,
          Math.min(probe.duration || s.sourceEnd, s.sourceEnd) - Math.max(0, s.sourceStart)
        ),
      0
    );
    const edgeFade =
      opts.fadeEdgesSec && opts.fadeEdgesSec > 0 && totalOutSec > opts.fadeEdgesSec * 2.5
        ? Number(opts.fadeEdgesSec.toFixed(3))
        : 0;

    if (edgeFade > 0 && imageOverlays.length === 0) {
      const fadeOutAt = Math.max(0, totalOutSec - edgeFade).toFixed(3);
      videoPost.push(`fade=t=in:st=0:d=${edgeFade}`, `fade=t=out:st=${fadeOutAt}:d=${edgeFade}`);
    }

    let currentVideoLabel = imageOverlays.length > 0 ? "vbase" : "vout";
    filterParts.push(`[vcat]${videoPost.join(",")}[${currentVideoLabel}]`);

    // Image overlays composited sequentially with FFmpeg overlay filter
    imageOverlays.forEach((ov, idx) => {
      const inputIdx = idx + 1;
      const targetW = Math.max(
        48,
        Math.round((width * Math.max(0.1, Math.min(0.95, ov.item.scale))) / 2) * 2
      );
      const scaledLabel = `ov${idx}`;
      const isLast = idx === imageOverlays.length - 1;
      const nextLabel = isLast && edgeFade === 0 ? "vout" : `vmix${idx}`;
      const xExpr = `max(0,min(W-w,W*${ov.item.x.toFixed(3)}-w/2))`;
      const yExpr = `max(0,min(H-h,H*${ov.item.y.toFixed(3)}-h/2))`;
      const enableExpr = `between(t,${ov.outStart.toFixed(3)},${ov.outEnd.toFixed(3)})`;
      filterParts.push(`[${inputIdx}:v]scale=${targetW}:-2[${scaledLabel}]`);
      filterParts.push(
        `[${currentVideoLabel}][${scaledLabel}]overlay=x='${xExpr}':y='${yExpr}':enable='${enableExpr}'[${nextLabel}]`
      );
      currentVideoLabel = nextLabel;
    });

    if (edgeFade > 0 && imageOverlays.length > 0) {
      const fadeOutAt = Math.max(0, totalOutSec - edgeFade).toFixed(3);
      filterParts.push(
        `[${currentVideoLabel}]fade=t=in:st=0:d=${edgeFade},fade=t=out:st=${fadeOutAt}:d=${edgeFade}[vout]`
      );
    }

    const audioPost: string[] = [];
    if (opts.audio.denoise) {
      audioPost.push("highpass=f=80", "afftdn=nf=-25");
    }
    if (Math.abs(opts.audio.volume - 1) > 0.02) {
      audioPost.push(`volume=${opts.audio.volume.toFixed(2)}`);
    }
    audioPost.push(
      `loudnorm=I=${opts.audio.normalizeLufs}:TP=-1.5:LRA=11`,
      "aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo"
    );
    if (edgeFade > 0) {
      const fadeOutAt = Math.max(0, totalOutSec - edgeFade).toFixed(3);
      audioPost.push(`afade=t=in:st=0:d=${edgeFade}`, `afade=t=out:st=${fadeOutAt}:d=${edgeFade}`);
    }
    filterParts.push(`[acat]${audioPost.join(",")}[aout]`);

    const crf = opts.resolution === "4k" ? "20" : opts.resolution === "1080p" ? "21" : "23";
    const preset = "veryfast";

    const ffmpegArgs = ["-y", "-threads", "2", "-i", opts.sourcePath];
    for (const ov of imageOverlays) {
      ffmpegArgs.push("-i", ov.filePath);
    }
    ffmpegArgs.push(
      "-filter_complex",
      filterParts.join(";"),
      "-filter_complex_threads",
      "1",
      "-map",
      "[vout]",
      "-map",
      "[aout]",
      "-c:v",
      "libx264",
      "-preset",
      preset,
      "-threads",
      "2",
      "-crf",
      crf,
      "-movflags",
      "+faststart",
      "-c:a",
      "aac",
      "-b:a",
      opts.resolution === "4k" ? "192k" : "160k",
      "-ar",
      "44100",
      outputPath
    );

    await execFileAsync("ffmpeg", ffmpegArgs, { maxBuffer: 1024 * 1024 * 32 });

    const stat = await fs.stat(outputPath);
    const outDuration = active.reduce(
      (acc, s) => acc + (s.sourceEnd - s.sourceStart),
      0
    );

    return {
      filename,
      outputPath,
      fileSizeBytes: stat.size,
      outputDuration: Number(outDuration.toFixed(2)),
    };
  } finally {
    if (assPath) {
      await fs.unlink(assPath).catch(() => {});
    }
  }
}

export interface ConcatOptions {
  inputPaths: string[];
  outputPath: string;
  aspectRatio: AspectRatio;
  resolution: Resolution;
  watermark: boolean;
}

/**
 * Merges multiple normalized MP4 clips (same dimensions, 30fps, H.264/AAC)
 * in exact order into one single final MP4 using FFmpeg's concat demuxer.
 * Uses instant lossless stream-copy when watermark=false, or adds the Free-tier
 * watermark in a single pass when watermark=true.
 */
export async function concatVideosToMp4(opts: ConcatOptions): Promise<{
  outputPath: string;
  fileSizeBytes: number;
  outputDuration: number;
}> {
  if (opts.inputPaths.length === 0) {
    throw new Error("No video clips provided to merge.");
  }

  await ensureDataDirs();
  const listPath = path.join(
    EXPORTS_DIR,
    `concat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.txt`
  );

  try {
    const lines = opts.inputPaths.map((p) => {
      const escaped = path.resolve(p).replace(/'/g, "'\\''");
      return `file '${escaped}'`;
    });
    await fs.writeFile(listPath, `${lines.join("\n")}\n`, "utf8");

    const args = ["-y", "-f", "concat", "-safe", "0", "-i", listPath];

    if (opts.watermark) {
      const { width, height } = getOutputDimensions(opts.aspectRatio, opts.resolution);
      const wmSize = Math.round(height * 0.022);
      const pad = Math.round(width * 0.045);
      const crf = opts.resolution === "4k" ? "20" : opts.resolution === "1080p" ? "21" : "23";
      args.push(
        "-vf",
        `drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf:text='Cutiva FREE':x=w-tw-${pad}:y=${pad}:fontsize=${wmSize}:fontcolor=white@0.82:box=1:boxcolor=black@0.48:boxborderw=${Math.round(wmSize * 0.35)}`,
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-threads",
        "2",
        "-crf",
        crf,
        "-c:a",
        "copy",
        "-movflags",
        "+faststart",
        opts.outputPath
      );
    } else {
      args.push("-c", "copy", "-movflags", "+faststart", opts.outputPath);
    }

    await execFileAsync("ffmpeg", args, { maxBuffer: 1024 * 1024 * 32 });

    const [stat, probe] = await Promise.all([
      fs.stat(opts.outputPath),
      probeVideo(opts.outputPath),
    ]);

    return {
      outputPath: opts.outputPath,
      fileSizeBytes: stat.size,
      outputDuration: Number(probe.duration.toFixed(2)),
    };
  } finally {
    await fs.unlink(listPath).catch(() => {});
  }
}

