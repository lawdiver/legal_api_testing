import assert from 'node:assert/strict';
import test from 'node:test';
import {
  expectedLocators,
  locatorInText,
  scoreBand,
  scoreCite,
  scoreRetrieve,
  scoreSearch,
  treatmentFlagged,
} from './scoring.mjs';

test('locators ignore spacing and dashes but never match a longer number', () => {
  assert.ok(locatorInText('945 So.2d 1246', '945 So. 2d 1246'));
  assert.ok(locatorInText('2019-Ohio-12', '2019\u2013Ohio\u201312'));
  assert.ok(locatorInText('410 U.S. 113', '410 U.S. 113, 93 S. Ct. 705 (1973)'));
  assert.ok(!locatorInText('1 F.3d 100', '1 F.3d 1000'));
  assert.ok(!locatorInText('1 F.3d 100', '11 F.3d 100'));
});

test('combined locators split into alternatives', () => {
  assert.deepEqual(expectedLocators({ expectLocator: '466 Mass. 523, 997 N.E.2d 1188' }), [
    '466 Mass. 523',
    '997 N.E.2d 1188',
  ]);
});

test('a wrong case fails even when the query was the citation', () => {
  const row = { query: '410 U.S. 113', expectLocator: '410 U.S. 113' };
  assert.equal(scoreRetrieve(row, { status: 'ok', case: { citation: '1 U.S. 1' } }), 'reject');
  assert.equal(scoreRetrieve(row, { status: 'ok', case: { citation: '410 U.S. 113' } }), 'accept');
});

test('a vendor-only locator is ungraded, not failed', () => {
  assert.equal(scoreRetrieve({ expectLocator: '2020 WL 123' }, { case: { citation: '1 U.S. 1' } }), 'ungraded');
});

test('coverage applies only to tagged rows and only to an honest answer', () => {
  const row = { accept: ['valid'], partial: ['not_in_corpus'], coverage: 'not_held' };
  assert.equal(scoreBand('not_covered', row), 'coverage');
  assert.equal(scoreBand('page_mismatch', row), 'outside');
  assert.equal(scoreBand('not_covered', { accept: ['valid'] }), 'outside');
});

test('search: empty fails, unlabeled is ungraded', () => {
  assert.equal(scoreSearch({ labels: [] }, []), 'reject');
  assert.equal(scoreSearch({ labels: [] }, [{ citation: '1 U.S. 1' }]), 'ungraded');
  assert.equal(scoreSearch({ labels: [{ citation: '373 U.S. 83', grade: 3 }] }, [{ citation: '373 U.S. 83' }]), 'accept');
});

test('"no negative treatment" is not a treatment flag', () => {
  assert.equal(treatmentFlagged({ explanation: 'No negative treatment found.' }), false);
  assert.equal(scoreCite({ family: 'overruled', accept: ['valid'] }, { verdict: 'valid', candidates: [] }), 'reject');
});

test('a malformed key still names its case, and a key with no page is not graded', () => {
  const hit = (expectLocator, citation) => scoreRetrieve({ expectLocator }, { status: 'found', case: { citation } });
  assert.equal(hit('2014 S.D. 76', '2014 SD 76'), 'accept');
  assert.equal(hit('2026 MP 05', '2026 MP 5'), 'accept');
  assert.equal(hit('2006 NMCA 084', '2006-NMCA-084'), 'accept');
  assert.equal(hit('913 F2d 108', '913 F.2d 108'), 'accept');
  assert.equal(hit('59 Cal. 4th 348, at 350', '59 Cal. 4th 348'), 'accept');
  assert.equal(hit('171 S.W.3d 845, Tex. 2005', '171 S.W.3d 845'), 'accept');
  assert.equal(hit('991 A.2d 1120 [Del. 2010]', '991 A.2d 1120'), 'accept');
  assert.equal(hit('991 A.2d 1120', '991 A.2d 112'), 'reject');
  assert.equal(hit('22 U.S.', '22 U.S. 1'), 'ungraded');
});
