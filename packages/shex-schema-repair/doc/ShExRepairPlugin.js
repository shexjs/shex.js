/**
 * The schema-repair plugin: change the schema until the nodes of the shape
 * map conform to it, and say what each change rests on (doc/plugins.md is
 * the contract; ../schema-repair.ts is what answers).
 *
 * The validator's screen asks whether data conforms to a schema.  This one
 * takes the data's side: the nodes in the shape map are reference nodes --
 * data taken to be right -- and the schema is what gets changed.  Its
 * screen is the schema, the data, and a few choices about how far to go;
 * its results tab is a report of every change and the nodes that called
 * for it.
 *
 * What it writes is the repaired schema: a copy, in a tab beside the
 * schema's own (app.schemaRevisions.of("repaired")), where each change is
 * one the mouse lights up and its button takes back.  Nothing is written
 * over the schema until "use as schema" is pressed.
 *
 * What it repairs is whichever schema is up when it is asked: the schema
 * itself, the linter's copy ("linted", when that plugin is loaded and has
 * fixed something) -- which is how a repair starts from a linted schema --
 * or the repaired schema, which it then goes on repairing.
 *
 * Idiom packs and rule packs: whatever has been left in
 * ShExWebApp.SchemaPacks by a bundle loaded beside this one (the Wikibase
 * plugin's, for entity schemas).
 */
