"use strict";
// ShEx over RDF datasets (doc/graphs-tterms.md): the current graph.
// A validation looks at one graph at a time; GRAPH changes it for
// everything on its right.  The draft's own examples run in
// Graphs-tterms-hackmd-test.js; this file holds what the `graphs` branch
// tested, restated in the new semantics (each test says what moved), and
// the corners the draft's tables don't reach.

const {expect} = require("chai");
const {ShExValidator} = require("..");
const {ctor: RdfJsDb} = require("@shexjs/neighborhood-rdfjs");
const ShExParser = require("@shexjs/parser");
const ShapeMap = require("shape-map");
const {Store, Parser: N3Parser} = require("n3");

const base = "http://a.example/";
const prefixes = {ex: "http://ex.example/#", rdf: "http://www.w3.org/1999/02/22-rdf-syntax-ns#"};
const header = "PREFIX ex: <http://ex.example/#>\nPREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>\n";
const parse = text => ShExParser.construct(base, prefixes).parse(text);
const dataset = trig => new Store(new N3Parser({baseIRI: base, format: "application/trig"}).parse(header + trig));
const abs = name => /^[a-z]+:/.test(name) ? name : base + name;
function validate (schema, store, node, shape, options = {}, graph) {
  const validator = new ShExValidator(schema, RdfJsDb(store), options);
  return validator.validateShapeMap([Object.assign({node: abs(node), shape: base + shape}, graph === undefined ? {} : {graph})])[0];
}
const status = (...args) => validate(...args).status;
const ALL = {type: "GraphAll"};

describe("datasets: GRAPH before a property", function () {
  // graphs branch: `^ex:manages GRAPH <CardCatalog> @<#catalogEntry>`.
  // The triple *and* its value are in the graph only when GRAPH leads.
  const schema = parse(`
<#S1> { GRAPH <CardCatalog> ^ex:manages @<#catalogEntry> ; ex:foo LITERAL }
<#catalogEntry> { ex:manages IRI ; ex:source LITERAL }`);

  it("should find the catalog arc and entry in the named graph", function () {
    const store = dataset(`<s1> ex:foo "bar" .
GRAPH <CardCatalog> { <entry1> ex:manages <s1> ; ex:source "the-void" . }`);
    expect(status(schema, store, "s1", "#S1")).to.equal("conformant");
  });

  it("should refuse catalog data outside its graph", function () {
    const store = dataset(`<s1> ex:foo "bar" .
<entry1> ex:manages <s1> ; ex:source "the-void" .`);
    expect(status(schema, store, "s1", "#S1")).to.equal("nonconformant");
  });

  it("should keep the entry's own constraints inside the named graph", function () {
    // the arc is in the catalog but the entry's :source strayed to the default graph
    const store = dataset(`<s1> ex:foo "bar" .
<entry1> ex:source "the-void" .
GRAPH <CardCatalog> { <entry1> ex:manages <s1> . }`);
    expect(status(schema, store, "s1", "#S1")).to.equal("nonconformant");
  });

  it("should evaluate TERM against the focus node there", function () {
    // before a property, the node whose graph it is is the shape's own
    const schema2 = parse(`<#Doc> { ex:title LITERAL ; GRAPH TERM ex:body LITERAL }`);
    const store = dataset(`<d> ex:title "T" .
GRAPH <d> { <d> ex:body "text" . }
<e> ex:title "T" ; ex:body "text" .`);
    expect(status(schema2, store, "d", "#Doc")).to.equal("conformant");
    expect(status(schema2, store, "e", "#Doc")).to.equal("nonconformant");
  });

  it("should match nothing where the focus names no graph", function () {
    // a literal focus under GRAPH TERM: the constraint does not match --
    // a missing property, not a failed validation
    const schema2 = parse(`<#S> { ex:p @<#Lit> }
<#Lit> { GRAPH TERM ex:q . ? }
<#Lit2> { GRAPH TERM ex:q . }`);
    const store = dataset(`<x> ex:p "lit" .`);
    expect(status(schema2, store, "x", "#S")).to.equal("conformant");
  });
});

