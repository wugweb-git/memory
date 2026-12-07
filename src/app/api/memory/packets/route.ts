import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/security/auth';
import { postgres as prisma } from '@/lib/db/postgres';
import { clampLimit } from '@/lib/validation/http';
import { sortByPriority } from '@/lib/memory/priority';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const adminGate = requireAdmin(req);
  if (adminGate instanceof NextResponse) return adminGate;
  try {
    const searchParams = req.nextUrl.searchParams;
    const count = clampLimit(searchParams.get('limit'), 20, 200);
    const status = searchParams.get('status');
    const source = searchParams.get('source');
    const sort = searchParams.get('sort') === 'priority' ? 'priority' : 'newest';

    const where: any = { status: { not: 'rejected' } };
    if (status) where.status = status;
    if (source) where.source = source;

    if (sort === 'priority') {
      // Numeric priority (critical > high > medium > low), newest first within a level.
      // The candidate window is capped so the sort stays cheap on a large vault.
      const window = await prisma.memoryPacket.findMany({
        where,
        orderBy: { ingestion_time: 'desc' },
        take: Math.min(500, Math.max(count, 200)),
      });
      const rows = sortByPriority(window, (p) => p.priority, (p) => new Date(p.ingestion_time).getTime()).slice(0, count);
      return NextResponse.json({ rows, sort });
    }

    const packets = await prisma.memoryPacket.findMany({
      where,
      orderBy: { ingestion_time: 'desc' },
      take: count
    });

    return NextResponse.json({ rows: packets, sort });
  } catch (error: unknown) {
    console.error('Packets API Error:', error);
    return NextResponse.json({ error: 'Packets could not be loaded. Try again.' }, { status: 500 });
  }
}
