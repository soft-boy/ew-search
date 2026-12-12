// STAGE 4: THE WEB PAGE
// A tiny web server: a search box, and a results page for /?q=your+query.
//
//   node src/server.js      then open http://localhost:4000

import { createServer } from "node:http";
import { loadIndex, search } from "./search.js";
import { tokenize } from "./tokenize.js";

const PORT = Number(process.env.PORT ?? 4000);
const index = await loadIndex();

// Anything from a page or the user must be escaped before going into our HTML.
const escapeHtml = (s) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function bold(snippet, words) {
  const safe = escapeHtml(snippet);
  return words.length ? safe.replace(new RegExp(`\\b(${words.join("|")})\\w*`, "gi"), "<b>$&</b>") : safe;
}

function render(query) {
  const started = performance.now();
  const results = query ? search(index, query) : [];
  const ms = (performance.now() - started).toFixed(1);
  const words = tokenize(query);

  const list = results
    .map(
      (r) => `
      <li>
        <cite>${escapeHtml(r.url)}</cite>
        <a href="${escapeHtml(r.url)}">${escapeHtml(r.title)}</a>
        <p>${bold(r.snippet, words)}</p>
      </li>`,
    )
    .join("");
  const status = query
    ? `<p class="status">${results.length} results in ${ms} ms, from ${index.docs.length} pages</p>`
    : "";

  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${query ? escapeHtml(query) + " - " : ""}ew-search</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; max-width: 680px; margin: ${query ? "32px" : "22vh"} auto 64px; padding: 0 20px; color: #202124; }
  h1 { font-size: ${query ? "24px" : "48px"}; text-align: ${query ? "left" : "center"}; margin: 0 0 16px; }
  h1 a { color: inherit; text-decoration: none; }
  form { display: flex; gap: 8px; }
  input { flex: 1; font: inherit; padding: 10px 16px; border: 1px solid #dadce0; border-radius: 24px; }
  button { font: inherit; padding: 10px 20px; border: 0; border-radius: 24px; background: #1a73e8; color: #fff; cursor: pointer; }
  .status { color: #70757a; font-size: 14px; }
  ol { list-style: none; padding: 0; }
  li { margin: 0 0 28px; }
  cite { display: block; font-style: normal; font-size: 13px; color: #4d5156; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  li a { font-size: 20px; color: #1a0dab; text-decoration: none; }
  li a:hover { text-decoration: underline; }
  li p { margin: 4px 0 0; font-size: 14px; color: #4d5156; overflow-wrap: anywhere; }
</style>
<h1><a href="/">ew-search</a></h1>
<form action="/">
  <input name="q" value="${escapeHtml(query)}" placeholder="Search ${index.docs.length} pages" autofocus>
  <button>Search</button>
</form>
${status}
<ol>${list}</ol>
</html>`;
}

createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname !== "/") {
    res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
    return;
  }
  const query = (url.searchParams.get("q") ?? "").trim().slice(0, 200);
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(render(query));
}).listen(PORT, () => console.log(`ew-search is running at http://localhost:${PORT}`));
