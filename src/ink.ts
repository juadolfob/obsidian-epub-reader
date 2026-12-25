// Keeps the book's own colours readable when the page is dark or sepia. Many books say "text: black" outright,
// which disappears on a dark page. Colours that still read well are left exactly as the book made them.

export type Rgb = [number, number, number];
export type Rgba = [number, number, number, number];

/** What the browser reports for a colour: rgb(), rgba() or color(srgb ...). Null for anything else. */
export function parseColor(text: string): Rgba | null {
  const m = /^(rgba?|color)\((.*)\)$/i.exec(text.trim());
  if (!m) return null;
  let body = m[2], scale = 1;
  if (m[1].toLowerCase() === "color") {
    if (!/^srgb\s/i.test(body)) return null;
    body = body.slice(5); scale = 255;
  }
  const n = body.split(/[\s,/]+/).filter(Boolean).map((v) => (v.endsWith("%") ? parseFloat(v) / 100 : parseFloat(v)));
  if (n.length < 3 || n.some((v) => !isFinite(v))) return null;
  return [n[0] * scale, n[1] * scale, n[2] * scale, n[3] ?? 1];
}

/** `top` painted over a solid colour. */
export function over(top: Rgba, under: Rgb): Rgb {
  const a = top[3];
  return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)) as Rgb;
}

export function luminance(c: Rgb): number {
  const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** 1 (the same) to 21 (black on white). Text needs about 4.5. */
export function contrast(a: Rgb, b: Rgb): number {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const spread = (c: Rgb) => Math.max(...c) - Math.min(...c);
const isGrey = (c: Rgb) => spread(c) <= 24;
const isBlack = (c: Rgb) => isGrey(c) && Math.max(...c) <= 60;

/** A white (or nearly white) background: the book painting its own paper. */
export function isPaper(c: Rgba): boolean {
  return c[3] > 0.5 && Math.min(c[0], c[1], c[2]) >= 235;
}

export const css = (c: Rgb) => `rgb(${c.map((v) => Math.round(v)).join(",")})`;

/**
 * The colour to use for text the book paints `fg` on `bg`, or null to leave it alone. Black and grey text takes the
 * theme's text colour; coloured text keeps its hue and is made lighter or darker until it can be read.
 */
export function readableInk(fg: Rgb, bg: Rgb, themeFg: Rgb, onPage: boolean): Rgb | null {
  if (onPage && isBlack(fg)) return css(fg) === css(themeFg) ? null : themeFg;   // plain book text on the page itself
  if (contrast(fg, bg) >= 4.5) return null;
  const goal: Rgb = luminance(bg) < 0.18 ? [255, 255, 255] : [0, 0, 0];
  if (isGrey(fg)) return contrast(themeFg, bg) >= 4.5 ? themeFg : goal;
  for (let t = 0.1; t < 1; t += 0.1) {
    const c = [0, 1, 2].map((i) => fg[i] + (goal[i] - fg[i]) * t) as Rgb;
    if (contrast(c, bg) >= 4.5) return c;
  }
  return goal;
}

/**
 * Look at every element of a chapter and return the CSS that repairs unreadable text, white paper and invisible
 * lines. Elements are tagged with data-er-ink; the book's own styles are not touched. `letters`: the book styles
 * first letters, so those are checked too.
 */
export function repairInk(doc: Document, letters: boolean): string {
  const win = doc.defaultView, body = doc.body;
  if (!win || !body) return "";
  const root = win.getComputedStyle(doc.documentElement);
  const page = parseColor(root.backgroundColor), text = parseColor(root.color);
  if (!page || !text) return "";
  const pageBg: Rgb = [page[0], page[1], page[2]], themeFg = over(text, pageBg);

  const rules = new Map<string, number>();   // the declarations, and the number of the tag that carries them
  const tags: [Element, string][] = [];
  const visit = (el: Element, bg: Rgb, onPage: boolean) => {
    if (el.namespaceURI === "http://www.w3.org/2000/svg") return;   // pictures keep their colours
    const cs = win.getComputedStyle(el);
    let own = "", first = "";
    const paint = parseColor(cs.backgroundColor);
    if (paint && paint[3] > 0) {
      if (onPage && isPaper(paint)) own += "background-color:transparent!important;";
      else { bg = over(paint, bg); onPage = false; }
    }
    const fg = parseColor(cs.color);
    if (fg && fg[3] > 0) {
      const c = readableInk(over(fg, bg), bg, themeFg, onPage);
      if (c) own += `color:${css(c)}!important;`;
    }
    for (const side of ["top", "right", "bottom", "left"]) {
      if (parseFloat(cs.getPropertyValue(`border-${side}-width`)) <= 0) continue;
      const line = parseColor(cs.getPropertyValue(`border-${side}-color`));
      if (line && line[3] > 0 && contrast(over(line, bg), bg) < 1.5) own += `border-${side}-color:${css(over([...themeFg, 0.4], bg))}!important;`;
    }
    if (letters && cs.display !== "inline") {
      const l = parseColor(win.getComputedStyle(el, "::first-letter").color);
      const c = l && l[3] > 0 ? readableInk(over(l, bg), bg, themeFg, onPage) : null;
      if (c) first = `color:${css(c)}!important;`;
    }
    if (own || first) tags.push([el, `${own}|${first}`]);
    for (const child of Array.from(el.children)) visit(child, bg, onPage);
  };
  visit(body, pageBg, true);

  for (const [el, rule] of tags) {
    let id = rules.get(rule);
    if (id === undefined) { id = rules.size; rules.set(rule, id); }
    el.setAttribute("data-er-ink", String(id));
  }
  return Array.from(rules, ([rule, id]) => {
    const [own, first] = rule.split("|");
    const at = `[data-er-ink="${id}"]`;
    return (own ? `${at}{${own}}` : "") + (first ? `${at}::first-letter{${first}}` : "");
  }).join("\n");
}
