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
import {Schema, ShapeExpr, TripleExpr, NodeConstraint, Shape, TripleConstraint, Options, Index,
        indexSchema, bodyOf, shower} from "./types";
import {ncConflict, kindsOf, showNC, ValueConflictKind} from "./values";
import {Where, pointers} from "./where";

/**
 * What makes a set of atoms unsatisfiable: the whole list.
 *
 * | kind | |
 * | --- | --- |
 * | `node-kind` | node constraints for different kinds of node (`IRI AND LITERAL`) |
 * | `datatype` | two datatypes for one literal |
 * | `numeric-range` | bounds with no number between them, or none of the datatype |
 * | `length` | lengths that exclude each other |
 * | `value-set` | a value set none of whose values the rest allows |
 * | `excluded` | something asked for that is, as written, also excluded (`IRI AND NOT IRI`) |
 * | `cardinality` | more arcs of a predicate needed than allowed: by one shape, or by one and `CLOSED` or a count in another |
 * | `arc-value` | shapes that each constrain a predicate's value, with no value suiting all (the cause is one of the kinds above, a level down) |
 * | `required-value` | a constraint that must be matched, whose value expression can't be satisfied |
 * | `literal-with-arcs` | a literal asked for arcs out of it |
 * | `contradiction` | one shape both required and excluded |
 * | `not-anything` | NOT of something everything satisfies |
 * | `abstract` | an ABSTRACT shape nothing concrete extends |
 * | `reference` | a reference to a declaration that can't be satisfied |
 * | `no-alternative` | alternatives that fail for reasons of different kinds |
 */
export type ConflictKind = ValueConflictKind | "cardinality" | "arc-value" | "required-value" | "literal-with-arcs"
  | "contradiction" | "not-anything" | "abstract" | "reference" | "no-alternative";

export interface Conflict {
  kind: ConflictKind;
  reason: string;
  /** the schema's own objects that are at odds: node constraints, triple
   * constraints, shapes */
  culprits: object[];
  /** what this follows from, when it is not the bottom of it: the conflict
   * in a required constraint's value, in the declaration a reference names */
  cause?: Conflict;
}

/** one alternative of a written OR, or of a `|` group */
export interface Site {
  parent: any;
  index: number;
}

/** one way to satisfy a shape expression: all of these at once */
export interface Conjunct {
  ncs: NodeConstraint[];
  shapes: Shape[];
  /** node constraints the term must *not* satisfy */
  notNcs: NodeConstraint[];
  /** shapes the node must not satisfy */
  notShapes: Shape[];
  /** something here could not be read (EXTERNAL, an undefined reference, an
   * expression too large to expand): nothing is concluded about it */
  opaque: boolean;
  /** the alternatives of written ORs taken to get here */
  choices: Site[];
}

/** a shape's demands on one predicate, in one direction */
export interface Arc {
  min: number;
  max: number;
  /** the constraints an arc with this predicate may match */
  tcs: TripleConstraint[];
  /** ...of which these must each be matched at least once */
  mandatory: TripleConstraint[];
}

/** one way through a triple expression: an alternative taken at each `|` */
export interface Way {
  /** by predicate, `^` first for an incoming arc; every predicate the
   * expression mentions is here, with 0 where this way has none of it */
  arcs: Map<string, Arc>;
  choices: Site[];
}

export interface Profile {
  /** the bounds over every way: what the shape asks whichever is taken */
  arcs: Map<string, Arc>;
  ways: Way[];
  closed: boolean;
  extra: Set<string>;
  /** the shape extends something this could not follow: its lower bounds
   * hold, its upper bounds and value restrictions are not known */
  open: boolean;
  /** why the triple expression can match nothing, if it can't */
  dead: Conflict | null;
}

/** one way to satisfy a conjunct -- a way through each of its shapes -- and
 * what, if anything, rules it out */
export interface Outcome {
  choices: Site[];
  conflict: Conflict | null;
}

