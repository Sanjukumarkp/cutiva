import { NextRequest, NextResponse } from "next/server";
import { generateSrtSubtitles } from "@/lib/captions";
import { getProject } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const project = await getProject(id);
  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }
  const srt = generateSrtSubtitles(
    project.timeline.words,
    project.timeline.segments,
    project.timeline.captionStyle.wordsPerLine
  );
  const safeName = project.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "captions";
  return new NextResponse(srt, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="${safeName}.srt"`,
    },
  });
}
