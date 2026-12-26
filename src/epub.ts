// Reads the structure of an EPUB 2 or 3: container, package (OPF), spine, contents (nav or NCX), cover, metadata.
// Pure: it only needs something that can read files by name, so it is easy to test.

import { attr, childrenNamed, descendants, firstChild, parseXml, rootElement, textContent } from "./xml.ts";
import type { XNode } from "./xml.ts";
import { normalizePath, resolveHref, safeDecode } from "./paths.ts";
import { decodeText } from "./text.ts";

export interface EpubSource {
  has(path: string): boolean;
  size(path: string): number;
  read(path: string): Promise<Uint8Array>;
}

export class DrmError extends Error {}
export class EpubError extends Error {}

export interface ManifestItem {
  id: string;
  path: string;          // full path inside the zip
  mediaType: string;
  properties: string[];
}

export interface SpineItem extends ManifestItem {
  index: number;
  linear: boolean;
  size: number;          // uncompressed bytes, used to weigh chapters in the percent
  fixedLayout: boolean;
}

export interface TocItem {
  label: string;
  path: string;          // chapter file
  fragment: string;
  spineIndex: number;
  depth: number;
}

export interface Landmark { type: string; label: string; path: string; fragment: string; spineIndex: number; }

export interface EpubMeta {
  title: string;
  creators: string[];
  language: string;
  identifier: string;    // the book's unique identifier
  publisher: string;
  date: string;
  description: string;
}

export type Obfuscation = "idpf" | "adobe";

export interface EpubBook {
  version: string;
  opfPath: string;
  meta: EpubMeta;
  manifest: Map<string, ManifestItem>;   // by path
  spine: SpineItem[];
  toc: TocItem[];
  landmarks: Landmark[];
  coverPath: string | null;
  direction: "ltr" | "rtl" | "auto";
  fixedLayout: boolean;
  obfuscated: Map<string, Obfuscation>;  // font files that need un-scrambling
}

const FONT_OBFUSCATION: Record<string, Obfuscation> = {
  "http://www.idpf.org/2008/embedding": "idpf",
  "http://ns.adobe.com/pdf/enc#RC": "adobe",
};

async function text(src: EpubSource, path: string): Promise<string> {
  return decodeText(await src.read(path));
}

/** Many books do not say which picture is the cover, but show it on their first page. */
async function firstPicture(src: EpubSource, first: SpineItem, manifest: Map<string, ManifestItem>): Promise<string | null> {
  if (first.mediaType.startsWith("image/")) return first.path;
  if (first.size > 100_000 || !src.has(first.path)) return null;
  const m = /<(?:\w+:)?(?:img|image)\b[^>]*?\s(?:src|xlink:href|href)\s*=\s*["']([^"']+)["']/i.exec(await text(src, first.path));
  const path = m ? resolveHref(first.path, m[1]).path : "";
  const picture = manifest.get(path)?.mediaType.startsWith("image/") || /\.(jpe?g|png|gif|webp|svg)$/i.test(path);
  return picture && src.has(path) ? path : null;
}

async function readEncryption(src: EpubSource): Promise<Map<string, Obfuscation>> {
  const out = new Map<string, Obfuscation>();
  if (!src.has("META-INF/encryption.xml")) return out;
  const root = rootElement(parseXml(await text(src, "META-INF/encryption.xml")));
  if (!root) return out;
  for (const enc of descendants(root, "encrypteddata")) {
    const method = descendants(enc, "encryptionmethod")[0];
    const algorithm = method ? attr(method, "Algorithm") ?? "" : "";
    const uri = descendants(enc, "cipherreference")[0];
    const target = uri ? attr(uri, "URI") : undefined;
    const kind = FONT_OBFUSCATION[algorithm];
    if (!kind) throw new DrmError("This book is protected by DRM (copy protection), so it cannot be opened here.");
    if (target) out.set(normalizePath(safeDecode(target)), kind);
  }
  return out;
}

function propsOf(s: string | undefined): string[] {
  return (s ?? "").split(/\s+/).filter(Boolean);
}

