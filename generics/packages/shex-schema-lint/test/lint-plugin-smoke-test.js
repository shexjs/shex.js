/** The schema-lint plugin on the app page (doc/plugins.md): a plugin that
 * validates nothing -- it says what in the schema is wrong or probably not
 * meant, and applies the edit that fixes it.  Told where it is, shex.html
 * grows a screen with the schema and five verbs, and a results tab of
 * findings with a button for each fix.  A fix is written to the linted
 * schema -- a copy, in a tab beside the schema's own -- where it can be
 * pointed at and taken back; "use as schema" makes the copy the schema.
 * What is linted, and what a fix starts from, is whichever schema is up.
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
const PLUGIN = "../../shex-schema-lint/doc/ShExLintPlugin.js";
const MANIFEST = "../../shex-schema-lint/examples/manifest.yaml";
const LINT_ID = "http://shex.io/extensions/SchemaLint/";

if (!TEST_browser) {
  console.warn("Skipping lint-plugin-smoke-tests; to activate these tests, set environment variable TEST_browser=true");
} else {
  Harness = require("../../shex-webapp/test/harness");

  ["?editors=1", "?editors=textarea"].forEach(editors =>
    describe(`shex.html${editors}, told where the lint plugin is`, function () {
      this.timeout(30000);
      let dom, $, shared, ext;

      before(async function () {
        const search = editors + "&plugin=" + encodeURIComponent(PLUGIN) +
              "&manifestURL=" + encodeURIComponent(MANIFEST);
        ({dom, $, shared} = await Harness.boot(PAGE, search));
        ext = dom.window.ShExPlugins.byId(LINT_ID);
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
      const status = () => shared.app.resultsTabStatus("lintReport").text();
      const rules = () => $("#lintReport .finding[data-rule]").map((i, f) => $(f).attr("data-rule")).get();
      const fixes = () => $("#lintReport .finding button.fix").map((i, b) => $(b).text()).get();
      // what the fixes are written to: a copy of the schema, in a tab beside it
      const revision = () => shared.app.schemaRevisions.of("linted");
      const linted = () => revision().text();
      const tabs = () => $("#schemaTabs button").map((i, b) => $(b).text()).get();
      const made = () => $("#lintReport .changes .finding").map((i, f) => $(f).children(".kind").text() + ": " + $(f).children(".title").text()).get();

      it("should build its screen: the schema and the verbs", function () {
        expect(dom.window.ShExPlugins.all().map(e => e.label)).to.deep.equal(["Lint"]);
        expect(typeof dom.window.ShExWebApp.SchemaLint.lint).to.equal("function");
        const screen = $("#screens > .screen[data-plugin]");
        expect(screen.attr("data-plugin")).to.equal(LINT_ID);
        expect(["lintSchema", "lintFix", "lintFixAll", "lintFormat", "lintUse"].map(id => $("#" + id).text()))
          .to.deep.equal(["lint", "fix", "fix all", "format", "use as schema"]);
      });

      it("should list what it finds, each with the text it is about and its fixes", async function () {
        await open("a schema with things to fix");
        await press("lintSchema");
        expect(status()).to.equal("4 findings");
        expect($("#lintReport .packs").text()).to.equal("rules: core");
        expect(rules()).to.deep.equal(
          ["unused-prefix", "datatype-in-value-set", "datatype-is-a-shape", "unparenthesized-alternative"]);
        expect($("#lintReport .finding .line").map((i, l) => $(l).text()).get())
          .to.deep.equal(["line 3", "line 11", "line 13", "line 15"]);
        expect($("#lintReport .finding .excerpt").map((i, e) => $(e).text()).get())
          .to.deep.equal(["PREFIX foaf: <http://xmlns.com/foaf/0.1/>", "[ xsd:date ]", ":Address", "|"]);
        expect(fixes()).to.deep.equal(["remove PREFIX foaf:", "write xsd:date", "refer to the shape @:Address"]);
        // nothing has been changed: there is no linted schema, and no tab for one
        expect(revision().exists()).to.equal(false);
        expect(tabs()).to.deep.equal([]);
        expect($("#lintReport .changes").length).to.equal(0);
        // a fix that changes which data conforms says so
        expect($("#lintReport .finding button.meaning").map((i, b) => $(b).text()).get())
          .to.deep.equal(["write xsd:date", "refer to the shape @:Address"]);
      });

      if (editors === "?editors=1")
        it("should light up, in the schema, what a finding is about", async function () {
          const pane = shared.app.editorSupport.panes.inputSchema;
          const lit = [];
          const highlight = pane.highlight;
          pane.highlight = (ranges, cls, opts) => {
            lit.push({texts: ranges.map(r => schema().slice(r.from, r.to)), cls, scroll: !!(opts && opts.scroll)});
            return highlight.call(pane, ranges, cls, opts);
          };
          try {
            $("#lintReport .finding[data-rule=datatype-is-a-shape] .excerpt").trigger("click");
            expect(lit).to.deep.equal([{texts: [":Address"], cls: "shexjs-highlight-fail", scroll: true}]);
          } finally {
            pane.highlight = highlight;
          }
        });

      it("should write one finding's fix to the linted schema, beside the schema, and lint that", async function () {
        const before = schema();
        $("#lintReport .finding[data-rule=datatype-in-value-set] button.fix").trigger("click");
        await shared.promise;
        // the schema is as it was: the fix is in a copy, whose tab is up
        expect(schema()).to.equal(before);
        expect(linted()).to.contain("  :since xsd:date ? ;");
        expect(tabs()).to.deep.equal(["schema", "linted"]);
        expect($("#schemaTabs button[aria-selected=true]").text()).to.equal("linted");
        expect($("#schemaDocument > #lintedSchema.showing").length).to.equal(1);
        expect(status()).to.equal("3 findings in the linted schema");
        expect(rules()).to.deep.equal(["unused-prefix", "datatype-is-a-shape", "unparenthesized-alternative"]);
        // ...and listed under the findings, with what it was about and the button that takes it back
        expect(made()).to.deep.equal(["linted: write xsd:date"]);
        const line = $("#lintReport .changes .finding");
        expect(line.children(".was-about").text()).to.equal("[ xsd:date ]");
        expect(line.attr("data-state")).to.equal("live");
        expect(line.children(".revert").prop("disabled")).to.equal(false);
      });

      if (editors === "?editors=1")
        it("should light up a finding where it is: in the linted schema, once there is one", function () {
          const pane = shared.app.schemaImports.paneOf("linted");
          const lit = [];
          const highlight = pane.highlight;
          pane.highlight = (ranges, cls, opts) => {
            lit.push({texts: ranges.map(r => linted().slice(r.from, r.to)), cls});
            return highlight.call(pane, ranges, cls, opts);
          };
          try {
            $("#schemaTabs button").eq(0).trigger("click");
            $("#lintReport .finding[data-rule=datatype-is-a-shape] .excerpt").trigger("click");
            expect(lit).to.deep.equal([{texts: [":Address"], cls: "shexjs-highlight-fail"}]);
            expect($("#schemaTabs button[aria-selected=true]").text()).to.equal("linted");
            // ...and a change that was made, while the mouse is on its line
            lit.length = 0;
            const line = $("#lintReport .changes .finding");
            line.triggerHandler("mouseenter");
            expect(lit).to.deep.equal([{texts: ["xsd:date"], cls: "repair-lit"}]);
            line.children(".revert").triggerHandler("mouseenter");
            expect(line.children(".was").children("pre").text()).to.equal("[ xsd:date ]");
            line.children(".revert").triggerHandler("mouseleave");
            line.triggerHandler("mouseleave");
          } finally {
            pane.highlight = highlight;
          }
        });

      it("should take a fix back, and find again what it had fixed", async function () {
        $("#lintReport .changes .finding .revert").trigger("click");
        await shared.promise;
        expect(linted()).to.equal(schema());
        expect(status()).to.equal("4 findings in the linted schema");
        expect(rules()).to.include("datatype-in-value-set");
        const line = $("#lintReport .changes .finding");
        expect(line.hasClass("reverted")).to.equal(true);
        expect(line.children(".revert").prop("disabled")).to.equal(true);
      });

      it("should throw the linted schema away when its tab is closed", async function () {
        $("#schemaTabs .closeTab").trigger("click");
        await shared.promise;
        expect(revision().exists()).to.equal(false);
        expect(tabs()).to.deep.equal([]);
        expect($("#schemaDocument > #lintedSchema").length).to.equal(0);
        // what is listed is of the schema again
        expect(status()).to.equal("4 findings");
        expect($("#lintReport .changes").length).to.equal(0);
      });

      it("should not apply a fix to a schema that changed since it was linted", async function () {
        const edited = schema().replace(":city xsd:string", ":city xsd:string ;\n  :zip xsd:string ?");
        await write(edited);
        $("#lintReport .finding[data-rule=datatype-is-a-shape] button.fix").trigger("click");
        await shared.promise;
        expect(schema()).to.equal(edited);
        expect(revision().exists()).to.equal(false);
        expect(status()).to.match(/^the schema has changed since it was linted/);
        expect(rules().length).to.equal(4);
      });

      it("should have no linted schema left of a schema that was edited", async function () {
        $("#lintReport .finding[data-rule=datatype-in-value-set] button.fix").trigger("click");
        await shared.promise;
        expect(tabs()).to.deep.equal(["schema", "linted"]);
        await write(schema().replace(":zip xsd:string ?", ":zip xsd:string"));
        // the copy was of the schema as it was; the report is of the schema as it is
        expect(revision().exists()).to.equal(false);
        expect(tabs()).to.deep.equal([]);
        expect(status()).to.equal("4 findings");
      });

      it("should fix only what changes no data's conformance, when asked to fix", async function () {
        await press("lintFix");
        expect(schema()).to.contain("foaf");
        expect(linted()).not.to.contain("foaf");
        expect(linted()).to.contain(":address :Address ? ;");
        expect(status()).to.equal("1 fix applied; 3 left");
        expect(rules()).to.deep.equal(["datatype-in-value-set", "datatype-is-a-shape", "unparenthesized-alternative"]);
        expect(made()).to.deep.equal(["linted: remove PREFIX foaf:"]);
      });

      it("should start from whichever schema is up: go on with the linted one, or make another of the schema", async function () {
        // the linted schema is up, and was what was linted: a fix goes on with it
        expect($("#schemaTabs button[aria-selected=true]").text()).to.equal("linted");
        $("#lintReport .finding[data-rule=datatype-in-value-set] button.fix").trigger("click");
        await shared.promise;
        expect(made()).to.deep.equal(["linted: remove PREFIX foaf:", "linted: write xsd:date"]);
        expect(status()).to.equal("2 findings in the linted schema");
        // with the schema up, lint is of the schema...
        $("#schemaTabs button").eq(0).trigger("click");
        await press("lintSchema");
        expect(status()).to.equal("4 findings");
        expect(rules()).to.include("unused-prefix");
        // (...with what is in the linted schema still listed)
        expect(made().length).to.equal(2);
        // ...and a fix is of the schema: the linted schema is then the schema with that fix
        $("#lintReport .finding[data-rule=datatype-in-value-set] button.fix").trigger("click");
        await shared.promise;
        expect(made()).to.deep.equal(["linted: write xsd:date"]);
        expect(linted()).to.contain("PREFIX foaf:");
        expect($("#schemaTabs button[aria-selected=true]").text()).to.equal("linted");
        expect(status()).to.equal("3 findings in the linted schema");
      });

      it("should fix everything that has a fix, when asked to fix all, and the data then conforms", async function () {
        await open("a schema with things to fix", "a contact with an address");
        await Harness.validate($, shared);
        expect($("#fixedMap .pair.fails").length, "fails as written").to.equal(1);
        await press("lintFixAll");
        expect(linted()).to.contain(":address @:Address ? ;");
        expect(status()).to.equal("3 fixes applied (some change which data conforms: read the linted schema); 1 left");
        expect(made().length).to.equal(3);
        // what is left has no fix: where the alternative ends is the author's to say
        expect(rules()).to.deep.equal(["unparenthesized-alternative"]);
        expect(fixes()).to.deep.equal([]);
        // the schema is still what fails, until the linted one is made the schema
        expect(schema()).to.contain(":address :Address ? ;");
        await press("lintUse");
        expect(schema()).to.contain(":address @:Address ? ;");
        expect(revision().exists()).to.equal(false);
        expect(tabs()).to.deep.equal([]);
        expect(status()).to.equal("1 finding");
        await Harness.validate($, shared);
        expect($("#fixedMap .pair.passes").length, "conforms once fixed").to.equal(1);
      });

      it("should say so when there is nothing to find", async function () {
        await write("PREFIX : <http://a.example/>\n\n:S {\n  :p .\n}\n");
        await press("lintSchema");
        expect(status()).to.equal("nothing found");
        expect($("#lintReport .finding.good").text()).to.equal("nothing found");
      });

      it("should find a schema that doesn't parse, and mend it", async function () {
        await write("PREFIX : <http://a.example/>\n\n:S {\n  :p .\n  :q .\n}\n");
        await press("lintSchema");
        expect(rules()).to.deep.equal(["syntax"]);
        expect($("#lintReport .finding").hasClass("error")).to.equal(true);
        await press("lintFix");
        expect(linted()).to.contain(":p . ;\n  :q .");
        expect(status()).to.equal("1 fix applied; nothing left");
      });

      it("should lay the schema out", async function () {
        await write("PREFIX : <http://a.example/>\n:S{:p . ;   # the first\n:q [ 1 2 ]}\n");
        await press("lintFormat");
        expect(linted()).to.equal("PREFIX : <http://a.example/>\n:S {\n  :p . ;  # the first\n  :q [ 1 2 ]\n}\n");
        expect(schema()).to.contain(":S{:p .");
        expect(made()).to.deep.equal(["format: lay the schema out"]);
        expect(status()).to.equal("laid out");
        await press("lintFormat");
        expect(status()).to.equal("already laid out");
        // taken back, the schema is as it was written
        $("#lintReport .changes .finding .revert").trigger("click");
        await shared.promise;
        expect(linted()).to.equal(schema());
      });

      it("should use the rule packs left beside it", async function () {
        const packs = dom.window.ShExWebApp.SchemaPacks;
        packs.push({name: "house", lintRules: {name: "house", rules: [{
          id: "house/no-q", severity: "warning", description: "no :q here",
          check: ctx => ctx.text.includes(":q") ? [{rule: "house/no-q", severity: "warning", message: "no :q here"}] : [],
        }]}});
        try {
          await press("lintSchema");
          expect($("#lintReport .packs").text()).to.equal("rules: core, house");
          expect(rules()).to.deep.equal(["house/no-q"]);
        } finally {
          packs.pop();
        }
      });

      it("should go when unloaded", async function () {
        await shared.app.unloadPlugin(LINT_ID);
        expect($("#lintReport").length).to.equal(0);
        expect($("#lintSchema").length).to.equal(0);
        expect(dom.window.ShExPlugins.all().length).to.equal(0);
      });
    }));
}
