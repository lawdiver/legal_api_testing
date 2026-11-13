/**
 * Consolidate miss/error samples from prior reliable runs into one folder.
 * Full miss lists come from a subsequent run that writes misses.jsonl.
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const OUT = resolve(ROOT, 'runs', 'miss-dump');
mkdirSync(OUT, { recursive: true });

function load(path) {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8'));
}

const main = load(resolve(ROOT, 'runs/reliable-api/progress.json'));
const rerun = load(resolve(ROOT, 'runs/reliable-api-rerun-retrieve/progress.json'));

const exportDoc = {
  exportedAt: new Date().toISOString(),
  note:
    'Samples capped at ~40–80 per suite in older runs. Re-run with run-reliable-api.mjs to get complete misses.jsonl.',
  sources: {
    main: 'runs/reliable-api/progress.json',
    retrieveRerun: 'runs/reliable-api-rerun-retrieve/progress.json',
  },
  suites: {},
};

function take(suiteScores, suiteId, label) {
  const s = suiteScores?.[suiteId];
  if (!s) return;
  exportDoc.suites[`${label}:${suiteId}`] = {
    done: s.done,
    total: s.total,
    accept: s.accept,
    partial: s.partial,
    reject: s.reject,
    outside: s.outside,
    error: s.error,
    samples: s.samples || [],
  };
}

if (main?.suiteScores) {
  take(main.suiteScores, 'citecheck-5350', 'main');
  take(main.suiteScores, 'search-golden', 'main');
  take(main.suiteScores, 'citation-retrieval-golden', 'main');
  take(main.suiteScores, 'case-name-retrieval', 'main');
  take(main.suiteScores, 'clr-bulk-repair', 'main');
}
if (rerun?.suiteScores) {
  take(rerun.suiteScores, 'case-name-retrieval', 'rerun');
  take(rerun.suiteScores, 'clr-bulk-repair', 'rerun');
}

writeFileSync(resolve(OUT, 'prior-run-samples.json'), JSON.stringify(exportDoc, null, 2));

const flat = [];
for (const [key, suite] of Object.entries(exportDoc.suites)) {
  for (const sample of suite.samples || []) {
    flat.push({ sourceSuite: key, ...sample });
  }
}
writeFileSync(resolve(OUT, 'prior-run-samples.jsonl'), flat.map((r) => JSON.stringify(r)).join('\n') + '\n');

console.log(`Wrote ${OUT}`);
console.log(`Suites: ${Object.keys(exportDoc.suites).join(', ')}`);
console.log(`Flat samples: ${flat.length}`);
