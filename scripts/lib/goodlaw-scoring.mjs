import { compactLocator } from './scoring.mjs';

const FATAL = /^(overruled|overruled_in_part|reversed|reversed_in_part|vacated|vacated_and_reversed|abrogated|abrogated_in_part|superseded)$/i;

export function isFatalTreatment(c) {
  return FATAL.test(String(c?.status ?? '').trim().replace(/[\s-]+/g, '_'));
}

function matchesOverruler(key, c) {
  const citations = [key.overruledByCitation].filter(Boolean).map(compactLocator);
  if (c.citation && citations.includes(compactLocator(c.citation))) return true;
  return Boolean(key.overruledByPattern && new RegExp(key.overruledByPattern, 'i').test(c.caseName || ''));
}

/** Grade the dedicated goodlaw-check response. */
export function scoreGoodlaw(key, json) {
  if (!json || !Array.isArray(json.citingCases)) return 'reject';
  if (String(json.caseId ?? '') !== String(key.caseId) &&
      String(json.requestedCaseId ?? '') !== String(key.caseId)) return 'reject';
  const rows = json.citingCases;
  if (!rows.length) return 'reject';
  if (rows.length > key.limit || json.order !== key.order || String(json.limit) !== String(key.limit)) return 'reject';

  const fatal = rows.filter(isFatalTreatment);
  const pinned = rows.filter(c => c.pin === 'reversal');

  if (key.expected === 'negative') {
    if (!fatal.length) return 'reject';
    if (key.overruledBy) {
      const match = fatal.find(c => matchesOverruler(key, c));
      if (!match) return 'partial';
      return match.pin === 'reversal' ? 'accept' : 'partial';
    }
    return fatal.some(c => c.pin === 'reversal') ? 'accept' : 'partial';
  }

  if (key.expected === 'good') {
    if (pinned.length) return 'reject';
    // A citing case may describe negative treatment without being the binding decision.
    if (fatal.length) return 'partial';
    return 'accept';
  }
  return 'ungraded';
}

export function goodlawSummary(json) {
  if (!Array.isArray(json?.citingCases)) return json?.status || json?.error || null;
  const notable = json.citingCases.filter(c => c.pin === 'reversal' || isFatalTreatment(c));
  if (!notable.length) return `No overruling or reversal among ${json.citingCases.length} citing cases`;
  return notable.map(c => `${c.caseName}, ${c.citation || 'no citation'}: ${c.status}${c.pin ? ` (${c.pin})` : ''}`).join('; ');
}
