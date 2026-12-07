import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import nextConfig from '../../next.config.mjs';

// The native device bridge needs the camera and location on this site.
// A Permissions-Policy of camera=() / geolocation=() silently blocks both.
describe('Permissions-Policy header', () => {
  it('allows camera, microphone and geolocation for the site itself, nothing for frames, no payments', async () => {
    const rules = await (nextConfig as { headers: () => Promise<Array<{ headers: Array<{ key: string; value: string }> }>> }).headers();
    const policy = rules.flatMap((r) => r.headers).find((h) => h.key === 'Permissions-Policy')?.value ?? '';
    for (const feature of ['camera', 'microphone', 'geolocation']) {
      assert.match(policy, new RegExp(`${feature}=\\(self\\)`), `${feature} must be allowed for self`);
    }
    assert.match(policy, /payment=\(\)/);
  });
});
