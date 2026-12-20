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
import {Schema, ShapeExpr, TripleExpr, Options, Index, indexSchema, bodyOf, shower} from "./types";

/** one arc of a path between shapes' nodes */
export interface Step {
  predicate: string;
  /** true when the arc points at the node the step starts from */
  inverse: boolean;
}

/** One way a declaration reaches another.  `path` is the arcs from a node of
 * `from` to a node of `to`: one for `:p @<to>`, several where the reference
 * is inside nested shapes (`:p { :q @<to> }`), none where `from`'s own node
 * must be a `to` as well (`@<to> AND {...}`, EXTENDS). */
export interface Reference {
  from: string;
  to: string;
  path: Step[];
  /** how the reference is written, where there is no arc to say it */
  kind: "arc" | "is" | "extends" | "restricts" | "include";
}

/** every reference from one declaration to another, in document order */
export function references (schema: Schema, index: Index = indexSchema(schema)): Reference[] {
  const found: Reference[] = [];
  for (const decl of schema.shapes || []) {
    const from: string = decl.id;
    const seenTe = new Set<string>();
    const shapeExpr = (expr: ShapeExpr, path: Step[], kind: Reference["kind"]): void => {
      if (expr === undefined || expr === null)
        return;
      if (typeof expr === "string") {
        found.push({from, to: expr, path, kind: path.length ? "arc" : kind});
        return;
      }
      switch (expr.type) {
      case "ShapeDecl":
        (expr.restricts || []).forEach((e: ShapeExpr) => shapeExpr(e, path, "restricts"));
        return shapeExpr(expr.shapeExpr, path, kind);
      case "ShapeAnd":
      case "ShapeOr":
        return expr.shapeExprs.forEach((e: ShapeExpr) => shapeExpr(e, path, kind));
      case "ShapeNot":
        return shapeExpr(expr.shapeExpr, path, kind);
      case "Shape":
        (expr.extends || []).forEach((e: ShapeExpr) => shapeExpr(e, path, "extends"));
        return tripleExpr(expr.expression, path);
      }
    };
    const tripleExpr = (te: TripleExpr, path: Step[]): void => {
      if (te === undefined || te === null)
        return;
      if (typeof te === "string") {
        // &<label>: the expression is written in whichever shape labelled
        // it, so that shape has to come along -- and what the expression
        // references is referenced from here too
        const owner = index.owner.get(te);
        if (owner !== undefined && owner !== from)
          found.push({from, to: owner, path: [], kind: "include"});
        if (!seenTe.has(te) && index.tripleExprs.has(te)) {
          seenTe.add(te);
          tripleExpr(index.tripleExprs.get(te), path);
        }
        return;
      }
      if (te.type === "TripleConstraint")
        return shapeExpr(te.valueExpr, path.concat({predicate: te.predicate, inverse: !!te.inverse}), "arc");
      (te.expressions || []).forEach((e: TripleExpr) => tripleExpr(e, path));
    };
    if (decl.type === "ShapeDecl")
      (decl.restricts || []).forEach((e: ShapeExpr) => shapeExpr(e, [], "restricts"));
    shapeExpr(bodyOf(decl), [], "is");
  }
  return found;
}

/** the labels given and every declaration they depend on, in the schema's order */
export function dependencies (schema: Schema, labels: string[]): string[] {
  const index = indexSchema(schema);
  const out = new Map<string, string[]>();
  for (const ref of references(schema, index)) {
    if (!out.has(ref.from))
      out.set(ref.from, []);
    out.get(ref.from)!.push(ref.to);
  }
  const keep = new Set<string>();
  const todo = labels.slice();
  while (todo.length) {
    const label = todo.pop()!;
    if (keep.has(label))
      continue;
    keep.add(label);
    todo.push(...(out.get(label) || []));
  }
  return (schema.shapes || []).map((d: any) => d.id).filter((id: string) => keep.has(id))
    // what is referenced and defined nowhere here (an IMPORT not loaded)
    .concat(Array.from(keep).filter(id => !index.shapes.has(id)));
}

