/**
 * The schema-analysis plugin: questions about the schema, asked of the
 * schema (doc/plugins.md is the contract; ../schema-analysis.ts is what
 * answers).
 *
 * Every other screen on this page is about data: does it conform, what can
 * be made of it.  This one has no data to start from.  It reads the schema
 * -- with everything it IMPORTs -- and says which of its shapes nothing can
 * satisfy, which a single node can satisfy two of, what the least data
 * conforming to a chosen few looks like, what the schema is once it is cut
 * down to those few, and how they connect.
 *
 * Most of that is about *some* shapes, so there is a way to pick them: the
 * list beside the schema, and the schema pane's own gutter -- a dot beside
 * any line of a shape picks that shape.  They are the debugger's dots, and
 * that is deliberate: one gutter, one meaning ("this is the part I am
 * looking at"), rather than two columns of marks to tell apart.
 *
 * A plugin that installs no semantic-action extension, so it names itself
 * by where it lives rather than by an extension's IRI.
 */
/** what an unsatisfiable expression does to its declaration, said on the page */
const EFFECTS = {
    declaration: ["can't be satisfied", "nothing can conform to this declaration"],
    alternative: ["dead alternative", "this alternative can never be taken; the declaration can still be satisfied another way"],
    constraint: ["never matches", "this constraint needn't be matched, and never will be"],
    vacuous: ["NOT excludes nothing", "nothing satisfies this, so the NOT around it holds for everything"],
    part: ["unsatisfiable part", "nothing satisfies this, though what it is in gets by"],
};
/** the last of a finding's causes that names something */
function bottomOf(finding) {
    let bottom = null;
    for (let c = finding.cause; c; c = c.cause)
        if (c.culprits.length)
            bottom = c;
    return bottom;
}
const ANALYSIS_ID = "http://shex.io/extensions/SchemaAnalysis/";
const ANALYSIS_REPORT = "analysisReport";
const ShExAnalysis = {
    id: ANALYSIS_ID,
    label: "Analysis",
    // the analysis itself: packages/shex-schema-analysis, over the core bundle
    scripts: ["./webpacks/shexanalysis-webapp.js"],
    css: [
        "/* the shapes to ask about, beside the schema they are in */",
        "#analysisShapes { display: flex; flex-direction: column; min-height: 0; flex: 0 1 22em; }",
        "#analysisShapes ul { list-style: none; margin: 0; padding: 0 .5em; overflow: auto; flex: 1 1 auto; min-height: 0; }",
        "#analysisShapes li { white-space: nowrap; }",
        "#analysisShapes li .from { color: #777; font-size: 80%; margin-left: .5em; }",
        "#analysisShapes .pickers { padding: 0 .5em .25em; }",
        "#analysisShapes .pickers button { font-size: 80%; }",
        "/* what was found */",
        "/* (the app puts every pane's status line away; this one says what the report came to) */",
        "#analysisReport > .status { display: block; font-size: 105%; font-weight: normal; margin: .25em 0 .5em; }",
        "#analysisReport .finding { margin: .25em 0; padding: .25em .5em; border-left: 3px solid #bbb; }",
        "#analysisReport .finding.bad { border-color: #c22; }",
        "#analysisReport .finding.good { border-color: #2a2; }",
        "#analysisReport .finding.unsure { border-color: #c90; }",
        "#analysisReport .finding .effect { font-size: 80%; padding: 0 .4em; border-radius: .6em; background: #eee; white-space: nowrap; }",
        "#analysisReport .finding.bad .effect { background: #f6d5d5; }",
        "#analysisReport .finding .excerpt { cursor: pointer; background: #f6f6f6; padding: 0 .25em; }",
        "#analysisReport .finding .cause { display: block; margin-left: 1.5em; font-size: 90%; color: #555; }",
        "#analysisReport .finding pre { margin: .25em 0 0 1em; white-space: pre-wrap; font-size: 85%; }",
        "#analysisReport .shape { font-family: monospace; cursor: pointer; text-decoration: underline dotted; }",
        "#analysisReport .path { font-family: monospace; }",
        "#analysisReport button { margin-left: .5em; font-size: 85%; }",
        "#analysisData textarea { background-color: #f4f8ff; }",
        "#analysisLean textarea { background-color: #f4fff4; }",
    ].join("\n"),
    panes: [
        // the schema these questions are about: the app's own pane, here too
        { name: "inputSchema", borrow: "#schemaDocument" },
        // ...and the two things that are made rather than found, each a
        // document a reader may want to take away
        { name: "analysisData", id: "analysisData", kind: "turtle", editor: "turtle",
            fill: true, rows: 20, className: "data droparea",
            tab: { id: "analysisDataResults", label: "synthesized data" } },
        { name: "analysisLean", id: "analysisLean", kind: "schema", editor: "shexc",
            fill: true, rows: 20, className: "schema droparea",
            tab: { id: "analysisLeanResults", label: "lean schema" } },
    ],
    toolbar: [
        { kind: "button", id: "findUnsatisfiable", label: "unsatisfiable",
            title: "find the shape expressions nothing can satisfy",
            run: app => app.findUnsatisfiable() },
        { kind: "button", id: "findAmbiguous", label: "ambiguous",
            title: "find pairs of shapes one node can satisfy together (among the picked shapes, or all of them)",
            run: app => app.findAmbiguous() },
        { kind: "button", id: "synthesizeData", label: "synthesize",
            title: "make data in which each picked shape has a conforming node",
            run: app => app.synthesizeData() },
        { kind: "button", id: "leanSchema", label: "lean",
            title: "cut the schema down to the picked shapes and what they depend on",
            run: app => app.leanSchema() },
        { kind: "button", id: "connectShapes", label: "connect",
            title: "find the shortest property paths joining the picked shapes",
            run: app => app.connectShapes() },
    ],
    /** the app, from `init` to `unload` */
    app: null,
    /** the shapes picked, as IRIs, in the schema's order */
    picked: [],
    /** every shape there is to pick, as the list last showed them */
    listed: [],
    /** the last synthesis and the last leaning, for "use as data"/"use as schema" */
    synthesized: null,
    leaned: null,
    timer: null,
    waiting: [],
    /** the panes with something lit in them */
    lit: [],
    init(app) {
        this.app = app;
        this.picked = [];
        // the list of shapes: a column of the screen, beside the schema
        const screen = app.pluginScreen(this);
        const column = $("<div/>", { id: "analysisShapes" }).addClass("panel")
            .appendTo(app.screenColumns(screen));
        column.append($("<h2/>").addClass("status").text("shapes"), $("<div/>").addClass("pickers").append($("<button/>", { type: "button", id: "analysisPickAll", title: "pick every shape" }).text("all")
            .on("click", () => this.pick(this.listed.map(s => s.label))), $("<button/>", { type: "button", id: "analysisPickNone", title: "pick none" }).text("none")
            .on("click", () => this.pick([]))), $("<ul/>"));
        column.on("change", "input[type=checkbox]", evt => {
            const label = $(evt.target).attr("data-shape");
            this.pick($(evt.target).is(":checked")
                ? this.picked.concat(label)
                : this.picked.filter(l => l !== label));
        });
        // the report: a results tab of this plugin's own
        app.resultsTabFor(ANALYSIS_REPORT, "analysis");
        // the schema changes under the list: a pane raises keyup for every
        // change (the app's own writes included) and change when typing stops
        app.Caches.inputSchema.selection.on("change.analysis keyup.analysis", () => this.soon());
        // ...and a dot in the gutter is a pick: read them once the click that
        // made one has been handled
        $(document).on("click.analysis", "#schemaDocument .shexjs-breakpoint-gutter", () => setTimeout(() => this.readGutter(), 0));
        return this.list();
    },
    /** the × on the screen tab */
    unload(app) {
        app.Caches.inputSchema.selection.off(".analysis");
        $(document).off(".analysis");
        app.removeResultsTab(ANALYSIS_REPORT);
        this.dim();
        if (this.timer)
            clearTimeout(this.timer);
        this.waiting.splice(0).forEach(resolve => resolve());
        this.app = null;
        this.picked = [];
        this.listed = [];
        this.synthesized = this.leaned = null;
    },
    /** list the shapes again, once the typing has stopped */
    soon() {
        if (this.timer)
            clearTimeout(this.timer);
        // whoever waits on the app waits for the list; a listing put off by
        // another keystroke is finished by the one that replaces it
        this.app.track(new Promise(resolve => { this.waiting.push(resolve); }));
        this.timer = setTimeout(() => {
            this.timer = null;
            const done = () => this.waiting.splice(0).forEach(resolve => resolve());
            Promise.resolve().then(() => this.app && this.list()).then(done, done);
        }, 400);
    },
    /** an IRI as the schema writes it */
    show(iri) {
        return this.app.Caches.inputSchema.meta.termToLex(iri);
    },
    /**
     * The shapes there are to pick: the schema pane's own, then each imported
     * document's, with where they came from.  Read from the panes rather than
     * from a merged schema, so the list is there for a schema that doesn't
     * load (an IMPORT that 404s) and says which document a shape is in.
     */
    async list() {
        const app = this.app;
        let own = null;
        try {
            own = await app.Caches.inputSchema.refresh();
        }
        catch (e) {
            // a schema that doesn't parse has no shapes to list; the pane says why
        }
        const listed = [];
        const seen = new Set();
        const add = (schema, from) => ((schema && schema.shapes) || []).forEach((decl) => {
            if (!seen.has(decl.id)) {
                seen.add(decl.id);
                listed.push({ label: decl.id, from });
            }
        });
        add(own && typeof own === "object" ? own : null, null);
        for (const imported of (app.schemaImports && app.schemaImports.docs) || [])
            add(imported.schema, app.schemaImports.labelFor(imported.url));
        this.listed = listed;
        // a shape that is gone is not picked
        this.picked = this.picked.filter(l => seen.has(l));
        const ul = $("#analysisShapes ul").empty();
        listed.forEach(({ label, from }) => {
            const box = $("<input/>", { type: "checkbox", "data-shape": label }).prop("checked", this.picked.includes(label));
            const li = $("<li/>").append($("<label/>").append(box, " ", $("<span/>").text(this.show(label)))).appendTo(ul);
            if (from)
                li.append($("<span/>").addClass("from").attr("title", "imported").text(from));
        });
        $("#analysisShapes .status").text(listed.length === 0 ? "no shapes" : this.picked.length + " of " + listed.length + " shapes picked");
        this.readGutter();
    },
    /** where the schema pane's own shapes are written, when there is an editor to ask */
    located() {
        const support = this.app && this.app.editorSupport;
        const pane = support && support.panes.inputSchema;
        const located = pane ? support.locateSchema() : null;
        return located ? { pane, locate: located.locate } : null;
    },
    /** the gutter's dots, read as picks: a dot on any line of a shape picks it */
    readGutter() {
        const at = this.located();
        if (!at)
            return;
        const dotted = [];
        at.pane.listBreakpoints().forEach((pos) => {
            // a dot sits at the start of its line, which for a shape's first line
            // is before the label: look along the line for what it is in
            const line = at.pane.view.state.doc.lineAt(pos);
            for (let p = line.from; p <= line.to; p++) {
                const shape = at.locate.shapeAt(p);
                if (shape) {
                    if (!dotted.includes(shape.label))
                        dotted.push(shape.label);
                    break;
                }
            }
        });
        // the shapes with a place in the pane follow the gutter; the rest
        // (imported ones) keep what the list said
        const inPane = this.listed.filter(s => s.from === null).map(s => s.label);
        const next = this.picked.filter(l => !inPane.includes(l) || dotted.includes(l))
            .concat(dotted.filter(l => !this.picked.includes(l)));
        if (next.join("\n") !== this.picked.join("\n"))
            this.pick(next, { fromGutter: true });
    },
    /** pick exactly these shapes, and say so in the list and the gutter */
    pick(labels, { fromGutter = false } = {}) {
        // in the schema's order, whatever order they were picked in: what is
        // made of them reads the way the schema does
        this.picked = this.listed.map(s => s.label).filter(l => labels.includes(l));
        $("#analysisShapes input[type=checkbox]").each((i, box) => $(box).prop("checked", this.picked.includes($(box).attr("data-shape"))));
        $("#analysisShapes .status").text(this.listed.length === 0 ? "no shapes"
            : this.picked.length + " of " + this.listed.length + " shapes picked");
        if (fromGutter)
            return;
        const at = this.located();
        if (!at)
            return;
        // one dot at the head of each picked shape; none in the others
        const dots = at.pane.listBreakpoints();
        this.listed.filter(s => s.from === null).forEach(({ label }) => {
            const range = at.locate.shape(label);
            if (!range)
                return;
            const doc = at.pane.view.state.doc;
            const inside = dots.filter(pos => {
                const line = doc.lineAt(pos);
                return line.to >= range.from && line.from <= range.to;
            });
            const want = this.picked.includes(label);
            if (want && inside.length === 0)
                at.pane.toggleBreakpoint(range.from);
            else if (!want)
                inside.forEach(pos => at.pane.toggleBreakpointAt(pos));
        });
    },
    /** the schema with its IMPORTs merged in, written the way the pane writes it.
     * (Not called `schema`: that name is the contract's, for a plugin's turn
     * at what a validation is about to validate against.) */
    async mergedSchema() {
        const app = this.app;
        const { loaded } = await app.loadSchemaWithImports();
        const schema = loaded.schema;
        const meta = app.Caches.inputSchema.meta;
        for (const [key, value] of [["_prefixes", meta.prefixes || {}], ["_base", meta.base]])
            if (schema[key] === undefined)
                Object.defineProperty(schema, key, { value, enumerable: false, writable: true, configurable: true });
        return schema;
    },
    // -- the report ---------------------------------------------------------------
    /** start a report: clear the last one, bring its tab up, say what it is */
    report(title) {
        const app = this.app;
        app.showResultsTab(ANALYSIS_REPORT);
        app.resultsTabStatus(ANALYSIS_REPORT).text(title);
        let into = $("#" + ANALYSIS_REPORT).children(".findings");
        if (into.length === 0)
            into = $("<div/>").addClass("findings").appendTo("#" + ANALYSIS_REPORT);
        this.dim();
        return into.empty();
    },
    /** a shape's name, which lights the shape up in the schema and picks it when pressed */
    shapeName(label) {
        const support = this.app.editorSupport;
        return $("<span/>").addClass("shape").attr({ "data-shape": label, title: "pick this shape" }).text(this.show(label))
            .on("mouseenter", () => support && support.highlightShape(label))
            .on("mouseleave", () => support && support.clearShapeHighlight())
            .on("click", () => this.pick(this.picked.includes(label) ? this.picked : this.picked.concat(label)));
    },
    finding(into, cls) {
        return $("<div/>").addClass("finding " + cls).appendTo(into);
    },
    // -- from a finding back to the text ----------------------------------------------
    /**
     * Where something the analysis points at is written: the document
     * ("" for the schema pane's own, an import's URL), its text there, and
     * the range of it.  Null when the schema carried no locations, or the
     * document isn't one the page has.
     */
    placeOf(where) {
        const imports = this.app.schemaImports;
        const url = imports ? imports.documentOf(where.shape) : "";
        const text = url === null || !where.location ? null
            : imports ? imports.textOf(url) : this.app.Caches.inputSchema.selection.val();
        if (text === null || text === undefined)
            return null;
        const starts = [0];
        for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1))
            starts.push(i + 1);
        const at = (line, column) => line - 1 < starts.length ? starts[line - 1] + column : text.length;
        const from = at(where.location.first_line, where.location.first_column);
        const to = at(where.location.last_line, where.location.last_column);
        return { url, from, to, text: text.slice(from, to), line: where.location.first_line,
            pane: imports ? imports.paneOf(url) : null };
    },
    /** light these places up, each in the pane it is written in; with `go`,
     * bring the first one's document forward and into view */
    lightUp(wheres, { go = false } = {}) {
        const byPane = new Map();
        let first = null;
        for (const where of wheres) {
            const place = this.placeOf(where);
            if (!place)
                continue;
            first = first || place;
            if (!place.pane)
                continue;
            if (!byPane.has(place.pane))
                byPane.set(place.pane, []);
            byPane.get(place.pane).push({ from: place.from, to: place.to });
        }
        this.dim();
        if (go && first && this.app.schemaImports)
            this.app.schemaImports.show(first.url);
        for (const [pane, ranges] of byPane) {
            pane.highlight(ranges, "shexjs-highlight-fail", { scroll: go && first !== null && pane === first.pane });
            this.lit.push(pane);
        }
    },
    dim() {
        this.lit.splice(0).forEach(pane => pane.clearHighlights());
    },
    /** a place, quoted: its text on one line, and where it is */
    quoted(where) {
        const place = this.placeOf(where);
        if (!place)
            return null;
        const text = place.text.replace(/\s+/g, " ");
        const from = this.app.schemaImports && place.url ? this.app.schemaImports.labelFor(place.url) + " " : "";
        return $("<code/>").addClass("excerpt")
            .attr({ title: `${from}line ${place.line}: show it in the schema`, "data-line": place.line, "data-document": place.url })
            .text(text.length > 90 ? text.slice(0, 87) + "…" : text)
            .on("click", () => this.lightUp([where], { go: true }));
    },
    /** the shapes a verb is about, or a line in the report saying to pick some */
    need(into, atLeast, verb) {
        if (this.picked.length >= atLeast)
            return true;
        this.finding(into, "unsure").text(`pick ${atLeast === 1 ? "one or more shapes" : "two or more shapes"} to ${verb}: `
            + "tick them in the list, or put a dot in the gutter beside one");
        return false;
    },
    methods: {
        /** 1. the shape expressions nothing can satisfy */
        async findUnsatisfiable() {
            const ext = ShExPlugins.byId(ANALYSIS_ID);
            const into = ext.report("unsatisfiable shape expressions");
            const schema = await ext.mergedSchema();
            const found = ShExWebApp.SchemaAnalysis.unsatisfiable(schema, { show: iri => ext.show(iri) });
            if (found.length === 0)
                ext.finding(into, "good").text("nothing found: no shape expression in this schema was shown to be unsatisfiable"
                    + " (which is not a proof that each can be satisfied -- synthesize data for one to see)");
            found.forEach(f => {
                // nothing can conform to the declaration, or it gets by without a part of it
                const line = ext.finding(into, f.effect === "declaration" ? "bad" : "unsure")
                    .attr({ "data-shape": f.shape, "data-effect": f.effect, "data-kind": f.kind })
                    .append(ext.shapeName(f.shape));
                if (f.predicate !== undefined)
                    line.append(" at ", $("<span/>").addClass("path").text((f.inverse ? "^" : "") + ext.show(f.predicate)));
                line.append(" ", $("<span/>").addClass("effect").attr("title", EFFECTS[f.effect][1]).text(EFFECTS[f.effect][0]));
                const quoted = ext.quoted(f.at);
                if (quoted)
                    line.append(" ", quoted);
                line.append(": ", $("<span/>").addClass("reason").text(f.reason));
                // what is at odds, where that is not what was just quoted: behind
                // a reference it is in another declaration, maybe another document
                const elsewhere = (c => c ? c.culprits : [])(f.culprits.some(c => c.shape !== f.shape) ? f : bottomOf(f))
                    .filter(c => c.shape !== f.shape);
                if (elsewhere.length) {
                    const cause = $("<span/>").addClass("cause").text("from ").appendTo(line);
                    elsewhere.forEach((c, i) => cause.append(i ? " and " : "", ext.quoted(c) || "", " in ", ext.shapeName(c.shape)));
                }
                // pointing at the finding lights up what is at odds -- or, with
                // nothing narrower, the expression itself
                const all = f.culprits.concat(elsewhere.filter(c => !f.culprits.includes(c)));
                const about = all.length ? all : [f.at];
                line.on("mouseenter", () => ext.lightUp(about)).on("mouseleave", () => ext.dim());
            });
            return found;
        },
        /** 2. pairs of shapes one node can satisfy together */
        async findAmbiguous() {
            const ext = ShExPlugins.byId(ANALYSIS_ID);
            const among = ext.picked.length >= 2 ? ext.picked : ext.listed.map(s => s.label);
            const into = ext.report("mutually ambiguous shapes, among "
                + (ext.picked.length >= 2 ? "the " + among.length + " picked" : "all " + among.length));
            const schema = await ext.mergedSchema();
            const pairs = ShExWebApp.SchemaAnalysis.ambiguous(schema, among, { show: iri => ext.show(iri) });
            const of = status => pairs.filter(p => p.status === status);
            if (pairs.length === 0)
                ext.finding(into, "unsure").text("there are fewer than two shapes to compare");
            of("ambiguous").forEach(p => {
                const line = ext.finding(into, "bad").append(ext.shapeName(p.a), " and ", ext.shapeName(p.b), ": one node conforms to both");
                $("<button/>", { type: "button", title: "show this data in the synthesized data tab" }).text("show data")
                    .on("click", () => ext.keep(p.witness)).appendTo(line);
                line.append($("<pre/>").text(p.witness.turtle));
            });
            of("unknown").forEach(p => ext.finding(into, "unsure").append(ext.shapeName(p.a), " and ", ext.shapeName(p.b), ": not shown either way: ", $("<span/>").addClass("reason").text(p.reason)));
            of("distinct").forEach(p => ext.finding(into, "good").append(ext.shapeName(p.a), " and ", ext.shapeName(p.b), " are distinct: ", $("<span/>").addClass("reason").text(p.reason)));
            return pairs;
        },
        /** 3. data in which each picked shape has a conforming node */
        async synthesizeData() {
            const ext = ShExPlugins.byId(ANALYSIS_ID);
            const into = ext.report("synthesized data");
            if (!ext.need(into, 1, "synthesize data for"))
                return null;
            const schema = await ext.mergedSchema();
            // minted nodes live beside the first shape picked
            const base = ext.picked[0].replace(/[^/#]*$/, "");
            const made = ShExWebApp.SchemaAnalysis.synthesizeAndVerify(schema, ext.picked, { show: iri => ext.show(iri), base: /^[a-z][a-z0-9+.-]*:/i.test(base) ? base : undefined });
            await ext.keep(made, { bringUp: false });
            made.verdicts.forEach(v => ext.finding(into, v.conformant ? "good" : "bad").append($("<span/>").addClass("path").text(typeof v.node !== "string" ? JSON.stringify(v.node.value)
                : v.node.startsWith("_:") ? v.node : "<" + v.node + ">"), " as ", ext.shapeName(v.shape), v.conformant ? ": conforms" : ": the validator does not accept this data", v.conformant ? "" : $("<pre/>").text(JSON.stringify(v.result.appinfo || v.result, null, 2))));
            made.problems.forEach(problem => ext.finding(into, "unsure").text(problem));
            if (made.triples.length || made.shapeMap.length) {
                const line = ext.finding(into, made.conformant ? "good" : "unsure").text(made.triples.length + (made.triples.length === 1 ? " triple" : " triples") + ", in the synthesized data tab");
                $("<button/>", { type: "button", id: "analysisUseData",
                    title: "put this data in the data pane and these nodes in the query map" })
                    .text("use as data").on("click", () => ext.app.track(ext.useAsData())).appendTo(line);
                line.append($("<pre/>").text(made.turtle));
            }
            return made;
        },
        /** 4. the schema, cut down to the picked shapes and what they depend on */
        async leanSchema() {
            const ext = ShExPlugins.byId(ANALYSIS_ID);
            const into = ext.report("lean schema");
            if (!ext.need(into, 1, "lean the schema to"))
                return null;
            const schema = await ext.mergedSchema();
            const leaned = ShExWebApp.SchemaAnalysis.lean(schema, ext.picked);
            const meta = this.Caches.inputSchema.meta;
            const text = await new Promise((resolve, reject) => new ShExWebApp.Writer({ simplifyParentheses: false, base: meta.base, prefixes: meta.prefixes })
                .writeSchema(leaned.schema, (error, written) => error ? reject(error) : resolve(written)));
            ext.leaned = Object.assign({ text }, leaned);
            await this.Caches.analysisLean.set(text, meta.base);
            const line = ext.finding(into, "good").append(leaned.kept.length + " of " + (schema.shapes || []).length + " shapes kept: ");
            leaned.kept.forEach((label, i) => line.append(i ? ", " : "", ext.shapeName(label), leaned.added.includes(label) ? " (needed)" : ""));
            $("<button/>", { type: "button", id: "analysisUseSchema", title: "put the lean schema in the schema pane" })
                .text("use as schema").on("click", () => ext.app.track(ext.useAsSchema())).appendTo(line);
            if (leaned.undefined.length)
                ext.finding(into, "unsure").append("referenced and defined nowhere: ", leaned.undefined.map(l => ext.show(l)).join(", "));
            this.showResultsTab("analysisLeanResults");
            return ext.leaned;
        },
        /** 5. the shortest property paths joining the picked shapes */
        async connectShapes() {
            const ext = ShExPlugins.byId(ANALYSIS_ID);
            const into = ext.report("connections");
            if (!ext.need(into, 2, "connect"))
                return null;
            const schema = await ext.mergedSchema();
            const found = ShExWebApp.SchemaAnalysis.connect(schema, ext.picked, { show: iri => ext.show(iri) });
            found.connections.forEach(c => ext.finding(into, "good").append(ext.shapeName(c.from), " to ", ext.shapeName(c.to), ": ", $("<span/>").addClass("path").text(c.text), c.length === 1 ? " (1 arc)" : ` (${c.length} arcs)`));
            if (found.groups.length > 1)
                ext.finding(into, "unsure").append("nothing connects ", found.groups.map(g => g.map(l => ext.show(l)).join(", ")).join("  |  "));
            if (found.additional.length) {
                const line = ext.finding(into, "unsure").append("by way of ");
                found.additional.forEach((label, i) => line.append(i ? ", " : "", ext.shapeName(label)));
                $("<button/>", { type: "button", id: "analysisPickAdditional",
                    title: "pick the shapes these paths pass through as well" })
                    .text("pick these too")
                    .on("click", () => ext.pick(ext.picked.concat(found.additional))).appendTo(line);
            }
            return found;
        },
    },
    /** show synthesized data in its tab, and remember it for "use as data" */
    async keep(made, { bringUp = true } = {}) {
        this.synthesized = made;
        await this.app.Caches.analysisData.set(made.turtle, this.app.Caches.inputData.meta.base);
        if (bringUp)
            this.app.showResultsTab("analysisDataResults");
    },
    /** the synthesized data becomes the data, and its nodes the query map */
    async useAsData() {
        const app = this.app;
        const made = this.synthesized;
        if (!made)
            return;
        await app.Caches.inputData.set(made.turtle, app.Caches.inputData.meta.base);
        $("#queryMap").val(made.queryMap);
        await app.Caches.shapeMap.copyQueryMapToEditMap();
        app.showScreen("");
    },
    /** the lean schema becomes the schema */
    async useAsSchema() {
        const app = this.app;
        if (!this.leaned)
            return;
        await app.Caches.inputSchema.set(this.leaned.text, app.Caches.inputSchema.meta.base);
        this.picked = this.picked.filter(l => this.leaned.kept.includes(l));
        await this.list();
    },
};
ShExPlugins.register(ShExAnalysis);
