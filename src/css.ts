// Helpers for the book's own CSS: find @imports, point url(...) at blob URLs, map old -epub- names.

const URL_RE = /url\(\s*(['"]?)(.*?)\1\s*\)/gi;
const IMPORT_RE = /@import\s+(?:url\(\s*)?(['"])(.*?)\1\s*\)?[^;]*;/gi;

export function findImports(css: string): { whole: string; url: string }[] {
  const out: { whole: string; url: string }[] = [];
  IMPORT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = IMPORT_RE.exec(css))) out.push({ whole: m[0], url: m[2] });
  return out;
}

/** Replace every url(...) with whatever `map` returns (or `none` if it returns null). Data URLs are kept. */
export function rewriteUrls(css: string, map: (url: string) => string | null): string {
  return css.replace(URL_RE, (whole, _q: string, url: string) => {
    const u = url.trim();
    if (u.startsWith("data:") || u.startsWith("#")) return whole;
    const r = map(u);
    return r === null ? "none" : `url("${r}")`;
  });
}

/** Old EPUB 2 vendor names that browsers now know without the prefix. */
export function modernizeCss(css: string): string {
  return css
    // [epub|type~=x] is how books select on epub:type; the chapter is shown as HTML, where that attribute is just named "epub:type"
    .replace(/\[\s*(\*|[a-z][\w-]*)\|([a-z][\w-]*)/gi, (_m, ns: string, name: string) => (ns === "*" ? `[${name}` : `[${ns}\\:${name}`))
    .replace(/-epub-(writing-mode|text-orientation|hyphens|text-align-last|word-break)/gi, "$1")
    .replace(/-epub-text-combine\s*:\s*horizontal/gi, "text-combine-upright:all");
}
