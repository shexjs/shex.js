/** The repairer: what it sees in the data, what it proposes, and what it won't do. */
"use strict";

const expect = require("chai").expect;
const N3 = require("n3");
const ShExParser = require("@shexjs/parser");
const {ctor: RdfJsDb} = require("@shexjs/neighborhood-rdfjs");
const {ShExValidator} = require("@shexjs/validator");
const Lint = require("@shexjs/schema-lint");
const {repair, conformance, RepairError, FLAG, generalize, render, renderTripleConstraint, enumerable, namespaceOf} = require("..");
const {main} = require("../lib/cli");

const {namedNode: iri, literal, blankNode} = N3.DataFactory;
const B = "http://a.example/";
const XSD = "http://www.w3.org/2001/XMLSchema#";
const P = `PREFIX : <${B}>\nPREFIX xsd: <${XSD}>\n`;
const show = Lint.shower({"": B, xsd: XSD}, B + "s");
const dbOf = turtle => RdfJsDb(new N3.Store(new N3.Parser({baseIRI: B}).parse(`PREFIX : <${B}>\n` + turtle)));
const nodes = (names, shape = "S") => names.split(" ").map(n => ({node: B + n, shape: B + shape}));
const opts = {url: B + "s"};
const titles = result => result.applied.map(p => p.fixes[0].title);
const ok = result => result.after.map(s => s.conformant);
/** the validator's own word on the result */
const conforms = (text, db, node, shape = "S") => {
  const schema = ShExParser.construct(B + "s", {}, {index: true}).parse(text);
  return !("errors" in new ShExValidator(schema, db, {}).validateShapeMap([{node: B + node, shape: B + shape}])[0].appinfo);
};

