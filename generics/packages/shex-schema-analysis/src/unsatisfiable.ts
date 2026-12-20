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
import {Schema, ShapeExpr, TripleExpr, Options, bodyOf} from "./types";
import {Analyzer, Conflict, ConflictKind, Site} from "./satisfy";
import {Where, PathStep as Step, locate} from "./where";

/**
 * What an unsatisfiable expression does to the declaration it is in.
 *
 * | effect | |
 * | --- | --- |
 * | `declaration` | nothing can conform to the declaration |
 * | `alternative` | one alternative of an OR, or of a `|` group, can never be taken; the others still can |
 * | `constraint` | a triple constraint that needn't be matched never will be |
 * | `vacuous` | it is under a NOT, which therefore excludes nothing |
 * | `part` | it is in something else that survives it |
 */
export type Effect = "declaration" | "alternative" | "constraint" | "vacuous" | "part";

export interface Cause {
  kind: ConflictKind;
  reason: string;
  culprits: Where[];
  cause?: Cause;
}

export interface Unsatisfiable {
  /** the declaration it is in */
  shape: string;
  /** the smallest expression that can't be satisfied: the whole of the
   * declaration's (`path` is `["shapeExpr"]`), or something inside it */
  at: Where;
  effect: Effect;
  /** which rule found it: see ConflictKind */
  kind: ConflictKind;
  reason: string;
  /** what is at odds, in the schema as written -- wherever it is written:
   * behind a reference, that is in another declaration */
  culprits: Where[];
  /** what the conflict follows from, when it is not the bottom of it */
  cause?: Cause;
  /** it can be satisfied on its own, and not where it is: an alternative
   * that everything around it rules out */
  inContext?: boolean;
  /** the predicate of the nearest triple constraint around it, when it is
   * inside one */
  predicate?: string;
  inverse?: boolean;
  /** the expression itself */
  expr?: ShapeExpr;
}

/** a shape expression written in a declaration */
interface Node {
  /** the expression: an object, or (the declaration's root) its label */
  expr: ShapeExpr;
  path: Step[];
  parent: Node | null;
  /** what it is to its parent */
  role: "root" | "and" | "or" | "not" | "value" | "extends";
  /** the triple constraint whose value it is, or is in */
  tc?: any;
  /** for a triple constraint's value: must the constraint be matched
   * (`needed`), may it go unmatched (`optional`), or is it one alternative
   * of a `|` */
  how?: "needed" | "optional" | "alternative";
  conflict?: Conflict | null;
}

const startsWith = (path: Step[], prefix: Step[]): boolean =>
  prefix.length <= path.length && prefix.every((s, i) => path[i] === s);

/**
 * What a dead expression does to what is around it: followed up from the
 * expression for as long as it decides the matter.  Nothing satisfies it;
 * so nothing satisfies an AND it is in, or a shape that needs it as a
 * value.  An OR, a `|` or a `?` gets by without it, and there it stops.
 * Under a NOT it turns over -- *everything* satisfies `NOT` of it -- and
 * that carries up through ORs, is turned back by another NOT, and anywhere
 * else just means the NOT says nothing.
 */
