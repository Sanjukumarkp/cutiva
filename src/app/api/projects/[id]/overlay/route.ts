import fs from "fs/promises";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import { isR2Configured, uploadFileToR2 } from "@/lib/adapters/storage";
import { OVERLAYS_DIR, ensureDataDirs, getProject } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const MAX_OVERLAY_BYTES = 10 * 1024 * 1024;

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const project = await getProject(id);
  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  const formData = await req.formData();
  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Image file is required" }, { status: 400 });
  }
  if (file.size > MAX_OVERLAY_BYTES) {
    return NextResponse.json({ error: "Overlay image must be 10 MB or smaller" }, { status: 400 });
  }

  const rawExt = path.extname(file.name || "").toLowerCase();
  const ext = ALLOWED_EXTS.has(rawExt)
    ? rawExt
    : file.type === "image/png"
      ? ".png"
      : file.type === "image/webp"
        ? ".webp"
        : file.type === "image/jpeg"
          ? ".jpg"
          : "";
  if (!ext) {
    return NextResponse.json(
      { error: "Only PNG, JPG, and WebP overlay images are supported" },
      { status: 400 }
    );
  }

  await ensureDataDirs();
  const filename = `${id}_ov_${Date.now()}_${Math.random().toString(36).slice(2, 6)}${ext}`;
  const outPath = path.join(OVERLAYS_DIR, filename);
  const bytes = Buffer.from(await file.arrayBuffer());
  await fs.writeFile(outPath, bytes);

  if (isR2Configured()) {
    const contentType =
      ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
    await uploadFileToR2({
      key: `overlays/${filename}`,
      localPath: outPath,
      contentType,
    }).catch((err) => console.warn("R2 overlay upload failed:", err));
  }

  return NextResponse.json({
    filename,
    url: `/api/media/overlays/${filename}`,
    label: file.name || "Image Overlay",
  });
}
