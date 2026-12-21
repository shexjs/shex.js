# Writing a plugin for the shex.js web apps

A plugin is **one URL, one module, whatever it has to add**.  The app
fetches it, runs it, and puts on the page what it says it adds; a schema
dispatches whatever semantic-action extensions it installs by IRI.  ShExMap
and ShExReduce are both written this way and neither is special --
`packages/extension-map/doc/` and `packages/extension-reduce/doc/` are the
worked examples, and `doc/plugin-skeleton/hello-plugin.js` is the smallest
one that works.

## Why "plugin": two things were called "extension"

ShEx already has extensions: the semantic-action handlers indexed at
shexSpec/extensions -- GenX, Map, Test, Eval -- each named by an IRI, each
invoked from a schema as `%<IRI>:{ code %}`, each installed on a validator
with `validator.semActHandler.register(IRI, {dispatch (…) {…}})`.  The npm
packages `@shexjs/extension-*` implement them, and the CLI uses them with
no web page in sight.

What this document describes is a different thing: a module the *web app*
loads by URL, which may install any number of those extensions -- one,
several, none -- and may change the page.  Calling both "extension" made
every sentence about either ambiguous, and made the module's `id` look like
it had to be a SemAct IRI, which a module installing two handlers (or a
pure-rendering one installing none) does not have.

So the words, as this codebase now uses them:

| word | means |
| --- | --- |
| **extension** | a semantic-action handler, named by IRI, dispatched by a schema.  The spec's word, kept for the spec's thing |
| **plugin** | a module the web app loads by URL: descriptors, `ShExPlugins`, `?plugin=`, this document.  The ordinary industry word for exactly this |
| **query-map extension** | unrelated to either: a shape-map term like `SPARQL "SELECT …"`, resolved by a data source.  The shape-map grammar's word, unchanged |

The package names say which is which.  `packages/extension-*`
(`@shexjs/extension-*`) implements an extension, and its plugin is named by
that extension's IRI under `http://shex.io/extensions/`.
`packages/plugin-*` (`@shexjs/plugin-*`) is a plugin that installs none
(lint, repair, the Wikibase rules, analysis) and is named under
`https://shex.js.org/plugins/`.  In `packages/`, what the web app loads by
URL is under one of those two prefixes.

> Why one parameter rather than one per kind: loading and *selecting* are
> different acts.  A plugin **contributes** an extension, panes, a data
> source; what *uses* one is unchanged -- a schema dispatches an extension
> by IRI, `?neighborhood=` picks the source, a pane is on screen because it
> is there.  So the app never has to know which kinds a URL will turn out
> to hold.

## Loading one

Three ways in, and they are the same plugin however many of them a reader
uses -- registering the same `id` twice is a no-op:

| | |
| --- | --- |
| `?plugin=<url>` | repeatable; `?pluginURL=<url>` means the same thing and is what a permalink writes |
| `plugins: [<url>…]` on a manifest entry | loaded, and awaited, before the entry is read -- an entry may name what it needs.  In the YAML-LD manifest form (doc/tests-manifest-ld.yaml) the entry writes `pluginURL` inside the `<prefix>:parms` scope of the vocabulary the plugin implements, beside that plugin's own attributes; `@shexjs/manifest` reads either into the same `plugins` list |
| `<script src=…>` on the page | for a page that always wants it |

Whatever loaded it, the module runs and calls `ShExPlugins.register(…)`.
A module fetched by URL may instead export its descriptor as
`module.exports.ui`, and export `register(validator, api)` beside it for a
handler; a page script has no `module`, so it calls `register` itself.

## The descriptor

```js
ShExPlugins.register({
  id: "http://shex.io/extensions/Map/#",   // required: what names this plugin
  label: "ShExMap",                        // what to call it on screen
  …
});
```

Everything else is optional, and an app that reads a kind no descriptor
carries -- or a descriptor that carries a kind the app doesn't read yet --
is fine either way.  `id` is the identity: any string unique to this
plugin, used to deduplicate registrations and to tag what the app builds
for it.  A plugin that installs exactly one semantic-action extension
conventionally uses that extension's IRI, since the plugin is already named
by what it does; one that installs two, or none, names itself some other
way -- its own URL is a fine choice.  shex.js's own plugins that install
none (lint, repair, the Wikibase rules, analysis) are named under
`https://shex.js.org/plugins/`, which leaves `http://shex.io/extensions/`
to semantic-action languages.  Such a name can still be a definition: the
analysis plugin is `https://shex.js.org/plugins/Analysis/` for the defined
questions it answers about a schema, so that another implementation
answering them the same way can say so by the same name.

