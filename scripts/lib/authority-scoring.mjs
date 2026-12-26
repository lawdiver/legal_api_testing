import { locatorInText } from './scoring.mjs';

const norm = s => String(s ?? '')
  .normalize('NFKC')
  .toLowerCase()
  .replace(/[‐-―]/g, '-')
  .replace(/§/g, '')
  .replace(/\.(?!\d)/g, '')
  .replace(/\s+/g, '')
  .trim();

const same = (a, b) => a != null && b != null && String(a).toLowerCase() === String(b).toLowerCase();
const hasText = s => typeof s === 'string' && s.trim().length > 0;

export function authorityIdentity(key, json) {
  switch (key.type) {
    case 'statute': return json?.statute?.bluebook || json?.statute?.authorityKey || json?.status || null;
    case 'tax': return json?.bluebook || json?.cite || json?.key || json?.status || null;
    case 'mark': return json?.mark?.serial_number || json?.status || null;
    case 'manual': return json?.section ? `${json.manual || ''} ${json.section}`.trim() : json?.status || null;
    case 'brief': return json?.brief?.id || json?.status || null;
    case 'case': return json?.case?.citation || json?.case?.caseName || json?.status || null;
    default: return json?.status || null;
  }
}

/** Grade only the primary returned authority, never echoed queries or suggestions. */
export function scoreAuthority(key, json) {
  if (!json || typeof json !== 'object') return 'reject';
  let match = false;
  let text = true;

  switch (key.type) {
    case 'statute': {
      const s = json.statute;
      if (!s) return 'reject';
      match = same(s.authorityKey, key.authorityKey) ||
        (hasText(s.bluebook) && norm(s.bluebook) === norm(key.canonical));
      if (s.kind && key.kind && s.kind !== key.kind) match = false;
      text = hasText(s.body);
      break;
    }
    case 'tax': {
      if (key.kind === 'irs_guidance') {
        match = json.kind === 'irs_guidance' && json.type === 'plr' &&
          (same(json.key, key.authorityKey) || same(json.cite, key.citation));
      } else {
        match = json.kind === key.kind &&
          (same(String(json.section ?? '').replace(/^§\s*/, ''), key.section) ||
            (hasText(json.bluebook) && norm(json.bluebook) === norm(key.citation)));
      }
      text = hasText(json.text);
      break;
    }
    case 'mark':
      match = same(json.mark?.serial_number, key.serial);
      break;
    case 'manual':
      match = same(json.manual, key.manual) && same(json.section, key.section);
      text = hasText(json.body);
      break;
    case 'brief':
      match = same(json.brief?.id, key.briefId);
      text = hasText(json.brief?.body) || hasText(json.brief?.full_body) || hasText(json.brief?.argument_body);
      break;
    case 'case': {
      const c = json.case;
      match = !!c && [c.citation, c.bluebookCitation, ...(c.parallelCitations || [])]
        .some(t => locatorInText(key.citation, t));
      break;
    }
    default:
      throw new Error(`Unknown authority test type: ${key.type}`);
  }

  if (!match) return 'reject';
  if (json.status === 'ok' && text) return 'accept';
  if (['ok', 'partial', 'unavailable'].includes(json.status)) return 'partial';
  return 'reject';
}

/** Keep identifying response fields and a short text sample in saved results. */
export function slimAuthorityResponse(value, depth = 0) {
  if (typeof value === 'string') return value.length > 600 ? value.slice(0, 600) + '…' : value;
  if (Array.isArray(value)) return depth > 4 ? [] : value.slice(0, 10).map(v => slimAuthorityResponse(v, depth + 1));
  if (value && typeof value === 'object') {
    if (depth > 4) return null;
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (['citedBy', 'citingCases', 'history', 'proceduralHistory', 'briefs', 'ttabDecisions',
        'citedAuthorities', 'authoritiesCited', 'authoritiesCiting', 'textLinks', 'usage'].includes(k)) continue;
      out[k] = slimAuthorityResponse(v, depth + 1);
    }
    return out;
  }
  return value;
}
