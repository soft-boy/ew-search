// STAGE 3: SEARCH AND RANKING
// Finding pages that contain the words is easy (look them up in the index).
// The hard, interesting part is the ORDER. We combine two signals:
//
//   1. Relevance (BM25): how well does this page's text match the query?
//   2. Importance (PageRank): how much do other pages link to it?

import { readFile } from "node:fs/promises";
import { tokenize } from "./tokenize.js";

const K1 = 1.2; // how quickly repeating a word stops helping
const B = 0.75; // how much long pages are penalised (0 = not at all, 1 = fully)
const LINK_WEIGHT = 0.5; // the most-linked page gets up to +50% on its relevance score

// Turn the saved JSON into something ready to query.
export function openIndex(raw, pages) {
  return {
    docs: raw.docs,
    avgLength: raw.avgLength,
    postings: new Map(Object.entries(raw.postings)),
    texts: pages.map((p) => p.text), // kept only to cut snippets from
    maxRank: Math.max(0, ...raw.docs.map((d) => d.rank)),
  };
}

export async function loadIndex(dir = "data") {
  const raw = JSON.parse(await readFile(`${dir}/index.json`, "utf8"));
  const { pages } = JSON.parse(await readFile(`${dir}/pages.json`, "utf8"));
  return openIndex(raw, pages);
}

export function search(index, query, limit = 10) {
  const { docs, postings, avgLength, maxRank } = index;
  const n = docs.length;
  const words = [...new Set(tokenize(query))];

  const relevance = new Map(); // page number -> BM25 score so far
  const wordsMatched = new Map(); // page number -> how many query words it contains

  for (const word of words) {
    const list = postings.get(word);
    if (!list) continue;

    // IDF: a rare word ("pagerank") tells us much more than a common one ("page").
    const idf = Math.log(1 + (n - list.length + 0.5) / (list.length + 0.5));

    for (const [id, count] of list) {
      // More occurrences = better, with diminishing returns, and adjusted so
      // long pages don't win just by containing more of everything.
      const tf = (count * (K1 + 1)) / (count + K1 * (1 - B + (B * docs[id].length) / avgLength));
      relevance.set(id, (relevance.get(id) ?? 0) + idf * tf);
      wordsMatched.set(id, (wordsMatched.get(id) ?? 0) + 1);
    }
  }

  // Like Google, prefer pages containing ALL the words; fall back to ANY if none do.
  let ids = [...relevance.keys()];
  const withAll = ids.filter((id) => wordsMatched.get(id) === words.length);
  if (withAll.length) ids = withAll;

  return ids
    .map((id) => {
      // PageRank values are wildly uneven, so use a log scale from 0 to 1.
      const importance = maxRank ? Math.log(1 + docs[id].rank * n) / Math.log(1 + maxRank * n) : 0;
      const bm25 = relevance.get(id);
      return { id, bm25, importance, score: bm25 * (1 + LINK_WEIGHT * importance) };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((r) => ({
      ...r,
      url: docs[r.id].url,
      title: docs[r.id].title,
      snippet: snippet(index.texts[r.id], words),
    }));
}

// A short piece of the page to show under the result. Of the first places a
// query word appears, pick the one whose surroundings mention the query most.
function snippet(text, words, radius = 110) {
  let start = 0;
  if (words.length) {
    const pattern = new RegExp(`\\b(${words.join("|")})`, "gi");
    let best = 0;
    for (const match of [...text.matchAll(pattern)].slice(0, 50)) {
      const from = Math.max(0, match.index - radius / 2);
      const hits = text.slice(from, from + radius * 2).match(pattern).length;
      if (hits > best) [best, start] = [hits, from];
    }
  }
  const piece = text.slice(start, start + radius * 2).trim();
  return (start > 0 ? "…" : "") + piece + (start + radius * 2 < text.length ? "…" : "");
}
