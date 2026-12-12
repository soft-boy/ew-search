// AUTOCOMPLETE
// As you type "bl", suggest "black holes", "blog", ... within a few milliseconds.
//
// The trick is the same as for search itself: do the slow work ahead of time.
//   1. Gather:  collect candidate phrases and how popular each one is.
//   2. Build:   put them in a trie (prefix tree) where every node already
//               remembers its 5 most popular completions.
//   3. Serve:   answering a keystroke is then a single lookup. No searching, no sorting.

import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { STOPWORDS } from "./tokenize.js";

const TOP_K = 5; // suggestions shown
const MAX_PREFIX = 30; // nobody types long prefixes, so the trie never needs to be deeper than this
const MAX_PHRASES = 50_000; // keep only the most popular candidates
const VOTES_PER_SITE = 3; // see collectPhrases

// Words that are fine inside a phrase ("how to use") but useless as a suggestion on their own.
const WEAK = new Set(
  "about all also can com get home how more new not org our page use what when where who why www you your".split(" "),
);

// What the user typed, reduced to the same form the phrases are stored in.
export function normalizePrefix(text) {
  return clean(text).replace(/[^a-z0-9]+/g, " ").trimStart().slice(0, MAX_PREFIX);
}

// Lowercase, and treat "NASA's" as "nasa".
function clean(text) {
  return text.toLowerCase().replace(/['’]s\b/g, "").replace(/['’]/g, "");
}

// STEP 1: GATHER
// A real search engine ranks suggestions by how often people searched for
// them, taken from its query logs. We have no users yet, so we use the next
// best thing: page titles. A phrase used in titles across many sites
// ("climate change") is something people write about, so probably search for.
//
// Returns [[phrase, score], ...], most popular first.
export function collectPhrases(pages) {
  const votes = new Map(); // phrase -> (site -> number of that site's titles containing it)

  for (const page of pages) {
    const site = new URL(page.url).hostname;
    const phrases = new Set();
    // "Black Holes - NASA Science" is two separate pieces; a phrase never spans the dash.
    for (const piece of clean(page.title).split(/\s+-\s+|[|:–—·•»]/)) {
      const words = piece.match(/[a-z0-9]+/g) ?? [];
      for (let size = 1; size <= 3; size++) {
        for (let i = 0; i + size <= words.length; i++) {
          const gram = words.slice(i, i + size);
          const edges = [gram[0], gram.at(-1)];
          if (edges.some((w) => w.length < 3 || STOPWORDS.has(w) || /^\d+$/.test(w))) continue;
          if (size === 1 && WEAK.has(gram[0])) continue;
          phrases.add(gram.join(" "));
        }
      }
    }
    for (const phrase of phrases) {
      if (!votes.has(phrase)) votes.set(phrase, new Map());
      const bySite = votes.get(phrase);
      bySite.set(site, (bySite.get(site) ?? 0) + 1);
    }
  }

  // Each site gets at most a few votes per phrase. Otherwise a site's own name,
  // repeated in every one of its titles, would beat every real topic.
  const scored = [];
  for (const [phrase, bySite] of votes) {
    let score = 0;
    for (const count of bySite.values()) score += Math.min(count, VOTES_PER_SITE);
    if (score >= 2) scored.push([phrase, score]);
  }
  // Most popular first; on a tie the longer, more specific phrase wins.
  scored.sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || (a[0] < b[0] ? -1 : 1));
  return scored.slice(0, MAX_PHRASES);
}

// STEP 2: BUILD
// A trie stores strings letter by letter: the path root -> "b" -> "l" is the
// prefix "bl", shared by every phrase starting with "bl".
//
// A plain trie would answer "top 5 for bl" by visiting everything below that
// node and sorting it, which is slow for short prefixes. So each node caches
// its own top 5. That costs memory, but makes every lookup instant.
export class Trie {
  constructor(k = TOP_K) {
    this.k = k;
    this.root = { children: new Map(), top: [] };
  }

  // Phrases MUST be inserted most popular first. Then the first k phrases to
  // pass through a node are exactly its k most popular, with no sorting needed.
  insert(phrase) {
    let node = this.root;
    for (const letter of phrase.slice(0, MAX_PREFIX)) {
      if (!node.children.has(letter)) node.children.set(letter, { children: new Map(), top: [] });
      node = node.children.get(letter);
      if (node.top.length < this.k) node.top.push(phrase);
    }
  }

  // Walk down one letter at a time, then read the cached answer.
  suggest(prefix) {
    let node = this.root;
    for (const letter of prefix) {
      node = node.children.get(letter);
      if (!node) return [];
    }
    return node.top;
  }

  // The same trie written as a flat table: every prefix -> its top phrases.
  // This is the form we save and serve, since a table lookup is one step
  // instead of one step per letter.
  toTable() {
    const table = new Map();
    const walk = (node, prefix) => {
      if (prefix) table.set(prefix, node.top);
      for (const [letter, child] of node.children) walk(child, prefix + letter);
    };
    walk(this.root, "");
    return table;
  }
}

// What gets saved to disk: the phrase list once, and for every prefix the
// positions of its top phrases in that list.
export function buildSuggestions(pages) {
  const phrases = collectPhrases(pages).map(([phrase]) => phrase);
  const trie = new Trie();
  for (const phrase of phrases) trie.insert(phrase);

  const position = new Map(phrases.map((phrase, i) => [phrase, i]));
  const prefixes = {};
  for (const [prefix, top] of trie.toTable()) prefixes[prefix] = top.map((phrase) => position.get(phrase));
  return { phrases, prefixes };
}

// STEP 3: SERVE
// Returns a function: what the user has typed so far -> up to 5 suggestions.
export function openSuggestions({ phrases, prefixes }) {
  const table = new Map(Object.entries(prefixes));
  return (typed) => (table.get(normalizePrefix(typed)) ?? []).map((i) => phrases[i]);
}

export async function loadSuggestions(dir = "data") {
  return openSuggestions(JSON.parse(gunzipSync(await readFile(`${dir}/suggest.json.gz`)).toString()));
}
