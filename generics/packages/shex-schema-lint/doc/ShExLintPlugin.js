/**
 * The schema-lint plugin: what is wrong, or probably not meant, in the
 * schema, and the edit that would fix it (doc/plugins.md is the contract;
 * ../schema-lint.ts is what answers).
 *
 * Like the analysis plugin this one validates nothing and installs no
 * semantic-action extension.  Its screen is the schema and five verbs:
 * lint, fix (the fixes that change no data's conformance), fix all (those
 * that do, too), format, and use as schema.  What lint finds is listed in
 * a results tab, each finding with the text it is about -- press it to see
 * where -- and a button for each fix it has.
 *
 * A fix is not written over the schema.  It is written to the linted
 * schema: a copy, in a tab beside the schema's own
 * (app.schemaRevisions.of("linted")).  The report lists under the
 * findings every change made there, each with the mouse lighting it up
 * and a button that takes it back.  "use as schema" makes the copy the
 * schema.
 *
 * What is linted, and what a fix starts from, is whichever schema is up
 * when the verb is asked: the schema itself, the linted schema (which a
 * fix then goes on with), or the repairer's copy ("repaired", when that
 * plugin is loaded), of which a fix makes a linted schema.
 *
 * Rule packs: the core rules, and whatever has been left in
 * ShExWebApp.SchemaPacks by a bundle loaded beside this one (the Wikibase
 * plugin's, for entity schemas).
 */
