/** Runs test/staged/manifest.yaml: entries in the examples-manifest format, staged for
 * examples/.  Each conformant entry is checked the way the examples suites check theirs
 * (Map-test: validate and compare the binding tree; ThreadedMaterializer-test: materialize
 * the expected bindings and compare the graph), plus: the graph materialized from the
 * bindings validation produced, and a clean static analysis of the pair.
 */
"use strict";

const expect = require("chai").expect;
const Fs = require("fs");
const Path = require("path");
const JsYaml = require("js-yaml");
const RdfJs = require("n3");
const ShExTerm = require("@shexjs/term");
const ShExUtil = require("@shexjs/util");
const {ShExValidator, resultMapToShapeExprTest} = require("@shexjs/validator");
const {ctor: RdfJsDb} = require("@shexjs/neighborhood-rdfjs");
const {graphEquals, graphToString} = require("./graphEquals.js");
const Mapper = require("..")({rdfjs: RdfJs, Validator: ShExValidator});
const {ThreadedMaterializer} = require("../lib/ThreadedMaterializer");
const {bindingTree} = require("../lib/bindingTree");
const {analyse} = require("../lib/analysis");
const {textOf} = require("../../../tools/manifest-runner");
const {parseSchema, parseTurtle, nodeOf, shapeOf, withoutBnodeLabels} = require("./manifestHelpers.js");

const TESTS = "TESTS" in process.env ? process.env.TESTS.split(/\|/) : null;
const stagedDir = Path.join(__dirname, "staged");

describe("staged examples manifest", function () {
  const manifest = JsYaml.load(Fs.readFileSync(Path.join(stagedDir, "manifest.yaml"), "utf8"));

  for (const entry of manifest) {
    const label = entry.schemaLabel + "(" + entry.dataLabel + ")";
    if (TESTS !== null && !TESTS.find(pat => label.indexOf(pat) !== -1 || label.match(RegExp(pat))))
      continue;

    describe(label, function () {
      // the keys the examples suites rely on, so integration is a move
      it("has what the examples suites read", function () {
        for (const key of ["schemaLabel", "dataLabel", "queryMap", "outputShapeMap", "status", "expectedBindingsURL", "expectedOutputDataURL"])
          expect(entry, key).to.have.property(key);
        expect(textOf(entry, "schema", stagedDir), "schema").to.be.a("string");
        expect(textOf(entry, "data", stagedDir), "data").to.be.a("string");
        expect(textOf(entry, "outputSchema", stagedDir), "outputSchema").to.be.a("string");
        expect(entry.status).to.equal("conformant");
      });

      const inputSchema = parseSchema(textOf(entry, "schema", stagedDir));
      const outputSchema = parseSchema(textOf(entry, "outputSchema", stagedDir));
      const data = parseTurtle(textOf(entry, "data", stagedDir));
      const expectedBindings = JSON.parse(Fs.readFileSync(Path.join(stagedDir, entry.expectedBindingsURL), "utf8"));
      const expectedOutput = parseTurtle(Fs.readFileSync(Path.join(stagedDir, entry.expectedOutputDataURL), "utf8"));
      const statics = entry.staticVars || {};
      const root = nodeOf(entry.outputShapeMap);
      let produced = null;

      it("validates the data and binds " + entry.expectedBindingsURL, function () {
        const validator = new ShExValidator(inputSchema, RdfJsDb(data), {noCache: true});
        Mapper.register(validator, {ShExTerm, ShExUtil});
        const res = resultMapToShapeExprTest(validator.validateShapeMap([{node: nodeOf(entry.queryMap), shape: shapeOf(entry.queryMap) || ShExValidator.Start}]));
        expect(res.errors || [], "validation").to.deep.equal([]);
        produced = bindingTree(res);
        expect(withoutBnodeLabels(produced)).to.deep.equal(withoutBnodeLabels(expectedBindings));
      });

      it("materializes " + entry.expectedBindingsURL + " to " + entry.expectedOutputDataURL, function () {
        for (const [what, bindings] of [["expected bindings", expectedBindings], ["produced bindings", produced || expectedBindings]]) {
          const got = new RdfJs.Store();
          got.addQuads(new ThreadedMaterializer(outputSchema, {staticVars: statics}).materialize(bindings, root, shapeOf(entry.outputShapeMap)));
          expect(graphEquals(got, expectedOutput)).to.equal(true, what + " got:\n" + graphToString(got) + "\nexpected:\n" + graphToString(expectedOutput));
        }
      });

      it("passes the static checks", function () {
        const report = analyse(inputSchema, outputSchema, {staticVars: Object.keys(statics), inputStart: shapeOf(entry.queryMap), outputStart: shapeOf(entry.outputShapeMap)});
        expect(report.errors).to.deep.equal([]);
      });
    });
  }
});
