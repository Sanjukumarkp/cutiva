import { NextResponse } from "next/server";
import { computeOutputDuration } from "@/lib/presets";
import { listProjects, saveBatch } from "@/lib/store";
import { BatchJob } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Groups existing demo talking-head clips into a ready-to-export batch
 * so anyone can test bulk export + ZIP bundling with one click.
 */
export async function POST() {
  const projects = await listProjects();
  const demos = projects.filter((p) => p.status === "ready").slice(0, 3);
  if (demos.length === 0) {
    return NextResponse.json(
      { error: "No ready projects available to build a sample batch." },
      { status: 400 }
    );
  }

  const now = new Date().toISOString();
  const batch: BatchJob = {
    id: `batch_demo_${Date.now()}`,
    name: `Sample UGC Batch (${demos.length} clips)`,
    createdAt: now,
    updatedAt: now,
    presetId: "ugc_snappy",
    targetResolution: "1080p",
    status: "completed",
    autoMerge: true,
    exportMode: "merge",
    exportStatus: "idle",
    exportProgress: 0,
    exportMessage: "",
    items: demos.map((p) => ({
      projectId: p.id,
      title: p.title,
      filename: p.originalFilename,
      status: "ready",
      progress: 100,
      statusMessage: "Ready",
      thumbnailUrl: p.thumbnailUrl,
      originalDuration: p.timeline.duration,
      editedDuration: computeOutputDuration(p.timeline.segments),
    })),
  };

  await saveBatch(batch);
  return NextResponse.json({ batch }, { status: 201 });
}
