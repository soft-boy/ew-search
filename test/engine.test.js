import { test } from "node:test";
import assert from "node:assert/strict";
import { tokenize } from "../src/tokenize.js";
import { parseHtml } from "../src/html.js";
import { normalizeUrl, parseRobots } from "../src/crawl.js";
import { pagerank } from "../src/pagerank.js";
import { buildIndex } from "../src/index.js";
import { openIndex, search } from "../src/search.js";

test("tokenize lowercases, strips accents and drops stopwords", () => {
  assert.deepEqual(tokenize("The Café is OPEN, at 9!"), ["cafe", "open"]);
});

test("parseHtml extracts title, canonical, text and absolute links", () => {
  const page = parseHtml(
    `<html><head><title>Tom &amp; Jerry</title><link rel="canonical" href="https://x.test/tj"></head>
     <body><script>var hidden = 1</script><p>Cat &lt;chases&gt; mouse</p><a href="/mouse#tail">m</a></body></html>`,
    "https://x.test/cat",
  );
  assert.equal(page.title, "Tom & Jerry");
  assert.equal(page.canonical, "https://x.test/tj");
  assert.equal(page.text, "Cat <chases> mouse m");
  assert.deepEqual(page.links, ["https://x.test/mouse#tail"]);
});

test("normalizeUrl keeps same-site pages and drops the rest", () => {
  assert.equal(normalizeUrl("https://x.test/a#top", "x.test"), "https://x.test/a");
  assert.equal(normalizeUrl("https://other.test/a", "x.test"), null);
  assert.equal(normalizeUrl("https://x.test/a?edit=1", "x.test"), null);
  assert.equal(normalizeUrl("https://x.test/wiki/File:a", "x.test"), null);
  assert.equal(normalizeUrl("https://x.test/a.png", "x.test"), null);
  assert.equal(normalizeUrl("mailto:a@x.test", "x.test"), null);
});

test("parseRobots reads only the rules for all bots", () => {
  const rules = parseRobots("User-agent: evil\nDisallow: /\n\nUser-agent: *\nDisallow: /private/ # hi\nDisallow: /*?x\n");
  assert.deepEqual(rules, ["/private/"]);
});

test("pagerank favours the page everyone links to", () => {
  const ranks = pagerank([[2], [2], [0], []]); // 0->2, 1->2, 2->0, 3 links nowhere
  assert.ok(Math.abs(ranks.reduce((a, b) => a + b) - 1) < 1e-9);
  assert.equal(ranks.indexOf(Math.max(...ranks)), 2);
  assert.ok(ranks[0] > ranks[1]);
});

const pages = [
  { url: "https://x.test/cats", title: "Cats", text: "Cats are small furry animals. Cats sleep a lot.", links: [] },
  { url: "https://x.test/dogs", title: "Dogs", text: "Dogs are loyal animals that chase cats.", links: ["https://x.test/cats"] },
  { url: "https://x.test/fish", title: "Fish", text: "Fish swim in water.", links: ["https://x.test/kitty"] },
];
const index = openIndex(buildIndex(pages, { "https://x.test/kitty": "https://x.test/cats" }), pages);

test("search ranks the most relevant page first", () => {
  const results = search(index, "cats");
  assert.deepEqual(results.map((r) => r.title), ["Cats", "Dogs"]);
  assert.match(results[0].snippet, /Cats are small/);
});

test("search prefers pages containing every query word", () => {
  assert.deepEqual(search(index, "loyal animals").map((r) => r.title), ["Dogs"]);
  assert.deepEqual(search(index, "unicorn"), []);
  assert.deepEqual(search(index, "constructor"), []);
});

test("links through an alias still count towards pagerank", () => {
  const [cats, dogs, fish] = index.docs;
  assert.ok(cats.rank > dogs.rank && cats.rank > fish.rank);
});
