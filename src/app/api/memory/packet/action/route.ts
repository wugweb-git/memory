import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/security/auth';
import { readJsonObject, badRequest } from '@/lib/validation/http';
import { postgres as prisma } from '@/lib/db/postgres';
import { deletePacketCascade, sweepOrphanedPacketRows } from '@/lib/memory/delete';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const adminGate = requireAdmin(req);
  if (adminGate instanceof NextResponse) return adminGate;
  try {
    const body = await readJsonObject(req);
    if (!body) return badRequest('JSON object body required');
    const { action, packet_id } = body as { action?: string; packet_id?: string };

    if (!packet_id) {
      return NextResponse.json({ error: 'packet_id is required' }, { status: 400 });
    }

    if (action === 'delete') {
      // Real delete: vectors, signals, activity and retry rows go with the packet, then orphans are swept.
      const result = await deletePacketCascade(prisma as any, packet_id);
      if (!result.deleted) {
        return NextResponse.json({ error: 'Packet not found' }, { status: 404 });
      }
      const swept = await sweepOrphanedPacketRows(prisma as any);
      return NextResponse.json({ ok: true, removed: result.removed, orphans_swept: swept.total });
    } else if (action === 'move_to_blob') {
      await prisma.memoryPacket.update({
        where: { id: packet_id },
        data: { status: 'archived' }
      });
    } else {
      return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
    }

    return NextResponse.json({ ok: true });
  } catch (error: unknown) {
    // Log the detail; never return raw error text to the client (it can carry SQL or connection info).
    console.error('Packet Action API Error:', error);
    return NextResponse.json({ error: 'The packet action could not be completed. Try again.' }, { status: 500 });
  }
}
