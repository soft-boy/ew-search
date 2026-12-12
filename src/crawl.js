// STAGE 1: THE CRAWLER
// Start at a few pages, save them, follow their links, repeat.
// The "frontier" is every page we know about but haven't fetched yet.
//
// Crawling many sites adds one big rule: be polite to each of them.
// So the frontier is one queue PER SITE, and each site is visited at most
// once every `delayMs` (or slower, if its robots.txt asks). Speed comes from
// talking to many different sites at the same time, never from hurrying one.
//
//   node src/crawl.js [--minutes 30] [--per-host 500] [--workers 32] <seedUrl> [<seedUrl> ...]

import { createWriteStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { parseHtml } from "./html.js";
import { ALLOW_ALL, isAllowed, parseRobots } from "./robots.js";

const BOT = "ew-search-bot";
const USER_AGENT = `${BOT}/0.2 (educational crawler)`;
const MAX_TEXT = 20_000; // characters of text kept per page
const MAX_LINKS = 300; // links kept per page

// Decide whether a link is worth crawling, and tidy it so the same page
// always has the same address. Returns null for links we skip.
export function normalizeUrl(href) {
  let u;
  try {
    u = new URL(href);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol)) return null; // no mailto:, javascript:, ...
  if (u.username || u.port) return null;
  if (u.search) return null; // ?query pages are often endless (search results, calendars, edit forms)
  if (/:|%3a/i.test(u.pathname)) return null; // wiki-style "Special:", "File:", "Talk:" pages
  if (/\.(png|jpe?g|gif|svg|webp|ico|pdf|zip|gz|css|js|json|xml|rss|mp[34]|avi|mov|exe|dmg)$/i.test(u.pathname)) return null;
  u.protocol = "https:"; // http and https versions are the same page
  u.hash = ""; // page#section is the same page
  return u.href.length <= 200 ? u.href : null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Page redirects are handled by us ("manual") so the new address gets its own
// robots.txt check. For robots.txt itself we let fetch follow them.
function get(url, redirect = "manual") {
  return fetch(url, {
    headers: { "user-agent": USER_AGENT, accept: "text/html,text/plain" },
    redirect,
    signal: AbortSignal.timeout(10_000),
  });
}

// onPage(page) is called for every page kept. Returns { count, hosts, aliases }.
export async function crawl(seeds, options = {}) {
  const { minutes = 30, perHost = 500, workers = 32, delayMs = 1000, maxPages = Infinity, onPage, log = console.log } = options;
  const deadline = Date.now() + minutes * 60_000;

  const sites = new Map(); // hostname -> that site's queue and politeness state
  const waiting = new Set(); // sites that currently have something queued
  const seen = new Set(); // every URL ever queued, so nothing is queued twice
  const saved = new Set(); // URLs already kept
  const aliases = {}; // other addresses that turned out to be an already-known page
  let count = 0;
  let inFlight = 0;
  let stop = false;
  process.once("SIGINT", () => (stop = true)); // Ctrl-C: stop early but still save

  function siteFor(url) {
    const host = new URL(url).hostname;
    if (!sites.has(host)) {
      sites.set(host, { host, queue: [], busy: false, nextAt: 0, taken: 0, delay: delayMs, robots: null });
    }
    return sites.get(host);
  }

  function enqueue(url, depth) {
    if (seen.has(url)) return;
    const site = siteFor(url);
    if (site.dead || site.taken >= perHost) return; // enough from this site already
    seen.add(url);
    site.taken++;
    site.queue.push({ url, depth });
    waiting.add(site);
  }

  // Of the sites that are allowed another request right now, take the one
  // whose next page is closest to the seeds (breadth-first across the web).
  function pickSite() {
    const now = Date.now();
    let best = null;
    for (const site of waiting) {
      if (site.busy || site.nextAt > now) continue;
      if (!best || site.queue[0].depth < best.queue[0].depth) best = site;
    }
    return best;
  }

  async function loadRobots(site) {
    try {
      const res = await get(`https://${site.host}/robots.txt`, "follow");
      if (res.ok) site.robots = parseRobots(await res.text(), BOT);
      else if (res.status >= 400 && res.status < 500) site.robots = ALLOW_ALL; // no robots.txt = no restrictions
      else site.dead = true; // server error: we can't know the rules, so stay out
    } catch {
      site.dead = true;
    }
    if (site.dead) {
      site.queue.length = 0;
      waiting.delete(site);
    } else {
      site.delay = Math.max(delayMs, site.robots.crawlDelay * 1000);
    }
  }

  // Make one request to this site. Returns false if no request was needed.
  async function visit(site) {
    if (!site.robots) {
      await loadRobots(site);
      return true;
    }
    const { url, depth } = site.queue.shift();
    if (!site.queue.length) waiting.delete(site);
    if (!isAllowed(site.robots, new URL(url).pathname)) return false;

    let res;
    try {
      res = await get(url);
    } catch {
      return true; // timeout or network error
    }
    if (res.status >= 300 && res.status < 400) {
      const target = normalizeUrl(new URL(res.headers.get("location") ?? "", url).href);
      if (target && target !== url) {
        aliases[url] = target;
        enqueue(target, depth);
      }
      return true;
    }
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("text/html")) return true;
    if (Number(res.headers.get("content-length") ?? 0) > 5_000_000) return true;

    const html = await res.text();
    const lang = /<html[^>]*\slang=["']?([a-z]+)/i.exec(html)?.[1].toLowerCase();
    if (lang && lang !== "en") return true; // our tokenizer only understands English-style text
    // Pages can opt out individually too: <meta name="robots" content="noindex, nofollow">
    const meta = (/<meta[^>]*name=["']robots["'][^>]*>/i.exec(html)?.[0] ?? "").toLowerCase();

    const page = parseHtml(html, url);
    const canonical = page.canonical ? normalizeUrl(page.canonical) : null;
    const finalUrl = canonical && new URL(canonical).hostname === site.host ? canonical : url;
    if (finalUrl !== url) aliases[url] = finalUrl;
    if (saved.has(finalUrl)) return true; // same page reached through another address
    saved.add(finalUrl);
    seen.add(finalUrl);

    const links = meta.includes("nofollow")
      ? []
      : [...new Set(page.links.map(normalizeUrl).filter(Boolean))].slice(0, MAX_LINKS);
    if (!meta.includes("noindex") && page.text.length >= 200 && count < maxPages) {
      count++;
      await onPage?.({ url: finalUrl, title: page.title.slice(0, 200), text: page.text.slice(0, MAX_TEXT), links });
    }
    for (const link of links) enqueue(link, depth + 1);
    return true;
  }

  const finished = () => stop || Date.now() > deadline || count >= maxPages;

  async function worker() {
    while (!finished()) {
      const site = pickSite();
      if (!site) {
        if (!inFlight && !waiting.size) return; // nothing left anywhere
        await sleep(50);
        continue;
      }
      site.busy = true;
      inFlight++;
      try {
        const requested = await visit(site);
        site.nextAt = requested ? Date.now() + site.delay : 0;
      } catch {
        site.nextAt = Date.now() + site.delay;
      } finally {
        site.busy = false;
        inFlight--;
      }
    }
  }

  for (const seed of seeds) {
    const url = normalizeUrl(seed);
    if (!url) throw new Error(`Can't crawl ${seed}`);
    enqueue(url, 0);
  }
  const started = Date.now();
  const progress = setInterval(() => {
    const mins = ((Date.now() - started) / 60_000).toFixed(1);
    log(`${mins} min  ${count} pages kept  ${sites.size} sites seen  ${waiting.size} sites with pages queued`);
  }, 15_000);
  await Promise.all(Array.from({ length: workers }, worker));
  clearInterval(progress);

  return { count, hosts: sites.size, aliases };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const options = {};
  const seeds = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--minutes") options.minutes = Number(args[++i]);
    else if (args[i] === "--per-host") options.perHost = Number(args[++i]);
    else if (args[i] === "--workers") options.workers = Number(args[++i]);
    else if (args[i] === "--max-pages") options.maxPages = Number(args[++i]);
    else seeds.push(args[i]);
  }
  if (!seeds.length) {
    console.error("usage: node src/crawl.js [--minutes 30] [--per-host 500] [--workers 32] <seedUrl> [<seedUrl> ...]");
    process.exit(1);
  }

  // One page per line (JSON Lines), written as we go so nothing is held in memory.
  await mkdir("data", { recursive: true });
  const out = createWriteStream("data/pages.jsonl");
  const perSite = new Map();
  const result = await crawl(seeds, {
    ...options,
    async onPage(page) {
      const host = new URL(page.url).hostname;
      perSite.set(host, (perSite.get(host) ?? 0) + 1);
      if (!out.write(JSON.stringify(page) + "\n")) await once(out, "drain");
    },
  });
  out.end();
  await once(out, "finish");
  await writeFile("data/aliases.json", JSON.stringify(result.aliases));

  console.log(`Saved ${result.count} pages from ${perSite.size} sites to data/pages.jsonl`);
  const top = [...perSite].sort((a, b) => b[1] - a[1]).slice(0, 15);
  console.log(top.map(([host, n]) => `  ${n}  ${host}`).join("\n"));
}
