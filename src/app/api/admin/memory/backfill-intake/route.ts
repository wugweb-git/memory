import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/security/auth';
import { runIntakeBackfill } from '@/lib/memory/intake-backfill';

export const dynamic = 'force-dynamic';

/**
 * POST /api/admin/memory/backfill-intake
 *
 * Repairs intake packets written before the normalisation fix. Dry run by default; `?apply=1`
 * writes. At most 100 rows per call. Re-run until `more` is false.
 */
export async function POST(req: NextRequest) {
  const adminGate = requireAdmin(req);
  if (adminGate instanceof NextResponse) return adminGate;

  const apply = new URL(req.url).searchParams.get('apply') === '1';
  try {
    const report = await runIntakeBackfill({ apply });
    return NextResponse.json(report);
  } catch (error: any) {
    console.error('[Memory/BackfillIntake] failed:', error?.message ?? error);
    return NextResponse.json({ error: 'BACKFILL_FAILED', message: error?.message ?? 'Backfill failed.' }, { status: 500 });
  }
}
