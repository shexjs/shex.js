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
import {Schema, ShapeExpr, LdTerm, Options, shower} from "./types";
import {Analyzer} from "./satisfy";
import {synthesize, Synthesized, SynthesizeOptions, Target} from "./synthesize";

export * from "./types";

/**
 * What this package implements, as an IRI: the name another implementation
 * uses to say it answers the same questions in the same terms -- the kinds
 * of conflict (`<iri>#arc-value`, ...) and their effects
 * (`<iri>#alternative`, ...) are terms in it.  See the README.
 */
export const iri = "http://shex.io/extensions/SchemaAnalysis/";
export const conflictKinds = ["node-kind", "datatype", "numeric-range", "length", "value-set", "excluded", "cardinality",
                              "arc-value", "required-value", "literal-with-arcs", "contradiction", "not-anything",
                              "abstract", "reference", "no-alternative"];
export const effects = ["declaration", "alternative", "constraint", "vacuous", "part"];
export {references, dependencies, lean, connect, Reference, Step, Hop, Connection, Connected, Leaned} from "./graph";
export {Analyzer, Conjunct, Profile, Arc, Way, Site, Outcome, Conflict, ConflictKind} from "./satisfy";
export {unsatisfiable, Unsatisfiable, Effect, Cause} from "./unsatisfiable";
export {Where, PathStep, SourceLocation, pointers, resolve, locate, excerpt} from "./where";
export {synthesize, Synthesizer, toTurtle, Synthesized, SynthesizeOptions, Target, Triple} from "./synthesize";
export {termMatches, ncConflict, ValueConflict, candidates, showNC, showTerm} from "./values";
export {sampleRegex} from "./regex-sample";

const {ShExValidator} = require("@shexjs/validator");
const {ctor: RdfJsDb} = require("@shexjs/neighborhood-rdfjs");
const ShExTerm = require("@shexjs/term");
const N3 = require("n3");

export interface Verdict {
  node: LdTerm;
  shape: string;
  conformant: boolean;
  /** the validator's result for the pair */
  result: any;
}

/** the triples as an RDF/JS store */
export function toStore (synthesized: {triples: {subject: string, predicate: string, object: LdTerm}[]}): any {
  const store = new N3.Store();
  for (const t of synthesized.triples)
    store.addQuad(N3.DataFactory.quad(ShExTerm.ld2RdfJsTerm(t.subject), N3.DataFactory.namedNode(t.predicate),
                                      ShExTerm.ld2RdfJsTerm(t.object)));
  return store;
}

/**
 * What the validator makes of synthesized data: each node of its shape map,
 * validated against its shape over its triples.  This is the judge -- the
 * synthesizer reads node constraints its own way, and what it wrote
 * conforms when this says so.
 */
export function verify (schema: Schema, synthesized: Synthesized): Verdict[] {
  if (synthesized.shapeMap.length === 0)
    return [];
  const validator = new ShExValidator(schema, RdfJsDb(toStore(synthesized)), {});
  return synthesized.shapeMap.map(({node, shape}) => {
    let result: any;
    try {
      result = validator.validateShapeMap([{node, shape}])[0];
    } catch (e: any) {
      result = {status: "error", reason: e && e.message || String(e)};
    }
    return {node, shape, conformant: result.status === "conformant", result};
  });
}

export interface Ambiguity {
  a: string;
  b: string;
  /** `ambiguous`: here is a node that is both.  `distinct`: nothing can be
   * both, and why.  `unknown`: neither shown. */
  status: "ambiguous" | "distinct" | "unknown";
  reason?: string;
  /** the node that conforms to both, and the data that makes it so */
  witness?: Synthesized;
}

export interface AmbiguousOptions extends SynthesizeOptions {
  /** stop after this many pairs (a schema of n shapes has n(n-1)/2).  Default 5000. */
  maxPairs?: number;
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
export function ambiguous (schema: Schema, labels?: string[], opts: AmbiguousOptions = {}): Ambiguity[] {
  const analyzer = opts.analyzer || new Analyzer(schema, opts);
  if (!opts.analyzer)
    analyzer.settle();
  const show = shower(schema, opts);
  const among: string[] = labels && labels.length ? labels : (schema.shapes || []).map((d: any) => d.id);
  const out: Ambiguity[] = [];
  let pairs = 0;
  const max = opts.maxPairs === undefined ? 5000 : opts.maxPairs;
  for (let i = 0; i < among.length; i++)
    for (let j = i + 1; j < among.length; j++) {
      if (pairs++ >= max)
        return out;
      const [a, b] = [among[i], among[j]];
      const alone = analyzer.whyNot(a) || analyzer.whyNot(b);
      if (alone !== null) {
        out.push({a, b, status: "distinct", reason: alone});
        continue;
      }
      const both: ShapeExpr = {type: "ShapeAnd", shapeExprs: [a, b]};
      const why = analyzer.whyNot(both);
      if (why !== null) {
        out.push({a, b, status: "distinct", reason: why});
        continue;
      }
      const witness = synthesize(schema, [[a, b]], {...opts, analyzer});
      const verdicts = witness.problems.length ? [] : verify(schema, witness);
      if (verdicts.length === 2 && verdicts.every(v => v.conformant))
        out.push({a, b, status: "ambiguous", witness});
      else
        out.push({a, b, status: "unknown", witness,
                  reason: witness.problems.length ? witness.problems.join("; ")
                  : `no reason found that a node can't be both ${show(a)} and ${show(b)}, and the data made for one did not validate`});
    }
  return out;
}

export interface SynthesisReport extends Synthesized {
  verdicts: Verdict[];
  /** every target got a node, and the validator agrees it conforms */
  conformant: boolean;
}

/** synthesize, then verify: the data, and what the validator said of it */
export function synthesizeAndVerify (schema: Schema, targets: Target[], opts: SynthesizeOptions = {}): SynthesisReport {
  const made = synthesize(schema, targets, opts);
  const verdicts = verify(schema, made);
  const wanted = targets.reduce((n: number, t) => n + (Array.isArray(t) ? t.length : 1), 0);
  return {...made, verdicts, conformant: verdicts.length === wanted && verdicts.every(v => v.conformant)};
}
