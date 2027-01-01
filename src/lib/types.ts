import { z } from "zod";

export const AspectRatioSchema = z.enum(["9:16", "1:1", "16:9"]);
export type AspectRatio = z.infer<typeof AspectRatioSchema>;

export const ResolutionSchema = z.enum(["720p", "1080p", "4k"]);
export type Resolution = z.infer<typeof ResolutionSchema>;

export const PlanTierSchema = z.enum(["free", "creator", "pro"]);
export type PlanTier = z.infer<typeof PlanTierSchema>;

export const WordTokenSchema = z.object({
  id: z.string(),
  text: z.string(),
  start: z.number(),
  end: z.number(),
  deleted: z.boolean().default(false),
  confidence: z.number().default(0.95),
  isFiller: z.boolean().default(false),
  isRetake: z.boolean().default(false),
  speaker: z.string().optional(),
});
export type WordToken = z.infer<typeof WordTokenSchema>;

export const SegmentReasonSchema = z.enum([
  "speech",
  "hook",
  "silence",
  "filler",
  "retake",
  "manual_cut",
  "highlight",
]);
export type SegmentReason = z.infer<typeof SegmentReasonSchema>;

export const SegmentSchema = z.object({
  id: z.string(),
  sourceStart: z.number(),
  sourceEnd: z.number(),
  enabled: z.boolean().default(true),
  reason: SegmentReasonSchema.default("speech"),
  label: z.string().optional(),
});
export type Segment = z.infer<typeof SegmentSchema>;

export const HighlightClipSchema = z.object({
  id: z.string(),
  title: z.string(),
  start: z.number(),
  end: z.number(),
  duration: z.number(),
  hookScore: z.number().min(0).max(100),
  openingLine: z.string(),
  reason: z.string(),
  hasCta: z.boolean().default(false),
});
export type HighlightClip = z.infer<typeof HighlightClipSchema>;

export const CaptionStyleConfigSchema = z.object({
  presetId: z.string().default("ugc_bold_amber"),
  enabled: z.boolean().default(true),
  wordsPerLine: z.number().min(1).max(6).default(3),
  fontSize: z.number().min(20).max(76).default(44),
  positionY: z.number().min(0.15).max(0.88).default(0.72),
  uppercase: z.boolean().default(true),
  textColor: z.string().default("#FFFFFF"),
  highlightColor: z.string().default("#F59E0B"),
  outlineColor: z.string().default("#0A0A0C"),
  boxBackground: z.boolean().default(false),
  boxColor: z.string().default("rgba(10, 10, 12, 0.78)"),
  fontWeight: z.number().default(800),
});
export type CaptionStyleConfig = z.infer<typeof CaptionStyleConfigSchema>;

export const AudioConfigSchema = z.object({
  normalizeLufs: z.number().default(-14),
  crossfadeMs: z.number().min(0).max(100).default(25),
  volume: z.number().min(0).max(2).default(1),
  denoise: z.boolean().default(false),
});
export type AudioConfig = z.infer<typeof AudioConfigSchema>;

export const CutModeSchema = z.enum(["conservative", "balanced", "tight"]);
export type CutMode = z.infer<typeof CutModeSchema>;

export const BRollRangeSchema = z.object({
  start: z.number(),
  end: z.number(),
  reason: z.enum(["scene_change", "visual_motion"]),
});
export type BRollRange = z.infer<typeof BRollRangeSchema>;

export const AutoCutSettingsSchema = z.object({
  cutMode: CutModeSchema.optional(),
  silenceThresholdSec: z.number().min(0.15).max(2.0).default(0.4),
  silencePaddingMs: z.number().min(40).max(300).default(110),
  startPaddingMs: z.number().min(0).max(500).default(120).optional(),
  endPaddingMs: z.number().min(0).max(500).default(200).optional(),
  preserveBRoll: z.boolean().default(true).optional(),
  noiseDb: z.number().min(-55).max(-15).default(-32),
  removeFillers: z.boolean().default(true),
  removeRetakes: z.boolean().default(true),
});
export type AutoCutSettings = z.infer<typeof AutoCutSettingsSchema>;

export const ExportConfigSchema = z.object({
  aspectRatio: AspectRatioSchema.default("9:16"),
  resolution: ResolutionSchema.default("1080p"),
  watermark: z.boolean().default(false),
  burnCaptions: z.boolean().default(true),
});
export type ExportConfig = z.infer<typeof ExportConfigSchema>;

export const OverlayItemSchema = z.object({
  id: z.string(),
  type: z.enum(["image", "symbol"]),
  srcOrGlyph: z.string(),
  label: z.string().optional(),
  x: z.number().min(0).max(1).default(0.5),
  y: z.number().min(0).max(1).default(0.25),
  scale: z.number().min(0.1).max(2.5).default(0.3),
  start: z.number().min(0).default(0),
  end: z.number().min(0),
});
export type OverlayItem = z.infer<typeof OverlayItemSchema>;

export const TimelineStateSchema = z.object({
  duration: z.number(),
  width: z.number(),
  height: z.number(),
  fps: z.number(),
  segments: z.array(SegmentSchema),
  words: z.array(WordTokenSchema),
  silences: z.array(z.object({ start: z.number(), end: z.number() })).default([]),
  bRollRanges: z.array(BRollRangeSchema).optional(),
  highlights: z.array(HighlightClipSchema).default([]),
  overlays: z.array(OverlayItemSchema).default([]).optional(),
  captionStyle: CaptionStyleConfigSchema,
  audio: AudioConfigSchema,
  autoCut: AutoCutSettingsSchema,
  exportConfig: ExportConfigSchema,
  waveformPeaks: z.array(z.number()).default([]),
});
export type TimelineState = z.infer<typeof TimelineStateSchema>;

