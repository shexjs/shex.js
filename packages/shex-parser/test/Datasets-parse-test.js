"use strict";
// ShEx over RDF datasets (doc/graphs-tterms.md): parsing GRAPH before a
// shape atom and before a property, graph expressions, IN, CONTAINS and
// the reifier block.  The `graphs` branch this grew from put GRAPH only
// between a property and its value; that spelling still parses, and now
// means a ShapeGraph value.

const {expect} = require("chai");
const ShExParser = require("..");

const base = "http://a.example/";
const parse = text => ShExParser.construct(base, {ex: "http://ex.example/#"}).parse(text);
const shapeExpr = text => JSON.parse(JSON.stringify(parse(text).shapes[0].shapeExpr));
const firstTC = text => {
  const e = shapeExpr(text).expression;
  return e.type === "TripleConstraint" ? e : e.expressions[0];
};

describe("ShExC datasets: GRAPH before a property", function () {
  it("should put the graph on the triple constraint, resolved against the base", function () {
    const tc = firstTC("<#S1> { GRAPH <CardCatalog> ^ex:manages @<#entry> ; ex:foo LITERAL }");
    expect(tc.inverse).to.equal(true);
    expect(tc.graph).to.equal(base + "CardCatalog");
    expect(tc.valueExpr).to.equal(base + "#entry");
  });

  it("should take every graph expression there", function () {
    expect(firstTC("<#S> { GRAPH TERM ex:p . }").graph).to.deep.equal({type: "GraphTerm"});
    expect(firstTC("<#S> { graph default ex:p . }").graph).to.deep.equal({type: "GraphDefault"});
    expect(firstTC("<#S> { GRAPH ( CURRENT UNION <g> UNION NAMED ) ex:p . }").graph).to.deep.equal(
      {type: "GraphUnion", graphs: [{type: "GraphCurrent"}, base + "g", {type: "GraphNamed"}]});
    expect(firstTC("<#S> { GRAPH ( ( <a> INTERSECT <b> ) MINUS ALL ) ex:p . }").graph).to.deep.equal(
      {type: "GraphDifference", graphs: [{type: "GraphIntersection", graphs: [base + "a", base + "b"]}, {type: "GraphAll"}]});
  });

  it("should refuse two operators in one pair of parentheses", function () {
    expect(() => parse("<#S> { GRAPH ( <a> UNION <b> MINUS <c> ) ex:p . }")).to.throw(/Parse error/);
    expect(() => parse("<#S> { GRAPH ( <a> UNION <b> INTERSECT <c> ) ex:p . }")).to.throw(/Parse error/);
  });

  it("should leave unmodified constraints without a graph member", function () {
    expect(firstTC("<#S> { <p> . }")).to.not.have.property("graph");
  });
});

describe("ShExC datasets: GRAPH before a shape atom", function () {
  it("should wrap a declaration's shape in a ShapeGraph", function () {
    expect(shapeExpr("<#P> GRAPH <people> { ex:name LITERAL }")).to.deep.equal({
      type: "ShapeGraph", graph: base + "people",
      shapeExpr: {type: "Shape", expression: {type: "TripleConstraint", predicate: "http://ex.example/#name",
                                              valueExpr: {type: "NodeConstraint", nodeKind: "literal"}}}});
  });

  it("should make GRAPH after a property part of the value", function () {
    const tc = firstTC("<#G> { ex:chromosome GRAPH TERM @<#chr> * }");
    expect(tc).to.not.have.property("graph");
    expect(tc.valueExpr).to.deep.equal({type: "ShapeGraph", graph: {type: "GraphTerm"}, shapeExpr: base + "#chr"});
    expect(firstTC("<#P> { ex:knows graph fragment @<#P> * }").valueExpr.graph).to.deep.equal({type: "GraphFragment"});
  });

  it("should bind as tightly as NOT", function () {
    // GRAPH <g> @<#A> AND @<#B> is (GRAPH <g> @<#A>) AND @<#B>
    const and = shapeExpr("<#S> GRAPH <g> @<#A> AND @<#B>");
    expect(and.type).to.equal("ShapeAnd");
    expect(and.shapeExprs[0]).to.deep.equal({type: "ShapeGraph", graph: base + "g", shapeExpr: base + "#A"});
    expect(and.shapeExprs[1]).to.equal(base + "#B");
    const not = shapeExpr("<#S> NOT GRAPH <g> CLOSED { }");
    expect(not.type).to.equal("ShapeNot");
    expect(not.shapeExpr.type).to.equal("ShapeGraph");
    expect(not.shapeExpr.shapeExpr).to.deep.equal({type: "Shape", closed: true});
  });

  it("should give `GRAPH TERM .` the empty shape it stands for", function () {
    expect(firstTC("<#S> { ex:data GRAPH TERM . }").valueExpr)
      .to.deep.equal({type: "ShapeGraph", graph: {type: "GraphTerm"}, shapeExpr: {type: "Shape"}});
  });
});

