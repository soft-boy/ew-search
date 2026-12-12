// STAGE 2: THE INDEXER
// Searching by reading every page for every query would be far too slow.
// So, once, ahead of time, we build an "inverted index": like the index at
// the back of a book, it maps each word to the pages that contain it.
//
//   "crawler" -> [[page 0, appears 12 times], [page 7, appears 3 times], ...]
//
// Answering a query then only touches the lists for the words in the query.
//
//   node src/index.js

import { readFile, writeFile } from "node:fs/promises";
import { tokenize } from "./tokenize.js";
import { pagerank } from "./pagerank.js";

// A word in the title says more about a page than the same word in the body,
// so each title word counts as if it appeared this many times.
const TITLE_WEIGHT = 5;

export function buildIndex(pages, aliases = {}) {
  const postings = new Map(); // word -> [[pageNumber, timesItAppears], ...]
  const docs = []; // per page: what search needs to show and score a result

  pages.forEach((page, id) => {
    const counts = new Map();
    for (const word of tokenize(page.text)) counts.set(word, (counts.get(word) ?? 0) + 1);
    for (const word of tokenize(page.title)) counts.set(word, (counts.get(word) ?? 0) + TITLE_WEIGHT);

    let length = 0;
    for (const [word, count] of counts) {
      if (!postings.has(word)) postings.set(word, []);
      postings.get(word).push([id, count]);
      length += count;
    }
    docs.push({ url: page.url, title: page.title, length });
  });

  // The link graph, using page numbers. Links to pages we never crawled are dropped.
  const idOf = new Map(pages.map((p, id) => [p.url, id]));
  const outLinks = pages.map((page, id) => {
    const targets = page.links.map((link) => idOf.get(aliases[link] ?? link));
    return [...new Set(targets)].filter((t) => t !== undefined && t !== id);
  });
  const ranks = pagerank(outLinks);
  docs.forEach((doc, id) => (doc.rank = ranks[id]));

  const totalLength = docs.reduce((sum, d) => sum + d.length, 0);
  return {
    docs,
    avgLength: docs.length ? totalLength / docs.length : 0,
    postings: Object.fromEntries(postings),
  };
}

if (import.meta.main) {
  const { pages, aliases } = JSON.parse(await readFile("data/pages.json", "utf8"));
  const index = buildIndex(pages, aliases);
  await writeFile("data/index.json", JSON.stringify(index));
  console.log(`Indexed ${index.docs.length} pages, ${Object.keys(index.postings).length} distinct words`);
}
