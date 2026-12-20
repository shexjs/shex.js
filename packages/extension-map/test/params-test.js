/** Call-site parameters (src/params.ts): `%Map:{ bp:compRole = "sys" %}` on a constraint,
 * read by templated variable names such as `bp:{bp:compRole}Val` inside the shape it
 * references.  The code parser, what dispatch stores, the failing cases and the
 * analyser's reports are checked here; the end-to-end cases are manifest entries:
 * examples/manifest.yaml ("BP params", "BP params back") and staged/manifest.yaml
 * (nesting, own codes, id() keys, a repetition, node identity, a fold of two assigning
 * conjuncts), run by staged-manifest-test.js.
 */
"use strict";

const expect = require("chai").expect;
const Fs = require("fs");
const Path = require("path");
const RdfJs = require("n3");
const ShExTerm = require("@shexjs/term");
const ShExUtil = require("@shexjs/util");
const {ShExValidator, resultMapToShapeExprTest} = require("@shexjs/validator");
const {ctor: RdfJsDb} = require("@shexjs/neighborhood-rdfjs");
const Mapper = require("..")({rdfjs: RdfJs, Validator: ShExValidator});
const {ThreadedMaterializer, MaterializationError} = require("../lib/ThreadedMaterializer");
const {bindingTree} = require("../lib/bindingTree");
const {analyse} = require("../lib/analysis");
const {classify, NameTemplate, parseTerm, assignmentsOf, PARAMS_KEY, ParamError} = require("../lib/params");
const {parseSchema, parseTurtle, testedTriples} = require("./manifestHelpers.js");

const FHIR = "http://hl7.org/fhir-rdf/";
const BP = "http://shex.io/extensions/Map/#BPDAM-";
const A = "http://a.example/", V = "http://v.example/";
const XSD = "http://www.w3.org/2001/XMLSchema#";
const MapExt = "http://shex.io/extensions/Map/#";

const examplesDir = Path.join(__dirname, "../examples");
const read = f => Fs.readFileSync(Path.join(examplesDir, f), "utf8");
const turtle = text => parseTurtle("PREFIX : <" + A + ">\n" + text);   // inline data
function validate (schema, store, node) {
  const validator = new ShExValidator(schema, RdfJsDb(store), {noCache: true});
  Mapper.register(validator, {ShExTerm, ShExUtil});
  return resultMapToShapeExprTest(validator.validateShapeMap([{node, shape: ShExValidator.Start}]));
}
const lit = v => ({value: v});
const P = `PREFIX : <${A}>\nPREFIX v: <${V}>\nPREFIX xsd: <${XSD}>\nPREFIX Map: <${MapExt}>\n`;
const px = {bp: BP, xsd: XSD, v: V, "": A};