The register also *writes* to the descriptor, so a plugin can rely on the
bookkeeping without doing it: `baseUrl` and `applied` below are filled in
at registration, and the app marks `initialized` once `init` has run,
`panesBuilt` once they are, and `mixedIn` with the names `methods` actually
took (a plugin may be unloaded, and the app has to know what to hand back).

### What it runs on

| | |
| --- | --- |
| `scripts: [url…]` | fetched, in order, **before anything else is applied**; resolved against the plugin, not the page, since the page has never heard of your bundle.  Skipped if the page already has that exact URL |
| `baseUrl` | filled in for you -- where the module was loaded from |
| `applied` | filled in: a promise for what the apps did about it |

### On the page

A plugin with panes or controls gets a **screen**: a page-full of its own,
reached by the **screen tabs** that stand where the page title stood -- the
first of them says what the title said, so the app's own screen is a tab
like any other.  (Not to be confused with the **results tabs** below, which
are about what came *of* a screen rather than which one you are on.)  The
app's own screen is the validator -- schema, data, shape map -- and each
plugin's screen holds its panes laid out in columns (**panels**), with its
toolbar and statusbar underneath.  The results area below is shared across
screens.  A screen that is not showing is hidden and nothing else: its
panes still load from the query string and from manifest entries, its keys
still answer, and hooks like `schema` still read it -- ShExReduce's overlay
steers a validation from wherever the reader happens to be looking.  The
current screen rides in permalinks as `screen=<plugin id>`.  A link that
names a plugin and no screen opens on the validator's, the map pages
included.
`?interface=minimal` hides the screen tabs with the rest of the title bar;
keys and `screen=` still reach the screens.

Applied in this order, once per app:

1. **`css`** -- a string of rules, appended to the head *after* the page's
   own, in a `<style data-plugin="<id>">`.  A plugin may therefore say
   differently what the page said.
