/** unsatisfiable, held to unsatisfiable-cases.yaml: that the report is
 * about the syntax a schema was written in (each finding's place, culprits
 * and causes are compared as *text*, cut from the schema by the locations
 * the report gives), and that one unsatisfiable thing is found however it
 * is spelled.  The file says what each section means. */
"use strict";

const Fs = require("fs");
const Path = require("path");
const expect = require("chai").expect;
const Yaml = require("js-yaml");
const N3 = require("n3");
const ShExParser = require("@shexjs/parser");
const ShExNode = require("@shexjs/node")({rdfjs: N3});
const Analysis = require("..");

const B = "http://a.example/";
const PREFIXES = `PREFIX : <${B}>\nPREFIX xsd: <http://www.w3.org/2001/XMLSchema#>\nBASE <${B}>\n`;
const CASES = Yaml.load(Fs.readFileSync(Path.join(__dirname, "unsatisfiable-cases.yaml"), "utf8"));
const local = iri => iri.replace(B, "");
const oneLine = text => text.trim().replace(/\s*\n\s*/g, " ⏎ ");

/** the report, with every place in it replaced by {shape, text} */
function report (body) {
  const text = PREFIXES + body;
  const schema = ShExParser.construct(B, {}, {index: true}).parse(text);
  const quote = where => {
    expect(where.location, `${local(where.shape)}/${where.path.join("/")} has a location`).to.be.an("object");
    return {shape: local(where.shape), text: Analysis.excerpt(text, where.location)};
  };
  const cause = c => c === undefined ? [] : [{kind: c.kind, culprits: c.culprits.map(quote)}, ...cause(c.cause)];
  return Analysis.unsatisfiable(schema).map(f => Object.assign(
    {shape: local(f.shape), effect: f.effect, kind: f.kind, reason: f.reason, at: quote(f.at).text,
     culprits: f.culprits.map(quote), because: cause(f.cause)},
    f.inContext ? {inContext: true} : {},
    f.predicate ? {predicate: local(f.predicate)} : {},
    // and the place by path: it has to lead to the expression reported
    {resolves: Analysis.resolve(schema, f.at) === f.expr}));
}

/** {shape, text} from the file's "text" (in the finding's own declaration) or {shape, text} */
const places = (list, shape) => list.map(c => typeof c === "string" ? {shape, text: c} : c);
const sorted = list => list.map(c => `${c.shape}: ${c.text}`).sort();

describe("@shexjs/plugin-analysis unsatisfiable, by the cases file", function () {

  describe("one unsatisfiable thing, however it is written", function () {
    for (const family of CASES.families)
      describe(family.name, function () {
        for (const spelling of family.spellings)
          it(oneLine(spelling), function () {
            const found = report(spelling).filter(f => f.shape === "S" && f.effect === "declaration");
            expect(found.length, "findings that <S> can't be satisfied: " + JSON.stringify(report(spelling), null, 1)).to.equal(1);
            const bottom = found[0].because.length ? found[0].because[found[0].because.length - 1] : found[0];
            expect(bottom.kind, found[0].reason).to.equal(family.comesDownTo);
            if (family.atoms)
              expect(bottom.culprits.map(c => c.text).sort()).to.deep.equal(family.atoms.slice().sort());
            expect(found[0].resolves, "the path leads to the expression").to.equal(true);
          });
      });
  });

  describe("near misses that can be satisfied", function () {
    for (const schema of CASES.satisfiable)
      it(oneLine(schema), function () {
        expect(report(schema).map(f => `${f.shape} ${f.effect}: ${f.reason}`)).to.deep.equal([]);
        // and to be sure of it: the validator accepts data made for it
        const made = Analysis.synthesizeAndVerify(ShExParser.construct(B, {}, {index: true}).parse(PREFIXES + schema), [B + "S"]);
        if (made.problems.length === 0)
          expect(made.conformant, made.turtle).to.equal(true);
      });
  });

  describe("the report, tied to the text", function () {
    for (const c of CASES.findings)
      it(c.name, function () {
        const found = report(c.schema);
        expect(found.map(f => `${f.shape} ${f.effect} ${f.kind}`), JSON.stringify(found, null, 1))
          .to.deep.equal(c.expect.map(e => `${e.shape} ${e.effect} ${e.kind}`));
        c.expect.forEach((e, i) => {
          const f = found[i];
          if (e.at !== undefined)
            expect(f.at, "at").to.equal(e.at);
          if (e.culprits !== undefined)
            expect(sorted(f.culprits), "culprits").to.deep.equal(sorted(places(e.culprits, e.shape)));
          if (e.because !== undefined)
            expect(f.because.map(b => ({kind: b.kind, culprits: sorted(b.culprits)})), "because")
              .to.deep.equal(e.because.map(b => ({kind: b.kind, culprits: sorted(places(b.culprits, e.shape))})));
          expect(f.predicate, "predicate").to.equal(e.predicate);
          expect(!!f.inContext, "inContext").to.equal(!!e.inContext);
          expect(f.resolves, "the path leads to the expression").to.equal(true);
        });
      });
  });

  describe("across IMPORTs", function () {
    it("should say which document each culprit is written in", async function () {
      const main = Path.join(__dirname, "imports/main.shex");
      const base = Path.join(__dirname, "imports/base.shex");
      const loaded = await ShExNode.load({shexc: [main]}, null, {index: true});
      const [finding] = Analysis.unsatisfiable(loaded.schema).filter(f => local(f.shape) === "S");
      expect(finding.kind).to.equal("arc-value");
      const quoted = finding.culprits.map(c => {
        const file = c.location.filename.replace(/^file:\/\//, "");
        return `${Path.basename(file)}: ${Analysis.excerpt(Fs.readFileSync(file, "utf8"), c.location)}`;
      });
      expect(quoted.sort()).to.deep.equal(["base.shex: :p [1]", "main.shex: :p [2]"]);
      expect(Path.basename(finding.at.location.filename)).to.equal("main.shex");
      expect(Analysis.excerpt(Fs.readFileSync(main, "utf8"), finding.at.location)).to.equal("@<A> AND { :p [2] }");
      expect([main, base].every(Fs.existsSync)).to.equal(true);
    });
  });
});
