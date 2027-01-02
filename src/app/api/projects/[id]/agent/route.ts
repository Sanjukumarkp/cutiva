import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { runAgentCommand } from "@/lib/adapters/llm";
import { getProject, updateProject } from "@/lib/store";
import { AgentLogEntry, AutoCutSettingsSchema, TimelineStateSchema } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const AgentRequestSchema = z.object({
  type: z.enum([
    "dead_space",
    "auto_cut",
    "find_highlights",
    "apply_highlight",
    "restore_all",
    "prompt",
  ]),
  prompt: z.string().optional(),
  highlightId: z.string().optional(),
  autoCutSettings: AutoCutSettingsSchema.partial().optional(),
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
  const parsed = AgentRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid agent command", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const baseTimeline = parsed.data.timeline ?? project.timeline;
  const result = await runAgentCommand(baseTimeline, {
    type: parsed.data.type,
    prompt: parsed.data.prompt,
    highlightId: parsed.data.highlightId,
    autoCutSettings: parsed.data.autoCutSettings,
  });

  const now = new Date().toISOString();
  const newEntries: AgentLogEntry[] = [];
  if (parsed.data.type === "prompt" && parsed.data.prompt?.trim()) {
    newEntries.push({
      id: `log_u_${Date.now()}`,
      timestamp: now,
      role: "user" as const,
      text: parsed.data.prompt.trim(),
    });
  }
  newEntries.push({
    id: `log_a_${Date.now() + 1}`,
    timestamp: now,
    role: "agent" as const,
    text: result.replyText,
    summary: result.actionSummary,
  });

  const updated = await updateProject(id, (current) => ({
    ...current,
    timeline: result.timeline,
    agentLog: [...current.agentLog.slice(-30), ...newEntries],
  }));

  return NextResponse.json({
    project: updated,
    result: {
      actionSummary: result.actionSummary,
      replyText: result.replyText,
      warning: result.warning,
      removedWordPercent: result.removedWordPercent,
      changedSegments: result.changedSegments,
      changedCaptions: result.changedCaptions,
      changedExport: result.changedExport,
    },
  });
}
