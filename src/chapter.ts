// Turns one spine item of the book into a safe, self-contained HTML string for the sandboxed frame.
// The book's own HTML and CSS are kept; images, fonts and CSS files are read from the zip and given blob: URLs.
// This file needs a browser (DOMParser, Blob); the pure helpers it uses are tested elsewhere.

import type { EpubBook, SpineItem } from "./epub.ts";
import type { ZipReader } from "./zip.ts";
import { isExternal, isFontPath, mimeFromPath, resolveHref } from "./paths.ts";
import { findImports, modernizeCss, rewriteUrls } from "./css.ts";
import { decodeText } from "./text.ts";
import { deobfuscateFont } from "./fonts.ts";

/** Blob URLs for things inside the book. Fonts live as long as the book; the rest are freed when the chapter changes. */
export class Resources {
  private perBook = new Map<string, string>();
  private perChapter = new Map<string, string>();

  constructor(private zip: ZipReader, private book: EpubBook) {}

  mediaType(path: string): string {
    return this.book.manifest.get(path)?.mediaType || mimeFromPath(path);
  }

  async bytes(path: string): Promise<Uint8Array> {
    let data = await this.zip.read(path);
    const kind = this.book.obfuscated.get(path);
    if (kind) data = await deobfuscateFont(data, kind, this.book.meta.identifier);
    return data;
  }

  /** A blob: URL for the file, or null if the book does not contain it. */
  async url(path: string): Promise<string | null> {
    const real = this.zip.resolve(path);
    if (!real) return null;
    const type = this.mediaType(real);
    const long = isFontPath(real, type);
    const cache = long ? this.perBook : this.perChapter;
    const hit = cache.get(real);
    if (hit) return hit;
    try {
      const blob = new Blob([await this.bytes(real) as BlobPart], { type });
      const url = URL.createObjectURL(blob);
      cache.set(real, url);
      return url;
    } catch {
      return null;
    }
  }

  releaseChapter() {
    for (const u of this.perChapter.values()) URL.revokeObjectURL(u);
    this.perChapter.clear();
  }

  dispose() {
    this.releaseChapter();
    for (const u of this.perBook.values()) URL.revokeObjectURL(u);
    this.perBook.clear();
  }
}

/** Read a chapter file into a DOM. XHTML first (as the book says); if it is not well formed, as lenient HTML. */
export function parseChapter(text: string, mediaType: string): Document {
  const html = document.implementation.createHTMLDocument("");
  if (/xhtml|xml/.test(mediaType) || /^\s*<\?xml/.test(text)) {
    const xml = new DOMParser().parseFromString(text, "application/xhtml+xml");
    if (!xml.getElementsByTagName("parsererror").length && xml.documentElement?.localName === "html") {
      // Move it into an HTML document so it is written back out as HTML, not XML.
      html.documentElement.replaceWith(html.importNode(xml.documentElement, true));
      return html;
    }
  }
  return new DOMParser().parseFromString(text, "text/html");
}

const CSP = "default-src 'none'; img-src blob: data:; style-src 'unsafe-inline' blob:; font-src blob: data:; media-src blob: data:";

async function loadCss(ctx: Ctx, path: string, depth: number): Promise<string> {
  let css = "";
  try { css = decodeText(await ctx.zip.read(path)); } catch { return ""; }
  css = modernizeCss(css);
  if (depth < 4) {
    for (const imp of findImports(css)) {
      const r = isExternal(imp.url) ? null : resolveHref(path, imp.url);
      const inner = r ? await loadCss(ctx, r.path, depth + 1) : "";
      css = css.replace(imp.whole, inner);
    }
  }
  return rewriteCssUrlsAsync(ctx, css, path);
}

async function rewriteCssUrlsAsync(ctx: Ctx, css: string, basePath: string): Promise<string> {
  const wanted = new Map<string, string | null>();
  rewriteUrls(css, (u) => { if (!isExternal(u)) wanted.set(u, null); return null; });
  await Promise.all([...wanted.keys()].map(async (u) => { wanted.set(u, await ctx.res.url(resolveHref(basePath, u).path)); }));
  return rewriteUrls(css, (u) => (isExternal(u) ? null : wanted.get(u) ?? null));
}

interface Ctx { zip: ZipReader; book: EpubBook; res: Resources; }

async function fixUrlAttr(ctx: Ctx, el: Element, attr: string, basePath: string) {
  const v = el.getAttribute(attr);
  if (!v || v.startsWith("data:") || v.startsWith("#")) return;
  if (isExternal(v)) { el.removeAttribute(attr); return; }
  const u = await ctx.res.url(resolveHref(basePath, v).path);
  if (u) el.setAttribute(attr, u); else el.removeAttribute(attr);
}