describe("datasets: GRAPH after a property", function () {
  it("should leave the triple in the current graph and look for the value's shape in the named one", function () {
    // graphs branch: `ex:a GRAPH <g1> @<#Thing>` wanted the ex:a triple in
    // <g1> too.  That was the one form whose position didn't say what moved.
    const schema = parse(`<#Holder> { ex:a GRAPH <g1> @<#Thing> }
<#Thing> { ex:v LITERAL }`);
    const here = dataset(`<h> ex:a <n> .
GRAPH <g1> { <n> ex:v "1" . }`);
    expect(status(schema, here, "h", "#Holder")).to.equal("conformant");
    const there = dataset(`GRAPH <g1> { <h> ex:a <n> . <n> ex:v "1" . }`);
    expect(status(schema, there, "h", "#Holder")).to.equal("nonconformant");
    // the old reading, said the new way
    const moved = parse(`<#Holder> { GRAPH <g1> ex:a @<#Thing> }
<#Thing> { ex:v LITERAL }`);
    expect(status(moved, there, "h", "#Holder")).to.equal("conformant");
    expect(status(moved, here, "h", "#Holder")).to.equal("nonconformant");
  });

  const gene = parse(`
<#gene> { ex:chromosome GRAPH TERM @<#chromosome>* }
<#chromosome> { ex:assembly LITERAL+ }`);

  it("GRAPH TERM should validate the value in the graph it names", function () {
    const store = dataset(`<BRCA1> ex:chromosome <chr17> .
GRAPH <chr17> { <chr17> ex:assembly "hg38" . }`);
    expect(status(gene, store, "BRCA1", "#gene")).to.equal("conformant");
  });

  it("GRAPH TERM should refuse the value's data when it sits in the default graph", function () {
    const store = dataset(`<BRCA1> ex:chromosome <chr17> .
<chr17> ex:assembly "hg38" .`);
    expect(status(gene, store, "BRCA1", "#gene")).to.equal("nonconformant");
  });

  it("GRAPH TERM should refuse a literal value: a literal names no graph", function () {
    const schema = parse(`<#S> { ex:p GRAPH TERM LITERAL }`);
    const res = validate(schema, dataset(`<x> ex:p "lit" .`), "x", "#S");
    expect(res.status).to.equal("nonconformant");
    expect(JSON.stringify(res.appinfo)).to.include("GraphNameViolation");
  });

  it("GRAPH TERM should follow a blank node into the graph it names", function () {
    const schema = parse(`<#Credential> { ex:proof GRAPH TERM { ex:created LITERAL } }`);
    const store = dataset(`<c1> ex:proof _:g . _:g { _:g ex:created "today" . }
<c2> ex:proof _:h . _:h { _:other ex:created "today" . }`);
    expect(status(schema, store, "c1", "#Credential")).to.equal("conformant");
    expect(status(schema, store, "c2", "#Credential")).to.equal("nonconformant");
  });

  const person = parse(`
<#Person> { ex:name LITERAL ; ex:knows GRAPH FRAGMENT @<#Person> * }`);

  it("GRAPH FRAGMENT should follow each person into their document's graph", function () {
    const store = dataset(`
GRAPH <http://alice.example/card> {
  <http://alice.example/card#me> ex:name "Alice" ; ex:knows <http://bob.example/card#me> .
}
GRAPH <http://bob.example/card> {
  <http://bob.example/card#me> ex:name "Bob" ; ex:knows <http://alice.example/card#me> .
}`);
    // graphs branch: started in the union.  The start is the default graph
    // now, so the first card is named by the shape map (or by `<#Person>
    // GRAPH FRAGMENT { … }`, which says it once for every person).
    expect(status(person, store, "http://alice.example/card#me", "#Person")).to.equal("nonconformant");
    expect(status(person, store, "http://alice.example/card#me", "#Person", {}, {type: "GraphFragment"}))
      .to.equal("conformant"); // mutual knows: the cycle terminates as recursion always has
    expect(status(person, store, "http://alice.example/card#me", "#Person", {}, ALL)).to.equal("conformant");
  });

  it("GRAPH FRAGMENT should refuse an acquaintance with no document graph", function () {
    const store = dataset(`
GRAPH <http://bob.example/card> {
  <http://bob.example/card#me> ex:name "Bob" ; ex:knows <http://carol.example/card#me> .
}`);
    expect(status(person, store, "http://bob.example/card#me", "#Person", {}, {type: "GraphFragment"}))
      .to.equal("nonconformant");
  });
});

