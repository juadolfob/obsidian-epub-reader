// Builds "Feature Test Book.epub": every kind of content the reader should show, for trying it by hand.
//   node tests/feature-book.ts <output.epub>
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { CONTAINER, png, xhtml, zip } from "./make-epub.ts";
import type { Files } from "./make-epub.ts";

const ID = "urn:uuid:5a3c0f10-7d7e-4a52-9d1b-feature-test-01";
const para = (n: number, seed = 0) =>
  Array.from({ length: n }, (_, i) => `<p>${["The river bent slowly past the old mill,", "and every evening the lamps were lit one by one", "while the villagers argued about the price of grain.", "Nobody remembered who had built the bridge,", "but everyone agreed it was crooked in a pleasant way."].map((s, k) => (k + i + seed) % 3 === 0 ? `<em>${s}</em>` : s).join(" ")} Paragraph ${i + 1} of this chapter keeps going so the page has something to turn.</p>`).join("\n");

const fontPath = "C:/Windows/Fonts/segoepr.ttf";
const haveFont = existsSync(fontPath);

const css = `@namespace epub "http://www.idpf.org/2007/ops";
@font-face{font-family:"Hand";src:url(../fonts/hand.ttf)}
body{font-family:Georgia,serif;line-height:1.5;margin:1em}
h1{text-align:center;font-variant:small-caps;color:#7a1f1f;margin:1em 0 .5em}
.dropcap::first-letter{float:left;font-size:3.2em;line-height:.85;padding:.05em .08em 0 0;color:#7a1f1f}
.hand{font-family:"Hand",cursive;font-size:1.3em;color:#1f4f7a}
.caps{text-transform:uppercase;letter-spacing:.1em;font-size:.85em}
.center{text-align:center}.red{color:#b00020}.mark{background:#fff3a0}
table{border-collapse:collapse;margin:1em auto}th,td{border:1px solid #888;padding:.3em .7em}th{background:#e6e6f2}
blockquote{margin:1em 2em;font-style:italic;border-left:3px solid #7a1f1f;padding-left:1em}
pre{background:#f2f2f2;padding:.6em;font-size:.85em}
aside[epub|type~=footnote]{display:none}
figure{margin:1em 0;text-align:center}figcaption{font-size:.85em;color:#555}
`;

const ch1 = xhtml("Text and style", `
<h1>Chapter One: Text</h1>
<p class="dropcap">Once upon a time the formatting was <b>bold</b>, <i>italic</i>, <u>underlined</u>, <s>struck</s>, H<sub>2</sub>O and x<sup>2</sup>, <span class="caps">small caps lettering</span>, <span class="red">colour</span> and <span class="mark">highlight</span>.</p>
<p class="hand">This line uses the book's own embedded font${haveFont ? "" : " (not included here)"}.</p>
<p class="center">Centered text.</p>
<blockquote>A quotation set apart from the text, with its own style.<br/>— Someone Wise</blockquote>
<ul><li>First bullet</li><li>Second bullet<ul><li>Nested bullet</li></ul></li></ul>
<ol><li>One</li><li>Two</li></ol>
<pre>function hello() {\n  return "code block";\n}</pre>
<p>A footnote reference<a epub:type="noteref" href="#fn1" id="r1"><sup>1</sup></a> in the middle of a sentence, and another<a epub:type="noteref" href="notes.xhtml#en1"><sup>2</sup></a> pointing to an endnotes page.</p>
<p>Links: <a href="ch2.xhtml">go to chapter two</a>, <a href="ch2.xhtml#target">jump to a spot in chapter two</a>, <a href="https://example.com">an outside website</a>.</p>
<aside epub:type="footnote" id="fn1"><p>1. This is the first note, shown in a pop-up. <a epub:type="backlink" href="#r1">↩</a></p></aside>
<h2 id="part">Part B</h2>
${para(14)}
`, `<link rel="stylesheet" type="text/css" href="../css/style.css"/>`);

const ch2 = xhtml("Pictures and tables", `
<h1>Chapter Two: Pictures</h1>
<figure><img src="../images/photo.png" alt="A gradient picture" width="640" height="400"/><figcaption>Figure 1. A picture. Tap it to enlarge.</figcaption></figure>
<h2>A table</h2>
<table><thead><tr><th>Item</th><th>Quantity</th><th>Price</th></tr></thead>
<tbody><tr><td>Apples</td><td>12</td><td>3.40</td></tr><tr><td>Pears</td><td>7</td><td>2.10</td></tr><tr><td>Plums</td><td>30</td><td>5.95</td></tr></tbody></table>
<p>An inline SVG drawing:</p>
<p class="center"><svg xmlns="http://www.w3.org/2000/svg" width="160" height="80" viewBox="0 0 160 80"><rect width="160" height="80" rx="10" fill="#7a1f1f"/><circle cx="40" cy="40" r="22" fill="#f6d365"/><text x="75" y="48" fill="#fff" font-size="20" font-family="sans-serif">SVG</text></svg></p>
<p>An equation in MathML: <math xmlns="http://www.w3.org/1998/Math/MathML"><mrow><mi>x</mi><mo>=</mo><mfrac><mrow><mo>−</mo><mi>b</mi><mo>±</mo><msqrt><mrow><msup><mi>b</mi><mn>2</mn></msup><mo>−</mo><mn>4</mn><mi>a</mi><mi>c</mi></mrow></msqrt></mrow><mrow><mn>2</mn><mi>a</mi></mrow></mfrac></mrow></math></p>
<p>Ruby text: <ruby>漢<rt>kan</rt>字<rt>ji</rt></ruby> (furigana above the characters).</p>
${para(6, 1)}
<h2 id="target">The target of a link</h2>
<p>You jumped here from chapter one. Use the back arrow at the top to return.</p>
${para(10, 2)}
`, `<link rel="stylesheet" href="../css/style.css"/>`);