/** Build the HTML the frame shows for one chapter. */
export async function buildChapterHtml(ctx: Ctx, item: SpineItem): Promise<string> {
  ctx.res.releaseChapter();
  const path = item.path;
  if (item.mediaType.startsWith("image/")) {
    const u = (await ctx.res.url(path)) ?? "";
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><style id="er-style"></style></head><body style="margin:0;text-align:center"><img src="${u}" style="max-width:100%"></body></html>`;
  }
  const doc = parseChapter(decodeText(await ctx.zip.read(path)), item.mediaType);
  // eslint-disable-next-line obsidianmd/prefer-create-el -- the element belongs to the book's own document
  const head = doc.head ?? doc.documentElement.insertBefore(doc.createElement("head"), doc.documentElement.firstChild);

  // Safety: no scripts, no embedded frames or plugins, no redirects, no base URL, no inline handlers.
  doc.querySelectorAll("script,base,iframe,object,embed,applet,meta[http-equiv],link[rel~=preload],link[rel~=prefetch]").forEach((n) => n.remove());
  for (const el of Array.from(doc.querySelectorAll("*"))) {
    for (const a of Array.from(el.attributes)) if (/^on/i.test(a.name)) el.removeAttribute(a.name);
  }

  // The book's CSS: linked files and style blocks, kept in order and marked so the reading look can switch them off.
  for (const link of Array.from(doc.querySelectorAll("link[rel~=stylesheet]"))) {
    const href = link.getAttribute("href");
    // eslint-disable-next-line obsidianmd/prefer-create-el -- the element belongs to the book's own document
    const style = doc.createElement("style");
    style.setAttribute("data-book", "");
    if (href && !isExternal(href)) style.textContent = await loadCss(ctx, resolveHref(path, href).path, 0);
    link.replaceWith(style);
  }
  for (const style of Array.from(doc.querySelectorAll("style"))) {
    style.setAttribute("data-book", "");
    let css = modernizeCss(style.textContent ?? "");
    for (const imp of findImports(css)) {
      const inner = isExternal(imp.url) ? "" : await loadCss(ctx, resolveHref(path, imp.url).path, 1);
      css = css.replace(imp.whole, inner);
    }
    style.textContent = await rewriteCssUrlsAsync(ctx, css, path);
  }
  for (const el of Array.from(doc.querySelectorAll("[style]"))) {
    const css = el.getAttribute("style") ?? "";
    if (!/url\(/i.test(css)) continue;
    el.setAttribute("style", await rewriteCssUrlsAsync(ctx, css, path));
  }

  // Pictures and other files the page points at.
  const jobs: Promise<void>[] = [];
  doc.querySelectorAll("img,input[type=image],video[poster],audio,video,source").forEach((el) => {
    el.removeAttribute("srcset");
    if (el.hasAttribute("src")) jobs.push(fixUrlAttr(ctx, el, "src", path));
    if (el.hasAttribute("poster")) jobs.push(fixUrlAttr(ctx, el, "poster", path));
  });
  doc.querySelectorAll("image,use,feImage").forEach((el) => {
    for (const a of ["href", "xlink:href"]) if (el.hasAttribute(a)) jobs.push(fixUrlAttr(ctx, el, a, path));
  });
  await Promise.all(jobs);

  const root = doc.documentElement;
  if (!root.getAttribute("lang")) {
    const l = root.getAttribute("xml:lang") || ctx.book.meta.language;
    if (l) root.setAttribute("lang", l);
  }
  if (!doc.querySelector("meta[charset]")) {
    // eslint-disable-next-line obsidianmd/prefer-create-el -- the element belongs to the book's own document
    const m = doc.createElement("meta"); m.setAttribute("charset", "utf-8"); head.prepend(m);
  }
  // eslint-disable-next-line obsidianmd/prefer-create-el -- the element belongs to the book's own document
  const csp = doc.createElement("meta");
  csp.setAttribute("http-equiv", "Content-Security-Policy");
  csp.setAttribute("content", CSP);
  head.prepend(csp);
  // eslint-disable-next-line obsidianmd/prefer-create-el -- the element belongs to the book's own document
  const er = doc.createElement("style");
  er.id = "er-style";
  head.append(er);
  return "<!DOCTYPE html>" + root.outerHTML;
}

export interface TextRun { node: Text; start: number; }

/** All the text of a chapter in reading order, with where each piece starts. Search uses this on both sides. */
export function collectText(body: Element): { text: string; runs: TextRun[] } {
  const runs: TextRun[] = [];
  let text = "";
  const w = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      const p = n.parentElement;
      if (!p || p.closest("script,style")) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    runs.push({ node: n as Text, start: text.length });
    text += (n as Text).data;
  }
  return { text, runs };
}