describe("datasets: the current graph and the rest of the language", function () {
  it("should close CLOSED over the current graph only", function () {
    const schema = parse(`<#gene> { ex:chromosome GRAPH TERM @<#chromosome>* }
<#chromosome> CLOSED { ex:assembly LITERAL+ }`);
    // noise in the default graph about the same node is another graph's
    const store = dataset(`<BRCA1> ex:chromosome <chr17> .
<chr17> ex:seenElsewhere "noise" .
GRAPH <chr17> { <chr17> ex:assembly "hg38" . }`);
    expect(status(schema, store, "BRCA1", "#gene")).to.equal("conformant");
    const dirty = dataset(`<BRCA1> ex:chromosome <chr17> .
GRAPH <chr17> { <chr17> ex:assembly "hg38" ; ex:extra "no" . }`);
    expect(status(schema, dirty, "BRCA1", "#gene")).to.equal("nonconformant");
  });

  it("should not close CLOSED over a graph the shape only names", function () {
    // graphs branch: CLOSED closed over the view *and* the fixed graphs.
    // Now only the current graph is closed; in <g1> the shape answers for
    // the properties it mentions there and no others.
    const schema = parse(`<#Holder> CLOSED { ex:own LITERAL ; GRAPH <g1> ex:a LITERAL }`);
    const store = dataset(`<h> ex:own "x" .
GRAPH <g1> { <h> ex:a "y" ; ex:unmentioned "z" . }`);
    expect(status(schema, store, "h", "#Holder")).to.equal("conformant");
    const stray = dataset(`<h> ex:own "x" ; ex:a "stray" .
GRAPH <g1> { <h> ex:a "y" . }`);
    expect(status(schema, stray, "h", "#Holder"), "ex:a in the current graph has no constraint there")
      .to.equal("nonconformant");
  });

  it("should judge one node separately in two graphs", function () {
    // the same <n> against the same <#Thing>, once per graph, in a single
    // validation: a typing is (node, graph, shape)
    const schema = parse(`<#Holder> { ex:a GRAPH <g1> @<#Thing> ; ex:b GRAPH <g2> @<#Thing> }
<#Thing> { ex:v LITERAL }`);
    const split = dataset(`<h> ex:a <n> ; ex:b <n> .
GRAPH <g1> { <n> ex:v "1" . }`);
    expect(status(schema, split, "h", "#Holder")).to.equal("nonconformant");
    const whole = dataset(`<h> ex:a <n> ; ex:b <n> .
GRAPH <g1> { <n> ex:v "1" . }
GRAPH <g2> { <n> ex:v "2" . }`);
    expect(status(schema, whole, "h", "#Holder")).to.equal("conformant");
  });

  it("should leave a same-property triple in another graph alone", function () {
    const schema = parse(`<#Holder> { GRAPH <g1> ex:a @<#Thing> }
<#Thing> { ex:v LITERAL }`);
    const store = dataset(`<h> ex:a <stray> .
GRAPH <g1> { <h> ex:a <n> . <n> ex:v "1" . }`);
    expect(status(schema, store, "h", "#Holder")).to.equal("conformant");
    // CLOSED is about the current graph, where the stray triple is
    const closed = parse(`<#Holder> CLOSED { GRAPH <g1> ex:a @<#Thing> }
<#Thing> { ex:v LITERAL }`);
    expect(status(closed, store, "h", "#Holder")).to.equal("nonconformant");
  });

  it("should count a triple once in a union and once per graph named apart", function () {
    const store = dataset(`GRAPH <g1> { <x> ex:p "v" . } GRAPH <g2> { <x> ex:p "v" . }`);
    const union = parse(`<#S> GRAPH ( <g1> UNION <g2> ) { ex:p LITERAL }`);
    expect(status(union, store, "x", "#S")).to.equal("conformant");
    const apart = parse(`<#S> { GRAPH <g1> ex:p LITERAL ; GRAPH <g2> ex:p LITERAL }`);
    expect(status(apart, store, "x", "#S")).to.equal("conformant");
    expect(status(parse(`<#S> GRAPH ALL { ex:p LITERAL }`), store, "x", "#S")).to.equal("conformant");
  });

  it("should come back to the default graph with GRAPH DEFAULT", function () {
    const schema = parse(`<#Team> GRAPH <people> { ex:member @<#Person> ; ex:sponsor GRAPH DEFAULT @<#Org> }
<#Person> { ex:name LITERAL }
<#Org> { ex:name LITERAL }`);
    const store = dataset(`<acme> ex:name "Acme" .
GRAPH <people> { <t> ex:member <ana> ; ex:sponsor <acme> . <ana> ex:name "Ana" . }`);
    expect(status(schema, store, "t", "#Team")).to.equal("conformant");
    const lost = dataset(`GRAPH <people> { <t> ex:member <ana> ; ex:sponsor <acme> . <ana> ex:name "Ana" . <acme> ex:name "Acme" . }`);
    expect(status(schema, lost, "t", "#Team")).to.equal("nonconformant");
  });

  it("should share the triples of every graph between a base and its extension", function () {
    const schema = parse(`<#Person> { ex:name LITERAL ; GRAPH <hr> ex:id LITERAL }
<#Employee> EXTENDS @<#Person> { GRAPH <payroll> ex:salary LITERAL ; GRAPH <hr> ex:grade LITERAL }`);
    const store = dataset(`<e> ex:name "E" .
GRAPH <hr> { <e> ex:id "7" ; ex:grade "A" . }
GRAPH <payroll> { <e> ex:salary "3000" . }`);
    expect(status(schema, store, "e", "#Employee")).to.equal("conformant");
    const noId = dataset(`<e> ex:name "E" ; ex:id "7" .
GRAPH <hr> { <e> ex:grade "A" . }
GRAPH <payroll> { <e> ex:salary "3000" . }`);
    expect(status(schema, noId, "e", "#Employee")).to.equal("nonconformant");
  });

  it("should refuse a shape with GRAPH before it as a base", function () {
    const schema = parse(`<#Person> GRAPH <people> { ex:name LITERAL }
<#Employee> EXTENDS @<#Person> { ex:salary LITERAL }`);
    expect(() => status(schema, dataset(`<e> ex:salary "1" .`), "e", "#Employee")).to.throw(/cannot be extended/);
  });
});

