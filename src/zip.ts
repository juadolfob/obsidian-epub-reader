// Minimal zip reader: stored and deflated entries, read lazily from one in-memory buffer.
// Uses the browser's built-in DecompressionStream, so there is nothing to bundle.

export class ZipError extends Error {}

interface Entry {
  name: string;
  method: number;
  flags: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

const td = new TextDecoder("utf-8");

export class ZipReader {
  private entries = new Map<string, Entry>();
  private lower = new Map<string, string>();
  private view: DataView;
  private data: Uint8Array;

  constructor(data: Uint8Array) {
    this.data = data;
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    this.readDirectory();
  }

  private readDirectory() {
    const v = this.view;
    const len = this.data.length;
    let eocd = -1;
    for (let i = len - 22; i >= Math.max(0, len - 22 - 65535); i--) {
      if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new ZipError("This file is not a zip (EPUB) archive.");
    const count = v.getUint16(eocd + 10, true);
    const cdSize = v.getUint32(eocd + 12, true);
    let p = v.getUint32(eocd + 16, true);
    if (count === 0xffff || cdSize === 0xffffffff || p === 0xffffffff) throw new ZipError("Zip64 archives are not supported.");
    for (let k = 0; k < count; k++) {
      if (p + 46 > len || v.getUint32(p, true) !== 0x02014b50) throw new ZipError("The zip directory is damaged.");
      const flags = v.getUint16(p + 8, true);
      const method = v.getUint16(p + 10, true);
      const compressedSize = v.getUint32(p + 20, true);
      const size = v.getUint32(p + 24, true);
      const nameLen = v.getUint16(p + 28, true);
      const extraLen = v.getUint16(p + 30, true);
      const commentLen = v.getUint16(p + 32, true);
      const localOffset = v.getUint32(p + 42, true);
      const name = td.decode(this.data.subarray(p + 46, p + 46 + nameLen));
      if (!name.endsWith("/")) {
        this.entries.set(name, { name, method, flags, compressedSize, size, localOffset });
        this.lower.set(name.toLowerCase(), name);
      }
      p += 46 + nameLen + extraLen + commentLen;
    }
  }

  names(): string[] { return [...this.entries.keys()]; }

  /** Exact name, or the same name ignoring case (some books get the case wrong). */
  resolve(path: string): string | null {
    if (this.entries.has(path)) return path;
    return this.lower.get(path.toLowerCase()) ?? null;
  }

  has(path: string): boolean { return this.resolve(path) !== null; }

  /** Uncompressed size in bytes (0 if missing). */
  size(path: string): number {
    const r = this.resolve(path);
    return r ? this.entries.get(r)!.size : 0;
  }

  isEncrypted(path: string): boolean {
    const r = this.resolve(path);
    return r ? (this.entries.get(r)!.flags & 1) !== 0 : false;
  }

  async read(path: string): Promise<Uint8Array> {
    const r = this.resolve(path);
    if (!r) throw new ZipError(`Missing in the book: ${path}`);
    const e = this.entries.get(r)!;
    if (e.flags & 1) throw new ZipError(`Encrypted entry: ${path}`);
    const v = this.view;
    const p = e.localOffset;
    if (v.getUint32(p, true) !== 0x04034b50) throw new ZipError("The zip entry is damaged.");
    const start = p + 30 + v.getUint16(p + 26, true) + v.getUint16(p + 28, true);
    const raw = this.data.subarray(start, start + e.compressedSize);
    if (e.method === 0) return raw;
    if (e.method !== 8) throw new ZipError(`Unsupported compression method ${e.method}.`);
    if (typeof DecompressionStream === "undefined") throw new ZipError("This device cannot unpack the book (no DecompressionStream).");
    const stream = new Blob([raw as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async readText(path: string): Promise<string> {
    return td.decode(await this.read(path));
  }
}
