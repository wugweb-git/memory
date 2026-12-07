import { NextRequest, NextResponse } from "next/server";
import { postgres as prisma } from "@/lib/db/postgres";

export const dynamic = "force-dynamic";

/** The relationships one packet supports, with entity names, for the packet inspector. */
export async function GET(req: NextRequest) {
  const packetId = (req.nextUrl.searchParams.get("packet_id") || "").slice(0, 100);
  if (!packetId) return NextResponse.json({ error: "packet_id is required" }, { status: 400 });

  const rels = await prisma.relationship.findMany({
    where: { test_run_id: "PROD", source_chunk_ids: { has: packetId } },
    take: 50,
    select: { from_entity_id: true, to_entity_id: true, type: true, confidence: true, verified: true },
  });
  const ids = Array.from(new Set(rels.flatMap((r) => [r.from_entity_id, r.to_entity_id])));
  const ents = ids.length
    ? await prisma.entity.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
    : [];
  const nameOf = new Map(ents.map((e) => [e.id, e.name]));

  return NextResponse.json({
    relationships: rels.map((r) => ({
      from: nameOf.get(r.from_entity_id) ?? r.from_entity_id,
      to: nameOf.get(r.to_entity_id) ?? r.to_entity_id,
      type: r.type,
      weight: r.confidence,
      verified: r.verified,
      fallback: r.type === "co_mentioned",
    })),
  });
}
