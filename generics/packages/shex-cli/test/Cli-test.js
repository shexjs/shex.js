/* Test shex.js command line scripts.
 * can be used with a provided HTTP server à la:
 *   HTTPTEST="http://raw.githubusercontent-local.com/shexSpec/shex.js/main/packages/shex-cli/test/" mocha ...
 */

"use strict";
const TEST_cli = require("./testGate.js")("TEST_cli");
const TIME = "TIME" in process.env;
const TestUtils = require("@shexjs/util/tools/common-test-infrastructure.js");
const X = require('../lib/ExitCode'); // short name for brevity in tests

const HTTPTEST = "HTTPTEST" in process.env ?
      process.env.HTTPTEST :
      TestUtils.startLocalServer(
        "127.0.0.1", // a literal address: the name "localhost" resolves to
                     // [::1, 127.0.0.1] and Node's Happy Eyeballs connect
                     // races nock's socket passthrough into "read EINVAL"
                     // on Linux (seen on CI Nodes 20 and 22)
        "/shexSpec/shex.js/main/packages/shex-cli/test/", // use the same path as rawgit, in case it's ever helpful
        __dirname, // server root
      );

// the one node most rows validate, and a closed shape it fails
const X1 = ["-x", "cli/1dotOr2dot.shex", "-d", "cli/p2p3.ttl", "-n", "x", "-s", "http://a.example/S1"];
const CLOSED4 = ["-x", "cli/1dotOr2dotCLOSED.shex", "-d", "cli/p2p3p4.ttl", "-n", "x", "-s", "http://a.example/S1"];

