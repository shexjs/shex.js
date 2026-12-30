/** A Language Server Protocol server for ShEx.
 *
 * It is a thin adapter: every piece of language intelligence comes from
 * @shexjs/editor-services (the same range-aware parsing that drives the
 * shex.js web editors), and this file only translates between that module's
 * character-offset model and LSP's line/character Positions.
 *
 * What it serves, by document language:
 *   - shexc  (a ShEx schema): diagnostics, hover, go-to-definition and
 *     find-references over shape labels, a document outline, and completion of
 *     shape labels and prefixes.  `lintSchema` auto-detects ShExC / ShExJ /
 *     ShExR / DCTAP, so a schema in any of those four surface languages gets
 *     diagnostics here.  A ShExC schema also gets @shexjs/plugin-lint's
 *     findings (see lint.ts) as diagnostics, their fixes as quick fixes, and
 *     its formatter as document formatting.
 *   - turtle / trig (RDF data): diagnostics, and hover that expands a prefixed
 *     name to its IRI using the document's own PREFIX table.
 *   - shapemap: diagnostics.
 *
 * Cross-document validation (a data graph against a schema) is a workspace-level
 * operation -- which data, which schema, which shape map -- so it is exposed as
 * the `shex.validate` command rather than as automatic per-file diagnostics.
 */
"use strict";

import {
  createConnection, TextDocuments, ProposedFeatures, TextDocumentSyncKind,
  DiagnosticSeverity, SymbolKind, CompletionItemKind, SemanticTokensBuilder,
  type InitializeParams, type InitializeResult,
  type Diagnostic as LspDiagnostic, type Range as LspRange,
  type Hover, type Location, type DocumentSymbol, type CompletionItem,
  type SemanticTokens, type CodeAction, type TextEdit as LspTextEdit,
} from "vscode-languageserver/node";
import { TextDocument } from "vscode-languageserver-textdocument";
import * as ES from "@shexjs/editor-services";
import * as N3 from "n3";
import * as Lint from "./lint";

const connection = createConnection(ProposedFeatures.all);
const documents = new TextDocuments(TextDocument);

// --- languages -------------------------------------------------------------

type DocKind = "schema" | "turtle" | "shapemap";

/** Which family a document belongs to.  Anything that isn't obviously data or
 * a shape map is treated as a schema, and `lintSchema` sorts out which of the
 * four schema languages it actually is. */
function kindOf (doc: TextDocument): DocKind {
  switch (doc.languageId) {
    case "turtle": case "trig": case "ntriples": case "n-triples":
      return "turtle";
    case "shapemap": case "shex-shapemap":
      return "shapemap";
    default:
      return "schema"; // shexc, shexj, shexr, dctap, or unknown
  }
}

// --- offset <-> Position ----------------------------------------------------
// TextDocument already indexes its line starts, so it does the conversion;
// editor-services speaks half-open [from, to) character offsets.

function toRange (doc: TextDocument, r: ES.Range): LspRange {
  return { start: doc.positionAt(r.from), end: doc.positionAt(r.to) };
}

function severityOf (s: ES.Diagnostic["severity"]): DiagnosticSeverity {
  return s === "error" ? DiagnosticSeverity.Error
    : s === "warning" ? DiagnosticSeverity.Warning
    : DiagnosticSeverity.Information;
}

// --- diagnostics ------------------------------------------------------------

/** The syntactic diagnostics for a document, from whichever editor-services
 * parser its language calls for.  Parsing never throws here -- a broken buffer
 * is the normal case in an editor -- so anything unexpected becomes an empty
 * diagnostic list rather than a dropped connection. */
/** Turtle diagnostics that don't cry TriG.  editor-services' Turtle parser
 * can't read TriG's GRAPH blocks and flags them as syntax errors; the
 * validator's N3 reads both.  So when the Turtle parser complains, give N3 the
 * last word -- if N3 accepts the text it is valid (TriG) and those errors are
 * false.  A genuinely broken buffer fails both, and keeps the richer,
 * multi-error Turtle diagnostics. */
