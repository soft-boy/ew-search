// Pulls the three things a search engine wants out of a page's HTML:
// its title, its readable text, and the links it points to.
// Regexes are good enough for learning; a real engine uses a proper HTML parser.

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

// "&amp;" -> "&", "&#8217;" -> "’"
export function decodeEntities(s) {
  return s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (_, e) => {
    if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? " ";
    const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
  });
}

export function parseHtml(html, baseUrl) {
  const title = decodeEntities(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "")
    .replace(/\s+/g, " ")
    .trim();

  // Many pages are served at several addresses. <link rel="canonical"> is the
  // page telling us its one "real" address, so we don't index it twice.
  const canonical =
    /<link[^>]*rel=["']canonical["'][^>]*href=["']([^"']+)["']/i.exec(html)?.[1] ??
    /<link[^>]*href=["']([^"']+)["'][^>]*rel=["']canonical["']/i.exec(html)?.[1] ??
    null;

  // Prefer <main>: it skips site-wide menus that would otherwise be indexed
  // (and linked) on every single page.
  const main =
    /<main[\s>][\s\S]*<\/main>/i.exec(html)?.[0] ?? /<body[\s>][\s\S]*<\/body>/i.exec(html)?.[0] ?? html;

  const links = [];
  for (const m of main.matchAll(/<a\s[^>]*?href\s*=\s*["']([^"']+)["']/gi)) {
    try {
      links.push(new URL(decodeEntities(m[1]), baseUrl).href); // relative -> absolute
    } catch {
      // not a valid URL, ignore
    }
  }

  const text = decodeEntities(
    main
      .replace(/<(script|style|noscript|svg|nav|footer)[\s>][\s\S]*?<\/\1>/gi, " ") // invisible / boilerplate
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<[^>]+>/g, " "), // every remaining tag
  )
    .replace(/\s+/g, " ")
    .trim();

  return { title, canonical, text, links };
}
