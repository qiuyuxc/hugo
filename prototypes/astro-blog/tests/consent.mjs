import assert from 'node:assert/strict';
import test from 'node:test';
import { optionalConsentOff, optionalConsentOn, parseConsent } from '../src/config/consent.ts';

test('optional consent only contains comments and offline reading', () => {
  assert.deepEqual(optionalConsentOff, { comments: false, offline: false });
  assert.deepEqual(optionalConsentOn, { comments: true, offline: true });
});

test('legacy v2 analytics preference is ignored while other choices survive', () => {
  const parsed = parseConsent(JSON.stringify({
    version: 2,
    necessary: true,
    analytics: true,
    comments: true,
    offline: false,
    updatedAt: '2026-12-01T00:00:00.000Z',
  }));
  assert.deepEqual(parsed, {
    version: 2,
    necessary: true,
    comments: true,
    offline: false,
    updatedAt: '2026-12-01T00:00:00.000Z',
  });
  assert.equal(Object.hasOwn(parsed, 'analytics'), false);
});

test('version 1 consent remains compatible and invalid records are rejected', () => {
  assert.deepEqual(parseConsent(JSON.stringify({
    version: 1,
    necessary: true,
    comments: false,
    offline: true,
  })), {
    version: 2,
    necessary: true,
    comments: false,
    offline: true,
    updatedAt: '',
  });
  assert.equal(parseConsent(JSON.stringify({ version: 3, necessary: true, comments: true, offline: true })), null);
  assert.equal(parseConsent(JSON.stringify({ version: 2, necessary: true, comments: true })), null);
});
