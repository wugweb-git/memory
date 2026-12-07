import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/security/auth';
import { readJsonObject, badRequest } from '@/lib/validation/http';
import { postgres as prisma } from '@/lib/db/postgres';
import { replayResetData, type ReplayStage } from '@/lib/memory/stage-retry';

export const dynamic = 'force-dynamic';

const STAGES: readonly ReplayStage[] = ['all', 'embedding', 'processing', 'semantic'];

export async function POST(req: NextRequest) {
  const adminGate = requireAdmin(req);
  if (adminGate instanceof NextResponse) return adminGate;
  try {
    const body = await readJsonObject(req);
    if (!body) return badRequest('JSON object body required');
    const { packet_id, stage = 'all' } = body as { packet_id?: string; stage?: string };

    if (!packet_id) {
      return NextResponse.json({ error: 'packet_id is required' }, { status: 400 });
    }
    if (!STAGES.includes(stage as ReplayStage)) {
      return NextResponse.json({ error: `stage must be one of ${STAGES.join(', ')}` }, { status: 400 });
    }

    // Replay re-runs the packet through the stage(s) it names. Each stage gets its own
    // retry counter and next-retry time reset, so the workers pick the row up at once.
    // 'all' (the default) resets every stage and re-activates the packet, as before.
    await prisma.memoryPacket.update({
      where: { id: packet_id },
      data: replayResetData(stage as ReplayStage, new Date()) as any,
    });

    return NextResponse.json({ ok: true, stage });
  } catch (error: any) {
    console.error('Replay API Error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
