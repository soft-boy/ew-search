// PAGERANK: the idea that made Google.
// A link is a vote. A page is important if important pages link to it.
//
// Picture someone clicking random links forever. PageRank is the share of
// their time spent on each page. `damping` (0.85) is the chance they follow a
// link; the other 15% of the time they get bored and jump to a random page.
//
// outLinks[i] = list of page numbers that page i links to.
// Returns one score per page; the scores add up to 1.
export function pagerank(outLinks, { damping = 0.85, iterations = 30 } = {}) {
  const n = outLinks.length;
  let rank = new Array(n).fill(1 / n); // start with everyone equal

  // Repeat "everyone hands their score to the pages they link to" until it settles.
  for (let round = 0; round < iterations; round++) {
    const next = new Array(n).fill((1 - damping) / n); // the random-jump share
    let deadEnds = 0;
    for (let i = 0; i < n; i++) {
      if (outLinks[i].length === 0) {
        deadEnds += rank[i]; // a page with no links: its score is shared with everyone below
        continue;
      }
      const share = (damping * rank[i]) / outLinks[i].length; // split evenly between its links
      for (const j of outLinks[i]) next[j] += share;
    }
    for (let i = 0; i < n; i++) next[i] += (damping * deadEnds) / n;
    rank = next;
  }
  return rank;
}
