// Search from the terminal, showing how each result earned its position.
//
//   node src/cli.js "web crawler"

import { loadIndex, search } from "./search.js";

const query = process.argv.slice(2).join(" ");
if (!query) {
  console.error('usage: node src/cli.js "your query"');
  process.exit(1);
}

const index = await loadIndex();
const started = performance.now();
const results = search(index, query);
const ms = (performance.now() - started).toFixed(1);

console.log(`${results.length} results for "${query}" in ${ms} ms (searched ${index.docs.length} pages)\n`);
results.forEach((r, i) => {
  console.log(`${i + 1}. ${r.title}`);
  console.log(`   ${r.url}`);
  console.log(`   score ${r.score.toFixed(2)} = relevance ${r.bm25.toFixed(2)} × link boost ${(r.score / r.bm25).toFixed(2)}`);
  console.log(`   ${r.snippet}\n`);
});
