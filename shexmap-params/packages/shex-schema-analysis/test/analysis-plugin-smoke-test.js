/** The schema-analysis plugin on the app page (doc/plugins.md): a plugin
 * that installs no semantic-action extension and validates nothing --
 * it asks about the schema.  Told where it is, shex.html grows a screen
 * with the schema, a list of its shapes to pick from, and five verbs; and
 * the schema pane shows what the schema IMPORTs, a tab apiece.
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
const PLUGIN = "../../shex-schema-analysis/doc/ShExAnalysisPlugin.js";
const MANIFEST = "../../shex-schema-analysis/examples/manifest.yaml";
const ANALYSIS_ID = "http://shex.io/extensions/SchemaAnalysis/";
const B = "http://a.example/";

if (!TEST_browser) {
  console.warn("Skipping analysis-plugin-smoke-tests; to activate these tests, set environment variable TEST_browser=true");
} else {
  Harness = require("../../shex-webapp/test/harness");

  ["?editors=1", "?editors=textarea"].forEach(editors =>
    describe(`shex.html${editors}, told where the analysis plugin is`, function () {
      this.timeout(30000);
      let dom, $, shared, ext, errors;

      before(async function () {
        const search = editors + "&plugin=" + encodeURIComponent(PLUGIN) +
              "&manifestURL=" + encodeURIComponent(MANIFEST);
        ({dom, $, shared, errors} = await Harness.boot(PAGE, search));
        ext = dom.window.ShExPlugins.byId(ANALYSIS_ID);
      });

      after(function () { if (dom) dom.window.close(); });

      /** bring a schema of the manifest into the schema pane */
      async function open (schemaLabel) {
        const schemaLi = $("#inputSchema .manifest li").filter((i, li) => $(li).text() === schemaLabel);
        expect(schemaLi.length, `a "${schemaLabel}" entry`).to.equal(1);
        if (!schemaLi.hasClass("selected")) {
          schemaLi.trigger("click");
          await shared.promise;
        }
        // the list follows the schema once the typing has stopped
        await ext.list();
      }

      /** tick exactly these shapes */
      async function pick (...names) {
        ext.pick(names.map(n => B + n));
        await shared.promise;
      }

      async function press (id) {
        $("#" + id).trigger("click");
        await shared.promise;
      }

      const listed = () => $("#analysisShapes li").map((i, li) => $(li).find("label").text().trim()).get();
      const picked = () => $("#analysisShapes input:checked").map((i, box) => $(box).attr("data-shape").replace(B, "")).get();
      const findings = cls => $("#analysisReport .finding" + (cls ? "." + cls : "")).map((i, f) => $(f).clone().children("pre, button").remove().end().text()).get();

      it("should build its screen: the schema, the shapes, the verbs", function () {
        expect(dom.window.ShExPlugins.all().map(e => e.label)).to.deep.equal(["Analysis"]);
        expect(typeof dom.window.ShExWebApp.SchemaAnalysis.unsatisfiable).to.equal("function");
        const screen = $("#screens > .screen[data-plugin]");
        expect(screen.attr("data-plugin")).to.equal(ANALYSIS_ID);
        expect(screen.find("#analysisShapes").length).to.equal(1);
        expect(screen.find(".pluginToolbar button").map((i, b) => b.id).get())
          .to.deep.equal(["findUnsatisfiable", "findAmbiguous", "synthesizeData", "leanSchema", "connectShapes"]);
        expect($("#resultsTabs > ul > li").map((i, li) => $(li).text()).get())
          .to.deep.equal(["validation", "synthesized data", "lean schema", "analysis"]);
      });

      it("should list the schema's shapes to pick from", async function () {
        await open("shapes to ask about");
        expect(listed()).to.deep.equal(
          [":S1", ":S2", ":S3", ":S4", ":S5", ":S6", ":S21", ":S22", ":Cat", ":Dog", ":S51", ":S52", ":S53"]);
        expect($("#analysisShapes .status").text()).to.equal("0 of 13 shapes picked");
      });

      it("should find the shape expressions nothing can satisfy", async function () {
        await press("findUnsatisfiable");
        expect($("#analysisReport > .status").text()).to.equal("unsatisfiable shape expressions");
        // one line per thing that is wrong: where, what it does to the
        // declaration, the text it is about, and why
        const lines = $("#analysisReport .finding").map((i, f) => [[
          $(f).find(".shape").first().text() + ($(f).find(".path").length ? " at " + $(f).find(".path").text() : ""),
          $(f).attr("data-effect"), $(f).attr("data-kind"),
          $(f).children(".excerpt").text(), $(f).children(".excerpt").attr("data-line"),
          $(f).find(".reason").text()]]).get();
        expect(lines).to.deep.equal([
          [":S1", "declaration", "arc-value", "{ :p [ 1 ] } AND { :p [ 2 ] }", "11",
           "no :p value suits all of its shapes: no value satisfies [1] AND [2]"],
          [":S2 at :size", "declaration", "numeric-range", "xsd:integer MININCLUSIVE 5 MAXEXCLUSIVE 5", "14",
           "no number is xsd:integer MININCLUSIVE 5 MAXEXCLUSIVE 5: the range is empty"],
          [":S3", "declaration", "cardinality", "CLOSED { :a . } AND { :b . }", "17",
           "one of its shapes needs at least 1 :b and another allows none"],
          [":S4 at :part", "declaration", "reference", "@<S1>", "20",
           ":S1 can't be satisfied: no :p value suits all of its shapes: no value satisfies [1] AND [2]"],
          [":S5 at :mark", "constraint", "value-set", '[ "a" ] AND [ "b" ]', "23",
           'no value satisfies ["a"] AND ["b"]'],
          // the declaration survives this one: the OR offers another way
          [":S6", "alternative", "arc-value", "{ :p [ 1 ] } AND { :p [ 2 ] }", "26",
           "no :p value suits all of its shapes: no value satisfies [1] AND [2]"],
        ]);
        // nothing can conform to four of them; two get by
        expect($("#analysisReport .finding.bad").length).to.equal(4);
        expect($("#analysisReport .finding.unsure .effect").map((i, e) => $(e).text()).get())
          .to.deep.equal(["never matches", "dead alternative"]);
        // what is at odds behind :S4's reference is said, with where it is
        expect($("#analysisReport .finding[data-shape$=S4] .cause").text()).to.equal("from [ 1 ] in :S1 and [ 2 ] in :S1");
      });

      if (editors === "?editors=1")
        it("should light up, in the schema, what a finding is about", async function () {
          const pane = shared.app.editorSupport.panes.inputSchema;
          const text = $("#inputSchema textarea.schema").val();
          const lit = [];
          let froms = [];
          const [highlight, clear] = [pane.highlight, pane.clearHighlights];
          pane.highlight = (ranges, cls, opts) => {
            froms = ranges.map(r => r.from);
            lit.push({texts: ranges.map(r => text.slice(r.from, r.to)), cls, scroll: !!(opts && opts.scroll)});
            return highlight.call(pane, ranges, cls, opts);
          };
          pane.clearHighlights = () => { lit.push("clear"); return clear.call(pane); };
          try {
            // pointing at the dead alternative lights the two constraints at odds
            const s6 = $("#analysisReport .finding[data-shape$=S6]");
            s6.trigger("mouseenter");
            expect(lit).to.deep.equal([{texts: [":p [ 1 ]", ":p [ 2 ]"], cls: "shexjs-highlight-fail", scroll: false}]);
            // ...which are the ones in :S6, not the same words in :S1
            const at = text.indexOf("<S6>");
            expect(froms.every(from => from > at), "in :S6").to.equal(true);
            s6.trigger("mouseleave");
            expect(lit[1]).to.equal("clear");
            lit.length = 0;
            // pressing the quoted text goes to it
            s6.children(".excerpt").trigger("click");
            expect(lit[lit.length - 1]).to.deep.equal(
              {texts: ["{ :p [ 1 ] } AND { :p [ 2 ] }"], cls: "shexjs-highlight-fail", scroll: true});
            expect(froms).to.deep.equal([text.indexOf("{ :p [ 1 ] } AND { :p [ 2 ] }", at)]);
            // a reference lights where it is, and what is wrong where that is
            lit.length = 0;
            $("#analysisReport .finding[data-shape$=S4]").trigger("mouseenter");
            expect(lit[lit.length - 1].texts).to.deep.equal(["@<S1>", "[ 1 ]", "[ 2 ]"]);
            $("#analysisReport .finding[data-shape$=S4]").trigger("mouseleave");
          } finally {
            pane.highlight = highlight;
            pane.clearHighlights = clear;
          }
        });

      it("should find shapes one node satisfies together, and show the node", async function () {
        await pick("S21", "S22", "Cat", "Dog");
        expect($("#analysisShapes .status").text()).to.equal("4 of 13 shapes picked");
        await press("findAmbiguous");
        expect(findings("bad")).to.include(":S21 and :S22: one node conforms to both");
        expect($("#analysisReport .finding.bad pre").first().text())
          .to.equal("PREFIX : <http://a.example/>\n\n:s21_1\n  :foo \"string\" .\n");
        expect(findings("good")).to.deep.equal(
          [":Cat and :Dog are distinct: no :says value suits :Cat and :Dog: no value satisfies [\"meow\"] AND [\"woof\"]"]);
      });

      it("should say to pick shapes for a verb that is about some", async function () {
        await pick();
        await press("connectShapes");
        expect(findings()).to.deep.equal(
          ["pick two or more shapes to connect: tick them in the list, or put a dot in the gutter beside one"]);
      });

      it("should connect two shapes, and offer the shapes on the way", async function () {
        await pick("S51", "S53");
        await press("connectShapes");
        expect(findings("good")).to.deep.equal([":S51 to :S53: @:S51/:foo@:S52/^:bar@:S53 (2 arcs)"]);
        expect(findings("unsure")).to.deep.equal(["by way of :S52"]);
        await press("analysisPickAdditional");
        expect(picked()).to.have.members(["S51", "S52", "S53"]);
      });

      it("should synthesize data for the picked shapes, which the validator accepts", async function () {
        await press("synthesizeData");
        expect(findings("bad"), "nothing the validator refused").to.deep.equal([]);
        expect($("#analysisData textarea").first().val()).to.equal(
          "PREFIX : <http://a.example/>\n\n:s51_1\n  :foo :s52_1 .\n\n:s53_1\n  :bar :s52_1 ;\n  :baz \"string\" .\n");
        expect(findings("good").slice(0, 3)).to.deep.equal([
          "<http://a.example/s51_1> as :S51: conforms",
          "<http://a.example/s52_1> as :S52: conforms",
          "<http://a.example/s53_1> as :S53: conforms"]);
      });

      it("should hand the data and its nodes to the validator's screen", async function () {
        await press("analysisUseData");
        expect($("#screen").val(), "back on the validator's screen").to.equal("");
        expect($("#inputData textarea").first().val()).to.include(":s53_1\n  :bar :s52_1");
        expect($("#queryMap").val()).to.equal(
          "<http://a.example/s51_1>@<http://a.example/S51>,\n<http://a.example/s52_1>@<http://a.example/S52>,\n<http://a.example/s53_1>@<http://a.example/S53>");
        await press("validate");
        expect($("#fixedMap .pair a").map((i, a) => $(a).text()).get()).to.deep.equal(["✓", "✓", "✓"]);
      });

      if (editors === "?editors=1")
        it("should read a dot in the schema's gutter as a pick, and write a pick as a dot", async function () {
          await pick("Cat");
          const pane = shared.app.editorSupport.panes.inputSchema;
          const text = $("#inputSchema textarea.schema").val();
          expect(pane.listBreakpoints().map(pos => text.slice(pos, pos + 5))).to.deep.equal(["<Cat>"]);
          // a dot beside the second line of :S53... there is only one, so its first
          pane.toggleBreakpoint(text.indexOf("<S53> {"));
          ext.readGutter();
          expect(picked()).to.have.members(["Cat", "S53"]);
          await pick();
          expect(pane.listBreakpoints()).to.deep.equal([]);
        });

      it("should show what a schema IMPORTs, a tab apiece, and list its shapes too", async function () {
        await open("an order, importing its parties");
        await shared.app.schemaImports.refresh();
        await ext.list();
        expect($("#schemaTabs button").map((i, b) => $(b).text()).get()).to.deep.equal(["schema", "parties.shex"]);
        expect(listed()).to.deep.equal([":Order", ":OrderLine", ":Product", ":Invoice", ":Customer", ":Supplier", ":Address"]);
        expect($("#analysisShapes li .from").map((i, s) => $(s).text()).get())
          .to.deep.equal(["parties.shex", "parties.shex", "parties.shex"]);
        // the imported document, read-only, behind its tab
        $("#schemaTabs button").eq(1).trigger("click");
        expect($("#schemaDocument").hasClass("showingImport")).to.equal(true);
        const imported = $("#schemaDocument > .importedSchema.showing");
        expect(imported.length).to.equal(1);
        expect(imported.find("textarea").val() || imported.text()).to.include("Who an order is between");
        $("#schemaTabs button").eq(0).trigger("click");
        expect($("#schemaDocument").hasClass("showingImport")).to.equal(false);
      });

      it("should synthesize across the IMPORT too", async function () {
        await pick("Order");
        await press("synthesizeData");
        expect(findings("bad")).to.deep.equal([]);
        expect($("#analysisData textarea").first().val()).to.include(":customer1\n  :address :address1");
      });

      it("should lean the schema to a shape and what it needs, across the IMPORT", async function () {
        await pick("Order");
        await press("leanSchema");
        const lean = $("#analysisLean textarea").first().val();
        for (const kept of ["Order", "OrderLine", "Product", "Customer", "Supplier", "Address"])
          expect(lean, kept).to.match(new RegExp("^:" + kept + " ", "m"));
        expect(lean).to.not.include("Invoice");
        expect(lean).to.not.match(/IMPORT/i);
        expect(lean).to.match(/^start ?= ?@:Order/mi);
        expect(findings("good")[0]).to.equal(
          "6 of 7 shapes kept: :Customer (needed), :Supplier (needed), :Address (needed), :Order, :OrderLine (needed), :Product (needed)");
      });

      it("should make the lean schema the schema, when asked", async function () {
        await press("analysisUseSchema");
        expect($("#inputSchema textarea.schema").val()).to.not.include("Invoice");
        await shared.app.schemaImports.refresh();
        expect($("#schemaTabs").length, "nothing imported any more").to.equal(0);
        expect(listed()).to.have.members([":Order", ":OrderLine", ":Product", ":Customer", ":Supplier", ":Address"]);
      });

      it("should trace a finding into the document it IMPORTs", async function () {
        const cache = shared.Caches.inputSchema;
        await cache.set("IMPORT <parties.shex>\nPREFIX : <http://a.example/>\nBASE <http://a.example/>\n\n"
                        + "<Label> LITERAL AND @<Customer>\n",
                        // beside the examples, as if it had been opened from there
                        new URL("../../shex-schema-analysis/examples/labels.shex", dom.window.location.href).href);
        await shared.app.schemaImports.refresh();
        await ext.list();
        await press("findUnsatisfiable");
        const line = $("#analysisReport .finding");
        expect(line.length).to.equal(1);
        expect([line.attr("data-effect"), line.attr("data-kind"), line.children(".excerpt").text(), line.find(".reason").text()])
          .to.deep.equal(["declaration", "literal-with-arcs", "LITERAL AND @<Customer>",
                          "a literal (LITERAL) has no :name, which :Customer needs"]);
        // half of what is at odds is in the other document, and is quoted from there
        expect(line.find(".cause").text()).to.equal("from :name xsd:string in :Customer");
        const there = line.find(".cause .excerpt");
        expect([there.attr("data-line"), there.attr("data-document")]).to.deep.equal(
          ["8", shared.app.schemaImports.docs[0].url]);
        if (editors === "?editors=1") {
          // ...and lit there, while the schema's own pane lights its half
          const [own, imported] = [shared.app.schemaImports.paneOf(""), shared.app.schemaImports.paneOf(there.attr("data-document"))];
          const lit = {};
          const restore = [[own, "own"], [imported, "imported"]].map(([pane, name]) => {
            const highlight = pane.highlight;
            pane.highlight = (ranges, cls, opts) => { lit[name] = ranges; return highlight.call(pane, ranges, cls, opts); };
            return () => { pane.highlight = highlight; };
          });
          line.trigger("mouseenter");
          restore.forEach(put => put());
          const [mine, theirs] = [cache.selection.val(), shared.app.schemaImports.docs[0].text];
          expect(lit.own.map(r => mine.slice(r.from, r.to))).to.deep.equal(["LITERAL"]);
          expect(lit.imported.map(r => theirs.slice(r.from, r.to))).to.deep.equal([":name xsd:string"]);
          line.trigger("mouseleave");
        }
        // pressing the quotation brings its document forward
        expect($("#schemaDocument").hasClass("showingImport")).to.equal(false);
        there.trigger("click");
        expect($("#schemaDocument").hasClass("showingImport")).to.equal(true);
        expect($("#schemaTabs button[aria-selected=true]").text()).to.equal("parties.shex");
        line.children(".excerpt").trigger("click");
        expect($("#schemaDocument").hasClass("showingImport")).to.equal(false);
      });

      it("should go when unloaded, and leave the page as it found it", async function () {
        $("#screenTabs .unloadPlugin").trigger("click");
        await shared.promise;
        expect(dom.window.ShExPlugins.all()).to.deep.equal([]);
        expect($("#analysisShapes").length).to.equal(0);
        expect($("#analysisReport").length).to.equal(0);
        expect($("#resultsTabs").length).to.equal(0);
        expect(shared.app.findUnsatisfiable).to.equal(undefined);
      });

      it("should have said nothing it wasn't expected to", function () {
        Harness.expectClean(errors);
      });
    }));
}
