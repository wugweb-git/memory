import { NextRequest, NextResponse } from "next/server";
import { getRequestUserId } from '@/lib/identity/request';
import { requireAdmin } from '@/lib/security/auth';
import { postgres } from "@/lib/db/postgres";
import {
  buildTraitForecasts,
  FORECAST_HORIZON_DAYS,
  FORECAST_MIN_DAYS,
  FORECAST_MIN_SPAN_DAYS,
} from "@/lib/persona/trajectory";

export const dynamic = "force-dynamic";

/** History older than this is not read: the forecast follows the recent trend. */
const HISTORY_WINDOW_DAYS = 120;

/**
 * DR2 · labelled 30-day forecast per trait, gated (src/lib/persona/trajectory.ts).
 * Read-only. Until the trait_history migration is applied, every trait reads
 * "not enough history yet" (available: false).
 */
export async function GET(req: NextRequest) {
  const adminGate = requireAdmin(req);
  if (adminGate instanceof NextResponse) return adminGate;
  const gate = { minDays: FORECAST_MIN_DAYS, minSpanDays: FORECAST_MIN_SPAN_DAYS, horizonDays: FORECAST_HORIZON_DAYS };
  try {
    const userId = getRequestUserId(req);
    const traits = await postgres.behavioralTrait.findMany({
      where: { userId },
      select: { traitName: true, traitValue: true, evidenceCount: true },
    });
    let history: Array<{ traitName: string; traitValue: number; recordedAt: Date }> = [];
    let available = true;
    try {
      history = await postgres.traitHistory.findMany({
        where: { userId, recordedAt: { gte: new Date(Date.now() - HISTORY_WINDOW_DAYS * 86_400_000) } },
        select: { traitName: true, traitValue: true, recordedAt: true },
        orderBy: { recordedAt: "asc" },
      });
    } catch {
      available = false;
    }
    return NextResponse.json({ available, gate, forecasts: buildTraitForecasts({ traits, history }) });
  } catch (err) {
    console.error("[L4] forecast GET error:", err);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
