/** @shexjs/plugin-analysis: what can't be satisfied, what one node can be
 * two of, data made to conform, a schema leaned to chosen shapes, and how
 * shapes connect -- on small schemas written for each, and then over the
 * conformance suite's schemas, where the validator's own verdicts say
 * whether "can't be satisfied" was ever said of something that can. */
"use strict";

const Fs = require("fs");
const Path = require("path");
const expect = require("chai").expect;
const N3 = require("n3");
const ShExParser = require("@shexjs/parser");
const ShExNode = require("@shexjs/node")({rdfjs: N3});
const Analysis = require("..");
const findPath = require("../../shex-cli/test/findPath.js");

const B = "http://a.example/";
const PREFIXES = `PREFIX : <${B}>\nPREFIX xsd: <http://www.w3.org/2001/XMLSchema#>\n`;
const parse = text => ShExParser.construct(B, {}, {index: true}).parse(PREFIXES + text);
const local = iri => iri.replace(B, "");

describe("@shexjs/plugin-analysis", function () {

  describe("unsatisfiable", function () {
    /** the declarations nothing can conform to, and why */
    const reasons = text => Analysis.unsatisfiable(parse(text)).filter(u => u.effect === "declaration")
          .reduce((acc, u) => Object.assign(acc, {[local(u.shape)]: u.reason}), {});

    it("should find two shapes that ask one arc for different values", function () {
      expect(reasons("<S1> { :p [ 1 ] } AND { :p [ 2 ] }"))
        .to.deep.equal({S1: "no :p value suits all of its shapes: no value satisfies [1] AND [2]"});
    });

    it("should find node constraints with nothing in common", function () {
      const found = reasons(`
<Types> xsd:string AND xsd:integer
<Kinds> IRI AND LITERAL
<Range> xsd:integer MININCLUSIVE 5 MAXEXCLUSIVE 5
<Bytes> xsd:byte MININCLUSIVE 200
<Lengths> MINLENGTH 5 MAXLENGTH 3
<Values> [ :a :b ] AND [ :c ]
<Filtered> [ 1 2 3 ] AND xsd:string
<Negated> [ :x :y ] AND NOT [ :x :y ]
<Fine> [ :a :b ] AND [ :b :c ]
<AlsoFine> xsd:integer MININCLUSIVE 5 MAXINCLUSIVE 5`);
      expect(Object.keys(found)).to.have.members(["Types", "Kinds", "Range", "Bytes", "Lengths", "Values", "Filtered", "Negated"]);
      expect(found.Types).to.equal("a literal has one datatype, not both xsd:string and xsd:integer");
      expect(found.Negated).to.equal("every value of [:x :y] is excluded by NOT [:x :y]");
    });

    it("should count arcs: too few allowed, and none allowed by CLOSED", function () {
      const found = reasons(`
<Counts> { :a . {2} } AND { :a . ? }
<Closed> CLOSED { :a . } AND { :b . }
<Extra> EXTRA :p { :p [ 1 ] } AND { :p [ 2 ] }
<ExtraFine> EXTRA :p { :p [ 1 ] } AND EXTRA :p { :p [ 2 ] }
<Fine> { :a . {2} } AND { :a . {1,3} }`);
      expect(found).to.have.keys(["Counts", "Closed", "Extra"]);
      expect(found.Counts).to.equal("one of its shapes needs at least 2 :a and another allows at most 1");
      expect(found.Closed).to.equal("one of its shapes needs at least 1 :b and another allows none");
    });

    it("should follow references, and not call recursion unsatisfiable", function () {
      const found = reasons(`
<Bad> { :p [ 1 ] AND [ 2 ] }
<NeedsBad> { :r @<Bad> }
<MayHaveBad> { :r @<Bad> * }
<Loop> { :next @<Loop> }
<A> { :b @<Bb> } <Bb> { :a @<A> ; :dead @<Bad> }
<Literal> LITERAL AND { :a . }
<IriOk> IRI AND { :a LITERAL }`);
      expect(found).to.have.keys(["Bad", "NeedsBad", "A", "Bb", "Literal"]);
      expect(found.NeedsBad).to.equal(":Bad can't be satisfied: it needs :p, whose value can't be satisfied: no value satisfies [1] AND [2]");
      expect(found.A).to.match(/^:Bb can't be satisfied: it needs :dead, whose value can't be satisfied: :Bad can't be satisfied/);
      // B is said to fail for what is wrong in B, not for needing A, which needs B
      expect(found.Bb).to.equal(found.NeedsBad);
      expect(found.Literal).to.equal("a literal (LITERAL) has no :a, which :Literal needs");
    });

    it("should report a constraint nothing can match in a shape that is otherwise fine", function () {
      const found = Analysis.unsatisfiable(parse("<S> { :p [ 1 ] AND [ 2 ] ? ; :q . }"));
      expect(found.length).to.equal(1);
      expect(local(found[0].shape)).to.equal("S");
      expect(found[0].predicate).to.equal(B + "p");
      expect(found[0].reason).to.equal("no value satisfies [1] AND [2]");
    });

    it("should read EXTENDS, ABSTRACT and alternatives", function () {
      const found = reasons(`
<Base> { :p [ 1 ] }
<Two> EXTENDS @<Base> { :p [ 2 ] }
<Clash> @<Two> AND { :p . }
ABSTRACT <Lonely> { :q . }
ABSTRACT <Parent> { :q . }
<Child> EXTENDS @<Parent> { :r . }
<Or> { :p [ 1 ] AND [ 2 ] } OR { :p . }
<OneOf> { ( :p [ 1 ] AND [ 2 ] | :q . ) }
<BothDead> { ( :p [ 1 ] AND [ 2 ] | :q IRI AND LITERAL ) }
<NotEmpty> { :p NOT . }`);
      expect(found).to.have.keys(["Clash", "Lonely", "BothDead", "NotEmpty"]);
      expect(found.Clash).to.equal(":Two needs at least 2 :p and :Clash allows at most 1");
      expect(found.Lonely).to.equal("it is ABSTRACT and nothing that isn't extends it");
    });
  });

  describe("ambiguous", function () {
    it("should show two shapes one node satisfies, with the node", function () {
      const schema = parse("<S21> { :foo . ; :bar . ? }\n<S22> { :foo . ; :baz . ? }");
      const [pair] = Analysis.ambiguous(schema);
      expect([local(pair.a), local(pair.b), pair.status]).to.deep.equal(["S21", "S22", "ambiguous"]);
      expect(pair.witness.turtle).to.equal(`PREFIX : <${B}>\n\n:s21_1\n  :foo "string" .\n`);
      expect(pair.witness.shapeMap.map(p => local(p.shape))).to.deep.equal(["S21", "S22"]);
    });

    it("should say which shapes nothing can be both of, and why", function () {
      const schema = parse(`
<Cat> { :says [ "meow" ] }
<Dog> { :says [ "woof" ] }
<Pet> { :says . ; :name . }
<Rock> CLOSED { :mass . }`);
      const status = Analysis.ambiguous(schema).reduce(
        (acc, p) => Object.assign(acc, {[local(p.a) + "+" + local(p.b)]: p.status}), {});
      expect(status).to.deep.equal({
        "Cat+Dog": "distinct", "Cat+Pet": "ambiguous", "Cat+Rock": "distinct",
        "Dog+Pet": "ambiguous", "Dog+Rock": "distinct", "Pet+Rock": "distinct"});
      const catDog = Analysis.ambiguous(schema, [B + "Cat", B + "Dog"])[0];
      expect(catDog.reason).to.equal('no :says value suits :Cat and :Dog: no value satisfies ["meow"] AND ["woof"]');
    });
  });

  describe("synthesize", function () {
    const SCHEMA = `
<Person> {
  :name xsd:string {2} ;
  :age xsd:integer MININCLUSIVE 18 MAXINCLUSIVE 120 ;
  :knows @<Person> + ;
  :address @<Address> ;
  :code /^[A-Z]{3}-[0-9]+$/ ;
  :status [ :active :retired ] ;
  :nick xsd:string ?
}
<Address> CLOSED { :street xsd:string ; ( :zip xsd:string | :postcode xsd:string ) ; ^:address @<Person> }
<S51> { :foo @<S52> } <S52> { ^:bar @<S53> } <S53> { :bar . ; :baz . }`;

    it("should make data the validator accepts", function () {
      const made = Analysis.synthesizeAndVerify(parse(SCHEMA), [B + "Person"]);
      expect(made.problems).to.deep.equal([]);
      expect(made.conformant, JSON.stringify(made.verdicts.map(v => v.result))).to.equal(true);
      expect(made.turtle).to.equal(`PREFIX : <${B}>

:person1
  :knows :person1 ;
  :address :address1 ;
  :name "string", "string1" ;
  :age 18 ;
  :code "AAA-0" ;
  :status :active .

:address1
  :street "string" ;
  :zip "string" .
`);
      expect(made.queryMap).to.equal(`<${B}person1>@<${B}Person>`);
    });

    it("should make one graph for several shapes, sharing the nodes between them", function () {
      const made = Analysis.synthesizeAndVerify(parse(SCHEMA), [B + "S51", B + "S53"]);
      expect(made.conformant, JSON.stringify(made.verdicts.map(v => v.result))).to.equal(true);
      // S53's :bar is the arc S52 asked of it, not a second one
      expect(made.turtle).to.equal(`PREFIX : <${B}>

:s51_1
  :foo :s52_1 .

:s53_1
  :bar :s52_1 ;
  :baz "string" .
`);
      expect(made.shapeMap).to.deep.equal([{node: B + "s51_1", shape: B + "S51"}, {node: B + "s53_1", shape: B + "S53"}]);
    });

    it("should say what it could not make rather than make something else", function () {
      const made = Analysis.synthesizeAndVerify(parse("<S> { :p [ 1 ] AND [ 2 ] }\n<T> { :p . }"), [B + "S", B + "T", B + "Nope"]);
      expect(made.conformant).to.equal(false);
      expect(made.problems).to.deep.equal([
        "a node for :S can't be satisfied: it needs :p, whose value can't be satisfied: no value satisfies [1] AND [2]",
        ":Nope is not in the schema"]);
      expect(made.shapeMap.map(p => local(p.shape))).to.deep.equal(["T"]);
    });

    it("should make values for datatypes, facets, stems and languages", function () {
      const made = Analysis.synthesizeAndVerify(parse(`<S> {
  :int xsd:integer MINEXCLUSIVE 5 ; :dec xsd:decimal MININCLUSIVE 1.5 MAXINCLUSIVE 2.5 ; :dbl xsd:double ;
  :bool xsd:boolean ; :date xsd:date ; :dt xsd:dateTime ; :iri IRI ; :bnode BNODE ; :lit LITERAL MINLENGTH 8 ;
  :stem [ :a~ - :ax ] ; :lang [ @fr ] ; :langs [ @en~ - @en-US ] ; :lstem [ "abc"~ ] ;
  :two xsd:boolean {2} ; :neg xsd:negativeInteger ; :len xsd:string LENGTH 3 ; :not NOT [ "string" ] AND xsd:string
}`), [B + "S"]);
      expect(made.problems).to.deep.equal([]);
      expect(made.conformant, JSON.stringify(made.verdicts.map(v => v.result))).to.equal(true);
    });

    it("should build what a shape extends once, however it is reached", function () {
      const made = Analysis.synthesizeAndVerify(parse(`
<Top> CLOSED { :p [ "top" ] }
<Left> EXTENDS @<Top> CLOSED { :p [ "left" ] }
<Right> EXTENDS @<Top> CLOSED { :p [ "right" ] }
<Bottom> EXTENDS @<Left> EXTENDS @<Right> CLOSED { :p [ "bottom" ] }
ABSTRACT <Thing> { :id . }
<Widget> EXTENDS @<Thing> { :size . }`), [B + "Bottom", B + "Thing"]);
      expect(made.conformant, JSON.stringify(made.verdicts.map(v => v.result))).to.equal(true);
      expect(made.triples.filter(t => t.predicate === B + "p").map(t => t.object.value).sort())
        .to.deep.equal(["bottom", "left", "right", "top"]);
    });
  });

  describe("lean", function () {
    const schema = parse(`
start = @<A>
<A> { :b @<B> ; &<shared> }
<B> { :c @<C> OR @<D> }
<C> { $<shared> ( :x . ; :y @<E> ) }
<D> EXTENDS @<F> { }
<E> { } <F> { } <Unrelated> { :a @<A> }`);

    it("should keep the shapes asked for and what they depend on", function () {
      const leaned = Analysis.lean(schema, [B + "B"]);
      expect(leaned.kept.map(local)).to.deep.equal(["B", "C", "D", "E", "F"]);
      expect(leaned.added.map(local)).to.deep.equal(["C", "D", "E", "F"]);
      expect(leaned.schema.shapes.map(d => local(d.id))).to.deep.equal(["B", "C", "D", "E", "F"]);
      expect(leaned.schema).to.not.have.property("start");   // A went
      expect(leaned.schema._prefixes).to.equal(schema._prefixes);
    });

    it("should keep the shape an included triple expression is written in, and start", function () {
      const leaned = Analysis.lean(schema, [B + "A"]);
      expect(leaned.kept.map(local)).to.deep.equal(["A", "B", "C", "D", "E", "F"]);
      expect(leaned.schema.start).to.equal(B + "A");
    });

    it("should keep IMPORTs only while something is still undefined", function () {
      const imports = ShExParser.construct(B, {}, {index: true}).parse(`IMPORT <other>\n<A> { <p> @<Elsewhere> } <B> { }`);
      expect(Analysis.lean(imports, [B + "A"]).schema.imports).to.deep.equal([B + "other"]);
      expect(Analysis.lean(imports, [B + "A"]).undefined).to.deep.equal([B + "Elsewhere"]);
      expect(Analysis.lean(imports, [B + "B"]).schema).to.not.have.property("imports");
    });
  });

  describe("connect", function () {
    it("should find the path between two shapes, through a third", function () {
      const schema = parse("<S51> { :foo @<S52> } <S52> { ^:bar @<S53> } <S53> { :bar . ; :baz . }");
      const found = Analysis.connect(schema, [B + "S51", B + "S53"]);
      expect(found.connections.map(c => c.text)).to.deep.equal(["@:S51/:foo@:S52/^:bar@:S53"]);
      expect(found.additional.map(local)).to.deep.equal(["S52"]);
      expect(found.groups.map(g => g.map(local))).to.deep.equal([["S51", "S53"]]);
      // ...and from the other end, each arc the other way
      expect(Analysis.connect(schema, [B + "S53", B + "S51"]).connections.map(c => c.text))
        .to.deep.equal(["@:S53/:bar@:S52/^:foo@:S51"]);
    });

    it("should prefer the shortest way, through nested shapes and EXTENDS", function () {
      const schema = parse(`
<A> { :long @<M1> ; :short { :hop @<Z> } }
<M1> { :n @<M2> } <M2> { :n @<M3> } <M3> { :n @<Z> }
<Z> { } <Sub> EXTENDS @<Z> { } <Island> { }`);
      const found = Analysis.connect(schema, [B + "A", B + "Sub", B + "Island"]);
      expect(found.connections.map(c => c.text)).to.deep.equal(["@:A/:short/:hop@:Z/@:Sub"]);
      expect(found.connections[0].length).to.equal(2);
      expect(found.additional.map(local)).to.deep.equal(["Z"]);
      expect(found.groups.map(g => g.map(local))).to.deep.equal([["A", "Sub"], ["Island"]]);
    });

    it("should join several shapes with a tree, not every pair", function () {
      const schema = parse("<Hub> { :a @<A> ; :b @<Bb> ; :c @<C> } <A> { } <Bb> { } <C> { }");
      const found = Analysis.connect(schema, [B + "A", B + "Bb", B + "C"]);
      expect(found.connections.length).to.equal(2);
      expect(found.additional.map(local)).to.deep.equal(["Hub"]);
    });
  });

  describe("over the conformance suite", function () {
    const validationPath = findPath("validation");
    const manifestFile = validationPath && Path.join(validationPath, "manifest.jsonld");
    const haveCorpus = manifestFile && Fs.existsSync(manifestFile);
    let tests = [], schemas = new Map();

    before(async function () {
      if (!haveCorpus)
        return this.skip();
      this.timeout(120000);
      tests = JSON.parse(Fs.readFileSync(manifestFile, "utf8"))["@graph"][0].entries
        .filter(t => t.action.shape && t.action.schema);
      for (const t of tests) {
        const file = Path.resolve(validationPath, t.action.schema);
        if (!schemas.has(file))
          schemas.set(file, await ShExNode.load({shexc: [file]}, null, {index: true}).then(l => l.schema, () => null));
      }
    });

    it("should never call unsatisfiable a shape some test's data conforms to", function () {
      this.timeout(120000);
      const wrong = [];
      for (const t of tests) {
        const schema = schemas.get(Path.resolve(validationPath, t.action.schema));
        if (!schema || t["@type"] !== "sht:ValidationTest")
          continue;
        const analyzer = new Analysis.Analyzer(schema);
        analyzer.settle();
        const why = analyzer.whyNot(t.action.shape);
        if (why !== null)
          wrong.push(t.name + ": " + why);
      }
      expect(wrong).to.deep.equal([]);
    });

    it("should synthesize conformant data for most shapes, and never claim it for data that isn't", function () {
      this.timeout(300000);
      let conformant = 0, total = 0;
      for (const schema of schemas.values()) {
        if (!schema)
          continue;
        const analyzer = new Analysis.Analyzer(schema);
        analyzer.settle();
        for (const decl of schema.shapes || []) {
          if (analyzer.whyNot(decl.id) !== null)
            continue;
          total++;
          const made = Analysis.synthesizeAndVerify(schema, [decl.id], {analyzer});
          // `conformant` is the validator's word, so this is the check that
          // nothing between it and the report loses it
          if (made.conformant) {
            expect(made.verdicts.every(v => v.result.status === "conformant")).to.equal(true);
            conformant++;
          }
        }
      }
      expect(total).to.be.above(400);
      // 481 of 522 when this was written; what is left is RESTRICTS,
      // EXTENDS of a conjunction, EXTERNAL, and patterns the sampler
      // doesn't read
      expect(conformant / total, `${conformant} of ${total}`).to.be.above(0.9);
    });
  });
});