const notes = xhtml("Notes", `<h1>Notes</h1><ol><li id="en1">The endnote text lives on a separate page and shows in a pop-up too. <a href="ch1.xhtml">↩</a></li></ol>`);

const rtl = xhtml("Arabic and Hebrew", `
<h1 dir="rtl">الفصل الثالث</h1>
<p dir="rtl">كان يا ما كان في قديم الزمان، رجل يعيش بالقرب من النهر. وكل مساء كان يجلس على الجسر ويراقب الماء وهو يجري ببطء نحو البحر. ${"وكان الناس يمرون به ويحيّونه بابتسامة. ".repeat(20)}</p>
<p dir="rtl">בעיר העתיקה היה בית קטן ליד הנהר. ${"כל ערב הדליקו את הפנסים אחד אחד. ".repeat(20)}</p>
<p>And back to English at the end of the right-to-left page.</p>
`, ``, 'xml:lang="ar" dir="rtl"');

const vertical = xhtml("Vertical Japanese", `
<h1>縦書き</h1>
<p>${"吾輩は猫である。名前はまだ無い。どこで生れたかとんと見当がつかぬ。何でも薄暗いじめじめした所でニャーニャー泣いていた事だけは記憶している。".repeat(14)}</p>
`, `<style>html,body{writing-mode:vertical-rl;-epub-writing-mode:vertical-rl}body{font-family:serif;line-height:1.9}h1{font-size:1.5em}</style>`, 'xml:lang="ja"');

const end = xhtml("The end", `<h1>The End</h1>${para(3, 3)}<p>Thank you for testing.</p>`, `<link rel="stylesheet" href="../css/style.css"/>`);

const files: Files = {
  mimetype: "application/epub+zip",
  "META-INF/container.xml": CONTAINER,
  "OEBPS/content.opf": `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="en">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
 <dc:identifier id="bookid">${ID}</dc:identifier><dc:title>Feature Test Book</dc:title><dc:creator>Test Author</dc:creator><dc:language>en</dc:language>
 <meta property="dcterms:modified">2026-12-20T00:00:00Z</meta></metadata>
<manifest>
 <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
 <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
 <item id="cover" href="images/cover.png" media-type="image/png" properties="cover-image"/>
 <item id="photo" href="images/photo.png" media-type="image/png"/>
 <item id="css" href="css/style.css" media-type="text/css"/>
 ${haveFont ? '<item id="font" href="fonts/hand.ttf" media-type="font/ttf"/>' : ""}
 <item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
 <item id="c2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
 <item id="notes" href="text/notes.xhtml" media-type="application/xhtml+xml"/>
 <item id="rtl" href="text/rtl.xhtml" media-type="application/xhtml+xml"/>
 <item id="vert" href="text/vertical.xhtml" media-type="application/xhtml+xml"/>
 <item id="end" href="text/end.xhtml" media-type="application/xhtml+xml"/>
</manifest>
<spine toc="ncx"><itemref idref="c1"/><itemref idref="c2"/><itemref idref="notes"/><itemref idref="rtl"/><itemref idref="vert"/><itemref idref="end"/></spine>
</package>`,
  "OEBPS/nav.xhtml": xhtml("Contents", `<nav epub:type="toc"><ol>
<li><a href="text/ch1.xhtml">1. Text and style</a><ol><li><a href="text/ch1.xhtml#part">Part B</a></li></ol></li>
<li><a href="text/ch2.xhtml">2. Pictures and tables</a></li>
<li><a href="text/notes.xhtml">Notes</a></li>
<li><a href="text/rtl.xhtml">3. Arabic and Hebrew (right to left)</a></li>
<li><a href="text/vertical.xhtml">4. Vertical Japanese</a></li>
<li><a href="text/end.xhtml">The end</a></li></ol></nav>`),
  "OEBPS/toc.ncx": `<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>
<navPoint id="a" playOrder="1"><navLabel><text>1. Text and style</text></navLabel><content src="text/ch1.xhtml"/></navPoint>
<navPoint id="b" playOrder="2"><navLabel><text>2. Pictures and tables</text></navLabel><content src="text/ch2.xhtml"/></navPoint></navMap></ncx>`,
  "OEBPS/css/style.css": css,
  "OEBPS/images/cover.png": png(300, 450, [122, 31, 31]),
  "OEBPS/images/photo.png": png(640, 400, [40, 140, 200]),
  "OEBPS/text/ch1.xhtml": ch1, "OEBPS/text/ch2.xhtml": ch2, "OEBPS/text/notes.xhtml": notes,
  "OEBPS/text/rtl.xhtml": rtl, "OEBPS/text/vertical.xhtml": vertical, "OEBPS/text/end.xhtml": end,
};
if (haveFont) {
  // Scramble the font the IDPF way, as many real books do, so that path is tried too.
  const font = new Uint8Array(readFileSync(fontPath));
  const key = createHash("sha1").update(ID.replace(/[ \t\r\n]/g, "")).digest();
  for (let i = 0; i < Math.min(1040, font.length); i++) font[i] ^= key[i % 20];
  files["OEBPS/fonts/hand.ttf"] = font;
  files["META-INF/encryption.xml"] = `<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/><enc:CipherData><enc:CipherReference URI="OEBPS/fonts/hand.ttf"/></enc:CipherData></enc:EncryptedData></encryption>`;
}
const out = process.argv[2];
if (!out) throw new Error("usage: node tests/feature-book.ts <output.epub>");
writeFileSync(out, zip(files));
console.log(`wrote ${out}`);
