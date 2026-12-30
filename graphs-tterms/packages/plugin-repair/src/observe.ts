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

import {Term, keyOf, kindOf} from "./generalize";

const {ShExValidator} = require("@shexjs/validator");

export type Shape = any;
export type TripleExpr = any;
export type TripleConstraint = any;

interface At { shape: Shape; label: string; node: Term; }

export type Deficit = At & (
  /** the node has `have` of this constraint's arcs, and the constraint wants more (min) or fewer (max) */
  | {kind: "min" | "max", tc: TripleConstraint, have: number}
  /** a value the constraint's value expression doesn't admit, where there is no shape to look into */
  | {kind: "value", tc: TripleConstraint, term: Term}
  /** a required group, of which the node has nothing */
  | {kind: "absent", group: TripleExpr}
  /** arcs for more than one alternative of a group that may be matched once */
  | {kind: "several", group: TripleExpr}
  /** arcs the shape has no constraint for (it is CLOSED, or constraints are being written for them) */
  | {kind: "unmentioned", predicate: string, terms: Term[], closed: boolean}
  /** the validator says no and this walk can't say why */
  | {kind: "opaque", tc?: TripleConstraint, term?: Term, why: string}
);

/** what one node gave one triple constraint */
export type Use = At & {
  tc: TripleConstraint;
  /** the values the constraint took */
  terms: Term[];
  /**
   * The constraint stands by itself in its shape: one of the constraints
   * that must all hold, and the only one for its predicate.  What a node
   * has for it then says something about the constraint; in a group or
   * beside another constraint for the same predicate, it says something
   * about how the arcs were dealt out.
   */
  plain: boolean;
};

export interface Evaluation {
  deficits: Deficit[];
  /** every (shape, node) looked at on the way: the denominators */
  visits: At[];
  /** every (constraint, node) on the way, with what the node had for it */
  uses: Use[];
}

export interface ObserverOptions {
  /** shapes to report unmentioned arcs for though they aren't CLOSED: all of them (true), or these */
  grow?: boolean | Set<Shape>;
}

const TEMP = "urn:x-shex-repair:value:";

/** how far from fitting a deficit leaves a node: a wrong value is further than one arc too many */
const WEIGHT: {[kind: string]: number} = {min: 1, max: 1, several: 1, absent: 2, value: 3, unmentioned: 3, opaque: 6};
const weigh = (deficits: Deficit[]): number => deficits.reduce((sum, d) => sum + WEIGHT[d.kind], 0);

/** every triple constraint in a triple expression, in order */
export function constraintsOf (te: TripleExpr, into: TripleConstraint[] = []): TripleConstraint[] {
  if (te && typeof te === "object") {
    if (te.type === "TripleConstraint") into.push(te);
    for (const sub of te.expressions || []) constraintsOf(sub, into);
  }
  return into;
}

export class Observer {
  private readonly validator: any;
  private readonly decls = new Map<string, any>();
  private readonly tempLabels = new Map<object, string>();
  private readonly passed = new Map<string, Map<string, boolean>>();
  private readonly memo = new Map<Shape, Map<string, Evaluation>>();
  private readonly active = new Set<string>();
  private readonly ids = new Map<Shape, number>();

  /** `schema` holds every declaration (imports merged in); it is not changed */
  constructor (schema: any, private readonly db: any, private readonly opts: ObserverOptions = {}) {
    // every inline value expression gets a name of its own, so the
    // validator can be asked about it by itself
    const extra: any[] = [];
    const seen = new Set<object>();
    const name = (obj: any): void => {
      if (obj === null || typeof obj !== "object" || seen.has(obj)) return;
      seen.add(obj);
      const label = (expr: any): void => {
        if (!expr || typeof expr !== "object" || this.tempLabels.has(expr)) return;
        const id = TEMP + extra.length;
        this.tempLabels.set(expr, id);
        extra.push({type: "ShapeDecl", id, shapeExpr: expr});
      };
      if (obj.type === "TripleConstraint") label(obj.valueExpr);
      // ...and each alternative of an OR, which a value may be meant for
      if (obj.type === "ShapeOr") obj.shapeExprs.forEach(label);
      for (const k of Array.isArray(obj) ? obj.keys() : Object.keys(obj))
        if (typeof k !== "string" || k[0] !== "_") name(obj[k]);
    };
    for (const decl of schema.shapes || []) {
      this.decls.set(decl.id, decl);
      name(decl);
    }
    const augmented = Object.assign({}, schema, {shapes: (schema.shapes || []).concat(extra)});
    delete augmented._index;
    this.validator = new ShExValidator(augmented, db, {});
  }

