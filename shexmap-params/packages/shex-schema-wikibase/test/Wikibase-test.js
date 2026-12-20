/** The Wikibase plug-in: its lint rules, its repair idioms, and both at
 * work on an entity schema as published. */
"use strict";

const Fs = require("fs");
const Path = require("path");
const expect = require("chai").expect;
const N3 = require("n3");
const ShExParser = require("@shexjs/parser");
const {ctor: RdfJsDb} = require("@shexjs/neighborhood-rdfjs");
const Lint = require("@shexjs/schema-lint");
const {repair} = require("@shexjs/schema-repair");
const Wikibase = require("..");
const {lintRules, repairIdioms, roleOf, queryMap, referenceNodes, forWikibase} = Wikibase;

const {namedNode: iri, blankNode} = N3.DataFactory;
const W = "http://www.wikidata.org/";
const P = `PREFIX p: <${W}prop/>
PREFIX ps: <${W}prop/statement/>
PREFIX psv: <${W}prop/statement/value/>
PREFIX psn: <${W}prop/statement/value-normalized/>
PREFIX pq: <${W}prop/qualifier/>
PREFIX wd: <${W}entity/>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
`;
const using = Lint.linter(lintRules);
const of = (text, rule, opts) => using.lint(text, opts).findings.filter(f => f.rule === rule);
/** what the linter says, but for the prefixes these snippets declare and don't use */
const remarks = text => using.lint(text).findings.filter(f => f.rule !== "unused-prefix");
const fixed = (text, finding) => Lint.applyEdits(text, finding.fixes[0].edits);
const parses = text => ShExParser.construct("http://a.example/", {}, {}).parse(text);
const SCHEMAS = Path.join(__dirname, "../../shex-schema-lint/test/fixtures");
const E466 = "https://www.wikidata.org/wiki/Special:EntitySchemaText/E466";
const read = async ref => Fs.readFileSync(Path.join(SCHEMAS, /(E\d+)$/.exec(ref)[1] + ".shex"), "utf8");
/** every fix the linter offers, round after round, loading imports as they appear */
async function fixAll (text, url) {
  let imported = [];
  const applied = [];
  for (let round = 0; round < 4; ++round) {
    const result = Lint.fixWith(using, text, {url, imported, meaning: true});
    text = result.text;
    applied.push(...result.applied);
    imported = (await Lint.loadImports(Lint.parseShExC(text, url), read, url)).imported;
    if (result.applied.length === 0) break;
  }
  return {text, applied, imported, remaining: using.lint(text, {url, imported}).findings};
}