describe("ShExC datasets: IN, CONTAINS and reifier blocks", function () {
  it("should parse IN with a shape expression and its own cardinality", function () {
    const tc = firstTC("<#S> { ex:name LITERAL + IN [ <official>~ ] {2,} IN { ex:source IRI } ? }");
    expect(tc.min).to.equal(1);
    expect(tc.graphs).to.deep.equal([
      {type: "GraphNameConstraint", min: 2, max: -1,
       shapeExpr: {type: "NodeConstraint", values: [{type: "IriStem", stem: base + "official"}]}},
      {type: "GraphNameConstraint", min: 0, max: 1,
       shapeExpr: {type: "Shape", expression: {type: "TripleConstraint", predicate: "http://ex.example/#source",
                                               valueExpr: {type: "NodeConstraint", nodeKind: "iri"}}}}]);
  });

  it("should read `IN <g>` as `IN [ <g> ]`: a graph name is never a datatype", function () {
    expect(firstTC("<#S> { ex:nick LITERAL * IN <forum> }").graphs).to.deep.equal(
      [{type: "GraphNameConstraint", shapeExpr: {type: "NodeConstraint", values: [base + "forum"]}}]);
  });

  it("should parse CONTAINS as a triple constraint with no predicate", function () {
    const shape = shapeExpr("<#C> EXTRA CONTAINS { GRAPH <g> CONTAINS <<( IRI ex:treats IRI )>> + ; CONTAINS . }");
    expect(shape.extraContents).to.equal(true);
    const [first, second] = shape.expression.expressions;
    expect(first).to.deep.equal({
      type: "TripleConstraint", contents: true, graph: base + "g", min: 1, max: -1,
      valueExpr: {type: "TripleTermConstraint", predicate: "http://ex.example/#treats",
                  subject: {type: "NodeConstraint", nodeKind: "iri"}, object: {type: "NodeConstraint", nodeKind: "iri"}}});
    expect(second).to.deep.equal({type: "TripleConstraint", contents: true});
  });

  it("should keep EXTRA CONTAINS beside EXTRA with properties", function () {
    const shape = shapeExpr("<#C> EXTRA ex:p EXTRA CONTAINS CLOSED { ex:p . }");
    expect(shape).to.include({extraContents: true, closed: true});
    expect(shape.extra).to.deep.equal(["http://ex.example/#p"]);
  });

  it("should parse reifier blocks and NONASSERTED", function () {
    const tc = firstTC("<#S> { NONASSERTED ex:knows IRI {| ex:since . ; ex:by IRI |} + {| |} ? }");
    expect(tc.asserted).to.equal(false);
    expect(tc.reifiers).to.have.length(2);
    expect(tc.reifiers[0]).to.include({type: "ReifierConstraint", min: 1, max: -1});
    expect(tc.reifiers[0].shapeExpr.expression.type).to.equal("EachOf");
    expect(tc.reifiers[1]).to.deep.equal({type: "ReifierConstraint", shapeExpr: {type: "Shape"}, min: 0, max: 1});
    expect(firstTC("<#S> { ASSERTED ex:knows IRI }")).to.not.have.property("asserted");
  });
});