export interface Leaned {
  /** the schema with only the shapes kept */
  schema: Schema;
  /** what was kept, in the schema's order */
  kept: string[];
  /** ...of which these were not asked for: dependencies */
  added: string[];
  /** labels referenced by what was kept and defined nowhere in the schema */
  undefined: string[];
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
export function lean (schema: Schema, labels: string[]): Leaned {
  const index = indexSchema(schema);
  const all = dependencies(schema, labels);
  const kept = all.filter(id => index.shapes.has(id));
  const missing = all.filter(id => !index.shapes.has(id));
  const keep = new Set(kept);
  const leaned: Schema = {type: "Schema"};
  if (schema["@context"] !== undefined)
    leaned["@context"] = schema["@context"];
  if (schema.imports && missing.length)
    leaned.imports = schema.imports.slice();
  if (schema.startActs)
    leaned.startActs = schema.startActs;
  if (schema.start !== undefined) {
    const startRefs: string[] = [];
    collectRefs(schema.start, startRefs);
    if (startRefs.length > 0 && startRefs.every(r => keep.has(r)))
      leaned.start = schema.start;
  }
  leaned.shapes = (schema.shapes || []).filter((d: any) => keep.has(d.id));
  for (const meta of ["_prefixes", "_base"])
    if (schema[meta] !== undefined)
      Object.defineProperty(leaned, meta, {value: schema[meta], enumerable: false, writable: true, configurable: true});
  const asked = new Set(labels);
  return {schema: leaned, kept, added: kept.filter(id => !asked.has(id)), undefined: missing};
}

function collectRefs (expr: ShapeExpr, into: string[]): void {
  if (typeof expr === "string")
    into.push(expr);
  else if (expr && typeof expr === "object") {
    if (expr.shapeExprs)
      expr.shapeExprs.forEach((e: ShapeExpr) => collectRefs(e, into));
    if (expr.shapeExpr)
      collectRefs(expr.shapeExpr, into);
  }
}

// -- connect ---------------------------------------------------------------------

/** one hop of a connection: the arcs walked, and the shape arrived at */
export interface Hop {
  path: Step[];
  kind: Reference["kind"];
  shape: string;
}

export interface Connection {
  from: string;
  to: string;
  hops: Hop[];
  /** the arcs walked, all told */
  length: number;
  /** `@<S51>/:foo@<S52>/^:bar@<S53>` */
  text: string;
}

export interface Connected {
  /** a tree of shortest paths joining the shapes that can be joined */
  connections: Connection[];
  /** shapes those paths pass through that were not among the ones given */
  additional: string[];
  /** the given shapes, grouped by which can reach which: one group when
   * they all connect */
  groups: string[][];
}

interface Edge { to: string; path: Step[]; kind: Reference["kind"]; cost: number; }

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
export function connect (schema: Schema, labels: string[], opts: Options = {}): Connected {
  const show = shower(schema, opts);
  const index = indexSchema(schema);
  const adjacent = new Map<string, Edge[]>();
  const add = (from: string, edge: Edge): void => {
    if (!adjacent.has(from))
      adjacent.set(from, []);
    adjacent.get(from)!.push(edge);
  };
  for (const ref of references(schema, index)) {
    if (!index.shapes.has(ref.to) || ref.from === ref.to)
      continue;
    const cost = ref.path.length * ARC + 1;
    add(ref.from, {to: ref.to, path: ref.path, kind: ref.kind, cost});
    add(ref.to, {to: ref.from, kind: ref.kind, cost,
                 path: ref.path.slice().reverse().map(s => ({predicate: s.predicate, inverse: !s.inverse}))});
  }

  const picked = labels.filter((l, i) => index.shapes.has(l) && labels.indexOf(l) === i);
  // shortest paths from each picked shape
  const from = new Map<string, {dist: Map<string, number>, prev: Map<string, {node: string, edge: Edge}>}>();
  for (const source of picked) {
    const dist = new Map<string, number>([[source, 0]]);
    const prev = new Map<string, {node: string, edge: Edge}>();
    const done = new Set<string>();
    for (;;) {
      let next: string | null = null;
      for (const [node, d] of dist)
        if (!done.has(node) && (next === null || d < dist.get(next)!))
          next = node;
      if (next === null)
        break;
      done.add(next);
      for (const edge of adjacent.get(next) || []) {
        const d = dist.get(next)! + edge.cost;
        if (!dist.has(edge.to) || d < dist.get(edge.to)!) {
          dist.set(edge.to, d);
          prev.set(edge.to, {node: next, edge});
        }
      }
    }
    from.set(source, {dist, prev});
  }

  // which picked shapes can reach which
  const groups: string[][] = [];
  for (const label of picked) {
    const group = groups.find(g => from.get(g[0])!.dist.has(label));
    if (group)
      group.push(label);
    else
      groups.push([label]);
  }

  // Prim's, over each group
  const connections: Connection[] = [];
  for (const group of groups) {
    const inTree = [group[0]];
    while (inTree.length < group.length) {
      let best: {a: string, b: string, d: number} | null = null;
      for (const a of inTree)
        for (const b of group)
          if (!inTree.includes(b)) {
            const d = from.get(a)!.dist.get(b)!;
            if (best === null || d < best.d)
              best = {a, b, d};
          }
      const {a, b} = best!;
      inTree.push(b);
      const hops: Hop[] = [];
      for (let at = b; at !== a;) {
        const {node, edge} = from.get(a)!.prev.get(at)!;
        hops.unshift({path: edge.path, kind: edge.kind, shape: at});
        at = node;
      }
      connections.push({
        from: a, to: b, hops,
        length: hops.reduce((n, h) => n + h.path.length, 0),
        text: "@" + show(a) + hops.map(h => "/" + h.path.map(
          s => (s.inverse ? "^" : "") + show(s.predicate)).join("/") + "@" + show(h.shape)).join(""),
      });
    }
  }

  const additional: string[] = [];
  for (const c of connections)
    for (const h of c.hops)
      if (!picked.includes(h.shape) && !additional.includes(h.shape))
        additional.push(h.shape);
  return {connections, additional, groups};
}
