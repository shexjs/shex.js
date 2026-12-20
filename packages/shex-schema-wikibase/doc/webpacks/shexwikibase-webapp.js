/******/ (() => { // webpackBootstrap
/******/ 	var __webpack_modules__ = ({

/***/ 358
(__unused_webpack_module, exports, __webpack_require__) {

"use strict";

/** @shexjs/schema-wikibase: what a linter and a repairer need to know about
 * Wikibase to be useful on schemas for Wikidata (or another Wikibase).
 *
 * It is a plug-in for two hosts and depends on neither being there:
 *
 *   lintRules     a rule pack for @shexjs/schema-lint:    linter(lintRules)
 *   repairIdioms  an idiom pack for @shexjs/schema-repair: repair(text, db, nodes, {idioms: [repairIdioms]})
 *
 * Those two are for Wikidata; `forWikibase({conceptBase, site})` makes the
 * pair for another Wikibase.
 *
 * What it knows is how Wikibase writes RDF: a claim is a statement node
 * (item `p:Pn` statement), whose value hangs from `ps:Pn`, its qualifiers
 * from `pq:Pm`, and complex values a second time from `psv:`/`pqv:` (and,
 * for some, a third from `psn:`/`pqn:`); "unknown value" is a blank node
 * in `ps:Pn` itself; and entity schemas with relative labels all name
 * their shapes in one namespace.
 */
Object.defineProperty(exports, "__esModule", ({ value: true }));
exports.referenceNodes = exports.queryMap = exports.roleOf = exports.namespaces = exports.repairDefaults = exports.repairIdioms = exports.lintRules = exports.iri = void 0;
exports.forWikibase = forWikibase;
const { walk } = __webpack_require__(360);
exports.iri = "http://shex.io/extensions/SchemaWikibase/";
const ROLE_PATHS = [
    ["psv", "prop/statement/value/"], ["psn", "prop/statement/value-normalized/"], ["ps", "prop/statement/"],
    ["pqv", "prop/qualifier/value/"], ["pqn", "prop/qualifier/value-normalized/"], ["pq", "prop/qualifier/"],
    ["prv", "prop/reference/value/"], ["prn", "prop/reference/value-normalized/"], ["pr", "prop/reference/"],
    ["wdtn", "prop/direct-normalized/"], ["wdt", "prop/direct/"], ["p", "prop/"],
];
/** the order the roles are written in */
const ROLE_ORDER = ["wdt", "wdtn", "p", "ps", "psv", "psn", "pq", "pqv", "pqn", "pr", "prv", "prn"];
/** every triple constraint written directly in a triple expression (not in the shapes its values are sent to) */
function constraintsOf(te, into = []) {
    if (te && typeof te === "object") {
        if (te.type === "TripleConstraint")
            into.push(te);
        for (const sub of te.expressions || [])
            constraintsOf(sub, into);
    }
    return into;
}
function forWikibase(options = {}) {
    const conceptBase = options.conceptBase || "http://www.wikidata.org/";
    const site = options.site || "https://www.wikidata.org/";
    const sparql = options.sparql || "https://query.wikidata.org/sparql";
    const filePath = options.filePath || "http://commons.wikimedia.org/wiki/Special:FilePath/";
    const ns = {
        wd: conceptBase + "entity/", wds: conceptBase + "entity/statement/", wdv: conceptBase + "value/",
        wdref: conceptBase + "reference/", genid: conceptBase + ".well-known/genid/",
        ...Object.fromEntries(ROLE_PATHS.map(([role, path]) => [role, conceptBase + path])),
    };
    const entitySchemaText = site + "wiki/Special:EntitySchemaText/";
    /** what a predicate is in Wikibase's RDF: `{role: "ps", id: "P31"}` for ps:P31 */
    const roleOf = (predicate) => {
        for (const [role, path] of ROLE_PATHS) {
            const start = conceptBase + path;
            if (predicate.startsWith(start) && /^P\d+$/.test(predicate.slice(start.length)))
                return { role, id: predicate.slice(start.length) };
        }
        return null;
    };
    const is = (tc, ...roles) => {
        const r = roleOf(tc.predicate);
        return r !== null && roles.includes(r.role);
    };
    const IN_STATEMENT = ["ps", "psv", "psn", "pq", "pqv", "pqn"];
    /**
     * The shapes a statement constraint's value is sent to, where they are
     * written in place: one, or the alternatives of `p:Pn { … } OR { … }`.
     */
    const statementsOf = (tc) => {
        const ve = is(tc, "p") && tc.valueExpr && typeof tc.valueExpr === "object" ? tc.valueExpr : null;
        return !ve ? [] : ve.type === "Shape" ? [ve]
            : ve.type === "ShapeOr" ? ve.shapeExprs.filter((e) => e && typeof e === "object" && e.type === "Shape") : [];
    };
    /** ...the first of them, where one will do */
    const statementOf = (tc) => statementsOf(tc)[0] || null;
    const unknownValue = (ctx) => `BNODE OR [ ${ctx.show(ns.genid)}~ ]`.replace(/:~/, ":~");
    const mentionsGenid = (tc) => !!tc.valueExpr && typeof tc.valueExpr === "object"
        && (tc.valueExpr.values || []).some((v) => (typeof v === "string" ? v : v.stem || "").includes(".well-known/genid"));
    const CONVENTIONAL = {
        wd: ns.wd, wds: ns.wds, wdv: ns.wdv, wdref: ns.wdref, p: ns.p, ps: ns.ps, psv: ns.psv, psn: ns.psn,
        pq: ns.pq, pqv: ns.pqv, pqn: ns.pqn, pr: ns.pr, prv: ns.prv, prn: ns.prn, wdt: ns.wdt, wdtn: ns.wdtn,
    };
    /** an IRI as the schema writes it; when it has no prefix for it, with the customary one and the edit that declares that */
    const named = (ctx, term) => {
        const shown = ctx.show(term);
        if (shown[0] !== "<")
            return { text: shown, edits: [] };
        const own = ctx.schema._prefixes || {};
        const found = Object.entries(CONVENTIONAL).filter(([prefix, start]) => term.startsWith(start) && !(prefix in own))
            .sort((a, b) => b[1].length - a[1].length)[0];
        if (!found || !/^[A-Za-z0-9_]+$/.test(term.slice(found[1].length)))
            return { text: shown, edits: [] };
        // after the last PREFIX there is, or at the top
        const tokens = ctx.tokens.filter(t => t.kind !== "comment");
        const last = tokens.filter((t, i) => t.kind === "iri" && i >= 2 && tokens[i - 1].kind === "pname" && /^prefix$/i.test(tokens[i - 2].text)).pop();
        const nl = last ? ctx.text.indexOf("\n", last.end) : -1;
        const at = last ? (nl === -1 ? ctx.text.length : nl + 1) : 0;
        return { text: `${found[0]}:${term.slice(found[1].length)}`,
            edits: [{ start: at, end: at, newText: (last && nl === -1 ? "\n" : "") + `PREFIX ${found[0]}: <${found[1]}>\n` }] };
    };
    // ---- lint
    const unknownValueRule = {
        id: "wikibase/unknown-value",
        description: "\"unknown value\" written as an empty value set, or looked for in psv:",
        severity: "warning",
        check(ctx) {
            const out = [];
            const source = ctx.source;
            walk(ctx.schema, (shape, _key, _parent, label) => {
                if (shape.type !== "Shape")
                    return;
                const tcs = constraintsOf(shape.expression);
                const empty = tcs.filter(tc => is(tc, "ps", "pq") && tc.valueExpr && tc.valueExpr.type === "NodeConstraint"
                    && Array.isArray(tc.valueExpr.values) && tc.valueExpr.values.length === 0);
                const genid = tcs.filter(tc => is(tc, "psv", "pqv") && mentionsGenid(tc));
                const removals = genid.map(tc => source.removeConstraint(tc)).filter((e) => e !== null);
                for (const tc of empty) {
                    const parts = source.constraintParts(tc);
                    const found = {
                        message: `${ctx.show(tc.predicate)} [ ] admits nothing. Wikibase writes "unknown value" as a blank node in ${ctx.show(tc.predicate)} itself `
                            + `(an IRI under ${ctx.show(ns.genid)} on the query service)` + (genid.length ? ", with no value node beside it" : ""),
                        shape: label,
                    };
                    if (parts && parts.value) {
                        found.range = parts.value;
                        found.location = source.location(parts.value);
                        found.fixes = [{
                                title: `write unknown value as ${unknownValue(ctx)}` + (genid.length ? `, and drop ${genid.map(g => ctx.show(g.predicate)).join(", ")}` : ""),
                                edits: [{ start: parts.value[0], end: parts.value[1], newText: unknownValue(ctx) }, ...(tc === empty[0] ? removals : [])],
                                changesMeaning: true,
                            }];
                    }
                    out.push(found);
                }
                if (empty.length === 0)
                    for (const tc of genid) {
                        const range = source.constraint(tc);
                        const removal = source.removeConstraint(tc);
                        out.push(Object.assign({
                            message: `${ctx.show(tc.predicate)} never holds an unknown value: that is a blank node in the ps: (or pq:) arc itself, and has no value node`,
                            shape: label,
                        }, range ? { range, location: source.location(range) } : {}, removal ? { fixes: [{ title: `drop ${ctx.show(tc.predicate)}`, edits: [removal], changesMeaning: true }] } : {}));
                    }
            });
            return out;
        },
    };
    const qualifierOutsideStatement = {
        id: "wikibase/qualifier-outside-statement",
        description: "ps:, pq: and their value arcs written beside a statement instead of inside one",
        severity: "warning",
        check(ctx) {
            const out = [];
            const source = ctx.source;
            // a statement with a p: arc in it has another fault, and its ps: is where it belongs
            const statements = new Set();
            walk(ctx.schema, (tc) => {
                if (tc.type === "TripleConstraint")
                    statementsOf(tc).forEach(statement => statements.add(statement));
            });
            walk(ctx.schema, (shape, _key, _parent, label) => {
                if (shape.type !== "Shape" || statements.has(shape))
                    return;
                const tcs = constraintsOf(shape.expression);
                if (!tcs.some(tc => is(tc, "p")))
                    return;
                for (let i = 0; i < tcs.length; ++i) {
                    if (!is(tcs[i], ...IN_STATEMENT))
                        continue;
                    let j = i;
                    while (j + 1 < tcs.length && is(tcs[j + 1], ...IN_STATEMENT))
                        ++j;
                    const run = tcs.slice(i, j + 1);
                    const first = source.constraint(run[0]), last = source.constraint(run[run.length - 1]);
                    const names = run.map(tc => ctx.show(tc.predicate)).join(", ");
                    const found = {
                        message: `${names} ${run.length > 1 ? "are" : "is"} beside the statements here, not in one: an item has p: arcs, and `
                            + `the ps:, pq: and value arcs are on the statement (p:Pn { ps:Pn … ; pq:Pm … })`,
                        shape: label,
                    };
                    if (first && last) {
                        found.range = [first[0], last[1]];
                        found.location = source.location(found.range);
                        // the statements just before it are where it was meant to be: all of
                        // them when they are ways to write one property
                        const targets = [];
                        for (let k = i - 1; k >= 0 && statementOf(tcs[k]) && (targets.length === 0 || tcs[k].predicate === targets[0].predicate); --k)
                            targets.push(tcs[k]);
                        const edits = [];
                        const text = source.slice(found.range);
                        // (every way of each, too: `p:Pn { … } OR { … }`)
                        for (const statement of targets.flatMap(statementsOf)) {
                            const range = source.shapeExpr(statement);
                            const open = range && source.tokensIn(range).find(t => t.kind === "punct" && t.text === "{");
                            const close = open && source.matching(open);
                            if (!close) {
                                edits.length = 0;
                                break;
                            }
                            const before = source.before(close.start);
                            edits.push({ start: before.end, end: before.end, newText: (before.text === ";" ? " " : " ; ") + text });
                        }
                        if (edits.length) {
                            const bar = source.before(first[0]);
                            const after = source.after(last[1]);
                            let start = bar && bar.kind === "punct" && bar.text === "|" ? bar.start : first[0];
                            let end = after && after.kind === "punct" && after.text === ";" ? after.end : last[1];
                            // lines they had to themselves go with them
                            const lineStart = ctx.text.lastIndexOf("\n", start - 1) + 1;
                            const rest = /^[ \t]*(\n)?/.exec(ctx.text.slice(end));
                            if (ctx.text.slice(lineStart, start).trim() === "" && rest[1] !== undefined) {
                                start = lineStart;
                                end += rest[0].length;
                            }
                            edits.push({ start, end, newText: "" });
                            found.fixes = [{ title: `move ${names} into the ${ctx.show(targets[0].predicate)} ${targets.length > 1 ? "statements" : "statement"} before`,
                                    edits, changesMeaning: true }];
                        }
                    }
                    out.push(found);
                    i = j;
                }
            });
            return out;
        },
    };
    const statementPropertyMismatch = {
        id: "wikibase/statement-property-mismatch",
        description: "a statement of one property with the value arcs of another, or with a statement inside it",
        severity: "warning",
        check(ctx) {
            const out = [];
            const source = ctx.source;
            walk(ctx.schema, (tc, _key, _parent, label) => {
                if (tc.type !== "TripleConstraint")
                    return;
                for (const statement of statementsOf(tc)) {
                    const id = roleOf(tc.predicate).id;
                    const inside = constraintsOf(statement.expression);
                    const qualifiers = new Set(inside.filter(c => is(c, "pq")).map(c => roleOf(c.predicate).id));
                    for (const c of inside) {
                        const r = roleOf(c.predicate);
                        if (r === null)
                            continue;
                        const parts = source.constraintParts(c);
                        const at = parts ? { range: parts.predicate, location: source.location(parts.predicate) } : {};
                        if (r.role === "p") {
                            const found = Object.assign({
                                message: `${ctx.show(c.predicate)} inside a ${ctx.show(tc.predicate)} statement: a statement has ps:, pq: and prov:wasDerivedFrom arcs; p: arcs are on the item`,
                                shape: label,
                            }, at);
                            // `p:Pn { … | p:Pn { … } }`: two ways to write the statement, with the second inside the first's braces
                            const alternatives = statement.expression.type === "OneOf" ? statement.expression.expressions : [];
                            const outer = source.constraint(tc), body = source.shapeExpr(statement);
                            const open = body && source.tokensIn(body).find(t => t.kind === "punct" && t.text === "{");
                            const close = open && source.matching(open);
                            const firstEnd = alternatives.length ? constraintsOf(alternatives[0]).map(x => source.constraint(x)).pop() : null;
                            if (c === alternatives[1] && alternatives.slice(1).every(a => a.type === "TripleConstraint" && a.predicate === tc.predicate && statementOf(a))
                                && !constraintsOf(alternatives[0]).some(x => is(x, "p")) && outer && close && firstEnd) {
                                const bar = source.tokens.find(t => t.start >= firstEnd[1] && t.kind === "punct" && t.text === "|");
                                if (bar && bar.start < close.start) {
                                    found.message += `. If these are two ways to write the ${ctx.show(tc.predicate)} statement, the first one's braces close too late`;
                                    found.fixes = [{
                                            title: `close the first ${ctx.show(tc.predicate)} { … } before the \`|\`, and parenthesize the alternatives`,
                                            edits: [{ start: outer[0], end: outer[0], newText: "( " }, { start: bar.start, end: bar.start, newText: "} " },
                                                { start: close.start, end: close.end, newText: ")" }],
                                            changesMeaning: true,
                                        }];
                                }
                            }
                            out.push(found);
                            continue;
                        }
                        if (!["ps", "psv", "psn"].includes(r.role) || r.id === id)
                            continue;
                        // the value node of a qualifier that is here, written with the statement's prefix?
                        const asQualifier = r.role !== "ps" && qualifiers.has(r.id);
                        const right = asQualifier ? ns[r.role === "psv" ? "pqv" : "pqn"] + r.id : ns[r.role] + id;
                        const name = named(ctx, right);
                        out.push(Object.assign({
                            message: `${ctx.show(c.predicate)} in a ${ctx.show(tc.predicate)} statement: `
                                + (asQualifier ? `the value node of the qualifier ${ctx.show(ns.pq + r.id)} is ${name.text}`
                                    : `a statement of ${id} has its value in ${name.text}`),
                            shape: label,
                        }, at, parts ? { fixes: [{
                                    title: `write ${name.text}`,
                                    edits: [{ start: parts.predicate[0], end: parts.predicate[1], newText: (c.inverse ? "^" : "") + name.text }, ...name.edits],
                                    changesMeaning: true,
                                }] } : {}));
                    }
                }
            });
            return out;
        },
    };
    const statementValueCardinality = {
        id: "wikibase/statement-value-cardinality",
        description: "a statement's ps: arc allowed more than once: a statement has one value",
        severity: "warning",
        check(ctx) {
            const out = [];
            const source = ctx.source;
            walk(ctx.schema, (tc, _key, _parent, label) => {
                if (tc.type !== "TripleConstraint")
                    return;
                for (const c of statementsOf(tc).flatMap(statement => constraintsOf(statement.expression))) {
                    const max = c.max === undefined ? 1 : c.max, min = c.min === undefined ? 1 : c.min;
                    if (!is(c, "ps") || max === 1)
                        continue;
                    const parts = source.constraintParts(c);
                    const edit = source.setCardinality(c, Math.min(min, 1), 1);
                    out.push(Object.assign({
                        message: `${ctx.show(c.predicate)} may repeat here, but a statement has one value; `
                            + `to allow several values, repeat the statement (${ctx.show(tc.predicate)} { … } *)`,
                        shape: label,
                    }, parts && parts.cardinality ? { range: [parts.cardinality.start, parts.cardinality.end],
                        location: source.location([parts.cardinality.start, parts.cardinality.end]) } : {}, edit ? { fixes: [{ title: min === 0 ? `make ${ctx.show(c.predicate)} optional, once` : `require one ${ctx.show(c.predicate)}`,
                                edits: [edit], changesMeaning: true }] } : {}));
                }
            });
            return out;
        },
    };
    const derivedTripleRequired = {
        id: "wikibase/derived-triple-required",
        description: "a normalized value (psn:, pqn:, wdtn:) required: not every value has one",
        severity: "warning",
        check(ctx) {
            const out = [];
            const source = ctx.source;
            walk(ctx.schema, (tc, _key, _parent, label) => {
                if (tc.type !== "TripleConstraint" || !is(tc, "psn", "pqn", "prn", "wdtn") || tc.min === 0)
                    return;
                const range = source.constraint(tc);
                const edit = source.setCardinality(tc, 0, tc.max === undefined ? 1 : tc.max);
                out.push(Object.assign({
                    message: `${ctx.show(tc.predicate)} is required, but normalized values are written only where there is something to normalize `
                        + `(a quantity in a convertible unit, an identifier with a URI form), and not at all in data read from the JSON API`,
                    shape: label,
                }, range ? { range, location: source.location(range) } : {}, edit ? { fixes: [{ title: `make ${ctx.show(tc.predicate)} optional`, edits: [edit], changesMeaning: true }] } : {}));
            });
            return out;
        },
    };
    const SCHEMA_PAGE = /^(https?:\/\/[^/]+\/)wiki\/(?:Special:EntitySchemaText\/|EntitySchema:)(E\d+)(#?)$/;
    /**
     * `PREFIX E485: <…/Special:EntitySchemaText/E485#>` and `@E485:x` is how
     * one entity schema refers to another's shape, and whether it works is
     * up to the other schema.  One that declares `<#x>`, or with a prefix
     * for its own address, has its shape at `…/E485#x`; one that declares
     * `<x>` has it at `…/Special:EntitySchemaText/x`, since a relative
     * label resolves against the address the schema is read from.  So this
     * rule goes by what the imported schema declares, and says nothing
     * until it has been read.
     */
    const entitySchemaPrefix = {
        id: "wikibase/entity-schema-prefix",
        description: "a prefix for another entity schema's shapes that isn't where that schema declares them, or a schema used and not imported",
        severity: "warning",
        check(ctx) {
            const out = [];
            const tokens = ctx.tokens.filter(t => t.kind !== "comment");
            const imports = ctx.schema.imports || [];
            tokens.forEach((t, i) => {
                if (t.kind !== "iri" || i < 2 || tokens[i - 1].kind !== "pname" || !/^prefix$/i.test(tokens[i - 2].text))
                    return;
                const ns = t.text.slice(1, -1);
                const m = SCHEMA_PAGE.exec(ns);
                if (!m)
                    return;
                const [, host, id] = m;
                const shapes = `${host}wiki/Special:EntitySchemaText/`;
                const page = shapes + id;
                if (ctx.url === page)
                    return; // a schema's prefix for its own shapes
                const prefix = tokens[i - 1].text;
                // the labels written with the prefix; with none, unused-prefix has the say
                const used = [...new Set(tokens.filter((u, j) => j !== i - 1 && (u.kind === "pname" || u.kind === "ref"))
                        .map(u => u.text.replace(/^[@&]/, ""))
                        .filter(text => text.startsWith(prefix) && text.length > prefix.length)
                        .map(text => text.slice(prefix.length)))];
                const undeclared = used.filter(local => !ctx.declared.has(ns + local));
                if (undeclared.length === 0)
                    return;
                const range = [tokens[i - 2].start, t.end];
                const at = { range, location: ctx.source.location(range) };
                if (!imports.includes(page)) {
                    const lineStart = ctx.text.lastIndexOf("\n", tokens[i - 2].start - 1) + 1;
                    out.push(Object.assign({
                        message: `${prefix}${undeclared[0]} is for a shape of entity schema ${id}, which this schema doesn't IMPORT`,
                        fixes: [{ title: `IMPORT ${id}`, edits: [{ start: lineStart, end: lineStart, newText: `IMPORT <${page}>\n` }], changesMeaning: true }],
                    }, at));
                    return;
                }
                const imp = ctx.imported.find(x => x.url === page);
                if (!imp)
                    return; // imported and not read: nothing can be said of what it declares
                const declares = (label) => (imp.schema.shapes || []).some((d) => d.id === label);
                // where it does declare them: relative to its address, or under its address and a #
                const where = [shapes, page + "#"].find(candidate => candidate !== ns && undeclared.some(local => declares(candidate + local)));
                if (!where)
                    return; // not a shape of that schema at all: undefined-reference says so
                const local = undeclared.find(l => declares(where + l));
                const whole = used.every(l => declares(where + l));
                out.push(Object.assign({
                    message: `${prefix}${local} is <${ns}${local}>, and ${id} declares that shape as <${where}${local}>`
                        + (where === shapes ? `: it writes the label <${local}>, which is relative to the address it is read from` : ""),
                }, whole ? { fixes: [{ title: `point ${prefix} at <${where}>`, edits: [{ start: t.start, end: t.end, newText: `<${where}>` }], changesMeaning: true }] } : {}, at));
            });
            return out;
        },
    };
    const labelCollision = {
        id: "wikibase/entity-schema-label-collision",
        description: "a shape declared here and in an imported entity schema: their relative labels are one namespace",
        severity: "warning",
        check(ctx) {
            const out = [];
            for (const decl of ctx.schema.shapes || [])
                for (const imp of ctx.imported) {
                    if (!SCHEMA_PAGE.test(imp.url) || !(imp.schema.shapes || []).some((d) => d.id === decl.id))
                        continue;
                    const range = ctx.source.declaration(decl.id);
                    out.push(Object.assign({
                        message: `${ctx.show(decl.id)} is also declared in the imported <${imp.url}>: entity schemas name their shapes relative to one address, `
                            + `so two schemas' <${decl.id.slice(decl.id.lastIndexOf("/") + 1)}> are the same label`,
                        shape: decl.id,
                    }, range ? { range: [range[0], Math.min(range[1], range[0] + ctx.show(decl.id).length)] } : {}));
                }
            return out;
        },
    };
    const lintRules = {
        name: "wikibase",
        rules: [entitySchemaPrefix, labelCollision, unknownValueRule, qualifierOutsideStatement, statementPropertyMismatch,
            statementValueCardinality, derivedTripleRequired],
        ruleOptions: {
            // statements of two properties, either side of a bar, are the choice the bar was written for
            "unparenthesized-alternative": {
                pair: (left, right) => left.predicate === right.predicate || (is(left, "p") && is(right, "p")),
            },
            // `[ ]` in a statement's or a qualifier's value is "unknown value", which wikibase/unknown-value rewrites
            "unsatisfiable": {
                anyValue: (predicate) => !(typeof predicate === "string" && is({ predicate }, "ps", "pq")),
            },
        },
    };
    // ---- repair
    const stem = (s) => ({ type: "IriStem", stem: s });
    const STEMS = [
        ["wds", ns.wds], ["wdv", ns.wdv], ["wdref", ns.wdref], ["genid", ns.genid], ["wd", ns.wd], ["file", filePath],
    ];
    const repairIdioms = {
        name: "wikibase",
        prefixes: {
            wd: ns.wd, wds: ns.wds, wdv: ns.wdv, wdref: ns.wdref, p: ns.p, ps: ns.ps, psv: ns.psv, psn: ns.psn,
            pq: ns.pq, pqv: ns.pqv, pqn: ns.pqn, pr: ns.pr, wdt: ns.wdt,
        },
        valueConstraint(terms, kind, ctx) {
            const role = ctx.predicate ? roleOf(ctx.predicate) : null;
            if (kind === "bnode")
                // unknown value; the query service writes the same thing as an IRI
                return role && ["ps", "pq", "pr"].includes(role.role)
                    ? { type: "ShapeOr", shapeExprs: [{ type: "NodeConstraint", nodeKind: "bnode" }, { type: "NodeConstraint", values: [stem(ns.genid)] }] }
                    : null;
            if (kind !== "iri")
                return null;
            const stems = new Set();
            const entities = [];
            for (const t of terms) {
                const found = STEMS.find(([, start]) => t.value.startsWith(start));
                if (!found)
                    return null; // something else: not ours to say
                stems.add(found[1]);
                if (found[0] === "wd")
                    entities.push(t);
            }
            // items seen over and over are the list (instance of: coin); otherwise "an item"
            const distinct = [...new Set(entities.map(t => t.value))];
            if (stems.size === 1 && entities.length === terms.length && distinct.length <= 4 && terms.length >= 4 * distinct.length)
                return { type: "NodeConstraint", values: distinct.sort() };
            return { type: "NodeConstraint", values: [...stems].sort().map(stem) };
        },
        nest(predicate) {
            const role = roleOf(predicate);
            return role ? role.role === "p" : null;
        },
        // a statement reads value first, then qualifiers, then references; and P31 before P195 before P1071
        comparePredicates(a, b) {
            const [ra, rb] = [roleOf(a), roleOf(b)];
            if (!ra || !rb)
                return null;
            const by = ROLE_ORDER.indexOf(ra.role) - ROLE_ORDER.indexOf(rb.role);
            return by || Number(ra.id.slice(1)) - Number(rb.id.slice(1));
        },
        skipPredicate(predicate, ctx) {
            const role = roleOf(predicate);
            // an item is described by its statements; a statement by its value and qualifiers
            return ctx.depth === 0 ? !(role && role.role === "p") : ctx.path.length && roleOf(ctx.path[ctx.path.length - 1])
                ? !(role && (role.role === "ps" || role.role === "pq")) : null;
        },
    };
    /**
     * The SPARQL query an entity schema carries in a comment to say what it
     * is for (`# QUERY MAP: SELECT ?item WHERE { … }`), or null.
     */
    function queryMap(text) {
        const m = /^[ \t]*#[ \t]*(?:default[ \t]+)?query(?:[ \t]+map)?[ \t]*:[ \t]*((?:PREFIX\b.*)?SELECT\b.*)$/im.exec(text);
        return m ? m[1].trim() : null;
    }
    /**
     * The nodes a schema's own query selects: what its author meant it to
     * describe.  `fetch` is the Fetch API; `limit` caps the sample.
     */
    async function referenceNodes(text, opts = {}) {
        const query = queryMap(text);
        if (query === null)
            return null;
        const limited = opts.limit && !/\blimit\s+\d+\s*$/i.test(query) ? `${query} LIMIT ${opts.limit}` : query;
        const response = await (opts.fetch || fetch)(sparql + "?query=" + encodeURIComponent(limited), {
            headers: { accept: "application/sparql-results+json", "user-agent": opts.userAgent || "shex-schema-repair/1.0 (generic client)" },
        });
        if (!response.ok)
            throw new Error(`${sparql} returned ${response.status}`);
        const results = await response.json();
        const column = results.head.vars[0];
        const nodes = results.results.bindings.filter((b) => b[column] && b[column].type === "uri").map((b) => b[column].value);
        return opts.limit ? nodes.slice(0, opts.limit) : nodes;
    }
    /** what a host should do when it isn't told: where the data is, and which nodes to take */
    const repairDefaults = {
        source: { module: "@shexjs/neighborhood-wikibase", params: { base: site + "wiki/Special:EntityData/" } },
        referenceNodes,
    };
    return { lintRules, repairIdioms, repairDefaults, namespaces: ns, roleOf, queryMap, referenceNodes, entitySchemaText };
}
const wikidata = forWikibase();
exports.lintRules = wikidata.lintRules;
exports.repairIdioms = wikidata.repairIdioms;
exports.repairDefaults = wikidata.repairDefaults;
exports.namespaces = wikidata.namespaces;
exports.roleOf = wikidata.roleOf;
exports.queryMap = wikidata.queryMap;
exports.referenceNodes = wikidata.referenceNodes;
//# sourceMappingURL=schema-wikibase.js.map

/***/ },

/***/ 890
(module, __unused_webpack_exports, __webpack_require__) {

/* Schema-wikibase webapp bundle entry: extends the ShExWebApp global with
 * the Wikibase rule pack and idiom pack.  The plugin beside it
 * (doc/ShExWikibasePlugin.js) leaves them in ShExWebApp.SchemaPacks, where
 * the lint and repair plugins look for packs.
 *
 * Load n3js.js, shex-webapp.js and ../shex-schema-lint's shexlint-webapp.js
 * before this bundle: `@shexjs/schema-lint` is resolved to
 * ShExWebApp.SchemaLint (see webpack.config.js).  The plugin's descriptor
 * lists the lint bundle first.
 */
const core = __webpack_require__(568);
ShExWebApp = Object.assign(core, {
  SchemaWikibase: __webpack_require__(358),
  SchemaPacks: core.SchemaPacks || [],
})

if (true)
  module.exports = ShExWebApp;


/***/ },

/***/ 568
(module) {

"use strict";
module.exports = ShExWebApp;

/***/ },

/***/ 360
(module) {

"use strict";
module.exports = ShExWebApp.SchemaLint;

/***/ }

/******/ 	});
/************************************************************************/
/******/ 	// The module cache
/******/ 	const __webpack_module_cache__ = {};
/******/ 	
/******/ 	// The require function
/******/ 	function __webpack_require__(moduleId) {
/******/ 		// Check if module is in cache
/******/ 		const cachedModule = __webpack_module_cache__[moduleId];
/******/ 		if (cachedModule !== undefined) {
/******/ 			return cachedModule.exports;
/******/ 		}
/******/ 		// Create a new module (and put it into the cache)
/******/ 		const module = __webpack_module_cache__[moduleId] = {
/******/ 			// no module.id needed
/******/ 			// no module.loaded needed
/******/ 			exports: {}
/******/ 		};
/******/ 	
/******/ 		// Execute the module function
/******/ 		__webpack_modules__[moduleId](module, module.exports, __webpack_require__);
/******/ 	
/******/ 		// Return the exports of the module
/******/ 		return module.exports;
/******/ 	}
/******/ 	
/************************************************************************/
/******/ 	
/******/ 	// startup
/******/ 	// Load entry module and return exports
/******/ 	// This entry module is referenced by other modules so it can't be inlined
/******/ 	let __webpack_exports__ = __webpack_require__(890);
/******/ 	
/******/ })()
;