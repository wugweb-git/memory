import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SemanticEngine, packetText } from '../../src/lib/processing/semantic';
import { ReconciliationEngine } from '../../src/lib/memory/semantic/reconciliation';
import { createFakeDb, addPacket, type FakeDb } from './fixtures/semantic-fake-db';

const RUN = 'TEST_UNIT';
const SETTINGS = { semantic_enabled: true } as any;

const aiModel = (payload: unknown) => ({ call: async () => ({ content: JSON.stringify(payload) }) });
const failingModel = (message = 'provider down') => ({ call: async () => { throw new Error(message); } });
const budgetModel = () => ({
  call: async () => {
    const err = new Error('BUDGET_EXCEEDED(ingest): daily budget exhausted');
    err.name = 'BudgetExceededError';
    throw err;
  },
});

const ai = (entities: any[], relationships: any[] = [], topics: any[] = []) => ({ entities, intents: [], topics, relationships });
const ent = (name: string, type: string, confidence = 0.9) => ({ name, type, confidence });

async function run(db: FakeDb, packetId: string, model: any, extra: Record<string, unknown> = {}) {
  return SemanticEngine.processSemantic(packetId, { db, settings: SETTINGS, testRunId: RUN, llmClient: model, ...extra } as any);
}

async function entityByName(db: FakeDb, name: string) {
  return db.entity.findFirst({ where: { normalized_name: name.toLowerCase(), test_run_id: RUN } });
}

test('packetText reads string values, not JSON keys, and is empty for empty objects', () => {
  assert.equal(packetText('plain note'), 'plain note');
  assert.equal(packetText({ description: '' }), '');
  assert.equal(packetText({ title: 'Hi', description: 'Reviewed roadmap' }).includes('description'), false);
  assert.ok(packetText({ title: 'Hi', description: 'Reviewed roadmap' }).includes('Reviewed roadmap'));
});

test('a fallback-only entity seen in two packets stays unverified and is flagged fallback', async () => {
  const db = createFakeDb();
  await addPacket(db, 'pA', 'Box and Link were noted', RUN);
  await addPacket(db, 'pB', 'Box and Link were noted again', RUN);
  await run(db, 'pA', failingModel());
  await run(db, 'pB', failingModel());
  const box = await entityByName(db, 'Box');
  assert.ok(box, 'fallback entity stored');
  assert.equal(box.verified, false);
  assert.equal(box.fallback, true);
  assert.equal(box.source_type, 'fallback');
});

test('an AI entity at 0.9 verifies on its second packet, and source_type is llm', async () => {
  const db = createFakeDb();
  await addPacket(db, 'pA', 'Acme signed', RUN);
  await addPacket(db, 'pB', 'Acme renewed', RUN);
  await run(db, 'pA', aiModel(ai([ent('Acme', 'company')])));
  assert.equal((await entityByName(db, 'Acme')).verified, false);
  await run(db, 'pB', aiModel(ai([ent('Acme', 'company')])));
  const acme = await entityByName(db, 'Acme');
  assert.equal(acme.verified, true);
  assert.equal(acme.fallback, false);
  assert.equal(acme.source_type, 'llm');
});

test('an AI entity below 0.7 is never stored or verified', async () => {
  const db = createFakeDb();
  await addPacket(db, 'pA', 'Maybe Zeta', RUN);
  await addPacket(db, 'pB', 'Maybe Zeta again', RUN);
  await run(db, 'pA', aiModel(ai([ent('Zeta', 'company', 0.5)])));
  await run(db, 'pB', aiModel(ai([ent('Zeta', 'company', 0.5)])));
  assert.equal(await entityByName(db, 'Zeta'), null);
});