2. **`panes`** -- each becomes a textarea, a status line, a cache that parses
   what is in it, and the query parameter and manifest key that fill it:
   ```js
   {name: "bindings",        // this.Caches[name]
    id: "bindings1",         // the div's id, for your CSS and your code
    kind: "json",            // json | schema | turtle: which cache class
    editor: "json",          // json | shexc | turtle: the editor pane
    panel: "inputs",         // which column of the screen; omit to share one
    rows: 19,                // its share of the column, and the rows it
                             // falls back to where nothing is sharing
    className: "bindings droparea",
    queryStringParm: "bindings",
    manifest: {key: "staticVars", asYamlObject: true}}
   ```
   Panes share one column of the screen unless `panel:` groups them
   otherwise: panes naming the same `panel` stack in one column, in
   declaration order.  Two say where a pane goes instead:

   - **`fill: true`** gives it the height of its column instead of the
     `rows` it asks for -- for a pane that *is* the column, like
     ShExReduce's overlay, which stands where the schema stands on the
     validator's screen.  `rows` stays as what it falls back to.
   - **`tab: {id, label}`** puts it in a results tab rather than on the
     screen -- for a pane that holds what a verb *produced*, which reads
     with the other results.  ShExReduce's AST is one.
   - **`borrow: true`** takes a pane the app already has (`name` is its
     cache's name, e.g. `inputData`) and shows it on this screen too.  It
     is the same pane -- one element, one cache, one editor -- moved to
     whichever screen is looking at it, and returned when you leave.
     ShExReduce borrows the data pane, since an overlay is written for a
     shape of data.  `borrow: "<selector>"` takes that element instead of
     the pane's whole column, which is how ShExReduce gets the schema
     document (`#schemaDocument`) without the manifest and the shape map
     that share its column.  Nothing else in the entry is read but `tabs`
     and `label`: the pane is not yours to declare.
   - **`tabs: "<id>", label: "<text>"`** puts the pane in a set of tabs
     rather than stacking it in the column: panes naming the same `tabs`
     take turns in one column, a tab each, the way the data source's
     documents do in `#dataPaneTabs`.  ShExReduce's schema and the overlay
     hung on it are `#schemaPaneTabs`.

     `manifest` is how a manifest entry fills it: `key`
   (and `<key>URL`, which is fetched and resolved against the manifest),
   `spillName` for a gist, `asYamlObject` where the entry holds a mapping
   and the pane holds JSON.  Omit `manifest` for a pane that is a *product*
   rather than an input.
3. **`resultsTabs`** -- `[{id, label}]`.  A validator has one kind of result
   and writes it into `#results`; declare a second and the results area
   becomes tabs, this app's own first.
4. **`toolbar`** -- a row of controls across the plugin's screen, under its
   columns, in order:
   ```js
   {kind: "button", id, label, title, key: {ctrl: true, key: "\\"}, run: app => …}
   {kind: "input",  id, className, placeholder, title, queryStringParm, manifest}
   {kind: "group",  id, hidden: true, controls: [ … ]}
   {kind: "status", id, className, contentId, contentTitle}
   ```
5. **`statusbar`** -- the same controls, under the toolbar rather than in it.
   Use it for anything that grows and shrinks: the toolbar's box floats, so
   something changing width in there moves the buttons under the mouse.
6. **`keys`** -- `[{id, key: {ctrl, key}, run}]`, for a verb with no button.
7. **`methods`** -- an object mixed into the app, so `this` is the app and a
   verb reads as a method of it.  A name the app already has is left alone.
8. **`init(app)`** -- once, after all of the above, for what a plugin *does*
   rather than declares.
   `init` may return a promise; it rides `applied`, so whoever loaded the
   plugin (a manifest entry, `?plugin=`) waits for it before validating --
   a wasm toolchain to load, a module to fetch.

`run` may return a promise; a failure is reported where the results go
rather than thrown into the console, and the app tracks the promise so that
whoever waits on `app.settled()` -- a test that clicked the button, say --
waits for the verb.  A verb that starts work it does not itself await
(ShExMap's materialize returns at once and the materialization runs on)
hands that work to `app.track(promise)` for the same reason.

### Where a plugin writes

A plugin owns two places, and the contract is built to hand it those and
nothing else:

- **its screen** -- the panes, the toolbar and the statusbar it declared;
- **its results tab** -- what it made, and a `resultsTabStatus(id)` line for
  anything it has to say about what is in it.

Everything else on the page belongs to the app: the title, the screen tabs,
the validator's own screen and its results.  A tab is already labelled with
the kind of result it holds, so a plugin has no reason to write over the
results area as a whole -- ShExMap used to head it "materialization results"
where the tab beside it said "materialization".  What it has to say that is
more particular than the label ("stepped through", "alternative 3") it says
on its own tab's status line.  That line is the plugin's: the app writes its
own progress and its own errors to `#results > .status`, above the tabs, and
leaves what a plugin put in its tab alone.  The one thing over the results a
plugin may have is `resultsTabsAside()`: the right-hand end of the tab strip,
for a control *about* the results, which put among them would push them.

### Pointing at what made something

The app highlights across panes: hovering a constraint lights the triple
that matched it, hovering the triple lights the constraint.  A plugin joins
that with `app.linkPanes(id, links)` — one link is one thing the reader can
point at from several places:

``` js
app.linkPanes(MY_ID, [{
  triple: testedTriple,          // ...or {node, shape}: what this is about,
                                 // in the validation's terms.  The app knows
                                 // where that is written, having anchored it
  panes: {ast: [{from, to}],     // and where it is in panes of yours
          overlay: [{from, to}]},
  status: "conformant",          // green; anything else is red
}]);
```

A link may say where it is for itself instead — `schema`/`schemaParts` for
the schema pane, `anchors: {subject, predicate, object}` and `doc` for the
data — which is the shape a validation's own links have.  That is the point:
the two are wired together from one list, so a plugin's links join the
validation's rather than replacing them, and a link that lands on a
constraint's range lights up with that constraint.  A pane of yours that is
one of a tabbed set comes forward when something in it is pointed at.

A range may carry `parts` — what to paint of it, where painting the whole of
it would say too much.  The extent is what the reader can hover; the parts
are what lights up.  A node of a JSON tree marks its *frame*: the delimiters
it opens and closes with, its scalar members whole, and for a member holding
something with delimiters of its own, that member's name with the opening
delimiter and its closing one —

``` js
>>{<<
  >>"op": "num"<<,
  >>"sub": {<<
    "y": 1
  >>}<<,
  >>"xs": [<<
    1
  >>]<<
>>}<<
```

— so the shape of the node reads at a glance and what is *inside* those
delimiters is left to whatever is inside them, which is the same bargain a
bnode's property list strikes in the data pane.

**What a link is about, and what reaches it, need not be the same.**  Say
`{node, shape}` and the app answers with the shape's own text — what it says
before its body and after it, the action among it — and the focus node: one
level, which is where a value was produced.  Hovering *into* it reaches
further: the app also attaches your link, marked `secondary`, at every
constraint that shape matched and every triple those constraints matched, so
a reader pointing at any of them sees what you made of it.  Those attachments
are ways in rather than things the link is about, so hovering your own pane
does not drag them back.

Call it again to replace what you linked, or with nothing to take it back; a
new validation clears it, since what you linked was about the last one.
(ShExReduce links each node of the AST it folds to the action that made it,
the production that action hangs on and the triple it ran over — four panes,
one hover.)

Nothing enforces this -- a plugin is a script on the page and jQuery will
find anything it asks for -- but the API is shaped so that the reaching is
visible: `app.resultsTabStatus(id)`, `app.resultsTabsAside()`,
`app.linkPanes(id, links)`, and the descriptor for everything else.  A plugin writing `$("#inputSchema")` is
doing something the contract has no name for, and that is the signal to ask
for a hook rather than to keep reaching.

One place ShExMap still reaches, deliberately: it writes `last
materialization: N ms` into the shape map's tooltip, where the app writes
the same thing for a validation.  A hook for "how long the verb took" would
be the tidy answer if a third plugin ever wanted one; for two it would be
ceremony, and the tooltip is where a reader who knows the app already looks.

### Asking about the schema

A plugin that is about the schema rather than about a validation -- the
analysis plugin (`packages/plugin-analysis`) is one, and installs no
extension at all -- has three things to reach for:

| | |
| --- | --- |
| `app.loadSchemaWithImports()` | a promise for `{loaded, url}`: `loaded.schema` is the schema pane's schema with everything it `IMPORT`s merged in, which is what a validation validates against |
| `app.schemaImports.docs` | the imported documents themselves -- `{url, importedBy, text, schema, error}` each -- as the tabs beside the schema show them; `app.schemaImports.documentOf(label)` says which declares a shape (`""` is the schema pane's own) |
| `app.schemaImports.paneOf(url)`, `.textOf(url)`, `.show(url)` | the pane a document is in, the text it was read as, and bringing its tab forward: what it takes to point at something in an imported schema.  The merged schema keeps where each expression was written (`_locations[label].filename`, and the parser's `_exprLocations` / `_shapeExprLocations` by object), so a plugin that reasons about it can quote and `pane.highlight(ranges, cls)` the text it means -- the analysis plugin does, for each finding |
| the schema pane's gutter | `app.editorSupport.panes.inputSchema.listBreakpoints()` / `toggleBreakpoint(pos)`, and `app.editorSupport.locateSchema().locate.shapeAt(pos)` to say what a dot is beside.  The analysis plugin reads a dot as "this shape is picked".  There is no editor to ask with `?editors=textarea`, so anything a plugin offers through the gutter it offers some other way too |

A screen is the plugin's to build in: `app.pluginScreen(descriptor)` is the
screen and `app.screenColumns(screen)` the row its panes are columns of,
for a column that is not a pane -- the analysis plugin's list of shapes.
And a results tab it renders into itself is `app.resultsTabFor(id, label)`,
handed back with `app.removeResultsTab(id)` in `unload`.

Two more plugins are about the schema, and *change* it: the lint plugin
(`packages/plugin-lint`) and the repair plugin
(`packages/plugin-repair`).  Both read the pane's text rather than its
parse -- a schema that doesn't parse is the first thing a linter is for --
and neither writes over it.  Each writes a copy, in a tab beside the
schema's own: the linter's fixes are in *linted*, the repairer's changes
in *repaired* (`app.schemaRevisions`, below).  What either starts from is
whichever schema is up when it is asked -- the schema, or one of the
copies -- so a repair of the linted schema is "repair" with the linted
schema up.  Repair's
reference nodes are the validator's fixed shape map, and
its data is `await app.Caches.inputData.refresh()`: the db a validation
would read (one whose `getNeighborhoodAsync` is a function is fetched as it
goes, and repair, which is synchronous, says so and stops).  The shape map
is there for a schema that doesn't parse, too: resolving one takes the
names a schema declares, which the app then reads off the text
(`Caches.inputSchema.readDirectives()`), and nothing of its shapes.

`app.schemaRevisions` is what a plugin that changes the schema writes
through.  A copy is `app.schemaRevisions.of(name)` -- its name is its
tab's label -- and where each change is in it, in a text that later
changes wrote into, is a trail's to say (`@shexjs/plugin-lint`'s `Trail`,
which the plugin brings: the app has no copy of it, and asks only for
`text`, `step`, `state`, `where`, `over`, `goesWith` and `revert`):

| | |
| --- | --- |
| `app.schemaRevisions.showing()` | `{key, text}`: the schema that is up, which is what to start from -- `""` and the schema pane's text, or a copy's name and its text |
| `.textOf(key)` | a schema by its key as it now reads, or null for a copy there is none of: what says whether something found in a text is still there to point at |
| `await .useAsSchema()` | the copy that is up becomes the schema (with the schema itself up, the copy last written) |
| `copy.trailFor(shown, text => new Trail(text))` | the trail to step: the copy's own when the copy is what is up (the plugin goes on with it), else a new one of `shown.text`.  Step it (`trail.step([{by, edits}])`, or hand it to `fixWith` or `repair`), then: |
| `await copy.commit(shown, trail, [{by, source, kind, title, quote}], origin)` | say what was done, for the reports to list: `by` is what the trail knows the change by, `kind` a word for the list ("linted", "round 2").  A trail made of another schema becomes the copy's, in place of what the copy was.  The copy's tab appears and comes forward, and whoever asked is told |
| `copy.exists()`, `copy.text()`, `copy.changes` | whether there is such a copy, its text, and every change made in it, in the order made |
| `copy.wire(line, by)` | make a report's line (a jQuery element) the change's: the mouse on it brings the copy forward, lights what the change wrote and dims the rest, and it gets the button that takes the change back, which shows on the way what it would put back |
| `copy.on(id, event => …)`, `.off(id)` | be told: `{type: "changed", origin}` when a change was made or taken back (`origin` is who called `commit`, or `"revert"`), `{type: "closed", origin}` when the copy is no more -- the schema was `"edited"`, the copy was `"used"` as the schema, or it was `"discarded"` with the × on its tab |

A copy is of the schema as it was when the copy was made: one whose
schema was edited since is closed.  A copy made of another copy is of
what that one was then, and nothing done to the other afterwards reaches
it.  A copy's pane is `app.schemaImports.paneOf(name)`, for a plugin that
points into it (the linter, for a finding).

One name to stay off: a descriptor's `schema` is the hook below (a turn at
what is about to be validated), so a helper that *fetches* the schema is
called something else.

### Unloading

A plugin arrived as a URL, and the × on its screen tab is the way back out.
The app undoes what applying the descriptor did, in reverse: the screen goes
(and with it the panes, the toolbar and the statusbar), the caches under
those panes and the entries that filled them from the query string and the
manifest, the results tabs, the `<style data-plugin>`, the keys, the verbs
`methods` mixed in, the `plugin=` the permalink carried -- and the
descriptor leaves the register, so nothing that reads the plugins has heard
of it any more.  A page with a worker gets a fresh one, since a worker
cannot un-`importScripts` the half it loaded.

| | |
| --- | --- |
| `unload(app)` | optional, called first: hand back anything you hung on the app outside your own screen |

Most plugins need no `unload`: what you declared is what the app takes away.
Write one if `init` reached outside your screen -- ShExMap empties
`resultsTabsAside()`, drops the two things it put on the app, and destroys
the context menu jquery-contextMenu holds by selector.

What is *not* undone is your module: a `scripts` bundle is a classic script
and cannot be un-run, so the code stays on the page.  Registering again is
therefore cheap, and it has to work: the app clears the descriptor's
bookkeeping on the way out so that a second registration builds everything
afresh.  Selecting a manifest entry that names your plugin is one way it
happens.

### Data sources

| | |
| --- | --- |
| `neighborhoods: [module…]` | data sources for the picklist, beside the page's own: a neighborhood module as `@shexjs/neighborhood-api` defines one (`name`, `label`, `dbParams`, `fromParams`, …).  In the picklist while the plugin is loaded; a page with a worker names the module in the worker half too (below), since that is where a validation asks it |

### Validation

| | |
| --- | --- |
| `register(validator, api)` | install the semantic-action extensions the schema dispatches on.  `api` is the `ShExWebApp` global.  Called for a page validator and in the worker |
| `schema(schema, app)` | a turn at what is about to be validated, before it reaches a validator or crosses a `postMessage`.  Return the schema (ShExReduce hangs an overlay's actions on it) |
| `results: base => class extends base { … }` | compose the results renderer.  Two plugins compose rather than the second replacing the first.  `entry(entry)` is each result; `failure(e, action, text)` is a validation that failed, wherever it ran -- an error from the worker arrives with its `name`, which is how a plugin knows one of its own (ShExReduce shows an action that threw in the pane the actions build) |
| `onStartingValidation(app)` | a validation is starting: whatever the last one produced is about to be replaced |

### In the worker

`worker: "./my-worker-half.js"` -- named relative to the plugin.  The app
tells its worker about it on every request; the worker imports it once, and
the script registers what it adds:

```js
importScripts(pluginBase + "webpacks/my-bundle.js");   // pluginBase: where this was loaded from

registerWorkerPlugin({
  register (validator, api) { … },        // the extensions, as on the page
  neighborhoods: [module…],               // the data sources, as on the page
  requests: {                             // request types the app may send
    materialize (msg) { … self.postMessage({response: "done"}) },
  },
});
```
A worker plugin with something to await -- a wasm toolchain, a fetched
module -- hands `registerWorkerPlugin` a `ready` promise beside `register`;
the worker thread awaits every plugin's `ready` before serving any request,
as the page awaits a descriptor's `init` through `applied`.

A worker resolves a relative `importScripts` against *its own* script and
knows nothing of the page, which is why the app names plugins absolutely
and the thread hands each one the base it came from.

## From another origin

Nothing above changes, but the module itself crosses origins by `fetch`:
the app fetches it before running it, so its host has to permit the reader
with

```
Access-Control-Allow-Origin: *
```

(or the app's origin).  The rest of a plugin's files are classic-script
loads, which a browser does not gate on that header: a `scripts` entry is a
`<script src>` injection, and the worker half is a classic worker's
`importScripts`, whose request the fetch spec leaves at its `no-cors`
default.  A worker-imported script *is* held to a JavaScript MIME type, so
serve the worker half as `text/javascript`.  Sending the header on
everything costs nothing and keeps the door open for an ESM future, where
module loads do enforce it.
`packages/shex-webapp/test/plugin-cross-origin-test.js` serves
`doc/plugin-skeleton/` from a second port and loads it from there, which is
the case this contract is for.

A browser tells the console why a fetch failed and the page only that it
did.  So when a module from another origin can't be fetched, the app's
report (in the load form, or the results area for `?plugin=`) adds the
likeliest reason: the header above, with the origin it has to name.

## Trust

Loading a plugin runs its author's JavaScript in the page, with everything
the page can reach.  A plugin from the page's own origin loads without
comment: it came with the page, as did one a page `<script>` registers.
One from anywhere else -- named by `?plugin=`, by a manifest entry's
`plugins`, or in the load form -- is put to the reader first, in a dialog
naming the site and the URL, with three answers: load it; load it and any
more from that site for the life of the tab (`sessionStorage`); don't.
Closing the dialog is "don't".  A declined plugin is reported in the
results area and nothing else happens; a link that named two asks twice,
in turn.  The answer never rides in a link: a link can name a plugin but
cannot answer for the reader.  The tests that load from a second origin
answer up front (`Harness.boot(page, search, {trust: [origin]})`), and
the last suite in `plugin-cross-origin-test.js` answers at the dialog.

## Starting from the skeleton

`doc/plugin-skeleton/hello-plugin.js` is a working plugin in about forty
lines: a semantic-action extension that records what `%Hello:{ … %}`
matched, a pane, and a button that writes one into the other.  Copy it,
change the `id` to something of yours, and add what yours does.

```
shex.html?plugin=https://your.example/hello-plugin.js
```

## A plugin for other plugins

A plugin needn't put anything on the page.  The Wikibase plugin
(`packages/plugin-wikibase`) is a rule pack for the linter and an
idiom pack for the repairer, and what it does shows on their screens: its
descriptor is an `id`, a `label`, the `scripts` it runs on, an `init` and
an `unload`.

The three meet in one place, `ShExWebApp.SchemaPacks`: a list of
`{name, lintRules?, repairIdioms?}`.  `init` adds this plugin's entry and
`unload` takes it out; the lint and repair plugins read the list each time
they are asked something, so the order the three load in doesn't matter
and nothing has to be told that another arrived.  A plugin with rules for
some other vocabulary joins the same way.  That it is a global on the core
bundle's object rather than something in the contract is deliberate: the
app has no part in it, and the contract is what the app promises.

A plugin that needs another's bundle lists it in its own `scripts`, ahead
of its own -- the repair and Wikibase plugins list the linter's -- and the
page loads it once however many ask.

## What is not in the contract

- **Ordering between plugins.**  They are applied in the order they
  registered.  Two that fight over the same id are one plugin; two that
  fight over the same DOM id are a bug in one of them.
