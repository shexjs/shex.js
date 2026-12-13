// Test the shex.html browser interface.

"use strict";
const TEST_browser = require("../../shex-cli/test/testGate.js")("TEST_browser");

const SHEX_IO_TESTS = "https://shex.io/shexTest/main/";
// const SHEX_IO_TESTS = "http://localhost/checkouts/shexSpec/shexTest/";

const STARTUP_TIMEOUT = 10000
const SCRIPT_CALLBACK_TIMEOUT = 40000
const SHEX_SIMPLE = 'packages/shex-webapp/doc/shex.html'
const SHEX_WORKER = 'packages/shex-webapp/doc/shex.html?worker=1'
// ShExMap is an extension of those pages now, and shexmap-simple.html is a
// redirect that opens one with these -- so this is what it opens (§5 phase 2)
const SHEXMAP_PARMS = "?plugin=" + encodeURIComponent("../../extension-map/doc/ShExMapPlugin.js")
      + "&manifestURL=" + encodeURIComponent("../../extension-map/examples/manifest.json")
const TESTS = [ // page and the labels on the top-most buttons on the manifest it opens with
  {label: SHEX_SIMPLE, page: SHEX_SIMPLE, parms: '',
   schemaLabel: "clinical observation", dataLabel: "with birthdate"},
  // {page: SHEX_WORKER, schemaLabel: "clinical observation", dataLabel: "with birthdate"},
  {label: SHEX_SIMPLE + " + ShExMap", page: SHEX_SIMPLE, parms: SHEXMAP_PARMS,
   schemaLabel: "BP", dataLabel: "simple"},
]
let Fs = require('fs')
let Path = require('path')
let expect = require("chai").expect
// jsdom's engines outpace the packages' own (e.g. jsdom 30 wants Node ≥ 22
// while the libraries claim ≥ 18): required lazily under TEST_browser so the
// other suites still run wherever the packages themselves do
let jsdom, JSDOM, StaticResourceConfig
const ShExParser = require('@shexjs/parser')
let SharedForTests = null // gets set by the app page's scripts

const {testPort} = require('../../../tools/testPorts')
const [[GitRootServer]] = require('../../../tools/testServer')
      .startServer(
        [ { url: `http://localhost:${testPort(9999)}/shex.js/`,
            fromDir: Path.join(__dirname, '../../..') }
        ]
      )

