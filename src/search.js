// STAGE 3: SEARCH AND RANKING
// Finding pages that contain the words is easy (look them up in the index).
// The hard, interesting part is the ORDER. We combine two signals:
//
//   1. Relevance (BM25): how well does this page's text match the query?
//   2. Importance (PageRank): how much do other pages link to it?

import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { createGunzip, gunzipSync } from "node:zlib";
import { tokenize } from "./tokenize.js";

const K1 = 1.2; // how quickly repeating a word stops helping
const B = 0.75; // how much long pages are penalised (0 = not at all, 1 = fully)
const LINK_WEIGHT = 0.5; // the most-linked page gets up to +50% on its relevance score

// Build a ready-to-query index from buildIndex() output held in memory.
// getText(pageNumber) returns that page's text, used only to cut snippets.
export function openIndex(built, getText) {
  const postings = new Map(Object.entries(built.postings).map(([word, list]) => [word, Uint32Array.from(list)]));
  return ready(built, postings, getText);
}

function ready({ docs, avgLength }, postings, getText) {
  return { docs, avgLength, postings, getText, maxRank: docs.reduce((max, d) => Math.max(max, d.rank), 0) };
}

// Unzip a file piece by piece straight into one block of exactly the right
// size. (Unzipping it in one go would briefly need twice the memory.)
async function unzipInto(file, bytes) {
  const block = Buffer.from(new ArrayBuffer(bytes));
  let filled = 0;
  for await (const chunk of createReadStream(file).pipe(createGunzip())) filled += chunk.copy(block, filled);
  return block;
}

// Load the three files written by `node src/index.js`.
export async function loadIndex(dir = "data") {
  const saved = JSON.parse(gunzipSync(await readFile(`${dir}/index.json.gz`)).toString());
  const { words, starts } = saved.postings;

  // One big block holding every word's list; each word gets a window onto its part.
  const block = await unzipInto(`${dir}/postings.bin.gz`, starts.at(-1) * 4);
  const numbers = new Uint32Array(block.buffer);
  const postings = new Map(words.map((word, i) => [word, numbers.subarray(starts[i], starts[i + 1])]));

  // All page text as raw bytes; a page's text is decoded only when a snippet is needed.
  const offsets = saved.textOffsets;
  const store = await unzipInto(`${dir}/texts.bin.gz`, offsets.at(-1));
  return ready(saved, postings, (id) => store.toString("utf8", offsets[id], offsets[id + 1]));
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
    const pagesWithWord = list.length / 2; // the list is page, count, page, count, ...
    const idf = Math.log(1 + (n - pagesWithWord + 0.5) / (pagesWithWord + 0.5));

    for (let i = 0; i < list.length; i += 2) {
      const id = list[i];
      const count = list[i + 1];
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
      snippet: snippet(index.getText(r.id), words),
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
