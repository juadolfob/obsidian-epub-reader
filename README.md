<img src="https://raw.githubusercontent.com/juadolfob/obsidian-epub-reader/HEAD/docs/icon.svg" alt="" width="88">

# EPUB File Reader

Read your EPUB books inside Obsidian, on your computer and on your phone. Your books, your place in them and your quotes all stay together in your vault.

Click an `.epub` file in the file list and start reading. You see the book the way it was made, with its own layout, pictures and fonts.

## What you can do

- **Pick up where you left off.** Every book opens on your last page, on all your devices. PDFs do too.
- **See all your books in one place.** The book dashboard is your reading hub: covers, how far you are, and what you are reading now.
- **Read the way you like.** Turn pages or scroll, one page or two. Change the text size, the margins and the theme: light, sepia, dark, or black for OLED screens.
- **Read at night.** The night light takes the blue out of everything on the screen, in warm, amber or red, by itself if you like.
- **Keep quotes in your notes.** Copy a passage as a quote, with a link that opens the book at those very words.
- **Bookmark a page.** Copy a link to it and paste it in any note.
- **Find your way.** Contents, search, footnotes that open in a pop-up, and pictures you can enlarge.
- **Full screen on phones.** Just the page. Tap the middle to show the buttons.
- **Read faster.** Add the [Read Faster](https://github.com/juadolfob/obsidian-read-faster) plugin, and a highlight moves over the text at your speed.

## Your book dashboard

Make a note in the folder with your books and run the command **Insert book dashboard**. It adds this block:

````markdown
```epub-library
```
````

Your books show up with their covers, the ones you read last on top. To add a book, a PDF, a note or a whole folder from somewhere else, write its path in the block, one on each line, or choose **Add to book dashboard** in its menu. Right-click a book there (long-press on a phone) to mark it as reading, paused or finished.

## Quotes and links

Select some text, then right-click. On a phone, open the three-dot menu.

- **Copy as quote:** the text, with a link back to the book.
- **Copy link to selection:** only the link. Put a `!` in front of it to show the passage in your note.
- **Copy link to this page:** when nothing is selected. That is your bookmark.

They work like Obsidian's own links to PDFs:

| In a note | What it does |
|---|---|
| `[[Book.epub#...]]` | Opens the book at that spot |
| `![[Book.epub#...]]` | Shows the passage in the note |
| `[[Book.epub#Chapter 3]]` | Opens a chapter by its title |

## Good to know

- **Obsidian Sync:** in its settings, turn on **Core plugin settings** to share your place between devices, and **Sync all other types** to sync the books themselves.
- **Where your place is kept:** in one small file, `.obsidian/epub-reader-progress.json`, so Git and other syncs carry it too.
- **Private and safe:** the plugin never goes online, and scripts inside books do not run.
- Books with copy protection (DRM) cannot be opened, and audio and video do not play.

## Install

In Obsidian, go to Settings, Community plugins, Browse, and search for **EPUB File Reader**.

---

[What's new](CHANGELOG.md) · [For developers](DEVELOPMENT.md) · MIT licence
