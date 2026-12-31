import { NextRequest, NextResponse } from "next/server";
import { deleteProject, getProject, updateProject } from "@/lib/store";
import { TimelineStateSchema } from "@/lib/types";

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
  return NextResponse.json({ project });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const body = (await req.json()) as {
    title?: string;
    script?: string;
    brandPresetId?: string;
    timeline?: unknown;
  };

  let parsedTimeline = undefined;
  if (body.timeline !== undefined) {
    const check = TimelineStateSchema.safeParse(body.timeline);
    if (!check.success) {
      return NextResponse.json(
        { error: "Invalid timeline state", details: check.error.flatten() },
        { status: 400 }
      );
    }
    parsedTimeline = check.data;
  }

  const updated = await updateProject(id, (current) => ({
    ...current,
    title: typeof body.title === "string" && body.title.trim() ? body.title.trim() : current.title,
    script: typeof body.script === "string" ? body.script : current.script,
    brandPresetId:
      typeof body.brandPresetId === "string" ? body.brandPresetId : current.brandPresetId,
    timeline: parsedTimeline ?? current.timeline,
  }));

  if (!updated) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }
  return NextResponse.json({ project: updated });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const removed = await deleteProject(id);
  if (!removed) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