const MAX_CONJUNCTS = 256;
const MAX_WAYS = 32;          // through one shape's triple expression
const MAX_COMBINATIONS = 256; // of ways, across a conjunct's shapes
const TOP: Conjunct = {ncs: [], shapes: [], notNcs: [], notShapes: [], opaque: false, choices: []};
const OPAQUE: Conjunct = {ncs: [], shapes: [], notNcs: [], notShapes: [], opaque: true, choices: []};
const NOTHING: Way = {arcs: new Map(), choices: []};

function both (a: Conjunct, b: Conjunct): Conjunct {
  return {ncs: a.ncs.concat(b.ncs), shapes: a.shapes.concat(b.shapes), notNcs: a.notNcs.concat(b.notNcs),
          notShapes: a.notShapes.concat(b.notShapes), opaque: a.opaque || b.opaque,
          choices: a.choices.concat(b.choices)};
}

const unique = <T>(xs: T[]): T[] => Array.from(new Set(xs));

// -- ways through a triple expression ----------------------------------------------

/** both: the counts add */
function sumWays (a: Way, b: Way): Way {
  const arcs = new Map<string, Arc>();
  for (const w of [a, b])
    for (const [k, x] of w.arcs) {
      const have = arcs.get(k);
      arcs.set(k, have
               ? {min: have.min + x.min, max: have.max + x.max, tcs: have.tcs.concat(x.tcs),
                  mandatory: have.mandatory.concat(x.mandatory)}
               : {min: x.min, max: x.max, tcs: x.tcs.slice(), mandatory: x.mandatory.slice()});
    }
  return {arcs, choices: a.choices.concat(b.choices)};
}

/** repeated: between `min` and `max` times */
function scaleWay (w: Way, min: number, max: number): Way {
  const arcs = new Map<string, Arc>();
  for (const [k, x] of w.arcs)
    arcs.set(k, {min: x.min * min, max: x.max === 0 || max === 0 ? 0 : x.max * max,
                 tcs: max === 0 ? [] : x.tcs, mandatory: min > 0 ? x.mandatory : []});
  return {arcs, choices: w.choices};
}

/** any of them: what holds whichever it is */
function hullOf (ways: Way[]): Way {
  const arcs = new Map<string, Arc>();
  for (const k of unique(([] as string[]).concat(...ways.map(w => Array.from(w.arcs.keys()))))) {
    const each = ways.map(w => w.arcs.get(k));
    arcs.set(k, {min: Math.min(...each.map(x => x ? x.min : 0)), max: Math.max(...each.map(x => x ? x.max : 0)),
                 tcs: unique(([] as TripleConstraint[]).concat(...each.map(x => x ? x.tcs : []))),
                 mandatory: each[0] ? each[0].mandatory.filter(tc => each.every(x => x !== undefined && x.mandatory.includes(tc))) : []});
  }
  return {arcs, choices: []};
}

/** one of each: every combination, or their bounds when there are too many */
function productWays (lists: Way[][]): Way[] {
  if (lists.reduce((n, l) => n * l.length, 1) > MAX_WAYS)
    lists = lists.map(l => l.length > 1 ? [hullOf(l)] : l);
  let out: Way[] = [NOTHING];
  for (const list of lists) {
    const next: Way[] = [];
    for (const a of out)
      for (const b of list)
        next.push(sumWays(a, b));
    out = next;
  }
  return out;
}

export function arcKey (tc: TripleConstraint): string {
  return (tc.inverse ? "^" : "") + tc.predicate;
}

export function andOf (exprs: (ShapeExpr | undefined)[]): ShapeExpr | undefined {
  const given = exprs.filter(e => e !== undefined);
  return given.length === 0 ? undefined : given.length === 1 ? given[0] : {type: "ShapeAnd", shapeExprs: given};
}

