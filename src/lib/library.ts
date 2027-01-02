import { computeOutputDuration } from "./presets";
import { ProjectRecord, ProjectStatus } from "./types";

/** What the home screen needs to list a clip, without its full timeline. */
export interface LibraryClip {
  id: string;
  title: string;
  originalFilename: string;
  createdAt: string;
  updatedAt: string;
  status: ProjectStatus;
  statusMessage: string;
  progress: number;
  error?: string;
  sourceType: ProjectRecord["sourceType"];
  thumbnailUrl: string;
  aspectRatio: string;
  duration: number;
  finalDuration: number;
  exportCount: number;
  latestExportUrl?: string;
}

/** Work with no update for this long was interrupted, for example by a server restart. */
const STALLED_MS = 30 * 60 * 1000;

export function toLibraryClip(p: ProjectRecord): LibraryClip {
  const working = p.status === "processing" || p.status === "uploading";
  const stalled = working && Date.now() - new Date(p.updatedAt).getTime() > STALLED_MS;
  return {
    id: p.id,
    title: p.title,
    originalFilename: p.originalFilename,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    status: stalled ? "error" : p.status,
    statusMessage: p.statusMessage,
    progress: p.progress,
    error: stalled ? "This stopped before it finished." : p.error,
    sourceType: p.sourceType,
    thumbnailUrl: p.thumbnailUrl,
    aspectRatio: p.timeline.exportConfig.aspectRatio,
    duration: p.timeline.duration,
    finalDuration: computeOutputDuration(p.timeline.segments),
    exportCount: p.exports.length,
    latestExportUrl: p.exports[0]?.url,
  };
}
