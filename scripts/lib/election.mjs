// Joins the Hindi election workbook names to the transliterated village/GP
// names in the Census layer. The consonant skeleton is the strongest signal:
// Hindi spelling and English transliteration differ mostly in vowels.
import { PHONETIC_RULES, levenshtein } from './match.mjs';

const VOWELS = new Map([
  ['\u0905', 'a'],
  ['\u0906', 'aa'],
  ['\u0907', 'i'],
  ['\u0908', 'i'],
  ['\u0909', 'u'],
  ['\u090A', 'u'],
  ['\u090B', 'ri'],
  ['\u090C', 'li'],
  ['\u090D', 'e'],
  ['\u090E', 'e'],
  ['\u090F', 'e'],
  ['\u0910', 'ai'],
  ['\u0911', 'o'],
  ['\u0912', 'o'],
  ['\u0913', 'o'],
  ['\u0914', 'au'],
]);

const CONSONANTS = new Map([
  ['\u0915', 'k'],
  ['\u0916', 'kh'],
  ['\u0917', 'g'],
  ['\u0918', 'gh'],
  ['\u0919', 'n'],
  ['\u091A', 'c'],
  ['\u091B', 'ch'],
  ['\u091C', 'j'],
  ['\u091D', 'jh'],
  ['\u091E', 'n'],
  ['\u091F', 't'],
  ['\u0920', 'th'],
  ['\u0921', 'd'],
  ['\u0922', 'dh'],
  ['\u0923', 'n'],
  ['\u0924', 't'],
  ['\u0925', 'th'],
  ['\u0926', 'd'],
  ['\u0927', 'dh'],
  ['\u0928', 'n'],
  ['\u092A', 'p'],
  ['\u092B', 'ph'],
  ['\u092C', 'b'],
  ['\u092D', 'bh'],
  ['\u092E', 'm'],
  ['\u092F', 'y'],
  ['\u0930', 'r'],
  ['\u0932', 'l'],
  ['\u0933', 'l'],
  ['\u0935', 'v'],
  ['\u0936', 'sh'],
  ['\u0937', 'sh'],
  ['\u0938', 's'],
  ['\u0939', 'h'],
  ['\u0958', 'k'],
  ['\u0959', 'kh'],
  ['\u095A', 'g'],
  ['\u095B', 'j'],
  ['\u095C', 'r'],
  ['\u095D', 'rh'],
  ['\u095E', 'f'],
  ['\u095F', 'y'],
  ['\u0921\u093C', 'r'],
  ['\u0922\u093C', 'rh'],
  ['\u0915\u093C', 'k'],
  ['\u0916\u093C', 'kh'],
  ['\u0917\u093C', 'g'],
  ['\u091C\u093C', 'j'],
  ['\u092B\u093C', 'f'],
  ['\u092F\u093C', 'y'],
]);

const MATRAS = new Map([
  ['\u093E', 'aa'],
  ['\u093F', 'i'],
  ['\u0940', 'i'],
  ['\u0941', 'u'],
  ['\u0942', 'u'],
  ['\u0943', 'ri'],
  ['\u0944', 'ri'],
  ['\u0945', 'e'],
  ['\u0946', 'e'],
  ['\u0947', 'e'],
  ['\u0948', 'ai'],
  ['\u0949', 'o'],
  ['\u094A', 'o'],
  ['\u094B', 'o'],
  ['\u094C', 'au'],
]);

const MARKS = new Map([
  ['\u0901', 'n'],
  ['\u0902', 'n'],
  ['\u0903', 'h'],
  ['\u093D', ''],
  ['\u0950', 'om'],
]);

const VIRAMA = '\u094D';
const NUKTA = '\u093C';
const DEVANAGARI = /[\u0900-\u097F]/;

// The workbook uses a few names that the Census layer spells differently
// enough that the consonant skeleton cannot recover them. Keep these explicit
// so a district mismatch cannot cascade into every block in it.
export const DISTRICT_ALIASES = new Map([
  ['लखीमपुर खीरी', 'Kheri'],
]);

function normalizeDevanagari(value) {
  const source = String(value ?? '').normalize('NFC');
  // Some workbooks write a nukta after the vowel sign (डा + ़) instead of
  // directly after the consonant (ड + ़ + ा). Normalise the order first.
  return source.replace(
    /([\u0915-\u0939])([\u093E-\u094C])?\u093C/g,
    (_, consonant, matra) => `${consonant}${NUKTA}${matra ?? ''}`,
  );
}

const isCombining = (ch) =>
  MATRAS.has(ch) || VOWELS.has(ch) || MARKS.has(ch) || ch === VIRAMA || ch === NUKTA;

