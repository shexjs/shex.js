/** The schema-repair plugin on the app page (doc/plugins.md): the nodes of
 * the shape map are reference nodes, and the schema is what changes.  Told
 * where it is, shex.html grows a screen with the schema, the data and how
 * far to go; a results tab lists each change and the nodes that called for
 * it.  What is written is the repaired schema -- a copy, in a tab beside
 * the schema's own.  The mouse on a change lights it there; its button
 * takes it back.  What is repaired is whichever schema is up: the schema,
 * the repaired one (gone on with), or the lint plugin's linted one.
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
const PLUGIN = "../../shex-schema-repair/doc/ShExRepairPlugin.js";
const LINT_PLUGIN = "../../shex-schema-lint/doc/ShExLintPlugin.js";
const MANIFEST = "../../shex-schema-repair/examples/manifest.yaml";
const REPAIR_ID = "http://shex.io/extensions/SchemaRepair/";

if (!TEST_browser) {
  console.warn("Skipping repair-plugin-smoke-tests; to activate these tests, set environment variable TEST_browser=true");
} else {
  Harness = require("../../shex-webapp/test/harness");

  ["?editors=1", "?editors=textarea"].forEach(editors =>
    describe(`shex.html${editors}, told where the repair plugin is`, function () {
      this.timeout(30000);
      let dom, $, shared, loads;

      before(async function () {
        const search = editors + "&plugin=" + encodeURIComponent(PLUGIN) +
              "&manifestURL=" + encodeURIComponent(MANIFEST);
        ({dom, $, shared, loads} = await Harness.boot(PAGE, search));
      });

      after(function () { if (dom) dom.window.close(); });

      async function press (id) {
        $("#" + id).trigger("click");
        await shared.promise;
      }

      /** bring the manifest's schema into the schema pane as the manifest has it,
       * whatever has been done to it since, and a data entry with it */
      async function open (schemaLabel, dataLabel) {
        const schemaLi = $("#inputSchema .manifest li").filter((i, li) => $(li).text() === schemaLabel);
        expect(schemaLi.length, `a "${schemaLabel}" entry`).to.equal(1);
        if (schemaLi.hasClass("selected")) {
          // pressing a selected entry puts it away
          schemaLi.trigger("click");
          await shared.promise;
        }
        await Harness.pick($, shared, schemaLabel, dataLabel);
      }

      /** put a schema in the schema pane */
      async function write (text) {
        await shared.app.Caches.inputSchema.set(text, "http://a.example/schema.shex");
        await shared.promise;
      }

      const schema = () => shared.app.Caches.inputSchema.selection.val();
      // what a repair writes: a copy of the schema (taken here for the schema itself, while there is none)
      const copy = () => shared.app.schemaRevisions.of("repaired");
      const repaired = () => copy().exists() ? copy().text() : schema();
      /** bring the schema itself up: what is up is what a repair starts from */
      const fromSchema = () => shared.app.schemaImports.show("");
      const tabs = () => $("#schemaTabs button").map((i, b) => $(b).text()).get();
      const status = () => shared.app.resultsTabStatus("repairReport").text();
      const changes = kind => $("#repairReport .finding" + (kind ? `[data-kind="${kind}"]` : "[data-kind]"))
            .map((i, f) => $(f).children(".title").text()).get();

      it("should build its screen: the schema, the data, how far to go", function () {
        expect(dom.window.ShExPlugins.all().map(e => e.label)).to.deep.equal(["Repair"]);
        expect(typeof dom.window.ShExWebApp.SchemaRepair.repair).to.equal("function");
        // the linter each round is vetted with came with it
        expect(typeof dom.window.ShExWebApp.SchemaLint.linter).to.equal("function");
        const screen = $("#screens > .screen[data-plugin]");
        expect(screen.attr("data-plugin")).to.equal(REPAIR_ID);
        expect(screen.find("#repairOptions input").map((i, x) => x.id).get())
          .to.deep.equal(["repairGrow", "repairTighten", "repairImports", "repairInline", "repairCommentOut", "repairTolerance"]);
        expect(typeof dom.window.ShExWebApp.SchemaLint.fixWith).to.equal("function");
        expect(["repairSchema", "repairUse"].map(id => $("#" + id).text())).to.deep.equal(["repair", "use as schema"]);
      });

      it("should say of the plugin what it says of anything loaded from a URL, and nothing of a pane no parameter fills", function () {
        // (the console's "search parameters:" line; the plugin used to read "skipped" there, loaded or not)
        expect(loads.plugin.fromUrl.url).to.match(/shex-schema-repair\/doc\/ShExRepairPlugin\.js$/);
        expect(loads.manifest.fromUrl.url).to.match(/examples\/manifest\.yaml$/);
        // the repaired-schema pane is the plugin's to fill: it has no parameter, and is no entry here
        expect(Object.keys(loads)).to.not.include("undefined");
        expect(Object.keys(loads)).to.include.members(["schema", "data", "plugin", "manifest", "shape-map"]);
      });

      it("should ask for reference nodes when the shape map has none", async function () {
        await write("PREFIX : <http://a.example/>\n\n:S {\n  :p .\n}\n");
        await press("repairSchema");
        expect(status()).to.equal("not repaired");
        expect($("#repairReport .finding.error").text()).to.match(/^no reference nodes: the shape map/);
      });

      it("should change the schema until the nodes of the shape map conform, and say why", async function () {
        await open("a schema written from one order", "four orders");
        const before = schema();
        await press("repairSchema");
        expect(status()).to.equal("1 of 4 reference nodes conformed; 4 do after 4 changes");
        expect(changes("round 1")).to.deep.equal([
          "let :quantity also be xsd:decimal",
          "add :cancelled to the values of :status",
          "allow more than one :line",
          "make :placed optional",
        ]);
        // each with where it is, what it is about, and the nodes that called for it
        const placed = $("#repairReport .finding").filter((i, f) => /:placed/.test($(f).children(".title").text()));
        expect(placed.children(".line").text()).to.equal("line 10");
        expect(placed.children(".excerpt").text()).to.equal(":placed xsd:date");
        expect(placed.children(".evidence").text()).to.equal("1 of 4 nodes");
        expect(placed.children(".evidence").attr("title")).to.equal("http://a.example/order3");
        expect(placed.children(".why").text()).to.equal("1 of 4 nodes has no :placed");
        // the result is a document in a tab beside the schema: the schema pane is as it was
        expect(schema()).to.equal(before);
        expect(repaired()).to.contain("  :placed xsd:date ? ;\n  :status [ :open :shipped :cancelled ] ;\n  :line @:Line +\n");
        expect(repaired()).to.contain("  :quantity xsd:integer OR xsd:decimal\n");
      });

      it("should leave what it made out of a link to the page: no parameter would bring it back", async function () {
        expect(repaired()).to.contain(":placed xsd:date ?");
        const link = await shared.app.getPermalink();
        expect(link).to.not.match(/[?&]undefined=/);
        expect(link).to.match(/[?&]pluginURL=[^&]*ShExRepairPlugin\.js/);
      });

      it("should comment out what the nodes don't fit, and say what each cardinality was, when asked to", async function () {
        await open("a schema written from one order", "four orders");
        $("#repairCommentOut").prop("checked", true);
        try {
          await press("repairSchema");
        } finally {
          $("#repairCommentOut").prop("checked", false);
        }
        expect(status()).to.equal("1 of 4 reference nodes conformed; 4 do after 4 changes");
        expect(changes("round 1")).to.deep.equal([
          "comment out what :quantity has to be",
          "comment out what :status has to be",
          "allow more than one :line",
          "make :placed optional",
        ]);
        expect(repaired()).to.contain("  :placed xsd:date ? /* FIXME repair: was exactly one */ ;\n"
                                      + "  :status . /* FIXME repair: was [ :open :shipped ] */ ;\n"
                                      + "  :line @:Line + /* FIXME repair: was exactly one */\n");
        expect(repaired()).to.contain("  :quantity . /* FIXME repair: was xsd:integer */\n");
      });

      // -- a change, in the repaired schema --
      const changeLine = title => $("#repairReport .finding").filter((i, f) => $(f).children(".title").text() === title);
      const QUANTITY = "let :quantity also be xsd:decimal", PLACED = "make :placed optional";

      it("should put the repaired schema in a tab beside the schema, for reading", async function () {
        await open("a schema written from one order", "four orders");
        expect(tabs()).to.deep.equal([]);
        await press("repairSchema");
        expect(tabs()).to.deep.equal(["schema", "repaired"]);
        expect($("#schemaTabs button[aria-selected=true]").text()).to.equal("repaired");
        expect($("#schemaDocument > #repairedSchema.showing").length).to.equal(1);
        // the report is the results tab's alone
        expect($("#repairReport").find("#repairedSchema").length).to.equal(0);
        expect($("#resultsTabs > ul > li").map((i, li) => $(li).text()).get()).to.deep.equal(["validation", "repair"]);
        // what is in it is what was made: nobody types there
        if (editors === "?editors=textarea") {
          expect($("#repairedSchema textarea").prop("readOnly")).to.equal(true);
          expect($("#repairedSchema textarea").val()).to.equal(repaired());
        }
        // the schema is a tab away
        $("#schemaTabs button").eq(0).trigger("click");
        expect($("#schemaDocument > #repairedSchema.showing").length).to.equal(0);
        expect($("#schemaDocument").hasClass("showingImport")).to.equal(false);
      });

      it("should give each change that was made a button that takes it back", function () {
        expect($("#repairReport .finding.applied .revert").length).to.equal(4);
        expect($("#repairReport .finding.applied .revert:disabled").length).to.equal(0);
        expect(changeLine(PLACED).children(".revert").attr("aria-label")).to.equal("take this change back");
        expect(changeLine(PLACED).attr("data-state")).to.equal("live");
      });

      if (editors === "?editors=1")
        it("should light a change up there while the mouse is on it, dim the rest, and say what was there on the button", function () {
          const pane = shared.app.schemaImports.paneOf("repaired");
          const calls = [];
          const {highlight, annotate, clearHighlights} = pane;
          pane.highlight = (ranges, cls, opts) => {
            calls.push({lit: ranges.map(r => repaired().slice(r.from, r.to)), cls, scroll: !!(opts && opts.scroll)});
            return highlight.call(pane, ranges, cls, opts);
          };
          pane.annotate = marks => {
            calls.push({marked: (marks || []).map(m => m.cls).filter((c, i, all) => all.indexOf(c) === i),
                        undimmed: (marks || []).some(m => m.cls === "repair-dimmed")
                        ? repaired().split("\n").filter((l, n, lines) => {
                          const from = lines.slice(0, n).join("\n").length + (n ? 1 : 0);
                          return !marks.some(m => m.from <= from && from + l.length <= m.to);
                        }) : undefined});
            return annotate.call(pane, marks);
          };
          try {
            const line = changeLine(QUANTITY);
            expect($("#schemaTabs button[aria-selected=true]").text()).to.equal("schema");
            line.triggerHandler("mouseenter");
            expect(line.hasClass("focused")).to.equal(true);
            // the repaired schema comes forward for it
            expect($("#schemaTabs button[aria-selected=true]").text()).to.equal("repaired");
            // the rest is dimmed, a line at a time; what the change wrote is lit, and brought into view
            expect(calls).to.deep.equal([
              {marked: ["repair-dimmed"], undimmed: ["  :quantity xsd:integer OR xsd:decimal"]},
              {lit: [" OR xsd:decimal"], cls: "repair-lit", scroll: true},
            ]);
            // on the button: what it would put back, and the change shown as going
            calls.length = 0;
            line.children(".revert").triggerHandler("mouseenter");
            expect(line.hasClass("showWas")).to.equal(true);
            expect(line.children(".was").text()).to.equal("take this change back, to:(nothing: this was added)");
            expect(calls[calls.length - 1]).to.deep.equal({lit: [" OR xsd:decimal"], cls: "repair-going", scroll: true});
            // (a mouse that comes straight to the button enters the line as well, and a line told second doesn't undo that)
            line.triggerHandler("mouseenter");
            expect(calls[calls.length - 1]).to.deep.equal({lit: [" OR xsd:decimal"], cls: "repair-going", scroll: true});
            line.children(".revert").triggerHandler("mouseleave");
            expect(line.hasClass("showWas")).to.equal(false);
            // the mouse gone: every change is underlined, and says which it is
            calls.length = 0;
            line.triggerHandler("mouseleave");
            expect(line.hasClass("focused")).to.equal(false);
            expect(calls).to.deep.equal([{marked: ["repair-changed"], undimmed: undefined}]);
          } finally {
            Object.assign(pane, {highlight, annotate, clearHighlights});
          }
        });

      it("should say what stood there before, for a change that replaced something", async function () {
        fromSchema();
        $("#repairCommentOut").prop("checked", true);
        try {
          await press("repairSchema");
        } finally {
          $("#repairCommentOut").prop("checked", false);
        }
        const line = changeLine("comment out what :quantity has to be");
        line.children(".revert").triggerHandler("mouseenter");
        expect(line.children(".was").children("pre").map((i, pre) => $(pre).text()).get()).to.deep.equal(["xsd:integer"]);
        line.children(".revert").triggerHandler("mouseleave");
        fromSchema();
        await press("repairSchema");
      });

      it("should take a change back, leave the others, and ask the nodes again", async function () {
        expect(repaired()).to.contain("  :placed xsd:date ? ;\n");
        changeLine(PLACED).children(".revert").trigger("click");
        await shared.promise;
        expect(repaired()).to.contain("  :placed xsd:date ;\n  :status [ :open :shipped :cancelled ] ;\n  :line @:Line +\n");
        expect(repaired()).to.contain("  :quantity xsd:integer OR xsd:decimal\n");
        expect(status()).to.equal("with 1 of 4 changes taken back, 3 of 4 reference nodes conform");
        expect($("#repairReport").attr("data-after")).to.equal("3");
        expect(changeLine(PLACED).hasClass("reverted")).to.equal(true);
        expect(changeLine(PLACED).children(".revert").prop("disabled")).to.equal(true);
        expect($("#repairReport .finding.applied .revert:disabled").length).to.equal(1);
        // ...and another
        changeLine(QUANTITY).children(".revert").trigger("click");
        await shared.promise;
        expect(repaired()).to.contain("  :quantity xsd:integer\n");
        // (the order that has no :placed is the one whose quantity is a decimal)
        expect(status()).to.equal("with 2 of 4 changes taken back, 3 of 4 reference nodes conform");
      });

      it("should use what is left as the schema when asked", async function () {
        const left = repaired();
        await press("repairUse");
        expect(schema()).to.equal(left);
        expect(schema()).to.contain("  :placed xsd:date ;\n");
        expect(status()).to.equal("the repaired schema is now the schema");
        // the changes are the schema's own now: there is no copy, and nothing to take back
        expect(copy().exists()).to.equal(false);
        expect(tabs()).to.deep.equal([]);
        expect($("#repairReport .finding.applied .revert:disabled").length).to.equal(4);
      });

      it("should repair whichever schema is up: go on with the repaired one, or start over from the schema", async function () {
        await open("a schema written from one order", "four orders");
        await press("repairSchema");
        const made = repaired();
        changeLine(PLACED).children(".revert").trigger("click");
        await shared.promise;
        expect(repaired()).to.not.equal(made);
        // the repaired schema is up: it is what is repaired, and what it lacks is one change more
        expect($("#schemaTabs button[aria-selected=true]").text()).to.equal("repaired");
        await press("repairSchema");
        expect(repaired()).to.equal(made);
        expect(status()).to.equal("3 of 4 reference nodes conformed as already repaired; 4 do after 1 change");
        expect($("#repairReport .finding.applied").length).to.equal(5);
        expect($("#repairReport .finding.reverted").length).to.equal(1);
        expect(changes("round 1").filter(t => t === PLACED).length).to.equal(2);
        // with the schema up, the repair is of the schema, and the repaired schema is what that made
        fromSchema();
        await press("repairSchema");
        expect(repaired()).to.equal(made);
        expect(status()).to.equal("1 of 4 reference nodes conformed; 4 do after 4 changes");
        expect($("#repairReport .finding.applied").length).to.equal(4);
        expect($("#repairReport .finding.reverted").length).to.equal(0);
        expect($("#schemaTabs button[aria-selected=true]").text()).to.equal("repaired");
      });

      it("should throw the repaired schema away when its tab is closed", async function () {
        $("#schemaTabs .closeTab").trigger("click");
        await shared.promise;
        expect(tabs()).to.deep.equal([]);
        expect(repaired()).to.equal(schema());
        expect(status()).to.equal("the repaired schema was thrown away");
        expect($("#repairReport .finding.applied .revert:disabled").length).to.equal(4);
      });

      it("should make the repaired schema the schema when asked, and the nodes then conform", async function () {
        await press("repairSchema");
        await Harness.validate($, shared);
        expect($("#fixedMap .pair.fails").length, "fail as written").to.equal(3);
        const made = repaired();
        await press("repairUse");
        expect(schema()).to.equal(made);
        await Harness.validate($, shared);
        expect($("#fixedMap .pair.passes").length, "conform once repaired").to.equal(4);
        await press("repairSchema");
        expect(status()).to.equal("4 of 4 reference nodes conformed; 4 do after 0 changes");
        expect($("#repairReport .finding.good").text()).to.equal("nothing to repair: every reference node conforms");
        expect(tabs()).to.deep.equal([]);
      });

      it("should leave alone what too few nodes call for", async function () {
        await open("a schema written from one order", "four orders");
        $("#repairTolerance").val("0.3");
        try {
          await press("repairSchema");
        } finally {
          $("#repairTolerance").val("0");
        }
        // each change is called for by one node in four (or five), which is under 0.3
        expect(status()).to.equal("1 of 4 reference nodes conformed; 1 does after 0 changes");
        expect(changes("left alone").length).to.equal(4);
        expect($("#repairReport .finding.held .why").last().text()).to.equal("too few nodes call for it (tolerance)");
        expect($("#repairReport .finding[data-kind=nonconformant]").length).to.equal(3);
        expect(repaired()).to.equal(schema());
      });

      it("should write constraints for what the schema doesn't mention, when asked to grow", async function () {
        await write("PREFIX : <http://a.example/>\nPREFIX xsd: <http://www.w3.org/2001/XMLSchema#>\n\n:Order {\n  :number xsd:integer\n}\n");
        await press("repairSchema");
        expect(status()).to.equal("4 of 4 reference nodes conformed; 4 do after 0 changes");
        $("#repairGrow").prop("checked", true);
        try {
          await press("repairSchema");
        } finally {
          $("#repairGrow").prop("checked", false);
        }
        expect(status()).to.equal("4 of 4 reference nodes conformed; 4 do after 3 changes");
        expect(changes("round 1")).to.deep.equal([
          "add :line { :item IRI ; :quantity xsd:integer OR xsd:decimal } +",
          "add :placed xsd:date ?",
          "add :status IRI",
        ]);
        // the same shape the command line writes of this data, whatever order the page's source gives its arcs in
        expect(repaired()).to.contain("  :number xsd:integer ;\n  :line { :item IRI ; :quantity xsd:integer OR xsd:decimal } + ;\n  :placed xsd:date ? ;\n  :status IRI ;\n}");
      });

      it("should say so of a reference node the data says nothing of, and take nothing from it", async function () {
        await open("a schema written from one order", "four orders");
        const focus = $("#editMap .pair:nth(0) .focus");
        const was = focus.val();
        focus.val("<http://a.example/nobody>").trigger("change");
        await press("repairSchema");
        const failing = $("#repairReport .finding[data-kind='nonconformant']").text();
        expect(failing).to.contain("http://a.example/nobody: no triples in the data");
        expect(status()).to.match(/^\d of 4 reference nodes conformed; 3 do after \d changes?$/);
        expect(changes().join("; "), "nothing made optional for its sake").to.not.match(/group optional/);
        focus.val(was).trigger("change");
      });

      // The map is resolved with the names the schema declares, which a
      // schema that doesn't parse still does (shapemap-broken-schema-test).
      it("should take its reference nodes from a map written while the schema doesn't parse, and mend the schema first", async function () {
        await open("a schema written from one order", "four orders");
        const broken = schema().replace(/ ;\n/, "\n"); // the first `;` goes missing
        expect(broken).to.not.equal(schema());
        await write(broken);
        const map = $("#queryMap").val();
        $("#queryMap").val(map + " "); // a map the page has not resolved
        Harness.expectConsole(/parsing input schema/);
        await shared.app.Caches.shapeMap.copyQueryMapToEditMap();
        expect($("#fixedMap tr").length, "the map's four nodes").to.equal(4);
        await press("repairSchema");
        expect(changes("first").join("; ")).to.match(/add the missing `;`/);
        expect(status()).to.match(/^1 of 4 reference nodes conformed; 4 do after 5 changes$/);
        $("#queryMap").val(map);
      });

      // The tabs beside the schema show what it IMPORTs once it parses; one
      // that doesn't yet has its imports fetched when the mending has got far
      // enough to read them.
      it("should fetch what a schema that needed mending IMPORTs, and repair a copy of an imported shape when asked to inline", async function () {
        await open("a schema written from one order", "four orders");
        const orders = Harness.RepoServer.urlFor("packages/shex-schema-repair/examples/orders.shex");
        await write("PREFIX : <http://a.example/>\nPREFIX xsd: <http://www.w3.org/2001/XMLSchema#>\n"
                    + `IMPORT <${orders}>\n\n:Basket {\n  :number xsd:integer\n  :line @:Line +\n}\n`);
        const map = $("#queryMap").val();
        $("#queryMap").val("<http://a.example/order3>@<http://a.example/Basket>");
        Harness.expectConsole(/parsing input schema/);
        await shared.app.Caches.shapeMap.copyQueryMapToEditMap();
        try {
          // (each of these repairs is of the schema: with the repaired one up, it would go on from that)
          // as it is, the failure is in somebody else's document, and stays
          fromSchema();
          await press("repairSchema");
          expect(changes("first").join("; ")).to.match(/add the missing `;`/);
          expect($("#repairReport .finding[data-kind='not repaired']").text())
            .to.contain("the node has a :quantity that an imported shape doesn't admit");
          expect(status()).to.equal("0 of 1 reference node conformed; 0 do after 1 change");
          $("#repairInline").prop("checked", true);
          fromSchema();
          await press("repairSchema");
          expect(changes("round 1")).to.deep.equal(["write :Line in place"]);
          expect(changes("round 2")).to.deep.equal(["let :quantity also be xsd:decimal"]);
          expect(status()).to.equal("0 of 1 reference node conformed; 1 does after 3 changes");
          expect(repaired()).to.contain("  :number xsd:integer ;\n  :line /* FIXME repair: inlined @:Line */ {\n    :item IRI ;\n    :quantity xsd:integer OR xsd:decimal\n  } +\n");
          // what was repaired in the copy is a change of its own, written in what the copying wrote
          const lineOf = title => $("#repairReport .finding").filter((i, f) => $(f).children(".title").text() === title);
          const copied = lineOf("write :Line in place"), widened = lineOf("let :quantity also be xsd:decimal");
          copied.children(".revert").triggerHandler("mouseenter");
          expect(copied.children(".was").children("pre").text()).to.equal("@:Line");
          expect(copied.children(".was").children("div").last().text()).to.equal("goes with it: let :quantity also be xsd:decimal");
          copied.children(".revert").triggerHandler("mouseleave");
          // taken back by itself, the copy stays...
          widened.children(".revert").trigger("click");
          await shared.promise;
          expect(repaired()).to.contain("  :line /* FIXME repair: inlined @:Line */ {\n    :item IRI ;\n    :quantity xsd:integer\n  } +\n");
          expect(status()).to.equal("with 1 of 3 changes taken back, 0 of 1 reference node conforms");
          // ...and the copy taken back takes with it what was done to it
          fromSchema();
          await press("repairSchema");
          lineOf("write :Line in place").children(".revert").trigger("click");
          await shared.promise;
          expect(repaired()).to.contain("  :number xsd:integer ;\n  :line @:Line +\n");
          expect(status()).to.equal("with 2 of 3 changes taken back, 0 of 1 reference node conforms");
          expect($("#repairReport .finding.reverted .title").map((i, t) => $(t).text()).get())
            .to.deep.equal(["write :Line in place", "let :quantity also be xsd:decimal"]);
          // asked to edit imports as well, it is still the copy that is written: that schema stands by itself
          $("#repairImports").prop("checked", true);
          fromSchema();
          await press("repairSchema");
          expect(changes("round 1")).to.deep.equal(["write :Line in place"]);
          expect($("#repairReport .finding[data-kind='import']").length).to.equal(0);
          expect(status()).to.equal("0 of 1 reference node conformed; 1 does after 3 changes");
          // asked only to edit them, the import is repaired and shown -- and the page goes on reading the one that is published
          $("#repairInline").prop("checked", false);
          fromSchema();
          await press("repairSchema");
          expect($("#repairReport .finding[data-kind='import']").length).to.equal(1);
          await press("repairUse");
          expect(status()).to.equal("the repaired schema is now the schema; the import that was changed is still read as published (inline imports writes a copy here)");
        } finally {
          $("#repairImports").prop("checked", false);
          $("#repairInline").prop("checked", false);
          $("#queryMap").val(map);
        }
      });

      it("should say what it could not read as a schema, having tried to mend it", async function () {
        await write("PREFIX : <http://a.example/>\n\n:Order {{{\n");
        await press("repairSchema");
        expect(status()).to.equal("not repaired");
        expect($("#repairReport .finding.error").length).to.equal(1);
      });

      it("should go when unloaded", async function () {
        await shared.app.unloadPlugin(REPAIR_ID);
        expect($("#repairReport").length).to.equal(0);
        expect($("#repairOptions").length).to.equal(0);
        expect(dom.window.ShExPlugins.all().length).to.equal(0);
      });
    }));

  // "lint first" was a choice on this screen until each plugin wrote a copy
  // of the schema and started from whichever schema is up: now a repair of
  // the linted schema is "repair" with the linted schema up.
  describe("shex.html, told where the lint plugin and the repair plugin are", function () {
    this.timeout(30000);
    let dom, $, shared;

    before(async function () {
      const search = "?editors=1&plugin=" + encodeURIComponent(LINT_PLUGIN) + "&plugin=" + encodeURIComponent(PLUGIN) +
            "&manifestURL=" + encodeURIComponent(MANIFEST);
      ({dom, $, shared} = await Harness.boot(PAGE, search));
    });

    after(function () { if (dom) dom.window.close(); });

    async function press (id) {
      $("#" + id).trigger("click");
      await shared.promise;
    }
    const schema = () => shared.app.Caches.inputSchema.selection.val();
    const linted = () => shared.app.schemaRevisions.textOf("linted");
    const repaired = () => shared.app.schemaRevisions.textOf("repaired");
    const status = id => shared.app.resultsTabStatus(id).text();
    const titles = (report, kind) => $(`#${report} .finding[data-kind="${kind}"]`).map((i, f) => $(f).children(".title").text()).get();
    const tabs = () => $("#schemaTabs button").map((i, b) => $(b).text()).get();
    const up = () => $("#schemaTabs button[aria-selected=true]").text();
    const bringUp = label => $("#schemaTabs button").filter((i, b) => $(b).text() === label).trigger("click");
    const resultsTabUp = () => $("#resultsTabs > ul > li").eq($("#resultsTabs").tabs("option", "active")).text();
    const LINTED = [
      "remove PREFIX spare:",
      "write xsd:integer",
      "parenthesize the two constraints beside the `|`",
      // ...which are then two values for one constraint
      "write one :status constraint, with OR",
    ];

    it("should have a screen and a results tab for each", function () {
      expect(dom.window.ShExPlugins.all().map(e => e.label)).to.deep.equal(["Lint", "Repair"]);
      expect($("#resultsTabs > ul > li").map((i, li) => $(li).text()).get()).to.deep.equal(["validation", "lint", "repair"]);
      expect($("#repairLintFirst").length, "no choice to lint first: that is the linter's screen").to.equal(0);
    });

    it("should repair the schema as it is written, while that is what is up", async function () {
      await Harness.pick($, shared, "a schema written from one order", "four orders");
      // an alternative nobody parenthesized (which makes the whole shape a choice), a datatype
      // written as a value, a prefix nobody uses: the linter's to mend, whatever the nodes say
      // (the nodes say enough here for a repair to get there too, less the prefix)
      await shared.app.Caches.inputSchema.set(
        "PREFIX : <http://a.example/>\nPREFIX xsd: <http://www.w3.org/2001/XMLSchema#>\nPREFIX spare: <http://a.example/spare#>\n\n"
          + ":Order {\n  :number [ xsd:integer ] ;\n  :status [ :open ] |\n  :status [ :shipped :cancelled ]\n}\n",
        "http://a.example/schema.shex");
      await shared.promise;
      await press("repairSchema");
      expect(status("repairReport")).to.equal("0 of 4 reference nodes conformed; 4 do after 2 changes");
      expect(repaired()).to.contain("PREFIX spare:");
      expect(tabs()).to.deep.equal(["schema", "repaired"]);
      expect(up()).to.equal("repaired");
    });

    it("should lint the repaired schema while that is up, and make a linted schema of it", async function () {
      await press("lintSchema");
      expect(status("lintReport")).to.match(/ in the repaired schema$/);
      expect($("#lintReport .finding[data-rule=unused-prefix]").length).to.equal(1);
      const was = repaired();
      await press("lintFix");
      // the linted schema is the repaired one with what changes no data's conformance fixed; the repaired one is as it was
      expect(tabs()).to.deep.equal(["schema", "linted", "repaired"]);
      expect(up()).to.equal("linted");
      expect(titles("lintReport", "linted")).to.deep.equal(["remove PREFIX spare:", "write one :status constraint, with OR"]);
      expect(linted()).to.equal(was.replace("PREFIX spare: <http://a.example/spare#>\n", "")
                                .replace("  ( :status [ :open ] |\n  :status [ :shipped :cancelled ] )\n", "  :status [ :open ] OR [ :shipped :cancelled ]\n"));
      expect(repaired()).to.equal(was);
      expect(schema()).to.contain("PREFIX spare:");
    });

    it("should lint the schema itself when that is up, and the linted schema is then of the schema", async function () {
      bringUp("schema");
      await press("lintFixAll");
      expect(titles("lintReport", "linted")).to.deep.equal(LINTED);
      expect(up()).to.equal("linted");
      expect(linted()).not.to.contain("PREFIX spare:");
      expect(linted()).to.contain("  :number xsd:integer ;\n  :status [ :open ] OR [ :shipped :cancelled ]\n");
      // the schema pane is as it was, and so is what the repairer made of it
      expect(schema()).to.contain("PREFIX spare:");
      expect(repaired()).to.contain("PREFIX spare:");
    });

    it("should repair the linted schema while that is up: what was \"lint first\"", async function () {
      await press("repairSchema");
      // the count before is of the schema the repair began with: the linted one, which needs nothing
      expect(status("repairReport")).to.equal("4 of 4 reference nodes conformed once linted; 4 do after 0 changes");
      expect($("#repairReport .finding.good").text()).to.equal("nothing to repair: every reference node conforms");
      // a repair that changed nothing leaves no repaired schema: the one there was was of the schema
      expect(tabs()).to.deep.equal(["schema", "linted"]);
      expect(repaired()).to.equal(null);
    });

    it("should write a repaired schema of the linted one, and leave the linted one as it was", async function () {
      await shared.app.Caches.inputData.refresh();
      // a node the linted schema doesn't admit: a status nobody listed
      const data = shared.app.Caches.inputData.selection.val();
      await shared.app.Caches.inputData.set(data.replace(":status :open", ":status :returned"), "http://a.example/data.ttl");
      await shared.promise;
      try {
        const was = linted();
        expect(up()).to.equal("linted");
        await press("repairSchema");
        expect(status("repairReport")).to.equal("3 of 4 reference nodes conformed once linted; 4 do after 1 change");
        expect(tabs()).to.deep.equal(["schema", "linted", "repaired"]);
        expect(up()).to.equal("repaired");
        expect(repaired()).not.to.contain("PREFIX spare:");
        expect(titles("repairReport", "round 1")).to.deep.equal(["let :status also be IRI"]);
        expect(repaired()).to.contain("  :status [ :open ] OR [ :shipped :cancelled ] OR IRI\n");
        expect(linted()).to.equal(was);
        // its changes are the repair's own: the linter's are in what it started from, and are the linted schema's to take back
        expect(titles("repairReport", "linted")).to.deep.equal([]);
        expect(resultsTabUp()).to.equal("repair");
        // one taken back from the linted schema doesn't reach the repaired one
        const repairedWas = repaired();
        await press("lintSchema");
        $("#lintReport .changes .finding").filter((i, f) => $(f).children(".title").text() === "remove PREFIX spare:")
          .children(".revert").trigger("click");
        await shared.promise;
        expect(up()).to.equal("linted");
        expect(linted()).to.contain("PREFIX spare:");
        expect(repaired()).to.equal(repairedWas);
      } finally {
        await shared.app.Caches.inputData.set(data, "http://a.example/data.ttl");
      }
    });

    it("should make the schema that is up the schema, from either screen, and leave no copy of the schema as it was", async function () {
      bringUp("repaired");
      const made = repaired();
      await press("lintUse");
      expect(schema()).to.equal(made);
      expect($("#schemaTabs").length).to.equal(0);
      expect(linted()).to.equal(null);
      expect(repaired()).to.equal(null);
      expect(status("repairReport")).to.equal("the repaired schema is now the schema");
      expect(status("lintReport")).to.not.match(/in the \w+ schema/);
      expect($("#repairReport .revert:not(:disabled)").length).to.equal(0);
      expect($("#lintReport .revert:not(:disabled)").length).to.equal(0);
    });
  });
}