test('re-running one packet does not count it twice', async () => {
  const db = createFakeDb();
  await addPacket(db, 'pA', 'Acme signed', RUN);
  await addPacket(db, 'pB', 'Acme renewed', RUN);
  await run(db, 'pA', aiModel(ai([ent('Acme', 'company')])));
  await run(db, 'pB', aiModel(ai([ent('Acme', 'company')])));
  await run(db, 'pA', aiModel(ai([ent('Acme', 'company')])));
  const acme = await entityByName(db, 'Acme');
  assert.equal(acme.occurrences, 2);
  assert.equal(acme.packet_ids.length, 2);
  assert.equal(acme.metadata.source_count, 2);
  assert.equal(acme.verified, true);
});

test('an alias match counts once per packet and can verify the entity', async () => {
  const db = createFakeDb();
  const first = await ReconciliationEngine.reconcile(
    { name: 'Acme', type: 'company', confidence: 0.9, testRunId: RUN, packetId: 'pA' }, db as any);
  await db.entityAlias.create({ data: { entity_id: first.entityId, alias: 'the acme co', confidence: 0.9, test_run_id: RUN } });
  const second = await ReconciliationEngine.reconcile(
    { name: 'The Acme Co', type: 'company', confidence: 0.9, testRunId: RUN, packetId: 'pB' }, db as any);
  assert.equal(second.entityId, first.entityId);
  const row = await db.entity.findFirst({ where: { id: first.entityId } });
  assert.equal(row.verified, true);
  assert.equal(row.occurrences, 2);
  assert.deepEqual([...row.packet_ids].sort(), ['pA', 'pB']);
});

test('types are normalised: "Project" and "project" are one entity, and relationship spaces become underscores', async () => {
  const db = createFakeDb();
  await addPacket(db, 'pA', 'Atlas and Nova', RUN);
  await addPacket(db, 'pB', 'Atlas again', RUN);
  await run(db, 'pA', aiModel(ai([ent('Atlas', 'Project'), ent('Nova', 'Tool')],
    [{ from: 'Atlas', to: 'Nova', type: 'works closely with', weight: 0.9 }])));
  await run(db, 'pB', aiModel(ai([ent('Atlas', 'project')])));
  const atlasRows = await db.entity.findMany({ where: { normalized_name: 'atlas', test_run_id: RUN } });
  assert.equal(atlasRows.length, 1);
  assert.equal(atlasRows[0].type, 'project');
  assert.equal(atlasRows[0].verified, true);
  const pending = await db.pendingEdge.findMany({ where: { test_run_id: RUN } });
  assert.ok(pending.every((p: any) => p.type === 'works_closely_with'));
});

test('a pending edge is promoted when a later packet verifies its ends', async () => {
  const db = createFakeDb();
  await addPacket(db, 'pA', 'Atlas uses Nova', RUN);
  await addPacket(db, 'pB', 'Atlas and Nova again', RUN);
  await run(db, 'pA', aiModel(ai([ent('Atlas', 'project'), ent('Nova', 'tool')],
    [{ from: 'Atlas', to: 'Nova', type: 'uses', weight: 0.9 }])));
  assert.equal((await db.relationship.findMany({ where: { test_run_id: RUN } })).length, 0);
  await run(db, 'pB', aiModel(ai([ent('Atlas', 'project'), ent('Nova', 'tool')])));
  const rels = await db.relationship.findMany({ where: { test_run_id: RUN } });
  assert.equal(rels.length, 1);
  assert.deepEqual(rels[0].source_chunk_ids, ['pA']);
  assert.equal((await db.pendingEdge.findMany({ where: { test_run_id: RUN } })).length, 0);
});

test('re-running a packet keeps a relationship that another packet also supports', async () => {
  const db = createFakeDb();
  const rel = [{ from: 'Atlas', to: 'Nova', type: 'uses', weight: 0.9 }];
  await addPacket(db, 'pA', 'Atlas uses Nova', RUN);
  await addPacket(db, 'pB', 'Atlas uses Nova again', RUN);
  await run(db, 'pA', aiModel(ai([ent('Atlas', 'project'), ent('Nova', 'tool')], rel)));
  await run(db, 'pB', aiModel(ai([ent('Atlas', 'project'), ent('Nova', 'tool')], rel)));
  await run(db, 'pA', aiModel(ai([ent('Atlas', 'project'), ent('Nova', 'tool')], rel)));
  const rels = await db.relationship.findMany({ where: { test_run_id: RUN } });
  assert.equal(rels.length, 1);
  assert.ok(rels[0].source_chunk_ids.includes('pB'), 'pB still supports the relationship');
  assert.ok(rels[0].source_chunk_ids.includes('pA'));
});