function turtleDiagnostics (text: string): ES.Diagnostic[] {
  const ds = ES.parseTurtle(text, {}).diagnostics;
  if (ds.length === 0) return ds;
  try { new N3.Parser({ baseIRI: "http://a.example/" }).parse(text); return []; } catch { /* genuinely invalid */ }
  return ds;
}

function diagnosticsFor (doc: TextDocument, imported?: unknown[]): LspDiagnostic[] {
  const text = doc.getText();
  let ds: ES.Diagnostic[] = [];
  let found: Lint.Finding[] = [];
  try {
    switch (kindOf(doc)) {
      case "turtle":   ds = turtleDiagnostics(text); break;
      case "shapemap": ds = ES.parseShapeMap(text, {} as any).diagnostics; break;
      case "schema":
        ds = ES.lintSchema(text, {});
        if (ES.schemaLanguage(text, {}) === "ShExC") {
          found = lintFindings(doc, imported);
          // the linter's syntax finding is the parser's, with a fix: say it once
          if (found.some(f => f.rule === "syntax")) ds = [];
        }
        break;
    }
  } catch (e) {
    connection.console.warn(`diagnostics failed for ${doc.uri}: ${(e as Error).message}`);
    return [];
  }
  return ds.map((d): LspDiagnostic => ({
    severity: severityOf(d.severity),
    range: toRange(doc, d),
    message: d.message,
    source: "shex",
  })).concat(found.map(f => findingDiagnostic(doc, f)));
}

// --- lint -------------------------------------------------------------------
// Findings are kept per document version, so a code-action request is
// answered from what the diagnostics were made of.

const lintHost: Lint.Host = {
  openText: uri => documents.get(uri)?.getText(),
  roots: [],
  warn: message => connection.console.warn(message),
};
const lintCache = new Map<string, { version: number; findings: Lint.Finding[]; imported: unknown[] }>();

function lintFindings (doc: TextDocument, imported?: unknown[]): Lint.Finding[] {
  const was = lintCache.get(doc.uri);
  // imports read for an earlier version serve until they are read again
  const using = imported || (was ? was.imported : []);
  let findings: Lint.Finding[] = [];
  try {
    findings = Lint.findings(doc.getText(), doc.uri, lintHost, using);
  } catch (e) {
    connection.console.warn(`lint failed for ${doc.uri}: ${(e as Error).message}`);
  }
  lintCache.set(doc.uri, { version: doc.version, findings, imported: using });
  return findings;
}