  /** does the validator take `term` for this value expression (a reference, or an expression in the schema) */
  passes (term: Term, valueExpr: any): boolean {
    if (valueExpr === undefined) return true;
    const label = typeof valueExpr === "string" ? valueExpr : this.tempLabels.get(valueExpr);
    if (label === undefined) return false;
    let byTerm = this.passed.get(label);
    if (!byTerm) this.passed.set(label, byTerm = new Map());
    const key = keyOf(term);
    let ok = byTerm.get(key);
    if (ok === undefined) {
      try {
        ok = !("errors" in this.validator.validateNodeShapePair(term, label));
      } catch (e) {
        ok = false; // a reference to nothing, say
      }
      byTerm.set(key, ok);
    }
    return ok;
  }

  /** does `node` conform to a declared shape (or to START) */
  conforms (node: Term, shape: string | undefined): {ok: boolean, why?: string} {
    try {
      const res = this.validator.validateNodeShapePair(node, shape === undefined ? ShExValidator.Start : shape);
      return "errors" in res ? {ok: false} : {ok: true};
    } catch (e: any) {
      return {ok: false, why: String(e && e.message || e).split("\n")[0]};
    }
  }

  /** the shapes a value has to satisfy for a value expression, where they can be found */
  private shapesIn (expr: any, label: string): {shapes: {shape: Shape, label: string}[], leaves: any[], opaque: boolean} {
    const out = {shapes: [] as {shape: Shape, label: string}[], leaves: [] as any[], opaque: false};
    const visit = (e: any, l: string, depth: number): void => {
      if (depth > 20) { out.opaque = true; return; }
      if (typeof e === "string") {
        const decl = this.decls.get(e);
        if (decl) visit(decl.shapeExpr, e, depth + 1); else out.opaque = true;
      } else if (!e) return;
      else if (e.type === "Shape") out.shapes.push({shape: e, label: l});
      else if (e.type === "ShapeAnd") e.shapeExprs.forEach((sub: any) => visit(sub, l, depth + 1));
      else if (e.type === "NodeConstraint") out.leaves.push(e);
      else if (e.type === "ShapeOr") {
        // which alternative a failing value was meant for is anybody's guess,
        // unless only one of them is a shape to look into
        const inner = e.shapeExprs.map((sub: any) => this.shapesIn(sub, l));
        const withShapes = inner.filter((i: any) => i.shapes.length);
        if (withShapes.length === 1 && inner.every((i: any) => !i.opaque)) out.shapes.push(...withShapes[0].shapes);
        else if (withShapes.length === 0 && inner.every((i: any) => !i.opaque)) out.leaves.push(e);
        else out.opaque = true;
      } else out.opaque = true;
    };
    visit(expr, label, 0);
    return out;
  }

  /** the alternatives of a value expression that is an OR (written in place, or declared and referred to) */
  private alternativesOf (expr: any, label: string, depth = 0): {exprs: any[], label: string} | null {
    if (typeof expr === "string") {
      const decl = this.decls.get(expr);
      return decl && depth < 20 ? this.alternativesOf(decl.shapeExpr, expr, depth + 1) : null;
    }
    return expr && expr.type === "ShapeOr" ? {exprs: expr.shapeExprs, label} : null;
  }

