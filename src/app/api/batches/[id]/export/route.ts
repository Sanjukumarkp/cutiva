import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isBatchExportActive, runBatchExportInBackground } from "@/lib/batchExport";
import { resolutionAllowed } from "@/lib/presets";
import { getBatch, getSettings } from "@/lib/store";
import { AspectRatioSchema, BatchTransitionSchema, ResolutionSchema } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BatchExportSchema = z.object({
  resolution: ResolutionSchema.optional(),
  aspectRatio: AspectRatioSchema.optional(),
  transition: BatchTransitionSchema.optional(),
  burnCaptions: z.boolean().default(true),
  mode: z.enum(["merge", "zip"]).default("merge"),
  projectOrder: z.array(z.string()).optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const batch = await getBatch(id);
  if (!batch) {
    return NextResponse.json({ error: "Batch not found" }, { status: 404 });
  }

  const raw = await req.json().catch(() => ({}));
  const parsed = BatchExportSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid export options" }, { status: 400 });
  }

  const settings = await getSettings();
  const resolution = parsed.data.resolution ?? batch.targetResolution;

  if (!resolutionAllowed(settings.planTier, resolution)) {
    return NextResponse.json(
      {
        error: `${resolution.toUpperCase()} batch export requires the Pro 4K plan. Switch plans in Settings to unlock 4K UHD.`,
        code: "PLAN_UPGRADE_REQUIRED",
      },
      { status: 403 }
    );
  }

  if (batch.exportStatus === "exporting" && isBatchExportActive(batch.id)) {
    return NextResponse.json({ batch, status: "already_exporting" });
  }

  const readyCount = batch.items.filter((i) => i.status === "ready").length;
  if (readyCount === 0) {
    return NextResponse.json(
      { error: "No completed clips are ready to merge yet." },
      { status: 400 }
    );
  }

  void runBatchExportInBackground(batch, {
    resolution,
    burnCaptions: parsed.data.burnCaptions,
    mode: parsed.data.mode,
    projectOrder: parsed.data.projectOrder,
    aspectRatio: parsed.data.aspectRatio,
    transition: parsed.data.transition,
  });

  return NextResponse.json(
    {
      started: true,
      batchId: batch.id,
      resolution,
      mode: parsed.data.mode,
      clipsQueued: readyCount,
    },
    { status: 202 }
  );
}
