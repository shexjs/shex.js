/**
 * A schema's IMPORTs, on the page.
 *
 * A schema that says `IMPORT <other.shex>` is only half of what gets
 * validated against, and the other half used to be nowhere on screen: the
 * loader fetched it when a validation started and merged it in without a
 * word.  Here each imported document -- and whatever those import in turn
 * -- gets a tab beside the schema's own, read-only, so a reader can see
 * what a reference to a shape that isn't in the pane is a reference *to*.
 *
 * The tabs live inside `#schemaDocument`, so a screen that borrows the
 * schema document (ShExReduce's, the analysis plugin's) borrows them with
 * it.  A schema with no IMPORT has no tabs, and looks as it always did.
 *
 * A document that is beside the schema without being imported by it has a
 * tab here too (`setTab`): the linted and the repaired schema
 * (ShExSchemaRevision).
 *
 * This is doc/ShExSchemaImports.js's source (tsconfig.app.json compiles
 * src/app/ into doc/); edit here and run `npm run build`.
 */
class SchemaImports {
    static { this.MAX_DOCUMENTS = 64; }
    constructor(app) {
        this.app = app;
        this.docs = [];
        this.tabs = [];
        this.showing = "";
        this.builtFor = "";
        this.generation = 0;
        this.waiting = [];
        this.panes = {};
        // a pane raises keyup for every change, the app's own writes included,
        // and change once the typing stops
        app.Caches.inputSchema.selection.on("change.schemaImports keyup.schemaImports", () => this.schedule());
    }
    /** look again, once whatever is being typed has been */
    schedule() {
        if (this.timer)
            clearTimeout(this.timer);
        // tracked from now, not from when the timer fires: a test that set the
        // schema and awaits the app wants the tabs that set produced.  A look
        // put off by another keystroke is finished by the look that replaces it.
        this.app.track(new Promise(resolve => { this.waiting.push(resolve); }));
        this.timer = setTimeout(() => {
            this.timer = null;
            const done = () => this.waiting.splice(0).forEach(resolve => resolve());
            this.refresh().then(done, done);
        }, 150);
    }
    /** the IMPORTs a schema's text names, absolute; null when the text can't be read */
    importsOf(text, base) {
        if (!text || !text.trim())
            return [];
        try {
            if (/^\s*\{/.test(text)) {
                const imports = JSON.parse(text).imports || [];
                return imports.map((i) => new URL(i, base).href);
            }
            // cheap, for the common case: nothing here imports anything
            if (!/\bIMPORT\b/i.test(text))
                return [];
            const parsed = ShExWebApp.EditorServices.parseShExC(text, { base });
            return parsed.schema ? (parsed.schema.imports || []) : null;
        }
        catch (e) {
            return null;
        }
    }
    /**
     * Fetch what the schema pane's schema imports, and what those import, and
     * show them.  A schema that doesn't parse leaves the tabs as they were:
     * half a keystroke is not a reason to take a document away.
     */
    async refresh() {
        const cache = this.app.Caches.inputSchema;
        // where the document is, not the BASE it declares: an IMPORT written
        // above the BASE resolves against the first, and the parser says which
        const base = cache.docBase || (cache.meta && cache.meta.base) || DefaultBase;
        const direct = this.importsOf(cache.selection.val(), base);
        if (direct === null)
            return;
        const generation = ++this.generation;
        const docs = [];
        const seen = new Set([base]);
        const todo = direct.map(url => ({ url, importedBy: base }));
        while (todo.length && docs.length < SchemaImports.MAX_DOCUMENTS) {
            const { url, importedBy } = todo.shift();
            if (seen.has(url))
                continue;
            seen.add(url);
            // a document fetched before is not fetched again while its tab is up
            const had = this.docs.find(d => d.url === url && d.text !== null);
            const doc = had
                ? { ...had, importedBy }
                : { url, importedBy, text: null, schema: null, error: null };
            if (!had) {
                try {
                    const response = await fetch(url, { headers: { accept: "text/shex,*/*;q=0.9" } });
                    if (!response.ok)
                        throw Error(response.status + " " + response.statusText);
                    doc.text = await response.text();
                }
                catch (e) {
                    doc.error = "unable to fetch <" + url + ">: " + (e && e.message || e);
                }
                if (generation !== this.generation)
                    return; // the schema moved on while this was fetching
                if (doc.text !== null) {
                    try {
                        doc.schema = /^\s*\{/.test(doc.text)
                            ? JSON.parse(doc.text)
                            : ShExWebApp.EditorServices.parseShExC(doc.text, { base: url }).schema;
                        if (!doc.schema)
                            doc.error = "<" + url + "> did not parse as a schema";
                    }
                    catch (e) {
                        doc.error = "<" + url + ">: " + (e && e.message || e);
                    }
                }
            }
            docs.push(doc);
            for (const next of (doc.schema && doc.schema.imports) || [])
                todo.push({ url: new URL(next, url).href, importedBy: url });
        }
        this.docs = docs;
        this.render();
    }
    /** a tab's label: the document's file name */
    labelFor(url) {
        const path = url.replace(/[?#].*$/, "").replace(/\/+$/, "");
        return decodeURIComponent(path.substring(path.lastIndexOf("/") + 1)) || url;
    }
    /** give a document that is no import a tab beside the schema, or replace the one it has */
    setTab(tab) {
        const at = this.tabs.findIndex(t => t.key === tab.key);
        if (at === -1)
            this.tabs.push(tab);
        else
            this.tabs[at] = tab;
        this.tabs.sort((a, b) => (a.order || 0) - (b.order || 0));
        this.builtFor = "";
        this.render();
    }
    /** ...and take it away again */
    dropTab(key) {
        const at = this.tabs.findIndex(t => t.key === key);
        if (at === -1)
            return;
        const [tab] = this.tabs.splice(at, 1);
        tab.panel.detach();
        this.builtFor = "";
        this.render();
    }
    /** the tabs and the documents under them, rebuilt when the set of documents changed */
    render() {
        const signature = this.docs.map(d => d.url + (d.error ? "!" : "")).join("\n")
            + "\n" + this.tabs.map(t => t.key).join("\n")
            + "\n" + (this.app.editorSupport ? "editors" : "textareas");
        if (signature === this.builtFor)
            return;
        this.builtFor = signature;
        const doc = $("#schemaDocument");
        doc.children(".importedSchema").remove();
        // (detached, not removed: these are their owners' to keep, with whatever is wired to them)
        doc.children(".schemaTabDocument").detach();
        doc.children("#schemaTabs").remove();
        this.panes = {};
        if (this.docs.length === 0 && this.tabs.length === 0) {
            this.showing = "";
            doc.removeClass("showingImport");
            return;
        }
        const tabs = $("<div/>", { id: "schemaTabs", role: "tablist", "aria-label": "schema documents" }).prependTo(doc);
        const tab = (url, label, title) => $("<button/>", { type: "button", role: "tab", "data-url": url, title })
            .text(label).on("click", () => this.show(url)).appendTo(tabs);
        tab("", "schema", "the schema itself");
        for (const other of this.tabs) {
            tab(other.key, other.label, other.title);
            if (other.close) {
                const close = other.close;
                // (no button: what `#schemaTabs button` counts is documents)
                $("<span/>", { role: "button", tabindex: 0, "data-closes": other.key, title: close.title, "aria-label": close.title })
                    .addClass("closeTab").text("\u00D7")
                    .on("click", () => close.run())
                    .on("keydown", (evt) => { if (evt.key === "Enter" || evt.key === " ")
                    close.run(); })
                    .appendTo(tabs);
            }
            other.panel.addClass("schemaTabDocument").attr("data-url", other.key).appendTo(doc);
        }
        for (const imported of this.docs) {
            tab(imported.url, this.labelFor(imported.url), "IMPORT <" + imported.url + ">" + (imported.importedBy === this.docs[0].importedBy ? "" : "\nimported by <" + imported.importedBy + ">"))
                .toggleClass("failed", imported.error !== null);
            const panel = $("<div/>").addClass("importedSchema").attr("data-url", imported.url).appendTo(doc);
            const text = imported.text !== null ? imported.text : "# " + imported.error;
            if (this.app.editorSupport && imported.text !== null && "EditorPanes" in ShExWebApp) {
                const pane = ShExWebApp.EditorPanes.makeResultPane(text, "shexc", { colorsFrom: doc[0] });
                this.panes[imported.url] = pane;
                panel.append(pane.dom);
            }
            else {
                panel.append($("<textarea/>", { readonly: "readonly", spellcheck: "false" })
                    .addClass("schema imported").val(text));
            }
        }
        if (!this.docs.some(d => d.url === this.showing) && !this.tabs.some(t => t.key === this.showing))
            this.showing = "";
        this.show(this.showing);
    }
    /** bring one document up: the schema's own, or an import's */
    show(url) {
        this.showing = url;
        const doc = $("#schemaDocument");
        doc.toggleClass("showingImport", url !== "");
        doc.children("#schemaTabs").children().each((i, b) => $(b).attr("aria-selected", String($(b).attr("data-url") === url)));
        doc.children(".importedSchema, .schemaTabDocument").each((i, p) => $(p).toggleClass("showing", $(p).attr("data-url") === url));
        // a pane measures nothing while it is hidden
        const pane = this.paneOf(url);
        if (pane && pane.requestMeasure)
            pane.requestMeasure();
    }
    /** the editors came or went: the documents are rebuilt as what is now wanted */
    editorsChanged() {
        this.builtFor = "";
        this.render();
    }
    /** the pane a document is in -- "" for the schema's own -- or null where
     * there is none to point into (the editors are off, or it never loaded) */
    paneOf(url) {
        const other = this.tabs.find(t => t.key === url);
        const pane = url === "" ? (this.app.editorSupport && this.app.editorSupport.panes.inputSchema)
            : other ? other.pane : this.panes[url];
        return pane || null;
    }
    /** the text a document was read as: what a line and column in it count from */
    textOf(url) {
        if (url === "")
            return this.app.Caches.inputSchema.selection.val();
        const doc = this.docs.find(d => d.url === url);
        return doc && typeof doc.text === "string" ? doc.text : null;
    }
    /** which document declares a shape: "" for the schema's own, an import's URL, or null */
    documentOf(label) {
        const own = this.app.Caches.inputSchema.parsed;
        if (own && typeof own === "object" && (own.shapes || []).some((d) => d.id === label))
            return "";
        const imported = this.docs.find(d => d.schema && (d.schema.shapes || []).some((s) => s.id === label));
        return imported ? imported.url : null;
    }
}
