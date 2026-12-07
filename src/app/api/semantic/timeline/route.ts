import { NextResponse } from "next/server";
import { postgres as prisma } from "@/lib/db/postgres";
import { buildSemanticTimeline, type TimelineEvent } from "@/lib/semantic/timeline";

export const dynamic = "force-dynamic";

/** The L2.5 timeline: when packets were analysed, and when entities were last seen. Oldest first. */
export async function GET() {
  const [objects, entities] = await Promise.all([
    prisma.semanticObject.findMany({
      where: { test_run_id: "PROD" },
      orderBy: { timestamp: "desc" },
      take: 40,
      select: { packet_id: true, fallback: true, timestamp: true, entities: true },
    }),
    prisma.entity.findMany({
      where: { test_run_id: "PROD", processing_state: "complete" },
      orderBy: { last_seen: "desc" },
      take: 40,
      select: { name: true, type: true, verified: true, last_seen: true },
    }),
  ]);

  const events: TimelineEvent[] = [
    ...objects.map((o) => {
      const count = Array.isArray(o.entities) ? o.entities.length : 0;
      return {
        at: new Date(o.timestamp).toISOString(),
        type: o.fallback ? "fallback" : "model",
        label: "packet analysed",
        detail: `${count} ${count === 1 ? "entity" : "entities"}, ${o.fallback ? "rule-based" : "model"}`,
        packet_id: o.packet_id,
      };
    }),
    ...entities.map((e) => ({
      at: new Date(e.last_seen).toISOString(),
      type: e.verified ? "verified" : "unverified",
      label: "entity seen",
      detail: `${e.name} (${e.type})`,
    })),
  ];

  return NextResponse.json({ timeline: buildSemanticTimeline(events) });
}
