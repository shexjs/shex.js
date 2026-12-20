/** The linter: its rules, its fixes, and its registry. */
"use strict";

const Fs = require("fs");
const Path = require("path");
const expect = require("chai").expect;
const ShExParser = require("@shexjs/parser");
const Lint = require("..");
const {lint, fix, applyEdits, applyFixes, EditConflict, Linter, linter, coreRules, SchemaSource, loadImports,
       parseShExC, nearMatches} = Lint;
const {main} = require("../lib/cli");

const P = "PREFIX : <http://a.example/>\nPREFIX xsd: <http://www.w3.org/2001/XMLSchema#>\n";
const Q = "PREFIX : <http://a.example/>\n";
const of = (text, rule, opts) => lint(text, opts).findings.filter(f => f.rule === rule);
/** apply a finding's first fix */
const fixed = (text, finding) => applyEdits(text, finding.fixes[0].edits);
const parses = text => ShExParser.construct("http://a.example/", {}, {}).parse(text);

describe("schema-lint", function () {

  describe("edits", function () {
    it("applies edits wherever they are given", function () {
      expect(applyEdits("abcdef", [{start: 4, end: 5, newText: "E"}, {start: 0, end: 1, newText: ""}, {start: 2, end: 2, newText: "-"}]))
        .to.equal("b-cdEf");
    });
    it("makes two insertions at one place in the order given", function () {
      expect(applyEdits("ab", [{start: 1, end: 1, newText: "1"}, {start: 1, end: 1, newText: "2"}])).to.equal("a12b");
    });
    it("refuses edits that overlap", function () {
      expect(() => applyEdits("abcdef", [{start: 0, end: 3, newText: ""}, {start: 2, end: 4, newText: ""}])).to.throw(EditConflict);
    });
    it("skips a fix that touches what an earlier fix touched", function () {
      const f = (rule, start, end) => ({rule, severity: "info", message: rule,
                                        fixes: [{title: rule, edits: [{start, end, newText: rule}], changesMeaning: false}]});
      const result = applyFixes("0123456789", [f("A", 0, 3), f("B", 2, 5), f("C", 6, 7)]);
      expect(result.text).to.equal("A345C789");
      expect(result.applied.map(x => x.rule)).to.deep.equal(["A", "C"]);
      expect(result.skipped.map(x => x.rule)).to.deep.equal(["B"]);
    });
  });

  describe("where things are written", function () {
    it("writes an IRI the way the schema would: by prefix, relative to its base, or whole", function () {
      const show = Lint.shower({"": "http://a.example/ns#", "ex": "http://a.example/"}, "file:///home/me/s.shex");
      expect(show("http://a.example/ns#p")).to.equal(":p");
      expect(show("http://a.example/Person")).to.equal("ex:Person");
      expect(show("file:///home/me/Person")).to.equal("<Person>");
      expect(show("file:///home/me/s.shex#Person")).to.equal("<#Person>");
      expect(show("file:///home/other/Person")).to.equal("<file:///home/other/Person>");
      // a file at the root is in a directory too; a base with no path is in none
      expect(Lint.shower({}, "file:///s.shex")("file:///Person")).to.equal("<Person>");
      expect(Lint.shower({}, "http://a.example")("http://b.example")).to.equal("<http://b.example>");
    });

    const text = P + "<S> EXTRA :a {\n  :p [ 1 ] * // :c \"x\" ;\n  ^:q @<T> ;\n  :r { :s . } {2,3} ;\n  :t xsd:string\n}\n<T> IRI\n";
    const schema = parseShExC(text, "http://a.example/s");
    const source = new SchemaSource(text, schema, "http://a.example/s");
    const tcs = schema.shapes[0].shapeExpr.expression.expressions;
    it("finds a constraint's predicate, value and cardinality", function () {
      const texts = tcs.map(tc => {
        const parts = source.constraintParts(tc);
        return [source.slice(parts.predicate), parts.value && source.slice(parts.value), parts.cardinality && parts.cardinality.text];
      });
      expect(texts).to.deep.equal([[":p", "[ 1 ]", "*"], ["^:q", "@<T>", null], [":r", "{ :s . }", "{2,3}"], [":t", "xsd:string", null]]);
    });
    it("rewrites a cardinality, or writes one where there was none", function () {
      const after = (i, min, max) => applyEdits(text, [source.setCardinality(tcs[i], min, max)]).split("\n")[3 + i].trim();
      expect(after(0, 1, -1)).to.equal(":p [ 1 ] + // :c \"x\" ;");
      expect(after(0, 1, 1)).to.equal(":p [ 1 ] // :c \"x\" ;");
      expect(after(1, 0, 1)).to.equal("^:q @<T> ? ;");
      expect(after(2, 0, -1)).to.equal(":r { :s . } * ;");
      expect(after(3, 2, 4)).to.equal(":t xsd:string {2,4}");
    });
    it("takes a constraint out with its separator", function () {
      const without = i => applyEdits(text, [source.removeConstraint(tcs[i])]);
      for (const i of [0, 1, 2, 3])
        expect(parses(without(i)).shapes[0].shapeExpr.expression.expressions.length, without(i)).to.equal(3);
    });
    it("finds declarations and references", function () {
      expect(source.slice(source.declaration("http://a.example/T"))).to.equal("<T> IRI");
      expect(source.references("http://a.example/T").map(r => source.slice(r))).to.deep.equal(["@<T>"]);
    });
  });

  describe("rules", function () {

    describe("syntax", function () {
      it("reports where the parser stopped", function () {
        const [f] = of(P + "<S> { :p . ; :q % }", "syntax");
        expect(f.severity).to.equal("error");
        expect(f.location.first_line).to.equal(3);
        expect(lint(P + "<S> { :p . ; :q % }").parsed).to.equal(false);
      });
      it("offers the `;` that would let the parser go on", function () {
        const text = P + "<S> {\n  :p xsd:string\n  :q . ;\n  :r .\n}\n";
        const [f] = of(text, "syntax");
        expect(f.message).to.match(/unexpected `:q`.*missing `;`/);
        expect(f.fixes[0].changesMeaning).to.equal(false);
        expect(fixed(text, f)).to.equal(P + "<S> {\n  :p xsd:string ;\n  :q . ;\n  :r .\n}\n");
      });
      it("offers nothing when no one token would do", function () {
        const [f] = of(P + "<S> { :p ; ; }", "syntax");
        expect(f.fixes).to.equal(undefined);
      });
      it("reports text the lexer can't cut up, too", function () {
        expect(of("<S> { <p> \"unterminated }", "syntax").length).to.equal(1);
      });
      it("is the only rule that runs on text that doesn't parse", function () {
        expect(lint("PREFIX unused: <http://a.example/>\n<S> { ").findings.map(f => f.rule)).to.deep.equal(["syntax"]);
      });
    });

    describe("unsatisfiable", function () {
      it("is an error when nothing can conform to a shape", function () {
        const [f] = of(P + "<S> { :p [ ] }", "unsatisfiable");
        expect(f.severity).to.equal("error");
        expect(f.message).to.match(/nothing can conform.*empty value set/);
        expect(f.range).to.deep.equal([P.length + 9, P.length + 12]);
      });
      it("is a warning when only part of a shape is dead", function () {
        const [f] = of(P + "<S> { ( :p [ ] | :q . ) }", "unsatisfiable");
        expect(f.severity).to.equal("warning");
        expect(f.message).to.match(/alternative can never be taken/);
      });
      it("says nothing of a schema that is fine", function () {
        expect(lint(P + "<S> { :p [ 1 ] ; :q xsd:string ? }").findings).to.deep.equal([]);
      });
      it("offers `.` for a value set with nothing in it, and for nothing else", function () {
        const p = "PREFIX : <http://a.example/>\n";
        const text = p + "<S> { ( :p [ ] | :q . ) ; :r [  ] ? }";
        const found = of(text, "unsatisfiable");
        expect(found.map(f => f.fixes[0].title)).to.deep.equal(["write `.`, which admits any value", "write `.`, which admits any value"]);
        expect(found.every(f => f.fixes[0].changesMeaning)).to.equal(true);
        const result = fix(text, {meaning: true});
        expect(result.text).to.equal(p + "<S> { ( :p . | :q . ) ; :r . ? }");
        expect(result.remaining).to.deep.equal([]);
        // a fix that changes what conforms is not taken unasked
        expect(fix(text).text).to.equal(text);
        // other ways of admitting nothing are not `[ ]`
        expect(of(P + "<S> { :p xsd:integer AND xsd:string }", "unsatisfiable")[0].fixes).to.equal(undefined);
      });
      it("leaves `[ ]` to a pack that knows what it was meant for there", function () {
        const text = P + "<S> { :p [ ] ? ; :q [ ] ? }";
        const mine = {name: "mine", rules: [], ruleOptions: {unsatisfiable: {anyValue: predicate => predicate !== "http://a.example/p"}}};
        expect(Lint.linter(mine).lint(text).findings.filter(f => f.rule === "unsatisfiable").map(f => !!f.fixes)).to.deep.equal([false, true]);
      });
    });

    describe("datatype-in-value-set", function () {
      it("finds a datatype where a value goes, and unwraps it", function () {
        const text = P + "<S> { :p [ xsd:dateTime ] ? }";
        const [f] = of(text, "datatype-in-value-set");
        expect(f.message).to.match(/admits only the IRI xsd:dateTime/);
        expect(f.fixes[0].changesMeaning).to.equal(true);
        expect(fixed(text, f)).to.equal(P + "<S> { :p xsd:dateTime ? }");
      });
      it("makes several datatypes alternatives", function () {
        const text = P + "<S> { :p [xsd:date xsd:dateTime] }";
        expect(fixed(text, of(text, "datatype-in-value-set")[0])).to.equal(P + "<S> { :p xsd:date OR xsd:dateTime }");
      });
      it("leaves a value set of other things alone", function () {
        expect(of(P + "<S> { :p [ :a xsd:string ] ; :q [ 1 ] }", "datatype-in-value-set")).to.deep.equal([]);
      });
    });

    describe("undefined-reference", function () {
      it("finds a reference to nothing, at each place it is written", function () {
        const found = of(P + "<S> { :p @<Missing> ; :q @<Missing> }", "undefined-reference");
        expect(found.map(f => f.location.first_column)).to.deep.equal([9, 25]);
        expect(found[0].severity).to.equal("error");
        expect(found[0].fixes).to.equal(undefined);
      });
      it("offers a shape whose name is nearly that", function () {
        const text = P + "<S> { :p @<Adress> ; :q @:Thing }\n<Address> { :street . }\n<http://b.example/Thing> { :x . }";
        const found = of(text, "undefined-reference");
        expect(found.map(f => f.fixes[0].title)).to.deep.equal(["refer to <Address>", "refer to <http://b.example/Thing>"]);
        expect(fixed(text, found[0])).to.contain(":p @<Address> ;");
        expect(found[0].fixes[0].changesMeaning).to.equal(true);
      });
      it("keeps quiet while an import hasn't been loaded", function () {
        const text = "IMPORT <http://a.example/other>\n" + P + "<S> { :p @<Elsewhere> }";
        expect(of(text, "undefined-reference")).to.deep.equal([]);
        const imported = [{url: "http://a.example/other", schema: parseShExC("<Elsewhere> IRI", "http://a.example/other")}];
        expect(of(text, "undefined-reference", {imported, url: "http://a.example/s"})).to.deep.equal([]);
        const empty = [{url: "http://a.example/other", schema: parseShExC("<Other> IRI", "http://a.example/other")}];
        expect(of(text, "undefined-reference", {imported: empty, url: "http://a.example/s"}).length).to.equal(1);
      });
      it("ranks near names", function () {
        expect(nearMatches("http://a.example/coin_denomination",
                           ["http://b.example/E485#coin_denomination", "http://a.example/coin", "http://a.example/coin_denominations"]))
          .to.deep.equal(["http://b.example/E485#coin_denomination", "http://a.example/coin_denominations"]);
      });
    });

    describe("datatype-is-a-shape", function () {
      it("finds a shape's name used as a datatype, and adds the @", function () {
        const text = P + "<S> { :p :T ; :q xsd:string }\n:T { :r . }";
        const [f] = of(text, "datatype-is-a-shape");
        expect(f.message).to.match(/:T is read as a datatype/);
        expect(fixed(text, f)).to.equal(P + "<S> { :p @:T ; :q xsd:string }\n:T { :r . }");
      });
      it("finds one whose namespace is wrong but whose name is a shape's", function () {
        const text = "PREFIX o: <http://a.example/other#>\n" + P + "<S> { :p o:T }\n:T { :r . }";
        expect(fixed(text, of(text, "datatype-is-a-shape")[0])).to.contain("<S> { :p @:T }");
      });
    });

    describe("unparenthesized-alternative", function () {
      it("finds a `|` loose among `;`s, and parenthesizes two constraints with one predicate", function () {
        const text = P + "<S> {\n  :a . ;\n  :p [ 1 ] + ;\n  | :p [ 2 ] ;\n  :b .\n}";
        const [f] = of(text, "unparenthesized-alternative");
        expect(f.message).to.match(/divides the whole shape.*:p before it and the :p after it/);
        const after = fixed(text, f);
        expect(after).to.equal(P + "<S> {\n  :a . ;\n  ( :p [ 1 ] +\n  | :p [ 2 ] ) ;\n  :b .\n}");
        const expr = parses(after).shapes[0].shapeExpr.expression;
        expect(expr.type).to.equal("EachOf");
        expect(expr.expressions.map(e => e.type)).to.deep.equal(["TripleConstraint", "OneOf", "TripleConstraint"]);
        expect(of(after, "unparenthesized-alternative")).to.deep.equal([]);
      });
      it("only says so when the two sides are about different things", function () {
        const [f] = of(P + "<S> { :a . ; :p . | :q . ; :b . }", "unparenthesized-alternative");
        expect(f.fixes).to.equal(undefined);
      });
      it("says nothing of plain alternatives or parenthesized ones", function () {
        expect(of(P + "<S> { :p . | :q . }\n<T> { :a . ; ( :p . ; :r . | :q . ) }\n<U> { ( :a . ; :p . | :q . ) }", "unparenthesized-alternative"))
          .to.deep.equal([]);
      });
      // the next five are shapes of published Wikidata entity schemas (E4, E21, E98)
      it("says nothing when each alternative has parentheses of its own", function () {
        const whole = P + "<S> {\n  ( :p [ 1 ] ; :p . * ) |\n  ( :p @<T> ; :p . * )\n}\n<T> { :q . }";
        expect(of(whole, "unparenthesized-alternative")).to.deep.equal([]);
        expect(of(P + "<S> { ( :a . ; :b . ) | ( :a . ; :b . ? ) | ( ( :a . ? ; :c . ) ; :b . ) }", "unparenthesized-alternative")).to.deep.equal([]);
        expect(of(P + "<S> { ( :a . ; :b . ) + | ( :c . ) ; }", "unparenthesized-alternative")).to.deep.equal([]);
      });
      it("finds the alternative that runs on after its parentheses, and parenthesizes the marked-off groups together", function () {
        const text = P + "<S> {\n  ( :p [ 1 ] ; :p . * ) |\n  ( :p @<T> ; :p . * ) ;\n  :name . ;\n  :age . ?\n}\n<T> { :q . }";
        const [f] = of(text, "unparenthesized-alternative");
        expect(f.message).to.match(/parenthesized groups beside it/);
        const after = fixed(text, f);
        expect(after).to.equal(P + "<S> {\n  ( ( :p [ 1 ] ; :p . * ) |\n  ( :p @<T> ; :p . * ) ) ;\n  :name . ;\n  :age . ?\n}\n<T> { :q . }");
        const expr = parses(after).shapes[0].shapeExpr.expression;
        expect([expr.type].concat(expr.expressions.map(e => e.type))).to.deep.equal(["EachOf", "OneOf", "TripleConstraint", "TripleConstraint"]);
        expect(of(after, "unparenthesized-alternative")).to.deep.equal([]);
      });
      it("and the one that began before them", function () {
        const text = P + "<S> {\n  :when . ;\n  ( :url IRI ) |   # reference URL\n  ( :in IRI )      # stated in\n}";
        const [f] = of(text, "unparenthesized-alternative");
        const after = fixed(text, f);
        expect(after).to.equal(P + "<S> {\n  :when . ;\n  ( ( :url IRI ) |   # reference URL\n  ( :in IRI ) )      # stated in\n}");
        expect(parses(after).shapes[0].shapeExpr.expression.expressions.map(e => e.type)).to.deep.equal(["TripleConstraint", "OneOf"]);
      });
      it("takes a run of marked-off groups as one choice", function () {
        const text = Q + "<S> { :a . ; ( :p . ) | ( :q . ) + | ( :r . ; :s . ) ; :b . }";
        const found = of(text, "unparenthesized-alternative");
        expect(found.length).to.equal(2);
        const after = fixed(text, found[0]);
        expect(after).to.equal(Q + "<S> { :a . ; ( ( :p . ) | ( :q . ) + | ( :r . ; :s . ) ) ; :b . }");
        const expr = parses(after).shapes[0].shapeExpr.expression;
        expect(expr.expressions.map(e => e.type)).to.deep.equal(["TripleConstraint", "OneOf", "TripleConstraint"]);
        expect(expr.expressions[1].expressions.length).to.equal(3);
        expect(fix(text, {meaning: true}).text).to.equal(after);
      });
      it("never pairs a constraint with one inside somebody's parentheses", function () {
        const [f] = of(P + "<S> { :a . ; ( :x . ; :p . ) | :p . ; :b . }", "unparenthesized-alternative");
        expect(f.fixes).to.equal(undefined);
        const [g] = of(P + "<S> { :a . ; ( :p . ) | :p . ; :b . }", "unparenthesized-alternative");
        expect(g.fixes).to.equal(undefined);
      });
    });

    describe("same-predicate-alternative", function () {
      const rule = "same-predicate-alternative";
      const body = text => text.slice(P.length);
      const collapsed = text => body(fix(P + text, {only: [rule]}).text);
      it("writes alternatives for one predicate as one constraint whose value is either", function () {
        const text = P + "<S> { :a . ; ( :p xsd:integer | :p xsd:string ) ; :b . }";
        const [f] = of(text, rule);
        expect(f.severity).to.equal("info");
        expect(f.message).to.equal("these alternatives are all :p: one constraint whose value is either says the same");
        expect(text.slice(f.range[0], f.range[1])).to.equal("( :p xsd:integer | :p xsd:string )");
        expect(f.fixes[0].title).to.equal("write one :p constraint, with OR");
        // it says the same, so it is taken without being asked for fixes that change what conforms
        expect(f.fixes[0].changesMeaning).to.equal(false);
        expect(collapsed("<S> { :a . ; ( :p xsd:integer | :p xsd:string ) ; :b . }")).to.equal("<S> { :a . ; :p xsd:integer OR xsd:string ; :b . }");
      });
      it("takes any number of them, shapes and references as well, and the `;` a careful author left", function () {
        expect(collapsed("<S> { ( :p xsd:integer | :p IRI ; | :p BNODE ; ) }")).to.equal("<S> { :p xsd:integer OR IRI OR BNODE }");
        expect(collapsed("<S> { ( ^:p { :q . } | ^:p @<S> AND IRI ) }")).to.equal("<S> { ^:p { :q . } OR @<S> AND IRI }");
        // a choice that is the whole shape has no parentheses to take away
        expect(collapsed("<S> { :p [ 1 ] | :p [ 2 ] }")).to.equal("<S> { :p [ 1 ] OR [ 2 ] }");
      });
      it("keeps the cardinality: the group's when each is once, theirs when the group is", function () {
        expect(collapsed("<S> { ( :p [ 1 ] | :p [ 2 ] ) + }")).to.equal("<S> { :p [ 1 ] OR [ 2 ] + }");
        expect(collapsed("<S> { ( :p [ 1 ] | :p [ 2 ] ) {2,3} ; :q . }")).to.equal("<S> { :p [ 1 ] OR [ 2 ] {2,3} ; :q . }");
        expect(collapsed("<S> { ( :p [ 1 ] ? | :p [ 2 ] ? ) }")).to.equal("<S> { :p [ 1 ] OR [ 2 ] ? }");
      });
      it("says so where one constraint admits more: a mix of alternatives that may each repeat", function () {
        const text = P + "<S> { ( :p [ 1 ] * | :p [ 2 ] * ) }";
        const [f] = of(text, rule);
        expect(f.message).to.match(/says nearly the same \(it also admits some of each/);
        expect(f.fixes[0].changesMeaning).to.equal(true);
        expect(collapsed("<S> { ( :p [ 1 ] * | :p [ 2 ] * ) }")).to.equal("<S> { ( :p [ 1 ] * | :p [ 2 ] * ) }");
        expect(body(fix(text, {only: [rule], meaning: true}).text)).to.equal("<S> { :p [ 1 ] OR [ 2 ] * }");
      });
      it("says nothing where there is no one constraint to write", function () {
        for (const text of [
          "<S> { ( :p [ 1 ] | :q [ 2 ] ) }",          // two predicates
          "<S> { ( :p [ 1 ] | ^:p [ 2 ] ) }",         // two directions
          "<S> { ( :p [ 1 ] | :p [ 2 ] ? ) }",        // cardinalities that differ
          "<S> { ( :p [ 1 ] * | :p [ 2 ] * ) ? }",    // a cardinality on each and on the group
          "<S> { ( :p [ 1 ] // :n 1\n | :p [ 2 ] ) }", // an annotation that belongs to one of them
          "<S> { ( :p [ 1 ] | ( :p [ 2 ] ; :q . ) ) }",
        ])
          expect(of(P + text, rule), text).to.deep.equal([]);
      });
      it("keeps the comments between the alternatives", function () {
        expect(collapsed("<S> {\n  ( :p { :q xsd:integer } ; # one way\n  | :p { :q . }  # another\n  ) ? ;\n  :r .\n}"))
          .to.equal("<S> {\n  :p { :q xsd:integer } OR # one way\n    { :q . } ? # another\n   ;\n  :r .\n}");
        expect(parses(P + collapsed("<S> {\n  ( :p { :q xsd:integer } ; # one way\n  | :p { :q . }  # another\n  ) ? ;\n  :r .\n}")).shapes.length).to.equal(1);
      });
      it("follows the parentheses unparenthesized-alternative puts in", function () {
        const p = "PREFIX : <http://a.example/>\n";
        // (fix goes round until nothing more is offered: first the parentheses, then this)
        const result = fix(p + "<S> {\n  :a . ;\n  :p [ 1 ] ;\n  | :p [ 2 ] ;\n  :b .\n}", {meaning: true});
        expect(result.applied.map(f => f.rule)).to.deep.equal(["unparenthesized-alternative", "same-predicate-alternative"]);
        expect(result.text).to.equal(p + "<S> {\n  :a . ;\n  :p [ 1 ] OR [ 2 ] ;\n  :b .\n}");
      });
    });

    describe("unused-prefix", function () {
      it("finds a prefix nothing uses and removes its line", function () {
        const text = "PREFIX a: <http://a.example/>\nPREFIX b: <http://b.example/>\nPREFIX c: <http://c.example/>\n<S> { a:p @c:T }\nc:T IRI\n";
        const [f] = of(text, "unused-prefix");
        expect(f.severity).to.equal("info");
        expect(fixed(text, f)).to.equal("PREFIX a: <http://a.example/>\nPREFIX c: <http://c.example/>\n<S> { a:p @c:T }\nc:T IRI\n");
      });
    });

    describe("format", function () {
      it("is off unless asked for", function () {
        expect(of("<S>{<p> .}", "format")).to.deep.equal([]);
        const [f] = of("<S>{<p> .}", "format", {rules: {format: "warning"}});
        expect(f.severity).to.equal("warning");
        expect(fixed("<S>{<p> .}", f)).to.equal("<S> { <p> . }\n");
      });
    });
  });

  describe("settings", function () {
    it("turns a rule off, or reports it at another severity", function () {
      const text = Q + "<S> { :p [ ] }";
      expect(lint(text, {rules: {unsatisfiable: "off"}}).findings).to.deep.equal([]);
      expect(lint(text, {rules: {unsatisfiable: "info"}}).findings[0].severity).to.equal("info");
    });
    it("orders findings by where they are", function () {
      const found = lint("PREFIX u: <http://u.example/>\n" + P + "<S> { :p [ xsd:string ] ; :q [ ] }").findings;
      expect(found.map(f => f.rule)).to.deep.equal(["unused-prefix", "datatype-in-value-set", "unsatisfiable"]);
    });
  });

  describe("packs", function () {
    const pack = {name: "house", rules: [{
      id: "house/no-closed", description: "we don't write CLOSED", severity: "warning",
      check: ctx => ctx.tokens.filter(t => t.kind === "word" && t.text === "CLOSED").map(t => ({
        message: "CLOSED", range: [t.start, t.end],
        fixes: [{title: "open it", edits: [{start: t.start, end: t.end + 1, newText: ""}], changesMeaning: true}],
      })),
    }]};
    it("adds a pack's rules beside the core's", function () {
      const mine = linter(pack);
      expect(mine.packs).to.deep.equal(["core", "house"]);
      const found = mine.lint(Q + "<S> CLOSED { :p [ ] }").findings;
      expect(found.map(f => f.rule)).to.deep.equal(["house/no-closed", "unsatisfiable"]);
      // and the module's own linter is none the wiser
      expect(lint(Q + "<S> CLOSED { :p . }").findings).to.deep.equal([]);
    });
    it("lets a pack replace a rule", function () {
      const quiet = new Linter().use(coreRules).use({name: "quiet", rules: [
        {id: "unsatisfiable", description: "", severity: "info", check: () => []}]});
      expect(quiet.lint(Q + "<S> { :p [ ] }").findings).to.deep.equal([]);
    });
  });

  describe("fix", function () {
    const text = "PREFIX u: <http://u.example/>\n" + P + "<S> {\n  :p [ xsd:string ]\n  :q . ;\n  :r @<Missin>\n}\n<Missing> IRI\n";
    it("applies what changes no meaning, round after round", function () {
      const result = fix(text);
      expect(result.applied.map(f => f.rule)).to.deep.equal(["syntax", "unused-prefix"]);
      expect(result.remaining.map(f => f.rule)).to.deep.equal(["datatype-in-value-set", "undefined-reference"]);
      expect(result.text).to.equal(P + "<S> {\n  :p [ xsd:string ] ;\n  :q . ;\n  :r @<Missin>\n}\n<Missing> IRI\n");
    });
    it("applies the rest when told to", function () {
      const result = fix(text, {meaning: true});
      expect(result.remaining).to.deep.equal([]);
      expect(result.text).to.equal(P + "<S> {\n  :p xsd:string ;\n  :q . ;\n  :r @<Missing>\n}\n<Missing> IRI\n");
    });
    it("applies only the rules named", function () {
      expect(fix(text, {only: ["syntax"]}).applied.map(f => f.rule)).to.deep.equal(["syntax"]);
    });
  });

  // E466 as published: it doesn't parse, and once it does there is more.
  describe("a schema from the wild", function () {
    const dir = Path.join(__dirname, "fixtures");
    const url = "https://www.wikidata.org/wiki/Special:EntitySchemaText/E466";
    const text = Fs.readFileSync(Path.join(dir, "E466.shex"), "utf8");
    const read = async ref => {
      const m = /Special:EntitySchemaText\/(E\d+)$/.exec(ref);
      if (!m) throw new Error("not in the fixtures: " + ref);
      return Fs.readFileSync(Path.join(dir, m[1] + ".shex"), "utf8");
    };

    it("stops at the missing `;`", function () {
      const found = lint(text, {url}).findings;
      expect(found.map(f => [f.rule, f.location.first_line])).to.deep.equal([["syntax", 50]]);
    });

    it("loads imports, and what they import", async function () {
      const schema = parseShExC(fix(text, {url}).text, url);
      const {imported, failed} = await loadImports(schema, read, url);
      expect(failed).to.deep.equal([]);
      expect(imported.map(i => i.url)).to.deep.equal(["https://www.wikidata.org/wiki/Special:EntitySchemaText/E485"]);
      const none = await loadImports(schema, async () => { throw new Error("offline"); }, url);
      expect(none.failed).to.deep.equal([{url: imported[0].url, error: "offline"}]);
    });

    it("then finds the dead alternatives, the datatypes in brackets and the loose bars", async function () {
      const parsing = fix(text, {url, only: ["syntax"]}).text;
      const {imported} = await loadImports(parseShExC(parsing, url), read, url);
      const tally = {};
      for (const f of lint(parsing, {url, imported}).findings)
        tally[f.rule] = (tally[f.rule] || 0) + 1;
      expect(tally).to.deep.equal({
        "unused-prefix": 2,
        "datatype-in-value-set": 2,
        "datatype-is-a-shape": 1,
        "unsatisfiable": 5,
        "unparenthesized-alternative": 6,
      });
    });

    it("and with every fix taken, leaves what needs a person", async function () {
      const {imported} = await loadImports(parseShExC(fix(text, {url, only: ["syntax"]}).text, url), read, url);
      const result = fix(text, {url, imported, meaning: true});
      expect(parses(result.text).shapes.length).to.equal(2);
      expect(result.text).to.match(/ps:P12949 @<coin_denomination> /);
      const tally = {};
      for (const f of result.remaining)
        tally[f.rule] = (tally[f.rule] || 0) + 1;
      // (the five `[ ]` are `.` now: satisfiable, and still for a person to say what was meant)
      expect(result.text).not.to.match(/\[\s*\]/);
      expect(tally).to.deep.equal({"unparenthesized-alternative": 3});
    });

    describe("shex-lint", function () {
      const run = async (argv, files = {}) => {
        const out = [], err = [], written = {};
        const code = await main(argv, {
          out: t => out.push(t), err: t => err.push(t),
          read: async ref => ref in files ? files[ref] : read(ref),
          write: (path, t) => { written[path] = t; },
          load: name => { if (name === "house") return {lintRules: {name: "house", rules: []}}; throw new Error("Cannot find module " + name); },
        });
        return {code, out: out.join("\n"), err: err.join("\n"), written};
      };
      it("reports, and exits 1 for an error", async function () {
        const r = await run(["coin.shex"], {"coin.shex": text});
        expect(r.code).to.equal(1);
        expect(r.out).to.match(/^coin\.shex\n {2}50:18 +error +unexpected `pq:P518`.*\(syntax\)\n {6}fix: add the missing `;`\n {2}1 error, 0 warnings, 0 info$/);
        expect(r.written).to.deep.equal({});
      });
      it("--fix writes the schema back, and exits 0 when no error is left", async function () {
        const r = await run(["--fix", "coin.shex"], {"coin.shex": text});
        expect(r.code).to.equal(0);
        expect(Object.keys(r.written)).to.deep.equal(["coin.shex"]);
        expect(r.out).to.match(/3 fixed, 0 errors, 14 warnings, 0 info/);
        expect(() => parses(r.written["coin.shex"])).not.to.throw();
      });
      it("--format -o - prints the layout and keeps the report apart", async function () {
        const r = await run(["--format", "-o", "-", "s.shex"], {"s.shex": Q + "<S>{:p [ ]}"});
        expect(r.out).to.equal(Q + "<S> { :p [ ] }");
        expect(r.err).to.match(/nothing can conform/);
        expect(r.code).to.equal(1);
      });
      it("--json is the findings as data", async function () {
        const r = await run(["--json", "--rule", "unsatisfiable=warning", "s.shex"], {"s.shex": Q + "<S>{:p [ ]}"});
        const json = JSON.parse(r.out);
        expect(json.findings.map(f => [f.rule, f.severity])).to.deep.equal([["unsatisfiable", "warning"]]);
        expect(r.code).to.equal(0);
      });
      it("--plugin adds a module's rules, and says when it can't", async function () {
        expect((await run(["--plugin", "house", "--list-rules"])).out).to.match(/^syntax +error/);
        const r = await run(["--plugin", "nowhere", "s.shex"]);
        expect(r.code).to.equal(2);
        expect(r.err).to.match(/can't load plug-in nowhere/);
      });
      it("exits 2 for a command it can't run", async function () {
        expect((await run(["--bogus"])).code).to.equal(2);
        expect((await run([])).code).to.equal(2);
        expect((await run(["missing.shex"])).code).to.equal(2);
      });
    });
  });
});
