/** From values seen in data to a constraint that admits them, and from a
 * constraint to the ShExC that says it.
 *
 * What a set of values has in common is a judgement, and some of it is
 * local knowledge: on a Wikibase, an IRI under /entity/ is "an item", and
 * nobody wants the list of the four that happened to turn up.  So the core
 * here knows only RDF -- node kinds, datatypes, namespaces -- and asks
 * idiom packs first.
 */

export type Term = any;      // an RDF/JS term
export type ShapeExpr = any; // ShExJ

const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const XSD = "http://www.w3.org/2001/XMLSchema#";
const RDF_LANGSTRING = "http://www.w3.org/1999/02/22-rdf-syntax-ns#langString";

export interface IdiomContext {
  /** the arc the values hang from, when they hang from one */
  predicate?: string;
  inverse?: boolean;
  /** how many nodes were looked at for these values */
  nodes: number;
  /** nesting: 0 for a reference node's own arcs */
  depth: number;
  /** the predicates from the reference node down to here */
  path: string[];
}

/**
 * Local knowledge for the repairer.  Every member is optional, and each
 * answers null/undefined for "no opinion" so the next pack, and then the
 * core, is asked.
 */
export interface IdiomPack {
  name: string;
  /** prefixes its constraints are best written with; declared in the schema when used */
  prefixes?: {[prefix: string]: string};
  /** a constraint for values that are all IRIs, all blank nodes or all literals (`kind` says which) */
  valueConstraint? (terms: Term[], kind: "iri" | "bnode" | "literal", ctx: IdiomContext): ShapeExpr | null | undefined;
  /** when writing a constraint for a property the schema doesn't mention: describe its values by a nested shape? */
  nest? (predicate: string, objects: Term[], ctx: IdiomContext): boolean | null | undefined;
  /** when writing constraints for properties the schema doesn't mention: leave this one out? */
  skipPredicate? (predicate: string, ctx: IdiomContext): boolean | null | undefined;
  /** when writing a shape for values the schema doesn't describe: which of two properties to write first (as Array.sort reads it); the core's order is the IRIs' */
  comparePredicates? (a: string, b: string): number | null | undefined;
}

export const keyOf = (t: Term): string =>
  t.termType === "Literal" ? `"${t.value}"^^${t.datatype ? t.datatype.value : ""}@${t.language || ""}`
    : t.termType === "BlankNode" ? "_:" + t.value : t.value;

export const kindOf = (t: Term): "iri" | "bnode" | "literal" =>
  t.termType === "Literal" ? "literal" : t.termType === "BlankNode" ? "bnode" : "iri";

