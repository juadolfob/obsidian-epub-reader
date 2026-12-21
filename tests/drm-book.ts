// Writes a tiny book with real (non-font) encryption, to see the DRM message: node tests/drm-book.ts <out.epub>
import { writeFileSync } from "node:fs";
import { drmEpub } from "./fixtures.ts";
writeFileSync(process.argv[2], drmEpub());