function effectOf (node: Node): Effect {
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
    } else {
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
export function unsatisfiable (schema: Schema, opts: Options & {analyzer?: Analyzer} = {}): Unsatisfiable[] {
  const analyzer = opts.analyzer || new Analyzer(schema, opts);
  if (!opts.analyzer)
    analyzer.settle();
  const found: Unsatisfiable[] = [];

  const where = (o: object): Where | null => {
    const at = analyzer.whereIs.get(o);
    return at ? located({shape: at.shape, path: at.path}) : null;
  };
  const located = (at: Where): Where => {
    const location = locate(schema, at);
    return location ? {...at, location} : at;
  };
  const wheres = (objects: object[]): Where[] => {
    const out: Where[] = [];
    for (const o of objects) {
      const at = where(o);
      if (at && !out.some(w => w.shape === at.shape && w.path.join("/") === at.path.join("/")))
        out.push(at);
    }
    return out;
  };
  const causeOf = (c: Conflict | undefined): Cause | undefined => c === undefined ? undefined
        : Object.assign({kind: c.kind, reason: c.reason, culprits: wheres(c.culprits)},
                        c.cause ? {cause: causeOf(c.cause)} : {});
  /** what a conflict comes down to: the culprits at the bottom of its causes */
  const bottom = (c: Conflict): object[] => {
    let culprits = c.culprits;
    for (let cause = c.cause; cause !== undefined; cause = cause.cause)
      if (cause.culprits.length)
        culprits = cause.culprits;
    return culprits;
  };

  for (const decl of schema.shapes || []) {
    const root: Step[] = decl.type === "ShapeDecl" ? ["shapeExpr"] : [];
    // -- the declaration's shape expressions, as written
    const nodes: Node[] = [];
    const se = (expr: ShapeExpr, path: Step[], parent: Node | null, role: Node["role"], tc?: any, how?: Node["how"]): void => {
      if (expr === undefined || expr === null)
        return;
      const node: Node = {expr, path, parent, role, tc, how};
      nodes.push(node);
      if (typeof expr === "string")
        return;                                     // a reference: what it names is reported where that is declared
      switch (expr.type) {
      case "ShapeAnd":
      case "ShapeOr":
        expr.shapeExprs.forEach((x: ShapeExpr, i: number) =>
          se(x, [...path, "shapeExprs", i], node, expr.type === "ShapeAnd" ? "and" : "or", tc));
        break;
      case "ShapeNot":
        se(expr.shapeExpr, [...path, "shapeExpr"], node, "not", tc);
        break;
      case "Shape": {
        (expr.extends || []).forEach((x: ShapeExpr, i: number) => se(x, [...path, "extends", i], node, "extends", tc));
        const te = (t: TripleExpr, tpath: Step[], how: NonNullable<Node["how"]>): void => {
          if (!t || typeof t !== "object")
            return;
          if (t.min === 0)
            how = "optional";
          if (t.type === "TripleConstraint")
            se(t.valueExpr, [...tpath, "valueExpr"], node, "value", t, how);
          else
            (t.expressions || []).forEach((x: TripleExpr, i: number) =>
              te(x, [...tpath, "expressions", i], t.type === "OneOf" && t.expressions.length > 1 ? "alternative" : how));
        };
        te(expr.expression, [...path, "expression"], "needed");
        break;
      }
      }
    };
    const body = bodyOf(decl);
    se(body, root, null, "root");
    for (const node of nodes)
      // the root is asked by label -- ABSTRACT is the declaration's -- and
      // a reference is said to be one
      node.conflict = node.parent === null && typeof body !== "string" ? analyzer.conflict(decl.id)
        : analyzer.valueConflict(node.expr);
    const dead = nodes.filter(n => n.conflict);
    /** is `culprit` something `node` accounts for: written in it, or what
     * the declaration it refers to comes down to */
    const accounts = (node: Node, culprit: object): boolean => {
      if (bottom(node.conflict!).includes(culprit))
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
        for (let c: Conflict | undefined = node.conflict!.cause; c !== undefined; c = c.cause)
          if (c.culprits.some(o => (analyzer.whereIs.get(o) || {shape: ""}).shape === decl.id))
            return false;
      // an OR all of whose alternatives are dead is its own finding: each
      // alternative is reported as one, and none of them is why the rest fail
      if (typeof node.expr === "object" && node.expr.type === "ShapeOr" && node.expr.shapeExprs.length > 1)
        return true;
      const culprits = bottom(node.conflict!);
      const inside = dead.filter(d => d !== node && d.path.length > node.path.length && startsWith(d.path, node.path));
      return !(culprits.length && culprits.every(c => inside.some(d => accounts(d, c))));
    });
    for (const node of reported) {
      const effect = effectOf(node);
      const conflict = node.conflict!;
      const at = located({shape: decl.id, path: node.path});
      found.push(Object.assign(
        {shape: decl.id, at, effect, kind: conflict.kind, reason: conflict.reason,
         // a reference is itself what is wrong here; what is wrong there is the cause
         culprits: conflict.culprits.length === 0 && typeof node.expr === "string" ? [at] : wheres(conflict.culprits)},
        conflict.cause ? {cause: causeOf(conflict.cause)} : {},
        node.tc ? {predicate: node.tc.predicate, inverse: !!node.tc.inverse} : {},
        {expr: node.expr}));
    }

    // -- alternatives that can be satisfied, and not here: each way through
    // the declaration (and through each value expression in it) takes some
    // alternatives; one that only ever turns up in ways that fail is dead
    for (const node of nodes) {
      if (node.conflict || !(node.role === "root" || node.role === "value"))
        continue;
      const tally = new Map<Site, {alive: boolean, conflicts: Conflict[]}>();
      for (const conjunct of analyzer.dnf(node.parent === null ? decl.id : node.expr))
        for (const way of analyzer.conjunctWays(conjunct))
          for (const site of new Set(way.choices)) {
            if (!tally.has(site))
              tally.set(site, {alive: false, conflicts: []});
            const t = tally.get(site)!;
            if (way.conflict === null)
              t.alive = true;
            else if (!t.conflicts.some(c => c.reason === way.conflict!.reason))
              t.conflicts.push(way.conflict);
          }
      for (const [site, t] of tally) {
        const parent = analyzer.whereIs.get(site.parent);
        if (t.alive || t.conflicts.length === 0 || !parent || parent.shape !== decl.id)
          continue;
        const group: boolean = site.parent.type === "OneOf";
        const path: Step[] = [...parent.path, group ? "expressions" : "shapeExprs", site.index];
        const alternative = group ? site.parent.expressions[site.index] : site.parent.shapeExprs[site.index];
        // said already, if it can't be satisfied anywhere
        if (found.some(f => f.shape === decl.id && startsWith(f.at.path, path) && !f.inContext)
            || found.some(f => f.shape === decl.id && f.inContext && f.at.path.join("/") === path.join("/")))
          continue;
        const reasons = t.conflicts.map(c => c.reason);
        found.push(Object.assign(
          {shape: decl.id, at: located({shape: decl.id, path}), effect: "alternative" as Effect, inContext: true,
           kind: (t.conflicts.every(c => c.kind === t.conflicts[0].kind) ? t.conflicts[0].kind : "no-alternative") as ConflictKind,
           reason: "it can never be taken: " + (reasons.length === 1 ? reasons[0] : reasons.map((r, i) => `(${i + 1}) ${r}`).join("; ")),
           culprits: wheres(([] as object[]).concat(...t.conflicts.map(c => c.culprits)))},
          node.tc ? {predicate: node.tc.predicate, inverse: !!node.tc.inverse} : {},
          alternative === undefined ? {} : {expr: alternative}));
      }
    }
  }
  // in the order they are written
  const order = new Map<string, number>((schema.shapes || []).map((d: any, i: number) => [d.id, i]));
  const key = (f: Unsatisfiable): string => f.at.path.map(s => typeof s === "number" ? String(s).padStart(6, "0") : s).join("/");
  return found.sort((l, r) => (order.get(l.shape)! - order.get(r.shape)!) || (key(l) < key(r) ? -1 : key(l) > key(r) ? 1 : 0));
}
