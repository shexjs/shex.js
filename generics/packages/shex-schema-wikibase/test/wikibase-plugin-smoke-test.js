/** The Wikibase packs on the app page (doc/plugins.md): a plugin with no
 * screen of its own, which leaves a rule pack and an idiom pack where the
 * lint and repair plugins look for them.  Here a manifest entry names all
 * three, which is how a reader meets them.
 */
"use strict";

const TEST_browser = require("../../shex-cli/test/testGate.js")("TEST_browser");

const Path = require("path");
const expect = require("chai").expect;
let Harness;

const {testPort} = require("../../../tools/testPorts");
require("../../../tools/testServer")
  .startServer(
    [ { url: `http://localhost:${testPort(9999)}/shex.js/`,
        fromDir: Path.join(__dirname, "../../..") }
    ]
  );

const PAGE = "packages/shex-webapp/doc/shex.html";
const MANIFEST = "../../shex-schema-wikibase/examples/manifest.yaml";
const WIKIBASE_ID = "http://shex.io/extensions/SchemaWikibase/";

if (!TEST_browser) {
  console.warn("Skipping wikibase-plugin-smoke-tests; to activate these tests, set environment variable TEST_browser=true");
} else {
  Harness = require("../../shex-webapp/test/harness");

  ["?editors=1", "?editors=textarea"].forEach(editors =>
    describe(`shex.html${editors}, with a manifest entry that names the lint, repair and Wikibase plugins`, function () {
      this.timeout(30000);
      let dom, $, shared;

      before(async function () {
        ({dom, $, shared} = await Harness.boot(PAGE, editors + "&manifestURL=" + encodeURIComponent(MANIFEST)));
        await Harness.pick($, shared, "a coin, as entity schemas are written", "a coin, as a Wikibase writes one");
      });

      after(function () { if (dom) dom.window.close(); });

      async function press (id) {
        $("#" + id).trigger("click");
        await shared.promise;
      }

      const schema = () => shared.app.Caches.inputSchema.selection.val();
      const rules = () => $("#lintReport .finding[data-rule]").map((i, f) => $(f).attr("data-rule")).get();

      it("should load the three, and leave its packs for the other two", function () {
        expect(dom.window.ShExPlugins.all().map(e => e.label)).to.deep.equal(["Lint", "Repair", "Wikibase rules"]);
        expect(dom.window.ShExWebApp.SchemaPacks.map(p => p.name)).to.deep.equal(["wikibase"]);
        // it has no screen of its own
        expect($("#screens > .screen[data-plugin]").map((i, s) => $(s).attr("data-plugin")).get())
          .to.deep.equal(["http://shex.io/extensions/SchemaLint/", "http://shex.io/extensions/SchemaRepair/"]);
      });

      it("should repair with the linter's Wikibase rules vetting the result", async function () {
        await press("repairSchema");
        expect(shared.app.resultsTabStatus("repairReport").text()).to.equal("0 of 1 reference node conformed; 1 does after 1 change");
        expect($("#repairReport .finding[data-kind='round 1'] .title").text()).to.equal("make psn:P2067 optional");
        // what the repairer didn't need to change, the Wikibase rules still say of the result
        expect($("#repairReport .finding[data-kind=lint]").length).to.equal(2);
      });

      it("should lint what the repairer made, while that is the schema that is up", async function () {
        expect($("#schemaTabs button[aria-selected=true]").text()).to.equal("repaired");
        await press("lintSchema");
        expect(shared.app.resultsTabStatus("lintReport").text()).to.equal("2 findings in the repaired schema");
        // (the third, the repairer mended: it made the normalized value optional)
        expect(rules()).to.deep.equal(["wikibase/statement-value-cardinality", "wikibase/qualifier-outside-statement"]);
        // thrown away, for the linter to start from the schema as it is written
        $("#schemaTabs .closeTab").trigger("click");
        await shared.promise;
      });

      it("should lint with the Wikibase rules, fix what they find, and the coin then conforms", async function () {
        await press("lintSchema");
        expect($("#lintReport .packs").text()).to.equal("rules: core, wikibase");
        expect(rules()).to.deep.equal(["wikibase/statement-value-cardinality", "wikibase/derived-triple-required",
                                       "wikibase/qualifier-outside-statement"]);
        await Harness.validate($, shared);
        expect($("#fixedMap .pair.fails").length, "fails as written").to.equal(1);
        await press("lintFixAll");
        expect(shared.app.resultsTabStatus("lintReport").text())
          .to.equal("3 fixes applied (some change which data conforms: read the linted schema); nothing left");
        // in the linted schema, until that is made the schema
        expect(schema()).to.not.contain("    psn:P2067 IRI ?\n");
        expect(shared.app.schemaRevisions.textOf("linted")).to.contain("    ps:P2067 xsd:decimal ? ;\n    psn:P2067 IRI ?\n");
        await press("lintUse");
        expect(schema()).to.contain("    ps:P2067 xsd:decimal ? ;\n    psn:P2067 IRI ?\n");
        // the qualifier is in the statement it qualifies
        expect(schema()).to.contain("    ps:P186 [ wd:Q1090 wd:Q897 ] ; pq:P518 IRI ?\n  } + ;");
        await Harness.validate($, shared);
        expect($("#fixedMap .pair.passes").length, "conforms once fixed").to.equal(1);
      });

      it("should take its rules back out when unloaded", async function () {
        await shared.app.unloadPlugin(WIKIBASE_ID);
        expect(dom.window.ShExWebApp.SchemaPacks.map(p => p.name)).to.deep.equal([]);
        await press("lintSchema");
        expect($("#lintReport .packs").text()).to.equal("rules: core");
        expect(rules()).to.deep.equal([]);
      });
    }));
}
