"use strict";
// The examples of "ShEx for RDF datasets (named graphs)"
// (https://hackmd.io/ldmzmnw2TYCgGH6i9-hR2w), which doc/graphs-tterms.md
// implements: every schema, its TriG, and every row of every results table,
// extracted by tools/extract-hackmd-examples.js into
// graphs-tterms/hackmd-examples.json.  A row is a focus node, a shape, the
// graph the validation starts in (the default graph unless the table has a
// "Graph" column) and whether the node conforms.

const {expect} = require("chai");
const {ShExValidator} = require("..");
const {ctor: RdfJsDb} = require("@shexjs/neighborhood-rdfjs");
const ShExParser = require("@shexjs/parser");
const ShapeMap = require("shape-map");
const {Store, Parser: N3Parser} = require("n3");
const Fixture = require("./graphs-tterms/hackmd-examples.json");

const base = "http://a.example/";
const prefixes = Fixture.prefixes;
const header = Object.entries(prefixes).map(([p, ns]) => `PREFIX ${p}: <${ns}>\n`).join("");
const parseSchema = text => ShExParser.construct(base, prefixes).parse(text);
const dataset = trig => new Store(new N3Parser({baseIRI: base, format: "application/trig"}).parse(header + trig));

/** `:good1`, `<https://ana.example/card#good1>`, `<Person>` */
const iri = text => text.startsWith("<") ? new URL(text.slice(1, -1), base).href
      : prefixes[text.substring(0, text.indexOf(":"))] + text.substring(text.indexOf(":") + 1);
/** a table's graph cell -- `:operator1`, `DEFAULT`, `( ALL MINUS :g1 )` --
 * read by the ShExC parser, where graph expressions are written */
const graphExpr = text => parseSchema(`<x> GRAPH ${text} .`).shapes[0].shapeExpr.graph;

describe("graphs-tterms: the dataset draft's examples", function () {
  Fixture.examples.forEach((example, i) => {
    describe(`${i}. ${example.section}`, function () {
      let validator;
      before(function () {
        validator = new ShExValidator(parseSchema(example.schema), RdfJsDb(dataset(example.data)));
      });
      example.rows.forEach(row => {
        const where = row.graph === undefined ? "" : ` in ${row.graph}`;
        it(`${row.node}@${row.shape}${where} should ${row.result}` + (row.reason ? ` -- ${row.reason}` : ""), function () {
          const pair = Object.assign({node: iri(row.node), shape: iri(row.shape)},
                                     row.graph === undefined ? {} : {graph: graphExpr(row.graph)});
          const result = validator.validateShapeMap([pair])[0];
          expect(result.status, JSON.stringify(result.appinfo, null, 2))
            .to.equal(row.result === "pass" ? "conformant" : "nonconformant");
          if (row.graph !== undefined)
            expect(result.graph).to.deep.equal(pair.graph);
        });
      });

      // The draft names the shape map that asks for the table's rows: parsed
      // and expanded here, it has to give exactly those rows -- one result
      // per graph a `[ … ]` selects, a triple pattern asked of each graph.
      if (example.shapeMap !== undefined)
        it(`shape map ${example.shapeMap} should give the table's rows`, function () {
          const meta = {base, prefixes};
          const asked = ShapeMap.Parser.construct(base, meta, meta).parse(example.shapeMap);
          const got = validator.validateShapeMap(asked)
                .map(r => ({node: r.node, graph: r.graph, status: r.status}));
          const expected = example.rows.map(row => ({
            node: iri(row.node), graph: graphExpr(row.graph),
            status: row.result === "pass" ? "conformant" : "nonconformant"}));
          expect(got).to.have.deep.members(expected);
        });
    });
  });
});

describe("graphs-tterms: the dataset draft's ShExC/ShExJ pairs", function () {
  // The draft writes TRIPLE as an empty TripleTermConstraint; the
  // triple-terms branch this builds on makes it a node kind
  // (doc/triple-terms.md), which doc/graphs-tterms.md calls out.
  const asHere = shexj => JSON.parse(JSON.stringify(shexj).replace(
    /\{"type":"TripleTermConstraint"\}/g, '{"type":"NodeConstraint","nodeKind":"tripleterm"}'));
  Fixture.shexj.forEach(pair => {
    it(`should parse ${pair.shexc}`, function () {
      const parsed = pair.shexj.type === "TripleConstraint"
            ? parseSchema(`<S> { ${pair.shexc} }`).shapes[0].shapeExpr.expression
            : parseSchema(`<S> ${pair.shexc}`).shapes[0].shapeExpr;
      expect(JSON.parse(JSON.stringify(parsed))).to.deep.equal(asHere(pair.shexj));
    });
  });
});
