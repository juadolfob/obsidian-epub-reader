# EPUB File Reader for Obsidian

Open `.epub` books inside Obsidian, on desktop and on mobile, and read them the way the book was made: its own HTML,
CSS, images and fonts, shown by the browser engine, one chapter at a time. No plain-text copy.

## Using it

Click an `.epub` file in the file list. That is all.

- **Move:** arrow keys, Page Up/Down, Space, swipe, tap the left or right side of the page, the page arrows and
  the slider in the bottom bar. In scroll mode, keep scrolling past the end of a chapter to go on to the next.
- **Contents** (top left), **Search** (top right), **Reading settings** (top right, `Aa`).
- **Footnotes** open in a pop-up. **Links** inside the book work, and a **Back** arrow returns you to where you were.
  Tap a picture to enlarge it.
- **Settings:** theme (follow Obsidian, light, sepia, dark, black), scroll or pages, one or two pages per view, the book's
  own look or a reading look (font, size, line spacing, margins), text size.
- **On a phone:** the page has the whole screen while you read. Tap the middle for the bars, and again to go on.
  Contents, search and settings are in the three-dot menu. This follows Obsidian's **Full screen** setting
  (Settings, Interface); with it off, only the reader's own bar hides.
- **Your place** is remembered per book and shared between your devices through one small file in the vault's config folder
  (`.obsidian/epub-reader-progress.json`). There is nothing to set up: Git and file syncs carry it, and so does Obsidian
  Sync while **Core plugin settings** is on in its settings. A book that is open on another device moves along.
  See [PROGRESS-FORMAT.md](PROGRESS-FORMAT.md).
- **Quotes and links:** select text and right-click (on a phone: open the three-dot menu) for **Copy as quote** or **Copy link to selection**.
  The link opens the book at those words, and `![[Book.epub#...]]` shows them in the note. **Copy link to this page** (three-dot
  menu) makes a bookmark, and `[[Book.epub#Chapter 3]]` opens a chapter by its title.
- **Book dashboard:** an `epub-library` code block in a note shows your books with covers and progress. List folders and
  files in it, one on each line, or use **Add to book dashboard** in the menu of a file or folder. An empty block shows the
  note's own folder. A folder brings its EPUBs and PDFs; other files, such as notes, are listed one by one. Every PDF opens on the
  page where you left it, and so do notes on the list. `now: 8` sets
  how many books are in "Reading now". Right-click a book (long-press on a phone) to mark it as reading, paused or finished.
- **Read faster:** with the [Read Faster](https://github.com/juadolfob/obsidian-read-faster) plugin installed, a gauge button in the bottom bar
  starts a highlight that moves over the book at your speed and turns the pages. See [PACER.md](PACER.md).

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

## Install

- From Obsidian: Settings, Community plugins, Browse, search for "EPUB File Reader" (once it is listed).
- By hand: download `main.js`, `manifest.json` and `styles.css` from the latest release into
  `<your vault>/.obsidian/plugins/epub-reader/`, then enable the plugin.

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

## Licence

MIT
