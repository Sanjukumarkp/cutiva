import {
  AutoCutSettings,
  BrandPreset,
  CaptionStyleConfig,
  CutMode,
  PlanEntitlements,
  PlanTier,
  Resolution,
} from "./types";

export interface CaptionPresetDef {
  id: string;
  name: string;
  description: string;
  style: CaptionStyleConfig;
}

export const CAPTION_PRESETS: CaptionPresetDef[] = [
  {
    id: "ugc_bold_amber",
    name: "UGC Bold Amber",
    description: "High-retention creator hook style with active amber highlight",
    style: {
      presetId: "ugc_bold_amber",
      enabled: true,
      wordsPerLine: 3,
      fontSize: 46,
      positionY: 0.72,
      uppercase: true,
      textColor: "#FFFFFF",
      highlightColor: "#F59E0B",
      outlineColor: "#09090B",
      boxBackground: false,
      boxColor: "rgba(9, 9, 11, 0.75)",
      fontWeight: 800,
    },
  },
  {
    id: "clean_pill",
    name: "Editorial Pill",
    description: "Warm dark pill backdrop ideal for bright outdoor or sunlit clips",
    style: {
      presetId: "clean_pill",
      enabled: true,
      wordsPerLine: 4,
      fontSize: 40,
      positionY: 0.76,
      uppercase: false,
      textColor: "#F8FAFC",
      highlightColor: "#34D399",
      outlineColor: "#09090B",
      boxBackground: true,
      boxColor: "rgba(12, 13, 16, 0.84)",
      fontWeight: 700,
    },
  },
  {
    id: "affiliate_punch",
    name: "Affiliate Punch",
    description: "Fast 2-word bursts with crisp coral emphasis for product CTAs",
    style: {
      presetId: "affiliate_punch",
      enabled: true,
      wordsPerLine: 2,
      fontSize: 52,
      positionY: 0.68,
      uppercase: true,
      textColor: "#FFFFFF",
      highlightColor: "#FB7185",
      outlineColor: "#09090B",
      boxBackground: false,
      boxColor: "rgba(9, 9, 11, 0.75)",
      fontWeight: 900,
    },
  },
  {
    id: "minimal_white",
    name: "Minimal Studio",
    description: "Subtle clean captions with soft contrast for aesthetic reviews",
    style: {
      presetId: "minimal_white",
      enabled: true,
      wordsPerLine: 4,
      fontSize: 36,
      positionY: 0.78,
      uppercase: false,
      textColor: "#F5F4F0",
      highlightColor: "#FDE68A",
      outlineColor: "#141416",
      boxBackground: false,
      boxColor: "rgba(12, 13, 16, 0.6)",
      fontWeight: 600,
    },
  },
];

export const BRAND_PRESETS: BrandPreset[] = [
  {
    id: "merge_full_clips",
    name: "Combine As-Is (Keep Full Clips)",
    description: "No trimming — merges 100% of every uploaded clip in exact order (best for B-roll & reels)",
    captionPresetId: "minimal_white",
    aspectRatio: "9:16",
    silenceThresholdSec: 0.8,
    silencePaddingMs: 150,
    removeFillers: false,
    removeRetakes: false,
    autoApplyDeadSpace: false,
    autoApplyAutoCut: false,
  },
  {
    id: "ugc_snappy",
    name: "Snappy UGC Ad",
    description: "Tight 0.35s silence trim, removes fillers & retakes, bold amber captions",
    captionPresetId: "ugc_bold_amber",
    aspectRatio: "9:16",
    silenceThresholdSec: 0.35,
    silencePaddingMs: 95,
    removeFillers: true,
    removeRetakes: true,
    autoApplyDeadSpace: true,
    autoApplyAutoCut: true,
  },
  {
    id: "affiliate_cta",
    name: "Affiliate Hook & CTA",
    description: "Aggressive pacing with 2-word punch captions optimized for TikTok Shop",
    captionPresetId: "affiliate_punch",
    aspectRatio: "9:16",
    silenceThresholdSec: 0.3,
    silencePaddingMs: 85,
    removeFillers: true,
    removeRetakes: true,
    autoApplyDeadSpace: true,
    autoApplyAutoCut: true,
  },
  {
    id: "editorial_review",
    name: "Clean Talking Head",
    description: "Natural 0.55s breath pacing with dark pill captions for sunlit clips",
    captionPresetId: "clean_pill",
    aspectRatio: "9:16",
    silenceThresholdSec: 0.55,
    silencePaddingMs: 135,
    removeFillers: true,
    removeRetakes: true,
    autoApplyDeadSpace: true,
    autoApplyAutoCut: false,
  },
  {
    id: "raw_minimal",
    name: "Minimal Studio Cut",
    description: "Light silence cleanup only with subtle lower-third studio captions",
    captionPresetId: "minimal_white",
    aspectRatio: "9:16",
    silenceThresholdSec: 0.7,
    silencePaddingMs: 150,
    removeFillers: false,
    removeRetakes: false,
    autoApplyDeadSpace: true,
    autoApplyAutoCut: false,
  },
];

