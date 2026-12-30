/** ShEx over RDF datasets: the current graph, and what a schema says about
 * graphs (doc/graphs-tterms.md).
 *
 * A validation looks at one graph at a time -- the *current graph* -- and
 * that graph is a set of triples a graph expression selected from the
 * dataset: the default graph, a named one, or a combination of others.
 * Everything here is about telling which triples that is without copying
 * the dataset: a triple is in a graph expression's graph iff the *names* of
 * the graphs that hold it satisfy the expression, so one pass over a node's
 * quads answers for every graph a shape mentions.
 */
import type {Quad, Term as RdfJsTerm} from '@rdfjs/types';
import * as ShExTerm from "@shexjs/term";
import {rdfJsTerm2Ld} from "@shexjs/term";

/** the pseudo-property a CONTAINS constraint matches: "read CONTAINS as a
 * property of the graph", whose values are the graph's triples as triple
 * terms.  It never appears in data; it shows up in results as the predicate
 * of the tested "triple". */
export const CONTAINS = "tag:shex.io,2026:CONTAINS";
export const RDF_REIFIES = "http://www.w3.org/1999/02/22-rdf-syntax-ns#reifies";

/** a ShExJ graphExpr: an IRI (or "_:label" for a blank-node-named graph in
 * a shape map), a fixed word, or a combination */
export type GraphExpr = string | { type: string, graphs?: GraphExpr[] };

/** A graph expression with nothing left to look up: CURRENT, TERM and
 * FRAGMENT have been replaced by what they stood for.  `key` is its
 * identity -- "two names are two graphs, also if they have the same
 * triples" -- and what memoization and recursion marks are keyed by. */
export interface GraphValue {
  kind: "default" | "named" | "allNamed" | "all" | "union" | "intersection" | "difference";
  key: string;
  /** kind "named": the graph's name, as a term */
  name?: RdfJsTerm;
  /** the combinations' operands */
  args?: GraphValue[];
}

/** why a graph expression has no value for this node */
export interface GraphNameViolation {
  type: "GraphNameViolation";
  graphSpec: "TERM" | "FRAGMENT";
  node: any;
}

export const DefaultGraph: GraphValue = { kind: "default", key: "DEFAULT" };
const AllNamed: GraphValue = { kind: "allNamed", key: "NAMED" };
const All: GraphValue = { kind: "all", key: "ALL" };

/** how a graph is named in a set of names: "" is the default graph */
export function nameKey (graph: { termType: string, value: string }): string {
  return graph.termType === "DefaultGraph" ? ""
    : graph.termType === "BlankNode" ? "_:" + graph.value
    : "<" + graph.value + ">";
}

function named (name: RdfJsTerm): GraphValue {
  return { kind: "named", key: nameKey(name), name };
}

export function isGraphError (v: GraphValue | GraphNameViolation): v is GraphNameViolation {
  return (v as GraphNameViolation).type === "GraphNameViolation";
}

/**
 * graph(e, G, n): the graph a graph expression gives, for the current
 * graph G and the focus node n.
 *
 * A node that names no graph -- a literal or a triple term under TERM,
 * anything but an IRI under FRAGMENT -- is an error, which the caller
 * reads as "does not match", never as a failure of the validation.
 */
