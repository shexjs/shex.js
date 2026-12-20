/** Parser knobs that no ShExC document can reach.
 *
 * shexTest says what a ShExC document means; these are shex.js's own choices
 * about what to do when it means something twice, and about parsing with no
 * base to resolve against.  duplicateShape is on a menu in all four webapps
 * ("abort | replace | ignore"), so every branch here is a click away.
 *
 * The ShExC-level halves of the same question -- that a duplicate label is an
 * error at all, and that a label can't be both a shape and a triple
 * expression -- live in shexTest as 1dotDuplicateShapeLabel,
 * 1dotDuplicateProductionLabel and 1ProductionShapeCollision.
 */
"use strict";

const {expect} = require("chai");
const ShExParser = require("@shexjs/parser");

const BASE = "http://a.example/";
const S1 = BASE + "S1", S2 = BASE + "S2", T1 = BASE + "T1";
const p1 = BASE + "p1", p2 = BASE + "p2";

const DUP_SHAPE = `<${S1}> { <${p1}> . }
<${S1}> { <${p2}> . }
`;
const DUP_PRODUCTION = `<${S1}> { $<${T1}> <${p1}> . }
<${S2}> { $<${T1}> <${p2}> . }
`;

const parse = (text, options) =>
  ShExParser.construct(BASE, null, Object.assign({index: true}, options))
    .parse(text, BASE, undefined, "ParserOptions-test");

const predicateOf = shapeDecl => shapeDecl.shapeExpr.expression.predicate;