// jsdom fetches <script src> subresources itself (via undici, invisible to
// nock); serve pinned remote scripts from local copies.
const StaticResources = {
  'https://cdnjs.cloudflare.com/ajax/libs/jquery-csv/1.0.21/jquery.csv.js':
    Path.join(__dirname, 'static/jquery.csv-1.0.21.js')
}
if (!TEST_browser) {
  console.warn("Skipping browser-tests; to activate these tests, set environment variable TEST_browser=true");

} else {
  jsdom = require("jsdom");
  ({ JSDOM } = jsdom);
  StaticResourceConfig = {
    interceptors: [
      jsdom.requestInterceptor((request, context) => {
        if (request.url in StaticResources)
          return new Response(Fs.readFileSync(StaticResources[request.url], 'utf8'), {
            headers: { "Content-Type": "text/javascript" }
          })
        // undefined lets the request proceed to the network (the repo server)
      })
    ]
  }
  // Some manifests to play with:
  const WebAppExamplesDir = 'packages/shex-webapp/examples/'
  const Manifest_Example = WebAppExamplesDir + 'manifest.json'
  const Manifest_ShExMap = 'packages/extension-map/examples/manifest.json'
  const Manifest_InlineOne = 'packages/shex-webapp/test/browser/manifest-inline-one.json'
  const Manifest_UrlTwo = 'packages/shex-webapp/test/browser/manifest-URL-two.json'
  const ToProjectRoot = '../../..'

  function rel (file) { return Path.join(ToProjectRoot, file) }

  function abs (file) { return Path.join('/shex.js', file) }

  // Find a manifest button by its label rather than by position so the
  // example manifests can grow new entries without breaking these tests.
  function buttonNamed ($, selector, label) {
    return $(selector).find('button').filter((_, elt) => $(elt).text() === label).slice(0, 1)
  }

  async function set (jquery, selector, value) {
    jquery(selector).val(value)
    jquery(selector).trigger("change")
    await SharedForTests.promise
  }

  async function wait (timeout) {
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        resolve(timeout)
      }, timeout)
    })
  }

  TESTS.forEach(test => {

    describe(`WEBapp ${test.label}`, function () {
      const {page, parms, schemaLabel, dataLabel} = test

      describe(parms ? 'as its own URL opens it' : 'no URL parameters', function () {
        this.timeout(SCRIPT_CALLBACK_TIMEOUT);
        let dom, $, loaded
        before(async () => {
          ({ dom, $, loaded } = await loadPage(page, parms))
          expect(loaded.manifest).to.have.property('fromUrl') // the app defaults to some URL
        })

        describe('validation output', function () {
          it("should have empty schema", function () {
            $('#inputSchema textarea').val()
          })

          it("should have empty data", function () {
            $('#inputData textarea').val()
          })

          it("should load first example from default manifest", async function () {
            let schema, data

            schema = buttonNamed($, '#manifestDrop', schemaLabel)
            expect(schema.text()).to.equal(schemaLabel)
            schema.click()
            await SharedForTests.promise

            data = buttonNamed($, '.passes', dataLabel)
            expect(data.text()).to.equal(dataLabel)
            data.click()
            await SharedForTests.promise // following tests need data
          }).timeout(STARTUP_TIMEOUT)
        })
      })

      describe('schema translation', function () {
        this.timeout(SCRIPT_CALLBACK_TIMEOUT);
        const ClinObs = 'ClinObs'
        const base = 'http://a.example/'

        let dom, $, loaded, shexc, shexj, shexr
        before(async () => {
          ({ dom, $, loaded } = await loadPage(page, `?manifest=[]`)); // force empty manifest
          shexc = Fs.readFileSync(Path.join(WebAppExamplesDir, ClinObs + '.shex'), 'utf8')
          shexj = Fs.readFileSync(Path.join(WebAppExamplesDir, ClinObs + '.json'), 'utf8')
          shexr = Fs.readFileSync(Path.join(WebAppExamplesDir, ClinObs + '.ttl' ), 'utf8')
          expect(loaded.manifest).not.to.have.property('fromUrl')
        })

        it("from ShExC to ShExJ ", async function () {
          // await set($, "#inputSchema textarea.schema", shexc)
          SharedForTests.Caches.inputSchema.set(shexc, base + 'foo/') // will also mark as dirty
          $("#validate").trigger('click')
          await SharedForTests.promise
          const fromShExC = $("#results pre").text()
          expect(JSON.parse(fromShExC)).to.deep.equal(JSON.parse(shexj));
        }).timeout(STARTUP_TIMEOUT)

        it("from ShExR to ShExJ ", async function () {
          // await set($, "#inputSchema textarea.schema", shexr)
          SharedForTests.Caches.inputSchema.set(shexr, base + 'bar/')
          $("#validate").trigger('click')
          await SharedForTests.promise
          const fromShExR = $("#results pre").text()
          expect(JSON.parse(fromShExR)).to.deep.equal(JSON.parse(shexj));
        }).timeout(STARTUP_TIMEOUT)

        it("from ShExJ to ShExC ", async function () {
          // await set($, "#inputSchema textarea.schema", shexj)
          SharedForTests.Caches.inputSchema.set(shexj, base + 'baz/')
          $("#validate").trigger('click')
          await SharedForTests.promise
          const fromShExJ = $("#results pre").text()
          const p = ShExParser.construct(base + 'bip/')
          expect(p.parse(fromShExJ)).to.deep.equal(p.parse(shexc))
        }).timeout(STARTUP_TIMEOUT)
      })

      describe('explicit manifest URL', function () {
        this.timeout(SCRIPT_CALLBACK_TIMEOUT);
        let dom, $, loaded
        before(async () => {
          ({ dom, $, loaded } = await loadPage(page, `?manifestURL=${rel(Manifest_Example)}`));
          expect(loaded.manifest).to.have.property('fromUrl')
        })

        it("should load manifest", function () {
          let buttons = $('#manifestDrop').find('button');
          expect(loaded).to.have.property('manifest')
          expect(loaded.manifest).to.have.key('fromUrl')
        }).timeout(STARTUP_TIMEOUT)


        it("should load clinical observation example", async function () {
          let schema, data

          schema = buttonNamed($, '#manifestDrop', 'clinical observation')
          expect(schema.text()).to.equal('clinical observation')
          schema.click()
          await SharedForTests.promise

          data = buttonNamed($, '.passes', 'with birthdate')
          expect(data.text()).to.equal('with birthdate')
          data.click()
          await SharedForTests.promise
        }).timeout(STARTUP_TIMEOUT)

        describe('should set query map to', function () {
          it("empty", async function () {
            await set($, "#queryMap", "")
            expect($("#editMap .pair").length).to.equal(1)
            expect($("#fixedMap .pair").length).to.equal(0)
            expect(mapToText($("#editMap"))).to.equal("@")
            expect(mapToText($("#fixedMap"))).to.equal("")
          })

          it("one entry", async function () {
            await set($, "#queryMap", "{FOCUS :subject _}@START")
            expect($("#editMap .pair").length).to.equal(1)
            expect($("#fixedMap .pair").length).to.equal(1)
            expect(mapToText($("#editMap"))).to.equal("{FOCUS :subject _}@START")
            expect(mapToText($("#fixedMap"))).to.equal("<Obs1>@START")
          })

          it("one entry with trailing comma", async function () {
            await set($, "#queryMap", "{FOCUS :subject _}@START,")
            expect($("#editMap .pair").length).to.equal(1)
            expect($("#fixedMap .pair").length).to.equal(1)
            expect(mapToText($("#editMap"))).to.equal("{FOCUS :subject _}@START")
            expect(mapToText($("#fixedMap"))).to.equal("<Obs1>@START")
          })

          it("two entries with produce one fixed map entry", async function () {
            await set($, "#queryMap", "{FOCUS :subject _}@START,{FOCUS :lalala _}@START")
            expect($("#editMap .pair").length).to.equal(2)
            expect($("#fixedMap .pair").length).to.equal(1)
            expect(mapToText($("#editMap"))).to.equal("{FOCUS :subject _}@START,{FOCUS :lalala _}@START")
            expect(mapToText($("#fixedMap"))).to.equal("<Obs1>@START")
          })

          function mapToText (map) {
            return map.find(".pair").map((idx, pair) => fixedMapPairToText(pair)).get().join(',')
          }
          function fixedMapPairToText (pair) {
            return $(pair).find(".focus").val() + $(pair).find(".shapeMap-joiner").text() + $(pair).find(".inputShape").val()
          }
        })

        it("validation should generate human output", async function () {
          $("#interface").val("human");
          const valResp = await validationResults($, {
            name: "human", selector: "> div", contents: [
              { shapeMap: "<Obs1>@START"                  , classes: ["human", "passes"] },
              { shapeMap: "<Patient2>@!<ObservationShape>", classes: ["human", "passes"] },
            ]
          })
          expect(valResp.validationResults.length).to.equal(2)
        })

        it("validation should generate minimal output", async function () {
          $("#interface").val("minimal");
          await validationResults($, {
            name: "minimal", selector: "> pre", contents: [
              { shapeMap: /"node": "[^"]+Obs1"/, classes: ["passes"] },
              { shapeMap: /"node": "[^"]+Patient2"/, classes: ["passes"] },
            ]
          })
        })

        it("validation should generate matched graph output", async function () {
          $("#interface").val("human");
          $("#success").val("query");
          await validationResults($, {
            name: "human", selector: "> *", contents: [
              { shapeMap: ":name \"Bob\""                 , classes: ["passes"] },
              { shapeMap: "<Patient2>@!<ObservationShape>", classes: ["human", "passes"] },
            ]
          })
        })
      })

      describe('bad manifest URL', function () {
        this.timeout(SCRIPT_CALLBACK_TIMEOUT);
        let dom, $, loaded
        before(async () => {
          ({ dom, $, loaded } = await loadPage(page, '?manifestURL=doesNotExist'));
          expect(loaded.manifest).to.have.property('loadFailure')
        })

        it("should fail to load manifest", function () {
          let buttons = $('#manifestDrop').find('button')
          expect(loaded).to.have.property('manifest')
          expect(loaded.manifest).to.have.key('loadFailure')
        }).timeout(STARTUP_TIMEOUT)

        it("should have no manifest", function () {
          let buttons = $('#manifestDrop').find('button')
          expect(buttons.length).to.equal(0)
        }).timeout(STARTUP_TIMEOUT)
      })

      describe('inline schema and data', function () {
        this.timeout(SCRIPT_CALLBACK_TIMEOUT);
        let dom, $, loaded
        before(async () => {
          ({ dom, $, loaded } = await loadPage(page, `?manifestURL=${abs(Manifest_InlineOne)}`));
          expect(loaded.manifest).to.have.property('fromUrl')
        })

        it("should load simple example", async function () {
          const schema = $('#manifestDrop').find('button').slice(0, 1)
          expect(schema.text()).to.equal('1dotOr2dot_pass_p1')
          schema.click()
          await SharedForTests.promise

          const data = $('.passes').find('button').slice(0, 1)
          expect(data.text()).to.equal('p1.ttl')
          data.click()
          await SharedForTests.promise

          await validationResults($, {
            name: "human", selector: "> *", contents: [
              { shapeMap: "✓<x>@:S1", classes: ["passes"] },
            ]
          })
        }).timeout(STARTUP_TIMEOUT)
      })

      describe('URL refs to schema and data', function () {
        this.timeout(SCRIPT_CALLBACK_TIMEOUT);
        let dom, $, loaded
        before(async () => {
          ({ dom, $, loaded } = await loadPage(page, `?manifestURL=${abs(Manifest_UrlTwo)}`));
          expect(loaded.manifest).to.have.property('fromUrl')
        })

        it("should load simple example", async function () {
          const schema = $('#manifestDrop').find('button').slice(0, 1)
          expect(schema.text()).to.equal('1dotOr2dot_pass_p1')
          schema.click()
          await SharedForTests.promise

          const data = $('.passes').find('button').slice(0, 1)
          expect(data.text()).to.equal('p1.ttl')
          data.click()
          await SharedForTests.promise

          await validationResults($, {
            name: "human", selector: "> *", contents: [
              { shapeMap: "✓<x>@:S1", classes: ["passes"] },
            ]
          })
        }).timeout(STARTUP_TIMEOUT)

        it("should load imports example", async function () {
          const  schema = $('#manifestDrop').find('button').slice(1, 2)
          expect(schema.text()).to.equal('imports schema')
          schema.click()
          await SharedForTests.promise

          const data = $('.passes').find('button').slice(0, 1)
          expect(data.text()).to.equal('passing data')
          data.click()
          await SharedForTests.promise

          await validationResults($, {
            name: "human", selector: "> *", contents: [
              { shapeMap: "✓<//a.example/n1>@<//a.example/S1>", classes: ["passes"] },
            ]
          })
        }).timeout(STARTUP_TIMEOUT)
      })

      describe('no manifest', function () {
        this.timeout(SCRIPT_CALLBACK_TIMEOUT);
        let dom, $, loaded
        before(async () => {
          ({ dom, $, loaded } = await loadPage(page, '?manifestURL='));
          expect(loaded.manifest).to.have.property('skipped')
        })

        it("should load no schemas", async function () {
          let buttons = $('#manifestDrop').find('button')
          expect(buttons.length).to.equal(0)
        }).timeout(STARTUP_TIMEOUT)
      })

      describe('GET dialog', function () {
        this.timeout(SCRIPT_CALLBACK_TIMEOUT);
        let dom, $, loaded
        before(async () => {
          ({ dom, $, loaded } = await loadPage(page, '?manifestURL='));
          expect(loaded.manifest).to.have.property('skipped')
        })

        it("should load no schemas", async function () {
          expect($('#manifestDrop').find('button').length).to.equal(0)
          $("#load-manifest-button").trigger('click')
          $("#loadForm").attr("class", "manifest").find("span.whatToLoad").text('manifest')
          $("#loadInput").val(rel(Manifest_UrlTwo))
          $('div[aria-describedBy=loadForm] button:contains("GET")').trigger('click')
          const loaded = await SharedForTests.promise
          let buttons = $('#manifestDrop').find('button')
          expect($('#manifestDrop').find('button').length).to.equal(2)
        }).timeout(STARTUP_TIMEOUT)
      })

      describe('drag and drop', function () {
        this.timeout(SCRIPT_CALLBACK_TIMEOUT);
        let dom, $, loaded
        before(async () => {
          ({ dom, $, loaded } = await loadPage(page, '?manifestURL='));
          expect(loaded.manifest).to.have.property('skipped')
        })

        it("test manifest with URLs as simple object", async function () {
          await dropData("#manifestDrop", { "application/json": JSON.stringify(testEx1, null, 2) })
          let buttons = $('#manifestDrop').find('button')
          expect(buttons.length).to.equal(1)
          expect(buttons.slice(0, 1).text()).to.equal('I2 I3 <S1> { <p1> ., <p2> @<S2>? } | I3 <S2> { <p3> @<S3> } | <S3> { <p4> @<S1> }')
        })

        it("test manifest with URLs as array of one object", async function () {
          await dropData("#manifestDrop", { "application/json": JSON.stringify([testEx1], null, 2) })
          let buttons = $('#manifestDrop').find('button')
          expect(buttons.length).to.equal(1)
          expect(buttons.slice(0, 1).text()).to.equal('I2 I3 <S1> { <p1> ., <p2> @<S2>? } | I3 <S2> { <p3> @<S3> } | <S3> { <p4> @<S1> }')
        })

        it("test manifest with URLs array of two objects", async function () {
          await dropData("#manifestDrop", { "application/json": JSON.stringify([testEx1, testEx2], null, 2) })
          let buttons = $('#manifestDrop').find('button')
          expect(buttons.length).to.equal(2)
          expect(buttons.slice(0, 1).text()).to.equal('I2 I3 <S1> { <p1> ., <p2> @<S2>? } | I3 <S2> { <p3> @<S3> } | <S3> { <p4> @<S1> }')
          expect(buttons.slice(1, 2).text()).to.equal('1dot-relative.shex')
        })

        it("single test without URLs as simple object", async function () {
          // jsdom needs its own Blob implementation; window.File is a named one
          const manifest = new dom.window.File(
            [Fs.readFileSync(Manifest_InlineOne)],
            Path.parse(Manifest_InlineOne).name,
            {type: "application/json"}
          )
          await dropFiles("#manifestDrop", [manifest])
          const schema = $('#manifestDrop').find('button').slice(0, 1)
          expect(schema.text()).to.equal('1dotOr2dot_pass_p1')
          schema.click()
          await SharedForTests.promise

          const data = $('.passes').find('button').slice(0, 1)
          expect(data.text()).to.equal('p1.ttl')
          data.click()
          await SharedForTests.promise

          await validationResults($, {
            name: "human", selector: "> *", contents: [
              { shapeMap: "✓<x>@:S1", classes: ["passes"] },
            ]
          })
        })

        async function dropData (selector, data) { await drop(selector, data, []) }
        async function dropFiles (selector, files) { await drop(selector, undefined, files) }

        async function drop (selector, data, files) {
          const event = dom.window.document.createEvent("MouseEvents")
          event.initMouseEvent( "drop", true, true )
          event.dataTransfer = {
            data: data,
            setData: function(type, val) { this.data[type] = val },
            getData: function(type) { return this.data[type] },
	    dropEffect: 'none',
	    effectAllowed: 'all',
            files: files,
 	    items: {},
	    types: [],
          }
          $(selector).get(0).dispatchEvent( event )
          await SharedForTests.promise
        }
      })

      let testEx1 = {
        "@id": "#3circRefS1-IS2-IS3-IS3",
        "@type": "sht:ValidationTest",
        "trait": [ "Import" ],
        "action": {
          "schema": SHEX_IO_TESTS + "schemas/3circRefS1-IS2-IS3-IS3.shex",
          "shape": "http://a.example/S1",
          "data": SHEX_IO_TESTS + "validation/3circRefPlus1_pass-open.ttl",
          "focus": "http://a.example/n1"
        },
        "extensionResults": [],
        "name": "3circRefS1-IS2-IS3-IS3",
        "comment": "I2 I3 <S1> { <p1> ., <p2> @<S2>? } | I3 <S2> { <p3> @<S3> } | <S3> { <p4> @<S1> } on { <n1> <p1> \"X\" ; <p2> <n2> . <n2> <p3> <n3> . <n3> <p4> <n5> . <n5> <p1> \"X\" }",
        "status": "mf:proposed",
        "result": "3circRefPlus1_pass-open.val"
      }

      const testEx2 = {
        "@id": "#1dot-relative_pass-short-shape",
        "@type": "sht:ValidationTest",
        "trait": [ "relativeIRI" ],
        "action": {
          "schema": SHEX_IO_TESTS + "validation/1dot-relative.shex",
          "shape": "S1",
          "data": SHEX_IO_TESTS + "validation/Is1_Ip1_Io1-relative.ttl",
          "focus": "s1"
        },
        "extensionResults": [],
        "name": "1dot-relative_pass-short-shape",
        "comment": "<S1> { <p1> [<o1>] } on <S1> in { <s1> <p1> <o1> }",
        "status": "mf:Approved"
      }

      const notCurrentlyUsed1 = {
        "@id": "#1NOTRefOR1dot_pass-inOR",
        "@type": "sht:ValidationTest",
        "action": {
          "schema": SHEX_IO_TESTS + "schemas/1NOTRefOR1dot.shex",
          "shape": "http://a.example/S1",
          "data": SHEX_IO_TESTS + "validation/In1_Ip1_In2.In2_Ip2_LX.ttl",
          "focus": "http://a.example/n1"
        },
        "extensionResults": [],
        "name": "1NOTRefOR1dot_pass-inOR",
        "comment": "<S1> { <p1> NOT @<S2> OR { <p2> . } } <S2> { <p3> . } in { <n1> <p1> <n2> . <n2> <p2> \"X\" }",
        "status": "mf:Proposed"
      }
    })
  })


  describe(`WEBapp ${SHEX_SIMPLE} + ShExMap's synthesis interface}`, function () {
    const page = SHEX_SIMPLE

    describe('another manifest', function () {
      this.timeout(SCRIPT_CALLBACK_TIMEOUT);
      let dom, $, loaded
      before(async () => {
        ({ dom, $, loaded } = await loadPage(
          page, `${SHEXMAP_PARMS.replace(/&manifestURL=.*/, "")}&manifestURL=${abs(Manifest_ShExMap)}`));
          expect(loaded.manifest).to.have.property('fromUrl')
      })

      it("should load the BP example", async function () {
        const schema = $('#manifestDrop').find('button').slice(0, 1)
        expect(schema.text()).to.equal('BP')
        schema.click()
        await SharedForTests.promise

        const data = $('.passes').find('button').slice(0, 1)
        expect(data.text()).to.equal('simple')
        data.click()
        await SharedForTests.promise

        await validationResults($, {
          name: "human", selector: "> *", contents: [
            { shapeMap: "✓<tag:BPfhir123>@START", classes: ["passes"] },
          ]
        })

        await materializationResults($, {
          name: "human", selector: "> *", contents: [
            { shapeMap: "<tag:b0>@<BPunitsDAM>", classes: ["passes"] },
          ]
        })
      }).timeout(STARTUP_TIMEOUT)

      it("should load the BPPatient 2 level example", async function () {
        const  schema = $('#manifestDrop').find('button').slice(3, 4)
        expect(schema.text()).to.equal('BPPatient 2 levels')
        schema.click()
        await SharedForTests.promise

        const data = $('.passes').find('button').slice(0, 1)
        expect(data.text()).to.equal('simple')
        data.click()
        await SharedForTests.promise

        await validationResults($, {
          name: "human", selector: "> *", contents: [
            { shapeMap: "<PatientX>@START", classes: ["passes"] },
          ]
        })

        await materializationResults($, {
          name: "human", selector: "> *", contents: [
            { shapeMap: "<tag:BPfhir123>@<collector>", classes: ["passes"] },
          ]
        })
      }).timeout(STARTUP_TIMEOUT)
    })
  })

  describe('WEBapp shorten permalink', function () {
    this.timeout(SCRIPT_CALLBACK_TIMEOUT)
    const nock = require('nock')
    const CORS = {'Access-Control-Allow-Origin': '*'}
    let dom, $, app
    before(async () => {
      ({ dom, $ } = await loadPage(SHEX_SIMPLE, '?manifest=[]'))
      app = SharedForTests.app
    })
    afterEach(() => nock.cleanAll())

    // press "shorten" on a page holding `schema`; answers the long link
    async function shorten (schema) {
      await set($, '#inputSchema textarea.schema', schema)
      $('#permalinkAnchor').removeAttr('href') // as if the menu never opened
      const long = await app.getPermalink()
      $('#shortenPermalink').trigger('click')
      await SharedForTests.promise
      return long
    }
    const shown = () => ({
      button: $('#shortenPermalink').text(),
      link: $('#shortPermalink').attr('href'),
      row: $('#shortPermalinkRow')[0].style.display !== 'none',
    })

    it("should ask is.gd, with a request a browser sends without a preflight", async function () {
      let asked, contentType
      nock('https://is.gd')
        .post('/create.php', body => { asked = body; return true })
        .reply(200, function () {
          contentType = this.req.headers['content-type']
          return '{ "shorturl": "https://is.gd/Short1" }'
        }, CORS)
      const long = await shorten('PREFIX : <http://a.example/>\n:S { :p . }')
      expect(asked).to.deep.equal({format: 'json', url: long})
      expect(String(contentType)).to.equal('application/x-www-form-urlencoded')
      expect(shown()).to.deep.equal({button: 'shortened', link: 'https://is.gd/Short1', row: true})
    })

    it("should ask da.gd when is.gd won't have the link", async function () {
      let asked
      nock('https://is.gd').post('/create.php')
        .reply(200, '{ "errorcode": 1, "errormessage": "Please enter a valid URL to shorten" }', CORS)
      nock('https://da.gd').post('/s', body => { asked = body; return true })
        .reply(200, 'https://da.gd/Short2\n', CORS)
      const long = await shorten('PREFIX : <http://a.example/>\n:S { :p . }')
      expect(asked).to.deep.equal({url: long})
      expect(shown()).to.deep.equal({button: 'shortened', link: 'https://da.gd/Short2', row: true})
    })

    it("should not offer is.gd a link longer than it takes", async function () {
      const isGd = nock('https://is.gd').post('/create.php')
            .reply(200, '{ "shorturl": "https://is.gd/unasked" }', CORS)
      nock('https://da.gd').post('/s').reply(200, 'https://da.gd/Short3', CORS)
      const long = await shorten('PREFIX : <http://a.example/>\n'
                                 + Array.from({length: 400}, (_, i) => `:S${i} { :p${i} . }`).join('\n'))
      expect(long.length).to.be.above(5000)
      expect(isGd.isDone(), 'is.gd asked').to.equal(false)
      expect(shown()).to.deep.equal({button: 'shortened', link: 'https://da.gd/Short3', row: true})
    })

    it("should keep the long link, and say why, when nobody will shorten it", async function () {
      require("./harness").expectConsole(/shortening the permalink failed/)
      // what TinyURL did to this button: an answer the browser withholds
      nock('https://is.gd').post('/create.php').replyWithError('Failed to fetch')
      nock('https://da.gd').post('/s').reply(200, 'Blacklisted long URL.', CORS)
      await shorten('PREFIX : <http://a.example/>\n:S { :p . }')
      expect(shown()).to.deep.equal({button: 'shorten failed', link: undefined, row: false})
      const why = $('#shortenPermalink').attr('title')
      expect(why).to.match(/^is\.gd: /m)
      expect(why).to.match(/^da\.gd: Blacklisted long URL\.$/m)
    })
  })

  describe('WEBapp create gist', function () {
    this.timeout(SCRIPT_CALLBACK_TIMEOUT)
    const nock = require('nock')
    const GistBase = 'https://gist.githubusercontent.com/tester/abc123/raw/'
    let dom, $, loaded
    before(async () => {
      ({ dom, $, loaded } = await loadPage(SHEX_SIMPLE, '?manifest=[]'))
      dom.window.localStorage.setItem('githubGistToken', 'test-token')
    })
    after(() => nock.cleanAll())

    it("should publish a gist and point manifestURL at it", async function () {
      // schema over 15 lines becomes a separate schema.shex; short data and
      // queryMap stay inline in .manifest.yaml
      const longSchema = ['PREFIX : <http://a.example/>']
            .concat(Array.from({length: 17}, (_, i) => `# pad ${i}`))
            .concat([':S { :p . }']).join('\n')
      const shortData = 'PREFIX : <http://a.example/>\n:x :p 42 .'
      $('#inputSchema textarea.schema').val(longSchema)
      $('#inputData textarea').val(shortData)
      await set($, '#queryMap', '<http://a.example/x>@<http://a.example/S>')
      dom.window.prompt = () => 'EJP-RD-LOVD' // the gist-title prompt

      let postedBody, patchedBody
      nock('https://api.github.com')
        .post('/gists', body => { postedBody = body; return true })
        .reply(201, {
          id: 'abc123',
          url: 'https://api.github.com/gists/abc123',
          html_url: 'https://gist.github.com/tester/abc123',
          owner: {login: 'tester'},
        })
        .patch('/gists/abc123', body => { patchedBody = body; return true })
        .reply(200, {history: [{version: 'sha-2'}, {version: 'sha-1'}]})

      expect($('#updateGist')[0].style.display, 'no gist manifest loaded').to.equal('none')
      $('#createGist').trigger('click')
      const search = await SharedForTests.promise

      const manifest = postedBody.files['.manifest.yaml'].content
      // the canonical form: the core contexts -- the ShEx manifest
      // vocabulary's, then shex.js's own terms -- then the entries
      expect(manifest).to.match(/^"@context":\n  - https:\/\/www\.w3\.org\/ns\/shex-manifest\.jsonld\n  - https:\/\/shex\.js\.org\/doc\/manifest-context\.jsonld\nentries:\n- /)
      expect(manifest).to.include('- schemaLabel: schema\n  schemaURL: schema.shex\n')
      expect(postedBody.files['schema.shex'].content).to.equal(longSchema)
      expect(manifest).to.include('  dataLabel: data\n  data: |\n    PREFIX : <http://a.example/>\n    :x :p 42 .\n')
      expect(manifest).to.include('  queryMap: |\n    <http://a.example/x>@<http://a.example/S>')
      expect(manifest).to.include('  status: conformant\n')
      // ...which @shexjs/manifest reads plainly, every key known to the core
      const Manifest = require('@shexjs/manifest')
      const doc = require('js-yaml').load(manifest)
      expect(Manifest.frameCheck(doc)).to.deep.equal({faithful: true, reasons: [], unknown: []})
      expect(Manifest.entriesFromJson(doc)[0].schemaURL).to.equal('schema.shex')
      expect(postedBody.public).to.equal(true)
      expect(postedBody.description).to.equal('EJP-RD-LOVD')

      const md = patchedBody.files['-EJP-RD-LOVD ShEx Validation Manifest.md'].content
      expect(md).to.include('(https://gist.github.com/tester/abc123#file-manifest-yaml)')
      expect(md).to.include('* ShEx.JS [validator](https://shex.js.org'
                            + '/packages/shex-webapp/doc/shex.html'
                            + `?manifestURL=${GistBase}.manifest.yaml)`)
      expect(md).not.to.include('rawlink')

      // the reloaded page carries the control values and the pinned manifest
      expect(search).to.include('interface=')
      expect(search).to.include('regexpEngine=')
      expect(search).not.to.include('schema=') // content comes from the gist
      expect(search).to.include(
        'manifestURL=' + encodeURIComponent(`${GistBase}sha-2/.manifest.yaml`))
    }).timeout(STARTUP_TIMEOUT)

    it("should offer token and instructions helpers", function () {
      const tokenLink = $('#gistToken')
      // github's documented token template: a fine-grained token that may
      // write gists and nothing else
      const tokenUrl = new URL(tokenLink.attr('href'))
      expect(tokenUrl.origin + tokenUrl.pathname).to.equal('https://github.com/settings/personal-access-tokens/new')
      expect(tokenUrl.searchParams.get('gists')).to.equal('write')
      expect(tokenUrl.searchParams.get('name').length, 'github caps a token name at 40').to.be.at.most(40)
      expect([...tokenUrl.searchParams.keys()].sort()).to.deep.equal(['description', 'gists', 'name'])
      expect(tokenLink.attr('target')).to.equal('_blank')

      $('#gistInstructions').trigger('click')
      expect($('#gistHelp').dialog('isOpen'), 'instructions dialog opens').to.equal(true)
      // with a live "get token" link inside
      expect($('#gistHelp a').filter((i, a) => $(a).attr('href') === tokenLink.attr('href')).length).to.equal(1)
      $('#gistHelp').dialog('close')
    })

    it("should update the gist a manifestURL was loaded from", async function () {
      const rawManifestPath = '/tester/abc123/raw/sha-1/.manifest.yaml'
      nock('https://gist.githubusercontent.com')
        .get(rawManifestPath)
        .reply(200, '[]', {'Content-Type': 'text/plain'})
      const { dom: gDom, $: g$ } = await loadPage(
        SHEX_SIMPLE,
        '?manifestURL=' + encodeURIComponent('https://gist.githubusercontent.com' + rawManifestPath))
      expect(g$('#updateGist')[0].style.display, 'Update revealed').to.not.equal('none')
      gDom.window.localStorage.setItem('githubGistToken', 'test-token')
      gDom.window.confirm = () => { throw Error('unexpected confirm: page and gist revisions agree') }

      g$('#inputSchema textarea.schema').val('PREFIX : <http://a.example/>\n:S { :p . }')
      g$('#inputData textarea').val('PREFIX : <http://a.example/>\n:x :p 42 .')
      await set(g$, '#queryMap', '<http://a.example/x>@<http://a.example/S>')

      let patchedBody
      nock('https://api.github.com')
        .get('/gists/abc123')
        .reply(200, {
          html_url: 'https://gist.github.com/tester/abc123',
          // schema.shex spilled over in the revision being replaced
          files: {'.manifest.yaml': {}, 'schema.shex': {}, '-T ShEx Validation Manifest.md': {}},
          history: [{version: 'sha-1'}],
        })
        .patch('/gists/abc123', body => { patchedBody = body; return true })
        .reply(200, {history: [{version: 'sha-9'}, {version: 'sha-1'}]})

      g$('#updateGist').trigger('click')
      const search = await SharedForTests.promise

      // the schema is short now: recorded inline, and the stale spill-over deleted
      expect(patchedBody.files['.manifest.yaml'].content)
        .to.include('  schema: |\n    PREFIX : <http://a.example/>\n    :S { :p . }\n')
      expect(patchedBody.files['schema.shex'], 'stale spill-over nulled').to.equal(null)
      expect(patchedBody.files, 'no unreferenced spill-overs invented').not.to.have.property('data.ttl')
      expect(patchedBody.files).not.to.have.property('-T ShEx Validation Manifest.md')
      // the reload pins the updated revision
      expect(search).to.include(
        'manifestURL=' + encodeURIComponent('https://gist.githubusercontent.com/tester/abc123/raw/sha-9/.manifest.yaml'))
    }).timeout(STARTUP_TIMEOUT)
  })
}

