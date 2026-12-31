import { ProjectRecord } from "./types";

export interface OtioRationalTime {
  OTIO_SCHEMA: "RationalTime.1";
  rate: number;
  value: number;
}

export interface OtioTimeRange {
  OTIO_SCHEMA: "TimeRange.1";
  start_time: OtioRationalTime;
  duration: OtioRationalTime;
}

export interface OtioExternalReference {
  OTIO_SCHEMA: "ExternalReference.1";
  name: string;
  target_url: string;
  available_range: OtioTimeRange;
  metadata: Record<string, unknown>;
}

export interface OtioClip {
  OTIO_SCHEMA: "Clip.2";
  name: string;
  source_range: OtioTimeRange;
  media_references: {
    DEFAULT_MEDIA: OtioExternalReference;
  };
  active_media_reference_key: "DEFAULT_MEDIA";
  effects: unknown[];
  markers: unknown[];
  enabled: true;
  metadata: Record<string, unknown>;
}

export interface OtioTrack {
  OTIO_SCHEMA: "Track.1";
  name: string;
  kind: "Video" | "Audio";
  children: OtioClip[];
  source_range: OtioTimeRange | null;
  effects: unknown[];
  markers: unknown[];
  enabled: true;
  metadata: Record<string, unknown>;
}

export interface OtioStack {
  OTIO_SCHEMA: "Stack.1";
  name: string;
  children: OtioTrack[];
  source_range: OtioTimeRange | null;
  effects: unknown[];
  markers: unknown[];
  enabled: true;
  metadata: Record<string, unknown>;
}

export interface OtioTimeline {
  OTIO_SCHEMA: "Timeline.1";
  name: string;
  global_start_time: OtioRationalTime;
  tracks: OtioStack;
  metadata: Record<string, unknown>;
}

function rationalTime(seconds: number, rate: number): OtioRationalTime {
  const safeSeconds = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  return {
    OTIO_SCHEMA: "RationalTime.1",
    rate,
    value: Math.round(safeSeconds * rate),
  };
}

function timeRange(startSec: number, durationSec: number, rate: number): OtioTimeRange {
  return {
    OTIO_SCHEMA: "TimeRange.1",
    start_time: rationalTime(startSec, rate),
    duration: rationalTime(Math.max(0, durationSec), rate),
  };
}

/**
 * Converts a Cutiva non-destructive ProjectRecord into a valid OpenTimelineIO Timeline.1 JSON object.
 * Only enabled segments (including preserved silent B-roll segments) appear on the primary Video track.
 */
export function buildOtioTimeline(
  project: Pick<
    ProjectRecord,
    "id" | "title" | "originalFilename" | "originalUrl" | "originalPath" | "timeline"
  >
): OtioTimeline {
  const fps =
    Number.isFinite(project.timeline.fps) && project.timeline.fps > 0
      ? project.timeline.fps
      : 30;
  const totalSourceDuration = Math.max(
    0,
    Number.isFinite(project.timeline.duration) ? project.timeline.duration : 0
  );
  const targetUrl =
    project.originalUrl || project.originalPath || project.originalFilename || `${project.id}.mp4`;
  const mediaName = project.originalFilename || `${project.id}.mp4`;

  const enabledSegments = project.timeline.segments
    .filter((seg) => seg.enabled && seg.sourceEnd > seg.sourceStart)
    .sort((a, b) => a.sourceStart - b.sourceStart);

  const clips: OtioClip[] = [];
  for (const seg of enabledSegments) {
    const startSec = Math.max(0, seg.sourceStart);
    const endSec =
      totalSourceDuration > 0
        ? Math.min(totalSourceDuration, seg.sourceEnd)
        : seg.sourceEnd;
    const durSec = endSec - startSec;
    if (durSec <= 0) continue;

    const sourceRange = timeRange(startSec, durSec, fps);
    if (sourceRange.duration.value <= 0) continue;

    const mediaRef: OtioExternalReference = {
      OTIO_SCHEMA: "ExternalReference.1",
      name: mediaName,
      target_url: targetUrl,
      available_range: timeRange(0, Math.max(totalSourceDuration, endSec), fps),
      metadata: {},
    };

    clips.push({
      OTIO_SCHEMA: "Clip.2",
      name: seg.label ?? (seg.reason === "speech" ? mediaName : `${seg.reason}`),
      source_range: sourceRange,
      media_references: {
        DEFAULT_MEDIA: mediaRef,
      },
      active_media_reference_key: "DEFAULT_MEDIA",
      effects: [],
      markers: [],
      enabled: true,
      metadata: {
        cutiva: {
          segmentId: seg.id,
          reason: seg.reason,
          ...(seg.label ? { label: seg.label } : {}),
        },
      },
    });
  }

  const videoTrack: OtioTrack = {
    OTIO_SCHEMA: "Track.1",
    name: "Video 1",
    kind: "Video",
    children: clips,
    source_range: null,
    effects: [],
    markers: [],
    enabled: true,
    metadata: {},
  };

  const stack: OtioStack = {
    OTIO_SCHEMA: "Stack.1",
    name: "tracks",
    children: [videoTrack],
    source_range: null,
    effects: [],
    markers: [],
    enabled: true,
    metadata: {},
  };

  return {
    OTIO_SCHEMA: "Timeline.1",
    name: project.title || project.id,
    global_start_time: rationalTime(0, fps),
    tracks: stack,
    metadata: {
      cutiva: {
        projectId: project.id,
        fps,
        sourceDuration: totalSourceDuration,
        excludedSegmentsCount:
          project.timeline.segments.length - enabledSegments.length,
        ...(project.timeline.bRollRanges
          ? { bRollRangesCount: project.timeline.bRollRanges.length }
          : {}),
      },
    },
  };
}