  /**
   * The deficits that keep `term` from satisfying a constraint's value
   * expression (`ve`: all of it, or the alternative of it being looked at).
   */
  private valueDeficits (term: Term, tc: TripleConstraint, at: At, ve: any = tc.valueExpr, depth = 0): Evaluation {
    const ok = this.passes(term, ve);
    const {shapes, opaque} = ve === undefined ? {shapes: [], opaque: false} : this.shapesIn(ve, at.label);
    // Several alternatives that are shapes to look into: the value is
    // taken to be meant for those it satisfies or, satisfying none, for
    // the one it is nearest to -- of those it has anything for, as with a
    // choice between triple expressions: a node with only an :about was
    // not meant for the alternative that never mentions one.
    const or = opaque && kindOf(term) !== "literal" && depth < 8 ? this.alternativesOf(ve, at.label) : null;
    if (or) {
      const each = or.exprs.map(alt => ({alt, evaluation: this.valueDeficits(term, tc, Object.assign({}, at, {label: or.label}), alt, depth + 1)}));
      if (ok) {
        const taken = each.filter(e => this.passes(term, e.alt)).map(e => e.evaluation);
        return {deficits: [], visits: taken.flatMap(e => e.visits), uses: taken.flatMap(e => e.uses)};
      }
      // (one the walk can find no fault with, though the validator did, explains nothing)
      const faulted = each.map(e => e.evaluation).filter(e => e.deficits.length);
      const key = keyOf(term);
      const has = (e: Evaluation): boolean => e.uses.some(u => u.terms.length > 0 && keyOf(u.node) === key);
      const meant = faulted.some(has) ? faulted.filter(has) : faulted;
      if (meant.length)
        return meant.reduce((least, e) => weigh(e.deficits) < weigh(least.deficits) ? e : least);
    }
    const evaluations = kindOf(term) === "literal" ? [] : shapes.map(s => this.evaluate(s.shape, s.label, term));
    const visits = evaluations.flatMap(e => e.visits);
    const uses = evaluations.flatMap(e => e.uses);
    if (ok)
      return {deficits: [], visits, uses}; // looked into for the counts alone
    let deficits = evaluations.flatMap(e => e.deficits);
    if (shapes.length && kindOf(term) === "literal")
      deficits = [Object.assign({kind: "value" as const, tc, term}, at)];
    else if (deficits.length === 0)
      deficits = shapes.length || opaque
        ? [Object.assign({kind: "opaque" as const, tc, term, why: "the validator rejects this value and the walk can't say why"}, at)]
        : [Object.assign({kind: "value" as const, tc, term}, at)];
    return {deficits, visits, uses};
  }

  private growing (shape: Shape): boolean {
    return this.opts.grow === true || (this.opts.grow instanceof Set && this.opts.grow.has(shape));
  }

