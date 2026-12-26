import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { scoreGoodlaw } from './goodlaw-scoring.mjs';
import { countGroupCalls } from './group-counts.mjs';

const read = name => JSON.parse(fs.readFileSync(new URL(`../../datasets/goodlaw-check/${name}`, import.meta.url), 'utf8'));
const inputs = read('inputs.json');
const keys = read('answer-key.json');

test('50 distinct good-law requests have separate answer keys', () => {
  assert.equal(inputs.count, 50);
  assert.equal(inputs.rows.length, 50);
  assert.equal(keys.rows.length, 50);
  assert.equal(new Set(inputs.rows.map(r => r.id)).size, 50);
  assert.equal(new Set(keys.rows.map(k => k.caseId)).size, 50);
  assert.equal(keys.rows.filter(k => k.expected === 'negative').length, 23);
  assert.equal(keys.rows.filter(k => k.expected === 'good').length, 27);
  inputs.rows.forEach((r, i) => {
    const k = keys.rows[i];
    assert.deepEqual(Object.keys(r).sort(), ['id', 'method', 'path']);
    assert.equal(r.id, k.id);
    assert.equal(r.method, 'GET');
    assert.equal(r.path, `/api/v1/cases/${k.caseId}/goodlaw-check?limit=${k.limit}&order=${k.order}`);
  });
  const counts = countGroupCalls(5);
  assert.equal(counts.suites.find(s => s.suite === 'goodlaw-check').calls, 50);
});

test('good-law scoring checks identity and treatment', () => {
  const negative = keys.rows.find(k => k.overruledBy);
  const good = keys.rows.find(k => k.expected === 'good');
  const response = (k, citingCases) => ({ caseId: k.caseId, order: k.order, limit: String(k.limit), citingCases });
  const overruling = {
    caseName: negative.overruledBy, citation: negative.overruledByCitation,
    status: 'overruled', pin: 'reversal',
  };
  const cited = { caseName: 'Later case', citation: '1 U.S. 1', status: 'cited', pin: 'mostRecent' };
  assert.equal(scoreGoodlaw(negative, response(negative, [overruling, cited])), 'accept');
  assert.equal(scoreGoodlaw(negative, response(negative, [cited])), 'reject');
  assert.equal(scoreGoodlaw(negative, response(negative, [{ ...overruling, pin: null }])), 'partial');
  assert.equal(scoreGoodlaw(negative, { ...response(negative, [overruling]), caseId: '1' }), 'reject');
  assert.equal(scoreGoodlaw(good, response(good, [cited])), 'accept');
  assert.equal(scoreGoodlaw(good, response(good, [overruling, cited])), 'reject');
  assert.equal(scoreGoodlaw(good, response(good, [])), 'reject');
});
