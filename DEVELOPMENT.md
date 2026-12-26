# For developers

How reading places are stored: [PROGRESS-FORMAT.md](PROGRESS-FORMAT.md). How Read Faster connects: [PACER.md](PACER.md).

## What it shows

Everything the book's HTML and CSS can say: bold, italics, small caps, colours, drop caps, lists, quotes, code,
tables, images, SVG, MathML, ruby, embedded fonts (including the scrambled fonts many books use), right-to-left
and vertical writing, and fixed-layout books page by page. EPUB 2 and 3, contents from the nav file or the NCX.

Not in this version: audio and video, and highlights that stay on the page. DRM-protected books cannot be
opened and show a message saying so.

## Safe by design

Each chapter is shown in a sandboxed frame with scripts switched off and a content policy that only allows pictures,
fonts and styles that come from the book itself. Nothing is fetched from the internet. The plugin makes no network
requests, uses no Node or Electron APIs (it runs on Android), and writes only its own files: reading places, covers and settings.

## Develop

```
npm install
npm run dev -- --vault "path/to/vault"   # rebuilds and copies into the vault on every change
npm test                                 # unit tests for the parsing, progress, search and style code
npm run typecheck
```

`tests/feature-book.ts` builds a book with every kind of content, for trying the reader by hand:
`node tests/feature-book.ts "Feature Test Book.epub"`.

Release: add an entry to `CHANGELOG.md`, bump `version` in `manifest.json` and `package.json`, add it to `versions.json`, commit, then push a tag equal
to the version (for example `0.1.1`). The workflow builds and creates the GitHub release.

## Install by hand

Download `main.js`, `manifest.json` and `styles.css` from the latest release into
`<your vault>/.obsidian/plugins/epub-reader/`, then enable the plugin.