describe("parser options", function () {

  describe("duplicateShape", function () {

    it("should abort on a second declaration of a shape label", function () {
      expect(() => parse(DUP_SHAPE)).to.throw(/S1 already defined/);
    });

    it("should abort on a second declaration of a triple expression label", function () {
      expect(() => parse(DUP_PRODUCTION)).to.throw(/T1 already defined/);
    });

    /* "replace" used to drop the id and leave the location on the
     * declaration it had just replaced, which made the surviving shape
     * unfindable by label -- the one thing a shape label is for. */
    it("should let the later declaration win, id and all, on \"replace\"", function () {
      const schema = parse(DUP_SHAPE, {duplicateShape: "replace"});
      expect(schema.shapes.length).to.equal(1);
      expect(schema.shapes[0].id, "still says which label it is").to.equal(S1);
      expect(predicateOf(schema.shapes[0]), "the second declaration").to.equal(p2);
      expect(Object.keys(schema._index.shapeExprs)).to.deep.equal([S1]);
      expect(schema._locations[S1].first_line, "points at the second declaration")
        .to.equal(2);
    });

    it("should keep the first declaration on \"ignore\"", function () {
      const schema = parse(DUP_SHAPE, {duplicateShape: "ignore"});
      expect(schema.shapes.length).to.equal(1);
      expect(schema.shapes[0].id).to.equal(S1);
      expect(predicateOf(schema.shapes[0]), "the first declaration").to.equal(p1);
      expect(schema._locations[S1].first_line).to.equal(1);
    });

    it("should take either duplicate triple expression without complaint", function () {
      ["replace", "ignore"].forEach(duplicateShape => {
        const schema = parse(DUP_PRODUCTION, {duplicateShape});
        expect(Object.keys(schema._index.tripleExprs), duplicateShape).to.deep.equal([T1]);
        expect(schema.shapes.map(s => s.id), duplicateShape).to.deep.equal([S1, S2]);
      });
    });
  });

  describe("with no base", function () {

    /* A schema read from a string nobody can name has nothing to resolve
     * against, so relative references stay relative rather than being
     * resolved against "undefined". */
    it("should leave a relative reference alone", function () {
      const schema = ShExParser.construct(null, null, {})
            .parse("<S1> { <p1> . }", null, undefined, "no-base");
      expect(schema.shapes[0].id).to.equal("S1");
      expect(predicateOf(schema.shapes[0])).to.equal("p1");
    });
  });

  describe("_setBase", function () {

    it("should change what later parses resolve against", function () {
      const parser = ShExParser.construct(BASE, null, {});
      parser._setBase("http://b.example/");
      const schema = parser.parse("<S1> { <p1> . }");
      expect(schema.shapes[0].id).to.equal("http://b.example/S1");
      expect(predicateOf(schema.shapes[0])).to.equal("http://b.example/p1");
    });

    /* More than one recoverable error is collected and reported together,
     * each line naming the document it came from. */
    it("should name the document in a multi-error report", function () {
      const parser = ShExParser.construct(BASE, null, {});
      parser._setBase("http://b.example/doc");
      let caught = null;
      try {
        parser.parse(`<S1> {
  undeclared1:p1 . ;
  undeclared2:p2 .
}
`);
      } catch (e) { caught = e; }
      expect(caught, "two unknown prefixes is two errors").to.exist;
      expect(caught.errors.length).to.equal(2);
      expect(caught.message).to.include("2 parser errors:");
      expect(caught.message).to.include("http://b.example/doc");
      expect(caught.message).to.include('unknown prefix "undeclared1:"');
      expect(caught.message).to.include('unknown prefix "undeclared2:"');
      expect(caught.message, "with a line and column for each")
        .to.match(/line: 2, column: \d+/).and.to.match(/line: 3, column: \d+/);
      expect(caught.parsed, "and what it did manage to parse").to.exist;
    });
  });

  // Where each shape expression is written: what a tool that reasons about a
  // schema quotes when it says which part it means.  (_exprLocations is the
  // triple constraints, and is read as exactly those.)
  describe("_shapeExprLocations", function () {
    const text = `PREFIX : <${BASE}>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
<${S1}> { :q [1] } OR { :p [ 1 ] } AND NOT { :p [ 2 ] }
<${S2}> CLOSED EXTRA :a { :a xsd:integer MININCLUSIVE 5
     MAXEXCLUSIVE 9 ; :b LITERAL AND NOT ["x"] ; :c @<${S1}> OR IRI /^a/ }
<S3> @<${S1}> AND { }
`;
    const lines = text.split("\n");
    const written = l => l.first_line === l.last_line
          ? lines[l.first_line - 1].slice(l.first_column, l.last_column)
          : [lines[l.first_line - 1].slice(l.first_column), ...lines.slice(l.first_line, l.last_line - 1),
             lines[l.last_line - 1].slice(0, l.last_column)].join("\n");
    const schema = parse(text);
    const at = expr => written(schema._shapeExprLocations.get(expr));

    it("should give the extent of each shape, node constraint, AND, OR and NOT", function () {
      const or = schema.shapes[0].shapeExpr;
      expect(at(or)).to.equal("{ :q [1] } OR { :p [ 1 ] } AND NOT { :p [ 2 ] }");
      expect(at(or.shapeExprs[0])).to.equal("{ :q [1] }");
      expect(at(or.shapeExprs[0].expression.valueExpr)).to.equal("[1]");
      const and = or.shapeExprs[1];
      expect(at(and)).to.equal("{ :p [ 1 ] } AND NOT { :p [ 2 ] }");
      expect(at(and.shapeExprs[1])).to.equal("NOT { :p [ 2 ] }");
      expect(at(and.shapeExprs[1].shapeExpr)).to.equal("{ :p [ 2 ] }");
    });

    it("should start a shape at its CLOSED or EXTRA, and span lines", function () {
      const shape = schema.shapes[1].shapeExpr;
      expect(at(shape)).to.match(/^CLOSED EXTRA :a \{ :a xsd:integer[^]*IRI \/\^a\/ \}$/);
      const [a, b, c] = shape.expression.expressions;
      expect(at(a.valueExpr)).to.equal("xsd:integer MININCLUSIVE 5\n     MAXEXCLUSIVE 9");
      expect(at(b.valueExpr)).to.equal('LITERAL AND NOT ["x"]');
      expect(at(b.valueExpr.shapeExprs[1])).to.equal('NOT ["x"]');
      expect(at(c.valueExpr)).to.equal(`@<${S1}> OR IRI /^a/`);
      expect(at(c.valueExpr.shapeExprs[1])).to.equal("IRI /^a/");
    });

    it("should give an empty shape a place, and a reference none of its own", function () {
      const and = schema.shapes[2].shapeExpr;
      expect(at(and)).to.equal(`@<${S1}> AND { }`);
      expect(at(and.shapeExprs[1])).to.equal("{ }");
      // a reference is a string: _sourceMap has where each is written, by label
      expect(typeof and.shapeExprs[0]).to.equal("string");
      expect(schema._sourceMap.get(S1).map(written)).to.deep.equal([`@<${S1}>`, `@<${S1}>`]);
    });

    it("should leave the triple constraints to _exprLocations", function () {
      expect([...schema._exprLocations.keys()].every(e => e.type === "TripleConstraint")).to.equal(true);
      expect([...schema._shapeExprLocations.keys()].some(e => e.type === "TripleConstraint")).to.equal(false);
    });
  });

  // The generated parser builds its tables in its constructor, 175 KB of
  // code.  Run for every parser it turns hot, and V8's Maglev (Node 26)
  // freezes the process for seconds while it compiles it: see newJisonParser
  // in src/shex-parser.ts.
  describe("the generated parse tables", function () {

    it("should be built once and shared by every parser", function () {
      const a = ShExParser.construct(BASE, null, {});
      const b = ShExParser.construct(BASE + "other/", {p: BASE}, {});
      for (const table of ["symbols_", "terminals_", "productions_", "table", "defaultActions"]) {
        expect(a[table], table).to.be.an.instanceof(Object);
        expect(a[table], table).to.equal(b[table]);
      }
    });

    it("should leave each parser its own lexer, base and prefixes", function () {
      const a = ShExParser.construct(BASE, null, {});
      const b = ShExParser.construct(BASE + "other/", {p: BASE + "ns#"}, {});
      expect(a.lexer).not.to.equal(b.lexer);
      expect(b.parse("<S> { p:p1 . }").shapes[0].id).to.equal(BASE + "other/S");
      expect(a.parse("<S> { <p1> . }").shapes[0].id).to.equal(S1.replace(/1$/, ""));
      expect(() => a.parse("<S> { p:p1 . }")).to.throw(/Unknown prefix/i);
    });
  });
});
