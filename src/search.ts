// Search inside the book. Pure text functions; the view feeds them each chapter's text.

export interface Match { index: number; length: number; }

function escapeRe(s: string): string { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

/** Case-insensitive; any run of spaces in the query matches any run of whitespace in the text. */
export function findMatches(text: string, query: string, max = 1000): Match[] {
  const q = query.trim();
  if (!q) return [];
  const re = new RegExp(q.split(/\s+/).map(escapeRe).join("\\s+"), "gi");
  const out: Match[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) && out.length < max) {
    if (m[0].length === 0) { re.lastIndex++; continue; }
    out.push({ index: m.index, length: m[0].length });
  }
  return out;
}

export interface Snippet { before: string; match: string; after: string; }

export function snippet(text: string, m: Match, radius = 40): Snippet {
  const flat = (s: string) => s.replace(/\s+/g, " ");
  const start = Math.max(0, m.index - radius);
  const end = Math.min(text.length, m.index + m.length + radius);
  return {
    before: (start > 0 ? "…" : "") + flat(text.slice(start, m.index)).replace(/^\s+/, ""),
    match: flat(text.slice(m.index, m.index + m.length)),
    after: flat(text.slice(m.index + m.length, end)).replace(/\s+$/, "") + (end < text.length ? "…" : ""),
  };
}
