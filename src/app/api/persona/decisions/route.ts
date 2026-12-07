import { NextRequest, NextResponse } from "next/server";
import { getRequestUserId } from '@/lib/identity/request';
import { requireAdmin } from '@/lib/security/auth';
import { postgres } from "@/lib/db/postgres";
import { DECISION_KINDS } from "@/lib/persona/decision-style/kinds";
import { parseDecisionInput, summarizeDecisionStyle } from "@/lib/persona/decision-style/patterns";

export const dynamic = "force-dynamic";

/**
 * DR1 · the owner's labelled decisions and the decision-style summary built from them.
 * Admin only (every method). Owner-only data: never exported to the voice skill and
 * never sent into a writing prompt (see src/lib/persona/decision-style/patterns.ts).
 */

const LIST_LIMIT = 200;
const UNAVAILABLE = { error: "Labelled decisions are not available yet: the database update for them has not been applied." };

export async function GET(req: NextRequest) {
  const adminGate = requireAdmin(req);
  if (adminGate instanceof NextResponse) return adminGate;
  const userId = getRequestUserId(req);
  try {
    const rows = await postgres.labelledDecision.findMany({
      where: { userId },
      orderBy: { decidedAt: "desc" },
      take: LIST_LIMIT,
    });
    return NextResponse.json({ available: true, kinds: DECISION_KINDS, decisions: rows, summary: summarizeDecisionStyle(rows) });
  } catch (err) {
    console.warn("[L4] decisions GET unavailable:", (err as Error)?.message ?? err);
    return NextResponse.json({ available: false, kinds: DECISION_KINDS, decisions: [], summary: summarizeDecisionStyle([]) });
  }
}

export async function POST(req: NextRequest) {
  const adminGate = requireAdmin(req);
  if (adminGate instanceof NextResponse) return adminGate;
  const userId = getRequestUserId(req);
  const body = await req.json().catch(() => null);
  const parsed = parseDecisionInput(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  try {
    const saved = await postgres.labelledDecision.create({ data: { userId, ...parsed.value } });
    return NextResponse.json(saved, { status: 201 });
  } catch (err) {
    console.error("[L4] decisions POST error:", err);
    return NextResponse.json(UNAVAILABLE, { status: 503 });
  }
}

export async function DELETE(req: NextRequest) {
  const adminGate = requireAdmin(req);
  if (adminGate instanceof NextResponse) return adminGate;
  const userId = getRequestUserId(req);
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Missing id." }, { status: 400 });
  try {
    const { count } = await postgres.labelledDecision.deleteMany({ where: { id, userId } });
    if (count === 0) return NextResponse.json({ error: "Not found." }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[L4] decisions DELETE error:", err);
    return NextResponse.json(UNAVAILABLE, { status: 503 });
  }
}