export const PLAN_ENTITLEMENTS: Record<PlanTier, PlanEntitlements> = {
  free: {
    tier: "free",
    name: "Free",
    priceLabel: "$0/mo",
    maxResolution: "1080p",
    watermarkFree: false,
    maxBatchSize: 3,
    maxMonthlyExports: "5 exports",
    features: [
      "Auto-cut & dead-space removal",
      "Auto captions & highlight finder",
      "Teleprompter recorder",
      "Up to 1080p export (with watermark)",
      "Batch edit up to 3 videos",
    ],
  },
  creator: {
    tier: "creator",
    name: "Creator",
    priceLabel: "$19/mo",
    maxResolution: "1080p",
    watermarkFree: true,
    maxBatchSize: 10,
    maxMonthlyExports: "60 exports",
    features: [
      "Everything in Free",
      "Watermark-free exports",
      "Up to 1080p Full HD",
      "Batch edit up to 10 videos",
      "Custom brand caption presets",
    ],
  },
  pro: {
    tier: "pro",
    name: "Pro 4K",
    priceLabel: "$39/mo",
    maxResolution: "4k",
    watermarkFree: true,
    maxBatchSize: 10,
    maxMonthlyExports: "Unlimited",
    features: [
      "Everything in Creator",
      "Watermark-free 4K UHD exports",
      "Priority batch rendering (10 videos)",
      "SRT & proxy-to-source 4K relinking",
      "Full AI Agent command bar",
    ],
  },
};

export function getCaptionPreset(id: string): CaptionStyleConfig {
  return (
    CAPTION_PRESETS.find((p) => p.id === id)?.style ?? CAPTION_PRESETS[0].style
  );
}

export function getBrandPreset(id: string): BrandPreset {
  return BRAND_PRESETS.find((p) => p.id === id) ?? BRAND_PRESETS[0];
}

export function resolutionAllowed(
  tier: PlanTier,
  resolution: Resolution
): boolean {
  const rank: Record<Resolution, number> = { "720p": 1, "1080p": 2, "4k": 3 };
  return rank[resolution] <= rank[PLAN_ENTITLEMENTS[tier].maxResolution];
}

export function getOutputDimensions(
  aspectRatio: "9:16" | "1:1" | "16:9",
  resolution: Resolution
): { width: number; height: number } {
  if (aspectRatio === "9:16") {
    if (resolution === "4k") return { width: 2160, height: 3840 };
    if (resolution === "1080p") return { width: 1080, height: 1920 };
    return { width: 720, height: 1280 };
  }
  if (aspectRatio === "1:1") {
    if (resolution === "4k") return { width: 2160, height: 2160 };
    if (resolution === "1080p") return { width: 1080, height: 1080 };
    return { width: 720, height: 720 };
  }
  if (resolution === "4k") return { width: 3840, height: 2160 };
  if (resolution === "1080p") return { width: 1920, height: 1080 };
  return { width: 1280, height: 720 };
}

/** Frames in one editor timeline filmstrip image. */
export const FILMSTRIP_FRAMES = 24;

export function computeOutputDuration(
  segments: { sourceStart: number; sourceEnd: number; enabled: boolean }[]
): number {
  return segments
    .filter((s) => s.enabled && s.sourceEnd > s.sourceStart)
    .reduce((acc, s) => acc + (s.sourceEnd - s.sourceStart), 0);
}

export function formatTime(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const whole = Math.floor(rem);
  const tenths = Math.floor((rem - whole) * 10);
  return `${mins}:${String(whole).padStart(2, "0")}.${tenths}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const FILLER_WORDS = new Set([
  "um",
  "uh",
  "uhh",
  "umm",
  "er",
  "ah",
  "hmm",
  "like",
  "basically",
  "actually",
  "literally",
  "honestly",
]);

export const DEFAULT_START_PADDING_MS = 120;
export const DEFAULT_END_PADDING_MS = 200;

export interface CutModePreset {
  mode: CutMode;
  label: string;
  description: string;
  silenceThresholdSec: number;
  startPaddingMs: number;
  endPaddingMs: number;
  removeFillers: boolean;
  removeRetakes: boolean;
}

export const CUT_MODE_PRESETS: Record<CutMode, CutModePreset> = {
  conservative: {
    mode: "conservative",
    label: "Conservative",
    description: "Long pauses only (>= 0.8s); keeps fillers and retakes.",
    silenceThresholdSec: 0.8,
    startPaddingMs: DEFAULT_START_PADDING_MS,
    endPaddingMs: DEFAULT_END_PADDING_MS,
    removeFillers: false,
    removeRetakes: false,
  },
  balanced: {
    mode: "balanced",
    label: "Balanced",
    description: "Pauses (>= 0.45s) and filler words; keeps retakes for review.",
    silenceThresholdSec: 0.45,
    startPaddingMs: DEFAULT_START_PADDING_MS,
    endPaddingMs: DEFAULT_END_PADDING_MS,
    removeFillers: true,
    removeRetakes: false,
  },
  tight: {
    mode: "tight",
    label: "Tight",
    description: "Pauses (>= 0.30s), fillers, and retakes (keeps last clean take).",
    silenceThresholdSec: 0.3,
    startPaddingMs: DEFAULT_START_PADDING_MS,
    endPaddingMs: DEFAULT_END_PADDING_MS,
    removeFillers: true,
    removeRetakes: true,
  },
};

export function getCutModeSettings(mode: CutMode): Partial<AutoCutSettings> {
  const preset = CUT_MODE_PRESETS[mode];
  return {
    cutMode: preset.mode,
    silenceThresholdSec: preset.silenceThresholdSec,
    startPaddingMs: preset.startPaddingMs,
    endPaddingMs: preset.endPaddingMs,
    removeFillers: preset.removeFillers,
    removeRetakes: preset.removeRetakes,
  };
}

