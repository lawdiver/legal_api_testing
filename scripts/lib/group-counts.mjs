import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gradableLocators } from './scoring.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = p => JSON.parse(readFileSync(resolve(ROOT, 'datasets', p), 'utf8'));
const norm = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Planned calls for a fresh full run, excluding retries. */
export function countGroupCalls(citeBatch = Number(process.env.API_TEST_CITE_BATCH || 5)) {
  const suites = [];
  const add = (suite, tests, calls = tests) => suites.push({ suite, tests, calls });

  const cites = read('citechecker/5300/answer-key.json').cases.length;
  add('citecheck-5350', cites, Math.ceil(cites / citeBatch));

  const names = read('case-name-retrieval/answer-key.json').rows;
  const goldenNames = read('case-name-retrieval/golden-answer-key.json').rows.map(q => ({
    id: q.id, query: q.query, expectLocator: q.labels?.[0]?.citation || null,
  }));
  const seen = new Set();
  for (const r of [...names, ...goldenNames]) {
    seen.add(`${norm(r.query)}|${norm(gradableLocators(r).join('|') || r.expectLocator || '')}`);
  }
  add('case-name-retrieval', seen.size);
  add('citation-retrieval-golden', read('citation-retrieval/golden-answer-key.json').rows.length);
  add('search-golden', read('search/golden-set/queries.json').queries.length);
  let clr = 0;
  for (const name of ['cites', 'case-names', 'queries']) {
    const f = read(`clr-bulk-repair/${name}.json`);
    clr += (f.rows || f).length;
  }
  add('clr-bulk-repair', clr);

  const authority = read('authority-retrieval/inputs.json').rows;
  for (const suite of new Set(authority.map(r => r.suite))) {
    add(suite, authority.filter(r => r.suite === suite).length);
  }
  add('goodlaw-check', read('goodlaw-check/inputs.json').rows.length);
  return {
    suites,
    tests: suites.reduce((n, s) => n + s.tests, 0),
    calls: suites.reduce((n, s) => n + s.calls, 0),
    citeBatch,
  };
}

export function formatGroupCalls(c = countGroupCalls()) {
  return [
    ...c.suites.map(s => `${s.suite}: ${s.tests} tests, ${s.calls} API calls`),
    `Total: ${c.tests} tests, ${c.calls} API calls (citation checks batched ${c.citeBatch} per call; retries excluded).`,
    `Reference count: ${c.tests} individual checks, counting each batched citation separately.`,
  ].join('\n');
}
