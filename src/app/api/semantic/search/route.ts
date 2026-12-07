import { NextRequest, NextResponse } from "next/server";
import { postgres as prisma } from "@/lib/db/postgres";
import { matchWords, mapVectorHits, type VectorHit } from "@/lib/semantic/search";
import { retrieve } from "@/lib/memory/rag";

export const dynamic = "force-dynamic";

/** Substring search reads the newest objects, not only a page of them. */
const CORPUS_CAP = 2000;

/** The searchable words of an object: entity names and types, topic names and intents. Never JSON keys. */
function textOf(o: { entities: unknown; topics: unknown; intents: unknown }): string {
  const names = (list: unknown, pick: (x: any) => unknown[]) =>
    Array.isArray(list) ? list.flatMap((x) => pick(x)).filter((v) => typeof v === "string") : [];
  return [
    ...names(o.entities, (e) => [e?.name, e?.type]),
    ...names(o.topics, (t) => [t?.name ?? t?.topic]),
    ...names(o.intents, (i) => [i?.intent]),
  ].join(" ");
}

export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") || "").slice(0, 500);

  const objects = await prisma.semanticObject.findMany({
    where: { test_run_id: "PROD" },
    orderBy: { timestamp: "desc" },
    take: CORPUS_CAP,
    select: { id: true, entities: true, topics: true, intents: true, packet_id: true },
  });
  const corpus = objects.map((o) => ({ id: o.id, text: textOf(o), packet_id: o.packet_id }));

  // Primary: pgvector retrieval over embedded packets. Fallback: per-word match over the corpus.
  let mode: "vector" | "substring" = "substring";
  let results: unknown[] = [];
  if (q.trim().length >= 3) {
    try {
      const hits = (await retrieve(q)) as unknown;
      if (Array.isArray(hits) && hits.length > 0) {
        const packetIds = (hits as VectorHit[]).map((h) => h.packet_id);
        const matched = await prisma.semanticObject.findMany({
          where: { packet_id: { in: packetIds }, test_run_id: "PROD" },
          select: { id: true, entities: true, topics: true, intents: true, packet_id: true },
        });
        const vecCorpus = matched.map((o) => ({ id: o.id, text: textOf(o), packet_id: o.packet_id }));
        results = mapVectorHits(hits as VectorHit[], vecCorpus);
        mode = "vector";
      }
    } catch (err) {
      console.warn("[semantic/search] vector retrieval unavailable, using word match:", (err as Error).message);
    }
  }
  if (mode === "substring") results = matchWords(q, corpus);

  return NextResponse.json({ query: q, results, corpus_size: corpus.length, mode });
}
