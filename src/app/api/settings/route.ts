import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { PLAN_ENTITLEMENTS } from "@/lib/presets";
import { getAdapterStatus, getSettings, saveSettings } from "@/lib/store";
import { PlanTierSchema } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const settings = await getSettings();
  return NextResponse.json({
    settings,
    entitlements: PLAN_ENTITLEMENTS[settings.planTier],
    plans: Object.values(PLAN_ENTITLEMENTS),
    adapters: getAdapterStatus(),
  });
}

const PatchSettingsSchema = z.object({
  planTier: PlanTierSchema.optional(),
  defaultBrandPresetId: z.string().optional(),
});

export async function PATCH(req: NextRequest) {
  const raw = await req.json();
  const parsed = PatchSettingsSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid settings" }, { status: 400 });
  }
  const settings = await saveSettings(parsed.data);
  return NextResponse.json({
    settings,
    entitlements: PLAN_ENTITLEMENTS[settings.planTier],
  });
}
