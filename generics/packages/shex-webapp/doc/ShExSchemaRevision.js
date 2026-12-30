/**
 * The schemas made of the schema: what the plugins that change a schema
 * make of it.
 *
 * A plugin that mends a schema doesn't write over what is in the schema
 * pane.  It writes a copy, which has a tab beside the schema's own: the
 * linter's fixes are in "linted", the repairer's changes in "repaired".
 * Every change made in a copy is one the reader can point at and take
 * back: the mouse on a change's line in a report lights what the change
 * wrote and dims the rest, and the button on the line puts back what stood
 * there.  "use as schema" makes the copy that is up the schema; the × on
 * a copy's tab throws it away.
 *
 * What a plugin starts from is whichever schema is up when it is asked:
 * the schema itself, or one of the copies (`showing`).  So "repair" with
 * the linted schema up repairs the linted schema, "fix" with the repaired
 * one up makes a linted schema of that, and a verb asked of its own copy
 * goes on with it.  A copy started from another is a copy of what that
 * one was then: nothing done to the other afterwards reaches it.
 *
 * Where a change is in a text that later changes wrote into is the trail's
 * to say.  The trail is the plugins' (@shexjs/plugin-lint's Trail, which
 * this page has no copy of until one of them brings it): what is asked of
 * it here is `text`, `step`, `state`, `where`, `over`, `goesWith` and
 * `revert`.
 *
 * The copies are of the schema as it was when they were made.  A schema
 * that has been edited since has none.
 *
 * This is doc/ShExSchemaRevision.js's source (tsconfig.app.json compiles
 * src/app/ into doc/); edit here and run `npm run build`.
 */
