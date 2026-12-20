/** Lint findings, quick fixes and formatting for ShExC documents.
 *
 * All of it is @shexjs/schema-lint's; this file loads that package (lazily:
 * a session that only edits Turtle never pays for it), keeps one linter
 * configured from the client's settings, and answers in the linter's own
 * terms -- character offsets -- which server.ts turns into LSP ranges.
 *
 * Settings (`initializationOptions.lint`, and the `shex.lint` section):
 *   enable        false turns the findings off (syntax errors stay)
 *   plugins       modules exporting `lintRules`, e.g. "@shexjs/schema-wikibase"
 *   rules         {"unused-prefix": "off", "format": "warning", …}
 *   fetchImports  also read http(s) IMPORTs (false: files and open documents only)
 *   printWidth    the formatter's line width (80)
 */
"use strict";

import * as Fs from "fs";
import * as Path from "path";
import { fileURLToPath, pathToFileURL } from "url";

export interface LintSettings {
  enable: boolean;
  plugins: string[];
  rules: { [rule: string]: "off" | "error" | "warning" | "info" };
  fetchImports: boolean;
  printWidth: number;
}

export const DefaultSettings: LintSettings = { enable: true, plugins: [], rules: {}, fetchImports: false, printWidth: 80 };

/** what a client sent, made into settings: anything missing or of the wrong type keeps its default */
export function readSettings (v: unknown, was: LintSettings = DefaultSettings): LintSettings {
  const o = (v && typeof v === "object" ? v : {}) as { [k: string]: unknown };
  const rules: LintSettings["rules"] = {};
  if (o.rules && typeof o.rules === "object")
    for (const [id, level] of Object.entries(o.rules as object))
      if (level === "off" || level === "error" || level === "warning" || level === "info") rules[id] = level;
  return {
    enable: typeof o.enable === "boolean" ? o.enable : was.enable,
    plugins: Array.isArray(o.plugins) ? o.plugins.filter((p): p is string => typeof p === "string") : was.plugins,
    rules: o.rules === undefined ? was.rules : rules,
    fetchImports: typeof o.fetchImports === "boolean" ? o.fetchImports : was.fetchImports,
    printWidth: typeof o.printWidth === "number" && o.printWidth >= 20 ? o.printWidth : was.printWidth,
  };
}

export interface TextEdit { start: number; end: number; newText: string; }
export interface Fix { title: string; edits: TextEdit[]; changesMeaning: boolean; }
export interface Finding {
  rule: string;
  severity: "error" | "warning" | "info";
  message: string;
  range?: [number, number];
  location?: { first_line: number; first_column: number; last_line: number; last_column: number };
  fixes?: Fix[];
}

export interface Host {
  /** the text of a document the client has open, by URI */
  openText (uri: string): string | undefined;
  /** folders to resolve plug-in modules from, before the server's own */
  roots: string[];
  warn (message: string): void;
}

let Lint: any = null;
function lib (): any {
  return Lint || (Lint = require("@shexjs/schema-lint"));
}

let settings = DefaultSettings;
let linter: any = null;
let loaded: any[] | null = null;

/** take new settings; the linter is rebuilt on the next use */
export function configure (next: LintSettings): void {
  settings = next;
  linter = null;
  loaded = null;
}

export function current (): LintSettings {
  return settings;
}

/** The plug-in modules the settings name.  One may export `lintRules`
 * for the linter and `repairIdioms` for the repairer (see repair.ts). */
export function modules (host: Host): any[] {
  if (loaded) return loaded;
  loaded = [];
  for (const name of settings.plugins) {
    try {
      // a workspace's own node_modules first, then what the server was installed with
      const paths = host.roots.concat([__dirname]);
      const found = /^\.{0,2}\//.test(name) && host.roots.length
        ? Path.resolve(host.roots[0], name)
        : require.resolve(name, { paths });
      loaded.push(require(found));
    } catch (e) {
      host.warn(`lint plug-in ${name}: ${(e as Error).message}`);
    }
  }
  return loaded;
}

function theLinter (host: Host): any {
  if (linter) return linter;
  const packs = modules(host).map(m => m && m.lintRules).filter(Boolean);
  if (packs.length < modules(host).length) host.warn("a lint plug-in exports no lintRules");
  return (linter = lib().linter(...packs));
}

/** the linter as configured: the core rules and the plug-ins' */
export function linterFor (host: Host): any {
  return theLinter(host);
}

/** only ShExC is linted: the other schema languages have no text for a fix to edit */
export function findings (text: string, uri: string, host: Host, imported: unknown[] = []): Finding[] {
  if (!settings.enable) return [];
  return theLinter(host).lint(text, { url: uri, imported, rules: settings.rules }).findings;
}

/** The schemas `text` imports, read from open documents and files (and the
 * web when asked to), or null when it imports nothing.  One that can't be
 * read is left out, and the rules that need every declaration keep quiet. */
export async function imports (text: string, uri: string, host: Host): Promise<unknown[] | null> {
  let schema: any;
  try { schema = lib().parseShExC(text, uri); } catch { return null; }
  if (!schema || !(schema.imports || []).length) return null;
  const fetchText = async (url: string): Promise<string> => {
    const open = host.openText(url);
    if (open !== undefined) return open;
    if (url.startsWith("file:")) {
      const path = fileURLToPath(url);
      // an IMPORT may leave the extension off
      for (const p of [path, path + ".shex"])
        if (Fs.existsSync(p)) return Fs.promises.readFile(p, "utf8");
      throw Error("no such file: " + path);
    }
    if (!settings.fetchImports || !/^https?:/.test(url)) throw Error("not fetched: " + url);
    const resp = await (globalThis as any).fetch(url, { headers: { accept: "text/shex,text/plain,*/*;q=0.5" } });
    if (!resp.ok) throw Error(`${url}: HTTP ${resp.status}`);
    return resp.text();
  };
  return (await lib().loadImports(schema, fetchText, uri)).imported;
}

/** the document laid out, or null when it can't be (its brackets don't pair) or is already */
export function format (text: string, indent: number): string | null {
  try {
    const out: string = lib().format(text, { indent, printWidth: settings.printWidth });
    return out === text ? null : out;
  } catch {
    return null;
  }
}

/** the text with every fix that changes no data's conformance, or null when there is none */
export function fixAll (text: string, uri: string, host: Host, imported: unknown[] = []): string | null {
  if (!settings.enable) return null;
  const out: string = lib().fixWith(theLinter(host), text, { url: uri, imported, rules: settings.rules }).text;
  return out === text ? null : out;
}

export function rootsOf (folders: (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const f of folders) {
    if (!f) continue;
    try { out.push(f.startsWith("file:") ? fileURLToPath(f) : f); } catch { /* not a file: folder */ }
  }
  return out;
}

export { pathToFileURL };
