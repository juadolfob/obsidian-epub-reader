// Path helpers for names inside the zip. Pure, no DOM.

export function safeDecode(s: string): string {
  try { return decodeURIComponent(s); } catch { return s; }
}

export function normalizePath(p: string): string {
  const out: string[] = [];
  for (const part of p.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}

export function dirname(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

/** True for http:, https:, mailto:, data:, //host and so on. */
export function isExternal(href: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//");
}

export interface ResolvedHref { path: string; fragment: string; }

/** Resolve `href` (as written in a file at `basePath`) to a path inside the zip, plus its #fragment. */
export function resolveHref(basePath: string, href: string): ResolvedHref {
  let fragment = "";
  let rest = href.trim();
  const h = rest.indexOf("#");
  if (h >= 0) { fragment = safeDecode(rest.slice(h + 1)); rest = rest.slice(0, h); }
  const q = rest.indexOf("?");
  if (q >= 0) rest = rest.slice(0, q);
  rest = safeDecode(rest);
  if (rest === "") return { path: basePath, fragment };
  const path = rest.startsWith("/") ? normalizePath(rest) : normalizePath(`${dirname(basePath)}/${rest}`);
  return { path, fragment };
}

const MIME: Record<string, string> = {
  xhtml: "application/xhtml+xml", html: "text/html", htm: "text/html", xml: "application/xml",
  css: "text/css", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
  gif: "image/gif", webp: "image/webp", avif: "image/avif", bmp: "image/bmp",
  ttf: "font/ttf", otf: "font/otf", woff: "font/woff", woff2: "font/woff2",
  mp3: "audio/mpeg", mp4: "video/mp4", m4a: "audio/mp4", ogg: "audio/ogg", webm: "video/webm",
};

export function mimeFromPath(path: string): string {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return MIME[ext] ?? "application/octet-stream";
}

export function isFontPath(path: string, mediaType = ""): boolean {
  return /font|opentype|truetype/i.test(mediaType) || /\.(ttf|otf|woff2?)$/i.test(path);
}