describe("datasets: where a validation starts", function () {
  const schema = parse(`<#S> { ex:p LITERAL ; ex:q LITERAL ? }`);
  const store = dataset(`<x> ex:p "default" .
GRAPH <g> { <x> ex:q "named" . <y> ex:p "in g" . }`);

  it("should start in the default graph", function () {
    // graphs branch: started in the union of the dataset
    expect(status(schema, store, "x", "#S")).to.equal("conformant");
    expect(status(schema, store, "y", "#S"), "<y> is only in <g>").to.equal("nonconformant");
    expect(status(parse(`<#S> CLOSED { ex:p LITERAL }`), store, "x", "#S"), "ex:q is in another graph")
      .to.equal("conformant");
  });

  it("should start where the pair's graph says, and say so in the result", function () {
    const res = validate(schema, store, "y", "#S", {}, base + "g");
    expect(res.status).to.equal("conformant");
    expect(res.graph).to.equal(base + "g");
    expect(status(parse(`<#S> CLOSED { ex:p LITERAL }`), store, "x", "#S", {}, ALL), "the union sees ex:q")
      .to.equal("nonconformant");
  });

  it("should take startGraph for the pairs that don't say", function () {
    // the graphs branch's validator option, kept: its value is a graph
    // expression now, and {type: "GraphAll"} is what the union start was
    expect(status(schema, store, "y", "#S", {startGraph: ALL})).to.equal("conformant");
    expect(status(schema, store, "y", "#S", {startGraph: base + "g"})).to.equal("conformant");
    expect(status(schema, store, "y", "#S", {startGraph: ALL}, {type: "GraphDefault"}), "the pair wins")
      .to.equal("nonconformant");
  });

  it("should validate each graph of a [ … ] alone, blank-node-named graphs included", function () {
    const each = dataset(`<x> ex:p "default" .
GRAPH <g1> { <x> ex:p "one" . }
GRAPH <g2> { <x> ex:q "no p" . }
_:b { <x> ex:p "blank" . }`);
    const meta = {base, prefixes};
    const run = text => new ShExValidator(schema, RdfJsDb(each))
          .validateShapeMap(ShapeMap.Parser.construct(base, meta, meta).parse(text))
          .map(r => [typeof r.graph === "string" ? r.graph.replace(base, "") : r.graph.type, r.status]);
    expect(run("GRAPH [ . ] <x>@<#S>")).to.have.deep.members(
      [["g1", "conformant"], ["g2", "nonconformant"], [run("GRAPH [ . ] <x>@<#S>").find(r => r[0].startsWith("_:"))[0], "conformant"]]);
    expect(run("GRAPH [ DEFAULT <g1> ] <x>@<#S>")).to.deep.equal([["GraphDefault", "conformant"], ["g1", "conformant"]]);
    expect(run("GRAPH [ . - <g2> ] <x>@<#S>").map(r => r[1])).to.deep.equal(["conformant"]);
    expect(run("GRAPH [ <g>~ - <g1> ] <x>@<#S>")).to.deep.equal([["g2", "nonconformant"]]);
    expect(run("GRAPH [ <nowhere> ] <x>@<#S>"), "a set that selects no graph validates nothing").to.deep.equal([]);
  });

  it("should ask a triple pattern of each graph, not of the dataset", function () {
    const stations = dataset(`
GRAPH <op1> { <s1> a ex:Station ; ex:p "1" . }
GRAPH <op2> { <s2> a ex:Station . <s1> ex:p "not a station here" . }`);
    const meta = {base, prefixes};
    const got = new ShExValidator(schema, RdfJsDb(stations))
          .validateShapeMap(ShapeMap.Parser.construct(base, meta, meta).parse("GRAPH [ . ] {FOCUS a ex:Station}@<#S>"))
          .map(r => [r.node.replace(base, ""), r.graph.replace(base, ""), r.status]);
    expect(got).to.have.deep.members([["s1", "op1", "conformant"], ["s2", "op2", "nonconformant"]]);
  });
});

