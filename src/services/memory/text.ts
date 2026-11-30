/**
 * Lightweight, dependency-free text processing for on-device similarity.
 * Latin-script words are lowercased, stop-word filtered and lightly stemmed;
 * CJK runs (which have no spaces) are split into overlapping character bigrams.
 */

const LATIN_WORD = /[a-z0-9À-ɏ]+(?:['’-][a-z0-9À-ɏ]+)*/g;
const CJK_RUN = /[぀-ヿ㐀-䶿一-鿿가-힯]+/g;
const CJK_CHAR = /[぀-ヿ㐀-䶿一-鿿가-힯]/;
const CJK_CHAR_GLOBAL = new RegExp(CJK_CHAR.source, 'g');

// Common English function words plus conversational filler that carries no topic signal.
const STOPWORDS = new Set(
  (
    'a about above after again against all also am an and any are aren as at be because been before being below ' +
    'between both but by can cant could couldnt did didnt do does doesnt doing dont down during each few for from ' +
    'further had hadnt has hasnt have havent having he hed hell hes her here heres hers herself him himself his how ' +
    'hows i id ill im ive if in into is isnt it its itself lets me more most mustnt my myself no nor not of off on ' +
    'once only or other ought our ours ourselves out over own same shant she shed shell shes should shouldnt so some ' +
    'such than that thats the their theirs them themselves then there theres these they theyd theyll theyre theyve ' +
    'this those through to too under until up very was wasnt we wed well were weve werent what whats when whens ' +
    'where wheres which while who whos whom why whys will with wont would wouldnt you youd youll youre youve your ' +
    'yours yourself yourselves ' +
    // conversational filler
    'yeah yes yep okay ok oh um uh uhm erm hmm mm like just really actually basically literally maybe probably ' +
    'gonna wanna gotta kind sort thing things stuff lot lots get got getting go going goes went come know think ' +
    'thought mean say said says see look right sure guess anyway alright good great cool nice thanks thank please ' +
    'one two also still even much many way something anything everything someone everyone bit let make made want ' +
    'need take put use used try trying done'
  ).split(' '),
);

export function isStopword(word: string): boolean {
  return STOPWORDS.has(word);
}

export function containsCjk(text: string): boolean {
  return CJK_CHAR.test(text);
}

export function countCjkChars(text: string): number {
  return text.match(CJK_CHAR_GLOBAL)?.length ?? 0;
}

/** Very light English suffix stripping so "budgets"/"budgeting" match "budget". */
export function stem(word: string): string {
  if (word.length <= 4 || /\d/.test(word)) return word;
  if (word.endsWith('ies') && word.length > 5) return `${word.slice(0, -3)}y`;
  if (word.endsWith('ing') && word.length > 6) return word.slice(0, -3);
  if (word.endsWith('ed') && word.length > 5) return word.slice(0, -2);
  if (/(?:ss|x|ch|sh)es$/.test(word)) return word.slice(0, -2);
  if (word.endsWith('s') && !/(?:ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
}

/** Normalizes a single word; returns null when the word carries no signal. */
function normalizeWord(raw: string): string | null {
  const word = raw.replace(/['’]s$/, '').replace(/['’]/g, '');
  if (word.length < 2 || STOPWORDS.has(word)) return null;
  // Short pure numbers ("10", "200") are noise; keep years and ids ("2026", "4711").
  if (/^\d+$/.test(word) && word.length < 4) return null;
  return stem(word);
}

export function tokenize(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens: string[] = [];

  for (const match of lower.matchAll(LATIN_WORD)) {
    const token = normalizeWord(match[0]);
    if (token) tokens.push(token);
  }

  for (const match of lower.matchAll(CJK_RUN)) {
    const run = match[0];
    if (run.length === 1) {
      tokens.push(run);
      continue;
    }
    for (let i = 0; i < run.length - 1; i += 1) tokens.push(run.slice(i, i + 2));
  }

  return tokens;
}

/**
 * Builds an FTS5 MATCH expression from free text. Tokens are quoted so user
 * input can never inject FTS syntax. Returns null when nothing searchable remains.
 *
 * - mode "all": every word must match; the last word is a prefix (search-as-you-type).
 * - mode "any": any word may match (used for question retrieval, ranked by bm25).
 */
export function toFtsQuery(input: string, mode: 'all' | 'any'): string | null {
  const words = (input.toLowerCase().match(LATIN_WORD) ?? [])
    .map((word) => word.replace(/['’]/g, ''))
    .filter((word) => word.length > 1 && (mode === 'all' || !STOPWORDS.has(word)));
  if (words.length === 0) return null;

  if (mode === 'any') {
    return [...new Set(words)].map((word) => `"${word}"`).join(' OR ');
  }
  return words.map((word, index) => (index === words.length - 1 ? `"${word}"*` : `"${word}"`)).join(' ');
}
