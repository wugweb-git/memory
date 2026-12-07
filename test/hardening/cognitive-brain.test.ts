/**
 * Module 5 (L3 brain) regression tests: critic, grounding, Gaps domains,
 * Evaluate verdicts, Rank reconciliation, budget attempts, prompt shape,
 * mark replacement, and the empty-context gate.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runCritic } from '../../src/lib/cognitive/output/critic.ts';
import { groundingTerms, isGrounded } from '../../src/lib/cognitive/grounding.ts';
import { signalDomains, DOMAIN_MAP, EXPECTED_DOMAINS } from '../../src/lib/cognitive/gaps-domains.ts';
import { clampFit, verdictForFit, evaluationVerdict } from '../../src/lib/cognitive/evaluate-verdict.ts';
import { reconcileRanking } from '../../src/lib/cognitive/rank-items.ts';
import { evaluateBudget, DEFAULT_DAILY_BUDGETS } from '../../src/lib/cost/guard.ts';
import { buildPrompt, PROMPT_MAX_CHARS } from '../../src/lib/cognitive/prompt/builder.ts';
import { traitAfterMarkChange, effectOfMark } from '../../src/lib/cognitive/mark.ts';
import { recordMark } from '../../src/lib/cognitive/feedback-store.ts';
import { processDecision } from '../../src/lib/cognitive/orchestrator.ts';

const ctx = (entities: string[], signalCount: number) => ({
  entities: entities.map((name) => ({ name, type: 'concept', occurrences: 3 })),
  signals: Array.from({ length: signalCount }, (_, i) => ({ type: `t${i}`, category: 'engineering', intensity_absolute: 0.5 })),
  relationships: [],
  recent_decisions: [],
});

// ── R1: the critic always applies and reports its issues ──────────────────
test('critic penalises three ungrounded recommendations and reports one issue', () => {
  const report = runCritic(
    { recommendations: ['Ask the mayor', 'Buy a boat', 'Learn to juggle'], confidence: 0.9 },
    ctx(['Ana Lopez'], 5),
  );
  assert.equal(report.confidence_penalty, 0.2);
  assert.equal(report.issues.length, 1);
});

test('critic reports no issues and no penalty when recommendations are grounded', () => {
  const report = runCritic({ recommendations: ['Follow up with Ana Lopez this week'], confidence: 0.6 }, ctx(['Ana Lopez'], 5));
  assert.equal(report.confidence_penalty, 0);
  assert.deepEqual(report.issues, []);
});

// ── R7: grounding uses whole words, 3+ letters, stop words dropped ────────
test('grounding ignores stop words and short names', () => {
  const terms = groundingTerms(['What', 'Ways', 'AI', 'Super']);
  assert.equal(terms.size, 0);
});

test('grounding matches whole words only', () => {
  const terms = groundingTerms(['deploy']);
  assert.equal(isGrounded('redeploying the app tonight', terms), false);
  assert.equal(isGrounded('Deploy the app tonight', terms), true);
});

test('a question phrase does not count as grounded', () => {
  const terms = groundingTerms(['What', 'Status']);
  assert.equal(isGrounded('What should I do next?', terms), false);
});

// ── R4: signal categories map onto the six domains ────────────────────────
test('live signal categories cover five of six domains', () => {
  const cats = ['engineering', 'coordination', 'authoring', 'wellbeing', 'money', 'media', 'research', 'dialogue', 'broadcast'];
  const { covered, missing } = signalDomains(cats);
  assert.deepEqual(missing, ['product']);
  assert.equal(covered.length, EXPECTED_DOMAINS.length - 1);
  assert.equal(DOMAIN_MAP.engineering, 'technical');
  assert.equal(DOMAIN_MAP.money, 'financial');
});

// ── R10: fit clamp and one number drives verdict and colour ───────────────
test('clampFit keeps the score in 0..1 and maps NaN to 0', () => {
  assert.equal(clampFit(1.7), 1);
  assert.equal(clampFit(-0.2), 0);
  assert.equal(clampFit(Number.NaN), 0);
});

test('verdict and tone come from the fit score alone', () => {
  assert.equal(verdictForFit(0.8), 'Strong Fit');
  assert.equal(verdictForFit(0.5), 'Moderate Fit');
  assert.equal(verdictForFit(0.3), 'Poor Fit');
  const v = evaluationVerdict({ fit_score: 0.8, confidence: 0.3 });
  assert.equal(v.verdict, 'Strong Fit');
  assert.equal(v.tone, 'success');
  assert.equal(v.fit_score, 0.8);
});

// ── R9: Rank keeps only items that match the input ────────────────────────
test('rank keeps each original item once, drops invented ones, appends missing', () => {
  const input = ['Write the report', 'Call Ana', 'Fix the build'];
  const ranked = [
    { item: 'Write a report', rank: 1, reason: 'r', signal_match: 'x' },
    { item: 'Plan a vacation', rank: 2, reason: 'r', signal_match: 'x' },
    { item: 'Call Ana', rank: 3, reason: 'r', signal_match: 'x' },
  ];
  const out = reconcileRanking(input, ranked);
  assert.deepEqual(out.map((r) => r.item), ['Write the report', 'Call Ana', 'Fix the build']);
  assert.deepEqual(out.map((r) => r.rank), [1, 2, 3]);
});

// ── R6: budget counts attempts, not just calls ────────────────────────────
test('a call that needs three attempts is refused when two are left', () => {
  const day = { decision: { requests: DEFAULT_DAILY_BUDGETS.decision - 2, ok: 0, failed: 0, byModel: {} } };
  const decision = evaluateBudget(day as any, 'decision', {} as NodeJS.ProcessEnv, 3);
  assert.equal(decision.allowed, false);
  assert.equal(decision.reason, 'job_limit');
  assert.equal(evaluateBudget(day as any, 'decision', {} as NodeJS.ProcessEnv, 2).allowed, true);
});

// ── R8: the single-pass prompt carries relationships and opportunities ────
test('prompt includes readable relationships and asks for opportunities', () => {
  const context = {
    entities: [{ name: 'Ana Lopez', type: 'person' }, { name: 'Project X', type: 'concept' }],
    signals: [],
    relationships: [{ from: 'Ana Lopez', to: 'Project X', type: 'leads' }],
    intelligence: {},
  };
  const prompt = buildPrompt({ context, history: [], mode: 'operator', modeInstruction: 'x' });
  assert.match(prompt, /Ana Lopez leads Project X/);
  assert.match(prompt, /"opportunities"/);
});

test('prompt stays under the size cap even with a large context', () => {
  const big = Array.from({ length: 200 }, (_, i) => ({ name: `Entity ${i} ${'x'.repeat(200)}`, type: 'concept' }));
  const context = { entities: big, signals: big.map((e) => ({ type: e.name, category: 'c', metadata: { blob: 'y'.repeat(500) } })), relationships: [], intelligence: {} };
  const prompt = buildPrompt({ context, history: [], mode: 'operator', modeInstruction: 'x' });
  assert.ok(prompt.length <= PROMPT_MAX_CHARS, `prompt was ${prompt.length} chars`);
});

// ── R5: a new mark replaces the old one and undoes its persona effect ─────
test('accept then reject nets a -0.1 trait change', () => {
  const afterAccept = 0.5 + effectOfMark('accepted');
  const afterReject = traitAfterMarkChange(afterAccept, 'accepted', 'rejected');
  assert.ok(Math.abs(afterReject - (0.5 - 0.1)) < 1e-9, `got ${afterReject}`);
});

test('recordMark keeps one row per decision and returns the replaced mark', async () => {
  const rows: Array<{ id: string; decisionId: string; userId: string; feedbackType: string }> = [];
  let n = 0;
  const db = {
    feedbackLog: {
      findMany: async ({ where }: any) => rows.filter((r) => r.decisionId === where.decisionId && r.userId === where.userId),
      deleteMany: async ({ where }: any) => {
        for (let i = rows.length - 1; i >= 0; i--) {
          const r = rows[i];
          if (r.decisionId === where.decisionId && r.userId === where.userId) rows.splice(i, 1);
        }
        return {};
      },
      create: async ({ data }: any) => { const row = { id: `f${++n}`, ...data }; rows.push(row); return { id: row.id }; },
    },
  };
  const first = await recordMark(db as any, { decisionId: 'd1', userId: 'u1', feedbackType: 'accepted' });
  assert.equal(first.previous, null);
  const second = await recordMark(db as any, { decisionId: 'd1', userId: 'u1', feedbackType: 'rejected' });
  assert.equal(second.previous, 'accepted');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].feedbackType, 'rejected');
  const same = await recordMark(db as any, { decisionId: 'd1', userId: 'u1', feedbackType: 'rejected' });
  assert.equal(same.duplicate, true);
});

// ── R2: empty context makes no AI call and writes no row ──────────────────
test('processDecision with empty context makes no model call and writes no log', async () => {
  let llm = 0;
  let logged = 0;
  const result: any = await processDecision(
    { userId: 'u1', mode: 'operator', external_input: null },
    {
      buildContext: async () => ctx([], 0),
      runLLMWithMeta: async () => { llm++; return { text: '{}' }; },
      logDecision: async () => { logged++; return 'x'; },
    },
  );
  assert.equal(result.status, 'insufficient_data');
  assert.equal(llm, 0);
  assert.equal(logged, 0);
});

// ── R1 end to end: critic adjusts confidence and issues are returned ──────
test('processDecision applies the critic and returns its issues separately from reasoning', async () => {
  const llmText = JSON.stringify({
    recommendations: ['Ask the mayor', 'Buy a boat', 'Learn to juggle'],
    priorities: [], gaps: [], opportunities: [],
    confidence: 0.9, reasoning: 'Because.',
  });
  const result: any = await processDecision(
    { userId: 'u1', mode: 'operator', external_input: null },
    {
      buildContext: async () => ctx(['Ana Lopez'], 5),
      runLLMWithMeta: async () => ({ text: llmText, model: 'm' }),
      logDecision: async () => 'log-1',
    },
  );
  assert.ok(Math.abs(result.confidence - 0.7) < 1e-9, `confidence ${result.confidence}`);
  assert.equal(result.critic_issues.length, 1);
  assert.equal(result.reasoning, 'Because.');
  assert.equal(result.decision_id, 'log-1');
});