describe("datasets: IN", function () {
  it("should send every graph that holds the triple to one IN, within each one's cardinality", function () {
    const schema = parse(`<#S> GRAPH ALL { ex:p LITERAL IN [ <official>~ ] + IN [ <mirror>~ ] ? }`);
    const run = trig => status(schema, dataset(trig), "x", "#S");
    expect(run(`GRAPH <officialA> { <x> ex:p "v" . } GRAPH <officialB> { <x> ex:p "v" . } GRAPH <mirror1> { <x> ex:p "v" . }`))
      .to.equal("conformant");
    expect(run(`GRAPH <officialA> { <x> ex:p "v" . }`), "no mirror is fine").to.equal("conformant");
    expect(run(`GRAPH <mirror1> { <x> ex:p "v" . }`), "an official graph is required").to.equal("nonconformant");
    expect(run(`GRAPH <officialA> { <x> ex:p "v" . } GRAPH <mirror1> { <x> ex:p "v" . } GRAPH <mirror2> { <x> ex:p "v" . }`),
           "two mirrors is one too many").to.equal("nonconformant");
    expect(run(`GRAPH <officialA> { <x> ex:p "v" . } GRAPH <blog> { <x> ex:p "v" . }`), "<blog> has no IN to go to")
      .to.equal("nonconformant");
  });

  it("should find an assignment where the first fit is the wrong one", function () {
    // <ab> fits both; it has to go to the second so <a> can have the first
    const schema = parse(`<#S> GRAPH ALL { ex:p LITERAL IN [ <a>~ ] IN [ <ab> <b> ] }`);
    expect(status(schema, dataset(`GRAPH <ab> { <x> ex:p "v" . } GRAPH <a> { <x> ex:p "v" . }`), "x", "#S"))
      .to.equal("conformant");
  });

  it("should count the dataset's graphs whatever the current graph is", function () {
    // the triple is looked for in <shop>; IN still sees that <retracted> has it
    const schema = parse(`<#Product> GRAPH <shop> { ex:price LITERAL IN NOT [ <retracted> ] * }`);
    const store = dataset(`GRAPH <shop> { <ok> ex:price "10" . <gone> ex:price "20" . }
GRAPH <retracted> { <gone> ex:price "20" . }`);
    expect(status(schema, store, "ok", "#Product")).to.equal("conformant");
    expect(status(schema, store, "gone", "#Product")).to.equal("nonconformant");
  });

  it("should let EXTRA excuse a triple whose graphs don't fit", function () {
    const schema = parse(`<#S> GRAPH ALL EXTRA ex:p { ex:p LITERAL IN <trusted> }`);
    const store = dataset(`GRAPH <trusted> { <x> ex:p "good" . } GRAPH <blog> { <x> ex:p "rumour" . }`);
    expect(status(schema, store, "x", "#S")).to.equal("conformant");
    expect(status(parse(`<#S> GRAPH ALL { ex:p LITERAL IN <trusted> }`), store, "x", "#S")).to.equal("nonconformant");
  });
});

