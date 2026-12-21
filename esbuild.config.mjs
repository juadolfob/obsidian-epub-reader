// Builds main.js in the repo root (what Obsidian loads). `--watch` rebuilds on every change.
// `--vault <path>` (or OBSIDIAN_VAULT) also copies the three plugin files into that vault's plugin folder.
import esbuild from "esbuild";
import { builtinModules } from "node:module";
import { cpSync, mkdirSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const watch = args.includes("--watch");
const vaultArg = args.indexOf("--vault");
const vault = vaultArg >= 0 ? resolve(args[vaultArg + 1]) : process.env.OBSIDIAN_VAULT ? resolve(process.env.OBSIDIAN_VAULT) : null;

// Android has no Node, so none of these may be bundled or required at run time.
const external = ["obsidian", "electron", "@codemirror/*", "@lezer/*", ...builtinModules, ...builtinModules.map((m) => `node:${m}`)];

const ctx = await esbuild.context({
  entryPoints: ["main.ts"],
  outfile: "main.js",
  bundle: true,
  format: "cjs",
  platform: "browser",
  target: "es2020",
  external,
  sourcemap: watch ? "inline" : false,
  minify: !watch,
  treeShaking: true,
  logLevel: "info",
  plugins: [{
    name: "copy-to-vault",
    setup: (b) => b.onEnd((r) => {
      if (r.errors.length || !vault) return;
      if (!existsSync(join(vault, ".obsidian"))) throw new Error(`Not an Obsidian vault: ${vault}`);
      const to = join(vault, ".obsidian", "plugins", "epub-reader");
      mkdirSync(to, { recursive: true });
      for (const f of ["main.js", "manifest.json", "styles.css"]) cpSync(f, join(to, f));
      console.log(`copied to ${to}`);
    }),
  }],
});
if (watch) { await ctx.watch(); console.log("Watching for changes."); }
else { await ctx.rebuild(); await ctx.dispose(); }
