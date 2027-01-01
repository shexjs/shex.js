/** Matched shape/predicate in the binding tree: when a repeated constraint matches one of
 * several shapes (ShapeOr or an EXTENDS candidate), each iteration carries the shape it
 * matched as "@shape"; when a repeated OneOf group picks a branch, it carries that branch's
 * predicate as "@predicate".  ThreadedMaterializer uses them to choose between output
 * alternatives that name the same shape or predicate (local names), even when the
 * alternatives read the same variable names.
 *
 * The examples are the two-way BP mapping: BPfhir-match-schema.shex binds bp:val/bp:units
 * in separate systolicObservation/diastolicObservation shapes, and BPdam-match-schema.shex
 * aliases both names to one reading shape under :systolic and :diastolic.
 */
"use strict";

const expect = require("chai").expect;
const Fs = require("fs");
const Path = require("path");
const RdfJs = require("n3");
const ShExParser = require("@shexjs/parser");
const ShExTerm = require("@shexjs/term");
const ShExUtil = require("@shexjs/util");
const {ShExValidator, resultMapToShapeExprTest} = require("@shexjs/validator");
const {ctor: RdfJsDb} = require("@shexjs/neighborhood-rdfjs");
const Mapper = require("..")({rdfjs: RdfJs, Validator: ShExValidator});
const {ThreadedMaterializer} = require("../lib/ThreadedMaterializer");
const {bindingTree, SHAPE_KEY, PREDICATE_KEY} = require("../lib/bindingTree");
const {analyse} = require("../lib/analysis");
const {graphEquals, graphToString} = require("./graphEquals.js");

const examplesDir = Path.join(__dirname, "../examples");
const BASE = "http://a.example/schema/";
const V = "http://v.example/";
const MAP = "http://shex.io/extensions/Map/#BPDAM-";
const P = `PREFIX : <http://a.example/>\nPREFIX v: <${V}>\nPREFIX Map: <http://shex.io/extensions/Map/#>\n`;

const readExample = name => Fs.readFileSync(Path.join(examplesDir, name), "utf8");
const parseSchema = text => ShExParser.construct(BASE, {}, {index: true}).parse(text);
function parseTurtle (text) {
  const store = new RdfJs.Store();
  store.addQuads(new RdfJs.Parser({baseIRI: "http://a.example/turtle/", format: "text/turtle"}).parse(text));
  return store;
}
function validate (schema, data, node) {
  const validator = new ShExValidator(schema, RdfJsDb(data), {noCache: true});
  Mapper.register(validator, {ShExTerm, ShExUtil});
  const res = resultMapToShapeExprTest(validator.validateShapeMap([{node, shape: ShExValidator.Start}]));
  expect(res.errors || [], "validation").to.deep.equal([]);
  return bindingTree(res);
}
function materialize (schema, bindings, root, options = {}) {
  const m = new ThreadedMaterializer(schema, options);
  const store = new RdfJs.Store();
  store.addQuads(m.materialize(bindings, root));
  return {m, store};
}
function expectedGraph (name) {
  return parseTurtle(readExample(name));
}
const objectValues = (store, predicate) =>
  [...store.match(null, RdfJs.DataFactory.namedNode(predicate), null)]
    .map(q => q.object.value);

describe("matched shape in binding trees and output alternatives", function () {
  const fhir = parseSchema(readExample("BPfhir-match-schema.shex"));
  const dam = parseSchema(readExample("BPdam-match-schema.shex"));
  const fhirData = parseTurtle(readExample("BPfhir-instance.ttl"));
  const damData = parseTurtle(readExample("BPdam-instance.ttl"));
  const DAM = "http://dam.example/med#";

  it("records the matched observation shape and binds only bp:val and bp:units", function () {
    const tree = validate(fhir, fhirData, "tag:BPfhir123");
    expect(tree[0]).to.have.keys([MAP + "given", MAP + "family"]);
    expect(tree[1]).to.have.length(2);
    expect(tree[1].map(it => it[SHAPE_KEY])).to.deep.equal([BASE + "systolicObservation", BASE + "diastolicObservation"]);
    for (const it of tree[1]) {
      expect(it).to.have.property("@node");
      expect(Object.keys(it).filter(k => !k.startsWith("@")).sort()).to.deep.equal([MAP + "units", MAP + "val"]);
    }
  });

  it("uses the matched observation shape name to pick :systolic vs :diastolic", function () {
    const tree = validate(fhir, fhirData, "tag:BPfhir123");
    const {m, store} = materialize(dam, tree, "tag:b0");
    expect(graphEquals(store, expectedGraph("BP-simple-out.ttl"))).to.equal(
      true, "got:\n" + graphToString(store));
    expect(m.accepts.length).to.equal(1);
    expect(objectValues(store, DAM + "systolic").length).to.equal(1);
    expect(objectValues(store, DAM + "diastolic").length).to.equal(1);
  });

  it("chooses output branches by matched shape even when the data is in the other order", function () {
    const schema = parseSchema(P + `start = @<S>
<S> { :item @<sys> OR @<dia> + }
<sys> { :kind [:sys] ; :val . %Map:{ v:val %} }
<dia> { :kind [:dia] ; :val . %Map:{ v:val %} }`);
    const tree = validate(schema, parseTurtle(P + `:s :item [ :kind :dia ; :val "d" ], [ :kind :sys ; :val "s" ] .`), "http://a.example/s");
    expect(tree[1].map(it => it[SHAPE_KEY])).to.deep.equal([BASE + "dia", BASE + "sys"]);
    const out = parseSchema(P + `start = @<Out>
<Out> { ( :sys . %Map:{ v:val %} | :dia . %Map:{ v:val %} ) + }`);
    const {store} = materialize(out, tree, "http://a.example/o");
    expect(objectValues(store, "http://a.example/sys")).to.deep.equal(["s"]);
    expect(objectValues(store, "http://a.example/dia")).to.deep.equal(["d"]);
  });

  it("records the matched predicate and named shape for a repeated OneOf group", function () {
    const tree = validate(dam, damData, "tag:b0");
    expect(tree[0]).to.have.keys([MAP + "family", MAP + "given"]);
    expect(tree[1]).to.have.length(2);
    expect(tree[1].map(it => it[PREDICATE_KEY])).to.deep.equal([DAM + "systolic", DAM + "diastolic"]);
    expect(tree[1].map(it => it[SHAPE_KEY])).to.deep.equal([BASE + "systolicObservation", BASE + "diastolicObservation"]);
    for (const it of tree[1])
      expect(Object.keys(it).filter(k => !k.startsWith("@")).sort()).to.deep.equal([MAP + "units", MAP + "val"]);
  });

  it("chooses the output observation shape by matched predicate on the way back", function () {
    const tree = validate(dam, damData, "tag:b0");
    const {m, store} = materialize(fhir, tree, "tag:BPfhir123");
    expect(graphEquals(store, expectedGraph("BP-back-simple-out.ttl"))).to.equal(
      true, "got:\n" + graphToString(store));
    expect(m.accepts.length).to.equal(1);
  });

  it("passes the static checks in the forward direction", function () {
    const report = analyse(fhir, dam, {
      staticVars: ["http://abc.example/someConstant"],
      inputStart: BASE + "BPfhir",
      outputStart: BASE + "BPunitsDAM"
    });
    expect(report.errors).to.deep.equal([]);
  });
});