describe("call-site parameters", function () {

  describe("the code forms", function () {
    it("parses an assignment: a parameter IRI, '=', a Turtle term; several with commas", function () {
      expect(classify(' bp:compRole = "sys" ', px)).to.deep.equal({kind: "assign", params: {[BP + "compRole"]: lit("sys")}});
      expect(classify('bp:a="x y"@en, <http://q/?a=b> = v:Z, bp:n = 12, bp:d = 1.5, bp:e = 1e3, bp:t = true, bp:i = "1"^^xsd:int', px).params).to.deep.equal({
        [BP + "a"]: {value: "x y", language: "en"},
        "http://q/?a=b": V + "Z",
        [BP + "n"]: {value: "12", type: XSD + "integer"},
        [BP + "d"]: {value: "1.5", type: XSD + "decimal"},
        [BP + "e"]: {value: "1e3", type: XSD + "double"},
        [BP + "t"]: {value: "true", type: XSD + "boolean"},
        [BP + "i"]: {value: "1", type: XSD + "int"},
      });
      expect(assignmentsOf([{type: "SemAct", name: MapExt, code: " bp:r = \"a\" "}, {type: "SemAct", name: MapExt, code: " bp:x "}], px)).to.deep.equal({[BP + "r"]: lit("a")});
      expect(assignmentsOf([{type: "SemAct", name: MapExt, code: " bp:x "}], px)).to.equal(null);
    });

    it("parses a templated name to its canonical form: placeholders hold absolute IRIs", function () {
      const t = classify(" bp:{bp:compRole}Val ", px);
      expect(t.kind).to.equal("template");
      expect(t.template.canonical).to.equal(BP + "{" + BP + "compRole}Val");
      expect(t.template.params()).to.deep.equal([BP + "compRole"]);
      expect(classify("<http://x/{v:a}/{bp:b}>", px).template.canonical).to.equal("http://x/{" + V + "a}/{" + BP + "b}");
    });

    it("leaves the other forms as they were", function () {
      expect(classify(" bp:x ", px)).to.deep.equal({kind: "variable", name: BP + "x"});
      expect(classify("<http://x/y>", px)).to.deep.equal({kind: "variable", name: "http://x/y"});
      expect(classify(" id(bp:x) ", px)).to.deep.equal({kind: "key"});
      expect(classify(" regex(/(?<bp:f>[a-z]+)/) ", px)).to.deep.equal({kind: "function"});
      expect(classify(" hashmap(bp:x, {\"a\": \"b\"}) ", px)).to.deep.equal({kind: "function"});
    });

    it("refuses what parses as none of them, naming the trouble", function () {
      expect(() => classify("bp:x =", px)).to.throw(ParamError, /expected a value/);
      expect(() => classify("bp:x = sys", px)).to.throw(/not a ShExMap variable/);
      expect(() => classify('bp:{bp:r} = "x"', px)).to.throw(ParamError, /cannot be a template/);
      expect(() => classify('zz:x = "a"', px)).to.throw(/Unknown prefix "zz:"/);
      expect(() => classify("bp:{}Val", px)).to.throw(ParamError, /empty placeholder/);
      expect(() => classify('bp:x = "a" bp:y = "b"', px)).to.throw(ParamError, /expected ","/);
      expect(() => parseTerm("_:b", px)).to.throw(ParamError, /blank node/);
    });

    it("decodes Turtle string escapes in an assigned literal", function () {
      expect(parseTerm('"it\\\'s"', px)).to.deep.equal(lit("it's"));
      expect(parseTerm('"a\\tb\\u00e9\\U0001F600\\\\"', px)).to.deep.equal(lit("a\tb\u00e9\u{1F600}\\"));
      expect(() => parseTerm('"bad\\q"', px)).to.throw(ParamError, /malformed escape/);
      expect(() => parseTerm('"\\U00110000"', px)).to.throw(ParamError, /not a code point/);
    });

    it("expands a name: a literal IRI-safe, an IRI verbatim, a missing parameter an error", function () {
      const t = NameTemplate.parse("bp:{bp:r}Val", px);
      expect(t.expand(p => lit("s ys"))).to.equal(BP + "s%20ysVal");
      expect(t.expand(p => "http://z/")).to.equal(BP + "http://z/Val");
      expect(() => t.expand(p => undefined)).to.throw(ParamError, new RegExp("\\{" + BP + "r\\} in the variable name .* is not assigned"));
      expect(() => t.expand(p => "_:b1")).to.throw(ParamError, /blank node/);
    });
  });

  describe("validation and the binding tree", function () {
    const schema = parseSchema(read("BPfhir-params-schema.shex"));
    const data = parseTurtle(read("BPfhir-instance.ttl"));
    const res = validate(schema, data, "tag:BPfhir123");

    it("stores the assignment under the reserved key and the name as a template", function () {
      expect(res.errors || [], "validation").to.deep.equal([]);
      const components = testedTriples(res, FHIR + "component");
      expect(components.map(t => t.extensions[MapExt][PARAMS_KEY][BP + "compRole"].value).sort()).to.deep.equal(["dia", "sys"]);
      const values = testedTriples(res, FHIR + "value");
      expect(values.length).to.equal(2);
      for (const t of values)
        expect(Object.keys(t.extensions[MapExt])).to.deep.equal([BP + "{" + BP + "compRole}Val"]);
    });

    it("refuses a placeholder no assignment covers, naming it", function () {
      const s = parseSchema(P + "start = @<O>\n<O> { :q . %Map:{ v:{v:r}Leaf %} }");
      const r = validate(s, turtle(':o :q "x" .'), A + "o");
      expect(() => bindingTree(r)).to.throw(ParamError, new RegExp("\\{" + V + "r\\}.*not assigned"));
    });

    it("refuses an assignment anywhere but on a triple constraint", function () {
      const s = parseSchema(P + 'start = @<O>\n<O> { :q . } %Map:{ v:r = "a" %}');
      expect(() => validate(s, turtle(':o :q "x" .'), A + "o")).to.throw(/on a triple constraint/);
    });
  });

  describe("materialization", function () {
    it("attributes a folded constraint to the conjunct that produces its value", function () {
      // <S>'s :v carries only an assignment; the call site's :v produces the value
      const m = new ThreadedMaterializer(parseSchema(P + `start = @<O>
<S> { :v . %Map:{ v:unused = "x" %} }
<O> { :m @<S> AND { :v . %Map:{ v:{v:r}Val %} } %Map:{ v:r = "a" %} }`));
      m.materialize({[V + "aVal"]: lit("1")}, A + "o");
      const prov = m.provenance.find(p => p.predicate === A + "v");
      expect(prov.tc.semActs[0].code).to.include("{v:r}Val");
    });

    it("says that an assignment produces no value when nothing else does", function () {
      const m = new ThreadedMaterializer(parseSchema(P + 'start = @<O>\n<O> { :q xsd:string %Map:{ v:r = "a" %} }'));
      expect(() => m.materialize({}, A + "o")).to.throw(MaterializationError, /an assignment produces no value/);
    });

    it("fails the constraint whose parameter is missing, saying which", function () {
      const m = new ThreadedMaterializer(parseSchema(P + "start = @<O>\n<O> { :q . %Map:{ v:{v:r}Leaf %} }"));
      expect(() => m.materialize({[V + "aLeaf"]: lit("x")}, A + "o")).to.throw(MaterializationError, /not assigned/);
    });
  });

  describe("the static checks", function () {
    const params = parseSchema(read("BPfhir-params-schema.shex"));
    const dam = parseSchema(read("BPdam-schema.shex"));
    const statics = {staticVars: ["http://abc.example/someConstant", "http://abc.example/anotherConstant"]};

    it("report a forgotten assignment, before any data", function () {
      const s = parseSchema(read("BPfhir-params-schema.shex").replace('%Map:{ bp:compRole = "dia" %}', ""));
      const r = analyse(s, dam, statics);
      expect(r.errors.some(e => e.includes("{bp:compRole}") && e.includes("not assigned"))).to.equal(true, r.errors.join("\n"));
    });

    it("report the same role assigned twice as a double binding at one scope", function () {
      const s = parseSchema(read("BPfhir-params-schema.shex").replace('%Map:{ bp:compRole = "dia" %}', '%Map:{ bp:compRole = "sys" %}'));
      const r = analyse(s, dam, statics);
      expect(r.errors.some(e => e.includes("bp:sysVal") && e.includes("bound twice"))).to.equal(true, r.errors.join("\n"));
    });

    it("report a shared shape binding without parameters from two call sites", function () {
      const s = parseSchema(P + "start = @<O>\n<O> { :a @<S> ; :b @<S> }\n<S> { :x . %Map:{ v:x %} }");
      const r = analyse(s, parseSchema(P + "start = @<T>\n<T> { :y . %Map:{ v:x %} }"));
      expect(r.errors.length).to.equal(1);
      expect(r.errors[0]).to.include("v:x is bound twice at the root");
      expect(r.errors[0]).to.include(":x under :a");
      expect(r.errors[0]).to.include(":x under :b");
    });

    it("allow alternatives to bind one variable", function () {
      const oneOf = analyse(parseSchema(P + "start = @<O>\n<O> { :a . %Map:{ v:x %} | :b . %Map:{ v:x %} }"),
                            parseSchema(P + "start = @<T>\n<T> { :y . %Map:{ v:x %} }"));
      expect(oneOf.errors).to.deep.equal([]);
      const shapeOr = analyse(parseSchema(P + "start = @<O>\n<O> { :p @<A> OR @<B> }\n<A> { :a . %Map:{ v:x %} }\n<B> { :b . %Map:{ v:x %} }"),
                              parseSchema(P + "start = @<T>\n<T> { :y . %Map:{ v:x %} }"));
      expect(shapeOr.errors).to.deep.equal([]);
      // but one shape's OneOf under two call sites is two bindings
      const twice = analyse(parseSchema(P + "start = @<O>\n<O> { :p @<S> ; :q @<S> }\n<S> { :a . %Map:{ v:x %} | :b . %Map:{ v:x %} }"),
                            parseSchema(P + "start = @<T>\n<T> { :y . %Map:{ v:x %} }"));
      expect(twice.errors.length).to.be.greaterThan(0);   // once per constraint of the second call site
      twice.errors.forEach(e => expect(e).to.include("bound twice"));
    });

    it("allow a base shape and what EXTENDS it to bind one variable", function () {
      // the candidates of a reference are alternatives: the node matches one of them
      const r = analyse(parseSchema(P + "start = @<O>\n<O> { :p @<Base> }\n<Base> { :n . %Map:{ v:n %} }\n<Ext> EXTENDS @<Base> { :e . }"),
                        parseSchema(P + "start = @<T>\n<T> { :m . %Map:{ v:n %} }"));
      expect(r.errors).to.deep.equal([]);
      // but two references to the base are two bindings
      const twice = analyse(parseSchema(P + "start = @<O>\n<O> { :p @<Base> ; :q @<Base> }\n<Base> { :n . %Map:{ v:n %} }\n<Ext> EXTENDS @<Base> { :e . }"),
                            parseSchema(P + "start = @<T>\n<T> { :m . %Map:{ v:n %} }"));
      expect(twice.errors.length).to.be.greaterThan(0);
      twice.errors.forEach(e => expect(e).to.include("bound twice"));
    });

    it("report a Map code with an undeclared prefix, once, where it sits", function () {
      const r = analyse(parseSchema(P + "start = @<O>\n<O> { :p . %Map:{ zz:n %} }"),
                        parseSchema(P + "start = @<T>\n<T> { :m . %Map:{ v:n %} }"));
      const about = r.errors.filter(e => e.includes('Unknown prefix "zz:"'));
      expect(about.length).to.equal(1);
      expect(about[0]).to.include("binding at :p");
    });

    it("still allow a recursive shape", function () {
      const r = analyse(parseSchema(P + "start = @<L>\n<L> { :first . %Map:{ v:x %} ; :rest @<L>? }"),
                        parseSchema(P + "start = @<T>\n<T> { :y . %Map:{ v:x %} }"));
      expect(r.errors).to.deep.equal([]);
    });

    it("report a malformed assignment where it sits", function () {
      const r = analyse(parseSchema(P + 'start = @<O>\n<O> { :p @<S> %Map:{ v:r = %} }\n<S> { :x . %Map:{ v:x %} }'),
                        parseSchema(P + "start = @<T>\n<T> { :y . %Map:{ v:x %} }"));
      expect(r.errors.some(e => e.includes("expected a value") && e.includes(":p"))).to.equal(true, r.errors.join("\n"));
    });
  });
});
