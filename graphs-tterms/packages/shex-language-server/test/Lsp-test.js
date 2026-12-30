/** End-to-end LSP smoke tests: spawn the server over stdio and drive it with a
 * tiny JSON-RPC client, exercising the handshake, diagnostics, and the schema
 * language features. */
"use strict";

const { expect } = require("chai");
const cp = require("child_process");
const path = require("path");

function lspClient () {
  const server = cp.spawn(process.execPath,
    [path.join(__dirname, "..", "lib", "server.js"), "--stdio"],
    { stdio: ["pipe", "pipe", "pipe"] });
  let buf = Buffer.alloc(0);
  const waiters = [];
  server.stdout.on("data", d => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      const headerEnd = buf.indexOf("\r\n\r\n");
      if (headerEnd < 0) break;
      const m = /Content-Length: (\d+)/i.exec(buf.slice(0, headerEnd).toString());
      const start = headerEnd + 4, len = m ? +m[1] : 0;
      if (buf.length < start + len) break;
      const msg = JSON.parse(buf.slice(start, start + len).toString());
      buf = buf.slice(start + len);
      for (let i = waiters.length - 1; i >= 0; --i)
        if (waiters[i].pred(msg)) waiters.splice(i, 1)[0].resolve(msg);
    }
  });
  let id = 0;
  const send = obj => {
    const s = JSON.stringify(obj);
    server.stdin.write("Content-Length: " + Buffer.byteLength(s) + "\r\n\r\n" + s);
  };
  const wait = (pred, ms = 5000) => new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error("timeout")), ms);
    waiters.push({ pred, resolve: msg => { clearTimeout(t); res(msg); } });
  });
  return {
    request: (method, params) => { const rid = ++id; const p = wait(m => m.id === rid); send({ jsonrpc: "2.0", id: rid, method, params }); return p; },
    notify: (method, params) => send({ jsonrpc: "2.0", method, params }),
    // the nth from now.  Ask for all you expect before sending: messages that
    // arrive in one chunk are all dispatched before an `await` resumes
    diagnostics: (uri, nth = 1) => {
      let seen = 0;
      return wait(m => m.method === "textDocument/publishDiagnostics" && m.params.uri === uri && ++seen === nth);
    },
    kill: () => server.kill(),
  };
}

const posAt = (text, offset) => {
  let line = 0, last = 0;
  for (let i = 0; i < offset; ++i) if (text[i] === "\n") { ++line; last = i + 1; }
  return { line, character: offset - last };
};

