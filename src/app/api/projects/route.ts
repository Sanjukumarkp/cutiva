import { NextRequest, NextResponse } from "next/server";
import { processIngestedVideo, saveUploadedFile } from "@/lib/pipeline";
import { toLibraryClip } from "@/lib/library";
import { getAdapterStatus, getSettings, listProjects } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  // The home screen lists clips often, so it asks for a version without timelines.
  if (req.nextUrl.searchParams.get("view") === "library") {
    return NextResponse.json({ clips: (await listProjects()).map(toLibraryClip) });
  }
  const [projects, settings] = await Promise.all([listProjects(), getSettings()]);
  return NextResponse.json({
    projects,
    settings,
    adapters: getAdapterStatus(),
  });
}

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json(
        { error: "Please upload a valid video file." },
        { status: 400 }
      );
    }

    const titleInput = String(form.get("title") ?? "").trim();
    const script = String(form.get("script") ?? "").trim();
    const brandPresetId = String(form.get("brandPresetId") ?? "ugc_snappy").trim();
    const sourceTypeRaw = String(form.get("sourceType") ?? "upload");
    const sourceType = sourceTypeRaw === "teleprompter" ? "teleprompter" : "upload";

    const projectId = `proj_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const defaultTitle = file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ");
    const savedUploadPath = await saveUploadedFile(file, projectId);

    const project = await processIngestedVideo({
      projectId,
      title: titleInput || defaultTitle || "Untitled UGC Clip",
      originalFilename: file.name,
      savedUploadPath,
      sourceType,
      script,
      brandPresetId,
    });

    return NextResponse.json({ project }, { status: 201 });
  } catch (err) {
    console.error("Upload ingest error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to process video" },
      { status: 500 }
    );
  }
}
