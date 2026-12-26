import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scoreAuthority } from './authority-scoring.mjs';
import { countGroupCalls } from './group-counts.mjs';

const read = name => JSON.parse(readFileSync(new URL(`../../datasets/authority-retrieval/${name}`, import.meta.url), 'utf8')).rows;
const inputs = read('inputs.json');
const keys = read('answer-key.json');

test('authority dataset has the requested coverage and mangling proportions', () => {
  assert.equal(inputs.length, 500);
  assert.equal(new Set(inputs.map(r => r.id)).size, inputs.length);
  assert.deepEqual(inputs.map(r => r.id), keys.map(k => k.id));

  const states = new Map();
  for (const k of keys.filter(k => k.suite === 'state-statute-retrieval')) {
    states.set(k.jurisdiction, (states.get(k.jurisdiction) || 0) + 1);
  }
  assert.equal(states.size, 50);
  for (const n of states.values()) assert(n >= 3);

  const general = keys.filter(k => !['tax-retrieval', 'trademark-retrieval'].includes(k.suite));
  assert.equal(general.length, 400);
  assert.equal(general.filter(k => k.variant === 'slightly_mangled').length, 80);
  for (const suite of ['tax-retrieval', 'trademark-retrieval']) {
    const rows = keys.filter(k => k.suite === suite);
    assert.equal(rows.length, 50);
    assert.equal(rows.filter(k => k.variant === 'slightly_mangled').length, 5);
  }
  for (let i = 0; i < inputs.length; i++) {
    const sent = inputs[i].body[keys[i].field];
    if (keys[i].variant === 'clean') assert.equal(sent, keys[i].canonical);
    else assert.notEqual(sent, keys[i].canonical);
    assert.equal(inputs[i].body.authorityKey, undefined);
  }
});

test('statute scoring requires the expected authority and its text', () => {
  const k = keys.find(k => k.suite === 'federal-statute-retrieval');
  const s = { authorityKey: k.authorityKey, bluebook: k.canonical, kind: 'statute', body: 'Text' };
  assert.equal(scoreAuthority(k, { status: 'ok', statute: s }), 'accept');
  assert.equal(scoreAuthority(k, { status: 'unavailable', statute: { ...s, body: null } }), 'partial');
  assert.equal(scoreAuthority(k, { status: 'ok', statute: { ...s, authorityKey: 'st:other', bluebook: 'Other' } }), 'reject');
  assert.equal(scoreAuthority(k, { status: 'not_found', query: k.canonical }), 'reject');
});

test('tax and trademark scoring distinguish different authorities', () => {
  const plr = keys.find(k => k.family === 'plr');
  assert.equal(scoreAuthority(plr, { status: 'ok', kind: 'irs_guidance', type: 'plr', key: plr.authorityKey, text: 'Text' }), 'accept');
  assert.equal(scoreAuthority(plr, { status: 'ok', kind: 'irs_guidance', type: 'plr', key: 'tax:plr:other', text: 'Text' }), 'reject');
  const mark = keys.find(k => k.type === 'mark');
  assert.equal(scoreAuthority(mark, { status: 'ok', mark: { serial_number: mark.serial } }), 'accept');
  assert.equal(scoreAuthority(mark, { status: 'ok', mark: { serial_number: '0' } }), 'reject');
  const c = keys.find(k => k.type === 'case');
  assert.equal(scoreAuthority(c, { status: 'ok', case: { citation: c.citation } }), 'accept');
  assert.equal(scoreAuthority(c, { status: 'did_you_mean', candidates: [{ citation: c.citation }] }), 'reject');
});

test('group count includes every authority test', () => {
  const c = countGroupCalls();
  const added = c.suites.filter(s => inputs.some(i => i.suite === s.suite));
  assert.equal(added.reduce((n, s) => n + s.calls, 0), 500);
});
