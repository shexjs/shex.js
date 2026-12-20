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
import {Schema, ShapeExpr, TripleExpr, Shape, TripleConstraint, LdTerm, Options, XSD, shower} from "./types";
import {Analyzer, Conjunct, arcKey, andOf, orOf} from "./satisfy";
import {candidates, kindOf, termKey, termMatches, showTerm, showNC} from "./values";

export interface Triple { subject: string; predicate: string; object: LdTerm; }

/** what to make a node for: one label, or several the same node must satisfy */
export type Target = string | string[];

export interface Synthesized {
  triples: Triple[];
  /** which node was made for which shape */
  shapeMap: {node: LdTerm, shape: string}[];
  /** what could not be made, and why */
  problems: string[];
  /** the triples, as Turtle, written with the schema's prefixes */
  turtle: string;
  /** the shape map, as the compact syntax writes one */
  queryMap: string;
}

export interface SynthesizeOptions extends Options {
  /** where minted nodes live.  Defaults to `http://a.example/`. */
  base?: string;
  /** an analysis of this schema already made, to save making it again */
  analyzer?: Analyzer;
}

interface Emitted { term: LdTerm; shapes: Set<Shape>; }

export class Synthesizer {
  analyzer: Analyzer;
  schema: Schema;
  base: string;
  show: (iri: string) => string;
  triples: Triple[] = [];
  problems: string[] = [];
  private tripleKeys = new Set<string>();
  private made = new Map<string, Emitted>();       // expression key (+ "#n") -> the node made for it
  private byTerm = new Map<string, Set<Shape>>();  // term -> the shapes its arcs were written for
  private minted = new Map<string, number>();     // name -> how many nodes have it
  private blanks = 0;
  /** Arcs to plain values, left until every node has the arcs that join it
   * to other nodes.  `<S53> { :bar . }` is satisfied by the `:bar` some
   * other shape's `^:bar @<S53>` gave it, and can only know that once that
   * arc is written; writing a value of its own first would leave it with
   * one arc too many. */
  private deferred: (() => void)[] = [];
  private flushing = false;

  /** write what was left for last */
  flush (): void {
    this.flushing = true;
    while (this.deferred.length)
      this.deferred.shift()!();
    this.flushing = false;
  }

  constructor (schema: Schema, opts: SynthesizeOptions = {}) {
    this.schema = schema;
    if (opts.analyzer) {
      this.analyzer = opts.analyzer;
    } else {
      this.analyzer = new Analyzer(schema, opts);
      this.analyzer.settle();
    }
    this.base = opts.base || "http://a.example/";
    this.show = shower(schema, opts);
  }

  private problem (text: string): void {
    if (!this.problems.includes(text))
      this.problems.push(text);
  }

  private add (subject: LdTerm, predicate: string, object: LdTerm): number {
    const key = termKey(subject) + " " + predicate + " " + termKey(object);
    if (!this.tripleKeys.has(key)) {
      this.tripleKeys.add(key);
      this.triples.push({subject: subject as string, predicate, object});
    }
    return this.triples.findIndex(t => termKey(t.subject) + " " + t.predicate + " " + termKey(t.object) === key);
  }

  /** a name for a node of this expression: the shape's own local name, where it has one */
  private hintFor (expr: ShapeExpr | undefined): string {
    const label = typeof expr === "string" ? expr
          : expr && expr.type === "ShapeAnd" ? (expr.shapeExprs.find((e: ShapeExpr) => typeof e === "string") || "") : "";
    const local = /([A-Za-z0-9_]+)[^A-Za-z0-9_]*$/.exec(label);
    return local ? local[1].replace(/Shape$/, "").replace(/^(.)/, c => c.toLowerCase()) || "node" : "node";
  }

  /** the conjunct to build: the first the analysis has nothing against */
  private choose (expr: ShapeExpr | undefined): Conjunct {
    const ways = this.analyzer.dnf(expr);
    return ways.find(c => !c.opaque && this.analyzer.conjunctConflict(c) === null)
      || ways.find(c => this.analyzer.conjunctConflict(c) === null)
      || ways[0];
  }

  /** has this term been built (or is it plainly) something `expr` accepts */
  private plausible (term: LdTerm, expr: ShapeExpr | undefined): boolean {
    if (expr === undefined)
      return true;
    return this.analyzer.dnf(expr).some(c =>
      !c.opaque
      && c.ncs.every(nc => termMatches(term, nc))
      && !c.notNcs.some(nc => termMatches(term, nc))
      && (c.shapes.length === 0
          || (kindOf(term) !== "literal"
              && c.shapes.every(s => (this.byTerm.get(termKey(term)) || new Set()).has(s)))));
  }

