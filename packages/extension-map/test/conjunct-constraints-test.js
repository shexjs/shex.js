/** Constraining a referenced shape at the call site: `p @<Shape> AND { … }`.
 *
 * FHIR profiles are written this way: one <component> shape describes every
 * Observation component, and a constraint that wants a particular component
 * narrows it with a conjunct naming the code it must carry
 * (examples/BPfhir-conjunct-schema.shex; BPfhir-schema.shex writes a <sysBP>
 * and a <diaBP> shape instead).  These tests follow the idiom through
 * validation, the binding tree, materialization in both directions and the
 * static checks.  On the output side the materializer folds the conjuncts
 * into one shape (ThreadedMaterializer.foldConjuncts): the profile's uncoded
 * `fhir:value xsd:float` is met, and checked, by the call site's
 * `fhir:value . %Map:{ bp:sysVal %}`, and both conjuncts' fhir:valueQuantity
 * build one node.  What a conjunct cannot do is name per-call-site variables
 * from inside the shared shape; that is what a call-site parameter adds
 * (params-test.js).
 *
 * The end-to-end cases live in manifests: examples/manifest.yaml ("BP conjunct" and
 * "BP conjunct back", run by Map-test and ThreadedMaterializer-test) and
 * staged/manifest.yaml (the shared-constants, shared-profile, constant-fold and
 * fold-fallback output schemas, run by staged-manifest-test.js).  What stays here is
 * what a manifest cannot say: result structure, a failing case, what the tree
 * holds, and that events name authored constraints.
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
const {SCHEMA_BASE, parseSchema, parseTurtle, testedTriples} = require("./manifestHelpers.js");

const FHIR = "http://hl7.org/fhir-rdf/";
const BP = "http://shex.io/extensions/Map/#BPDAM-";
const DAM = "http://dam.example/med#";
const STATICS = ["http://abc.example/someConstant"];

const examplesDir = Path.join(__dirname, "../examples");
const read = f => Fs.readFileSync(Path.join(examplesDir, f), "utf8");
function validate (schema, store, node) {
  const validator = new ShExValidator(schema, RdfJsDb(store), {noCache: true});
  Mapper.register(validator, {ShExTerm, ShExUtil});
  return resultMapToShapeExprTest(validator.validateShapeMap([{node, shape: ShExValidator.Start}]));
}
const lit = v => ({value: v});

const FHIR_P = `PREFIX fhir: <${FHIR}>
PREFIX sct: <http://snomed.info/sct/>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
PREFIX bp: <${BP}>
PREFIX Map: <http://shex.io/extensions/Map/#>
`;
const DAM_P = `PREFIX : <${DAM}>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
PREFIX bp: <${BP}>
PREFIX Map: <http://shex.io/extensions/Map/#>
`;

describe("a conjunct constraining a referenced shape at the call site", function () {
  const schema = parseSchema(read("BPfhir-conjunct-schema.shex"));
  const data = parseTurtle(read("BPfhir-instance.ttl"));
  const res = validate(schema, data, "tag:BPfhir123");

  it("validates: each fhir:component matches the one conjunct whose code it carries", function () {
    expect(res.errors || [], "validation").to.deep.equal([]);
    const components = testedTriples(res, FHIR + "component");
    expect(components.length).to.equal(2);
    for (const t of components) {
      // the value expression is a conjunction, so the referenced result is one too:
      // the shared <component> and the call site's own shape, both tested on the node
      expect(t.referenced.type).to.equal("ShapeAndResults");
      expect(t.referenced.solutions.map(s => s.type)).to.deep.equal(["ShapeTest", "ShapeTest"]);
      expect(t.referenced.solutions[0].shape).to.equal(SCHEMA_BASE + "component");
    }
  });

  it("fails when a component does not carry the code its conjunct demands", function () {
    // two systolic components: nothing satisfies the diastolic constraint
    const twoSystolic = parseTurtle(read("BPfhir-instance.ttl").replace("sct:Diastolic_Blood_Pressure", "sct:Systolic_Blood_Pressure"));
    const failed = validate(schema, twoSystolic, "tag:BPfhir123");
    expect(failed.errors, "errors").to.not.be.undefined;
  });
});

describe("what a call-site conjunct cannot do", function () {
  const data = parseTurtle(read("BPfhir-instance.ttl"));

  it("binds one variable for every call site when the codes stay in the shared shape", function () {
    // the conjuncts tell the components apart, but <component> names the same
    // variables for both, so the scope they merge into holds one reading
    const sharedCodes = parseSchema(FHIR_P + `start = @<BPfhir>
<component> {
  fhir:coding { fhir:code . };
  fhir:valueQuantity { fhir:value xsd:float %Map:{ bp:val %}; fhir:units xsd:string %Map:{ bp:units %} }
}
<BPfhir> {
  fhir:coding { fhir:code [sct:Blood_Pressure] };
  fhir:component @<component> AND { fhir:coding { fhir:code [sct:Systolic_Blood_Pressure] } };
  fhir:component @<component> AND { fhir:coding { fhir:code [sct:Diastolic_Blood_Pressure] } }
}`);
    const res = validate(sharedCodes, data, "tag:BPfhir123");
    expect(res.errors || [], "validation").to.deep.equal([]);
    const tree = bindingTree(res);
    expect(Object.keys(tree).sort()).to.deep.equal([BP + "units", BP + "val"]);
    expect(["110", "70"]).to.include(tree[BP + "val"].value);
    // which the static check reports, naming both call sites (params-test.js shows the way
    // out: a parameter assigned at each call site, read by the shared shape's variable names)
    const report = Mapper.analyse(sharedCodes, parseSchema(DAM_P + "start = @<T>\n<T> { :v . %Map:{ bp:val %} ; :u . %Map:{ bp:units %} }"));
    expect(report.errors.filter(e => e.includes("bp:val is bound twice")).length).to.equal(1);
    expect(report.errors[0]).to.include("fhir:component");
  });

});

describe("materializing a conjunction: the conjuncts fold into one shape", function () {
  const bindings = JSON.parse(read("BP-simple-bindings.json"));

  it("refuses a value the shared shape's constraint does not admit", function () {
    const bad = Object.assign({}, bindings, {[BP + "sysVal"]: lit("high")});
    expect(() => new ThreadedMaterializer(parseSchema(DAM_P + `start = @<BPunitsDAM>
<measure> { :value xsd:float }
<BPunitsDAM> { :systolic @<measure> AND { :value . %Map:{ bp:sysVal %} } }`)).materialize(bad, "tag:b0"))
      .to.throw(MaterializationError, /nothing materializes/);
  });

  it("reports events and provenance against the constraints as written", function () {
    const m = new ThreadedMaterializer(parseSchema(read("BPfhir-conjunct-schema.shex")));
    const seen = new Set();
    const it = m.run(bindings, "tag:BPfhir123", undefined);
    for (let step = it.next(); !step.done; step = it.next())
      if (step.value.type === "tripleConstraint")
        seen.add(step.value.tc);
    const authored = new Set();
    (function walk (v) {
      if (!v || typeof v !== "object") return;
      if (Array.isArray(v)) return v.forEach(walk);
      if (v.type === "TripleConstraint") authored.add(v);
      Object.values(v).forEach(walk);
    })(m.schema.shapes);
    for (const tc of seen)
      expect(authored.has(tc), "event tc " + tc.predicate + " is in the schema").to.equal(true);
    for (const p of m.provenance)
      expect(authored.has(p.tc), "provenance tc " + p.predicate + " is in the schema").to.equal(true);
  });
});
