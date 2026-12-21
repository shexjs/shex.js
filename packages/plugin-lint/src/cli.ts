/** shex-lint: the linter and the formatter on a command line. */

import * as Fs from "fs";
import * as Path from "path";
import {pathToFileURL, fileURLToPath} from "url";
import {linter, fixWith} from "./plugin-lint";
import {loadImports, parseShExC, Imported, LintOptions, RulePack} from "./linter";
import {format} from "./format";
import type {Finding, Severity} from "./edits";

export interface Io {
  out (text: string): void;
  err (text: string): void;
  /** the text of a file or URL */
  read (ref: string): Promise<string>;
  write (path: string, text: string): void;
  /** load a plug-in module */
  load (name: string): any;
}

export const Usage = `shex-lint [options] <schema>...

  <schema>             a ShExC file or URL

  --fix                apply the fixes that don't change what a schema means, and write it back
  --fix-meaning        apply those that do, too (they are suggestions: read the result)
  --format             lay the schema out (with or without --fix)
  -o, --output <file>  write the result there rather than over the schema ("-": standard output)
  --print-width <n>    columns the formatter fits lines in (80)
  --indent <n>         spaces per level (2)
  --plugin <module>    add a module's rules, e.g. @shexjs/plugin-wikibase (may be repeated)
  --rule <id>=<off|error|warning|info>
                       turn a rule off, or on at that severity (may be repeated)
  --no-imports         don't fetch what the schema IMPORTs
  --json               findings as JSON
  --list-rules         the rules in force, and stop
  -h, --help

Exit status: 0 when no finding is an error, 1 when one is, 2 for a command that can't be run.`;

function isUrl (ref: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(ref);
}

export const nodeIo: Io = {
  out: text => { process.stdout.write(text + "\n"); },
  err: text => { process.stderr.write(text + "\n"); },
  read: async ref => {
    if (ref.startsWith("file://")) return Fs.readFileSync(fileURLToPath(ref), "utf8");
    if (!isUrl(ref)) return Fs.readFileSync(ref, "utf8");
    const response = await fetch(ref, {headers: {accept: "text/shex,text/plain;q=0.9,*/*;q=0.1"}});
    if (!response.ok) throw new Error(`GET ${ref} returned ${response.status}`);
    return response.text();
  },
  write: (path, text) => Fs.writeFileSync(path, text),
  load: name => require(/^\.\.?[/\\]/.test(name) ? Path.resolve(name) : name),
};

/** `line:column` as editors count them */
function place (finding: Finding): string {
  return finding.location ? `${finding.location.first_line}:${finding.location.first_column + 1}` : "-";
}

export function report (finding: Finding): string {
  const fixable = finding.fixes && finding.fixes.length
    ? `\n      ${finding.fixes[0].changesMeaning ? "suggestion" : "fix"}: ${finding.fixes[0].title}` : "";
  const evidence = finding.evidence ? `  [${finding.evidence.failing} of ${finding.evidence.of}]` : "";
  return `  ${place(finding).padEnd(8)} ${finding.severity.padEnd(8)} ${finding.message}${evidence}  (${finding.rule})${fixable}`;
}