describe("schema-repair", function () {

  describe("generalize", function () {
    const ctx = {nodes: 10, depth: 0, path: []};
    const said = (terms, more) => render(generalize(terms, Object.assign({}, ctx, more)), show);
    const int = n => literal(String(n), iri(XSD + "integer"));
    it("says the datatype literals share, or the few they have", function () {
      expect(said([int(1), int(2)])).to.equal("xsd:integer");
      expect(said([int(1), literal("a")])).to.equal("xsd:integer OR xsd:string");
      expect(said([literal("a", "en"), literal("b", "fr")])).to.equal("<http://www.w3.org/1999/02/22-rdf-syntax-ns#langString>");
      expect(said([int(1), literal("a"), literal("b", "en"), literal("1.5", iri(XSD + "decimal"))])).to.equal("LITERAL");
    });
    it("lists IRIs only when the same few keep turning up", function () {
      const few = [1, 2, 3, 4, 5, 6, 7, 8].map(i => iri(B + "status/" + (i % 2 ? "on" : "off")));
      expect(enumerable(few)).to.equal(true);
      expect(said(few)).to.equal("[ <status/off> <status/on> ]".replace(/<status\//g, "<http://a.example/status/"));
      expect(enumerable([iri(B + "status/on")])).to.equal(false);
    });
    it("otherwise says where they are, or just that they are IRIs", function () {
      expect(namespaceOf("http://b.example/voc#x")).to.equal("http://b.example/voc#");
      expect(said([iri("http://b.example/thing/1"), iri("http://b.example/thing/2")])).to.equal("[ <http://b.example/thing/>~ ]");
      expect(said([iri("http://b.example/a"), iri("http://c.example/b")])).to.equal("IRI");
      expect(said(["a", "b", "c", "d"].map(x => iri(`http://${x}.example/thing/1`)))).to.equal("IRI");
    });
    it("lists types", function () {
      expect(said([iri(B + "Person")], {predicate: "http://www.w3.org/1999/02/22-rdf-syntax-ns#type"})).to.equal("[ :Person ]");
    });
    it("puts kinds side by side", function () {
      expect(said([blankNode("b"), int(1)])).to.equal("BNODE OR xsd:integer");
      expect(generalize([], ctx)).to.equal(undefined);
    });
    it("asks idioms first, kind by kind", function () {
      const idiom = {name: "t", valueConstraint: (terms, kind) => kind === "iri" ? {type: "NodeConstraint", values: [{type: "IriStem", stem: B}]} : null};
      expect(render(generalize([iri(B + "x"), int(1)], ctx, [idiom]), show)).to.equal("xsd:integer OR [ :~ ]");
    });
    it("writes the constraints it makes", function () {
      expect(render(undefined, show)).to.equal(".");
      expect(render(B + "T", show)).to.equal("@:T");
      expect(render({type: "NodeConstraint", values: [{value: "1", type: XSD + "integer"}, {value: "a b"}, {value: "x", language: "en"}, {type: "Language", languageTag: "fr"}]}, show))
        .to.equal("[ 1 \"a b\" \"x\"@en @fr ]");
      expect(renderTripleConstraint({type: "TripleConstraint", predicate: B + "p", inverse: true, min: 0, max: -1,
                                     valueExpr: {type: "Shape", expression: {type: "TripleConstraint", predicate: B + "q", min: 2, max: 3}}}, show))
        .to.equal("^:p { :q . {2,3} } *");
    });
  });

  describe("what a node lacks, has too much of, or has wrong", function () {
    const data = `
:a :name "A" ; :age 30 ; :status :active ; :phone "1" ; :address [ :city "X" ; :zip 12345 ] .
:b :name "B" ; :status :retired ; :email <mailto:b@a.example> ; :address [ :city "Y" ; :zip "AB1" ] , [ :city "Z" ; :zip 2 ] .
:c :name "C" , "Cee" ; :age 40 ; :status :active ; :nick "c" .
:d :name "D" ; :age "old" ; :status :active ; :phone "2" ; :email <mailto:d@a.example> .
`;
    const schema = P + `<S> CLOSED {
  :name xsd:string ;        # a name
  :age xsd:integer ;
  :status [ :active ] ;
  ( :phone xsd:string | :email IRI ) ;
  :address { :city xsd:string ; :zip xsd:integer } *
}
`;
    let result;
    before(function () {
      result = repair(schema, dbOf(data), nodes("a b c d"), opts);
    });

    it("loosens the schema until every node conforms, and keeps the author's text", function () {
      expect(result.text).to.equal(P + `<S> CLOSED {
  :name xsd:string + ;        # a name
  :age xsd:integer OR xsd:string ? ;
  :status [ :active :retired ] ;
  ( :phone xsd:string | :email IRI ) * ;
  :address { :city xsd:string ; :zip xsd:integer OR xsd:string } * ;
  :nick xsd:string ? ;
}
`);
      expect(result.before.map(s => s.conformant)).to.deep.equal([true, false, false, false]);
      expect(ok(result)).to.deep.equal([true, true, true, true]);
      for (const n of ["a", "b", "c", "d"])
        expect(conforms(result.text, dbOf(data), n), n).to.equal(true);
    });

    it("says what each change rests on", function () {
      const by = Object.fromEntries(result.applied.map(p => [p.fixes[0].title, p]));
      expect(Object.keys(by)).to.deep.equal([
        "let :age also be xsd:string", "add :retired to the values of :status", "let :zip also be xsd:string",
        "make :age optional", "allow more than one :name", "make the group optional", "add :nick xsd:string ?",
        "let the group match more than once",
      ]);
      expect(by["make :age optional"].message).to.equal("1 of 4 nodes has no :age");
      expect(by["make :age optional"].evidence).to.deep.equal({failing: 1, of: 4, examples: [B + "b"]});
      expect(by["allow more than one :name"].message).to.equal("1 of 4 nodes has more than 1 :name (as many as 2)");
      expect(by["add :retired to the values of :status"].message).to.equal("1 of 4 nodes has a :status that `[ :active ]` doesn't admit: :retired");
      // the three addresses are the nodes that shape was tried on
      expect(by["let :zip also be xsd:string"].evidence.of).to.equal(3);
      expect(by["add :nick xsd:string ?"].message).to.equal("1 of 4 nodes has :nick, which the CLOSED shape doesn't allow");
      expect(by["make the group optional"].message).to.equal("1 of 4 nodes has none of the alternatives (:phone, :email)");
    });

    it("says where: each proposal points into the text of its round", function () {
      const p = result.applied.find(x => x.fixes[0].title === "make :age optional");
      expect(p.rule).to.equal("repair/cardinality");
      expect(p.round).to.equal(1);
      expect(schema.slice(...p.range)).to.equal(":age xsd:integer");
      expect(p.location.first_line).to.equal(5);
      expect(p.fixes[0].changesMeaning).to.equal(true);
    });

    it("takes a second round for what the first one uncovers", function () {
      expect(result.rounds).to.equal(2);
      expect(result.applied.filter(p => p.round === 2).map(p => p.message))
        .to.deep.equal(["1 of 4 nodes has arcs for more than one of the alternatives (:phone, :email)"]);
    });

    it("leaves alone what too few nodes call for, and says so", function () {
      const strict = repair(schema, dbOf(data), nodes("a b c d"), Object.assign({tolerance: 0.3}, opts));
      // what one node in four calls for is left; one address in three is over the line, and
      // a property the CLOSED shape lacks is no loosening
      expect(titles(strict)).to.deep.equal(["let :zip also be xsd:string", "add :nick xsd:string ?"]);
      expect(strict.held.map(p => p.fixes[0].title)).to.include.members(["make :age optional", "allow more than one :name"]);
      expect(ok(strict)).to.deep.equal([true, false, false, false]);
    });
  });

  describe("shapes that are referred to, and shapes that are imported", function () {
    const data = `:a :knows :b . :b :name "B" , "Bee" . `;
    it("repairs the declaration a reference leads to", function () {
      const schema = P + "<S> { :knows @<T> }\n<T> { :name xsd:string }\n";
      const result = repair(schema, dbOf(data), nodes("a"), opts);
      expect(result.text).to.equal(P + "<S> { :knows @<T> }\n<T> { :name xsd:string + }\n");
      expect(result.applied[0].shape).to.equal(B + "T");
      expect(ok(result)).to.deep.equal([true]);
    });
    it("doesn't edit an import unless asked, and says what it would have taken", function () {
      const imported = [{url: B + "t", schema: Lint.parseShExC(P + "<T> { :name xsd:string }", B + "t")}];
      const schema = `IMPORT <${B}t>\n` + P + "<S> { :knows @<T> }\n";
      const result = repair(schema, dbOf(data), nodes("a"), Object.assign({imported}, opts));
      expect(result.text).to.equal(schema);
      expect(result.applied).to.deep.equal([]);
      expect(result.unexplained.map(f => f.message)).to.deep.equal(["the node has too many :name for an imported shape"]);
      expect(ok(result)).to.deep.equal([false]);
    });
    describe("editImports", function () {
      const tText = P + "<T> {\n  :name xsd:string ;   # one name\n  :born xsd:date\n}\n";
      const load = () => [{url: B + "t", text: tText, schema: Lint.parseShExC(tText, B + "t")}];
      const schema = `IMPORT <${B}t>\n` + P + "<S> { :knows @<T> ; :age xsd:integer }\n";
      it("repairs the imported document, and hands it back beside the schema", function () {
        const result = repair(schema, dbOf(data), nodes("a"), Object.assign({imported: load(), editImports: true}, opts));
        expect(result.text).to.equal(`IMPORT <${B}t>\n` + P + "<S> { :knows @<T> ; :age xsd:integer ? }\n");
        expect(result.imports).to.deep.equal([{url: B + "t", text: P + "<T> {\n  :name xsd:string + ;   # one name\n  :born xsd:date ?\n}\n"}]);
        expect(result.applied.map(p => [p.fixes[0].title, p.document, p.location.first_line])).to.deep.equal([
          ["allow more than one :name", B + "t", 4],
          ["make :born optional", B + "t", 5],
          ["make :age optional", undefined, 4],
        ]);
        expect(result.unexplained).to.deep.equal([]);
        expect(ok(result)).to.deep.equal([true]);
        // the two documents together are what conforms
        const merged = Lint.mergeImports(Lint.parseShExC(result.text, B + "s"),
                                         [{url: B + "t", schema: Lint.parseShExC(result.imports[0].text, B + "t")}]);
        expect("errors" in new ShExValidator(merged, dbOf(data), {}).validateNodeShapePair(iri(B + "a"), B + "S")).to.equal(false);
      });
      it("leaves an import alone that came without its text", function () {
        const imported = [{url: B + "t", schema: Lint.parseShExC(tText, B + "t")}];
        const result = repair(schema, dbOf(data), nodes("a"), Object.assign({imported, editImports: true}, opts));
        expect(result.imports).to.deep.equal([]);
        expect(result.unexplained.map(f => f.message).sort()).to.deep.equal([
          "the node has too few :born for an imported shape", "the node has too many :name for an imported shape"]);
      });
      it("declares in the import the prefix an edit to it needs", function () {
        const t = `PREFIX : <${B}>\n<T> { :name [ "B" ] }\n`;
        const result = repair(`IMPORT <${B}t>\n` + P + "<S> { :knows @<T> }\n", dbOf(`:a :knows :b . :b :name 7 .`), nodes("a"),
                              Object.assign({imported: [{url: B + "t", text: t, schema: Lint.parseShExC(t, B + "t")}], editImports: true}, opts));
        expect(result.imports[0].text).to.equal(`PREFIX : <${B}>\n<T> { :name [ "B" 7 ] }\n`);
        const t2 = `PREFIX : <${B}>\n<T> { :name IRI }\n`;
        const r2 = repair(`IMPORT <${B}t>\n` + P + "<S> { :knows @<T> }\n", dbOf(data), nodes("a"),
                          Object.assign({imported: [{url: B + "t", text: t2, schema: Lint.parseShExC(t2, B + "t")}], editImports: true}, opts));
        expect(r2.imports[0].text).to.equal(`PREFIX : <${B}>\nPREFIX xsd: <${XSD}>\n<T> { :name IRI OR xsd:string + }\n`);
        expect(ok(r2)).to.deep.equal([true]);
      });
      it("turns down an edit the linter finds worse there, too", function () {
        const house = {name: "house", rules: [{id: "house/no-plus", description: "", severity: "error",
                                               check: ctx => ctx.tokens.filter(t => t.text === "+").map(t => ({message: "+", range: [t.start, t.end]}))}]};
        const result = repair(schema, dbOf(data), nodes("a"), Object.assign({imported: load(), editImports: true, linter: Lint.linter(house)}, opts));
        expect(result.rejected.map(r => [r.proposal.fixes[0].title, r.proposal.document, r.reason])).to.deep.equal([
          ["allow more than one :name", B + "t", "the linter finds the result worse"]]);
        expect(result.imports[0].text).to.equal(P + "<T> {\n  :name xsd:string ;   # one name\n  :born xsd:date ?\n}\n");
      });
    });
    describe("inlineImports", function () {
      const tUrl = "http://b.example/coins";
      const tText = "PREFIX c: <http://b.example/ns#>\nPREFIX xsd: <" + XSD + ">\nBASE <http://b.example/>\n"
        + "<Denomination> {\n  c:value xsd:integer ;   # how many\n  c:unit [ c:as c:denarius ] ;\n  c:of @<Metal> ?\n}\n<Metal> { c:name xsd:string }\n";
      const load = (text = tText) => [{url: tUrl, text, schema: Lint.parseShExC(text, tUrl)}];
      const schema = `PREFIX : <${B}>\nIMPORT <${tUrl}>\n<S> {\n  :name . ;\n  :worth @<http://b.example/Denomination> *\n}\n`;
      const coins = dbOf(`PREFIX c: <http://b.example/ns#>\n:a :name "A" ; :worth [ c:value "two" ; c:unit c:drachm ; c:of [ c:name 7 ] ] .`);
      it("writes the imported shape where the schema refers to it, flagged, and repairs the copy", function () {
        const result = repair(schema, coins, nodes("a"), Object.assign({imported: load(), inlineImports: true}, opts));
        // the import's text -- its comment, its layout moved in -- in the schema's own terms: prefixes it lacked are declared
        expect(result.text).to.equal(`PREFIX : <${B}>\nPREFIX c: <http://b.example/ns#>\nPREFIX xsd: <${XSD}>\nIMPORT <${tUrl}>\n<S> {\n  :name . ;\n`
          + "  :worth /* FIXME repair: inlined @<http://b.example/Denomination> */ {\n"
          + "    c:value xsd:integer OR xsd:string ;   # how many\n"
          + "    c:unit [ c:as c:denarius c:drachm ] ;\n"
          + "    c:of /* FIXME repair: inlined @<http://b.example/Metal> */ { c:name xsd:string OR xsd:integer } ?\n"
          + "  } *\n}\n");
        expect(result.applied.map(p => [p.round, p.rule, p.fixes[0].title])).to.deep.equal([
          [1, "repair/inline-import", "write <http://b.example/Denomination> in place"],
          [2, "repair/value", "let c:value also be xsd:string"],
          [2, "repair/value", "add c:drachm to the values of c:unit"],
          // a shape the copy refers to is one the schema now refers to
          [2, "repair/inline-import", "write <http://b.example/Metal> in place"],
          [3, "repair/value", "let c:name also be xsd:integer"],
        ]);
        expect(result.applied[0].message).to.equal("the node fails in <http://b.example/Denomination>, which the schema imports: written in place, it can be repaired here");
        expect(result.applied[0].location.first_line).to.equal(5);
        expect(result.imports).to.deep.equal([]);
        expect(result.unexplained).to.deep.equal([]);
        expect(ok(result)).to.deep.equal([true]);
      });
      it("writes each IRI as the schema would, whatever the import called it", function () {
        // the schema's c: is something else, and its base is not the import's
        const mine = `PREFIX c: <${B}mine#>\n` + schema;
        const result = repair(mine, coins, nodes("a"), Object.assign({imported: load(), inlineImports: true}, opts));
        expect(result.text).to.contain("    <http://b.example/ns#value> xsd:integer OR xsd:string ;   # how many\n")
          .and.to.contain("    <http://b.example/ns#of> /* FIXME repair: inlined @<http://b.example/Metal> */ { <http://b.example/ns#name> xsd:string OR xsd:integer } ?\n");
        expect(ok(result)).to.deep.equal([true]);
      });
      it("goes by way of the imported shape the schema does refer to", function () {
        // the fault is in <Metal>, which only <Denomination> refers to
        const db = dbOf(`PREFIX c: <http://b.example/ns#>\n:a :name "A" ; :worth [ c:value 2 ; c:unit c:as ; c:of [ c:name 7 ] ] .`);
        const result = repair(schema, db, nodes("a"), Object.assign({imported: load(), inlineImports: true}, opts));
        expect(result.applied.map(p => [p.round, p.fixes[0].title])).to.deep.equal([
          [1, "write <http://b.example/Denomination> in place"],
          [2, "write <http://b.example/Metal> in place"],
          [3, "let c:name also be xsd:integer"],
        ]);
        expect(result.applied[0].message).to.match(/fails in <http:\/\/b.example\/Denomination>, which the schema imports \(on the way to <http:\/\/b.example\/Metal>\)/);
        expect(ok(result)).to.deep.equal([true]);
      });
      it("writes it from its parse when the import came without its text, and in parentheses when it isn't one shape", function () {
        const t = "PREFIX c: <http://b.example/ns#>\nBASE <http://b.example/>\n<Denomination> { c:value [ 1 2 ] ; c:unit IRI }\n";
        const db = dbOf(`PREFIX c: <http://b.example/ns#>\n:a :name "A" ; :worth [ c:value 3 ; c:unit c:as ] .`);
        const result = repair(schema, db, nodes("a"), Object.assign({imported: [{url: tUrl, schema: Lint.parseShExC(t, tUrl)}], inlineImports: true}, opts));
        expect(result.text).to.contain("  :worth /* FIXME repair: inlined @<http://b.example/Denomination> */ { c:value [ 1 2 3 ] ; c:unit IRI } *\n");
        const t2 = "PREFIX c: <http://b.example/ns#>\nBASE <http://b.example/>\n<Denomination> BNODE AND { c:value [ 1 2 ] }\n";
        const r2 = repair(schema, db, nodes("a"), Object.assign({imported: load(t2), inlineImports: true}, opts));
        expect(r2.text).to.contain("  :worth /* FIXME repair: inlined @<http://b.example/Denomination> */ ( BNODE AND { c:value [ 1 2 3 ] } ) *\n");
        expect(ok(r2)).to.deep.equal([true]);
      });
      it("is what is done where editImports is asked for too: the copy, and the import left as it was", function () {
        const alone = repair(schema, coins, nodes("a"), Object.assign({imported: load(), inlineImports: true}, opts));
        const result = repair(schema, coins, nodes("a"), Object.assign({imported: load(), inlineImports: true, editImports: true}, opts));
        expect(result.text).to.equal(alone.text);
        expect(result.text).to.contain("/* " + FLAG + " inlined @<http://b.example/Denomination> */");
        expect(result.imports).to.deep.equal([]);
        expect(ok(result)).to.deep.equal([true]);
      });
      it("leaves to editImports a shape the nodes are sent straight to: there is nowhere to write a copy", function () {
        const db = dbOf(`PREFIX c: <http://b.example/ns#>\n:a c:value "two" ; c:unit c:as .`);
        const result = repair(schema, db, [{node: B + "a", shape: "http://b.example/Denomination"}],
                              Object.assign({imported: load(), inlineImports: true, editImports: true}, opts));
        expect(result.text).to.equal(schema);
        expect(result.imports.map(i => i.url)).to.deep.equal([tUrl]);
        expect(ok(result)).to.deep.equal([true]);
      });
      it("says so when the nodes are sent straight to an imported shape: there is nowhere to write it", function () {
        const db = dbOf(`PREFIX c: <http://b.example/ns#>\n:a c:value "two" ; c:unit c:as .`);
        const result = repair(schema, db, [{node: B + "a", shape: "http://b.example/Denomination"}], Object.assign({imported: load(), inlineImports: true}, opts));
        expect(result.applied).to.deep.equal([]);
        expect(result.unexplained.map(f => f.message)).to.deep.equal(["the node has a <http://b.example/ns#value> that an imported shape doesn't admit"]);
      });
    });
    it("follows START", function () {
      const result = repair(P + "start = @<S>\n<S> { :knows IRI ; :age . }\n", dbOf(data), [{node: B + "a"}], opts);
      expect(titles(result)).to.deep.equal(["make :age optional"]);
    });
  });

  describe("a schema from nothing", function () {
    const data = `
:a a :Person ; :name "A" ; :age 30 ; :address [ :city "X" ] ; :home <http://b.example/people/a> .
:b a :Person ; :name "B" , "Bee" ; :address [ :city "Y" ; :zip 2 ] ; :home <http://b.example/people/b> .
`;
    it("writes the shape the nodes have in common", function () {
      const result = repair("", dbOf(data), nodes("a b", "Person"), opts);
      expect(result.text).to.equal(`PREFIX xsd: <${XSD}>
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
<Person> {
  <address> { <city> xsd:string ; <zip> xsd:integer ? } ;
  <age> xsd:integer ? ;
  <home> [ <http://b.example/people/>~ ] ;
  <name> xsd:string + ;
  rdf:type [ <Person> ] ;
}
`);
      expect(result.preliminary.map(f => f.message)).to.deep.equal(["<Person> is not declared: started from nothing"]);
      expect(ok(result)).to.deep.equal([true, true]);
      expect(conforms(result.text, dbOf(data), "a", "Person")).to.equal(true);
    });
    it("makes a start when no shape is named", function () {
      const result = repair("", dbOf(data), [{node: B + "a"}], opts);
      expect(result.text).to.match(/^start = @<Shape>\n\n<Shape> \{\n/m);
      expect(ok(result)).to.deep.equal([true]);
    });
    it("adds a shape to a schema that lacks it", function () {
      const result = repair(P + "<Other> { :x . }\n", dbOf(data), nodes("a", "Person"), opts);
      expect(result.text).to.match(/^<Other> \{ :x \. \}\n\n:Person \{\n {2}:address \{ :city xsd:string \} ;\n/m);
    });
    it("with `grow`, writes constraints for what an open shape doesn't mention", function () {
      const schema = P + "<Person> {\n  :name xsd:string +\n}\n";
      expect(repair(schema, dbOf(data), nodes("a b", "Person"), opts).applied).to.deep.equal([]);
      const grown = repair(schema, dbOf(data), nodes("a b", "Person"), Object.assign({grow: true}, opts));
      expect(grown.text).to.match(/ {2}:name xsd:string \+ ;\n {2}:address \{ :city xsd:string ; :zip xsd:integer \? \} ;\n {2}:age xsd:integer \? ;\n/);
      expect(grown.applied.find(p => /:age/.test(p.fixes[0].title)).message).to.equal("1 of 2 nodes has :age, which the shape says nothing about");
    });
    it("lets an idiom say what to leave out and what to look into", function () {
      const idiom = {name: "t", skipPredicate: p => p.endsWith("/home"), nest: p => p.endsWith("/address") ? false : null};
      const result = repair("", dbOf(data), nodes("a b", "Person"), Object.assign({idioms: [idiom]}, opts));
      expect(result.text).not.to.match(/home/);
      expect(result.text).to.match(/<address> BNODE ;/);
    });
  });

  describe("tighten", function () {
    const data = `
:a :name "A" ; :age 30 ; :nick "Ay" ; :home :h1 ; :tag "x" , "y" .
:b :name "B" ; :age 31 ; :home :h2 ; :tag "z" .
:c :name "C" ; :age 32 ; :home :h3 .
:h1 :city "X" . :h2 :city "Y" . :h3 :city "Z" .`;
    const schema = P + "<S> {\n  :name . * ;\n  :age . ? ;\n  :nick . ? ;\n  :home @<H> ? ;\n  :tag LITERAL *\n}\n<H> { :city LITERAL * }\n";
    it("does nothing unless asked", function () {
      const result = repair(schema, dbOf(data), nodes("a b c"), opts);
      expect(result.text).to.equal(schema);
      expect(result.applied).to.deep.equal([]);
    });
    it("requires what every node has, makes single what none repeats, and says what the values are", function () {
      const result = repair(schema, dbOf(data), nodes("a b c"), Object.assign({tighten: true}, opts));
      expect(result.text).to.equal(P + "<S> {\n  :name xsd:string ;\n  :age xsd:integer ;\n  :nick . ? ;\n  :home @<H> ;\n  :tag xsd:string *\n}\n"
                                   + "<H> { :city xsd:string }\n");
      expect(result.applied.map(p => [p.rule, p.fixes[0].title, p.message])).to.deep.include.members([
        ["repair/tighten-cardinality", "require exactly one :name", "all 3 nodes have :name, and none has more than one"],
        ["repair/tighten-cardinality", "require :age", "all 3 nodes have :age"],
        ["repair/tighten-value", "say :age is xsd:integer", "every :age of all 3 nodes (3 values) is xsd:integer"],
        ["repair/tighten-cardinality", "require exactly one :city", "all 3 nodes have :city, and none has more than one"],
      ]);
      expect(result.applied.every(p => p.evidence.failing === 0 && p.evidence.of === 3)).to.equal(true);
      // :nick has one value among three nodes: not enough to say anything of
      expect(result.applied.some(p => /:nick/.test(p.fixes[0].title))).to.equal(false);
      expect(ok(result)).to.deep.equal([true, true, true]);
      for (const n of ["a", "b", "c"]) expect(conforms(result.text, dbOf(data), n)).to.equal(true);
    });
    it("doesn't call a property single because hardly any node has it", function () {
      const result = repair(P + "<S> { :name . + ; :nick . * ; :zip . * }\n", dbOf(data), nodes("a b c"), Object.assign({tighten: true}, opts));
      expect(result.text).to.equal(P + "<S> { :name xsd:string ; :nick . * ; :zip . * }\n");
    });
    it("wants enough nodes to go on: fewer describe the nodes, not the schema", function () {
      expect(repair(schema, dbOf(data), nodes("a b"), Object.assign({tighten: true}, opts)).text).to.equal(schema);
      const two = repair(schema, dbOf(data), nodes("a b"), Object.assign({tighten: true, tightenMin: 2}, opts));
      expect(titles(two)).to.include("require exactly one :name");
    });
    it("loosens first, then tightens what is left", function () {
      const result = repair(P + "<S> { :name . * ; :age xsd:string ? }\n", dbOf(data), nodes("a b c"), Object.assign({tighten: true}, opts));
      expect(result.text).to.equal(P + "<S> { :name xsd:string ; :age xsd:string OR xsd:integer }\n");
      expect(result.applied.map(p => p.rule)).to.deep.equal(["repair/value", "repair/tighten-cardinality", "repair/tighten-value", "repair/tighten-cardinality"]);
    });
    it("leaves alone a constraint that shares its predicate, or sits in a group", function () {
      const grouped = P + "<S> { ( :name . * | :age . * ) ; :tag [ \"x\" ] * ; :tag [ \"y\" \"z\" ] * ; :home . * }\n";
      const result = repair(grouped, dbOf(`:a :name "A" ; :home :h . :b :name "B" ; :home :h . :c :name "C" ; :home :h .`), nodes("a b c"),
                            Object.assign({tighten: true}, opts));
      // (:home: three sightings of one IRI are too few to call it the only value)
      expect(result.text).to.equal(P + "<S> { ( :name . * | :age . * ) ; :tag [ \"x\" ] * ; :tag [ \"y\" \"z\" ] * ; :home IRI }\n");
    });
    it("never tightens what a node that conformed would then fail", function () {
      // the walk deals :p's values to the first constraint that takes them; the validator has the last word
      const result = repair(P + "<S> { :p . * }\n", dbOf(`:a :p 1 . :b :p 2 . :c :p 3 . :d :p "x" , "y" .`), nodes("a b c d"),
                            Object.assign({tighten: true, tolerance: 0}, opts));
      expect(ok(result)).to.deep.equal([true, true, true, true]);
      expect(result.text).to.equal(P + "<S> { :p xsd:integer OR xsd:string + }\n");
    });
  });

  describe("a `|` that divides the whole shape", function () {
    // written to choose between two ways of giving a phone; as written, it is
    // everything before the bar or everything after it
    const loose = P + "<S> {\n  :name xsd:string ;\n  :phone xsd:string |\n  :phone IRI ;\n  :age xsd:integer\n}\n";
    it("is parenthesized where the linter can say what it chose between, and what it hid is then repaired", function () {
      const db = dbOf(`:a :name "A" ; :phone "1" ; :age 30 . :b :name "B" ; :phone <tel:2> ; :age "old" .`);
      const result = repair(loose, db, nodes("a b"), opts);
      expect(result.applied.map(p => [p.round, p.rule, p.fixes[0].title])).to.deep.equal([
        [1, "repair/parenthesize-alternative", "parenthesize the two constraints beside the `|`"],
        [2, "repair/value", "let :age also be xsd:string"],
      ]);
      expect(result.applied[0].message).to.equal("both nodes have arcs on both sides of this `|`, which divides the whole shape (:name, :phone, :age)");
      expect(result.applied[0].location.first_line).to.equal(5);
      expect(result.text).to.equal(P + "<S> {\n  :name xsd:string ;\n  ( :phone xsd:string |\n  :phone IRI ) ;\n  :age xsd:integer OR xsd:string\n}\n");
      expect(ok(result)).to.deep.equal([true, true]);
      expect(conforms(result.text, db, "a") && conforms(result.text, db, "b")).to.equal(true);
    });
    // where the linter can't say, the nodes have said all there is to say:
    // the narrowest reading, a choice between what stands beside the bar
    const unclear = P + "<S> {\n  :name xsd:string ;\n  :phone xsd:string |\n  :email IRI ;\n  :age xsd:integer\n}\n";
    const READ = "; nothing says how far it was meant to reach, so it is read as a choice between what stands beside it";
    it("is read as a choice between what stands beside it where only the nodes can say", function () {
      const db = dbOf(`:a :name "A" ; :phone "1" ; :age 30 . :b :name "B" ; :email <mailto:b@a.example> ; :age 3 .`);
      const result = repair(unclear, db, nodes("a b"), opts);
      expect(result.applied.map(p => [p.round, p.rule, p.fixes[0].title])).to.deep.equal([
        [1, "repair/parenthesize-alternative", "parenthesize :phone | :email"],
      ]);
      expect(result.applied[0].message).to.equal(
        "both nodes have arcs on both sides of this `|`, which divides the whole shape (:name, :phone, :email, :age)" + READ);
      expect(result.applied[0].location.first_line).to.equal(5);
      expect(result.text).to.equal(P + "<S> {\n  :name xsd:string ;\n  ( :phone xsd:string |\n  :email IRI ) ;\n  :age xsd:integer\n}\n");
      expect(result.unexplained).to.deep.equal([]);
      expect(conforms(result.text, db, "a") && conforms(result.text, db, "b")).to.equal(true);
    });
    it("and the choice then repaired like any other: a node with both has the group repeat, not the whole shape", function () {
      const result = repair(unclear, dbOf(`:a :name "A" ; :phone "1" ; :email <mailto:a@a.example> ; :age 30 .`), nodes("a"), opts);
      expect(titles(result)).to.deep.equal(["parenthesize :phone | :email", "let the group match more than once"]);
      expect(result.text).to.equal(P + "<S> {\n  :name xsd:string ;\n  ( :phone xsd:string |\n  :email IRI ) + ;\n  :age xsd:integer\n}\n");
      expect(ok(result)).to.deep.equal([true]);
    });
    it("takes the `;` that was left before the bar, and flags the parentheses when asked to comment out", function () {
      const stray = P + "<S> {\n  :name xsd:string ;\n  :phone xsd:string + ;\n  | :email IRI + ;\n  :age xsd:integer\n}\n";
      const db = dbOf(`:a :name "A" ; :phone "1" ; :age 30 . :b :name "B" ; :email <mailto:b@a.example> ; :age 3 .`);
      const result = repair(stray, db, nodes("a b"), Object.assign({commentOut: true}, opts));
      expect(result.text).to.equal(P + "<S> {\n  :name xsd:string ;\n  ( :phone xsd:string +\n  | :email IRI + ) /* " + FLAG + " the `|` divided the whole shape */ ;\n  :age xsd:integer\n}\n");
      expect(ok(result)).to.deep.equal([true, true]);
    });
    it("takes a run of bars with one thing between each as one choice", function () {
      const run = P + "<S> {\n  :name xsd:string ;\n  :phone xsd:string | :fax xsd:string |\n  :email IRI ;\n  :age xsd:integer\n}\n";
      const db = dbOf(`:a :name "A" ; :phone "1" ; :age 30 . :b :name "B" ; :email <mailto:b@a.example> ; :age 3 . :c :name "C" ; :fax "3" ; :age 3 .`);
      const result = repair(run, db, nodes("a b c"), opts);
      expect(titles(result)).to.deep.equal(["parenthesize :phone | :fax | :email"]);
      expect(result.text).to.equal(P + "<S> {\n  :name xsd:string ;\n  ( :phone xsd:string | :fax xsd:string |\n  :email IRI ) ;\n  :age xsd:integer\n}\n");
      expect(ok(result)).to.deep.equal([true, true, true]);
    });
    it("and two bars with a `;` list between them as two", function () {
      const two = P + "<S> {\n  :name xsd:string ;\n  :phone xsd:string |\n  :email IRI ;\n  :age xsd:integer |\n  :born xsd:gYear ;\n  :id .\n}\n";
      const db = dbOf(`:a :name "A" ; :phone "1" ; :age 30 ; :id 1 . :b :name "B" ; :email <mailto:b@a.example> ; :born "2000"^^<${XSD}gYear> ; :id 2 .`);
      const result = repair(two, db, nodes("a b"), opts);
      expect(titles(result)).to.deep.equal(["parenthesize :phone | :email", "parenthesize :age | :born"]);
      expect(result.applied.map(p => p.round)).to.deep.equal([1, 1]);
      expect(result.text).to.equal(P + "<S> {\n  :name xsd:string ;\n  ( :phone xsd:string |\n  :email IRI ) ;\n  ( :age xsd:integer |\n  :born xsd:gYear ) ;\n  :id .\n}\n");
      expect(ok(result)).to.deep.equal([true, true]);
    });
    it("keeps a group beside the bar whole", function () {
      const group = P + "<S> {\n  :name xsd:string ;\n  ( :phone xsd:string ; :ext xsd:integer ) ? |\n  :email IRI ;\n  :age xsd:integer\n}\n";
      const db = dbOf(`:a :name "A" ; :phone "1" ; :ext 2 ; :age 30 . :b :name "B" ; :email <mailto:b@a.example> ; :age 3 .`);
      const result = repair(group, db, nodes("a b"), opts);
      expect(titles(result)).to.deep.equal(["parenthesize ( … ) | :email"]);
      expect(result.text).to.equal(P + "<S> {\n  :name xsd:string ;\n  ( ( :phone xsd:string ; :ext xsd:integer ) ? |\n  :email IRI ) ;\n  :age xsd:integer\n}\n");
      expect(ok(result)).to.deep.equal([true, true]);
    });
    it("is left as written when every node is on one side of it", function () {
      const result = repair(unclear, dbOf(`:a :name "A" . :b :email <mailto:b@a.example> ; :age 3 .`), nodes("a b"), opts);
      expect(titles(result)).to.deep.equal(["make :phone optional"]);
      expect(ok(result)).to.deep.equal([true, true]);
    });
    describe("and is only given parentheses by a node that is on both sides of it", function () {
      const F = "PREFIX foaf: <http://xmlns.com/foaf/0.1/>\nPREFIX xsd: <" + XSD + ">\n";
      // a name, or a given name and a family name: the bar is where it was meant to be
      const person = F + "<S> { foaf:name xsd:string | foaf:givenName xsd:integer ; foaf:familyName xsd:string }\n";
      const people = turtle => dbOf("PREFIX foaf: <http://xmlns.com/foaf/0.1/>\n" + turtle);
      const said = (result, db, ...names) => {
        expect(ok(result)).to.deep.equal(names.map(() => true));
        for (const n of names) expect(conforms(result.text, db, n), n).to.equal(true);
        return [titles(result), result.text.slice(F.length)];
      };
      it("a node on one side has what is wrong there repaired, and the bar is left where it is", function () {
        const db = people(`:n1 foaf:givenName "Alice" ; foaf:familyName "Walker" .`);
        const result = repair(person, db, nodes("n1"), opts);
        expect(said(result, db, "n1")).to.deep.equal([
          ["let foaf:givenName also be xsd:string"],
          "<S> { foaf:name xsd:string | foaf:givenName xsd:integer OR xsd:string ; foaf:familyName xsd:string }\n"]);
        expect(result.applied[0].message).to.equal("the node has a foaf:givenName that `xsd:integer` doesn't admit: \"Alice\"");
        expect(result.applied[0].rule).to.equal("repair/value");
        // the linter still has its doubts about the bar, and says so of the result
        expect(result.lint.map(f => f.rule)).to.deep.equal(["unparenthesized-alternative"]);
      });
      it("...in a comment, when asked to comment out", function () {
        const db = people(`:n1 foaf:givenName "Alice" ; foaf:familyName "Walker" .`);
        expect(said(repair(person, db, nodes("n1"), Object.assign({commentOut: true}, opts)), db, "n1")).to.deep.equal([
          ["comment out what foaf:givenName has to be"],
          "<S> { foaf:name xsd:string | foaf:givenName . /* FIXME repair: was xsd:integer */ ; foaf:familyName xsd:string }\n"]);
      });
      it("...and tighten leaves it at that: a constraint in an alternative is not narrowed", function () {
        const db = people(`:n1 foaf:givenName "Alice" ; foaf:familyName "Walker" . :n2 foaf:givenName "Bob" ; foaf:familyName "Marley" .
                           :n3 foaf:givenName "Carol" ; foaf:familyName "King" .`);
        const result = repair(person, db, nodes("n1 n2 n3"), Object.assign({tighten: true}, opts));
        expect(said(result, db, "n1", "n2", "n3")[1]).to.equal(
          "<S> { foaf:name xsd:string | foaf:givenName xsd:integer OR xsd:string ; foaf:familyName xsd:string }\n");
      });
      it("nodes on either side, none on both: each side is repaired as it stands", function () {
        const db = people(`:n1 foaf:givenName "Alice" ; foaf:familyName "Walker" . :n2 foaf:name "Bob Marley" . :n3 foaf:givenName 7 .`);
        expect(said(repair(person, db, nodes("n1 n2 n3"), opts), db, "n1", "n2", "n3")).to.deep.equal([
          ["let foaf:givenName also be xsd:string", "make foaf:familyName optional"],
          "<S> { foaf:name xsd:string | foaf:givenName xsd:integer OR xsd:string ; foaf:familyName xsd:string ? }\n"]);
      });
      it("a node with something from each side is what moves it: the same schema, read as a choice of names", function () {
        const db = people(`:n1 foaf:name "Alice Walker" ; foaf:familyName "Walker" .`);
        expect(said(repair(person, db, nodes("n1"), opts), db, "n1")).to.deep.equal([
          ["parenthesize foaf:name | foaf:givenName"],
          "<S> { ( foaf:name xsd:string | foaf:givenName xsd:integer ) ; foaf:familyName xsd:string }\n"]);
      });
      it("...and what is wrong inside the choice is repaired after it", function () {
        // all three: the choice, then that it is taken twice, then the value one of the two takes
        const db = people(`:n1 foaf:name "Alice Walker" ; foaf:givenName "Alice" ; foaf:familyName "Walker" .`);
        expect(said(repair(person, db, nodes("n1"), opts), db, "n1")).to.deep.equal([
          ["parenthesize foaf:name | foaf:givenName", "let the group match more than once", "let foaf:givenName also be xsd:string"],
          "<S> { ( foaf:name xsd:string | foaf:givenName xsd:integer OR xsd:string ) + ; foaf:familyName xsd:string }\n"]);
      });
      it("one node on both sides is enough, and the others are repaired in what it made", function () {
        const db = people(`:n1 foaf:name "Alice Walker" ; foaf:familyName "Walker" . :n2 foaf:givenName "Bob" ; foaf:familyName "Marley" .`);
        const result = repair(person, db, nodes("n1 n2"), opts);
        expect(said(result, db, "n1", "n2")).to.deep.equal([
          ["parenthesize foaf:name | foaf:givenName", "let foaf:givenName also be xsd:string"],
          "<S> { ( foaf:name xsd:string | foaf:givenName xsd:integer OR xsd:string ) ; foaf:familyName xsd:string }\n"]);
        expect(result.applied[0].evidence).to.include({failing: 1, of: 2});
      });
    });
    it("is none of its business when the alternatives are in parentheses", function () {
      const marked = P + "<S> { :name xsd:string ; ( :phone xsd:string | :email IRI ) }\n";
      const result = repair(marked, dbOf(`:a :name "A" ; :phone "1" ; :email <mailto:a@a.example> .`), nodes("a"), opts);
      expect(titles(result)).to.deep.equal(["let the group match more than once"]);
      expect(ok(result)).to.deep.equal([true]);
    });
  });

  describe("the trail of changes", function () {
    const reads = (result, p) => result.trail.where(p).map(e => result.trail.text.slice(e.start, e.end));
    const was = (result, p) => result.trail.where(p).map(e => e.was);
    const titled = (result, title) => result.applied.find(p => p.fixes[0].title === title);
    it("says where each change is in the result, whatever round made it, and what was there", function () {
      const loose = P + "<S> {\n  :name xsd:string ;\n  :phone xsd:string |\n  :phone IRI ;\n  :age xsd:integer\n}\n";
      const db = dbOf(`:a :name "A" ; :phone "1" ; :age 30 . :b :name "B" ; :phone <tel:2> ; :age "old" .`);
      const result = repair(loose, db, nodes("a b"), opts);
      expect(result.trail.text).to.equal(result.text);
      const [parens, age] = result.applied;
      expect([parens.round, age.round]).to.deep.equal([1, 2]);
      expect(reads(result, parens)).to.deep.equal(["( ", " )"]);
      expect(was(result, parens)).to.deep.equal(["", ""]);
      expect(reads(result, age)).to.deep.equal([" OR xsd:string"]);
      // a proposal's own range is in the text of its round; the trail's is in the result
      expect(result.text.slice(...age.range)).to.not.equal(":age xsd:integer OR xsd:string");
    });
    it("takes a change back, and `conformance` says what that did", function () {
      const db = dbOf(`:a :p 1 . :b :p "one" ; :q true .`);
      const result = repair(P + "<S> {\n  :p xsd:integer ;\n  :q xsd:boolean\n}\n", db, nodes("a b"), opts);
      expect(titles(result)).to.deep.equal(["let :p also be xsd:string", "make :q optional"]);
      expect(result.trail.revert(titled(result, "make :q optional"))).to.deep.equal([titled(result, "make :q optional")]);
      expect(result.trail.text).to.equal(P + "<S> {\n  :p xsd:integer OR xsd:string ;\n  :q xsd:boolean\n}\n");
      expect(conformance(result.trail.text, db, nodes("a b"), opts).map(s => s.conformant)).to.deep.equal([false, true]);
      expect(conformance(result.text, db, nodes("a b"), opts).map(s => s.conformant)).to.deep.equal([true, true]);
      expect(() => conformance("<S> {", db, nodes("a"), opts)).to.throw();
    });
    it("starts where the schema did: what was mended or started before the first round is in it", function () {
      const db = dbOf(`:a :p 1 ; :q 2 .`);
      const result = repair(P + "<S> {\n  :p xsd:integer\n  :q . ?\n}\n", db, nodes("a"), opts);
      expect(result.preliminary.map(f => f.rule)).to.deep.equal(["syntax"]);
      expect(reads(result, result.preliminary[0])).to.deep.equal([" ;"]);
      result.trail.revert(result.preliminary[0]);
      expect(result.trail.text).to.equal(P + "<S> {\n  :p xsd:integer\n  :q . ?\n}\n");

      const started = repair(P + "<S> { :p . }\n", dbOf(`:a :p 1 .`), nodes("a", "T"), opts);
      expect(started.preliminary.map(f => f.rule)).to.deep.equal(["repair/new-shape"]);
      expect(started.trail.text).to.equal(started.text);
      expect(started.trail.state(started.preliminary[0])).to.equal("live");
    });
    it("goes on from a trail it is handed: a host that linted first", function () {
      const before = P + "<S> {\n  :p [ xsd:integer ] ;\n  :q xsd:boolean\n}\n";
      const trail = new Lint.Trail(before);
      const fixed = Lint.fixWith(Lint.linter(), before, {url: B + "s", meaning: true, trail});
      expect(fixed.applied.map(f => f.rule)).to.deep.equal(["datatype-in-value-set"]);
      const result = repair(fixed.text, dbOf(`:a :p 1 .`), nodes("a"), Object.assign({trail}, opts));
      expect(result.trail).to.equal(trail);
      expect(reads(result, fixed.applied[0])).to.deep.equal(["xsd:integer"]);
      expect(was(result, fixed.applied[0])).to.deep.equal(["[ xsd:integer ]"]);
      expect(reads(result, result.applied[0])).to.deep.equal([" ?"]);
      // ...and one of another text is not gone on from
      expect(repair(fixed.text, dbOf(`:a :p 1 .`), nodes("a"), Object.assign({trail: new Lint.Trail("")}, opts)).trail.changes().length).to.equal(1);
    });
    it("keeps what was repaired in an inlined shape apart from the inlining, and takes it with it", function () {
      const tUrl = "http://b.example/coins";
      const tText = "PREFIX c: <http://b.example/ns#>\nPREFIX xsd: <" + XSD + ">\nBASE <http://b.example/>\n<Denomination> { c:value xsd:integer }\n";
      const schema = `PREFIX : <${B}>\nPREFIX c: <http://b.example/ns#>\nPREFIX xsd: <${XSD}>\nIMPORT <${tUrl}>\n<S> { :worth @<http://b.example/Denomination> ; :year xsd:integer }\n`;
      const db = dbOf(`PREFIX c: <http://b.example/ns#>\n:a :worth [ c:value "two" ] .`);
      const make = () => repair(schema, db, nodes("a"), Object.assign({imported: [{url: tUrl, text: tText, schema: Lint.parseShExC(tText, tUrl)}], inlineImports: true}, opts));
      let result = make();
      expect(titles(result)).to.deep.equal(["write <http://b.example/Denomination> in place", "make :year optional", "let c:value also be xsd:string"]);
      const [inline, year, value] = result.applied;
      expect(reads(result, inline)).to.deep.equal(["/* FIXME repair: inlined @<http://b.example/Denomination> */ { c:value xsd:integer OR xsd:string }"]);
      expect(was(result, inline)).to.deep.equal(["@<http://b.example/Denomination>"]);
      expect(reads(result, value)).to.deep.equal([" OR xsd:string"]);
      // the value alone
      expect(result.trail.goesWith(value)).to.deep.equal([value]);
      result.trail.revert(value);
      expect(reads(result, inline)).to.deep.equal(["/* FIXME repair: inlined @<http://b.example/Denomination> */ { c:value xsd:integer }"]);
      // the inlining, and the value with it
      result = make();
      expect(result.trail.revert(result.applied[0])).to.deep.equal([result.applied[0], result.applied[2]]);
      expect(result.trail.text).to.equal(schema.replace("xsd:integer }", "xsd:integer ? }"));
      expect(result.trail.state(result.applied[1])).to.equal("live");
    });
    it("has nothing for a change to an imported document", function () {
      const tUrl = B + "t";
      const tText = P + "<T> { :n xsd:integer }\n";
      const result = repair(P + `IMPORT <${tUrl}>\n<S> { :knows @<T> }\n`, dbOf(`:a :knows [ :n "x" ] .`), nodes("a"),
                            Object.assign({imported: [{url: tUrl, text: tText, schema: Lint.parseShExC(tText, tUrl)}], editImports: true}, opts));
      expect(result.applied.map(p => p.document)).to.deep.equal([tUrl]);
      expect(result.trail.state(result.applied[0])).to.equal("none");
      expect(result.trail.where(result.applied[0])).to.deep.equal([]);
    });
  });

  describe("commentOut", function () {
    const schema = P + "<S> {\n  :name xsd:string ;\n  :age xsd:integer ;\n  :tag [ :a :b ] + // :note \"x\" ;\n  :nick xsd:string ;\n  :made { :on xsd:date }\n}\n";
    const db = dbOf(`:x :name "X" ; :age "old" ; :tag :c ; :made [ :on "then" ] . :y :name "Y" ; :age 3 ; :tag :a , :b ; :nick "y" ; :made [ :on "2020-01-01"^^<${XSD}date> ] .`);
    it("puts what a node doesn't fit in a comment, with `.` in its place, where it would have been widened", function () {
      const result = repair(schema, db, nodes("x y"), Object.assign({commentOut: true}, opts));
      expect(result.text).to.equal(P + "<S> {\n  :name xsd:string ;\n"
        + "  :age . /* FIXME repair: was xsd:integer */ ;\n"
        + "  :tag . /* FIXME repair: was [ :a :b ] */ + // :note \"x\" ;\n"
        // a cardinality is changed as it would be anyway, and says what it was
        + "  :nick xsd:string ? /* FIXME repair: was exactly one */ ;\n"
        + "  :made { :on . /* FIXME repair: was xsd:date */ }\n}\n");
      expect(result.applied.map(p => [p.rule, p.fixes[0].title, p.message])).to.deep.equal([
        ["repair/comment-out", "comment out what :age has to be", "1 of 2 nodes has a :age that `xsd:integer` doesn't admit: \"old\""],
        ["repair/comment-out", "comment out what :tag has to be", "1 of 2 nodes has a :tag that `[ :a :b ]` doesn't admit: :c"],
        ["repair/comment-out", "comment out what :on has to be", "1 of 2 nodes has a :on that `xsd:date` doesn't admit: \"then\""],
        ["repair/cardinality", "make :nick optional", "1 of 2 nodes has no :nick"],
      ]);
      expect(ok(result)).to.deep.equal([true, true]);
      expect(conforms(result.text, db, "x") && conforms(result.text, db, "y")).to.equal(true);
      // every one of them is there to be searched for
      expect(result.text.split(FLAG).length - 1).to.equal(4);
    });
    it("says what a cardinality was, whatever it was", function () {
      const result = repair(P + "<S> { :p . {2,3} ; :q . ? }\n", dbOf(`:a :p 1 ; :q 1 , 2 . :b :p 1 , 2 , 3 , 4 .`), nodes("a b"), Object.assign({commentOut: true}, opts));
      expect(result.text).to.equal(P + "<S> { :p . + /* FIXME repair: was {2,3} */ ; :q . * /* FIXME repair: was ? */ }\n");
      expect(ok(result)).to.deep.equal([true, true]);
    });
    it("keeps a comment in what it comments out from ending the comment early", function () {
      const result = repair(P + "<S> { :p [ 1 /* one */ 2 ] }\n", dbOf(`:a :p 3 .`), nodes("a"), Object.assign({commentOut: true}, opts));
      expect(result.text).to.equal(P + "<S> { :p . /* FIXME repair: was [ 1 /* one * / 2 ] */ }\n");
      expect(ok(result)).to.deep.equal([true]);
    });
    it("comments out the reference to an imported shape a node fails in, when that is all a constraint's value is", function () {
      const t = P + "<T> { :name xsd:string }";
      const imported = [{url: B + "t", text: t, schema: Lint.parseShExC(t, B + "t")}];
      const data = dbOf(`:a :knows :b ; :likes :b . :b :name 7 .`);
      const result = repair(`IMPORT <${B}t>\n` + P + "<S> { :knows @<T> ; :likes IRI AND @<T> }\n", data, nodes("a"), Object.assign({imported, commentOut: true}, opts));
      expect(result.text).to.equal(`IMPORT <${B}t>\n` + P + "<S> { :knows . /* FIXME repair: was @<T> */ ; :likes IRI AND @<T> }\n");
      expect(result.applied.map(p => [p.rule, p.fixes[0].title, p.message])).to.deep.equal([
        ["repair/comment-out", "comment out the reference to :T", "the node fails in :T, which the schema imports"]]);
      // where the reference is part of something more, it is the author's to take apart
      expect(ok(result)).to.deep.equal([false]);
    });
  });

  describe("a value that may be one shape or another", function () {
    // (what the linter's same-predicate-alternative writes of `( :p { … } | :p { … } )`)
    const schema = P + "<S> { :made { :on xsd:date ; :by IRI } OR { :about xsd:gYear } }\n";
    it("is repaired in the alternative the value is nearest to", function () {
      const db = dbOf(`:a :made [ :on "2020-01-01"^^<${XSD}date> ] . :b :made [ :about "soon" ] .`);
      const result = repair(schema, db, nodes("a b"), opts);
      expect(result.applied.map(p => [p.fixes[0].title, p.message]).sort()).to.deep.equal([
        ["let :about also be xsd:string", "the node has a :about that `xsd:gYear` doesn't admit: \"soon\""],
        ["make :by optional", "the node has no :by"],
      ]);
      expect(result.text).to.equal(P + "<S> { :made { :on xsd:date ; :by IRI ? } OR { :about xsd:gYear OR xsd:string } }\n");
      expect(ok(result)).to.deep.equal([true, true]);
    });
    it("is left alone by a value that fits one of them", function () {
      const db = dbOf(`:a :made [ :about "2020"^^<${XSD}gYear> ] .`);
      expect(repair(schema, db, nodes("a"), opts).applied).to.deep.equal([]);
    });
  });

  describe("what it won't do", function () {
    const data = `:a :p 1 . :b :p "x" .`;
    it("drops a proposal the linter finds worse, and keeps the rest", function () {
      const house = {name: "house", rules: [{id: "house/no-or", description: "", severity: "error",
                                             check: ctx => ctx.tokens.filter(t => t.text === "OR").map(t => ({message: "OR", range: [t.start, t.end]}))}]};
      const result = repair(P + "<S> { :p xsd:integer ; :q . }\n", dbOf(data), nodes("a b"), Object.assign({linter: Lint.linter(house)}, opts));
      expect(result.text).to.equal(P + "<S> { :p xsd:integer ; :q . ? }\n");
      expect(result.rejected.map(r => [r.proposal.fixes[0].title, r.reason])).to.deep.equal([["let :p also be xsd:string", "the linter finds the result worse"]]);
      expect(ok(result)).to.deep.equal([true, false]);
    });
    it("mends syntax first, by the linter's fix", function () {
      const result = repair(P + "<S> {\n  :p xsd:integer\n  :q . ?\n}\n", dbOf(data), nodes("a"), opts);
      expect(result.preliminary.map(f => f.rule)).to.deep.equal(["syntax"]);
      expect(ok(result)).to.deep.equal([true]);
    });
    it("gives up on text nothing can make parse", function () {
      expect(() => repair("<S> { ((( }", dbOf(data), nodes("a"), opts)).to.throw(RepairError, /doesn't parse/);
    });
    it("wants to know which shape, when there are shapes and no start", function () {
      expect(() => repair(P + "<S> { :p . }", dbOf(data), [{node: B + "a"}], opts)).to.throw(RepairError, /no start/);
    });
    it("wants nodes", function () {
      expect(() => repair("", dbOf(data), [], opts)).to.throw(RepairError, /no reference nodes/);
    });
    // A node the data says nothing of would "conform" once the whole shape
    // was optional.  It is a node the data doesn't have, not evidence.
    it("takes nothing from a node with no triples: it is reported, not repaired around", function () {
      const alternatives = P + "<S> { :p xsd:integer ; :q . | :r . }\n";
      const result = repair(alternatives, dbOf(data), nodes("a nobody"), opts);
      expect(titles(result).join("; ")).to.not.match(/group optional/);
      expect(result.text).to.not.match(/\) \?/);
      expect(result.before.map(s => s.node)).to.deep.equal([B + "a", B + "nobody"]);
      expect(result.after.find(s => s.node === B + "nobody")).to.deep.equal(
        {node: B + "nobody", shape: B + "S", conformant: false, why: "no triples in the data"});
      // what the node that is there needed is still done
      expect(result.after.find(s => s.node === B + "a").conformant).to.equal(true);
    });
    it("wants a node the data knows", function () {
      expect(() => repair(P + "<S> { :p . | :r . }\n", dbOf(data), nodes("nobody"), opts))
        .to.throw(RepairError, /the reference node http:\/\/a\.example\/nobody has no triples in the data/);
      expect(() => repair("", dbOf(data), nodes("nobody noone"), opts))
        .to.throw(RepairError, /none of the 2 reference nodes has any triples in the data/);
    });
    it("reports a failure it can't explain rather than guess", function () {
      const result = repair(P + "<S> { :p NOT xsd:integer }\n", dbOf(data), nodes("a"), opts);
      expect(result.applied).to.deep.equal([]);
      expect(result.unexplained.map(f => f.message)).to.deep.equal(["the node fails at :p: the validator rejects this value and the walk can't say why"]);
    });
  });

  describe("shex-repair", function () {
    const files = {
      "s.shex": P + "<S> { :p xsd:integer ; :q . }\n",
      "d.ttl": `PREFIX : <${B}>\n:a :p 1 . :b :p "x" ; :q 2 .`,
      "nodes.txt": `# the two\n${B}a\n${B}b\n`,
    };
    const run = async argv => {
      const out = [], err = [], written = {};
      const code = await main(argv, {
        out: t => out.push(t), err: t => err.push(t),
        read: async ref => { if (ref in files) return files[ref]; throw new Error("no such file"); },
        write: (path, t) => { written[path] = t; },
        load: name => require(name),
        store: docs => RdfJsDb(new N3.Store(docs.flatMap(d => new N3.Parser({baseIRI: d.url}).parse(d.text)))),
      });
      return {code, out: out.join("\n"), err: err.join("\n"), written};
    };
    it("prints the repaired schema, and the account of it apart", async function () {
      const r = await run(["-x", "s.shex", "-d", "d.ttl", "--nodes", "nodes.txt", "-s", "S"]);
      expect(r.code).to.equal(0);
      expect(r.out).to.equal(P + "<S> { :p xsd:integer OR xsd:string ; :q . ? }");
      expect(r.err).to.match(/let :p also be xsd:string\n +1 of 2 nodes has a :p that `xsd:integer` doesn't admit: "x"/);
      expect(r.err).to.match(/0 of 2 reference nodes conformed; 2 do now \(2 changes in 1 round\)$/);
    });
    it("writes to a file, or over the schema", async function () {
      const r = await run(["-x", "s.shex", "-d", "d.ttl", "-n", B + "a", "-s", "S", "-o", "="]);
      expect(r.written).to.deep.equal({"s.shex": P + "<S> { :p xsd:integer ; :q . ? }\n"});
      expect(r.out).to.match(/make :q optional/);
    });
    it("exits 1 while a node still fails", async function () {
      const r = await run(["-x", "s.shex", "-d", "d.ttl", "--nodes", "nodes.txt", "-s", "S", "--tolerance", "0.5"]);
      expect(r.code).to.equal(1);
      expect(r.err).to.match(/left alone: too few nodes call for it/);
      expect(r.err).to.match(/still fails: http:\/\/a.example\/b/);
    });
    it("says so of a node with no triples, and exits 1 or 2", async function () {
      let r = await run(["-x", "s.shex", "-d", "d.ttl", "-n", B + "a", "-n", B + "nobody", "-s", "S"]);
      expect(r.code, "one of the two is not in the data").to.equal(1);
      expect(r.err).to.match(/still fails: http:\/\/a.example\/nobody \(no triples in the data\)/);
      expect(r.out, "repaired for the node that is").to.include("<S> { :p xsd:integer ; :q . ? }");
      r = await run(["-x", "s.shex", "-d", "d.ttl", "-n", B + "nobody", "-s", "S"]);
      expect(r.code, "nothing to go on").to.equal(2);
      expect(r.err).to.match(/has no triples in the data/);
    });
    it("writes a schema from nothing, laid out", async function () {
      const r = await run(["-d", "d.ttl", "--nodes", "nodes.txt", "-s", "T", "--format"]);
      expect(r.code).to.equal(0);
      expect(r.out).to.match(/<T> \{\n {2}<http:\/\/a.example\/p> xsd:integer OR xsd:string ;\n {2}<http:\/\/a.example\/q> xsd:integer \? ;\n\}$/);
    });
    it("--tighten narrows to what the nodes bear out", async function () {
      files["wide.shex"] = P + "<S> { :p . * ; :q . ? }\n";
      const args = ["-x", "wide.shex", "-d", "d.ttl", "--nodes", "nodes.txt", "-s", "S"];
      expect((await run(args)).out).to.equal(P + "<S> { :p . * ; :q . ? }");
      // two nodes are fewer than it wants to go on
      expect((await run(args.concat(["--tighten"]))).out).to.equal(P + "<S> { :p . * ; :q . ? }");
      const r = await run(args.concat(["--tighten-min", "2"]));
      // :q has one value between the two nodes: too little to say what :q is
      expect(r.out).to.equal(P + "<S> { :p xsd:integer OR xsd:string ; :q . ? }");
      expect(r.err).to.match(/require exactly one :p\n +both nodes have :p, and none has more than one/);
    });
    it("--edit-imports writes the imports it changed into a directory, or over the files", async function () {
      files["main.shex"] = "IMPORT <t.shex>\n" + P + "<S> { :knows @<t.shex#T> }\n";
      files[new URL("t.shex", require("url").pathToFileURL(require("path").resolve("main.shex"))).href] = P + "<#T> { :name xsd:string }\n";
      files["k.ttl"] = `PREFIX : <${B}>\n:a :knows :b . :b :name "B" , "Bee" .`;
      const args = ["-x", "main.shex", "-d", "k.ttl", "-n", B + "a", "-s", "S"];
      const plain = await run(args);
      expect(plain.code).to.equal(1);
      expect(plain.err).to.match(/not repaired\n +the node has too many :name for an imported shape/);
      const into = await run(args.concat(["--edit-imports", "out"]));
      expect(into.code).to.equal(0);
      expect(into.written).to.deep.equal({[require("path").join("out", "t.shex")]: P + "<#T> { :name xsd:string + }\n"});
      expect(into.err).to.match(/allow more than one :name {2}\(in <file:.*t\.shex>\)/).and.to.match(/as changed is in out.t\.shex/);
      const over = await run(args.concat(["--edit-imports", "="]));
      expect(Object.keys(over.written)).to.deep.equal([require("path").resolve("t.shex")]);
    });
    it("--inline-imports writes the imported shape into the schema, and --comment-out flags what it loosens", async function () {
      files["main.shex"] = "IMPORT <t.shex>\n" + P + "<S> { :knows @<t.shex#T> }\n";
      files[new URL("t.shex", require("url").pathToFileURL(require("path").resolve("main.shex"))).href] = P + "<#T> { :name xsd:string }\n";
      files["k.ttl"] = `PREFIX : <${B}>\n:a :knows :b . :b :name "B" , "Bee" .`;
      const args = ["-x", "main.shex", "-d", "k.ttl", "-n", B + "a", "-s", "S"];
      const inlined = await run(args.concat(["--inline-imports"]));
      expect(inlined.code).to.equal(0);
      expect(inlined.out).to.equal("IMPORT <t.shex>\n" + P + "<S> { :knows /* FIXME repair: inlined @<t.shex#T> */ { :name xsd:string + } }");
      expect(inlined.written).to.deep.equal({});
      expect(inlined.err).to.match(/write <file:.*t\.shex#T> in place\n +the node fails in <file:.*t\.shex#T>, which the schema imports/);
      const both = await run(args.concat(["--inline-imports", "--comment-out"]));
      expect(both.out).to.equal("IMPORT <t.shex>\n" + P + "<S> { :knows /* FIXME repair: inlined @<t.shex#T> */ { :name xsd:string + /* FIXME repair: was exactly one */ } }");
      const out = await run(args.concat(["--comment-out"]));
      expect(out.out).to.equal("IMPORT <t.shex>\n" + P + "<S> { :knows . /* FIXME repair: was @<t.shex#T> */ }");
    });
    it("--json is the whole result", async function () {
      const r = await run(["-x", "s.shex", "-d", "d.ttl", "-n", B + "a", "-s", "S", "--json"]);
      const json = JSON.parse(r.out);
      expect(json.applied.map(p => p.rule)).to.deep.equal(["repair/cardinality"]);
      expect(json.after.map(s => [s.node, s.conformant])).to.deep.equal([[B + "a", true]]);
      // each change with where it is in the text that was written
      expect(json.applied.map(p => p.where.map(e => json.text.slice(e.start, e.end)))).to.deep.equal([[" ?"]]);
      expect("trail" in json).to.equal(false);
    });
    it("exits 2 for a command it can't run", async function () {
      expect((await run(["-x", "s.shex", "-d", "d.ttl"])).err).to.match(/no reference nodes/);
      expect((await run(["-x", "s.shex", "-n", B + "a"])).err).to.match(/no data/);
      expect((await run(["-x", "nowhere.shex", "-d", "d.ttl", "-n", B + "a"])).code).to.equal(2);
      expect((await run(["--bogus"])).code).to.equal(2);
      expect((await run(["-x", "s.shex", "-d", "d.ttl", "-n", B + "a", "--plugin", "n3"])).err).to.match(/exports neither lintRules nor repairIdioms/);
    });
  });
});
