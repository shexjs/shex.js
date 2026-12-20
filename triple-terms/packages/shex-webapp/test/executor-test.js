/** Where validation runs: the title's #executor select (?executor=).
 *
 * The worker is the default; "simple" validates on the page's own thread.
 * The two differ only in the ShExWorker global and which validator
 * getValidator makes, so the select switches between them on a live page,
 * with no reload.  jsdom has no Worker: these boot with the tests' fake one
 * (fakeWorker.js), except where the point is having none.
 */
"use strict";

const TEST_browser = require("../../shex-cli/test/testGate.js")("TEST_browser");

const Path = require("path");
const expect = require("chai").expect;
let Harness;

const {testPort} = require("../../../tools/testPorts");
require("../../../tools/testServer")
  .startServer([{url: `http://localhost:${testPort(9999)}/shex.js/`, fromDir: Path.join(__dirname, "../../..")}]);

const PAGE = "packages/shex-webapp/doc/shex.html";
const SCHEMA = "PREFIX : <http://a.example/>\n:S { :p . }";
const DATA = "PREFIX : <http://a.example/>\n:x :p 1 .";
const QUERY_MAP = "<http://a.example/x>@<http://a.example/S>";

if (!TEST_browser) {
  console.warn("Skipping executor-tests; to activate these tests, set environment variable TEST_browser=true");
} else {
  Harness = require("./harness");

  /** fill the panes, validate, and say how many messages the worker got */
  async function validateCounting ({window, $, shared}) {
    let posted = 0;
    const worker = window.ShExWorker;
    if (worker) {
      const post = worker.postMessage.bind(worker);
      worker.postMessage = (...args) => { ++posted; return post(...args); };
    }
    for (const [sel, text] of [["#inputSchema textarea", SCHEMA], ["#inputData textarea", DATA], ["#queryMap", QUERY_MAP]])
      $(sel).first().val(text).trigger("change");
    await shared.promise;
    await Harness.validate($, shared);
    expect($("#results .passes").length, "conformant; results: " + $("#results").text().substring(0, 200))
      .to.be.above(0);
    return posted;
  }

  function choose ($, shared, executor) {
    $("#executor").val(executor).trigger("change");
    return shared.promise;
  }

  describe("the executor select", function () {
    this.timeout(20000);

    describe("by default", function () {
      let page;
      before(async function () { page = await Harness.boot(PAGE, "", {worker: true}); });
      after(function () { Harness.expectClean(page.errors); page.dom.window.close(); });

      it("should validate in the worker", async function () {
        expect(page.$("#executor").val()).to.equal("worker");
        expect(page.window.ShExWorker, "the page head started one").to.be.ok;
        expect(page.app.remote).to.equal(true);
        expect(await validateCounting(page), "messages to the worker").to.be.above(0);
      });

      it("should switch to the page's own thread, and back, without a reload", async function () {
        const {window, $, shared, app} = page;
        const first = window.ShExWorker;
        let terminated = false;
        const terminate = first.terminate.bind(first);
        first.terminate = () => { terminated = true; return terminate(); };

        await choose($, shared, "simple");
        expect(window.ShExWorker, "no worker").to.equal(null);
        expect(terminated, "the old one stopped").to.equal(true);
        expect(app.remote).to.equal(false);
        expect(await validateCounting(page), "nothing to post to").to.equal(0);
        expect(await app.getPermalink()).to.include("executor=simple");

        await choose($, shared, "worker");
        expect(window.ShExWorker, "a new worker").to.be.ok.and.not.equal(first);
        expect(app.remote).to.equal(true);
        expect(await validateCounting(page), "messages to the new worker").to.be.above(0);
        // the default: a permalink says only what differs from it
        expect(await app.getPermalink()).to.not.include("executor=");
      });

      it("should abort a worker validation it switches away from", async function () {
        const {window, $, shared} = page;
        let cancelled = 0;
        const task = {cancel: () => { ++cancelled; }};
        window.eval("WorkerTask").current = task;   // a class's statics: the page's lexical global
        await choose($, shared, "simple");
        expect(cancelled).to.equal(1);
        window.eval("WorkerTask").current = null;
        await choose($, shared, "worker");
      });
    });

    it("should validate on the page's own thread with ?executor=simple", async function () {
      const page = await Harness.boot(PAGE, "?executor=simple", {worker: true});
      try {
        expect(page.$("#executor").val()).to.equal("simple");
        expect(page.window.ShExWorker, "the page head started none").to.equal(null);
        expect(await validateCounting(page)).to.equal(0);
      } finally {
        Harness.expectClean(page.errors);
        page.dom.window.close();
      }
    });

    it("should read the old ?worker=1 as the worker", async function () {
      const page = await Harness.boot(PAGE, "?worker=1", {worker: true});
      try {
        expect(page.$("#executor").val()).to.equal("worker");
        expect(page.window.ShExWorker).to.be.ok;
      } finally {
        Harness.expectClean(page.errors);
        page.dom.window.close();
      }
    });

    it("should offer only the page's thread where there are no Workers", async function () {
      const page = await Harness.boot(PAGE, "");
      try {
        expect(page.$("#executor").val()).to.equal("simple");
        expect(page.$('#executor option[value="worker"]').prop("disabled")).to.equal(true);
        expect(page.window.ShExWorker).to.equal(null);
        expect(await validateCounting(page)).to.equal(0);
      } finally {
        Harness.expectClean(page.errors);
        page.dom.window.close();
      }
    });
  });
}
