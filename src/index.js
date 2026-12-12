// STAGE 2: THE INDEXER
// Searching by reading every page for every query would be far too slow.
// So, once, ahead of time, we build an "inverted index": like the index at
// the back of a book, it maps each word to the pages that contain it.
//
//   "crawler" -> [page 0, appears 12 times, page 7, appears 3 times, ...]
//
// (Stored as one flat list of numbers per word: page, count, page, count...
// With millions of entries that is far smaller than a list of pairs.)
//
// Answering a query then only touches the lists for the words in the query.
//
//   node src/index.js

import { createReadStream } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { createInterface } from "node:readline";
import { tokenize } from "./tokenize.js";
import { pagerank } from "./pagerank.js";
import { buildSuggestions } from "./autocomplete.js";

// A word in the title says more about a page than the same word in the body,
// so each title word counts as if it appeared this many times.
const TITLE_WEIGHT = 5;

export function buildIndex(pages, aliases = {}) {
  const postings = new Map(); // word -> [pageNumber, timesItAppears, pageNumber, timesItAppears, ...]
  const docs = []; // per page: what search needs to show and score a result

  pages.forEach((page, id) => {
    const counts = new Map();
    for (const word of tokenize(page.text)) counts.set(word, (counts.get(word) ?? 0) + 1);
    for (const word of tokenize(page.title)) counts.set(word, (counts.get(word) ?? 0) + TITLE_WEIGHT);

    let length = 0;
    for (const [word, count] of counts) {
      if (!postings.has(word)) postings.set(word, []);
      postings.get(word).push(id, count);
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

// The crawl is stored one page per line, so it can be read without loading the whole file at once.
export async function readPages(file = "data/pages.jsonl") {
  const pages = [];
  for await (const line of createInterface({ input: createReadStream(file) })) {
    if (line) pages.push(JSON.parse(line));
  }
  return pages;
}

if (import.meta.main) {
  const pages = await readPages();
  const aliases = JSON.parse(await readFile("data/aliases.json", "utf8"));
  const index = buildIndex(pages, aliases);

  // The "document store": every page's text glued into one long block, plus
  // where each page starts in it. Search only opens it to cut snippets for
  // the ten results it shows, so it never needs to be searched itself.
  const texts = pages.map((p) => Buffer.from(p.text));
  index.textOffsets = [0];
  for (const text of texts) index.textOffsets.push(index.textOffsets.at(-1) + text.length);

  // The postings, packed: every word's list laid end to end in one big block
  // of numbers, plus where each word's list starts. Plain binary numbers load
  // far faster and in far less memory than the same lists written out as JSON.
  const words = Object.keys(index.postings);
  const starts = [0];
  for (const word of words) starts.push(starts.at(-1) + index.postings[word].length);
  const packed = new Uint32Array(starts.at(-1));
  words.forEach((word, i) => packed.set(index.postings[word], starts[i]));
  index.postings = { words, starts };

  // All three files are gzip-compressed: text and lists of numbers shrink a lot.
  await writeFile("data/texts.bin.gz", gzipSync(Buffer.concat(texts)));
  await writeFile("data/postings.bin.gz", gzipSync(Buffer.from(packed.buffer)));
  await writeFile("data/index.json.gz", gzipSync(JSON.stringify(index)));
  console.log(`Indexed ${index.docs.length} pages, ${words.length} distinct words`);

  // Autocomplete: the top suggestions for every prefix, worked out ahead of time.
  const suggestions = buildSuggestions(pages);
  await writeFile("data/suggest.json.gz", gzipSync(JSON.stringify(suggestions)));
  console.log(`Autocomplete: ${suggestions.phrases.length} phrases, ${Object.keys(suggestions.prefixes).length} prefixes`);
}
