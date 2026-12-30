/** %Map codes that call another extension (src/calls.ts; doc/iteration-scopes.md §2.10) */
"use strict";

const {expect} = require("chai");
const N3 = require("n3");
const ShExTerm = require("@shexjs/term");
const ShExParser = require("@shexjs/parser");
const {ShExValidator, resultMapToShapeExprTest} = require("@shexjs/validator");
const {ctor: RdfJsDb} = require("@shexjs/neighborhood-rdfjs");
const Mapper = require("..")({rdfjs: N3, Validator: ShExValidator});
const Reduce = require("@shexjs/extension-reduce");
const evaluate = require("@shexjs/extension-reduce-js");
const Wasi = require("@shexjs/extension-wasi");

const PREFIXES = `
PREFIX : <http://a.example/>
PREFIX v: <http://a.example/vars#>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
PREFIX Map: <http://shex.io/extensions/Map/#>
PREFIX Reduce: <http://shex.io/extensions/Reduce/>
PREFIX WASI: <http://shex.io/extensions/WASI/>
`;
const schema = (text, startAct = "") => // a start action goes before `start`
  ShExParser.construct("http://a.example/schema", {}, {index: true}).parse(PREFIXES + startAct + "\nstart = @<S>\n" + text);
const callers = () => [Reduce.caller({evaluate}), Wasi.caller()];

function bind (input, data, opts = {callers: callers()}) {
  const store = new N3.Store(new N3.Parser().parse(PREFIXES + data));
  const validator = new ShExValidator(schema(input), RdfJsDb(store), {noCache: true});
  Mapper.register(validator, Object.assign({ShExTerm}, opts));
  return resultMapToShapeExprTest(validator.validateShapeMap([{node: "http://a.example/s", shape: ShExValidator.Start}]));
}
function materialize (output, tree, opts = {callers: callers()}, startAct) {
  const m = new Mapper.ThreadedMaterializer(schema(output, startAct), opts);
  const quads = m.materialize(tree, "http://a.example/o");
  return {m, objects: quads.map(q => q.object.value), quads};
}
const V = "http://a.example/vars#";
const tree = {[V + "w"]: {value: "81"}, [V + "h"]: {value: "1.8"}, [V + "n"]: {value: "Ann"}};
const XSD = "http://www.w3.org/2001/XMLSchema#";

