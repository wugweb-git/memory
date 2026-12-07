import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runJob, streamJob } from '../../src/lib/ai/openrouter';
import { getGatewayChain, gatewayToken, GATEWAY_CHAT_URL } from '../../src/lib/ai/gateway';

const quota = () => new Response('{"error":{"message":"Rate limit exceeded: free-models-per-day"}}', { status: 429 });
const ok = (text: string) => new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), { status: 200 });

test('gateway runs only after every OpenRouter model failed, with its own URL and token', async () => {
  const calls: Array<{ url: string; model: string; auth: string }> = [];
  const fetchImpl = (async (url: string, init: any) => {
    const body = JSON.parse(init.body);
    calls.push({ url, model: body.model, auth: init.headers.Authorization });
    return url === GATEWAY_CHAT_URL ? ok('hello') : quota();
  }) as any;
  const env = { OPENROUTER_API_KEY: 'or', ASK_MODELS: 'a:free,b:free' } as any;
  const r = await runJob('ask', [{ role: 'user', content: 'hi' }], { env, fetchImpl, gatewayTokenImpl: async () => 'gw' });
  assert.equal(r.text, 'hello');
  assert.equal(r.model, 'gateway:google/gemini-2.5-flash-lite');
  assert.deepEqual(calls.map((c) => c.model), ['a:free', 'b:free', 'google/gemini-2.5-flash-lite']);
  assert.equal(calls[2].auth, 'Bearer gw');
  assert.equal(calls[0].auth, 'Bearer or');
});

test('a working OpenRouter model never touches the gateway', async () => {
  const urls: string[] = [];
  const fetchImpl = (async (url: string) => { urls.push(url); return ok('free'); }) as any;
  const r = await runJob('ask', [{ role: 'user', content: 'hi' }], { env: { OPENROUTER_API_KEY: 'or' } as any, fetchImpl, gatewayTokenImpl: async () => 'gw' });
  assert.equal(r.text, 'free');
  assert.ok(urls.every((u) => u !== GATEWAY_CHAT_URL));
});

test('no gateway token, or the fallback switched off, keeps the OpenRouter chain only', async () => {
  const urls: string[] = [];
  const fetchImpl = (async (url: string) => { urls.push(url); return quota(); }) as any;
  await assert.rejects(runJob('ask', [{ role: 'user', content: 'hi' }], { env: { OPENROUTER_API_KEY: 'or', ASK_MODELS: 'a:free' } as any, fetchImpl, gatewayTokenImpl: async () => null }));
  await assert.rejects(runJob('ask', [{ role: 'user', content: 'hi' }], { env: { OPENROUTER_API_KEY: 'or', ASK_MODELS: 'a:free', AI_GATEWAY_FALLBACK: 'off' } as any, fetchImpl, gatewayTokenImpl: async () => 'gw' }));
  assert.ok(urls.every((u) => u !== GATEWAY_CHAT_URL));
});

test('streaming falls back to the gateway before the first token', async () => {
  const sse = 'data: {"choices":[{"delta":{"content":"hey"}}]}\n\ndata: [DONE]\n\n';
  const fetchImpl = (async (url: string) => (url === GATEWAY_CHAT_URL
    ? new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    : quota())) as any;
  let used = '';
  let out = '';
  for await (const d of streamJob('ask', [{ role: 'user', content: 'hi' }], { env: { OPENROUTER_API_KEY: 'or', ASK_MODELS: 'a:free' } as any, fetchImpl, gatewayTokenImpl: async () => 'gw', onModel: (m) => { used = m; } })) out += d;
  assert.equal(out, 'hey');
  assert.equal(used, 'gateway:google/gemini-2.5-flash-lite');
});

test('gateway chain and token resolution', async () => {
  assert.deepEqual(getGatewayChain({} as any), ['google/gemini-2.5-flash-lite']);
  assert.deepEqual(getGatewayChain({ GATEWAY_MODELS: 'openai/gpt-4o-mini' } as any), ['openai/gpt-4o-mini']);
  assert.deepEqual(getGatewayChain({ AI_GATEWAY_FALLBACK: 'OFF' } as any), []);
  assert.equal(await gatewayToken({ AI_GATEWAY_API_KEY: 'k' } as any, async () => 'oidc'), 'k');
  assert.equal(await gatewayToken({} as any, async () => 'oidc'), 'oidc');
  assert.equal(await gatewayToken({} as any, async () => { throw new Error('no context'); }), null);
});
