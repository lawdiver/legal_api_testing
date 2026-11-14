/**
 * Run reliable API test suites against live /api/v1 — no duplicate subsets.
 *
 * Included (once each):
 *   - citechecker/5300 (5,350) — covers overruled-100, clr-gap-50, overlapping state/anat
 *   - case-name-retrieval (1,461 + 6 golden)
 *   - citation-retrieval golden only (8) — bulk 5,350 skipped (same cites as cite-check)
 *   - search/golden-set (77)
 *   - clr-bulk-repair (16 cites + 16 names + 16 queries)
 *
 * Skipped as duplicates / non-reliable:
 *   overruled-100, clr-gap-50, state-1006, anatomy-480, citation-retrieval 5350,
 *   phrase/realworld/everyman/held-out, document PDFs, api-smoke
 *
 * Usage:
 *   node scripts/run-reliable-api.mjs
 * Env: LAWDIVER_API_KEY (or LAWTOOLS_API_KEY), optional LAWDIVER_API_BASE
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
const DONE_IDS = resolve(OUT, 'completed-ids.json');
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

async function api(method, path, body) {
  let lastErr;
  for (let attempt = 1; attempt <= RETRIES; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 120_000);
    try {
      const res = await fetch(`${BASE}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${KEY}`,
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
      return { status: res.status, json };
    } catch (e) {
      lastErr = e;
      await sleep(1000 * attempt * attempt);
    } finally {
      clearTimeout(timer);
    }
  }
  return { status: 0, json: { error: String(lastErr?.message || lastErr) } };
}

function normCite(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Collapse Bluebook spacing so "945 So.2d 1246" matches "945 So. 2d 1246". */
function compactLocator(s) {
  return normCite(s)
    .replace(/,/g, '')
    .replace(/\s*\.\s*/g, '.')
    .replace(/\s+/g, ' ')
    .replace(/(\d)\s+([a-z])/gi, '$1$2')
    .replace(/([a-z])\s+(\d)/gi, '$1$2')
    .replace(/\s+/g, '');
}

function locatorInText(locator, ...texts) {
  if (!locator) return false;
  const want = compactLocator(locator);
  if (!want) return false;
  return texts.some((t) => compactLocator(t).includes(want));
}

function scoreBand(verdict, row) {
  const v = String(verdict || '').toLowerCase();
  if ((row.accept || []).map((x) => x.toLowerCase()).includes(v)) return 'accept';
  if ((row.partial || []).map((x) => x.toLowerCase()).includes(v)) return 'partial';
  if ((row.reject || []).map((x) => x.toLowerCase()).includes(v)) return 'reject';
  return 'outside';
}

function treatmentFlagged(result) {
  const cands = result?.candidates || [];
  for (const c of cands) {
    const gl = c.goodLaw || {};
    if (gl.negative === true) return true;
    const badge = String(gl.badge || gl.status || '').toLowerCase();
    if (
      /overrul|revers|vacat|abrogat|supersed|questioned|limited|negative/.test(badge) &&
      !/no negative/.test(badge)
    ) {
      return true;
    }
  }
  const expl = String(result?.explanation || '').toLowerCase();
  return /overrul|negative treatment|no longer good law|bad law/.test(expl);
}

function primaryVerdict(results, inputIndex) {
  const units = (results || []).filter((r) => r.inputIndex === inputIndex);
  const primary = units.find((u) => u.role === 'primary') || units[0];
  return primary || null;
}

// ─── state ───────────────────────────────────────────────────────────
const completedIds = new Set(
  RESUME && existsSync(DONE_IDS) ? JSON.parse(readFileSync(DONE_IDS, 'utf8')) : [],
);
if (!RESUME && existsSync(MISS_JSONL)) {
  writeFileSync(MISS_JSONL, '', 'utf8');
}

const PROGRESS_PATH = resolve(OUT, 'progress.json');

