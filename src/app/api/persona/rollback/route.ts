import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from '@/lib/security/auth';
import { rollbackPersonaField, rollbackRebuild } from "@/lib/persona/evolution";
import { getEvolutionTimeline, getLastRefresh } from "@/lib/persona/evolution";
import { getRequestUserId } from "@/lib/identity/request";
import { requireOwner } from "@/lib/security/auth";
import { checkRateLimit } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

const VALID_FIELDS = ["communicationStyle", "writingStyle", "decisionStyle"];

/** GET /api/persona/rollback — the evolution timeline (what a rollback would target). */
export async function GET(req: NextRequest) {
  const adminGate = requireAdmin(req);
  if (adminGate instanceof NextResponse) return adminGate;
  const userId = getRequestUserId(req);
  const [timeline, lastRefresh] = await Promise.all([getEvolutionTimeline(userId), getLastRefresh(userId)]);
  return NextResponse.json({ timeline, lastRefresh });
}

/**
 * POST /api/persona/rollback — revert a persona field to its prior value.
 * Body: { field: 'communicationStyle'|'writingStyle'|'decisionStyle', toLogId? }
 * or { rebuildId } to undo a whole rebuild (fields, confidence and all six traits).
 * Existing rollbackPersonaField() logic had no caller before this route.
 */
export async function POST(req: NextRequest) {
  const actor = requireOwner(req);
  if (actor instanceof NextResponse) return actor;
  const limit = await checkRateLimit(`persona:rollback:${actor.userId}`, 20, 60_000);
  if (!limit.allowed) return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });

  const body = ((await req.json().catch(() => ({}))) ?? {});
  const userId = getRequestUserId(req);

  // Whole rebuild: { rebuildId } undoes every row of that rebuild together (R9).
  if (typeof body?.rebuildId === "string" && body.rebuildId.length > 0) {
    const result = await rollbackRebuild({ userId, rebuildId: body.rebuildId });
    if (!result.ok) {
      return NextResponse.json(
        { error: result.reason === "already_rolled_back" ? "This rebuild was already rolled back" : "No rebuild found with that id" },
        { status: result.reason === "already_rolled_back" ? 409 : 404 },
      );
    }
    return NextResponse.json({ rolled_back: true, rebuildId: body.rebuildId, fields: result.fields, traits: result.traits });
  }

  if (!VALID_FIELDS.includes(body?.field)) {
    return NextResponse.json({ error: `field must be one of ${VALID_FIELDS.join(", ")}` }, { status: 400 });
  }

  const ok = await rollbackPersonaField({ userId, field: body.field, toLogId: body.toLogId });
  if (!ok) {
    return NextResponse.json({ error: "No prior value found to roll back to" }, { status: 404 });
  }
  return NextResponse.json({ rolled_back: true, field: body.field });
}