export function evalGraphExpr (expr: GraphExpr, current: GraphValue, focus: RdfJsTerm): GraphValue | GraphNameViolation {
  if (typeof expr === "string")
    return named(expr.startsWith("_:")
                 ? { termType: "BlankNode", value: expr.substring(2) } as RdfJsTerm
                 : ShExTerm.rdfJsNamedNode(expr));
  switch (expr.type) {
  case "GraphDefault": return DefaultGraph;
  case "GraphCurrent": return current;
  case "GraphNamed": return AllNamed;
  case "GraphAll": return All;
  case "GraphTerm":
    return focus.termType === "NamedNode" || focus.termType === "BlankNode"
      ? named(focus)
      : { type: "GraphNameViolation", graphSpec: "TERM", node: rdfJsTerm2Ld(focus) };
  case "GraphFragment": // the node is a thing *in* a document; the document is the graph
    return focus.termType === "NamedNode"
      ? named(ShExTerm.rdfJsNamedNode(focus.value.replace(/#.*$/, "")))
      : { type: "GraphNameViolation", graphSpec: "FRAGMENT", node: rdfJsTerm2Ld(focus) };
  case "GraphUnion":
  case "GraphIntersection":
  case "GraphDifference": {
    const args: GraphValue[] = [];
    for (const nested of expr.graphs || []) {
      const arg = evalGraphExpr(nested, current, focus);
      if (isGraphError(arg))
        return arg;
      args.push(arg);
    }
    if (expr.type === "GraphDifference")
      return { kind: "difference", key: "(" + args.map(a => a.key).join(" MINUS ") + ")", args };
    // a set of operands: the same one twice adds nothing, and their order
    // is not part of which triples they select
    const distinct = args.filter((a, i) => args.findIndex(b => b.key === a.key) === i)
          .sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
    if (distinct.length === 1)
      return distinct[0];
    const [kind, word] = expr.type === "GraphUnion" ? ["union", " UNION "] : ["intersection", " INTERSECT "];
    return { kind: kind as GraphValue["kind"], key: "(" + distinct.map(a => a.key).join(word) + ")", args: distinct };
  }
  default:
    throw Error("unknown graph expression " + JSON.stringify(expr));
  }
}

/** whether a triple held by the graphs named `names` is in graph `g` */
export function inGraph (g: GraphValue, names: ReadonlySet<string>): boolean {
  switch (g.kind) {
  case "default": return names.has("");
  case "named": return names.has(g.key);
  case "all": return names.size > 0;
  case "allNamed":
    for (const n of names)
      if (n !== "")
        return true;
    return false;
  case "union": return g.args!.some(a => inGraph(a, names));
  case "intersection": return g.args!.every(a => inGraph(a, names));
  case "difference": return inGraph(g.args![0], names) && !inGraph(g.args![1], names);
  }
}

/** a graph value written back as a ShExJ graph expression, for results */
export function graphValueToExpr (g: GraphValue): GraphExpr {
  switch (g.kind) {
  case "default": return { type: "GraphDefault" };
  case "named": return g.name!.termType === "BlankNode" ? "_:" + g.name!.value : g.name!.value;
  case "all": return { type: "GraphAll" };
  case "allNamed": return { type: "GraphNamed" };
  case "union": return { type: "GraphUnion", graphs: g.args!.map(graphValueToExpr) };
  case "intersection": return { type: "GraphIntersection", graphs: g.args!.map(graphValueToExpr) };
  case "difference": return { type: "GraphDifference", graphs: g.args!.map(graphValueToExpr) };
  }
}

// ── arcs ────────────────────────────────────────────────────────────────

/** One triple, and every graph of the dataset that holds it. */
export interface TripleGroup {
  quads: Quad[];
  names: Set<string>;
}

export function tripleKey (q: { subject: RdfJsTerm, predicate: RdfJsTerm, object: RdfJsTerm }): string {
  return ShExTerm.rdfJsTerm2Turtle(q.subject) + " " + q.predicate.value + " " + ShExTerm.rdfJsTerm2Turtle(q.object);
}

export function groupTriples (quads: Quad[]): Map<string, TripleGroup> {
  const ret = new Map<string, TripleGroup>();
  for (const q of quads) {
    const key = tripleKey(q);
    let group = ret.get(key);
    if (group === undefined)
      ret.set(key, group = { quads: [], names: new Set() });
    group.quads.push(q);
    group.names.add(nameKey(q.graph));
  }
  return ret;
}

/**
 * What a shape needs to know about an arc beyond its three terms: which of
 * the shape's graphs it was read from (a triple that is in two graphs the
 * shape mentions is two arcs, and each must find a constraint of its own
 * graph), which named graphs of the dataset hold it (what IN counts), and
 * whether it is an ordinary arc at all.
 *
 * Kept beside the quads rather than in them: quads go on to semantic
 * actions, trackers and results, which should see quads.  An arc with no
 * tag is an ordinary arc of the current graph.
 */
export interface ArcTag {
  /** GraphValue.key of the graph this arc was read from */
  key: string;
  /** the named graphs holding the triple, anywhere in the dataset */
  graphNames: RdfJsTerm[];
  /** "content": a triple of the graph, as CONTAINS takes it;
   * "nonasserted": mentioned in the graph as a triple term but not in it */
  kind?: "content" | "nonasserted";
}

const arcTags = new WeakMap<Quad, ArcTag>();
export const arcTag = (arc: Quad): ArcTag | undefined => arcTags.get(arc);
export function tagArc (arc: Quad, tag: ArcTag): Quad {
  arcTags.set(arc, tag);
  return arc;
}

/** the triple an arc is, as an RDF 1.2 triple term */
export function tripleTermOf (arc: Quad): RdfJsTerm {
  return ShExTerm.rdfJsQuad(arc.subject, arc.predicate, arc.object) as unknown as RdfJsTerm;
}

/** the graph an arc of `group` read from `g` reports itself in, and so the
 * quad to hand on: the dataset's own quad where g is one of its graphs,
 * otherwise a copy -- a combination has no name, and one quad object can't
 * stand for the same triple read from two graphs. */
export function arcIn (group: TripleGroup, g: GraphValue): Quad {
  const names = group.quads.map(q => q.graph).filter(n => n.termType !== "DefaultGraph");
  if (g.kind === "default" || g.kind === "named") {
    const own = group.quads.find(q => nameKey(q.graph) === (g.kind === "default" ? "" : g.key))!;
    return tagArc(own, { key: g.key, graphNames: names });
  }
  const from = group.quads[0];
  return tagArc(ShExTerm.rdfJsQuad(from.subject, from.predicate, from.object, from.graph),
                { key: g.key, graphNames: names });
}

// ── the dataset as a whole ──────────────────────────────────────────────

/**
 * What only a pass over the whole dataset can answer: a graph's triples
 * (CONTAINS), the triple terms a graph mentions (NONASSERTED), and the
 * names of the graphs there are (a shape map's `GRAPH [ . ]`).
 *
 * Built on first use from NeighborhoodDb.getQuads() and kept for the
 * validator's lifetime, as its memo of results is.  A db that can't list
 * its quads -- an endpoint, a source that fetches a page at a time --
 * can't answer these; that is the performance question the draft raises
 * (its open question 6), met here by not pretending.
 */
export class DatasetIndex {
  readonly triples: Map<string, TripleGroup>;
  /** triple terms standing as the object of some quad, with the graphs
   * those quads are in */
  readonly mentions: Map<string, { term: Quad, names: Set<string> }> = new Map();
  readonly graphNames: RdfJsTerm[] = [];
  private contentsOf = new Map<string, TripleGroup[]>();

  constructor (quads: Quad[]) {
    this.triples = groupTriples(quads);
    const seen = new Set<string>();
    for (const q of quads) {
      const name = nameKey(q.graph);
      if (name !== "" && !seen.has(name)) {
        seen.add(name);
        this.graphNames.push(q.graph);
      }
      if (q.object.termType === "Quad") {
        const key = tripleKey(q.object as unknown as Quad);
        let mention = this.mentions.get(key);
        if (mention === undefined)
          this.mentions.set(key, mention = { term: q.object as unknown as Quad, names: new Set() });
        mention.names.add(name);
      }
    }
  }

  /** the triples of a graph */
  contents (g: GraphValue): TripleGroup[] {
    let ret = this.contentsOf.get(g.key);
    if (ret === undefined) {
      ret = [];
      for (const group of this.triples.values())
        if (inGraph(g, group.names))
          ret.push(group);
      this.contentsOf.set(g.key, ret);
    }
    return ret;
  }

  /** the triples graph g mentions as triple terms without holding them,
   * that have `focus` as their subject (or, inverse, their object) */
  nonAsserted (focus: RdfJsTerm, inverse: boolean, g: GraphValue): Quad[] {
    const focusKey = ShExTerm.rdfJsTerm2Turtle(focus);
    const ret: Quad[] = [];
    for (const [key, mention] of this.mentions) {
      const end = inverse ? mention.term.object : mention.term.subject;
      if (ShExTerm.rdfJsTerm2Turtle(end) !== focusKey || !inGraph(g, mention.names))
        continue;
      const asserted = this.triples.get(key);
      if (asserted !== undefined && inGraph(g, asserted.names))
        continue;
      const t = mention.term;
      ret.push(tagArc(ShExTerm.rdfJsQuad(t.subject, t.predicate, t.object), {
        key: g.key, kind: "nonasserted",
        graphNames: asserted === undefined ? []
          : asserted.quads.map(q => q.graph).filter(n => n.termType !== "DefaultGraph"),
      }));
    }
    return ret;
  }
}

// ── companions: reifier blocks and IN ───────────────────────────────────

/**
 * The rule {| … |} and IN share.  A matched triple has a set of companions
 * -- its reifiers in the current graph, or the named graphs that hold it --
 * and the constraint has a list of slots, each a shape expression with a
 * cardinality (exactly one, unless it says otherwise).  *Every* companion
 * goes to one slot it satisfies, and every slot's count is within its
 * cardinality.
 *
 * @param fits fits[c][s]: companion c satisfies slot s
 * @returns for each companion the slot it went to, or null if there is no
 *   such assignment
 */
export function assignCompanions (fits: boolean[][], slots: { min?: number, max?: number }[]): number[] | null {
  const min = slots.map(s => s.min === undefined ? 1 : s.min);
  const max = slots.map(s => s.max === undefined ? 1 : s.max === -1 ? Infinity : s.max);
  const counts = slots.map(() => 0);
  const assignment: number[] = [];
  const place = (c: number): boolean => {
    if (c === fits.length)
      return counts.every((n, s) => n >= min[s]);
    // what is left must still be able to fill every slot's minimum
    const short = counts.reduce((n, have, s) => n + Math.max(0, min[s] - have), 0);
    if (short > fits.length - c)
      return false;
    for (let s = 0; s < slots.length; ++s)
      if (fits[c][s] && counts[s] < max[s]) {
        ++counts[s];
        assignment[c] = s;
        if (place(c + 1))
          return true;
        --counts[s];
      }
    return false;
  };
  return place(0) ? assignment : null;
}
