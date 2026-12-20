/** Every pair in examples/manifest.yaml passes the static checks (doc/iteration-scopes.md
 * §2.7) with the entry's static variables declared: what `shexmap-check` would say before
 * any data.  Warnings (bindings the output never reads) are allowed; errors are not.
 */
"use strict";

const expect = require("chai").expect;
const Fs = require("fs");
const Path = require("path");
const JsYaml = require("js-yaml");
const {analyse} = require("../lib/analysis");
const {textOf} = require("../../../tools/manifest-runner");
const {parseSchema, shapeOf} = require("./manifestHelpers.js");

const examplesDir = Path.join(__dirname, "../examples");

describe("examples manifest: static checks", function () {
  for (const entry of JsYaml.load(Fs.readFileSync(Path.join(examplesDir, "manifest.yaml"), "utf8"))) {
    it(entry.schemaLabel + "(" + entry.dataLabel + ") analyses without errors", function () {
      const report = analyse(parseSchema(textOf(entry, "schema", examplesDir)), parseSchema(textOf(entry, "outputSchema", examplesDir)),
                             {staticVars: Object.keys(entry.staticVars || {}), inputStart: shapeOf(entry.queryMap), outputStart: shapeOf(entry.outputShapeMap)});
      expect(report.errors).to.deep.equal([]);
    });
  }
});
