/**
 * Music search relevance: language detection + fuzzy scoring.
 *
 * Goals (see project brief):
 *  - Bengali queries should return Bengali songs first, not popular English songs.
 *  - Banglish (romanized Bengali) queries should also match Bengali titles.
 *  - Typo tolerance per word.
 *  - Exact matches always outrank popularity.
 *
 * Everything here is pure and unit-testable.
 */

const BENGALI_SCRIPT = /[\u0980-\u09FF]/;

/**
 * Common romanised Bengali words/particles used to disambiguate "Latin" queries
 * that are really Banglish. Kept deliberately conservative: only words that are
 * extremely unlikely to be ordinary English.
 */
const BANGLISH_WORDS = new Set([
  "ami", "amar", "tui", "tumi", "tum", "tomay", "tomai", "toi",
  "kono", "ekhon", "ekti", "ekta", "elo", "hajo", "hon", "jodi", "kab",
  "bhalo", "bhabi", "bosha", "chitto", "kothay", "kripa", "meye",
  "nai", "nodi", "pakhi", "pao", "ra", "shob", "ta", "vai", "wala",
  "kotha", "khair", "khamal", "khin", "khalo", "korom", "kichu", "mushkil",
  "nahin", "osho", "pushi", "saji", "shopon", "stho", "tal", "thik",
  "tuzi", "upar", "usi", "zakka", "zele",
]);
export type QueryLanguage = "bengali" | "banglish" | "latin";

/** Detect the script/language of a search query. */
export function detectQueryLanguage(q: string): QueryLanguage {
  if (BENGALI_SCRIPT.test(q)) return "bengali";
  const words = q.toLowerCase().split(/[^a-z]+/g).filter(Boolean);
  if (!words.length) return "latin";
  let hits = 0;
  for (const w of words) if (BANGLISH_WORDS.has(w)) hits++;
  // At least two Banglish morphemes (or a single very distinctive one on a short query).
  if (hits >= 2 || (hits === 1 && words.length <= 2)) return "banglish";
  // Single Bengali-ish word strongly tied to Bengali culture
  if (hits === 1 && words[0].length >= 5) return "banglish";
  return "latin";
}

/** True when text contains Bengali script — evidence the track is Bengali. */
export function containsBengali(text: string): boolean {
  return BENGALI_SCRIPT.test(text);
}

/**
 * Normalise for matching: trim, lowercase, collapse whitespace,
 * strip accents/diacritics, keep Latin/Bengali letters and digits,
 * strip punctuation except Bengali digits.
 */
export function normalizeTrackText(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N} ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function levenshtein(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Array(n + 1);
  let curr = new Array(n + 1);
  for (let i = 0; i <= n; i++) prev[i] = i;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

function fuzzyWordMatch(queryWord: string, textWords: string[]): boolean {
  if (queryWord.length < 3) return textWords.some((w) => w === queryWord);
  const maxDist = queryWord.length >= 10 ? 3 : queryWord.length >= 6 ? 2 : 1;
  for (const w of textWords) {
    if (w === queryWord) return true;
    if (Math.abs(w.length - queryWord.length) <= maxDist && levenshtein(w, queryWord) <= maxDist) return true;
    // prefix-overlap tolerance for typo-heavy, medium-length words
    const minLen = Math.min(w.length, queryWord.length);
    if (minLen >= 4) {
      let prefix = 0;
      const n = Math.min(w.length, queryWord.length);
      for (let i = 0; i < n; i++) {
        if (w[i] !== queryWord[i]) break;
        prefix++;
      }
      if (prefix >= Math.ceil(minLen * 0.7) && prefix >= 3) return true;
    }
  }
  return false;
}

export interface ScoreInput {
  title: string;
  artist?: string | null;
  album?: string | null;
  downloadable?: boolean;
  archived?: boolean; // instantly available
  downloadCount?: number;
}

/**
 * Score a candidate track against a query. Higher = better match.
 * Exact/highly-relevant matches dominate popularity.
 */
export function scoreTrack(rawQuery: string, track: ScoreInput): number {
  const query = normalizeTrackText(rawQuery);
  if (!query) return 0;
  const qWords = query.split(" ").filter(Boolean);
  if (!qWords.length) return 0;

  const tTitle = normalizeTrackText(track.title);
  const tArtist = normalizeTrackText(track.artist ?? "");
  const tAlbum = normalizeTrackText(track.album ?? "");
  const allWords = `${tTitle} ${tArtist}`.split(" ").filter(Boolean);
  const titleWords = tTitle.split(" ").filter(Boolean);

  const lang = detectQueryLanguage(rawQuery);
  const isBengaliTrack = BENGALI_SCRIPT.test(track.title) || BENGALI_SCRIPT.test(track.artist ?? "") || BENGALI_SCRIPT.test(track.album ?? "");
  const queryIsBengali = lang === "bengali" || lang === "banglish";

  let score = 0;

  // ---- exact / prefix / contain matches ----
  if (tTitle === query) score += 1200;
  else if (tTitle.startsWith(query)) score += 700;
  else if (tTitle.includes(query)) score += 500;

  const artistAny = tArtist.includes(query);
  if (artistAny) score += 350;
  else if (qWords.every((w) => tArtist.includes(w))) score += 150;

  if (tAlbum && (tAlbum === query || tAlbum.includes(query))) score += 150;
  else if (tAlbum && qWords.some((w) => tAlbum.includes(w))) score += 60;

  // ---- word coverage + typo tolerance ----
  let wordHits = 0;
  for (const w of qWords) {
    if (tTitle.includes(w) || titleWords.includes(w)) {
      wordHits++;
      score += 40;
      continue;
    }
    if (fuzzyWordMatch(w, titleWords)) {
      wordHits++;
      score += 70; // fuzzy match bonus
      continue;
    }
    if (tArtist.includes(w) || fuzzyWordMatch(w, tArtist.split(" "))) {
      score += 30;
    }
  }
  // Coverage of the query matters more than average match quality.
  if (qWords.length > 1) {
    const coverage = wordHits / qWords.length;
    score += coverage * coverage * 400;
  }

  // ---- language alignment ----
  if (queryIsBengali && isBengaliTrack) score += 450;
  if (queryIsBengali && !isBengaliTrack) score -= 120; // slight penalty for non-Bengali matches
  if (lang === "latin" && !isBengaliTrack) score += 100;

  // ---- bonuses (never overrule relevance) ----
  if (track.downloadable) score += 40;
  if (track.archived) score += 120; // instantly available
  const pop = track.downloadCount ?? 0;
  if (pop > 0) score += Math.min(60, Math.log2(pop + 1) * 8);

  return score;
}

/** Sort a list of candidates by relevance score (descending). Stable for ties. */
export function rankByRelevance<T>(query: string, items: T[], input: (t: T) => ScoreInput): T[] {
  return items
    .map((t) => ({ t, s: scoreTrack(query, input(t)) }))
    .sort((a, b) => b.s - a.s)
    .map(({ t }) => t);
}