/** Transliterate Devanagari to a rough Latin form. */
export function devanagariToLatin(value) {
  const source = normalizeDevanagari(value);
  let out = '';
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (CONSONANTS.has(ch)) {
      let key = ch;
      if (source[i + 1] === NUKTA) {
        key += NUKTA;
        i++;
      }
      out += CONSONANTS.get(key) ?? '';
      if (source[i + 1] === VIRAMA) {
        i++;
        continue;
      }
      const next = source[i + 1];
      if (next && MATRAS.has(next)) {
        out += MATRAS.get(next);
        i++;
      } else {
        out += 'a';
      }
    } else if (VOWELS.has(ch)) {
      out += VOWELS.get(ch);
    } else if (MARKS.has(ch)) {
      out += MARKS.get(ch);
    } else if (isCombining(ch)) {
      // Already consumed next to its base character.
    } else if (/[A-Za-z0-9]/.test(ch)) {
      out += ch;
    } else {
      out += ' ';
    }
  }
  return out;
}

/**
 * Consonants only, preserving word boundaries. This is intentionally robust to
 * the different vowel conventions used by the Hindi workbook and the English
 * Census transliterations.
 */
export function devanagariConsonants(value) {
  const source = normalizeDevanagari(value);
  let out = '';
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (CONSONANTS.has(ch)) {
      let key = ch;
      if (source[i + 1] === NUKTA) {
        key += NUKTA;
        i++;
      }
      out += CONSONANTS.get(key) ?? '';
      if (source[i + 1] === VIRAMA) i++;
    } else if (ch === '\u0901' || ch === '\u0902') {
      out += 'n';
    } else if (/[A-Za-z]/.test(ch)) {
      out += ch;
    } else if (isCombining(ch) || DEVANAGARI.test(ch)) {
      // skip vowels, matras, nukta, virama and other Devanagari marks
    } else {
      out += ' ';
    }
  }
  return out;
}

export function hasDevanagari(value) {
  return DEVANAGARI.test(String(value ?? ''));
}

const similarity = (a, b) => {
  if (!a || !b) return 0;
  if (a === b) return 1;
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length);
};

const compact = (value) => String(value ?? '').replace(/\s+/g, '');

// Same phonetic substitutions as match.mjs, but without the booth-label
// artifact filter: a one-letter GP name such as "मऊ" is meaningful here.
function normalizeLatin(value) {
  const cleaned = String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\((sc|st)\)/g, ' ')
    .replace(/[^a-z]+/g, ' ')
    .trim();
  let out = cleaned;
  for (const [re, to] of PHONETIC_RULES) out = out.replace(re, to);
  return out.replace(/\s+/g, ' ').trim();
}

// Consonants only, with the same phonetic substitutions on both sides and
// without collapsing doubled letters (which would merge separate syllables).
// Both names go through the same Latin pipeline so digraphs such as "ph" are
// not created by simply concatenating Hindi consonants.
function consonantKey(value, { devanagari = false } = {}) {
  const latin = devanagari ? devanagariToLatin(value) : value;
  return compact(normalizeLatin(latin).replace(/[aeiou]/g, ''));
}

function variants(key, { hindi = false } = {}) {
  const list = [{ key, penalty: 0 }];
  if (!key) return list;
  if (key.endsWith('h')) list.push({ key: key.slice(0, -1), penalty: 0.02 });
  if (hindi) {
    // An unwritten nukta is common: ड and ड़ both appear in the workbook.
    if (key.includes('d')) list.push({ key: key.replace(/d/g, 'r'), penalty: 0.03 });
    if (key.endsWith('v') || key.endsWith('w')) {
      list.push({ key: key.slice(0, -1), penalty: 0.03 });
      if (key.endsWith('v')) list.push({ key: `${key.slice(0, -1)}b`, penalty: 0.04 });
    }
  }
  return list;
}

/**
 * Precompute the Latin / consonant forms for a name. Matching thousands of
 * workbook GPs against the same network labels should reuse these.
 */
export function prepareElectionName(value, { devanagari = false } = {}) {
  const normalized = normalizeLatin(devanagari ? devanagariToLatin(value) : value);
  const latin = compact(normalized);
  const skel = consonantKey(value, { devanagari });
  const tokens = normalized
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => ({ latin: token, skel: token.replace(/[aeiou]/g, '') }))
    // Single-consonant tokens are mostly abbreviations ("मु0" → "mu").
    .filter((token) => token.skel.length >= 2);
  return { latin, skel, tokens, variants: variants(skel, { hindi: devanagari }) };
}