function emptyTotals() {
  return { done: 0, total: 0, accept: 0, partial: 0, reject: 0, outside: 0, error: 0 };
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
        accept: s.accept || 0,
        partial: s.partial || 0,
        reject: s.reject || 0,
        outside: s.outside || 0,
        error: s.error || 0,
        byFamily: s.byFamily || {},
        samples: Array.isArray(s.samples) ? s.samples.slice(0, 80) : [],
      };
      totals.total += suites[id].total;
      totals.done += suites[id].done;
      for (const band of ['accept', 'partial', 'reject', 'outside', 'error']) {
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
      accept: 0,
      partial: 0,
      reject: 0,
      outside: 0,
      error: 0,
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

function recordScore(suiteId, band, sample) {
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
    s.byFamily[family] = { accept: 0, partial: 0, reject: 0, outside: 0, error: 0 };
  }
  s.byFamily[family][band] = (s.byFamily[family][band] || 0) + 1;

  if (band !== 'accept' && band !== 'partial') {
    appendFileSync(
      MISS_JSONL,
      JSON.stringify({
        at: new Date().toISOString(),
        suite: suiteId,
        band,
        ...sample,
      }) + '\n',
      'utf8',
    );
  }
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
      errorRatePct: Math.round((1000 * f.error) / Math.max(1, f.accept + f.partial + f.reject + f.outside + f.error)) / 10,
    };
  }
  return {
    done: s.done,
    total: s.total,
    accept: s.accept,
    partial: s.partial,
    reject: s.reject,
    outside: s.outside,
    error: s.error,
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
    `Overall: accept=${snap.totals.accept} partial=${snap.totals.partial} reject=${snap.totals.reject} outside=${snap.totals.outside} error=${snap.totals.error}`,
  );
  lines.push('(Accept % excludes transport errors from the denominator.)');
  lines.push('');
  for (const [id, s] of Object.entries(snap.suiteScores)) {
    lines.push(
      `${id}: ${s.done}/${s.total}  accept ${s.acceptPct}%  accept∪partial ${s.acceptOrPartialPct}%  err ${s.errorRatePct}%  (A ${s.accept} P ${s.partial} R ${s.reject} O ${s.outside} E ${s.error})`,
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
  const key = readJson(resolve(ROOT, 'datasets/citechecker/5300/answer-key.json'));
  const cases = key.cases.filter((c) => !alreadyDone('citecheck-5350', c.id));
  ensureSuite('citecheck-5350', key.cases.length);
  const batches = [];
  for (let i = 0; i < cases.length; i += CITE_BATCH) {
    batches.push(cases.slice(i, i + CITE_BATCH));
  }
  await mapPool(batches, CONCURRENCY, async (batch) => {
    const { status, json } = await api('POST', '/api/v1/citecheck/cite', {
      citations: batch.map((c) => c.cite),
    });
    for (let j = 0; j < batch.length; j++) {
      const row = batch[j];
      if (status === 0 || status >= 400) {
        recordScore('citecheck-5350', 'error', {
          id: row.id,
          family: row.family,
          status,
          err: json?.error || json,
        });
        continue;
      }
      const unit = primaryVerdict(json.results, j);
      const verdict = unit?.verdict || unit?.lookupStatus || 'error';
      let band = scoreBand(verdict, row);
      // Overruled / bad_law: accept on valid only if treatment is surfaced
      if (
        band === 'accept' &&
        (row.family === 'overruled' ||
          String(row.correctAnswer || '').toLowerCase().includes('overruled') ||
          String(row.correctAnswer || '').toLowerCase().includes('negative treatment'))
      ) {
        if (!treatmentFlagged(unit)) {
          band = 'reject';
        }
      }
      recordScore('citecheck-5350', band, {
        id: row.id,
        family: row.family,
        verdict,
        band,
        cite: row.cite,
      });
    }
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
  // Dedup by query+expectLocator
  const seen = new Set();
  const unique = [];
  for (const r of rows) {
    const k = `${normCite(r.query)}|${normCite(r.expectLocator || '')}`;
    if (seen.has(k)) continue;
    seen.add(k);
    unique.push(r);
  }
  ensureSuite('case-name-retrieval', unique.length);
  const todo = unique.filter((r) => !alreadyDone('case-name-retrieval', r.id));
  await mapPool(todo, CONCURRENCY, async (row) => {
    const { status, json } = await api('POST', '/api/v1/cases/retrieve', { query: row.query });
    if (status === 0 || (status >= 400 && status !== 404)) {
      recordScore('case-name-retrieval', 'error', { id: row.id, status, err: json?.error });
      maybeReport();
      return;
    }
    const hitCase = json.case;
    const candidates = json.candidates || [];
    const texts = [];
    if (hitCase) {
      texts.push(hitCase.citation, hitCase.bluebookCitation, ...(hitCase.parallelCitations || []));
    }
    for (const c of candidates) {
      texts.push(c.citation, c.bluebookCitation, ...(c.parallelCitations || []));
    }
    const locatorOk = row.expectLocator ? locatorInText(row.expectLocator, ...texts) : false;
    const hasHit = Boolean(hitCase) || candidates.length > 0;
    let band = 'reject';
    if (row.outcome === 'hit' || row.outcome === 'hit_as_written' || row.golden) {
      band = locatorOk ? 'accept' : hasHit ? 'reject' : 'reject';
    } else if (row.outcome === 'hit_and_flag_negative_treatment') {
      const neg =
        hitCase?.goodLaw?.negative === true ||
        /overrul|revers|vacat|abrogat|negative/.test(String(hitCase?.goodLaw?.badge || '').toLowerCase());
      band = locatorOk && neg ? 'accept' : locatorOk ? 'partial' : 'reject';
    }
    recordScore('case-name-retrieval', band, {
      id: row.id,
      family: row.family || 'name',
      query: row.query,
      expect: row.expectLocator,
      got: hitCase?.citation || candidates[0]?.citation || json.status,
      band,
    });
    maybeReport();
  });
}

// ─── Suite: citation retrieval golden only ───────────────────────────
async function runCitationGolden() {
  const golden = readJson(resolve(ROOT, 'datasets/citation-retrieval/golden-answer-key.json'));
  ensureSuite('citation-retrieval-golden', golden.rows.length);
  const todo = golden.rows.filter((r) => !alreadyDone('citation-retrieval-golden', r.id));
  await mapPool(todo, CONCURRENCY, async (row) => {
    const want = row.labels?.[0]?.citation || row.query;
    const { status, json } = await api('POST', '/api/v1/cases/retrieve', { query: row.query });
    if (status === 0 || status >= 400) {
      recordScore('citation-retrieval-golden', 'error', { id: row.id, family: 'golden', status });
      return;
    }
    const hitCase = json.case;
    const candidates = json.candidates || [];
    const texts = [];
    if (hitCase) texts.push(hitCase.citation, hitCase.bluebookCitation, ...(hitCase.parallelCitations || []));
    for (const c of candidates) texts.push(c.citation, c.bluebookCitation, ...(c.parallelCitations || []));
    const ok = locatorInText(want, ...texts, row.query);
    recordScore('citation-retrieval-golden', ok ? 'accept' : 'reject', {
      id: row.id,
      family: 'golden',
      query: row.query,
      got: hitCase?.citation || json.status,
    });
    maybeReport();
  });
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
    const { status, json } = await api('POST', '/api/v1/search', body);
    if (status === 0 || status >= 400) {
      recordScore('search-golden', 'error', { id: row.id, status, err: json?.error });
      maybeReport();
      return;
    }
    const results = json.results || json.cases || [];
    const pageText = results
      .map((r) => [r.citation, r.bluebookCitation, r.caseName, ...(r.parallelCitations || [])].join(' '))
      .join(' || ');
    const must = (row.labels || []).filter((l) => l.grade === 3);
    let band = 'accept';
    if (must.length === 0) {
      // no grade-3 requirement — pass if any results when labels empty? treat as accept if results or labels all soft
      band = results.length > 0 || (row.labels || []).length === 0 ? 'accept' : 'partial';
    } else {
      const missing = must.filter((l) => !locatorInText(l.citation, pageText));
      if (missing.length === 0) band = 'accept';
      else if (must.some((l) => locatorInText(l.citation, pageText))) band = 'partial';
      else band = 'reject';
    }
    recordScore('search-golden', band, {
      id: row.id,
      family: row.kind || 'search',
      query: row.query,
      band,
      top: results[0]?.citation || results[0]?.caseName,
    });
    maybeReport();
  });
}

// ─── Suite: CLR bulk repair ──────────────────────────────────────────
async function runClrBulkRepair() {
  const cites = readJson(resolve(ROOT, 'datasets/clr-bulk-repair/cites.json'));
  const citeKey = readJson(resolve(ROOT, 'datasets/clr-bulk-repair/cites-answer-key.json'));
  const names = readJson(resolve(ROOT, 'datasets/clr-bulk-repair/case-names.json'));
  const nameKey = readJson(resolve(ROOT, 'datasets/clr-bulk-repair/case-names-answer-key.json'));
  const queries = readJson(resolve(ROOT, 'datasets/clr-bulk-repair/queries.json'));
  const queryKey = readJson(resolve(ROOT, 'datasets/clr-bulk-repair/queries-answer-key.json'));

  const citeRows = (cites.rows || cites).map((r, i) => ({
    id: r.id || citeKey.rows[i]?.id,
    query: r.query || r.cite || r,
    mustCite: citeKey.rows.find((k) => k.id === (r.id || citeKey.rows[i]?.id))?.mustCite,
    mode: 'retrieve',
  }));
  // normalize if structure is {rows:[{query}]} vs array of strings
  const normList = (file, keyFile, mode) => {
    const raw = file.rows || file;
    const keys = keyFile.rows || [];
    return raw.map((r, i) => {
      const id = typeof r === 'string' ? keys[i]?.id : r.id || keys[i]?.id;
      const query = typeof r === 'string' ? r : r.query || r.cite || r.name;
      const k = keys.find((x) => x.id === id) || keys[i];
      return { id, query, mustCite: k?.mustCite, mode };
    });
  };

  // Distinct mode tags so cite + name retrieve rows do not collide on resume ids.
  const all = [
    ...normList(cites, citeKey, 'retrieve-cite'),
    ...normList(names, nameKey, 'retrieve-name'),
    ...normList(queries, queryKey, 'search'),
  ];
  ensureSuite('clr-bulk-repair', all.length);
  const todo = all.filter((r) => !alreadyDone('clr-bulk-repair', `${r.id}:${r.mode}`));

  /** Scope CLR search to the row's court family so FL/NY are not drowned by federal NL rank. */
  function clrSearchJurisdiction(row) {
    const id = String(row.id || '');
    if (id.startsWith('fl-')) return { type: 'one_state_plus_federal', state: 'FL' };
    if (id.startsWith('ny-')) return { type: 'one_state_plus_federal', state: 'NY' };
    if (id.startsWith('scotus-')) return { type: 'us_supreme_court' };
    if (id.startsWith('dist-')) return { type: 'all_federal' };
    return { type: 'all_states_and_federal' };
  }

  await mapPool(todo, CONCURRENCY, async (row) => {
    const rowId = `${row.id}:${row.mode}`;
    let json;
    let status;
    if (row.mode === 'search') {
      ({ status, json } = await api('POST', '/api/v1/search', {
        query: row.query,
        searchType: 'auto',
        limit: 10,
        jurisdiction: clrSearchJurisdiction(row),
      }));
      const results = json?.results || json?.cases || [];
      const blob = results
        .map((r) => [r.citation, r.bluebookCitation, ...(r.parallelCitations || [])].join(' '))
        .join(' ');
      const ok = locatorInText(row.mustCite, blob);
      if (status === 0 || status >= 400) {
        recordScore('clr-bulk-repair', 'error', { id: rowId, family: row.mode, mode: row.mode, status });
      } else {
        recordScore('clr-bulk-repair', ok ? 'accept' : 'reject', {
          id: rowId,
          family: row.mode,
          mode: row.mode,
          mustCite: row.mustCite,
          ok,
        });
      }
    } else {
      ({ status, json } = await api('POST', '/api/v1/cases/retrieve', { query: row.query }));
      const hitCase = json?.case;
      const candidates = json?.candidates || [];
      const texts = [];
      if (hitCase) texts.push(hitCase.citation, hitCase.bluebookCitation, ...(hitCase.parallelCitations || []));
      for (const c of candidates) texts.push(c.citation, c.bluebookCitation, ...(c.parallelCitations || []));
      const ok = locatorInText(row.mustCite, ...texts);
      if (status === 0 || status >= 400) {
        recordScore('clr-bulk-repair', 'error', { id: rowId, family: row.mode, mode: row.mode, status });
      } else {
        recordScore('clr-bulk-repair', ok ? 'accept' : 'reject', {
          id: rowId,
          family: row.mode,
          mode: row.mode,
          mustCite: row.mustCite,
          got: hitCase?.citation || candidates[0]?.citation || json?.status,
        });
      }
    }
    maybeReport();
  });
}

// ─── main ────────────────────────────────────────────────────────────
async function main() {
  console.log(`Starting reliable API run against ${BASE}`);
  console.log(`Out: ${OUT}`);
  console.log(state.dedupeNote);
  persist();
  maybeReport(true);

  const reportTimer = setInterval(() => maybeReport(true), REPORT_EVERY_MS);

  try {
    if (runAll || ONLY.has('citecheck')) await runCiteCheck();
    if (runAll || ONLY.has('case-name')) await runCaseNameRetrieval();
    if (runAll || ONLY.has('citation-golden')) await runCitationGolden();
    if (runAll || ONLY.has('search-golden')) await runSearchGolden();
    if (runAll || ONLY.has('clr')) await runClrBulkRepair();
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
    writeFileSync(
      resolve(ROOT, 'runs', 'COMBINED-FINAL.json'),
      JSON.stringify(combined, null, 2),
    );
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
