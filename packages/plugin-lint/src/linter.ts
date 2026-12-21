/** The linter: a registry of rules and what runs them over a schema.
 *
 * A rule looks at one schema and says what it finds.  Rules come in packs;
 * the core pack is ./core-rules, and anything else -- the Wikibase pack is one
 * -- is a module that exports a pack for `use`.  The linter knows nothing
 * about any pack but its own.
 */

import type {Finding, Severity} from "./edits";
import {SchemaSource} from "./source";
import {lex, Token, LexError} from "./tokens";

const ShExParser = require("@shexjs/parser");

export type Schema = any;

/** an imported schema, as the importing one names it */
export interface Imported {
  url: string;
  schema: Schema;
  text?: string;
}

export interface LintOptions {
  /** what the text is called: relative IRIs resolve against it, and locations carry it */
  url?: string;
  /** the schemas this one imports, loaded (see loadImports); without them, rules that need every declaration stay quiet */
  imported?: Imported[];
  /** per rule: "off", or a severity to report it at */
  rules?: {[rule: string]: "off" | Severity};
  /** options a rule defines for itself, by rule id */
  ruleOptions?: {[rule: string]: any};
}

export interface LintContext {
  text: string;
  url: string | undefined;
  tokens: Token[];
  /** null when the text doesn't parse; only rules that say `withoutParse` run then */
  schema: Schema | null;
  source: SchemaSource | null;
  /** what the parser said, when it refused the text */
  parseError: any | null;
  imported: Imported[];
  /** were all of the schema's imports supplied */
  importsLoaded: boolean;
  /** this schema's declarations and its imports', in one schema whose own expressions are the same objects as in `schema` */
  merged: Schema | null;
  /** every label declared here or in an import */
  declared: Map<string, {imported: Imported | null}>;
  /** an IRI as this schema would write it: prefixed, relative to its base, or in full */
  show (iri: string): string;
  options: any;
  /** parse some other text the way this one was parsed (to try out an edit) */
  parse (text: string): Schema;
}

export interface Rule {
  id: string;
  description: string;
  severity: Severity;
  /** runs on text that didn't parse (and so gets no schema) */
  withoutParse?: boolean;
  /** off unless asked for */
  optIn?: boolean;
  check (ctx: LintContext): Omit<Finding, "rule" | "severity">[] | Finding[];
}

export interface RulePack {
  name: string;
  rules: Rule[];
  /** options this pack gives rules -- its own or another pack's -- unless the caller gives them */
  ruleOptions?: {[rule: string]: any};
}

export interface LintResult {
  findings: Finding[];
  /** did the text parse */
  parsed: boolean;
}