describe("ShExC datasets: the new words", function () {
  it("should stay usable as prefixed-name parts", function () {
    const schema = parse(`<#S> { ex:GRAPH ex:TERM ; ex:IN ex:FRAGMENT ; ex:CONTAINS ex:ALL ;
  ex:UNION ex:MINUS ; ex:DEFAULT ex:NAMED ; ex:CURRENT ex:INTERSECT }`);
    const tcs = schema.shapes[0].shapeExpr.expression.expressions;
    expect(tcs.map(tc => tc.predicate.replace(/.*#/, ""))).to.deep.equal(
      ["GRAPH", "IN", "CONTAINS", "UNION", "DEFAULT", "CURRENT"]);
    expect(tcs.map(tc => tc.valueExpr.datatype.replace(/.*#/, ""))).to.deep.equal(
      ["TERM", "FRAGMENT", "ALL", "MINUS", "NAMED", "INTERSECT"]);
  });

  it("should not shadow a prefix that starts like one", function () {
    const withPrefixes = ShExParser.construct(base, {in: "http://in.example/", all: "http://all.example/", graph: "http://g.example/"});
    const tc = withPrefixes.parse("<#S> { in:p all:dt IN graph:g }").shapes[0].shapeExpr.expression;
    expect(tc.predicate).to.equal("http://in.example/p");
    expect(tc.valueExpr.datatype).to.equal("http://all.example/dt");
    expect(tc.graphs[0].shapeExpr.values).to.deep.equal(["http://g.example/g"]);
  });
});

describe("ShExC datasets: the writer", function () {
  const roundTrip = (text, done, check) => {
    const schema = parse(text);
    new (require("@shexjs/writer"))({base, prefixes: {ex: "http://ex.example/#"}})
      .writeSchema(schema, (error, written) => {
        if (error) return done(error);
        try {
          expect(JSON.parse(JSON.stringify(parse(written))), written).to.deep.equal(JSON.parse(JSON.stringify(schema)));
          if (check) check(written);
          done();
        } catch (e) { done(e); }
      });
  };

  it("should round-trip GRAPH in both positions", function (done) {
    roundTrip(`
<#S1> { GRAPH <CardCatalog> ^ex:manages @<#entry> ; ex:c GRAPH TERM @<#chr> ; ex:k GRAPH FRAGMENT @<#P> ? }
<#P> GRAPH ( CURRENT UNION <shared> ) CLOSED { ex:name LITERAL }
<#Q> NOT GRAPH NAMED ( IRI OR @<#P> ) AND GRAPH DEFAULT GRAPH ALL .`, done, written => {
      expect(written).to.include("GRAPH <CardCatalog> ^");
      expect(written).to.include("GRAPH TERM @<#chr>");
      expect(written).to.include("GRAPH ( CURRENT UNION <shared> ) CLOSED");
    });
  });

  it("should round-trip IN, CONTAINS, reifier blocks and NONASSERTED", function (done) {
    roundTrip(`
<#S> EXTRA CONTAINS {
  GRAPH TERM CONTAINS NOT <<( . ex:phone . )>> * ;
  NONASSERTED ^ex:p GRAPH ( <a> MINUS ( <b> INTERSECT <c> INTERSECT DEFAULT ) ) @<#T> +
    {| ex:since . ; ex:by IRI |} ? IN <g> IN { ex:source IRI } * // ex:a 1
}
<#T> { ex:q . IN IRI {2,} }`, done, written => {
      expect(written).to.include("EXTRA CONTAINS {");
      expect(written).to.include("NONASSERTED ^");
      expect(written).to.include("IN [<g>]");
    });
  });
});
