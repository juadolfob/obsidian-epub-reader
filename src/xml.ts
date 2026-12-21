// A small, forgiving XML reader for the files an EPUB is made of (container.xml, OPF, NCX, nav).
// It does not need a DOM, so it runs the same in tests, on desktop and on Android.

export interface XNode {
  name: string;          // as written, e.g. "dc:title"
  local: string;         // without prefix, lower-cased: "title"
  attrs: Record<string, string>;
  children: XNode[];
  text: string;          // direct text only
  parent: XNode | null;
}

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", copy: "©", reg: "®",
  mdash: "—", ndash: "–", hellip: "…", lsquo: "‘", rsquo: "’",
  ldquo: "“", rdquo: "”", laquo: "«", raquo: "»", middot: "·", times: "×",
};

export function decodeEntities(s: string): string {
  if (s.indexOf("&") < 0) return s;
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return String.fromCodePoint(code); } catch { return m; }
    }
    return ENTITIES[e] ?? ENTITIES[e.toLowerCase()] ?? m;
  });
}

function localName(name: string): string {
  const i = name.indexOf(":");
  return (i >= 0 ? name.slice(i + 1) : name).toLowerCase();
}

export function parseXml(src: string): XNode {
  const root: XNode = { name: "#root", local: "#root", attrs: {}, children: [], text: "", parent: null };
  let cur = root;
  let i = 0;
  const n = src.length;
  if (src.charCodeAt(0) === 0xfeff) i = 1;
  while (i < n) {
    const lt = src.indexOf("<", i);
    if (lt < 0) { cur.text += decodeEntities(src.slice(i)); break; }
    if (lt > i) cur.text += decodeEntities(src.slice(i, lt));
    i = lt;
    if (src.startsWith("<!--", i)) { const e = src.indexOf("-->", i + 4); i = e < 0 ? n : e + 3; continue; }
    if (src.startsWith("<![CDATA[", i)) {
      const e = src.indexOf("]]>", i + 9);
      cur.text += src.slice(i + 9, e < 0 ? n : e);
      i = e < 0 ? n : e + 3; continue;
    }
    if (src.startsWith("<?", i)) { const e = src.indexOf("?>", i + 2); i = e < 0 ? n : e + 2; continue; }
    if (src.startsWith("<!", i)) {
      // DOCTYPE, possibly with an [internal subset]
      let depth = 0; let j = i + 2;
      for (; j < n; j++) {
        const c = src[j];
        if (c === "[") depth++;
        else if (c === "]") depth--;
        else if (c === ">" && depth <= 0) break;
      }
      i = j + 1; continue;
    }
    if (src[i + 1] === "/") {
      const e = src.indexOf(">", i);
      const name = src.slice(i + 2, e < 0 ? n : e).trim();
      i = e < 0 ? n : e + 1;
      // Close the matching open element; ignore a stray closer.
      let p: XNode | null = cur;
      while (p && p !== root && p.name !== name) p = p.parent;
      if (p && p !== root) cur = p.parent ?? root;
      continue;
    }
    // start tag
    let j = i + 1;
    let quote = "";
    for (; j < n; j++) {
      const c = src[j];
      if (quote) { if (c === quote) quote = ""; }
      else if (c === '"' || c === "'") quote = c;
      else if (c === ">") break;
    }
    let inner = src.slice(i + 1, j);
    i = j + 1;
    const selfClose = inner.endsWith("/");
    if (selfClose) inner = inner.slice(0, -1);
    const m = /^([^\s/>]+)/.exec(inner);
    if (!m) continue;
    const node: XNode = { name: m[1], local: localName(m[1]), attrs: {}, children: [], text: "", parent: cur };
    const attrRe = /([^\s=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
    attrRe.lastIndex = m[0].length;
    let a: RegExpExecArray | null;
    while ((a = attrRe.exec(inner))) node.attrs[a[1]] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? "");
    cur.children.push(node);
    if (!selfClose) cur = node;
  }
  return root;
}

/** First element child of the document. */
export function rootElement(doc: XNode): XNode | null { return doc.children[0] ?? null; }

export function childrenNamed(n: XNode, local: string): XNode[] {
  return n.children.filter((c) => c.local === local);
}

export function firstChild(n: XNode, local: string): XNode | null {
  return n.children.find((c) => c.local === local) ?? null;
}

export function descendants(n: XNode, local: string, out: XNode[] = []): XNode[] {
  for (const c of n.children) {
    if (c.local === local) out.push(c);
    descendants(c, local, out);
  }
  return out;
}

/** Attribute by local name, so "epub:type" is found as "type". Exact (qualified) match wins. */
export function attr(n: XNode, name: string): string | undefined {
  if (name in n.attrs) return n.attrs[name];
  const want = name.toLowerCase();
  for (const k of Object.keys(n.attrs)) if (localName(k) === want) return n.attrs[k];
  return undefined;
}

/** All text inside the node, whitespace collapsed. */
export function textContent(n: XNode): string {
  let s = n.text;
  for (const c of n.children) s += " " + textContent(c);
  return s.replace(/\s+/g, " ").trim();
}
