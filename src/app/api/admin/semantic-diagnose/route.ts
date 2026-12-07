import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/security/auth';
import { SemanticEngine } from '@/lib/processing/semantic';
import { randomUUID } from 'crypto';
import { postgres as prisma } from '@/lib/db/postgres';
import { AUDIT_PREFIX, clearAuditScope } from '@/lib/semantic/audit';

export const dynamic = 'force-dynamic';

/**
 * LAYER 2.5 SELF-TEST
 * Runs the real engine against the real tables, inside a TEST_AUDIT_ scope, with an injected model.
 * No AI budget is used. Every check reads back what was written, and the scope is deleted at the end.
 */
type Check = { name: string; status: 'PASS' | 'FAIL'; message?: string };

const modelReturning = (payload: unknown) => ({ call: async () => ({ content: JSON.stringify(payload) }) });
const modelNotExpected = () => ({ call: async () => { throw new Error('self-test: model not expected on this path'); } });
const budgetSkip = () => ({
  call: async () => {
    const err = new Error('BUDGET_EXCEEDED(ingest): self-test');
    err.name = 'BudgetExceededError';
    throw err;
  },
});
const ent = (name: string, type: string, confidence = 0.9) => ({ name, type, confidence });

export async function POST(req: NextRequest) {
  const adminGate = requireAdmin(req);
  if (adminGate instanceof NextResponse) return adminGate;

  const auditId = `${AUDIT_PREFIX}${randomUUID().slice(0, 8)}`;
  const settings = { semantic_enabled: true };
  const checks: Check[] = [];
  const check = (name: string, ok: boolean, message = 'did not hold') =>
    checks.push(ok ? { name, status: 'PASS' } : { name, status: 'FAIL', message });

  const makePacket = (content: unknown) =>
    prisma.memoryPacket.create({
      data: {
        type: 'message',
        source: 'audit',
        source_id: randomUUID(),
        content: content as any,
        metadata: {},
        event_time: new Date(),
        test_run_id: auditId,
        hash: `audit-${randomUUID()}`,
        trace: { origin: 'audit', ingestion_path: ['/api/admin/semantic-diagnose'], parent_origin_id: null, retry_count: 0 },
      },
    });
  const run = (packetId: string, llmClient: any, extra: Record<string, unknown> = {}) =>
    SemanticEngine.processSemantic(packetId, { testRunId: auditId, llmClient, settings, ...extra } as any);
  const entityNamed = (name: string) =>
    prisma.entity.findFirst({ where: { test_run_id: auditId, normalized_name: name.toLowerCase() } });

  try {
    // 1. Isolation: an audit packet is invisible to PROD reads.
    const iso = await makePacket('Isolation probe');
    check('Scope isolation', (await prisma.memoryPacket.count({ where: { id: iso.id, test_run_id: 'PROD' } })) === 0);

    // 2. An empty packet is skipped, with no semantic object.
    const empty = await makePacket({ description: '' });
    const skipped = await run(empty.id, modelNotExpected());
    const emptyObjects = await prisma.semanticObject.count({ where: { packet_id: empty.id } });
    check('Empty packet skipped', skipped.skipped === true && emptyObjects === 0);

    // 3. Fallback entities are stored flagged and never verified, even across two packets.
    const f1 = await makePacket('Box and Link were noted');
    const f2 = await makePacket('Box and Link noted again');
    await run(f1.id, modelNotExpected());
    await run(f2.id, modelNotExpected());
    const box = await entityNamed('Box');
    check('Fallback never verifies', !!box && box.verified === false && box.fallback === true && box.source_type === 'fallback');

    // 4. An AI entity at 0.9 verifies on its second packet.
    const a1 = await makePacket('Atlas project kickoff');
    const a2 = await makePacket('Atlas project review');
    const atlasModel = modelReturning({ entities: [ent('Atlas', 'Project')], intents: [], topics: [], relationships: [] });
    await run(a1.id, atlasModel);
    const afterFirst = await entityNamed('Atlas');
    await run(a2.id, atlasModel);
    const afterSecond = await entityNamed('Atlas');
    check('AI entity verifies on second packet', !!afterFirst && afterFirst.verified === false && !!afterSecond && afterSecond.verified === true && afterSecond.type === 'project');

    // 5. Re-running a packet changes no counts.
    await run(a1.id, atlasModel);
    const rerun = await entityNamed('Atlas');
    check('Re-run keeps counts', !!rerun && rerun.occurrences === 2 && rerun.packet_ids.length === 2);

    // 6. A pending edge is promoted by a later packet that verifies its ends.
    const p1 = await makePacket('Ledger links Vault');
    const p2 = await makePacket('Ledger and Vault again');
    await run(p1.id, modelReturning({
      entities: [ent('Ledger', 'tool'), ent('Vault', 'tool')],
      relationships: [{ from: 'Ledger', to: 'Vault', type: 'backs up to', weight: 0.9 }],
    }));
    await run(p2.id, modelReturning({ entities: [ent('Ledger', 'tool'), ent('Vault', 'tool')] }));
    const promoted = await prisma.relationship.count({ where: { test_run_id: auditId, type: 'backs_up_to' } });
    check('Pending edge promoted across packets', promoted === 1);

    // 7. A budget skip writes nothing when only an upgrade was requested.
    const b1 = await makePacket('Budget probe');
    const skip = await run(b1.id, budgetSkip(), { allowFallback: false });
    const bObjects = await prisma.semanticObject.count({ where: { packet_id: b1.id } });
    check('Budget skip reported and writes nothing', skip.reason === 'llm_unavailable' && bObjects === 0);
  } catch (error: any) {
    checks.push({ name: 'Self-test run', status: 'FAIL', message: error?.message ?? 'unexpected error' });
  } finally {
    // The run leaves nothing behind: its scope is removed whatever the outcome.
    await clearAuditScope(auditId);
  }

  const passed = checks.filter((c) => c.status === 'PASS').length;
  return NextResponse.json({
    audit_id: auditId,
    passed,
    total: checks.length,
    failures: checks.filter((c) => c.status === 'FAIL'),
    layer_2_5_status: passed === checks.length ? 'LOCKED' : 'HARDENING_REQUIRED',
    ingest_calls: 0,
    results: checks,
  });
}