export async function loadEpub(src: EpubSource): Promise<EpubBook> {
  if (!src.has("META-INF/container.xml")) throw new EpubError("This is not an EPUB: META-INF/container.xml is missing.");
  const obfuscated = await readEncryption(src);

  const container = rootElement(parseXml(await text(src, "META-INF/container.xml")));
  const rootfile = container ? descendants(container, "rootfile")[0] : undefined;
  const opfPath = rootfile ? normalizePath(safeDecode(attr(rootfile, "full-path") ?? "")) : "";
  if (!opfPath || !src.has(opfPath)) throw new EpubError("This EPUB has no package (OPF) file.");

  const pkg = rootElement(parseXml(await text(src, opfPath)));
  if (!pkg || pkg.local !== "package") throw new EpubError("The EPUB package file is not valid.");
  const version = attr(pkg, "version") ?? "2.0";

  // --- metadata
  const metaEl = firstChild(pkg, "metadata");
  const dc = (name: string): string[] =>
    metaEl ? childrenNamed(metaEl, name).map((n) => textContent(n)).filter(Boolean) : [];
  const metaTags = metaEl ? childrenNamed(metaEl, "meta") : [];
  const uniqueId = attr(pkg, "unique-identifier");
  let identifier = "";
  if (metaEl) {
    const ids = childrenNamed(metaEl, "identifier");
    const chosen = ids.find((n) => attr(n, "id") === uniqueId) ?? ids[0];
    identifier = chosen ? textContent(chosen) : "";
  }
  const meta: EpubMeta = {
    title: dc("title")[0] ?? "",
    creators: dc("creator"),
    language: dc("language")[0] ?? "",
    identifier,
    publisher: dc("publisher")[0] ?? "",
    date: dc("date")[0] ?? "",
    description: dc("description")[0] ?? "",
  };

  // --- manifest
  const manifest = new Map<string, ManifestItem>();
  const byId = new Map<string, ManifestItem>();
  const manifestEl = firstChild(pkg, "manifest");
  for (const it of manifestEl ? childrenNamed(manifestEl, "item") : []) {
    const href = attr(it, "href");
    const id = attr(it, "id");
    if (!href || !id) continue;
    const item: ManifestItem = {
      id,
      path: resolveHref(opfPath, href).path,
      mediaType: attr(it, "media-type") ?? "",
      properties: propsOf(attr(it, "properties")),
    };
    manifest.set(item.path, item);
    byId.set(id, item);
  }

  // --- spine
  const spineEl = firstChild(pkg, "spine");
  const ppd = spineEl ? attr(spineEl, "page-progression-direction") : undefined;
  const direction: EpubBook["direction"] = ppd === "rtl" ? "rtl" : ppd === "ltr" ? "ltr" : "auto";
  const globalFixed = metaTags.some((m) => attr(m, "property") === "rendition:layout" && textContent(m) === "pre-paginated")
    || metaTags.some((m) => attr(m, "name") === "fixed-layout" && attr(m, "content") === "true");
  const spine: SpineItem[] = [];
  for (const ref of spineEl ? childrenNamed(spineEl, "itemref") : []) {
    const item = byId.get(attr(ref, "idref") ?? "");
    if (!item) continue;
    const props = [...item.properties, ...propsOf(attr(ref, "properties"))];
    let fixed = globalFixed;
    if (props.includes("rendition:layout-pre-paginated")) fixed = true;
    if (props.includes("rendition:layout-reflowable")) fixed = false;
    spine.push({
      ...item,
      properties: props,
      index: spine.length,
      linear: attr(ref, "linear") !== "no",
      size: Math.max(1, src.size(item.path)),
      fixedLayout: fixed,
    });
  }
  if (spine.length === 0) throw new EpubError("This EPUB has no readable chapters.");
  const spineByPath = new Map(spine.map((s) => [s.path, s.index]));

  // --- cover
  let coverPath: string | null = null;
  const coverItem = [...manifest.values()].find((m) => m.properties.includes("cover-image"));
  if (coverItem) coverPath = coverItem.path;
  if (!coverPath) {
    const m = metaTags.find((x) => attr(x, "name") === "cover");
    const it = m ? byId.get(attr(m, "content") ?? "") : undefined;
    if (it && it.mediaType.startsWith("image/")) coverPath = it.path;
  }
  if (!coverPath) {
    const it = byId.get("cover") ?? byId.get("cover-image");
    if (it && it.mediaType.startsWith("image/")) coverPath = it.path;
  }

  // --- contents and landmarks
  const toRef = (basePath: string, href: string) => {
    const r = resolveHref(basePath, href);
    return { path: r.path, fragment: r.fragment, spineIndex: spineByPath.get(r.path) ?? -1 };
  };
  let toc: TocItem[] = [];
  let landmarks: Landmark[] = [];
  const navItem = [...manifest.values()].find((m) => m.properties.includes("nav"));
  if (navItem && src.has(navItem.path)) {
    try {
      const r = readNav(parseXml(await text(src, navItem.path)), navItem.path, toRef);
      toc = r.toc; landmarks = r.landmarks;
    } catch { /* fall through to NCX */ }
  }
  if (toc.length === 0) {
    const ncxId = spineEl ? attr(spineEl, "toc") : undefined;
    const ncx = (ncxId ? byId.get(ncxId) : undefined) ?? [...manifest.values()].find((m) => m.mediaType === "application/x-dtbncx+xml");
    if (ncx && src.has(ncx.path)) {
      try { toc = readNcx(parseXml(await text(src, ncx.path)), ncx.path, toRef); } catch { /* none */ }
    }
  }
  if (toc.length === 0) {
    toc = spine.filter((s) => s.linear).map((s, i) => ({ label: `Section ${i + 1}`, path: s.path, fragment: "", spineIndex: s.index, depth: 0 }));
  }
  if (landmarks.length === 0) {
    const guide = firstChild(pkg, "guide");
    for (const ref of guide ? childrenNamed(guide, "reference") : []) {
      const href = attr(ref, "href");
      if (!href) continue;
      landmarks.push({ type: attr(ref, "type") ?? "", label: attr(ref, "title") ?? "", ...toRef(opfPath, href) });
    }
    landmarks = landmarks.filter((l) => l.spineIndex >= 0);
  }

  if (!coverPath && spine.length) coverPath = await firstPicture(src, spine[0], manifest);
  return { version, opfPath, meta, manifest, spine, toc, landmarks, coverPath, direction, fixedLayout: globalFixed, obfuscated };
}

