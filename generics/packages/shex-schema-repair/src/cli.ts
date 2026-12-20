/** shex-repair: loosen a schema until reference data conforms, from a command line. */

import * as Fs from "fs";
import * as Path from "path";
import {pathToFileURL, fileURLToPath} from "url";
import {repair, RepairError, RepairResult, ReferenceNode, Proposal} from "./repair";
import type {IdiomPack} from "./generalize";
import type {Finding, RulePack, Imported} from "@shexjs/schema-lint";

const Lint = require("@shexjs/schema-lint");

export interface Io {
  out (text: string): void;
  err (text: string): void;
  read (ref: string): Promise<string>;
  write (path: string, text: string): void;
  load (name: string): any;
  /** a NeighborhoodDb over Turtle (or TriG) documents */
  store (documents: {text: string, url: string}[]): any;
}

export const Usage = `shex-repair [options]

  -x, --schema <file|URL>   the ShExC schema to repair; left out, a schema is written from nothing
  -d, --data <file|URL>     Turtle data the reference nodes are in (may be repeated)
  -n, --node <IRI>          a node that ought to conform (may be repeated)
      --nodes <file>        a file of them, one to a line
  -s, --shape <IRI>         the shape they are to conform to (default: the schema's start)
      --source <module>     a data-source module to read from instead of -d, e.g. @shexjs/neighborhood-wikibase
      --param <name>=<value>  a parameter for it, e.g. base=https://www.wikidata.org/wiki/Special:EntityData/ (may be repeated)
      --plugin <module>     local knowledge: lint rules and repair idioms, e.g. @shexjs/schema-wikibase (may be repeated)
      --sample <n>          with a plug-in that can pick reference nodes from the schema, how many to take (20)
      --grow                also write constraints for properties the nodes have and their shapes don't mention
      --tolerance <f>       leave alone what no more than this fraction of the nodes call for (0)
      --tighten             once the nodes conform, also narrow the schema to what all of them bear out
      --tighten-min <n>     how many nodes must bear a narrowing out (3)
      --edit-imports <dir>  also repair the schemas --schema imports; the changed ones are written into <dir>
                            ("=" writes over those that are files)
      --inline-imports      where a node fails in an imported shape, write a copy of the shape where the schema
                            refers to it, flagged, and repair the copy (with --edit-imports too: the copy,
                            and the import edited only where the schema has no reference to it)
      --comment-out         don't widen what a node doesn't fit: write "." and leave what was there in a
                            comment starting "FIXME repair:"; a changed cardinality says what it was
      --lint-first          before repairing, apply every fix the linter (and the plug-ins' rules) offers
      --format              lay the result out
  -o, --output <file>       write the repaired schema there (default: standard output; "=" writes over --schema)
      --json                the whole result as JSON, on standard output
  -h, --help

Exit status: 0 when every reference node conforms to the result, 1 when some don't, 2 for a command that can't be run.`;

const isUrl = (ref: string): boolean => /^[a-z][a-z0-9+.-]*:\/\//i.test(ref);

export const nodeIo: Io = {
  out: text => { process.stdout.write(text + "\n"); },
  err: text => { process.stderr.write(text + "\n"); },
  read: async ref => {
    if (ref.startsWith("file://")) return Fs.readFileSync(fileURLToPath(ref), "utf8");
    if (!isUrl(ref)) return Fs.readFileSync(ref, "utf8");
    const response = await fetch(ref, {headers: {accept: "text/shex,text/turtle;q=0.9,text/plain;q=0.8,*/*;q=0.1"}});
    if (!response.ok) throw new Error(`GET ${ref} returned ${response.status}`);
    return response.text();
  },
  write: (path, text) => Fs.writeFileSync(path, text),
  load: name => require(/^\.\.?[/\\]/.test(name) ? Path.resolve(name) : name),
  store: documents => {
    const N3 = require("n3");
    const store = new N3.Store();
    for (const doc of documents)
      store.addQuads(new N3.Parser({baseIRI: doc.url}).parse(doc.text));
    return require("@shexjs/neighborhood-rdfjs").ctor(store);
  },
};

