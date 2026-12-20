/******/ (() => { // webpackBootstrap
/******/ 	var __webpack_modules__ = ({

/***/ 593
(__unused_webpack_module, exports, __webpack_require__) {

"use strict";

Object.defineProperty(exports, "__esModule", ({ value: true }));
exports.references = references;
exports.dependencies = dependencies;
exports.lean = lean;
exports.connect = connect;
/**
 * A schema as a graph of its shapes: which shape mentions which, and along
 * what.
 *
 * Two questions are asked of it.  *Lean*: which shapes does this one need
 * before it means anything -- everything it references, and everything
 * those reference.  *Connect*: how does data conforming to one shape reach
 * data conforming to another -- the property path between them, shortest
 * first, read in either direction since an arc can be followed from either
 * end.
 */
const types_1 = __webpack_require__(340);
/** every reference from one declaration to another, in document order */
function references(schema, index = (0, types_1.indexSchema)(schema)) {
    const found = [];
    for (const decl of schema.shapes || []) {
        const from = decl.id;
        const seenTe = new Set();
        const shapeExpr = (expr, path, kind) => {
            if (expr === undefined || expr === null)
                return;
            if (typeof expr === "string") {
                found.push({ from, to: expr, path, kind: path.length ? "arc" : kind });
                return;
            }
            switch (expr.type) {
                case "ShapeDecl":
                    (expr.restricts || []).forEach((e) => shapeExpr(e, path, "restricts"));
                    return shapeExpr(expr.shapeExpr, path, kind);
                case "ShapeAnd":
                case "ShapeOr":
                    return expr.shapeExprs.forEach((e) => shapeExpr(e, path, kind));
                case "ShapeNot":
                    return shapeExpr(expr.shapeExpr, path, kind);
                case "Shape":
                    (expr.extends || []).forEach((e) => shapeExpr(e, path, "extends"));
                    return tripleExpr(expr.expression, path);
            }
        };
        const tripleExpr = (te, path) => {
            if (te === undefined || te === null)
                return;
            if (typeof te === "string") {
                // &<label>: the expression is written in whichever shape labelled
                // it, so that shape has to come along -- and what the expression
                // references is referenced from here too
                const owner = index.owner.get(te);
                if (owner !== undefined && owner !== from)
                    found.push({ from, to: owner, path: [], kind: "include" });
                if (!seenTe.has(te) && index.tripleExprs.has(te)) {
                    seenTe.add(te);
                    tripleExpr(index.tripleExprs.get(te), path);
                }
                return;
            }
            if (te.type === "TripleConstraint")
                return shapeExpr(te.valueExpr, path.concat({ predicate: te.predicate, inverse: !!te.inverse }), "arc");
            (te.expressions || []).forEach((e) => tripleExpr(e, path));
        };
        if (decl.type === "ShapeDecl")
            (decl.restricts || []).forEach((e) => shapeExpr(e, [], "restricts"));
        shapeExpr((0, types_1.bodyOf)(decl), [], "is");
    }
    return found;
}
/** the labels given and every declaration they depend on, in the schema's order */
function dependencies(schema, labels) {
    const index = (0, types_1.indexSchema)(schema);
    const out = new Map();
    for (const ref of references(schema, index)) {
        if (!out.has(ref.from))
            out.set(ref.from, []);
        out.get(ref.from).push(ref.to);
    }
    const keep = new Set();
    const todo = labels.slice();
    while (todo.length) {
        const label = todo.pop();
        if (keep.has(label))
            continue;
        keep.add(label);
        todo.push(...(out.get(label) || []));
    }
    return (schema.shapes || []).map((d) => d.id).filter((id) => keep.has(id))
        // what is referenced and defined nowhere here (an IMPORT not loaded)
        .concat(Array.from(keep).filter(id => !index.shapes.has(id)));
}
/**
 * The schema with only `labels` and what they depend on.
 *
 * `start` survives if what it names does.  `imports` survive only where
 * something kept is defined nowhere here: a schema given with its imports
 * already merged in needs none, and one given without them still needs them
 * to mean anything.  The parser's `_prefixes` and `_base` come along, so a
 * writer writes the leaned schema the way the original was written.
 */
function lean(schema, labels) {
    const index = (0, types_1.indexSchema)(schema);
    const all = dependencies(schema, labels);
    const kept = all.filter(id => index.shapes.has(id));
    const missing = all.filter(id => !index.shapes.has(id));
    const keep = new Set(kept);
    const leaned = { type: "Schema" };
    if (schema["@context"] !== undefined)
        leaned["@context"] = schema["@context"];
    if (schema.imports && missing.length)
        leaned.imports = schema.imports.slice();
    if (schema.startActs)
        leaned.startActs = schema.startActs;
    if (schema.start !== undefined) {
        const startRefs = [];
        collectRefs(schema.start, startRefs);
        if (startRefs.length > 0 && startRefs.every(r => keep.has(r)))
            leaned.start = schema.start;
    }
    leaned.shapes = (schema.shapes || []).filter((d) => keep.has(d.id));
    for (const meta of ["_prefixes", "_base"])
        if (schema[meta] !== undefined)
            Object.defineProperty(leaned, meta, { value: schema[meta], enumerable: false, writable: true, configurable: true });
    const asked = new Set(labels);
    return { schema: leaned, kept, added: kept.filter(id => !asked.has(id)), undefined: missing };
}
function collectRefs(expr, into) {
    if (typeof expr === "string")
        into.push(expr);
    else if (expr && typeof expr === "object") {
        if (expr.shapeExprs)
            expr.shapeExprs.forEach((e) => collectRefs(e, into));
        if (expr.shapeExpr)
            collectRefs(expr.shapeExpr, into);
    }
}
/** A step costs its arcs; a hop that walks none (the same node is both
 * shapes) costs next to nothing, but not nothing, so a path through fewer
 * shapes wins a tie. */
const ARC = 1000;
/**
 * The tightest connections between shapes.
 *
 * A reference is an arc in the data -- `<S51> { :foo @<S52> }` says an S51
 * node has a `:foo` to an S52 node -- and an arc can be walked from either
 * end, so the graph is undirected: walked backwards, `:foo` is `^:foo`.
 * The answer is a tree: shortest paths between the given shapes, as few of
 * them as join everything (a minimum spanning tree over the shortest-path
 * distances, which is within a factor of two of the smallest tree there is).
 */
function connect(schema, labels, opts = {}) {
    const show = (0, types_1.shower)(schema, opts);
    const index = (0, types_1.indexSchema)(schema);
    const adjacent = new Map();
    const add = (from, edge) => {
        if (!adjacent.has(from))
            adjacent.set(from, []);
        adjacent.get(from).push(edge);
    };
    for (const ref of references(schema, index)) {
        if (!index.shapes.has(ref.to) || ref.from === ref.to)
            continue;
        const cost = ref.path.length * ARC + 1;
        add(ref.from, { to: ref.to, path: ref.path, kind: ref.kind, cost });
        add(ref.to, { to: ref.from, kind: ref.kind, cost,
            path: ref.path.slice().reverse().map(s => ({ predicate: s.predicate, inverse: !s.inverse })) });
    }
    const picked = labels.filter((l, i) => index.shapes.has(l) && labels.indexOf(l) === i);
    // shortest paths from each picked shape
    const from = new Map();
    for (const source of picked) {
        const dist = new Map([[source, 0]]);
        const prev = new Map();
        const done = new Set();
        for (;;) {
            let next = null;
            for (const [node, d] of dist)
                if (!done.has(node) && (next === null || d < dist.get(next)))
                    next = node;
            if (next === null)
                break;
            done.add(next);
            for (const edge of adjacent.get(next) || []) {
                const d = dist.get(next) + edge.cost;
                if (!dist.has(edge.to) || d < dist.get(edge.to)) {
                    dist.set(edge.to, d);
                    prev.set(edge.to, { node: next, edge });
                }
            }
        }
        from.set(source, { dist, prev });
    }
    // which picked shapes can reach which
    const groups = [];
    for (const label of picked) {
        const group = groups.find(g => from.get(g[0]).dist.has(label));
        if (group)
            group.push(label);
        else
            groups.push([label]);
    }
    // Prim's, over each group
    const connections = [];
    for (const group of groups) {
        const inTree = [group[0]];
        while (inTree.length < group.length) {
            let best = null;
            for (const a of inTree)
                for (const b of group)
                    if (!inTree.includes(b)) {
                        const d = from.get(a).dist.get(b);
                        if (best === null || d < best.d)
                            best = { a, b, d };
                    }
            const { a, b } = best;
            inTree.push(b);
            const hops = [];
            for (let at = b; at !== a;) {
                const { node, edge } = from.get(a).prev.get(at);
                hops.unshift({ path: edge.path, kind: edge.kind, shape: at });
                at = node;
            }
            connections.push({
                from: a, to: b, hops,
                length: hops.reduce((n, h) => n + h.path.length, 0),
                text: "@" + show(a) + hops.map(h => "/" + h.path.map(s => (s.inverse ? "^" : "") + show(s.predicate)).join("/") + "@" + show(h.shape)).join(""),
            });
        }
    }
    const additional = [];
    for (const c of connections)
        for (const h of c.hops)
            if (!picked.includes(h.shape) && !additional.includes(h.shape))
                additional.push(h.shape);
    return { connections, additional, groups };
}
//# sourceMappingURL=graph.js.map

/***/ },

/***/ 617
(__unused_webpack_module, exports) {

"use strict";

/**
 * A string some regular expression matches, for the simple ones.
 *
 * Synthesizing data for `/^[A-Z]{3}-\d+$/` needs a string that matches it,
 * and for the patterns schemas actually carry -- literals, classes,
 * counted repeats, alternation, anchors -- walking the pattern and writing
 * the least it asks for is enough.  Anything this doesn't read
 * (lookarounds, backreferences, Unicode property classes) returns null, and
 * every answer is tested against the real RegExp before it is given, so a
 * wrong reading is a null rather than a wrong string.
 */
Object.defineProperty(exports, "__esModule", ({ value: true }));
exports.sampleRegex = sampleRegex;
const CLASS_ESCAPES = { d: "0", w: "a", s: " ", D: "a", W: "-", S: "a" };
const CHAR_ESCAPES = { n: "\n", r: "\r", t: "\t", f: "\f", v: "\v", "0": "\0" };
/** `variant` asks for a different string than variant 0 gave, where the
 * pattern leaves room for one. */
function sampleRegex(pattern, flags = "", variant = 0) {
    let at = 0;
    let room = variant; // how many more "something else" choices to make
    const fail = () => { throw Error("unsupported"); };
    /** a member of a character class, the `n`th where there are several */
    const fromClass = () => {
        at++; // [
        const negated = pattern[at] === "^";
        if (negated)
            at++;
        const members = [];
        let first = true;
        while (at < pattern.length && (pattern[at] !== "]" || first)) {
            first = false;
            let c = pattern[at++];
            if (c === "\\") {
                const e = pattern[at++];
                if (CLASS_ESCAPES[e] !== undefined) {
                    members.push(CLASS_ESCAPES[e]);
                    if (e === "d")
                        members.push("1", "2");
                    if (e === "w")
                        members.push("b", "c");
                    continue;
                }
                c = CHAR_ESCAPES[e] !== undefined ? CHAR_ESCAPES[e] : e;
            }
            if (pattern[at] === "-" && pattern[at + 1] !== "]" && at + 1 < pattern.length) {
                let hi = pattern[at + 1];
                at += 2;
                if (hi === "\\")
                    hi = pattern[at++];
                for (let code = c.charCodeAt(0), n = 0; code <= hi.charCodeAt(0) && n < 8; code++, n++)
                    members.push(String.fromCharCode(code));
            }
            else {
                members.push(c);
            }
        }
        if (pattern[at] !== "]")
            fail();
        at++;
        if (negated) {
            const pick = "ax0_ -".split("").filter(c => !members.includes(c));
            return pick.length ? pick[0] : fail();
        }
        if (members.length === 0)
            fail();
        const n = Math.min(room, members.length - 1);
        room -= n;
        return members[n];
    };
    const atom = () => {
        const c = pattern[at];
        if (c === "(") {
            at++;
            if (pattern[at] === "?") {
                if (pattern[at + 1] !== ":")
                    fail(); // lookaround, named group
                at += 2;
            }
            const inner = alternation();
            if (pattern[at] !== ")")
                fail();
            at++;
            return inner;
        }
        if (c === "[")
            return fromClass();
        if (c === ".") {
            at++;
            const n = Math.min(room, 25);
            room -= n;
            return String.fromCharCode(97 + n);
        }
        if (c === "\\") {
            at++;
            const e = pattern[at++];
            if (e === undefined || /[bBpPk1-9]/.test(e))
                fail();
            if (e === "d") {
                const n = Math.min(room, 9);
                room -= n;
                return String(n);
            }
            if (e === "w") {
                const n = Math.min(room, 25);
                room -= n;
                return String.fromCharCode(97 + n);
            }
            if (CLASS_ESCAPES[e] !== undefined)
                return CLASS_ESCAPES[e];
            return CHAR_ESCAPES[e] !== undefined ? CHAR_ESCAPES[e] : e;
        }
        at++;
        return c;
    };
    const sequence = () => {
        let out = "";
        while (at < pattern.length && pattern[at] !== "|" && pattern[at] !== ")") {
            if (pattern[at] === "^" || pattern[at] === "$") {
                at++;
                continue;
            }
            const start = at;
            let piece = atom();
            let min = 1;
            const q = pattern[at];
            if (q === "?" || q === "*") {
                min = 0;
                at++;
            }
            else if (q === "+") {
                min = 1;
                at++;
            }
            else if (q === "{") {
                const m = /^\{(\d+)(,(\d*))?\}/.exec(pattern.slice(at));
                if (!m)
                    fail();
                min = Number(m[1]);
                at += m[0].length;
            }
            if (pattern[at] === "?" || pattern[at] === "+")
                at++; // lazy, possessive
            if (min === 0) {
                piece = "";
            }
            else if (min > 1) {
                // the repeats re-read the atom, so each may choose for itself
                const end = at;
                let repeated = piece;
                for (let i = 1; i < min; i++) {
                    at = start;
                    repeated += atom();
                }
                at = end;
                piece = repeated;
            }
            out += piece;
        }
        return out;
    };
    const alternation = () => {
        const first = sequence();
        while (pattern[at] === "|") {
            at++;
            sequence(); // read past the others
        }
        return first;
    };
    try {
        const made = alternation();
        if (at !== pattern.length)
            return null;
        return new RegExp(pattern, flags.replace(/[^imsu]/g, "")).test(made) ? made : null;
    }
    catch (e) {
        return null;
    }
}
//# sourceMappingURL=regex-sample.js.map

/***/ },

/***/ 472
(__unused_webpack_module, exports, __webpack_require__) {

"use strict";

Object.defineProperty(exports, "__esModule", ({ value: true }));
exports.Analyzer = void 0;
exports.arcKey = arcKey;
exports.andOf = andOf;
exports.orOf = orOf;
/**
 * What a shape expression can be satisfied by, worked out from the schema
 * alone.
 *
 * The analysis is *sound for "no"*: when it says nothing can satisfy an
 * expression, nothing can, and it says why.  When it finds no reason it
 * says nothing -- ShEx with recursion and negation is not a language whose
 * satisfiability gets decided on the way past -- and the synthesizer is
 * then asked for a witness, which the validator checks.  So the three
 * answers a caller sees are "can't" (proved here), "can" (here is data), and
 * "don't know" (neither).
 *
 * How: everything is compiled to a normal form first, and the search for
 * what can't be is made there.  That keeps two long tails apart.  The ways
 * to *write* one unsatisfiable thing -- with AND or inside one value
 * expression, behind references, under two NOTs, by De Morgan, as a
 * alternative of a group -- all compile to the same few atoms side by side;
 * and the things that *make* a set of atoms unsatisfiable are a short list
 * of rules (the `kind` of a conflict), each written once.
 *
 *  - A shape expression becomes a disjunction of conjuncts, each a set of
 *    node constraints and shapes the node must and must not satisfy
 *    (`dnf`): references followed, NOT pushed down to the atoms.
 *  - A shape's triple expression becomes a disjunction of *ways* (`Way`):
 *    one per choice of alternative at each `|`, each saying how many arcs of
 *    each predicate it takes and which constraints they may match.  A
 *    repeated group of alternatives is the one place this is approximated,
 *    by its bounds, which only ever loses a conflict.
 *  - A conjunct is unsatisfiable when its node constraints share no term,
 *    or when no choice of a way for each of its shapes agrees on the node's
 *    arcs.
 *
 * An atom is still the object the parser made, so a conflict names the
 * objects that are at odds (`culprits`) and the report walks those back to
 * the declaration, the path and the text (where.ts).
 */
const types_1 = __webpack_require__(340);
const values_1 = __webpack_require__(483);
const where_1 = __webpack_require__(70);
const MAX_CONJUNCTS = 256;
const MAX_WAYS = 32; // through one shape's triple expression
const MAX_COMBINATIONS = 256; // of ways, across a conjunct's shapes
const TOP = { ncs: [], shapes: [], notNcs: [], notShapes: [], opaque: false, choices: [] };
const OPAQUE = { ncs: [], shapes: [], notNcs: [], notShapes: [], opaque: true, choices: [] };
const NOTHING = { arcs: new Map(), choices: [] };
function both(a, b) {
    return { ncs: a.ncs.concat(b.ncs), shapes: a.shapes.concat(b.shapes), notNcs: a.notNcs.concat(b.notNcs),
        notShapes: a.notShapes.concat(b.notShapes), opaque: a.opaque || b.opaque,
        choices: a.choices.concat(b.choices) };
}
const unique = (xs) => Array.from(new Set(xs));
// -- ways through a triple expression ----------------------------------------------
/** both: the counts add */
function sumWays(a, b) {
    const arcs = new Map();
    for (const w of [a, b])
        for (const [k, x] of w.arcs) {
            const have = arcs.get(k);
            arcs.set(k, have
                ? { min: have.min + x.min, max: have.max + x.max, tcs: have.tcs.concat(x.tcs),
                    mandatory: have.mandatory.concat(x.mandatory) }
                : { min: x.min, max: x.max, tcs: x.tcs.slice(), mandatory: x.mandatory.slice() });
        }
    return { arcs, choices: a.choices.concat(b.choices) };
}
/** repeated: between `min` and `max` times */
function scaleWay(w, min, max) {
    const arcs = new Map();
    for (const [k, x] of w.arcs)
        arcs.set(k, { min: x.min * min, max: x.max === 0 || max === 0 ? 0 : x.max * max,
            tcs: max === 0 ? [] : x.tcs, mandatory: min > 0 ? x.mandatory : [] });
    return { arcs, choices: w.choices };
}
/** any of them: what holds whichever it is */
function hullOf(ways) {
    const arcs = new Map();
    for (const k of unique([].concat(...ways.map(w => Array.from(w.arcs.keys()))))) {
        const each = ways.map(w => w.arcs.get(k));
        arcs.set(k, { min: Math.min(...each.map(x => x ? x.min : 0)), max: Math.max(...each.map(x => x ? x.max : 0)),
            tcs: unique([].concat(...each.map(x => x ? x.tcs : []))),
            mandatory: each[0] ? each[0].mandatory.filter(tc => each.every(x => x !== undefined && x.mandatory.includes(tc))) : [] });
    }
    return { arcs, choices: [] };
}
/** one of each: every combination, or their bounds when there are too many */
function productWays(lists) {
    if (lists.reduce((n, l) => n * l.length, 1) > MAX_WAYS)
        lists = lists.map(l => l.length > 1 ? [hullOf(l)] : l);
    let out = [NOTHING];
    for (const list of lists) {
        const next = [];
        for (const a of out)
            for (const b of list)
                next.push(sumWays(a, b));
        out = next;
    }
    return out;
}
function arcKey(tc) {
    return (tc.inverse ? "^" : "") + tc.predicate;
}
function andOf(exprs) {
    const given = exprs.filter(e => e !== undefined);
    return given.length === 0 ? undefined : given.length === 1 ? given[0] : { type: "ShapeAnd", shapeExprs: given };
}
/** any of these: nothing at all if one of them is "anything" */
function orOf(exprs) {
    if (exprs.length === 0 || exprs.some(e => e === undefined))
        return undefined;
    return exprs.length === 1 ? exprs[0] : { type: "ShapeOr", shapeExprs: exprs };
}
class Analyzer {
    constructor(schema, opts = {}) {
        this.profiles = new Map();
        this.owns = new Map();
        this.computing = new Set(); // shapes whose profile is half made: nothing is read off those
        this.unsat = new Map(); // expression key -> why
        this.assumed = new Set(); // expressions being decided, and so taken to be satisfiable
        this.notShown = new Set(); // expressions no reason was found against, this pass
        this.sites = new Map();
        this.extenders = null;
        this.schema = schema;
        this.index = (0, types_1.indexSchema)(schema);
        this.show = (0, types_1.shower)(schema, opts);
        this.whereIs = (0, where_1.pointers)(schema);
    }
    /** the `index`th alternative of `parent`: one object per alternative, so
     * that it can be counted */
    site(parent, index) {
        if (!this.sites.has(parent))
            this.sites.set(parent, []);
        const of = this.sites.get(parent);
        if (of[index] === undefined)
            of[index] = { parent, index };
        return of[index];
    }
    // -- normal form --------------------------------------------------------------
    /** the ways to satisfy `expr` (or, negated, to fail it) */
    dnf(expr, negated = false, following = [], asBase = false) {
        if (expr === undefined || expr === null)
            return negated ? [] : [TOP];
        if (typeof expr === "string") {
            const decl = this.index.shapes.get(expr);
            if (decl === undefined || following.includes(expr))
                return [OPAQUE];
            // Nothing conforms to an ABSTRACT shape except by conforming to
            // something concrete that extends it -- unless it is being read as
            // what a shape extends, which is the one place its own body is used.
            if (decl.type === "ShapeDecl" && decl.abstract && !asBase) {
                if (negated)
                    return [OPAQUE];
                const ways = [].concat(...this.concreteExtenders(expr).map(d => this.dnf(d, false, following.concat(expr))));
                return ways.length > MAX_CONJUNCTS ? [OPAQUE] : ways;
            }
            return this.dnf((0, types_1.bodyOf)(decl), negated, following.concat(expr));
        }
        const product = (parts) => {
            let out = [TOP];
            for (const part of parts) {
                if (out.length * part.length > MAX_CONJUNCTS)
                    return [OPAQUE];
                const next = [];
                for (const a of out)
                    for (const b of part)
                        next.push(both(a, b));
                out = next;
            }
            return out;
        };
        const union = (parts) => {
            const out = [].concat(...parts);
            return out.length > MAX_CONJUNCTS ? [OPAQUE] : out;
        };
        switch (expr.type) {
            case "ShapeDecl":
                return this.dnf(expr.shapeExpr, negated, following);
            case "ShapeAnd": {
                const parts = expr.shapeExprs.map((e) => this.dnf(e, negated, following));
                return negated ? union(parts) : product(parts);
            }
            case "ShapeOr": {
                const parts = expr.shapeExprs.map((e) => this.dnf(e, negated, following));
                // each conjunct remembers which alternative it is of, so that an
                // alternative none of whose conjuncts survives can be said to be dead
                return negated ? product(parts)
                    : union(parts.map((part, i) => part.map(c => c.opaque ? c : { ...c, choices: c.choices.concat(this.site(expr, i)) })));
            }
            case "ShapeNot":
                return this.dnf(expr.shapeExpr, !negated, following);
            case "NodeConstraint":
                return [negated ? { ...TOP, notNcs: [expr] } : { ...TOP, ncs: [expr] }];
            case "Shape": {
                if (negated)
                    return [{ ...TOP, notShapes: [expr] }];
                // what a shape extends says things about the node itself too; its
                // arcs are counted with the shape's own (profile)
                const inherited = (expr.extends || []).map((e) => this.dnf(e, false, following, true).map(c => ({ ...c, shapes: [], notShapes: [] })));
                return product([[{ ...TOP, shapes: [expr] }], ...inherited]);
            }
            default:
                return [OPAQUE]; // ShapeExternal, and anything newer than this
        }
    }
    /** the declarations that are not ABSTRACT and extend `label`, however far down */
    concreteExtenders(label) {
        if (this.extenders === null) {
            this.extenders = new Map();
            for (const decl of this.schema.shapes || []) {
                const look = (e) => {
                    if (!e || typeof e !== "object")
                        return;
                    (e.shapeExprs || []).forEach(look);
                    for (const ext of e.extends || []) {
                        const refs = [];
                        const collect = (x) => {
                            if (typeof x === "string")
                                refs.push(x);
                            else if (x && typeof x === "object") {
                                (x.shapeExprs || []).forEach(collect);
                                if (x.shapeExpr)
                                    collect(x.shapeExpr);
                            }
                        };
                        collect(ext);
                        for (const base of refs) {
                            if (!this.extenders.has(base))
                                this.extenders.set(base, []);
                            this.extenders.get(base).push(decl.id);
                        }
                    }
                };
                look((0, types_1.bodyOf)(decl));
            }
        }
        const found = [];
        const seen = new Set([label]);
        const todo = [label];
        while (todo.length)
            for (const d of this.extenders.get(todo.pop()) || []) {
                if (seen.has(d))
                    continue;
                seen.add(d);
                todo.push(d);
                const decl = this.index.shapes.get(d);
                if (!(decl && decl.type === "ShapeDecl" && decl.abstract))
                    found.push(d);
            }
        return found;
    }
    // -- a shape's demands ----------------------------------------------------------
    /** what a shape asks of a node's arcs, with what it extends */
    profile(shape) {
        const known = this.profiles.get(shape);
        if (known)
            return known;
        const own = this.ownProfile(shape);
        const profile = { arcs: own.arcs, ways: own.ways, closed: own.closed, extra: new Set(own.extra),
            open: own.open, dead: own.dead };
        this.profiles.set(shape, profile); // before the walk: a shape may extend its way back here
        if (!(shape.extends || []).length)
            return profile;
        this.computing.add(shape);
        // EXTENDS: the node's arcs are shared out between this shape's
        // expression and the extended shapes', so the counts add -- each base
        // once, however many ways lead to it (a diamond has one top).
        let ways = own.ways;
        const counted = new Set([shape]);
        const inherit = (from) => {
            for (const ext of from.extends || []) {
                const alternatives = this.dnf(ext, false, [], true);
                if (alternatives.length !== 1 || alternatives[0].opaque || alternatives[0].notShapes.length) {
                    profile.open = true;
                    continue;
                }
                const group = alternatives[0].shapes.filter(b => !counted.has(b));
                if (group.length === 1) {
                    const base = group[0];
                    counted.add(base);
                    const theirs = this.ownProfile(base);
                    if (theirs.dead)
                        profile.dead = profile.dead || theirs.dead;
                    if (theirs.open)
                        profile.open = true;
                    theirs.extra.forEach(p => profile.extra.add(p));
                    ways = productWays([ways, theirs.ways]);
                    inherit(base);
                }
                else if (group.length > 1) {
                    // `EXTENDS @<B>` where B is `@<A> AND {...}`: A and B's shape are
                    // both asked of the *same* share of the arcs, so that share is at
                    // least what the greediest of them needs; how many it may hold is
                    // not worked out
                    profile.open = true;
                    group.forEach(b => counted.add(b));
                    const each = group.filter(b => !this.computing.has(b)).map(b => this.profile(b));
                    const arcs = new Map();
                    for (const k of unique([].concat(...each.map(p => Array.from(p.arcs.keys())))))
                        arcs.set(k, { min: Math.max(...each.map(p => (p.arcs.get(k) || { min: 0 }).min)), max: Infinity,
                            tcs: [].concat(...each.map(p => (p.arcs.get(k) || { tcs: [] }).tcs)),
                            mandatory: [] });
                    ways = productWays([ways, [{ arcs, choices: [] }]]);
                }
            }
        };
        inherit(shape);
        // every way says something of every predicate any of them mentions
        const mentioned = unique([].concat(...ways.map(w => Array.from(w.arcs.keys()))));
        profile.ways = ways.map(w => this.mentioning(w, mentioned));
        profile.arcs = hullOf(profile.ways).arcs;
        this.computing.delete(shape);
        return profile;
    }
    mentioning(way, keys) {
        const arcs = new Map(way.arcs);
        for (const k of keys)
            if (!arcs.has(k))
                arcs.set(k, { min: 0, max: 0, tcs: [], mandatory: [] });
        return { arcs, choices: way.choices };
    }
    /** ...and without: its own triple expression's demands */
    ownProfile(shape) {
        const known = this.owns.get(shape);
        if (known)
            return known;
        const profile = { arcs: new Map(), ways: [NOTHING], closed: !!shape.closed,
            extra: new Set(shape.extra || []), open: false, dead: null };
        this.owns.set(shape, profile);
        this.computing.add(shape);
        const mentioned = new Set();
        const seen = [];
        const isDead = (x) => !Array.isArray(x);
        /** the ways through the expression; or, when it can match nothing, why */
        const count = (te) => {
            if (te === undefined || te === null)
                return [NOTHING];
            if (typeof te === "string") {
                const included = this.index.tripleExprs.get(te);
                if (included === undefined || seen.includes(te)) {
                    profile.open = true;
                    return [NOTHING];
                }
                seen.push(te);
                const counted = count(included);
                seen.pop();
                return counted;
            }
            const min = te.min === undefined ? 1 : te.min;
            const max = te.max === undefined ? 1 : te.max === -1 ? Infinity : te.max;
            if (te.type === "TripleConstraint") {
                const key = arcKey(te);
                mentioned.add(key);
                const why = te.valueExpr === undefined ? null : this.valueConflict(te.valueExpr);
                if (why !== null) {
                    // nothing can be its value, so nothing matches it -- which is
                    // the end of whatever needs it, and of nothing an alternative
                    // or a `?` lets off
                    return min === 0 ? [NOTHING]
                        : { kind: "required-value", culprits: [te], cause: why,
                            reason: `it needs ${this.arcText(key)}, whose value can't be satisfied: ${why.reason}` };
                }
                return [{ arcs: new Map([[key, { min, max, tcs: max > 0 ? [te] : [], mandatory: min > 0 ? [te] : [] }]]),
                        choices: [] }];
            }
            const children = (te.expressions || []).map(count);
            const dead = children.filter(isDead);
            let inner;
            if (te.type === "EachOf") {
                inner = dead.length ? dead[0] : productWays(children);
            }
            else {
                const live = [];
                children.forEach((c, i) => {
                    if (!isDead(c))
                        for (const w of c)
                            live.push({ arcs: w.arcs, choices: w.choices.concat(this.site(te, i)) });
                });
                inner = live.length > MAX_WAYS ? [hullOf(live)]
                    : live.length ? live
                        : dead.length === 1 ? dead[0]
                            // every alternative is dead, each for its own reason: that is
                            // the group's doing, and is said of the group
                            : { kind: "no-alternative", culprits: [te],
                                reason: "none of its alternatives can be matched: " + dead.map((c, i) => `(${i + 1}) ${c.reason}`).join("; ") };
            }
            if (isDead(inner))
                return min > 0 ? inner : [NOTHING];
            if (min === 1 && max === 1)
                return inner;
            // optional, and more than one predicate's worth: all of it or none
            if (min === 0 && max === 1 && (inner.length > 1 || inner[0].arcs.size > 1) && inner.length < MAX_WAYS)
                return [...inner, NOTHING];
            // repeated: one way is exact; alternatives, repeated, are their bounds
            return [scaleWay(inner.length === 1 ? inner[0] : hullOf(inner), min, max)];
        };
        const own = count(shape.expression);
        if (isDead(own))
            profile.dead = own;
        profile.ways = (isDead(own) ? [NOTHING] : own).map(w => this.mentioning(w, mentioned));
        profile.arcs = hullOf(profile.ways).arcs;
        this.computing.delete(shape);
        return profile;
    }
    arcText(key) {
        return key.startsWith("^") ? "^" + this.show(key.slice(1)) : this.show(key);
    }
    /** the shape a reason is about, as the label of the declaration it is written in */
    nameOf(shape) {
        const where = this.whereIs.get(shape);
        return where ? this.show(where.shape) : "a nested shape";
    }
    /**
     * Each choice of a way through each of `shapes`, and why no node can have
     * the arcs it asks for.  `literals` are the node constraints that make
     * the node a literal, if any do.
     */
    shapeWays(shapes, literals) {
        // a shape met again while its own demands are being worked out asks
        // nothing yet: concluding less is always safe
        shapes = shapes.filter(s => !this.computing.has(s));
        const profiles = shapes.map(s => this.profile(s));
        const names = shapes.map(s => this.nameOf(s));
        for (let i = 0; i < shapes.length; i++) {
            const dead = profiles[i].dead;
            if (dead)
                return [{ choices: [], conflict: shapes.length === 1 ? dead
                            : { ...dead, reason: `${names[i]} can't be satisfied: ${dead.reason}` } }];
        }
        let lists = profiles.map(p => p.ways);
        if (lists.reduce((n, l) => n * l.length, 1) > MAX_COMBINATIONS)
            lists = profiles.map(p => [{ arcs: p.arcs, choices: [] }]);
        const out = [];
        const pick = (i, chosen) => {
            if (i < lists.length) {
                for (const w of lists[i])
                    pick(i + 1, chosen.concat([w]));
                return;
            }
            out.push({ choices: [].concat(...chosen.map(w => w.choices)),
                conflict: this.arcsConflict(shapes, profiles, chosen, names, literals) });
        };
        pick(0, []);
        return out;
    }
    /** why no node has the arcs these ways ask for, one way per shape */
    arcsConflict(shapes, profiles, ways, names, literals) {
        const oneName = names.every(n => n === names[0]);
        /** what in shape `i` speaks of `key`: its constraints, or the shape
         * itself when it only rules the predicate out */
        const speaking = (i, key) => {
            const a = ways[i].arcs.get(key);
            return a && a.tcs.length ? a.tcs : [shapes[i]];
        };
        const keys = unique([].concat(...ways.map(w => Array.from(w.arcs.keys()))));
        for (const key of keys) {
            const inverse = key.startsWith("^");
            const predicate = key.replace(/^\^/, "");
            let lo = 0, loBy = -1, hi = Infinity, hiBy = -1;
            profiles.forEach((p, i) => {
                const a = ways[i].arcs.get(key);
                if (a && a.min > lo) {
                    lo = a.min;
                    loBy = i;
                }
                const most = a ? (p.open || (!inverse && p.extra.has(predicate)) ? Infinity : a.max)
                    : (p.closed && !p.open && !inverse ? 0 : Infinity);
                if (most < hi) {
                    hi = most;
                    hiBy = i;
                }
            });
            if (lo > hi)
                return {
                    kind: "cardinality",
                    culprits: unique([...speaking(loBy, key), ...speaking(hiBy, key)]),
                    reason: loBy === hiBy
                        ? `${names[loBy]} needs ${lo} ${this.arcText(key)} and allows ${hi}`
                        : `${oneName ? "one of its shapes" : names[loBy]} needs at least ${lo} ${this.arcText(key)} and `
                            + `${oneName ? "another" : names[hiBy]} allows ${hi === 0 ? "none" : "at most " + hi}`,
                };
            if (lo < 1)
                continue;
            // every arc with this predicate has to be something each shape that
            // doesn't call it EXTRA accepts
            const restricting = profiles.map((p, i) => {
                const a = ways[i].arcs.get(key);
                return a !== undefined && !p.open && !(!inverse && p.extra.has(predicate));
            });
            const restricts = ways.map((w, i) => restricting[i] ? orOf(w.arcs.get(key).tcs.map(tc => tc.valueExpr)) : undefined);
            for (let i = 0; i < ways.length; i++) {
                const a = ways[i].arcs.get(key);
                if (!a || a.min < 1)
                    continue;
                const others = restricts.filter((_r, j) => j !== i);
                const needed = a.mandatory.length
                    ? a.mandatory.map(tc => andOf([tc.valueExpr, ...others]))
                    : [andOf([orOf(a.tcs.map(tc => tc.valueExpr)), ...others])];
                for (const expr of needed) {
                    const why = expr === undefined ? null : this.valueConflict(expr);
                    if (why === null)
                        continue;
                    const constraints = unique([].concat(a.tcs, ...ways.map((w, j) => j !== i && restricting[j] ? w.arcs.get(key).tcs : [])))
                        .filter((tc) => tc.valueExpr !== undefined);
                    return shapes.length === 1
                        ? { kind: "required-value", culprits: constraints, cause: why,
                            reason: `it needs ${this.arcText(key)}, whose value can't be satisfied: ${why.reason}` }
                        : { kind: "arc-value", culprits: constraints, cause: why,
                            reason: `no ${this.arcText(key)} value suits ${oneName ? "all of its shapes" : unique(names).join(" and ")}: ${why.reason}` };
                }
            }
        }
        // a literal has no arcs out of it
        if (literals.length)
            for (let i = 0; i < ways.length; i++)
                for (const [key, arc] of ways[i].arcs)
                    if (!key.startsWith("^") && arc.min > 0)
                        return { kind: "literal-with-arcs", culprits: [...literals, ...speaking(i, key)],
                            reason: `a literal (${literals.map(nc => (0, values_1.showNC)(nc, this.show)).join(" AND ")}) has no ${this.arcText(key)}, which ${names[i]} needs` };
        return null;
    }
    // -- satisfiability ---------------------------------------------------------------
    /** every way to satisfy the conjunct, and what rules each out */
    conjunctWays(c) {
        const all = (conflict) => [{ choices: c.choices, conflict }];
        if (c.opaque)
            return all(null);
        const values = (0, values_1.ncConflict)(c.ncs, c.notNcs, this.show);
        if (values !== null)
            return all(values);
        for (const not of c.notShapes)
            if (not.expression === undefined && !not.closed && !(not.extends || []).length)
                return all({ kind: "not-anything", culprits: [not],
                    reason: "everything satisfies the empty shape, so nothing satisfies NOT of it" });
        for (const not of c.notShapes) {
            const same = c.shapes.find(s => s === not || JSON.stringify(s) === JSON.stringify(not));
            if (same !== undefined)
                return all({ kind: "contradiction", culprits: unique([same, not]),
                    reason: "the same shape is both required and excluded" });
        }
        if (c.shapes.length === 0)
            return all(null);
        const literals = c.ncs.filter(nc => { const k = (0, values_1.kindsOf)(nc); return k.size === 1 && k.has("literal"); });
        return this.shapeWays(c.shapes, literals).map(o => ({ choices: c.choices.concat(o.choices), conflict: o.conflict }));
    }
    /** why nothing satisfies the conjunct, or null when no reason is found */
    conjunctConflict(c) {
        const ways = this.conjunctWays(c);
        return ways.some(w => w.conflict === null) ? null
            : this.together(ways.map(w => w.conflict), "whichever alternative of its triple expressions is taken");
    }
    /** every one of them: one conflict, said once where they say the same */
    together(conflicts, lead) {
        const distinct = conflicts.filter((c, i) => conflicts.findIndex(d => d.reason === c.reason) === i);
        if (distinct.length === 1)
            return distinct[0];
        return { kind: distinct.every(c => c.kind === distinct[0].kind) ? distinct[0].kind : "no-alternative",
            culprits: unique([].concat(...distinct.map(c => c.culprits))),
            reason: `${lead}: ` + distinct.map((c, i) => `(${i + 1}) ${c.reason}`).join("; ") };
    }
    /**
     * Why nothing can satisfy `expr`, or null.
     *
     * Shapes refer to each other, and to themselves; an expression met again
     * while it is being decided is taken to be satisfiable, which is ShEx's
     * own reading of recursion (a node conforms unless something says it
     * doesn't).
     */
    conflict(expr) {
        const key = typeof expr === "string" ? expr : JSON.stringify(expr);
        const known = this.unsat.get(key);
        // An expression written twice is decided once -- and then worked
        // through again for the second, since what is at odds is *its* atoms
        if (known !== undefined && (typeof expr === "string" || known.expr === expr || this.assumed.has(key)))
            return known.conflict;
        if (known === undefined && (this.assumed.has(key) || this.notShown.has(key)))
            return null;
        this.assumed.add(key);
        const conflicts = [];
        let satisfiable = false;
        for (const conjunct of this.dnf(expr)) {
            const why = this.conjunctConflict(conjunct);
            if (why === null) {
                satisfiable = true;
                break;
            }
            conflicts.push(why);
        }
        this.assumed.delete(key);
        if (!satisfiable && conflicts.length === 0 && typeof expr === "string") {
            const decl = this.index.shapes.get(expr);
            if (decl && decl.type === "ShapeDecl" && decl.abstract && this.concreteExtenders(expr).length === 0)
                conflicts.push({ kind: "abstract", culprits: [decl], reason: "it is ABSTRACT and nothing that isn't extends it" });
        }
        if (satisfiable || conflicts.length === 0) {
            if (known !== undefined)
                return known.conflict;
            this.notShown.add(key);
            return null;
        }
        const conflict = this.together(conflicts, "none of its alternatives can be");
        this.unsat.set(key, { expr, conflict });
        return conflict;
    }
    /** ...of a value expression: a reference that can't be satisfied is said
     * to be one, with why as its cause */
    valueConflict(expr) {
        const why = this.conflict(expr);
        return why === null || typeof expr !== "string" ? why
            : { kind: "reference", culprits: [], cause: why, reason: `${this.show(expr)} can't be satisfied: ${why.reason}` };
    }
    /** `conflict`, in words */
    whyNot(expr) {
        const why = this.valueConflict(expr);
        return why === null ? null : why.reason;
    }
    /**
     * Decide every declaration, to a fixed point.
     *
     * "Assumed satisfiable while being decided" can be wrong the first time
     * round -- A is decided on the assumption that B is fine, and then B
     * turns out not to be -- so what was not shown unsatisfiable is asked
     * again until a pass finds nothing new.
     */
    settle() {
        for (;;) {
            const before = this.unsat.size;
            this.notShown.clear();
            this.profiles.clear();
            this.owns.clear();
            for (const decl of this.schema.shapes || [])
                this.conflict(decl.id);
            if (this.unsat.size === before)
                return;
        }
    }
}
exports.Analyzer = Analyzer;
//# sourceMappingURL=satisfy.js.map

/***/ },

/***/ 289
(__unused_webpack_module, exports, __webpack_require__) {

"use strict";

var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __exportStar = (this && this.__exportStar) || function(m, exports) {
    for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports, p)) __createBinding(exports, m, p);
};
Object.defineProperty(exports, "__esModule", ({ value: true }));
exports.sampleRegex = exports.showTerm = exports.showNC = exports.candidates = exports.ncConflict = exports.termMatches = exports.toTurtle = exports.Synthesizer = exports.synthesize = exports.excerpt = exports.locate = exports.resolve = exports.pointers = exports.unsatisfiable = exports.Analyzer = exports.connect = exports.lean = exports.dependencies = exports.references = exports.effects = exports.conflictKinds = exports.iri = void 0;
exports.toStore = toStore;
exports.verify = verify;
exports.ambiguous = ambiguous;
exports.synthesizeAndVerify = synthesizeAndVerify;
/**
 * @shexjs/schema-analysis: questions about a schema rather than about data.
 *
 *   unsatisfiable(schema)          shape expressions nothing can satisfy, and why
 *   ambiguous(schema, labels?)     pairs of shapes one node can satisfy together, with the node
 *   synthesize(schema, targets)    data in which each target has a conforming node
 *   verify(schema, synthesized)    ...as the validator sees it
 *   lean(schema, labels)           the schema with only those shapes and what they depend on
 *   connect(schema, labels)        the shortest property paths joining those shapes
 *
 * A schema is ShExJ as @shexjs/parser gives it (ShapeDecls around shapes;
 * `_prefixes` and `_base` are used to write names the way the schema does).
 * A schema with IMPORTs wants them merged in first -- @shexjs/loader does
 * that -- since everything here follows references.
 */
const types_1 = __webpack_require__(340);
const satisfy_1 = __webpack_require__(472);
const synthesize_1 = __webpack_require__(649);
__exportStar(__webpack_require__(340), exports);
/**
 * What this package implements, as an IRI: the name another implementation
 * uses to say it answers the same questions in the same terms -- the kinds
 * of conflict (`<iri>#arc-value`, ...) and their effects
 * (`<iri>#alternative`, ...) are terms in it.  See the README.
 */
exports.iri = "http://shex.io/extensions/SchemaAnalysis/";
exports.conflictKinds = ["node-kind", "datatype", "numeric-range", "length", "value-set", "excluded", "cardinality",
    "arc-value", "required-value", "literal-with-arcs", "contradiction", "not-anything",
    "abstract", "reference", "no-alternative"];
exports.effects = ["declaration", "alternative", "constraint", "vacuous", "part"];
var graph_1 = __webpack_require__(593);
Object.defineProperty(exports, "references", ({ enumerable: true, get: function () { return graph_1.references; } }));
Object.defineProperty(exports, "dependencies", ({ enumerable: true, get: function () { return graph_1.dependencies; } }));
Object.defineProperty(exports, "lean", ({ enumerable: true, get: function () { return graph_1.lean; } }));
Object.defineProperty(exports, "connect", ({ enumerable: true, get: function () { return graph_1.connect; } }));
var satisfy_2 = __webpack_require__(472);
Object.defineProperty(exports, "Analyzer", ({ enumerable: true, get: function () { return satisfy_2.Analyzer; } }));
var unsatisfiable_1 = __webpack_require__(833);
Object.defineProperty(exports, "unsatisfiable", ({ enumerable: true, get: function () { return unsatisfiable_1.unsatisfiable; } }));
var where_1 = __webpack_require__(70);
Object.defineProperty(exports, "pointers", ({ enumerable: true, get: function () { return where_1.pointers; } }));
Object.defineProperty(exports, "resolve", ({ enumerable: true, get: function () { return where_1.resolve; } }));
Object.defineProperty(exports, "locate", ({ enumerable: true, get: function () { return where_1.locate; } }));
Object.defineProperty(exports, "excerpt", ({ enumerable: true, get: function () { return where_1.excerpt; } }));
var synthesize_2 = __webpack_require__(649);
Object.defineProperty(exports, "synthesize", ({ enumerable: true, get: function () { return synthesize_2.synthesize; } }));
Object.defineProperty(exports, "Synthesizer", ({ enumerable: true, get: function () { return synthesize_2.Synthesizer; } }));
Object.defineProperty(exports, "toTurtle", ({ enumerable: true, get: function () { return synthesize_2.toTurtle; } }));
var values_1 = __webpack_require__(483);
Object.defineProperty(exports, "termMatches", ({ enumerable: true, get: function () { return values_1.termMatches; } }));
Object.defineProperty(exports, "ncConflict", ({ enumerable: true, get: function () { return values_1.ncConflict; } }));
Object.defineProperty(exports, "candidates", ({ enumerable: true, get: function () { return values_1.candidates; } }));
Object.defineProperty(exports, "showNC", ({ enumerable: true, get: function () { return values_1.showNC; } }));
Object.defineProperty(exports, "showTerm", ({ enumerable: true, get: function () { return values_1.showTerm; } }));
var regex_sample_1 = __webpack_require__(617);
Object.defineProperty(exports, "sampleRegex", ({ enumerable: true, get: function () { return regex_sample_1.sampleRegex; } }));
const { ShExValidator } = __webpack_require__(179);
const { ctor: RdfJsDb } = __webpack_require__(707);
const ShExTerm = __webpack_require__(811);
const N3 = __webpack_require__(515);
/** the triples as an RDF/JS store */
function toStore(synthesized) {
    const store = new N3.Store();
    for (const t of synthesized.triples)
        store.addQuad(N3.DataFactory.quad(ShExTerm.ld2RdfJsTerm(t.subject), N3.DataFactory.namedNode(t.predicate), ShExTerm.ld2RdfJsTerm(t.object)));
    return store;
}
/**
 * What the validator makes of synthesized data: each node of its shape map,
 * validated against its shape over its triples.  This is the judge -- the
 * synthesizer reads node constraints its own way, and what it wrote
 * conforms when this says so.
 */
function verify(schema, synthesized) {
    if (synthesized.shapeMap.length === 0)
        return [];
    const validator = new ShExValidator(schema, RdfJsDb(toStore(synthesized)), {});
    return synthesized.shapeMap.map(({ node, shape }) => {
        let result;
        try {
            result = validator.validateShapeMap([{ node, shape }])[0];
        }
        catch (e) {
            result = { status: "error", reason: e && e.message || String(e) };
        }
        return { node, shape, conformant: result.status === "conformant", result };
    });
}
/**
 * Which pairs of shapes can one node satisfy together.
 *
 * Two shapes are mutually ambiguous when some node, in some graph, conforms
 * to both: the data doesn't say which it is.  Shapes that are open (not
 * CLOSED) usually are, with anything that shares none of their required
 * predicates' values -- `<S21> { :foo . ; :bar . ? }` and
 * `<S22> { :foo . ; :baz . ? }` are, by `<n> :foo 1`.  The witness is the
 * least data that conforms to both.
 */
function ambiguous(schema, labels, opts = {}) {
    const analyzer = opts.analyzer || new satisfy_1.Analyzer(schema, opts);
    if (!opts.analyzer)
        analyzer.settle();
    const show = (0, types_1.shower)(schema, opts);
    const among = labels && labels.length ? labels : (schema.shapes || []).map((d) => d.id);
    const out = [];
    let pairs = 0;
    const max = opts.maxPairs === undefined ? 5000 : opts.maxPairs;
    for (let i = 0; i < among.length; i++)
        for (let j = i + 1; j < among.length; j++) {
            if (pairs++ >= max)
                return out;
            const [a, b] = [among[i], among[j]];
            const alone = analyzer.whyNot(a) || analyzer.whyNot(b);
            if (alone !== null) {
                out.push({ a, b, status: "distinct", reason: alone });
                continue;
            }
            const both = { type: "ShapeAnd", shapeExprs: [a, b] };
            const why = analyzer.whyNot(both);
            if (why !== null) {
                out.push({ a, b, status: "distinct", reason: why });
                continue;
            }
            const witness = (0, synthesize_1.synthesize)(schema, [[a, b]], { ...opts, analyzer });
            const verdicts = witness.problems.length ? [] : verify(schema, witness);
            if (verdicts.length === 2 && verdicts.every(v => v.conformant))
                out.push({ a, b, status: "ambiguous", witness });
            else
                out.push({ a, b, status: "unknown", witness,
                    reason: witness.problems.length ? witness.problems.join("; ")
                        : `no reason found that a node can't be both ${show(a)} and ${show(b)}, and the data made for one did not validate` });
        }
    return out;
}
/** synthesize, then verify: the data, and what the validator said of it */
function synthesizeAndVerify(schema, targets, opts = {}) {
    const made = (0, synthesize_1.synthesize)(schema, targets, opts);
    const verdicts = verify(schema, made);
    const wanted = targets.reduce((n, t) => n + (Array.isArray(t) ? t.length : 1), 0);
    return { ...made, verdicts, conformant: verdicts.length === wanted && verdicts.every(v => v.conformant) };
}
//# sourceMappingURL=schema-analysis.js.map

/***/ },

/***/ 649
(__unused_webpack_module, exports, __webpack_require__) {

"use strict";

Object.defineProperty(exports, "__esModule", ({ value: true }));
exports.Synthesizer = void 0;
exports.toTurtle = toTurtle;
exports.synthesize = synthesize;
/**
 * Data that conforms: for each shape asked for, a node and the arcs that
 * make it one.
 *
 * The data is *mutually consistent*: one graph, and one node per shape, so
 * where `<Order>` needs a `:customer @<Customer>` and Customer was asked for
 * too, the order's customer is that customer.  That is also what makes
 * recursion stop -- a shape that refers back to itself is pointed at the
 * node already being built, which under ShEx's reading of recursion is a
 * node that conforms.
 *
 * It is the least data that will do: required arcs only, the first
 * alternative that can be satisfied, the smallest counts.  Nothing here is
 * taken on trust; `verify` hands the result to the validator and reports
 * what it says, so a synthesis this got wrong is reported as one.
 */
const types_1 = __webpack_require__(340);
const satisfy_1 = __webpack_require__(472);
const values_1 = __webpack_require__(483);
class Synthesizer {
    /** write what was left for last */
    flush() {
        this.flushing = true;
        while (this.deferred.length)
            this.deferred.shift()();
        this.flushing = false;
    }
    constructor(schema, opts = {}) {
        this.triples = [];
        this.problems = [];
        this.tripleKeys = new Set();
        this.made = new Map(); // expression key (+ "#n") -> the node made for it
        this.byTerm = new Map(); // term -> the shapes its arcs were written for
        this.minted = new Map(); // name -> how many nodes have it
        this.blanks = 0;
        /** Arcs to plain values, left until every node has the arcs that join it
         * to other nodes.  `<S53> { :bar . }` is satisfied by the `:bar` some
         * other shape's `^:bar @<S53>` gave it, and can only know that once that
         * arc is written; writing a value of its own first would leave it with
         * one arc too many. */
        this.deferred = [];
        this.flushing = false;
        this.schema = schema;
        if (opts.analyzer) {
            this.analyzer = opts.analyzer;
        }
        else {
            this.analyzer = new satisfy_1.Analyzer(schema, opts);
            this.analyzer.settle();
        }
        this.base = opts.base || "http://a.example/";
        this.show = (0, types_1.shower)(schema, opts);
    }
    problem(text) {
        if (!this.problems.includes(text))
            this.problems.push(text);
    }
    add(subject, predicate, object) {
        const key = (0, values_1.termKey)(subject) + " " + predicate + " " + (0, values_1.termKey)(object);
        if (!this.tripleKeys.has(key)) {
            this.tripleKeys.add(key);
            this.triples.push({ subject: subject, predicate, object });
        }
        return this.triples.findIndex(t => (0, values_1.termKey)(t.subject) + " " + t.predicate + " " + (0, values_1.termKey)(t.object) === key);
    }
    /** a name for a node of this expression: the shape's own local name, where it has one */
    hintFor(expr) {
        const label = typeof expr === "string" ? expr
            : expr && expr.type === "ShapeAnd" ? (expr.shapeExprs.find((e) => typeof e === "string") || "") : "";
        const local = /([A-Za-z0-9_]+)[^A-Za-z0-9_]*$/.exec(label);
        return local ? local[1].replace(/Shape$/, "").replace(/^(.)/, c => c.toLowerCase()) || "node" : "node";
    }
    /** the conjunct to build: the first the analysis has nothing against */
    choose(expr) {
        const ways = this.analyzer.dnf(expr);
        return ways.find(c => !c.opaque && this.analyzer.conjunctConflict(c) === null)
            || ways.find(c => this.analyzer.conjunctConflict(c) === null)
            || ways[0];
    }
    /** has this term been built (or is it plainly) something `expr` accepts */
    plausible(term, expr) {
        if (expr === undefined)
            return true;
        return this.analyzer.dnf(expr).some(c => !c.opaque
            && c.ncs.every(nc => (0, values_1.termMatches)(term, nc))
            && !c.notNcs.some(nc => (0, values_1.termMatches)(term, nc))
            && (c.shapes.length === 0
                || ((0, values_1.kindOf)(term) !== "literal"
                    && c.shapes.every(s => (this.byTerm.get((0, values_1.termKey)(term)) || new Set()).has(s)))));
    }
    /**
     * A term that satisfies `expr`, with whatever arcs that takes.
     *
     * `nth` asks for another one: the second and later nodes of a shape, for
     * a constraint that wants two.  `avoid` is the terms it must differ from.
     */
    termFor(expr, opts = {}) {
        const key = (typeof expr === "string" ? expr : JSON.stringify(expr || null)) + "#" + (opts.nth || 0);
        const conjunct = this.choose(expr);
        if (conjunct === undefined) {
            this.problem(`${opts.what || "a value"} can't be satisfied by anything`);
            return null;
        }
        const why = this.analyzer.conjunctConflict(conjunct);
        if (why !== null) {
            this.problem(`${opts.what || "a value"} can't be satisfied: ${why.reason}`);
            return null;
        }
        if (conjunct.opaque)
            this.problem(`${opts.what || "a value"} depends on something not defined here (EXTERNAL, or an unresolved reference); it is written as if that asked nothing`);
        const needsNode = conjunct.shapes.length > 0;
        if (needsNode) {
            const already = this.made.get(key);
            if (already && !(opts.avoid && opts.avoid.has((0, values_1.termKey)(already.term))))
                return already.term;
        }
        const hint = this.hintFor(expr);
        const stem = this.base + hint + (/\d$/.test(hint) ? "_" : "");
        const wanted = {
            subject: !!opts.subject || (needsNode && conjunct.shapes.some(s => this.needsArcsOut(s))),
            node: needsNode,
            avoid: opts.avoid,
            mint: (n) => stem + ((this.minted.get(hint) || 0) + n + 1),
            bnode: (n) => "_:b" + (this.blanks + n),
        };
        let term = null;
        for (const candidate of (0, values_1.candidates)(conjunct.ncs, conjunct.notNcs, wanted)) {
            // a node that already stands for something else is not this one too
            if (needsNode && this.byTerm.has((0, values_1.termKey)(candidate)))
                continue;
            term = candidate;
            break;
        }
        if (term === null) {
            this.problem(`no value found for ${opts.what || "a value"}`
                + (conjunct.ncs.length ? ` (${conjunct.ncs.map(nc => (0, values_1.showNC)(nc, this.show)).join(" AND ")})` : ""));
            return null;
        }
        if (typeof term === "string" && term.startsWith(stem) && /^\d+$/.test(term.slice(stem.length)))
            this.minted.set(hint, Number(term.slice(stem.length)));
        if (typeof term === "string" && term.startsWith("_:b"))
            this.blanks++;
        if (needsNode) {
            // said before its arcs are written: a shape that refers back to
            // itself finds this node rather than starting another
            this.made.set(key, { term, shapes: new Set(conjunct.shapes) });
            const shapes = this.byTerm.get((0, values_1.termKey)(term)) || new Set();
            conjunct.shapes.forEach(s => shapes.add(s));
            this.byTerm.set((0, values_1.termKey)(term), shapes);
            if (opts.link)
                opts.link(term);
            this.writeArcs(term, conjunct.shapes);
        }
        return term;
    }
    needsArcsOut(shape) {
        for (const [key, arc] of this.analyzer.profile(shape).arcs)
            if (!key.startsWith("^") && arc.min > 0)
                return true;
        return false;
    }
    /** the triple expressions whose arcs a shape's node needs: its own, and
     * those of what it extends */
    expressionsOf(shape, seen = new Set()) {
        if (seen.has(shape))
            return []; // each base once: a diamond has one top
        seen.add(shape);
        const out = [];
        for (const ext of shape.extends || []) {
            const way = this.analyzer.dnf(ext, false, [], true)[0];
            for (const base of (way && way.shapes) || [])
                out.push(...this.expressionsOf(base, seen));
        }
        if (shape.expression !== undefined)
            out.push(shape.expression);
        return out;
    }
    /** the arcs `node` needs to satisfy every one of `shapes` */
    writeArcs(node, shapes) {
        const profiles = shapes.map(s => this.analyzer.profile(s));
        shapes.forEach((shape, i) => {
            // the arcs this shape has matched a constraint with: an arc written
            // for another shape counts, once
            const claimed = new Set();
            /** what every arc with this predicate must be, for the other shapes */
            const others = (key) => profiles.map((p, j) => {
                const a = p.arcs.get(key);
                return j !== i && a && !p.open && !(!key.startsWith("^") && p.extra.has(key.replace(/^\^/, "")))
                    ? (0, satisfy_1.orOf)(a.tcs.map(tc => tc.valueExpr)) : undefined;
            });
            const constraint = (tc, times) => {
                const key = (0, satisfy_1.arcKey)(tc);
                let need = (tc.min === undefined ? 1 : tc.min) * times;
                if (need === 0)
                    return;
                const value = (0, satisfy_1.andOf)([tc.valueExpr, ...others(key)]);
                // arcs to other nodes now; arcs to plain values once those are in
                const way = this.choose(value);
                if (!this.flushing && !(way && way.shapes.length)) {
                    this.deferred.push(() => constraint(tc, times));
                    return;
                }
                // arcs already there that this constraint can have
                this.triples.forEach((t, at) => {
                    if (need === 0 || claimed.has(at) || t.predicate !== tc.predicate)
                        return;
                    const here = tc.inverse ? (0, values_1.termKey)(t.object) === (0, values_1.termKey)(node) : (0, values_1.termKey)(t.subject) === (0, values_1.termKey)(node);
                    if (here && this.plausible(tc.inverse ? t.subject : t.object, tc.valueExpr)) {
                        claimed.add(at);
                        need--;
                    }
                });
                const used = new Set(this.triples
                    .filter(t => t.predicate === tc.predicate
                    && (tc.inverse ? (0, values_1.termKey)(t.object) === (0, values_1.termKey)(node) : (0, values_1.termKey)(t.subject) === (0, values_1.termKey)(node)))
                    .map(t => (0, values_1.termKey)(tc.inverse ? t.subject : t.object)));
                const what = `${this.arcText(key)} of ${(0, values_1.showTerm)(node, this.show)}`;
                const arc = (other) => tc.inverse ? this.add(other, tc.predicate, node) : this.add(node, tc.predicate, other);
                for (let nth = 0; need > 0 && nth < need + used.size + 1; nth++) {
                    let linked = null;
                    const other = this.termFor(value, { nth, avoid: used, subject: !!tc.inverse, what,
                        link: made => { linked = made; arc(made); } });
                    if (other === null)
                        return;
                    if (used.has((0, values_1.termKey)(other)) && linked === null)
                        continue;
                    used.add((0, values_1.termKey)(other));
                    claimed.add(arc(other));
                    need--;
                }
                if (need > 0)
                    this.problem(`${what} needs ${need} more distinct value${need === 1 ? "" : "s"} than could be made`);
            };
            const seen = [];
            const walk = (te, times) => {
                if (te === undefined || te === null || times === 0)
                    return;
                if (typeof te === "string") {
                    const included = this.analyzer.index.tripleExprs.get(te);
                    if (included === undefined)
                        return this.problem(`&${this.show(te)} is defined nowhere in the schema`);
                    if (seen.includes(te))
                        return;
                    seen.push(te);
                    walk(included, times);
                    seen.pop();
                    return;
                }
                if (te.type === "TripleConstraint")
                    return constraint(te, times);
                const repeat = (te.min === undefined ? 1 : te.min) * times;
                if (te.type === "EachOf")
                    return te.expressions.forEach((e) => walk(e, repeat));
                // OneOf: the first alternative nothing is known against
                const pick = te.expressions.find((e) => this.viable(e)) || te.expressions[0];
                walk(pick, repeat);
            };
            this.expressionsOf(shape).forEach(te => walk(te, 1));
        });
    }
    /** can this triple expression be matched at all, as far as the analysis knows */
    viable(te) {
        if (te === undefined || te === null || typeof te === "string")
            return true;
        if (te.type === "TripleConstraint")
            return (te.min === 0) || te.valueExpr === undefined || this.analyzer.whyNot(te.valueExpr) === null;
        if (te.min === 0)
            return true;
        return te.type === "EachOf" ? te.expressions.every((e) => this.viable(e))
            : te.expressions.some((e) => this.viable(e));
    }
    arcText(key) {
        return key.startsWith("^") ? "^" + this.show(key.slice(1)) : this.show(key);
    }
}
exports.Synthesizer = Synthesizer;
/** Turtle, with the schema's prefixes where they apply */
function toTurtle(triples, schema) {
    const prefixes = (schema && schema._prefixes) || {};
    const used = new Set();
    const iri = (i) => {
        if (i.startsWith("_:"))
            return i;
        for (const p of Object.keys(prefixes).sort((a, b) => prefixes[b].length - prefixes[a].length)) {
            const ns = prefixes[p];
            if (ns && i.startsWith(ns) && /^([A-Za-z0-9_]([A-Za-z0-9_.-]*[A-Za-z0-9_-])?)?$/.test(i.slice(ns.length))) {
                used.add(p);
                return p + ":" + i.slice(ns.length);
            }
        }
        return "<" + i.replace(/[<>"{}|^`\\]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")) + ">";
    };
    const term = (t) => {
        if (typeof t === "string")
            return iri(t);
        const lex = JSON.stringify(t.value);
        if (t.language)
            return lex + "@" + t.language;
        if (t.type === types_1.XSD + "integer" && /^[+-]?\d+$/.test(t.value))
            return t.value;
        if (t.type === types_1.XSD + "decimal" && /^[+-]?\d*\.\d+$/.test(t.value))
            return t.value;
        if (t.type === types_1.XSD + "boolean" && /^(true|false)$/.test(t.value))
            return t.value;
        return t.type && t.type !== types_1.XSD + "string" ? lex + "^^" + iri(t.type) : lex;
    };
    const bySubject = new Map();
    for (const t of triples) {
        if (!bySubject.has(t.subject))
            bySubject.set(t.subject, []);
        bySubject.get(t.subject).push(t);
    }
    const body = [];
    for (const [subject, about] of bySubject) {
        const byPredicate = new Map();
        for (const t of about) {
            if (!byPredicate.has(t.predicate))
                byPredicate.set(t.predicate, []);
            byPredicate.get(t.predicate).push(t.object);
        }
        body.push(iri(subject) + "\n" + Array.from(byPredicate).map(([p, objects]) => "  " + (p === "http://www.w3.org/1999/02/22-rdf-syntax-ns#type" ? "a" : iri(p)) + " " + objects.map(term).join(", ")).join(" ;\n") + " .");
    }
    const header = Object.keys(prefixes).filter(p => used.has(p)).map(p => `PREFIX ${p}: <${prefixes[p]}>`);
    return (header.length ? header.join("\n") + "\n\n" : "") + body.join("\n\n") + (body.length ? "\n" : "");
}
/**
 * Data in which each target has a node that conforms.
 *
 * A target is a shape label, or several labels one node must satisfy
 * together (which is how two shapes are shown to be ambiguous: here is a
 * node that is both).
 */
function synthesize(schema, targets, opts = {}) {
    const synthesizer = new Synthesizer(schema, opts);
    const show = (0, types_1.shower)(schema, opts);
    const shapeMap = [];
    for (const target of targets) {
        const labels = Array.isArray(target) ? target : [target];
        const missing = labels.filter(l => !synthesizer.analyzer.index.shapes.has(l));
        if (missing.length) {
            synthesizer.problems.push(`${missing.map(show).join(", ")} ${missing.length === 1 ? "is" : "are"} not in the schema`);
            continue;
        }
        const expr = labels.length === 1 ? labels[0] : { type: "ShapeAnd", shapeExprs: labels };
        const node = synthesizer.termFor(expr, { what: `a node for ${labels.map(show).join(" and ")}` });
        if (node !== null)
            labels.forEach(shape => shapeMap.push({ node, shape }));
    }
    synthesizer.flush();
    const writeNode = (n) => typeof n === "string" ? (n.startsWith("_:") ? n : "<" + n + ">") : (0, values_1.showTerm)(n, i => "<" + i + ">");
    return {
        triples: synthesizer.triples,
        shapeMap,
        problems: synthesizer.problems,
        turtle: toTurtle(synthesizer.triples, schema),
        queryMap: shapeMap.map(({ node, shape }) => writeNode(node) + "@<" + shape + ">").join(",\n"),
    };
}
//# sourceMappingURL=synthesize.js.map

/***/ },

/***/ 340
(__unused_webpack_module, exports) {

"use strict";

Object.defineProperty(exports, "__esModule", ({ value: true }));
exports.RDF = exports.XSD = void 0;
exports.shower = shower;
exports.indexSchema = indexSchema;
exports.bodyOf = bodyOf;
exports.walkTripleExprs = walkTripleExprs;
exports.XSD = "http://www.w3.org/2001/XMLSchema#";
exports.RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
/** `:name` where the schema's prefixes allow, `<iri>` where they don't. */
function shower(schema, opts = {}) {
    if (opts.show)
        return opts.show;
    const prefixes = (schema && schema._prefixes) || {};
    const base = (schema && schema._base) || "";
    return (iri) => {
        if (typeof iri !== "string")
            return String(iri);
        if (iri.startsWith("_:"))
            return iri;
        let best = null;
        for (const p of Object.keys(prefixes)) {
            const ns = prefixes[p];
            if (ns && iri.startsWith(ns) && /^[A-Za-z0-9_][A-Za-z0-9_.-]*$|^$/.test(iri.slice(ns.length))) {
                const written = p + ":" + iri.slice(ns.length);
                if (best === null || written.length < best.length)
                    best = written;
            }
        }
        if (best !== null)
            return best;
        if (base && iri.startsWith(base) && /^[A-Za-z0-9_#][A-Za-z0-9_.#-]*$/.test(iri.slice(base.length)))
            return "<" + iri.slice(base.length) + ">";
        return "<" + iri + ">";
    };
}
function indexSchema(schema) {
    const shapes = new Map();
    const tripleExprs = new Map();
    const owner = new Map();
    for (const decl of (schema && schema.shapes) || []) {
        shapes.set(decl.id, decl);
        walkTripleExprs(bodyOf(decl), te => {
            if (typeof te === "object" && te.id !== undefined) {
                tripleExprs.set(te.id, te);
                owner.set(te.id, decl.id);
            }
        });
    }
    return { shapes, tripleExprs, owner };
}
/** a declaration's shape expression: what a ShapeDecl wraps, or (ShExJ 2.0)
 * the labelled expression itself */
function bodyOf(decl) {
    return decl && decl.type === "ShapeDecl" ? decl.shapeExpr : decl;
}
/** every triple expression under a shape expression, nested shapes included */
function walkTripleExprs(expr, visit) {
    if (!expr || typeof expr !== "object")
        return;
    switch (expr.type) {
        case "ShapeDecl": return walkTripleExprs(expr.shapeExpr, visit);
        case "ShapeAnd":
        case "ShapeOr": return expr.shapeExprs.forEach((e) => walkTripleExprs(e, visit));
        case "ShapeNot": return walkTripleExprs(expr.shapeExpr, visit);
        case "Shape": {
            const te = (t) => {
                if (!t || typeof t !== "object")
                    return;
                visit(t);
                if (t.type === "TripleConstraint")
                    walkTripleExprs(t.valueExpr, visit);
                else
                    (t.expressions || []).forEach(te);
            };
            return te(expr.expression);
        }
    }
}
//# sourceMappingURL=types.js.map

/***/ },

/***/ 833
(__unused_webpack_module, exports, __webpack_require__) {

"use strict";

Object.defineProperty(exports, "__esModule", ({ value: true }));
exports.unsatisfiable = unsatisfiable;
/**
 * The report: which of a schema's shape expressions can't be satisfied,
 * said of the syntax it was written as.
 *
 * The analysis (satisfy.ts) decides expressions in a normal form; this asks
 * it about every shape expression *as written* -- each declaration, and
 * each operand, value expression and nested shape inside one -- and says
 * the least it can: the smallest expression that can't be satisfied, once,
 * with what that does to what is around it.
 */
const types_1 = __webpack_require__(340);
const satisfy_1 = __webpack_require__(472);
const where_1 = __webpack_require__(70);
const startsWith = (path, prefix) => prefix.length <= path.length && prefix.every((s, i) => path[i] === s);
/**
 * What a dead expression does to what is around it: followed up from the
 * expression for as long as it decides the matter.  Nothing satisfies it;
 * so nothing satisfies an AND it is in, or a shape that needs it as a
 * value.  An OR, a `|` or a `?` gets by without it, and there it stops.
 * Under a NOT it turns over -- *everything* satisfies `NOT` of it -- and
 * that carries up through ORs, is turned back by another NOT, and anywhere
 * else just means the NOT says nothing.
 */
function effectOf(node) {
    let at = node, dead = true;
    for (;;) {
        if (at.parent === null)
            return dead ? "declaration" : "vacuous";
        const parent = at.parent;
        if (dead) {
            switch (at.role) {
                case "or": return "alternative";
                case "value":
                    if (at.how !== "needed")
                        return at.how === "optional" ? "constraint" : "alternative";
                    break;
                case "not":
                    dead = false;
                    break;
            }
            // what it is in can't be satisfied either -- if the analysis saw that
            if (dead && !parent.conflict)
                return "part";
        }
        else {
            if (at.role === "not")
                dead = true;
            else if (at.role !== "or")
                return "vacuous";
            if (dead && !parent.conflict)
                return "vacuous";
        }
        at = parent;
    }
}
/**
 * The shape expressions nothing can satisfy.
 *
 * One finding per thing that is wrong: the smallest expression that can't
 * be satisfied, not also everything it brings down with it -- `effect` says
 * how far that goes.  A declaration with a dead alternative is still
 * satisfiable, and still not what its author meant; so is an optional
 * constraint that can never match.
 *
 * Sound, not complete: what is reported can't be satisfied, and what isn't
 * reported may or may not be.
 */
function unsatisfiable(schema, opts = {}) {
    const analyzer = opts.analyzer || new satisfy_1.Analyzer(schema, opts);
    if (!opts.analyzer)
        analyzer.settle();
    const found = [];
    const where = (o) => {
        const at = analyzer.whereIs.get(o);
        return at ? located({ shape: at.shape, path: at.path }) : null;
    };
    const located = (at) => {
        const location = (0, where_1.locate)(schema, at);
        return location ? { ...at, location } : at;
    };
    const wheres = (objects) => {
        const out = [];
        for (const o of objects) {
            const at = where(o);
            if (at && !out.some(w => w.shape === at.shape && w.path.join("/") === at.path.join("/")))
                out.push(at);
        }
        return out;
    };
    const causeOf = (c) => c === undefined ? undefined
        : Object.assign({ kind: c.kind, reason: c.reason, culprits: wheres(c.culprits) }, c.cause ? { cause: causeOf(c.cause) } : {});
    /** what a conflict comes down to: the culprits at the bottom of its causes */
    const bottom = (c) => {
        let culprits = c.culprits;
        for (let cause = c.cause; cause !== undefined; cause = cause.cause)
            if (cause.culprits.length)
                culprits = cause.culprits;
        return culprits;
    };
    for (const decl of schema.shapes || []) {
        const root = decl.type === "ShapeDecl" ? ["shapeExpr"] : [];
        // -- the declaration's shape expressions, as written
        const nodes = [];
        const se = (expr, path, parent, role, tc, how) => {
            if (expr === undefined || expr === null)
                return;
            const node = { expr, path, parent, role, tc, how };
            nodes.push(node);
            if (typeof expr === "string")
                return; // a reference: what it names is reported where that is declared
            switch (expr.type) {
                case "ShapeAnd":
                case "ShapeOr":
                    expr.shapeExprs.forEach((x, i) => se(x, [...path, "shapeExprs", i], node, expr.type === "ShapeAnd" ? "and" : "or", tc));
                    break;
                case "ShapeNot":
                    se(expr.shapeExpr, [...path, "shapeExpr"], node, "not", tc);
                    break;
                case "Shape": {
                    (expr.extends || []).forEach((x, i) => se(x, [...path, "extends", i], node, "extends", tc));
                    const te = (t, tpath, how) => {
                        if (!t || typeof t !== "object")
                            return;
                        if (t.min === 0)
                            how = "optional";
                        if (t.type === "TripleConstraint")
                            se(t.valueExpr, [...tpath, "valueExpr"], node, "value", t, how);
                        else
                            (t.expressions || []).forEach((x, i) => te(x, [...tpath, "expressions", i], t.type === "OneOf" && t.expressions.length > 1 ? "alternative" : how));
                    };
                    te(expr.expression, [...path, "expression"], "needed");
                    break;
                }
            }
        };
        const body = (0, types_1.bodyOf)(decl);
        se(body, root, null, "root");
        for (const node of nodes)
            // the root is asked by label -- ABSTRACT is the declaration's -- and
            // a reference is said to be one
            node.conflict = node.parent === null && typeof body !== "string" ? analyzer.conflict(decl.id)
                : analyzer.valueConflict(node.expr);
        const dead = nodes.filter(n => n.conflict);
        /** is `culprit` something `node` accounts for: written in it, or what
         * the declaration it refers to comes down to */
        const accounts = (node, culprit) => {
            if (bottom(node.conflict).includes(culprit))
                return true;
            const at = analyzer.whereIs.get(culprit);
            return typeof node.expr !== "string" && at !== undefined && at.shape === decl.id && startsWith(at.path, node.path);
        };
        // -- the smallest of them: not what only fails because something in it does
        const reported = dead.filter(node => {
            // a reference to something that fails because of *this* declaration
            // (A needs B, B needs A and something that can't be) says nothing
            // the declaration's own finding doesn't
            if (typeof node.expr === "string")
                for (let c = node.conflict.cause; c !== undefined; c = c.cause)
                    if (c.culprits.some(o => (analyzer.whereIs.get(o) || { shape: "" }).shape === decl.id))
                        return false;
            // an OR all of whose alternatives are dead is its own finding: each
            // alternative is reported as one, and none of them is why the rest fail
            if (typeof node.expr === "object" && node.expr.type === "ShapeOr" && node.expr.shapeExprs.length > 1)
                return true;
            const culprits = bottom(node.conflict);
            const inside = dead.filter(d => d !== node && d.path.length > node.path.length && startsWith(d.path, node.path));
            return !(culprits.length && culprits.every(c => inside.some(d => accounts(d, c))));
        });
        for (const node of reported) {
            const effect = effectOf(node);
            const conflict = node.conflict;
            const at = located({ shape: decl.id, path: node.path });
            found.push(Object.assign({ shape: decl.id, at, effect, kind: conflict.kind, reason: conflict.reason,
                // a reference is itself what is wrong here; what is wrong there is the cause
                culprits: conflict.culprits.length === 0 && typeof node.expr === "string" ? [at] : wheres(conflict.culprits) }, conflict.cause ? { cause: causeOf(conflict.cause) } : {}, node.tc ? { predicate: node.tc.predicate, inverse: !!node.tc.inverse } : {}, { expr: node.expr }));
        }
        // -- alternatives that can be satisfied, and not here: each way through
        // the declaration (and through each value expression in it) takes some
        // alternatives; one that only ever turns up in ways that fail is dead
        for (const node of nodes) {
            if (node.conflict || !(node.role === "root" || node.role === "value"))
                continue;
            const tally = new Map();
            for (const conjunct of analyzer.dnf(node.parent === null ? decl.id : node.expr))
                for (const way of analyzer.conjunctWays(conjunct))
                    for (const site of new Set(way.choices)) {
                        if (!tally.has(site))
                            tally.set(site, { alive: false, conflicts: [] });
                        const t = tally.get(site);
                        if (way.conflict === null)
                            t.alive = true;
                        else if (!t.conflicts.some(c => c.reason === way.conflict.reason))
                            t.conflicts.push(way.conflict);
                    }
            for (const [site, t] of tally) {
                const parent = analyzer.whereIs.get(site.parent);
                if (t.alive || t.conflicts.length === 0 || !parent || parent.shape !== decl.id)
                    continue;
                const group = site.parent.type === "OneOf";
                const path = [...parent.path, group ? "expressions" : "shapeExprs", site.index];
                const alternative = group ? site.parent.expressions[site.index] : site.parent.shapeExprs[site.index];
                // said already, if it can't be satisfied anywhere
                if (found.some(f => f.shape === decl.id && startsWith(f.at.path, path) && !f.inContext)
                    || found.some(f => f.shape === decl.id && f.inContext && f.at.path.join("/") === path.join("/")))
                    continue;
                const reasons = t.conflicts.map(c => c.reason);
                found.push(Object.assign({ shape: decl.id, at: located({ shape: decl.id, path }), effect: "alternative", inContext: true,
                    kind: (t.conflicts.every(c => c.kind === t.conflicts[0].kind) ? t.conflicts[0].kind : "no-alternative"),
                    reason: "it can never be taken: " + (reasons.length === 1 ? reasons[0] : reasons.map((r, i) => `(${i + 1}) ${r}`).join("; ")),
                    culprits: wheres([].concat(...t.conflicts.map(c => c.culprits))) }, node.tc ? { predicate: node.tc.predicate, inverse: !!node.tc.inverse } : {}, alternative === undefined ? {} : { expr: alternative }));
            }
        }
    }
    // in the order they are written
    const order = new Map((schema.shapes || []).map((d, i) => [d.id, i]));
    const key = (f) => f.at.path.map(s => typeof s === "number" ? String(s).padStart(6, "0") : s).join("/");
    return found.sort((l, r) => (order.get(l.shape) - order.get(r.shape)) || (key(l) < key(r) ? -1 : key(l) > key(r) ? 1 : 0));
}
//# sourceMappingURL=unsatisfiable.js.map

/***/ },

/***/ 483
(__unused_webpack_module, exports, __webpack_require__) {

"use strict";

Object.defineProperty(exports, "__esModule", ({ value: true }));
exports.kindOf = kindOf;
exports.datatypeOf = datatypeOf;
exports.lexicalOf = lexicalOf;
exports.termKey = termKey;
exports.termMatches = termMatches;
exports.kindsOf = kindsOf;
exports.showNC = showNC;
exports.showTerm = showTerm;
exports.ncConflict = ncConflict;
exports.candidates = candidates;
/**
 * Node constraints, read as sets of terms: whether a term is in one, whether
 * several have anything in common, and a term that is in all of them.
 *
 * This is a second reading of what the validator reads, kept deliberately
 * smaller: it answers "could this be" for analysis and proposes candidates
 * for synthesis, and what it proposes is validated by the real validator
 * before anyone is told it conforms.
 */
const types_1 = __webpack_require__(340);
const regex_sample_1 = __webpack_require__(617);
const NUMERIC = ["integer", "decimal", "float", "double", "nonPositiveInteger", "negativeInteger", "long", "int",
    "short", "byte", "nonNegativeInteger", "unsignedLong", "unsignedInt", "unsignedShort",
    "unsignedByte", "positiveInteger"].map(n => types_1.XSD + n);
const INTEGERS = {
    integer: [-Infinity, Infinity], long: [-Infinity, Infinity], int: [-2147483648, 2147483647],
    short: [-32768, 32767], byte: [-128, 127], nonNegativeInteger: [0, Infinity], positiveInteger: [1, Infinity],
    nonPositiveInteger: [-Infinity, 0], negativeInteger: [-Infinity, -1], unsignedLong: [0, Infinity],
    unsignedInt: [0, 4294967295], unsignedShort: [0, 65535], unsignedByte: [0, 255],
};
const NUMERIC_FACETS = ["mininclusive", "minexclusive", "maxinclusive", "maxexclusive", "totaldigits", "fractiondigits"];
const LEXICAL = {
    boolean: /^(true|false|0|1)$/,
    decimal: /^[+-]?(\d+(\.\d*)?|\.\d+)$/,
    float: /^([+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?|[+-]?INF|NaN)$/,
    double: /^([+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?|[+-]?INF|NaN)$/,
    date: /^-?\d{4,}-\d\d-\d\d(Z|[+-]\d\d:\d\d)?$/,
    dateTime: /^-?\d{4,}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)?$/,
    time: /^\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)?$/,
    gYear: /^-?\d{4,}(Z|[+-]\d\d:\d\d)?$/,
};
function kindOf(term) {
    return typeof term !== "string" ? "literal" : term.startsWith("_:") ? "bnode" : "iri";
}
function datatypeOf(term) {
    if (typeof term === "string")
        return null;
    return term.language ? types_1.RDF + "langString" : term.type || types_1.XSD + "string";
}
/** what a facet is tested against: an IRI, a literal's lexical form */
function lexicalOf(term) {
    return typeof term === "string" ? (term.startsWith("_:") ? term.slice(2) : term) : term.value;
}
function termKey(term) {
    return typeof term === "string" ? term : JSON.stringify([term.value, term.type || "", (term.language || "").toLowerCase()]);
}
function numberOf(v) {
    return typeof v === "object" && v !== null ? Number(v.value) : Number(v);
}
/** does a value-set member admit the term */
function memberMatches(term, member) {
    const kind = kindOf(term);
    if (typeof member === "string")
        return term === member;
    if (member.type === undefined || "value" in member) { // an ObjectLiteral
        if (kind !== "literal")
            return false;
        const lit = term;
        return lit.value === member.value
            && (lit.language || "").toLowerCase() === (member.language || "").toLowerCase()
            && (lit.language ? true : (lit.type || types_1.XSD + "string") === (member.type || types_1.XSD + "string"));
    }
    const stemMatches = (stem, s) => typeof stem === "object" ? true /* Wildcard */ : s.startsWith(stem);
    const excluded = (test) => (member.exclusions || []).some(test);
    switch (member.type) {
        case "IriStem":
            return kind === "iri" && stemMatches(member.stem, term);
        case "IriStemRange":
            return kind === "iri" && stemMatches(member.stem, term)
                && !excluded(ex => typeof ex === "string" ? ex === term : term.startsWith(ex.stem));
        case "LiteralStem":
            return kind === "literal" && stemMatches(member.stem, lexicalOf(term));
        case "LiteralStemRange":
            return kind === "literal" && stemMatches(member.stem, lexicalOf(term))
                && !excluded(ex => typeof ex === "string" ? ex === lexicalOf(term) : lexicalOf(term).startsWith(ex.stem));
        case "Language":
            return kind === "literal" && (term.language || "").toLowerCase() === member.languageTag.toLowerCase();
        case "LanguageStem":
        case "LanguageStemRange": {
            const tag = kind === "literal" ? (term.language || "").toLowerCase() : "";
            if (!tag)
                return false;
            const under = (stem) => typeof stem === "object" || stem === "" || tag === stem.toLowerCase() || tag.startsWith(stem.toLowerCase() + "-");
            return under(member.stem)
                && !excluded(ex => typeof ex === "string" ? tag === ex.toLowerCase() : under(ex.stem));
        }
    }
    return false;
}
/** is the term in the node constraint's set */
function termMatches(term, nc) {
    const kind = kindOf(term);
    if (nc.nodeKind !== undefined
        && !(nc.nodeKind === kind || (nc.nodeKind === "nonliteral" && kind !== "literal")))
        return false;
    if (nc.datatype !== undefined) {
        if (datatypeOf(term) !== nc.datatype)
            return false;
        const local = nc.datatype.startsWith(types_1.XSD) ? nc.datatype.slice(types_1.XSD.length) : "";
        const lexical = INTEGERS[local] ? /^[+-]?\d+$/ : LEXICAL[local];
        if (lexical && !lexical.test(lexicalOf(term)))
            return false;
        if (INTEGERS[local] && (Number(lexicalOf(term)) < INTEGERS[local][0] || Number(lexicalOf(term)) > INTEGERS[local][1]))
            return false;
    }
    if (nc.values !== undefined && !nc.values.some((m) => memberMatches(term, m)))
        return false;
    const lex = lexicalOf(term);
    const length = Array.from(lex).length;
    if (nc.length !== undefined && length !== nc.length)
        return false;
    if (nc.minlength !== undefined && length < nc.minlength)
        return false;
    if (nc.maxlength !== undefined && length > nc.maxlength)
        return false;
    if (nc.pattern !== undefined) {
        try {
            if (!new RegExp(nc.pattern, (nc.flags || "").replace(/[^imsu]/g, "")).test(lex))
                return false;
        }
        catch (e) {
            // a pattern JavaScript can't read is not a reason to say no
        }
    }
    if (NUMERIC_FACETS.some(f => nc[f] !== undefined)) {
        if (kind !== "literal" || !NUMERIC.includes(datatypeOf(term)))
            return false;
        const n = Number(lex);
        if (Number.isNaN(n))
            return false;
        if (nc.mininclusive !== undefined && !(n >= numberOf(nc.mininclusive)))
            return false;
        if (nc.minexclusive !== undefined && !(n > numberOf(nc.minexclusive)))
            return false;
        if (nc.maxinclusive !== undefined && !(n <= numberOf(nc.maxinclusive)))
            return false;
        if (nc.maxexclusive !== undefined && !(n < numberOf(nc.maxexclusive)))
            return false;
        const digits = lex.replace(/^[+-]/, "").replace(/[eE].*$/, "");
        const [whole, fraction = ""] = digits.split(".");
        if (nc.totaldigits !== undefined
            && (whole.replace(/^0+/, "") + fraction.replace(/0+$/, "")).length > nc.totaldigits)
            return false;
        if (nc.fractiondigits !== undefined && fraction.replace(/0+$/, "").length > nc.fractiondigits)
            return false;
    }
    return true;
}
/** the kinds of term a node constraint can admit at all */
function kindsOf(nc) {
    let kinds = new Set(["iri", "bnode", "literal"]);
    const only = (allowed) => { kinds = new Set(allowed.filter(k => kinds.has(k))); };
    if (nc.nodeKind === "nonliteral")
        only(["iri", "bnode"]);
    else if (nc.nodeKind !== undefined)
        only([nc.nodeKind]);
    if (nc.datatype !== undefined || NUMERIC_FACETS.some(f => nc[f] !== undefined))
        only(["literal"]);
    if (nc.values !== undefined) {
        const members = new Set();
        for (const m of nc.values) {
            if (typeof m === "string")
                members.add("iri");
            else if (m.type === "IriStem" || m.type === "IriStemRange")
                members.add("iri");
            else
                members.add("literal");
        }
        only(Array.from(members));
    }
    return kinds;
}
/** a node constraint, about as ShExC writes it */
function showNC(nc, show) {
    const parts = [];
    if (nc.nodeKind)
        parts.push(nc.nodeKind.toUpperCase());
    if (nc.datatype)
        parts.push(show(nc.datatype));
    if (nc.values)
        parts.push("[" + nc.values.map((m) => showMember(m, show)).join(" ") + "]");
    for (const f of ["length", "minlength", "maxlength"].concat(NUMERIC_FACETS))
        if (nc[f] !== undefined)
            parts.push(f.replace(/^(min|max|total|fraction)/, m => m.toUpperCase()).toUpperCase() + " " + (typeof nc[f] === "object" ? nc[f].value : nc[f]));
    if (nc.pattern !== undefined)
        parts.push("/" + nc.pattern + "/" + (nc.flags || ""));
    return parts.join(" ") || ".";
}
function showTerm(term, show) {
    if (typeof term === "string")
        return term.startsWith("_:") ? term : show(term);
    if (term.language)
        return JSON.stringify(term.value) + "@" + term.language;
    if (term.type === types_1.XSD + "integer" || term.type === types_1.XSD + "decimal" || term.type === types_1.XSD + "boolean")
        return term.value;
    return JSON.stringify(term.value) + (term.type && term.type !== types_1.XSD + "string" ? "^^" + show(term.type) : "");
}
function showMember(m, show) {
    if (typeof m === "string" || m.type === undefined || "value" in m)
        return showTerm(m, show);
    const stem = (s, iri) => typeof s === "object" ? "." : iri ? show(s) : JSON.stringify(s);
    const minus = (m.exclusions || []).map((ex) => " - " + (typeof ex === "string" ? (m.type === "IriStemRange" ? show(ex) : m.type === "LanguageStemRange" ? "@" + ex : JSON.stringify(ex))
        : stem(ex.stem, m.type === "IriStemRange") + "~")).join("");
    switch (m.type) {
        case "IriStem":
        case "IriStemRange": return stem(m.stem, true) + "~" + minus;
        case "LiteralStem":
        case "LiteralStemRange": return stem(m.stem, false) + "~" + minus;
        case "Language": return "@" + m.languageTag;
        default: return "@" + (typeof m.stem === "object" ? "" : m.stem) + "~" + minus;
    }
}
/** the value-set members that are single terms, when every member is one */
function exactValues(nc) {
    if (nc.values === undefined)
        return null;
    return nc.values.every((m) => typeof m === "string" || m.type === undefined || "value" in m) ? nc.values : null;
}
/** the constraints a node constraint makes, by facet: what it is apart from
 * what is said about it */
function facetsOf(nc) {
    const out = {};
    for (const k of Object.keys(nc))
        if (!["type", "id", "annotations", "semActs"].includes(k))
            out[k] = JSON.stringify(nc[k]);
    return out;
}
/** every term that satisfies `nc` satisfies `wider`: `wider` asks nothing
 * `nc` doesn't ask too (a reading by syntax -- `IRI /^a/` is within `IRI`,
 * and that `[1]` is within `xsd:integer` is not seen here) */
function within(nc, wider) {
    const mine = facetsOf(nc), theirs = facetsOf(wider);
    return Object.keys(theirs).every(k => mine[k] === theirs[k]);
}
/**
 * Why no term can satisfy all of `ncs` and none of `nots`, or null when
 * that isn't shown.  Null is not "something can": patterns are not compared
 * with each other, and stems only where a finite set settles it.
 */
function ncWhy(ncs, nots, show) {
    const all = () => ncs.map(nc => showNC(nc, show)).join(" AND ");
    const excluding = () => nots.map(nc => "NOT " + showNC(nc, show)).join(" AND ");
    // a value set with nothing in it admits nothing, whatever stands beside it
    if (ncs.some(nc => nc.values !== undefined && nc.values.length === 0))
        return ["value-set", ncs.length === 1
                ? "an empty value set admits no value"
                : `no term is ${all()}: the value set is empty`];
    // kinds: what the constraints leave, less what a bare NOT IRI (or the like) takes away
    let kinds = ["iri", "bnode", "literal"];
    for (const nc of ncs)
        kinds = kinds.filter(k => kindsOf(nc).has(k));
    if (ncs.length && kinds.length === 0)
        return ["node-kind", `no term is ${all()}: they are different kinds of node`];
    for (const not of nots)
        if (Object.keys(facetsOf(not)).join() === "nodeKind")
            kinds = kinds.filter(k => !kindsOf(not).has(k));
    if (kinds.length === 0)
        return ["node-kind", `no term is ${[all(), excluding()].filter(s => s).join(" AND ")}: no kind of node is left`];
    // datatypes
    const datatypes = Array.from(new Set(ncs.filter(nc => nc.datatype !== undefined).map(nc => nc.datatype)));
    if (datatypes.length > 1)
        return ["datatype", `a literal has one datatype, not both ${datatypes.map(show).join(" and ")}`];
    // numeric range
    let lo = -Infinity, loOpen = false, hi = Infinity, hiOpen = false;
    for (const nc of ncs) {
        if (nc.mininclusive !== undefined && numberOf(nc.mininclusive) > lo) {
            lo = numberOf(nc.mininclusive);
            loOpen = false;
        }
        if (nc.minexclusive !== undefined && numberOf(nc.minexclusive) >= lo) {
            lo = numberOf(nc.minexclusive);
            loOpen = true;
        }
        if (nc.maxinclusive !== undefined && numberOf(nc.maxinclusive) < hi) {
            hi = numberOf(nc.maxinclusive);
            hiOpen = false;
        }
        if (nc.maxexclusive !== undefined && numberOf(nc.maxexclusive) <= hi) {
            hi = numberOf(nc.maxexclusive);
            hiOpen = true;
        }
    }
    if (lo > hi || (lo === hi && (loOpen || hiOpen)))
        return ["numeric-range", `no number is ${all()}: the range is empty`];
    if (datatypes.length === 1 && datatypes[0].startsWith(types_1.XSD) && INTEGERS[datatypes[0].slice(types_1.XSD.length)]) {
        const [tlo, thi] = INTEGERS[datatypes[0].slice(types_1.XSD.length)];
        const first = Math.max(tlo, loOpen ? Math.floor(lo) + 1 : Math.ceil(lo));
        const last = Math.min(thi, hiOpen ? Math.ceil(hi) - 1 : Math.floor(hi));
        if (first > last)
            return ["numeric-range", `no ${show(datatypes[0])} is ${all()}: the range holds no such number`];
    }
    // lengths
    let minLen = 0, maxLen = Infinity;
    for (const nc of ncs) {
        if (nc.length !== undefined) {
            minLen = Math.max(minLen, nc.length);
            maxLen = Math.min(maxLen, nc.length);
        }
        if (nc.minlength !== undefined)
            minLen = Math.max(minLen, nc.minlength);
        if (nc.maxlength !== undefined)
            maxLen = Math.min(maxLen, nc.maxlength);
    }
    if (minLen > maxLen)
        return ["length", `no term is ${all()}: the lengths exclude each other`];
    // a finite set settles it
    const finite = ncs.map(exactValues).filter(v => v !== null).sort((a, b) => a.length - b.length)[0];
    if (finite) {
        const left = finite.filter(v => ncs.every(nc => termMatches(v, nc)) && !nots.some(nc => termMatches(v, nc)));
        if (left.length === 0)
            return ["value-set", ncs.length === 1 && nots.length
                    ? `every value of ${all()} is excluded by ${excluding()}`
                    : `no value satisfies ${all()}` + (nots.length ? ` AND ${excluding()}` : "")];
    }
    // what is asked for is, as written, something that is excluded
    for (const not of nots)
        if (ncs.some(nc => within(nc, not)))
            return ["excluded", `no term is ${all()} AND ${excluding()}: whatever is the first is the second too`];
    return null;
}
/**
 * Why no term can satisfy all of `ncs` and none of `nots`, as the
 * constraints that are at odds: a conjunction of five in which two clash is
 * reported as the two.
 */
function ncConflict(ncs, nots, show) {
    if (ncWhy(ncs, nots, show) === null)
        return null;
    let needed = Array.from(new Set(ncs)), excluded = Array.from(new Set(nots));
    for (const nc of needed.slice()) {
        const without = needed.filter(x => x !== nc);
        if (ncWhy(without, excluded, show) !== null)
            needed = without;
    }
    for (const nc of excluded.slice()) {
        const without = excluded.filter(x => x !== nc);
        if (ncWhy(needed, without, show) !== null)
            excluded = without;
    }
    const [kind, reason] = ncWhy(needed, excluded, show);
    return { kind, reason, culprits: [...needed, ...excluded] };
}
/**
 * Terms that might satisfy `ncs`, most plausible first: value-set members,
 * then values made for the datatype and facets, then whatever kind of node
 * is allowed.  Every candidate offered has been tested against `ncs` and
 * `nots`; the generator ends when it runs out of ideas.
 */
function* candidates(ncs, nots, wanted) {
    const ok = (t) => (!wanted.subject || kindOf(t) !== "literal")
        && !(wanted.avoid && wanted.avoid.has(termKey(t)))
        && ncs.every(nc => termMatches(t, nc)) && !nots.some(nc => termMatches(t, nc));
    const offered = new Set();
    function* offer(t) {
        if (!offered.has(termKey(t)) && ok(t)) {
            offered.add(termKey(t));
            yield t;
        }
    }
    const TRIES = 24;
    const merged = Object.assign({}, ...ncs);
    const pattern = ncs.find(nc => nc.pattern !== undefined);
    let minLen = 0, maxLen = Infinity;
    for (const nc of ncs) {
        if (nc.length !== undefined) {
            minLen = Math.max(minLen, nc.length);
            maxLen = Math.min(maxLen, nc.length);
        }
        if (nc.minlength !== undefined)
            minLen = Math.max(minLen, nc.minlength);
        if (nc.maxlength !== undefined)
            maxLen = Math.min(maxLen, nc.maxlength);
    }
    /** strings the facets might take: from the pattern, else fitted to the lengths */
    function* strings(seed) {
        for (let n = 0; n < TRIES; n++) {
            let s;
            if (pattern) {
                s = (0, regex_sample_1.sampleRegex)(pattern.pattern, pattern.flags || "", n);
                if (s === null)
                    return;
            }
            else {
                s = n === 0 ? seed : seed + n;
            }
            if (s.length < minLen)
                s = s + "x".repeat(minLen - s.length);
            if (s.length > maxLen)
                s = (n ? String(n) : "") + s.slice(0, Math.max(0, maxLen - (n ? String(n).length : 0)));
            yield s;
        }
    }
    // value sets
    for (const nc of ncs.filter(nc => nc.values !== undefined)) {
        for (const m of nc.values) {
            if (typeof m === "string" || m.type === undefined || "value" in m) {
                yield* offer(m);
                continue;
            }
            const stem = typeof m.stem === "string" ? m.stem : "";
            for (let n = 0; n < TRIES; n++) {
                const tail = "x" + (n || "");
                switch (m.type) {
                    case "IriStem":
                    case "IriStemRange":
                        yield* offer(stem ? stem + tail : wanted.mint(n));
                        break;
                    case "LiteralStem":
                    case "LiteralStemRange":
                        yield* offer({ value: stem + tail });
                        break;
                    case "Language":
                        yield* offer({ value: "text" + (n || ""), language: m.languageTag });
                        break;
                    default:
                        yield* offer({ value: "text" + (n || ""), language: stem || "en" });
                        yield* offer({ value: "text" + (n || ""), language: (stem || "en") + "-x" + n });
                }
            }
        }
    }
    if (ncs.some(nc => nc.values !== undefined))
        return; // nothing outside a value set is in it
    const kinds = ["iri", "bnode", "literal"].filter(k => ncs.every(nc => kindsOf(nc).has(k)));
    // literals of a datatype
    const datatype = merged.datatype;
    const numericFacets = NUMERIC_FACETS.some(f => merged[f] !== undefined);
    if (kinds.includes("literal") && !wanted.subject && (datatype !== undefined || numericFacets)) { // (a datatype leaves no choice of kind)
        const dt = datatype || types_1.XSD + "integer";
        const local = dt.startsWith(types_1.XSD) ? dt.slice(types_1.XSD.length) : "";
        if (NUMERIC.includes(dt)) {
            let lo = -Infinity, hi = Infinity, loOpen = false, hiOpen = false;
            for (const nc of ncs) {
                if (nc.mininclusive !== undefined && numberOf(nc.mininclusive) > lo) {
                    lo = numberOf(nc.mininclusive);
                    loOpen = false;
                }
                if (nc.minexclusive !== undefined && numberOf(nc.minexclusive) >= lo) {
                    lo = numberOf(nc.minexclusive);
                    loOpen = true;
                }
                if (nc.maxinclusive !== undefined && numberOf(nc.maxinclusive) < hi) {
                    hi = numberOf(nc.maxinclusive);
                    hiOpen = false;
                }
                if (nc.maxexclusive !== undefined && numberOf(nc.maxexclusive) <= hi) {
                    hi = numberOf(nc.maxexclusive);
                    hiOpen = true;
                }
            }
            if (INTEGERS[local]) {
                lo = Math.max(lo, INTEGERS[local][0]);
                hi = Math.min(hi, INTEGERS[local][1]);
                // from the bottom of the range if it has one, from the top if only
                // that is known, else from 1
                const start = lo !== -Infinity ? (loOpen ? Math.floor(lo) + 1 : Math.ceil(lo))
                    : hi !== Infinity ? (hiOpen ? Math.ceil(hi) - 1 : Math.floor(hi)) : 1;
                const step = lo === -Infinity && hi !== Infinity ? -1 : 1;
                for (let n = 0; n < TRIES; n++)
                    yield* offer({ value: String(start + n * step), type: dt });
            }
            else {
                const start = lo !== -Infinity ? lo : hi !== Infinity ? hi - 1 : 1;
                for (let n = 0; n < TRIES; n++) {
                    // inside an open or a narrow range: step by less each time
                    const v = hi !== Infinity && lo !== -Infinity ? lo + (hi - lo) * (n + 1) / (TRIES + 2) : start + n + (loOpen ? 1 : 0);
                    const written = local === "decimal" ? (Number.isInteger(v) ? v + ".5" : String(Number(v.toFixed(6))))
                        : v.toExponential().replace("e+", "E").replace("e", "E");
                    yield* offer({ value: written, type: dt });
                    if (local === "decimal")
                        yield* offer({ value: Number.isInteger(v) ? v + ".0" : String(v), type: dt });
                }
            }
        }
        else if (local === "boolean") {
            yield* offer({ value: "true", type: dt });
            yield* offer({ value: "false", type: dt });
        }
        else if (local === "date") {
            for (let n = 0; n < TRIES; n++)
                yield* offer({ value: "2000-01-" + String(n + 1).padStart(2, "0"), type: dt });
        }
        else if (local === "dateTime") {
            for (let n = 0; n < TRIES; n++)
                yield* offer({ value: "2000-01-01T00:00:" + String(n).padStart(2, "0") + "Z", type: dt });
        }
        else if (local === "time") {
            for (let n = 0; n < TRIES; n++)
                yield* offer({ value: "00:00:" + String(n).padStart(2, "0"), type: dt });
        }
        else if (local === "gYear") {
            for (let n = 0; n < TRIES; n++)
                yield* offer({ value: String(2000 + n), type: dt });
        }
        else if (dt === types_1.RDF + "langString") {
            for (const s of strings("text"))
                yield* offer({ value: s, language: "en" });
        }
        else if (local === "anyURI") {
            for (let n = 0; n < TRIES; n++)
                yield* offer({ value: wanted.mint(n), type: dt });
        }
        else if (local === "string" || local === "") {
            for (const s of strings(local === "string" ? "string" : "value"))
                yield* offer(local === "string" ? { value: s } : { value: s, type: dt });
        }
        else {
            for (const s of strings("value"))
                yield* offer({ value: s, type: dt });
        }
        return;
    }
    // by kind.  A subject is an IRI by preference; so is anything a pattern
    // or a length is asked of when it may be one and may not be a literal.
    const order = wanted.subject || wanted.node || !kinds.includes("literal") ? ["iri", "bnode", "literal"] : ["literal", "iri", "bnode"];
    for (const kind of order.filter(k => kinds.includes(k))) {
        if (kind === "iri") {
            if (pattern || minLen > 0 || maxLen < Infinity) {
                for (const s of strings("http://a.example/n"))
                    yield* offer(s);
            }
            for (let n = 0; n < TRIES; n++)
                yield* offer(wanted.mint(n));
        }
        else if (kind === "bnode") {
            for (let n = 0; n < TRIES; n++)
                yield* offer(wanted.bnode(n));
        }
        else {
            for (const s of strings("string"))
                yield* offer({ value: s });
        }
    }
}
//# sourceMappingURL=values.js.map

/***/ },

/***/ 70
(__unused_webpack_module, exports) {

"use strict";

Object.defineProperty(exports, "__esModule", ({ value: true }));
exports.pointers = pointers;
exports.resolve = resolve;
exports.locate = locate;
exports.excerpt = excerpt;
/** every expression object in the schema, and where it is written */
function pointers(schema) {
    const found = new Map();
    for (const decl of (schema && schema.shapes) || []) {
        const note = (o, path) => {
            if (!o || typeof o !== "object")
                return false;
            if (!found.has(o)) // an object written once and used twice is where it was first
                found.set(o, { shape: decl.id, path });
            return true;
        };
        const te = (t, path) => {
            if (!note(t, path))
                return;
            if (t.type === "TripleConstraint")
                se(t.valueExpr, [...path, "valueExpr"]);
            else
                (t.expressions || []).forEach((x, i) => te(x, [...path, "expressions", i]));
        };
        const se = (e, path) => {
            if (!note(e, path))
                return;
            switch (e.type) {
                case "ShapeDecl":
                    return se(e.shapeExpr, [...path, "shapeExpr"]);
                case "ShapeAnd":
                case "ShapeOr":
                    return e.shapeExprs.forEach((x, i) => se(x, [...path, "shapeExprs", i]));
                case "ShapeNot":
                    return se(e.shapeExpr, [...path, "shapeExpr"]);
                case "Shape":
                    (e.extends || []).forEach((x, i) => se(x, [...path, "extends", i]));
                    return te(e.expression, [...path, "expression"]);
            }
        };
        se(decl, []);
    }
    return found;
}
/** the objects from the declaration down to what `where` names, or null if
 * the schema has no such place */
function chainTo(schema, where) {
    const decl = ((schema && schema.shapes) || []).find((d) => d.id === where.shape);
    if (decl === undefined)
        return null;
    const chain = [decl];
    for (const step of where.path) {
        const next = chain[chain.length - 1] === null || typeof chain[chain.length - 1] !== "object"
            ? undefined : chain[chain.length - 1][step];
        if (next === undefined)
            return null;
        chain.push(next);
    }
    return chain;
}
/** what `where` names: an expression, or the label a reference is */
function resolve(schema, where) {
    const chain = chainTo(schema, where);
    return chain === null ? undefined : chain[chain.length - 1];
}
const before = (l, r) => l.first_line < r.first_line || (l.first_line === r.first_line && l.first_column <= r.first_column);
const endsBefore = (l, r) => l.last_line < r.last_line || (l.last_line === r.last_line && l.last_column <= r.last_column);
/**
 * The text `where` was written as, from the parser's source map
 * (`_locations`, `_exprLocations`, `_shapeExprLocations`, `_sourceMap`), or
 * null when the schema has none -- it was read from ShExJ, say.
 *
 * What the parser recorded an extent for is given exactly.  A group of
 * triple expressions is the span of its constraints; a reference is where
 * its label is written, when that can be told; and anything else is the
 * nearest thing around it that has an extent, so the answer is never
 * somewhere the expression isn't.
 */
function locate(schema, where) {
    const chain = chainTo(schema, where);
    if (chain === null || !schema)
        return null;
    const decl = chain[0];
    const filename = ((schema._locations || {})[decl.id] || {}).filename;
    const clean = (l) => Object.assign({ first_line: l.first_line, first_column: l.first_column, last_line: l.last_line, last_column: l.last_column }, filename === undefined ? {} : { filename });
    const exact = (o) => {
        if (o === null || typeof o !== "object")
            return null;
        return (schema._exprLocations && schema._exprLocations.get(o))
            || (schema._shapeExprLocations && schema._shapeExprLocations.get(o))
            || (o === decl && schema._locations && schema._locations[decl.id])
            || null;
    };
    const target = chain[chain.length - 1];
    if (exact(target))
        return clean(exact(target));
    // the span of what is written inside it
    const inside = [];
    const collect = (o) => {
        if (o === null || typeof o !== "object")
            return;
        const children = [o.shapeExpr, o.valueExpr, o.expression, ...(o.shapeExprs || []),
            ...(o.expressions || []), ...(o.extends || [])];
        for (const child of children) {
            const l = exact(child);
            if (l)
                inside.push(l);
            else
                collect(child);
        }
    };
    collect(target);
    if (inside.length) {
        const first = inside.reduce((a, b) => before(a, b) ? a : b);
        const last = inside.reduce((a, b) => endsBefore(a, b) ? b : a);
        return clean({ first_line: first.first_line, first_column: first.first_column,
            last_line: last.last_line, last_column: last.last_column });
    }
    // what is around it
    for (let i = chain.length - 2; i >= 0; i--) {
        const around = exact(chain[i]);
        if (!around)
            continue;
        if (typeof target === "string" && schema._sourceMap) {
            const written = (schema._sourceMap.get(target) || []).filter((l) => before(around, l) && endsBefore(l, around));
            if (written.length === 1)
                return clean(written[0]);
        }
        return clean(around);
    }
    return null;
}
/** the text at a location: what a report quotes */
function excerpt(text, location) {
    const lines = text.split("\n");
    if (location.first_line === location.last_line)
        return lines[location.first_line - 1].slice(location.first_column, location.last_column);
    return [lines[location.first_line - 1].slice(location.first_column),
        ...lines.slice(location.first_line, location.last_line - 1),
        lines[location.last_line - 1].slice(0, location.last_column)].join("\n");
}
//# sourceMappingURL=where.js.map

/***/ },

/***/ 55
(module, __unused_webpack_exports, __webpack_require__) {

/* Schema-analysis webapp bundle entry: extends the ShExWebApp global created
 * by ../shex-webapp/doc/webpacks/shex-webapp.js with the analysis library.
 *
 * In HTML, load n3js.js and shex-webapp.js before this bundle: webpack
 * `externals` (see webpack.config.js) resolve the shared modules to
 * ShExWebApp.Modules / N3js at runtime instead of bundling a second copy of
 * the validator and of N3.
 *
 * Under node, require() resolves normally, so this exports the same
 * superset object.
 */
ShExWebApp = Object.assign(__webpack_require__(568), {
  SchemaAnalysis: __webpack_require__(289),
})

if (true)
  module.exports = ShExWebApp;


/***/ },

/***/ 515
(module) {

"use strict";
module.exports = N3js;

/***/ },

/***/ 568
(module) {

"use strict";
module.exports = ShExWebApp;

/***/ },

/***/ 707
(module) {

"use strict";
module.exports = ShExWebApp.Modules["@shexjs/neighborhood-rdfjs"];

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
/******/ 		__webpack_modules__[moduleId].call(module.exports, module, module.exports, __webpack_require__);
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
/******/ 	let __webpack_exports__ = __webpack_require__(55);
/******/ 	
/******/ })()
;