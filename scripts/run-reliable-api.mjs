/**
 * Run reliable API test suites against live /api/v1 — no duplicate subsets.
 *
 * Included (once each):
 *   - citechecker/5300 (5,350) — covers overruled-100, clr-gap-50, overlapping state/anat
 *   - case-name-retrieval (1,461 + 6 golden)
 *   - citation-retrieval golden only (8) — bulk 5,350 skipped (same cites as cite-check)
 *   - search/golden-set (77)
 *   - clr-bulk-repair (16 cites + 16 names + 16 queries)
 *   - authority-retrieval: federal and state statutes, CFR, court rules (400),
 *     tax (50), trademark (50)
 *   - goodlaw-check (50)
 *
 * Skipped as duplicates / non-reliable:
 *   overruled-100, clr-gap-50, state-1006, anatomy-480, citation-retrieval 5350,
 *   phrase/realworld/everyman/held-out, document PDFs, api-smoke
 *
 * Usage:
 *   node scripts/run-reliable-api.mjs
 * Env: LAWDIVER_API_KEY (or LAWTOOLS_API_KEY), optional LAWDIVER_API_BASE
 * Tax: LAWDIVER_TAX_KEY or SELF_TEST_TAX_API_KEY
 * Trademark: LAWDIVER_TM_KEY or SELF_TEST_TRADEMARK_API_KEY
 * Count without requests: node scripts/count-reliable-api.mjs
 */
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  gradableLocators,
  isTimeout,
  primaryResult,
  scoreCite,
  scoreRetrieve,
  scoreSearch,
} from './lib/scoring.mjs';
import { authorityIdentity, scoreAuthority, slimAuthorityResponse } from './lib/authority-scoring.mjs';
import { countGroupCalls, formatGroupCalls } from './lib/group-counts.mjs';
import { goodlawSummary, scoreGoodlaw } from './lib/goodlaw-scoring.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const args = process.argv.slice(2);
function argVal(name, fallback) {
  const hit = args.find((a) => a.startsWith(`${name}=`));
  return hit ? hit.slice(name.length + 1) : fallback;
}
const ONLY = new Set(
  (argVal('--only', process.env.API_TEST_ONLY || 'all') || 'all')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);
const runAll = ONLY.has('all');
const OUT = resolve(ROOT, 'runs', argVal('--out', process.env.API_TEST_OUT || 'reliable-api'));
const BASE = (process.env.LAWDIVER_API_BASE || 'https://lawdiver.com').replace(/\/$/, '');
const KEY =
  process.env.LAWDIVER_API_KEY ||
  process.env.LAWTOOLS_API_KEY ||
  loadKeyFromCasediverEnv();

const CONCURRENCY = Number(process.env.API_TEST_CONCURRENCY || 4);
const CITE_BATCH = Number(process.env.API_TEST_CITE_BATCH || 5);
const REPORT_EVERY_MS = Number(process.env.API_TEST_REPORT_MS || 10 * 60 * 1000);
const RETRIES = 3;

if (!KEY) {
  console.error('Missing LAWDIVER_API_KEY');
  process.exit(1);
}

mkdirSync(OUT, { recursive: true });
const MISS_JSONL = resolve(OUT, 'misses.jsonl');
const RESULTS_JSONL = resolve(OUT, 'results.jsonl');
const DONE_IDS = resolve(OUT, 'completed-ids.json');
const BANDS = ['accept', 'partial', 'reject', 'outside', 'coverage', 'ungraded', 'error'];
const RESUME = args.includes('--resume') || process.env.API_TEST_RESUME === '1';

