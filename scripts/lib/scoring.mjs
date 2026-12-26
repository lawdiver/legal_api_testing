/**
 * Pure scoring helpers for run-reliable-api.mjs. No network, no file access,
 * so saved responses can be rescored after an answer-key change.
 *
 * Bands: accept | partial | reject | outside are quality bands.
 *        coverage  an honest "not covered" for a source tagged as not held.
 *        ungraded  the row has no gradable answer (no label, vendor-only locator).
 *        error     transport failure.
 */

/**
 * Lowercase, drop spacing and periods ("2014 S.D. 76" is "2014 SD 76"), drop
 * leading zeros, unify every dash. Commas and semicolons stay as separators.
 */
export function compactLocator(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[,;|]/g, '|')
    .replace(/(^|[\s-])0+(?=\d)/g, '$1')
    .replace(/-/g, '')
    .replace(/[\s.]+/g, '');
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * True when one of the texts carries the locator. Digits are bounded on both
 * sides: "1 F.3d 100" is not inside "1 F.3d 1000" or "11 F.3d 100".
 */
export function locatorInText(locator, ...texts) {
  const want = compactLocator(locator);
  if (!want) return false;
  const re = new RegExp(`(?<!\\d)${escapeRe(want)}(?!\\d)`);
  return texts.flat().some((t) => t && re.test(compactLocator(t)));
}

export function anyLocatorInText(locators, ...texts) {
  return locators.some((l) => locatorInText(l, ...texts));
}

const VENDOR = /\b(?:WL|LEXIS)\b|\bU\.?S\.?\s*Dist\.?\s*LEXIS\b/i;
export const isVendorLocator = (s) => VENDOR.test(String(s ?? ''));

/**
 * Every locator that proves the expected case. A key may list several
 * (`expectLocators`); a combined string ("1 A.2d 2, 3 Pa. 4") is split.
 */
export function expectedLocators(row) {
  const raw = [...(row.expectLocators ?? []), row.expectLocator, row.mustCite].flat().filter(Boolean);
  const parts = raw.flatMap((s) => String(s).split(/\s*;\s*|,\s+(?=\d+\s+[A-Z])/)).map((s) => s.trim());
  // "59 Cal. 4th 348, at 350", "171 S.W.3d 845, Tex. 2005", "991 A.2d 1120 [Del. 2010]":
  // the locator ends at its first page.
  const cut = parts.map((p) => p.replace(/\s*\[[^\]]*\]\s*$/, '').replace(/,\s*(?:at\s+\d+|[A-Z][A-Za-z. ]*\d{4})$/, ''));
  // "22 U.S." and "2026 IL App" name no page, so they identify no case.
  return [...new Set(cut.filter((p) => /\d.*[A-Za-z].*\d/.test(p) && !/^\d+\s+\D+$/.test(p)))];
}

/** Locators the API can return. It strips Westlaw and Lexis cites from its output. */
export function gradableLocators(row) {
  return expectedLocators(row).filter((l) => !isVendorLocator(l));
}

export function caseTexts(json) {
  const cases = [json?.case, ...(json?.candidates ?? []), ...(json?.alternatives ?? [])].filter(Boolean);
  return cases.flatMap((c) => [c.citation, c.bluebookCitation, ...(c.parallelCitations ?? [])]);
}

export function caseIds(json) {
  return [json?.case, ...(json?.candidates ?? []), ...(json?.alternatives ?? [])]
    .filter(Boolean)
    .map((c) => String(c.caseId ?? c.id ?? ''));
}

function negativeTreatment(c) {
  return (
    c?.goodLaw?.negative === true ||
    /overrul|revers|vacat|abrogat/.test(String(c?.goodLaw?.badge ?? '').toLowerCase())
  );
}

/** Case retrieval by name or citation. */
export function scoreRetrieve(row, json) {
  const wanted = gradableLocators(row);
  const wantId = row.expectCaseId ? String(row.expectCaseId) : null;
  if (wanted.length === 0 && !wantId) return 'ungraded';
  const found = anyLocatorInText(wanted, caseTexts(json)) || (wantId && caseIds(json).includes(wantId));
  if (!found) return row.coverage === 'not_held' && json?.status === 'not_found' ? 'coverage' : 'reject';
  if (row.outcome === 'hit_and_flag_negative_treatment' && !negativeTreatment(json?.case)) return 'partial';
  if (row.expectNoNegativeTreatment === true) {
    const matching = [json?.case, ...(json?.candidates ?? [])].filter(Boolean).filter(c =>
      (wantId && String(c.caseId ?? c.id ?? '') === wantId) ||
      anyLocatorInText(wanted, [c.citation, c.bluebookCitation, ...(c.parallelCitations ?? [])]));
    if (matching.some(negativeTreatment)) return 'reject';
  }
  return 'accept';
}

export function scoreBand(verdict, row) {
  const v = String(verdict ?? '').toLowerCase();
  const has = (list) => (list ?? []).some((x) => x.toLowerCase() === v);
  if (has(row.accept)) return 'accept';
  if (row.coverage === 'not_held' && (v === 'not_covered' || v === 'not_in_corpus')) return 'coverage';
  if (has(row.partial)) return 'partial';
  if (has(row.reject)) return 'reject';
  return 'outside';
}

export function treatmentFlagged(result) {
  for (const c of result?.candidates ?? []) {
    const gl = c.goodLaw ?? {};
    if (gl.negative === true) return true;
    const badge = String(gl.badge || gl.status || '').toLowerCase();
    if (/overrul|revers|vacat|abrogat|supersed|questioned|limited|negative/.test(badge) && !/no negative/.test(badge)) {
      return true;
    }
  }
  const text = String(result?.explanation ?? '').toLowerCase();
  return /overrul|(?<!no )negative treatment|no longer good law|bad law/.test(text);
}

export function primaryResult(results, inputIndex) {
  const units = (results ?? []).filter((r) => r.inputIndex === inputIndex);
  return units.find((u) => u.role === 'primary') ?? units[0] ?? null;
}

export function scoreCite(row, unit) {
  const band = scoreBand(unit?.verdict || unit?.lookupStatus || 'error', row);
  if (row.expectNoNegativeTreatment === true) {
    const checked = (unit?.candidates ?? []).slice(0, 1);
    if (checked.some(c => negativeTreatment(c) || /overrul|revers|vacat|abrogat|supersed/i.test(String(c.goodLaw?.status ?? '')))) return 'reject';
    return band;
  }
  const wantsTreatment =
    row.family === 'overruled' || /overruled|negative treatment/i.test(String(row.correctAnswer ?? ''));
  return band === 'accept' && wantsTreatment && !treatmentFlagged(unit) ? 'reject' : band;
}

/** First page of search results against grade-3 labels. */
export function scoreSearch(row, results) {
  const must = (row.labels ?? []).filter((l) => l.grade === 3);
  if (results.length === 0) return 'reject';
  if (must.length === 0) return 'ungraded';
  const texts = results.flatMap((r) => [r.citation, r.bluebookCitation, ...(r.parallelCitations ?? [])]);
  const hits = must.filter((l) => locatorInText(l.citation, texts)).length;
  return hits === must.length ? 'accept' : hits > 0 ? 'partial' : 'reject';
}

export const isTimeout = (json) => json?.status === 'lookup_timeout';
