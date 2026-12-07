import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runJob, JobFailedError } from '../../src/lib/ai/openrouter';

// An explicit deadline in the past must stop the chain before any model is called.
test('runJob makes no upstream call once the deadline has passed', async () => {
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    return new Response('{}', { status: 200 });
  }) as unknown as typeof fetch;
  await assert.rejects(
    runJob('ask', [{ role: 'user', content: 'hi' }], {
      deadline: Date.now() - 1,
      fetchImpl,
      env: { OPENROUTER_API_KEY: 'test-key' } as NodeJS.ProcessEnv,
    }),
    JobFailedError,
  );
  assert.equal(calls, 0);
});