  /**
   * A term that satisfies `expr`, with whatever arcs that takes.
   *
   * `nth` asks for another one: the second and later nodes of a shape, for
   * a constraint that wants two.  `avoid` is the terms it must differ from.
   */
  termFor (expr: ShapeExpr | undefined, opts: {nth?: number, avoid?: Set<string>, subject?: boolean, what?: string,
                                               /** called with a node just made, before its own arcs are
                                                * written: the arc that led to it goes in first, so the
                                                * node's shape can count it */
                                               link? (term: LdTerm): void} = {}): LdTerm | null {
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
      if (already && !(opts.avoid && opts.avoid.has(termKey(already.term))))
        return already.term;
    }
    const hint = this.hintFor(expr);
    const stem = this.base + hint + (/\d$/.test(hint) ? "_" : "");
    const wanted = {
      subject: !!opts.subject || (needsNode && conjunct.shapes.some(s => this.needsArcsOut(s))),
      node: needsNode,
      avoid: opts.avoid,
      mint: (n: number) => stem + ((this.minted.get(hint) || 0) + n + 1),
      bnode: (n: number) => "_:b" + (this.blanks + n),
    };
    let term: LdTerm | null = null;
    for (const candidate of candidates(conjunct.ncs, conjunct.notNcs, wanted)) {
      // a node that already stands for something else is not this one too
      if (needsNode && this.byTerm.has(termKey(candidate)))
        continue;
      term = candidate;
      break;
    }
    if (term === null) {
      this.problem(`no value found for ${opts.what || "a value"}`
                   + (conjunct.ncs.length ? ` (${conjunct.ncs.map(nc => showNC(nc, this.show)).join(" AND ")})` : ""));
      return null;
    }
    if (typeof term === "string" && term.startsWith(stem) && /^\d+$/.test(term.slice(stem.length)))
      this.minted.set(hint, Number(term.slice(stem.length)));
    if (typeof term === "string" && term.startsWith("_:b")) this.blanks++;
    if (needsNode) {
      // said before its arcs are written: a shape that refers back to
      // itself finds this node rather than starting another
      this.made.set(key, {term, shapes: new Set(conjunct.shapes)});
      const shapes = this.byTerm.get(termKey(term)) || new Set<Shape>();
      conjunct.shapes.forEach(s => shapes.add(s));
      this.byTerm.set(termKey(term), shapes);
      if (opts.link)
        opts.link(term);
      this.writeArcs(term, conjunct.shapes);
    }
    return term;
  }

  private needsArcsOut (shape: Shape): boolean {
    for (const [key, arc] of this.analyzer.profile(shape).arcs)
      if (!key.startsWith("^") && arc.min > 0)
        return true;
    return false;
  }

  /** the triple expressions whose arcs a shape's node needs: its own, and
   * those of what it extends */
  private expressionsOf (shape: Shape, seen: Set<Shape> = new Set()): TripleExpr[] {
    if (seen.has(shape))
      return [];                                    // each base once: a diamond has one top
    seen.add(shape);
    const out: TripleExpr[] = [];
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
  private writeArcs (node: LdTerm, shapes: Shape[]): void {
    const profiles = shapes.map(s => this.analyzer.profile(s));
    shapes.forEach((shape, i) => {
      // the arcs this shape has matched a constraint with: an arc written
      // for another shape counts, once
      const claimed = new Set<number>();
      /** what every arc with this predicate must be, for the other shapes */
      const others = (key: string): (ShapeExpr | undefined)[] => profiles.map((p, j) => {
        const a = p.arcs.get(key);
        return j !== i && a && !p.open && !(!key.startsWith("^") && p.extra.has(key.replace(/^\^/, "")))
          ? orOf(a.tcs.map(tc => tc.valueExpr)) : undefined;
      });
      const constraint = (tc: TripleConstraint, times: number): void => {
        const key = arcKey(tc);
        let need = (tc.min === undefined ? 1 : tc.min) * times;
        if (need === 0)
          return;
        const value = andOf([tc.valueExpr, ...others(key)]);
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
          const here = tc.inverse ? termKey(t.object) === termKey(node) : termKey(t.subject) === termKey(node);
          if (here && this.plausible(tc.inverse ? t.subject : t.object, tc.valueExpr)) {
            claimed.add(at);
            need--;
          }
        });
        const used = new Set(this.triples
          .filter(t => t.predicate === tc.predicate
                  && (tc.inverse ? termKey(t.object) === termKey(node) : termKey(t.subject) === termKey(node)))
          .map(t => termKey(tc.inverse ? t.subject : t.object)));
        const what = `${this.arcText(key)} of ${showTerm(node, this.show)}`;
        const arc = (other: LdTerm): number =>
              tc.inverse ? this.add(other, tc.predicate, node) : this.add(node, tc.predicate, other);
        for (let nth = 0; need > 0 && nth < need + used.size + 1; nth++) {
          let linked: LdTerm | null = null;
          const other = this.termFor(value, {nth, avoid: used, subject: !!tc.inverse, what,
                                             link: made => { linked = made; arc(made); }});
          if (other === null)
            return;
          if (used.has(termKey(other)) && linked === null)
            continue;
          used.add(termKey(other));
          claimed.add(arc(other));
          need--;
        }
        if (need > 0)
          this.problem(`${what} needs ${need} more distinct value${need === 1 ? "" : "s"} than could be made`);
      };
      const seen: string[] = [];
      const walk = (te: TripleExpr, times: number): void => {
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
          return te.expressions.forEach((e: TripleExpr) => walk(e, repeat));
        // OneOf: the first alternative nothing is known against
        const pick = te.expressions.find((e: TripleExpr) => this.viable(e)) || te.expressions[0];
        walk(pick, repeat);
      };
      this.expressionsOf(shape).forEach(te => walk(te, 1));
    });
  }

  /** can this triple expression be matched at all, as far as the analysis knows */
  private viable (te: TripleExpr): boolean {
    if (te === undefined || te === null || typeof te === "string")
      return true;
    if (te.type === "TripleConstraint")
      return (te.min === 0) || te.valueExpr === undefined || this.analyzer.whyNot(te.valueExpr) === null;
    if (te.min === 0)
      return true;
    return te.type === "EachOf" ? te.expressions.every((e: TripleExpr) => this.viable(e))
      : te.expressions.some((e: TripleExpr) => this.viable(e));
  }

  private arcText (key: string): string {
    return key.startsWith("^") ? "^" + this.show(key.slice(1)) : this.show(key);
  }
}

