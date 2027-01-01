import fs from "fs/promises";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { downloadR2ToLocalFile, isR2Configured, uploadFileToR2 } from "@/lib/adapters/storage";
import { renderTimelineToMp4 } from "@/lib/ffmpeg";
import { PLAN_ENTITLEMENTS, resolutionAllowed } from "@/lib/presets";
import { getProject, getSettings, updateProject } from "@/lib/store";
import { AspectRatioSchema, ResolutionSchema, TimelineStateSchema } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ExportRequestSchema = z.object({
  aspectRatio: AspectRatioSchema.optional(),
  resolution: ResolutionSchema.optional(),
  burnCaptions: z.boolean().optional(),
  watermark: z.boolean().optional(),
  timeline: TimelineStateSchema.optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const project = await getProject(id);
  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  const raw = await req.json();
  const parsed = ExportRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid export request" }, { status: 400 });
  }

  const settings = await getSettings();
  const entitlements = PLAN_ENTITLEMENTS[settings.planTier];
  const timeline = parsed.data.timeline ?? project.timeline;
  const resolution = parsed.data.resolution ?? timeline.exportConfig.resolution;
  const aspectRatio = parsed.data.aspectRatio ?? timeline.exportConfig.aspectRatio;
  const burnCaptions = parsed.data.burnCaptions ?? timeline.exportConfig.burnCaptions;

  // Enforce plan resolution cap strictly on the server
  if (!resolutionAllowed(settings.planTier, resolution)) {
    return NextResponse.json(
      {
        error: `${resolution.toUpperCase()} export requires the Pro 4K plan. Upgrade your plan in Settings to unlock 4K UHD exports.`,
        code: "PLAN_UPGRADE_REQUIRED",
      },
      { status: 403 }
    );
  }

  // Watermark is strictly determined by entitlement on the server (free tier always gets watermark)
  const effectiveWatermark = !entitlements.watermarkFree
    ? true
    : Boolean(parsed.data.watermark ?? false);

  try {
    await updateProject(id, (curr) => ({
      ...curr,
      status: "exporting",
      statusMessage: `Rendering ${resolution.toUpperCase()} MP4...`,
      timeline: {
        ...timeline,
        exportConfig: {
          aspectRatio,
          resolution,
          watermark: effectiveWatermark,
          burnCaptions,
        },
      },
    }));

    // If source media was pruned locally, hydrate it from R2 before FFmpeg export
    try {
      await fs.access(project.originalPath);
    } catch {
      if (isR2Configured()) {
        await downloadR2ToLocalFile(
          `uploads/${path.basename(project.originalPath)}`,
          project.originalPath
        );
      }
    }

    // Proxy-to-source relinking: always export from original high-res source file
    const rendered = await renderTimelineToMp4({
      projectId: project.id,
      sourcePath: project.originalPath,
      segments: timeline.segments,
      words: timeline.words,
      captionStyle: timeline.captionStyle,
      audio: timeline.audio,
      aspectRatio,
      resolution,
      burnCaptions,
      watermark: effectiveWatermark,
      overlays: timeline.overlays ?? [],
    });

    if (isR2Configured()) {
      const uploaded = await uploadFileToR2({
        key: `exports/${rendered.filename}`,
        localPath: rendered.outputPath,
        contentType: "video/mp4",
      }).catch((err) => {
        console.warn("R2 export upload failed, keeping local copy:", err);
        return null;
      });
      if (uploaded) {
        await fs.unlink(rendered.outputPath).catch(() => {});
      }
    }

    const record = {
      id: `exp_${Date.now()}`,
      createdAt: new Date().toISOString(),
      resolution,
      aspectRatio,
      watermark: effectiveWatermark,
      outputDuration: rendered.outputDuration,
      fileSizeBytes: rendered.fileSizeBytes,
      url: `/api/media/exports/${rendered.filename}`,
      filename: rendered.filename,
    };

    const updated = await updateProject(id, (curr) => ({
      ...curr,
      status: "ready",
      statusMessage: "Ready to edit",
      exports: [record, ...curr.exports].slice(0, 10),
    }));

    return NextResponse.json({
      export: record,
      project: updated,
    });
  } catch (err) {
    await updateProject(id, (curr) => ({
      ...curr,
      status: "ready",
      statusMessage: "Export failed",
      error: err instanceof Error ? err.message : "Export failed",
    }));
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "FFmpeg export failed" },
      { status: 500 }
    );
  }
}
