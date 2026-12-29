/**
 * Thai-aware article search (pure: no network, tested by test-search.mjs).
 *
 * WordPress splits a search at spaces only, so "ป่าชุมชนยั่งยืน" has to appear
 * exactly as typed. Here text is split into Thai words with Intl.Segmenter
 * (built into Node) and ranked with BM25.
 */

export interface SearchDoc {
  id: number;
  title: string; // plain text
  content: string; // plain text
}

export interface SearchIndex {
  ids: number[];
  /** Whole text without spaces, for exact-phrase matches */
  flat: string[];
  lengths: number[];
  averageLength: number;
  /** word -> [document position, count][] */
  postings: Map<string, [number, number][]>;
}

const K1 = 1.5;
const B = 0.75;
const TITLE_WEIGHT = 3;
const MAX_QUERY_LENGTH = 200;
/** A post must cover this share of the query, rare words counting more. Drops the "only shares เชียงใหม่" tail. */
const MIN_COVERAGE = 0.3;

const segmenter = new Intl.Segmenter("th", { granularity: "word" });

const ENTITIES: Record<string, string> = { amp: "&", quot: '"', lt: "<", gt: ">", nbsp: " " };

export function plainText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#(x?)([0-9a-f]+);/gi, (_, hex, code) => {
      const point = parseInt(code, hex ? 16 : 10);
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : " ";
    })
    .replace(/&([a-z]+);/gi, (_, name) => ENTITIES[name.toLowerCase()] ?? " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** One spelling for text that looks the same: เ+เ -> แ, ํ+า -> ำ, no zero-width characters. */
function normalize(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, "")
    .replace(/เเ/g, "แ")
    .replace(/\u0E4D([\u0E48-\u0E4B]?)\u0E32/g, "$1\u0E33")
    .toLowerCase();
}

export function splitWords(text: string): string[] {
  const words: string[] = [];
  for (const { segment, isWordLike } of segmenter.segment(normalize(text))) {
    if (isWordLike) words.push(segment);
  }
  return words;
}

const withoutSpaces = (text: string) => normalize(text).replace(/\s+/g, "");

export function buildSearchIndex(docs: SearchDoc[]): SearchIndex {
  const index: SearchIndex = { ids: [], flat: [], lengths: [], averageLength: 0, postings: new Map() };
  docs.forEach((doc, position) => {
    const { title, content } = doc;
    const counts = new Map<string, number>();
    let length = 0;
    const add = (words: string[], weight: number) => {
      length += words.length * weight;
      for (const word of words) counts.set(word, (counts.get(word) ?? 0) + weight);
    };
    add(splitWords(title), TITLE_WEIGHT);
    add(splitWords(content), 1);
    for (const [word, count] of counts) {
      const list = index.postings.get(word);
      if (list) list.push([position, count]);
      else index.postings.set(word, [[position, count]]);
    }
    index.ids.push(doc.id);
    index.flat.push(withoutSpaces(`${title}\n${content}`));
    index.lengths.push(length);
  });
  index.averageLength = index.lengths.reduce((a, b) => a + b, 0) / (docs.length || 1) || 1;
  return index;
}

/** Post ids, best match first. */
export function searchIndex(index: SearchIndex, rawQuery: string): number[] {
  const query = rawQuery.slice(0, MAX_QUERY_LENGTH);
  const documents = index.ids.length;
  const scores = new Map<number, number>();
  const covered = new Map<number, number>();
  let queryWeight = 0;
  for (const word of new Set(splitWords(query))) {
    const list = index.postings.get(word) ?? [];
    const idf = Math.log(1 + (documents - list.length + 0.5) / (list.length + 0.5));
    // A word no post has says nothing about which post is best
    if (list.length) queryWeight += idf;
    for (const [position, count] of list) {
      const norm = K1 * (1 - B + (B * index.lengths[position]) / index.averageLength);
      scores.set(position, (scores.get(position) ?? 0) + (idf * count * (K1 + 1)) / (count + norm));
      covered.set(position, (covered.get(position) ?? 0) + idf);
    }
  }

  // What WordPress would have found (every space-separated part, as typed) stays
  // in the results, ahead of posts that only share some of the words.
  const parts = normalize(query).split(/\s+/).filter(Boolean);
  const exact = new Set<number>();
  if (parts.length) {
    index.flat.forEach((text, position) => {
      if (!parts.every((part) => text.includes(part))) return;
      exact.add(position);
      if (!scores.has(position)) scores.set(position, 0);
    });
  }

  return [...scores]
    .filter(([position]) => exact.has(position) || (covered.get(position) ?? 0) >= queryWeight * MIN_COVERAGE)
    .sort(([a, scoreA], [b, scoreB]) => Number(exact.has(b)) - Number(exact.has(a)) || scoreB - scoreA || a - b)
    .map(([position]) => index.ids[position]);
}