/** the copies of the schema, and which schema is up */
class SchemaRevisions {
    constructor(app) {
        this.app = app;
        this.docs = [];
        this.using = false;
        this.stamp = 0;
        // typed in (an editor raises keyup for every change), or given another document
        app.Caches.inputSchema.selection.on("change.schemaRevision keyup.schemaRevision", () => { this.check(); });
        app.Caches.inputSchema.afterSet = () => { this.check(); };
    }
    /**
     * A copy by its name -- "linted", "repaired" -- which is its tab's label
     * and what `showing` and `app.schemaImports` know it by.  Made the first
     * time it is asked for; `title` is its tab's tooltip.
     */
    of(key, title) {
        let doc = this.docs.find(d => d.key === key);
        if (!doc) {
            doc = new SchemaRevision(this.app, this, key, this.docs.length);
            this.docs.push(doc);
        }
        if (title)
            doc.title = title;
        return doc;
    }
    /** the schema pane's text */
    schema() {
        return this.app.Caches.inputSchema.selection.val();
    }
    /** Are the copies still of the schema?  Those whose schema was edited since are closed here. */
    check() {
        if (this.using)
            return;
        const schema = this.schema();
        for (const doc of this.docs)
            if (doc.trail !== null && doc.schemaWas !== schema)
                doc.close("edited");
    }
    /**
     * The schema that is up, which is what a plugin asked to do something
     * starts from: a copy whose tab is forward, else the schema pane's own
     * (which is also what is taken while one of its imports is up).
     */
    showing() {
        this.check();
        const key = this.app.schemaImports.showing;
        const doc = this.docs.find(d => d.key === key && d.exists());
        return doc ? { key, text: doc.trail.text } : { key: "", text: this.schema() };
    }
    /** a schema by its key as it now reads -- "" is the schema pane's -- or null for a copy there is none of */
    textOf(key) {
        this.check();
        if (key === "")
            return this.schema();
        const doc = this.docs.find(d => d.key === key && d.exists());
        return doc ? doc.trail.text : null;
    }
    /** a number for "now", which the copy last written has the highest of */
    tick() {
        return ++this.stamp;
    }
    /**
     * A copy becomes the schema: the one that is up, or -- with the schema
     * itself up -- the one last written.  The others are then of a schema
     * that was edited, and go.  False where there was nothing to use.
     */
    async useAsSchema() {
        this.check();
        const there = this.docs.filter(d => d.exists());
        const key = this.app.schemaImports.showing;
        const doc = there.find(d => d.key === key) || there.sort((a, b) => b.written - a.written)[0];
        if (!doc || doc.trail.text === this.schema())
            return false;
        const text = doc.trail.text;
        const cache = this.app.Caches.inputSchema;
        this.using = true;
        try {
            await cache.set(text, cache.docBase !== undefined ? cache.docBase : cache.meta.base);
        }
        finally {
            this.using = false;
        }
        await doc.close("used");
        await Promise.all(this.docs.map(d => d.close("edited")));
        return true;
    }
    /** the editors came or went: the documents are rebuilt as what is now wanted */
    editorsChanged() {
        this.docs.forEach(d => d.editorsChanged());
    }
}
/** one copy of the schema, the changes made in it, and its tab */
class SchemaRevision {
    constructor(app, all, key, order) {
        this.app = app;
        this.all = all;
        this.key = key;
        this.title = "the schema with the changes made to it: nothing is written over the schema until \"use as schema\"";
        this.order = order;
        this.trail = null;
        this.from = "";
        this.schemaWas = null;
        this.written = 0;
        this.changes = [];
        this.lines = new Map();
        this.listeners = new Map();
        this.panel = null;
        this.pane = null;
        this.tab = null;
        this.focused = null;
    }
    // -- what there is ------------------------------------------------------------
    /** is there such a copy: one with something done to it */
    exists() {
        this.all.check();
        return this.trail !== null && this.changes.length > 0;
    }
    /** the copy's text; null where there is none */
    text() {
        return this.exists() ? this.trail.text : null;
    }
    /**
     * The trail to step, for a plugin about to change `shown` -- what
     * `showing()` answered when it was asked.  With this copy up, that is
     * this copy's own trail, and the plugin goes on with it.  With another
     * schema up it is one `make` builds of that schema's text, which is not
     * this copy's until `commit` says what was done with it.
     */
    trailFor(shown, make) {
        this.all.check();
        return shown.key === this.key && this.trail !== null ? this.trail : make(shown.text);
    }
    /**
     * The trail `trailFor` gave has been stepped: `changes` is what was
     * done, for the reports to list.  A trail that was made of another
     * schema becomes this copy's, in place of whatever the copy was; if
     * nothing was done with it the copy stays as it is, unless `replace`
     * says that what was asked for stands in its place all the same (a
     * repair that changed nothing leaves no repaired schema).  Shows the
     * copy and tells whoever asked to be told.
     */
    async commit(shown, trail, changes, origin, replace = false) {
        if (trail !== this.trail) {
            if (changes.length === 0)
                return replace ? this.close("replaced") : undefined;
            this.forget();
            this.trail = trail;
            this.from = shown.key;
            this.schemaWas = this.all.schema();
        }
        this.changes.push(...changes);
        await this.update(origin);
    }
    /** be told of what happens to the copy; `id` is the listener's own, for `off` */
    on(id, listener) {
        this.listeners.set(id, listener);
    }
    off(id) {
        this.listeners.delete(id);
    }
    async tell(event) {
        for (const listener of Array.from(this.listeners.values()))
            await listener(event);
    }
    // -- the tab ------------------------------------------------------------------
    /** the trail's text as a pane holds it: an editor keeps line ends as "\n", whatever it was given */
    inPane() {
        return this.trail.text.replace(/\r\n?/g, "\n");
    }
    /** an offset in the trail's text, in the pane's */
    at(offset) {
        const text = this.trail.text;
        return text.indexOf("\r") === -1 ? offset
            : offset - (text.slice(0, offset).match(/\r\n/g) || []).length;
    }
    /** the document under the tab: an editor nobody types in, or a textarea likewise */
    build() {
        this.panel = $("<div/>", { id: this.key + "Schema" }).addClass("revisedSchema");
        this.tab = {
            key: this.key, label: this.key, panel: this.panel, pane: null, order: this.order, title: this.title,
            close: { title: "throw the " + this.key + " schema away", run: () => { this.close("discarded"); } },
        };
        this.app.schemaImports.setTab(this.tab); // attached, so that there are colours to take
        if (this.app.editorSupport && "EditorPanes" in ShExWebApp) {
            this.pane = ShExWebApp.EditorPanes.makeResultPane(this.inPane(), "shexc", { colorsFrom: this.panel[0] });
            this.tab.pane = this.pane;
            this.panel.append(this.pane.dom);
        }
        else {
            this.pane = null;
            this.panel.append($("<textarea/>", { readonly: "readonly", spellcheck: "false" })
                .addClass("schema revised").val(this.inPane()));
        }
    }
    unbuild() {
        if (this.tab)
            this.app.schemaImports.dropTab(this.key);
        if (this.panel)
            this.panel.remove();
        this.panel = this.pane = this.tab = null;
    }
    /**
     * A change was made or taken back: show the copy as it now is, and tell
     * whoever asked to be told.  `origin` is the caller's name for itself,
     * which a listener can tell its own doing by; `show` brings the tab
     * forward.
     */
    async update(origin, show = true) {
        this.all.check();
        if (this.trail === null)
            return;
        this.written = this.all.tick();
        if (this.changes.length === 0) {
            this.unbuild();
        }
        else {
            if (!this.panel)
                this.build();
            else if (this.pane)
                this.pane.setText(this.inPane());
            else
                this.panel.children("textarea").val(this.inPane());
            if (show)
                this.show();
        }
        this.focused = null;
        this.refresh();
        this.markChanges();
        await this.tell({ type: "changed", origin });
    }
    /** bring the copy's tab forward */
    show() {
        if (this.tab && this.app.schemaImports.showing !== this.key)
            this.app.schemaImports.show(this.key);
    }
    /** the editors came or went: the document is rebuilt as what is now wanted */
    editorsChanged() {
        if (!this.panel || !this.trail)
            return;
        const showing = this.app.schemaImports.showing === this.key;
        this.unbuild();
        this.build();
        if (showing)
            this.show();
        this.markChanges();
    }
    /** the copy is no more: its lines in the reports have nothing left to take back */
    forget() {
        this.lines.forEach(lines => lines.forEach(line => {
            line.removeClass("focused showWas").attr("data-state", "closed");
            line.children(".revert").prop("disabled", true);
        }));
        this.lines.clear();
        this.trail = null;
        this.schemaWas = null;
        this.from = "";
        this.changes = [];
        this.focused = null;
    }
    /**
     * There is no such copy any more: the schema was edited, the copy was
     * made the schema, it was thrown away, or it was replaced by one that
     * came to nothing.  The reports' lines stay, with nothing left to take
     * back.  Answers when whoever asked to be told has been.
     */
    close(reason) {
        if (this.trail === null)
            return Promise.resolve();
        const had = this.changes.length > 0;
        this.forget();
        this.unbuild();
        return had ? this.app.track(this.tell({ type: "closed", origin: reason })) : Promise.resolve();
    }
    // -- a change, in the copy -------------------------------------------------------
    titleOf(by) {
        const change = this.changes.find(c => c.by === by);
        return change ? change.title : null;
    }
    /** the lines a change has that are still on the page */
    linesOf(by) {
        const lines = (this.lines.get(by) || []).filter(line => line[0].isConnected);
        this.lines.set(by, lines);
        return lines;
    }
    /**
     * The copy as it stands with nothing in focus: what each
     * change wrote is underlined, and says which change it was.
     */
    markChanges() {
        if (!this.pane || !this.trail)
            return;
        this.pane.clearHighlights();
        const marks = [];
        for (const change of this.changes)
            for (const extent of this.trail.where(change.by))
                if (extent.own && extent.end > extent.start)
                    marks.push({ from: this.at(extent.start), to: this.at(extent.end), cls: "repair-changed", title: change.title });
        // (one inside another -- a repair in a shape that was written in place -- is the inner one's to name)
        this.pane.annotate(marks.flatMap(m => {
            const inner = marks.filter(o => o !== m && m.from <= o.from && o.to <= m.to && (o.to - o.from) < (m.to - m.from))
                .sort((a, b) => a.from - b.from);
            const parts = [];
            let from = m.from;
            for (const o of inner) {
                if (o.from > from)
                    parts.push(Object.assign({}, m, { from, to: o.from }));
                from = Math.max(from, o.to);
            }
            if (m.to > from)
                parts.push(Object.assign({}, m, { from, to: m.to }));
            return parts;
        }));
    }
    /**
     * The mouse is on a change: bring the copy forward, light what
     * the change wrote there, bring that into view, and dim everything but
     * the lines it is on.  `going`: as it would look taken back.
     */
    focus(by, going = false) {
        this.all.check();
        if (this.trail === null)
            return;
        this.lines.forEach((lines, of) => lines.forEach(line => line.toggleClass("focused", of === by)));
        this.focused = by;
        this.show();
        const extents = this.trail.where(by);
        if (!this.pane || extents.length === 0)
            return this.markChanges();
        const text = this.inPane();
        const lit = extents.map(extent => {
            let from = this.at(extent.start), to = this.at(extent.end);
            // where text was only taken out there is nothing to light: what stands either side of where it was, then
            if (to === from) {
                while (from > 0 && /\s/.test(text[from - 1]))
                    --from;
                if (from > 0)
                    --from;
                while (to < text.length && /\s/.test(text[to]))
                    ++to;
                if (to < text.length)
                    ++to;
            }
            return { from, to };
        }).filter(r => r.to > r.from).sort((a, b) => a.from - b.from);
        // dimmed: everything but the lines the change is on
        const dimmed = [];
        let upTo = 0;
        for (const r of lit) {
            const lineStart = text.lastIndexOf("\n", r.from - 1) + 1;
            const nl = text.indexOf("\n", r.to);
            const lineEnd = nl === -1 ? text.length : nl;
            if (lineStart > upTo)
                dimmed.push({ from: upTo, to: lineStart, cls: "repair-dimmed" });
            upTo = Math.max(upTo, lineEnd);
        }
        if (upTo < text.length)
            dimmed.push({ from: upTo, to: text.length, cls: "repair-dimmed" });
        this.pane.annotate(dimmed);
        this.pane.highlight(lit, going ? "repair-going" : "repair-lit", { scroll: true });
    }
    /** the mouse has left the change it was on */
    unfocus() {
        this.lines.forEach(lines => lines.forEach(line => line.removeClass("focused showWas")));
        this.focused = null;
        this.markChanges();
    }
    /** what taking a change back would put back, for the box under its button */
    wasOf(by) {
        const box = $("<div/>");
        const titles = (of) => of.map(k => this.titleOf(k)).filter((t) => t !== null);
        const going = this.trail.goesWith(by);
        if (going.length === 0) {
            const over = titles(this.trail.over(by));
            return box.text(over.length ? "a later change was written over this one, and has to be taken back first: " + over.join("; ")
                : "this change is not in the " + this.key + " schema");
        }
        box.append($("<div/>").text("take this change back, to:"));
        for (const extent of this.trail.where(by))
            box.append(extent.was === "" ? $("<pre/>").addClass("nothing").text("(nothing: this was added)") : $("<pre/>").text(extent.was));
        const others = titles(going.filter(k => k !== by));
        if (others.length)
            box.append($("<div/>").text("goes with it: " + others.join("; ")));
        return box;
    }
    /**
     * A report's line for a change (one that was `record`ed): the mouse on it
     * lights the change in the copy, and it gets the button that
     * takes the change back, which says on the way what it would put back.
     */
    wire(line, by) {
        this.all.check();
        if (this.trail === null || this.trail.state(by) === "none")
            return;
        this.linesOf(by).push(line);
        const button = $("<button/>", { type: "button", "aria-label": "take this change back" }).addClass("revert").text("↶");
        const was = $("<div/>").addClass("was");
        line.addClass("schemaChange").prepend(button).append(was);
        const mine = () => this.trail !== null && this.lines.has(by) && this.linesOf(by).includes(line);
        // (a mouse that arrives on the button has arrived on the line too, and the line may hear of it second)
        line.on("mouseenter", () => { if (mine())
            this.focus(by, line.hasClass("showWas") && !button.prop("disabled")); })
            .on("mouseleave", () => { if (mine())
            this.unfocus(); });
        button.on("mouseenter focus", () => {
            if (!mine())
                return;
            was.empty().append(this.wasOf(by).contents());
            line.addClass("showWas");
            this.focus(by, !button.prop("disabled"));
        }).on("mouseleave blur", () => {
            line.removeClass("showWas");
            if (mine() && this.focused === by)
                this.focus(by);
        }).on("click", () => { if (mine())
            this.app.track(this.revert(by)); });
        this.refreshLine(by, line);
    }
    refreshLine(by, line) {
        const state = this.trail.state(by);
        line.toggleClass("reverted", state === "reverted").attr("data-state", state);
        // not one that has gone, or that a later one was written over
        line.children(".revert").prop("disabled", this.trail.goesWith(by).length === 0);
    }
    /** every line as its change now stands */
    refresh() {
        for (const by of Array.from(this.lines.keys()))
            for (const line of this.linesOf(by)) {
                line.removeClass("focused showWas");
                this.refreshLine(by, line);
            }
    }
    /** how many of the changes were taken back */
    reverted() {
        return this.trail === null ? 0 : this.changes.filter(c => this.trail.state(c.by) === "reverted").length;
    }
    /** Take a change back: the copy is then the schema without it (and without what was written in it). */
    async revert(by) {
        this.all.check();
        if (this.trail === null)
            return;
        const went = this.trail.revert(by);
        if (went.length === 0)
            return;
        await this.update("revert");
    }
}
