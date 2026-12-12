# ew-search

A small search engine built to learn how search engines work. Plain Node.js (24+), no dependencies.

## Run it

```bash
npm run crawl -- https://en.wikipedia.org/wiki/Search_engine 200   # fetch 200 pages into data/pages.json
npm run index                                                      # build data/index.json
npm run search -- "web crawler"                                    # search in the terminal
npm run serve                                                      # search box at http://localhost:4000
npm test
```

The crawler stays on the seed's site, obeys `robots.txt`, and waits 250 ms between requests.

## Deploy

[render.yaml](render.yaml) describes a free Render web service. The crawled pages and the index in `data/` are committed, so the server starts without crawling. To refresh what is searchable, re-run the crawl and index steps, then commit `data/`.

The page text in `data/` comes from Wikipedia and is licensed [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/); every search result links to its source article.

## How it works

A search engine is four stages. The slow work happens ahead of time (1 and 2) so that answering a query (3) is fast.

| Stage | File | What it does |
| --- | --- | --- |
| 1. Crawl | [src/crawl.js](src/crawl.js) | Start at one page, save its text, queue its links, repeat. |
| 2. Index | [src/index.js](src/index.js) | Build the inverted index: for every word, the list of pages containing it. |
| | [src/pagerank.js](src/pagerank.js) | Score each page's importance from who links to it. |
| 3. Rank | [src/search.js](src/search.js) | Look up the query's words, score each page (BM25 relevance × link boost), sort. |
| 4. Serve | [src/server.js](src/server.js), [src/cli.js](src/cli.js) | Show results in a web page or the terminal. |

Shared helpers: [src/tokenize.js](src/tokenize.js) turns text into words (used for both pages and queries), and [src/html.js](src/html.js) pulls title, text and links out of HTML.

## Not built yet

- Stemming, so "crawling" matches "crawler"
- Phrase search (needs word positions in the index)
- Typo correction
- Crawling many sites at once, and re-crawling pages that change
- An index that lives on disk instead of being loaded fully into memory