const REPAIR_ID = "http://shex.io/extensions/SchemaRepair/";
const REPAIR_REPORT = "repairReport";
const ShExRepair = {
    id: REPAIR_ID,
    label: "Repair",
    // the linter the repairer vets each round with, then the repairer
    scripts: [
        "../../shex-schema-lint/doc/webpacks/shexlint-webapp.js",
        "./webpacks/shexrepair-webapp.js",
    ],
    css: [
        "/* how far to go, beside the schema and the data */",
        "#repairOptions { display: block; min-height: 0; flex: 0 0 17em; width: 17em; overflow: auto; white-space: normal; }",
        "#repairOptions .heading { font-weight: bold; padding: .25em .5em .5em; }",
        "/* the borrowed panes give way to it: a flex item is otherwise no narrower than its longest line */",
        ".screen[data-plugin='" + REPAIR_ID + "'] .screenColumns > [data-borrow],",
        ".screen[data-plugin='" + REPAIR_ID + "'] .screenColumns > [data-borrow] > .panel { min-width: 0; }",
        "#repairOptions label { display: block; padding: 0 .5em .25em; }",
        "#repairOptions input[type=number] { width: 5em; }",
        "#repairOptions .note { color: #777; font-size: 80%; padding: 0 .5em .5em 2em; }",
        "/* what was changed */",
        "#repairReport .finding { margin: .25em 0; padding: .25em .5em; border-left: 3px solid #bbb; }",
        "#repairReport .finding.applied { border-color: #2a2; }",
        "#repairReport .finding.held, #repairReport .finding.rejected { border-color: #c90; }",
        "#repairReport .finding.unexplained, #repairReport .finding.error { border-color: #c22; }",
        "#repairReport .finding.good { border-color: #2a2; }",
        "#repairReport .finding .kind { font-size: 80%; padding: 0 .4em; border-radius: .6em; background: #eee; white-space: nowrap; }",
        "#repairReport .finding .line { color: #777; font-size: 85%; margin-right: .5em; }",
        "#repairReport .finding .why { display: block; margin-left: 1.5em; font-size: 90%; color: #555; }",
        "#repairReport .finding .evidence { color: #777; font-size: 85%; margin-left: .5em; }",
        "#repairReport .finding .excerpt { background: #f6f6f6; padding: 0 .25em; }",
        "#repairReport button { margin-left: .5em; font-size: 85%; }",
        "/* (the app puts every pane's status line away; this one is the outcome of the repair) */",
        "#repairReport > .status { display: block; font-size: 105%; font-weight: normal; margin: .25em 0 .5em; }",
    ].join("\n"),
    panes: [
        // the schema to repair and the data to repair it to: the app's own panes, here too
        { name: "inputSchema", borrow: "#schemaDocument" },
        { name: "inputData", borrow: true },
    ],
    toolbar: [
        { kind: "button", id: "repairSchema", label: "repair",
            title: "change the schema until the nodes of the shape map conform to it",
            run: app => app.repairSchema() },
        { kind: "button", id: "repairUse", label: "use as schema",
            title: "put the repaired schema in the schema pane",
            run: app => app.schemaRevisions.useAsSchema() },
    ],
    /** the app, from `init` to `unload` */
    app: null,
    /**
     * The last repair: what came of it, and what is needed to ask the nodes
     * again once a change is taken back (or the linter makes another).
     */
    last: null,
    init(app) {
        this.app = app;
        // the choices: a column of the screen, beside the schema and the data
        const screen = app.pluginScreen(this);
        const column = $("<div/>", { id: "repairOptions" }).addClass("panel")
            .appendTo(app.screenColumns(screen));
        const box = (id, text, note) => [
            $("<label/>").append($("<input/>", { type: "checkbox", id }), " ", text),
            $("<div/>").addClass("note").text(note)
        ];
        column.append($("<div/>").addClass("heading").text("how far to go"), box("repairGrow", "grow", "also write constraints for properties the nodes have and their shapes don't mention"), box("repairTighten", "tighten", "once they conform, narrow the schema to what every node bears out"), box("repairImports", "edit imports", "also repair the schemas this one IMPORTs (they are reported, never written back)"), box("repairInline", "inline imports", "where a node fails in an imported shape, write a copy of the shape where this schema refers to it, flagged, and repair the copy: the result then stands by itself"), box("repairCommentOut", "comment out", "don't widen what a node doesn't fit: write `.` and leave what was there in a comment that starts \"FIXME repair:\"; a changed cardinality says what it was"), $("<label/>").append("tolerance ", $("<input/>", { type: "number", id: "repairTolerance", min: 0, max: 1, step: 0.01, value: 0 })), $("<div/>").addClass("note").text("leave alone what no more than this fraction of the nodes call for: at 0.05, what 1 node in 20 lacks is taken for a fault in the data"));
        app.resultsTabFor(REPAIR_REPORT, "repair");
        this.copy().on(REPAIR_ID, event => this.revised(event));
    },
    /** the × on the screen tab */
    unload(app) {
        app.removeResultsTab(REPAIR_REPORT);
        this.copy().off(REPAIR_ID);
        this.app = null;
        this.last = null;
    },
    /** the repaired schema: the app's copy of the schema that this plugin writes */
    copy() {
        return this.app.schemaRevisions.of("repaired", "the schema as repaired: nothing is written over the schema until \"use as schema\"");
    },
    packs() {
        return (ShExWebApp.SchemaPacks || []);
    },
    // -- the report ---------------------------------------------------------------
    report(title) {
        const app = this.app;
        app.showResultsTab(REPAIR_REPORT);
        app.resultsTabStatus(REPAIR_REPORT).text(title);
        let into = $("#" + REPAIR_REPORT).children(".findings");
        if (into.length === 0)
            into = $("<div/>").addClass("findings").appendTo("#" + REPAIR_REPORT);
        return into.empty();
    },
    line(into, cls) {
        return $("<div/>").addClass("finding " + cls).appendTo(into);
    },
    // -- the changes, which are the repaired schema's ---------------------------------
    /** the changes this repair made in a schema that is not the repaired one: an import's */
    elsewhere() {
        return this.last ? this.last.result.applied.filter((p) => p.document) : [];
    },
    /**
     * List every change in the repaired schema, each with the button that
     * takes it back (the app's: the copy's `wire`).
     */
    listChanges() {
        const revision = this.copy();
        const into = $("#" + REPAIR_REPORT).find(".findings > .changes").empty();
        for (const c of revision.changes)
            revision.wire(this.change(into, "applied", c.kind, c.by, c.quote, undefined, c.title), c.by);
        for (const p of this.elsewhere())
            this.change(into, "applied", "round " + p.round, p);
    },
    /** how the reference nodes fare against the repaired schema as it now stands */
    recheck() {
        try {
            const status = this.last.recheck();
            const conformant = status.filter(s => s.conformant).length;
            $("#" + REPAIR_REPORT).attr("data-after", conformant);
            return `${conformant} of ${status.length} reference ${status.length === 1 ? "node conforms" : "nodes conform"}`;
        }
        catch (e) {
            $("#" + REPAIR_REPORT).attr("data-after", 0);
            return "the schema no longer parses (" + String(e && e.message || e).split("\n")[0] + ")";
        }
    },
    /** something happened to the repaired schema that was not this plugin's doing */
    revised(event) {
        const app = this.app;
        // (replaced: by the repair that is about to say what it did)
        if (!this.last || event.origin === "repair" || event.origin === "replaced")
            return;
        const status = app.resultsTabStatus(REPAIR_REPORT);
        if (event.type === "closed") {
            // an import that was repaired is still read from where it lives, as it was
            const imports = this.last.result.imports.length;
            this.last = null;
            return status.text(event.origin === "used" ? "the repaired schema is now the schema" + (imports === 0 ? ""
                : `; ${imports === 1 ? "the import that was changed is" : `the ${imports} imports that were changed are`} still read as published (inline imports writes a copy here)`)
                : event.origin === "discarded" ? "the repaired schema was thrown away"
                    : "the schema was edited since: this is of the schema as it was");
        }
        // a change taken back leaves the list as it is, less that one; anything else is another list
        if (event.origin !== "revert")
            this.listChanges();
        const revision = this.copy();
        const of = revision.changes.length + this.elsewhere().length, back = revision.reverted();
        status.text((back ? `with ${back} of ${of} ${of === 1 ? "change" : "changes"} taken back, `
            : `after ${of} ${of === 1 ? "change" : "changes"}, `) + this.recheck());
    },
    /** one change: where, what was done (or would be), why, and on how many nodes' say-so */
    change(into, cls, kind, p, quote, note, title) {
        const line = this.line(into, cls).attr({ "data-rule": p.rule, "data-kind": kind });
        if (p.location)
            line.append($("<span/>").addClass("line").text("line " + p.location.first_line));
        line.append($("<span/>").addClass("kind").text(kind), " ", $("<span/>").addClass("title").text(title || (p.fixes && p.fixes.length ? p.fixes[0].title : p.message)));
        if (p.document)
            line.append(" ", $("<span/>").addClass("evidence").text("in " + p.document));
        else if (quote)
            // what the change was about, as it stood when the change was proposed
            line.append(" ", $("<code/>").addClass("excerpt").text(quote));
        if (p.evidence)
            line.append($("<span/>").addClass("evidence").attr("title", (p.evidence.examples || []).join("\n"))
                .text(`${p.evidence.failing} of ${p.evidence.of} nodes`));
        if (p.fixes && p.fixes.length && p.message)
            line.append($("<span/>").addClass("why").text(p.message));
        if (note)
            line.append($("<span/>").addClass("why").text(note));
        return line;
    },
    /** the reference nodes: the validator screen's shape map, resolved */
    async referenceNodes() {
        const app = this.app;
        await app.Caches.inputData.refresh(); // the map is written with the data's prefixes
        // ...and the schema's.  One that doesn't parse (which a repair starts by mending) still declares them.
        await app.Caches.inputSchema.refresh().catch(() => {
            if (typeof app.Caches.inputSchema.readDirectives === "function")
                app.Caches.inputSchema.readDirectives();
        });
        await app.Caches.shapeMap.copyEditMapToQueryMap();
        const Start = ShExWebApp.Validator.Start;
        return $("#fixedMap tr").map((i, tr) => {
            const node = $(tr).find("input.focus").val();
            const shape = $(tr).find("input.inputShape").val();
            if (!node || !shape)
                return null;
            const pair = app.fixValidationShapeMapEntry(node, shape);
            return pair.shape === Start ? { node: pair.node } : { node: pair.node, shape: pair.shape };
        }).get().filter(pair => pair !== null);
    },
    methods: {
        async repairSchema() {
            const ext = ShExPlugins.byId(REPAIR_ID);
            const Repair = ShExWebApp.SchemaRepair;
            const cache = this.Caches.inputSchema;
            const revision = ext.copy();
            // what is repaired: whichever schema is up -- the schema, the linted one, or the repaired one, which is gone on with
            const shown = this.schemaRevisions.showing();
            const url = cache.docBase !== undefined ? cache.docBase : cache.meta.base;
            let into = ext.report("repairing...");
            const fail = message => {
                this.resultsTabStatus(REPAIR_REPORT).text("not repaired");
                ext.line(into, "error").text(message);
            };
            let db, nodes;
            try {
                db = await this.Caches.inputData.refresh();
                nodes = await ext.referenceNodes();
            }
            catch (e) {
                return fail(String(e && e.message || e));
            }
            if (db && typeof db.getNeighborhoodAsync === "function")
                return fail("this data source is fetched as it is asked, and a repair reads its data many times over:"
                    + " put the data in the data pane (a validation with slurp on writes there what it fetched)");
            if (nodes.length === 0)
                return fail("no reference nodes: the shape map on the validator's screen says which nodes are to conform to which shapes");
            // the imports, as the tabs beside the schema show them
            try {
                await this.loadSchemaWithImports();
            }
            catch (e) {
                // a schema that doesn't load is one of the things a repair starts by mending
            }
            const Lint = ShExWebApp.SchemaLint;
            const packs = ext.packs();
            const linter = Lint.linter(...packs.map(p => p.lintRules).filter(Boolean));
            const inTabs = () => ((this.schemaImports && this.schemaImports.docs) || [])
                .filter((d) => d.schema)
                .map((d) => ({ url: d.url, schema: d.schema, text: d.text === null ? undefined : d.text }));
            /**
             * What `of` imports.  The tabs have it for a schema that parses as it
             * stands; one that only parses once mended -- which is when its
             * IMPORTs can be read -- has them fetched here, as does one a fix
             * gave an IMPORT it didn't have.
             */
            const importsOf = async (of) => {
                const tabs = inTabs();
                let schema;
                try {
                    schema = Lint.parseShExC(of, url);
                }
                catch (e) {
                    return tabs;
                }
                if ((schema.imports || []).every((i) => tabs.some(d => d.url === i)))
                    return tabs;
                const had = new Map(tabs.filter(d => typeof d.text === "string").map(d => [d.url, d.text]));
                const loaded = await Lint.loadImports(schema, async (i) => {
                    if (had.has(i))
                        return had.get(i);
                    const response = await fetch(i, { headers: { accept: "text/shex,*/*;q=0.9" } });
                    if (!response.ok)
                        throw Error(response.status + " " + response.statusText);
                    return response.text();
                }, url);
                return loaded.imported;
            };
            const trail = revision.trailFor(shown, (of) => new Lint.Trail(of));
            const base = trail.text;
            const earlier = trail === revision.trail ? revision.changes.length : 0;
            const mended = () => {
                try {
                    Lint.parseShExC(base, url);
                    return base;
                }
                catch (e) {
                    return Lint.fixWith(linter, base, { url, only: ["syntax"] }).text;
                }
            };
            const imported = await importsOf(mended());
            const tolerance = Number($("#repairTolerance").val());
            const idioms = packs.map(p => p.repairIdioms).filter(Boolean);
            let result;
            try {
                result = Repair.repair(base, db, nodes, {
                    url, imported, trail,
                    linter,
                    idioms,
                    tolerance: isFinite(tolerance) && tolerance > 0 ? tolerance : 0,
                    grow: $("#repairGrow").is(":checked"),
                    tighten: $("#repairTighten").is(":checked"),
                    editImports: $("#repairImports").is(":checked"),
                    inlineImports: $("#repairInline").is(":checked"),
                    commentOut: $("#repairCommentOut").is(":checked"),
                });
            }
            catch (e) {
                if (e instanceof Repair.RepairError)
                    return fail(e.message);
                throw e;
            }
            // what was about, quoted from the text it was proposed of: a later round's was of a text nobody sees
            const quoteOf = (p) => {
                if (!p.range)
                    return undefined;
                const quoted = base.slice(p.range[0], p.range[1]).replace(/\s+/g, " ");
                return quoted === "" ? undefined : quoted.length > 70 ? quoted.slice(0, 67) + "…" : quoted;
            };
            const titleOf = (p) => p.fixes && p.fixes.length ? p.fixes[0].title : p.message;
            const made = result.preliminary.map((f) => ({ by: f, source: "repair", kind: "first", title: titleOf(f), quote: quoteOf(f) }))
                .concat(result.applied.filter((p) => !p.document).map((p) => ({
                by: p, source: "repair", kind: "round " + p.round, title: titleOf(p),
                quote: p.round === 1 && result.preliminary.length === 0 ? quoteOf(p) : undefined
            })));
            // the imports as the repair left them: what the nodes are asked against once a change is taken back
            const importedNow = imported.map((imp) => {
                const changed = result.imports.find((i) => i.url === imp.url);
                return changed ? { url: imp.url, text: changed.text, schema: Lint.parseShExC(changed.text, imp.url) } : imp;
            });
            ext.last = {
                result,
                recheck: () => Repair.conformance(revision.text(), db, nodes, { url, imported: importedNow, linter, idioms }),
            };
            // (a repair of another schema that changed nothing leaves no repaired schema: the one there was was of something else)
            await revision.commit(shown, trail, made, "repair", true);
            const conformant = (status) => status.filter(s => s.conformant).length;
            const changes = result.preliminary.length + result.applied.length;
            const of = shown.key === "" ? "" : shown.key === "repaired" ? (earlier ? " as already repaired" : "") : " once " + shown.key;
            into = ext.report(`${conformant(result.before)} of ${result.before.length} reference ${result.before.length === 1 ? "node" : "nodes"} conformed${of}; `
                + `${conformant(result.after)} ${conformant(result.after) === 1 ? "does" : "do"} after ${changes} ${changes === 1 ? "change" : "changes"}`);
            $("#" + REPAIR_REPORT).attr({ "data-before": conformant(result.before), "data-after": conformant(result.after),
                "data-of": result.after.length });
            const all = ["core"].concat(packs.map(p => p.name));
            $("<div/>").addClass("evidence").text("packs: " + all.join(", ")).appendTo(into);
            if (changes === 0 && result.held.length === 0 && result.unexplained.length === 0)
                ext.line(into, "good").text(conformant(result.before) === result.before.length
                    ? "nothing to repair: every reference node conforms" : "nothing was changed");
            // every change in the repaired schema: an earlier repair's that this one went on from, then this one's
            $("<div/>").addClass("changes").appendTo(into);
            ext.listChanges();
            result.held.forEach(p => ext.change(into, "held", "left alone", p, null, "too few nodes call for it (tolerance)"));
            result.rejected.forEach(r => ext.change(into, "rejected", "turned down", r.proposal, null, r.reason));
            result.unexplained.forEach(f => ext.line(into, "unexplained").attr("data-kind", "not repaired")
                .append($("<span/>").addClass("kind").text("not repaired"), " ", $("<span/>").text(f.message)));
            result.lint.filter(f => f.severity !== "info").forEach(f => ext.line(into, "held").attr("data-kind", "lint")
                .append(f.location ? $("<span/>").addClass("line").text("line " + f.location.first_line) : "", $("<span/>").addClass("kind").text("the linter, of the result"), " ", $("<span/>").text(f.message)));
            result.imports.forEach(imp => ext.line(into, "held").attr({ "data-kind": "import", "data-document": imp.url })
                .append($("<span/>").addClass("kind").text("import changed"), " ", $("<span/>").text(imp.url), $("<pre/>").text(imp.text)));
            result.after.filter(s => !s.conformant).forEach(s => ext.line(into, "unexplained").attr("data-kind", "nonconformant")
                .append($("<span/>").addClass("kind").text("still fails"), " ", $("<span/>").text(s.node + (s.why ? ": " + s.why : ""))));
        },
    },
};
ShExPlugins.register(ShExRepair);