/** any of these: nothing at all if one of them is "anything" */
export function orOf (exprs: (ShapeExpr | undefined)[]): ShapeExpr | undefined {
  if (exprs.length === 0 || exprs.some(e => e === undefined))
    return undefined;
  return exprs.length === 1 ? exprs[0] : {type: "ShapeOr", shapeExprs: exprs};
}

export class Analyzer {
  schema: Schema;
  index: Index;
  show: (iri: string) => string;
  /** where each of the schema's expression objects is written */
  whereIs: Map<object, Where>;
  private profiles = new Map<Shape, Profile>();
  private owns = new Map<Shape, Profile>();
  private computing = new Set<Shape>();        // shapes whose profile is half made: nothing is read off those
  private unsat = new Map<string, {expr: ShapeExpr, conflict: Conflict}>();   // expression key -> why
  private assumed = new Set<string>();         // expressions being decided, and so taken to be satisfiable
  private notShown = new Set<string>();        // expressions no reason was found against, this pass
  private sites = new Map<object, Site[]>();

  constructor (schema: Schema, opts: Options = {}) {
    this.schema = schema;
    this.index = indexSchema(schema);
    this.show = shower(schema, opts);
    this.whereIs = pointers(schema);
  }

  /** the `index`th alternative of `parent`: one object per alternative, so
   * that it can be counted */
  site (parent: any, index: number): Site {
    if (!this.sites.has(parent))
      this.sites.set(parent, []);
    const of = this.sites.get(parent)!;
    if (of[index] === undefined)
      of[index] = {parent, index};
    return of[index];
  }

  // -- normal form --------------------------------------------------------------

