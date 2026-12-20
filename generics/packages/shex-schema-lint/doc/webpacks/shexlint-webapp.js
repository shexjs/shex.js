/******/ (() => { // webpackBootstrap
/******/ 	var __webpack_modules__ = ({

/***/ 729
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
const types_1 = __webpack_require__(140);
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

/***/ 601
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

/***/ 600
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
const types_1 = __webpack_require__(140);
const values_1 = __webpack_require__(147);
const where_1 = __webpack_require__(142);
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

/***/ 641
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
const types_1 = __webpack_require__(140);
const satisfy_1 = __webpack_require__(600);
const synthesize_1 = __webpack_require__(969);
__exportStar(__webpack_require__(140), exports);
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
var graph_1 = __webpack_require__(729);
Object.defineProperty(exports, "references", ({ enumerable: true, get: function () { return graph_1.references; } }));
Object.defineProperty(exports, "dependencies", ({ enumerable: true, get: function () { return graph_1.dependencies; } }));
Object.defineProperty(exports, "lean", ({ enumerable: true, get: function () { return graph_1.lean; } }));
Object.defineProperty(exports, "connect", ({ enumerable: true, get: function () { return graph_1.connect; } }));
var satisfy_2 = __webpack_require__(600);
Object.defineProperty(exports, "Analyzer", ({ enumerable: true, get: function () { return satisfy_2.Analyzer; } }));
var unsatisfiable_1 = __webpack_require__(849);
Object.defineProperty(exports, "unsatisfiable", ({ enumerable: true, get: function () { return unsatisfiable_1.unsatisfiable; } }));
var where_1 = __webpack_require__(142);
Object.defineProperty(exports, "pointers", ({ enumerable: true, get: function () { return where_1.pointers; } }));
Object.defineProperty(exports, "resolve", ({ enumerable: true, get: function () { return where_1.resolve; } }));
Object.defineProperty(exports, "locate", ({ enumerable: true, get: function () { return where_1.locate; } }));
Object.defineProperty(exports, "excerpt", ({ enumerable: true, get: function () { return where_1.excerpt; } }));
var synthesize_2 = __webpack_require__(969);
Object.defineProperty(exports, "synthesize", ({ enumerable: true, get: function () { return synthesize_2.synthesize; } }));
Object.defineProperty(exports, "Synthesizer", ({ enumerable: true, get: function () { return synthesize_2.Synthesizer; } }));
Object.defineProperty(exports, "toTurtle", ({ enumerable: true, get: function () { return synthesize_2.toTurtle; } }));
var values_1 = __webpack_require__(147);
Object.defineProperty(exports, "termMatches", ({ enumerable: true, get: function () { return values_1.termMatches; } }));
Object.defineProperty(exports, "ncConflict", ({ enumerable: true, get: function () { return values_1.ncConflict; } }));
Object.defineProperty(exports, "candidates", ({ enumerable: true, get: function () { return values_1.candidates; } }));
Object.defineProperty(exports, "showNC", ({ enumerable: true, get: function () { return values_1.showNC; } }));
Object.defineProperty(exports, "showTerm", ({ enumerable: true, get: function () { return values_1.showTerm; } }));
var regex_sample_1 = __webpack_require__(601);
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

/***/ 969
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
const types_1 = __webpack_require__(140);
const satisfy_1 = __webpack_require__(600);
const values_1 = __webpack_require__(147);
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

/***/ 140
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

/***/ 849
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
const types_1 = __webpack_require__(140);
const satisfy_1 = __webpack_require__(600);
const where_1 = __webpack_require__(142);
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

/***/ 147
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
const types_1 = __webpack_require__(140);
const regex_sample_1 = __webpack_require__(601);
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

/***/ 142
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

/***/ 40
(__unused_webpack_module, exports, __webpack_require__) {

"use strict";

/** The core rules: what is wrong, or probably not meant, in any ShExC schema. */
Object.defineProperty(exports, "__esModule", ({ value: true }));
exports.coreRules = void 0;
exports.localName = localName;
exports.distance = distance;
exports.nearMatches = nearMatches;
exports.walk = walk;
const format_1 = __webpack_require__(886);
const source_1 = __webpack_require__(672);
const { unsatisfiable } = __webpack_require__(641);
const XSD = "http://www.w3.org/2001/XMLSchema#";
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
/** namespaces whose terms name datatypes */
const DATATYPE_NAMESPACES = [XSD, RDF, "http://www.opengis.net/ont/geosparql#", "http://www.w3.org/1998/Math/MathML"];
/** the part of an IRI a person would call its name */
function localName(iri) {
    const m = /([^/#:]*)$/.exec(iri.replace(/[/#]+$/, ""));
    return m ? m[1] : iri;
}
/** edits between two short strings, for "did you mean" */
function distance(a, b) {
    const row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; ++i) {
        let diagonal = row[0];
        row[0] = i;
        for (let j = 1; j <= b.length; ++j) {
            const above = row[j];
            row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
            diagonal = above;
        }
    }
    return row[b.length];
}
/** the declared labels that `iri` was probably meant to be, nearest first */
function nearMatches(iri, labels) {
    const name = localName(iri).toLowerCase();
    const scored = [];
    for (const label of labels) {
        if (label === iri)
            continue;
        const other = localName(label).toLowerCase();
        const d = name === other ? 0 : distance(name, other);
        if (d <= Math.max(1, Math.floor(Math.min(name.length, other.length) / 4)))
            scored.push([d, label]);
    }
    return scored.sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1])).map(s => s[1]);
}
/** visit every expression object in a schema: (object, key under its parent, parent, declaration label) */
function walk(schema, visit) {
    const seen = new Set();
    const go = (obj, key, parent, shape) => {
        if (obj === null || typeof obj !== "object" || seen.has(obj))
            return;
        seen.add(obj);
        if (typeof obj.type === "string")
            visit(obj, key, parent, shape);
        for (const k of Array.isArray(obj) ? obj.keys() : Object.keys(obj))
            if (typeof k !== "string" || k[0] !== "_")
                go(obj[k], k, obj, shape);
    };
    for (const decl of schema.shapes || [])
        go(decl, "shapes", schema, decl.id);
}
// ---- syntax
/** the token the parser stopped at, and what it would have taken */
const syntax = {
    id: "syntax",
    description: "the text is not ShExC",
    severity: "error",
    withoutParse: true,
    check(ctx) {
        const e = ctx.parseError;
        if (!e)
            return [];
        const message = String(e.message || e).split("\n").filter((l) => l.trim() !== "");
        const found = { message: message[message.length - 1] === message[0] ? message[0] : `${message[0]} ${message[message.length - 1]}`.replace(/\s+/g, " ") };
        const location = e.location || (e.hash && e.hash.loc);
        if (!location)
            return [found];
        found.location = Object.assign({}, location, ctx.url ? { filename: ctx.url } : {});
        const lines = ctx.text.split("\n");
        const offset = (line, column) => lines.slice(0, line - 1).reduce((sum, l) => sum + l.length + 1, 0) + column;
        const at = offset(location.first_line, location.first_column);
        found.range = [at, offset(location.last_line, location.last_column)];
        const expected = (e.hash && e.hash.expected || e.expected || []).map((x) => x.replace(/^'|'$/g, ""));
        const unexpected = ctx.text.slice(found.range[0], found.range[1]);
        found.message = `unexpected ${unexpected === "" ? "end of schema" : "`" + unexpected.split("\n")[0] + "`"}`
            + (expected.length && expected.length <= 6 ? `: expected ${expected.join(", ")}` : "");
        // Would one small edit let the parser get further?  Then that is very
        // likely what was left out.
        const before = [...ctx.tokens].reverse().find(t => t.end <= at && t.kind !== "comment");
        const tries = [];
        if (before) {
            tries.push({ title: "add the missing `;`", start: before.end, end: before.end, newText: " ;", needs: ";" });
            tries.push({ title: "add the missing `}`", start: before.end, end: before.end, newText: " }", needs: "}" });
            tries.push({ title: "add the missing `)`", start: before.end, end: before.end, newText: " )", needs: ")" });
        }
        const fixes = [];
        for (const t of tries) {
            if (!expected.includes(t.needs))
                continue;
            const edited = ctx.text.slice(0, t.start) + t.newText + ctx.text.slice(t.end);
            let further = false;
            try {
                ctx.parse(edited);
                further = true;
            }
            catch (again) {
                const where = again.location || (again.hash && again.hash.loc);
                further = !!where && offset(where.first_line, where.first_column) > at + t.newText.length;
            }
            if (further)
                fixes.push({ title: t.title, edits: [{ start: t.start, end: t.end, newText: t.newText }], changesMeaning: false });
        }
        if (fixes.length) {
            found.fixes = fixes.slice(0, 1);
            found.message += ` (${fixes[0].title.replace("add the", "is there a")}?)`.replace("?)", " before it?)");
        }
        return [found];
    },
};
// ---- unsatisfiable
/** Rule option `anyValue(predicate)`: may `[ ]` on this predicate be
 * rewritten `.`?  A pack that knows what an empty value set was meant for
 * somewhere -- and has a rule of its own to say so -- answers false there. */
const unsat = {
    id: "unsatisfiable",
    description: "an expression that no data can satisfy",
    severity: "error",
    check(ctx) {
        let found;
        try {
            found = unsatisfiable(ctx.merged);
        }
        catch (e) {
            // a reference to nothing: `undefined-reference` says so
            return [];
        }
        const out = [];
        for (const u of found) {
            if (!ctx.source.owns(u.at.location) && u.at.location)
                continue; // in an import: lint that
            const what = {
                declaration: "nothing can conform to this shape",
                alternative: "this alternative can never be taken",
                constraint: "this constraint can never be matched",
                vacuous: "this is satisfiable only by having none of it",
                part: "this part can never be satisfied",
            };
            const found = {
                message: `${what[u.effect] || "unsatisfiable"}: ${u.reason}`,
                shape: u.shape,
                location: u.at.location,
                severity: u.effect === "declaration" ? "error" : "warning",
            };
            // `[ ]` and nothing else: whoever wrote it meant some value, and didn't
            // say which.  `.` is the least that can be made of that; what the
            // value should be is for its author, or a repair with data, to say.
            const empty = u.expr && u.expr.type === "NodeConstraint" && Array.isArray(u.expr.values) && u.expr.values.length === 0
                && Object.keys(u.expr).every(k => k === "type" || k === "values");
            const range = empty ? ctx.source.shapeExpr(u.expr) : null;
            if (range && ctx.source.text.slice(range[0], range[1]).replace(/\s+/g, "") === "[]"
                && !(ctx.options && ctx.options.anyValue && !ctx.options.anyValue(u.predicate))) {
                found.range = range;
                found.fixes = [{ title: "write `.`, which admits any value", edits: [{ start: range[0], end: range[1], newText: "." }], changesMeaning: true }];
            }
            out.push(found);
        }
        return out;
    },
};
// ---- a datatype written as a value
const datatypeInValueSet = {
    id: "datatype-in-value-set",
    description: "a value set whose value is a datatype's name: `[ xsd:string ]` matches the IRI, not strings",
    severity: "warning",
    check(ctx) {
        const out = [];
        walk(ctx.schema, (obj, _key, _parent, shape) => {
            if (obj.type !== "NodeConstraint" || !Array.isArray(obj.values) || obj.values.length === 0)
                return;
            if (!obj.values.every((v) => typeof v === "string" && DATATYPE_NAMESPACES.some(ns => v.startsWith(ns))))
                return;
            const range = ctx.source.shapeExpr(obj);
            const names = obj.values.map(ctx.show);
            const found = {
                message: `\`[ ${names.join(" ")} ]\` admits only the IRI${names.length > 1 ? "s" : ""} ${names.join(", ")}; `
                    + `for values of ${names.length > 1 ? "those datatypes" : "that datatype"}, write ${names.join(" OR ")}`,
                shape,
            };
            if (range) {
                found.range = range;
                found.location = ctx.source.location(range);
                const tokens = ctx.source.tokensIn(range);
                // only the plain case is rewritten: a value set and nothing else
                if (tokens.length === names.length + 2 && tokens[0].text === "[" && tokens[tokens.length - 1].text === "]")
                    found.fixes = [{
                            title: `write ${names.join(" OR ")}`,
                            edits: [{ start: range[0], end: range[1], newText: tokens.slice(1, -1).map(t => t.text).join(" OR ") }],
                            changesMeaning: true,
                        }];
            }
            out.push(found);
        });
        return out;
    },
};
// ---- references
const undefinedReference = {
    id: "undefined-reference",
    description: "a reference to a shape that is not declared",
    severity: "error",
    check(ctx) {
        if (!ctx.importsLoaded)
            return []; // it may be in an import nobody showed us
        const out = [];
        const reported = new Set();
        walk(ctx.schema, (obj, _key, _parent, shape) => {
            // references are strings where a shape expression goes
            const refs = [];
            for (const k of ["valueExpr", "shapeExpr"])
                if (typeof obj[k] === "string")
                    refs.push(obj[k]);
            for (const k of ["shapeExprs", "extends", "restricts"])
                for (const r of Array.isArray(obj[k]) ? obj[k] : [])
                    if (typeof r === "string")
                        refs.push(r);
            for (const ref of refs) {
                if (ctx.declared.has(ref) || reported.has(ref))
                    continue;
                reported.add(ref);
                const near = nearMatches(ref, ctx.declared.keys());
                const places = ctx.source.references(ref);
                const base = {
                    message: `${ctx.show(ref)} is not declared` + (near.length ? `; did you mean ${near.slice(0, 3).map(ctx.show).join(" or ")}?` : ""),
                    shape,
                };
                if (places.length === 0)
                    out.push(base);
                for (const range of places) {
                    const found = Object.assign({}, base, { range, location: ctx.source.location(range) });
                    if (near.length) {
                        const sigil = /^[@&$]/.exec(ctx.source.slice(range));
                        found.fixes = near.slice(0, 3).map(label => ({
                            title: `refer to ${ctx.show(label)}`,
                            edits: [{ start: range[0], end: range[1], newText: (sigil ? sigil[0] : "@") + ctx.show(label) }],
                            changesMeaning: true,
                        }));
                    }
                    out.push(found);
                }
            }
        });
        return out;
    },
};
const datatypeLooksLikeShape = {
    id: "datatype-is-a-shape",
    description: "a datatype with the name of a declared shape: probably a reference missing its `@`",
    severity: "warning",
    check(ctx) {
        const out = [];
        walk(ctx.schema, (obj, _key, _parent, shape) => {
            if (obj.type !== "NodeConstraint" || typeof obj.datatype !== "string")
                return;
            if (DATATYPE_NAMESPACES.some(ns => obj.datatype.startsWith(ns)))
                return;
            const same = ctx.declared.has(obj.datatype) ? [obj.datatype]
                : [...ctx.declared.keys()].filter(label => localName(label) === localName(obj.datatype));
            if (same.length === 0)
                return;
            const found = {
                message: `${ctx.show(obj.datatype)} is read as a datatype (literals typed ${ctx.show(obj.datatype)}); `
                    + `the shape is @${ctx.show(same[0])}`,
                shape,
            };
            const range = ctx.source.shapeExpr(obj);
            if (range) {
                const token = ctx.source.tokensIn(range)[0];
                if (token && (token.kind === "pname" || token.kind === "iri")) {
                    found.range = [token.start, token.end];
                    found.location = ctx.source.location(found.range);
                    found.fixes = same.slice(0, 3).map(label => ({
                        title: `refer to the shape @${ctx.show(label)}`,
                        edits: [{ start: token.start, end: token.end, newText: "@" + ctx.show(label) }],
                        changesMeaning: true,
                    }));
                }
            }
            out.push(found);
        });
        return out;
    },
};
// ---- `;` and `|` side by side
/**
 * `|` binds loosest: in `{ a ; b | c ; d }` it splits the whole shape in
 * two -- (a ; b) or (c ; d) -- which is seldom what was meant when b and c
 * are two ways to say one thing.  What gives it away is a `;` list written
 * straight beside a bar, with no parentheses of its own:
 *
 *   { a ; b | c ; d }                the rule's case
 *   { a ; ( b ) | ( c ) }            too: the first alternative is `a ; ( b )`
 *   { ( a ; b ) | ( c ; d ) }        not: each alternative says where it ends
 *   { x ; ( a ; b | c ; d ) }        not: the choice has parentheses round it
 *
 * A fix is offered where the text says which two things the bar was meant
 * to choose between: two constraints for one predicate (or a pair a rule
 * pack vouches for), or two things each in parentheses of its own.
 */
/** the edits that make `a ; | b` into `( a | b )` */
function parenthesizePair(ctx, left, right, bar) {
    const after = ctx.source.after(left[1]);
    const edits = [{ start: left[0], end: left[0], newText: "( " }];
    // a `;` after the left constraint goes: `( a | b )` needs none there
    if (after && after.text === ";" && after.start < bar)
        edits.push({ start: left[1], end: after.end, newText: "" });
    edits.push({ start: right[1], end: right[1], newText: " )" });
    return edits;
}
/** Rule option `pair(left, right)`: may a pack say which two constraints a
 * bar was meant to choose between (the default: two with one predicate). */
const unparenthesizedAlternative = {
    id: "unparenthesized-alternative",
    description: "`|` beside `;`-separated constraints, with no parentheses to say how far it reaches",
    severity: "warning",
    check(ctx) {
        const out = [];
        const source = ctx.source;
        const tokens = source.tokens.filter(t => t.kind !== "comment");
        const punct = (t, text) => !!t && t.kind === "punct" && t.text === text;
        const edge = (te, last) => typeof te === "object" && te !== null && Array.isArray(te.expressions)
            ? edge(te.expressions[last ? te.expressions.length - 1 : 0], last) : te;
        const rangeOf = (te, last) => {
            const tc = edge(te, last);
            return tc && typeof tc === "object" ? source.constraint(tc) : null;
        };
        /** the bracket a place in the text is directly inside */
        const container = (offset) => {
            let depth = 0;
            for (let i = tokens.length - 1; i >= 0; --i) {
                const t = tokens[i];
                if (t.start >= offset || t.kind !== "punct")
                    continue;
                if (")}]".includes(t.text))
                    ++depth;
                else if ("({[".includes(t.text)) {
                    if (depth === 0)
                        return t;
                    --depth;
                }
            }
            return null;
        };
        /** a closing parenthesis and the cardinality that may follow it */
        const through = (close) => {
            const next = source.after(close.end);
            return next && (next.kind === "range" || (next.kind === "punct" && ["?", "*", "+"].includes(next.text))) ? next.end : close.end;
        };
        /** the parentheses that hold exactly this expression, if it has them */
        const parensOf = (te) => {
            const first = rangeOf(te, false), last = rangeOf(te, true);
            if (!first || !last)
                return null;
            // outward from its first constraint to the first bracket that holds its last
            for (let open = container(first[0]); open; open = container(open.start)) {
                if (!punct(open, "("))
                    return null;
                const close = source.matching(open);
                if (!close)
                    return null;
                if (close.start < last[1])
                    continue;
                // its own, if nothing else is in them
                if (te.type === "TripleConstraint") {
                    const inside = tokens.filter(t => t.start >= open.end && t.end <= close.start);
                    if (inside.length === 0 || inside[0].start !== first[0] || inside.some(t => t.kind === "punct" && (t.text === ";" || t.text === "|") && t.start >= last[1]))
                        return null;
                }
                return [open.start, through(close)];
            }
            return null;
        };
        walk(ctx.schema, (obj, _key, _parent, shape) => {
            if (obj.type !== "OneOf")
                return;
            const alternatives = obj.expressions;
            const first = rangeOf(alternatives[0], false), end = rangeOf(alternatives[alternatives.length - 1], true);
            if (!first || !end)
                return;
            // A choice is everything in its brackets: the innermost that hold its
            // first constraint and its last.  In parentheses, the author has said
            // how far it reaches.
            let open = container(first[0]), close = open && source.matching(open);
            while (open && close && close.start < end[1]) {
                open = container(open.start);
                close = open && source.matching(open);
            }
            if (!open || !close || !punct(open, "{"))
                return;
            const opened = open, closed = close;
            const bars = [];
            for (let i = 0; i + 1 < alternatives.length; ++i) {
                const left = rangeOf(alternatives[i], true), right = rangeOf(alternatives[i + 1], false);
                const bar = left && right ? tokens.find(t => t.start >= left[1] && punct(t, "|")) : null;
                bars.push(bar && right && bar.start <= right[0] ? bar : null);
            }
            /** a `;` list written straight into the choice, with no parentheses of its own */
            const loose = (i) => {
                const alt = alternatives[i];
                if (!alt || alt.type !== "EachOf")
                    return false;
                const from = i === 0 ? opened.end : bars[i - 1] ? bars[i - 1].end : -1;
                const head = from === -1 ? null : source.after(from);
                const last = rangeOf(alt, true);
                if (!head || !last)
                    return false;
                if (!punct(head, "("))
                    return true;
                const match = source.matching(head);
                // parentheses from its start that don't reach its end are a part's, not its own
                if (!match || match.start < last[1])
                    return true;
                const next = source.after(through(match));
                return !(next === null || punct(next, "|") || next === closed || (punct(next, ";") && (source.after(next.end) === closed || punct(source.after(next.end), "|"))));
            };
            /** what stands next to a bar: an alternative, or the part of a `;` list nearest it */
            const beside = (i, last) => {
                const alt = alternatives[i];
                return loose(i) ? alt.expressions[last ? alt.expressions.length - 1 : 0] : alt;
            };
            for (let i = 0; i + 1 < alternatives.length; ++i) {
                const bar = bars[i];
                if (!bar || !(loose(i) || loose(i + 1)))
                    continue;
                const found = {
                    message: "this `|` divides the whole shape: everything before it, or everything after it",
                    shape,
                    range: [bar.start, bar.end],
                    location: source.location([bar.start, bar.end]),
                };
                const left = beside(i, true), right = beside(i + 1, false);
                const leftParens = left && parensOf(left), rightParens = right && parensOf(right);
                const leftRange = left && left.type === "TripleConstraint" ? source.constraint(left) : null;
                const rightRange = right && right.type === "TripleConstraint" ? source.constraint(right) : null;
                if (leftParens && rightParens) {
                    // each in parentheses of its own: the author marked them off, and the run of them is the choice
                    let j = i + 1, end = rightParens;
                    while (j + 1 < alternatives.length && bars[j] && !loose(j)) {
                        const next = parensOf(beside(j + 1, false));
                        if (!next)
                            break;
                        end = next;
                        ++j;
                    }
                    found.message += "; if it chooses between the parenthesized groups beside it, parenthesize them together";
                    found.fixes = [{ title: "parenthesize the groups beside the `|` together",
                            edits: [{ start: leftParens[0], end: leftParens[0], newText: "( " }, { start: end[1], end: end[1], newText: " )" }],
                            changesMeaning: true }];
                }
                else if (leftRange && rightRange && !leftParens && !rightParens
                    && (ctx.options && ctx.options.pair ? ctx.options.pair(left, right) : left.predicate === right.predicate)) {
                    found.message += `; if it chooses between the ${ctx.show(left.predicate)} before it and the ${ctx.show(right.predicate)} after it, parenthesize those two`;
                    found.fixes = [{ title: "parenthesize the two constraints beside the `|`",
                            edits: parenthesizePair(ctx, leftRange, rightRange, bar.start), changesMeaning: true }];
                }
                else
                    found.message += "; parenthesize the alternatives to say how far it reaches";
                out.push(found);
            }
        });
        return out;
    },
};
/**
 * `( :p A | :p B )`: a choice between constraints that are all for one
 * predicate, which is one constraint whose value is either -- `:p A OR B`.
 *
 * The two say the same where the cardinalities line up: each alternative
 * once (the group's cardinality is then the constraint's), or each at
 * most once.  Where each alternative may repeat, one constraint also
 * admits a mix -- `( :p A * | :p B * )` is all A or all B, `:p A OR B *`
 * is any of either -- so there the fix says that it changes what
 * conforms.  Nothing is offered where the alternatives differ in
 * cardinality, or carry annotations or actions of their own: there is no
 * one constraint to hang them on.
 */
const samePredicateAlternative = {
    id: "same-predicate-alternative",
    description: "alternatives that are all constraints for one predicate: one constraint whose value is either",
    severity: "info",
    check(ctx) {
        const out = [];
        const source = ctx.source;
        const bare = (te) => !te.annotations && !te.semActs && !te.id;
        const card = (te) => [te.min === undefined ? 1 : te.min, te.max === undefined ? 1 : te.max];
        walk(ctx.schema, (obj, _key, _parent, shape) => {
            if (obj.type !== "OneOf" || !bare(obj))
                return;
            const alternatives = obj.expressions;
            const first = alternatives[0];
            if (alternatives.length < 2 || !alternatives.every(a => a && typeof a === "object" && a.type === "TripleConstraint" && bare(a)
                && a.predicate === first.predicate && !!a.inverse === !!first.inverse
                && card(a).join() === card(first).join()))
                return;
            const [innerMin, innerMax] = card(first), [outerMin, outerMax] = card(obj);
            let min, max;
            if (innerMin === 1 && innerMax === 1)
                [min, max] = [outerMin, outerMax];
            else if (outerMin === 1 && outerMax === 1)
                [min, max] = [innerMin, innerMax];
            else
                return;
            const same = innerMax === 0 || innerMax === 1;
            const parts = alternatives.map(a => source.constraintParts(a));
            if (parts.some(p => p === null || p.value === null))
                return;
            // all of the choice: its parentheses and their cardinality when it has its own, else from its first constraint to its last
            let range = [parts[0].range[0], parts[parts.length - 1].range[1]];
            const open = source.before(range[0]);
            if (open && open.kind === "punct" && open.text === "(") {
                const close = source.matching(open);
                let after = source.after(range[1]);
                if (after && after.kind === "punct" && after.text === ";")
                    after = source.after(after.end);
                if (close && after === close) {
                    const next = source.after(close.end);
                    range = [open.start, next && (next.kind === "range" || (next.kind === "punct" && ["?", "*", "+"].includes(next.text))) ? next.end : close.end];
                }
            }
            // comments between the alternatives stay, each after the value it followed
            const indent = /^[ \t]*/.exec(ctx.text.slice(ctx.text.lastIndexOf("\n", range[0] - 1) + 1))[0];
            const comments = (from, to) => source.tokens.filter(t => t.kind === "comment" && t.start >= from && t.end <= to).map(t => t.text);
            let text = source.slice(parts[0].predicate);
            for (let i = 0; i < parts.length; ++i) {
                const kept = i === 0 ? comments(range[0], parts[0].value[0]) : comments(parts[i - 1].value[1], parts[i].value[0]);
                text += (i === 0 ? "" : " OR") + (kept.length ? " " + kept.join("\n" + indent + "  ") + "\n" + indent + "  " : " ")
                    + source.slice(parts[i].value);
            }
            const cardinality = (0, source_1.cardinalityText)(min, max);
            if (cardinality)
                text += " " + cardinality;
            const trailing = comments(parts[parts.length - 1].value[1], range[1]);
            if (trailing.length)
                text += " " + trailing.join("\n" + indent + "  ") + "\n" + indent;
            const name = (first.inverse ? "^" : "") + ctx.show(first.predicate);
            out.push({
                message: `these alternatives are all ${name}: one constraint whose value is either `
                    + (same ? "says the same" : "says nearly the same (it also admits some of each, where this is all of one or all of another)"),
                shape, range, location: source.location(range),
                fixes: [{ title: `write one ${name} constraint, with OR`, edits: [{ start: range[0], end: range[1], newText: text }],
                        changesMeaning: !same }],
            });
        });
        return out;
    },
};
// ---- prefixes
const unusedPrefix = {
    id: "unused-prefix",
    description: "a PREFIX that nothing uses",
    severity: "info",
    check(ctx) {
        const out = [];
        const tokens = ctx.tokens.filter(t => t.kind !== "comment");
        const declared = [];
        const used = new Set();
        tokens.forEach((t, i) => {
            const prev = tokens[i - 1], next = tokens[i + 1];
            if (t.kind === "pname" && prev && prev.kind === "word" && /^prefix$/i.test(prev.text) && next && next.kind === "iri")
                declared.push({ prefix: t.text.slice(0, -1), from: prev, to: next });
            else if (t.kind === "pname" || t.kind === "ref")
                used.add(t.text.replace(/^@/, "").split(":")[0]);
        });
        for (const d of declared) {
            if (used.has(d.prefix))
                continue;
            // the directive and, when it has a line to itself, the line
            let start = d.from.start, end = d.to.end;
            const lineStart = ctx.text.lastIndexOf("\n", start - 1) + 1;
            const lineEnd = ctx.text.indexOf("\n", end);
            if (ctx.text.slice(lineStart, start).trim() === "" && lineEnd !== -1 && ctx.text.slice(end, lineEnd).trim() === "") {
                start = lineStart;
                end = lineEnd + 1;
            }
            out.push({
                message: `PREFIX ${d.prefix}: is never used`,
                range: [d.from.start, d.to.end],
                location: ctx.source.location([d.from.start, d.to.end]),
                fixes: [{ title: `remove PREFIX ${d.prefix}:`, edits: [{ start, end, newText: "" }], changesMeaning: false }],
            });
        }
        return out;
    },
};
// ---- layout
const formatRule = {
    id: "format",
    description: "the schema is not laid out as the formatter would lay it out",
    severity: "info",
    optIn: true,
    check(ctx) {
        let formatted;
        try {
            formatted = (0, format_1.format)(ctx.text, ctx.options || {});
        }
        catch (e) {
            return [];
        }
        if (formatted === ctx.text)
            return [];
        // point at the first line that would change
        const was = ctx.text.split("\n"), now = formatted.split("\n");
        let line = 0;
        while (line < was.length && was[line] === now[line])
            ++line;
        return [{
                message: "the formatter would lay this out differently",
                location: { first_line: line + 1, first_column: 0, last_line: line + 1, last_column: (was[line] || "").length },
                fixes: [{ title: "format the schema", edits: [{ start: 0, end: ctx.text.length, newText: formatted }], changesMeaning: false }],
            }];
    },
};
exports.coreRules = {
    name: "core",
    rules: [syntax, unsat, undefinedReference, datatypeLooksLikeShape, datatypeInValueSet, unparenthesizedAlternative,
        samePredicateAlternative, unusedPrefix, formatRule],
};
//# sourceMappingURL=core-rules.js.map

/***/ },

/***/ 216
(__unused_webpack_module, exports) {

"use strict";

/** Findings and the edits that answer them: what the linter, the repairer
 * and whatever is plugged into either say to each other and to a host.
 *
 * A finding is one thing noticed about a schema, at a place in its text.  It
 * may carry fixes; a fix is a set of text edits that go together.  A fix
 * says whether it changes which data conforms (`changesMeaning`), because
 * that is the line between tidying a schema and deciding something for its
 * author: a host can apply the first kind without asking.
 */
Object.defineProperty(exports, "__esModule", ({ value: true }));
exports.EditConflict = void 0;
exports.applyEdits = applyEdits;
exports.applyFixes = applyFixes;
class EditConflict extends Error {
}
exports.EditConflict = EditConflict;
/** `text` with `edits` made; edits may not overlap (two insertions at one place are made in the order given) */
function applyEdits(text, edits) {
    const ordered = edits.map((edit, i) => ({ edit, i }))
        .sort((a, b) => a.edit.start - b.edit.start || a.edit.end - b.edit.end || a.i - b.i)
        .map(e => e.edit);
    let out = "", at = 0;
    for (const edit of ordered) {
        if (edit.start < at || edit.end < edit.start || edit.end > text.length)
            throw new EditConflict(`edits overlap at offset ${edit.start}`);
        out += text.slice(at, edit.start) + edit.newText;
        at = edit.end;
    }
    return out + text.slice(at);
}
const overlaps = (a, b) => a.start < b.end && b.start < a.end || (a.start === b.start && (a.start === a.end || b.start === b.end));
/**
 * Apply the first fix of each finding `want` accepts, skipping a fix that
 * touches text an earlier one touched (lint again and it will come round).
 */
function applyFixes(text, findings, want = () => true) {
    const taken = [];
    const applied = [], skipped = [];
    for (const finding of findings) {
        const fix = finding.fixes && finding.fixes[0];
        if (!fix || !want(finding, fix))
            continue;
        if (fix.edits.some(edit => taken.some(t => overlaps(edit, t)))) {
            skipped.push(finding);
            continue;
        }
        taken.push(...fix.edits);
        applied.push(finding);
    }
    return { text: applyEdits(text, taken), applied, skipped };
}
//# sourceMappingURL=edits.js.map

/***/ },

/***/ 886
(__unused_webpack_module, exports, __webpack_require__) {

"use strict";

/** A formatter for ShExC.
 *
 * It changes whitespace and nothing else: every token and every comment
 * comes out as it went in, in the same order.  What it decides is where
 * lines break and how far they are indented, the way Prettier decides for
 * JavaScript:
 *
 *   - the text becomes a tree of groups -- a shape's `{ }`, a triple
 *     expression's `( )`, a value set's `[ ]` -- whose items are what `;`
 *     and `|` separate;
 *   - a group is printed on one line when it fits in the print width, and
 *     with one item to a line when it doesn't (the outermost group that
 *     doesn't fit breaks first);
 *   - a `{ }` or `( )` that the author spread over several lines stays
 *     spread, as Prettier keeps an object literal the author expanded, and
 *     a comment keeps its line;
 *   - a blank line between items is kept, as one.
 *
 * Because whitespace matters in a few places in ShExC -- `"a"@en` is a
 * literal and `"a" @en` is two values -- tokens that touched stay touching
 * and tokens that were apart stay apart, except around the punctuation
 * where either is the same thing said two ways.
 */
Object.defineProperty(exports, "__esModule", ({ value: true }));
exports.FormatError = void 0;
exports.format = format;
const tokens_1 = __webpack_require__(151);
const LINE = { type: "line" };
const HARD = { type: "line", hard: true };
const BLANK = { type: "line", hard: true, blank: true };
const indent = (by, doc) => ({ type: "indent", by, doc });
const group = (doc, broken = false) => ({ type: "group", doc, broken });
/** does `doc` hold a line that has to break (so every group around it does) */
function breaks(doc) {
    if (typeof doc === "string")
        return false;
    if (Array.isArray(doc)) {
        let any = false;
        for (const d of doc)
            if (breaks(d))
                any = true; // no short cut: every group inside is to be marked
        return any;
    }
    if (doc.type === "line")
        return !!doc.hard;
    if (doc.type === "suffix")
        return false;
    if (doc.type === "indent")
        return breaks(doc.doc);
    if (breaks(doc.doc))
        doc.broken = true;
    return !!doc.broken;
}
/** will what is left of the line -- `next`, then `rest` up to its first break -- fit in `width` */
function fits(next, rest, width) {
    const stack = [next];
    let restAt = rest.length;
    while (width >= 0) {
        if (stack.length === 0) {
            if (restAt === 0)
                return true;
            stack.push(rest[--restAt]);
            continue;
        }
        const [ind, mode, doc] = stack.pop();
        if (typeof doc === "string")
            width -= doc.length;
        else if (Array.isArray(doc))
            for (let i = doc.length - 1; i >= 0; --i)
                stack.push([ind, mode, doc[i]]);
        else if (doc.type === "indent")
            stack.push([ind + doc.by, mode, doc.doc]);
        else if (doc.type === "group")
            stack.push([ind, doc.broken ? "break" : mode, doc.doc]);
        else if (doc.type === "suffix")
            continue;
        else if (mode === "break" || doc.hard)
            return true;
        else
            width -= 1;
    }
    return false;
}
function print(doc, printWidth) {
    breaks(doc);
    const out = [];
    let column = 0;
    const stack = [[0, "break", doc]];
    while (stack.length) {
        const [ind, mode, d] = stack.pop();
        if (typeof d === "string") {
            out.push(d);
            column += d.length;
        }
        else if (Array.isArray(d))
            for (let i = d.length - 1; i >= 0; --i)
                stack.push([ind, mode, d[i]]);
        else if (d.type === "indent")
            stack.push([ind + d.by, mode, d.doc]);
        else if (d.type === "suffix")
            out.push(d.text);
        else if (d.type === "group") {
            const flat = [ind, "flat", d.doc];
            stack.push(!d.broken && fits(flat, stack, printWidth - column) ? flat : [ind, "break", d.doc]);
        }
        else if (mode === "flat" && !d.hard) {
            out.push(" ");
            column += 1;
        }
        else {
            // trailing spaces go with the line they were on
            while (out.length && /^ +$/.test(out[out.length - 1]))
                out.pop();
            out.push(d.blank ? "\n\n" : "\n", " ".repeat(ind));
            column = ind;
        }
    }
    return out.join("");
}
const isBracket = (n) => "children" in n;
const CLOSER = { "{": "}", "(": ")", "[": "]" };
class FormatError extends Error {
}
exports.FormatError = FormatError;
function nest(tokens) {
    const top = [];
    const open = [];
    for (const token of tokens) {
        const into = open.length ? open[open.length - 1].children : top;
        if (token.kind === "punct" && token.text in CLOSER)
            open.push({ token, children: [] });
        else if (token.kind === "punct" && (token.text === "}" || token.text === ")" || token.text === "]")) {
            const opened = open.pop();
            if (!opened || CLOSER[opened.token.text] !== token.text)
                throw new FormatError(`unmatched ${token.text} at line ${token.line}`);
            (open.length ? open[open.length - 1].children : top).push({ open: opened.token, close: token, children: opened.children });
        }
        else
            into.push(token);
    }
    if (open.length)
        throw new FormatError(`unclosed ${open[open.length - 1].token.text} at line ${open[open.length - 1].token.line}`);
    return top;
}
const first = (n) => isBracket(n) ? n.open : n;
const last = (n) => isBracket(n) ? n.close : n;
const is = (n, ...texts) => n !== undefined && !isBracket(n) && n.kind !== "string" && n.kind !== "comment" && texts.includes(n.text);
const isComment = (n) => n !== undefined && !isBracket(n) && n.kind === "comment";
const isLineComment = (n) => isComment(n) && n.text[0] === "#";
/** a comment that shares the line of what is before it */
const trails = (n) => isComment(n) && n.newlinesBefore === 0;
const DIRECTIVES = ["PREFIX", "BASE", "IMPORT", "START"];
const CARDINALITY = ["?", "*", "+"];
class Formatter {
    constructor(opts) {
        this.unit = opts.indent === undefined ? 2 : opts.indent;
        this.semicolonSpace = opts.spaceBeforeSemicolon !== false;
        this.cardinalitySpace = opts.spaceBeforeCardinality !== false;
    }
    /** what goes between two neighbours on a line: nothing or a space */
    gap(prev, next) {
        const p = last(prev), n = first(next);
        // said two ways, written one
        if (is(p, "@", "&", "$", "^", "^^", "%"))
            return "";
        if (is(n, "^^"))
            return "";
        if (is(n, "~") && (p.kind === "iri" || p.kind === "pname" || p.kind === "langtag" || is(p, "@", ".")))
            return "";
        if (n.kind === "code")
            return "";
        if (is(n, ";"))
            return this.semicolonSpace ? " " : "";
        if (is(n, ","))
            return "";
        if (is(n, ...CARDINALITY) || n.kind === "range")
            return this.cardinalitySpace ? " " : "";
        if (is(p, ",", ";", "|", "//") || is(n, "|", "//", "=") || is(p, "="))
            return " ";
        if (isBracket(prev) || isBracket(next))
            return " ";
        // otherwise as the author had it: apart stays apart, touching stays touching
        return n.spaceBefore ? " " : "";
    }
    /** a run of neighbours that share a line, with what the author broke before an annotation, an action or AND/OR kept */
    run(nodes) {
        const parts = [];
        let continued = null; // the part after the first kept break, indented as a continuation
        const into = () => continued || parts;
        nodes.forEach((node, i) => {
            const prev = nodes[i - 1];
            if (prev !== undefined) {
                const token = first(node);
                if (isLineComment(prev) || (isComment(node) && !trails(node))) {
                    if (!continued)
                        continued = [];
                    continued.push(token.newlinesBefore > 1 && !isLineComment(prev) ? BLANK : HARD);
                }
                else if (trails(node)) {
                    into().push({ type: "suffix", text: "  " + token.text });
                    return;
                }
                else if (token.newlinesBefore > 0 && (is(node, "//", "%") || (!isBracket(node) && node.kind === "word" && /^(AND|OR)$/i.test(node.text)))) {
                    if (!continued)
                        continued = [];
                    continued.push(HARD);
                }
                else
                    into().push(this.gap(prev, node));
            }
            into().push(isBracket(node) ? this.bracket(node) : node.text);
        });
        return continued ? [parts, indent(this.unit, continued)] : parts;
    }
    /** `children` as the items `;` and `|` separate; each item ends with its `;` and starts with its `|` */
    items(children) {
        const items = [[]];
        children.forEach((child, i) => {
            // a comment on a line of its own is a line of its own
            // (as is one that trails the bracket itself: it is about what follows)
            const alone = isComment(child) && (!trails(child) || i === 0);
            if ((alone || is(child, "|")) && items[items.length - 1].length)
                items.push([]);
            items[items.length - 1].push(child);
            if (alone) {
                items.push([]);
                return;
            }
            // a comment that trails a `;` belongs to its line
            if (is(child, ";") && !trails(children[i + 1]))
                items.push([]);
            else if (isComment(child) && trails(child) && is(children[i - 1], ";"))
                items.push([]);
        });
        return items.filter(item => item.length);
    }
    /** items one to a line when their group breaks; a blank line the author left between two is kept */
    lines(items) {
        const docs = [];
        items.forEach((item, i) => {
            if (i > 0) {
                const before = items[i - 1][items[i - 1].length - 1];
                docs.push(first(item[0]).newlinesBefore > 1 ? BLANK : isLineComment(before) || isComment(item[0]) ? HARD : LINE);
            }
            docs.push(this.run(item));
        });
        return docs;
    }
    bracket(b) {
        const open = b.open.text, close = b.close.text;
        if (b.children.length === 0)
            return open + " " + close;
        const lastChild = b.children[b.children.length - 1];
        const closing = isLineComment(lastChild) ? HARD : LINE;
        if (open === "[") {
            // a value set: its values, one to a line when they don't fit on one
            const docs = [];
            let value = [];
            const flush = (before) => {
                if (value.length === 0)
                    return;
                if (docs.length)
                    docs.push(before && isLineComment(before) ? HARD : LINE);
                docs.push(this.run(value));
                value = [];
            };
            b.children.forEach((child, i) => {
                const prev = b.children[i - 1];
                // a new value starts where the author left space, unless what is before or after binds across it
                if (prev !== undefined && first(child).spaceBefore && this.gap(prev, child) === " "
                    && !is(prev, "-", "~") && !is(child, "-", "~") && !(isComment(child) && trails(child)))
                    flush(isComment(prev) ? prev : null);
                value.push(child);
            });
            flush(null);
            return group([open, indent(this.unit, [LINE, docs]), closing, close]);
        }
        const items = this.items(b.children);
        // spread by the author, spread still
        const spread = last(lastChild).end < b.close.start && b.close.newlinesBefore > 0
            || b.children.some(child => first(child).newlinesBefore > 0);
        if (open === "(" && items.some(item => is(item[0], "|"))) {
            // alternatives: ( a | b ), or with a bar leading each line after the first
            const docs = [];
            let alternative = [];
            const flush = () => {
                if (alternative.length === 0)
                    return;
                const bar = is(alternative[0][0], "|");
                if (bar)
                    alternative[0] = alternative[0].slice(1);
                alternative = alternative.filter(item => item.length);
                if (docs.length)
                    docs.push(LINE);
                docs.push(bar ? "| " : "( ", indent(2, this.lines(alternative)));
                alternative = [];
            };
            for (const item of items) {
                if (is(item[0], "|"))
                    flush();
                alternative.push(item);
            }
            flush();
            return group([docs, closing, close], spread);
        }
        return group([open, indent(this.unit, [LINE, this.lines(items)]), closing, close], spread);
    }
    /** the schema: directives and declarations, each starting a line as the author started them */
    document(nodes) {
        const docs = [];
        let line = [];
        let continuation = false;
        const flush = () => {
            if (line.length === 0)
                return;
            const doc = group(this.run(line));
            docs.push(continuation ? indent(this.unit, [" ".repeat(this.unit), doc]) : doc);
            line = [];
        };
        nodes.forEach((node, i) => {
            const token = first(node), prev = nodes[i - 1];
            const directive = !isBracket(node) && node.kind === "word" && DIRECTIVES.includes(node.text.toUpperCase())
                && !(prev !== undefined && is(prev, "@"));
            if (prev !== undefined && (token.newlinesBefore > 0 || directive || isLineComment(prev))) {
                flush();
                docs.push(token.newlinesBefore > 1 ? BLANK : HARD);
                // a line that picks up in the middle of a shape expression hangs under its start
                continuation = isBracket(node) || is(node, "@", ".", "//", "%", "&")
                    || (node.kind === "ref")
                    || (node.kind === "word" && /^(AND|OR|NOT|CLOSED|EXTRA|EXTENDS|RESTRICTS|IRI|BNODE|LITERAL|NONLITERAL)$/i.test(node.text)
                        && !startsDeclaration(nodes, i));
            }
            line.push(node);
        });
        flush();
        return docs;
    }
}
/** is the keyword at `i` the start of something, rather than the rest of the shape expression before it */
function startsDeclaration(nodes, i) {
    // a shape expression can't start a line by itself at the top of a schema,
    // so a line that starts with one continues what is above it -- unless
    // nothing is above it but directives and comments
    for (let j = i - 1; j >= 0; --j) {
        const n = nodes[j];
        if (isComment(n))
            continue;
        return false;
    }
    return true;
}
/**
 * `text`, formatted.  Throws FormatError (or the lexer's LexError) for text
 * whose brackets don't pair or that isn't made of ShExC's tokens; anything
 * else comes back with the same tokens it came with.
 */
function format(text, opts = {}) {
    const tokens = (0, tokens_1.lex)(text);
    if (tokens.length === 0)
        return "";
    const formatter = new Formatter(opts);
    const printed = print(formatter.document(nest(tokens)), opts.printWidth === undefined ? 80 : opts.printWidth);
    return printed.replace(/[ \t]+$/gm, "").replace(/^\n+/, "") + "\n";
}
//# sourceMappingURL=format.js.map

/***/ },

/***/ 523
(__unused_webpack_module, exports, __webpack_require__) {

"use strict";

/** The linter: a registry of rules and what runs them over a schema.
 *
 * A rule looks at one schema and says what it finds.  Rules come in packs;
 * the core pack is ./core-rules, and anything else -- the Wikibase pack is one
 * -- is a module that exports a pack for `use`.  The linter knows nothing
 * about any pack but its own.
 */
Object.defineProperty(exports, "__esModule", ({ value: true }));
exports.Linter = void 0;
exports.shower = shower;
exports.parseShExC = parseShExC;
exports.mergeImports = mergeImports;
exports.loadImports = loadImports;
const source_1 = __webpack_require__(672);
const tokens_1 = __webpack_require__(151);
const ShExParser = __webpack_require__(612);
/** how `iri` is written in a schema with these prefixes and this base */
function shower(prefixes, base) {
    const byLength = Object.entries(prefixes || {}).sort((a, b) => b[1].length - a[1].length);
    const local = /^(?:[A-Za-z_0-9:]|\\.)(?:[A-Za-z_0-9:.-]*[A-Za-z_0-9:-])?$/;
    return (iri) => {
        for (const [prefix, ns] of byLength)
            if (ns.length && iri.startsWith(ns)) {
                const rest = iri.slice(ns.length);
                if (rest === "" || local.test(rest))
                    return `${prefix}:${rest}`;
            }
        if (base) {
            const dir = base.slice(0, base.lastIndexOf("/") + 1);
            if (iri.startsWith(base + "#"))
                return `<${iri.slice(base.length)}>`;
            // a directory: something past the authority, so not the "http://" of a base with no path
            if (/^[A-Za-z][A-Za-z0-9+.-]*:(?:\/\/[^/]*\/|\/(?!\/))/.test(dir) && iri.startsWith(dir) && !/[/?#]/.test(iri.slice(dir.length)) && iri.length > dir.length)
                return `<${iri.slice(dir.length)}>`;
        }
        return `<${iri}>`;
    };
}
function parseShExC(text, url) {
    // a parser each time: one that threw keeps what it had read
    return ShExParser.construct(url || "", {}, { index: true }).parse(text, url);
}
/** the declarations of a schema and of what it imports as one schema; the schema's own objects are kept, so its source map still finds them */
function mergeImports(schema, imported) {
    const seen = new Set((schema.shapes || []).map((decl) => decl.id));
    const shapes = (schema.shapes || []).slice();
    for (const imp of imported)
        for (const decl of imp.schema.shapes || [])
            if (!seen.has(decl.id)) {
                seen.add(decl.id);
                shapes.push(decl);
            }
    const merged = Object.assign({}, schema, { shapes });
    delete merged.imports;
    delete merged._index;
    return merged;
}
/**
 * Fetch and parse everything `schema` imports, and what those import.
 * `fetchText` gets a document's text; an import that can't be had or
 * doesn't parse is left out and named in `failed`.
 */
async function loadImports(schema, fetchText, self) {
    const imported = [], failed = [];
    const seen = new Set(self ? [self] : []);
    const visit = async (s) => {
        for (const url of s.imports || []) {
            if (seen.has(url))
                continue;
            seen.add(url);
            try {
                const text = await fetchText(url);
                const parsed = parseShExC(text, url);
                imported.push({ url, schema: parsed, text });
                await visit(parsed);
            }
            catch (e) {
                failed.push({ url, error: String(e && e.message || e).split("\n")[0] });
            }
        }
    };
    await visit(schema);
    return { imported, failed };
}
const ORDER = { error: 0, warning: 1, info: 2 };
class Linter {
    constructor() {
        this.rules = new Map();
        this.ruleOptions = {};
        this.packs = [];
    }
    /** add a pack's rules; a rule with an id already here replaces it */
    use(pack) {
        if (!this.packs.includes(pack.name))
            this.packs.push(pack.name);
        for (const rule of pack.rules)
            this.rules.set(rule.id, rule);
        Object.assign(this.ruleOptions, pack.ruleOptions || {});
        return this;
    }
    ruleList() {
        return [...this.rules.values()];
    }
    lint(text, opts = {}) {
        const url = opts.url;
        let tokens = [], schema = null, parseError = null;
        try {
            tokens = (0, tokens_1.lex)(text);
        }
        catch (e) {
            if (!(e instanceof tokens_1.LexError))
                throw e;
            // the parser will say it better
        }
        try {
            schema = parseShExC(text, url);
        }
        catch (e) {
            parseError = e;
        }
        const imported = opts.imported || [];
        const wanted = schema && schema.imports || [];
        const importsLoaded = wanted.every(w => imported.some(i => i.url === w));
        const merged = schema ? mergeImports(schema, imported) : null;
        const declared = new Map();
        if (schema) {
            for (const decl of schema.shapes || [])
                declared.set(decl.id, { imported: null });
            for (const imp of imported)
                for (const decl of imp.schema.shapes || [])
                    if (!declared.has(decl.id))
                        declared.set(decl.id, { imported: imp });
        }
        const ctx = {
            text, url, tokens, schema, parseError, imported, importsLoaded, merged, declared,
            source: schema ? new source_1.SchemaSource(text, schema, url) : null,
            show: shower(schema ? schema._prefixes : {}, schema ? schema._base : url),
            options: undefined,
            parse: (other) => parseShExC(other, url),
        };
        const findings = [];
        for (const rule of this.rules.values()) {
            const setting = opts.rules && opts.rules[rule.id];
            if (setting === "off" || (rule.optIn && setting === undefined))
                continue;
            if (schema === null && !rule.withoutParse)
                continue;
            ctx.options = opts.ruleOptions && rule.id in opts.ruleOptions ? opts.ruleOptions[rule.id] : this.ruleOptions[rule.id];
            for (const found of rule.check(ctx)) {
                const finding = Object.assign({ rule: rule.id, severity: rule.severity }, found);
                if (setting !== undefined)
                    finding.severity = setting;
                if (finding.range === undefined && finding.location && ctx.source && ctx.source.owns(finding.location))
                    finding.range = ctx.source.range(finding.location);
                findings.push(finding);
            }
        }
        findings.sort((a, b) => (a.range ? a.range[0] : Infinity) - (b.range ? b.range[0] : Infinity)
            || ORDER[a.severity] - ORDER[b.severity]);
        return { findings, parsed: schema !== null };
    }
}
exports.Linter = Linter;
//# sourceMappingURL=linter.js.map

/***/ },

/***/ 754
(__unused_webpack_module, exports, __webpack_require__) {

"use strict";

/** @shexjs/schema-lint: format a ShExC schema, and say what is wrong or
 * probably unmeant in it.
 *
 *   const {lint, fix, format} = require("@shexjs/schema-lint");
 *   lint(text).findings      // [{rule, severity, message, location, fixes?}]
 *   fix(text).text           // the text with the fixes that change no meaning
 *   format(text)             // the same schema, laid out
 *
 * Rules are in packs.  `new Linter().use(coreRules).use(another.lintRules)`
 * makes a linter with more than the core; `lint` and `fix` here are the
 * core alone.
 */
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
exports.iri = exports.distance = exports.nearMatches = exports.localName = exports.walk = exports.coreRules = exports.cardinalityText = exports.SchemaSource = exports.FormatError = exports.format = exports.LexError = exports.lex = exports.Trail = void 0;
exports.linter = linter;
exports.lint = lint;
exports.fixWith = fixWith;
exports.fix = fix;
const linter_1 = __webpack_require__(523);
const core_rules_1 = __webpack_require__(40);
const edits_1 = __webpack_require__(216);
__exportStar(__webpack_require__(216), exports);
var trail_1 = __webpack_require__(181);
Object.defineProperty(exports, "Trail", ({ enumerable: true, get: function () { return trail_1.Trail; } }));
__exportStar(__webpack_require__(523), exports);
var tokens_1 = __webpack_require__(151);
Object.defineProperty(exports, "lex", ({ enumerable: true, get: function () { return tokens_1.lex; } }));
Object.defineProperty(exports, "LexError", ({ enumerable: true, get: function () { return tokens_1.LexError; } }));
var format_1 = __webpack_require__(886);
Object.defineProperty(exports, "format", ({ enumerable: true, get: function () { return format_1.format; } }));
Object.defineProperty(exports, "FormatError", ({ enumerable: true, get: function () { return format_1.FormatError; } }));
var source_1 = __webpack_require__(672);
Object.defineProperty(exports, "SchemaSource", ({ enumerable: true, get: function () { return source_1.SchemaSource; } }));
Object.defineProperty(exports, "cardinalityText", ({ enumerable: true, get: function () { return source_1.cardinalityText; } }));
var core_rules_2 = __webpack_require__(40);
Object.defineProperty(exports, "coreRules", ({ enumerable: true, get: function () { return core_rules_2.coreRules; } }));
Object.defineProperty(exports, "walk", ({ enumerable: true, get: function () { return core_rules_2.walk; } }));
Object.defineProperty(exports, "localName", ({ enumerable: true, get: function () { return core_rules_2.localName; } }));
Object.defineProperty(exports, "nearMatches", ({ enumerable: true, get: function () { return core_rules_2.nearMatches; } }));
Object.defineProperty(exports, "distance", ({ enumerable: true, get: function () { return core_rules_2.distance; } }));
exports.iri = "http://shex.io/extensions/SchemaLint/";
/** a linter with the core rules and these packs */
function linter(...packs) {
    const l = new linter_1.Linter().use(core_rules_1.coreRules);
    for (const pack of packs)
        l.use(pack);
    return l;
}
const core = linter();
function lint(text, opts = {}) {
    return core.lint(text, opts);
}
/**
 * Lint, apply each finding's first fix, and again until a pass fixes
 * nothing: one fix can uncover the next (a schema that didn't parse has
 * more to say once it does).  Fixes that change what the schema means are
 * left alone unless `meaning` asks for them.
 */
function fixWith(using, text, opts = {}) {
    const applied = [];
    if (opts.trail && opts.trail.text !== text)
        throw Error("the trail is of another text");
    const wanted = (finding, f) => (opts.meaning || !f.changesMeaning) && (!opts.only || opts.only.includes(finding.rule));
    let remaining = using.lint(text, opts).findings;
    for (let pass = 0; pass < (opts.maxPasses || 10); ++pass) {
        const result = (0, edits_1.applyFixes)(text, remaining, wanted);
        if (result.applied.length === 0 || result.text === text)
            break;
        if (opts.trail)
            opts.trail.step(result.applied.map(finding => ({ by: finding, edits: finding.fixes[0].edits })));
        text = result.text;
        applied.push(...result.applied);
        remaining = using.lint(text, opts).findings;
    }
    return { text, applied, remaining };
}
function fix(text, opts = {}) {
    return fixWith(core, text, opts);
}
//# sourceMappingURL=schema-lint.js.map

/***/ },

/***/ 672
(__unused_webpack_module, exports, __webpack_require__) {

"use strict";

/** A schema's text and its parse, side by side: where each expression is
 * written, and the edits that change one. */
Object.defineProperty(exports, "__esModule", ({ value: true }));
exports.SchemaSource = void 0;
exports.cardinalityText = cardinalityText;
const tokens_1 = __webpack_require__(151);
/** how ShExC writes a cardinality: "" for exactly one */
function cardinalityText(min, max) {
    if (min === 1 && max === 1)
        return "";
    if (min === 0 && max === 1)
        return "?";
    if (min === 0 && max === -1)
        return "*";
    if (min === 1 && max === -1)
        return "+";
    if (max === -1)
        return `{${min},}`;
    if (min === max)
        return `{${min}}`;
    return `{${min},${max}}`;
}
class SchemaSource {
    constructor(text, schema, url) {
        this.text = text;
        this.schema = schema;
        this.url = url;
        this.tokens = (0, tokens_1.lex)(text);
        this.lineStarts = (0, tokens_1.lineStartsOf)(text);
    }
    /** is this location in this text (rather than in something it imports) */
    owns(location) {
        return !!location && (location.filename === undefined || this.url === undefined || location.filename === this.url);
    }
    range(location) {
        const at = (line, column) => Math.min(this.text.length, this.lineStarts[Math.min(Math.max(line, 1), this.lineStarts.length) - 1] + column);
        return [at(location.first_line, location.first_column), at(location.last_line, location.last_column)];
    }
    location(range) {
        const where = (offset) => {
            let lo = 0, hi = this.lineStarts.length - 1;
            while (lo < hi) {
                const mid = (lo + hi + 1) >> 1;
                if (this.lineStarts[mid] <= offset)
                    lo = mid;
                else
                    hi = mid - 1;
            }
            return [lo + 1, offset - this.lineStarts[lo]];
        };
        const [first_line, first_column] = where(range[0]), [last_line, last_column] = where(range[1]);
        return Object.assign({ first_line, first_column, last_line, last_column }, this.url ? { filename: this.url } : {});
    }
    slice(range) {
        return this.text.slice(range[0], range[1]);
    }
    /** the tokens that lie in a range, comments left out */
    tokensIn(range) {
        return this.tokens.filter(t => t.start >= range[0] && t.end <= range[1] && t.kind !== "comment");
    }
    /** a range drawn in to the tokens it holds: parser locations can start in the space before */
    trim(range) {
        const inside = this.tokensIn(range);
        return inside.length ? [inside[0].start, inside[inside.length - 1].end] : range;
    }
    located(map, obj) {
        const location = this.schema && this.schema[map] && this.schema[map].get(obj);
        return this.owns(location) ? this.trim(this.range(location)) : null;
    }
    /** a triple constraint, from its `^` or predicate to the end of its cardinality, annotations and actions */
    constraint(tc) {
        return this.located("_exprLocations", tc);
    }
    /** a shape, node constraint, AND, OR or NOT */
    shapeExpr(expr) {
        return this.located("_shapeExprLocations", expr);
    }
    declaration(label) {
        const location = this.schema && this.schema._locations && this.schema._locations[label];
        return this.owns(location) ? this.trim(this.range(location)) : null;
    }
    /** everywhere `label` is referred to: `@label`, `&label`, `$label` */
    references(label) {
        const locations = this.schema && this.schema._sourceMap && this.schema._sourceMap.get(label) || [];
        return locations.filter(l => this.owns(l)).map(l => this.trim(this.range(l)));
    }
    /** the token before an offset, comments skipped */
    before(offset) {
        let found = null;
        for (const t of this.tokens) {
            if (t.end > offset)
                break;
            if (t.kind !== "comment")
                found = t;
        }
        return found;
    }
    /** the token at or after an offset, comments skipped */
    after(offset) {
        return this.tokens.find(t => t.start >= offset && t.kind !== "comment") || null;
    }
    /** the bracket that closes the one at `open`, or opens the one closed at `close` */
    matching(bracket) {
        const pairs = { "{": "}", "(": ")", "[": "]", "}": "{", ")": "(", "]": "[" };
        const other = pairs[bracket.text];
        const forward = "{([".includes(bracket.text);
        const at = this.tokens.indexOf(bracket);
        let depth = 0;
        for (let i = at; i >= 0 && i < this.tokens.length; i += forward ? 1 : -1) {
            const t = this.tokens[i];
            if (t.kind !== "punct")
                continue;
            if (t.text === bracket.text)
                ++depth;
            else if (t.text === other && --depth === 0)
                return t;
        }
        return null;
    }
    constraintParts(tc) {
        const range = this.constraint(tc);
        if (range === null)
            return null;
        const tokens = this.tokensIn(range);
        let i = tokens[0].text === "^" && tokens[0].kind === "punct" ? 1 : 0;
        if (i >= tokens.length)
            return null;
        const predicate = [tokens[0].start, tokens[i].end];
        ++i;
        // the value runs to the first cardinality, annotation or action outside any bracket
        let depth = 0, cardinality = null, valueEnd = predicate[1], sawValue = false;
        for (; i < tokens.length; ++i) {
            const t = tokens[i];
            if (depth === 0 && (t.kind === "range" || (t.kind === "punct" && ["?", "*", "+"].includes(t.text)))) {
                cardinality = t;
                break;
            }
            if (depth === 0 && t.kind === "punct" && (t.text === "//" || t.text === "%"))
                break;
            if (t.kind === "punct" && "{([".includes(t.text))
                ++depth;
            if (t.kind === "punct" && "})]".includes(t.text))
                --depth;
            valueEnd = t.end;
            sawValue = true;
        }
        return { range, predicate, value: sawValue ? [this.after(predicate[1]).start, valueEnd] : null,
            cardinality, cardinalityAt: valueEnd };
    }
    /** the edit that gives a triple constraint the cardinality {min, max} (max -1 for unbounded) */
    setCardinality(tc, min, max) {
        const parts = this.constraintParts(tc);
        if (parts === null)
            return null;
        const text = cardinalityText(min, max);
        if (parts.cardinality)
            return text === ""
                ? { start: parts.cardinalityAt, end: parts.cardinality.end, newText: "" }
                : { start: parts.cardinality.start, end: parts.cardinality.end, newText: text };
        return { start: parts.cardinalityAt, end: parts.cardinalityAt, newText: text === "" ? "" : " " + text };
    }
    /**
     * The edit that takes a triple constraint out of its `;`-separated list,
     * with the separator that goes with it.
     */
    removeConstraint(tc) {
        const range = this.constraint(tc);
        if (range === null)
            return null;
        const next = this.after(range[1]), prev = this.before(range[0]);
        let start = range[0], end = range[1];
        if (next && next.kind === "punct" && next.text === ";")
            end = next.end; // "x ; y" -> "y"
        else if (prev && prev.kind === "punct" && prev.text === ";") {
            const kept = this.before(prev.start); // "w ; x" -> "w"
            start = kept ? kept.end : prev.start;
        }
        // lines it had to itself go with it; otherwise the space up to what follows on its line
        const lineStart = this.text.lastIndexOf("\n", start - 1) + 1;
        const rest = /^[ \t]*(\n)?/.exec(this.text.slice(end));
        if (this.text.slice(lineStart, start).trim() === "" && rest[1] !== undefined)
            return { start: lineStart, end: end + rest[0].length, newText: "" };
        if (end > range[1] && rest[1] === undefined)
            end += rest[0].length;
        return { start, end, newText: "" };
    }
}
exports.SchemaSource = SchemaSource;
//# sourceMappingURL=source.js.map

/***/ },

/***/ 151
(__unused_webpack_module, exports) {

"use strict";

/** ShExC, cut into tokens.
 *
 * This is a lexer for tools that rearrange or point into a schema's text --
 * the formatter, and edits that need "the cardinality of this constraint" --
 * not for parsing it: @shexjs/parser decides what a schema means.  So it
 * keeps what a parser throws away (comments, and how tokens were spaced) and
 * knows nothing about which token may follow which.
 */
Object.defineProperty(exports, "__esModule", ({ value: true }));
exports.LexError = void 0;
exports.lex = lex;
exports.offsetOf = offsetOf;
exports.lineStartsOf = lineStartsOf;
class LexError extends Error {
    constructor(message, offset, line, column) {
        super(`${message} at line ${line}, column ${column + 1}`);
        this.offset = offset;
        this.line = line;
        this.column = column;
    }
}
exports.LexError = LexError;
const NAME_START = "A-Za-z_\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\u{10000}-\\u{EFFFF}";
const NAME_CHAR = NAME_START + "0-9\\-\\u00B7\\u0300-\\u036F\\u203F\\u2040";
const PLX = "%[0-9A-Fa-f]{2}|\\\\[_~.\\-!$&'()*+,;=/?#@%]";
const PREFIX = `(?:[${NAME_START}](?:[${NAME_CHAR}.]*[${NAME_CHAR}])?)?`;
const LOCAL = `(?:(?:[${NAME_START}0-9:]|${PLX})(?:(?:[${NAME_CHAR}.:]|${PLX})*(?:[${NAME_CHAR}:]|${PLX}))?)?`;
const RE = {
    space: /[ \t\r\n\f﻿]+/uy,
    lineComment: /#[^\r\n]*/uy,
    blockComment: /\/\*[^]*?\*\//uy,
    iri: /<(?:[^\u0000- <>"{}|^`\\]|\\u[0-9A-Fa-f]{4}|\\U[0-9A-Fa-f]{8})*>/uy,
    ref: new RegExp(`@${PREFIX}:${LOCAL}`, "uy"),
    langtag: /@[A-Za-z]+(?:-[A-Za-z0-9]+)*/uy,
    bnode: new RegExp(`_:[${NAME_START}0-9](?:[${NAME_CHAR}.]*[${NAME_CHAR}])?`, "uy"),
    pname: new RegExp(`${PREFIX}:${LOCAL}`, "uy"),
    longString: /"""(?:(?:"|"")?(?:[^"\\]|\\[^]))*"""|'''(?:(?:'|'')?(?:[^'\\]|\\[^]))*'''/uy,
    string: /"(?:[^"\\\r\n]|\\[^])*"|'(?:[^'\\\r\n]|\\[^])*'/uy,
    number: /[+-]?(?:[0-9]+\.[0-9]+|\.[0-9]+|[0-9]+)(?:[eE][+-]?[0-9]+)?/uy,
    word: /[A-Za-z_][A-Za-z0-9_]*/uy,
    range: /\{[ \t\r\n]*[0-9]+(?:[ \t\r\n]*,[ \t\r\n]*(?:[0-9]+|\*)?)?[ \t\r\n]*\}/uy,
    regex: /\/(?:[^/\\\r\n]|\\[^\r\n])+\/[smix]*/uy,
    code: /\{(?:[^%\\]|\\[^])*%\}/uy,
    punct: /\^\^|\/\/|[{}()\[\];|,.~\-@&$^?*+=%!]/uy,
};
/** all of `text` as tokens; whitespace is recorded on the token after it */
function lex(text) {
    const tokens = [];
    let offset = 0, line = 1, lineStart = 0;
    let newlines = 0, space = false;
    const at = (re) => {
        re.lastIndex = offset;
        const m = re.exec(text);
        return m === null ? null : m[0];
    };
    const advance = (taken) => {
        for (let i = 0; i < taken.length; ++i)
            if (taken[i] === "\n") {
                ++line;
                lineStart = offset + i + 1;
            }
        offset += taken.length;
    };
    const push = (kind, taken) => {
        tokens.push({ kind, text: taken, start: offset, end: offset + taken.length, line, column: offset - lineStart,
            newlinesBefore: newlines, spaceBefore: space });
        newlines = 0;
        space = false;
        advance(taken);
    };
    // a semantic action is % name { code %} or % name %: after the name, a
    // brace opens code rather than a shape
    let action = "no";
    while (offset < text.length) {
        const ws = at(RE.space);
        if (ws !== null) {
            newlines += (ws.match(/\n/g) || []).length;
            space = true;
            advance(ws);
            continue;
        }
        const c = text[offset];
        let taken;
        if (c === "#" && (taken = at(RE.lineComment)) !== null) {
            push("comment", taken);
            continue;
        }
        if (c === "/" && (taken = at(RE.blockComment)) !== null) {
            push("comment", taken);
            continue;
        }
        const was = action;
        action = "no";
        if (was === "name" && c === "{" && (taken = at(RE.code)) !== null) {
            push("code", taken);
            continue;
        }
        if (c === "<" && (taken = at(RE.iri)) !== null) {
            push("iri", taken);
            if (was === "percent")
                action = "name";
            continue;
        }
        if (c === "@") {
            if ((taken = at(RE.ref)) !== null) {
                push("ref", taken);
                continue;
            }
            if ((taken = at(RE.langtag)) !== null) {
                push("langtag", taken);
                continue;
            }
        }
        if (c === "_" && (taken = at(RE.bnode)) !== null) {
            push("bnode", taken);
            continue;
        }
        if (c === '"' || c === "'") {
            if ((taken = at(RE.longString)) !== null || (taken = at(RE.string)) !== null) {
                push("string", taken);
                continue;
            }
            throw new LexError("unterminated string", offset, line, offset - lineStart);
        }
        if (c === "{" && (taken = at(RE.range)) !== null) {
            push("range", taken);
            continue;
        }
        if ((taken = at(RE.pname)) !== null) {
            push("pname", taken);
            if (was === "percent")
                action = "name";
            continue;
        }
        if ((taken = at(RE.number)) !== null) {
            push("number", taken);
            continue;
        }
        if ((taken = at(RE.word)) !== null) {
            push("word", taken);
            continue;
        }
        if (c === "/" && text[offset + 1] !== "/" && (taken = at(RE.regex)) !== null) {
            push("regex", taken);
            continue;
        }
        if ((taken = at(RE.punct)) !== null) {
            push("punct", taken);
            if (taken === "%" && was !== "name")
                action = "percent";
            continue;
        }
        throw new LexError(`unexpected ${JSON.stringify(c)}`, offset, line, offset - lineStart);
    }
    return tokens;
}
/** the offset of a parser location's start or end in `text` */
function offsetOf(lineStarts, line, column) {
    return lineStarts[Math.min(Math.max(line, 1), lineStarts.length) - 1] + column;
}
/** where each line of `text` starts */
function lineStartsOf(text) {
    const starts = [0];
    for (let i = 0; i < text.length; ++i)
        if (text[i] === "\n")
            starts.push(i + 1);
    return starts;
}
//# sourceMappingURL=tokens.js.map

/***/ },

/***/ 181
(__unused_webpack_module, exports, __webpack_require__) {

"use strict";

/** A text's changes, kept track of.
 *
 * A fix is edits to the text it was proposed of.  The next pass edits what
 * that one left, and so on, so by the end nobody can say where in the
 * result an early change is, or what the result would be without it.  A
 * Trail takes the edits a step at a time and keeps both: for each change,
 * where what it wrote now stands, and what stood there before.  That is
 * what a host needs to show a reader one change in the result, and to take
 * one back.
 *
 *   const trail = new Trail(text);
 *   trail.step([{by: finding, edits: finding.fixes[0].edits}]);   // as often as there are passes
 *   trail.text              // the text as it now reads
 *   trail.where(finding)    // [{start, end, was}]: where its edits are in that text
 *   trail.revert(finding)   // put back what was there; answers every change that went
 *
 * Changes written one over another are kept apart where they can be:
 *
 *  - a later change written *inside* what an earlier one wrote (an edit to
 *    a shape that was pasted in a pass before) is taken back by itself, and
 *    goes when the earlier one does;
 *  - a later change that wrote *over* an earlier one buries it: the earlier
 *    one can't be taken back while the later stands, and is there again,
 *    as it was, once the later one is taken back.
 */
Object.defineProperty(exports, "__esModule", ({ value: true }));
exports.Trail = void 0;
const edits_1 = __webpack_require__(216);
/** how an edit of [lo, hi) stands to a hunk, both in the same text */
function geometry(g, h) {
    // an insertion at either end of a hunk is beside it, not in it; two at one place stand in the order they were made
    if (g.hi <= h.start && !(g.lo === g.hi && h.start === h.end && g.lo === h.start))
        return "before";
    if (g.lo >= h.end)
        return "after";
    if (g.lo <= h.start && h.end <= g.hi)
        return "contains";
    if (h.start <= g.lo && g.hi <= h.end)
        return "inside";
    return "straddle";
}
/** ...and what is inside a hunk goes where the hunk goes */
function relation(g, h) {
    const up = h.parent ? relation(g, h.parent) : "inside";
    return up === "inside" ? geometry(g, h) : up;
}
class Trail {
    constructor(text) {
        /** the hunks in the text, in the order they stand, each before those inside it */
        this.live = [];
        this.of = new Map();
        this.text = text;
    }
    /**
     * Make the edits of some changes, all of them edits to the text as it
     * now reads, and answer what it reads then.  The same edit asked for by
     * two changes is made once, and is both's; edits that overlap otherwise
     * are an EditConflict, as they are to applyEdits.
     */
    step(changes) {
        const text = this.text;
        let groups = [];
        const same = new Map();
        for (const { by, edits } of changes) {
            if (!this.of.has(by))
                this.of.set(by, []);
            for (const e of edits) {
                const k = `${e.start} ${e.end} ${e.newText}`;
                const had = same.get(k);
                if (had) {
                    if (!had.by.includes(by))
                        had.by.push(by);
                    continue;
                }
                const g = { lo: e.start, hi: e.end, edits: [e], by: [by], order: groups.length };
                same.set(k, g);
                groups.push(g);
            }
        }
        const inOrder = (a, b) => a.lo - b.lo || a.hi - b.hi || a.order - b.order;
        groups.sort(inOrder);
        let at = 0;
        for (const g of groups) {
            if (g.lo < at || g.hi < g.lo || g.hi > text.length)
                throw new edits_1.EditConflict(`edits overlap at offset ${g.lo}`);
            at = g.hi;
        }
        // An edit that takes in part of what an earlier change wrote takes in
        // the rest of it: what the two wrote can't be told apart afterwards.
        // Edits that then run into each other are one.
        for (let again = true; again;) {
            again = false;
            for (const g of groups)
                for (const h of this.live)
                    if (relation(g, h) === "straddle") {
                        g.lo = Math.min(g.lo, h.start);
                        g.hi = Math.max(g.hi, h.end);
                        again = true;
                    }
            groups.sort(inOrder);
            for (let i = 0; i + 1 < groups.length;) {
                const a = groups[i], b = groups[i + 1];
                if (b.lo < a.hi) {
                    a.hi = Math.max(a.hi, b.hi);
                    a.edits.push(...b.edits);
                    for (const by of b.by)
                        if (!a.by.includes(by))
                            a.by.push(by);
                    groups.splice(i + 1, 1);
                    again = true;
                }
                else
                    ++i;
            }
        }
        // what each writes, and where that will be
        const made = [];
        let shift = 0;
        for (const g of groups) {
            const written = (0, edits_1.applyEdits)(text.slice(g.lo, g.hi), g.edits.map(e => ({ start: e.start - g.lo, end: e.end - g.lo, newText: e.newText })));
            const delta = written.length - (g.hi - g.lo);
            made.push({ g, written, delta, hunk: { start: g.lo + shift, end: g.lo + shift + written.length, was: text.slice(g.lo, g.hi),
                    by: g.by, state: "live", parent: null, under: null, buried: [] } });
            shift += delta;
        }
        // the hunks that were there: written over, or moved along
        const relations = this.live.map(h => made.map(m => relation(m.g, h)));
        const kept = [], keptRelations = [];
        this.live.forEach((h, i) => {
            const over = relations[i].indexOf("contains");
            if (over !== -1)
                made[over].hunk.buried.push(h);
            else {
                kept.push(h);
                keptRelations.push(relations[i]);
            }
        });
        for (const m of made) {
            const going = new Set(m.hunk.buried);
            for (const h of m.hunk.buried) {
                // the outermost of them will be inside whatever the hunk over them is in, when they are there again
                if (h.parent && !going.has(h.parent))
                    h.parent = null;
                h.state = "buried";
                h.under = m.hunk;
                h.start -= m.g.lo;
                h.end -= m.g.lo;
            }
        }
        made.forEach((m, j) => {
            // the innermost hunk it is in: the last of them, as they stand
            for (let i = kept.length - 1; i >= 0; --i)
                if (keptRelations[i][j] === "inside") {
                    m.hunk.parent = kept[i];
                    break;
                }
        });
        const next = [];
        let pending = 0;
        kept.forEach((h, i) => {
            while (pending < made.length && keptRelations[i][pending] === "before")
                next.push(made[pending++].hunk);
            let before = 0, inside = 0;
            keptRelations[i].forEach((r, j) => {
                if (r === "before")
                    before += made[j].delta;
                else if (r === "inside")
                    inside += made[j].delta;
            });
            h.start += before;
            h.end += before + inside;
            next.push(h);
        });
        while (pending < made.length)
            next.push(made[pending++].hunk);
        this.live = next;
        for (const m of made)
            for (const by of m.hunk.by)
                this.of.get(by).push(m.hunk);
        this.text = (0, edits_1.applyEdits)(text, made.map(m => ({ start: m.g.lo, end: m.g.hi, newText: m.written })));
        return this.text;
    }
    /** for a host that writes a result out whole: each change's state and extents, in the order of `changes()` */
    toJSON() {
        return this.changes().map(by => ({ state: this.state(by), where: this.where(by) }));
    }
    /** every change this trail was told of, in the order it heard of them */
    changes() {
        return [...this.of.keys()];
    }
    /** a hunk as it now stands: one written over by a hunk that has itself gone is gone */
    standing(h) {
        let top = h;
        while (top && top.state === "buried")
            top = top.under;
        return !top || top.state !== "live" ? "reverted" : top === h ? "live" : "buried";
    }
    state(by) {
        const hunks = (this.of.get(by) || []).map(h => this.standing(h));
        return hunks.length === 0 ? "none"
            : hunks.includes("buried") ? "buried"
                : hunks.includes("live") ? "live"
                    : "reverted";
    }
    /**
     * Where a change's edits are in the text as it now reads.  One that a
     * later change wrote over is where that later change is (`own` false);
     * one that was taken back is nowhere.
     */
    where(by) {
        const out = [];
        for (const h of this.of.get(by) || []) {
            let top = h;
            while (top && top.state === "buried")
                top = top.under;
            if (!top || top.state !== "live")
                continue;
            if (!out.some(e => e.start === top.start && e.end === top.end))
                out.push({ start: top.start, end: top.end, was: top.was, own: top === h });
        }
        return out.sort((a, b) => a.start - b.start || a.end - b.end);
    }
    /** the later changes that wrote over this one, and have to be taken back before it can be */
    over(by) {
        const out = [];
        for (const h of this.of.get(by) || [])
            for (let top = h.state === "buried" ? h.under : null; top; top = top.state === "buried" ? top.under : null)
                for (const k of top.by)
                    if (!out.includes(k))
                        out.push(k);
        return out;
    }
    /**
     * The changes that go when this one is taken back: itself, those whose
     * edits can't be told from its own, and those written inside what it
     * wrote.  Empty when it can't be taken back: it isn't in the text, or a
     * later change wrote over it or over one that would go with it.
     */
    goesWith(by) {
        if (this.state(by) !== "live")
            return [];
        const all = [by];
        for (let i = 0; i < all.length; ++i)
            for (const h of this.of.get(all[i]) || []) {
                const standing = this.standing(h);
                if (standing === "buried")
                    return [];
                if (standing !== "live")
                    continue;
                for (const other of this.live)
                    if (other === h || this.within(other, h))
                        for (const k of other.by)
                            if (!all.includes(k))
                                all.push(k);
            }
        return all;
    }
    within(h, ancestor) {
        for (let up = h.parent; up; up = up.parent)
            if (up === ancestor)
                return true;
        return false;
    }
    /** Take a change back.  Answers the changes that went (see `goesWith`); none when it can't be. */
    revert(by) {
        const going = this.goesWith(by);
        const hunks = new Set();
        for (const k of going)
            for (const h of this.of.get(k) || [])
                if (h.state === "live")
                    hunks.add(h);
        // from the end of the text back, so that what is still to go stays where it was
        for (let i = this.live.length - 1; i >= 0; --i) {
            if (hunks.has(this.live[i]))
                this.undo(i);
        }
        return going;
    }
    undo(index) {
        const h = this.live[index];
        let end = index + 1;
        while (end < this.live.length && this.within(this.live[end], h))
            ++end;
        for (const inside of this.live.slice(index + 1, end))
            inside.state = "reverted";
        const delta = h.was.length - (h.end - h.start);
        this.text = this.text.slice(0, h.start) + h.was + this.text.slice(h.end);
        for (let up = h.parent; up; up = up.parent)
            up.end += delta;
        for (let i = end; i < this.live.length; ++i) {
            this.live[i].start += delta;
            this.live[i].end += delta;
        }
        for (const b of h.buried) {
            b.start += h.start;
            b.end += h.start;
            b.state = "live";
            b.under = null;
            if (b.parent === null)
                b.parent = h.parent;
        }
        this.live.splice(index, end - index, ...h.buried);
        h.buried = [];
        h.state = "reverted";
    }
}
exports.Trail = Trail;
//# sourceMappingURL=trail.js.map

/***/ },

/***/ 950
(module, __unused_webpack_exports, __webpack_require__) {

/* Schema-lint webapp bundle entry: extends the ShExWebApp global created by
 * ../shex-webapp/doc/webpacks/shex-webapp.js with the linter (and the
 * analysis its `unsatisfiable` rule asks).
 *
 * In HTML, load n3js.js and shex-webapp.js before this bundle: webpack
 * `externals` (see webpack.config.js) resolve the shared modules to
 * ShExWebApp.Modules / N3js at runtime instead of bundling a second copy of
 * the parser, the validator and N3.
 *
 * SchemaPacks is where rule packs and idiom packs are left for the lint
 * and repair plugins to find: anything that loads after (the Wikibase
 * plugin's bundle, say) pushes `{name, lintRules?, repairIdioms?}` onto it.
 */
const core = __webpack_require__(568);
ShExWebApp = Object.assign(core, {
  SchemaLint: __webpack_require__(754),
  SchemaAnalysis: core.SchemaAnalysis || __webpack_require__(641),
  SchemaPacks: core.SchemaPacks || [],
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

/***/ 612
(module) {

"use strict";
module.exports = ShExWebApp.Modules["@shexjs/parser"];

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
/******/ 	let __webpack_exports__ = __webpack_require__(950);
/******/ 	
/******/ })()
;