# ew-search

A small search engine built to learn how search engines work. Plain Node.js (24+), no dependencies to install; the page is styled with daisyUI loaded from a CDN.

## Run it

```bash
npm run crawl -- --minutes 30 https://en.wikipedia.org/wiki/Search_engine https://www.nasa.gov/   # writes data/pages.jsonl
npm run index                                                                                     # builds data/index.json
npm run search -- "web crawler"                                                                   # search in the terminal
npm run serve                                                                                     # search box at http://localhost:4000
npm test
```

The crawler starts from the seed pages and follows links to any site. For every site it obeys `robots.txt` (including `Crawl-delay` and per-page `noindex`/`nofollow`), makes at most one request per second, and keeps at most 500 pages (`--per-host`).

## Deploy

[render.yaml](render.yaml) describes a Render web service. `npm run index` writes four compressed files that the server loads at startup, and these are committed so a deploy never has to crawl:

- `data/index.json.gz`: page list (URL, title, length, PageRank) and the vocabulary
- `data/postings.bin.gz`: the inverted index itself, as packed binary numbers
- `data/texts.bin.gz`: page text, used only to cut result snippets
- `data/suggest.json.gz`: autocomplete phrases and the top 5 for every prefix

The raw crawl (`data/pages.jsonl`) is not committed. To refresh what is searchable, re-run the crawl and index steps, then commit `data/`.

## How it works

A search engine is four stages. The slow work happens ahead of time (1 and 2) so that answering a query (3) is fast.

| Stage | File | What it does |
| --- | --- | --- |
| 1. Crawl | [src/crawl.js](src/crawl.js) | Start at a few pages, save their text, queue their links, repeat. One polite queue per site. |
| | [src/robots.js](src/robots.js) | Read each site's `robots.txt` and decide which pages we may fetch. |
| 2. Index | [src/index.js](src/index.js) | Build the inverted index: for every word, the list of pages containing it. |
| | [src/pagerank.js](src/pagerank.js) | Score each page's importance from who links to it. |
| 3. Rank | [src/search.js](src/search.js) | Look up the query's words, score each page (BM25 relevance × link boost), sort. |
| 4. Serve | [src/server.js](src/server.js), [src/cli.js](src/cli.js) | Show results in a web page or the terminal. |
| Autocomplete | [src/autocomplete.js](src/autocomplete.js) | Collect popular phrases from page titles, build a trie that caches the top 5 for every prefix, and answer each keystroke with one lookup. |

Shared helpers: [src/tokenize.js](src/tokenize.js) turns text into words (used for both pages and queries), and [src/html.js](src/html.js) pulls title, text and links out of HTML.

## Not built yet

- Stemming, so "crawling" matches "crawler"
- Phrase search (needs word positions in the index)
- Typo correction
- Re-crawling pages that change
- An index that lives on disk instead of being loaded fully into memory