test('an empty packet is skipped: no entity, no semantic object, no topic from JSON keys', async () => {
  const db = createFakeDb();
  await addPacket(db, 'pE', { description: '' }, RUN);
  const out = await run(db, 'pE', failingModel());
  assert.equal(out.skipped, true);
  assert.equal(out.entityCount, 0);
  assert.equal((await db.semanticObject.findMany({ where: { packet_id: 'pE' } })).length, 0);
});

test('fallback topics never come from JSON keys', async () => {
  const db = createFakeDb();
  await addPacket(db, 'pJ', { description: 'Reviewed the Atlas roadmap' }, RUN);
  await run(db, 'pJ', failingModel());
  const [obj] = await db.semanticObject.findMany({ where: { packet_id: 'pJ' } });
  const names = obj.topics.map((t: any) => t.name);
  assert.equal(names.includes('description'), false);
  assert.ok(names.length > 0);
});

test('fallback stop list keeps months and question words out of entities', async () => {
  const db = createFakeDb();
  await addPacket(db, 'pS', 'July was busy. How is Acme doing?', RUN);
  await run(db, 'pS', failingModel());
  const [obj] = await db.semanticObject.findMany({ where: { packet_id: 'pS' } });
  const names = obj.entities.map((e: any) => e.name);
  assert.equal(names.includes('July'), false);
  assert.equal(names.includes('How'), false);
  assert.ok(names.includes('Acme'));
});

test('a budget skip is reported as llm_unavailable, and an upgrade attempt writes nothing', async () => {
  const db = createFakeDb();
  await addPacket(db, 'pB', 'Acme signed', RUN);
  const out = await run(db, 'pB', budgetModel());
  assert.equal(out.fallback, true);
  assert.equal(out.reason, 'llm_unavailable');

  const db2 = createFakeDb();
  await addPacket(db2, 'pU', 'Acme signed', RUN);
  const up = await run(db2, 'pU', budgetModel(), { allowFallback: false });
  assert.equal(up.reason, 'llm_unavailable');
  assert.equal(up.upgraded, false);
  assert.equal((await db2.semanticObject.findMany({ where: { packet_id: 'pU' } })).length, 0);
});

test('object confidence is the mean of kept entities, and status follows kept content', async () => {
  const db = createFakeDb();
  await addPacket(db, 'pC', 'Acme and Beta and Gamma', RUN);
  await run(db, 'pC', aiModel(ai([ent('Acme', 'company', 0.9), ent('Beta', 'company', 0.8), ent('Gamma', 'company', 0.5)])));
  const [obj] = await db.semanticObject.findMany({ where: { packet_id: 'pC' } });
  assert.ok(Math.abs(obj.confidence - 0.85) < 1e-9, `got ${obj.confidence}`);
  assert.equal(obj.verification_status, 'unverified');
  assert.equal(obj.entities.length, 2);
});

test('per-word search matches every word, in any order, anywhere in the object text', async () => {
  const { matchWords } = await import('../../src/lib/semantic/search');
  const corpus = [
    { id: 'old', text: 'Atlas project review' },
    { id: 'new', text: 'Acme company renewal, project Atlas' },
    { id: 'none', text: 'Nova tool' },
  ];
  assert.deepEqual(matchWords('atlas renewal', corpus).map((c) => c.id), ['new']);
  assert.deepEqual(matchWords('PROJECT atlas', corpus).map((c) => c.id), ['old', 'new']);
  assert.deepEqual(matchWords('   ', corpus), []);
});
