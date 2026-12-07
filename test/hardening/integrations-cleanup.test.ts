import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CONNECTORS } from '../../src/lib/ingestion/connectors/registry.ts';
import { INTEGRATION_ACCOUNTS, PUBLISH_ACCOUNTS, CONNECTOR_CREDENTIALS } from '../../src/lib/publishing/credentials.ts';
import { fieldLockReason } from '../../src/app/integrations/credential-lock.ts';

const ids = CONNECTORS.map((c) => c.id);
const EM_DASH = /[—–]/;

describe('integrations registry cleanup', () => {
  it('has one calendar connector, the events one', () => {
    assert.equal(ids.filter((id) => id === 'google-calendar').length, 0);
    assert.equal(ids.filter((id) => id === 'google-calendar-events').length, 1);
  });

  it('drops the dead Behance, Dribbble and rss-url tiles', () => {
    for (const dead of ['behance', 'dribbble', 'rss-url']) {
      assert.equal(ids.includes(dead), false, `${dead} should be gone`);
    }
  });

  it('keeps the manual capture tiles only in the registry (merged on the page)', () => {
    assert.equal(ids.includes('upload'), true);
    assert.equal(ids.includes('voice'), true);
    assert.equal(ids.includes('link'), true);
  });

  it('has no em or en dashes in connector copy', () => {
    for (const c of CONNECTORS) {
      for (const text of [c.label, c.setupHint]) {
        assert.equal(EM_DASH.test(text), false, `${c.id}: "${text}"`);
      }
    }
  });

  it('gives iCloud its credential fields on the credentials page', () => {
    const icloud = INTEGRATION_ACCOUNTS.find((a) => a.platform === 'icloud');
    assert.ok(icloud, 'icloud account is listed');
    assert.deepEqual(icloud.fields.map((f) => f.key), CONNECTOR_CREDENTIALS.map((f) => f.key));
  });

  it('has no em or en dashes in credential copy', () => {
    for (const a of [...PUBLISH_ACCOUNTS, ...INTEGRATION_ACCOUNTS]) {
      assert.equal(EM_DASH.test(a.note), false, a.platform);
      for (const f of a.fields) assert.equal(EM_DASH.test(f.help), false, f.key);
    }
  });
});

describe('credential field lock', () => {
  const secret = { secret: true, key: 'X_ACCESS_TOKEN' } as const;
  const id = { secret: false, key: 'FACEBOOK_PAGE_ID' } as const;

  it('locks secret fields while encryption is not configured, with a reason', () => {
    const reason = fieldLockReason(secret, false);
    assert.equal(typeof reason, 'string');
    assert.ok(reason && reason.length > 0);
    assert.equal(EM_DASH.test(reason ?? ''), false);
  });

  it('never locks ID fields', () => {
    assert.equal(fieldLockReason(id, false), null);
  });

  it('unlocks secret fields once encryption is configured', () => {
    assert.equal(fieldLockReason(secret, true), null);
  });
});