  /** where `node` falls short of `shape`, the Shape object declared (or written inline) under `label` */
  evaluate (shape: Shape, label: string, node: Term): Evaluation {
    let byNode = this.memo.get(shape);
    if (!byNode) this.memo.set(shape, byNode = new Map());
    const key = keyOf(node);
    const done = byNode.get(key);
    if (done) return done;
    if (!this.ids.has(shape)) this.ids.set(shape, this.ids.size);
    const activeKey = this.ids.get(shape) + " " + key;
    if (this.active.has(activeKey)) return {deficits: [], visits: [], uses: []}; // a cycle: assume it comes out
    this.active.add(activeKey);

    const at: At = {shape, label, node};
    const deficits: Deficit[] = [];
    const visits: At[] = [at];
    const uses: Use[] = [];
    const growing = this.growing(shape);
    let neighborhood: {outgoing: any[], incoming: any[]};
    try {
      // a source that asks only for what a shape mentions is asked for everything when everything matters
      neighborhood = this.db.getNeighborhood(node, label, growing && !shape.closed ? Object.assign({}, shape, {closed: true}) : shape);
    } catch (e: any) {
      this.active.delete(activeKey);
      const failed = {deficits: [Object.assign({kind: "opaque" as const, why: `no data: ${String(e && e.message || e).split("\n")[0]}`}, at)], visits, uses};
      byNode.set(key, failed);
      return failed;
    }
    const tcs = constraintsOf(shape.expression);
    const extra = new Set<string>(shape.extra || []);
    const arcs = new Map<string, {predicate: string, inverse: boolean, terms: Term[]}>();
    const note = (predicate: string, inverse: boolean, term: Term): void => {
      const k = (inverse ? "^" : "") + predicate;
      if (!arcs.has(k)) arcs.set(k, {predicate, inverse, terms: []});
      arcs.get(k)!.terms.push(term);
    };
    for (const q of neighborhood.outgoing || []) note(q.predicate.value, false, q.object);
    for (const q of neighborhood.incoming || []) note(q.predicate.value, true, q.subject);

    // each arc to the constraint that takes it, or failing that to the one it is nearest to satisfying
    const taken = new Map<TripleConstraint, {count: number, deficits: Deficit[], terms: Term[]}>();
    for (const tc of tcs) taken.set(tc, {count: 0, deficits: [], terms: []});
    for (const {predicate, inverse, terms} of arcs.values()) {
      const candidates = tcs.filter(tc => tc.predicate === predicate && !!tc.inverse === inverse);
      if (candidates.length === 0) {
        if (!inverse && !extra.has(predicate) && (shape.closed || growing))
          deficits.push(Object.assign({kind: "unmentioned" as const, predicate, terms, closed: !!shape.closed}, at));
        continue;
      }
      for (const term of terms) {
        const taker = candidates.find(tc => this.passes(term, tc.valueExpr));
        if (taker) {
          const slot = taken.get(taker)!;
          slot.count++;
          slot.terms.push(term);
          const within = this.valueDeficits(term, taker, at);
          visits.push(...within.visits);
          uses.push(...within.uses);
          continue;
        }
        if (!inverse && extra.has(predicate)) continue; // EXTRA: it needn't match
        let best: {tc: TripleConstraint, evaluation: Evaluation} | null = null;
        for (const tc of candidates) {
          const evaluation = this.valueDeficits(term, tc, at);
          if (best === null || weigh(evaluation.deficits) < weigh(best.evaluation.deficits))
            best = {tc, evaluation};
        }
        const slot = taken.get(best!.tc)!;
        slot.count++;
        slot.terms.push(term);
        slot.deficits.push(...best!.evaluation.deficits);
        visits.push(...best!.evaluation.visits);
        uses.push(...best!.evaluation.uses);
      }
    }
    const top: TripleExpr = shape.expression;
    const alone: TripleConstraint[] = !top ? [] : top.type === "TripleConstraint" ? [top]
      : top.type === "EachOf" && top.min === undefined && top.max === undefined ? top.expressions.filter((te: TripleExpr) => te && te.type === "TripleConstraint")
      : [];
    for (const tc of tcs)
      uses.push(Object.assign({
        tc, terms: taken.get(tc)!.terms,
        plain: alone.includes(tc) && tcs.filter(other => other.predicate === tc.predicate && !!other.inverse === !!tc.inverse).length === 1,
      }, at));

    const walk = (te: TripleExpr): {deficits: Deficit[], present: boolean} => {
      if (!te || typeof te !== "object") return {deficits: [], present: false};
      const min = te.min === undefined ? 1 : te.min, max = te.max === undefined ? 1 : te.max;
      if (te.type === "TripleConstraint") {
        const slot = taken.get(te)!;
        const found: Deficit[] = slot.deficits.slice();
        if (slot.count < min) found.push(Object.assign({kind: "min" as const, tc: te, have: slot.count}, at));
        if (max !== -1 && slot.count > max) found.push(Object.assign({kind: "max" as const, tc: te, have: slot.count}, at));
        return {deficits: found, present: slot.count > 0};
      }
      const parts: {deficits: Deficit[], present: boolean}[] = (te.expressions || []).map(walk);
      const present = parts.some(p => p.present);
      if (te.type === "EachOf")
        return {deficits: !present && min === 0 ? [] : parts.flatMap(p => p.deficits), present};
      // OneOf
      const here = parts.filter(p => p.present);
      if (here.length === 0)
        return {deficits: min === 0 || parts.some(p => p.deficits.length === 0) ? [] : [Object.assign({kind: "absent" as const, group: te}, at)],
                present};
      if (here.some(p => p.deficits.length === 0)) {
        if (here.length > 1 && max === 1)
          return {deficits: [Object.assign({kind: "several" as const, group: te}, at)], present};
        // a group that may match again takes every alternative that is there: each has to be right
        return {deficits: here.flatMap(p => p.deficits), present};
      }
      return {deficits: here.reduce((least, p) => weigh(p.deficits) < weigh(least.deficits) ? p : least).deficits, present};
    };
    deficits.push(...walk(shape.expression).deficits);

    this.active.delete(activeKey);
    const evaluation = {deficits, visits, uses};
    byNode.set(key, evaluation);
    return evaluation;
  }

  /** the Shape objects a declared label (or START) sends a node to */
  shapesFor (schema: any, label: string | undefined): {shapes: {shape: Shape, label: string}[], opaque: boolean} {
    const expr = label === undefined ? schema.start : label;
    if (expr === undefined) return {shapes: [], opaque: true};
    const found = this.shapesIn(expr, typeof expr === "string" ? expr : "START");
    return {shapes: found.shapes, opaque: found.opaque};
  }
}