const place = (f: Finding): string => f.location ? `${f.location.first_line}:${f.location.first_column + 1}` : "-";

export function report (result: RepairResult, say: (text: string) => void): void {
  const conformant = (status: {conformant: boolean}[]): number => status.filter(s => s.conformant).length;
  for (const f of result.preliminary)
    say(`  ${place(f).padEnd(8)} first    ${f.fixes && f.fixes.length ? f.fixes[0].title : f.message}  (${f.rule})`);
  let round = 0;
  for (const p of result.applied) {
    if (p.round !== round) say(`round ${round = p.round}`);
    say(`  ${place(p).padEnd(8)} ${p.fixes[0].title}${p.document ? `  (in <${p.document}>)` : ""}\n             ${p.message}`);
  }
  if (result.held.length) say("left alone: too few nodes call for it (--tolerance)");
  for (const p of result.held) say(`  ${place(p).padEnd(8)} ${p.message}\n             would: ${p.fixes[0].title}`);
  if (result.rejected.length) say("turned down");
  for (const r of result.rejected) say(`  ${place(r.proposal).padEnd(8)} ${r.proposal.fixes[0].title}: ${r.reason}`);
  if (result.unexplained.length) say("not repaired");
  for (const f of result.unexplained) say(`  ${f.message}`);
  const lint = result.lint.filter(f => f.severity !== "info");
  if (lint.length) say("the linter, of the result");
  for (const f of lint) say(`  ${place(f).padEnd(8)} ${f.severity.padEnd(8)} ${f.message}  (${f.rule})`);
  say(`${conformant(result.before)} of ${result.before.length} reference ${result.before.length === 1 ? "node" : "nodes"} conformed; `
      + `${conformant(result.after)} ${conformant(result.after) === 1 ? "does" : "do"} now`
      + ` (${result.applied.length} ${result.applied.length === 1 ? "change" : "changes"} in ${result.rounds} ${result.rounds === 1 ? "round" : "rounds"})`);
  const failing = result.after.filter(s => !s.conformant);
  for (const s of failing.slice(0, 10)) say(`  still fails: ${s.node}${s.why ? " (" + s.why + ")" : ""}`);
  if (failing.length > 10) say(`  … and ${failing.length - 10} more`);
}