export async function main (argv: string[], io: Io = nodeIo): Promise<number> {
  const schemas: string[] = [], plugins: string[] = [];
  const rules: {[id: string]: "off" | Severity} = {};
  const flags = {fix: false, meaning: false, format: false, json: false, imports: true, list: false};
  let output: string | undefined, printWidth: number | undefined, indent: number | undefined;
  for (let i = 0; i < argv.length; ++i) {
    const arg = argv[i];
    const value = (): string => {
      if (i + 1 >= argv.length) throw new Error(`${arg} needs a value`);
      return argv[++i];
    };
    try {
      if (arg === "-h" || arg === "--help") { io.out(Usage); return 0; }
      else if (arg === "--fix") flags.fix = true;
      else if (arg === "--fix-meaning") flags.fix = flags.meaning = true;
      else if (arg === "--format") flags.format = true;
      else if (arg === "--json") flags.json = true;
      else if (arg === "--no-imports") flags.imports = false;
      else if (arg === "--list-rules") flags.list = true;
      else if (arg === "-o" || arg === "--output") output = value();
      else if (arg === "--print-width") printWidth = Number(value());
      else if (arg === "--indent") indent = Number(value());
      else if (arg === "--plugin") plugins.push(value());
      else if (arg === "--rule") {
        const m = /^([^=]+)=(off|error|warning|info)$/.exec(value());
        if (!m) throw new Error("--rule takes <id>=<off|error|warning|info>");
        rules[m[1]] = m[2] as "off" | Severity;
      } else if (arg.startsWith("-") && arg !== "-") throw new Error(`unknown option ${arg}`);
      else schemas.push(arg);
    } catch (e: any) {
      io.err(`shex-lint: ${e.message}\n\n${Usage}`);
      return 2;
    }
  }
  const packs: RulePack[] = [];
  for (const name of plugins) {
    let mod: any;
    try {
      mod = io.load(name);
    } catch (e: any) {
      io.err(`shex-lint: can't load plug-in ${name}: ${String(e.message).split("\n")[0]}`);
      return 2;
    }
    if (!mod || !mod.lintRules || !Array.isArray(mod.lintRules.rules)) {
      io.err(`shex-lint: ${name} exports no lintRules`);
      return 2;
    }
    packs.push(mod.lintRules);
  }
  const using = linter(...packs);
  if (flags.list) {
    for (const rule of using.ruleList())
      io.out(`${rule.id.padEnd(36)} ${(rule.optIn ? "(off)" : rule.severity).padEnd(8)} ${rule.description}`);
    return 0;
  }
  if (schemas.length === 0) {
    io.err(Usage);
    return 2;
  }
  if (output !== undefined && schemas.length > 1) {
    io.err("shex-lint: --output takes one schema");
    return 2;
  }
  const formatOptions = Object.assign({}, printWidth !== undefined ? {printWidth} : {}, indent !== undefined ? {indent} : {});
  let worst = 0;
  const json: any[] = [];
  for (const ref of schemas) {
    let text: string;
    try {
      text = await io.read(ref);
    } catch (e: any) {
      io.err(`shex-lint: can't read ${ref}: ${String(e.message).split("\n")[0]}`);
      worst = 2;
      continue;
    }
    const url = isUrl(ref) ? ref : pathToFileURL(Path.resolve(ref)).href;
    // imports are fetched once, from the schema as it stands
    let imported: Imported[] = [];
    const notes: string[] = [];
    if (flags.imports) {
      try {
        const loaded = await loadImports(parseShExC(text, url), io.read, url);
        imported = loaded.imported;
        for (const f of loaded.failed) notes.push(`can't load IMPORT <${f.url}>: ${f.error}`);
      } catch (e) {
        // it doesn't parse: the syntax rule will say so, and a fix may find imports later
      }
    }
    const opts: LintOptions = {url, imported, rules};
    const original = text;
    let findings: Finding[], applied: Finding[] = [];
    if (flags.fix) {
      // a fix can bring an IMPORT into view (or into being): load and go round again
      for (let round = 0; ; ++round) {
        const fixed = fixWith(using, text, Object.assign({meaning: flags.meaning}, opts));
        text = fixed.text;
        applied.push(...fixed.applied);
        findings = fixed.remaining;
        if (!flags.imports || round >= 3) break;
        let wanted: string[];
        try { wanted = parseShExC(text, url).imports || []; } catch (e) { break; }
        if (wanted.every(w => imported.some(i => i.url === w))) break;
        const loaded = await loadImports(parseShExC(text, url), io.read, url);
        if (loaded.imported.length === imported.length) {
          for (const f of loaded.failed) notes.push(`can't load IMPORT <${f.url}>: ${f.error}`);
          break;
        }
        imported = opts.imported = loaded.imported;
      }
    } else
      findings = using.lint(text, opts).findings;
    if (flags.format) {
      try {
        text = format(text, formatOptions);
      } catch (e: any) {
        notes.push(`not formatted: ${e.message}`);
      }
    }
    if (findings.some(f => f.severity === "error")) worst = Math.max(worst, 1);
    if (text !== original || output !== undefined) {
      const to = output !== undefined ? output : isUrl(ref) ? "-" : ref;
      if (to === "-") { if (!flags.json) io.out(text.replace(/\n$/, "")); }
      else io.write(to, text);
    }
    if (flags.json)
      json.push({schema: ref, applied, findings, notes, text: text !== original ? text : undefined});
    else {
      const say = output === "-" || (isUrl(ref) && text !== original) ? io.err : io.out;
      if (applied.length || findings.length || notes.length) say(ref);
      for (const f of applied) say(`  ${place(f).padEnd(8)} fixed    ${f.fixes![0].title}  (${f.rule})`);
      for (const f of findings) say(report(f));
      for (const n of notes) say(`  note: ${n}`);
      const count = (s: Severity): number => findings.filter(f => f.severity === s).length;
      if (applied.length || findings.length)
        say(`  ${applied.length ? applied.length + " fixed, " : ""}${count("error")} error${count("error") === 1 ? "" : "s"}, `
            + `${count("warning")} warning${count("warning") === 1 ? "" : "s"}, ${count("info")} info`);
    }
  }
  if (flags.json) io.out(JSON.stringify(json.length === 1 ? json[0] : json, null, 2));
  return worst;
}
