export const dynamic = 'force-dynamic';
export const maxDuration = 60;
import { NextRequest, NextResponse } from "next/server";
import { requireOwner } from '@/lib/security/auth';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { postgres } from "@/lib/db/postgres";
import { waitUntil } from "@vercel/functions";
import { readJsonObject, badRequest } from '@/lib/validation/http';
import { recordMark } from '@/lib/cognitive/feedback-store';
import { revertMarkEffect, type MarkType } from '@/lib/cognitive/mark';
import { feedbackConfidenceDelta } from '@/lib/persona/confidence';
import { applyConfidenceChange } from '@/lib/persona/evolution';
import { resolveUserId, parseFeedback } from '@/lib/cognitive/validation';

/**
 * POST /api/cognitive/feedback
 * Captures human feedback on a decision and triggers L4 evolution.
 * One mark per decision (R5): a new mark replaces the old one, and the old
 * mark's persona effect (trait and confidence) is undone before the new one
 * is applied. Marking the same way again changes nothing.
 */
export async function POST(req: NextRequest) {
  const actor = requireOwner(req);
  if (actor instanceof NextResponse) return actor;
  const limit = await checkRateLimit(`cognitive:feedback:${actor.userId}`, 30, 60_000);
  if (!limit.allowed) return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
  try {
    const body = await readJsonObject(req);
    if (!body) return badRequest('JSON object body required');
    const uid = resolveUserId(body, actor.userId);
    if (!uid.ok) return NextResponse.json({ error: uid.error }, { status: uid.status });
    const parsed = parseFeedback(body);
    if (!parsed.ok) return badRequest(parsed.error);
    const userId = uid.value;
    const { decisionId, feedbackType, comment } = parsed.value;

    // The decision must exist and belong to this user.
    const decision = await postgres.decisionLog.findFirst({ where: { id: decisionId, userId }, select: { id: true, mode: true } });
    if (!decision) return NextResponse.json({ error: 'Decision not found' }, { status: 404 });

    const result = await recordMark(postgres, { decisionId, userId, feedbackType, comment });
    if (result.duplicate) {
      return NextResponse.json({ status: 'success', id: result.id, duplicate: true, message: 'Feedback already recorded.' });
    }

    // waitUntil keeps the function alive until the persona update finishes on Vercel.
    // A replaced mark is undone first, so the net effect is the new mark alone.
    const previous = result.previous as MarkType | null;
    waitUntil(
      (async () => {
        const { EvolutionEngine } = await import("@/lib/intelligence/evolver");
        if (previous && previous !== feedbackType) {
          const mode = decision.mode;
          await revertMarkEffect(postgres as any, { userId, mode, previous });
          const undo = -feedbackConfidenceDelta(previous);
          if (undo !== 0) await applyConfidenceChange({ userId, delta: undo, reason: `brain_feedback_replaced:${previous}` });
        }
        await EvolutionEngine.evolve({ userId, decisionId, feedbackType });
      })().catch(err => {
        console.error("[L4/Evolution] Background evolution failed:", err);
      })
    );

    return NextResponse.json({
      status: "success",
      id: result.id,
      message: previous && previous !== feedbackType
        ? "Mark changed. The earlier mark was replaced."
        : "Feedback captured for Digital Twin evolution."
    });

  } catch (err: any) {
    console.error("[API/Cognitive/Feedback] Error:", err);
    return NextResponse.json({ error: "Failed to persist feedback" }, { status: 500 });
  }
}
