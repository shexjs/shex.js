/** The formatter: it may move whitespace and nothing else. */
"use strict";

const Fs = require("fs");
const Path = require("path");
const expect = require("chai").expect;
const ShExParser = require("@shexjs/parser");
const {format, lex, FormatError} = require("..");
const findPath = require("../../shex-cli/test/findPath.js");

const parse = text => JSON.stringify(
  ShExParser.construct("http://a.example/base/", {}, {}).parse(text),
  (key, value) => key.startsWith("_") ? undefined : value);
// a comment's trailing spaces are whitespace too
const significant = text => lex(text).map(t => t.kind === "comment" ? t.text.trimEnd() : t.text);

describe("schema-lint format", function () {

  describe("layout", function () {
    const cases = [
      ["a shape that fits stays on a line",
       "<S>{:p .;:q .}", "<S> { :p . ; :q . }\n"],
      ["a shape that doesn't fit gets a constraint to a line",
       "<S> { :aaaaaaaaaaaaaaaaaaaaaaaa xsd:string ; :bbbbbbbbbbbbbbbbbbbbbbbbbbbb xsd:integer ; :cccccccccccccccccc . }",
       "<S> {\n  :aaaaaaaaaaaaaaaaaaaaaaaa xsd:string ;\n  :bbbbbbbbbbbbbbbbbbbbbbbbbbbb xsd:integer ;\n  :cccccccccccccccccc .\n}\n"],
      ["a shape the author spread out stays spread out",
       "<S> {\n :p . ;\n      :q .\n}", "<S> {\n  :p . ;\n  :q .\n}\n"],
      ["only the group that doesn't fit breaks",
       "<S> { :p { :aaaaaaaaaaaaaaaaaaaa . ; :bbbbbbbbbbbbbbbbbbbb . ; :cccccccccccccccccccc . ; :dddddddddddddddd . } ; :q [ 1 2 ] }",
       "<S> {\n  :p {\n    :aaaaaaaaaaaaaaaaaaaa . ;\n    :bbbbbbbbbbbbbbbbbbbb . ;\n    :cccccccccccccccccccc . ;\n    :dddddddddddddddd .\n  } ;\n  :q [ 1 2 ]\n}\n"],
      ["alternatives line up under their parenthesis",
       "<S> {\n(:p . ; :q .\n | :r .)+\n}", "<S> {\n  ( :p . ;\n    :q .\n  | :r .\n  ) +\n}\n"],
      ["alternatives that fit stay on a line",
       "<S> { (:p . | :q .) ; :r . }", "<S> { ( :p . | :q . ) ; :r . }\n"],
      ["one space inside brackets, none before a comma",
       "<S> {:p [1  2   3]{2 , 3}}", "<S> { :p [ 1 2 3 ] {2 , 3} }\n"],
      ["cardinality and semicolon stand apart",
       "<S> { :p .*; :q @<T>?; :r .+ }", "<S> { :p . * ; :q @<T> ? ; :r . + }\n"],
      ["...or don't, when asked",
       "<S> { :p . * ; :q @<T> ? }", "<S> { :p .*; :q @<T>? }\n", {spaceBeforeSemicolon: false, spaceBeforeCardinality: false}],
      ["blank lines: one is kept, more are one",
       "PREFIX : <http://a.example/>\n\n\n\n<S> { :p . }\n<T> { :q . }\n", "PREFIX : <http://a.example/>\n\n<S> { :p . }\n<T> { :q . }\n"],
      ["a comment keeps its line, at the indentation of what it is above",
       "<S> {\n      # the p\n :p . ;   # one\n   :q .\n}", "<S> {\n  # the p\n  :p . ;  # one\n  :q .\n}\n"],
      ["a comment at the end of a line doesn't force the line to break",
       "<S> { :p [ 1 2 3 ] ; # a long comment that would not fit in eighty columns if it were counted, which it is not\n :q . }",
       "<S> {\n  :p [ 1 2 3 ] ;  # a long comment that would not fit in eighty columns if it were counted, which it is not\n  :q .\n}\n"],
      ["a language tag stays on its string, and a tag standing apart stays apart",
       "<S> { :p [ \"a\"@en  @fr ] }", "<S> { :p [ \"a\"@en @fr ] }\n"],
      ["a stem's tilde stays on its IRI",
       "<S> { :p [ <http://a.example/v>~ - <http://a.example/v1> ] }", "<S> { :p [ <http://a.example/v>~ - <http://a.example/v1> ] }\n"],
      ["annotations and semantic actions keep the line the author gave them",
       "<S> { :p .\n // :label \"p\"\n   %<http://a.example/act>{ print(s) %} ; :q . }",
       "<S> {\n  :p .\n    // :label \"p\"\n    %<http://a.example/act>{ print(s) %} ;\n  :q .\n}\n"],
      ["indentation is as wide as asked",
       "<S> {\n:p {\n:q .\n}\n}", "<S> {\n    :p {\n        :q .\n    }\n}\n", {indent: 4}],
      ["a narrower page breaks sooner",
       "<S> { :ppppppppp . ; :qqqqqqqqq . }", "<S> {\n  :ppppppppp . ;\n  :qqqqqqqqq .\n}\n", {printWidth: 30}],
      ["a comment after an opening bracket is about what follows",
       "<S> {\n  (   # optionally\n   :p . ; :q .\n  ) ?\n}", "<S> {\n  (\n    # optionally\n    :p . ;\n    :q .\n  ) ?\n}\n"],
      ["an empty schema is empty", "  \n\n", ""],
    ];
    for (const [title, from, to, opts] of cases)
      it(title, function () {
        expect(format(from, opts)).to.equal(to);
        expect(format(to, opts)).to.equal(to);
      });

    it("says so when brackets don't pair", function () {
      expect(() => format("<S> { :p . ")).to.throw(FormatError, /unclosed \{ at line 1/);
      expect(() => format("<S> { :p . ) }")).to.throw(FormatError, /unmatched \)/);
    });
  });

  // Every schema of the conformance suite: the same tokens come out as went
  // in, the schema means what it meant, and formatting again changes nothing.
  describe("the shexTest schemas", function () {
    const dir = findPath("schemas");
    const files = Fs.readdirSync(dir).filter(f => f.endsWith(".shex"));
    it("found the corpus", function () {
      expect(files.length).to.be.above(400);
    });
    it("keeps every token, the meaning, and its own output", function () {
      this.timeout(60000);
      const wrong = [];
      for (const file of files) {
        const text = Fs.readFileSync(Path.join(dir, file), "utf8");
        let before;
        try { before = parse(text); } catch (e) { continue; } // not this parser's ShExC
        const once = format(text);
        // (joined: `@ :S` and `@:S` are one reference, in two tokens or one)
        if (significant(once).join("") !== significant(text).join("")) wrong.push(`${file}: tokens changed`);
        else if (parse(once) !== before) wrong.push(`${file}: meaning changed`);
        else if (format(once) !== once) wrong.push(`${file}: not stable`);
        else if (/[ \t]$/m.test(once) || /\n\n\n/.test(once) || !once.endsWith("\n")) wrong.push(`${file}: stray whitespace`);
      }
      expect(wrong).to.deep.equal([]);
    });
  });

  describe("a schema from the wild", function () {
    const text = Fs.readFileSync(Path.join(__dirname, "fixtures/E466.shex"), "utf8");
    it("formats text that doesn't parse, as long as its brackets pair", function () {
      const out = format(text);
      expect(significant(out)).to.deep.equal(significant(text));
      expect(format(out)).to.equal(out);
      expect(out).to.match(/^  # instance of\n  p:P31 \{ ps:P31 \[ wd:Q41207 \] \} ;$/m);
      // no tabs, and every line indented by a multiple of two
      expect(out).not.to.match(/\t/);
      expect(out.split("\n").filter(l => (/^ */.exec(l)[0].length % 2) === 1)).to.deep.equal([]);
    });
  });
});