describe("datasets: CONTAINS", function () {
  it("should want every triple of the graph matched, once", function () {
    const schema = parse(`<#Claim> GRAPH TERM { CONTAINS <<( IRI ex:treats IRI )>> {2} }`);
    const store = dataset(`GRAPH <two> { <a> ex:treats <b> . <c> ex:treats <d> . }
GRAPH <three> { <a> ex:treats <b> . <c> ex:treats <d> . <e> ex:treats <f> . }
GRAPH <other> { <a> ex:treats <b> . <c> ex:treats <d> ; ex:costs 3 . }`);
    expect(status(schema, store, "two", "#Claim")).to.equal("conformant");
    expect(status(schema, store, "three", "#Claim")).to.equal("nonconformant");
    expect(status(schema, store, "other", "#Claim")).to.equal("nonconformant");
  });

  it("should take the contents of a combination of graphs", function () {
    const schema = parse(`<#Delta> GRAPH ( <new> MINUS <old> ) { CONTAINS <<( . ex:added . )>> + }`);
    const store = dataset(`GRAPH <old> { <a> ex:kept 1 . }
GRAPH <new> { <a> ex:kept 1 ; ex:added 2 . }`);
    expect(status(schema, store, "anything", "#Delta")).to.equal("conformant");
    const changed = dataset(`GRAPH <old> { <a> ex:kept 1 . }
GRAPH <new> { <a> ex:kept 1 ; ex:changed 2 . }`);
    expect(status(schema, changed, "anything", "#Delta")).to.equal("nonconformant");
  });

  it("should check the shapes inside a triple term in the graph it is a triple of", function () {
    const schema = parse(`<#People> GRAPH TERM { CONTAINS <<( @<#Named> a [ ex:Person ] )>> + ; CONTAINS <<( . ex:name . )>> * }
<#Named> { a . ; ex:name LITERAL }`);
    const store = dataset(`GRAPH <in> { <ana> a ex:Person ; ex:name "Ana" . }
GRAPH <out> { <bob> a ex:Person . }
<bob> ex:name "Bob" .`);
    expect(status(schema, store, "in", "#People")).to.equal("conformant");
    expect(status(schema, store, "out", "#People"), "Bob's name is in the default graph").to.equal("nonconformant");
  });

  it("should sit beside ordinary constraints in one shape", function () {
    // the graph's own node is described in it too: its arcs, and the contents
    const schema = parse(`<#Graph> GRAPH TERM { ex:label LITERAL ; CONTAINS . {2} }`);
    const store = dataset(`GRAPH <g> { <g> ex:label "G" . <s> ex:p <o> . }
GRAPH <h> { <h> ex:label "H" . }`);
    expect(status(schema, store, "g", "#Graph")).to.equal("conformant");
    expect(status(schema, store, "h", "#Graph"), "one triple, not two").to.equal("nonconformant");
  });
});