  /** the ways to satisfy `expr` (or, negated, to fail it) */
  dnf (expr: ShapeExpr | undefined, negated = false, following: string[] = [], asBase = false): Conjunct[] {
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
        const ways = ([] as Conjunct[]).concat(...this.concreteExtenders(expr).map(
          d => this.dnf(d, false, following.concat(expr))));
        return ways.length > MAX_CONJUNCTS ? [OPAQUE] : ways;
      }
      return this.dnf(bodyOf(decl), negated, following.concat(expr));
    }
    const product = (parts: Conjunct[][]): Conjunct[] => {
      let out: Conjunct[] = [TOP];
      for (const part of parts) {
        if (out.length * part.length > MAX_CONJUNCTS)
          return [OPAQUE];
        const next: Conjunct[] = [];
        for (const a of out)
          for (const b of part)
            next.push(both(a, b));
        out = next;
      }
      return out;
    };
    const union = (parts: Conjunct[][]): Conjunct[] => {
      const out = ([] as Conjunct[]).concat(...parts);
      return out.length > MAX_CONJUNCTS ? [OPAQUE] : out;
    };
    switch (expr.type) {
    case "ShapeDecl":
      return this.dnf(expr.shapeExpr, negated, following);
    case "ShapeAnd": {
      const parts = expr.shapeExprs.map((e: ShapeExpr) => this.dnf(e, negated, following));
      return negated ? union(parts) : product(parts);
    }
    case "ShapeOr": {
      const parts: Conjunct[][] = expr.shapeExprs.map((e: ShapeExpr) => this.dnf(e, negated, following));
      // each conjunct remembers which alternative it is of, so that an
      // alternative none of whose conjuncts survives can be said to be dead
      return negated ? product(parts)
        : union(parts.map((part, i) => part.map(c => c.opaque ? c : {...c, choices: c.choices.concat(this.site(expr, i))})));
    }
    case "ShapeNot":
      return this.dnf(expr.shapeExpr, !negated, following);
    case "NodeConstraint":
      return [negated ? {...TOP, notNcs: [expr]} : {...TOP, ncs: [expr]}];
    case "Shape": {
      if (negated)
        return [{...TOP, notShapes: [expr]}];
      // what a shape extends says things about the node itself too; its
      // arcs are counted with the shape's own (profile)
      const inherited = (expr.extends || []).map((e: ShapeExpr) =>
        this.dnf(e, false, following, true).map(c => ({...c, shapes: [], notShapes: []})));
      return product([[{...TOP, shapes: [expr]}], ...inherited]);
    }
    default:
      return [OPAQUE];                              // ShapeExternal, and anything newer than this
    }
  }

  private extenders: Map<string, string[]> | null = null;

  /** the declarations that are not ABSTRACT and extend `label`, however far down */
  concreteExtenders (label: string): string[] {
    if (this.extenders === null) {
      this.extenders = new Map();
      for (const decl of this.schema.shapes || []) {
        const look = (e: ShapeExpr): void => {
          if (!e || typeof e !== "object")
            return;
          (e.shapeExprs || []).forEach(look);
          for (const ext of e.extends || []) {
            const refs: string[] = [];
            const collect = (x: ShapeExpr): void => {
              if (typeof x === "string") refs.push(x);
              else if (x && typeof x === "object") { (x.shapeExprs || []).forEach(collect); if (x.shapeExpr) collect(x.shapeExpr); }
            };
            collect(ext);
            for (const base of refs) {
              if (!this.extenders!.has(base))
                this.extenders!.set(base, []);
              this.extenders!.get(base)!.push(decl.id);
            }
          }
        };
        look(bodyOf(decl));
      }
    }
    const found: string[] = [];
    const seen = new Set<string>([label]);
    const todo = [label];
    while (todo.length)
      for (const d of this.extenders.get(todo.pop()!) || []) {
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
  profile (shape: Shape): Profile {
    const known = this.profiles.get(shape);
    if (known)
      return known;
    const own = this.ownProfile(shape);
    const profile: Profile = {arcs: own.arcs, ways: own.ways, closed: own.closed, extra: new Set(own.extra),
                              open: own.open, dead: own.dead};
    this.profiles.set(shape, profile);              // before the walk: a shape may extend its way back here
    if (!(shape.extends || []).length)
      return profile;
    this.computing.add(shape);
    // EXTENDS: the node's arcs are shared out between this shape's
    // expression and the extended shapes', so the counts add -- each base
    // once, however many ways lead to it (a diamond has one top).
    let ways = own.ways;
    const counted = new Set<Shape>([shape]);
    const inherit = (from: Shape): void => {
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
          if (theirs.dead) profile.dead = profile.dead || theirs.dead;
          if (theirs.open) profile.open = true;
          theirs.extra.forEach(p => profile.extra.add(p));
          ways = productWays([ways, theirs.ways]);
          inherit(base);
        } else if (group.length > 1) {
          // `EXTENDS @<B>` where B is `@<A> AND {...}`: A and B's shape are
          // both asked of the *same* share of the arcs, so that share is at
          // least what the greediest of them needs; how many it may hold is
          // not worked out
          profile.open = true;
          group.forEach(b => counted.add(b));
          const each = group.filter(b => !this.computing.has(b)).map(b => this.profile(b));
          const arcs = new Map<string, Arc>();
          for (const k of unique(([] as string[]).concat(...each.map(p => Array.from(p.arcs.keys())))))
            arcs.set(k, {min: Math.max(...each.map(p => (p.arcs.get(k) || {min: 0}).min)), max: Infinity,
                         tcs: ([] as TripleConstraint[]).concat(...each.map(p => (p.arcs.get(k) || {tcs: []}).tcs)),
                         mandatory: []});
          ways = productWays([ways, [{arcs, choices: []}]]);
        }
      }
    };
    inherit(shape);
    // every way says something of every predicate any of them mentions
    const mentioned = unique(([] as string[]).concat(...ways.map(w => Array.from(w.arcs.keys()))));
    profile.ways = ways.map(w => this.mentioning(w, mentioned));
    profile.arcs = hullOf(profile.ways).arcs;
    this.computing.delete(shape);
    return profile;
  }

  private mentioning (way: Way, keys: Iterable<string>): Way {
    const arcs = new Map(way.arcs);
    for (const k of keys)
      if (!arcs.has(k))
        arcs.set(k, {min: 0, max: 0, tcs: [], mandatory: []});
    return {arcs, choices: way.choices};
  }

  /** ...and without: its own triple expression's demands */
  private ownProfile (shape: Shape): Profile {
    const known = this.owns.get(shape);
    if (known)
      return known;
    const profile: Profile = {arcs: new Map(), ways: [NOTHING], closed: !!shape.closed,
                              extra: new Set(shape.extra || []), open: false, dead: null};
    this.owns.set(shape, profile);
    this.computing.add(shape);
    const mentioned = new Set<string>();
    const seen: string[] = [];
    const isDead = (x: Way[] | Conflict): x is Conflict => !Array.isArray(x);
    /** the ways through the expression; or, when it can match nothing, why */
    const count = (te: TripleExpr): Way[] | Conflict => {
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
      const min: number = te.min === undefined ? 1 : te.min;
      const max: number = te.max === undefined ? 1 : te.max === -1 ? Infinity : te.max;
      if (te.type === "TripleConstraint") {
        const key = arcKey(te);
        mentioned.add(key);
        const why = te.valueExpr === undefined ? null : this.valueConflict(te.valueExpr);
        if (why !== null) {
          // nothing can be its value, so nothing matches it -- which is
          // the end of whatever needs it, and of nothing an alternative
          // or a `?` lets off
          return min === 0 ? [NOTHING]
            : {kind: "required-value", culprits: [te], cause: why,
               reason: `it needs ${this.arcText(key)}, whose value can't be satisfied: ${why.reason}`};
        }
        return [{arcs: new Map([[key, {min, max, tcs: max > 0 ? [te] : [], mandatory: min > 0 ? [te] : []}]]),
                 choices: []}];
      }
      const children: (Way[] | Conflict)[] = (te.expressions || []).map(count);
      const dead = children.filter(isDead);
      let inner: Way[] | Conflict;
      if (te.type === "EachOf") {
        inner = dead.length ? dead[0] : productWays(children as Way[][]);
      } else {
        const live: Way[] = [];
        children.forEach((c, i) => {
          if (!isDead(c))
            for (const w of c)
              live.push({arcs: w.arcs, choices: w.choices.concat(this.site(te, i))});
        });
        inner = live.length > MAX_WAYS ? [hullOf(live)]
          : live.length ? live
          : dead.length === 1 ? dead[0]
          // every alternative is dead, each for its own reason: that is
          // the group's doing, and is said of the group
          : {kind: "no-alternative", culprits: [te],
             reason: "none of its alternatives can be matched: " + dead.map((c, i) => `(${i + 1}) ${c.reason}`).join("; ")};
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

  private arcText (key: string): string {
    return key.startsWith("^") ? "^" + this.show(key.slice(1)) : this.show(key);
  }

  /** the shape a reason is about, as the label of the declaration it is written in */
  private nameOf (shape: Shape): string {
    const where = this.whereIs.get(shape);
    return where ? this.show(where.shape) : "a nested shape";
  }

  /**
   * Each choice of a way through each of `shapes`, and why no node can have
   * the arcs it asks for.  `literals` are the node constraints that make
   * the node a literal, if any do.
   */
  private shapeWays (shapes: Shape[], literals: NodeConstraint[]): Outcome[] {
    // a shape met again while its own demands are being worked out asks
    // nothing yet: concluding less is always safe
    shapes = shapes.filter(s => !this.computing.has(s));
    const profiles = shapes.map(s => this.profile(s));
    const names = shapes.map(s => this.nameOf(s));
    for (let i = 0; i < shapes.length; i++) {
      const dead = profiles[i].dead;
      if (dead)
        return [{choices: [], conflict: shapes.length === 1 ? dead
                 : {...dead, reason: `${names[i]} can't be satisfied: ${dead.reason}`}}];
    }
    let lists = profiles.map(p => p.ways);
    if (lists.reduce((n, l) => n * l.length, 1) > MAX_COMBINATIONS)
      lists = profiles.map(p => [{arcs: p.arcs, choices: []}]);
    const out: Outcome[] = [];
    const pick = (i: number, chosen: Way[]): void => {
      if (i < lists.length) {
        for (const w of lists[i])
          pick(i + 1, chosen.concat([w]));
        return;
      }
      out.push({choices: ([] as Site[]).concat(...chosen.map(w => w.choices)),
                conflict: this.arcsConflict(shapes, profiles, chosen, names, literals)});
    };
    pick(0, []);
    return out;
  }

  /** why no node has the arcs these ways ask for, one way per shape */
  private arcsConflict (shapes: Shape[], profiles: Profile[], ways: Way[], names: string[],
                        literals: NodeConstraint[]): Conflict | null {
    const oneName = names.every(n => n === names[0]);
    /** what in shape `i` speaks of `key`: its constraints, or the shape
     * itself when it only rules the predicate out */
    const speaking = (i: number, key: string): object[] => {
      const a = ways[i].arcs.get(key);
      return a && a.tcs.length ? a.tcs : [shapes[i]];
    };
    const keys = unique(([] as string[]).concat(...ways.map(w => Array.from(w.arcs.keys()))));
    for (const key of keys) {
      const inverse = key.startsWith("^");
      const predicate = key.replace(/^\^/, "");
      let lo = 0, loBy = -1, hi = Infinity, hiBy = -1;
      profiles.forEach((p, i) => {
        const a = ways[i].arcs.get(key);
        if (a && a.min > lo) { lo = a.min; loBy = i; }
        const most = a ? (p.open || (!inverse && p.extra.has(predicate)) ? Infinity : a.max)
              : (p.closed && !p.open && !inverse ? 0 : Infinity);
        if (most < hi) { hi = most; hiBy = i; }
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
      const restricts = ways.map((w, i) => restricting[i] ? orOf(w.arcs.get(key)!.tcs.map(tc => tc.valueExpr)) : undefined);
      for (let i = 0; i < ways.length; i++) {
        const a = ways[i].arcs.get(key);
        if (!a || a.min < 1)
          continue;
        const others = restricts.filter((_r, j) => j !== i);
        const needed: (ShapeExpr | undefined)[] = a.mandatory.length
              ? a.mandatory.map(tc => andOf([tc.valueExpr, ...others]))
              : [andOf([orOf(a.tcs.map(tc => tc.valueExpr)), ...others])];
        for (const expr of needed) {
          const why = expr === undefined ? null : this.valueConflict(expr);
          if (why === null)
            continue;
          const constraints = unique(([] as object[]).concat(
            a.tcs, ...ways.map((w, j) => j !== i && restricting[j] ? w.arcs.get(key)!.tcs : [])))
                .filter((tc: any) => tc.valueExpr !== undefined);
          return shapes.length === 1
            ? {kind: "required-value", culprits: constraints, cause: why,
               reason: `it needs ${this.arcText(key)}, whose value can't be satisfied: ${why.reason}`}
            : {kind: "arc-value", culprits: constraints, cause: why,
               reason: `no ${this.arcText(key)} value suits ${oneName ? "all of its shapes" : unique(names).join(" and ")}: ${why.reason}`};
        }
      }
    }
    // a literal has no arcs out of it
    if (literals.length)
      for (let i = 0; i < ways.length; i++)
        for (const [key, arc] of ways[i].arcs)
          if (!key.startsWith("^") && arc.min > 0)
            return {kind: "literal-with-arcs", culprits: [...literals, ...speaking(i, key)],
                    reason: `a literal (${literals.map(nc => showNC(nc, this.show)).join(" AND ")}) has no ${this.arcText(key)}, which ${names[i]} needs`};
    return null;
  }

  // -- satisfiability ---------------------------------------------------------------

  /** every way to satisfy the conjunct, and what rules each out */
  conjunctWays (c: Conjunct): Outcome[] {
    const all = (conflict: Conflict | null): Outcome[] => [{choices: c.choices, conflict}];
    if (c.opaque)
      return all(null);
    const values = ncConflict(c.ncs, c.notNcs, this.show);
    if (values !== null)
      return all(values);
    for (const not of c.notShapes)
      if (not.expression === undefined && !not.closed && !(not.extends || []).length)
        return all({kind: "not-anything", culprits: [not],
                    reason: "everything satisfies the empty shape, so nothing satisfies NOT of it"});
    for (const not of c.notShapes) {
      const same = c.shapes.find(s => s === not || JSON.stringify(s) === JSON.stringify(not));
      if (same !== undefined)
        return all({kind: "contradiction", culprits: unique([same, not]),
                    reason: "the same shape is both required and excluded"});
    }
    if (c.shapes.length === 0)
      return all(null);
    const literals = c.ncs.filter(nc => { const k = kindsOf(nc); return k.size === 1 && k.has("literal"); });
    return this.shapeWays(c.shapes, literals).map(o => ({choices: c.choices.concat(o.choices), conflict: o.conflict}));
  }

  /** why nothing satisfies the conjunct, or null when no reason is found */
  conjunctConflict (c: Conjunct): Conflict | null {
    const ways = this.conjunctWays(c);
    return ways.some(w => w.conflict === null) ? null
      : this.together(ways.map(w => w.conflict!), "whichever alternative of its triple expressions is taken");
  }

  /** every one of them: one conflict, said once where they say the same */
  private together (conflicts: Conflict[], lead: string): Conflict {
    const distinct = conflicts.filter((c, i) => conflicts.findIndex(d => d.reason === c.reason) === i);
    if (distinct.length === 1)
      return distinct[0];
    return {kind: distinct.every(c => c.kind === distinct[0].kind) ? distinct[0].kind : "no-alternative",
            culprits: unique(([] as object[]).concat(...distinct.map(c => c.culprits))),
            reason: `${lead}: ` + distinct.map((c, i) => `(${i + 1}) ${c.reason}`).join("; ")};
  }

  /**
   * Why nothing can satisfy `expr`, or null.
   *
   * Shapes refer to each other, and to themselves; an expression met again
   * while it is being decided is taken to be satisfiable, which is ShEx's
   * own reading of recursion (a node conforms unless something says it
   * doesn't).
   */
  conflict (expr: ShapeExpr): Conflict | null {
    const key = typeof expr === "string" ? expr : JSON.stringify(expr);
    const known = this.unsat.get(key);
    // An expression written twice is decided once -- and then worked
    // through again for the second, since what is at odds is *its* atoms
    if (known !== undefined && (typeof expr === "string" || known.expr === expr || this.assumed.has(key)))
      return known.conflict;
    if (known === undefined && (this.assumed.has(key) || this.notShown.has(key)))
      return null;
    this.assumed.add(key);
    const conflicts: Conflict[] = [];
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
        conflicts.push({kind: "abstract", culprits: [decl], reason: "it is ABSTRACT and nothing that isn't extends it"});
    }
    if (satisfiable || conflicts.length === 0) {
      if (known !== undefined)
        return known.conflict;
      this.notShown.add(key);
      return null;
    }
    const conflict = this.together(conflicts, "none of its alternatives can be");
    this.unsat.set(key, {expr, conflict});
    return conflict;
  }

  /** ...of a value expression: a reference that can't be satisfied is said
   * to be one, with why as its cause */
  valueConflict (expr: ShapeExpr): Conflict | null {
    const why = this.conflict(expr);
    return why === null || typeof expr !== "string" ? why
      : {kind: "reference", culprits: [], cause: why, reason: `${this.show(expr)} can't be satisfied: ${why.reason}`};
  }

  /** `conflict`, in words */
  whyNot (expr: ShapeExpr): string | null {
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
  settle (): void {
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