const LINT_ID = "http://shex.io/extensions/SchemaLint/";
const LINT_REPORT = "lintReport";
const ShExLint = {
    id: LINT_ID,
    label: "Lint",
    // the linter: packages/shex-schema-lint, over the core bundle
    scripts: ["./webpacks/shexlint-webapp.js"],
    css: [
        "/* (the app puts every pane's status line away; this one says what the report came to) */",
        "#lintReport > .status { display: block; font-size: 105%; font-weight: normal; margin: .25em 0 .5em; }",
        "#lintReport .finding { margin: .25em 0; padding: .25em .5em; border-left: 3px solid #bbb; }",
        "#lintReport .finding.error { border-color: #c22; }",
        "#lintReport .finding.warning { border-color: #c90; }",
        "#lintReport .finding.good, #lintReport .finding.applied { border-color: #2a2; }",
        "#lintReport .finding .kind { font-size: 80%; padding: 0 .4em; border-radius: .6em; background: #eee; white-space: nowrap; }",
        "#lintReport .changes > .heading { color: #777; font-size: 85%; margin-top: .75em; }",
        "#lintReport .finding .rule { font-size: 80%; padding: 0 .4em; border-radius: .6em; background: #eee; white-space: nowrap; }",
        "#lintReport .finding.error .rule { background: #f6d5d5; }",
        "#lintReport .finding .line { color: #777; font-size: 85%; margin-right: .5em; }",
        "#lintReport .finding .excerpt { cursor: pointer; background: #f6f6f6; padding: 0 .25em; }",
        "#lintReport .finding button.fix { margin-left: .5em; font-size: 85%; }",
        "#lintReport .finding button.meaning { border-style: dashed; }",
        "#lintReport .packs { color: #777; font-size: 85%; }",
    ].join("\n"),
    panes: [
        // the schema being linted: the app's own pane, here too
        { name: "inputSchema", borrow: "#schemaDocument" },
    ],
    toolbar: [
        { kind: "button", id: "lintSchema", label: "lint",
            title: "say what is wrong or probably not meant in the schema",
            run: app => app.lintSchema() },
        { kind: "button", id: "lintFix", label: "fix",
            title: "apply, in the linted schema, the fixes that change no data's conformance: a missing `;`, an unused PREFIX",
            run: app => app.lintFix() },
        { kind: "button", id: "lintFixAll", label: "fix all",
            title: "apply every fix in the linted schema, those that change which data conforms included: read the result",
            run: app => app.lintFixAll() },
        { kind: "button", id: "lintFormat", label: "format",
            title: "lay the schema out, in the linted schema: whitespace only, comments kept",
            run: app => app.lintFormat() },
        { kind: "button", id: "lintUse", label: "use as schema",
            title: "put the schema that is up -- the linted one, or the repaired -- in the schema pane",
            run: app => app.schemaRevisions.useAsSchema() },
    ],
    /** the app, from `init` to `unload` */
    app: null,
    /** the last lint: the text it was of, which schema that was ("" the schema's own, else a copy's name), and what it found */
    last: null,
    /** the pane with something lit in it */
    lit: null,
    init(app) {
        this.app = app;
        app.resultsTabFor(LINT_REPORT, "lint");
        this.copy().on(LINT_ID, event => this.revised(event));
    },
    /** the × on the screen tab */
    unload(app) {
        app.removeResultsTab(LINT_REPORT);
        this.copy().off(LINT_ID);
        this.dim();
        this.app = null;
        this.last = null;
    },
    /** the packs left for this plugin and the repairer by bundles loaded beside this one */
    packs() {
        return (ShExWebApp.SchemaPacks || []);
    },
    /** the linter: the core rules and the packs' */
    linter() {
        return ShExWebApp.SchemaLint.linter(...this.packs().map(p => p.lintRules).filter(Boolean));
    },
    /** the linted schema: the app's copy of the schema that this plugin writes */
    copy() {
        return this.app.schemaRevisions.of("linted", "the schema with the linter's fixes: nothing is written over the schema until \"use as schema\"");
    },
    /**
     * What there is to lint: the schema that is up -- the schema pane's, or
     * a copy -- where it is from, and the schemas it imports.
     */
    async inputs() {
        const app = this.app;
        const cache = app.Caches.inputSchema;
        const shown = app.schemaRevisions.showing();
        const text = shown.text;
        const url = cache.docBase !== undefined ? cache.docBase : cache.meta.base;
        // the imports as the tabs beside the schema show them; read them if the pane was just edited
        try {
            await app.loadSchemaWithImports();
        }
        catch (e) {
            // a schema that doesn't load can still be linted: that is what a linter is for
        }
        const imported = ((app.schemaImports && app.schemaImports.docs) || [])
            .filter((d) => d.schema)
            .map((d) => ({ url: d.url, schema: d.schema, text: d.text === null ? undefined : d.text }));
        return { text, url, imported, shown };
    },
    newTrail(of) {
        return new ShExWebApp.SchemaLint.Trail(of);
    },
    // -- the report ---------------------------------------------------------------
    /** start a report: clear the last one, bring its tab up (unless `quiet`), say what it is */
    report(title, quiet = false) {
        const app = this.app;
        if (!quiet)
            app.showResultsTab(LINT_REPORT);
        app.resultsTabStatus(LINT_REPORT).text(title);
        let into = $("#" + LINT_REPORT).children(".findings");
        if (into.length === 0)
            into = $("<div/>").addClass("findings").appendTo("#" + LINT_REPORT);
        this.dim();
        return into.empty();
    },
    line(into, cls) {
        return $("<div/>").addClass("finding " + cls).appendTo(into);
    },
    /** light a range of what was linted up, where it is -- the schema or the repaired schema -- and bring it into view */
    lightUp(range) {
        const app = this.app;
        this.dim();
        // only where the text is still what was linted
        if (!this.last || app.schemaRevisions.textOf(this.last.source) !== this.last.text)
            return;
        app.schemaImports.show(this.last.source);
        const pane = app.schemaImports.paneOf(this.last.source);
        if (!pane)
            return; // ?editors=textarea: the line number in the report is what there is
        pane.highlight([{ from: range[0], to: range[1] }], "shexjs-highlight-fail", { scroll: true });
        this.lit = pane;
    },
    dim() {
        if (this.lit)
            this.lit.clearHighlights();
        this.lit = null;
    },
    /** list what a lint found, each finding with its fixes, and under them the changes made so far */
    show(text, findings, title, quiet = false) {
        const into = this.report(title, quiet);
        const packs = ["core"].concat(this.packs().filter(p => p.lintRules).map(p => p.name));
        $("<div/>").addClass("packs").text("rules: " + packs.join(", ")).appendTo(into);
        if (findings.length === 0)
            this.line(into, "good").text("nothing found");
        findings.forEach((f, i) => {
            const line = this.line(into, f.severity).attr({ "data-rule": f.rule, "data-severity": f.severity });
            if (f.location)
                line.append($("<span/>").addClass("line").text("line " + f.location.first_line));
            line.append($("<span/>").addClass("rule").text(f.rule), " ", $("<span/>").addClass("message").text(f.message));
            if (f.range) {
                const quoted = text.slice(f.range[0], f.range[1]).replace(/\s+/g, " ");
                line.attr("data-line", f.location ? f.location.first_line : "").append(" ", $("<code/>").addClass("excerpt").attr("title", "show it in the schema")
                    .text(quoted.length > 70 ? quoted.slice(0, 67) + "…" : quoted)
                    .on("click", () => this.lightUp(f.range)));
            }
            (f.fixes || []).forEach((fix, n) => line.append($("<button/>", { type: "button" }).addClass(fix.changesMeaning ? "fix meaning" : "fix")
                .attr({ "data-finding": i, "data-fix": n,
                title: fix.changesMeaning ? "this changes which data conforms" : "this changes no data's conformance" })
                .text(fix.title)
                .on("click", () => this.app.track(this.applyFix(f, fix)))));
        });
        // every change in the linted schema: the mouse lights it there, its button takes it back
        const revision = this.copy();
        if (revision.exists()) {
            const changes = $("<div/>").addClass("changes").appendTo(into);
            $("<div/>").addClass("heading").text("in the linted schema:").appendTo(changes);
            for (const c of revision.changes) {
                const line = this.line(changes, "applied").attr("data-kind", c.kind);
                line.append($("<span/>").addClass("kind").text(c.kind), " ", $("<span/>").addClass("title").text(c.title));
                if (c.quote)
                    line.append(" ", $("<code/>").addClass("was-about").text(c.quote));
                revision.wire(line, c.by);
            }
        }
    },
    /** what a finding is about, quoted for a list */
    quote(text, range) {
        if (!range)
            return undefined;
        const quoted = text.slice(range[0], range[1]).replace(/\s+/g, " ");
        return quoted === "" ? undefined : quoted.length > 70 ? quoted.slice(0, 67) + "…" : quoted;
    },
    /** something happened to the linted schema that was not this plugin's doing -- a fix was taken back, it was thrown away: what is listed is of another text */
    revised(event) {
        if (!this.last || event.origin === "lint")
            return;
        return this.lint(undefined, true);
    },
    /** lint the schema that is up and show what was found */
    async lint(title, quiet = false) {
        const { text, url, imported, shown } = await this.inputs();
        const result = this.linter().lint(text, { url, imported });
        this.last = { text, findings: result.findings, source: shown.key };
        const n = result.findings.length;
        this.show(text, result.findings, title || this.found(n, shown.key), quiet);
        return result;
    },
    found(n, source) {
        return (n === 0 ? "nothing found" : n + (n === 1 ? " finding" : " findings")) + (source ? " in the " + source + " schema" : "");
    },
    /**
     * One finding's fix, then lint again: the next finding may be behind it.
     * The fix is of the schema that was linted, and the linted schema is
     * that schema with the fix (or goes on, if that was what was linted).
     */
    async applyFix(finding, fix) {
        const last = this.last;
        if (!last || this.app.schemaRevisions.textOf(last.source) !== last.text)
            return this.lint("the schema has changed since it was linted: linted again, nothing applied");
        const shown = { key: last.source, text: last.text };
        const revision = this.copy();
        const trail = revision.trailFor(shown, this.newTrail);
        trail.step([{ by: finding, edits: fix.edits }]);
        await revision.commit(shown, trail, [
            { by: finding, source: "lint", kind: "linted", title: fix.title, quote: this.quote(last.text, finding.range) }
        ], "lint");
        return this.lint();
    },
    /** every fix (or only those that change no data's conformance), round and round until none is left */
    async fixAll(meaning) {
        const { url, imported, shown } = await this.inputs();
        const revision = this.copy();
        const trail = revision.trailFor(shown, this.newTrail);
        const fixed = ShExWebApp.SchemaLint.fixWith(this.linter(), trail.text, { url, imported, meaning, trail });
        await revision.commit(shown, trail, fixed.applied.map((f) => ({ by: f, source: "lint", kind: "linted", title: f.fixes[0].title })), "lint");
        const n = fixed.applied.length;
        const result = await this.lint();
        this.app.resultsTabStatus(LINT_REPORT).text((n === 0 ? "nothing to fix" : n + (n === 1 ? " fix applied" : " fixes applied"))
            + (meaning && n ? " (some change which data conforms: read the linted schema)" : "")
            + "; " + (result.findings.length === 0 ? "nothing left" : result.findings.length + " left"));
    },
    methods: {
        lintSchema() {
            return ShExPlugins.byId(LINT_ID).lint();
        },
        lintFix() {
            return ShExPlugins.byId(LINT_ID).fixAll(false);
        },
        lintFixAll() {
            return ShExPlugins.byId(LINT_ID).fixAll(true);
        },
        /** lay out the schema that is up: the linted schema is that, laid out */
        async lintFormat() {
            const ext = ShExPlugins.byId(LINT_ID);
            const revision = ext.copy();
            const shown = this.schemaRevisions.showing();
            const text = shown.text;
            let out;
            try {
                out = ShExWebApp.SchemaLint.format(text);
            }
            catch (e) {
                const into = ext.report("not formatted");
                ext.line(into, "error").text(String(e && e.message || e));
                return;
            }
            if (out !== text) {
                // one change, of the whole text: what was done before it is under it until it is taken back
                const by = { rule: "format", message: "whitespace changed; every token and comment is where it was" };
                const trail = revision.trailFor(shown, ext.newTrail);
                trail.step([{ by, edits: [{ start: 0, end: text.length, newText: out }] }]);
                await revision.commit(shown, trail, [{ by, source: "lint", kind: "format", title: "lay the schema out" }], "lint");
            }
            await ext.lint(out === text ? "already laid out" : "laid out");
            if (out !== text)
                ext.line($("#" + LINT_REPORT).children(".findings"), "good").text("whitespace changed; every token and comment is where it was");
            else
                ext.line($("#" + LINT_REPORT).children(".findings"), "good").text("the formatter would change nothing");
        },
    },
};
ShExPlugins.register(ShExLint);