/** how `iri` is written in a schema with these prefixes and this base */
export function shower (prefixes: {[prefix: string]: string}, base?: string): (iri: string) => string {
  const byLength = Object.entries(prefixes || {}).sort((a, b) => b[1].length - a[1].length);
  const local = /^(?:[A-Za-z_0-9:]|\\.)(?:[A-Za-z_0-9:.-]*[A-Za-z_0-9:-])?$/;
  return (iri: string): string => {
    for (const [prefix, ns] of byLength)
      if (ns.length && iri.startsWith(ns)) {
        const rest = iri.slice(ns.length);
        if (rest === "" || local.test(rest))
          return `${prefix}:${rest}`;
      }
    if (base) {
      const dir = base.slice(0, base.lastIndexOf("/") + 1);
      if (iri.startsWith(base + "#")) return `<${iri.slice(base.length)}>`;
      // a directory: something past the authority, so not the "http://" of a base with no path
      if (/^[A-Za-z][A-Za-z0-9+.-]*:(?:\/\/[^/]*\/|\/(?!\/))/.test(dir) && iri.startsWith(dir) && !/[/?#]/.test(iri.slice(dir.length)) && iri.length > dir.length)
        return `<${iri.slice(dir.length)}>`;
    }
    return `<${iri}>`;
  };
}

export function parseShExC (text: string, url?: string): Schema {
  // a parser each time: one that threw keeps what it had read
  return ShExParser.construct(url || "", {}, {index: true}).parse(text, url);
}

/** the declarations of a schema and of what it imports as one schema; the schema's own objects are kept, so its source map still finds them */
export function mergeImports (schema: Schema, imported: Imported[]): Schema {
  const seen = new Set<string>((schema.shapes || []).map((decl: any) => decl.id));
  const shapes = (schema.shapes || []).slice();
  for (const imp of imported)
    for (const decl of imp.schema.shapes || [])
      if (!seen.has(decl.id)) {
        seen.add(decl.id);
        shapes.push(decl);
      }
  const merged = Object.assign({}, schema, {shapes});
  delete merged.imports;
  delete merged._index;
  return merged;
}

/**
 * Fetch and parse everything `schema` imports, and what those import.
 * `fetchText` gets a document's text; an import that can't be had or
 * doesn't parse is left out and named in `failed`.
 */
export async function loadImports (schema: Schema, fetchText: (url: string) => Promise<string>, self?: string):
Promise<{imported: Imported[], failed: {url: string, error: string}[]}> {
  const imported: Imported[] = [], failed: {url: string, error: string}[] = [];
  const seen = new Set<string>(self ? [self] : []);
  const visit = async (s: Schema): Promise<void> => {
    for (const url of s.imports || []) {
      if (seen.has(url)) continue;
      seen.add(url);
      try {
        const text = await fetchText(url);
        const parsed = parseShExC(text, url);
        imported.push({url, schema: parsed, text});
        await visit(parsed);
      } catch (e: any) {
        failed.push({url, error: String(e && e.message || e).split("\n")[0]});
      }
    }
  };
  await visit(schema);
  return {imported, failed};
}

const ORDER: {[severity: string]: number} = {error: 0, warning: 1, info: 2};

export class Linter {
  private readonly rules = new Map<string, Rule>();
  private readonly ruleOptions: {[rule: string]: any} = {};
  readonly packs: string[] = [];

  /** add a pack's rules; a rule with an id already here replaces it */
  use (pack: RulePack): this {
    if (!this.packs.includes(pack.name))
      this.packs.push(pack.name);
    for (const rule of pack.rules)
      this.rules.set(rule.id, rule);
    Object.assign(this.ruleOptions, pack.ruleOptions || {});
    return this;
  }

  ruleList (): Rule[] {
    return [...this.rules.values()];
  }

  lint (text: string, opts: LintOptions = {}): LintResult {
    const url = opts.url;
    let tokens: Token[] = [], schema: Schema | null = null, parseError: any = null;
    try {
      tokens = lex(text);
    } catch (e) {
      if (!(e instanceof LexError)) throw e;
      // the parser will say it better
    }
    try {
      schema = parseShExC(text, url);
    } catch (e) {
      parseError = e;
    }
    const imported = opts.imported || [];
    const wanted: string[] = schema && schema.imports || [];
    const importsLoaded = wanted.every(w => imported.some(i => i.url === w));
    const merged = schema ? mergeImports(schema, imported) : null;
    const declared = new Map<string, {imported: Imported | null}>();
    if (schema) {
      for (const decl of schema.shapes || []) declared.set(decl.id, {imported: null});
      for (const imp of imported)
        for (const decl of imp.schema.shapes || [])
          if (!declared.has(decl.id)) declared.set(decl.id, {imported: imp});
    }
    const ctx: LintContext = {
      text, url, tokens, schema, parseError, imported, importsLoaded, merged, declared,
      source: schema ? new SchemaSource(text, schema, url) : null,
      show: shower(schema ? schema._prefixes : {}, schema ? schema._base : url),
      options: undefined,
      parse: (other: string) => parseShExC(other, url),
    };
    const findings: Finding[] = [];
    for (const rule of this.rules.values()) {
      const setting = opts.rules && opts.rules[rule.id];
      if (setting === "off" || (rule.optIn && setting === undefined)) continue;
      if (schema === null && !rule.withoutParse) continue;
      ctx.options = opts.ruleOptions && rule.id in opts.ruleOptions ? opts.ruleOptions[rule.id] : this.ruleOptions[rule.id];
      for (const found of rule.check(ctx)) {
        const finding: Finding = Object.assign({rule: rule.id, severity: rule.severity}, found);
        if (setting !== undefined) finding.severity = setting as Severity;
        if (finding.range === undefined && finding.location && ctx.source && ctx.source.owns(finding.location))
          finding.range = ctx.source.range(finding.location);
        findings.push(finding);
      }
    }
    findings.sort((a, b) => (a.range ? a.range[0] : Infinity) - (b.range ? b.range[0] : Infinity)
                  || ORDER[a.severity] - ORDER[b.severity]);
    return {findings, parsed: schema !== null};
  }
}
