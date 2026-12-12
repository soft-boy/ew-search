// STAGE 1: THE CRAWLER
// Start at one page, save it, follow its links, repeat. That is all a crawler is.
// The "frontier" is the queue of pages we know about but haven't fetched yet.
//
//   node src/crawl.js <seedUrl> [maxPages=200] [delayMs=250]

import { mkdir, writeFile } from "node:fs/promises";
import { parseHtml } from "./html.js";

const USER_AGENT = "ew-search-bot/0.1 (educational crawler)";

// Decide whether a link is worth crawling, and tidy it so the same page
// always has the same address. Returns null for links we skip.
export function normalizeUrl(href, host) {
  let u;
  try {
    u = new URL(href);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol)) return null; // no mailto:, javascript:, ...
  if (u.hostname !== host) return null; // stay on the seed's site
  if (u.search) return null; // ?query pages are often endless (search results, edit forms)
  if (/:|%3a/i.test(u.pathname)) return null; // wiki-style "Special:", "File:", "Talk:" pages
  if (/\.(png|jpe?g|gif|svg|webp|ico|pdf|zip|css|js|json|xml|mp[34])$/i.test(u.pathname)) return null;
  u.hash = ""; // page#section is the same page
  return u.href;
}

// robots.txt is how a site says "bots, please stay out of here".
// We read the rules for "User-agent: *" and treat each Disallow as a path prefix.
export function parseRobots(txt) {
  const disallowed = [];
  let applies = false;
  let inAgentBlock = false;
  for (const raw of txt.split("\n")) {
    const line = raw.split("#")[0].trim();
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === "user-agent") {
      // consecutive User-agent lines share one group of rules
      applies = inAgentBlock ? applies || value === "*" : value === "*";
      inAgentBlock = true;
    } else {
      inAgentBlock = false;
      // Wildcard rules (* and $) are skipped: they mostly target ?query URLs, which we never fetch.
      if (key === "disallow" && applies && value && !/[*$]/.test(value)) disallowed.push(value);
    }
  }
  return disallowed;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url) {
  return fetch(url, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(10_000) });
}

export async function crawl(seed, { maxPages = 200, delayMs = 250, log = console.log } = {}) {
  const host = new URL(seed).hostname;
  const start = normalizeUrl(seed, host);
  if (!start) throw new Error(`Can't crawl ${seed}`);

  let disallowed = [];
  try {
    const res = await get(new URL("/robots.txt", seed).href);
    if (res.ok) disallowed = parseRobots(await res.text());
  } catch {
    // no robots.txt reachable: nothing is disallowed
  }
  const allowed = (url) => !disallowed.some((prefix) => new URL(url).pathname.startsWith(prefix));

  const frontier = [start]; // pages waiting to be fetched (first in, first out = breadth-first)
  const seen = new Set(frontier); // every URL ever queued, so nothing is queued twice
  const pages = []; // what we keep: { url, title, text, links }
  const saved = new Set(); // canonical URLs already in `pages`
  const aliases = {}; // other addresses that turned out to be an already-known page

  let stop = false;
  process.once("SIGINT", () => (stop = true)); // Ctrl-C: stop early but still save

  while (frontier.length && pages.length < maxPages && !stop) {
    const url = frontier.shift();
    if (!allowed(url)) continue;

    let res;
    try {
      res = await get(url);
    } catch {
      continue; // timeout or network error: skip this page
    }
    await sleep(delayMs); // be polite: never hammer someone's server
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("text/html")) continue;

    const page = parseHtml(await res.text(), res.url);
    const finalUrl = normalizeUrl(page.canonical ?? res.url, host) ?? normalizeUrl(res.url, host);
    if (!finalUrl) continue; // redirected off-site
    if (finalUrl !== url) aliases[url] = finalUrl;
    if (saved.has(finalUrl)) continue; // same page reached through another address
    saved.add(finalUrl);

    const links = [...new Set(page.links.map((l) => normalizeUrl(l, host)).filter(Boolean))];
    pages.push({ url: finalUrl, title: page.title, text: page.text, links });
    log(`${pages.length}/${maxPages}  ${finalUrl}  (${frontier.length} queued)`);

    for (const link of links) {
      if (!seen.has(link)) {
        seen.add(link);
        frontier.push(link);
      }
    }
  }
  return { pages, aliases };
}

if (import.meta.main) {
  const [seed, maxPages = "200", delayMs = "250"] = process.argv.slice(2);
  if (!seed) {
    console.error("usage: node src/crawl.js <seedUrl> [maxPages] [delayMs]");
    process.exit(1);
  }
  const result = await crawl(seed, { maxPages: Number(maxPages), delayMs: Number(delayMs) });
  await mkdir("data", { recursive: true });
  await writeFile("data/pages.json", JSON.stringify(result));
  console.log(`Saved ${result.pages.length} pages to data/pages.json`);
}