// Word order differs often between the Hindi workbook and the Census layer
// ("बाजार शुक्ल" / "Shukul Bazar", "कटरा - खुदागंज" / "Khudaganj Katra"), so a
// second, order-insensitive score is compared with the whole-name score.
function tokenAlignment(a, b) {
  const small = a.length <= b.length ? a : b;
  const large = small === a ? b : a;
  const used = new Set();
  let weighted = 0;
  let weight = 0;
  for (const token of small) {
    let best = 0;
    let bestIndex = -1;
    for (let i = 0; i < large.length; i++) {
      if (used.has(i)) continue;
      const other = large[i];
      const score =
        0.3 * similarity(token.latin, other.latin) + 0.7 * similarity(token.skel, other.skel);
      if (score > best) {
        best = score;
        bestIndex = i;
      }
    }
    const w = Math.max(1, token.skel.length);
    weighted += best * w;
    weight += w;
    if (bestIndex >= 0) used.add(bestIndex);
  }
  if (!weight) return 0;
  const average = weighted / weight;
  const largeWeight = large.reduce((sum, token) => sum + Math.max(1, token.skel.length), 0);
  const smallWeight = small.reduce((sum, token) => sum + Math.max(1, token.skel.length), 0);
  const extra = Math.max(0, largeWeight - smallWeight) / Math.max(1, largeWeight);
  return Math.max(0, average - extra * 0.1);
}

/** Score two prepared names. Returns 0..1. */
export function scorePreparedElectionNames(hindi, english) {
  if (!hindi?.skel || !english?.skel) return 0;
  let score = 0;
  for (const h of hindi.variants) {
    for (const e of english.variants) {
      const skelScore = similarity(h.key, e.key);
      const fullScore = similarity(hindi.latin, english.latin);
      let candidate = 0.3 * fullScore + 0.7 * skelScore;
      if (h.key === e.key) candidate = Math.max(candidate, 0.94);
      if (hindi.latin === english.latin) candidate = 1;
      if (
        hindi.latin.length >= 4 &&
        english.latin.length >= 4 &&
        (hindi.latin.startsWith(english.latin) || english.latin.startsWith(hindi.latin))
      ) {
        candidate = Math.min(1, candidate + 0.03);
      }
      score = Math.max(score, candidate - h.penalty - e.penalty);
    }
  }
  if (hindi.tokens?.length >= 2 && english.tokens?.length >= 2) {
    score = Math.max(score, tokenAlignment(hindi.tokens, english.tokens));
  }
  return Math.max(0, Math.min(1, score));
}

/**
 * Score a Hindi workbook name against an English network name.
 * Returns 0..1. A matching consonant skeleton dominates the score.
 */
export function scoreElectionName(hindi, english) {
  return scorePreparedElectionNames(
    prepareElectionName(hindi, { devanagari: true }),
    prepareElectionName(english),
  );
}

export function bestElectionMatch(hindi, candidates, labelOf = (item) => item) {
  let best = null;
  let second = null;
  for (const candidate of candidates) {
    const score = scoreElectionName(hindi, labelOf(candidate));
    if (!best || score > best.score) {
      second = best;
      best = { candidate, score };
    } else if (!second || score > second.score) {
      second = { candidate, score };
    }
  }
  return { best, second };
}

/**
 * Assign each workbook name to at most one candidate and vice versa, preferring
 * the highest-scoring pairs. A greedy assignment avoids the common failure
 * where "Bibra Kalan" and "Bibra Khurd" both point at the same village.
 *
 * @returns {(null|{candidate:any, score:number})[]} one entry per item
 */
export function assignElectionMatches(items, candidates, options = {}) {
  const {
    labelOf = (item) => item,
    candidateLabelOf = (item) => item,
    scoreOf = (item, candidate) =>
      scoreElectionName(labelOf(item), candidateLabelOf(candidate)),
    threshold = 0,
    bonusOf = null,
  } = options;

  const pairs = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = 0; j < candidates.length; j++) {
      const score = scoreOf(items[i], candidates[j]);
      const bonus = bonusOf ? bonusOf(items[i], candidates[j], score) : 0;
      if (score + bonus < threshold) continue;
      pairs.push({ i, j, score, rank: score + bonus });
    }
  }
  pairs.sort((a, b) => b.rank - a.rank || b.score - a.score || a.i - b.i || a.j - b.j);

  const usedItems = new Set();
  const usedCandidates = new Set();
  const result = Array(items.length).fill(null);
  for (const pair of pairs) {
    if (usedItems.has(pair.i) || usedCandidates.has(pair.j)) continue;
    usedItems.add(pair.i);
    usedCandidates.add(pair.j);
    result[pair.i] = { candidate: candidates[pair.j], score: pair.score };
  }
  return result;
}