/** an IRI up to and including its last `/` or `#` */
export function namespaceOf (iri: string): string {
  const m = /^(.*[/#])[^/#]*$/.exec(iri);
  return m ? m[1] : iri;
}

const distinct = (terms: Term[]): Term[] => [...new Map(terms.map(t => [keyOf(t), t])).values()];

/** were these few values seen often enough to be the whole list */
export function enumerable (terms: Term[], most = 4): boolean {
  const d = distinct(terms).length;
  return d <= most && terms.length >= 4 * d;
}

function coreConstraint (terms: Term[], kind: "iri" | "bnode" | "literal", ctx: IdiomContext): ShapeExpr {
  if (kind === "bnode")
    return {type: "NodeConstraint", nodeKind: "bnode"};
  if (kind === "literal") {
    const datatypes = [...new Set(terms.map(t => t.language ? RDF_LANGSTRING : t.datatype.value))];
    if (datatypes.length > 3)
      return {type: "NodeConstraint", nodeKind: "literal"};
    const each = datatypes.map(datatype => ({type: "NodeConstraint", datatype}));
    return each.length === 1 ? each[0] : {type: "ShapeOr", shapeExprs: each};
  }
  const values = distinct(terms).map(t => t.value);
  // a type is one of a few things; other IRIs are that only when seen to be
  if (ctx.predicate === RDF_TYPE ? values.length <= 8 : enumerable(terms))
    return {type: "NodeConstraint", values: values.sort()};
  const namespaces = [...new Set(values.map(namespaceOf))];
  if (namespaces.length <= 3 && namespaces.every(ns => /^[a-z][a-z0-9+.-]*:\/\/[^/]+\/./i.test(ns) || ns.endsWith("#")))
    return {type: "NodeConstraint", values: namespaces.sort().map(stem => ({type: "IriStem", stem}))};
  return {type: "NodeConstraint", nodeKind: "iri"};
}

/** the alternatives of an expression that is one, or the expression */
const alternativesOf = (expr: ShapeExpr): ShapeExpr[] => expr && expr.type === "ShapeOr" ? expr.shapeExprs : [expr];

/** value sets side by side are one value set */
function or (exprs: ShapeExpr[]): ShapeExpr {
  const flat = exprs.flatMap(alternativesOf);
  const sets = flat.filter(e => e.type === "NodeConstraint" && Object.keys(e).length === 2 && Array.isArray(e.values));
  const rest = flat.filter(e => !sets.includes(e));
  const merged = sets.length ? [{type: "NodeConstraint", values: sets.flatMap(s => s.values)}] : [];
  const all = [...rest, ...merged];
  return all.length === 1 ? all[0] : {type: "ShapeOr", shapeExprs: all};
}

/**
 * A constraint that admits every one of `terms`; undefined is "anything"
 * (`.`).  The answer is as narrow as the idioms and the evidence allow.
 */
export function generalize (terms: Term[], ctx: IdiomContext, idioms: IdiomPack[] = []): ShapeExpr | undefined {
  if (terms.length === 0)
    return undefined;
  const parts: ShapeExpr[] = [];
  for (const kind of ["iri", "bnode", "literal"] as const) {
    const ofKind = terms.filter(t => kindOf(t) === kind);
    if (ofKind.length === 0) continue;
    let said: ShapeExpr | null | undefined;
    for (const idiom of idioms)
      if (idiom.valueConstraint && (said = idiom.valueConstraint(ofKind, kind, ctx)))
        break;
    parts.push(said || coreConstraint(ofKind, kind, ctx));
  }
  return or(parts);
}

// ---- ShExC

const NODE_KINDS: {[kind: string]: string} = {iri: "IRI", bnode: "BNODE", literal: "LITERAL", nonliteral: "NONLITERAL"};

function renderValue (v: any, show: (iri: string) => string): string {
  if (typeof v === "string") return show(v);
  if (v.type === "IriStem") return show(v.stem) + "~";
  if (v.type === "Language") return "@" + v.languageTag;
  if (v.type === "LanguageStem") return "@" + v.stem + "~";
  if (v.type === "LiteralStem") return JSON.stringify(v.stem) + "~";
  if (typeof v.value === "string") {
    if (v.language) return `${JSON.stringify(v.value)}@${v.language}`;
    if (v.type && [XSD + "integer", XSD + "decimal", XSD + "double", XSD + "boolean"].includes(v.type)
        && /^(?:[+-]?[0-9.eE+-]+|true|false)$/.test(v.value))
      return v.value;
    return JSON.stringify(v.value) + (v.type && v.type !== XSD + "string" ? "^^" + show(v.type) : "");
  }
  throw new Error(`can't write the value ${JSON.stringify(v)}`);
}

export function cardinality (min: number, max: number): string {
  if (min === 1 && max === 1) return "";
  if (min === 0 && max === 1) return "?";
  if (min === 0 && max === -1) return "*";
  if (min === 1 && max === -1) return "+";
  return max === -1 ? `{${min},}` : min === max ? `{${min}}` : `{${min},${max}}`;
}

export function renderTripleConstraint (tc: any, show: (iri: string) => string): string {
  const card = cardinality(tc.min === undefined ? 1 : tc.min, tc.max === undefined ? 1 : tc.max);
  return `${tc.inverse ? "^" : ""}${show(tc.predicate)} ${render(tc.valueExpr, show)}${card ? " " + card : ""}`;
}

/** the ShExC for the expressions this module and its idioms make (not all of ShExJ) */
export function render (expr: ShapeExpr | undefined, show: (iri: string) => string): string {
  if (expr === undefined) return ".";
  if (typeof expr === "string") return "@" + show(expr);
  switch (expr.type) {
  case "NodeConstraint": {
    const parts: string[] = [];
    if (expr.nodeKind) parts.push(NODE_KINDS[expr.nodeKind]);
    if (expr.datatype) parts.push(show(expr.datatype));
    if (expr.values) parts.push(`[ ${expr.values.map((v: any) => renderValue(v, show)).join(" ")} ]`);
    if (parts.length === 0 || Object.keys(expr).some(k => !["type", "nodeKind", "datatype", "values"].includes(k)))
      throw new Error(`can't write the constraint ${JSON.stringify(expr)}`);
    return parts.join(" ");
  }
  case "ShapeOr":
    return expr.shapeExprs.map((e: ShapeExpr) => render(e, show)).join(" OR ");
  case "Shape": {
    const tcs: any[] = !expr.expression ? [] : expr.expression.type === "EachOf" ? expr.expression.expressions : [expr.expression];
    return tcs.length ? `{ ${tcs.map(tc => renderTripleConstraint(tc, show)).join(" ; ")} }` : "{ }";
  }
  }
  throw new Error(`can't write the expression ${JSON.stringify(expr)}`);
}