describe("datasets: reifier blocks and NONASSERTED", function () {
  // The draft builds on a "ShEx for RDF 1.2" design this branch doesn't
  // have; what is implemented is what the draft itself says of it
  // (doc/graphs-tterms.md): all the reifiers of a matched triple in the
  // current graph go to a block, exactly one unless a cardinality says
  // otherwise, and a NONASSERTED constraint matches triples the current
  // graph mentions as triple terms without holding them.
  const knows = parse(`<#Person> { ex:knows IRI {| ex:since LITERAL |} }
<#Sourced> { ex:knows IRI {| ex:since LITERAL |} + {| ex:source IRI |} ? }
<#Bare> { ex:knows IRI {| |} {0} }`);

  it("should want exactly one reifier by default, and every reifier placed", function () {
    const one = dataset(`<a> ex:knows <b> {| ex:since "2020" |} .`);
    expect(status(knows, one, "a", "#Person")).to.equal("conformant");
    expect(status(knows, dataset(`<a> ex:knows <b> .`), "a", "#Person"), "no reifier").to.equal("nonconformant");
    const two = dataset(`<a> ex:knows <b> {| ex:since "2020" |} {| ex:since "2021" |} .`);
    expect(status(knows, two, "a", "#Person"), "two reifiers, one wanted").to.equal("nonconformant");
    expect(status(knows, two, "a", "#Sourced")).to.equal("conformant");
    const mixed = dataset(`<a> ex:knows <b> {| ex:since "2020" |} {| ex:source <s> |} {| ex:other 1 |} .`);
    expect(status(knows, mixed, "a", "#Sourced"), "the third reifier fits no block").to.equal("nonconformant");
    expect(status(knows, dataset(`<a> ex:knows <b> .`), "a", "#Bare"), "{0}: no reifier at all").to.equal("conformant");
    expect(status(knows, one, "a", "#Bare")).to.equal("nonconformant");
  });

  it("should look for reifiers in the constraint's graph", function () {
    const schema = parse(`<#Person> { GRAPH <people> ex:knows IRI {| ex:since LITERAL |} }
<#Either> { GRAPH ( <people> UNION DEFAULT ) ex:knows IRI {| ex:since LITERAL |} }`);
    const apart = dataset(`GRAPH <people> { <a> ex:knows <b> . }
<< <a> ex:knows <b> >> ex:since "2020" .`);
    expect(status(schema, apart, "a", "#Person")).to.equal("nonconformant");
    expect(status(schema, apart, "a", "#Either")).to.equal("conformant");
  });

  it("should match NONASSERTED only where the graph mentions the triple without holding it", function () {
    const schema = parse(`<#Rumour> { NONASSERTED ex:knows IRI }
<#Fact> { ex:knows IRI }`);
    const store = dataset(`<< <a> ex:knows <b> >> ex:by <eve> .
<c> ex:knows <d> {| ex:by <eve> |} .`);
    expect(status(schema, store, "a", "#Rumour")).to.equal("conformant");
    expect(status(schema, store, "a", "#Fact")).to.equal("nonconformant");
    expect(status(schema, store, "c", "#Rumour")).to.equal("nonconformant");
    expect(status(schema, store, "c", "#Fact")).to.equal("conformant");
  });
});

describe("datasets: a db that has to be waited for", function () {
  it("should give the same answers through validateShapeMapAsync", async function () {
    // reifiers ask for a triple term's neighborhood, and the async driver
    // caches neighborhoods by node: two triple terms must not share one
    const schema = parse(`<#Person> GRAPH ALL { ex:knows IRI {| ex:since LITERAL |} + IN IRI ; ex:likes IRI {| |} {0} }`);
    const store = dataset(`GRAPH <g> { <a> ex:knows <b> {| ex:since "2020" |} ; ex:likes <b> . }
GRAPH <h> { <c> ex:knows <d> . }`);
    const map = [{node: base + "a", shape: base + "#Person"}, {node: base + "c", shape: base + "#Person"}];
    const sync = new ShExValidator(schema, RdfJsDb(store)).validateShapeMap(map).map(r => r.status);
    const waited = (await new ShExValidator(schema, RdfJsDb(store)).validateShapeMapAsync(map)).map(r => r.status);
    expect(sync).to.deep.equal(["conformant", "nonconformant"]);
    expect(waited).to.deep.equal(sync);
  });
});