export const ExportRecordSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  resolution: ResolutionSchema,
  aspectRatio: AspectRatioSchema,
  watermark: z.boolean(),
  outputDuration: z.number(),
  fileSizeBytes: z.number(),
  url: z.string(),
  filename: z.string(),
});
export type ExportRecord = z.infer<typeof ExportRecordSchema>;

export const AgentLogEntrySchema = z.object({
  id: z.string(),
  timestamp: z.string(),
  role: z.enum(["user", "agent"]),
  text: z.string(),
  summary: z.string().optional(),
});
export type AgentLogEntry = z.infer<typeof AgentLogEntrySchema>;

export const ProjectStatusSchema = z.enum([
  "uploading",
  "processing",
  "ready",
  "exporting",
  "error",
]);
export type ProjectStatus = z.infer<typeof ProjectStatusSchema>;

export const ProjectRecordSchema = z.object({
  id: z.string(),
  title: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  status: ProjectStatusSchema,
  statusMessage: z.string().default("Ready"),
  progress: z.number().min(0).max(100).default(100),
  error: z.string().optional(),
  sourceType: z.enum(["upload", "teleprompter", "demo"]).default("upload"),
  originalFilename: z.string(),
  originalUrl: z.string(),
  proxyUrl: z.string(),
  thumbnailUrl: z.string(),
  originalPath: z.string(),
  proxyPath: z.string(),
  thumbnailPath: z.string(),
  wavPath: z.string().optional(),
  script: z.string().default(""),
  sttProvider: z.string().default("local-silence-align"),
  batchId: z.string().optional(),
  brandPresetId: z.string().optional(),
  timeline: TimelineStateSchema,
  exports: z.array(ExportRecordSchema).default([]),
  agentLog: z.array(AgentLogEntrySchema).default([]),
});
export type ProjectRecord = z.infer<typeof ProjectRecordSchema>;

export const BrandPresetSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  captionPresetId: z.string(),
  aspectRatio: AspectRatioSchema,
  silenceThresholdSec: z.number(),
  silencePaddingMs: z.number(),
  removeFillers: z.boolean(),
  removeRetakes: z.boolean(),
  autoApplyDeadSpace: z.boolean(),
  autoApplyAutoCut: z.boolean(),
});
export type BrandPreset = z.infer<typeof BrandPresetSchema>;

export const BatchItemSchema = z.object({
  projectId: z.string(),
  title: z.string(),
  filename: z.string(),
  status: ProjectStatusSchema,
  progress: z.number(),
  statusMessage: z.string(),
  thumbnailUrl: z.string().default(""),
  originalDuration: z.number().default(0),
  editedDuration: z.number().default(0),
  exportUrl: z.string().optional(),
  exportFilename: z.string().optional(),
  exportedResolution: ResolutionSchema.optional(),
  exportSizeBytes: z.number().optional(),
  error: z.string().optional(),
  missing: z.boolean().optional(),
});
export type BatchItem = z.infer<typeof BatchItemSchema>;

export const BatchTransitionSchema = z.enum(["cut", "fade"]);
export type BatchTransition = z.infer<typeof BatchTransitionSchema>;

export const BatchJobSchema = z.object({
  id: z.string(),
  name: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  presetId: z.string(),
  targetResolution: ResolutionSchema,
  aspectRatio: AspectRatioSchema.optional(),
  transition: BatchTransitionSchema.default("cut").optional(),
  status: z.enum(["queued", "processing", "completed", "partial_error"]),
  autoMerge: z.boolean().default(true).optional(),
  exportMode: z.enum(["merge", "zip"]).default("merge").optional(),
  exportStatus: z.enum(["idle", "exporting", "ready", "error"]).default("idle"),
  exportProgress: z.number().default(0),
  exportMessage: z.string().default(""),
  mergedUrl: z.string().optional(),
  mergedFilename: z.string().optional(),
  mergedDuration: z.number().optional(),
  mergedSizeBytes: z.number().optional(),
  mergedResolution: ResolutionSchema.optional(),
  mergedSrtUrl: z.string().optional(),
  mergedWatermark: z.boolean().optional(),
  zipUrl: z.string().optional(),
  zipFilename: z.string().optional(),
  zipSizeBytes: z.number().optional(),
  items: z.array(BatchItemSchema),
});
export type BatchJob = z.infer<typeof BatchJobSchema>;

export const AppSettingsSchema = z.object({
  planTier: PlanTierSchema.default("pro"),
  defaultBrandPresetId: z.string().default("ugc_snappy"),
});
export type AppSettings = z.infer<typeof AppSettingsSchema>;

export interface PlanEntitlements {
  tier: PlanTier;
  name: string;
  priceLabel: string;
  maxResolution: Resolution;
  watermarkFree: boolean;
  maxBatchSize: number;
  maxMonthlyExports: string;
  features: string[];
}

export interface AgentRunResult {
  actionSummary: string;
  replyText: string;
  warning?: string;
  removedWordPercent?: number;
  changedSegments: boolean;
  changedCaptions: boolean;
  changedExport: boolean;
  timeline: TimelineState;
}
