// Decode the bytes of a chapter, CSS or XML file to a string.

export function decodeText(bytes: Uint8Array): string {
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  }
  let start = 0;
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) start = 3;
  // Look for a declared encoding in the first bytes (ASCII-compatible encodings only).
  const head = new TextDecoder("latin1").decode(bytes.subarray(start, start + 1024));
  const m = /<\?xml[^>]*encoding\s*=\s*["']([\w.:-]+)["']/i.exec(head) ?? /<meta[^>]*charset\s*=\s*["']?([\w.:-]+)/i.exec(head);
  let label = m ? m[1].toLowerCase() : "utf-8";
  if (label === "utf8") label = "utf-8";
  try {
    return new TextDecoder(label).decode(bytes.subarray(start));
  } catch {
    return new TextDecoder("utf-8").decode(bytes.subarray(start));
  }
}
