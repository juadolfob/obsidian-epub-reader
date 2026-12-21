// Some books scramble the start of their fonts (the IDPF and Adobe methods). This is not DRM; undo it.

import type { Obfuscation } from "./epub.ts";

async function sha1(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-1", bytes as BufferSource));
}

export async function deobfuscateFont(data: Uint8Array, kind: Obfuscation, identifier: string): Promise<Uint8Array> {
  const out = new Uint8Array(data);
  let key: Uint8Array;
  let length: number;
  if (kind === "idpf") {
    key = await sha1(new TextEncoder().encode([...identifier].filter((c) => !" \t\r\n".includes(c)).join("")));
    length = 1040;
  } else {
    const hex = identifier.replace(/^urn:uuid:/i, "").replace(/-/g, "");
    key = new Uint8Array(16);
    for (let i = 0; i < 16; i++) key[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16) || 0;
    length = 1024;
  }
  for (let i = 0; i < Math.min(length, out.length); i++) out[i] ^= key[i % key.length];
  return out;
}