/** Turtle, with the schema's prefixes where they apply */
export function toTurtle (triples: Triple[], schema: Schema): string {
  const prefixes: {[p: string]: string} = (schema && schema._prefixes) || {};
  const used = new Set<string>();
  const iri = (i: string): string => {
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
  const term = (t: LdTerm): string => {
    if (typeof t === "string")
      return iri(t);
    const lex = JSON.stringify(t.value);
    if (t.language)
      return lex + "@" + t.language;
    if (t.type === XSD + "integer" && /^[+-]?\d+$/.test(t.value)) return t.value;
    if (t.type === XSD + "decimal" && /^[+-]?\d*\.\d+$/.test(t.value)) return t.value;
    if (t.type === XSD + "boolean" && /^(true|false)$/.test(t.value)) return t.value;
    return t.type && t.type !== XSD + "string" ? lex + "^^" + iri(t.type) : lex;
  };
  const bySubject = new Map<string, Triple[]>();
  for (const t of triples) {
    if (!bySubject.has(t.subject))
      bySubject.set(t.subject, []);
    bySubject.get(t.subject)!.push(t);
  }
  const body: string[] = [];
  for (const [subject, about] of bySubject) {
    const byPredicate = new Map<string, LdTerm[]>();
    for (const t of about) {
      if (!byPredicate.has(t.predicate))
        byPredicate.set(t.predicate, []);
      byPredicate.get(t.predicate)!.push(t.object);
    }
    body.push(iri(subject) + "\n" + Array.from(byPredicate).map(
      ([p, objects]) => "  " + (p === "http://www.w3.org/1999/02/22-rdf-syntax-ns#type" ? "a" : iri(p)) + " " + objects.map(term).join(", ")
    ).join(" ;\n") + " .");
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
export function synthesize (schema: Schema, targets: Target[], opts: SynthesizeOptions = {}): Synthesized {
  const synthesizer = new Synthesizer(schema, opts);
  const show = shower(schema, opts);
  const shapeMap: {node: LdTerm, shape: string}[] = [];
  for (const target of targets) {
    const labels = Array.isArray(target) ? target : [target];
    const missing = labels.filter(l => !synthesizer.analyzer.index.shapes.has(l));
    if (missing.length) {
      synthesizer.problems.push(`${missing.map(show).join(", ")} ${missing.length === 1 ? "is" : "are"} not in the schema`);
      continue;
    }
    const expr: ShapeExpr = labels.length === 1 ? labels[0] : {type: "ShapeAnd", shapeExprs: labels};
    const node = synthesizer.termFor(expr, {what: `a node for ${labels.map(show).join(" and ")}`});
    if (node !== null)
      labels.forEach(shape => shapeMap.push({node, shape}));
  }
  synthesizer.flush();
  const writeNode = (n: LdTerm): string => typeof n === "string" ? (n.startsWith("_:") ? n : "<" + n + ">") : showTerm(n, i => "<" + i + ">");
  return {
    triples: synthesizer.triples,
    shapeMap,
    problems: synthesizer.problems,
    turtle: toTurtle(synthesizer.triples, schema),
    queryMap: shapeMap.map(({node, shape}) => writeNode(node) + "@<" + shape + ">").join(",\n"),
  };
}
