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

      // A copy of the schema (ShExSchemaRevision) is a document beside the
      // schema that the schema doesn't import: a plugin that changes the
      // schema writes there, with a trail that says where each change is
      // (@shexjs/schema-lint's, which this page has no copy of: a stand-in
      // does here, with one change that puts a comment at the top).
      const NOTE = "# noted\n";
      const noting = by => text => ({
        text: NOTE + text, back: false,
        state (k) { return k !== by ? "none" : this.back ? "reverted" : "live"; },
        where (k) { return k === by && !this.back ? [{start: 0, end: NOTE.length, was: "", own: true}] : []; },
        over () { return []; },
        goesWith (k) { return k === by && !this.back ? [by] : []; },
        revert (k) {
          if (k !== by || this.back) return [];
          this.back = true;
          this.text = this.text.slice(NOTE.length);
          return [by];
        },
      });

      it("should give a copy of the schema a tab between the schema's and its imports', and take it away with the ×", async function () {
        const revisions = shared.app.schemaRevisions;
        const linted = revisions.of("linted"), repaired = revisions.of("repaired");
        const own = shared.Caches.inputSchema.selection.val();
        const by = {};
        // what is up is the schema: that is what a plugin starts from
        const shown = revisions.showing();
        expect(shown).to.deep.equal({key: "", text: own});
        const trail = repaired.trailFor(shown, noting(by));
        expect(repaired.exists(), "nothing said of it yet").to.equal(false);
        expect(tabs()).to.deep.equal(["schema", "parties.shex"]);
        const told = [];
        repaired.on("test", event => { told.push(event.type + " by " + event.origin); });
        await repaired.commit(shown, trail, [{by, source: "test", kind: "noted", title: "say it was repaired"}], "test");
        expect(repaired.exists()).to.equal(true);
        expect(repaired.text()).to.equal(NOTE + own);
        expect(repaired.from).to.equal("");
        expect(tabs()).to.deep.equal(["schema", "repaired", "parties.shex"]);
        expect($("#schemaTabs button[aria-selected=true]").text()).to.equal("repaired");
        expect($("#schemaDocument > .schemaTabDocument.showing").attr("id")).to.equal("repairedSchema");
        expect($("#schemaDocument").hasClass("showingImport"), "the schema's own editor is put away").to.equal(true);
        // the schema pane is what it was
        expect(shared.Caches.inputSchema.selection.val()).to.equal(own);
        // now the copy is what is up, and what another copy is made of: its tab stands where it was given one
        expect(revisions.showing()).to.deep.equal({key: "repaired", text: NOTE + own});
        const again = {};
        const up = revisions.showing();
        await linted.commit(up, linted.trailFor(up, noting(again)), [{by: again, source: "test", kind: "noted", title: "and linted"}], "test");
        expect(tabs()).to.deep.equal(["schema", "linted", "repaired", "parties.shex"]);
        expect($("#schemaTabs button[aria-selected=true]").text()).to.equal("linted");
        expect(linted.text()).to.equal(NOTE + NOTE + own);
        expect(linted.from).to.equal("repaired");
        // ...asked of a copy that is up, a plugin goes on with it
        expect(linted.trailFor(revisions.showing(), noting({}))).to.equal(linted.trail);
        // with an import up, it is the schema that is taken
        $("#schemaTabs button").eq(3).trigger("click");
        expect(revisions.showing()).to.deep.equal({key: "", text: own});
        // a report's line for the change: the button that takes it back, which brings its copy forward
        const line = $("<div/>").appendTo("body");
        repaired.wire(line, by);
        expect(line.children(".revert").prop("disabled")).to.equal(false);
        line.children(".revert").triggerHandler("mouseenter");
        expect($("#schemaTabs button[aria-selected=true]").text()).to.equal("repaired");
        expect(line.children(".was").text()).to.equal("take this change back, to:(nothing: this was added)");
        line.children(".revert").trigger("click");
        await shared.promise;
        expect(repaired.text()).to.equal(own);
        expect(repaired.reverted()).to.equal(1);
        expect(line.hasClass("reverted")).to.equal(true);
        // what was made of it earlier is a copy of what it was then
        expect(linted.text()).to.equal(NOTE + NOTE + own);
        // an import's tab still works beside them, and a × throws its copy away
        $("#schemaTabs button").eq(3).trigger("click");
        expect($("#schemaDocument > .importedSchema.showing").length).to.equal(1);
        expect($("#schemaDocument > .schemaTabDocument.showing").length).to.equal(0);
        $("#schemaTabs .closeTab[data-closes=repaired]").trigger("click");
        await shared.promise;
        expect(tabs()).to.deep.equal(["schema", "linted", "parties.shex"]);
        expect($("#schemaTabs button[aria-selected=true]").text()).to.equal("parties.shex");
        expect(repaired.exists()).to.equal(false);
        expect(told).to.deep.equal(["changed by test", "changed by revert", "closed by discarded"]);
        repaired.off("test");
        line.remove();
      });

      it("should make the copy that is up the schema when asked, and have no copy left of the schema as it was", async function () {
        const revisions = shared.app.schemaRevisions;
        const own = shared.Caches.inputSchema.selection.val();
        const base = shared.Caches.inputSchema.docBase;
        $("#schemaTabs button").eq(1).trigger("click");
        expect(await revisions.useAsSchema()).to.equal(true);
        expect(shared.Caches.inputSchema.selection.val()).to.equal(NOTE + NOTE + own);
        expect(revisions.of("linted").exists()).to.equal(false);
        expect(await revisions.useAsSchema(), "nothing left to use").to.equal(false);
        await shared.Caches.inputSchema.set(own, base);
        await shared.app.schemaImports.refresh();
        expect(tabs()).to.deep.equal(["schema", "parties.shex"]);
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