const AllTests = {
  "validate": [
    // pleas for help
    { name: "help" , args: ["--help"], resultMatch: "example", status: X.help },
    { name: "help-simple" , args: ["--help", "-x", "cli/1dotOr2dot.shex", "-s", "<http://a.example/S1>", "-d", "cli/p1.ttl", "-n", "<x>"], resultMatch: "example", status: X.help },
    { name: "help-simple-json" , args: ["--help", "--json-manifest", "cli/manifest-simple.json"], resultMatch: "example", status: X.help },
    { name: "help-simple-jsonld" , args: ["--help", "--json-manifest", "cli/manifest-simple.jsonld"], resultMatch: "example", status: X.help },
    { name: "help-simple-as-jsonld" , args: ["--help", "--jsonld-manifest", "cli/manifest-simple.jsonld"], resultMatch: "example", status: X.help },
    { name: "help-simple-as-turtle" , args: ["--help", "--turtle-manifest", "cli/manifest-simple.ttl"], resultMatch: "example", status: X.help },
    { name: "help-results", args: ["--help", "--json-manifest", "cli/manifest-results.json"], resultMatch: "example", status: X.help },

    // bogus command line
    { name: "garbage" , args: ["--garbage"], errorMatch: "(Invalid|Unknown) option", status: X.bad_argument },
    { name: "garbage-simple" , args: ["--garbage", "-x", "cli/1dotOr2dot.shex", "-s", "<http://a.example/S1>", "-d", "cli/p1.ttl", "-n", "<x>"], errorMatch: "(Invalid|Unknown) option", status: X.bad_argument },
    { name: "garbage-simple-json" , args: ["--garbage", "--json-manifest", "cli/manifest-simple.json"], errorMatch: "(Invalid|Unknown) option", status: X.bad_argument },
    { name: "garbage-simple-jsonld" , args: ["--garbage", "--json-manifest", "cli/manifest-simple.jsonld"], errorMatch: "(Invalid|Unknown) option", status: X.bad_argument },
    { name: "garbage-simple-as-jsonld" , args: ["--garbage", "--jsonld-manifest", "cli/manifest-simple.jsonld"], errorMatch: "(Invalid|Unknown) option", status: X.bad_argument },
    { name: "garbage-simple-as-turtle" , args: ["--garbage", "--turtle-manifest", "cli/manifest-simple.ttl"], errorMatch: "(Invalid|Unknown) option", status: X.bad_argument },
    { name: "garbage-results", args: ["--garbage", "--json-manifest", "cli/manifest-results.json"], errorMatch: "(Invalid|Unknown) option", status: X.bad_argument },

    // missing file resources
    { name: "simple-bad-shex-file" , args: ["-x", "cli/1dotOr2dot.shex999", "-s", "<http://a.example/S1>", "-d", "cli/p1.ttl", "-n", "<x>"], errorMatch: "ENOENT", status: X.file_not_found},
    { name: "simple-bad-data-file" , args: ["-x", "cli/1dotOr2dot.shex", "-s", "<http://a.example/S1>", "-d", "cli/p1.ttl999", "-n", "<x>"], errorMatch: "ENOENT", status: X.file_not_found },
    { name: "simple-missing-json-file" , args: ["--json-manifest", "cli/manifest-simple.json999"], errorMatch: "ENOENT", status: X.manifest_not_found },
    { name: "results-missing-file", args: ["--json-manifest", "cli/manifest-results-missing.json"], errorMatch: "ENOENT", status: X.file_not_found },
    //  --dry-run
    { name: "simple-bad-shex-file-dry" , args: ["-x", "cli/1dotOr2dot.shex999", "-s", "<http://a.example/S1>", "-d", "cli/p1.ttl", "-n", "<x>", "--dry-run"], errorMatch: "ENOENT", status: X.file_not_found },
    { name: "results-missing-file-dry", args: ["--json-manifest", "cli/manifest-results-missing.json", "--dry-run"], errorMatch: "ENOENT", status: X.file_not_found },

    // missing web resources
    { name: "simple-bad-shex-http" , args: ["-x", HTTPTEST + "cli/1dotOr2dot.shex999", "-s", "<http://a.example/S1>", "-d", HTTPTEST + "cli/p1.ttl", "-n", "<x>"], errorMatch: "Not Found", status: X.resource_not_found },
    { name: "simple-bad-data-http" , args: ["-x", HTTPTEST + "cli/1dotOr2dot.shex", "-s", "<http://a.example/S1>", "-d", HTTPTEST + "cli/p1.ttl999", "-n", "<x>"], errorMatch: "Not Found", status: X.resource_not_found },
    { name: "simple-bad-json-http" , args: ["--json-manifest", HTTPTEST + "cli/manifest-simple.json999"], errorMatch: "Not Found", status: X.manifest_not_found },
    { name: "simple-bad-shex-mixed", args: ["-x", HTTPTEST + "cli/1dotOr2dot.shex999", "-s", "<http://a.example/S1>", "-d", "cli/p1.ttl", "-n", "<x>"], errorMatch: "Not Found", status: X.resource_not_found },
    { name: "simple-bad-data-missed", args: ["-x", "cli/1dotOr2dot.shex", "-s", "<http://a.example/S1>", "-d", HTTPTEST + "cli/p1.ttl999", "-n", "<x>"], errorMatch: "Not Found", status: X.resource_not_found },
    { name: "results-missing-http", args: ["--json-manifest", HTTPTEST + "cli/manifest-results-missing.json"], errorMatch: "Not Found", status: X.resource_not_found },
    //  --dry-run
    { name: "simple-bad-shex-http-dry" , args: ["-x", HTTPTEST + "cli/1dotOr2dot.shex999", "-s", "<http://a.example/S1>", "-d", HTTPTEST + "cli/p1.ttl", "-n", "<x>", "--dry-run"], errorMatch: "Not Found", status: X.resource_not_found },
    { name: "results-missing-http-dry", args: ["--json-manifest", HTTPTEST + "cli/manifest-results-missing.json", "--dry-run"], errorMatch: "Not Found", status: X.resource_not_found },

    // local file access
    { name: "simple-local" , args: ["-x", "cli/1dotOr2dot.shex", "-s", "<http://a.example/S1>", "-d", "cli/p1.ttl", "-n", "<x>"], result: "cli/1dotOr2dot_pass_p1.val", status: X.shape_test_pass },
    { name: "simple-local-map" , args: ["-x", "cli/1dotOr2dot.shex", "-d", "cli/p1.ttl", "-m", "<x>@<http://a.example/S1>"], result: "cli/1dotOr2dot_pass_p1.val", status: X.shape_test_pass },
    { name: "closed-local" , args: ["-x", "cli/1dotOr2dotCLOSED.shex", "-s", "<http://a.example/S1>", "-d", "cli/p2p3.ttl", "-n", "<x>"], result: "cli/1dotOr2dot_pass_p2p3.val", status: X.shape_test_pass },
    { name: "closed-fail" , args: ["-x", "cli/1dotOr2dotCLOSED.shex", "-s", "<http://a.example/S1>", "-d", "cli/p2p3p4.ttl", "-n", "<x>"], result: "cli/1dotOr2dotCLOSED_fail_p4.val", status: X.shape_test_fail },
    { name: "missing-node" , args: ["-x", "cli/1dotOr2dot.shex", "-s", "<http://a.example/S1>", "-d", "cli/p1.ttl", "-n", "<x999>"], result: "cli/1dotOr2dot_fail_p1_p2_p3.val", status: X.shape_test_fail },
    { name: "missing-shape" , args: ["-x", "cli/1dotOr2dot.shex", "-s", "<http://a.example/S1999>", "-d", "cli/p1.ttl", "-n", "<x>"], errorMatch: "example/S1\n", status: X.term_not_found },
    { name: "slurp" , args: ["-x", "cli/1dotOr2dot.shex", "-s", "<http://a.example/S1>", "-d", "cli/p2p3p5.ttl", "-n", "<x>", "--slurp"], resultMatch: "PREFIX : <http://a.example/>", status: X.shape_test_pass },
    { name: "slurp-all" , args: ["-x", "cli/1dotOr2dot.shex", "-s", "<http://a.example/S1>", "-d", "cli/p2p3p5.ttl", "-n", "<x>", "--slurp-all"], resultMatch: "\"p5-0\"", status: X.shape_test_pass },

    // START
    { name: "simple-local-start" , args: ["-x", "cli/1dotOr2dot.shex", "-d", "cli/p1.ttl", "-n", "<x>"], result: "cli/1dotOr2dot_pass_p1.val", status: X.shape_test_pass },
    { name: "simple-local-start-map" , args: ["-x", "cli/1dotOr2dot.shex", "-d", "cli/p1.ttl", "-m", "<x>@START"], result: "cli/1dotOr2dot_pass_p1.val", status: X.shape_test_pass },

    // IMPORT
    { name: "3circRef-local" , args: ["-x", "cli/3circRefS1-IS2-IS3-IS3.shex", "-s", "<http://a.example/S1>", "-d", "cli/3circRefPlus1_pass-open.ttl", "-n", "<http://a.example/n1>"], result: "cli/3circRefPlus1_pass-open.val", status: X.shape_test_pass },

    // --extension
    //   extension-test exports a plain object; fail(o) semAct forces a Failure adorned with semActResults
    { name: "extension-test-fail" , args: ["-x", "cli/1dotTestFail.shex", "-s", "<http://a.example/S1>", "-d", "cli/p1.ttl", "-n", "<x>", "--extension", "../../extension-test/lib/shex-extension-test.js"], resultMatch: "\"semActResults\"[\\s\\S]*http://shex.io/extensions/Test/", status: X.shape_test_fail },
    { name: "extension-test-by-name" , args: ["-x", "cli/1dotTestFail.shex", "-s", "<http://a.example/S1>", "-d", "cli/p1.ttl", "-n", "<x>", "--extension", "@shexjs/extension-test"], resultMatch: "\"semActResults\"[\\s\\S]*http://shex.io/extensions/Test/", status: X.shape_test_fail },
    //   extension-wasi initializes asynchronously; validate must await its ready() before dispatching
    { name: "extension-wasi-ready" , args: ["-x", "../../extension-wasi/test/wasi/1dotCode3fail.shex", "-s", "<http://a.example/S1>", "-d", "cli/p1.ttl", "-n", "<x>", "--extension", "@shexjs/extension-wasi"], resultMatch: "\"SemActFailure\"[\\s\\S]*http://shex.io/extensions/WASI/", status: X.shape_test_fail },
    //   extension-shacl-sparql answers asynchronously (asynchronous: true); validate must drive validateShapeMapAsync
    { name: "extension-shacl-sparql-fail" , args: ["-x", "../../extension-shacl-sparql/test/cli/events.shex", "-s", "<http://a.example/Event>", "-d", "../../extension-shacl-sparql/test/cli/events-bad.ttl", "-n", "<http://a.example/conf>", "--extension", "@shexjs/extension-shacl-sparql"], resultMatch: "the event ends before it starts", status: X.shape_test_fail },
    { name: "extension-shacl-sparql-pass" , args: ["-x", "../../extension-shacl-sparql/test/cli/events.shex", "-s", "<http://a.example/Event>", "-d", "../../extension-shacl-sparql/test/cli/events-ok.ttl", "-n", "<http://a.example/conf>", "--extension", "@shexjs/extension-shacl-sparql"], resultMatch: "\"ShapeTest\"", status: X.shape_test_pass },
    //   extension-path-assert reads through the validator's db, so the synchronous CLI needs nothing more
    { name: "extension-path-assert-fail" , args: ["-x", "../../extension-path-assert/test/cli/events.shex", "-s", "<http://a.example/Event>", "-d", "../../extension-path-assert/test/cli/events-bad.ttl", "-n", "<http://a.example/conf>", "--extension", "@shexjs/extension-path-assert"], resultMatch: "assertion failed: :end >= :start", status: X.shape_test_fail },
    { name: "extension-path-assert-pass" , args: ["-x", "../../extension-path-assert/test/cli/events.shex", "-s", "<http://a.example/Event>", "-d", "../../extension-path-assert/test/cli/events-ok.ttl", "-n", "<http://a.example/conf>", "--extension", "@shexjs/extension-path-assert"], resultMatch: "\"ShapeTest\"", status: X.shape_test_pass },
    //   extension-map exports a factory function; map bindings appear in the passing result structure
    { name: "extension-map" , args: ["-x", "../../extension-map/examples/BPfhir-schema.shex", "-d", "../../extension-map/examples/BPfhir-instance.ttl", "-n", "tag:BPfhir123", "--extension", "../../extension-map/lib/shex-extension-map.js"], resultMatch: "http://shex.io/extensions/Map/#", status: X.shape_test_pass },

    // manifest
    { name: "simple-json" , args: ["--json-manifest", "cli/manifest-simple.json"], result: "cli/1dotOr2dot_pass_p1.val", status: X.val_match_pass },
    { name: "simple-jsonld" , args: ["--json-manifest", "cli/manifest-simple.jsonld"], result: "cli/1dotOr2dot_pass_p1.val", status: X.val_match_pass },
    { name: "simple-as-jsonld" , args: ["--jsonld-manifest", "cli/manifest-simple.jsonld"], result: "cli/1dotOr2dot_pass_p1.val", status: X.val_match_pass },
    { name: "simple-as-turtle" , args: ["--turtle-manifest", "cli/manifest-simple.ttl"], result: "cli/1dotOr2dot_pass_p1.val", status: X.val_match_pass },
    { name: "json-override" , args: ["--json-manifest", "cli/manifest-simple.json", "-n", "<x>", "-s", "<http://a.example/S1>"], result: "cli/1dotOr2dot_pass_p1.val", status: X.val_match_pass },
    { name: "json-override-fail" , args: ["--json-manifest", "cli/manifest-simple.json", "-n", "<x999>", "-s", "<http://a.example/S1>"], result: "cli/1dotOr2dot_fail_p1_p2_p3.val", status: X.shape_test_fail },
    { name: "turtle-override" , args: ["--turtle-manifest", "cli/manifest-simple.ttl", "-n", "<x>", "-s", "<http://a.example/S1>"], result: "cli/1dotOr2dot_pass_p1.val", status: X.val_match_pass },
    { name: "turtle-override-fail" , args: ["--turtle-manifest", "cli/manifest-simple.ttl", "-n", "<x999>", "-s", "<http://a.example/S1>"], result: "cli/1dotOr2dot_fail_p1_p2_p3.val", status: X.shape_test_fail },
    // a manifest whose schema (as ShExR) and data are its own graph: the entry
    // names the schema node with a fragment, the data with the document, and
    // the focus and shape as shex:node and shex:shape
    { name: "all-rdf-manifest", args: ["--turtle-manifest", "../../shex-webapp/examples/manifest-clinObs-allRdf.ttl"], resultMatch: '"type": "ShapeTest"', status: X.shape_test_pass },
    { name: "all-rdf-override-fail", args: ["--turtle-manifest", "../../shex-webapp/examples/manifest-clinObs-allRdf.ttl", "-n", "<http://hl7.example/Practitioner7>"], resultMatch: '"type": "Failure"', status: X.shape_test_fail },
    // the same document given as a ShExR schema (-r) and as data, the shape relative to the schema
    { name: "shexr-schema", args: ["-r", "../../shex-webapp/examples/manifest-clinObs-allRdf.ttl", "-d", "../../shex-webapp/examples/manifest-clinObs-allRdf.ttl", "-n", "http://hl7.example/Obs1", "-s", "ObservationShape"], resultMatch: '"type": "ShapeTest"', status: X.shape_test_pass },
    { name: "shexr-schema-fail", args: ["-r", "../../shex-webapp/examples/manifest-clinObs-allRdf.ttl", "-d", "../../shex-webapp/examples/manifest-clinObs-allRdf.ttl", "-n", "http://hl7.example/Practitioner7", "-s", "ObservationShape"], resultMatch: '"type": "Failure"', status: X.shape_test_fail },
    { name: "results", args: ["--json-manifest", "cli/manifest-results.json"], resultText: "true\ntrue\ntrue\ntrue\ntrue\ntrue\ntrue\n", status: X.val_match_pass },
    { name: "test-name", args: ["--json-manifest", "cli/manifest-results.json", "--test-name", "1dotOr2dot-someOf_pass_p1-p2p3"], resultText: "true\n", status: X.val_match_pass },
    { name: "shape-map", args: ["--json-manifest", "cli/manifest-results.json", "--queryMap", '[{"node":"x", "shape":"http://a.example/S1"}]'], resultText: "true\ntrue\ntrue\ntrue\ntrue\ntrue\ntrue\n", status: X.val_match_pass },
    { name: "shape-map-fail", args: ["--json-manifest", "cli/manifest-results.json", "--queryMap", '[{"node":"y", "shape":"http://a.example/S1"}]'], resultMatch: "false", status: X.val_match_fail },
    //  --dry-run
    { name: "simple-dry" , args: ["-x", "cli/1dotOr2dot.shex", "-s", "<http://a.example/S1>", "-d", "cli/p1.ttl", "-n", "<x>", "--dry-run"], resultText: "", status: X.dry_run },
    { name: "simple-as-jsonld-dry" , args: ["--jsonld-manifest", "cli/manifest-simple.jsonld", "--dry-run"], resultText: "", status: X.dry_run },
    { name: "simple-as-jsonld-dry-inv" , args: ["--jsonld-manifest", "cli/manifest-simple.jsonld", "--dry-run", "--invocation"], resultMatch: "../bin/validate", status: X.dry_run },

    // HTTP access via raw.githubusercontent.com
    { name: "simple-http" , args: ["-x", HTTPTEST + "cli/1dotOr2dot.shex", "-s", "<http://a.example/S1>", "-d", HTTPTEST + "cli/p1.ttl", "-n", "<x>"], result: HTTPTEST + "cli/1dotOr2dot_pass_p1.val", status: X.val_match_pass },
    { name: "simple-json-http" , args: ["--json-manifest", HTTPTEST + "cli/manifest-simple.json"], result: HTTPTEST + "cli/1dotOr2dot_pass_p1.val", status: X.val_match_pass },
    { name: "simple-jsonld-http" , args: ["--json-manifest", HTTPTEST + "cli/manifest-simple.jsonld"], result: HTTPTEST + "cli/1dotOr2dot_pass_p1.val", status: X.val_match_pass },
    { name: "simple-as-jsonld-http" , args: ["--jsonld-manifest", HTTPTEST + "cli/manifest-simple.jsonld"], result: HTTPTEST + "cli/1dotOr2dot_pass_p1.val", status: X.val_match_pass },
    { name: "simple-as-turtle-http" , args: ["--turtle-manifest", HTTPTEST + "cli/manifest-simple.ttl"], result: HTTPTEST + "cli/1dotOr2dot_pass_p1.val", status: X.val_match_pass },
    { name: "results-http", args: ["--json-manifest", HTTPTEST + "cli/manifest-results.json"], resultText: "true\ntrue\ntrue\ntrue\ntrue\ntrue\ntrue\n", status: X.val_match_pass },
    // options and diagnostics the rows above never reached (coverage-driven)
    { name: "coverage-bad", args: [...X1, "--coverage", "bogus"], errorMatch: "unknown coverage option", status: X.bad_argument },
    { name: "explain-bad", args: [...X1, "--explain", "bogus"], errorMatch: "--explain takes", status: X.bad_argument },
    { name: "verbose", args: [...X1, "--verbose"], resultMatch: "validating .* over 2 triples against", status: X.shape_test_pass },
    { name: "query", args: [...X1, "--query"], resultMatch: ":p2 \"p2-0\"", status: X.graph_match_pass },
    { name: "remainder", args: [...X1, "--remainder"], resultMatch: "^# <.*>@<http://a.example/S1>", status: X.graph_match_pass },
    { name: "invocation-dry", args: [...X1, "-i", "--dry-run"], resultMatch: "validate -x 'cli/1dotOr2dot.shex'", status: X.dry_run },
    { name: "invocation-options", args: [...X1, "-i", "--dry-run", "--regex-module", "eval-simple-1err", "--result", "cli/1dotOr2dot_pass_p2p3.val"], resultMatch: "--result 'cli/1dotOr2dot_pass_p2p3.val'", status: X.dry_run },
    { name: "regex-module-list", args: [...X1, "--regex-module", "?"], resultMatch: "eval-threaded-nerr", status: X.help },
    { name: "regex-module-package", args: [...X1, "--regex-module", "@shexjs/eval-simple-1err"], resultMatch: "ShapeTest", status: X.shape_test_pass },
    { name: "regex-module-short", args: [...X1, "--regex-module", "eval-simple-1err"], resultMatch: "ShapeTest", status: X.shape_test_pass },
    { name: "regex-module-missing", args: [...X1, "--regex-module", "no-such-module"], errorMatch: "Cannot find module 'no-such-module'", status: 1 }, // an uncaught require error
    { name: "exec", args: [...X1, "--exec", "return {type: \"Exec\", validator: typeof validator}"], resultMatch: "\"validator\": \"object\"", status: X.shape_test_pass },
    { name: "result-true", args: [...X1, "--result", "true"], resultMatch: "^true", status: X.val_match_pass },
    { name: "result-true-fails", args: [...CLOSED4, "--result", "true"], resultMatch: "^false", status: X.val_match_fail },
    { name: "result-file", args: [...X1, "--result", "cli/1dotOr2dot_pass_p2p3.val"], resultMatch: "^true", status: X.val_match_pass },
    { name: "human-pass", args: [...X1, "--human"], resultMatch: "x@http://a.example/S1", status: X.shape_test_pass },
    { name: "human-fail", args: [...CLOSED4, "--human"], resultMatch: "to conform: remove 1 :p4", status: X.shape_test_fail },
    { name: "human-explain-errors", args: [...CLOSED4, "--human", "--explain", "errors"], resultMatch: "unexpected in a closed shape", status: X.shape_test_fail },
    { name: "terse", args: [...X1, "--terse"], resultMatch: "ShapeTest", status: X.shape_test_pass },
    { name: "quiet", args: [...X1, "--quiet"], resultMatch: "^$", status: X.shape_test_pass },
    { name: "slurp-all", args: [...X1, "--slurp-all"], resultMatch: "PREFIX : <http://a.example/>", status: X.shape_test_pass },
    { name: "track", args: [...X1, "--track"], resultMatch: "@:S1 2 triples", status: X.shape_test_pass },
    { name: "sort-quads", args: [...X1, "--sort-quads"], resultMatch: "ShapeTest", status: X.shape_test_pass },
    { name: "provenance", args: [...X1, "--provenance"], resultMatch: "ShapeTest", status: X.shape_test_pass },
    { name: "skipCycleCheck", args: [...X1, "--skipCycleCheck"], resultMatch: "ShapeTest", status: X.shape_test_pass },
    { name: "schema-then-data-as-x", args: ["-x", "cli/1dotOr2dot.shex", "-x", "cli/p2p3.ttl", "-n", "x", "-s", "http://a.example/S1"], resultMatch: "ShapeTest", status: X.shape_test_pass },
    { name: "json-then-data-as-j", args: ["-j", "cli/1dotOr2dot.json", "-j", "cli/p2p3.ttl", "-n", "x", "-s", "http://a.example/S1"], resultMatch: "ShapeTest", status: X.shape_test_pass },
    { name: "duplicate-shapes-identical", args: ["-x", "cli/1dotOr2dot.shex", "-x", "cli/noStart.shex", "-d", "cli/p2p3.ttl", "-n", "x", "-s", "http://a.example/S1"], errorMatch: "Duplicate definitions for http://a.example/S1", status: X.shape_test_pass }, // (one criterion per row: the warning on stderr)
    { name: "conflicting-shapes", args: ["-x", "cli/1dotOr2dot.shex", "-x", "cli/S1-different.shex", "-d", "cli/p2p3.ttl", "-n", "x", "-s", "http://a.example/S1"], errorMatch: "Conflicing definitions", status: X.unspecified_error },
    { name: "diagnose-dry", args: ["-x", "cli/1dotOr2dot.shex", "--diagnose", "--dry-run"], resultMatch: "Found 0 redefinitions, 0 errors", status: X.dry_run },
    { name: "diagnose-redefinitions", args: ["-x", "cli/1dotOr2dot.shex", "-x", "cli/noStart.shex", "-d", "cli/p2p3.ttl", "--diagnose", "--dry-run"], resultMatch: "1 Redefinitions:\\n  <http://a.example/S1>: 2 defintions", status: X.shape_test_fail },
    { name: "guess-shape", args: ["-x", "cli/noStart.shex", "-d", "cli/p2p3.ttl", "-n", "x"], resultMatch: "Guessing shape http://a.example/S1", status: X.shape_test_pass },
    { name: "no-shape-at-all", args: ["-x", "cli/empty.shex", "-d", "cli/p2p3.ttl", "-n", "x"], errorMatch: "No shape specified", status: X.bad_argument },
    { name: "no-node", args: ["-x", "cli/1dotOr2dot.shex", "-d", "cli/p2p3.ttl", "-s", "http://a.example/S1"], resultMatch: "Failure", status: X.shape_test_fail },
    { name: "unknown-node", args: ["-x", "cli/1dotOr2dot.shex", "-d", "cli/p2p3.ttl", "-n", "y", "-s", "http://a.example/S1"], resultMatch: "Failure", status: X.shape_test_fail },
    { name: "node-type", args: ["-x", "cli/1dotOr2dot.shex", "-d", "cli/typed.ttl", "-t", "http://a.example/T", "-s", "http://a.example/S1"], resultMatch: "cli/x\"", status: X.shape_test_pass },
    { name: "node-type-missing", args: ["-x", "cli/1dotOr2dot.shex", "-d", "cli/typed.ttl", "-t", "http://a.example/Nope", "-s", "http://a.example/S1"], errorMatch: "no default found looking for type", status: X.unspecified_error },
    { name: "grep", args: [...X1, "--grep"], resultMatch: "ShapeTest", status: X.shape_test_pass },
    { name: "grep-list", args: [...X1, "--grep", "--list"], resultMatch: "^\\[\\s*\"file:.*/cli/x\"\\s*\\]", status: X.shape_test_pass },
    { name: "grep-verbose", args: [...X1, "--grep", "--verbose"], resultMatch: "validating .* over 2 triples", status: X.shape_test_pass },
    { name: "grep-two-nodes", args: ["-x", "cli/1dotOr2dot.shex", "-d", "cli/p2p3.ttl", "-m", "<x>@<http://a.example/S1>,<y>@<http://a.example/S1>", "--grep"], resultMatch: "ShapeTest", status: X.shape_test_pass },
    // one node, two shapes: each pair is validated, not just the node's first
    { name: "map-one-node-two-shapes-pass", args: ["-x", "cli/S1S2.shex", "-d", "cli/p2p3p4.ttl", "-m", "<x>@<http://a.example/S1>,<x>@<http://a.example/S2>"], resultMatch: "\"SolutionList\"[^]*\"shape\": \"http://a.example/S1\"[^]*\"shape\": \"http://a.example/S2\"", status: X.shape_test_pass },
    { name: "map-one-node-two-shapes-fail", args: ["-x", "cli/S1S2.shex", "-d", "cli/p2p3.ttl", "-m", "<x>@<http://a.example/S1>,<x>@<http://a.example/S2>"], resultMatch: "\"Failure\"[^]*\"shape\": \"http://a.example/S2\"", status: X.shape_test_fail },
    // a repeated (node, shape) pair is still validated once
    { name: "map-repeated-pair", args: ["-x", "cli/1dotOr2dot.shex", "-d", "cli/p1.ttl", "-m", "<x>@<http://a.example/S1>,<x>@<http://a.example/S1>"], result: "cli/1dotOr2dot_pass_p1.val", status: X.shape_test_pass },
    { name: "manifest-list", args: ["--json-manifest", "cli/manifest-results.json", "--list"], resultMatch: "true", status: X.val_match_pass },
    { name: "manifest-grep", args: ["--json-manifest", "cli/manifest-results.json", "--grep"], resultMatch: "false", status: X.val_match_fail },
    { name: "manifest-object", args: ["--json-manifest", "cli/manifest-object.json"], resultMatch: "ShapeTest", status: X.shape_test_pass },
    { name: "turtle-manifest-test-name", args: ["--turtle-manifest", "cli/manifest-simple.ttl", "--test-name", "1dotOr2dot_pass_p1"], resultMatch: "ShapeTest", status: X.shape_test_pass },
    { name: "turtle-manifest-missing", args: ["--turtle-manifest", "cli/nope.ttl"], errorMatch: "failed to load manifest file", status: X.manifest_not_found },
    { name: "serve-bad-url", args: ["-S", "bogus-url"], errorMatch: "Unable to parse requested server URL", status: X.unspecified_error },
    { name: "serve-privileged-port", args: ["-S", "http://localhost:81/validate"], errorMatch: "Unable to bind port 81. Try a port > 1023", status: X.unspecified_error },
    { name: "serve-default-port", args: ["-S", "http://localhost/validate"], errorMatch: "Unable to bind port 80. Try adding a port", status: X.unspecified_error },
    { name: "exec-throws", args: [...X1, "--exec", "throw \"boom\""], errorMatch: "^Aborting: boom", status: X.unspecified_error },
    { name: "invocation-manifest", args: ["--json-manifest", "cli/manifest-simple.json", "-i", "--dry-run"], resultMatch: "validate -x .cli/1dotOr2dot.shex.  -d .cli/p1.ttl.", status: X.dry_run },
    { name: "yaml-manifest", args: ["--yaml-manifest", "cli/manifest-simple.yaml"], resultMatch: "ShapeTest", status: X.shape_test_pass },
    { name: "yaml-manifest-bad", args: ["--yaml-manifest", "cli/manifest-dupkeys.yaml"], errorMatch: "failed to process json manifest: YAMLException", status: X.manifest_error },
    { name: "coverage-exhaustive", args: [...X1, "--coverage", "exhaustive"], resultMatch: "ShapeTest", status: X.shape_test_pass },
  ],

  "shex-to-json": [
    { name: "help" , args: ["--help"], resultMatch: "example", status: X.help },
    { name: "garbage" , args: ["--garbage"], errorMatch: "(Invalid|Unknown) option", status: X.bad_argument },
    { name: "simple" , args: ["cli/1dotOr2dot.shex"], result: "cli/1dotOr2dot.json", status: X.json_pass },
    { name: "simple-http" , args: [HTTPTEST + "cli/1dotOr2dot.shex"], result: "cli/1dotOr2dot.json", status: X.json_pass },
    { name: "simple-bad-file" , args: ["cli/1dotOr2dot.shex999"], errorMatch: "ENOENT", status:  X.file_not_found },
    { name: "simple-bad-http" , args: [HTTPTEST + "cli/1dotOr2dot.shex999"], errorMatch: "Not Found", status: X.resource_not_found },
  ],

  "json-to-shex": [
    { name: "help" , args: ["--help"], resultMatch: "example", status: X.help },
    { name: "garbage" , args: ["--garbage"], errorMatch: "(Invalid|Unknown) option", status: X.bad_argument },
    { name: "simple" , args: ["cli/1dotOr2dot.json", "--prefixes", '{ "": "http://a.example/" }'], resultNoSpace: "cli/1dotOr2dot.shex", status: X.shexc_pass },
    { name: "simple-http" , args: [HTTPTEST + "cli/1dotOr2dot.json", "--prefixes", '{ "": "http://a.example/" }'], resultNoSpace: "cli/1dotOr2dot.shex", status: X.shexc_pass },
    { name: "simple-bad-file" , args: ["cli/1dotOr2dot.json999"], errorMatch: "ENOENT", status: X.file_not_found },
    { name: "simple-bad-http" , args: [HTTPTEST + "cli/1dotOr2dot.json999"], errorMatch: "Not Found", status:  X.resource_not_found },
  ],
};

