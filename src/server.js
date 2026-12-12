// STAGE 4: THE WEB PAGE
// A tiny web server with two addresses:
//   /?q=your+query      the search page and its results
//   /suggest?q=bla      autocomplete suggestions for what has been typed so far, as JSON
//
//   node src/server.js      then open http://localhost:4000
//
// Styling comes from daisyUI (ready-made components on top of Tailwind CSS),
// loaded from a CDN so there is still nothing to install or build.

import { createServer } from "node:http";
import { loadSuggestions } from "./autocomplete.js";
import { loadIndex, search } from "./search.js";
import { tokenize } from "./tokenize.js";

const PORT = Number(process.env.PORT ?? 4000);
const index = await loadIndex();
const suggest = await loadSuggestions().catch(() => () => []); // no suggestions file: search still works

// Anything from a page or the user must be escaped before going into our HTML.
const escapeHtml = (s) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function bold(snippet, words) {
  const safe = escapeHtml(snippet);
  return words.length ? safe.replace(new RegExp(`\\b(${words.join("|")})\\w*`, "gi"), "<b>$&</b>") : safe;
}

// Runs in the browser. On every keystroke it asks /suggest for completions
// and shows them under the box, without reloading the page.
const AUTOCOMPLETE_SCRIPT = `
const input = document.querySelector("#q");
const list = document.querySelector("#suggestions");
let options = [];   // suggestions currently shown
let active = -1;    // which one the arrow keys have highlighted
let request;        // the lookup in flight, so a slow old answer can't overwrite a newer one

function show(typed, suggestions) {
  options = suggestions;
  active = -1;
  list.replaceChildren(...suggestions.map((text, i) => {
    const item = document.createElement("li");
    const link = document.createElement("a");
    // Like Google: what you typed stays plain, the suggested completion is bold.
    const shared = text.startsWith(typed) ? typed.length : 0;
    const rest = document.createElement("b");
    rest.textContent = text.slice(shared);
    const label = document.createElement("span"); // one piece, so the menu adds no gap inside the phrase
    label.style.whiteSpace = "pre";
    label.append(text.slice(0, shared), rest);
    link.append(label);
    link.addEventListener("mousedown", (event) => { event.preventDefault(); choose(i); });
    item.append(link);
    return item;
  }));
  list.hidden = !suggestions.length;
}

function choose(i) {
  input.value = options[i];
  input.form.submit();
}

input.addEventListener("input", async () => {
  request?.abort();
  const typed = input.value.toLowerCase().trimStart();
  if (!typed) return show("", []);
  request = new AbortController();
  try {
    const response = await fetch("/suggest?q=" + encodeURIComponent(typed), { signal: request.signal });
    show(typed, await response.json());
  } catch {}
});

input.addEventListener("keydown", (event) => {
  if (event.key === "Escape") return show("", []);
  if (!options.length || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
  event.preventDefault();
  active = (active + (event.key === "ArrowDown" ? 1 : -1) + options.length + 1) % (options.length + 1);
  if (active === options.length) active = -1; // one step past the end returns to the box
  [...list.children].forEach((item, i) => item.firstChild.classList.toggle("menu-active", i === active));
  if (active >= 0) input.value = options[active];
});

input.addEventListener("blur", () => show("", []));
`;

function render(query) {
  const started = performance.now();
  const results = query ? search(index, query) : [];
  const ms = (performance.now() - started).toFixed(1);
  const words = tokenize(query);
  const home = !query;

  const list = results
    .map(
      (r) => `
      <li>
        <cite class="block truncate text-sm not-italic text-base-content/60">${escapeHtml(r.url)}</cite>
        <a class="link link-primary link-hover text-xl" href="${escapeHtml(r.url)}">${escapeHtml(r.title)}</a>
        <p class="mt-1 text-sm text-base-content/70 [overflow-wrap:anywhere]">${bold(r.snippet, words)}</p>
      </li>`,
    )
    .join("");
  const status = query
    ? `<p class="mt-4 text-sm text-base-content/60">${results.length} results in ${ms} ms, from ${index.docs.length.toLocaleString("en")} pages</p>`
    : "";
  const empty =
    query && !results.length
      ? `<div role="alert" class="alert mt-6">No pages match <b>${escapeHtml(query)}</b>. Try fewer or different words.</div>`
      : "";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${query ? escapeHtml(query) + " - " : ""}ew-search</title>
<link href="https://cdn.jsdelivr.net/npm/daisyui@5" rel="stylesheet" type="text/css">
<script src="https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4"></script>
</head>
<body class="min-h-screen bg-base-100 text-base-content">
<main class="mx-auto max-w-2xl px-5 ${home ? "pt-[22vh]" : "pt-8"} pb-16">
  <h1 class="${home ? "mb-6 text-center text-5xl" : "mb-4 text-2xl"} font-bold">
    <a href="/">ew-search</a>
  </h1>
  <form action="/" class="relative flex gap-2">
    <label class="input input-lg grow rounded-full">
      <svg class="h-5 w-5 opacity-50" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>
      <input id="q" type="search" name="q" value="${escapeHtml(query)}" autocomplete="off"
        placeholder="Search ${index.docs.length.toLocaleString("en")} pages" aria-label="Search" ${home ? "autofocus" : ""}>
    </label>
    <button class="btn btn-primary btn-lg rounded-full">Search</button>
    <ul id="suggestions" hidden class="menu absolute left-0 right-0 top-full z-10 mt-2 w-full rounded-box border border-base-300 bg-base-100 shadow-lg"></ul>
  </form>
  ${status}
  ${empty}
  <ol class="mt-6 space-y-7">${list}</ol>
</main>
<script>${AUTOCOMPLETE_SCRIPT}</script>
</body>
</html>`;
}

createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  const query = (url.searchParams.get("q") ?? "").slice(0, 200);

  if (url.pathname === "/suggest") {
    // Suggestions for a prefix rarely change, so the browser may reuse an
    // answer for an hour instead of asking again.
    res.writeHead(200, { "content-type": "application/json", "cache-control": "public, max-age=3600" });
    res.end(JSON.stringify(suggest(query)));
  } else if (url.pathname === "/") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(render(query.trim()));
  } else {
    res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
  }
}).listen(PORT, () => console.log(`ew-search is running at http://localhost:${PORT}`));
