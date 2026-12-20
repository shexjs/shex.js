/******/ (() => { // webpackBootstrap
/******/ 	var __webpack_modules__ = ({

/***/ 743
(__unused_webpack_module, exports) {

"use strict";

/** From values seen in data to a constraint that admits them, and from a
 * constraint to the ShExC that says it.
 *
 * What a set of values has in common is a judgement, and some of it is
 * local knowledge: on a Wikibase, an IRI under /entity/ is "an item", and
 * nobody wants the list of the four that happened to turn up.  So the core
 * here knows only RDF -- node kinds, datatypes, namespaces -- and asks
 * idiom packs first.
 */
Object.defineProperty(exports, "__esModule", ({ value: true }));
exports.kindOf = exports.keyOf = void 0;
exports.namespaceOf = namespaceOf;
exports.enumerable = enumerable;
exports.generalize = generalize;
exports.cardinality = cardinality;
exports.renderTripleConstraint = renderTripleConstraint;
exports.render = render;
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const XSD = "http://www.w3.org/2001/XMLSchema#";
const RDF_LANGSTRING = "http://www.w3.org/1999/02/22-rdf-syntax-ns#langString";
const keyOf = (t) => t.termType === "Literal" ? `"${t.value}"^^${t.datatype ? t.datatype.value : ""}@${t.language || ""}`
    : t.termType === "BlankNode" ? "_:" + t.value : t.value;
exports.keyOf = keyOf;
const kindOf = (t) => t.termType === "Literal" ? "literal" : t.termType === "BlankNode" ? "bnode" : "iri";
exports.kindOf = kindOf;
/** an IRI up to and including its last `/` or `#` */
function namespaceOf(iri) {
    const m = /^(.*[/#])[^/#]*$/.exec(iri);
    return m ? m[1] : iri;
}
const distinct = (terms) => [...new Map(terms.map(t => [(0, exports.keyOf)(t), t])).values()];
/** were these few values seen often enough to be the whole list */
function enumerable(terms, most = 4) {
    const d = distinct(terms).length;
    return d <= most && terms.length >= 4 * d;
}
function coreConstraint(terms, kind, ctx) {
    if (kind === "bnode")
        return { type: "NodeConstraint", nodeKind: "bnode" };
    if (kind === "literal") {
        const datatypes = [...new Set(terms.map(t => t.language ? RDF_LANGSTRING : t.datatype.value))];
        if (datatypes.length > 3)
            return { type: "NodeConstraint", nodeKind: "literal" };
        const each = datatypes.map(datatype => ({ type: "NodeConstraint", datatype }));
        return each.length === 1 ? each[0] : { type: "ShapeOr", shapeExprs: each };
    }
    const values = distinct(terms).map(t => t.value);
    // a type is one of a few things; other IRIs are that only when seen to be
    if (ctx.predicate === RDF_TYPE ? values.length <= 8 : enumerable(terms))
        return { type: "NodeConstraint", values: values.sort() };
    const namespaces = [...new Set(values.map(namespaceOf))];
    if (namespaces.length <= 3 && namespaces.every(ns => /^[a-z][a-z0-9+.-]*:\/\/[^/]+\/./i.test(ns) || ns.endsWith("#")))
        return { type: "NodeConstraint", values: namespaces.sort().map(stem => ({ type: "IriStem", stem })) };
    return { type: "NodeConstraint", nodeKind: "iri" };
}
/** the alternatives of an expression that is one, or the expression */
const alternativesOf = (expr) => expr && expr.type === "ShapeOr" ? expr.shapeExprs : [expr];
/** value sets side by side are one value set */
function or(exprs) {
    const flat = exprs.flatMap(alternativesOf);
    const sets = flat.filter(e => e.type === "NodeConstraint" && Object.keys(e).length === 2 && Array.isArray(e.values));
    const rest = flat.filter(e => !sets.includes(e));
    const merged = sets.length ? [{ type: "NodeConstraint", values: sets.flatMap(s => s.values) }] : [];
    const all = [...rest, ...merged];
    return all.length === 1 ? all[0] : { type: "ShapeOr", shapeExprs: all };
}
/**
 * A constraint that admits every one of `terms`; undefined is "anything"
 * (`.`).  The answer is as narrow as the idioms and the evidence allow.
 */
function generalize(terms, ctx, idioms = []) {
    if (terms.length === 0)
        return undefined;
    const parts = [];
    for (const kind of ["iri", "bnode", "literal"]) {
        const ofKind = terms.filter(t => (0, exports.kindOf)(t) === kind);
        if (ofKind.length === 0)
            continue;
        let said;
        for (const idiom of idioms)
            if (idiom.valueConstraint && (said = idiom.valueConstraint(ofKind, kind, ctx)))
                break;
        parts.push(said || coreConstraint(ofKind, kind, ctx));
    }
    return or(parts);
}
// ---- ShExC
const NODE_KINDS = { iri: "IRI", bnode: "BNODE", literal: "LITERAL", nonliteral: "NONLITERAL" };
function renderValue(v, show) {
    if (typeof v === "string")
        return show(v);
    if (v.type === "IriStem")
        return show(v.stem) + "~";
    if (v.type === "Language")
        return "@" + v.languageTag;
    if (v.type === "LanguageStem")
        return "@" + v.stem + "~";
    if (v.type === "LiteralStem")
        return JSON.stringify(v.stem) + "~";
    if (typeof v.value === "string") {
        if (v.language)
            return `${JSON.stringify(v.value)}@${v.language}`;
        if (v.type && [XSD + "integer", XSD + "decimal", XSD + "double", XSD + "boolean"].includes(v.type)
            && /^(?:[+-]?[0-9.eE+-]+|true|false)$/.test(v.value))
            return v.value;
        return JSON.stringify(v.value) + (v.type && v.type !== XSD + "string" ? "^^" + show(v.type) : "");
    }
    throw new Error(`can't write the value ${JSON.stringify(v)}`);
}
function cardinality(min, max) {
    if (min === 1 && max === 1)
        return "";
    if (min === 0 && max === 1)
        return "?";
    if (min === 0 && max === -1)
        return "*";
    if (min === 1 && max === -1)
        return "+";
    return max === -1 ? `{${min},}` : min === max ? `{${min}}` : `{${min},${max}}`;
}
function renderTripleConstraint(tc, show) {
    const card = cardinality(tc.min === undefined ? 1 : tc.min, tc.max === undefined ? 1 : tc.max);
    return `${tc.inverse ? "^" : ""}${show(tc.predicate)} ${render(tc.valueExpr, show)}${card ? " " + card : ""}`;
}
/** the ShExC for the expressions this module and its idioms make (not all of ShExJ) */
function render(expr, show) {
    if (expr === undefined)
        return ".";
    if (typeof expr === "string")
        return "@" + show(expr);
    switch (expr.type) {
        case "NodeConstraint": {
            const parts = [];
            if (expr.nodeKind)
                parts.push(NODE_KINDS[expr.nodeKind]);
            if (expr.datatype)
                parts.push(show(expr.datatype));
            if (expr.values)
                parts.push(`[ ${expr.values.map((v) => renderValue(v, show)).join(" ")} ]`);
            if (parts.length === 0 || Object.keys(expr).some(k => !["type", "nodeKind", "datatype", "values"].includes(k)))
                throw new Error(`can't write the constraint ${JSON.stringify(expr)}`);
            return parts.join(" ");
        }
        case "ShapeOr":
            return expr.shapeExprs.map((e) => render(e, show)).join(" OR ");
        case "Shape": {
            const tcs = !expr.expression ? [] : expr.expression.type === "EachOf" ? expr.expression.expressions : [expr.expression];
            return tcs.length ? `{ ${tcs.map(tc => renderTripleConstraint(tc, show)).join(" ; ")} }` : "{ }";
        }
    }
    throw new Error(`can't write the expression ${JSON.stringify(expr)}`);
}
//# sourceMappingURL=generalize.js.map

/***/ },

/***/ 205
(__unused_webpack_module, exports, __webpack_require__) {

"use strict";

/** Walk reference nodes through a schema and note where they don't fit.
 *
 * The validator says that a node fails, and why in its own terms; what a
 * repair needs is the same fact stated about the schema: *this* constraint
 * wanted one and the node has none, *this* value set doesn't hold what the
 * node has.  So this module walks each node through its shape itself --
 * arcs to the triple constraints that could take them, and down into the
 * shapes their values are sent to -- and asks the validator only the
 * question it can't be wrong about: does this one term satisfy this one
 * value expression?
 *
 * The walk is a model of validation, not validation: where it has to
 * guess (which of two constraints an arc that fits neither was meant for)
 * it takes the one that leaves least to explain.  Nothing rests on its
 * being right, because every repair made from it is checked by validating
 * again.
 */
Object.defineProperty(exports, "__esModule", ({ value: true }));
exports.Observer = void 0;
exports.constraintsOf = constraintsOf;
const generalize_1 = __webpack_require__(743);
const { ShExValidator } = __webpack_require__(179);
const TEMP = "urn:x-shex-repair:value:";
/** how far from fitting a deficit leaves a node: a wrong value is further than one arc too many */
const WEIGHT = { min: 1, max: 1, several: 1, absent: 2, value: 3, unmentioned: 3, opaque: 6 };
const weigh = (deficits) => deficits.reduce((sum, d) => sum + WEIGHT[d.kind], 0);
/** every triple constraint in a triple expression, in order */
function constraintsOf(te, into = []) {
    if (te && typeof te === "object") {
        if (te.type === "TripleConstraint")
            into.push(te);
        for (const sub of te.expressions || [])
            constraintsOf(sub, into);
    }
    return into;
}
class Observer {
    /** `schema` holds every declaration (imports merged in); it is not changed */
    constructor(schema, db, opts = {}) {
        this.db = db;
        this.opts = opts;
        this.decls = new Map();
        this.tempLabels = new Map();
        this.passed = new Map();
        this.memo = new Map();
        this.active = new Set();
        this.ids = new Map();
        // every inline value expression gets a name of its own, so the
        // validator can be asked about it by itself
        const extra = [];
        const seen = new Set();
        const name = (obj) => {
            if (obj === null || typeof obj !== "object" || seen.has(obj))
                return;
            seen.add(obj);
            const label = (expr) => {
                if (!expr || typeof expr !== "object" || this.tempLabels.has(expr))
                    return;
                const id = TEMP + extra.length;
                this.tempLabels.set(expr, id);
                extra.push({ type: "ShapeDecl", id, shapeExpr: expr });
            };
            if (obj.type === "TripleConstraint")
                label(obj.valueExpr);
            // ...and each alternative of an OR, which a value may be meant for
            if (obj.type === "ShapeOr")
                obj.shapeExprs.forEach(label);
            for (const k of Array.isArray(obj) ? obj.keys() : Object.keys(obj))
                if (typeof k !== "string" || k[0] !== "_")
                    name(obj[k]);
        };
        for (const decl of schema.shapes || []) {
            this.decls.set(decl.id, decl);
            name(decl);
        }
        const augmented = Object.assign({}, schema, { shapes: (schema.shapes || []).concat(extra) });
        delete augmented._index;
        this.validator = new ShExValidator(augmented, db, {});
    }
    /** does the validator take `term` for this value expression (a reference, or an expression in the schema) */
    passes(term, valueExpr) {
        if (valueExpr === undefined)
            return true;
        const label = typeof valueExpr === "string" ? valueExpr : this.tempLabels.get(valueExpr);
        if (label === undefined)
            return false;
        let byTerm = this.passed.get(label);
        if (!byTerm)
            this.passed.set(label, byTerm = new Map());
        const key = (0, generalize_1.keyOf)(term);
        let ok = byTerm.get(key);
        if (ok === undefined) {
            try {
                ok = !("errors" in this.validator.validateNodeShapePair(term, label));
            }
            catch (e) {
                ok = false; // a reference to nothing, say
            }
            byTerm.set(key, ok);
        }
        return ok;
    }
    /** does `node` conform to a declared shape (or to START) */
    conforms(node, shape) {
        try {
            const res = this.validator.validateNodeShapePair(node, shape === undefined ? ShExValidator.Start : shape);
            return "errors" in res ? { ok: false } : { ok: true };
        }
        catch (e) {
            return { ok: false, why: String(e && e.message || e).split("\n")[0] };
        }
    }
    /** the shapes a value has to satisfy for a value expression, where they can be found */
    shapesIn(expr, label) {
        const out = { shapes: [], leaves: [], opaque: false };
        const visit = (e, l, depth) => {
            if (depth > 20) {
                out.opaque = true;
                return;
            }
            if (typeof e === "string") {
                const decl = this.decls.get(e);
                if (decl)
                    visit(decl.shapeExpr, e, depth + 1);
                else
                    out.opaque = true;
            }
            else if (!e)
                return;
            else if (e.type === "Shape")
                out.shapes.push({ shape: e, label: l });
            else if (e.type === "ShapeAnd")
                e.shapeExprs.forEach((sub) => visit(sub, l, depth + 1));
            else if (e.type === "NodeConstraint")
                out.leaves.push(e);
            else if (e.type === "ShapeOr") {
                // which alternative a failing value was meant for is anybody's guess,
                // unless only one of them is a shape to look into
                const inner = e.shapeExprs.map((sub) => this.shapesIn(sub, l));
                const withShapes = inner.filter((i) => i.shapes.length);
                if (withShapes.length === 1 && inner.every((i) => !i.opaque))
                    out.shapes.push(...withShapes[0].shapes);
                else if (withShapes.length === 0 && inner.every((i) => !i.opaque))
                    out.leaves.push(e);
                else
                    out.opaque = true;
            }
            else
                out.opaque = true;
        };
        visit(expr, label, 0);
        return out;
    }
    /** the alternatives of a value expression that is an OR (written in place, or declared and referred to) */
    alternativesOf(expr, label, depth = 0) {
        if (typeof expr === "string") {
            const decl = this.decls.get(expr);
            return decl && depth < 20 ? this.alternativesOf(decl.shapeExpr, expr, depth + 1) : null;
        }
        return expr && expr.type === "ShapeOr" ? { exprs: expr.shapeExprs, label } : null;
    }
    /**
     * The deficits that keep `term` from satisfying a constraint's value
     * expression (`ve`: all of it, or the alternative of it being looked at).
     */
    valueDeficits(term, tc, at, ve = tc.valueExpr, depth = 0) {
        const ok = this.passes(term, ve);
        const { shapes, opaque } = ve === undefined ? { shapes: [], opaque: false } : this.shapesIn(ve, at.label);
        // Several alternatives that are shapes to look into: the value is
        // taken to be meant for those it satisfies or, satisfying none, for
        // the one it is nearest to -- of those it has anything for, as with a
        // choice between triple expressions: a node with only an :about was
        // not meant for the alternative that never mentions one.
        const or = opaque && (0, generalize_1.kindOf)(term) !== "literal" && depth < 8 ? this.alternativesOf(ve, at.label) : null;
        if (or) {
            const each = or.exprs.map(alt => ({ alt, evaluation: this.valueDeficits(term, tc, Object.assign({}, at, { label: or.label }), alt, depth + 1) }));
            if (ok) {
                const taken = each.filter(e => this.passes(term, e.alt)).map(e => e.evaluation);
                return { deficits: [], visits: taken.flatMap(e => e.visits), uses: taken.flatMap(e => e.uses) };
            }
            // (one the walk can find no fault with, though the validator did, explains nothing)
            const faulted = each.map(e => e.evaluation).filter(e => e.deficits.length);
            const key = (0, generalize_1.keyOf)(term);
            const has = (e) => e.uses.some(u => u.terms.length > 0 && (0, generalize_1.keyOf)(u.node) === key);
            const meant = faulted.some(has) ? faulted.filter(has) : faulted;
            if (meant.length)
                return meant.reduce((least, e) => weigh(e.deficits) < weigh(least.deficits) ? e : least);
        }
        const evaluations = (0, generalize_1.kindOf)(term) === "literal" ? [] : shapes.map(s => this.evaluate(s.shape, s.label, term));
        const visits = evaluations.flatMap(e => e.visits);
        const uses = evaluations.flatMap(e => e.uses);
        if (ok)
            return { deficits: [], visits, uses }; // looked into for the counts alone
        let deficits = evaluations.flatMap(e => e.deficits);
        if (shapes.length && (0, generalize_1.kindOf)(term) === "literal")
            deficits = [Object.assign({ kind: "value", tc, term }, at)];
        else if (deficits.length === 0)
            deficits = shapes.length || opaque
                ? [Object.assign({ kind: "opaque", tc, term, why: "the validator rejects this value and the walk can't say why" }, at)]
                : [Object.assign({ kind: "value", tc, term }, at)];
        return { deficits, visits, uses };
    }
    growing(shape) {
        return this.opts.grow === true || (this.opts.grow instanceof Set && this.opts.grow.has(shape));
    }
    /** where `node` falls short of `shape`, the Shape object declared (or written inline) under `label` */
    evaluate(shape, label, node) {
        let byNode = this.memo.get(shape);
        if (!byNode)
            this.memo.set(shape, byNode = new Map());
        const key = (0, generalize_1.keyOf)(node);
        const done = byNode.get(key);
        if (done)
            return done;
        if (!this.ids.has(shape))
            this.ids.set(shape, this.ids.size);
        const activeKey = this.ids.get(shape) + " " + key;
        if (this.active.has(activeKey))
            return { deficits: [], visits: [], uses: [] }; // a cycle: assume it comes out
        this.active.add(activeKey);
        const at = { shape, label, node };
        const deficits = [];
        const visits = [at];
        const uses = [];
        const growing = this.growing(shape);
        let neighborhood;
        try {
            // a source that asks only for what a shape mentions is asked for everything when everything matters
            neighborhood = this.db.getNeighborhood(node, label, growing && !shape.closed ? Object.assign({}, shape, { closed: true }) : shape);
        }
        catch (e) {
            this.active.delete(activeKey);
            const failed = { deficits: [Object.assign({ kind: "opaque", why: `no data: ${String(e && e.message || e).split("\n")[0]}` }, at)], visits, uses };
            byNode.set(key, failed);
            return failed;
        }
        const tcs = constraintsOf(shape.expression);
        const extra = new Set(shape.extra || []);
        const arcs = new Map();
        const note = (predicate, inverse, term) => {
            const k = (inverse ? "^" : "") + predicate;
            if (!arcs.has(k))
                arcs.set(k, { predicate, inverse, terms: [] });
            arcs.get(k).terms.push(term);
        };
        for (const q of neighborhood.outgoing || [])
            note(q.predicate.value, false, q.object);
        for (const q of neighborhood.incoming || [])
            note(q.predicate.value, true, q.subject);
        // each arc to the constraint that takes it, or failing that to the one it is nearest to satisfying
        const taken = new Map();
        for (const tc of tcs)
            taken.set(tc, { count: 0, deficits: [], terms: [] });
        for (const { predicate, inverse, terms } of arcs.values()) {
            const candidates = tcs.filter(tc => tc.predicate === predicate && !!tc.inverse === inverse);
            if (candidates.length === 0) {
                if (!inverse && !extra.has(predicate) && (shape.closed || growing))
                    deficits.push(Object.assign({ kind: "unmentioned", predicate, terms, closed: !!shape.closed }, at));
                continue;
            }
            for (const term of terms) {
                const taker = candidates.find(tc => this.passes(term, tc.valueExpr));
                if (taker) {
                    const slot = taken.get(taker);
                    slot.count++;
                    slot.terms.push(term);
                    const within = this.valueDeficits(term, taker, at);
                    visits.push(...within.visits);
                    uses.push(...within.uses);
                    continue;
                }
                if (!inverse && extra.has(predicate))
                    continue; // EXTRA: it needn't match
                let best = null;
                for (const tc of candidates) {
                    const evaluation = this.valueDeficits(term, tc, at);
                    if (best === null || weigh(evaluation.deficits) < weigh(best.evaluation.deficits))
                        best = { tc, evaluation };
                }
                const slot = taken.get(best.tc);
                slot.count++;
                slot.terms.push(term);
                slot.deficits.push(...best.evaluation.deficits);
                visits.push(...best.evaluation.visits);
                uses.push(...best.evaluation.uses);
            }
        }
        const top = shape.expression;
        const alone = !top ? [] : top.type === "TripleConstraint" ? [top]
            : top.type === "EachOf" && top.min === undefined && top.max === undefined ? top.expressions.filter((te) => te && te.type === "TripleConstraint")
                : [];
        for (const tc of tcs)
            uses.push(Object.assign({
                tc, terms: taken.get(tc).terms,
                plain: alone.includes(tc) && tcs.filter(other => other.predicate === tc.predicate && !!other.inverse === !!tc.inverse).length === 1,
            }, at));
        const walk = (te) => {
            if (!te || typeof te !== "object")
                return { deficits: [], present: false };
            const min = te.min === undefined ? 1 : te.min, max = te.max === undefined ? 1 : te.max;
            if (te.type === "TripleConstraint") {
                const slot = taken.get(te);
                const found = slot.deficits.slice();
                if (slot.count < min)
                    found.push(Object.assign({ kind: "min", tc: te, have: slot.count }, at));
                if (max !== -1 && slot.count > max)
                    found.push(Object.assign({ kind: "max", tc: te, have: slot.count }, at));
                return { deficits: found, present: slot.count > 0 };
            }
            const parts = (te.expressions || []).map(walk);
            const present = parts.some(p => p.present);
            if (te.type === "EachOf")
                return { deficits: !present && min === 0 ? [] : parts.flatMap(p => p.deficits), present };
            // OneOf
            const here = parts.filter(p => p.present);
            if (here.length === 0)
                return { deficits: min === 0 || parts.some(p => p.deficits.length === 0) ? [] : [Object.assign({ kind: "absent", group: te }, at)],
                    present };
            if (here.some(p => p.deficits.length === 0)) {
                if (here.length > 1 && max === 1)
                    return { deficits: [Object.assign({ kind: "several", group: te }, at)], present };
                // a group that may match again takes every alternative that is there: each has to be right
                return { deficits: here.flatMap(p => p.deficits), present };
            }
            return { deficits: here.reduce((least, p) => weigh(p.deficits) < weigh(least.deficits) ? p : least).deficits, present };
        };
        deficits.push(...walk(shape.expression).deficits);
        this.active.delete(activeKey);
        const evaluation = { deficits, visits, uses };
        byNode.set(key, evaluation);
        return evaluation;
    }
    /** the Shape objects a declared label (or START) sends a node to */
    shapesFor(schema, label) {
        const expr = label === undefined ? schema.start : label;
        if (expr === undefined)
            return { shapes: [], opaque: true };
        const found = this.shapesIn(expr, typeof expr === "string" ? expr : "START");
        return { shapes: found.shapes, opaque: found.opaque };
    }
}
exports.Observer = Observer;
//# sourceMappingURL=observe.js.map

/***/ },

/***/ 192
(__unused_webpack_module, exports, __webpack_require__) {

"use strict";

/** Repair a schema against reference data.
 *
 * Given a schema, a data source and nodes that ought to conform, propose
 * the smallest loosenings of the schema that would let them: a constraint
 * made optional, a value set widened, a group allowed to be absent, a
 * property the schema never mentions given a constraint.  Each proposal
 * says what in the data it rests on -- "0 of 20 nodes have this" reads
 * differently from "19 of 20" -- and is a text edit, so the author's
 * layout and comments survive.
 *
 * Proposals are applied a round at a time and the nodes validated again:
 * a node that fails for three reasons shows the second only once the
 * first is out of the way.  The result of each round is linted, and a
 * proposal that would make the schema worse by the linter's lights -- an
 * unsatisfiable expression, a reference to nothing -- is dropped.
 *
 * Two things it does only when asked.  `editImports`: a failure in a
 * shape the schema imports is repaired in the imported document, and the
 * changed documents come back beside the schema.  `tighten`: once the
 * nodes conform, what every one of them bears out is written in -- an
 * optional constraint every node has is required, `.` becomes the
 * datatype every value had -- under the same check, that no node that
 * conformed stops.
 *
 * And two ways of going about it differently.  `commentOut`: a value
 * expression a node doesn't fit is not widened but put in a comment, with
 * `.` in its place (`:p .` and then, in a block comment, `FIXME repair:
 * was xsd:integer`), and a cardinality that was changed says what it was,
 * so that everything repaired is something to search for and decide about.  `inlineImports`:
 * a failure in an imported shape is repaired in a copy of the shape
 * written where the schema refers to it; asked for both, the copy is what
 * is written, and `editImports` is left what the schema doesn't refer to.
 */
Object.defineProperty(exports, "__esModule", ({ value: true }));
exports.NO_TRIPLES = exports.RepairError = exports.FLAG = void 0;
exports.repair = repair;
exports.conformance = conformance;
const observe_1 = __webpack_require__(205);
const generalize_1 = __webpack_require__(743);
const Lint = __webpack_require__(360);
const ShExTerm = __webpack_require__(811);
/** what every comment this module writes into a schema starts with */
exports.FLAG = "FIXME repair:";
/** a comment that can stand anywhere in a line */
const flagged = (said) => `/* ${exports.FLAG} ${said.replace(/\*\//g, "* /")} */`;
class RepairError extends Error {
    constructor(message, findings = []) {
        super(message);
        this.findings = findings;
    }
}
exports.RepairError = RepairError;
const XSD = "http://www.w3.org/2001/XMLSchema#";
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
/** why a reference node that the data says nothing of doesn't conform (NodeStatus.why) */
exports.NO_TRIPLES = "no triples in the data";
const toTerm = (node) => typeof node === "string" ? ShExTerm.ld2RdfJsTerm(node) : node;
const plural = (n, one, many = one + "s") => n === 1 ? one : many;
class Repairer {
    constructor(db, nodes, opts) {
        this.db = db;
        this.opts = opts;
        /** reference nodes the data says nothing of: not evidence of anything (see the constructor) */
        this.absent = [];
        /** labels whose shapes were started here, and so are still being written */
        this.growLabels = new Set();
        this.idioms = opts.idioms || [];
        this.using = opts.linter || Lint.linter();
        this.lintOpts = Object.assign({}, opts.lint, { url: opts.url });
        // A node with no triples at all is a node the data doesn't have -- a
        // misspelt IRI, the wrong data -- and not one whose every property is
        // missing.  Taken as evidence it "conforms" once everything is optional,
        // which is a repair nobody wants.  So it is set aside, and reported as
        // failing for want of data.
        this.terms = [];
        for (const n of nodes) {
            const term = toTerm(n.node);
            if (this.hasData(term))
                this.terms.push({ term, shape: n.shape });
            else
                this.absent.push({ node: (0, generalize_1.keyOf)(term), shape: n.shape, conformant: false, why: exports.NO_TRIPLES });
        }
        if (this.terms.length === 0)
            throw new RepairError(nodes.length === 1
                ? `the reference node ${(0, generalize_1.keyOf)(toTerm(nodes[0].node))} has no triples in the data: nothing to repair against`
                : `none of the ${nodes.length} reference nodes has any triples in the data: nothing to repair against`);
    }
    /** does the data say anything of this node?  A literal is its own data. */
    hasData(term) {
        if (term.termType === "Literal")
            return true;
        try {
            const neighborhood = this.db.getNeighborhood(term, undefined, { type: "Shape", closed: true }) || {};
            return (neighborhood.outgoing || []).length + (neighborhood.incoming || []).length > 0;
        }
        catch (e) {
            return true; // a source that can't be asked: the walk says so, in its own words
        }
    }
    /** can this import be edited: it came with its text, and its schema knows where things are in it */
    editable(imp) {
        return !!this.opts.editImports && typeof imp.text === "string" && !!imp.schema && !!imp.schema._exprLocations;
    }
    parse(text) {
        return Lint.parseShExC(text, this.opts.url);
    }
    /** how bad the linter finds a text: what a repair must not add to */
    lintBad(text, imported) {
        const bad = (findings) => findings.filter(f => f.severity === "error" || f.rule === "unsatisfiable").length;
        let n = bad(this.using.lint(text, Object.assign({}, this.lintOpts, { imported })).findings);
        // the imports that may be edited are answerable too
        for (const imp of imported)
            if (this.editable(imp))
                n += bad(this.using.lint(imp.text, Object.assign({}, this.opts.lint, { url: imp.url, imported: imported.filter(i => i !== imp) })).findings);
        return n;
    }
    /** what is needed to write into a document: where its prefixes go, and which it lacks */
    doc(url, text, schema, source) {
        // prefixes: the document's, and those idioms like to write with; the
        // second kind is declared when used
        const offered = {};
        const own = schema._prefixes || {};
        for (const [prefix, ns] of Object.entries(Object.assign({ xsd: XSD, rdf: RDF }, ...this.idioms.map(i => i.prefixes || {}))))
            if (!(prefix in own) && !Object.values(own).includes(ns))
                offered[prefix] = ns;
        const showAll = Lint.shower(Object.assign({}, offered, own), schema._base || url || this.opts.url);
        const directives = source.tokens.filter((t, i, all) => t.kind === "iri" && i >= 2 && all[i - 1].kind === "pname" && /^prefix$/i.test(all[i - 2].text));
        const lastPrefix = directives[directives.length - 1];
        const prefixAt = lastPrefix ? (text.indexOf("\n", lastPrefix.end) === -1 ? text.length : text.indexOf("\n", lastPrefix.end) + 1) : 0;
        const writer = (more) => {
            const all = Object.assign({}, offered);
            for (const [prefix, ns] of Object.entries(more || {}))
                if (!(prefix in own) && !(prefix in all) && !Object.values(own).includes(ns) && !Object.values(all).includes(ns))
                    all[prefix] = ns;
            const showWith = more ? Lint.shower(Object.assign({}, all, own), schema._base || url || this.opts.url) : showAll;
            const used = new Set();
            return {
                show: iri => {
                    const s = showWith(iri);
                    const m = /^([^<:]*):/.exec(s);
                    if (m && m[1] in all)
                        used.add(m[1]);
                    return s;
                },
                edits: () => [...used].sort().map(prefix => ({
                    start: prefixAt, end: prefixAt,
                    newText: (prefixAt === text.length && text !== "" && !text.endsWith("\n") ? "\n" : "") + `PREFIX ${prefix}: <${all[prefix]}>\n`,
                })),
            };
        };
        return { url, text, source, show: writer().show, writer };
    }
    /** Make the text something to work on: parsing, and with a declaration for every shape asked about. */
    prepare(text, trail) {
        const preliminary = [];
        let schema;
        try {
            schema = this.parse(text);
        }
        catch (e) {
            const fixed = Lint.fixWith(this.using, text, Object.assign({ only: ["syntax"], trail }, this.lintOpts));
            text = fixed.text;
            preliminary.push(...fixed.applied);
            try {
                schema = this.parse(text);
            }
            catch (again) {
                throw new RepairError("the schema doesn't parse, and the linter can't make it", fixed.remaining.filter((f) => f.rule === "syntax"));
            }
        }
        const declared = new Set((schema.shapes || []).map((d) => d.id));
        for (const imp of this.opts.imported || [])
            for (const d of imp.schema.shapes || [])
                declared.add(d.id);
        const show = Lint.shower(schema._prefixes, schema._base || this.opts.url);
        let added = "";
        const started = [];
        const start = (label) => {
            declared.add(label);
            this.growLabels.add(label);
            added += `\n${show(label)} {\n}\n`;
            started.push({ rule: "repair/new-shape", severity: "info", message: `${show(label)} is not declared: started from nothing` });
        };
        for (const { shape } of this.terms) {
            if (shape !== undefined) {
                if (!declared.has(shape))
                    start(shape);
            }
            else if (schema.start === undefined) {
                if (declared.size > 0 && !this.growLabels.size)
                    throw new RepairError("the schema has no start: say which shape the reference nodes are to conform to");
                const label = new URL("Shape", schema._base || this.opts.url || "http://a.example/").href;
                if (!declared.has(label)) {
                    added = `\nstart = @${show(label)}\n` + added;
                    start(label);
                }
                for (const t of this.terms)
                    if (t.shape === undefined)
                        t.shape = label;
            }
        }
        if (added) {
            const edit = {
                start: text.replace(/\s*$/, "").length, end: text.length,
                newText: (text.trim() === "" ? "" : "\n") + added.replace(/^\n/, text.trim() === "" ? "" : "\n"),
            };
            text = trail.step(started.map(by => ({ by, edits: [edit] })));
            preliminary.push(...started);
        }
        return { text, preliminary };
    }
    /** Validate the reference nodes and say what would let the failing ones through. */
    analyze(text, round, imported) {
        const schema = this.parse(text);
        const source = new Lint.SchemaSource(text, schema, this.opts.url);
        const merged = Lint.mergeImports(schema, imported);
        const growShapes = new Set();
        const observer = new observe_1.Observer(merged, this.db, { grow: this.opts.grow ? true : growShapes });
        for (const label of this.growLabels)
            for (const s of observer.shapesFor(merged, label).shapes)
                growShapes.add(s.shape);
        const main = this.doc(undefined, text, schema, source);
        // the `|`s that, for want of parentheses, divide a whole shape: the linter's finding, and its fix where it has one
        const looseBars = this.using.lint(text, Object.assign({}, this.lintOpts, { imported })).findings
            .filter((f) => f.rule === "unparenthesized-alternative" && !!f.range);
        const docs = [main].concat(imported.filter(imp => this.editable(imp))
            .map(imp => this.doc(imp.url, imp.text, imp.schema, new Lint.SchemaSource(imp.text, imp.schema, imp.url))));
        /** the document a constraint or shape is written in, if it is one that can be edited */
        const docOf = (o) => docs.find(d => d.source.constraint(o) !== null || d.source.shapeExpr(o) !== null) || null;
        const show = main.show;
        const status = [];
        const deficits = new Set();
        const visited = new Map();
        /** what the nodes that conform gave each constraint: for tightening */
        const uses = new Map();
        /** the constraints of a shape that a node that fails has arcs for: which side of a `|` it is on */
        const present = new Map();
        for (const { term, shape } of this.terms) {
            const verdict = observer.conforms(term, shape);
            status.push(Object.assign({ node: (0, generalize_1.keyOf)(term), shape, conformant: verdict.ok }, verdict.why ? { why: verdict.why } : {}));
            const found = observer.shapesFor(merged, shape);
            for (const s of found.shapes) {
                const evaluation = observer.evaluate(s.shape, s.label, term);
                for (const v of evaluation.visits) {
                    if (!visited.has(v.shape))
                        visited.set(v.shape, new Set());
                    visited.get(v.shape).add((0, generalize_1.keyOf)(v.node));
                }
                if (!verdict.ok)
                    for (const u of evaluation.uses) {
                        if (u.terms.length === 0)
                            continue;
                        if (!present.has(u.shape))
                            present.set(u.shape, new Map());
                        const byNode = present.get(u.shape);
                        if (!byNode.has((0, generalize_1.keyOf)(u.node)))
                            byNode.set((0, generalize_1.keyOf)(u.node), { node: u.node, label: u.label, tcs: new Set() });
                        byNode.get((0, generalize_1.keyOf)(u.node)).tcs.add(u.tc);
                    }
                // a node that conforms has nothing to repair; it may still have properties to write constraints for
                for (const d of evaluation.deficits)
                    if (!verdict.ok || (d.kind === "unmentioned" && !d.closed))
                        deficits.add(d);
                if (verdict.ok && this.opts.tighten && evaluation.deficits.every(d => d.kind === "unmentioned"))
                    for (const u of evaluation.uses) {
                        if (!uses.has(u.tc))
                            uses.set(u.tc, new Map());
                        uses.get(u.tc).set((0, generalize_1.keyOf)(u.node), u);
                    }
            }
        }
        // the same complaint from many nodes is one proposal
        const groups = new Map();
        const ids = new Map();
        const id = (o) => {
            if (!ids.has(o))
                ids.set(o, ids.size);
            return ids.get(o);
        };
        for (const d of deficits) {
            const key = d.kind === "min" || d.kind === "max" ? `2 cardinality ${id(d.tc)}`
                : d.kind === "value" ? `1 value ${id(d.tc)}`
                    : d.kind === "absent" || d.kind === "several" ? `3 ${d.kind} ${id(d.group)}`
                        : d.kind === "unmentioned" ? `4 add ${id(d.shape)} ${d.predicate}`
                            : `5 opaque ${id(d.shape)} ${d.tc ? id(d.tc) : ""}`;
            if (!groups.has(key))
                groups.set(key, []);
            groups.get(key).push(d);
        }
        const proposals = [];
        const unexplained = [];
        const nodesOf = (items) => [...new Set(items.map(d => (0, generalize_1.keyOf)(d.node)))];
        const evidenceOf = (items) => {
            const nodes = nodesOf(items);
            return { failing: nodes.length, of: visited.get(items[0].shape).size, examples: nodes.slice(0, 3) };
        };
        const tally = (e) => e.failing === e.of
            ? (e.of === 1 ? "the node" : e.of === 2 ? "both nodes" : `all ${e.of} nodes`)
            : `${e.failing} of ${e.of} nodes`;
        /** the verb that goes with tally(): "1 of 4 nodes has", "the node has", "all 4 nodes have" */
        const verb = (e, one, many) => plural(e.failing, one, many);
        const propose = (rule, items, doc, range, message, title, edits) => {
            proposals.push(Object.assign({
                rule, severity: "info", message, shape: items[0].label, evidence: evidenceOf(items),
                fixes: [{ title, edits, changesMeaning: true }], round,
            }, range ? { range, location: doc.source.location(range) } : {}, doc.url === undefined ? {} : { document: doc.url }));
        };
        const cannot = (items, message) => {
            unexplained.push({ rule: "repair/unexplained", severity: "warning", message, shape: items[0].label, evidence: evidenceOf(items) });
        };
        const head = (tc) => (tc.inverse ? "^" : "") + show(tc.predicate);
        // ---- a failure in a shape the schema imports, in a document that isn't being edited (or is, and a copy was asked for)
        /** the import that declares `label`, when it isn't one being edited -- or is, and a copy in place was asked for too */
        const importOf = (label) => imported.find(imp => (this.opts.inlineImports || !docs.some(d => d.url === imp.url))
            && (imp.schema.shapes || []).some((d) => d.id === label)) || null;
        /**
         * Where the schema refers to an imported shape: to `label` itself or,
         * when it is only reached through other imported shapes, to the one of
         * those the schema does refer to.
         */
        const sitesFor = (label) => {
            const seen = new Set([label]);
            for (const queue = [label]; queue.length;) {
                const l = queue.shift();
                const imp = importOf(l);
                // (a shape the reference nodes are sent straight to is not reached through anything the schema says)
                if (!imp || this.terms.some(t => t.shape === l))
                    continue;
                const sites = main.source.references(l).filter((r) => text[r[0]] === "@");
                if (sites.length)
                    return { label: l, imp, sites };
                for (const other of imported)
                    for (const decl of other.schema.shapes || [])
                        if (!seen.has(decl.id) && refersTo(decl.shapeExpr, l)) {
                            seen.add(decl.id);
                            queue.push(decl.id);
                        }
            }
            return null;
        };
        const elsewhereDone = new Set();
        /** inlineImports: a copy of the imported shape where the schema refers to it, to be repaired there */
        const inline = (items) => {
            const found = sitesFor(items[0].label);
            if (!found)
                return false;
            if (elsewhereDone.has(found.label))
                return true; // one proposal, however many faults the nodes find in it
            const w = main.writer(found.imp.schema._prefixes || {});
            const edits = [];
            for (const site of found.sites) {
                const indent = /^[ \t]*/.exec(text.slice(text.lastIndexOf("\n", site[0] - 1) + 1))[0];
                const written = transplant(found.imp, found.label, w.show, indent);
                if (written === null)
                    return false;
                edits.push({ start: site[0], end: site[1], newText: `${flagged("inlined " + text.slice(site[0], site[1]))} ${written}` });
            }
            elsewhereDone.add(found.label);
            const evidence = evidenceOf(items);
            propose("repair/inline-import", items, main, found.sites[0], `${tally(evidence)} ${verb(evidence, "fails", "fail")} in ${show(found.label)}, which the schema imports`
                + (found.label === items[0].label ? "" : ` (on the way to ${show(items[0].label)})`) + ": written in place, it can be repaired here", `write ${show(found.label)} in place`, edits.concat(w.edits()));
            return true;
        };
        /** commentOut: the reference to the imported shape, commented out */
        const commentOutReference = (items) => {
            const found = sitesFor(items[0].label);
            if (!found)
                return false;
            if (elsewhereDone.has(found.label))
                return true;
            // only where the reference is all there is to a constraint's value
            const edits = [];
            Lint.walk(schema, (tc) => {
                if (tc.type !== "TripleConstraint" || tc.valueExpr !== found.label)
                    return;
                const parts = main.source.constraintParts(tc);
                if (parts && parts.value)
                    edits.push({ start: parts.value[0], end: parts.value[1], newText: `. ${flagged("was " + main.source.slice(parts.value))}` });
            });
            if (edits.length === 0)
                return false;
            elsewhereDone.add(found.label);
            const evidence = evidenceOf(items);
            propose("repair/comment-out", items, main, [edits[0].start, edits[0].end], `${tally(evidence)} ${verb(evidence, "fails", "fail")} in ${show(found.label)}, which the schema imports`, `comment out the reference to ${show(found.label)}`, edits);
            return true;
        };
        /** a failure where nothing can be edited: taken up where the schema refers to it, if that was asked for; else reported */
        const elsewhere = (items, message) => {
            if (this.opts.inlineImports && inline(items))
                return;
            if (this.opts.commentOut && commentOutReference(items))
                return;
            cannot(items, message);
        };
        // ---- a `|` that, for want of parentheses, divides a whole shape, with
        // one node's arcs on both sides of it.  The node says the `|` was meant
        // for less.  Where the linter can say which two things it chose between
        // (its fix), that; where it can't, the data has said all there is to
        // say, and the narrowest reading is taken: a choice between what stands
        // right beside the bar.  What the nodes lack or have wrong inside the
        // bar's reach is an artefact of the shape being cut in two there, and
        // is looked at again next round, when it isn't.
        const settling = [];
        const placed = new Set();
        for (const [shape, byNode] of present) {
            const group = shape.expression;
            if (!group || group.type !== "OneOf" || docOf((0, observe_1.constraintsOf)(group)[0]) !== main)
                continue;
            const extent = groupExtent(main.source, group);
            if (!extent || extent.close)
                continue;
            const alternatives = group.expressions;
            const sides = alternatives.map(alt => new Set((0, observe_1.constraintsOf)(alt)));
            const on = (tcs, from, to) => sides.slice(from, to).some(side => [...tcs].some(tc => side.has(tc)));
            const bars = barsBetween(main.source, group, looseBars).map(({ bar, i }) => {
                const items = [...byNode.values()].filter(n => on(n.tcs, 0, i + 1) && on(n.tcs, i + 1, alternatives.length))
                    .map(n => ({ kind: "several", group, shape, label: n.label, node: n.node }));
                return { bar, i, items };
            }).filter(b => b.items.length);
            if (bars.length === 0)
                continue;
            placed.add(group);
            settling.push({ doc: main, range: extent.range });
            const predicates = [...new Set((0, observe_1.constraintsOf)(group).map(head))];
            const what = `${predicates.slice(0, 4).join(", ")}${predicates.length > 4 ? ", …" : ""}`;
            /** a `;` list written straight beside a bar, with no parentheses of its own */
            const loose = (alt) => alt.type === "EachOf" && !groupExtent(main.source, alt).close;
            const beside = (i, last) => loose(alternatives[i]) ? alternatives[i].expressions[last ? alternatives[i].expressions.length - 1 : 0] : alternatives[i];
            const name = (te) => te.type === "TripleConstraint" ? head(te) : "( … )";
            for (let b = 0; b < bars.length; ++b) {
                const { bar, i, items } = bars[b];
                const evidence = evidenceOf(items);
                const says = `${tally(evidence)} ${verb(evidence, "has", "have")} arcs on both sides of this \`|\`, which divides the whole shape (${what})`;
                if (bar.fixes && bar.fixes.length) {
                    propose("repair/parenthesize-alternative", items, main, bar.range, says, bar.fixes[0].title, bar.fixes[0].edits);
                    continue;
                }
                // the run of bars from this one that share what stands between them
                const run = [bars[b]];
                while (b + 1 < bars.length && bars[b + 1].i === run[run.length - 1].i + 1 && !loose(alternatives[bars[b + 1].i])
                    && !(bars[b + 1].bar.fixes && bars[b + 1].bar.fixes.length))
                    run.push(bars[++b]);
                const parts = [beside(i, true)].concat(run.map(r => beside(r.i + 1, false)));
                const ranges = parts.map(te => wholeExtent(main.source, te));
                if (ranges.some(r => r === null)) {
                    cannot(items, `${says}: parenthesize the alternatives it was meant to choose between (${lines(run.map(r => r.bar))})`);
                    continue;
                }
                const edits = [{ start: ranges[0][0], end: ranges[0][0], newText: "( " }];
                run.forEach((r, n) => {
                    // a `;` between an alternative and the bar after it goes: `( a | b )` needs none there
                    const after = main.source.after(ranges[n][1]);
                    if (after && after.kind === "punct" && after.text === ";" && after.start < r.bar.range[0])
                        edits.push({ start: ranges[n][1], end: after.end, newText: "" });
                });
                const end = ranges[ranges.length - 1][1];
                edits.push({ start: end, end, newText: " )" + (this.opts.commentOut ? " " + flagged("the `|` divided the whole shape") : "") });
                const all = run.flatMap(r => r.items);
                propose("repair/parenthesize-alternative", [...new Map(all.map(d => [(0, generalize_1.keyOf)(d.node), d])).values()], main, bar.range, `${says}; nothing says how far it was meant to reach, so it is read as a choice between what stands beside it`, `parenthesize ${parts.map(name).join(" | ")}`, edits);
            }
        }
        const unsettled = (tc) => {
            const doc = docOf(tc);
            const range = doc && doc.source.constraint(tc);
            return !!range && settling.some(s => s.doc === doc && range[0] >= s.range[0] && range[1] <= s.range[1]);
        };
        for (const key of [...groups.keys()].sort()) {
            const items = groups.get(key);
            const first = items[0];
            const evidence = evidenceOf(items);
            if ((first.kind === "min" || first.kind === "max" || first.kind === "value") && unsettled(first.tc))
                continue;
            if ((first.kind === "absent" || first.kind === "several") && (placed.has(first.group) || unsettled((0, observe_1.constraintsOf)(first.group)[0])))
                continue;
            // a failure in an import that is being edited, where a copy in place was asked for too: the copy
            if (this.opts.inlineImports && first.kind !== "unmentioned" && importOf(first.label) && inline(items))
                continue;
            switch (first.kind) {
                case "min":
                case "max": {
                    const tc = first.tc;
                    const mins = items.filter(d => d.kind === "min").map(d => d.have);
                    const maxs = items.filter(d => d.kind === "max").map(d => d.have);
                    const min = tc.min === undefined ? 1 : tc.min, max = tc.max === undefined ? 1 : tc.max;
                    const newMin = mins.length ? Math.min(...mins) : min, newMax = maxs.length ? -1 : max;
                    const doc = docOf(tc);
                    const edit = doc && doc.source.setCardinality(tc, newMin, newMax);
                    if (!doc || !edit) {
                        elsewhere(items, `${tally(evidence)} ${verb(evidence, "has", "have")} ${mins.length ? "too few" : "too many"} ${head(tc)} for an imported shape`);
                        break;
                    }
                    if (this.opts.commentOut) // what it was, beside what it is now
                        edit.newText += ` ${flagged("was " + (Lint.cardinalityText(min, max) || "exactly one"))}`;
                    const says = [];
                    if (mins.length) {
                        const lacking = nodesOf(items.filter(d => d.kind === "min")).length;
                        says.push(`${tally({ failing: lacking, of: evidence.of })} ${verb({ failing: lacking, of: evidence.of }, "has", "have")} `
                            + `${newMin === 0 ? "no" : "only " + newMin} ${head(tc)}` + (min > 1 ? ` (${min} required)` : ""));
                    }
                    if (maxs.length) {
                        const over = nodesOf(items.filter(d => d.kind === "max")).length;
                        says.push(`${tally({ failing: over, of: evidence.of })} ${verb({ failing: over, of: evidence.of }, "has", "have")} `
                            + `more than ${max} ${head(tc)} (as many as ${Math.max(...maxs)})`);
                    }
                    const title = newMin === 0 && newMax === 1 ? `make ${head(tc)} optional`
                        : newMin === 0 && newMax === -1 ? `allow any number of ${head(tc)}`
                            : newMax === -1 ? `allow more than ${max === 1 ? "one" : max} ${head(tc)}`
                                : `allow ${Lint.cardinalityText(newMin, newMax) || "exactly one"} ${head(tc)}`;
                    propose("repair/cardinality", items, doc, doc.source.constraint(tc), says.join("; "), title, [edit]);
                    break;
                }
                case "value": {
                    const tc = first.tc;
                    const terms = items.map(d => d.term);
                    const doc = docOf(tc);
                    const parts = doc && doc.source.constraintParts(tc);
                    if (!doc || !parts || !parts.value) {
                        elsewhere(items, `${tally(evidence)} ${verb(evidence, "has", "have")} a ${head(tc)} that an imported shape doesn't admit`);
                        break;
                    }
                    const w = doc.writer();
                    const ctx = { predicate: tc.predicate, inverse: !!tc.inverse, nodes: evidence.of, depth: 0, path: [] };
                    const old = tc.valueExpr;
                    const plainSet = (e) => e && e.type === "NodeConstraint" && Array.isArray(e.values) && Object.keys(e).length === 2;
                    const unique = [...new Map(terms.map(t => [(0, generalize_1.keyOf)(t), t])).values()];
                    // a list somebody wrote out is a list to add to, while what is to be added is a handful
                    const listed = plainSet(old) && old.values.every((v) => typeof v === "string" || typeof v.value === "string")
                        && unique.length <= 5 && unique.every(t => (0, generalize_1.kindOf)(t) !== "bnode");
                    const wider = listed ? { type: "NodeConstraint", values: unique.map(ShExTerm.rdfJsTerm2Ld) } : (0, generalize_1.generalize)(terms, ctx, this.idioms);
                    const was = doc.source.slice(parts.value);
                    const some = unique.slice(0, 3)
                        .map(t => (0, generalize_1.kindOf)(t) === "iri" ? show(t.value) : (0, generalize_1.kindOf)(t) === "bnode" ? "a blank node" : JSON.stringify(t.value));
                    let edits, title, rule = "repair/value";
                    if (this.opts.commentOut) {
                        // not widened: anything, and what it was for somebody to decide about
                        edits = [{ start: parts.value[0], end: parts.value[1], newText: `. ${flagged("was " + was)}` }];
                        title = `comment out what ${head(tc)} has to be`;
                        rule = "repair/comment-out";
                    }
                    else if (wider !== undefined && plainSet(old) && plainSet(wider) && was.endsWith("]")) {
                        // one value set, not two
                        const more = (0, generalize_1.render)(wider, w.show).replace(/^\[ /, "").replace(/ \]$/, "");
                        edits = [{ start: parts.value[1] - 1, end: parts.value[1] - 1, newText: (/\s$/.test(was.slice(0, -1)) ? "" : " ") + more + " " }];
                        title = `add ${more} to the values of ${head(tc)}`;
                    }
                    else if (wider === undefined) {
                        edits = [{ start: parts.value[0], end: parts.value[1], newText: "." }];
                        title = `let ${head(tc)} be anything`;
                    }
                    else {
                        const more = (0, generalize_1.render)(wider, w.show);
                        edits = [{ start: parts.value[1], end: parts.value[1], newText: " OR " + more }];
                        title = `let ${head(tc)} also be ${more}`;
                    }
                    propose(rule, items, doc, parts.value, `${tally(evidence)} ${verb(evidence, "has", "have")} a ${head(tc)} that \`${was.replace(/\s+/g, " ")}\` doesn't admit: ${some.join(", ")}`
                        + (unique.length > some.length ? ", …" : ""), title, edits.concat(w.edits()));
                    break;
                }
                case "absent":
                case "several": {
                    const group = first.group;
                    const doc = docOf((0, observe_1.constraintsOf)(group)[0]);
                    const extent = doc && groupExtent(doc.source, group);
                    if (!doc || !extent) {
                        elsewhere(items, `${tally(evidence)} ${verb(evidence, "doesn't", "don't")} fit a group of alternatives in an imported shape`);
                        break;
                    }
                    const predicates = [...new Set((0, observe_1.constraintsOf)(group).map(head))];
                    const what = `${predicates.slice(0, 4).join(", ")}${predicates.length > 4 ? ", …" : ""}`;
                    const min = group.min === undefined ? 1 : group.min, max = group.max === undefined ? 1 : group.max;
                    const [newMin, newMax] = first.kind === "absent" ? [0, max] : [min, -1];
                    const card = Lint.cardinalityText(newMin, newMax);
                    let edits;
                    if (extent.close) {
                        const after = doc.source.after(extent.close.end);
                        const has = after && (after.kind === "range" || (after.kind === "punct" && ["?", "*", "+"].includes(after.text)));
                        edits = [has ? { start: after.start, end: after.end, newText: card } : { start: extent.close.end, end: extent.close.end, newText: " " + card }];
                    }
                    else
                        edits = [{ start: extent.range[0], end: extent.range[0], newText: "( " }, { start: extent.range[1], end: extent.range[1], newText: ` ) ${card}` }];
                    if (first.kind === "absent")
                        propose("repair/optional-group", items, doc, extent.range, `${tally(evidence)} ${verb(evidence, "has", "have")} none of the alternatives (${what})`, "make the group optional", edits);
                    else
                        propose("repair/repeated-group", items, doc, extent.range, `${tally(evidence)} ${verb(evidence, "has", "have")} arcs for more than one of the alternatives (${what})`, "let the group match more than once", edits);
                    break;
                }
                case "unmentioned": {
                    const ctx = { predicate: first.predicate, nodes: evidence.of, depth: 0, path: [] };
                    if (!first.closed && this.idioms.some(i => i.skipPredicate && i.skipPredicate(first.predicate, ctx)))
                        break;
                    const doc = docOf(first.shape);
                    const w = (doc || main).writer();
                    const tc = this.growConstraint(first.predicate, items.map(d => d.terms), evidence.of, 0, [], first.label);
                    const edits = doc && appendConstraint(doc.source, first.shape, (0, generalize_1.renderTripleConstraint)(tc, w.show));
                    if (!doc || !edits) {
                        elsewhere(items, `${tally(evidence)} ${verb(evidence, "has", "have")} a ${show(first.predicate)} that an imported CLOSED shape doesn't allow`);
                        break;
                    }
                    propose("repair/add-constraint", items, doc, doc.source.shapeExpr(first.shape), `${tally(evidence)} ${verb(evidence, "has", "have")} ${show(first.predicate)}, `
                        + (first.closed ? "which the CLOSED shape doesn't allow" : "which the shape says nothing about"), `add ${(0, generalize_1.renderTripleConstraint)(tc, show)}`, edits.concat(w.edits()));
                    break;
                }
                case "opaque":
                    cannot(items, `${tally(evidence)} ${verb(evidence, "fails", "fail")}`
                        + (first.tc ? ` at ${head(first.tc)}` : "") + `: ${first.why}`);
                    break;
            }
        }
        const tightenings = this.opts.tighten ? this.tightenings(uses, docOf, show, round) : [];
        return { schema, source, status, proposals, tightenings, unexplained,
            deficits: [...deficits].filter(d => d.kind !== "unmentioned" || d.closed).length };
    }
    /**
     * What every conforming node bears out and the schema doesn't yet say.
     * Only constraints that stand by themselves in their shape are looked
     * at (see Use.plain): of the others, what a node has says how its arcs
     * were dealt out, not what the constraint should be.
     */
    tightenings(uses, docOf, show, round) {
        const out = [];
        const enough = this.opts.tightenMin === undefined ? 3 : this.opts.tightenMin;
        for (const [tc, byNode] of uses) {
            const all = [...byNode.values()];
            if (all.length < enough || !all.every(u => u.plain))
                continue;
            const doc = docOf(tc);
            const parts = doc && doc.source.constraintParts(tc);
            if (!doc || !parts)
                continue;
            const head = (tc.inverse ? "^" : "") + show(tc.predicate);
            const every = all.length === 2 ? "both nodes" : `all ${all.length} nodes`;
            const evidence = { failing: 0, of: all.length };
            const at = { range: parts.range, location: doc.source.location(parts.range) };
            const base = { severity: "info", shape: all[0].label, evidence, round };
            const where = doc.url === undefined ? {} : { document: doc.url };
            const counts = all.map(u => u.terms.length);
            const min = tc.min === undefined ? 1 : tc.min, max = tc.max === undefined ? 1 : tc.max;
            const newMin = min === 0 && Math.min(...counts) >= 1 ? 1 : min;
            // "none repeats it" of a property hardly any node has is no finding
            const newMax = max === -1 && Math.max(...counts) <= 1 && counts.filter(c => c > 0).length >= enough ? 1 : max;
            if (newMin !== min || newMax !== max) {
                const edit = doc.source.setCardinality(tc, newMin, newMax);
                const says = [newMin !== min ? `${every} have ${head}` : "", newMax !== max ? `${newMin !== min ? "and none" : "none of " + all.length + " nodes"} has more than one` : ""]
                    .filter(x => x).join(", ");
                const title = newMin !== min && newMax !== max ? `require exactly one ${head}`
                    : newMin !== min ? `require ${head}` : `allow only one ${head}`;
                if (edit)
                    out.push(Object.assign({ rule: "repair/tighten-cardinality", message: says, fixes: [{ title, edits: [edit], changesMeaning: true }] }, base, at, where));
            }
            // a value expression that says nothing, or only a node kind, where the values say more
            const ve = tc.valueExpr;
            const bare = ve === undefined || (ve.type === "NodeConstraint" && Object.keys(ve).every(k => k === "type" || k === "nodeKind"));
            const terms = all.flatMap(u => u.terms);
            if (bare && terms.length >= enough) {
                const ctx = { predicate: tc.predicate, inverse: !!tc.inverse, nodes: all.length, depth: 0, path: [] };
                const narrower = (0, generalize_1.generalize)(terms, ctx, this.idioms);
                const w = doc.writer();
                const now = narrower === undefined ? "." : (0, generalize_1.render)(narrower, w.show);
                const was = ve === undefined ? "." : (0, generalize_1.render)(ve, show);
                const kindOnly = narrower !== undefined && narrower.type === "NodeConstraint" && Object.keys(narrower).every(k => k === "type" || k === "nodeKind");
                // a node kind for `.` is worth having; a node kind for a node kind is not
                if (narrower !== undefined && now !== was && !(kindOnly && ve !== undefined)) {
                    const edits = parts.value
                        ? [{ start: parts.value[0], end: parts.value[1], newText: now }]
                        : [{ start: parts.predicate[1], end: parts.predicate[1], newText: " " + now }];
                    out.push(Object.assign({
                        rule: "repair/tighten-value",
                        message: `every ${head} of ${every} (${terms.length} ${plural(terms.length, "value")}) is ${now}`,
                        fixes: [{ title: `say ${head} is ${now}`, edits: edits.concat(w.edits()), changesMeaning: true }],
                    }, base, at, where));
                }
            }
        }
        return out;
    }
    /** a constraint for a property nodes have and their shape doesn't mention; `perNode` is each such node's values */
    growConstraint(predicate, perNode, nodes, depth, path, label) {
        const counts = perNode.map(t => t.length);
        const min = perNode.length === nodes && Math.min(...counts) >= 1 ? 1 : 0;
        const max = Math.max(...counts) > 1 ? -1 : 1;
        const terms = perNode.flat();
        const ctx = { predicate, nodes, depth, path };
        let nest;
        for (const idiom of this.idioms)
            if (idiom.nest && (nest = idiom.nest(predicate, terms, ctx)) != null)
                break;
        if (nest == null)
            nest = terms.every(t => (0, generalize_1.kindOf)(t) === "bnode");
        let valueExpr;
        if (nest && depth < (this.opts.maxDepth === undefined ? 2 : this.opts.maxDepth) && terms.every(t => (0, generalize_1.kindOf)(t) !== "literal")) {
            const shape = this.growShape(terms, label, depth + 1, path.concat(predicate));
            if (shape.expression)
                valueExpr = shape;
        }
        if (valueExpr === undefined)
            valueExpr = (0, generalize_1.generalize)(terms, ctx, this.idioms);
        return Object.assign({ type: "TripleConstraint", predicate }, valueExpr === undefined ? {} : { valueExpr }, min === 1 ? {} : { min }, max === 1 ? {} : { max });
    }
    /** a shape that says what these nodes have */
    growShape(nodes, label, depth, path) {
        const byPredicate = new Map();
        for (const node of [...new Map(nodes.map(n => [(0, generalize_1.keyOf)(n), n])).values()]) {
            let outgoing = [];
            try {
                outgoing = this.db.getNeighborhood(node, label, { type: "Shape", closed: true }).outgoing || [];
            }
            catch (e) {
                // no data for it: nothing to say
            }
            const mine = new Map();
            for (const q of outgoing) {
                if (!mine.has(q.predicate.value))
                    mine.set(q.predicate.value, []);
                mine.get(q.predicate.value).push(q.object);
            }
            for (const [predicate, terms] of mine) {
                if (!byPredicate.has(predicate))
                    byPredicate.set(predicate, []);
                byPredicate.get(predicate).push(terms);
            }
        }
        const count = new Set(nodes.map(generalize_1.keyOf)).size;
        const tcs = [];
        // in an order of the predicates' own, not the order the source gave the
        // arcs in: the same data makes the same shape wherever it was read from
        const compare = (a, b) => {
            for (const idiom of this.idioms) {
                const said = idiom.comparePredicates && idiom.comparePredicates(a, b);
                if (said !== null && said !== undefined)
                    return said;
            }
            return a < b ? -1 : a > b ? 1 : 0;
        };
        for (const predicate of [...byPredicate.keys()].sort(compare)) {
            const perNode = byPredicate.get(predicate);
            const ctx = { predicate, nodes: count, depth, path };
            if (this.idioms.some(i => i.skipPredicate && i.skipPredicate(predicate, ctx)))
                continue;
            tcs.push(this.growConstraint(predicate, perNode, count, depth, path, label));
        }
        return Object.assign({ type: "Shape" }, tcs.length === 0 ? {} : { expression: tcs.length === 1 ? tcs[0] : { type: "EachOf", expressions: tcs } });
    }
    /** how the reference nodes do against a text as it stands */
    status(text) {
        return this.analyze(text, 1, (this.opts.imported || []).slice()).status.concat(this.absent);
    }
    run(text) {
        const trail = this.opts.trail && this.opts.trail.text === text ? this.opts.trail : new Lint.Trail(text);
        const prepared = this.prepare(text, trail);
        text = prepared.text;
        let imported = (this.opts.imported || []).slice();
        const original = new Map(imported.map(imp => [imp.url, imp.text]));
        const applied = [], held = new Map(), rejected = [];
        const tolerance = this.opts.tolerance || 0;
        const conformant = (a) => a.status.filter(s => s.conformant).length;
        let analysis = this.analyze(text, 1, imported);
        const before = analysis.status;
        let bad = this.lintBad(text, imported);
        let rounds = 0;
        const turnedDown = new Set();
        const sign = (p) => `${p.rule} ${p.document || ""} ${p.shape} ${p.message} ${p.fixes[0].title}`;
        /**
         * Apply what can be applied of `wanted` to the documents as they
         * stand, keeping only what leaves the linter no unhappier and no fewer
         * nodes conforming.  Answers what was taken, or null when nothing was.
         */
        const take = (wanted, round) => {
            const baseText = text, baseImported = imported;
            /** the documents with these proposals applied, and how they do; null when they can't be applied together */
            const attempt = (proposals) => {
                const edits = new Map();
                const seen = new Set();
                for (const p of proposals)
                    for (const e of p.fixes[0].edits) {
                        const k = `${p.document || ""} ${e.start} ${e.end} ${e.newText}`;
                        if (seen.has(k))
                            continue;
                        seen.add(k);
                        if (!edits.has(p.document || ""))
                            edits.set(p.document || "", []);
                        edits.get(p.document || "").push(e);
                    }
                try {
                    const candidate = Lint.applyEdits(baseText, edits.get("") || []);
                    const candidates = baseImported.map(imp => {
                        const mine = edits.get(imp.url);
                        if (!mine)
                            return imp;
                        const changed = Lint.applyEdits(imp.text, mine);
                        return { url: imp.url, text: changed, schema: Lint.parseShExC(changed, imp.url) };
                    });
                    return { text: candidate, imported: candidates, analysis: this.analyze(candidate, round + 1, candidates), bad: this.lintBad(candidate, candidates) };
                }
                catch (e) {
                    return null; // edits collide, or the result doesn't parse
                }
            };
            const better = (now, than) => now.bad <= than.bad && conformant(now.analysis) >= conformant(than.analysis);
            const here = { analysis, bad };
            let taken = attempt(wanted);
            let accepted = wanted;
            if (!taken || !better(taken, here)) {
                // one of them is at fault: take them one at a time and keep those that do no harm
                accepted = [];
                taken = null;
                for (const p of wanted) {
                    const trial = attempt(accepted.concat(p));
                    if (trial && better(trial, taken || here)) {
                        accepted.push(p);
                        taken = trial;
                    }
                    else if (trial || !attempt([p])) {
                        // (one that only collides with its neighbours comes round again when they are in)
                        turnedDown.add(sign(p));
                        rejected.push({ proposal: p, reason: !trial ? "its edit leaves text that doesn't parse"
                                : trial.bad > (taken || here).bad ? "the linter finds the result worse" : "fewer nodes would conform" });
                    }
                }
            }
            if (!taken || accepted.length === 0)
                return null;
            applied.push(...accepted);
            // (an edit to an imported document is not an edit to this text)
            trail.step(accepted.filter(p => !p.document).map(p => ({ by: p, edits: p.fixes[0].edits })));
            text = taken.text;
            if (trail.text !== text)
                throw Error("schema-repair: the trail of changes and the text they made have parted");
            imported = taken.imported;
            analysis = taken.analysis;
            bad = taken.bad;
            return accepted;
        };
        const most = this.opts.maxRounds || 8;
        const everProposed = new Set();
        while (rounds < most) {
            const wanted = [];
            for (const p of analysis.proposals) {
                everProposed.add(sign(p));
                if (turnedDown.has(sign(p)))
                    continue;
                if (p.rule !== "repair/add-constraint" && p.evidence.of > 1 && p.evidence.failing / p.evidence.of <= tolerance)
                    held.set(sign(p), p);
                else
                    wanted.push(p);
            }
            if (wanted.length === 0)
                break;
            ++rounds;
            const was = analysis;
            const accepted = take(wanted, rounds);
            if (!accepted)
                break;
            // One fault can stand in front of another -- a choice that takes in
            // the whole shape hides what is wrong inside it -- so as many
            // deficits after as before is still progress when they call for
            // something that hasn't been proposed yet.
            const progress = conformant(analysis) > conformant(was) || analysis.deficits < was.deficits
                || accepted.some(p => p.rule === "repair/add-constraint")
                || analysis.proposals.some(p => !everProposed.has(sign(p)));
            if (!progress)
                break; // going round in circles
        }
        // tightening comes last, and round by round too: `*` made `+` may then be made single
        for (let pass = 0; this.opts.tighten && pass < most; ++pass) {
            const wanted = analysis.tightenings.filter(p => !turnedDown.has(sign(p)));
            if (wanted.length === 0)
                break;
            ++rounds;
            if (!take(wanted, rounds))
                break;
        }
        for (const p of applied)
            held.delete(sign(p));
        return {
            text, applied, held: [...held.values()], rejected, preliminary: prepared.preliminary,
            unexplained: analysis.unexplained, before: before.concat(this.absent), after: analysis.status.concat(this.absent),
            lint: this.using.lint(text, Object.assign({}, this.lintOpts, { imported })).findings, rounds,
            imports: imported.filter(imp => typeof imp.text === "string" && imp.text !== original.get(imp.url))
                .map(imp => ({ url: imp.url, text: imp.text })),
            trail,
        };
    }
}
/** does a shape expression refer to `label` */
function refersTo(expr, label) {
    if (typeof expr === "string")
        return expr === label;
    if (expr === null || typeof expr !== "object")
        return false;
    if (Array.isArray(expr))
        return expr.some(e => refersTo(e, label));
    if (expr.type === "TripleConstraint")
        return refersTo(expr.valueExpr, label);
    return ["shapeExpr", "shapeExprs", "expression", "expressions", "extends"].some(k => refersTo(expr[k], label));
}
/**
 * The shape an imported document declares as `label`, as it would be
 * written in another document: the import's own text where there is any
 * -- its layout and comments with it, and each IRI as `show` writes it
 * there -- and otherwise what can be written from its parse.  Null when
 * neither can be had.
 */
function transplant(imp, label, show, indent) {
    const decl = (imp.schema.shapes || []).find((d) => d.id === label);
    if (!decl)
        return null;
    const expr = decl.shapeExpr;
    const atom = (written) => expr && expr.type === "Shape" ? written : `( ${written} )`;
    const source = typeof imp.text === "string" && imp.schema._shapeExprLocations ? new Lint.SchemaSource(imp.text, imp.schema, imp.url) : null;
    const range = source && expr && typeof expr === "object" ? source.shapeExpr(expr) : null;
    if (!source || !range) {
        try {
            return typeof expr === "string" ? (0, generalize_1.render)(expr, show) : atom((0, generalize_1.render)(expr, show));
        }
        catch (e) {
            return null;
        }
    }
    const prefixes = imp.schema._prefixes || {};
    const base = imp.schema._base || imp.url;
    const expand = (pname) => {
        const colon = pname.indexOf(":");
        const ns = prefixes[pname.slice(0, colon)];
        return ns === undefined ? null : ns + pname.slice(colon + 1).replace(/\\(.)/g, "$1");
    };
    const resolve = (iri) => {
        try {
            return new URL(iri.slice(1, -1), base).href;
        }
        catch (e) {
            return null;
        }
    };
    let out = "", at = range[0];
    for (const t of source.tokens) {
        if (t.start < range[0] || t.end > range[1])
            continue;
        out += source.text.slice(at, t.start);
        at = t.end;
        const iri = t.kind === "pname" ? expand(t.text) : t.kind === "ref" ? expand(t.text.slice(1)) : t.kind === "iri" ? resolve(t.text) : null;
        out += iri === null ? t.text : (t.kind === "ref" ? "@" : "") + show(iri);
    }
    out += source.text.slice(at, range[1]);
    // its lines, moved to where it is going
    const from = /^[ \t]*/.exec(source.text.slice(source.text.lastIndexOf("\n", range[0] - 1) + 1))[0];
    out = out.split("\n").map((line, i) => i === 0 ? line : line.startsWith(from) ? indent + line.slice(from.length) : line).join("\n");
    return atom(out);
}
/** a group's text: its parentheses when it has its own, else from its first constraint to its last */
function groupExtent(source, te) {
    if (!te || typeof te !== "object")
        return null;
    if (te.type === "TripleConstraint") {
        const range = source.constraint(te);
        return range ? { range, close: null } : null;
    }
    const parts = (te.expressions || []).map((sub) => groupExtent(source, sub));
    if (parts.length === 0 || parts.some((p) => p === null))
        return null;
    // a part with parentheses of its own may have a cardinality after them
    const endOf = (p) => {
        if (!p.close)
            return p.range[1];
        const after = source.after(p.close.end);
        return after && (after.kind === "range" || (after.kind === "punct" && ["?", "*", "+"].includes(after.text))) ? after.end : p.range[1];
    };
    const union = [parts[0].range[0], endOf(parts[parts.length - 1])];
    const open = source.before(union[0]);
    if (open && open.kind === "punct" && open.text === "(") {
        const close = source.matching(open);
        let after = source.after(union[1]);
        if (after && after.text === ";" && after.kind === "punct")
            after = source.after(after.end);
        if (close && after === close)
            return { range: [open.start, close.end], close };
    }
    return { range: union, close: null };
}
/** a group's text with the cardinality after its parentheses, when it has both */
function wholeExtent(source, te) {
    const extent = groupExtent(source, te);
    if (!extent)
        return null;
    if (!extent.close)
        return extent.range;
    const after = source.after(extent.close.end);
    return after && (after.kind === "range" || (after.kind === "punct" && ["?", "*", "+"].includes(after.text)))
        ? [extent.range[0], after.end] : extent.range;
}
/** those of `bars` (the linter's unparenthesized-alternative findings) that stand between two alternatives of `group`: `i` is the alternative before */
function barsBetween(source, group, bars) {
    const parts = (group.expressions || []).map((sub) => groupExtent(source, sub));
    const found = [];
    for (let i = 0; i + 1 < parts.length; ++i) {
        const left = parts[i], right = parts[i + 1];
        if (!left || !right)
            continue;
        const bar = bars.find(b => b.range[0] >= left.range[1] && b.range[1] <= right.range[0]);
        if (bar)
            found.push({ bar, i });
    }
    return found;
}
/** "line 3", "lines 3 and 9", "lines 3, 9 and 12" */
function lines(findings) {
    const ns = [...new Set(findings.map(f => f.location ? f.location.first_line : 0).filter(n => n > 0))];
    if (ns.length === 0)
        return "its line";
    return ns.length === 1 ? `line ${ns[0]}` : `lines ${ns.slice(0, -1).join(", ")} and ${ns[ns.length - 1]}`;
}
/** the edits that put one more constraint at the end of a shape's braces */
function appendConstraint(source, shape, constraint) {
    const range = source.shapeExpr(shape);
    if (!range)
        return null;
    const open = source.tokensIn(range).find(t => t.kind === "punct" && t.text === "{");
    const close = open && source.matching(open);
    if (!open || !close)
        return null;
    const text = source.text;
    const edits = [];
    const last = source.before(close.start);
    if (last !== open && !(last.kind === "punct" && last.text === ";"))
        edits.push({ start: last.end, end: last.end, newText: " ;" });
    const lineStart = text.lastIndexOf("\n", close.start - 1) + 1;
    const ownLine = text.slice(lineStart, close.start).trim() === "";
    const outer = /^[ \t]*/.exec(text.slice(text.lastIndexOf("\n", open.start - 1) + 1))[0];
    const firstInside = source.after(open.end);
    const inner = firstInside && firstInside !== close && firstInside.newlinesBefore > 0
        ? /^[ \t]*/.exec(text.slice(text.lastIndexOf("\n", firstInside.start - 1) + 1))[0] : outer + "  ";
    if (ownLine)
        edits.push({ start: lineStart, end: lineStart, newText: `${inner}${constraint} ;\n` });
    else {
        // braces on one line: open them out (the same edit from every constraint added, so it is made once)
        edits.push({ start: close.start, end: close.start, newText: "\n" });
        edits.push({ start: close.start, end: close.start, newText: `${inner}${constraint} ;\n${outer}` });
    }
    return edits;
}
/**
 * Loosen `text`, a ShExC schema (which may be empty), until `nodes`
 * conform to it, as far as that can be done.  `db` is where the nodes'
 * data is: a NeighborhoodDb, as the validator takes.
 */
function repair(text, db, nodes, opts = {}) {
    if (nodes.length === 0)
        throw new RepairError("no reference nodes: nothing to repair against");
    return new Repairer(db, nodes, opts).run(text);
}
/**
 * How reference nodes do against a schema as it stands, nothing changed:
 * what a host asks of a repaired schema once a change has been taken back
 * (`result.trail.revert`).  Throws what the parser throws for a text that
 * doesn't parse.
 */
function conformance(text, db, nodes, opts = {}) {
    if (nodes.length === 0)
        throw new RepairError("no reference nodes: nothing to ask");
    return new Repairer(db, nodes, opts).status(text);
}
//# sourceMappingURL=repair.js.map

/***/ },

/***/ 994
(__unused_webpack_module, exports, __webpack_require__) {

"use strict";

/** @shexjs/schema-repair: loosen a schema until reference data conforms.
 *
 *   const {repair} = require("@shexjs/schema-repair");
 *   const result = repair(schemaText, db, [{node: "http://a.example/n1", shape: "http://a.example/S"}]);
 *   result.text      // the schema, repaired
 *   result.applied   // what was changed, each with the nodes it rests on
 *   result.trail     // where each change is in result.text, what it replaced, and a way to take it back
 */
Object.defineProperty(exports, "__esModule", ({ value: true }));
exports.constraintsOf = exports.Observer = exports.kindOf = exports.keyOf = exports.namespaceOf = exports.enumerable = exports.renderTripleConstraint = exports.render = exports.generalize = exports.FLAG = exports.RepairError = exports.conformance = exports.repair = exports.iri = void 0;
exports.iri = "http://shex.io/extensions/SchemaRepair/";
var repair_1 = __webpack_require__(192);
Object.defineProperty(exports, "repair", ({ enumerable: true, get: function () { return repair_1.repair; } }));
Object.defineProperty(exports, "conformance", ({ enumerable: true, get: function () { return repair_1.conformance; } }));
Object.defineProperty(exports, "RepairError", ({ enumerable: true, get: function () { return repair_1.RepairError; } }));
Object.defineProperty(exports, "FLAG", ({ enumerable: true, get: function () { return repair_1.FLAG; } }));
var generalize_1 = __webpack_require__(743);
Object.defineProperty(exports, "generalize", ({ enumerable: true, get: function () { return generalize_1.generalize; } }));
Object.defineProperty(exports, "render", ({ enumerable: true, get: function () { return generalize_1.render; } }));
Object.defineProperty(exports, "renderTripleConstraint", ({ enumerable: true, get: function () { return generalize_1.renderTripleConstraint; } }));
Object.defineProperty(exports, "enumerable", ({ enumerable: true, get: function () { return generalize_1.enumerable; } }));
Object.defineProperty(exports, "namespaceOf", ({ enumerable: true, get: function () { return generalize_1.namespaceOf; } }));
Object.defineProperty(exports, "keyOf", ({ enumerable: true, get: function () { return generalize_1.keyOf; } }));
Object.defineProperty(exports, "kindOf", ({ enumerable: true, get: function () { return generalize_1.kindOf; } }));
var observe_1 = __webpack_require__(205);
Object.defineProperty(exports, "Observer", ({ enumerable: true, get: function () { return observe_1.Observer; } }));
Object.defineProperty(exports, "constraintsOf", ({ enumerable: true, get: function () { return observe_1.constraintsOf; } }));
//# sourceMappingURL=schema-repair.js.map

/***/ },

/***/ 478
(module, __unused_webpack_exports, __webpack_require__) {

/* Schema-repair webapp bundle entry: extends the ShExWebApp global with the
 * repairer.
 *
 * Load n3js.js, shex-webapp.js and ../shex-schema-lint's shexlint-webapp.js
 * before this bundle: webpack `externals` (see webpack.config.js) resolve
 * the shared modules to ShExWebApp.Modules / N3js, and the linter the
 * repairer vets its work with to ShExWebApp.SchemaLint, instead of bundling
 * second copies.  The plugin's descriptor lists the lint bundle first.
 */
const core = __webpack_require__(568);
ShExWebApp = Object.assign(core, {
  SchemaRepair: __webpack_require__(994),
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

/***/ 811
(module) {

"use strict";
module.exports = ShExWebApp.Modules["@shexjs/term"];

/***/ },

/***/ 179
(module) {

"use strict";
module.exports = ShExWebApp.Modules["@shexjs/validator"];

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
/******/ 	let __webpack_exports__ = __webpack_require__(478);
/******/ 	
/******/ })()
;