describe("schema-wikibase", function () {

  it("is a pack for each host", function () {
    expect(lintRules.name).to.equal("wikibase");
    expect(lintRules.rules.every(r => r.id.startsWith("wikibase/"))).to.equal(true);
    expect(repairIdioms.name).to.equal("wikibase");
    expect(using.packs).to.deep.equal(["core", "wikibase"]);
  });

  it("knows what a predicate is in Wikibase's RDF", function () {
    expect(roleOf(W + "prop/P31")).to.deep.equal({role: "p", id: "P31"});
    expect(roleOf(W + "prop/statement/value-normalized/P2067")).to.deep.equal({role: "psn", id: "P2067"});
    expect(roleOf(W + "prop/qualifier/P518")).to.deep.equal({role: "pq", id: "P518"});
    expect(roleOf(W + "prop/direct/P31")).to.deep.equal({role: "wdt", id: "P31"});
    expect(roleOf("http://www.w3.org/2000/01/rdf-schema#label")).to.equal(null);
    expect(forWikibase({conceptBase: "https://wb.example/"}).roleOf("https://wb.example/prop/statement/P1")).to.deep.equal({role: "ps", id: "P1"});
  });

  describe("lint rules", function () {

    describe("wikibase/unknown-value", function () {
      it("rewrites the empty value set, and drops the value node that isn't there", function () {
        const text = P + "<S> {\n  p:P571 {\n    ps:P571 [ ] ;\n    psv:P571 [ <http://www.wikidata.org/.well-known/genid>~ ] ;\n    pq:P1319 xsd:dateTime ?\n  }\n}\n";
        const [f] = of(text, "wikibase/unknown-value");
        expect(f.message).to.match(/ps:P571 \[ \] admits nothing.*blank node in ps:P571 itself/);
        expect(fixed(text, f)).to.equal(P + "<S> {\n  p:P571 {\n    ps:P571 BNODE OR [ <http://www.wikidata.org/.well-known/genid/>~ ] ;\n    pq:P1319 xsd:dateTime ?\n  }\n}\n");
        expect(remarks(fixed(text, f))).to.deep.equal([]);
      });
      it("keeps the core's `.` off a statement's empty value set, which is its own to rewrite", function () {
        const text = P + "<S> {\n  p:P571 {\n    ps:P571 [ ] ;\n    pq:P1319 [ ] ?\n  } ? ;\n  wd:P1 [ ] ?\n}\n";
        // ps: and pq: are unknown values; anything else is the core's to make `.`
        expect(of(text, "unsatisfiable").map(f => f.fixes ? f.fixes[0].title : null))
          .to.deep.equal([null, null, "write `.`, which admits any value"]);
        const all = Lint.fixWith(using, text, {meaning: true}).text;
        expect(all).to.contain("ps:P571 BNODE OR [ <http://www.wikidata.org/.well-known/genid/>~ ] ;");
        expect(all).to.contain("pq:P1319 BNODE OR [ <http://www.wikidata.org/.well-known/genid/>~ ] ?");
        expect(all).to.contain("wd:P1 . ?");
      });
      it("drops a value node that comes last", function () {
        const text = P + "<S> { p:P797 { ps:P797 [ ] ; psv:P797 [ <http://www.wikidata.org/.well-known/genid>~ ] } }\n";
        expect(fixed(text, of(text, "wikibase/unknown-value")[0]))
          .to.equal(P + "<S> { p:P797 { ps:P797 BNODE OR [ <http://www.wikidata.org/.well-known/genid/>~ ] } }\n");
      });
      it("says so when only the value node is looked for", function () {
        const text = P + "<S> { p:P797 { ps:P797 [ wd:~ ] ; psv:P797 [ <http://www.wikidata.org/.well-known/genid/>~ ] ? } }\n";
        const [f] = of(text, "wikibase/unknown-value");
        expect(f.message).to.match(/psv:P797 never holds an unknown value/);
        expect(fixed(text, f)).to.equal(P + "<S> { p:P797 { ps:P797 [ wd:~ ] } }\n");
      });
    });

    describe("wikibase/qualifier-outside-statement", function () {
      it("moves qualifiers written beside a statement into it", function () {
        const text = P + "<S> {\n  p:P186 { ps:P186 [ wd:~ ] } + ;\n  pq:P7379 xsd:decimal ? ;\n  p:P276 { ps:P276 [ wd:~ ] }\n}\n";
        const [f] = of(text, "wikibase/qualifier-outside-statement");
        expect(f.message).to.match(/^pq:P7379 is beside the statements here/);
        const after = fixed(text, f);
        expect(after).to.equal(P + "<S> {\n  p:P186 { ps:P186 [ wd:~ ] ; pq:P7379 xsd:decimal ? } + ;\n  p:P276 { ps:P276 [ wd:~ ] }\n}\n");
        expect(remarks(after)).to.deep.equal([]);
      });
      it("takes the bar that cut them off with them, and puts them in every way the statement is written", function () {
        const text = P + "<S> {\n  ( p:P186 { ps:P186 [ wd:~ ] } | p:P186 { ps:P186 BNODE } ) ;\n  | pq:P7379 xsd:decimal ? ; psv:P7379 [ <" + W + "value/>~ ] ;\n  p:P276 { ps:P276 [ wd:~ ] }\n}\n";
        const after = fixed(text, of(text, "wikibase/qualifier-outside-statement")[0]);
        const expr = parses(after).shapes[0].shapeExpr.expression;
        expect(expr.type).to.equal("EachOf");
        expect(expr.expressions[0].expressions.map(tc => tc.valueExpr.expression.expressions.length)).to.deep.equal([3, 3]);
      });
      it("only says so when there is no statement before them to take them", function () {
        const [f] = of(P + "<S> { pq:P7379 xsd:decimal ; p:P276 { ps:P276 [ wd:~ ] } }\n", "wikibase/qualifier-outside-statement");
        expect(f.fixes).to.equal(undefined);
      });
      it("says nothing of a statement's own arcs", function () {
        expect(of(P + "<S> { p:P276 { ps:P276 [ wd:~ ] ; pq:P518 [ wd:~ ] ? } }\n<St> { ps:P1 . ; pq:P2 . }", "wikibase/qualifier-outside-statement"))
          .to.deep.equal([]);
      });
    });

    describe("wikibase/statement-property-mismatch", function () {
      it("renames a value arc of the wrong property", function () {
        const text = P + "<S> { p:P186 { ps:P797 [ wd:~ ] } }\n";
        const [f] = of(text, "wikibase/statement-property-mismatch");
        expect(f.message).to.equal("ps:P797 in a p:P186 statement: a statement of P186 has its value in ps:P186");
        expect(fixed(text, f)).to.equal(P + "<S> { p:P186 { ps:P186 [ wd:~ ] } }\n");
      });
      it("knows a qualifier's value node from a statement's, and declares the prefix it needs", function () {
        const text = P + "<S> { p:P186 { ps:P186 [ wd:~ ] ; pq:P7379 xsd:decimal ; psv:P7379 [ <" + W + "value/>~ ] ? } }\n";
        const [f] = of(text, "wikibase/statement-property-mismatch");
        expect(f.message).to.match(/the value node of the qualifier pq:P7379 is pqv:P7379/);
        expect(fixed(text, f)).to.equal(P + `PREFIX pqv: <${W}prop/qualifier/value/>\n`
                                        + "<S> { p:P186 { ps:P186 [ wd:~ ] ; pq:P7379 xsd:decimal ; pqv:P7379 [ <" + W + "value/>~ ] ? } }\n");
      });
      it("finds a statement written inside a statement, and closes the braces where they were meant to close", function () {
        const text = P + "<S> {\n  p:P2950 { ps:P2950 BNODE ;\n  | p:P2950 { ps:P2950 xsd:string } ;\n  }\n}\n";
        const [f] = of(text, "wikibase/statement-property-mismatch");
        expect(f.message).to.match(/^p:P2950 inside a p:P2950 statement/);
        const after = fixed(text, f);
        expect(after).to.equal(P + "<S> {\n  ( p:P2950 { ps:P2950 BNODE ;\n  } | p:P2950 { ps:P2950 xsd:string } ;\n  )\n}\n");
        expect(parses(after).shapes[0].shapeExpr.expression.type).to.equal("OneOf");
        // two ways to write one statement: the core's rule makes one constraint of them
        expect(remarks(after).map(r => r.rule)).to.deep.equal(["same-predicate-alternative"]);
        const one = fixed(after, remarks(after)[0]);
        expect(one).to.equal(P + "<S> {\n  p:P2950 { ps:P2950 BNODE ;\n  } OR { ps:P2950 xsd:string }\n}\n");
        expect(remarks(one)).to.deep.equal([]);
      });
      it("looks into every way a statement is written: p:Pn { … } OR { … }", function () {
        const text = P + "<S> { p:P571 { ps:P571 xsd:dateTime } OR { ps:P580 xsd:dateTime + } }\n";
        expect(of(text, "wikibase/statement-property-mismatch").map(f => f.message))
          .to.deep.equal(["ps:P580 in a p:P571 statement: a statement of P571 has its value in ps:P571"]);
        expect(of(text, "wikibase/statement-value-cardinality").map(f => f.message))
          .to.deep.equal(["ps:P580 may repeat here, but a statement has one value; to allow several values, repeat the statement (p:P571 { … } *)"]);
        // ...and a qualifier left beside it goes into each
        const beside = P + "<S> {\n  p:P571 { ps:P571 xsd:dateTime } OR { ps:P571 BNODE } ;\n  pq:P1319 xsd:dateTime ?\n}\n";
        expect(fixed(beside, of(beside, "wikibase/qualifier-outside-statement")[0]))
          .to.equal(P + "<S> {\n  p:P571 { ps:P571 xsd:dateTime ; pq:P1319 xsd:dateTime ? } OR { ps:P571 BNODE ; pq:P1319 xsd:dateTime ? } ;\n}\n");
      });
    });

    describe("wikibase/statement-value-cardinality", function () {
      it("finds a ps: that may repeat", function () {
        const text = P + "<S> { p:P18 { ps:P18 IRI * } ? ; p:P19 { ps:P19 IRI + } ; p:P20 { ps:P20 IRI ? } }\n";
        const found = of(text, "wikibase/statement-value-cardinality");
        expect(found.map(f => f.fixes[0].title)).to.deep.equal(["make ps:P18 optional, once", "require one ps:P19"]);
        expect(fixed(fixed(text, found[1]), found[0])).to.equal(P + "<S> { p:P18 { ps:P18 IRI ? } ? ; p:P19 { ps:P19 IRI } ; p:P20 { ps:P20 IRI ? } }\n");
      });
    });

    describe("wikibase/derived-triple-required", function () {
      it("makes a normalized value optional", function () {
        const text = P + "<S> { p:P2067 { ps:P2067 xsd:decimal ; psv:P2067 [ <" + W + "value/>~ ] ; psn:P2067 [ <" + W + "value/>~ ] } }\n";
        const [f] = of(text, "wikibase/derived-triple-required");
        expect(f.message).to.match(/psn:P2067 is required, but normalized values/);
        expect(fixed(text, f)).to.contain("psn:P2067 [ <" + W + "value/>~ ] ? }");
        expect(of(fixed(text, f), "wikibase/derived-triple-required")).to.deep.equal([]);
      });
    });

    describe("wikibase/entity-schema-prefix", function () {
      const EST = "https://www.wikidata.org/wiki/Special:EntitySchemaText/";
      const text = `IMPORT <${EST}E485>\nPREFIX E485: <${EST}E485#>\n` + P + "<S> { p:P1 { ps:P1 @E485:coin_denomination } }\n";
      const importing = other => ({url: EST + "E466", imported: [{url: EST + "E485", schema: Lint.parseShExC(other, EST + "E485")}]});
      it("says nothing of a prefix that is where the other schema declares its shapes", function () {
        // the usual way: the other schema declares <#x>, or with a prefix for its own address
        expect(of(text, "wikibase/entity-schema-prefix", importing("<#coin_denomination> { <p> . }"))).to.deep.equal([]);
        expect(of(text, "wikibase/entity-schema-prefix", importing(`PREFIX : <${EST}E485#>\n:coin_denomination { <p> . }`))).to.deep.equal([]);
      });
      it("points the prefix at the address a relative label resolves against, when that is how the other schema writes it", function () {
        const [f] = of(text, "wikibase/entity-schema-prefix", importing("<coin_denomination> { <p> . }"));
        expect(f.message).to.equal(`E485:coin_denomination is <${EST}E485#coin_denomination>, and E485 declares that shape as <${EST}coin_denomination>`
                                   + ": it writes the label <coin_denomination>, which is relative to the address it is read from");
        expect(fixed(text, f)).to.equal(`IMPORT <${EST}E485>\nPREFIX E485: <${EST}>\n` + P + "<S> { p:P1 { ps:P1 @E485:coin_denomination } }\n");
      });
      it("and the other way: a prefix without the # for a schema that declares <#x>", function () {
        const bare = text.replace("E485#>", "E485>");
        const [f] = of(bare, "wikibase/entity-schema-prefix", importing("<#coin_denomination> { <p> . }"));
        expect(f.fixes[0].title).to.equal(`point E485: at <${EST}E485#>`);
        expect(fixed(bare, f)).to.equal(text);
      });
      it("offers no fix when only some of the labels written with the prefix are there", function () {
        const two = text.replace("@E485:coin_denomination", "@E485:coin_denomination ; ps:P2 @E485:mint");
        const [f] = of(two, "wikibase/entity-schema-prefix", importing("<coin_denomination> { <p> . }"));
        expect(f.fixes).to.equal(undefined);
      });
      it("says nothing until the import has been read, or of a label the other schema doesn't declare anywhere", function () {
        expect(of(text, "wikibase/entity-schema-prefix", {url: EST + "E466"})).to.deep.equal([]);
        expect(of(text, "wikibase/entity-schema-prefix", importing("<something_else> { <p> . }"))).to.deep.equal([]);
      });
      it("adds the IMPORT a schema's prefix is used without", function () {
        const bare = text.replace(/^IMPORT.*\n/, "");
        const [f] = of(bare, "wikibase/entity-schema-prefix", {url: EST + "E466"});
        expect(f.message).to.equal("E485:coin_denomination is for a shape of entity schema E485, which this schema doesn't IMPORT");
        expect(f.fixes[0].title).to.equal("IMPORT E485");
        expect(fixed(bare, f)).to.equal(text);
      });
      it("leaves a schema's prefix for its own shapes, and one nothing is written with", function () {
        const own = `PREFIX e16: <${EST}E16#>\n` + P + "e16:software { p:P1 { ps:P1 @e16:developer } }\ne16:developer { p:P2 . }\n";
        expect(of(own, "wikibase/entity-schema-prefix", {url: EST + "E16"})).to.deep.equal([]);
        expect(of(`PREFIX E86: <${EST}E86#>\n<S> { <p> . }`, "wikibase/entity-schema-prefix", {url: EST + "E41"})).to.deep.equal([]);
      });
    });

    describe("wikibase/entity-schema-label-collision", function () {
      it("finds a label this schema shares with one it imports", function () {
        const url = "https://www.wikidata.org/wiki/Special:EntitySchemaText/E1";
        const other = "https://www.wikidata.org/wiki/Special:EntitySchemaText/E2";
        const imported = [{url: other, schema: Lint.parseShExC("<item> { <p> . }\n<other> IRI", other)}];
        const found = of(`IMPORT <${other}>\n<item> { <q> @<other> }\n`, "wikibase/entity-schema-label-collision", {url, imported});
        expect(found.map(f => f.message)).to.deep.equal([
          "<item> is also declared in the imported <" + other + ">: entity schemas name their shapes relative to one address, so two schemas' <item> are the same label"]);
      });
    });

    describe("the core's rules, told about statements", function () {
      it("parenthesizes two statements of different properties either side of a bar", function () {
        const text = P + "<S> {\n  p:P31 { ps:P31 [ wd:~ ] } ;\n  p:P1343 { ps:P1343 [ wd:~ ] } + ;\n  | p:P973 { ps:P973 IRI } + ;\n}\n";
        const [f] = of(text, "unparenthesized-alternative");
        expect(fixed(text, f)).to.equal(P + "<S> {\n  p:P31 { ps:P31 [ wd:~ ] } ;\n  ( p:P1343 { ps:P1343 [ wd:~ ] } +\n  | p:P973 { ps:P973 IRI } + ) ;\n}\n");
        // which the core alone would only remark on
        expect(Lint.lint(text).findings.find(x => x.rule === "unparenthesized-alternative").fixes).to.equal(undefined);
      });
    });
  });

  describe("repair idioms", function () {
    const ctx = more => Object.assign({nodes: 10, depth: 0, path: []}, more);
    const item = q => iri(W + "entity/" + q);
    it("says \"an item\", or the items when the same few keep turning up", function () {
      expect(repairIdioms.valueConstraint([item("Q1"), item("Q2")], "iri", ctx())).to.deep.equal({type: "NodeConstraint", values: [{type: "IriStem", stem: W + "entity/"}]});
      expect(repairIdioms.valueConstraint([1, 2, 3, 4, 5].map(() => item("Q41207")), "iri", ctx())).to.deep.equal({type: "NodeConstraint", values: [W + "entity/Q41207"]});
    });
    it("knows value nodes, statements and media files by where they are", function () {
      const said = t => repairIdioms.valueConstraint([iri(t)], "iri", ctx()).values[0].stem;
      expect(said(W + "value/abc")).to.equal(W + "value/");
      expect(said(W + "entity/statement/Q1-abc")).to.equal(W + "entity/statement/");
      expect(said("http://commons.wikimedia.org/wiki/Special:FilePath/A.jpg")).to.equal("http://commons.wikimedia.org/wiki/Special:FilePath/");
      expect(repairIdioms.valueConstraint([iri("http://b.example/x")], "iri", ctx())).to.equal(null);
    });
    it("takes a blank node in ps: for an unknown value, however a source writes it", function () {
      const said = repairIdioms.valueConstraint([blankNode("b")], "bnode", ctx({predicate: W + "prop/statement/P571"}));
      expect(said.shapeExprs).to.deep.equal([{type: "NodeConstraint", nodeKind: "bnode"},
                                             {type: "NodeConstraint", values: [{type: "IriStem", stem: W + ".well-known/genid/"}]}]);
      expect(repairIdioms.valueConstraint([blankNode("b")], "bnode", ctx({predicate: "http://b.example/p"}))).to.equal(null);
    });
    it("describes an item by its statements and a statement by its value and qualifiers", function () {
      expect(repairIdioms.nest(W + "prop/P31")).to.equal(true);
      expect(repairIdioms.nest(W + "prop/statement/P31")).to.equal(false);
      expect(repairIdioms.nest("http://b.example/p")).to.equal(null);
      const skip = (p, depth, path) => repairIdioms.skipPredicate(p, ctx({depth, path: path || []}));
      expect(skip(W + "prop/P31", 0)).to.equal(false);
      expect(skip(W + "prop/direct/P31", 0)).to.equal(true);
      expect(skip("http://www.w3.org/2000/01/rdf-schema#label", 0)).to.equal(true);
      expect(skip(W + "prop/statement/P31", 1, [W + "prop/P31"])).to.equal(false);
      expect(skip(W + "prop/statement/value/P31", 1, [W + "prop/P31"])).to.equal(true);
      expect(skip("http://www.w3.org/ns/prov#wasDerivedFrom", 1, [W + "prop/P31"])).to.equal(true);
    });
  });

  describe("the schema's own sample", function () {
    const text = Fs.readFileSync(Path.join(SCHEMAS, "E466.shex"), "utf8");
    it("finds the query an entity schema carries", function () {
      expect(queryMap(text)).to.equal("SELECT ?item WHERE {?item wdt:P31 wd:Q41207. ?item wdt:P5008 wd:Q114241199. } LIMIT 10");
      expect(queryMap("#Query: SELECT ?x { ?x ?p ?o }\n<S> { }")).to.equal("SELECT ?x { ?x ?p ?o }");
      expect(queryMap("# a schema\n<S> { }")).to.equal(null);
    });
    it("asks the query service for them", async function () {
      const asked = [];
      const stub = async (url, init) => {
        asked.push([url, init.headers]);
        return {ok: true, json: async () => ({head: {vars: ["item"]}, results: {bindings: [
          {item: {type: "uri", value: W + "entity/Q1"}}, {item: {type: "literal", value: "x"}}, {item: {type: "uri", value: W + "entity/Q2"}}]}})};
      };
      expect(await referenceNodes(text, {fetch: stub})).to.deep.equal([W + "entity/Q1", W + "entity/Q2"]);
      expect(asked[0][0]).to.equal("https://query.wikidata.org/sparql?query=" + encodeURIComponent(queryMap(text)));
      expect(asked[0][1].accept).to.equal("application/sparql-results+json");
      expect(await referenceNodes("#Query: SELECT ?x { ?x ?p ?o }", {fetch: stub, limit: 1})).to.deep.equal([W + "entity/Q1"]);
      expect(decodeURIComponent(asked[1][0])).to.match(/SELECT \?x \{ \?x \?p \?o \} LIMIT 1$/);
      expect(await referenceNodes("<S> { }", {fetch: stub})).to.equal(null);
    });
    it("says when the query service won't answer", async function () {
      let error;
      try { await referenceNodes(text, {fetch: async () => ({ok: false, status: 429})}); } catch (e) { error = e; }
      expect(error.message).to.match(/returned 429/);
    });
  });

  // Published entity schemas the rules were once wrong about (see the fixtures' README).
  describe("entity schemas as they are written", function () {
    const EST = "https://www.wikidata.org/wiki/Special:EntitySchemaText/";
    const textOf = id => Fs.readFileSync(Path.join(SCHEMAS, id + ".shex"), "utf8");
    const rules = findings => findings.filter(f => f.severity !== "info").map(f => f.rule);

    it("E107 refers to E108's shape by a prefix for E108#, which is where E108 declares it", async function () {
      const text = textOf("E107");
      const {imported, failed} = await Lint.loadImports(Lint.parseShExC(text, EST + "E107"), read, EST + "E107");
      expect(failed).to.deep.equal([]);
      expect(imported.map(i => i.url)).to.deep.equal([EST + "E108"]);
      const found = using.lint(text, {url: EST + "E107", imported}).findings;
      expect(found.filter(f => f.rule === "wikibase/entity-schema-prefix" || f.rule === "undefined-reference")).to.deep.equal([]);
    });

    it("E21's alternatives each have their own parentheses: nothing to say", function () {
      expect(rules(using.lint(textOf("E21"), {url: EST + "E21"}).findings)).to.not.include("unparenthesized-alternative");
    });

    it("E98's `|`s reach further than its parentheses say, twice", function () {
      const text = textOf("E98");
      const found = using.lint(text, {url: EST + "E98"}).findings.filter(f => f.rule === "unparenthesized-alternative");
      expect(found.map(f => [f.location.first_line, f.fixes[0].title])).to.deep.equal([
        [18, "parenthesize the groups beside the `|` together"],
        [157, "parenthesize the groups beside the `|` together"],
      ]);
      // as published, everything after the first `|` is asked only of a subclass of organization
      const top = schema => schema.shapes.find(d => d.id === EST + "wikidata-organization").shapeExpr.expression;
      const was = top(Lint.parseShExC(text, EST + "E98"));
      expect(was.type).to.equal("OneOf");
      expect(was.expressions[1].expressions.length).to.be.greaterThan(10);
      const mended = Lint.fixWith(using, text, {url: EST + "E98", meaning: true, only: ["unparenthesized-alternative"]});
      const now = top(Lint.parseShExC(mended.text, EST + "E98"));
      expect(now.type).to.equal("EachOf");
      expect(now.expressions[0].type).to.equal("OneOf");
      expect(now.expressions.length).to.equal(was.expressions[1].expressions.length);
      const reference = Lint.parseShExC(mended.text, EST + "E98").shapes.find(d => d.id === EST + "provenance").shapeExpr.expression;
      expect(reference.expressions.map(e => e.type)).to.deep.equal(["TripleConstraint", "OneOf"]);
      expect(mended.remaining.filter(f => f.rule === "unparenthesized-alternative")).to.deep.equal([]);
    });
  });

  // E466 (ancient coin) as published, and six of the coins it is for.
  describe("an entity schema and its items", function () {
    this.timeout(30000);
    const text = Fs.readFileSync(Path.join(SCHEMAS, "E466.shex"), "utf8");
    const db = () => RdfJsDb(new N3.Store(new N3.Parser().parse(Fs.readFileSync(Path.join(__dirname, "fixtures/coins.ttl"), "utf8"))));
    const coins = Fs.readFileSync(Path.join(__dirname, "fixtures/coins.txt"), "utf8").trim().split("\n").map(node => ({node}));
    let linted;
    before(async function () {
      linted = await fixAll(text, E466);
    });

    it("the linter and the plug-in between them leave nothing to remark on", function () {
      const tally = {};
      for (const f of linted.applied) tally[f.rule] = (tally[f.rule] || 0) + 1;
      expect(tally).to.deep.equal({
        "syntax": 1,
        "unused-prefix": 3,   // wdt:, prov:, and E485: once nothing is written with it
        "datatype-in-value-set": 2,
        "datatype-is-a-shape": 1,
        "unparenthesized-alternative": 4,
        "same-predicate-alternative": 1,   // the two ways E466 writes its p:P2950 statement
        "wikibase/entity-schema-prefix": 1,
        "wikibase/unknown-value": 5,
        "wikibase/qualifier-outside-statement": 1,
        "wikibase/statement-property-mismatch": 5,
        "wikibase/statement-value-cardinality": 2,
        "wikibase/derived-triple-required": 5,
      });
      expect(linted.remaining).to.deep.equal([]);
      // E485 declares <coin_denomination>, a label relative to where entity schemas are read from: so is this one
      expect(linted.text).to.match(/ps:P12949 @<coin_denomination> /);
      expect(linted.imported.map(i => i.url)).to.deep.equal(["https://www.wikidata.org/wiki/Special:EntitySchemaText/E485"]);
    });

    it("none of the coins conforms to that; repair gets five of the six through", function () {
      const result = repair(linted.text, db(), coins, {url: E466, imported: linted.imported, linter: using, idioms: [repairIdioms]});
      expect(result.before.filter(s => s.conformant).length).to.equal(0);
      expect(result.after.filter(s => !s.conformant).map(s => s.node)).to.deep.equal([W + "entity/Q100562428"]);
      expect(result.applied.map(p => [p.fixes[0].title, p.message])).to.deep.equal([
        ["allow any number of pq:P1319", "1 of 6 nodes has more than 1 pq:P1319 (as many as 2)"],
        ["allow any number of pq:P1326", "1 of 6 nodes has more than 1 pq:P1326 (as many as 2)"],
        ["make p:P7418 optional", "all 6 nodes have no p:P7418"],
        ["make p:P7417 optional", "all 6 nodes have no p:P7417"],
        ["make pqv:P7379 optional", "all 6 nodes have no pqv:P7379"],
        ["make p:P2950 optional", "1 of 5 nodes has no p:P2950"],
        ["make the group optional", "all 6 nodes have none of the alternatives (p:P797)"],
        ["make the group optional", "all 6 nodes have none of the alternatives (p:P1343, p:P973)"],
      ]);
      // the sixth fails in the schema E466 imports, which is not this text to change
      expect(result.unexplained.map(f => f.message)).to.deep.equal(["1 of 3 nodes has too few p:P31 for an imported shape"]);
      expect(result.lint).to.deep.equal([]);
    });

    it("the sixth too, with the imported shape written in place", function () {
      const result = repair(linted.text, db(), coins, {url: E466, imported: linted.imported, linter: using, idioms: [repairIdioms], inlineImports: true});
      expect(result.after.filter(s => !s.conformant)).to.deep.equal([]);
      expect(result.applied.filter(p => p.round === 2 || p.rule === "repair/inline-import").map(p => [p.round, p.fixes[0].title, p.message])).to.deep.equal([
        [1, "write <coin_denomination> in place", "1 of 3 nodes fails in <coin_denomination>, which the schema imports: written in place, it can be repaired here"],
        [2, "make p:P31 optional", "1 of 3 nodes has no p:P31"],
      ]);
      // E485's shape, with E485's comment, where E466 referred to it
      expect(result.text).to.contain("p:P12949 { ps:P12949 /* FIXME repair: inlined @<coin_denomination> */ EXTRA p:P31 {\n"
                                     + "  \t   \t# instance of\n  \t    p:P31 { ps:P31 [ wd:Q918448] } ?\n  \t} } * ; ");
      expect(result.unexplained).to.deep.equal([]);
      expect(result.imports).to.deep.equal([]);
      expect(result.lint).to.deep.equal([]);
    });

    it("or with the reference to it commented out, for a person to look at", function () {
      const result = repair(linted.text, db(), coins, {url: E466, imported: linted.imported, linter: using, idioms: [repairIdioms], commentOut: true});
      expect(result.after.filter(s => !s.conformant)).to.deep.equal([]);
      expect(result.text).to.contain("p:P12949 { ps:P12949 . /* FIXME repair: was @<coin_denomination> */ } * ; ");
      // every constraint it loosened says what it was
      expect(result.text.match(/\/\* FIXME repair: was [^*]* \*\//g).sort()).to.deep.equal([
        "/* FIXME repair: was ? */", "/* FIXME repair: was ? */",
        "/* FIXME repair: was @<coin_denomination> */",
        "/* FIXME repair: was exactly one */", "/* FIXME repair: was exactly one */",
        "/* FIXME repair: was exactly one */", "/* FIXME repair: was exactly one */",
      ]);
    });

    it("with a tolerance, what one coin in six calls for is taken for the coin's fault", function () {
      const result = repair(linted.text, db(), coins, {url: E466, imported: linted.imported, linter: using, idioms: [repairIdioms], tolerance: 0.2});
      expect(result.held.map(p => p.fixes[0].title)).to.deep.equal(["allow any number of pq:P1319", "allow any number of pq:P1326", "make p:P2950 optional"]);
      expect(result.after.filter(s => s.conformant).length).to.equal(3);
    });

    it("from nothing, writes an item shape of statements", function () {
      const result = repair("", db(), coins.map(c => ({node: c.node, shape: "http://a.example/Coin"})), {url: "http://a.example/s", idioms: [repairIdioms]});
      expect(result.after.every(s => s.conformant)).to.equal(true);
      const out = Lint.format(result.text);
      expect(out).to.match(/^PREFIX p: <http:\/\/www.wikidata.org\/prop\/>$/m);
      // the few items every coin has are listed; where they vary it is "an item"
      expect(out).to.match(/^ {2}p:P31 \{ ps:P31 \[ wd:Q220659 wd:Q41207 wd:Q8142 \] \} \+ ;$/m);
      expect(out).to.match(/^ {2}p:P195 \{ ps:P195 \[ wd:Q1568434 \] ; pq:P217 xsd:string \} ;$/m);
      expect(out).to.match(/^ {2}p:P1071 \{ ps:P1071 \[ wd:~ \] \} \* ;$/m);
      expect(out).to.match(/^ {4}ps:P571 BNODE OR \[ <http:\/\/www.wikidata.org\/.well-known\/genid\/>~ \] ;$/m);
      // nothing but statements at the top, and no value nodes, ranks or references in them
      const schema = parses(result.text);
      const top = schema.shapes[0].shapeExpr.expression.expressions;
      expect(top.every(tc => roleOf(tc.predicate).role === "p")).to.equal(true);
      expect(result.text).not.to.match(/psv:|psn:|wasDerivedFrom|rank/);
    });
  });
});
