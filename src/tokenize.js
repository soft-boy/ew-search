// Tokenizing turns raw text into the "words" the engine actually matches on.
// The page text and the user's query MUST go through the same function,
// otherwise "Café" in a page would never match "cafe" in a query.

// Words so common they say nothing about what a page is about.
export const STOPWORDS = new Set(
  "a an and are as at be but by for from has have in is it its of on or that the this to was were will with".split(" "),
);

export function tokenize(text) {
  const words = text
    .toLowerCase()
    .normalize("NFKD") // split "é" into "e" + accent mark...
    .replace(/[̀-ͯ]/g, "") // ...then drop the accent mark
    .match(/[a-z0-9]+/g);
  return (words ?? []).filter((w) => w.length > 1 && !STOPWORDS.has(w));
}
