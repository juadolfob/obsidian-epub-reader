// The night light: a see-through layer over all of Obsidian that takes the blue out of whatever is under it, pictures and menus
// included. Nothing in here knows about books, so it could become a plugin of its own.

import type { Plugin } from "obsidian";

export type Tint = "warm" | "amber" | "red";

export interface NightSettings {
  night: Tint;          // the colour it has when it is on
  nightOn: boolean;     // the last choice by hand ...
  nightSet: number;     // ... and when that was (ms since 1970)
  nightAuto: boolean;   // on and off by the clock
  nightFrom: string;    // "21:00"
  nightTo: string;
}

const DAY = 24 * 60;
const minutes = (time: string) => { const [h, m] = time.split(":").map(Number); return h * 60 + m; };

/** What it should show now. By the clock, a choice by hand counts until the next time it would switch by itself. */
export function nightNow(s: NightSettings, now: Date): Tint | "off" {
  let on = s.nightOn;
  if (s.nightAuto && s.nightFrom !== s.nightTo) {
    const at = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
    const sinceOn = (at - minutes(s.nightFrom) + DAY) % DAY, sinceOff = (at - minutes(s.nightTo) + DAY) % DAY;
    if (now.getTime() - s.nightSet > Math.min(sinceOn, sinceOff) * 60_000) on = sinceOn < sinceOff;
  }
  return on ? s.night : "off";
}

export class NightLight {
  now: Tint | "off" = "off";
  private windows = new Set<Window>();
  private plugin: Plugin;
  private settings: () => NightSettings;
  private changed: () => void;

  /** `changed` is called when it goes on, goes off or gets another colour. */
  constructor(plugin: Plugin, settings: () => NightSettings, changed: () => void) {
    this.plugin = plugin;
    this.settings = settings;
    this.changed = changed;
  }

  start() {
    const { plugin } = this, look = () => this.update();
    this.windows.add(window);
    plugin.registerInterval(window.setInterval(look, 20_000));
    plugin.registerDomEvent(document, "visibilitychange", look);   // a phone stops the clock while the app is away
    plugin.registerEvent(plugin.app.workspace.on("window-open", (_, win) => { this.windows.add(win); this.paint(win); }));
    plugin.registerEvent(plugin.app.workspace.on("window-close", (_, win) => { this.windows.delete(win); }));
    plugin.register(() => { this.now = "off"; for (const win of this.windows) this.layer(win)?.remove(); });
    this.update();
  }

  update() {
    const now = nightNow(this.settings(), new Date());
    if (now === this.now) return;
    this.now = now;
    for (const win of this.windows) this.paint(win);
    this.changed();
  }

  private layer(win: Window) { return win.document.body.querySelector<HTMLElement>(":scope > .er-night"); }

  private paint(win: Window) {
    const el = this.layer(win) ?? win.document.body.createDiv({ cls: "er-night" });
    // It starts out white, which changes nothing, and fades from there. Off, it is taken away, so it costs nothing.
    win.setTimeout(() => { el.className = this.now === "off" ? "er-night" : `er-night is-${this.now}`; }, 30);
    win.setTimeout(() => { if (this.now === "off") el.remove(); }, 1200);
  }
}
