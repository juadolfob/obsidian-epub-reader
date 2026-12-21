// Small EPUBs used by the tests, and one feature-rich book for trying the reader by hand.
import { CONTAINER, png, xhtml, zip } from "./make-epub.ts";
import type { Files } from "./make-epub.ts";
import { createHash } from "node:crypto";

export function epub3(): Uint8Array {
  const files: Files = {
    mimetype: "application/epub+zip",
    "META-INF/container.xml": CONTAINER,
    "OEBPS/content.opf": `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:uuid:11111111-2222-3333-4444-555555555555</dc:identifier>
    <dc:title>Sample &amp; Book</dc:title>
    <dc:creator>Ann Author</dc:creator><dc:creator>Bo Writer</dc:creator>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="c1" href="text/ch%201.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="c3" href="text/ch3.xhtml" media-type="application/xhtml+xml"/>
    <item id="cover" href="images/cover.png" media-type="image/png" properties="cover-image"/>
    <item id="css" href="style.css" media-type="text/css"/>
  </manifest>
  <spine page-progression-direction="ltr"><itemref idref="c1"/><itemref idref="c2"/><itemref idref="c3" linear="no"/></spine>
</package>`,
    "OEBPS/nav.xhtml": xhtml("Contents", `
<nav epub:type="toc"><ol>
  <li><a href="text/ch%201.xhtml">One</a><ol><li><a href="text/ch%201.xhtml#part">One, part B</a></li></ol></li>
  <li><a href="text/ch2.xhtml">Two</a></li>
  <li><a href="http://example.com/x">Not in book</a></li>
</ol></nav>
<nav epub:type="landmarks"><ol><li><a epub:type="bodymatter" href="text/ch%201.xhtml">Start</a></li></ol></nav>`),
    "OEBPS/text/ch 1.xhtml": xhtml("One", "<h1>One</h1><p>Hello <b>world</b>.</p>"),
    "OEBPS/text/ch2.xhtml": xhtml("Two", "<h1>Two</h1><p>More.</p>"),
    "OEBPS/text/ch3.xhtml": xhtml("Three", "<h1>Three</h1>"),
    "OEBPS/images/cover.png": png(40, 60),
    "OEBPS/style.css": "body{margin:0}",
  };
  return zip(files);
}

export function epub2(): Uint8Array {
  const files: Files = {
    mimetype: "application/epub+zip",
    "META-INF/container.xml": CONTAINER,
    "OEBPS/content.opf": `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:title>Old Book</dc:title><dc:creator opf:role="aut">Old Author</dc:creator><dc:language>en</dc:language>
    <dc:identifier id="uid" opf:scheme="ISBN">978-0-00-000000-0</dc:identifier>
    <meta name="cover" content="cover-img"/>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="a" href="a.html" media-type="application/xhtml+xml"/>
    <item id="b" href="b.html" media-type="application/xhtml+xml"/>
    <item id="cover-img" href="cover.jpg" media-type="image/jpeg"/>
  </manifest>
  <spine toc="ncx" page-progression-direction="rtl"><itemref idref="a"/><itemref idref="b"/></spine>
  <guide><reference type="cover" title="Cover" href="a.html"/></guide>
</package>`,
    "OEBPS/toc.ncx": `<?xml version="1.0"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>
  <navPoint id="n1" playOrder="1"><navLabel><text>Alpha</text></navLabel><content src="a.html"/>
    <navPoint id="n2" playOrder="2"><navLabel><text>Alpha &amp; more</text></navLabel><content src="a.html#sec"/></navPoint>
  </navPoint>
  <navPoint id="n3" playOrder="3"><navLabel><text>Beta</text></navLabel><content src="b.html"/></navPoint>
</navMap></ncx>`,
    "OEBPS/a.html": xhtml("A", "<p>a</p>"),
    "OEBPS/b.html": xhtml("B", "<p>b</p>"),
    "OEBPS/cover.jpg": new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
  };
  return zip(files, { deflate: false });
}

export function drmEpub(): Uint8Array {
  const base = epub3();
  void base;
  return zip({
    mimetype: "application/epub+zip",
    "META-INF/container.xml": CONTAINER,
    "META-INF/encryption.xml": `<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
      <enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/>
      <enc:CipherData><enc:CipherReference URI="OEBPS/ch.xhtml"/></enc:CipherData></enc:EncryptedData></encryption>`,
    "OEBPS/content.opf": `<package xmlns="http://www.idpf.org/2007/opf" version="2.0"><metadata/><manifest/><spine/></package>`,
  });
}

export function obfuscatedFontEpub(fontBytes: Uint8Array, identifier: string): { epub: Uint8Array; scrambled: Uint8Array } {
  const key = createHash("sha1").update(identifier.replace(/[ \t\r\n]/g, "")).digest();
  const scrambled = new Uint8Array(fontBytes);
  for (let i = 0; i < Math.min(1040, scrambled.length); i++) scrambled[i] ^= key[i % 20];
  const epub = zip({
    mimetype: "application/epub+zip",
    "META-INF/container.xml": CONTAINER,
    "META-INF/encryption.xml": `<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
      <enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/>
      <enc:CipherData><enc:CipherReference URI="OEBPS/fonts/f.ttf"/></enc:CipherData></enc:EncryptedData></encryption>`,
    "OEBPS/content.opf": `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">${identifier}</dc:identifier><dc:title>F</dc:title></metadata>
      <manifest><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/><item id="f" href="fonts/f.ttf" media-type="font/ttf"/></manifest><spine><itemref idref="c"/></spine></package>`,
    "OEBPS/c.xhtml": xhtml("c", "<p>x</p>"),
    "OEBPS/fonts/f.ttf": scrambled,
  });
  return { epub, scrambled };
}