describe("shex language server", function () {
  this.timeout(15000);
  let c;

  before(async () => {
    c = lspClient();
    const init = await c.request("initialize", { processId: process.pid, rootUri: null, capabilities: {} });
    expect(init.result.capabilities.hoverProvider, "hover capability").to.equal(true);
    expect(init.result.capabilities.definitionProvider, "definition capability").to.equal(true);
    c.notify("initialized", {});
  });
  after(() => c && c.kill());

  it("flags a syntactically broken ShExC schema", async () => {
    const uri = "file:///broken.shex";
    const p = c.diagnostics(uri);
    c.notify("textDocument/didOpen", { textDocument: { uri, languageId: "shexc", version: 1, text: "PREFIX : <http://x/>\n:S { :p @" } });
    const d = await p;
    expect(d.params.diagnostics.length, JSON.stringify(d.params.diagnostics)).to.be.greaterThan(0);
  });

  it("passes a valid schema and answers definition, references, symbols", async () => {
    const uri = "file:///ok.shex";
    const text = "PREFIX : <http://x/>\n:Person { :name . ; :knows @:Person * }\n";
    const p = c.diagnostics(uri);
    c.notify("textDocument/didOpen", { textDocument: { uri, languageId: "shexc", version: 1, text } });
    const d = await p;
    expect(d.params.diagnostics.filter(x => x.severity === 1), "no errors").to.eql([]);

    // cursor on the @:Person reference resolves to the :Person declaration
    const def = await c.request("textDocument/definition", { textDocument: { uri }, position: posAt(text, text.indexOf("@:Person") + 2) });
    expect(def.result, "definition found").to.be.ok;

    // documentSymbol lists the shape (by its resolved IRI)
    const syms = await c.request("textDocument/documentSymbol", { textDocument: { uri } });
    expect((syms.result || []).map(s => s.name)).to.include("http://x/Person");

    // references from the declaration include the @:Person use site
    const refs = await c.request("textDocument/references", { textDocument: { uri }, position: posAt(text, text.indexOf(":Person {") + 1), context: { includeDeclaration: false } });
    expect((refs.result || []).length, "one reference").to.be.greaterThan(0);
  });

  describe("lint", () => {
    const open = (uri, text, version = 1) => {
      const p = c.diagnostics(uri);
      c.notify("textDocument/didOpen", { textDocument: { uri, languageId: "shexc", version, text } });
      return p;
    };
    const everything = text => ({ start: { line: 0, character: 0 }, end: posAt(text, text.length) });
    // what a client does with a WorkspaceEdit's edits for one document
    const applyTo = (text, edits) => {
      const at = p => { let o = 0; for (let l = 0; l < p.line; ++l) o = text.indexOf("\n", o) + 1; return o + p.character; };
      return edits.map(e => ({ from: at(e.range.start), to: at(e.range.end), newText: e.newText }))
        .sort((a, b) => b.from - a.from)
        .reduce((t, e) => t.slice(0, e.from) + e.newText + t.slice(e.to), text);
    };

    it("advertises quick fixes and formatting", async () => {
      const again = lspClient();
      try {
        const init = await again.request("initialize", { processId: process.pid, rootUri: null, capabilities: {} });
        expect(init.result.capabilities.codeActionProvider.codeActionKinds).to.eql(["quickfix", "source.fixAll.shex"]);
        expect(init.result.capabilities.documentFormattingProvider).to.equal(true);
      } finally { again.kill(); }
    });

    it("says a syntax error once, with the fix that mends it", async () => {
      const uri = "file:///lint-syntax.shex";
      const text = "PREFIX : <http://x/>\n<S> {\n  :p .\n  :q .\n}\n";
      const d = (await open(uri, text)).params.diagnostics;
      expect(d.map(x => [x.source, x.code, x.severity, x.range.start.line])).to.eql([["shex-lint", "syntax", 1, 3]]);
      expect(d[0].message).to.include("missing `;`");
      const acts = (await c.request("textDocument/codeAction", { textDocument: { uri }, range: d[0].range, context: { diagnostics: d } })).result;
      expect(acts.map(a => [a.title, a.kind, a.isPreferred])).to.eql([["add the missing `;`", "quickfix", true]]);
      expect(applyTo(text, acts[0].edit.changes[uri])).to.equal("PREFIX : <http://x/>\n<S> {\n  :p . ;\n  :q .\n}\n");
    });

    it("reports findings a parser can't: unsatisfiable, a datatype in a value set, a near-miss reference", async () => {
      const uri = "file:///lint-findings.shex";
      const text = "PREFIX : <http://x/>\nPREFIX xsd: <http://www.w3.org/2001/XMLSchema#>\n"
        + "<Person> {\n  :name [ xsd:string ] ;\n  :knows @<Persn> * ;\n  :mark [ ] ?\n}\n";
      const d = (await open(uri, text)).params.diagnostics;
      expect(d.map(x => [x.code, x.severity, x.range.start.line]).sort()).to.eql([
        ["datatype-in-value-set", 2, 3],
        ["undefined-reference", 1, 4],
        ["unsatisfiable", 2, 5],
      ]);
      const acts = (await c.request("textDocument/codeAction", { textDocument: { uri }, range: everything(text), context: { diagnostics: d } })).result;
      // these change which data conforms: offered, labelled, never preferred
      expect(acts.map(a => [a.title, a.isPreferred]).sort()).to.eql([
        ["refer to <Person> (changes what conforms)", false],
        ["write `.`, which admits any value (changes what conforms)", false],
        ["write xsd:string (changes what conforms)", false],
      ]);
      const fixed = acts.reduce((t, a) => applyTo(t, a.edit.changes[uri]), text);  // they don't overlap
      expect(fixed).to.include(":name xsd:string ;").and.to.include("@<Person> *");
    });

    it("a quick fix is offered only where its finding is", async () => {
      const uri = "file:///lint-findings.shex";
      const none = await c.request("textDocument/codeAction", { textDocument: { uri },
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } }, context: { diagnostics: [] } });
      expect(none.result).to.eql([]);
    });

    it("fix-all applies the fixes that change no data's conformance, and only when asked for", async () => {
      const uri = "file:///lint-fixall.shex";
      const text = "PREFIX : <http://x/>\nPREFIX unused: <http://y/>\n<S> { :p [ <http://y/v> ] }\n";
      const d = (await open(uri, text)).params.diagnostics;
      expect(d.map(x => x.code).sort()).to.eql(["unused-prefix"]);
      const range = everything(text);
      const quick = (await c.request("textDocument/codeAction", { textDocument: { uri }, range, context: { diagnostics: d } })).result;
      expect(quick.map(a => a.kind)).to.eql(["quickfix"]);
      const all = (await c.request("textDocument/codeAction", { textDocument: { uri }, range, context: { diagnostics: d, only: ["source.fixAll"] } })).result;
      expect(all.map(a => a.kind)).to.eql(["source.fixAll.shex"]);
      expect(applyTo(text, all[0].edit.changes[uri])).to.equal("PREFIX : <http://x/>\n<S> { :p [ <http://y/v> ] }\n");
    });

    it("formats a document, and leaves a formatted one alone", async () => {
      const uri = "file:///lint-format.shex";
      const text = "PREFIX : <http://x/>\n<S>{:p [1 2]*;:q @<T>?}\n<T> {\n    :r .\n}\n";
      await open(uri, text);
      const edits = (await c.request("textDocument/formatting", { textDocument: { uri }, options: { tabSize: 4, insertSpaces: true } })).result;
      const out = applyTo(text, edits);
      expect(out).to.equal("PREFIX : <http://x/>\n<S> { :p [ 1 2 ] * ; :q @<T> ? }\n<T> {\n    :r .\n}\n");
      const uri2 = "file:///lint-formatted.shex";
      await open(uri2, out);
      const again = (await c.request("textDocument/formatting", { textDocument: { uri: uri2 }, options: { tabSize: 4, insertSpaces: true } })).result;
      expect(again).to.eql([]);
    });

    it("reads a file's IMPORTs before calling a reference undefined", async () => {
      const dir = require("fs").mkdtempSync(path.join(require("os").tmpdir(), "shex-lsp-"));
      try {
        require("fs").writeFileSync(path.join(dir, "address.shex"), "PREFIX : <http://x/>\n:Address { :street . }\n");
        const uri = require("url").pathToFileURL(path.join(dir, "person.shex")).href;
        const text = "PREFIX : <http://x/>\nIMPORT <address>\n:Person { :home @:Address ; :work @:Adress }\n";
        // first without the imports (nothing can be said of references), then with
        const first = c.diagnostics(uri), both = c.diagnostics(uri, 2);
        c.notify("textDocument/didOpen", { textDocument: { uri, languageId: "shexc", version: 1, text } });
        expect((await first).params.diagnostics).to.eql([]);
        const second = (await both).params.diagnostics;
        expect(second.map(x => [x.code, x.message])).to.eql([["undefined-reference", ":Adress is not declared; did you mean :Address?"]]);
      } finally {
        require("fs").rmSync(dir, { recursive: true, force: true });
      }
    });

    it("takes settings: a rule turned off, a plug-in's rules added, the lot turned off", async () => {
      const uri = "file:///lint-settings.shex";
      const text = "PREFIX unused: <http://y/>\nPREFIX ps: <http://www.wikidata.org/prop/statement/>\n"
        + "PREFIX p: <http://www.wikidata.org/prop/>\n<S> { p:P31 { ps:P31 . * } }\n";
      expect((await open(uri, text)).params.diagnostics.map(x => x.code)).to.eql(["unused-prefix"]);
      let p = c.diagnostics(uri);
      c.notify("workspace/didChangeConfiguration", { settings: { shex: { lint: { rules: { "unused-prefix": "off" }, plugins: ["@shexjs/plugin-wikibase"] } } } });
      expect((await p).params.diagnostics.map(x => x.code)).to.eql(["wikibase/statement-value-cardinality"]);
      p = c.diagnostics(uri);
      c.notify("workspace/didChangeConfiguration", { settings: { shex: { lint: { enable: false } } } });
      expect((await p).params.diagnostics).to.eql([]);
      p = c.diagnostics(uri);
      c.notify("workspace/didChangeConfiguration", { settings: { shex: { lint: { enable: true, rules: {}, plugins: [] } } } });
      expect((await p).params.diagnostics.map(x => x.code)).to.eql(["unused-prefix"]);
    });
  });

  describe("repair command", () => {
    const schema = "PREFIX : <http://x/>\nPREFIX xsd: <http://www.w3.org/2001/XMLSchema#>\n<S> {\n  :name xsd:string ;\n  :age xsd:integer\n}\n";
    const data = "PREFIX : <http://x/>\n<a> :name \"A\" , \"Ay\" .\n<b> :name \"B\" ; :age 3 .\n";
    const run = (...args) => c.request("workspace/executeCommand", { command: "shex.repair", arguments: args }).then(r => r.result);
    it("answers the repaired text and an account of it", async () => {
      const r = await run(schema, data, "<a>@<S>\n<b>@<S>", "http://d/");
      expect(r.changed).to.equal(true);
      expect(r.text).to.equal(schema.replace("xsd:string ;", "xsd:string + ;").replace("xsd:integer\n", "xsd:integer ?\n"));
      expect(r.applied.map(p => [p.title, p.line, p.evidence.failing, p.evidence.of])).to.eql([
        ["allow more than one :name", 4, 1, 2], ["make :age optional", 5, 1, 2]]);
      expect(r.before.map(s => s.conformant)).to.eql([false, true]);
      expect(r.after.map(s => s.conformant)).to.eql([true, true]);
    });
    it("takes the repairer's options", async () => {
      const r = await run(schema, data, "<a>@<S>\n<b>@<S>", "http://d/", { tolerance: 0.5 });
      expect(r.changed).to.equal(false);
      expect(r.held.map(p => p.title).sort()).to.eql(["allow more than one :name", "make :age optional"]);
    });
    it("says so when there is nothing to work on", async () => {
      expect((await run(schema, data, "", "http://d/")).errors[0]).to.match(/no shape map/);
      expect((await run("<S> { (((", data, "<a>@<S>", "http://d/")).errors[0]).to.match(/doesn't parse/);
    });
  });

  it("schemaMouseover: highlight gives no ShExJ tooltip; shexj does", async () => {
    const uri = "file:///hovercfg.shex";
    const text = "PREFIX : <http://x/>\n:S {\n  :p .\n}\n";
    const pos = posAt(text, text.indexOf(":p") + 1);
    c.notify("textDocument/didOpen", { textDocument: { uri, languageId: "shexc", version: 1, text } });
    // default is "highlight": the client lights the data, so no tooltip here
    let hov = await c.request("textDocument/hover", { textDocument: { uri }, position: pos });
    expect(hov.result, "highlight mode: no constraint tooltip").to.equal(null);
    // switch to shexj: the constraint's ShExJ comes back
    c.notify("workspace/didChangeConfiguration", { settings: { shex: { schemaMouseover: "shexj" } } });
    hov = await c.request("textDocument/hover", { textDocument: { uri }, position: pos });
    expect(JSON.stringify(hov.result || {}), "shexj mode: JSON tooltip").to.include("TripleConstraint");
  });

  it("expands a prefixed name on hover in Turtle", async () => {
    const uri = "file:///d.ttl";
    const text = "PREFIX ex: <http://ex/>\nex:a ex:p ex:b .\n";
    const p = c.diagnostics(uri);
    c.notify("textDocument/didOpen", { textDocument: { uri, languageId: "turtle", version: 1, text } });
    await p;
    const hov = await c.request("textDocument/hover", { textDocument: { uri }, position: posAt(text, text.indexOf("ex:p") + 1) });
    expect(JSON.stringify(hov.result || {}), "expanded IRI").to.include("http://ex/p");
  });

  // The same examples the REPL and README use -- one shape carried across
  // ShExC / ShExJ / ShExR schemas and Turtle / TriG data (examples/examples.js).
  const validateCmd = (schema, data, map) =>
    c.request("workspace/executeCommand", { command: "shex.validate", arguments: [schema, data, map] });
  const status = res => (res.result && res.result.results && res.result.results[0] || {}).status || JSON.stringify(res.result);

  // One shape across the three schema languages and both data syntaxes.
  const TTL = "PREFIX : <http://x/>\n:n :p 1 .";
  const MAP = "<http://x/n>@<http://x/S>";
  const SHEXJ = JSON.stringify({ type: "Schema", shapes: [{ id: "http://x/S", type: "ShapeDecl", shapeExpr: { type: "Shape", expression: { type: "TripleConstraint", predicate: "http://x/p" } } }] });
  const SHEXR = "PREFIX sx: <http://www.w3.org/ns/shex#>\nPREFIX : <http://x/>\n[] a sx:Schema ; sx:shapes ( :S ) .\n:S a sx:ShapeDecl ; sx:shapeExpr [ a sx:Shape ; sx:expression [ a sx:TripleConstraint ; sx:predicate :p ] ] .";
  [
    ["ShExC schema + Turtle", "PREFIX : <http://x/>\n:S { :p . }", TTL, "conformant"],
    ["ShExJ schema + Turtle", SHEXJ, TTL, "conformant"],
    ["ShExR schema + Turtle", SHEXR, TTL, "conformant"],
    ["ShExC schema + TriG", "PREFIX : <http://x/>\n:S { :p . }", "PREFIX : <http://x/>\n:n :p 1 .\nGRAPH :g { :m :q 2 }", "conformant"],
    ["reports nonconformance", "PREFIX : <http://x/>\n:S { :p . }", "PREFIX : <http://x/>\n:n :q 1 .", "nonconformant"],
  ].forEach(([name, schema, data, want]) => {
    it(`validate: ${name} -> ${want}`, async () => {
      expect(status(await validateCmd(schema, data, MAP)), name).to.equal(want);
    });
  });

  // A relative shape in a shape map resolves against the *schema's* base (its
  // BASE directive), not the data's -- else `<PatientShape>` under
  // `BASE <http://schema.example/>` never matches the shape the schema declared.
  it("validate: resolves a relative shape against the schema BASE", async () => {
    const schema = 'BASE <http://schema.example/>\nPREFIX : <http://ex/>\n<PatientShape> {\n  :gender ["male" "female"]\n}';
    const data = 'PREFIX : <http://ex/>\n<Patient2> :gender "male" .';
    expect(status(await validateCmd(schema, data, "<Patient2>@<PatientShape>")), "relative shape").to.equal("conformant");
  });

  // shex.runManifestEntry returns the schema<->data correspondences the editor
  // clients cross-highlight on hover (from the *regular* validation results).
  it("run manifest entry returns schema<->data correspondences", async () => {
    const schema = "PREFIX : <http://x/>\n:S {\n  :p .\n}";
    const data = "PREFIX : <http://x/>\n:n :p 1 .";
    const res = await c.request("workspace/executeCommand", {
      command: "shex.runManifestEntry",
      arguments: [schema, data, "<http://x/n>@<http://x/S>", "conformant", "http://x/"],
    });
    const r = res.result || {};
    expect(r.pass, JSON.stringify(r)).to.equal(true);
    expect(r.correspondences, "correspondences").to.be.an("array").with.length.greaterThan(0);
    const c0 = r.correspondences[0];
    expect(c0.status, "conformant match").to.equal("conformant");
    // the :p constraint sits on schema line 2 (0-based); its triple is on data line 1
    expect(c0.schema[0], "schema range at the constraint").to.include({ startLine: 2 });
    expect(c0.data, "data term ranges").to.be.an("array").with.length.greaterThan(0);
    expect(c0.data.every(d => d.startLine === 1), "data triple on line 1").to.equal(true);
    // hover text: matched quad (data vocabulary) + shape path (schema vocabulary)
    expect(c0.quad, "matched quad names the data subject/predicate").to.match(/^:n :p /);
    expect(c0.path, "shape path (schema prefix)").to.equal("@:S/:p");
  });

  // The shape path uses the schema's own base/prefixes and descends nested
  // shapes (e.g. @<PatientShape>/:name/:family); the quad uses the data's.
  it("run manifest entry: hover quad uses data vocab, path uses schema vocab", async () => {
    const schema = "BASE <http://schema.example/>\nPREFIX : <http://ex/>\n<PatientShape> {\n  :name { :family . }\n}";
    const data = 'PREFIX : <http://ex/>\n<Patient2> :name [ :family "Doe" ] .';
    const res = await c.request("workspace/executeCommand", {
      command: "shex.runManifestEntry",
      arguments: [schema, data, "<Patient2>@<PatientShape>", "conformant", "http://a.example/"],
    });
    const corr = res.result.correspondences || [];
    // shape base-relative + nested predicate chain
    expect(corr.map(x => x.path), "descends the nested shape").to.include("@<PatientShape>/:name/:family");
    const fam = corr.find(x => x.path === "@<PatientShape>/:name/:family");
    expect(fam.quad, "quad is the bnode's :family triple, data vocab").to.match(/^_:\S+ :family "Doe"$/);
  });

  // The REPL (examples/lsp-repl.js) drives the same command from a piped script,
  // over its own server process -- so this also proves the documented recipe.
  // Kept independent of which manifest entries are (non)conformant -- the shared
  // examples/manifest.yaml is a user-editable file; nonconformance itself is
  // covered by the "reports nonconformance" test above.
  it("the REPL loads manifest entries and validates them end to end", function (done) {
    this.timeout(15000);
    const repl = cp.spawn(process.execPath, [path.join(__dirname, "..", "examples", "lsp-repl.js")], { stdio: ["pipe", "pipe", "inherit"] });
    let out = "";
    repl.stdout.on("data", d => (out += d));
    repl.on("close", () => {
      try {
        expect(out, "manifest loaded").to.match(/loaded .* from .*manifest/i);
        expect(out, "picked entry validated to a status").to.match(/"status":\s*"(conformant|nonconformant)"/);
        done();
      } catch (e) { done(e); }
    });
    repl.stdin.end("manifest\npick 0\nSEND\nquit\n");
  });
});
