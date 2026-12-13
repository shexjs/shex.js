/** A schema's IMPORTs on the page (ShExSchemaImports): a schema that says
 * `IMPORT <parties.shex>` gets a tab for that document beside its own, and
 * the IMPORT goes on resolving against where the schema *is* -- not against
 * the BASE the schema declares further down -- after the pane is edited.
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
const MANIFEST = "../../shex-schema-analysis/examples/manifest.yaml";

if (!TEST_browser) {
  console.warn("Skipping schema-imports-tests; to activate these tests, set environment variable TEST_browser=true");
} else {
  Harness = require("./harness");

  ["?editors=1", "?editors=textarea"].forEach(editors =>
    describe(`shex.html${editors} with a schema that IMPORTs`, function () {
      this.timeout(20000);
      let dom, $, shared, errors;

      before(async function () {
        ({dom, $, shared, errors} = await Harness.boot(PAGE, editors + "&manifestURL=" + encodeURIComponent(MANIFEST)));
      });
      after(function () { if (dom) dom.window.close(); });

      async function open (schemaLabel) {
        const li = $("#inputSchema .manifest li").filter((i, l) => $(l).text() === schemaLabel);
        if (!li.hasClass("selected")) {
          li.trigger("click");
          await shared.promise;
        }
        await shared.app.schemaImports.refresh();
      }
      const tabs = () => $("#schemaTabs button").map((i, b) => $(b).text()).get();

      it("should show no tabs for a schema that imports nothing", async function () {
        await open("shapes to ask about");
        expect($("#schemaTabs").length).to.equal(0);
        expect(shared.app.schemaImports.docs).to.deep.equal([]);
      });

      it("should show a tab for each imported document, read-only", async function () {
        await open("an order, importing its parties");
        expect(tabs()).to.deep.equal(["schema", "parties.shex"]);
        const [doc] = shared.app.schemaImports.docs;
        expect(doc.url).to.match(/shex-schema-analysis\/examples\/parties\.shex$/);
        expect(doc.error).to.equal(null);
        expect(doc.schema.shapes.map(d => d.id)).to.deep.equal(
          ["http://a.example/Customer", "http://a.example/Supplier", "http://a.example/Address"]);
        expect(shared.app.schemaImports.documentOf("http://a.example/Address")).to.equal(doc.url);
        expect(shared.app.schemaImports.documentOf("http://a.example/Order")).to.equal("");
        // the schema's own document is up until the other tab is pressed
        expect($("#schemaDocument").hasClass("showingImport")).to.equal(false);
        $("#schemaTabs button").eq(1).trigger("click");
        expect($("#schemaDocument").hasClass("showingImport")).to.equal(true);
        expect($("#schemaTabs button").eq(1).attr("aria-selected")).to.equal("true");
        const showing = $("#schemaDocument > .importedSchema.showing");
        expect(showing.attr("data-url")).to.equal(doc.url);
        if (editors === "?editors=textarea")
          expect(showing.find("textarea").prop("readonly")).to.equal(true);
        $("#schemaTabs button").eq(0).trigger("click");
        expect($("#schemaDocument").hasClass("showingImport")).to.equal(false);
      });

      it("should validate against the imported shapes", async function () {
        $("#inputData .passes li").first().trigger("click");
        await shared.promise;
        // (the entry names the analysis plugin, which is neither here nor there)
        $("#validate").trigger("click");
        await shared.promise;
        expect($("#fixedMap .pair a").first().text()).to.equal("✓");
      });

      it("should go on resolving the IMPORT against the schema's location once the pane is edited", async function () {
        // the schema says BASE <http://a.example/> below its IMPORT; a
        // re-parse used to start from that base, and looked for
        // http://a.example/parties.shex
        const cache = shared.Caches.inputSchema;
        const text = cache.selection.val() + "\n# an edit\n";
        cache.selection.val(text);
        cache.dirty(true);
        const schema = await cache.refresh();
        expect(schema.imports[0]).to.match(/^http:\/\/localhost:\d+\/.*\/examples\/parties\.shex$/);
        await shared.app.schemaImports.refresh();
        expect(tabs()).to.deep.equal(["schema", "parties.shex"]);
        await new Promise(res => setTimeout(res, 150));   // past the guard on a second validate
        $("#validate").trigger("click");
        await shared.promise;
        expect($("#fixedMap .pair a").first().text()).to.equal("✓");
      });

      it("should say so in the tab when an import can't be fetched", async function () {
        Harness.expectConsole && Harness.expectConsole(/nothing-there/);
        const cache = shared.Caches.inputSchema;
        await cache.set("IMPORT <nothing-there.shex>\n<S> { <p> . }\n", cache.docBase);
        await shared.app.schemaImports.refresh();
        expect(tabs()).to.deep.equal(["schema", "nothing-there.shex"]);
        expect($("#schemaTabs button").eq(1).hasClass("failed")).to.equal(true);
        expect(shared.app.schemaImports.docs[0].error).to.match(/unable to fetch .*nothing-there\.shex/);
      });

      it("should take the tabs away with the IMPORT", async function () {
        const cache = shared.Caches.inputSchema;
        await cache.set("<S> { <p> . }\n", cache.docBase);
        await shared.app.schemaImports.refresh();
        expect($("#schemaTabs").length).to.equal(0);
        expect($("#schemaDocument > .importedSchema").length).to.equal(0);
        expect($("#schemaDocument").hasClass("showingImport")).to.equal(false);
      });
    }));
}
