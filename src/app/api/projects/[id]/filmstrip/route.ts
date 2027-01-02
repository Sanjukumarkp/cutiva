import fs from "fs/promises";
import { NextRequest, NextResponse } from "next/server";
import { filmstripPath, generateFilmstrip } from "@/lib/ffmpeg";
import { getProject } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const inFlight = new Map<string, Promise<void>>();

/** One wide JPEG of evenly spaced frames, made on first request and then reused. */
export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const project = await getProject(id);
  if (!project || project.status === "processing" || project.status === "uploading") {
    return NextResponse.json({ error: "Filmstrip not available" }, { status: 404 });
  }

  const file = filmstripPath(project.id);
  try {
    try {
      await fs.access(file);
    } catch {
      let job = inFlight.get(id);
      if (!job) {
        job = generateFilmstrip(
          project.proxyPath,
          file,
          project.timeline.duration,
        ).finally(() => inFlight.delete(id));
        inFlight.set(id, job);
      }
      await job;
    }
    const data = await fs.readFile(file);
    return new NextResponse(new Uint8Array(data), {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "private, max-age=86400",
      },
    });
  } catch (err) {
    console.warn("Filmstrip generation failed:", err);
    return NextResponse.json({ error: "Filmstrip not available" }, { status: 404 });
  }
}
