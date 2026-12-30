/** Tests for the prototype NFA-thread materializer (lib/ThreadedMaterializer).
 *
 * Drives materialization directly from the stored bindings JSON in
 * examples/manifest.yaml (no validation pass needed) and compares the
 * output graph to the expected turtle by bnode isomorphism.
 */
"use strict";

const expect = require("chai").expect;
const Fs = require("fs");
const Path = require("path");
const JsYaml = require("js-yaml");
const RdfJs = require("n3");
const ShExParser = require("@shexjs/parser");
const ShExTerm = require("@shexjs/term");
const {graphEquals, graphToString} = require("./graphEquals.js");
const {textOf} = require("../../../tools/manifest-runner");

const {ThreadedMaterializer, normalizeBindingTree, MaterializationError} = require("../lib/ThreadedMaterializer");

const TESTS = "TESTS" in process.env ? process.env.TESTS.split(/\|/) : null;
const examplesDir = Path.join(__dirname, "../examples");
const schemaBase = "http://a.example/schema/";

function parseSchema (text) {
  return ShExParser.construct(schemaBase, {}, {index: true}).parse(text);
}

function parseTurtle (text) {
  const store = new RdfJs.Store();
  store.addQuads(new RdfJs.Parser({baseIRI: "http://a.example/turtle/", format: "text/turtle"}).parse(text));
  return store;
}