async function validationResults ($, expected) {
  $("#validate").trigger('click')
  return await testResults($, expected, 'validationResults')
}

async function materializationResults ($, expected) {
  $("#materialize").trigger('click')
  return await testResults($, expected, 'materializationResults')
}

async function testResults ($, expected, resultsProperty) {
  const validationResponse = await SharedForTests.promise
  expect(validationResponse).to.have.property(resultsProperty)
  // where the app writes results: a map app keeps validations in one tab
  // and materializations in another, and the widget points at the one it
  // just filled, so ask it rather than assuming the shape of #results
  const resDiv = SharedForTests.app ? SharedForTests.app.resultsWidget.resultsSel
        : $('#results > div')
  expect(resDiv.length).to.equal(1)
  const res = resDiv.find(expected.selector)

  expected.contents.forEach((contents, idx) => {
    const elt = res.get(idx)
    expect(elt).not.to.equal(undefined)
    const classList = [...elt.classList]
    contents.classes.forEach(cls => expect(classList).to.include(cls))
    if (contents.shapeMap.constructor === RegExp)
      expect(elt.textContent).to.match(contents.shapeMap)
    else
      expect(elt.textContent).to.include(contents.shapeMap)
  })

  return validationResponse
}

async function loadPage (page, searchParms) {
  const base = Path.join(__dirname, '../../..', page) // paths relative to repo root
  // let start = Date.now()
  // stamp('start')
  let timer = setTimeout(() => {
    // stamp('script load timeout')
    throw Error(`script load timeout ${SCRIPT_CALLBACK_TIMEOUT}`)
  }, SCRIPT_CALLBACK_TIMEOUT)
  let dom = getDom(page, searchParms)
  // stamp('dom')
  // looked up at each call: nock replaces globalThis.fetch when it is first
  // required, and this file requires it only in 'WEBapp create gist'
  dom.window.fetch = (...args) => globalThis.fetch(...args)
  // jsdom lacks the CSS namespace; jquery-ui ≥1.14 calls CSS.escape.
  if (!dom.window.CSS)
    dom.window.CSS = { escape: s => String(s).replace(/[^a-zA-Z0-9_\u00A0-\uFFFF-]/g, c => `\\${c}`) }

  await new Promise((resolve, reject) => {
    dom.window._testCallback = (parm, results) => {
      if (parm instanceof Error)
        throw parm

      // stamp('callback')
      clearTimeout(timer)
      SharedForTests = parm
      resolve()
    }
  })
  const loaded = (await SharedForTests.promise).loads
  return { dom, $: dom.window.$, loaded }

  // function stamp (message) {
  //   let t = Date.now()
  //   console.warn(message, t, t - start)
  //   start = t
  // }

  function getDom (page, searchParms) {
    // the editors are the app now; this suite is the plain-textarea one (and
    // its jsdom has no rAF for CodeMirror), so it asks for the textareas
    if (!/[?&]editors=/.test(searchParms))
      searchParms += (searchParms.startsWith("?") ? "&" : "?") + "editors=textarea"
    let url = GitRootServer.urlFor(page + searchParms)
    // what the page says is recorded, and printed only for a failing test
    // (or an error it didn't expect): harness.js's pageConsole
    const virtualConsole = require("./harness").pageConsole()
    return new JSDOM(Fs.readFileSync(base, 'utf8'), {
      url: url,
      runScripts: "dangerously",
      resources: StaticResourceConfig,
      virtualConsole
    })
  }
}
