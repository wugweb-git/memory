import { NextResponse } from "next/server";
import { postgres as prisma } from "@/lib/db/postgres";
import { SettingsController } from "@/lib/memory/settings";

export const dynamic = "force-dynamic";

const STATUSES = ["complete", "partial", "failed", "pending", "processing", "skipped"] as const;

/** L2.5 health for the console: packet stages, entity and relationship counts. PROD only. */
export async function GET() {
  const prod = { test_run_id: "PROD" };
  const [settings, groups, entityTotal, entityVerified, entityFallback, relTotal, relVerified, pending, objTotal, objFallback] =
    await Promise.all([
      SettingsController.getSettings(),
      prisma.memoryPacket.groupBy({ by: ["semantic_status"], where: prod, _count: { _all: true } }),
      prisma.entity.count({ where: { ...prod, processing_state: "complete" } }),
      prisma.entity.count({ where: { ...prod, verified: true } }),
      prisma.entity.count({ where: { ...prod, fallback: true } }),
      prisma.relationship.count({ where: prod }),
      prisma.relationship.count({ where: { ...prod, verified: true } }),
      prisma.pendingEdge.count({ where: prod }),
      prisma.semanticObject.count({ where: prod }),
      prisma.semanticObject.count({ where: { ...prod, fallback: true } }),
    ]);

  const packets: Record<string, number> = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const g of groups) packets[String(g.semantic_status)] = g._count._all;

  return NextResponse.json({
    semantic_enabled: settings.semantic_enabled,
    packets,
    entities: { total: entityTotal, verified: entityVerified, fallback: entityFallback },
    relationships: { total: relTotal, verified: relVerified },
    pending_edges: pending,
    objects: { total: objTotal, fallback: objFallback },
    checked_at: new Date().toISOString(),
  });
}
