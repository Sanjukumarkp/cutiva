import { NextRequest, NextResponse } from "next/server";
import { runBatchInBackground, saveUploadedFile } from "@/lib/pipeline";
import { PLAN_ENTITLEMENTS } from "@/lib/presets";
import { getSettings, listBatches, listProjects, saveBatch } from "@/lib/store";
import { AspectRatio, BatchItem, BatchJob, BatchTransition, Resolution } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const [batches, projects] = await Promise.all([listBatches(), listProjects()]);
  const existingIds = new Set(projects.map((p) => p.id));
  const enriched = batches.map((b) => ({
    ...b,
    items: b.items.map((item) => ({
      ...item,
      missing: !existingIds.has(item.projectId),
    })),
  }));
  return NextResponse.json({ batches: enriched });
}

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const files = form
      .getAll("files")
      .filter((f): f is File => f instanceof File && f.size > 0);

    if (files.length === 0) {
      return NextResponse.json(
        { error: "Please attach at least 1 video file." },
        { status: 400 }
      );
    }

    const settings = await getSettings();
    const entitlements = PLAN_ENTITLEMENTS[settings.planTier];
    const maxAllowed = Math.min(10, entitlements.maxBatchSize);

    if (files.length > 10) {
      return NextResponse.json(
        { error: "Batch editing supports up to 10 videos per batch." },
        { status: 400 }
      );
    }
    if (files.length > maxAllowed) {
      return NextResponse.json(
        {
          error: `Your ${entitlements.name} plan allows up to ${maxAllowed} videos per batch. Upgrade to Creator or Pro 4K for up to 10 videos.`,
        },
        { status: 403 }
      );
    }

    const batchName =
      String(form.get("name") ?? "").trim() ||
      `Batch ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} (${files.length} clips)`;
    const presetId = String(form.get("presetId") ?? "ugc_snappy").trim();
    const targetResRaw = String(form.get("targetResolution") ?? "1080p");
    const targetResolution: Resolution =
      targetResRaw === "4k" || targetResRaw === "720p" ? targetResRaw : "1080p";
    const aspectRaw = String(form.get("aspectRatio") ?? "");
    const aspectRatio: AspectRatio | undefined =
      aspectRaw === "9:16" || aspectRaw === "1:1" || aspectRaw === "16:9"
        ? aspectRaw
        : undefined;
    const transitionRaw = String(form.get("transition") ?? "cut");
    const transition: BatchTransition = transitionRaw === "fade" ? "fade" : "cut";

    const batchId = `batch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const uploads = [];
    const items: BatchItem[] = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const projectId = `proj_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`;
      const title =
        file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ") ||
        `Clip ${i + 1}`;
      const savedUploadPath = await saveUploadedFile(file, projectId);
      uploads.push({
        projectId,
        title,
        filename: file.name,
        savedUploadPath,
      });
      items.push({
        projectId,
        title,
        filename: file.name,
        status: "uploading",
        progress: 2,
        statusMessage: "Queued for processing",
        thumbnailUrl: "",
        originalDuration: 0,
        editedDuration: 0,
      });
    }

    const now = new Date().toISOString();
    const batch: BatchJob = {
      id: batchId,
      name: batchName,
      createdAt: now,
      updatedAt: now,
      presetId,
      targetResolution,
      aspectRatio,
      transition,
      status: "queued",
      autoMerge: true,
      exportMode: "merge",
      exportStatus: "idle",
      exportProgress: 0,
      exportMessage: "",
      items,
    };

    await saveBatch(batch);

    // Fire-and-forget bounded worker pool so the UI tracks live progress
    void runBatchInBackground(batch, uploads);

    return NextResponse.json({ batch }, { status: 201 });
  } catch (err) {
    console.error("Batch creation error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create batch" },
      { status: 500 }
    );
  }
}