function loadKeyFromCasediverEnv() {
  try {
    const envPath = resolve(ROOT, '../casediver/.env');
    const text = readFileSync(envPath, 'utf8');
    const m = text.match(/^LAWDIVER_API_KEY=(.+)$/m);
    return m ? m[1].trim() : '';
  } catch {
    return '';
  }
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function specialtyKey(auth) {
  const names = auth === 'tax'
    ? ['LAWDIVER_TAX_KEY', 'LAWDIVER_TAX_API_KEY', 'SELF_TEST_TAX_API_KEY']
    : ['LAWDIVER_TM_KEY', 'LAWDIVER_TRADEMARK_API_KEY', 'SELF_TEST_TRADEMARK_API_KEY'];
  let text = '';
  try {
    text = readFileSync(resolve(ROOT, '../casediver/.env'), 'utf8');
  } catch {
    // Environment variables may still provide the key.
  }
  for (const name of names) {
    if (process.env[name]?.trim()) return process.env[name].trim();
    const m = text.match(new RegExp(`^${name}=(.+)$`, 'm'));
    if (m?.[1].trim()) return m[1].trim().replace(/^['"]|['"]$/g, '');
  }
  return '';
}

async function api(method, path, body, apiKey = KEY) {
  let lastErr;
  for (let attempt = 1; attempt <= RETRIES; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 120_000);
    const t0 = Date.now();
    try {
      const res = await fetch(`${BASE}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
      const text = await res.text();
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        json = { raw: text.slice(0, 500) };
      }
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`HTTP ${res.status}`);
        await sleep(1000 * attempt * attempt);
        continue;
      }
      return { status: res.status, json, ms: Date.now() - t0 };
    } catch (e) {
      lastErr = e;
      await sleep(1000 * attempt * attempt);
    } finally {
      clearTimeout(timer);
    }
  }
  return { status: 0, json: { error: String(lastErr?.message || lastErr) }, ms: null };
}

/**
 * Retrieve one case. A `lookup_timeout` is an answer that tells the caller to
 * retry, so it is retried once after the delay the API asks for. Both attempts
 * are reported.
 */
async function retrieve(query) {
  const first = await api('POST', '/api/v1/cases/retrieve', { query });
  if (!isTimeout(first.json)) return { ...first, firstTryTimeout: false };
  await sleep(Math.min(Number(first.json.retryAfterMs) || 2000, 15_000));
  const second = await api('POST', '/api/v1/cases/retrieve', { query });
  return { ...second, ms: first.ms, firstTryTimeout: true };
}

function pct(sorted, p) {
  if (sorted.length === 0) return null;
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}

function normCite(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

// ─── state ───────────────────────────────────────────────────────────
const completedIds = new Set(
  RESUME && existsSync(DONE_IDS) ? JSON.parse(readFileSync(DONE_IDS, 'utf8')) : [],
);
if (!RESUME) {
  writeFileSync(MISS_JSONL, '', 'utf8');
  writeFileSync(RESULTS_JSONL, '', 'utf8');
}

const PROGRESS_PATH = resolve(OUT, 'progress.json');

function emptyTotals() {
  return { done: 0, total: 0, ...emptyBands() };
}

function emptyBands() {
  return Object.fromEntries(BANDS.map((b) => [b, 0]));
}

/** Restore suite counters from a prior progress.json so --resume keeps scores. */
function loadResumedSuites() {
  if (!RESUME || !existsSync(PROGRESS_PATH)) {
    return { suites: {}, totals: emptyTotals(), startedAt: new Date().toISOString() };
  }
  try {
    const prior = JSON.parse(readFileSync(PROGRESS_PATH, 'utf8'));
    const suites = {};
    const totals = emptyTotals();
    for (const [id, s] of Object.entries(prior.suites || {})) {
      suites[id] = {
        id,
        total: s.total || 0,
        done: s.done || 0,
        ...Object.fromEntries(BANDS.map((b) => [b, s[b] || 0])),
        firstTryTimeouts: s.firstTryTimeouts || 0,
        timeoutsAfterRetry: s.timeoutsAfterRetry || 0,
        latencies: s.latencies || [],
        byFamily: s.byFamily || {},
        samples: Array.isArray(s.samples) ? s.samples.slice(0, 80) : [],
      };
      totals.total += suites[id].total;
      totals.done += suites[id].done;
      for (const band of BANDS) {
        totals[band] += suites[id][band];
      }
    }
    console.log(
      `Resuming ${completedIds.size} completed ids; restored ${Object.keys(suites).length} suite scoreboards`,
    );
    return {
      suites,
      totals,
      startedAt: prior.startedAt || new Date().toISOString(),
    };
  } catch (err) {
    console.warn('Could not restore progress.json; starting scoreboards fresh:', err?.message || err);
    return { suites: {}, totals: emptyTotals(), startedAt: new Date().toISOString() };
  }
}

const resumed = loadResumedSuites();

const state = {
  startedAt: resumed.startedAt,
  base: BASE,
  dedupeNote:
    'Skipped overruled-100, clr-gap-50, state-1006, anatomy-480, citation-retrieval-5350 (covered by 5300 / different grading of same cites).',
  suites: resumed.suites,
  totals: resumed.totals,
  lastReportAt: Date.now(),
  finished: false,
  resumedCompletedIds: completedIds.size,
};

function ensureSuite(id, total) {
  if (!state.suites[id]) {
    state.suites[id] = {
      id,
      total,
      done: 0,
      ...emptyBands(),
      firstTryTimeouts: 0,
      timeoutsAfterRetry: 0,
      latencies: [],
      byFamily: {},
      samples: [],
    };
    state.totals.total += total;
  } else if (state.suites[id].total !== total) {
    // Keep restored done/accept counts; only fix total if the suite definition changed.
    const delta = total - state.suites[id].total;
    state.suites[id].total = total;
    state.totals.total += delta;
  }
  return state.suites[id];
}

function qualityDenom(s) {
  return s.accept + s.partial + s.reject + s.outside;
}

function recordScore(suiteId, band, sample, meta = {}) {
  const s = state.suites[suiteId];
  // Unique-id scoring: never double-count a row across resume / retries.
  const idKey = `${suiteId}:${sample?.id ?? `${s.done + 1}`}`;
  if (completedIds.has(idKey)) {
    return;
  }
  completedIds.add(idKey);

  s.done += 1;
  s[band] = (s[band] || 0) + 1;
  state.totals.done += 1;
  state.totals[band] = (state.totals[band] || 0) + 1;
  const family = sample?.family || 'unknown';
  if (!s.byFamily[family]) {
    s.byFamily[family] = emptyBands();
  }
  s.byFamily[family][band] = (s.byFamily[family][band] || 0) + 1;

  if (meta.firstTryTimeout) s.firstTryTimeouts += 1;
  if (isTimeout(meta.response)) s.timeoutsAfterRetry += 1;
  if (Number.isFinite(meta.ms)) s.latencies.push(meta.ms);

  const line = { at: new Date().toISOString(), suite: suiteId, ...sample, band };
  if (band !== 'accept') appendFileSync(MISS_JSONL, JSON.stringify(line) + '\n', 'utf8');
  // The full response is kept so a later answer-key change can be rescored offline.
  appendFileSync(
    RESULTS_JSONL,
    JSON.stringify({ ...line, ms: meta.ms, firstTryTimeout: meta.firstTryTimeout, response: meta.response }) + '\n',
    'utf8',
  );
  if (sample && s.samples.length < 80 && (band === 'reject' || band === 'outside' || band === 'error')) {
    s.samples.push(sample);
  }
  if (s.done % 25 === 0 || band === 'error') {
    writeFileSync(DONE_IDS, JSON.stringify([...completedIds]), 'utf8');
  }
  persist();
}

function alreadyDone(suiteId, id) {
  return completedIds.has(`${suiteId}:${id}`);
}

function suiteScoreView(s) {
  const scored = qualityDenom(s);
  const denom = scored || 1;
  const familyRollup = {};
  for (const [fam, f] of Object.entries(s.byFamily || {})) {
    const fd = f.accept + f.partial + f.reject + f.outside || 1;
    familyRollup[fam] = {
      ...f,
      acceptPct: Math.round((1000 * f.accept) / fd) / 10,
      acceptOrPartialPct: Math.round((1000 * (f.accept + f.partial)) / fd) / 10,
      errorRatePct: Math.round((1000 * f.error) / Math.max(1, BANDS.reduce((n, b) => n + (f[b] || 0), 0))) / 10,
    };
  }
  const ms = [...(s.latencies || [])].sort((a, b) => a - b);
  return {
    done: s.done,
    total: s.total,
    ...Object.fromEntries(BANDS.map((b) => [b, s[b] || 0])),
    firstTryTimeouts: s.firstTryTimeouts || 0,
    timeoutsAfterRetry: s.timeoutsAfterRetry || 0,
    latencyMs: { median: pct(ms, 0.5), p95: pct(ms, 0.95), n: ms.length },
    qualityDenom: scored,
    // Transport errors excluded from accept % (quality denominator).
    acceptPct: Math.round((1000 * s.accept) / denom) / 10,
    acceptOrPartialPct: Math.round((1000 * (s.accept + s.partial)) / denom) / 10,
    errorRatePct:
      Math.round((1000 * s.error) / Math.max(1, s.done)) / 10,
    byFamily: familyRollup,
    samples: s.samples,
  };
}

function persist() {
  const snap = {
    ...state,
    updatedAt: new Date().toISOString(),
    elapsedSec: Math.round((Date.now() - Date.parse(state.startedAt)) / 1000),
    suiteScores: Object.fromEntries(Object.values(state.suites).map((s) => [s.id, suiteScoreView(s)])),
  };
  writeFileSync(resolve(OUT, 'progress.json'), JSON.stringify(snap, null, 2));
  writeFileSync(resolve(OUT, 'progress-latest.txt'), formatReport(snap));
  return snap;
}

function formatReport(snap) {
  const lines = [];
  lines.push(`Reliable API run — ${snap.updatedAt}`);
  lines.push(`Elapsed: ${snap.elapsedSec}s | Done ${snap.totals.done}/${snap.totals.total}`);
  lines.push(
    `Overall: accept=${snap.totals.accept} partial=${snap.totals.partial} reject=${snap.totals.reject} outside=${snap.totals.outside} error=${snap.totals.error} | coverage=${snap.totals.coverage} ungraded=${snap.totals.ungraded}`,
  );
  lines.push(
    '(Accept % excludes transport errors, sources tagged as not held, and rows with no gradable answer.)',
  );
  lines.push('');
  for (const [id, s] of Object.entries(snap.suiteScores)) {
    lines.push(
      `${id}: ${s.done}/${s.total}  accept ${s.acceptPct}%  accept∪partial ${s.acceptOrPartialPct}%  err ${s.errorRatePct}%  (A ${s.accept} P ${s.partial} R ${s.reject} O ${s.outside} E ${s.error} | not held ${s.coverage}, ungraded ${s.ungraded})`,
    );
    lines.push(
      `  latency median ${s.latencyMs.median} ms, p95 ${s.latencyMs.p95} ms; timeouts first try ${s.firstTryTimeouts}, after one retry ${s.timeoutsAfterRetry}`,
    );
    if (id === 'citecheck-5350' && s.byFamily) {
      const top = Object.entries(s.byFamily)
        .sort((a, b) => (b[1].reject + b[1].outside + b[1].error) - (a[1].reject + a[1].outside + a[1].error))
        .slice(0, 8);
      for (const [fam, f] of top) {
        if (f.reject + f.outside + f.error === 0) continue;
        lines.push(
          `  family ${fam}: A${f.accept} P${f.partial} R${f.reject} O${f.outside} E${f.error} (accept∪partial ${f.acceptOrPartialPct}%)`,
        );
      }
    }
  }
  lines.push('');
  lines.push(snap.dedupeNote);
  lines.push(`Misses JSONL: ${MISS_JSONL}`);
  return lines.join('\n');
}

function maybeReport(force = false) {
  if (!force && Date.now() - state.lastReportAt < REPORT_EVERY_MS) return;
  state.lastReportAt = Date.now();
  persist();
  const text = readFileSync(resolve(OUT, 'progress-latest.txt'), 'utf8');
  console.log('\n========== 10-MINUTE SCOREBOARD ==========\n' + text + '\n==========================================\n');
  writeFileSync(
    resolve(OUT, `scoreboard-${new Date().toISOString().replace(/[:.]/g, '-')}.txt`),
    text,
  );
}

async function mapPool(items, limit, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
}

// ─── Suite: cite check 5300 ──────────────────────────────────────────
async function runCiteCheck() {
  const SUITE = 'citecheck-5350';
  const key = readJson(resolve(ROOT, 'datasets/citechecker/5300/answer-key.json'));
  const cases = key.cases.filter((c) => !alreadyDone(SUITE, c.id));
  ensureSuite(SUITE, key.cases.length);
  const batches = [];
  for (let i = 0; i < cases.length; i += CITE_BATCH) batches.push(cases.slice(i, i + CITE_BATCH));
  await mapPool(batches, CONCURRENCY, async (batch) => {
    const { status, json, ms } = await api('POST', '/api/v1/citecheck/cite', {
      citations: batch.map((c) => c.cite),
    });
    batch.forEach((row, j) => {
      const base = { id: row.id, family: row.family, cite: row.cite };
      if (status === 0 || status >= 400) {
        recordScore(SUITE, 'error', { ...base, status, err: json?.error || json });
        return;
      }
      const unit = primaryResult(json.results, j);
      recordScore(
        SUITE,
        scoreCite(row, unit),
        { ...base, verdict: unit?.verdict || unit?.lookupStatus || 'error' },
        // One latency per request, not per row in the batch.
        { response: unit, ms: j === 0 ? ms : undefined },
      );
    });
    maybeReport();
  });
}

// ─── Suite: case-name retrieval ──────────────────────────────────────
async function runCaseNameRetrieval() {
  const key = readJson(resolve(ROOT, 'datasets/case-name-retrieval/answer-key.json'));
  const golden = readJson(resolve(ROOT, 'datasets/case-name-retrieval/golden-answer-key.json'));
  const rows = [
    ...key.rows,
    ...golden.rows.map((q) => ({
      id: q.id,
      query: q.query,
      outcome: 'hit',
      expectLocator: q.labels?.[0]?.citation || null,
      family: 'golden',
      golden: true,
    })),
  ];
  // Dedup by query + expected locators.
  const seen = new Set();
  const unique = rows.filter((r) => {
    const k = `${normCite(r.query)}|${normCite(gradableLocators(r).join('|') || r.expectLocator || '')}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  await runRetrieveRows('case-name-retrieval', unique.map((r) => ({ ...r, family: r.family || 'name' })));
}

/** Shared by the name, citation and CLR retrieval suites. */
async function runRetrieveRows(suite, rows, total = rows.length) {
  ensureSuite(suite, total);
  const todo = rows.filter((r) => !alreadyDone(suite, r.id));
  await mapPool(todo, CONCURRENCY, async (row) => {
    const r = await retrieve(row.query);
    const base = {
      id: row.id,
      family: row.family,
      query: row.query,
      expect: gradableLocators(row).join('; ') || row.expectLocator || row.mustCite || row.expectCaseId || null,
    };
    if (r.status === 0 || (r.status >= 400 && r.status !== 404)) {
      recordScore(suite, 'error', { ...base, status: r.status, err: r.json?.error });
    } else {
      recordScore(
        suite,
        scoreRetrieve(row, r.json),
        { ...base, got: r.json.case?.citation || r.json.candidates?.[0]?.citation || r.json.status },
        { response: r.json, ms: r.ms, firstTryTimeout: r.firstTryTimeout },
      );
    }
    maybeReport();
  });
}

// ─── Suite: citation retrieval golden only ───────────────────────────
async function runCitationGolden() {
  const golden = readJson(resolve(ROOT, 'datasets/citation-retrieval/golden-answer-key.json'));
  await runRetrieveRows(
    'citation-retrieval-golden',
    golden.rows.map((r) => ({
      id: r.id,
      query: r.query,
      family: 'golden',
      expectLocator: r.labels?.[0]?.citation || r.query,
    })),
  );
}

// ─── Suite: search golden ────────────────────────────────────────────
function scopeToJurisdiction(scope) {
  if (!scope || scope.kind === 'national') return { type: 'all_federal' };
  if (scope.kind === 'federal') return { type: 'all_federal' };
  if (scope.kind === 'state' && scope.state) {
    return { type: 'one_state_plus_federal', state: String(scope.state).toLowerCase() };
  }
  if ((scope.kind === 'state_only' || scope.kind === 'state') && Array.isArray(scope.states) && scope.states[0]) {
    return { type: 'one_state_plus_federal', state: String(scope.states[0]).toLowerCase() };
  }
  if (scope.circuit) return { type: 'federal_circuit', circuit: scope.circuit };
  return { type: 'all_federal' };
}

async function runSearchGolden() {
  const golden = readJson(resolve(ROOT, 'datasets/search/golden-set/queries.json'));
  ensureSuite('search-golden', golden.queries.length);
  const todo = golden.queries.filter((r) => !alreadyDone('search-golden', r.id));
  await mapPool(todo, CONCURRENCY, async (row) => {
    const body = {
      query: row.query,
      searchType: 'auto',
      limit: 10,
      jurisdiction: scopeToJurisdiction(row.scope),
    };
    const { status, json, ms } = await api('POST', '/api/v1/search', body);
    if (status === 0 || status >= 400) {
      recordScore('search-golden', 'error', { id: row.id, status, err: json?.error });
      maybeReport();
      return;
    }
    const results = json.results || json.cases || [];
    recordScore(
      'search-golden',
      scoreSearch(row, results),
      {
        id: row.id,
        family: row.kind || 'search',
        query: row.query,
        top: results[0]?.citation || results[0]?.caseName,
      },
      { response: slimSearch(results), ms },
    );
    maybeReport();
  });
}

function slimSearch(results) {
  return results.map((r) => ({
    caseId: r.caseId,
    caseName: r.caseName,
    citation: r.citation,
    bluebookCitation: r.bluebookCitation,
    parallelCitations: r.parallelCitations,
  }));
}

// ─── Suite: CLR bulk repair ──────────────────────────────────────────
async function runClrBulkRepair() {
  const cites = readJson(resolve(ROOT, 'datasets/clr-bulk-repair/cites.json'));
  const citeKey = readJson(resolve(ROOT, 'datasets/clr-bulk-repair/cites-answer-key.json'));
  const names = readJson(resolve(ROOT, 'datasets/clr-bulk-repair/case-names.json'));
  const nameKey = readJson(resolve(ROOT, 'datasets/clr-bulk-repair/case-names-answer-key.json'));
  const queries = readJson(resolve(ROOT, 'datasets/clr-bulk-repair/queries.json'));
  const queryKey = readJson(resolve(ROOT, 'datasets/clr-bulk-repair/queries-answer-key.json'));

  // normalize if structure is {rows:[{query}]} vs array of strings
  const normList = (file, keyFile, mode) => {
    const raw = file.rows || file;
    const keys = keyFile.rows || [];
    return raw.map((r, i) => {
      const id = typeof r === 'string' ? keys[i]?.id : r.id || keys[i]?.id;
      const query = typeof r === 'string' ? r : r.query || r.cite || r.name;
      const k = keys.find((x) => x.id === id) || keys[i];
      return { ...k, id: `${id}:${mode}`, query, mustCite: k?.mustCite, family: mode, mode };
    });
  };

  // Distinct mode tags so cite + name retrieve rows do not collide on resume ids.
  const all = [
    ...normList(cites, citeKey, 'retrieve-cite'),
    ...normList(names, nameKey, 'retrieve-name'),
    ...normList(queries, queryKey, 'search'),
  ];
  ensureSuite('clr-bulk-repair', all.length);
  const todo = all.filter((r) => r.mode === 'search' && !alreadyDone('clr-bulk-repair', r.id));

  /** Scope CLR search to the row's court family so FL/NY are not drowned by federal NL rank. */
  function clrSearchJurisdiction(row) {
    const id = String(row.id || '');
    if (id.startsWith('fl-')) return { type: 'one_state_plus_federal', state: 'FL' };
    if (id.startsWith('ny-')) return { type: 'one_state_plus_federal', state: 'NY' };
    if (id.startsWith('scotus-')) return { type: 'us_supreme_court' };
    if (id.startsWith('dist-')) return { type: 'all_federal' };
    return { type: 'all_states_and_federal' };
  }

  await runRetrieveRows('clr-bulk-repair', all.filter((r) => r.mode !== 'search'), all.length);
  await mapPool(todo, CONCURRENCY, async (row) => {
    const { status, json, ms } = await api('POST', '/api/v1/search', {
      query: row.query,
      searchType: 'auto',
      limit: 10,
      jurisdiction: clrSearchJurisdiction(row),
    });
    const base = { id: row.id, family: row.mode, query: row.query, expect: row.mustCite };
    if (status === 0 || status >= 400) {
      recordScore('clr-bulk-repair', 'error', { ...base, status });
    } else {
      const results = json?.results || json?.cases || [];
      const labels = [{ grade: 3, citation: row.mustCite }];
      recordScore('clr-bulk-repair', scoreSearch({ labels }, results), base, { response: slimSearch(results), ms });
    }
    maybeReport();
  });
}

// ─── Suite: statutes, regulations, court rules, tax and trademark ───
const AUTHORITY_SUITES = [
  ['federal-statute-retrieval', 'federal-statutes', 'authorities'],
  ['state-statute-retrieval', 'state-statutes', 'authorities'],
  ['cfr-retrieval', 'cfr', 'authorities'],
  ['court-rule-retrieval', 'court-rules', 'authorities'],
  ['tax-retrieval', 'tax', 'tax'],
  ['trademark-retrieval', 'trademark', 'trademark'],
];

function selectedAuthoritySuites() {
  return AUTHORITY_SUITES.filter(([suite, option, group]) =>
    runAll || ONLY.has('authority-retrieval') || ONLY.has(suite) || ONLY.has(option) || ONLY.has(group));
}

async function runAuthorityRetrieval() {
  const selected = selectedAuthoritySuites();
  if (!selected.length) return;
  const inputs = readJson(resolve(ROOT, 'datasets/authority-retrieval/inputs.json')).rows;
  const keys = new Map(readJson(resolve(ROOT, 'datasets/authority-retrieval/answer-key.json')).rows.map(k => [k.id, k]));
  const authKeys = { main: KEY };

  for (const [suite] of selected) {
    const rows = inputs.filter(r => r.suite === suite);
    ensureSuite(suite, rows.length);
    const todo = rows.filter(r => !alreadyDone(suite, r.id));
    // Leave one slot below the API's four concurrent requests per key.
    await mapPool(todo, Math.max(1, Math.min(CONCURRENCY, 3)), async row => {
      const key = keys.get(row.id);
      if (!key) throw new Error(`Missing authority answer key for ${row.id}`);
      if (!(row.auth in authKeys)) authKeys[row.auth] = specialtyKey(row.auth);
      const base = {
        id: row.id,
        family: key.family,
        jurisdiction: key.jurisdiction,
        variant: key.variant,
        path: row.path,
        query: row.body[key.field],
        expect: key.citation || key.canonical,
      };
      if (!authKeys[row.auth]) {
        recordScore(suite, 'error', { ...base, status: 0, err: `Missing ${row.auth} API key` });
        return;
      }
      let r = await api('POST', row.path, row.body, authKeys[row.auth]);
      if (r.status === 0 && r.json?.error === 'HTTP 429') {
        await sleep(15_000);
        r = await api('POST', row.path, row.body, authKeys[row.auth]);
      }
      if (r.status === 0 || (r.status >= 400 && r.status !== 404)) {
        recordScore(suite, 'error', { ...base, status: r.status, err: r.json?.error || r.json });
      } else {
        recordScore(
          suite,
          scoreAuthority(key, r.json),
          { ...base, got: authorityIdentity(key, r.json) },
          { response: slimAuthorityResponse(r.json), ms: r.ms },
        );
      }
      maybeReport();
    });
  }
}

// ─── Suite: good-law check ───────────────────────────────────────────
async function runGoodlawCheck() {
  const SUITE = 'goodlaw-check';
  const inputs = readJson(resolve(ROOT, 'datasets/goodlaw-check/inputs.json')).rows;
  const keys = new Map(readJson(resolve(ROOT, 'datasets/goodlaw-check/answer-key.json')).rows.map(k => [k.id, k]));
  ensureSuite(SUITE, inputs.length);
  const todo = inputs.filter(r => !alreadyDone(SUITE, r.id));
  await mapPool(todo, Math.max(1, Math.min(CONCURRENCY, 2)), async row => {
    const key = keys.get(row.id);
    if (!key) throw new Error(`Missing good-law answer key for ${row.id}`);
    const base = {
      id: row.id,
      family: key.family,
      path: row.path,
      query: `${key.caseName}, ${key.citation}`,
      expect: key.expected === 'negative'
        ? `Negative treatment${key.overruledBy ? ` by ${key.overruledBy}` : ''}`
        : 'No overruling or reversal',
    };
    let r = await api(row.method, row.path);
    if (r.status === 0 && r.json?.error === 'HTTP 429') {
      await sleep(15_000);
      r = await api(row.method, row.path);
    }
    if (r.status === 0 || (r.status >= 400 && r.status !== 404)) {
      recordScore(SUITE, 'error', { ...base, status: r.status, err: r.json?.error || r.json });
    } else {
      recordScore(SUITE, scoreGoodlaw(key, r.json), { ...base, got: goodlawSummary(r.json) },
        { response: r.json, ms: r.ms });
    }
    maybeReport();
  });
}

// ─── main ────────────────────────────────────────────────────────────
async function main() {
  console.log(`Starting reliable API run against ${BASE}`);
  console.log(`Out: ${OUT}`);
  console.log(state.dedupeNote);
  console.log(formatGroupCalls());
  persist();
  maybeReport(true);

  const reportTimer = setInterval(() => maybeReport(true), REPORT_EVERY_MS);

  try {
    if (runAll || ONLY.has('citecheck')) await runCiteCheck();
    if (runAll || ONLY.has('case-name')) await runCaseNameRetrieval();
    if (runAll || ONLY.has('citation-golden')) await runCitationGolden();
    if (runAll || ONLY.has('search-golden')) await runSearchGolden();
    if (runAll || ONLY.has('clr')) await runClrBulkRepair();
    await runAuthorityRetrieval();
    if (runAll || ONLY.has('goodlaw-check') || ONLY.has('goodlaw') || ONLY.has('good-law')) await runGoodlawCheck();
  } finally {
    clearInterval(reportTimer);
    state.finished = true;
    const snap = persist();
    writeFileSync(DONE_IDS, JSON.stringify([...completedIds]), 'utf8');
    writeFileSync(resolve(OUT, 'final.json'), JSON.stringify(snap, null, 2));
    const combined = {
      packagedAt: new Date().toISOString(),
      base: BASE,
      out: OUT,
      dedupeNote: state.dedupeNote,
      totals: state.totals,
      suiteScores: snap.suiteScores,
      missesJsonl: MISS_JSONL,
    };
    writeFileSync(resolve(OUT, 'COMBINED-FINAL.json'), JSON.stringify(combined, null, 2));
    if (runAll) {
      writeFileSync(
        resolve(ROOT, 'runs', 'COMBINED-FINAL.json'),
        JSON.stringify(combined, null, 2),
      );
    }
    maybeReport(true);
    console.log('FINISHED');
    console.log(readFileSync(resolve(OUT, 'progress-latest.txt'), 'utf8'));
  }
}

main().catch((e) => {
  console.error(e);
  state.finished = true;
  persist();
  process.exit(1);
});
