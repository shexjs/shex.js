/**
 * The ShExJ this package reads, loosely: a schema is walked as data, and the
 * walks say what they expect of each node.  `any` rather than the shexj
 * types because the tree in hand is the parser's -- ShapeDecls around every
 * shape, non-enumerable `_prefixes`/`_index` beside the ShExJ -- and every
 * function here has to take whatever a caller parsed.
 */
export type Schema = any;
export type ShapeExpr = any;
export type TripleExpr = any;
export type NodeConstraint = any;
export type Shape = any;
export type TripleConstraint = any;

/** A term as ShExJ writes one: an IRI or `_:label` as a string, a literal as
 * `{value, type?, language?}`. */
export type LdTerm = string | {value: string, type?: string, language?: string};

export interface Options {
  /** how to write an IRI in a reason or a path: a prefixed name where the
   * schema has the prefix.  Defaults to `<iri>`. */
  show? (iri: string): string;
}

export const XSD = "http://www.w3.org/2001/XMLSchema#";
export const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";

/** `:name` where the schema's prefixes allow, `<iri>` where they don't. */
export function shower (schema: Schema, opts: Options = {}): (iri: string) => string {
  if (opts.show)
    return opts.show;
  const prefixes: {[p: string]: string} = (schema && schema._prefixes) || {};
  const base: string = (schema && schema._base) || "";
  return (iri: string) => {
    if (typeof iri !== "string")
      return String(iri);
    if (iri.startsWith("_:"))
      return iri;
    let best: string | null = null;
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

/** the schema's declarations by label, and its labelled triple expressions */
export interface Index {
  shapes: Map<string, any>;              // label -> ShapeDecl (or a 2.0 shape expression with an id)
  tripleExprs: Map<string, TripleExpr>;  // label -> triple expression
  owner: Map<string, string>;            // triple expression label -> the declaration it is written in
}

export function indexSchema (schema: Schema): Index {
  const shapes = new Map<string, any>();
  const tripleExprs = new Map<string, TripleExpr>();
  const owner = new Map<string, string>();
  for (const decl of (schema && schema.shapes) || []) {
    shapes.set(decl.id, decl);
    walkTripleExprs(bodyOf(decl), te => {
      if (typeof te === "object" && te.id !== undefined) {
        tripleExprs.set(te.id, te);
        owner.set(te.id, decl.id);
      }
    });
  }
  return {shapes, tripleExprs, owner};
}

/** a declaration's shape expression: what a ShapeDecl wraps, or (ShExJ 2.0)
 * the labelled expression itself */
export function bodyOf (decl: any): ShapeExpr {
  return decl && decl.type === "ShapeDecl" ? decl.shapeExpr : decl;
}

/** every triple expression under a shape expression, nested shapes included */
export function walkTripleExprs (expr: ShapeExpr, visit: (te: TripleExpr) => void): void {
  if (!expr || typeof expr !== "object")
    return;
  switch (expr.type) {
  case "ShapeDecl": return walkTripleExprs(expr.shapeExpr, visit);
  case "ShapeAnd":
  case "ShapeOr": return expr.shapeExprs.forEach((e: ShapeExpr) => walkTripleExprs(e, visit));
  case "ShapeNot": return walkTripleExprs(expr.shapeExpr, visit);
  case "Shape": {
    const te = (t: TripleExpr): void => {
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