if (process.env.SPARQL_SERVER) { //  set up server, e.g. using SWObjects: sparql -d test/sparqlDb/wd-3_of_4.ttl --serve http://localhost:8088/sparql --server-no-description
  AllTests["shex-validate"].push( // TEST_cli=true SPARQL_SERVER=http://localhost:8088/sparql npx mocha cli-test.js
    { name: "sparqlDb-bnodes-wd-3_of_4", args: ["-x", "sparqlDb/citing_work.shex", "-d", "sparqlDb/wikidata-prefixes.ttl", "--track", "--slurp", "--endpoint", process.env.SPARQL_SERVER, "-m", "SPARQL 'SELECT ?s { ?s wdt:P999 ?o }'@:middle" ], resultMatch: "P735 \"abc\"", status: 0 }
  )
}


if (!TEST_cli) {
  console.warn("Skipping cli-tests; to activate these tests, set environment variable TEST_cli=true");
} else {
  // console.log(`Testing CLI programs against HTTP server ${HTTPTEST}`);
  TestUtils.runCliTests(AllTests, __dirname, TIME);

  /* Validate a wikidata item through each query-backed NeighborhoodDb the
   * CLI can drive.  Both runs walk the same graph -- Q42's and Q5's entity
   * pages as captured in neighborhood-wikibase's fixtures -- and the same
   * schema (entity -> statement -> value node, plus a hop into Q5's own
   * neighborhood): once served as JSON pages from a file: base
   * (--wikibase), once loaded into a local SPARQL endpoint (--endpoint).
   * Hand-rolled rather than rows in AllTests because the endpoint has to be
   * listening before the child spawns, and runCliTests spawns at load time.
   */
  describe("validate a wikidata item", function () {
    const Path = require("path");
    const Fs = require("fs");
    const child_process = require("child_process");
    const chai = require("chai");
    const expect = chai.expect;

    const wdFixtures = Path.resolve(__dirname, "../../neighborhood-wikibase/test/fixtures");
    const fixturesUrl = "file://" + wdFixtures + "/";
    const queryMap = "<http://www.wikidata.org/entity/Q42>@<#human>";

    function validate (args) {
      return new Promise((resolve, reject) => {
        const program = child_process.spawn("../bin/validate", args, {cwd: __dirname});
        let stdout = "", stderr = "";
        program.stdout.on("data", d => stdout += d);
        program.stderr.on("data", d => stderr += d);
        program.on("close", exitCode => resolve({stdout, stderr, exitCode}));
        program.on("error", reject);
      });
    }

    function expectConformant ({stdout, stderr, exitCode}) {
      expect(stderr).to.equal("");
      expect(exitCode).to.equal(X.shape_test_pass);
      const results = JSON.parse(stdout);
      expect(results.type).to.equal("ShapeTest");
      expect(results.node).to.equal("http://www.wikidata.org/entity/Q42");
    }

    it("by neighborhood-wikibase over captured entity pages", async function () {
      this.timeout(20000);
      expectConformant(await validate([
        "-x", "wikidata/human.shex", "-m", queryMap,
        "--wikibase", fixturesUrl,
        "--wikibase-sitematrix", fixturesUrl + "sitematrix.json",
      ]));
    });

    /* A pane parameter's value is a document; on a command line it can only
     * be named, so the CLI resolves each name to its content.  Here that
     * document is an entity page nobody has saved: the validation reads it
     * where it would have fetched Q42, and fetches Q5 around it as usual. */
    it("by neighborhood-wikibase over an entity page that only exists locally", async function () {
      this.timeout(20000);
      const edited = Path.join(Fs.mkdtempSync(Path.join(require("os").tmpdir(), "wd-")), "Q42.json");
      const doc = JSON.parse(Fs.readFileSync(Path.join(wdFixtures, "Q42.json"), "utf8"));
      doc.entities.Q42.claims.P569[0].mainsnak.datavalue.value.time = "+1952-03-12T00:00:00Z";
      Fs.writeFileSync(edited, JSON.stringify(doc));
      try {
        const run = await validate([
          "-x", "wikidata/human.shex", "-m", queryMap,
          "--wikibase", fixturesUrl,
          "--wikibase-sitematrix", fixturesUrl + "sitematrix.json",
          "--wikibase-page", edited,
        ]);
        expectConformant(run);
        expect(run.stdout).to.include("1952-03-12T00:00:00Z");  // the unsaved edit
        expect(run.stdout).not.to.include("1952-03-11T00:00:00Z");
      } finally {
        Fs.rmSync(Path.dirname(edited), {recursive: true, force: true});
      }
    });

    /* What would make a failing node conform, on the command line
     * (doc/error-normalization.md §4).  Given without asking; --no-repairs
     * declines it. */
    /* Output a script reads must not depend on the terminal it ran in.
     * `console.log(match)` handed a boolean to util.inspect, which paints it
     * yellow wherever the environment asks for colour -- npm sets
     * FORCE_COLOR, so `npm test` got "\u001b[33mtrue\u001b[39m" and a bare
     * run got "true".  The manifest tests compare the text exactly, so they
     * passed or failed by how they were launched. */
    describe("a verdict on stdout", function () {
      const manifest = Path.resolve(__dirname, "cli/manifest-results.json");
      it("should be plain text however the environment feels about colour", async function () {
        const {stdout} = await new Promise((resolve, reject) => {
          const program = child_process.spawn("../bin/validate",
                                              ["--json-manifest", manifest],
                                              {cwd: __dirname,
                                               env: Object.assign({}, process.env, {FORCE_COLOR: "3"})});
          let stdout = "", stderr = "";
          program.stdout.on("data", d => stdout += d);
          program.stderr.on("data", d => stderr += d);
          program.on("close", exitCode => resolve({stdout, stderr, exitCode}));
          program.on("error", reject);
        });
        // eslint-disable-next-line no-control-regex
        expect(stdout, "no escape codes in it").to.not.match(/\u001b\[/);
        expect(stdout.split("\n").filter(l => l !== "")).to.deep.equal(
          ["true", "true", "true", "true", "true", "true", "true"]);
      });
    });

    describe("--repairs", function () {
      const shape = "<http://a.example/S>";
      function inTmp (name, text) {
        const dir = Fs.mkdtempSync(Path.join(require("os").tmpdir(), "repairs-"));
        const at = Path.join(dir, name);
        Fs.writeFileSync(at, text);
        return at;
      }
      const schema = inTmp("s.shex", "PREFIX : <http://a.example/>\n" +
                           "<http://a.example/S> { :name . ; :mbox . }\n");
      const data = inTmp("d.ttl", "PREFIX : <http://a.example/>\n" +
                         '<http://a.example/x> :name "Bob" .\n');
      const args = ["-x", schema, "-d", data, "-m", "<http://a.example/x>@" + shape];

      it("should say what to add", async function () {
        const {stdout} = await validate(args);
        const repairs = JSON.parse(stdout).repairs;
        expect(repairs.length).to.equal(1);
        expect(repairs[0].arcs.map(a => a.delta + " " + a.property))
          .to.deep.equal(["1 http://a.example/mbox"]);
      });

      it("should say it in words for a reader", async function () {
        const {stdout} = await validate(args.concat(["--human"]));
        // the schema writes it ":mbox", so the report does too
        expect(stdout).to.include("to conform: add 1 :mbox");
        // and the human output is lines, not an array literal
        expect(stdout).to.not.include("[ '");
      });

      it("should let a caller decline them", async function () {
        const {stdout} = await validate(args.concat(["--no-repairs"]));
        expect(JSON.parse(stdout)).to.not.have.property("repairs");
      });

      it("should still accept --repairs from scripts that pass it", async function () {
        const {stdout} = await validate(args.concat(["--repairs"]));
        expect(JSON.parse(stdout).repairs.length).to.equal(1);
      });
    });

    it("by neighborhood-sparql over an endpoint holding the same synthesized graph", async function () {
      this.timeout(60000);
      const {startSparqlTestServer} = require("../../neighborhood-sparql/test/sparql-test-server");
      const {wikibaseRdfConverter} = require("@shexjs/neighborhood-wikibase/lib/wikibase-rdf");
      const {siteInfoFromSitematrix} = require("@shexjs/neighborhood-wikibase");
      const N3 = require("n3");

      const server = await startSparqlTestServer({});
      try {
        const siteInfo = siteInfoFromSitematrix(
          JSON.parse(Fs.readFileSync(Path.join(wdFixtures, "sitematrix.json"), "utf8")));
        const converter = wikibaseRdfConverter(N3.DataFactory, {siteInfo});
        for (const id of ["Q42", "Q5"])
          for (const quad of converter.entityToQuads(
            JSON.parse(Fs.readFileSync(Path.join(wdFixtures, id + ".json"), "utf8"))))
            server.store.addQuad(quad);
        expectConformant(await validate([
          "-x", "wikidata/human.shex", "-m", queryMap,
          "--endpoint", server.url,
        ]));
      } finally {
        await server.close();
      }
    });
  });

  /* A SPARQL semantic action with the data behind an endpoint: the query
   * goes to the endpoint, with $this written into it.  Hand-rolled for the
   * same reason as above. */
  describe("extension-shacl-sparql over an endpoint", function () {
    const Path = require("path");
    const Fs = require("fs");
    const child_process = require("child_process");
    const expect = require("chai").expect;
    const N3 = require("n3");
    const fixtures = Path.resolve(__dirname, "../../extension-shacl-sparql/test/cli");

    function validate (args) {
      return new Promise((resolve, reject) => {
        const program = child_process.spawn("../bin/validate", args, {cwd: __dirname});
        let stdout = "", stderr = "";
        program.stdout.on("data", d => stdout += d);
        program.stderr.on("data", d => stderr += d);
        program.on("close", exitCode => resolve({stdout, stderr, exitCode}));
        program.on("error", reject);
      });
    }

    /* The focus and its shape, as a query map or as -n/-s.  An endpoint has
     * no document base to resolve a node against; the <…> still comes off. */
    const Focus = {
      "-m": ["-m", "<http://a.example/conf>@<http://a.example/Event>"],
      "-n": ["-n", "<http://a.example/conf>", "-s", "<http://a.example/Event>"],
    };
    [{data: "events-ok.ttl", focus: "-m", status: X.shape_test_pass, says: "\"ShapeTest\""},
     {data: "events-bad.ttl", focus: "-m", status: X.shape_test_fail, says: "the event ends before it starts"},
     {data: "events-ok.ttl", focus: "-n", status: X.shape_test_pass, says: "\"ShapeTest\""},
    ].forEach(({data, focus, status, says}) =>
      it(`should ask the endpoint about ${data} with ${focus}`, async function () {
        this.timeout(60000);
        const {startSparqlTestServer} = require("../../neighborhood-sparql/test/sparql-test-server");
        const server = await startSparqlTestServer({});
        try {
          server.store.addQuads(new N3.Parser({baseIRI: "http://a.example/"})
            .parse(Fs.readFileSync(Path.join(fixtures, data), "utf8")));
          const {stdout, stderr, exitCode} = await validate([
            "-x", Path.join(fixtures, "events.shex"), ...Focus[focus], "--endpoint", server.url,
            "--extension", "@shexjs/extension-shacl-sparql"]);
          expect(stderr).to.equal("");
          expect(exitCode).to.equal(status);
          expect(stdout).to.include(says);
          // the focus went into every query as an IRI, never as <<…>>
          expect(server.queryLog.join("\n")).to.not.include("<<");
          // the SPARQL action's query reached the endpoint, $this written in
          expect(server.queryLog.some(q => q.includes("<http://a.example/conf>") && q.includes("?message")))
            .to.equal(true);
        } finally {
          await server.close();
        }
      }));
  });
}

