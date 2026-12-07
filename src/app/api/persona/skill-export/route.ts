import { NextRequest, NextResponse } from "next/server";
import { getRequestUserId } from '@/lib/identity/request';
import { requireAdmin } from '@/lib/security/auth';
import { loadSkillExport } from "@/lib/persona/voice/skillExport";

export const dynamic = "force-dynamic";

/**
 * Snapshot for the wugweb-voice skill (`scripts/persona.mjs import`).
 * Counts, measures, voice words, trait numbers, timeline entries and rule text only:
 * no text the owner wrote, no bioSummary, strengths or decisionStyle. Read-only.
 */
export async function GET(req: NextRequest) {
  const adminGate = requireAdmin(req);
  if (adminGate instanceof NextResponse) return adminGate;
  try {
    const userId = getRequestUserId(req);
    const snapshot = await loadSkillExport(userId);
    return NextResponse.json(snapshot);
  } catch (err) {
    console.error("[L4] skill-export GET error:", err);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
