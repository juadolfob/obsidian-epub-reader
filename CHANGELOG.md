# Changelog

What changed in each release. Newest first.

## 0.8.0 (2026-12-28)

- **Night light:** takes the blue light out of everything you see in Obsidian. Choose **Warm**, **Amber** or **Red** in the three-dot menu of a book or in the reading settings. Amber and Red leave no blue at all. The page is black while it is on, and your theme comes back afterwards.
- It can turn itself on and off at the times you choose (21:00 to 7:00 unless you change them), and there is a command for it: **Turn the night light on or off**.
- Phones and tablets: **Page number** in the reading settings shows the page in the corner while you read, so you can tell that it turned.

## 0.7.1 (2026-12-26)

- Small clean-ups from the plugin store review. Nothing changes for you.

## 0.7.0 (2026-12-26)

- Phones: pages use the whole screen again. After the keyboard had been open, every page ended early, with a third of it empty.
- Long quotes, code, tables and boxes go on over the page's end instead of moving to the next page and leaving a gap. The margins above and below the text are a little smaller on phones.
- New theme **Black**, really black, for OLED screens.

## 0.6.1 (2026-12-25)

- Phones: **Copy** gives plain text again. With text selected, **Copy as quote** and **Copy link to selection** are in the three-dot menu.

## 0.6.0 (2026-12-25)

- Links to a spot in a book, the way Obsidian does it for PDFs. On a computer, select text and right-click: **Copy as quote** or **Copy link to selection**. On a phone, copied text comes as a quote with its link.
- `[[Book.epub#...]]` opens the book at that spot and marks the words. Your reading place stays, and the Back arrow returns to it. A title from the contents works too: `[[Book.epub#Chapter 3]]`.
- `![[Book.epub#...]]` shows the quoted text in the note, a chapter from its title on, or the book's cover. The preview when you hover over a link shows the same.
- **Copy link to this page** in the three-dot menu makes a bookmark you can keep in any note.
- Your place in every book is now shared between your devices with nothing to set up, through one small file, `.obsidian/epub-reader-progress.json`. Obsidian Sync carries it while **Core plugin settings** is on in its settings.
- A book that is still open on one device moves to where you stopped on the other.
- The **Reading place folder** setting is gone. The places in a folder you chose are kept. After updating on every device, you can delete that folder.

## 0.5.0 (2026-12-25)

- Book dashboard: put an `epub-library` code block in any note to see your books with covers and how far you are, the ones you read last on top. The command **Insert book dashboard** adds the block.
- List folders and files in the block, one on each line. **Add to book dashboard** in the menu of a file or folder writes the line for you, and renamed files are followed.
- Every PDF opens on the page where you left it, and so do notes listed on the dashboard. On the dashboard, a PDF shows its first page as its cover.
- Right-click a book on the dashboard (long-press on a phone) to mark it as reading, paused or finished.
- A folder chosen for reading places now gets the places you already have, so Obsidian Sync can carry them between devices.
- More books show their cover in the contents panel.

## 0.4.1 (2026-12-25)

- Phones: the book's title is back, once, in Obsidian's header. It shows with the bars.
- Fixed the notes from the plugin store review.

## 0.4.0 (2026-12-25)

- Phones: the page has the whole screen while you read. Obsidian's bars and the phone's status bar hide too. This follows Obsidian's **Full screen** setting (Settings, Interface).
- Phones: tap the middle and the bars come back, with the page as a small card between them. Tap the card to go on reading.
- One slim bar at the bottom instead of two bars: a thin line, the chapter, the pages left in it and the percent. The book's title no longer takes space above the page.
- Phones and tablets: contents, search and reading settings are in the three-dot menu, at the top. On a computer they are in the bottom bar.
- Panels reach from the top edge to the bottom one and no longer float.
- Closing a footnote with a tap no longer opens the bars.

## 0.3.0 (2026-12-25)

- Works with the Read Faster plugin, which moves a highlight over the book at your reading speed. Other pacing plugins can connect too: see `PACER.md`.
- The three-dot menu starts with the book's own options: contents, search, reading settings, pages, two pages and theme.
- On phones, panels reach down to the bottom bar.

## 0.2.3 (2026-12-25)

- Opening search no longer shifts the page and the panels sideways.

## 0.2.2 (2026-12-25)

- The three-dot menu opens on books, with the usual file actions (rename, move, delete, bookmark and more).

## 0.2.1 (2026-12-25)

- Text size, line spacing and margins change the page while you move the slider.
- Changing the layout keeps the words at the top of the screen where they are.
- Two pages share the margin, with a small gutter between them, instead of repeating it in the middle.
- With the light, sepia and dark themes, the bars and panels take the page's colour, a shade stronger.
- Sepia: darker small labels and a brown highlight, both easier to see.
- Theme buttons show their own colours, and sliders are filled up to the handle.
- The strip under the bottom bar has the bar's colour again.

## 0.2.0 (2026-12-25)

- The page follows the slider while you drag it.
- The line under the slider shows the chapter, page and percent, also when scrolling. On phones it shows above your finger while you drag.
- Chapters missing from a book's contents list are named by their own title line.
- Dragging the slider works on phones, from anywhere in its row.
- The slider's tooltip no longer covers the text under it.
- Dark and sepia: text the book prints in black or another dark colour is readable in the book's own look.
- The page colour reaches the bottom edge on phones.

## 0.1.9 (2026-12-25)

- On phones, a thin line at the bottom shows your progress while the bars are hidden.

## 0.1.8 (2026-12-25)

- On phones, smaller top and bottom margins leave more room to read.
- On phones, the bars hide shortly after a book opens and when you turn a page or scroll. Tap the middle to bring them back.

## 0.1.7 (2026-12-25)

- On phones, Obsidian's floating toolbar no longer covers the page or the progress slider.
- The header shows the book's name instead of "No file".

## 0.1.6 (2026-12-25)

- Reading places are now saved in the plugin's own folder, `.obsidian/plugins/epub-reader/progress/`, instead of a folder at the top of the vault. Places saved by earlier versions are still found.
- Uninstalling the plugin deletes them, and Obsidian Sync does not carry them. A vault folder can be chosen in the settings.

## 0.1.5 (2026-12-25)

- Reading places are now saved in `EPUB File Reader/progress/`. Places saved in `Read Faster/progress/` are still found.
- The "Reset reading settings" button is back on Obsidian 1.13 and later.
- Changing a setting no longer fails when a book is open in a tab that hasn't been shown yet.

## 0.1.4 (2026-12-23)

- Progress reads 0% on the first screen and 100% on the last.
- Side margins go up to 40%, without squeezing the text on narrow screens.
- Keys and the scroll wheel keep working after a chapter change or a tab switch.
- Settings show up in Obsidian's settings search (1.13 and later).
- Known problem: the "Reset reading settings" row has no button on Obsidian 1.13 and later.

## 0.1.3 (2026-12-20)

- Fixed the findings from the plugin store review.
- Releases now carry a build attestation.

## 0.1.2 (2026-12-20)

- Renamed to EPUB File Reader.

## 0.1.1 (2026-12-20)

- Renamed to EPUB Book Reader, because the name EPUB Reader was taken.

## 0.1.0 (2026-12-20)

First release.

- Opens `.epub` files on desktop and mobile, shown the way the book is made (its own HTML, CSS, images and fonts).
- Scroll and page modes, themes and reading settings, contents, search, footnotes and links.
- Remembers your place in each book in a small file in the vault.
- Books protected by DRM show a message.
