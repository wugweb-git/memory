import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveDensity,
  resolveStartPage,
  resolveLandingPath,
  resolvePostSignInPath,
  DENSITY_STORAGE_KEY,
} from '../../src/lib/persona/adaptive-defaults.ts';
import { DENSITY_BOOT_SCRIPT } from '../../src/lib/persona/density-client.ts';

describe('R12 adaptive UI: density', () => {
  it('compact and comfortable are the two saved densities', () => {
    assert.equal(resolveDensity('compact'), 'compact');
    assert.equal(resolveDensity('comfortable'), 'comfortable');
  });

  it('the old stored default "minimal" and unknown values read as comfortable', () => {
    assert.equal(resolveDensity('minimal'), 'comfortable');
    assert.equal(resolveDensity(null), 'comfortable');
    assert.equal(resolveDensity('huge'), 'comfortable');
  });

  it('the pre-paint script reads the same storage key and only accepts the two values', () => {
    assert.match(DENSITY_BOOT_SCRIPT, new RegExp(DENSITY_STORAGE_KEY.replace('.', '\\.')));
    assert.match(DENSITY_BOOT_SCRIPT, /'compact'\|\|d==='comfortable'|'comfortable'/);
  });
});

describe('R12 adaptive UI: start page after sign-in', () => {
  it('the saved navigation maps to its page', () => {
    assert.equal(resolveLandingPath('ask'), '/ask');
    assert.equal(resolveLandingPath('memory'), '/memory');
    assert.equal(resolveLandingPath('cognitive'), '/cognitive');
    assert.equal(resolveLandingPath('content'), '/content');
  });

  it('the old default "single-primary-action" and unknown values land on console', () => {
    assert.equal(resolveStartPage('single-primary-action'), 'console');
    assert.equal(resolveLandingPath(null), '/console');
    assert.equal(resolveLandingPath('nope'), '/console');
  });

  it('a specific page the owner was sent from wins over the saved start page', () => {
    assert.equal(resolvePostSignInPath({ safeNext: '/memory', savedNavigation: 'ask' }), '/memory');
  });

  it('no page, or the default home, uses the saved start page', () => {
    assert.equal(resolvePostSignInPath({ safeNext: '/console', savedNavigation: 'ask' }), '/ask');
    assert.equal(resolvePostSignInPath({ safeNext: '/console', savedNavigation: null }), '/console');
  });
});