export async function main (argv: string[], io: Io = nodeIo): Promise<number> {
  const data: string[] = [], nodes: string[] = [], plugins: string[] = [];
  const params: {[name: string]: string} = {};
  const flags = {grow: false, lintFirst: false, format: false, json: false, tighten: false, commentOut: false, inlineImports: false};
  let schemaRef: string | undefined, nodesFile: string | undefined, shape: string | undefined, sourceModule: string | undefined;
  let output: string | undefined, tolerance = 0, sample = 20, tightenMin: number | undefined, importsTo: string | undefined;
  try {
    for (let i = 0; i < argv.length; ++i) {
      const arg = argv[i];
      const value = (): string => {
        if (i + 1 >= argv.length) throw new Error(`${arg} needs a value`);
        return argv[++i];
      };
      if (arg === "-h" || arg === "--help") { io.out(Usage); return 0; }
      else if (arg === "-x" || arg === "--schema") schemaRef = value();
      else if (arg === "-d" || arg === "--data") data.push(value());
      else if (arg === "-n" || arg === "--node") nodes.push(value());
      else if (arg === "--nodes") nodesFile = value();
      else if (arg === "-s" || arg === "--shape") shape = value();
      else if (arg === "--source") sourceModule = value();
      else if (arg === "--param") {
        const m = /^([^=]+)=(.*)$/.exec(value());
        if (!m) throw new Error("--param takes <name>=<value>");
        params[m[1]] = m[2];
      } else if (arg === "--plugin") plugins.push(value());
      else if (arg === "--sample") sample = Number(value());
      else if (arg === "--grow") flags.grow = true;
      else if (arg === "--tolerance") tolerance = Number(value());
      else if (arg === "--tighten") flags.tighten = true;
      else if (arg === "--tighten-min") { tightenMin = Number(value()); flags.tighten = true; }
      else if (arg === "--edit-imports") importsTo = value();
      else if (arg === "--inline-imports") flags.inlineImports = true;
      else if (arg === "--comment-out") flags.commentOut = true;
      else if (arg === "--lint-first") flags.lintFirst = true;
      else if (arg === "--format") flags.format = true;
      else if (arg === "--json") flags.json = true;
      else if (arg === "-o" || arg === "--output") output = value();
      else throw new Error(`unknown option ${arg}`);
    }
    if (!(tolerance >= 0 && tolerance < 1)) throw new Error("--tolerance takes a fraction, 0 or more and less than 1");
    if (tightenMin !== undefined && !(tightenMin >= 1)) throw new Error("--tighten-min takes a number of nodes, 1 or more");
    if (output === "=" && (schemaRef === undefined || isUrl(schemaRef))) throw new Error("-o = needs a --schema that is a file");
  } catch (e: any) {
    io.err(`shex-repair: ${e.message}\n\n${Usage}`);
    return 2;
  }
  const fail = (message: string): number => {
    io.err(`shex-repair: ${message}`);
    return 2;
  };

  const packs: RulePack[] = [], idioms: IdiomPack[] = [];
  let defaults: any = null;
  for (const name of plugins) {
    let mod: any;
    try {
      mod = io.load(name);
    } catch (e: any) {
      return fail(`can't load plug-in ${name}: ${String(e.message).split("\n")[0]}`);
    }
    if (!mod.lintRules && !mod.repairIdioms) return fail(`${name} exports neither lintRules nor repairIdioms`);
    if (mod.lintRules) packs.push(mod.lintRules);
    if (mod.repairIdioms) idioms.push(mod.repairIdioms);
    if (mod.repairDefaults && !defaults) defaults = mod.repairDefaults;
  }
  const using = Lint.linter(...packs);

  // the schema
  let text = "", url: string | undefined;
  if (schemaRef !== undefined) {
    try {
      text = await io.read(schemaRef);
    } catch (e: any) {
      return fail(`can't read ${schemaRef}: ${String(e.message).split("\n")[0]}`);
    }
    url = isUrl(schemaRef) ? schemaRef : pathToFileURL(Path.resolve(schemaRef)).href;
  }
  const notes: string[] = [];
  let imported: Imported[] = [];
  const load = async (): Promise<void> => {
    try {
      const loaded = await Lint.loadImports(Lint.parseShExC(text, url), io.read, url);
      imported = loaded.imported;
      for (const f of loaded.failed) notes.push(`can't load IMPORT <${f.url}>: ${f.error}`);
    } catch (e) {
      // it doesn't parse yet
    }
  };
  await load();
  const linted: Finding[] = [];
  // where each change ends up in the result: the linter's, then the repairer's
  const trail = new Lint.Trail(text);
  if (flags.lintFirst)
    for (let round = 0; round < 4; ++round) {
      const fixed = Lint.fixWith(using, text, {url, imported, meaning: true, trail});
      if (fixed.applied.length === 0) break;
      text = fixed.text;
      linted.push(...fixed.applied);
      await load(); // a fix may have brought an IMPORT
    }

  // the reference nodes
  if (nodesFile !== undefined) {
    try {
      nodes.push(...(await io.read(nodesFile)).split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith("#")));
    } catch (e: any) {
      return fail(`can't read ${nodesFile}: ${String(e.message).split("\n")[0]}`);
    }
  }
  if (nodes.length === 0 && defaults && defaults.referenceNodes) {
    try {
      const picked: string[] | null = await defaults.referenceNodes(text, {limit: sample});
      if (picked) {
        nodes.push(...picked);
        notes.push(`${picked.length} reference nodes from the schema's own query`);
      }
    } catch (e: any) {
      return fail(`can't run the schema's query for reference nodes: ${String(e.message).split("\n")[0]}`);
    }
  }
  if (nodes.length === 0) return fail("no reference nodes: give some with -n or --nodes");

  // the data
  let db: any;
  try {
    const source = sourceModule ? {module: sourceModule, params} : data.length === 0 && defaults ? defaults.source : null;
    if (source) {
      const mod = io.load(source.module);
      if (typeof mod.fromParams !== "function") return fail(`${source.module} is not a data source that can be made from parameters`);
      // these sources are synchronous, and fetch through an XMLHttpRequest
      try { io.load("@shexjs/neighborhood-sparql/sync-fetch").installXhrShim(); } catch (e) { /* a source that needs none */ }
      db = await mod.fromParams(Object.assign({}, source.params, params));
      if (mod.asAsyncDb === undefined && typeof db.getNeighborhood !== "function") return fail(`${source.module} made no data source`);
    } else if (data.length) {
      const documents = [];
      for (const ref of data)
        documents.push({text: await io.read(ref), url: isUrl(ref) ? ref : pathToFileURL(Path.resolve(ref)).href});
      db = io.store(documents);
    } else
      return fail("no data: give Turtle with -d, or a data source with --source");
  } catch (e: any) {
    return fail(`can't read the data: ${String(e.message).split("\n")[0]}`);
  }

  const base = url || pathToFileURL(Path.resolve("schema.shex")).href;
  const absolute = (ref: string): string => ref.startsWith("_:") ? ref : new URL(ref, base).href;
  const references: ReferenceNode[] = nodes.map(node => Object.assign({node: absolute(node)}, shape !== undefined ? {shape: absolute(shape)} : {}));
  let result: RepairResult;
  try {
    result = repair(text, db, references, {
      url: url || base, imported, idioms, linter: using, tolerance, grow: flags.grow,
      tighten: flags.tighten, tightenMin, editImports: importsTo !== undefined,
      commentOut: flags.commentOut, inlineImports: flags.inlineImports, trail,
    });
  } catch (e: any) {
    if (!(e instanceof RepairError)) throw e;
    io.err(`shex-repair: ${e.message}`);
    for (const f of e.findings) io.err(`  ${place(f).padEnd(8)} ${f.message}  (${f.rule})`);
    return 2;
  }
  let formatted = false;
  if (flags.format) {
    try {
      const laidOut: string = Lint.format(result.text);
      formatted = laidOut !== result.text;
      result.text = laidOut;
    } catch (e: any) {
      notes.push(`not formatted: ${e.message}`);
    }
  }
  // the imports that were changed: over the files they came from, or into a directory under their own names
  const taken = new Set<string>();
  for (const imp of result.imports) {
    const isFile = imp.url.startsWith("file://");
    if (importsTo === "=") {
      if (!isFile) { notes.push(`not written: <${imp.url}> was changed and is not a file (give --edit-imports a directory)`); continue; }
      io.write(fileURLToPath(imp.url), imp.text);
      notes.push(`wrote over ${fileURLToPath(imp.url)}`);
    } else {
      let name = decodeURIComponent(new URL(imp.url).pathname.replace(/\/+$/, "").split("/").pop() || "import").replace(/[^A-Za-z0-9._-]/g, "_");
      if (!/\.[A-Za-z0-9]+$/.test(name)) name += ".shex";
      for (let n = 2; taken.has(name); ++n) name = name.replace(/(-\d+)?(\.[A-Za-z0-9]+)$/, `-${n}$2`);
      taken.add(name);
      const path = Path.join(importsTo!, name);
      io.write(path, imp.text);
      notes.push(`<${imp.url}> as changed is in ${path}`);
    }
  }
  if (flags.json) {
    // each change with where it is in the text that was written -- unless that text was laid out again since
    const placed = (f: Finding): Finding => formatted ? f : Object.assign({}, f, {where: result.trail.where(f)});
    io.out(JSON.stringify(Object.assign({linted: linted.map(placed), notes}, result, {
      preliminary: result.preliminary.map(placed), applied: result.applied.map(placed), trail: undefined,
    }), null, 2));
  }
  else {
    const say = output === undefined ? io.err : io.out;
    for (const f of linted) say(`  ${place(f).padEnd(8)} linted   ${f.fixes![0].title}  (${f.rule})`);
    for (const n of notes) say(`  note: ${n}`);
    report(result, say);
  }
  if (output === undefined) { if (!flags.json) io.out(result.text.replace(/\n$/, "")); }
  else io.write(output === "=" ? schemaRef! : output, result.text);
  return result.after.every(s => s.conformant) ? 0 : 1;
}

export type {Proposal};
