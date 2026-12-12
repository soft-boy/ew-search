import { test } from "node:test";
import assert from "node:assert/strict";
import { tokenize } from "../src/tokenize.js";
import { parseHtml } from "../src/html.js";
import { normalizeUrl } from "../src/crawl.js";
import { isAllowed, parseRobots } from "../src/robots.js";
import { pagerank } from "../src/pagerank.js";
import { buildIndex } from "../src/index.js";
import { openIndex, search } from "../src/search.js";
import { Trie, buildSuggestions, collectPhrases, normalizePrefix, openSuggestions } from "../src/autocomplete.js";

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

test("normalizeUrl tidies pages and drops what we don't crawl", () => {
  assert.equal(normalizeUrl("http://x.test/a#top"), "https://x.test/a");
  assert.equal(normalizeUrl("https://x.test/a?edit=1"), null);
  assert.equal(normalizeUrl("https://x.test/wiki/File:a"), null);
  assert.equal(normalizeUrl("https://x.test/a.png"), null);
  assert.equal(normalizeUrl("mailto:a@x.test"), null);
  assert.equal(normalizeUrl("https://x.test/" + "a".repeat(300)), null);
});

const robotsTxt = `
User-agent: evil
Disallow: /

User-agent: *
Crawl-delay: 5
Disallow: /private/ # hi
Allow: /private/press/
Disallow: /*.php$
Disallow:

User-agent: picky-bot
User-agent: other-bot
Disallow: /
Allow: /$
`;

test("robots.txt: the * group applies when we aren't named", () => {
  const robots = parseRobots(robotsTxt, "ew-search-bot");
  assert.equal(robots.crawlDelay, 5);
  assert.equal(isAllowed(robots, "/"), true);
  assert.equal(isAllowed(robots, "/private/a"), false);
  assert.equal(isAllowed(robots, "/private/press/a"), true); // longer rule wins
  assert.equal(isAllowed(robots, "/a/b.php"), false);
  assert.equal(isAllowed(robots, "/a/b.php5"), true); // $ means "ends here"
});

test("robots.txt: a group naming us replaces the * group", () => {
  const robots = parseRobots(robotsTxt, "picky-bot");
  assert.equal(robots.crawlDelay, 0);
  assert.equal(isAllowed(robots, "/"), true);
  assert.equal(isAllowed(robots, "/anything"), false);
  assert.deepEqual(parseRobots("", "x").rules, []);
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
const index = openIndex(
  buildIndex(pages, { "https://x.test/kitty": "https://x.test/cats" }),
  (id) => pages[id].text,
);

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

test("trie returns the most popular completions of a prefix", () => {
  const trie = new Trie(2);
  for (const phrase of ["true", "try", "tree", "toy", "win"]) trie.insert(phrase); // most popular first
  assert.deepEqual(trie.suggest("tr"), ["true", "try"]);
  assert.deepEqual(trie.suggest("t"), ["true", "try"]);
  assert.deepEqual(trie.suggest("to"), ["toy"]);
  assert.deepEqual(trie.suggest("x"), []);
  assert.deepEqual(trie.toTable().get("tre"), ["tree"]);
});

const titled = [
  { url: "https://a.test/1", title: "Black Holes - Space Site" },
  { url: "https://a.test/2", title: "How Black Holes Form - Space Site" },
  { url: "https://a.test/3", title: "The Moon - Space Site" },
  { url: "https://a.test/4", title: "Mars - Space Site" },
  { url: "https://a.test/5", title: "Venus - Space Site" },
  { url: "https://b.test/1", title: "Black Holes Explained | B News" },
  { url: "https://c.test/1", title: "NASA's guide to black holes" },
];

test("collectPhrases ranks phrases by how many sites use them, not by repetition", () => {
  const phrases = collectPhrases(titled);
  const score = Object.fromEntries(phrases);
  assert.equal(phrases[0][0], "black holes");
  assert.equal(score["black holes"], 4); // a.test twice, b.test, c.test
  assert.equal(score["space site"], 3); // five titles on one site still count as 3
  assert.equal(score["how"], undefined); // weak on its own...
  assert.equal(score["holes form"], undefined); // ...and one-off phrases are dropped
});

test("suggestions match what was typed, ignoring case and punctuation", () => {
  const suggest = openSuggestions(buildSuggestions(titled));
  assert.equal(suggest("Bl")[0], "black holes");
  assert.equal(suggest("  BLACK  h")[0], "black holes");
  assert.deepEqual(suggest("zebra"), []);
  assert.equal(normalizePrefix("NASA's  Guide"), "nasa guide");
});