describe("ThreadedMaterializer", function () {

  describe("examples manifest", function () {
    const manifest = JsYaml.load(Fs.readFileSync(Path.join(examplesDir, "manifest.yaml"), "utf8"));
    manifest.forEach(entry => {
      const label = entry.schemaLabel + "(" + entry.dataLabel + ")";
      if (TESTS !== null && !TESTS.find(pat => label.indexOf(pat) !== -1 || label.match(RegExp(pat))))
        return;
      it(label + " should materialize " + entry.expectedBindingsURL + " to " + entry.expectedOutputDataURL, function () {
        const schema = parseSchema(textOf(entry, "outputSchema", examplesDir));
        const bindings = JSON.parse(Fs.readFileSync(Path.join(examplesDir, entry.expectedBindingsURL), "utf8"));
        const createRootLex = entry.outputShapeMap.match(/^(<[^>]*>|[^@]*)@/)[1]; // node part of "node@shape"
        const createRoot = createRootLex.startsWith("_:")
              ? createRootLex
              : createRootLex.substr(1, createRootLex.length - 2);

        const materializer = new ThreadedMaterializer(schema);
        const got = new RdfJs.Store();
        got.addQuads(materializer.materialize(bindings, createRoot));

        const expected = parseTurtle(Fs.readFileSync(Path.join(examplesDir, entry.expectedOutputDataURL), "utf8"));
        expect(graphEquals(got, expected)).to.equal(
          true, "got:\n" + graphToString(got) + "\nexpected:\n" + graphToString(expected));
      });
    });
  });

  describe("binding tree normalization", function () {
    it("should distribute singleton bindings into repeated frames", function () {
      const tree = JSON.parse(Fs.readFileSync(Path.join(examplesDir, "BPPatient-multi-bindings-bindings.json"), "utf8"));
      const frames = normalizeBindingTree(tree);
      expect(frames.length).to.equal(2);
      frames.forEach(frame => {
        expect(frame["http://shex.io/extensions/Map/#BPDAM-name"]).to.deep.equal({value: "Sue"});
      });
      expect(frames[0]["http://shex.io/extensions/Map/#BPDAM-sysVal"].value).to.equal("110");
      expect(frames[1]["http://shex.io/extensions/Map/#BPDAM-sysVal"].value).to.equal("111");
    });

    it("should flatten nested groups, keeping group-level bindings with their frames", function () {
      const tree = JSON.parse(Fs.readFileSync(Path.join(examplesDir, "BPPatient-2-levels-bindings.json"), "utf8"));
      const frames = normalizeBindingTree(tree);
      expect(frames.length).to.equal(4);
      expect(frames.map(f => f["http://shex.io/extensions/Map/#BPDAM-reportNo"].value))
        .to.deep.equal(["one", "one", "two", "two"]);
      frames.forEach(frame => {
        expect(frame["http://shex.io/extensions/Map/#BPDAM-name"]).to.deep.equal({value: "Sue"});
      });
    });
  });

  // A repetition iterates the input list its body's variables are bound at,
  // one iteration at a time; a body that does not fit an item is skipped there,
  // so no alternative ever pairs one item's binding with another's.
  describe("iteration scopes and acceptance", function () {
    const prefixes = "PREFIX : <http://a.example/>\nPREFIX Map: <http://shex.io/extensions/Map/#>\n";
    // pessimal ordering: :tel (frame 2) is tried before :email (frame 0)
    const cardSchema = prefixes + [
      "start = @<Card>",
      "<Card> { :fullName . %Map:{ :name %} ;",
      "         ( :phone @<T> | :mbox @<E> )+ }",
      "<T> { :use . %Map:{ :use %} ; :val . %Map:{ :tel %} }",
      "<E> { :use . %Map:{ :use %} ; :val . %Map:{ :email %} }",
    ].join("\n");
    const tree = [
      {"http://a.example/name": {value: "Ann"}},
      [{"http://a.example/use": {value: "work"}, "http://a.example/email": {value: "w@x"}},
       {"http://a.example/use": {value: "home"}, "http://a.example/email": {value: "h@x"}},
       {"http://a.example/use": {value: "home"}, "http://a.example/tel": {value: "+1"}}],
    ];

    it("should keep each contact's :use with its own value", function () {
      const m = new ThreadedMaterializer(parseSchema(cardSchema));
      const store = new RdfJs.Store();
      store.addQuads(m.materialize(tree, "tag:card"));
      // each contact gets the disjunct its own bindings fit: 2 mbox + 1 phone
      const vals = store.match(null, RdfJs.DataFactory.namedNode("http://a.example/val"), null)
            .toArray().map(q => q.object.value).sort();
      expect(vals).to.deep.equal(["+1", "h@x", "w@x"]);
      expect(m.chosen.consumed).to.equal(7);
      // no alternative pairs one contact's :use with another's number: there is
      // one materialization, not a demoted mix
      const pairs = new Set();
      store.match(null, RdfJs.DataFactory.namedNode("http://a.example/use"), null).toArray().forEach(u => {
        const val = store.match(u.subject, RdfJs.DataFactory.namedNode("http://a.example/val"), null).toArray()[0];
        pairs.add(u.object.value + "=" + val.object.value);
      });
      expect([...pairs].sort()).to.deep.equal(["home=+1", "home=h@x", "work=w@x"]);
      expect(m.accepts.length).to.equal(1);
    });

    it("should yield enter events as a repetition takes up each iteration", function () {
      const m = new ThreadedMaterializer(parseSchema(cardSchema));
      const events = [];
      const it2 = m.run(tree, "tag:card");
      for (let step = it2.next(); !step.done; step = it2.next())
        events.push(step.value);
      const enters = events.filter(e => e.type === "enter");
      expect(enters.map(e => e.scope)).to.deep.equal([[0, 0], [0, 1], [0, 2]]);   // the three contacts, in order
      expect(events.filter(e => e.type === "accept").length).to.equal(m.accepts.length);
      expect(events.some(e => e.type === "advance"), "no cursor to advance").to.equal(false);
    });

    it("should tag each emitted quad with its constraint and binding source", function () {
      // one quad per kind of provenance: a bnode link into a nested shape,
      // a bound variable, a static, and a schema constant
      const schema = parseSchema(prefixes + [
        "start = @<S>",
        "<S> { :sub { :v . %Map:{ :v1 %} ;",
        "             :s . %Map:{ :konst %} ;",
        "             :c [:c1] } }",
      ].join("\n"));
      const m = new ThreadedMaterializer(schema, {
        staticVars: {"http://a.example/konst": {value: "K"}}});
      const quads = m.materialize({"http://a.example/v1": {value: "x"}}, "_:root");
      expect(quads.length).to.equal(4);
      expect(m.provenance.length, "parallel to the quads").to.equal(quads.length);

      const by = (predicate) => m.provenance[
        quads.findIndex(q => q.predicate.value === "http://a.example/" + predicate)];
      // the bnode link carries no binding: it's the structure of the schema
      expect(by("sub").src).to.include({structural: true});
      expect(by("sub").src.reads).to.deep.equal([]);
      expect(by("sub").tc, "the constraint that synthesized it").to.exist;
      expect(by("sub").tc.predicate).to.equal("http://a.example/sub");
      // a bound variable, read at the root scope
      expect(by("v").src.variables).to.deep.equal(["http://a.example/v1"]);
      expect(by("v").src.scope).to.deep.equal([]);
      expect(by("v").src.reads).to.deep.equal([["", "http://a.example/v1"]]);    // (scope path, variable)
      expect(by("v").src.writtenIn).to.deep.equal({"http://a.example/v1": 0});
      expect(by("v").src.statics).to.deep.equal([]);
      // a static: always available, read from no scope
      expect(by("s").src.variables).to.deep.equal(["http://a.example/konst"]);
      expect(by("s").src.reads).to.deep.equal([]);
      expect(by("s").src.writtenIn).to.deep.equal({});
      expect(by("s").src.statics).to.deep.equal(["http://a.example/konst"]);
      // a singleton value set needs no binding at all
      expect(by("c").src).to.include({constant: true});
      // TripleConstraints are recorded by identity, so editors can locate
      // them in the schema source
      const subTc = schema.shapes[0].shapeExpr.expression;
      expect(by("sub").tc).to.equal(subTc);
      expect(by("v").tc).to.equal(subTc.valueExpr.expression.expressions[0]);
    });

    it("should collapse constant-only variants onto one accept", function () {
      // the optional constants multiply threads but not accepts; the kept
      // variant is the constant-maximal one
      const m = new ThreadedMaterializer(parseSchema(prefixes + [
        "start = @<S>",
        "<S> { :a [:c1]? ; :b [:c2]? ; :v . %Map:{ :v1 %} }",
      ].join("\n")));
      const store = new RdfJs.Store();
      store.addQuads(m.materialize({"http://a.example/v1": {value: "x"}}, "_:root"));
      expect(m.accepts.length).to.equal(1);
      expect(store.size).to.equal(3); // both constants emitted
    });

    it("should expose a tie as multiple accepts and keep the greedy winner", function () {
      const m = new ThreadedMaterializer(parseSchema(prefixes + [
        "start = @<S>",
        "<S> { :p . %Map:{ :v1 %} | :q . %Map:{ :v2 %} }",
      ].join("\n")));
      const store = new RdfJs.Store();
      store.addQuads(m.materialize({"http://a.example/v1": {value: "x"},
                                    "http://a.example/v2": {value: "y"}}, "_:root"));
      expect(m.accepts.length).to.equal(2);
      expect(m.chosen).to.equal(m.accepts[0]); // greedy tie-break: first disjunct
      expect(store.match(null, null, null).toArray()[0].predicate.value)
        .to.equal("http://a.example/p");
      expect(m.lastReport.alternatives).to.equal(2);
    });
  });

  // These are the cases that motivated the prototype: a failing branch must
  // not corrupt the binding cursor of the surviving branch.
  describe("backtracking", function () {
    const prefixes = "PREFIX : <http://a.example/>\nPREFIX Map: <http://shex.io/extensions/Map/#>\n";
    const v1Binding = {"http://a.example/v1": {value: "x"}};

    function materializeToStore (schemaText, bindings) {
      const store = new RdfJs.Store();
      store.addQuads(new ThreadedMaterializer(parseSchema(schemaText)).materialize(bindings, "_:root"));
      return store;
    }

    it("should release bindings consumed by an abandoned optional group", function () {
      // Greedy entry into the optional group consumes v1 at :a, then dies at
      // :b (v2 unbound).  The skip-arm thread must still see v1 unused so the
      // required :c can bind it.  The shared-cursor implementation loses v1.
      const store = materializeToStore(prefixes + [
        "start = @<S>",
        "<S> {",
        "  (:a . %Map:{ :v1 %}; :b . %Map:{ :v2 %})?;",
        "  :c . %Map:{ :v1 %}",
        "}"
      ].join("\n"), v1Binding);
      expect(store.size).to.equal(1);
      expect(store.match(null, null, null).toArray()[0].predicate.value).to.equal("http://a.example/c");
    });

    it("should fall through to the next OneOf disjunct on an unbound variable", function () {
      const store = materializeToStore(prefixes + [
        "start = @<S>",
        "<S> { :a . %Map:{ :v2 %} | :b . %Map:{ :v1 %} }"
      ].join("\n"), v1Binding);
      expect(store.size).to.equal(1);
      expect(store.match(null, null, null).toArray()[0].predicate.value).to.equal("http://a.example/b");
    });

    it("should stop repeating a starred subshape when bindings run out", function () {
      // Two frames feed two repetitions; the third repetition dies inside the
      // subshape after emitting intermediate triples, all of which must be
      // discarded with the dead thread.
      const store = materializeToStore(prefixes + [
        "start = @<S>",
        "<S> { :item @<I>* }",
        "<I> { :tag [:const]; :val . %Map:{ :v1 %} }"
      ].join("\n"), [[{"http://a.example/v1": {value: "x"}},
                      {"http://a.example/v1": {value: "y"}}]]);
      // 2 items x (:item link, :tag const, :val binding) = 6 triples
      expect(store.size).to.equal(6);
      expect(store.match(null, RdfJs.DataFactory.namedNode("http://a.example/val"), null).toArray()
             .map(q => q.object.value).sort()).to.deep.equal(["x", "y"]);
    });

    it("should report failures when no materialization exists", function () {
      expect(() => materializeToStore(prefixes + "start = @<S>\n<S> { :a . %Map:{ :v2 %} }", v1Binding))
        .to.throw(MaterializationError, /v2/);
    });

    it("should report never-bound variables when a star silently collapses", function () {
      // a typo'd variable in a required constraint under a * kills every
      // iteration: materialization "succeeds" with an empty graph, so the
      // report is the only tell
      const schema = parseSchema(prefixes + [
        "start = @<S>",
        "<S> { :item @<I>* }",
        "<I> { :val . %Map:{ :v1 %}; :oops . %Map:{ :typo %} }",
      ].join("\n"));
      const tm = new ThreadedMaterializer(schema, {staticVars: {"http://a.example/unrelated": {value: "x"}}});
      const quads = tm.materialize([[{"http://a.example/v1": {value: "a"}},
                                     {"http://a.example/v1": {value: "b"}}]], "_:root");
      expect(quads.length, "collapses to an empty graph").to.equal(0);
      const report = tm.lastReport;
      expect(report.unboundVariables.map(f => f.variable))
        .to.deep.equal(["http://a.example/typo"]);
      expect(report.unboundVariables[0].tc.predicate).to.equal("http://a.example/oops");
      expect(report.unusedStatics).to.deep.equal(["http://a.example/unrelated"]);
    });

    it("should keep the report quiet on healthy runs", function () {
      // benignly-exhausted variables (the loop-termination dead ends) are
      // not "unbound"; referenced statics are not "unused"
      const schema = parseSchema(prefixes + [
        "start = @<S>",
        "<S> { :item @<I>* }",
        "<I> { :val . %Map:{ :v1 %}; :konst . %Map:{ :stat %} }",
      ].join("\n"));
      const tm = new ThreadedMaterializer(schema, {staticVars: {"http://a.example/stat": {value: "s"}}});
      const quads = tm.materialize([[{"http://a.example/v1": {value: "a"}},
                                     {"http://a.example/v1": {value: "b"}}]], "_:root");
      expect(quads.length).to.be.above(0);
      expect(tm.lastReport.unboundVariables).to.deep.equal([]);
      expect(tm.lastReport.unusedStatics).to.deep.equal([]);
    });

    it("should reference the failing TripleConstraint from failure records", function () {
      // editors anchor materialization failures via schema._exprLocations,
      // keyed by these tc objects
      const schema = parseSchema(prefixes + "start = @<S>\n<S> { :a . %Map:{ :v2 %} }");
      try {
        new ThreadedMaterializer(schema).materialize(v1Binding, "_:root");
        throw Error("expected MaterializationError");
      } catch (e) {
        expect(e).to.be.an.instanceof(MaterializationError);
        const failure = e.failures.find(f => f.tc);
        expect(failure, "failure with tc reference").to.exist;
        expect(failure.tc.predicate).to.equal("http://a.example/a");
        expect(schema._exprLocations.has(failure.tc), "tc identity resolves a location").to.equal(true);
        expect(e.message, "tc not serialized into the message").not.to.include('"type":"TripleConstraint"');
      }
    });
  });

  describe("shapeExpr composition", function () {
    const prefixes = "PREFIX : <http://a.example/>\nPREFIX Map: <http://shex.io/extensions/Map/#>\n";

    it("should materialize each ShapeAnd conjunct against the same subject", function () {
      // mirrors the vpr-FHIR CLI fixture's `start=@<Condition> AND {...}`
      const store = new RdfJs.Store();
      store.addQuads(new ThreadedMaterializer(parseSchema(prefixes + [
        "start = @<S> AND { :t [:const] }",
        "<S> { :a . %Map:{ :v1 %} }"
      ].join("\n"))).materialize({"http://a.example/v1": {value: "x"}}, "tag:root"));
      expect(store.size).to.equal(2);
      const subjects = store.match(null, null, null).toArray().map(q => q.subject.value);
      expect(subjects).to.deep.equal(["tag:root", "tag:root"]);
    });

    it("should run a subshape with no variables once", function () {
      // <I> reads nothing, so its repetition has no list to iterate: it runs
      // once, at the current scope
      const store = new RdfJs.Store();
      store.addQuads(new ThreadedMaterializer(parseSchema(prefixes + [
        "start = @<S>",
        "<S> { :item @<I>* }",
        "<I> { :tag [:const] }"
      ].join("\n"))).materialize({}, "_:root"));
      expect(store.size).to.equal(2); // one :item link + one :tag
    });

    it("should draw staticVars from globals without consuming them", function () {
      const store = new RdfJs.Store();
      store.addQuads(new ThreadedMaterializer(parseSchema(prefixes + [
        "start = @<S>",
        "<S> { :a . %Map:{ :v9 %}; :b . %Map:{ :v9 %} }"
      ].join("\n")), {staticVars: {"http://a.example/v9": {value: "s"}}}).materialize({}, "_:root"));
      expect(store.size).to.equal(2); // both TCs see the static
    });
  });

  describe("shape expressions it cannot synthesize", function () {
    it("should refuse a cycle of references, naming it", function () {
      const schema = parseSchema("PREFIX : <http://a.example/>\n<A> @<B> OR { :p [1] }\n<B> @<A> OR { :q [2] }\n");
      expect(() => new ThreadedMaterializer(schema).materialize({}, "_:x", schemaBase + "A"))
        .to.throw(MaterializationError, "cycle in shape expressions: " + schemaBase + "A -> " + schemaBase + "B -> " + schemaBase + "A");
    });

    it("should refuse a ShapeNot, plainly", function () {
      const schema = parseSchema("PREFIX : <http://a.example/>\n<A> NOT { :p [1] }\n");
      expect(() => new ThreadedMaterializer(schema).materialize({}, "_:x", schemaBase + "A"))
        .to.throw(MaterializationError, /ShapeNot synthesis not supported/);
    });
  });

  /* An optional subshape whose constraints are all constants consumes no
   * binding and emits an island anyway; a caller who wants islands only
   * where the bindings asked for one says so. */
  describe("a static-only optional subshape", function () {
    const schema = parseSchema([
      "PREFIX : <http://a.example/>",
      "PREFIX Map: <http://shex.io/extensions/Map/#>",
      "<S> { :name . %Map:{ :n %} ; :seen @<T> ? }",
      "<T> { :kind [:fixed] }",
    ].join("\n"));
    const bindings = {"http://a.example/n": {value: "Bob"}};
    const predicates = quads => quads.map(q => q.predicate.value.replace("http://a.example/", ":"));

    it("should emit its island by default", function () {
      const quads = new ThreadedMaterializer(schema).materialize(bindings, "_:x", schemaBase + "S");
      expect(predicates(quads).sort()).to.deep.equal([":kind", ":name", ":seen"]);
    });

    it("should leave it out where every island must consume a binding", function () {
      const quads = new ThreadedMaterializer(schema, {requireBindingsInSubshapes: true})
            .materialize(bindings, "_:x", schemaBase + "S");
      expect(predicates(quads)).to.deep.equal([":name"]);
    });
  });

  /* Where several accepts are viable, the default order stands -- and a
   * caller with a different weighing of what was forfeited, or of coverage,
   * hands in a comparator. */
  describe("choosing among accepts", function () {
    const schema = parseSchema(Fs.readFileSync(Path.join(examplesDir, "card-flat-schema.shex"), "utf8"));
    const bindings = JSON.parse(Fs.readFileSync(Path.join(examplesDir, "ambiguous-bindings.json"), "utf8"));
    const has = (accept, local) => accept.quads.some(q => q.predicate.value.endsWith("#" + local));

    it("should take the first disjunct's accept by default", function () {
      const m = new ThreadedMaterializer(schema);
      const quads = m.materialize(bindings, "_:c");
      expect(m.accepts.length, "both disjuncts accepted").to.equal(2);
      expect(has({quads}, "phone")).to.equal(true);
    });

    it("should take whichever the caller's comparator prefers", function () {
      const m = new ThreadedMaterializer(schema, {prefer: (a, b) => (has(b, "mbox") ? 1 : 0) - (has(a, "mbox") ? 1 : 0)});
      const quads = m.materialize(bindings, "_:c");
      expect(has({quads}, "mbox")).to.equal(true);
      expect(m.chosen.quads).to.equal(quads);
    });
  });
});