type RefFn = (base: string, href: string) => { path: string; fragment: string; spineIndex: number };

function readNav(doc: XNode, navPath: string, toRef: RefFn): { toc: TocItem[]; landmarks: Landmark[] } {
  const navs = descendants(rootElement(doc) ?? doc, "nav");
  const typeOf = (n: XNode) => attr(n, "type") ?? attr(n, "role") ?? "";
  const tocNav = navs.find((n) => /\btoc\b/.test(typeOf(n))) ?? navs.find((n) => !/landmarks|page-list/.test(typeOf(n)));
  const toc: TocItem[] = [];
  const walk = (ol: XNode, depth: number) => {
    for (const li of childrenNamed(ol, "li")) {
      const link = li.children.find((c) => c.local === "a" || c.local === "span");
      const href = link ? attr(link, "href") : undefined;
      const label = link ? textContent(link) : "";
      if (link && href && label) {
        const ref = toRef(navPath, href);
        if (ref.spineIndex >= 0) toc.push({ label, ...ref, depth });
      }
      for (const sub of childrenNamed(li, "ol")) walk(sub, depth + 1);
    }
  };
  const top = tocNav ? childrenNamed(tocNav, "ol")[0] ?? descendants(tocNav, "ol")[0] : undefined;
  if (top) walk(top, 0);

  const landmarks: Landmark[] = [];
  const lm = navs.find((n) => /landmarks/.test(typeOf(n)));
  if (lm) {
    for (const a of descendants(lm, "a")) {
      const href = attr(a, "href");
      if (!href) continue;
      const ref = toRef(navPath, href);
      if (ref.spineIndex >= 0) landmarks.push({ type: attr(a, "type") ?? "", label: textContent(a), ...ref });
    }
  }
  return { toc, landmarks };
}

function readNcx(doc: XNode, ncxPath: string, toRef: RefFn): TocItem[] {
  const out: TocItem[] = [];
  const map = descendants(rootElement(doc) ?? doc, "navmap")[0];
  const walk = (parent: XNode, depth: number) => {
    for (const p of childrenNamed(parent, "navpoint")) {
      const labelEl = firstChild(p, "navlabel");
      const label = labelEl ? textContent(labelEl) : "";
      const content = firstChild(p, "content");
      const src = content ? attr(content, "src") : undefined;
      if (src && label) {
        const ref = toRef(ncxPath, src);
        if (ref.spineIndex >= 0) out.push({ label, ...ref, depth });
      }
      walk(p, depth + 1);
    }
  };
  if (map) walk(map, 0);
  return out;
}

/** Title for the chapter the reader is in: the last contents entry before this chapter, or the first entry that points into it. */
export function chapterTitle(book: EpubBook, spineIndex: number): string {
  const inside = book.toc.find((t) => t.spineIndex === spineIndex);
  if (inside) return inside.label;
  let title = "";
  for (const t of book.toc) if (t.spineIndex < spineIndex) title = t.label;
  return title;
}