describe("%Map codes that call another extension", function () {
  before(() => Wasi.ready());

  describe("computing an output value", function () {
    it("hands over the variables it names as $1, $2 and by name", function () {
      const {quads} = materialize("<S> { :bmi xsd:decimal %Map:{ Reduce:(v:w, v:h) { num($1) / (num($v:h) * num($2)) } %} }", tree);
      expect(quads).to.have.length(1);
      expect(Number(quads[0].object.value)).to.be.closeTo(25, 1e-9);
      expect(quads[0].object.datatype.value).to.equal(XSD + "decimal");
    });
    it("takes the extension as a full IRI", function () {
      expect(materialize("<S> { :p . %Map:{ <http://shex.io/extensions/Reduce/>(v:w) { num($1) + 1 } %} }", tree).objects)
        .to.deep.equal(["82"]);
    });
    it("reads an answer as the kind of term the constraint wants", function () {
      const {quads} = materialize('<S> { :p IRI %Map:{ Reduce:(v:n) { "http://a.example/" + str($1) } %} }', tree);
      expect(quads[0].object.termType).to.equal("NamedNode");
    });
    it("runs a schema's start actions first", function () {
      expect(materialize("<S> { :p xsd:integer %Map:{ Reduce:(v:w) { state.k * num($1) } %} }", tree,
                         {callers: callers()}, "%Reduce:{ state.k = 2 %}").objects)
        .to.deep.equal(["162"]);
    });
    it("records the call and what it read as provenance", function () {
      const {m} = materialize("<S> { :p . %Map:{ Reduce:(v:w) { 1 } %} }", tree);
      expect(m.provenance[0].src).to.include({calls: Reduce.url});
      expect(m.provenance[0].src.variables).to.deep.equal([V + "w"]);
    });
    it("runs WebAssembly, arguments as argv, standard output as the value", function () {
      const out = materialize("<S> { :p . %Map:{ WASI:(v:n, v:w) { (func $main (call $put_arg (i32.const 50)) (call $put_arg (i32.const 49))) } %} }", tree);
      expect(out.objects).to.deep.equal(["81Ann"]);
    });
  });

  describe("failing", function () {
    const optional = code => `<S> { :n . %Map:{ v:n %} ; :p xsd:decimal ? %Map:{ ${code} %} }`;
    it("leaves an optional constraint out when an argument is unbound, without running the code", function () {
      expect(materialize(optional("Reduce:(v:none) { boom() }"), tree).objects).to.deep.equal(["Ann"]);
    });
    it("... or when the code refuses", function () {
      const {objects, m} = materialize(optional('Reduce:(v:w) { reject("too heavy") }'), tree);
      expect(objects).to.deep.equal(["Ann"]);
      expect(m._failures.map(f => f.error)).to.include("too heavy");
      expect(materialize(optional("WASI:(v:w) { (func $main (call $fail)) }"), tree).objects).to.deep.equal(["Ann"]);
    });
    it("... or answers with something the value expression refuses, or not a number", function () {
      expect(materialize(optional('Reduce:(v:w) { "heavy" }'), tree).objects).to.deep.equal(["Ann"]);
      expect(materialize(optional("Reduce:(v:n) { num($1) }"), tree).objects).to.deep.equal(["Ann"]);
    });
    it("falls through a OneOf", function () {
      expect(materialize('<S> { ( :p . %Map:{ Reduce:(v:w) { reject("no") } %} | :q . %Map:{ v:n %} ) }', tree).quads
             .map(q => q.predicate.value)).to.deep.equal(["http://a.example/q"]);
    });
    it("throws when the host passed no caller for the extension", function () {
      expect(() => materialize("<S> { :p . ? %Map:{ Reduce:(v:w) { 1 } %} }", tree, {}))
        .to.throw(/calls <http:\/\/shex\.io\/extensions\/Reduce\/>, and no caller/);
    });
    it("throws what a broken code throws", function () {
      expect(() => materialize("<S> { :p . ? %Map:{ Reduce:(v:w) { nope.nope } %} }", tree)).to.throw(/nope/);
    });
  });

  describe("binding an input value", function () {
    const LENS = `<S> { :cm xsd:decimal
      %Map:{ Reduce:(@value) { num($1) / 100 } -> v:m %}
      %Map:{ Reduce:(v:m) { num($1) * 100 } %} }`;
    it("binds what the call answers, and nothing for a code that computes", function () {
      expect(Mapper.bindingTree(bind(LENS, ":s :cm 180.0 ."))).to.deep.equal({[V + "m"]: {value: "1.8"}});
    });
    it("with a code for each direction, one schema is a lens", function () {
      const there = Mapper.bindingTree(bind(LENS, ":s :cm 180.0 ."));
      expect(materialize(LENS, there).objects).to.deep.equal(["180"]);
    });
    it("a refusal fails the match, so an OR goes on", function () {
      const res = bind(`<S> { :cm @<Tall> OR @<Any> }
        <Tall> xsd:decimal <Any> xsd:decimal`, ":s :cm 180.0 .");
      expect(res).to.not.have.property("errors");
      expect(bind('<S> { :cm . %Map:{ Reduce:(@value) { reject("no") } -> v:m %} }', ":s :cm 180.0 ."))
        .to.have.property("errors");
      expect(Mapper.bindingTree(bind(`<S> { :cm . %Map:{ Reduce:(@value) { reject("no") } -> v:m %} | :cm . %Map:{ v:raw %} }`,
                                     ":s :cm 180.0 ."))).to.have.property(V + "raw");
    });
    it("emits nothing: a code that only binds cannot be materialized", function () {
      expect(() => materialize("<S> { :cm . %Map:{ Reduce:(@value) { 1 } -> v:m %} }", tree)).to.throw(/only binds/);
    });
    it("takes @value and nothing else, and only when it binds", function () {
      const {parseCall} = Mapper.calls;
      const p = {Reduce: Reduce.url, v: V};
      expect(() => parseCall("Reduce:(v:w) { 1 } -> v:m", p)).to.throw(/reads only @value/);
      expect(() => parseCall("Reduce:(@value) { 1 }", p)).to.throw(/add "-> variable"/);
    });
  });

  describe("the static checks", function () {
    const analyse = (i, o) => Mapper.analyse(schema(i), schema(o));
    it("see the variables a call reads and binds, without reading its code", function () {
      expect(analyse("<S> { :w . %Map:{ Reduce:(@value) { 1 } -> v:w %} }", "<S> { :p . %Map:{ Reduce:(v:w) { $1 } %} }").toString())
        .to.match(/^ok/);
      expect(analyse("<S> { :w . %Map:{ v:w %} }", "<S> { :p . %Map:{ Reduce:(v:w, v:h) { 1 } %} }").errors.join())
        .to.include("v:h, which the input schema never binds");
    });
    it("hold a call to its iteration scope", function () {
      const input = "<S> { :r { :w . %Map:{ v:w %} } * }";
      expect(analyse(input, "<S> { :p . %Map:{ Reduce:(v:w) { 1 } %} }").errors.join()).to.include("which one?");
      expect(analyse(input, "<S> { :p . * %Map:{ Reduce:(v:w) { 1 } %} }").ok).to.equal(true);
    });
  });

  it("computes once per iteration of the list its arguments are bound at", function () {
    const t = [{[V + "k"]: {value: "10"}}, [{[V + "w"]: {value: "1"}}, {[V + "w"]: {value: "2"}}]];
    expect(materialize("<S> { :p xsd:integer * %Map:{ Reduce:(v:w, v:k) { num($1) * num($2) } %} }", t).objects)
      .to.deep.equal(["10", "20"]);
  });
});