function findingRange (doc: TextDocument, f: Lint.Finding): LspRange {
  if (f.range) return { start: doc.positionAt(f.range[0]), end: doc.positionAt(f.range[1]) };
  if (f.location) return {
    start: { line: f.location.first_line - 1, character: f.location.first_column },
    end: { line: f.location.last_line - 1, character: f.location.last_column },
  };
  return { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
}

function findingDiagnostic (doc: TextDocument, f: Lint.Finding): LspDiagnostic {
  return {
    severity: severityOf(f.severity),
    range: findingRange(doc, f),
    message: f.message,
    source: "shex-lint",
    code: f.rule,
  };
}

function editsFor (doc: TextDocument, edits: Lint.TextEdit[]): LspTextEdit[] {
  return edits.map(e => ({ range: { start: doc.positionAt(e.start), end: doc.positionAt(e.end) }, newText: e.newText }));
}

function wholeDocument (doc: TextDocument, newText: string): LspTextEdit[] {
  return [{ range: { start: { line: 0, character: 0 }, end: doc.positionAt(doc.getText().length) }, newText }];
}

function publishDiagnostics (doc: TextDocument): void {
  connection.sendDiagnostics({ uri: doc.uri, diagnostics: diagnosticsFor(doc) });
  if (kindOf(doc) !== "schema" || !Lint.current().enable) return;
  // A schema that imports gets a second look once its imports are read:
  // only then can a reference be called undefined.
  const version = doc.version;
  Lint.imports(doc.getText(), doc.uri, lintHost).then(imported => {
    const now = documents.get(doc.uri);
    if (!imported || !now || now.version !== version) return;
    connection.sendDiagnostics({ uri: doc.uri, diagnostics: diagnosticsFor(now, imported) });
  }, e => connection.console.warn(`imports of ${doc.uri}: ${(e as Error).message}`));
}

// --- schema location helpers ------------------------------------------------

/** The shape labels a schema declares. */
function labelsOf (schema: ES.SchemaWithMeta | null): string[] {
  const shapes = (schema && schema.shapes) || [];
  return shapes.map((s: any) => s && s.id).filter((id: any): id is string => typeof id === "string");
}

/** The shape label whose declaration or a reference to which sits at `offset`,
 * and which of the two it is.  This is how a cursor on `@<Foo>` finds `<Foo>`,
 * and how a cursor on `<Foo>`'s own name finds its references. */
function labelAt (parsed: ES.ParsedShExC, offset: number):
    { label: string; on: "decl" | "ref" } | null {
  const has = (r: ES.Range | null) => !!r && offset >= r.from && offset <= r.to;
  for (const label of labelsOf(parsed.schema)) {
    if (has(parsed.locate.shapeLabel(label))) return { label, on: "decl" };
    if (parsed.locate.refs(label).some(has)) return { label, on: "ref" };
  }
  return null;
}

/** The prefix table a document declared, wherever the parser happened to hang
 * it -- best-effort, for completion and hover. */
function prefixesOf (obj: any): { [prefix: string]: string } {
  return (obj && (obj.prefixes || obj._prefixes || obj["@prefixes"])) || {};
}

// --- turtle hover: expand a prefixed name ----------------------------------

/** The `prefix:local` (or `<iri>`) token straddling `offset`, if any. */
function termAt (text: string, offset: number): string | null {
  const isTerm = (c: string) => /[^\s{}()\[\],;"'`]/.test(c);
  let from = offset, to = offset;
  while (from > 0 && isTerm(text[from - 1])) --from;
  while (to < text.length && isTerm(text[to])) ++to;
  const tok = text.slice(from, to);
  return tok.length ? tok : null;
}

// --- semantic tokens --------------------------------------------------------
// A thin *semantic* layer meant to sit over the client's TextMate base: it
// marks shape labels, distinguishing a shape's own declaration
// (`type.declaration`) from a reference to it (`type`) -- the one thing a regex
// grammar can't know.  Everything else (keywords, IRIs, strings, datatypes)
// stays the base grammar's job.

const SEMTOK_TYPES = ["type"];               // index 0
const SEMTOK_MODIFIERS = ["declaration"];    // bit 0

function buildSemanticTokens (doc: TextDocument): SemanticTokens {
  let parsed: ES.ParsedShExC;
  try { parsed = ES.parseShExC(doc.getText(), {}); } catch { return { data: [] }; }
  const toks: { line: number; char: number; len: number; mod: number }[] = [];
  const add = (r: ES.Range | null, mod: number) => {
    if (!r) return;
    const a = doc.positionAt(r.from), b = doc.positionAt(r.to);
    if (a.line !== b.line || b.character <= a.character) return; // shape labels are single-line
    toks.push({ line: a.line, char: a.character, len: b.character - a.character, mod });
  };
  for (const label of labelsOf(parsed.schema)) {
    add(parsed.locate.shapeLabel(label), 0b1);                   // the declaration
    for (const ref of parsed.locate.refs(label)) add(ref, 0);    // and its references
  }
  toks.sort((x, y) => x.line - y.line || x.char - y.char);       // builder needs sorted input
  const builder = new SemanticTokensBuilder();
  for (const t of toks) builder.push(t.line, t.char, t.len, 0 /* "type" */, t.mod);
  return builder.build();
}

// --- config -----------------------------------------------------------------

/** What a mouseover on a ShExC triple constraint should do: "highlight" (the
 * default) lets the client light the matching data triples -- so the server
 * gives no hover there, since the ShExJ tooltip would obscure the highlight;
 * "shexj" shows the constraint's ShExJ instead.  Set via the client's
 * `initializationOptions.schemaMouseover` and `shex.schemaMouseover` setting. */
let schemaMouseover: "highlight" | "shexj" = "highlight";
function readSchemaMouseover (v: unknown): void {
  if (v === "highlight" || v === "shexj") schemaMouseover = v;
}

// --- lifecycle --------------------------------------------------------------

connection.onInitialize((params: InitializeParams): InitializeResult => {
  const init = params.initializationOptions as { schemaMouseover?: unknown; lint?: unknown } | undefined;
  readSchemaMouseover(init?.schemaMouseover);
  lintHost.roots = Lint.rootsOf((params.workspaceFolders || []).map(f => f.uri).concat([params.rootUri || ""]));
  Lint.configure(Lint.readSettings(init?.lint));
  return {
    capabilities: {
      textDocumentSync: TextDocumentSyncKind.Incremental,
      hoverProvider: true,
      definitionProvider: true,
      referencesProvider: true,
      documentSymbolProvider: true,
      completionProvider: { triggerCharacters: ["@", "&", ":", "<"] },
      codeActionProvider: { codeActionKinds: ["quickfix", "source.fixAll.shex"] },
      documentFormattingProvider: true,
      executeCommandProvider: { commands: ["shex.validate"] },
      semanticTokensProvider: {
        legend: { tokenTypes: SEMTOK_TYPES, tokenModifiers: SEMTOK_MODIFIERS },
        full: true,
      },
    },
    serverInfo: { name: "shex-language-server" },
  };
});

connection.onDidChangeConfiguration(change => {
  const shex = (change.settings as { shex?: { schemaMouseover?: unknown; lint?: unknown } } | undefined)?.shex;
  readSchemaMouseover(shex?.schemaMouseover);
  if (shex && shex.lint !== undefined) {
    Lint.configure(Lint.readSettings(shex.lint, Lint.current()));
    documents.all().forEach(publishDiagnostics);
  }
});

connection.languages.semanticTokens.on((params): SemanticTokens => {
  const doc = documents.get(params.textDocument.uri);
  if (!doc || kindOf(doc) !== "schema") return { data: [] };
  return buildSemanticTokens(doc);
});

// (an open is a change of content too -- TextDocuments raises both -- so one handler: two would lint
// every document twice as it opens, and publish the second answer after whatever was asked next)
documents.onDidChangeContent(e => publishDiagnostics(e.document));
documents.onDidClose(e => {
  lintCache.delete(e.document.uri);
  connection.sendDiagnostics({ uri: e.document.uri, diagnostics: [] });
});

// --- quick fixes and formatting ---------------------------------------------

/** A finding's fixes, for the findings the request's range touches.  A fix
 * that changes which data conforms says so in its title and is never the
 * preferred one: an editor's "fix all" must not decide that for the author. */
connection.onCodeAction(({ textDocument, range, context }): CodeAction[] => {
  const doc = documents.get(textDocument.uri);
  if (!doc || kindOf(doc) !== "schema") return [];
  const cached = lintCache.get(doc.uri);
  const found = cached && cached.version === doc.version ? cached.findings : lintFindings(doc);
  const only = context.only;
  const wants = (kind: string) => !only || only.some(k => kind === k || kind.startsWith(k + "."));
  const actions: CodeAction[] = [];
  if (wants("quickfix")) {
    const from = doc.offsetAt(range.start), to = doc.offsetAt(range.end);
    for (const f of found) {
      if (!f.fixes || !f.range || f.range[0] > to || f.range[1] < from) continue;
      const diagnostic = findingDiagnostic(doc, f);
      f.fixes.forEach((fix, i) => actions.push({
        title: fix.changesMeaning ? fix.title + " (changes what conforms)" : fix.title,
        kind: "quickfix",
        diagnostics: [diagnostic],
        isPreferred: i === 0 && !fix.changesMeaning,
        edit: { changes: { [doc.uri]: editsFor(doc, fix.edits) } },
      }));
    }
  }
  if (only && wants("source.fixAll.shex")) {
    const fixed = Lint.fixAll(doc.getText(), doc.uri, lintHost, cached ? cached.imported : []);
    if (fixed !== null)
      actions.push({
        title: "Fix all that change no data's conformance",
        kind: "source.fixAll.shex",
        edit: { changes: { [doc.uri]: wholeDocument(doc, fixed) } },
      });
  }
  return actions;
});

connection.onDocumentFormatting(({ textDocument, options }): LspTextEdit[] => {
  const doc = documents.get(textDocument.uri);
  if (!doc || kindOf(doc) !== "schema" || ES.schemaLanguage(doc.getText(), {}) !== "ShExC") return [];
  const out = Lint.format(doc.getText(), options.insertSpaces === false ? 2 : options.tabSize || 2);
  return out === null ? [] : wholeDocument(doc, out);
});

// --- hover ------------------------------------------------------------------

connection.onHover(({ textDocument, position }): Hover | null => {
  const doc = documents.get(textDocument.uri);
  if (!doc) return null;
  const text = doc.getText();
  const offset = doc.offsetAt(position);

  if (kindOf(doc) === "turtle") {
    const parsed = ES.parseTurtle(text, {});
    const tok = termAt(text, offset);
    const m = tok && /^([A-Za-z][\w.-]*)?:(\S*)$/.exec(tok);
    if (m && parsed.prefixes && m[1] !== undefined && (m[1] in parsed.prefixes || "" in parsed.prefixes)) {
      const iri = (parsed.prefixes[m[1]] ?? parsed.prefixes[""]) + (m[2] || "");
      return { contents: { kind: "markdown", value: "`" + iri + "`" } };
    }
    return null;
  }

  // schema (ShExC): the constraint, then the shape, then a resolved reference
  let parsed: ES.ParsedShExC;
  try { parsed = ES.parseShExC(text, {}); } catch { return null; }

  const at = parsed.locate.exprAt(offset);
  if (at) {
    // In "highlight" mode the client lights the matching data triples on
    // mouseover; a ShExJ tooltip here would just cover them, so give none.
    if (schemaMouseover !== "shexj") return null;
    const e: any = at.expr;
    const head = e && e.predicate ? "**" + e.predicate + "**\n\n" : "";
    return {
      contents: { kind: "markdown", value: head + "```json\n" + JSON.stringify(at.expr, null, 2) + "\n```" },
      range: toRange(doc, at.range),
    };
  }
  const here = labelAt(parsed, offset);
  if (here) {
    const decl = parsed.locate.shape(here.label);
    return {
      contents: { kind: "markdown", value: "**shape** `" + here.label + "`" },
      range: (here.on === "ref" ? undefined : decl ? toRange(doc, decl) : undefined),
    };
  }
  const sh = parsed.locate.shapeAt(offset);
  if (sh) return { contents: { kind: "markdown", value: "**shape** `" + sh.label + "`" }, range: toRange(doc, sh.range) };
  return null;
});

// --- definition / references (shape labels) --------------------------------

connection.onDefinition(({ textDocument, position }): Location | null => {
  const doc = documents.get(textDocument.uri);
  if (!doc || kindOf(doc) !== "schema") return null;
  let parsed: ES.ParsedShExC;
  try { parsed = ES.parseShExC(doc.getText(), {}); } catch { return null; }
  const here = labelAt(parsed, doc.offsetAt(position));
  if (!here) return null;
  const decl = parsed.locate.shape(here.label) || parsed.locate.shapeLabel(here.label);
  return decl ? { uri: doc.uri, range: toRange(doc, decl) } : null;
});

connection.onReferences(({ textDocument, position, context }): Location[] => {
  const doc = documents.get(textDocument.uri);
  if (!doc || kindOf(doc) !== "schema") return [];
  let parsed: ES.ParsedShExC;
  try { parsed = ES.parseShExC(doc.getText(), {}); } catch { return []; }
  const here = labelAt(parsed, doc.offsetAt(position));
  if (!here) return [];
  const ranges = parsed.locate.refs(here.label).slice();
  if (context.includeDeclaration) {
    const d = parsed.locate.shapeLabel(here.label);
    if (d) ranges.push(d);
  }
  return ranges.map(r => ({ uri: doc.uri, range: toRange(doc, r) }));
});

// --- outline ----------------------------------------------------------------

connection.onDocumentSymbol(({ textDocument }): DocumentSymbol[] => {
  const doc = documents.get(textDocument.uri);
  if (!doc || kindOf(doc) !== "schema") return [];
  let parsed: ES.ParsedShExC;
  try { parsed = ES.parseShExC(doc.getText(), {}); } catch { return []; }
  const out: DocumentSymbol[] = [];
  for (const label of labelsOf(parsed.schema)) {
    const whole = parsed.locate.shape(label);
    const name = parsed.locate.shapeLabel(label);
    if (!whole) continue;
    out.push({
      name: label,
      kind: SymbolKind.Interface,
      range: toRange(doc, whole),
      selectionRange: toRange(doc, name || whole),
    });
  }
  return out;
});

// --- completion (shape labels + prefixes) ----------------------------------

connection.onCompletion(({ textDocument }): CompletionItem[] => {
  const doc = documents.get(textDocument.uri);
  if (!doc || kindOf(doc) !== "schema") return [];
  let parsed: ES.ParsedShExC;
  try { parsed = ES.parseShExC(doc.getText(), {}); } catch { return []; }
  const items: CompletionItem[] = labelsOf(parsed.schema).map(label => ({
    label, kind: CompletionItemKind.Interface, detail: "shape",
  }));
  const prefixes = prefixesOf(parsed.schema);
  for (const p of Object.keys(prefixes))
    items.push({ label: p + ":", kind: CompletionItemKind.Module, detail: prefixes[p] });
  return items;
});

// --- validate & manifest commands -------------------------------------------
// Loaded lazily: a schema-only editing session shouldn't pay to load the
// validator, and clients that never invoke these shouldn't either.  Only
// `shex.validate` is advertised in executeCommandProvider; `shex.repair` (see
// repair.ts) and the manifest commands are reached by the editor manifest browsers' direct executeCommand
// requests, which don't need advertisement (and advertising them would make
// clients auto-register colliding VS Code commands -- see the client shells).

connection.onExecuteCommand(async params => {
  const args = (params.arguments || []) as any[];
  try {
    switch (params.command) {
      case "shex.validate": {
        const [schemaText, dataText, shapeMapText, base] = args as string[];
        return require("./validate").validate(schemaText, dataText, shapeMapText, base || undefined);
      }
      case "shex.repair": {
        const [schemaText, dataText, shapeMapText, base, options] = args;
        return require("./repair").repair(schemaText, dataText, shapeMapText, base || undefined, options || {}, lintHost);
      }
      case "shex.loadManifest": {
        const [manifestText, manifestPath] = args as string[];
        return require("./manifest").loadManifest(manifestText, manifestPath || undefined);
      }
      case "shex.runManifestEntry": {
        const [schemaText, dataText, queryMapText, expectedStatus, base] = args as string[];
        return require("./manifest").runEntry(schemaText, dataText, queryMapText, expectedStatus, base || undefined);
      }
      default:
        return null;
    }
  } catch (e) {
    connection.console.error(params.command + ": " + (e as Error).message);
    return { errors: [String((e as Error).message)] };
  }
});

// --- go ---------------------------------------------------------------------

documents.listen(connection);
connection.listen();
