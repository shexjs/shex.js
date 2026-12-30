/** The shape map of a schema that doesn't parse (ShExShapeMapCache).
 * Resolving a map takes the names a schema declares -- its prefixes and
 * base -- and nothing of its shapes, so the map is built all the same, from
 * the directives read off the schema's text; the schema's failure is still
 * what the page reports.  A plugin that mends schemas reads its reference
 * nodes from this map.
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
// no `;` between the two constraints
const BROKEN = "BASE <http://a.example/schemas/>\nPREFIX : <http://a.example/>\nPREFIX xsd: <http://www.w3.org/2001/XMLSchema#>\n\n"
      + ":S {\n  :p xsd:integer\n  :q .\n}\n";
const MENDED = BROKEN.replace("xsd:integer\n", "xsd:integer ;\n");
const DATA = "PREFIX : <http://a.example/>\n:n :p 1 ; :q 2 .\n:m :p 3 ; :q 4 .\n";

if (!TEST_browser) {
  console.warn("Skipping shapemap-broken-schema-tests; to activate these tests, set environment variable TEST_browser=true");
} else {
  Harness = require("./harness");

  ["?editors=1", "?editors=textarea"].forEach(editors =>
    describe(`shex.html${editors} with a schema that doesn't parse`, function () {
      this.timeout(20000);
      let dom, $, shared;
      const fixed = () => $("#fixedMap tr").map((i, tr) =>
        $(tr).find("input.focus").val() + "@" + $(tr).find("input.inputShape").val()).get();

      before(async function () {
        const search = editors + "&schema=" + encodeURIComponent(BROKEN) + "&data=" + encodeURIComponent(DATA)
              + "&shape-map=" + encodeURIComponent(":n@:S,{FOCUS :p _}@<S2>");
        ({dom, $, shared} = await Harness.boot(PAGE, search));
      });
      after(function () { if (dom) dom.window.close(); });

      it("should say the schema doesn't parse", function () {
        expect($("#results .error h3").text()).to.match(/error parsing input schema/);
        expect($("#queryMap").hasClass("error"), "the map is not what is wrong").to.equal(false);
      });

      it("should build the map all the same, with the names the schema's text declares", function () {
        const meta = shared.app.Caches.inputSchema.meta;
        expect(meta.prefixes).to.deep.equal({"": "http://a.example/", xsd: "http://www.w3.org/2001/XMLSchema#"});
        expect(meta.base).to.equal("http://a.example/schemas/");
        expect($("#editMap .pair").length).to.equal(2);
        // a triple pattern asks the data, which parses
        expect(fixed()).to.deep.equal([":n@:S", ":n@<S2>", ":m@<S2>"]);
        expect(shared.app.fixValidationShapeMapEntry(":n", ":S")).to.deep.include({shape: "http://a.example/S"});
        expect(shared.app.fixValidationShapeMapEntry(":n", "<S2>")).to.deep.include({shape: "http://a.example/schemas/S2"});
      });

      it("should validate with that map once the schema is mended", async function () {
        await shared.app.Caches.inputSchema.set(MENDED, "http://a.example/schema.shex");
        await shared.promise;
        $("#queryMap").val(":n@:S,:m@:S");
        expect(await shared.app.Caches.shapeMap.copyQueryMapToEditMap(), "no errors").to.deep.equal([]);
        expect($("#results .error").length, "nothing wrong any more").to.equal(0);
        expect(fixed()).to.deep.equal([":n@:S", ":m@:S"]);
        await Harness.validate($, shared);
        expect($("#fixedMap .pair.passes").length, "both conform").to.equal(2);
      });
    }));
}
