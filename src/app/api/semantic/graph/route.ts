import { NextResponse } from "next/server";
import { postgres as prisma } from "@/lib/db/postgres";

export const dynamic = "force-dynamic";

/** Upper bounds keep one response small. `truncated` says when the cap cut the list. */
const NODE_CAP = 5000;
const EDGE_CAP = 10000;

/**
 * The semantic graph: every production entity as a node (verified or not, each flagged), and every
 * relationship between those nodes as an edge. Fallback co-mention edges are flagged, not hidden.
 */
export async function GET() {
  const where = { test_run_id: "PROD", processing_state: "complete" };
  const [total, rows] = await Promise.all([
    prisma.entity.count({ where }),
    prisma.entity.findMany({
      where,
      orderBy: { occurrences: "desc" },
      take: NODE_CAP,
      select: { id: true, name: true, type: true, verified: true, fallback: true, occurrences: true, confidence: true },
    }),
  ]);

  const ids = rows.map((r) => r.id);
  const rels = ids.length
    ? await prisma.relationship.findMany({
        where: { test_run_id: "PROD", processing_state: "complete", from_entity_id: { in: ids }, to_entity_id: { in: ids } },
        take: EDGE_CAP,
        select: { from_entity_id: true, to_entity_id: true, type: true, confidence: true, verified: true },
      })
    : [];

  const nodes = rows.map((r) => ({
    id: r.id,
    name: r.name,
    type: r.type,
    verified: r.verified,
    fallback: r.fallback,
    occurrences: r.occurrences,
    confidence: r.confidence,
  }));
  const edges = rels.map((r) => ({
    from: r.from_entity_id,
    to: r.to_entity_id,
    type: r.type,
    confidence: r.confidence,
    verified: r.verified,
    fallback: r.type === "co_mentioned",
  }));

  return NextResponse.json({
    nodes,
    edges,
    node_count: nodes.length,
    edge_count: edges.length,
    total_entities: total,
    truncated: total > nodes.length,
  });
}
