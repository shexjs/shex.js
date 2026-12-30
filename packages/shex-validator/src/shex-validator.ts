/* ShExValidator - javascript module to validate a graph with respect to Shape Expressions
 */

// interface constants
import * as ShExTerm from "@shexjs/term";
import {InternalSchema, rdfJsTerm2Ld, SchemaIndex, ShapeMap, ShapeMapEntry} from "@shexjs/term";
import {
  QueryTracker,
  RegexDebugHooks,
  SemActDispatcher,
  SemActHandler,
  T2TcPartition,
  ValidatorRegexEngine,
  ValidatorRegexModule,
  MapArray,
  ConstraintToTripleResults, TripleResult
} from "@shexjs/eval-validator-api";
import * as Hierarchy from 'hierarchy-closure';
import type {Quad, Term as RdfJsTerm} from '@rdfjs/types';
import {Neighborhood, NeighborhoodDb, Start as NeighborhoodStart} from "@shexjs/neighborhood-api";
import {
  error,
  Failure,
  FailureList,
  NestedFailure,
  NodeConstraintTest,
  NodeConstraintViolation,
  Recursion,
  SemActFailure,
  ShapeAndFailure,
  shapeExprTest,
  ShapeNotFailure,
  ShapeNotResults,
  ShapeAndResults,
  ShapeTest,
  SolutionList,
} from "@shexjs/term/shexv";
import * as ShExJ from "shexj";
import {
  EachOf,
  IRIREF,
  IriStem,
  IriStemRange,
  Language,
  LanguageStem,
  LanguageStemRange,
  LiteralStem,
  LiteralStemRange,
  NodeConstraint,
  ObjectLiteral,
  OneOf,
  Schema,
  Shape,
  ShapeAnd,
  ShapeDecl, shapeDeclLabel,
  shapeDeclRef,
  shapeExprOrRef,
  ShapeNot,
  ShapeOr,
  TripleConstraint,
  tripleExpr
} from "shexj";
import {getNumericDatatype, testFacets, testKnownTypes} from "./shex-xsd";
import {TripleExprFeasibility, TcCounts} from "./feasibility";
import {NearestAcceptedBag, Repair, RepairArc} from "./repairs";
import {
  arcIn, arcTag, assignCompanions, CONTAINS, DatasetIndex, DefaultGraph, evalGraphExpr, GraphExpr,
  GraphValue, graphValueToExpr, groupTriples, inGraph, isGraphError, nameKey, RDF_REIFIES, tagArc,
  TripleGroup, tripleTermOf,
} from "./graphs";
export {GraphExpr, GraphValue} from "./graphs";
import * as RdfJs from "@rdfjs/types/data-model";
import {Literal as RdfJsLiteral} from "@rdfjs/types/data-model";
import {ShExVisitor, ShExIndexVisitor} from "@shexjs/visitor";

export {};

/**
 * One way to settle a triple the schema has nowhere to put: arcs to add,
 * all of them together.  A report carries as many of these as there are
 * ways; removing the triple always settles it and is left implicit, since
 * the error already names it.
 */
export interface FeasibilityRepair {
  type: "AddArcs";
  arcs: { property: string, valueExpr?: ShExJ.shapeExprOrRef }[];
}

export const InterfaceOptions = {
  "coverage": {
    "firstError": "fail on first error (usually used with eval-simple-1err)",
    "exhaustive": "find as many errors as possible (usually used with eval-threaded-nerr)"
  }
};

const minOf = (tc: TripleConstraint) => tc.min === undefined ? 1 : tc.min || 1;

const EvalThreadedNErr = require("@shexjs/eval-threaded-nerr").RegexpModule;

/** the property a constraint matches arcs by: CONTAINS has none, and
 * takes the graph's triples through a pseudo-property instead
 * (doc/graphs-tterms.md) */
const predicateOf = (tc: TripleConstraint): string => (tc as any).contents ? CONTAINS : tc.predicate;

/** which graph each of a shape's triple constraints speaks of, for one
 * focus node in one current graph: null where the constraint's GRAPH has
 * no value for this node (TERM on a literal), so it matches nothing */
interface ConstraintGraphs {
  /** no constraint of the shape says anything about graphs, reifiers or
   * assertion: every arc is an ordinary arc of the current graph */
  plain: boolean;
  of (tc: TripleConstraint): GraphValue | null;
}

interface ValidatorOptions {
  /** The graph a shape map's pairs start in when they don't say (a ShExJ
   * graph expression; doc/graphs-tterms.md).  The default graph unless
   * given: `{type: "GraphAll"}` is the merged dataset graph-blind tools
   * validate. */
  startGraph?: GraphExpr;
  regexModule?: ValidatorRegexModule; // a module (e.g. eval-threaded-nerr's RegexpModule); the validator calls .compile() on it
  coverage?: {
    exhaustive: string;
    firstError: string;
  };
  ignoreClosed?: boolean;
  noCache?: boolean;
  semActs?: SemActCodeIndex;
  /**
   * Actions to run for schema elements without the schema carrying them:
   * a Map from element to actions, as @shexjs/semact-overlay's
   * indexOverlay() returns.  The elements have to be this schema's own
   * objects, since that is what they are keyed by.
   */
  semActIndex?: Map<any, ShExJ.SemAct[]>;
  validateExtern?: (point: RdfJsTerm, shapeLabel: LabelOrStart, ctx: ShapeExprValidationContext) => shapeExprTest;
  /** debugger callbacks forwarded to the regex engine (doc/debugger-design.md §4) */
  debugHooks?: RegexDebugHooks;
  /** Report each failure as the nearest bag the schema accepts: what to add
   * and what to take away (doc/error-normalization.md §4), beside the
   * classic errors.  On unless refused: a failure that says only what is
   * wrong leaves the reader to work out what would be right, and that is
   * the whole of what this answers.
   *
   * A failure carries `repairs` as a property answered on read, so a
   * failure nobody reads costs nothing -- which matters because a search
   * that succeeds still fails branches on the way, and each of those is a
   * failure.  Reading it is an ordinary property access; it serializes,
   * deep-equals and enumerates like any other.  Where a node's arcs were
   * never the problem it answers `undefined`, which JSON omits.
   *
   * Pass `false` to leave the property off entirely
   * (doc/error-reporting.md F5). */
  repairs?: boolean;
}

export interface ShExJsResultMapEntry extends ShapeMapEntry {
  status: "conformant" | "nonconformant";
  appinfo: shapeExprTest;
}

export type ShExJsResultMap = ShExJsResultMapEntry[];

interface SemActCodeIndex {
  [id: string]: string;
}

interface NeighborhoodIndex {
  byPredicate: Map<string, Quad[]>;
  // candidates: number[][];
  misses: any[];
}

class SemActDispatcherImpl implements SemActDispatcher {
  handlers: { [id: string]: SemActHandler; } = {};
  externalCode: SemActCodeIndex;
  public results: { [id: string]: string | undefined } = {};
  /**
   * Actions an overlay hung on schema elements without writing them in,
   * keyed by the element they apply to (@shexjs/semact-overlay's
   * indexOverlay).  Empty unless the caller passed one.
   */
  indexed: Map<any, ShExJ.SemAct[]>;

  constructor(externalCode?: SemActCodeIndex, indexed?: Map<any, ShExJ.SemAct[]>) {
    this.externalCode = externalCode || {};
    this.indexed = indexed || new Map();
  }

  /** an element's own actions and the ones indexed against it */
  semActsFor (node: any, own?: ShExJ.SemAct[]): ShExJ.SemAct[] | undefined {
    const mine = own === undefined ? (node === null || node === undefined
                                      ? undefined : node.semActs) : own;
    if (this.indexed.size === 0)
      return mine;                          // the overwhelmingly common case
    const extra = this.indexed.get(node);
    return extra === undefined ? mine : (mine || []).concat(extra);
  }

  /** whether any actions are indexed rather than written into the schema */
  hasIndexed (): boolean {
    return this.indexed.size > 0;
  }

  /**
   * Store a semantic action handler.
   *
   * @param {string} name - semantic action's URL.
   * @param {SemActHandler} handler - handler function.
   *
   * The handler object has a dispatch function is invoked with:
   *   code: string - text of the semantic action.
   *   ctx: object - matched triple or results subset.
   *   extensionStorage: object - place where the extension writes into the result structure.
   *   return :bool - false if the extension failed or did not accept the ctx object.
   */
  register (name: string, handler: SemActHandler) {
    this.handlers[name] = handler;
  }

  /** what deferring handlers are waiting for; see takePending */
  private readonly pending: PromiseLike<unknown>[] = [];

  /** take what the handlers dispatched since the last take are waiting for */
  takePending (): PromiseLike<unknown>[] {
    // splice rather than reassign: the recording and replaying dispatchers
    // are Object.create()s of this one, and assigning through one of them
    // would hide this array behind a new one of its own
    return this.pending.splice(0);
  }

  /** Is there a handler for this action?  If not, dispatchAll skips it. */
  isRegistered (name: string): boolean {
    return name in this.handlers;
  }

  /**
   * Calls all semantic actions, allowing each to write to resultsArtifact.
   *
   * @param {ShExJ.SemAct[]} semActs - list of semantic actions to invoke.
   * @param {any} semActParm - evaluation context for SemAct.
   * @param {any} resultsArtifact - simple storage for SemAct.
   * @return {SemActFailure[]} false if any result was false.
   */
  dispatchAll (semActs: ShExJ.SemAct[], semActParm: any, resultsArtifact: any): SemActFailure[] {
    return semActs.reduce<SemActFailure[]>((ret, semAct) => {

      if (ret.length === 0 && semAct.name in this.handlers) {
        const code: string | null = ("code" in semAct ? semAct.code : this.externalCode[semAct.name]) || null;
        const existing = "extensions" in resultsArtifact && semAct.name in resultsArtifact.extensions;
        const extensionStorage = existing ? resultsArtifact.extensions[semAct.name] : {};
        const response = this.handlers[semAct.name].dispatch(
            code, semActParm, extensionStorage, resultsArtifact);
        if (isThenable(response)) {
          // Not answerable yet: fail provisionally, which also stops the
          // rest of the list, and leave the promise for our caller to wait
          // on before it asks again (see SemActHandler.dispatch).
          this.pending.push(response);
          ret.push({type: "SemActFailure", errors: ["awaiting " + semAct.name]});
        } else if (typeof response === 'object' && Array.isArray(response)) {
          if (response.length > 0)
            ret.push({ type: "SemActFailure", errors: response })
        } else {
          throw Error("unsupported response from semantic action handler: " + JSON.stringify(response))
        }
        if (!existing && Object.keys(extensionStorage).length > 0) {
          if (!("extensions" in resultsArtifact))
            resultsArtifact.extensions = {};
          resultsArtifact.extensions[semAct.name] = extensionStorage;
        }
        return ret;
      }
      return ret;
    }, []);
  }
}

/**
 * A QueryTracker that's all no-ops.
 */
class EmptyTracker implements QueryTracker {
  depth = 0;

  recurse(_rec: Recursion) {}
  known(_res: shapeExprTest) {}
  enter(_term: RdfJsTerm, _shapeLabel: string) { ++this.depth; }
  exit(_term: RdfJsTerm, _shapeLabel: string, _res: shapeExprTest) { --this.depth; }
}

/** Each memoized result's set of recursion assumptions, held off the result
 * object in a WeakMap so it never shows up in a proof or perturbs a comparison
 * (a property -- even a Symbol one -- is seen by chai's deep-equal), and is
 * reclaimed with the result. */
const assumptionMemo = new WeakMap<object, Set<string>>();

/** The recursion assumptions a result rests on, as a set of `node`@`shape`
 * keys.  A `Recursion` node is the validator assuming a pair holds because it
 * is already on the validation stack -- the greatest-fixed-point step -- so a
 * result carrying one passed only on that assumption.  These are collected when
 * the result is memoized and indexed, so that if an assumed pair later fails
 * the results resting on it can be dropped by lookup (issue #14); the key
 * matches the one a failing pair computes for itself.
 *
 * A result that has itself been memoized carries its set on `assumptionsTag`:
 * the walk takes it and stops rather than descending again.  Every
 * separately-validated sub-result (a `@`-reference) is such a memoized object,
 * so a result is walked over its own inline structure once, not re-walked
 * through every ancestor -- which keeps indexing a large, deeply-recursive
 * schema (e.g. ShExR) linear instead of quadratic.  Lazy accessors (the
 * `repairs` getter builds its answer on first read, and this walk must not be
 * that read) are skipped; they hold no Recursion node anyway. */
function recursionAssumptions (res: any, into: Set<string> = new Set<string>()): Set<string> {
  if (res && typeof res === "object") {
    const memo = assumptionMemo.get(res);
    if (memo !== undefined)
      memo.forEach(k => into.add(k));
    else if (res.type === "Recursion")
      into.add(JSON.stringify(res.node) + "@" + res.shape);
    else if (Array.isArray(res))
      res.forEach(x => recursionAssumptions(x, into));
    else
      for (const key of Object.keys(res)) {
        const desc = Object.getOwnPropertyDescriptor(res, key);
        if (desc && desc.get === undefined)
          recursionAssumptions(res[key], into);
      }
  }
  return into;
}

type LabelOrStart = shapeDeclLabel | typeof NeighborhoodStart;

interface SeenIndex {
  [id: string]: { node: RdfJsTerm, shape: string };
}

interface MatchTarget {
  label: string;
  count: number;
}

interface ExtensionIndex {
  [id:string]: shapeDeclRef[]
}

interface ResList {passes: shapeExprTest[], failures: shapeExprTest[]}

/** Reference to a result already reported (named) elsewhere in this ShExResults
 * document. Emitted in place of repeating the identical nested result when the
 * same node@shape (against the same partition subgraph) is re-examined, e.g.
 * across partitions of an EXTENDS hierarchy. The referent is the nearest
 * preceding result carrying `"resultName": ref`. */
export interface ResultReference {
  type: "ResultReference";
  ref: string;
}

/** Failure emitted when the feasibility analysis refutes every assignment of a
 * triple to the shape's triple constraints: no partition can satisfy the triple
 * expression, so none is enumerated. */
export interface FeasibilityViolation {
  type: "FeasibilityViolation";
  triple: object; // TestedTriple
  constraints: TripleConstraint[]; // the candidate constraints, all refuted
}

/** Per-validateShape memo of EXTENDS subgraph validations: the same extension
 * target revalidated against the same subgraph across partitions is validated
 * once, named, and referenced afterwards. */
type ExtendsResultCache = Map<string, {name: string, failed: boolean, result: shapeExprTest}>;

export class ShapeExprValidationContext {
  constructor(
      public parent: ShapeExprValidationContext | null,
      public label: LabelOrStart, // Can only be Start if it's the root of a context list.
      public depth: number = 0,
      public tracker: QueryTracker = new EmptyTracker(),
      public seen: SeenIndex = {},
      public matchTarget: MatchTarget | null = null,
      public subGraph: NeighborhoodDb | null = null,
      // The subGraph is the partition an extending CLOSED shape allocated to this
      // extension: every triple in it must be consumed, as any left over would be
      // unmatched in the extending shape's closed neighborhood.
      public partitionClosed: boolean = false,
      // The current graph (doc/graphs-tterms.md): the graph this branch
      // of the validation is looking at.  GRAPH changes it for everything
      // on its right; a reference keeps it.
      public graph: GraphValue = DefaultGraph) {
  }

  /** the same node, looked at in another graph: GRAPH before a shape.  The
   * partition an EXTENDS allocated is triples of the graph it was read
   * in, so it doesn't follow. */
  public inGraph(graph: GraphValue): ShapeExprValidationContext {
    return new ShapeExprValidationContext(this, this.label, this.depth + 1, this.tracker, this.seen, this.matchTarget, null, false, graph);
  }

  public checkShapeLabel(label: LabelOrStart): ShapeExprValidationContext {
    return new ShapeExprValidationContext(this, label, this.depth + 1, this.tracker, this.seen, this.matchTarget, this.subGraph, this.partitionClosed, this.graph);
  }

  public followTripleConstraint(graph: GraphValue = this.graph): ShapeExprValidationContext {
    // A triple constraint's value is a different focus node validated against
    // its own shape: the matchTarget (which tracks whether the PARENT node was
    // validated through the abstract ancestor it is standing in for) is not
    // about this node, so it must not gate a value's ShapeOr (see the ShapeOr
    // case in resumeShapeExpr).  Clear it, as subGraph is cleared.
    return new ShapeExprValidationContext(this, this.label, this.depth + 1, this.tracker, this.seen, null, null, false, graph);
  }

  /**
   * The same, for a branch that will run beside its siblings.
   *
   * `seen` is the (node, shape) pairs being validated *on the way here*, and
   * the sync search keeps it honest by deleting each on the way back out --
   * so a sibling reached later never sees an earlier sibling's marks.  Run
   * two branches at once and that stops being true: the second finds the
   * first's in-progress mark and calls it recursion, which is a different
   * answer.  Siblings are different paths, so each takes its own copy.
   */
  public forkTripleConstraint(graph: GraphValue = this.graph): ShapeExprValidationContext {
    // See followTripleConstraint: the matchTarget belongs to the parent node,
    // not to this value, so it is cleared here too.
    return new ShapeExprValidationContext(this, this.label, this.depth + 1, this.tracker,
                                          Object.assign({}, this.seen), null, null, false, graph);
  }

  public checkExtendsPartition(subGraph: NeighborhoodDb, partitionClosed: boolean): ShapeExprValidationContext {
    return new ShapeExprValidationContext(this, this.label, this.depth + 1, this.tracker, this.seen, this.matchTarget, subGraph, partitionClosed, this.graph);
  }

  public checkExtendingClass(label: LabelOrStart, matchTarget: MatchTarget | null): ShapeExprValidationContext {
    return new ShapeExprValidationContext(this, label, this.depth + 1, this.tracker, this.seen, matchTarget, this.subGraph, this.partitionClosed, this.graph);
  }
}

interface ReferenceToExtendedShapeDecl { type: "Ref", ref: string; }
type RefOrTc = ReferenceToExtendedShapeDecl | TripleConstraint;
type RefsAndTCsForOneExtension = RefOrTc[];
type RefsAndTCsForShapesExtensions = RefsAndTCsForOneExtension[];
type ByPredicateResult = {
  t2tcErrors: T2TCErrors; // for each T, some failing constraint ??
  tc2TResults: TC2TResult; // for each TC, for each passing T, what was the result
  t2tcs: T2TCs; // for each T, which constraints does it match
};
class MapMap<A, B, T> {
  protected data: Map<A, Map<B, T>> = new Map();
  set (a:A, b:B, t:T): void {
    if (!this.data.has(a)) { this.data.set(a, new Map<B, T>()); }
    if (this.data.get(a)!.has(b)) { throw Error(`Error setting [${a}][${b}]=${t}; already has value ${this.data.get(a)!.get(b)}`); }
    this.data.get(a)!.set(b, t);
  }
  get (a:A, b:B): T {
    return this.data.get(a)!.get(b)!;
  }
}

type T2TCErrors = Map<Quad, { constraint: TripleConstraint, errors: shapeExprTest }>;
type TC2TResult = MapMap<TripleConstraint, Quad, (shapeExprTest | undefined)>;
type T2TCs = MapArray<Quad, TripleConstraint>;

type WhatsMissingResult = {
  missErrors: error[];
  matchedExtras: Quad[];
}

class TriplesMatching {
  constructor (
      public hits: TriplesMatchingHit[],
      public misses: TriplesMatchingMiss[]
  ) {}
}
class TriplesMatchingResult {
  constructor(
      public triple: Quad,
      public sub: shapeExprTest,
  ) { }
}
class TriplesMatchingHit extends TriplesMatchingResult {}
class TriplesMatchingNoValueConstraint extends TriplesMatchingResult {
  constructor(triple: Quad) {
    super(triple, undefined as any as shapeExprTest); // TODO: could weaken typing on the hits, but also weakens the misses
  }
}
class TriplesMatchingMiss extends TriplesMatchingResult {}

/**
 * Convert a ResultMap to a shapeExprTest by examining each shape association.
 * TODO: migrate to ShExUtil when ShExUtil is TS-ified
 * @param resultsMap - SolutionList or FailureList depending on whether resultsMap had some errors.
 */
export function resultMapToShapeExprTest(resultsMap: ShExJsResultMapEntry[]): shapeExprTest {
  const passFails = resultsMap.reduce<ResList>((ret, pair) => {
    const res = pair.appinfo;
    return "errors" in res
        ? {passes: ret.passes, failures: ret.failures.concat([res])}
        : {passes: ret.passes.concat([res]), failures: ret.failures};
  }, {passes: [], failures: []});
  if (passFails.failures.length > 0) {
    return passFails.failures.length !== 1
        ? {type: "FailureList", errors: passFails.failures} as FailureList
        : passFails.failures [0];
  } else {
    return passFails.passes.length !== 1
        ? {type: "SolutionList", solutions: passFails.passes} as SolutionList
        : passFails.passes [0];
  }
}

/** Directly construct a DB from triples.
 * TODO: should this be in @shexjs/neighborhood-something ?
 */
class TrivialNeighborhood implements NeighborhoodDb {
  incoming: Quad[] = [];
  outgoing: Quad[] = [];
  //@ts-ignore -- TODO: model DbTracker on QueryTracker
  private queryTracker: QueryTracker | null;

  constructor(queryTracker: QueryTracker | null) {
    this.queryTracker = queryTracker;
  }

  getTriplesByIRI(s: RdfJsTerm, p: RdfJsTerm, o: RdfJsTerm, _g?: RdfJsTerm): Quad[] {
    return this.incoming.concat(this.outgoing).filter(
        t =>
            (!s || s === t.subject) &&
            (!p || p === t.predicate) &&
            (!o || o === t.object)
    );
  }

  getNeighborhood (_point: RdfJsTerm, _shapeLabel: LabelOrStart, _shape: Shape): Neighborhood {
    return {
      outgoing: this.outgoing,
      incoming: this.incoming
    };
  }

  getSubjects (): RdfJs.Term[] { throw Error("!Triples DB can't index subjects"); }
  getPredicates (): RdfJs.Term[] { throw Error("!Triples DB can't index predicates"); }
  getObjects (): RdfJs.Term[] { throw Error("!Triples DB can't index objects"); }
  getQuads (): RdfJs.Quad[] { throw Error("!Triples DB doesn't have Quads"); }
  get size(): number { return this.incoming.length + this.outgoing.length; }
  addIncomingTriples (tz: Quad[]) { Array.prototype.push.apply(this.incoming, tz); }
  addOutgoingTriples (tz: Quad[]) { Array.prototype.push.apply(this.outgoing, tz); }
}


/**
 * What a resumable validation stops for: one neighborhood it hasn't got.
 *
 * The search is otherwise ordinary synchronous recursion.  Every function on
 * the path from validateShapeMap down to the fetch is a generator, and every
 * recursive call is a `yield*`, so a request raised at the bottom travels up
 * to whoever is driving without any frame in between knowing about it.  The
 * frames are ~17ns dearer than plain calls, which against ~7us of work each
 * is a rounding error; what it buys is that a validation can *stop* at a
 * fetch and go on from there rather than starting over.
 */
export interface NeighborhoodRequest {
  point: RdfJsTerm;
  shapeLabel: LabelOrStart;
  shape: Shape;
}

/**
 * Several validations that are independent of each other.
 *
 * A single task can only ever have one request outstanding -- it stops, it is
 * answered, it goes on -- so on its own it fetches one neighborhood per round
 * trip.  A fork says "these do not depend on one another": the driver may run
 * them all until each stops, and then fetch everything they are waiting for
 * *together*.  That is where a level's worth of fetching turns into one round
 * trip, and where two branches waiting on the same node share one fetch.
 *
 * Only sound where the branches really are independent.  They are not when a
 * semantic action is handled: an action writes into shared results and the
 * caller rolls them back per triple, so the order matters and forking would
 * change the program.  See the guard in triplesMatchingShapeExpr.
 */
export interface ForkRequest {
  fork: Resumable<unknown>[];
}

/**
 * Semantic actions that couldn't answer yet.
 *
 * A handler that has to wait for something (a SPARQL engine, say) returns
 * a promise, and the dispatcher answers for it provisionally.  The code
 * that dispatched stops here until those promises settle and then
 * dispatches again (see settleSemActs).  Only an asynchronous driver can
 * wait; driveSync refuses.
 */
export interface SettleRequest {
  settle: PromiseLike<unknown>[];
}

export type Request = NeighborhoodRequest | ForkRequest | SettleRequest;

/** a validation that may stop for data: yields requests, returns a result */
export type Resumable<T> = Generator<Request, T, any>;

export function isFork (r: Request): r is ForkRequest {
  return (r as ForkRequest).fork !== undefined;
}

export function isSettle (r: Request): r is SettleRequest {
  return (r as SettleRequest).settle !== undefined;
}

/** every semantic action named anywhere in a schema */
function collectSemActNames (v: unknown, into: Set<string>): void {
  if (Array.isArray(v)) { v.forEach(x => collectSemActNames(x, into)); return; }
  if (v === null || typeof v !== "object") return;
  const o = v as {semActs?: {name: string}[], [k: string]: unknown};
  if (Array.isArray(o.semActs))
    o.semActs.forEach(sa => into.add(sa.name));
  for (const key of Object.keys(o))
    if (key !== "_index" && key !== "_prefixes")
      collectSemActNames(o[key], into);
}

/**
 * A semantic action's cut, if that is what was thrown.
 *
 * The protocol is the failure a handler would have returned, thrown
 * instead and marked `cut`: returned, it fails the shape the action was on
 * and the search goes on to the alternatives; thrown, it fails the whole
 * node/shape pair.  Anything else thrown by an action is a bug in the
 * action and goes where exceptions go.
 */
function semActCut (e: unknown): SemActFailure | null {
  const said = e as {type?: string, cut?: boolean, errors?: unknown, message?: string};
  if (said === null || typeof said !== "object"
      || said.type !== "SemActFailure" || said.cut !== true)
    return null;
  return {
    type: "SemActFailure",
    cut: true,
    errors: Array.isArray(said.errors) ? said.errors as error[]
      : [String(said.message === undefined ? said : said.message)]
  };
}

/**
 * Put `target` back the way `snapshot` says it was, keeping the objects.
 *
 * An extension may hold on to what it keeps in the shared results --
 * extension-test's register() returns its array of prints -- so rolling
 * back by replacing them would leave it holding one nobody writes to.
 */
function restoreInPlace (target: {[k: string]: any}, snapshot: {[k: string]: any}): void {
  for (const k of Object.keys(target))
    if (!(k in snapshot))
      delete target[k];
  for (const k of Object.keys(snapshot))
    if (Array.isArray(target[k]) && Array.isArray(snapshot[k]))
      target[k].splice(0, target[k].length, ...snapshot[k]);
    else
      target[k] = snapshot[k];
}

/** a handler's "ask me again later" rather than its answer */
function isThenable (x: unknown): x is PromiseLike<unknown> {
  return x !== null && typeof x === "object"
    && typeof (x as {then?: unknown}).then === "function";
}

/** is this a validation that may stop, rather than a finished answer? */
function isResumable (x: unknown): boolean {
  return x !== null && typeof x === "object"
    && typeof (x as {next?: unknown}).next === "function"
    && typeof (x as {[k: symbol]: unknown})[Symbol.iterator] === "function";
}

/** run one to completion against data that is already there */
function driveSync<T> (task: Resumable<T>, db: NeighborhoodDb): T {
  let step = task.next(undefined);
  while (!step.done) {
    const request = step.value;
    try {
      if (isSettle(request))
        throw Error("a semantic action handler answered with a promise;"
                    + " validate with validateShapeMapAsync to wait for it");
      step = task.next(isFork(request)
        // nothing to overlap when the data is already here: run them in order
        ? request.fork.map(sub => driveSync(sub, db))
        : db.getNeighborhood(request.point, request.shapeLabel, request.shape));
    } catch (e) {
      // ...to the code that asked for it, rather than past it: what went
      // wrong servicing a request went wrong *in* the search, and a
      // traversal that wants to answer for it (or clean up after it) is
      // suspended at the yield.  Nothing catching means the same throw,
      // from the same place, having run the finallys on the way out.
      step = task.throw!(e);
    }
  }
  return step.value;
}

export class ShExValidator {
  public static readonly Start = NeighborhoodStart;
  public static readonly InterfaceOptions = InterfaceOptions;
  public static readonly type = "ShExValidator";

  public readonly options: ValidatorOptions;
  public readonly known: {
    [id: string]: shapeExprTest;
  }
  /** For each recursion assumption (a `node`@`shape` a `Recursion` node stood
   * in for), the `known` keys whose result rests on it -- so that when a pair
   * fails, the results that assumed it can be evicted by lookup instead of
   * rescanning the whole cache (issue #14). */
  private readonly contingentOn: { [assumption: string]: Set<string> } = {};
  public readonly schema: InternalSchema;
  /** SemActDispatcherImpl rather than the interface: this is the one that
   * holds the overlay index, and the validator asks it about that. */
  public readonly semActHandler: SemActDispatcherImpl;
  public readonly index: SchemaIndex;
  private readonly _db: NeighborhoodDb;
  /** Where this validator gets its data.  Read-only: an extension that
   * wants to ask the same data something else -- a SPARQL query, through
   * the db's querySource() -- finds it here. */
  get db (): NeighborhoodDb { return this._db; }
  private regexModule: ValidatorRegexModule;
  /** one repair search per triple expression, reused across nodes */
  private nearestBags = new Map<ShExJ.tripleExprOrRef, NearestAcceptedBag>();
  /** whether independent branches may be interleaved: see canFork */
  private forkable: boolean | undefined = undefined;
  /** what the last validateShapeMapAsync did, for anyone measuring */
  public asyncStats: {fetched: number, shared: number, cached: number,
                      forks: number, branches: number} | null = null;

  /* ShExValidator - construct an object for validating a schema.
   *
   * schema: a structure produced by a ShEx parser or equivalent.
   * options: object with controls for
   *   lax(true): boolean: whine about missing types in schema.
   *   diagnose(false): boolean: make validate return a structure with errors.
   */
  constructor(schema: InternalSchema, db: NeighborhoodDb, options: ValidatorOptions = {}) {
    const index: SchemaIndex = schema._index || ShExIndexVisitor.index(schema);
    if (index.labelToTcs === undefined) // make sure there's a labelToTcs in the index
      index.labelToTcs = {};
    this.index = index;

    options = options || {};
    this.options = options;
    this.known = {};

    this.schema = schema;
    this._db = db;
    // const regexModule = this.options.regexModule || require("@shexjs/eval-simple-1err");
    this.regexModule = this.options.regexModule || EvalThreadedNErr;
    this.semActHandler = new SemActDispatcherImpl(options.semActs, options.semActIndex);
  }

  /**
   * Validate each entry in a fixed ShapeMap, returning a results ShapeMap
   *
   * @param shapeMap - list of node/shape pairs to validate
   * @param tracker - optional implementation of QueryTracker to log validation
   * @param seen - optional (and discouraged) list of currently-visited node/shape associations -- may be useful for rare wizardry.
   */
  validateShapeMap (shapeMap: ShapeMap, tracker: QueryTracker = new EmptyTracker(), seen: SeenIndex = {}): ShExJsResultMap {
    return driveSync(this.resumeShapeMap(shapeMap, tracker, seen), this.db);
  }

  /** the same, as a validation that can stop for data: see Resumable */
  * resumeShapeMap (shapeMap: ShapeMap, tracker: QueryTracker = new EmptyTracker(),
                    seen: SeenIndex = {}): Resumable<ShExJsResultMap> {
    // doc/graphs-tterms.md: a pair may say which graph it starts in, and
    // the result says it back -- "you know who is responsible for an error"
    const entry = (pair: ShapeMap[number], res: shapeExprTest) => Object.assign({
      node: pair.node,
      shape: pair.shape,
    }, (pair as any).graph === undefined ? {} : {graph: (pair as any).graph}, {
      status: ("errors" in res ? "nonconformant" : "conformant") as "nonconformant" | "conformant",
      appinfo: res,
    });
    shapeMap = this.expandGraphs(shapeMap);

    // The pairs of a shape map are as independent of each other as the
    // triples of a repeated constraint are, and over a db that fetches they
    // are where the waiting is: ten nodes named by a query used to be ten
    // walks end to end, each starting only once the one before it had
    // finished going to the network.  Hand them over as a fork and a driver
    // can run them together -- the same gate (no handled semantic action)
    // and the same reason as forkTripleConstraint, which says why a branch
    // needs its own `seen`.
    if (this.canFork() && shapeMap.length > 1) {
      const subs = (yield {fork: shapeMap.map(pair =>
        this.resumeNodeShapePair(ShExTerm.ld2RdfJsTerm(pair.node), pair.shape,
                                 tracker, Object.assign({}, seen), (pair as any).graph))}) as shapeExprTest[];
      return shapeMap.map((pair, i) => entry(pair, subs[i]));
    }

    const acc: ShExJsResultMap = [];
    for (const pair of shapeMap) {
      const res = yield* this.resumeNodeShapePair(
        ShExTerm.ld2RdfJsTerm(pair.node), pair.shape, tracker, seen, (pair as any).graph);
      acc.push(entry(pair, res));
    }
    return acc;
  }

  /** what only the whole dataset can answer (see DatasetIndex) */
  private datasetIndex: DatasetIndex | null = null;
  protected dataset (): DatasetIndex {
    if (this.datasetIndex === null)
      this.datasetIndex = new DatasetIndex(this.db.getQuads() as Quad[]);
    return this.datasetIndex;
  }

  /**
   * The pairs a shape map with graphs stands for (doc/graphs-tterms.md).
   *
   * `GRAPH [ … ]` validates each graph alone, so a pair with a graph set
   * becomes one pair per graph the set selects from the dataset -- the
   * named graphs its values match (IRIs, stems, `.` and exclusions), and
   * the default graph if it says DEFAULT.  And a triple pattern beside a
   * graph is asked *of that graph*: `GRAPH [ . ] {FOCUS a :Station}@<S>`
   * is each graph's own stations, not every station in every graph.
   */
  expandGraphs (shapeMap: ShapeMap): ShapeMap {
    if (!shapeMap.some(pair => (pair as any).graph !== undefined))
      return shapeMap;
    const selects = (name: string, value: any): boolean =>
      typeof value === "string" ? value === name
      : (value.stem === undefined || value.stem.type === "Wildcard" || name.startsWith(value.stem))
        && !(value.exclusions || []).some((x: any) => selects(name, x));
    return shapeMap.flatMap(pair => {
      const graph = (pair as any).graph;
      if (graph === undefined)
        return [pair];
      const graphs: GraphExpr[] = typeof graph !== "object" || graph.type !== "GraphSet" ? [graph]
        : (graph.default ? [{type: "GraphDefault"} as GraphExpr] : []).concat(
            this.dataset().graphNames
              .filter(name => name.termType === "BlankNode"
                      ? graph.values.some((v: any) => typeof v === "object" && v.stem && v.stem.type === "Wildcard" && !v.exclusions)
                      : graph.values.some((v: any) => selects(name.value, v)))
              .map(name => name.termType === "BlankNode" ? "_:" + name.value : name.value));
      return graphs.flatMap(g => {
        const node: any = pair.node;
        if (node === null || typeof node !== "object" || node.type !== "TriplePattern")
          return [Object.assign({}, pair, {graph: g})];
        // {FOCUS p o} or {s p FOCUS}, over the triples of this graph
        const value = evalGraphExpr(g, DefaultGraph, ShExTerm.rdfJsNamedNode(""));
        if (isGraphError(value))
          return [];
        const isFocus = (x: any) => x !== null && typeof x === "object" && x.term === "FOCUS";
        const same = (pattern: any, term: RdfJsTerm) => pattern === null || pattern === undefined || isFocus(pattern)
              || ShExTerm.rdfJsTerm2Turtle(ShExTerm.ld2RdfJsTerm(pattern)) === ShExTerm.rdfJsTerm2Turtle(term);
        const found = new Map<string, any>();
        for (const group of this.dataset().contents(value)) {
          const q = group.quads[0];
          if (same(node.subject, q.subject) && same(node.object, q.object)
              && (typeof node.predicate !== "string" || node.predicate === q.predicate.value)) {
            const focus = isFocus(node.subject) ? q.subject : q.object;
            found.set(ShExTerm.rdfJsTerm2Turtle(focus), rdfJsTerm2Ld(focus));
          }
        }
        return [...found.values()].map(focus => Object.assign({}, pair, {node: focus, graph: g}));
      });
    });
  }

  /**
   * Validate over a db that has to go and get what it answers with.
   *
   * One traversal.  The search stops at a fetch and goes on from there, so
   * nothing is validated twice -- which is the whole point of the search
   * being resumable.  Three things fall out of that:
   *
   *  - a fork's branches run concurrently, so a level's fetches are in
   *    flight together rather than one after another;
   *  - two branches wanting the same neighborhood *share* the fetch: the
   *    second finds it already in flight and waits on the same promise;
   *  - a neighborhood is fetched once per validation and then cached.
   *
   * `asyncStats` records fetches, shares and the deepest fork nesting, for
   * anyone who wants to see the shape of the traffic.
   */
  async validateShapeMapAsync (shapeMap: ShapeMap,
                               tracker: QueryTracker = new EmptyTracker()): Promise<ShExJsResultMap> {
    // either kind of db: an AsyncNeighborhoodDb answers with a promise, a
    // NeighborhoodDb answers outright, and Promise.resolve takes both
    const db = this.db as unknown as {
      getNeighborhood (p: RdfJsTerm, l: LabelOrStart, s: Shape): Neighborhood | Promise<Neighborhood>};
    const cache = new Map<string, Neighborhood>();
    const inFlight = new Map<string, Promise<Neighborhood>>();
    const stats = {fetched: 0, shared: 0, cached: 0, forks: 0, branches: 0};
    this.asyncStats = stats;

    const keyOf = (r: NeighborhoodRequest) =>
      r.point.termType + " " + (r.point.termType === "Quad" ? ShExTerm.rdfJsTerm2Turtle(r.point) : r.point.value) + " @ "
        + (typeof r.shapeLabel === "string" ? r.shapeLabel : "START");

    const demand = (r: NeighborhoodRequest): Neighborhood | Promise<Neighborhood> => {
      const key = keyOf(r);
      const have = cache.get(key);
      if (have !== undefined) { ++stats.cached; return have; }
      const flying = inFlight.get(key);
      if (flying !== undefined) {
        // another branch asked first and is still waiting: wait with it
        ++stats.shared;
        return flying;
      }
      ++stats.fetched;
      const promise = Promise.resolve(db.getNeighborhood(r.point, r.shapeLabel, r.shape))
            .then(neighborhood => {
              cache.set(key, neighborhood);
              inFlight.delete(key);
              return neighborhood;
            });
      inFlight.set(key, promise);
      return promise;
    };

    const run = async <T>(task: Resumable<T>): Promise<T> => {
      let step = task.next(undefined);
      while (!step.done) {
        const request = step.value;
        let answer: unknown;
        try {
          if (isFork(request)) {
            ++stats.forks;
            stats.branches += request.fork.length;
            // every branch starts before any of them waits, so their fetches
            // overlap and duplicates meet each other in `inFlight`
            answer = await Promise.all(request.fork.map(sub => run(sub)));
          } else if (isSettle(request)) {
            await Promise.all(request.settle);
            answer = undefined;
          } else {
            answer = await demand(request);
          }
        } catch (e) {
          step = task.throw!(e);        // see driveSync: into the search
          continue;
        }
        step = task.next(answer);
      }
      return step.value;
    };

    return run(this.resumeShapeMap(shapeMap, tracker, {}));
  }

  /**
   * Validate a single node as a labeled shape expression or as the Start shape
   *
   * @param focus - RdfJs Term to validate
   * @param labelOrStart - label of shapeExpr to validate focus against, or `ShExValidator.Start`.
   * @param tracker - optional implementation of QueryTracker to log validation
   * @param seen - optional (and discouraged) list of currently-visited node/shape associations -- may be useful for rare wizardry.
   */
  validateNodeShapePair (focus: RdfJsTerm, labelOrStart: LabelOrStart, tracker: QueryTracker = new EmptyTracker(), seen: SeenIndex = {}): shapeExprTest {
    return driveSync(this.resumeNodeShapePair(focus, labelOrStart, tracker, seen), this.db);
  }

  * resumeNodeShapePair (focus: RdfJsTerm, labelOrStart: LabelOrStart, tracker: QueryTracker = new EmptyTracker(), seen: SeenIndex = {},
                         graph?: GraphExpr): Resumable<shapeExprTest> {
    // doc/graphs-tterms.md: the validation starts in the default graph, or
    // in the graph the shape map (or, for all its pairs, startGraph) names
    const startExpr = graph !== undefined ? graph : this.options.startGraph;
    const start = startExpr === undefined ? DefaultGraph : evalGraphExpr(startExpr, DefaultGraph, focus);
    if (isGraphError(start))
      return {type: "Failure", node: rdfJsTerm2Ld(focus), shape: labelOrStart, errors: [start]} as any as Failure;
    const ctx = new ShapeExprValidationContext(null, labelOrStart, 0, tracker, seen, null, null, false, start)
    const startActs = this.semActHandler.semActsFor(this.schema, this.schema.startActs);
    if (startActs !== undefined && startActs.length > 0) {
      const startActionStorage = {}; // !!! need test to see this write to results structure.
      const semActErrors = yield* this.settleSemActs(startActs, null, startActionStorage);
      if (semActErrors.length)
        return {
          type: "Failure",
          node: rdfJsTerm2Ld(focus),
          shape: ctx.label,
          errors: semActErrors
        }; // some semAct aborted !! return a better error
    }
    let ret: shapeExprTest;
    try {
      ret = yield* this.validateShapeLabel (focus, ctx);
    } catch (e) {
      // A semantic action that cut: it didn't merely refuse the shape it
      // was on, it said no other reading of this node will do -- so the
      // search for one stops here rather than going on to the alternatives
      // that would otherwise be tried, and this pair is nonconformant for
      // the reason the action gave.  Other pairs of the shape map are none
      // of its business and go on being validated.
      const cut = semActCut(e);
      if (cut === null)
        throw e;
      return {
        type: "Failure",
        node: rdfJsTerm2Ld(focus),
        shape: ctx.label,
        errors: [cut]
      };
    }
    if ("startActs" in this.schema) {
      (ret as ShapeTest).startActs = this.schema.startActs;
    }
    return ret;
  }

  * validateShapeLabel (focus: RdfJsTerm, ctx: ShapeExprValidationContext): Resumable<shapeExprTest> {
    if (typeof ctx.label !== "string") {
      if (ctx.label !== ShExValidator.Start)
        runtimeError(`unknown shape ctx.label ${JSON.stringify(ctx.label)}`);
      if (!this.schema.start)
        runtimeError("start production not defined");
      return yield* this.resumeShapeExpr(focus, this.schema.start, ctx);
    }

    // a typing is (node, graph, shape): one node may have a shape in one
    // graph and not in another (doc/graphs-tterms.md)
    const seenKey = ShExTerm.rdfJsTerm2Turtle(focus) + "@" + ctx.label
          + (ctx.graph === DefaultGraph ? "" : "@@" + ctx.graph.key);
    if (!ctx.subGraph) { // Don't cache base shape validations as they aren't testing the full neighborhood.
      if (seenKey in ctx.seen)
        {
          let ret: Recursion = {
            type: "Recursion",
            node: rdfJsTerm2Ld(focus),
            shape: ctx.label
          };
          ctx.tracker.recurse(ret);
          return ret;
        }
      if ("known" in this && seenKey in this.known) {
        const ret = this.known[seenKey];
        ctx.tracker.known(ret);
        return ret;
      }
      ctx.seen[seenKey] = { node: focus, shape: ctx.label };
      ctx.tracker.enter(focus, ctx.label);
    }
    const ret = yield* this.validateDescendants(focus, ctx.label, ctx, false);
    if (!ctx.subGraph) {
      ctx.tracker.exit(focus, ctx.label, ret);
      delete ctx.seen[seenKey];
      if ("known" in this) {
        this.known[seenKey] = ret;
        // Collect the recursion assumptions this result rests on, stamp them on
        // it (so an ancestor reuses them instead of re-walking this sub-proof),
        // and index them so a later failure evicts its dependents by lookup.
        const assumed = recursionAssumptions(ret);
        if (ret && typeof ret === "object")
          assumptionMemo.set(ret, assumed);
        for (const a of assumed)
          (this.contingentOn[a] || (this.contingentOn[a] = new Set<string>())).add(seenKey);
        // If this pair has itself failed, evict every memoized result that
        // passed only by assuming it on the recursion stack: the recursion
        // loophole of issue #14, where such a result was reused after its
        // assumption had been refuted.  A genuinely-recursive result whose
        // assumption holds is never evicted, so valid co-recursion still
        // memoizes as before and its proofs are unchanged.
        if ("errors" in ret) {
          const failedKey = JSON.stringify(rdfJsTerm2Ld(focus)) + "@" + ctx.label;
          const dependents = this.contingentOn[failedKey];
          if (dependents !== undefined) {
            dependents.forEach(k => { if (k !== seenKey) delete this.known[k]; });
            delete this.contingentOn[failedKey];
          }
        }
      }
    }
    return ret;
  }

  /**
   * Validate shapeLabel and shapeExprs which extend shapeLabel
   *
   * @param focus - focus of validation
   * @param shapeLabel - same as ctx.label, but with stronger typing (can't be Start)
   * @param ctx - validation context
   * @param includeAbstractShapes - if true, don't strip out abstract classes (needed for validating abstract base shapes)
   */
  * validateDescendants(focus: RdfJsTerm, shapeLabel: shapeDeclLabel, ctx: ShapeExprValidationContext, includeAbstractShapes: boolean = false): Resumable<shapeExprTest> {
    const _ShExValidator = this;
    if (ctx.subGraph) { // !! matchTarget?
      // matchTarget indicates that shape substitution has already been applied.
      // Now we're testing a subgraph against the base shapes.
      const res = yield* this.resumeShapeDecl(focus, this.lookupShape(shapeLabel), ctx);
      if (ctx.matchTarget && shapeLabel === ctx.matchTarget.label && !("errors" in res))
        ctx.matchTarget.count++;
      return res;
    }

    // Find all non-abstract shapeExprs extended with label.
    let candidates:shapeDeclRef[] = [shapeLabel];
    // Built once per schema, not once per validation: it walks every shape
    // there is, which for FHIR's ~1400 was 650ms of an 810ms validation --
    // 80% of the time, spent re-deriving something the schema had already
    // determined.  It lives on the index for the same reason labelToTcs
    // does, so a second validator over the same schema doesn't pay again.
    if (this.index.extensions === undefined)
      this.index.extensions = indexExtensions(this.schema);
    candidates = candidates.concat(this.index.extensions[shapeLabel] || []);
    // Uniquify list.
    for (let i = candidates.length - 1; i >= 0; --i) {
      if (candidates.indexOf(candidates[i]) < i)
        candidates.splice(i, 1);
    }
    // Filter out abstract shapes.
    if (!includeAbstractShapes)
      candidates = candidates.filter(l => !this.lookupShape(l).abstract);

    // Aggregate results in a SolutionList or FailureList.
    // a loop rather than a reduce: `yield*` can't cross a callback, and this
    // is on the path that stops for data
    const results: ResList = {passes: [], failures: []};
    for (const candidateShapeLabel of candidates) {
      const shapeExpr = this.lookupShape(candidateShapeLabel);
      const matchTarget = candidateShapeLabel === shapeLabel ? null : { label: shapeLabel, count: 0 };
      ctx = ctx.checkExtendingClass(candidateShapeLabel, matchTarget);
      const res = yield* this.resumeShapeDecl(focus, shapeExpr, ctx);
      if ("errors" in res || matchTarget && matchTarget.count === 0)
        results.failures.push(res);
      else
        results.passes.push(res);
    }
    let ret: shapeExprTest;
    if (results.passes.length > 0) {
      ret = results.passes.length !== 1 ?
        { type: "SolutionList", solutions: results.passes } as SolutionList :
      results.passes [0];
    } else if (results.failures.length > 0) {
      ret = results.failures.length !== 1 ?
        { type: "FailureList", errors: results.failures } as FailureList :
      results.failures [0];
    } else {
      ret = {
        type: "AbstractShapeFailure",
        shape: shapeLabel,
        errors: [shapeLabel + " has no non-abstract children"]
      };
    }
    return ret;

    // @TODO move to ShExIndexVisitor.index
    function indexExtensions (schema: Schema): ExtensionIndex {
      const abstractness: { [id:string]: boolean } = {};
      const extensions = Hierarchy.create();
      makeSchemaVisitor().visitSchema(schema);
      return extensions.children;

      function makeSchemaVisitor () {
        const schemaVisitor = new ShExVisitor();
        let curLabel: string;
        // let curAbstract; -- not yet used
        const oldVisitShapeDecl = schemaVisitor.visitShapeDecl;

        schemaVisitor.visitShapeDecl = function (decl: ShapeDecl) {
          curLabel = decl.id;
          // curAbstract = decl.abstract;
          abstractness[decl.id] = !!decl.abstract;
          return oldVisitShapeDecl.call(schemaVisitor, decl, decl.id);
        };

        schemaVisitor.visitShape = function (shape: ShExJ.Shape) {
          if (shape.extends !== undefined) {
            shape.extends.forEach(ext => {
              const extendsVisitor = new ShExVisitor();
              // A reference reached twice is the same reference: walking it
              // again adds nothing, and where the references form a cycle --
              // FHIR's <Resource> is an OR over every shape, and those shapes
              // EXTEND <DomainResource>, which leads back to <Resource> --
              // walking it again never stops.  `extensions` is a MapArray,
              // which rejects a repeated pair outright, so this guards the
              // bookkeeping as much as the recursion.
              const walked = new Set<string>();
              extendsVisitor.visitExpression = function (_expr: tripleExpr, ..._args: never[]) { return "null"; }
              extendsVisitor.visitShapeRef = function (reference: string, ..._args: never[]) {
                if (walked.has(reference))
                  return "null";
                walked.add(reference);
                extensions.add(reference, curLabel);
                extendsVisitor.visitShapeDecl(_ShExValidator.lookupShape(reference))
                // makeSchemaVisitor().visitSchema(schema);
                return "null";
              };
              extendsVisitor.visitShapeExpr(ext);
            })
          }
          return "null";
        };
        return schemaVisitor;
      }
    }
  }

  /**
   * Validate a ShapeDecl, including any shapes it restricts
   *
   * @param focus - focus of validation
   * @param shapeDecl - ShExJ ShapeDecl object
   * @param ctx - validation context
   */
  validateShapeDecl(focus: RdfJsTerm, shapeDecl: ShapeDecl, ctx: ShapeExprValidationContext): shapeExprTest {
    return driveSync(this.resumeShapeDecl(focus, shapeDecl, ctx), this.db);
  }

  /**
   * May independent branches be run in any order, or interleaved?
   *
   * Only with no *handled* semantic action.  An unhandled one is never
   * dispatched, so it cannot observe anything (see
   * SemActDispatcher.isRegistered); a handled one is handed the triples it
   * fired on, writes into shared results, and is rolled back per triple by
   * triplesMatchingShapeExpr -- which is an order, and forking would lose it.
   */
  canFork (): boolean {
    if (this.forkable === undefined) {
      const handler = this.semActHandler as unknown as {isRegistered?: (n: string) => boolean};
      const names = new Set<string>();
      collectSemActNames(this.schema, names);
      this.forkable = names.size === 0 ? true
        : handler.isRegistered === undefined ? false
        : ![...names].some(name => handler.isRegistered!(name));
    }
    return this.forkable;
  }

  * resumeShapeDecl(focus: RdfJsTerm, shapeDecl: ShapeDecl, ctx: ShapeExprValidationContext): Resumable<shapeExprTest> {
    const conjuncts = (shapeDecl.restricts || []).concat([shapeDecl.shapeExpr])
    const expr = conjuncts.length === 1
          ? conjuncts[0]
          : { type: "ShapeAnd", shapeExprs: conjuncts } as ShExJ.ShapeAnd;
    return yield* this.resumeShapeExpr(focus, expr, ctx);
  }

  lookupShape(label: shapeDeclLabel): ShapeDecl {
    const shapes = this.schema.shapes;
    if (shapes === undefined) {
      runtimeError("shape " + label + " not found; no shapes in schema");
    } else if (label in this.index.shapeExprs) {
      return this.index.shapeExprs[label]
    }
    runtimeError("shape " + label + " not found in:\n" + Object.keys(this.index.shapeExprs || []).map(s => "  " + s).join("\n"));
  }

  validateShapeExpr(focus: RdfJsTerm, shapeExpr: shapeExprOrRef, ctx: ShapeExprValidationContext): shapeExprTest {
    return driveSync(this.resumeShapeExpr(focus, shapeExpr, ctx), this.db);
  }

  * resumeShapeExpr(focus: RdfJsTerm, shapeExpr: shapeExprOrRef, ctx: ShapeExprValidationContext): Resumable<shapeExprTest> {
    if (typeof shapeExpr === "string") { // ShapeRef
      return yield* this.validateShapeLabel(focus, ctx.checkShapeLabel(shapeExpr));
    }

    switch (shapeExpr.type) {
      case "NodeConstraint":
        return yield* this.resumeNodeConstraint(focus, shapeExpr, ctx);
      case "Shape":
        return yield* this.validateShape(focus, shapeExpr, ctx);
      case "ShapeExternal":
        if (typeof this.options.validateExtern !== "function")
          throw runtimeError(`validating ${ShExTerm.shExJsTerm2Turtle(focus)} as EXTERNAL shapeExpr ${ctx.label} requires a 'validateExtern' option`)
        // Either an answer or a validation that may itself stop for data:
        // an external validator over a remote db should be able to say "I
        // need this" too, rather than being forced to fetch synchronously.
        const extern = this.options.validateExtern(focus, ctx.label, ctx.checkShapeLabel(ctx.label));
        return isResumable(extern)
          ? yield* (extern as unknown as Resumable<shapeExprTest>)
          : extern;
      case "ShapeOr":
        const orErrors = [];
        for (let i = 0; i < shapeExpr.shapeExprs.length; ++i) {
          const nested = shapeExpr.shapeExprs[i];
          const sub = yield* this.resumeShapeExpr(focus, nested, ctx);
          if ("errors" in sub)
            orErrors.push(sub);
          else if (!ctx.matchTarget || ctx.matchTarget.count > 0)
            return {type: "ShapeOrResults", solution: sub};
        }
        return {type: "ShapeOrFailure", errors: orErrors} as any as shapeExprTest;
      case "ShapeNot":
        const sub = yield* this.resumeShapeExpr(focus, shapeExpr.shapeExpr, ctx);
        return ("errors" in sub)
          // The negation is satisfied *because* this failed, so the failure
          // is recorded as a reason for success.  Repairs answer "what would
          // make this conform", which here is advice to break the data.
          ? {type: "ShapeNotResults", solution: stripRepairs(sub)} as ShapeNotResults
          : {type: "ShapeNotFailure", errors: sub} as ShapeNotFailure

      case "ShapeAnd":
        const andPasses = [];
        const andErrors = [];
        for (let i = 0; i < shapeExpr.shapeExprs.length; ++i) {
          const nested = shapeExpr.shapeExprs[i];
          const sub = yield* this.resumeShapeExpr(focus, nested, ctx);
          if ("errors" in sub)
            andErrors.push(sub);
          else
            andPasses.push(sub);
        }
        return andErrors.length > 0
          ? {type: "ShapeAndFailure", errors: andErrors} as ShapeAndFailure
          : {type: "ShapeAndResults", solutions: andPasses} as ShapeAndResults;

      case "ShapeGraph" as any: { // doc/graphs-tterms.md: satisfies(n, se, graph(e, G, n))
        const sg = shapeExpr as any;
        const graph = evalGraphExpr(sg.graph, ctx.graph, focus);
        if (isGraphError(graph)) // the node names no graph: no match, not a failed validation
          return {type: "Failure", node: rdfJsTerm2Ld(focus), shape: ctx.label, errors: [graph]} as any as Failure;
        return yield* this.resumeShapeExpr(focus, sg.shapeExpr, ctx.inGraph(graph));
      }
      case "TripleTermConstraint" as any: { // doc/triple-terms.md
        const ttc = shapeExpr as any;
        if (focus.termType !== "Quad")
          return {type: "Failure", node: rdfJsTerm2Ld(focus), shape: ctx.label, errors: [
            {type: "NodeKindMismatch", expected: "tripleterm", actual: focus.termType.toLowerCase()}]} as Failure;
        const tt = focus as any;
        const ttErrors: any[] = [];
        const parts: any = {};
        if (ttc.predicate !== undefined && tt.predicate.value !== ttc.predicate)
          ttErrors.push({type: "TripleTermPredicateMismatch", expected: ttc.predicate, actual: tt.predicate.value});
        // components are ordinary checks of the component *term* against
        // asserted data, in the current graph (doc/graphs-tterms.md)
        for (const [member, expr] of [["subject", ttc.subject], ["object", ttc.object]] as [string, any][]) {
          if (expr === undefined)
            continue;
          const sub = yield* this.resumeShapeExpr(tt[member], expr, ctx.followTripleConstraint());
          if ((sub as any).errors !== undefined)
            ttErrors.push({type: "TripleTermComponentFailure", component: member, errors: [sub]});
          else
            parts[member] = sub;
        }
        return ttErrors.length > 0
          ? {type: "Failure", node: rdfJsTerm2Ld(focus), shape: ctx.label, errors: ttErrors} as Failure
          : Object.assign({type: "TripleTermTest", node: rdfJsTerm2Ld(focus)}, parts) as any;
      }
      default:
        throw Error("expected one of Shape{Ref,And,Or} or NodeConstraint, got " + JSON.stringify(shapeExpr));
    }
  }

  // TODO: should this be called for and, or, not?
  protected * evaluateShapeExprSemActs(ret: shapeExprTest, shapeExpr: NodeConstraint, point: RdfJsTerm, shapeLabel: LabelOrStart): Resumable<shapeExprTest> {
    const semActs = this.semActHandler.semActsFor(shapeExpr);
    if (!("errors" in ret) && semActs !== undefined && semActs.length > 0) {
      const semActErrors = yield* this.settleSemActs(semActs, Object.assign({}, ret, {node: point}), ret);
      if (semActErrors.length)
          // some semAct aborted
        return {type: "Failure", node: rdfJsTerm2Ld(point), shape: shapeLabel, errors: semActErrors} as Failure;
    }
    return ret;
  }

  /**
   * Dispatch some actions, waiting for any that can't answer yet.
   *
   * A handler that has to wait returns a promise; the dispatcher answers
   * for it with a provisional failure and keeps the promise.  Here we stop
   * until those settle (see SettleRequest) and then dispatch the list
   * again, having rolled back what the first try left in the shared
   * results and in the artifact's extensions, since the actions before the
   * one that waited will be dispatched a second time.  A handler that is
   * ready the second time around -- the contract -- ends the loop.
   */
  protected * settleSemActs(semActs: ShExJ.SemAct[], ctx: any, resultsArtifact: any): Resumable<SemActFailure[]> {
    const results = JSON.stringify(this.semActHandler.results);
    const hadExtensions = resultsArtifact !== null && "extensions" in resultsArtifact;
    const extensions = hadExtensions ? JSON.stringify(resultsArtifact.extensions) : undefined;
    for (;;) {
      const failures = this.semActHandler.dispatchAll(semActs, ctx, resultsArtifact);
      const waiting = this.semActHandler.takePending();
      if (waiting.length === 0)
        return failures;
      restoreInPlace(this.semActHandler.results, JSON.parse(results));
      if (hadExtensions)
        resultsArtifact.extensions = JSON.parse(extensions!);
      else
        delete resultsArtifact.extensions;
      yield {settle: waiting};
    }
  }

  * validateShape(focus: RdfJsTerm, shape: Shape, ctx: ShapeExprValidationContext): Resumable<shapeExprTest> {
    let ret = null;
    // The one place a validation stops.  A partition's subgraph is triples
    // already read, so it answers here and now; only the real db can be a
    // question, and asking it is a yield rather than a call.
    const wholeDB: Neighborhood = ctx.subGraph
          ? ctx.subGraph.getNeighborhood(focus, ctx.label, shape)
          : yield {point: focus, shapeLabel: ctx.label, shape};

    const { extendsTCs, tc2exts, localTCs } = this.TripleConstraintsVisitor(this.index.labelToTcs).getAllTripleConstraints(shape);
    const tripleConstraints = extendsTCs.concat(localTCs);

    // doc/graphs-tterms.md: the node's arcs in the current graph, and in
    // each graph a constraint of the shape names.  A partition's arcs were
    // read (and marked with their graphs) by the shape that allocated it.
    const graphs = this.constraintGraphs(tripleConstraints, focus, ctx);
    const fromDB = ctx.subGraph ? wholeDB : this.arcsOf(wholeDB, focus, tripleConstraints, graphs, ctx);

    // neighborhood already integrates subGraph so don't pass to _errorsMatchingShapeExpr
    const {t2tcs, t2tcErrors, tc2TResults} = yield* this.matchByPredicate(tripleConstraints, fromDB, ctx, graphs);
    // The bag the node has, counted before the feasibility layer prunes
    // candidates out of t2tcs -- it is what the node holds, not what is left
    // of the search.  One count per triple, against the first constraint
    // that would take it; which of two indistinguishable constraints gets it
    // doesn't matter, since the repair search deals them out again.
    const observedBag: TcCounts = new Map();
    // ...and, for the repair search (G3), which constraints each triple could
    // satisfy -- one entry per counted triple.  observedBag reads each triple
    // against the first constraint that would take it; this keeps the choice
    // open, so a predicate constrained twice with different value expressions
    // gets a real assignment rather than that arbitrary first-match count.
    const satisfaction: TripleConstraint[][] = [];
    // ...and the arcs no constraint could take at all -- not one with a
    // bad value, which is a value failure and reported as such -- counted
    // here too, before the search prunes: a closed shape refuses them.
    // Outgoing arcs only: CLOSED is about what the node says, not what is
    // said of it -- an incoming arc no inverse constraint takes (every
    // nested node has its parent's) is not the shape's to refuse, as
    // ClosedShapeViolation already has it.
    const homeless: Quad[] = [];
    const outgoingArcs = new Set<Quad>(fromDB.outgoing);
    t2tcs.reduce<null>((_ret, triple, tcs) => {
      const local = tcs.filter(tc => extendsTCs.indexOf(tc) === -1);
      if (local.length > 0) {
        observedBag.set(local[0], (observedBag.get(local[0]) || 0) + 1);
        satisfaction.push(local);
      }
      if (tcs.length === 0 && !t2tcErrors.has(triple) && outgoingArcs.has(triple))
        homeless.push(triple);
      return null;
    }, null);
    // EXTRA CONTAINS permits the graph's other triples as EXTRA :p permits a
    // property's other values
    const {missErrors, matchedExtras} = this.whatsMissing(
      t2tcs, t2tcErrors, (shape as any).extraContents ? (shape.extra || []).concat([CONTAINS]) : shape.extra || [])

    // Feasibility layer: refute assignments to the *local* triple expression that cannot
    // appear in any accepted bag, before and during partition enumeration.
    // Extends TCs were flattened without their owning expression trees, so only the local
    // expression is analysed; assignments to extends TCs are never refuted here.
    const feasibility = shape.expression === undefined ? null
        : new TripleExprFeasibility(shape.expression, label => this.index.tripleExprs[label]);
    let feasibilityErrors: error[] = [];
    if (feasibility !== null)
      feasibilityErrors = this.pruneInfeasibleCandidates(t2tcs, feasibility, extendsTCs);

    const allT2TCs = new TripleToTripleConstraints(t2tcs, extendsTCs, tc2exts);
    const partitionErrors: error[][] = [];
    // only construct a regexp engine if shape has a triple expression
    const regexEngine = shape.expression === undefined ? null : this.regexModule.compile(this.schema, shape, this.index, this.options.debugHooks);

    const extendsResultCache: ExtendsResultCache = new Map();
    let firstPruned: T2TcPartition | null = null; // fallback for classic error reporting
    let triedSome = false;
    for (let t2tc = allT2TCs.next(); t2tc !== null && ret === null && feasibilityErrors.length === 0; t2tc = allT2TCs.next()) {
      // Skip partitions whose bag over the local expression is refuted: they cannot
      // satisfy the regex engine, so trying them only repeats known failures.
      if (feasibility !== null && !this.localBagFeasible(t2tc, feasibility, extendsTCs)) {
        if (firstPruned === null)
          firstPruned = t2tc;
        continue;
      }
      triedSome = true;
      const {errors, triples, results}
          = yield* this.tryPartition(t2tc, focus, shape, ctx, extendsTCs, tc2exts, matchedExtras, tripleConstraints, tc2TResults, fromDB.outgoing, regexEngine, extendsResultCache);

      const possibleRet = { type: "ShapeTest", node: rdfJsTerm2Ld(focus), shape: ctx.label };
      if (errors.length === 0 && results !== null) // only include .solution for non-empty pattern
        // @ts-ignore TODO
        possibleRet.solution = results;
      // An action on a shape describes a match, so a partition that already
      // failed is not one to tell it about: it would be told this shape
      // matched when it didn't, and handed the empty solution of a partition
      // that came to nothing.
      const shapeSemActs = errors.length === 0 ? this.semActHandler.semActsFor(shape) : undefined;
      if (shapeSemActs !== undefined && shapeSemActs.length > 0) {
        const semActErrors = yield* this.settleSemActs(shapeSemActs, Object.assign({node: focus, triples}, results), possibleRet);
        if (semActErrors.length)
          // some semAct aborted
          Array.prototype.push.apply(errors, semActErrors);
      }

      partitionErrors.push(errors)
      if (errors.length === 0)
        ret = possibleRet
    }

    // Every partition was pruned: run the first one for a classic error report.
    if (ret === null && !triedSome && firstPruned !== null && feasibilityErrors.length === 0) {
      const {errors} = yield* this.tryPartition(firstPruned, focus, shape, ctx, extendsTCs, tc2exts, matchedExtras, tripleConstraints, tc2TResults, fromDB.outgoing, regexEngine, extendsResultCache);
      partitionErrors.push(errors);
    }

    // Of the partitions tried, report the one that found least wrong: the
    // last one tried is an accident of enumeration order, and a partition
    // that left a triple unassigned reports the constraint it was assigned
    // to as missing -- an artifact of the reading, not a fault of the node.
    const bestErrors = partitionErrors.reduce<error[] | null>(
      (best, errs) => best === null || errs.length < best.length ? errs : best, null) || [];
    let errors = dropContradictedMisses(
      missErrors.concat(feasibilityErrors, bestErrors.length === 1 ? bestErrors[0] : bestErrors));
    if (errors.length > 0)
      ret = {
        type: "Failure",
        node: rdfJsTerm2Ld(focus),
        shape: ctx.label,
        errors: errors
      };

    // What would make the node conform, said as the difference between the
    // bag of arcs it has and the nearest bag this shape accepts.  Unlike the
    // errors above it doesn't depend on how the expression was written.
    //
    // Answered on demand rather than in advance.  A search that ultimately
    // succeeds still fails branches on the way, and this is reached for each
    // of them: over shexTest's parser round-trip, where every test passes
    // and no failure reaches a caller at all, it was reached 5485 times.
    // Failures that get thrown away never ask, so they now cost nothing.
    //
    // It stays an ordinary enumerable property: JSON.stringify, deep-equal
    // against a fixture and `for...in` all read it exactly as they read an
    // eager one, and a bag with nothing to repair yields undefined, which
    // JSON.stringify omits.  The first read replaces the accessor with the
    // value, so nothing recomputes.
    // ...and the arcs a closed shape refused.  A triple whose predicate is
    // nowhere in the shape is in no bag, so the search above never sees
    // it: "remove it" is its repair, part of every way the bag has -- or
    // the whole repair, where the bag was fine or there is no expression.
    // Which arcs those are: the ones no constraint could take (known
    // before any partition is tried, and a search every partition of which
    // was refuted never reports them), and the ones the reported partition
    // left unassigned (its ClosedShapeViolation) -- each counted once.
    const refused: {[property: string]: number} = {};
    const refusedTriples = new Set<string>();
    const refuse = (s: any, p: any, o: any): void => {
      const seenAs = JSON.stringify([s, p, o]);
      if (refusedTriples.has(seenAs))
        return;
      refusedTriples.add(seenAs);
      const property = typeof p === "string" ? p : p.value;
      refused[property] = (refused[property] || 0) + 1;
    };
    if ((shape.closed || ctx.partitionClosed) && !this.options.ignoreClosed)
      homeless.filter(triple => matchedExtras.indexOf(triple) === -1).forEach(triple =>
        refuse(rdfJsTerm2Ld(triple.subject), rdfJsTerm2Ld(triple.predicate), rdfJsTerm2Ld(triple.object)));
    errors.forEach((e: any) => {
      if (e.type === "ClosedShapeViolation")
        (e.unexpectedTriples || []).forEach((tr: any) => refuse(tr.subject, tr.predicate, tr.object));
    });
    const removals: RepairArc[] = Object.entries(refused).map(([property, n]) => ({property, delta: -n}));
    const removed = removals.reduce((n, arc) => n - arc.delta, 0);
    if (this.options.repairs !== false && ret !== null && (ret as any).type === "Failure"
        && (shape.expression !== undefined || removals.length > 0)) {
      const expression = shape.expression, bag = observedBag, satisfies = satisfaction, validator = this;
      Object.defineProperty(ret, "repairs", {
        enumerable: true, configurable: true,
        get () {
          const ofBag = expression !== undefined ? validator.nearestBagRepairs(expression, bag, satisfies) : [];
          const repairs: Repair[] = removals.length === 0 ? ofBag
                : ofBag.length === 0 ? [{type: "NearestBag", cost: removed, arcs: removals}]
                : ofBag.map(r => ({type: r.type, cost: r.cost + removed, arcs: r.arcs.concat(removals)}));
          // nothing to say beats an empty list to read
          const value = repairs.length > 0 ? repairs : undefined;
          Object.defineProperty(this, "repairs",
                                {value, enumerable: true, configurable: true, writable: true});
          return value;
        },
      });
    }

    // A reported result may contain ResultReferences whose named referents appeared
    // only in partitions that are not part of the report: attach those referents in
    // a "shared" side table so every reference is resolvable within the document.
    if (extendsResultCache.size > 0 && ret !== null) {
      const embedded = new Set<string>();
      const referenced = new Set<string>();
      (function walk (v: any): void {
        if (Array.isArray(v)) { v.forEach(walk); return; }
        if (v === null || typeof v !== "object") return;
        if (v.type === "ResultReference") { referenced.add(v.ref); return; }
        if (typeof v.resultName === "string") embedded.add(v.resultName);
        // by key, skipping `repairs`: it is an accessor that computes on
        // read (see validateShape), and Object.values would run it for every
        // failure this passes over -- 23% of a FHIR run, spent answering a
        // question nobody asked.  Repairs contain no ResultReferences.
        for (const key of Object.keys(v))
          if (key !== "repairs")
            walk(v[key]);
      })(ret);
      const shared: {[name: string]: shapeExprTest} = {};
      let anyShared = false;
      for (const {name, result} of extendsResultCache.values())
        if (referenced.has(name) && !embedded.has(name)) {
          shared[name] = result;
          anyShared = true;
        }
      if (anyShared)
        (ret as any).shared = shared;
    }


    return this.addShapeAttributes(shape, ret!);
  }

  /** Arc-consistency pass: delete a triple's candidate constraint when committing one
   * such triple already makes the local expression infeasible; iterate to fixpoint.
   * Returns FeasibilityViolation errors for triples whose candidate sets become empty
   * (such triples can never be matched, and a value-matching triple may not be left
   * unmatched, so no partition can succeed).
   */
  /**
   * !! This mutates t2tcs: arc consistency deletes candidates from it.
   *
   * What is left afterwards is a *search state*, not a description of the
   * node.  When a node is unsatisfiable for any reason, refutation cascades
   * and can empty every triple's candidate list -- so anything asked of
   * t2tcs after this reads "the node has nothing", whatever the node has.
   * Three reporting features were wrong in exactly that way before this
   * comment existed; see doc/error-normalization.md §5.  Ask before, or ask
   * hi0/observedBag, which are counted before the first deletion.
   */
  protected pruneInfeasibleCandidates(t2tcs: T2TCs, feasibility: TripleExprFeasibility, extendsTCs: TripleConstraint[]): error[] {
    const errors: error[] = [];
    const localOf = (tcs: TripleConstraint[]) => tcs.filter(tc => extendsTCs.indexOf(tc) === -1);
    // Candidate counts before any pruning: a mandatory property is *missing* when it had
    // no candidates to begin with, not when arc consistency removed them.
    const hi0: TcCounts = new Map();
    // ...and which constraints each triple could have gone to, since pruning
    // empties that list and a triple's repairs are the union over all of them
    const candidates0 = new Map<Quad, TripleConstraint[]>();
    t2tcs.reduce<null>((_ret, triple, tcs) => {
      localOf(tcs).forEach(tc => hi0.set(tc, (hi0.get(tc) || 0) + 1));
      candidates0.set(triple, localOf(tcs).slice());
      return null;
    }, null);
    let changed = true;
    while (changed) {
      changed = false;
      // hi: per local constraint, how many triples could still be assigned to it
      const hi: TcCounts = new Map();
      t2tcs.reduce<null>((_ret, _t, tcs) => {
        localOf(tcs).forEach(tc => hi.set(tc, (hi.get(tc) || 0) + 1));
        return null;
      }, null);
      t2tcs.reduce<null>((_ret, triple, tcs) => {
        for (let i = tcs.length - 1; i >= 0; --i) {
          const tc = tcs[i];
          if (extendsTCs.indexOf(tc) !== -1)
            continue; // extends TCs are outside the local expression: never refuted here
          const lo: TcCounts = new Map([[tc, 1]]);
          if (!feasibility.feasible(lo, hi)) {
            tcs.splice(i, 1);
            hi.set(tc, hi.get(tc)! - 1);
            changed = true;
            if (tcs.length === 0) {
              // Grant what the node is short of, not only what it lacks
              // entirely: one :d where the schema wants two leaves it as
              // unsatisfiable as none would, and nothing can be seated beside
              // it until that is granted too.
              const asAbsent: TcCounts = new Map(hi0);
              feasibility.tripleConstraints.forEach(candidate => {
                if ((hi0.get(candidate) || 0) < minOf(candidate))
                  asAbsent.set(candidate, 0);
              });
              // A mandatory property the node hasn't enough of makes every
              // assignment infeasible, and says so better than "this triple
              // has nowhere to go" does.
              const missing = feasibility.unattainableMandatory(asAbsent);
              missing.forEach(mtc => {
                if (!errors.some(e => (e as any).type === "MissingProperty" && (e as any).property === predicateOf(mtc)))
                  errors.push({type: "MissingProperty", property: predicateOf(mtc)} as any as error);
              });
              // But it explains this triple only if supplying it would give the
              // triple somewhere to go.  Asked of the node as it stands (hi0,
              // before pruning took its other arcs away) plus what it is
              // missing: the question is what *this* triple wants.
              const granted: TcCounts = new Map(hi0);
              missing.forEach(short => granted.set(short, Math.max(granted.get(short) || 0, minOf(short))));
              // Where supplying them wouldn't seat it, they are two separate
              // things wrong with the node -- a missing :value and a :system
              // with no :code beside it -- and reporting one hides the other.
              // Report it only if, once the node is granted what it is short
              // of, the triple still has nowhere to go.  Where granting is
              // enough, what is wrong is the shortfall, and the constraints
              // that are short say it better than every triple in the
              // neighborhood complaining that it can't be placed.
              const couldHaveGone = candidates0.get(triple) || [tc];
              if (!couldHaveGone.some(seat => this.wouldSeat(feasibility, granted, seat)))
                errors.push({
                  type: "FeasibilityViolation",
                  triple: {type: "TestedTriple", subject: rdfJsTerm2Ld(triple.subject), predicate: rdfJsTerm2Ld(triple.predicate), object: rdfJsTerm2Ld(triple.object)},
                  constraints: couldHaveGone,
                  // ...and what would settle it: the arcs to add, over every
                  // constraint it could have gone to, or nothing at all, in
                  // which case removing it is the whole story
                  repairs: this.arcsThatWouldSeat(feasibility, granted, couldHaveGone),
                } as any as error);
            }
          }
        }
        return null;
      }, null);
    }
    return errors;
  }

  /**
   * The repairs for a failed shape: the arcs to add or drop to reach the
   * nearest bag the expression accepts (see ./repairs.ts).
   *
   * A repair of cost 0 is dropped, and with it the whole answer.  Cost 0
   * means the arcs this node has are already a bag the expression accepts,
   * so whatever it failed on -- a value, a semantic action, a NOT it fell
   * inside of -- is not something a bag can speak to, and "to conform:
   * change nothing" is worse than saying nothing.  The classic errors
   * carry that failure; this only ever answers the counting question.
   */
  protected nearestBagRepairs(expression: ShExJ.tripleExprOrRef, observed: TcCounts,
                              satisfies?: TripleConstraint[][]): Repair[] {
    try {
      let nearest = this.nearestBags.get(expression);
      if (nearest === undefined)
        this.nearestBags.set(expression, nearest = new NearestAcceptedBag(
          expression, label => this.index.tripleExprs[label]));
      const repairs = nearest.repairs(observed, satisfies);
      return repairs.some(repair => repair.cost === 0) ? [] : repairs;
    } catch (e) {
      return [];               // e.g. a recursive triple expression
    }
  }

  /** Is there room for this constraint among the arcs `granted` allows? */
  protected wouldSeat(feasibility: TripleExprFeasibility, granted: TcCounts,
                      tc: TripleConstraint, alsoOneMoreOf?: TripleConstraint): boolean {
    const hi: TcCounts = new Map(granted);
    if (alsoOneMoreOf !== undefined)
      hi.set(alsoOneMoreOf, (hi.get(alsoOneMoreOf) || 0) + 1);
    hi.set(tc, Math.max(hi.get(tc) || 0, 1));
    return feasibility.feasible(new Map([[tc, 1]]), hi);
  }

  /**
   * A homeless triple's repairs: what to add so that it has somewhere to go.
   *
   * A `:system` inside `( :code . ; :system . ? )?` has nowhere to go without
   * a `:code` beside it, and two things would settle that -- a `:code`, or no
   * `:system`.  Removing it always works and is left implicit.
   *
   * Every constraint the triple could have gone to is asked, so a `:z` that
   * three branches offer a home to reports all three ways out; and where no
   * single arc settles it, the arcs that settle it together.  One minimal set
   * in that case, not every one of them: the search for all of them, over the
   * nearest bag the schema accepts, is doc/error-normalization.md.
   */
  protected arcsThatWouldSeat(feasibility: TripleExprFeasibility, granted: TcCounts,
                              seats: TripleConstraint[]): FeasibilityRepair[] {
    const arcOf = (tc: TripleConstraint) => Object.assign(
      {property: predicateOf(tc)},
      tc.valueExpr === undefined ? {} : {valueExpr: tc.valueExpr});

    // One arc at a time, over every constraint the triple could have gone
    // to: a :z that three branches offer a home to is seated by whichever
    // of them is completed, so all three are ways out.
    const singles: FeasibilityRepair[] = [];
    seats.forEach(seat => feasibility.tripleConstraints.forEach(candidate => {
      if (this.wouldSeat(feasibility, granted, seat, candidate))
        singles.push({type: "AddArcs", arcs: [arcOf(candidate)]});
    }));
    const byProperty = (repair: FeasibilityRepair) =>
      repair.arcs.map(a => a.property).join(" ");
    const deduped = singles.filter(
      (repair, at, all) => all.findIndex(r => byProperty(r) === byProperty(repair)) === at);
    if (deduped.length > 0)
      return deduped;

    // Nothing alone: a group wanting an :a and a :b beside the triple takes
    // both.  Grant everything, and if that seats it, put back what it turns
    // out not to need -- one minimal set rather than every one of them,
    // which is the search doc/error-normalization.md describes.
    for (const seat of seats) {
      const everything: TcCounts = new Map(granted);
      feasibility.tripleConstraints.forEach(
        candidate => everything.set(candidate, (everything.get(candidate) || 0) + 1));
      if (!this.wouldSeat(feasibility, everything, seat))
        continue;
      const needed = feasibility.tripleConstraints.filter(candidate => {
        const without: TcCounts = new Map(everything);
        without.set(candidate, granted.get(candidate) || 0);
        if (!this.wouldSeat(feasibility, without, seat))
          return true;                 // it was load-bearing: keep it
        everything.set(candidate, granted.get(candidate) || 0);
        return false;
      });
      if (needed.length > 0)
        return [{type: "AddArcs", arcs: needed.map(arcOf)}];
    }
    return [];
  }

  /** Whether a complete partition's bag over the local expression passes the
   * feasibility test (a necessary condition for the regex engine to accept). */
  protected localBagFeasible(t2tc: T2TcPartition, feasibility: TripleExprFeasibility, extendsTCs: TripleConstraint[]): boolean {
    const bag: TcCounts = new Map();
    t2tc.forEach((tc, _triple) => {
      if (extendsTCs.indexOf(tc) === -1)
        bag.set(tc, (bag.get(tc) || 0) + 1);
    });
    return feasibility.feasible(bag, bag);
  }

  /**
   * Try a mapping of triples to triple constraints
   *
   * @param t2tc mapping from triples to triple constraints
   * @param focus node being validated
   * @param shape against a give shape
   * @param ctx validation context
   * @param extendsTCs all triple constraints shape transitively extends
   * @param tc2exts mapping of extended triple constraint to position in EXTENDS
   * @param matchedExtras triples allowed by EXTRA
   * @param tripleConstraints triple constraints composing shape
   * @param results mapping from triple to nested validation result
   * @param outgoing triples to check for ClosedShapeViolation
   * @param regexEngine engine to use to test regular triple expression
   * @private
   */
  protected * tryPartition(
      t2tc: Map<Quad, TripleConstraint>, focus: RdfJsTerm, shape: Shape, ctx: ShapeExprValidationContext,
      extendsTCs: TripleConstraint[], tc2exts: Map<TripleConstraint, number[]>, matchedExtras: Quad[],
      tripleConstraints: TripleConstraint[], t2tcErrors: TC2TResult,
      outgoing: Quad[], regexEngine: ValidatorRegexEngine | null,
      extendsResultCache: ExtendsResultCache = new Map()
  ) {
    const tc2ts: ConstraintToTripleResults = new MapArray<TripleConstraint, TripleResult>();
    tripleConstraints.forEach(tc => tc2ts.empty(tc))

    const usedTriples: Quad[] = [];
    const unexpectedTriples: Quad[] = [];
    const extendsToTriples: Quad[][] = _seq((shape.extends || []).length).map(() => []);
    t2tc.forEach((tripleConstraint, triple) => {
      if (extendsTCs.indexOf(tripleConstraint) !== -1) {
        // allocate to EXTENDS
        for (let extNo of tc2exts.get(tripleConstraint)!) {
          // allocated to multiple extends if diamond inheritance
          extendsToTriples[extNo].push(triple);
        }
      } else {
        // allocate to local shape
        tc2ts.add(tripleConstraint, {triple: triple, res: t2tcErrors.get(tripleConstraint, triple)!});
      }
    });

    // usedTriples are returned to be passed to a SemActHandler
    outgoing.forEach(triple => {
      if (!t2tc.has(triple) // didn't match anything
          && matchedExtras.indexOf(triple) === -1) // isn't in EXTRAs
        unexpectedTriples.push(triple);
      else
        usedTriples.push(triple);
    })

    const errors: error[] = [];

    // Triples not mapped to triple constraints are not allowed in closed shapes.
    // ctx.partitionClosed: this shape is an extension of a CLOSED shape, validated
    // against the partition allocated to it — triples the partition search assigned
    // here but this shape's match doesn't consume are unmatched in the extending
    // shape's closed neighborhood (e.g. allocated to an untaken OR disjunct).
    if ((shape.closed || ctx.partitionClosed) && unexpectedTriples.length > 0 && !this.options.ignoreClosed) {
      errors.push({
        type: "ClosedShapeViolation",
        unexpectedTriples: unexpectedTriples.map(q => {
          return {
            subject: rdfJsTerm2Ld(q.subject),
            predicate: rdfJsTerm2Ld(q.predicate),
            object: rdfJsTerm2Ld(q.object),
          };
        })
      });
    }

    let results: shapeExprTest | null = yield* this.testExtends(shape, focus, extendsToTriples, ctx, extendsResultCache);
    if (results === null || !("errors" in results)) {
      if (regexEngine !== null /* i.e. shape.expression !== undefined */) {
        // An action in the triple expression that can't answer yet fails
        // provisionally and leaves a promise; wait for them all and match
        // again, until a match finishes with every action answered.  Each
        // round can only find actions the last one didn't reach, so it ends.
        const mayDefer = !this.canFork() || this.semActHandler.hasIndexed();
        const before = mayDefer ? JSON.stringify(this.semActHandler.results) : null;
        let sub = regexEngine.match(focus, tc2ts, this.semActHandler, null);
        for (let waiting = this.semActHandler.takePending(); waiting.length > 0;
             waiting = this.semActHandler.takePending()) {
          if (before !== null)
            restoreInPlace(this.semActHandler.results, JSON.parse(before));
          yield {settle: waiting};
          sub = regexEngine.match(focus, tc2ts, this.semActHandler, null);
        }
        if (!("errors" in sub) && results) {
          results = {type: "ExtendedResults", extensions: results, local: sub};
        } else {
          results = sub;
        }
      } else if (results) { // constructs { ExtendedResults, extensions: { ExtensionResults ... } with no local: { ... } }
        results = {type: "ExtendedResults", extensions: results}; // TODO: keep that redundant nesting for consistency?
      }
    }
    // TODO: what if results is a TypedError (i.e. not a container of further errors)?
    if (results !== null && (results as NestedFailure).errors !== undefined) {
      // An Alternatives is one error saying "any of these": spreading its
      // children into this list would turn a choice into a conjunction,
      // which is how "either an :a or a :b" came to be read as needing both.
      if ((results as any).type === "Alternatives")
        errors.push(results as unknown as error);
      else
        Array.prototype.push.apply(errors, (results as NestedFailure).errors);
    }
    return {errors, triples: usedTriples, results};
  }

  /**
   * Which graph each constraint of a shape speaks of (doc/graphs-tterms.md):
   * the current graph, unless GRAPH stands before its property -- then
   * graph(e, G, n) for this focus node, or nothing where the node names no
   * graph ("the triple constraint does not match").
   */
  protected constraintGraphs (tripleConstraints: TripleConstraint[], focus: RdfJsTerm | null, ctx: ShapeExprValidationContext): ConstraintGraphs {
    const plainTC = (tc: any) => tc.graph === undefined && tc.contents === undefined && tc.asserted !== false
          && tc.reifiers === undefined && tc.graphs === undefined;
    // a partition's arcs may carry the marks of the shape that allocated it
    const plain = !ctx.subGraph && tripleConstraints.every(plainTC);
    if (plain || focus === null)
      return {plain, of: () => ctx.graph};
    const evaluated = new Map<TripleConstraint, GraphValue | null>();
    return {plain, of: (tc: TripleConstraint) => {
      if ((tc as any).graph === undefined)
        return ctx.graph;
      let value = evaluated.get(tc);
      if (value === undefined) {
        const graph = evalGraphExpr((tc as any).graph, ctx.graph, focus);
        evaluated.set(tc, value = isGraphError(graph) ? null : graph);
      }
      return value;
    }};
  }

  /**
   * The arcs a shape sees (doc/graphs-tterms.md, "Shapes"): every triple of
   * the node in the current graph -- these are what CLOSED closes over --
   * and, for each other graph a constraint names, the node's triples there
   * that a constraint of that graph *mentions* (has the property of, in
   * its direction).  The rest of what other graphs say about the node is
   * not this shape's business.  Beside them, the graph's own triples for
   * CONTAINS and the triples it mentions without holding for NONASSERTED.
   *
   * A triple that is in two graphs counts once in their union, and twice
   * -- once per graph -- when the shape speaks of the two separately.
   */
  protected arcsOf (whole: Neighborhood, focus: RdfJsTerm, tripleConstraints: TripleConstraint[],
                    graphs: ConstraintGraphs, ctx: ShapeExprValidationContext): Neighborhood {
    const current = ctx.graph;
    if (graphs.plain && (current.kind === "default" || current.kind === "named")) {
      // the common case, and all of it for data with no named graphs
      const name = current.kind === "default" ? "" : current.key;
      const here = (q: Quad) => nameKey(q.graph) === name;
      return {outgoing: whole.outgoing.filter(here), incoming: whole.incoming.filter(here)};
    }

    interface Mentions { graph: GraphValue, out: Set<string>, in: Set<string>, contents: boolean, nonAsserted: {out: Set<string>, in: Set<string>} }
    const mentions = new Map<string, Mentions>();
    for (const tc of tripleConstraints) {
      const graph = graphs.of(tc);
      if (graph === null)
        continue;
      let m = mentions.get(graph.key);
      if (m === undefined)
        mentions.set(graph.key, m = {graph, out: new Set(), in: new Set(), contents: false,
                                     nonAsserted: {out: new Set(), in: new Set()}});
      if ((tc as any).contents)
        m.contents = true;
      else
        ((tc as any).asserted === false ? m.nonAsserted : m)[tc.inverse ? "in" : "out"].add(tc.predicate);
    }

    const ret: Neighborhood = {outgoing: [], incoming: []};
    const read = (groups: Map<string, TripleGroup>, graph: GraphValue, properties: Set<string> | null, into: Quad[]) => {
      for (const group of groups.values())
        if ((properties === null || properties.has(group.quads[0].predicate.value)) && inGraph(graph, group.names))
          into.push(arcIn(group, graph));
    };
    const outgoing = groupTriples(whole.outgoing), incoming = groupTriples(whole.incoming);
    read(outgoing, current, null, ret.outgoing);
    read(incoming, current, null, ret.incoming);
    for (const m of mentions.values()) {
      if (m.graph.key !== current.key) {
        read(outgoing, m.graph, m.out, ret.outgoing);
        read(incoming, m.graph, m.in, ret.incoming);
      }
      if (m.contents)
        // "read CONTAINS as a property of the graph": its values are the
        // graph's triples, as triple terms
        for (const group of this.dataset().contents(m.graph))
          ret.outgoing.push(tagArc(
            ShExTerm.rdfJsQuad(focus, ShExTerm.rdfJsNamedNode(CONTAINS), tripleTermOf(group.quads[0])),
            {key: m.graph.key, kind: "content", graphNames: []}));
      if (m.nonAsserted.out.size > 0)
        this.dataset().nonAsserted(focus, false, m.graph)
          .filter(arc => m.nonAsserted.out.has(arc.predicate.value)).forEach(arc => ret.outgoing.push(arc));
      if (m.nonAsserted.in.size > 0)
        this.dataset().nonAsserted(focus, true, m.graph)
          .filter(arc => m.nonAsserted.in.has(arc.predicate.value)).forEach(arc => ret.incoming.push(arc));
    }
    return ret;
  }

  /**
   * What a matched triple must also have (doc/graphs-tterms.md, "IN"): the
   * reifiers its `{| … |}` blocks describe and the named graphs its IN
   * constraints describe.  One rule for both -- see assignCompanions.
   *
   * @param ctx already in the constraint's graph
   * @returns the reason the triple doesn't match the constraint, or null
   */
  protected * checkCompanions (triple: Quad, constraint: TripleConstraint, ctx: ShapeExprValidationContext): Resumable<object | null> {
    const tc = constraint as any;
    const _ShExValidator = this;
    function * unassignable (companions: RdfJsTerm[], slots: any[]): Resumable<any[] | null> {
      const fits: boolean[][] = [];
      const errors: any[] = [];
      for (const companion of companions) {
        const row: boolean[] = [];
        for (const slot of slots) {
          const sub = slot.shapeExpr === undefined ? null
                : yield* _ShExValidator.resumeShapeExpr(companion, slot.shapeExpr, ctx.followTripleConstraint());
          row.push(sub === null || !("errors" in sub));
          if (sub !== null && "errors" in sub)
            errors.push(sub);
        }
        fits.push(row);
      }
      return assignCompanions(fits, slots) === null ? errors : null;
    }

    if (tc.graphs !== undefined) {
      // the named graphs of the dataset that hold the triple
      const tag = arcTag(triple);
      const names = tag !== undefined ? tag.graphNames
            : triple.graph.termType === "DefaultGraph" ? [] : [triple.graph];
      const errors = yield* unassignable(names, tc.graphs);
      if (errors !== null)
        return {type: "GraphNameConstraintViolation", graphs: names.map(rdfJsTerm2Ld), constraints: tc.graphs, errors};
    }
    if (tc.reifiers !== undefined) {
      // the reifiers of the triple in the current graph: what is said of
      // its triple term there, one rdf:reifies away
      const about: Neighborhood = yield {point: tripleTermOf(triple), shapeLabel: ctx.label, shape: {type: "Shape"} as Shape};
      const reifiers = [...groupTriples(about.incoming.filter(q => q.predicate.value === RDF_REIFIES)).values()]
            .filter(group => inGraph(ctx.graph, group.names)).map(group => group.quads[0].subject);
      const errors = yield* unassignable(reifiers, tc.reifiers);
      if (errors !== null)
        return {type: "ReifierConstraintViolation", reifiers: reifiers.map(rdfJsTerm2Ld), constraints: tc.reifiers, errors};
    }
    return null;
  }

  /**
   * For each TripleConstraint TC, for each triple T | T.p === TC.p, get the result of testing the value constraint.
   * @param constraintList - list of TripleConstraint
   * @param neighborhood - list of Quad
   * @param ctx - evaluation context
   */
  protected * matchByPredicate(constraintList: TripleConstraint[], neighborhood: Neighborhood, ctx: ShapeExprValidationContext,
                               graphs: ConstraintGraphs = this.constraintGraphs(constraintList, null, ctx)): Resumable<ByPredicateResult> {
    const _ShExValidator = this;
    const outgoing = indexNeighborhood(neighborhood.outgoing);
    const incoming = indexNeighborhood(neighborhood.incoming);
    const init: ByPredicateResult = { t2tcErrors: new Map(), tc2TResults: new MapMap(), t2tcs:new MapArray() };
    [neighborhood.outgoing, neighborhood.incoming].forEach(quads =>
        quads.forEach(triple =>
            init.t2tcs.data.set(triple, [])
        )
    );
    // a loop rather than a reduce: this is where the value expressions are
    // checked, so it is where a validation reaches the *next* nodes -- and
    // `yield*` can't cross a callback
    const ret = init;
    for (const constraint of constraintList) {

      // subject and object depend on direction of constraint.
      const index = constraint.inverse ? incoming : outgoing;

      // get triples matching predicate
      const matchPredicate = index.byPredicate.get(predicateOf(constraint)) ||
            []; // empty list when no triple matches that constraint

      // doc/graphs-tterms.md: a constraint matches only the arcs of its
      // graph, and only its kind of arc -- a graph's triples for CONTAINS,
      // mentioned-but-not-held triples for NONASSERTED.  An arc with no tag
      // is an ordinary arc of the current graph.
      const graph = graphs.of(constraint);
      const kind = (constraint as any).contents ? "content"
            : (constraint as any).asserted === false ? "nonasserted" : undefined;
      const inGraph = graph === null ? []
            : graphs.plain ? matchPredicate
            : matchPredicate.filter(q => {
              const tag = arcTag(q);
              return (tag === undefined ? ctx.graph.key : tag.key) === graph.key
                && (tag === undefined ? undefined : tag.kind) === kind;
            });

      // strip to triples matching value constraints (apart from @<someShape>)
      const matchConstraints = yield* _ShExValidator.triplesMatchingShapeExpr(inGraph, constraint, ctx, graph || ctx.graph);

      matchConstraints.hits.forEach(function (evidence) {
        ret.t2tcs.add(evidence.triple, constraint);
        ret.tc2TResults.set(constraint, evidence.triple, evidence.sub);
      });
      matchConstraints.misses.forEach(function (evidence) {
        ret.t2tcErrors.set(evidence.triple, {constraint: constraint, errors: evidence.sub});
      });
    }
    return ret;
  }

  protected whatsMissing (t2tcs: T2TCs, misses: T2TCErrors, extras: string[]): WhatsMissingResult {
    const matchedExtras: Quad[] = []; // triples accounted for by EXTRA
    const missErrors = t2tcs.reduce<error[]>((ret, t, constraints) => {
      if (constraints.length === 0 &&   // matches no constraints
          misses.has(t)) {   // predicate matched some constraint(s)
        if (extras.indexOf(t.predicate.value) !== -1) {
          matchedExtras.push(t);
        } else {                        // not declared extra
          ret.push({             // so it's a missing triple.
            type: "TypeMismatch",
            triple: {type: "TestedTriple", subject: rdfJsTerm2Ld(t.subject), predicate: rdfJsTerm2Ld(t.predicate), object: rdfJsTerm2Ld(t.object)},
            constraint: misses.get(t)!.constraint,
            errors: misses.get(t)!.errors
          });
        }
      }
      return ret;
    }, []);
    return {missErrors, matchedExtras}
  }

  addShapeAttributes (shape: Shape, ret: shapeExprTest): shapeExprTest {
    if (shape.annotations !== undefined)
      { // @ts-ignore TODO: where can annotations appear in results?
        ret.annotations = shape.annotations;
      }
    return ret;
  }

  * testExtends(expr: Shape, focus: RdfJsTerm, extendsToTriples: Quad[][], ctx: ShapeExprValidationContext,
              extendsResultCache: ExtendsResultCache = new Map()) {
    if (expr.extends === undefined)
      return null;
    const passes = [];
    const errors = [];
    for (let eNo = 0; eNo < expr.extends.length; ++eNo) {
      const extend = expr.extends[eNo];
      const subgraph = new TrivialNeighborhood(null); // These triples were tracked earlier.
      // Direction matters: a triple the base shape matched with an inverse
      // constraint (^p) has the focus as its object and must land in the
      // subgraph's *incoming* arcs. Filing every allocation as outgoing hid
      // inverse arcs from an extended shape's inverse triple constraints, so
      // e.g. `<B> { ^<p2> . } <A> EXTENDS @<B> { ^<p1> . }` wrongly reported a
      // missing <p2> (a reflexive triple, focus on both ends, lands in both).
      const focusStr = ShExTerm.rdfJsTerm2Turtle(focus);
      extendsToTriples[eNo].forEach(t => {
        if (ShExTerm.rdfJsTerm2Turtle(t.subject) === focusStr)
          subgraph.addOutgoingTriples([t]);
        if (ShExTerm.rdfJsTerm2Turtle(t.object) === focusStr)
          subgraph.addIncomingTriples([t]);
      });

      // The same extension tested against the same subgraph in an earlier partition is
      // not repeated: the first result was named; later ones reference it.
      const cacheKey = eNo + "|" + extendsToTriples[eNo]
          .map(q => `${ShExTerm.rdfJsTerm2Turtle(q.subject)} ${ShExTerm.rdfJsTerm2Turtle(q.predicate)} ${ShExTerm.rdfJsTerm2Turtle(q.object)}`)
          .sort().join("|");
      const known = extendsResultCache.get(cacheKey);
      if (known !== undefined) {
        const reference = {type: "ResultReference", ref: known.name} as any as shapeExprTest;
        if (known.failed)
          errors.push(reference);
        else
          passes.push(reference);
        continue;
      }

      // new context with subgraph; closedness propagates through the inheritance
      // chain so an ancestor's ancestors must consume their allocations too
      ctx = ctx.checkExtendsPartition(subgraph, expr.closed === true || ctx.partitionClosed);
      const sub = yield* this.resumeShapeExpr(focus, extend, ctx);
      // Name the result <focus node><ShExPath>: the part after the focus is a ShExPath
      // (shape-path-core) expression addressing the extension — a labeled extension by
      // its shape-declaration selector "@<label>", an inline shapeExpr by a step into
      // the extending shape's EXTENDS list, "@<label>/extends/*[i]". (A ShExPath array
      // is an item of its own and "[i]" filters the node set the item is in, so
      // "extends" is the list, "/*" steps into it and "[i]" picks one out; "extends[i]"
      // would be the list again.) Only when the same name recurs (same node and
      // extension against a different subgraph) is "#2", "#3", … appended.
      const asShapePath = (label: string) => label.startsWith("_:") ? "@" + label : "@<" + label + ">";
      const shapePath = typeof extend === "string"
          ? asShapePath(extend)
          : `${typeof ctx.label === "string" ? asShapePath(ctx.label) : "@START"}/extends/*[${eNo}]`;
      const base = `${ShExTerm.rdfJsTerm2Turtle(focus)}${shapePath}`;
      const collisions = [...extendsResultCache.values()].filter(v => v.name === base || v.name.startsWith(base + "#")).length;
      const name = collisions === 0 ? base : `${base}#${collisions + 1}`;
      (sub as any).resultName = name;
      extendsResultCache.set(cacheKey, {name, failed: "errors" in sub, result: sub});
      if ("errors" in sub)
        errors.push(sub);
      else
        passes.push(sub);
    }
    if (errors.length > 0) {
      return { type: "ExtensionFailure", errors: errors };
    }
    return { type: "ExtensionResults", solutions: passes };
  }

  /** TripleConstraintsVisitor - walk shape's extends to get all
   * referenced triple constraints.
   *
   * @param {} labelToTcs: Map<shapeLabel, TripleConstraint[]>
   * @returns { extendsTCs: [[TripleConstraint]], localTCs: [TripleConstraint] }
   */
  TripleConstraintsVisitor (labelToTcs: { [id: string]: ShExJ.TripleConstraint[] }) {
    const _ShExValidator = this;
    const visitor = new ShExVisitor(labelToTcs);

    function emptyShapeExpr () { return []; }

    visitor.visitShapeDecl = function (decl: ShapeDecl, _min: number, _max: number) {
      // A decl already walked is answered with the same Ref this returns
      // below, and not walked again.  It is the memo the old comment here
      // asked for ("uncomment cache for production"), but it is first a
      // termination condition: references can lead back to where they
      // started -- FHIR's <Resource> is an OR over every shape, and those
      // shapes EXTEND <DomainResource>, which leads back to <Resource> --
      // and without this the walk recurses until the stack gives out.
      // The entry goes in *before* the walk so a cycle meets it on the way
      // round rather than after.
      if (decl.id in labelToTcs)
        return [{ type: "Ref", ref: decl.id }];
      labelToTcs[decl.id] = emptyShapeExpr();
      labelToTcs[decl.id] = decl.shapeExpr
          ? visitor.visitShapeExpr(decl.shapeExpr, 1, 1)
          : emptyShapeExpr();
      return [{ type: "Ref", ref: decl.id }];
    }
    // doc/graphs-tterms.md: "A shape with GRAPH before it cannot be a
    // base": the base and the extension share one node's arcs, and GRAPH
    // would hand the base another graph's
    const graphless = visitor as any;
    graphless.visitShapeGraph = function (_shapeExpr: any, _min: number, _max: number) {
      throw Error("a shape with GRAPH before it cannot be extended (EXTENDS shares the arcs of one graph)");
    };
    graphless.visitTripleTermConstraint = function (_shapeExpr: any, _min: number, _max: number) {
      return emptyShapeExpr();
    };
    visitor.visitShapeOr = function (shapeExpr: ShapeOr, _min: number, max: number) {
      return shapeExpr.shapeExprs.reduce(
        (acc, disjunct) => acc.concat(this.visitShapeExpr(disjunct, 0, max))
        , emptyShapeExpr()
      );
    }

    visitor.visitShapeAnd = function (shapeExpr: ShapeAnd, min: number, max: number) {
      const seen = new Set();
      return shapeExpr.shapeExprs.reduce<TripleConstraint[]>((acc, disjunct) => {
        this.visitShapeExpr(disjunct, min, max).forEach((tc: TripleConstraint) => {
          const key = `${tc.min} ${tc.max} ${tc.predicate}`;
          if (!seen.has(key)) {
            seen.add(key);
            acc.push(tc);
          }
        });
        return acc;
      }, []);
    }

    // A negated shape expression is a filter over the triples allocated to the
    // extension, never a sink for them: triple constraints under NOT receive no
    // partition assignments (they would make the negation satisfy itself), so a
    // NOT conjunct contributes no triple constraints, like a NodeConstraint.
    // The negation itself is still evaluated when the extension is validated
    // against its subgraph.
    visitor.visitShapeNot = emptyShapeExpr;

    visitor.visitShapeExternal = emptyShapeExpr

    visitor.visitNodeConstraint = emptyShapeExpr;

    // Override visitShapeRef to follow references.
    // tests: Extend3G-pass, vitals-RESTRICTS-pass_lie-Vital...
    visitor.visitShapeRef = function (shapeLabel: string, min: number, max: number) {
      return visitor.visitShapeDecl(_ShExValidator.lookupShape(shapeLabel), min, max);
    };

    visitor.visitShape = function (shape: Shape, min: number, max: number) {
      const { extendsTCs, localTCs } = shapePieces(shape, min, max);
      return extendsTCs.flat().concat(localTCs);
    }
    // Visit shape's EXTENDS and expression.
    function shapePieces (shape: Shape, min: number, max: number): {
      extendsTCs: RefsAndTCsForShapesExtensions ;
      localTCs: TripleConstraint[];
    } {
      const extendsTCs = shape.extends !== undefined
            ? shape.extends.map(ext => visitor.visitShapeExpr(ext, min, max))
            : [];
      const localTCs = shape.expression === undefined
            ? []
            : visitor.visitExpression(shape.expression, min, max);
      return { extendsTCs, localTCs };
    }

    function getAllTripleConstraints (shape: Shape) {
      const { extendsTCs: extendsTcOrRefsz, localTCs } = shapePieces(shape, 1, 1);
      const tcs: TripleConstraint[] = [];
      const tc2exts: Map<TripleConstraint, number[]> = new Map();
      extendsTcOrRefsz.map((tcOrRefs, ord) => flattenExtends(tcOrRefs, ord));
      return { extendsTCs: tcs, tc2exts, localTCs };

      // `walked` is per top-level extension (per ord): a ref reached twice
      // contributes the triple constraints it contributed the first time --
      // add() dedupes them by identity anyway -- and where the refs form a
      // cycle, following it again never returns.  Fresh per call, so two
      // extensions don't hide each other's references from one another.
      function flattenExtends (tcOrRefs: RefsAndTCsForOneExtension, ord: number,
                               walked: Set<string> = new Set()) {
        return tcOrRefs.forEach(tcOrRef => {
          if (tcOrRef.type === "TripleConstraint") {
            add(tcOrRef); // as TC
          } else if (!walked.has(tcOrRef.ref)) {
            walked.add(tcOrRef.ref);
            const referent = labelToTcs[tcOrRef.ref];
            if (referent !== undefined)   // a label the walk hasn't reached
              flattenExtends(referent, ord, walked);
          }
        });
        function add (tc: TripleConstraint) {
          const idx = tcs.indexOf(tc);
          if (idx === -1) {
            // new TC
            tcs.push(tc);
            tc2exts.set(tc, [ord]);
          } else {
            // ref to TC already seen in this or earlier EXTENDS
            if (tc2exts.get(tc)!.indexOf(ord) === -1) {
              // not yet included in this EXTENDS
              tc2exts.get(tc)!.push(ord);
            }
          }
        }
      }
    }
    // tripleExprs return list of TripleConstraints

    function n (l: number, expr: OneOf | EachOf) {
      if (expr.min === undefined) return l;
      return l * expr.min;
    }

    function x (l: number, expr: OneOf | EachOf) {
      if (expr.max === undefined) return l;
      if (l === -1 || expr.max === -1) return -1;
      return l * expr.max;
    }

    function and<T> (tes: T[][]): T[] {
      return Array.prototype.concat.apply([], tes);
    }

    // Any TC inside a OneOf implicitly has a min cardinality of 0.
    visitor.visitOneOf = function (expr: OneOf, _outerMin: number, outerMax: number) {
      return and(expr.expressions.map(nested => visitor.visitTripleExpr(nested, 0, x(outerMax, expr))))
    }

    visitor.visitEachOf = function (expr: EachOf, outerMin: number, outerMax: number) {
      return and(expr.expressions.map(nested => visitor.visitTripleExpr(nested, n(outerMin, expr), x(outerMax, expr))))
    }

    visitor.visitInclusion = function (inclusion: string, outerMin: number, outerMax: number) {
      return visitor.visitTripleExpr(_ShExValidator.index.tripleExprs[inclusion], outerMin, outerMax);
    }

    // Synthesize a TripleConstraint with the implicit cardinality.
    visitor.visitTripleConstraint = function (expr: TripleConstraint, _outerMin: number, _outerMax: number) {
      return [expr];
      /* eval-threaded-n-err counts on t2tcs.indexOf(expr) so we can't optimize with:
         const ret = JSON.parse(JSON.stringify(expr));
         ret.min = n(outerMin, expr);
         ret.max = x(outerMax, expr);
         return [ret];
      */
    };

    return {getAllTripleConstraints};
  }

  * triplesMatchingShapeExpr(triples: Quad[], constraint: TripleConstraint, ctx: ShapeExprValidationContext,
                             graph: GraphValue = ctx.graph): Resumable<TriplesMatching> {
    const _ShExValidator = this;
    const misses: TriplesMatchingMiss[] = [];
    const hits: TriplesMatchingHit[] = [];
    // doc/graphs-tterms.md: the value, the reifiers and IN are checked with
    // the constraint's graph as the current graph
    const companions = (constraint as any).reifiers !== undefined || (constraint as any).graphs !== undefined;

    // Every triple here is checked against the same value expression, and
    // nothing one of them does is visible to another -- *unless* a semantic
    // action is handled, in which case each iteration snapshots and rolls
    // back shared results below, and the order is part of the meaning.
    // Where they are independent, hand them over as a fork so a driver can
    // run them together and fetch what they all want in one go.  This is
    // the only place a validation reaches sideways rather than downwards,
    // so it is the only place worth forking.
    if (this.canFork() && triples.length > 1 && constraint.valueExpr !== undefined
        && !companions // each triple's reifiers and graphs are looked at in turn
        && !(typeof constraint.valueExpr === "object" && constraint.valueExpr.type === "NodeConstraint")) {
      const subs = (yield {fork: triples.map(triple =>
        this.resumeShapeExpr(constraint.inverse ? triple.subject : triple.object,
                             constraint.valueExpr!, ctx.forkTripleConstraint(graph)))}) as shapeExprTest[];
      subs.forEach((sub, i) => {
        if ((sub as NestedFailure).errors === undefined)
          hits.push(new TriplesMatchingHit(triples[i], sub));
        else
          misses.push(new TriplesMatchingMiss(triples[i], sub));
      });
      return new TriplesMatching(hits, misses);
    }

    for (const triple of triples) {
      const value = constraint.inverse ? triple.subject : triple.object;
      const oldBindings = JSON.parse(JSON.stringify(_ShExValidator.semActHandler.results));
      // what this triple must also have: reifiers, graphs that hold it
      const unaccompanied = companions
            ? yield* _ShExValidator.checkCompanions(triple, constraint, ctx.followTripleConstraint(graph))
            : null;
      if (unaccompanied !== null)
        misses.push(new TriplesMatchingMiss(triple, {
          type: "Failure", node: rdfJsTerm2Ld(value), shape: ctx.label, errors: [unaccompanied],
        } as any));
      else if (constraint.valueExpr === undefined)
        hits.push(new TriplesMatchingNoValueConstraint(triple));
      else {
        ctx = ctx.followTripleConstraint(graph);
        // A NodeConstraint is a leaf: it looks at the value and nothing else,
        // so it can never reach a fetch and needs no generator -- unless it
        // carries a semantic action, which might have to be waited for.  This is the
        // innermost, most frequent call in a validation -- once per triple per
        // constraint -- and in FHIR most of them are exactly this, a datatype
        // or a value set on fhir:v.
        const sub: shapeExprTest = typeof constraint.valueExpr === "object"
              && constraint.valueExpr.type === "NodeConstraint"
          ? (_ShExValidator.semActHandler.semActsFor(constraint.valueExpr) === undefined
             ? _ShExValidator.testNodeConstraint(value, constraint.valueExpr, ctx)
             : yield* _ShExValidator.resumeNodeConstraint(value, constraint.valueExpr, ctx))
          : yield* _ShExValidator.resumeShapeExpr(value, constraint.valueExpr, ctx);
        if ((sub as NestedFailure).errors === undefined) { // TODO: improve typing to cast isn't necessary
          hits.push(new TriplesMatchingHit(triple, sub));
        } else /* !! if (!hits.find(h => h.triple === triple)) */ {
          _ShExValidator.semActHandler.results = JSON.parse(JSON.stringify(oldBindings));
          misses.push(new TriplesMatchingMiss(triple, sub));
        }
      }
    }
    return new TriplesMatching(hits, misses);
  }

  /* validateNodeConstraint - return whether the value matches the value
   * expression without checking shape references.
   */
  validateNodeConstraint(focus: RdfJsTerm, nc: NodeConstraint, ctx: ShapeExprValidationContext): shapeExprTest {
    return driveSync(this.resumeNodeConstraint(focus, nc, ctx), this.db);
  }

  /** validateNodeConstraint, able to wait for a semantic action that can't
   * answer yet.  Only an action can make it wait: without one, the
   * generator finishes on its first step. */
  * resumeNodeConstraint(focus: RdfJsTerm, nc: NodeConstraint, ctx: ShapeExprValidationContext): Resumable<shapeExprTest> {
    return yield* this.evaluateShapeExprSemActs(this.testNodeConstraint(focus, nc, ctx), nc, focus, ctx.label);
  }

  /** the node constraint alone, without its semantic actions */
  protected testNodeConstraint(focus: RdfJsTerm, nc: NodeConstraint, ctx: ShapeExprValidationContext): shapeExprTest {
    const errors: any[] = [];
    /**
     * Why a node didn't satisfy this constraint: a leaf saying what failed,
     * and the English that used to be all of it.  Called either way --
     * `validationError("...")` for the cases with nothing worth typing, or
     * with a leaf first (see shex-xsd's ValidationError, and
     * doc/error-reporting.md F3).
     */
    function validationError (leafOrText: object | string, ...s: string[]): boolean {
      const leaf = typeof leafOrText === "string" ? {} : leafOrText;
      const said = (typeof leafOrText === "string" ? [leafOrText] : []).concat(s).join("");
      errors.push(Object.assign({type: "NodeConstraintDetail"}, leaf, {message: said}));
      return false;
    }

    if (nc.nodeKind !== undefined) {
      if (["iri", "bnode", "literal", "nonliteral", "tripleterm"].indexOf(nc.nodeKind) === -1) {
        validationError(`unknown node kind '${nc.nodeKind}'`);
      }
      if (focus.termType === "Quad") { // doc/triple-terms.md: TRIPLE matches
        // only triple terms; every other kind (nonliteral included, which
        // has always meant iri-or-bnode) refuses them
        if ((nc.nodeKind as string) !== "tripleterm") {
          validationError({type: "NodeKindMismatch", expected: nc.nodeKind, actual: "tripleterm"},
                          `triple term found when ${nc.nodeKind} expected`);
        }
      } else if ((nc.nodeKind as string) === "tripleterm") {
        validationError({type: "NodeKindMismatch", expected: nc.nodeKind, actual: focus.termType.toLowerCase()},
                        `${focus.termType} found when triple term expected`);
      } else if (focus.termType === "BlankNode") {
        if (nc.nodeKind === "iri" || nc.nodeKind === "literal") {
          validationError({type: "NodeKindMismatch", expected: nc.nodeKind, actual: "bnode"},
                          `blank node found when ${nc.nodeKind} expected`);
        }
      } else if (focus.termType === "Literal") {
        if (nc.nodeKind !== "literal") {
          validationError({type: "NodeKindMismatch", expected: nc.nodeKind, actual: "literal"},
                          `literal found when ${nc.nodeKind} expected`);
        }
      } else if (nc.nodeKind === "bnode" || nc.nodeKind === "literal") {
        validationError({type: "NodeKindMismatch", expected: nc.nodeKind, actual: "iri"},
                        `iri found when ${nc.nodeKind} expected`);
      }
    }

    if (nc.datatype  && nc.values) validationError("found both datatype and values in " + nc);

    if (nc.values !== undefined) {
      if (!nc.values.some(valueSetValue => testValueSetValue(valueSetValue, focus))) {
        validationError({type: "ValueSetMismatch", values: nc.values, actual: rdfJsTerm2Ld(focus)},
                        `value ${(focus.value)} not found in set ${JSON.stringify(nc.values)}`);
      }
    }

    const numeric = getNumericDatatype(focus);

    if (nc.datatype !== undefined) {
      testKnownTypes(focus, validationError, rdfJsTerm2Ld, nc.datatype, numeric, focus.value);
    }

    testFacets(nc, focus.value, validationError, numeric);

    const ncRet: shapeExprTest = Object.assign({}, {
      type: null,
      node: rdfJsTerm2Ld(focus)
    }, (ctx.label ? {shape: ctx.label} : {}), {shapeExpr: nc});
    Object.assign(
      ncRet,
      errors.length > 0
        ? {type: "NodeConstraintViolation", errors: errors} as NodeConstraintViolation
      : {type: "NodeConstraintTest",} as NodeConstraintTest
    );
    return ncRet;
  }
}

function testLanguageStem(typedValue: string, stem: string) {
  const trail = typedValue.substring(stem.length);
  return (typedValue !== "" && typedValue.startsWith(stem) && (stem === "" || trail === "" || trail[0] === "-"));
}

function valueInExclusions(exclusions: Array<IRIREF | IriStem | ObjectLiteral | LiteralStem | Language | LanguageStem>, value: string): boolean {
  return exclusions.some(exclusion => {
    if (typeof exclusion === "string") { // Iri
      return (value === exclusion)
    } else if (typeof exclusion === "object" // Literal
        && exclusion.type !== undefined
        && !exclusion.type.match(/^(?:Iri|Literal|Language)(?:Stem(?:Range)?)?$/)) {
      return (value === (exclusion as ObjectLiteral).value)
    } else {
      const valueConstraint = exclusion as IriStem | LiteralStem | Language | LanguageStem;
      switch (valueConstraint.type) {
          // "Iri" covered above
        case "IriStem":
          return (value.startsWith(valueConstraint.stem));
          // "Literal" covered above
        case "LiteralStem":
          return (value.startsWith(valueConstraint.stem));
        case "Language":
          return (value === valueConstraint.languageTag);
        case "LanguageStem":
          return testLanguageStem(value, valueConstraint.stem);
      }
    }
    return false;
  })
}

function testValueSetValue(valueSetValueP: string | ObjectLiteral | IriStem | IriStemRange | LiteralStem | LiteralStemRange | Language | LanguageStem | LanguageStemRange, value: RdfJsTerm) {
  if (typeof valueSetValueP === "string") { // Iri
    return (value.termType === "NamedNode" && value.value === valueSetValueP);
  } else if (typeof valueSetValueP === "object" // Literal
      && (valueSetValueP.type === undefined
          || !valueSetValueP.type.match(/^(?:Iri|Literal|Language)(?:Stem(?:Range)?)?$/))) {
    if (value.termType !== "Literal") {
      return false;
    } else {
      const vsValueLiteral = valueSetValueP as ObjectLiteral;
      const valLiteral = value as RdfJsLiteral;
      return (value.value === vsValueLiteral.value
          && (vsValueLiteral.language === undefined || vsValueLiteral.language === valLiteral.language)
          && (vsValueLiteral.type === undefined || vsValueLiteral.type === valLiteral.datatype.value));
    }
  } else {
    // Do a little dance to rule out ObjectLiteral and IRIREF
    const valueSetValue = valueSetValueP as IriStem | IriStemRange | LiteralStem | LiteralStemRange | Language | LanguageStem | LanguageStemRange
    switch (valueSetValue.type) {
        // "Iri" covered above
      case "IriStem":
        if (value.termType !== "NamedNode") return false;
        return (value.value.startsWith(valueSetValue.stem));
      case "IriStemRange":
        if (value.termType !== "NamedNode") return false;
        if (typeof valueSetValue.stem === "string" && !value.value.startsWith(valueSetValue.stem))
          return false;
        return (!valueInExclusions(valueSetValue.exclusions, value.value));
        // "Literal" covered above
      case "LiteralStem":
        if (value.termType !== "Literal") return false;
        return (value.value.startsWith(valueSetValue.stem));
      case "LiteralStemRange":
        if (value.termType !== "Literal") return false;
        if (typeof valueSetValue.stem === "string" && !value.value.startsWith(valueSetValue.stem as string))
          return false;
        return (!valueInExclusions(valueSetValue.exclusions, value.value));
      case "Language":
        if (value.termType !== "Literal") return false;
        return (value.language === valueSetValue.languageTag);
      case "LanguageStem":
        if (value.termType !== "Literal") return false;
        return testLanguageStem(value.language, valueSetValue.stem);
      case "LanguageStemRange":
        if (value.termType !== "Literal") return false;
        if (typeof valueSetValue.stem === "string" && !testLanguageStem(value.language, valueSetValue.stem))
          return false;
        return (!valueInExclusions(valueSetValue.exclusions, value.language));
    }
  }
}

const NoTripleConstraint = Symbol('NO_TRIPLE_CONSTRAINT');

/** Explore permutations of mapping from Triples to TripleConstraints
 * documented using test ExtendsRepeatedP-pass
 */
class TripleToTripleConstraints {
  private extendsTCs: TripleConstraint[];
  private tc2exts: Map<TripleConstraint, number[]>;
  private subgraphCache: Map<string, boolean>;
  private crossProduct: { next: () => (boolean); get: () => T2TcPartition; };
  private uniqueTCs: TripleConstraint[] = [];
  /**
   *
   * @param constraintList mapping from Triple to possible TripleConstraints, e.g. [
   *      [0,2,4], # try T0 against TC0, TC2, TC4
   *      [0,2,4], # try T1 against same
   *      [0,2,4], # try T2 against same
   *      [1,3]    # try T3 against TC1, TC3
   *   ]
   * @param extendsTCs how many TCs are in EXTENDS,
   *   e.g. 4 says that TCs 0-3 are assigned to some EXTENDS; only TC4 is "local".
   * @param tc2exts which TripleConstraints came from which EXTENDS, e.g. [
   *     [0], # TC0 is assignable to EXTENDS 0
   *     [0], # TC1 is assignable to EXTENDS 0
   *     [0], # TC2 is assignable to EXTENDS 0
   *     [0], # TC3 is assignable to EXTENDS 0
   *   ]
   */
  constructor (constraintList: T2TCs, extendsTCs: TripleConstraint[], tc2exts:Map<TripleConstraint, number[]>) {
    this.extendsTCs = extendsTCs; this.tc2exts = tc2exts;
    this.subgraphCache = new Map();
    this.crossProduct = CrossProduct<Quad, TripleConstraint, typeof NoTripleConstraint>(constraintList, NoTripleConstraint);
  }

  /**
   * Find next mapping of Triples to TripleConstraints.
   * Exclude any that differ only in an irrelevant order difference in assignment to EXTENDS.
   * @returns {(Quad | null}
   */
  next (): T2TcPartition | null {
    while (this.crossProduct.next()) {
      /* t2tc - array mapping neighborhood index to TripleConstraint
       * CrossProduct counts through t2tcs from the right:
       *   [ 0, 0, 0, 1 ] # first call
       *   [ 0, 0, 0, 3 ] # second call
       *   [ 0, 0, 2, 1 ] # third call
       *   [ 0, 0, 2, 3 ] # fourth call
       *   [ 0, 0, 4, 1 ] # fifth call
       *   [ 0, 2, 0, 1 ] # sixth call...
       */
      const t2tc = this.crossProduct.get(); // [0,1,0,3] mapping from triple to constraint
      // if (DBG_gonnaMatch (t2tc, fromDB, t2tcs)) debugger;

      /* If this permutation repeats the same assignments to EXTENDS parents, continue to next permutation.
         Test extends-abstract-multi-empty_fail-Ref1ExtraP includes e.g. "_-L4-E0-E0-E0-_" from:
         t2tc: [ NoTripleConstraint, 4, 2, 1, 3, NoTripleConstraint ]
         tc2exts: [[0], [0], [0], [0]] (All four TCs assignable to first EXTENDS.)
      */
      const subgraphKey = [...t2tc.entries()].map(([_triple, tripleConstraint]) =>
        this.extendsTCs.indexOf(tripleConstraint) !== -1
          ? '' + this.tc2exts.get(tripleConstraint)!.map(eNo => 'E' + eNo)
          : 'L' + this.getUniqueTcNo(tripleConstraint)
      ).join('-')

      if (!this.subgraphCache.has(subgraphKey)) {
        this.subgraphCache.set(subgraphKey, true);
        return t2tc;
      }
    }
    return null;
  }

  private getUniqueTcNo(tripleConstraint: TripleConstraint) {
    let idx = this.uniqueTCs.indexOf(tripleConstraint);
    if (idx === -1) {
      idx = this.uniqueTCs.length;
      this.uniqueTCs.push(tripleConstraint);
    }
    return idx;
  }
}

/**
 * Create a cross-product iterator that walks through all permutations of assigning a set of keys to one of their associated values.
 *
 * started from http://stackoverflow.com/questions/9422386/lazy-cartesian-product-of-arrays-arbitrary-nested-loops
 * TODO: make NoConstraint be part of CrossProduct rather than an externally-supplied value.
 *
 * @param sets Map from key to array of values
 * @param emptyValue a term that won't appear in the values that can be used for internal logic
 * @constructor
 */
function CrossProduct<KEY, LISTELT, EMPTY_VALUE>(sets: MapArray<KEY, LISTELT>, emptyValue: EMPTY_VALUE) {
  const n = sets.length, carets: number[] = [];
  const keys = [...sets.keys];
  let args: (LISTELT | EMPTY_VALUE)[] | null = null;

  function init() {
    args = [];
    for (let i = 0; i < n; i++) {
      carets[i] = 0;
      args[i] = sets.get(keys[i])!.length > 0 ? sets.get(keys[i])![0] : emptyValue;
    }
  }

  function next() {

    // special case: crossProduct([]).next().next() returns false.
    if (args !== null && args.length === 0)
      return false;

    if (args === null) {
      init();
      return true;
    }
    let i = n - 1;
    carets[i]++;
    if (carets[i] < sets.get(keys[i])!.length) {
      args[i] = sets.get(keys[i])![carets[i]];
      return true;
    }
    while (carets[i] >= sets.get(keys[i])!.length) {
      if (i === 0) {
        return false;
      }
      carets[i] = 0;
      args[i] = sets.get(keys[i])!.length > 0 ? sets.get(keys[i])![0] : emptyValue;
      carets[--i]++;
    }
    args[i] = sets.get(keys[i])![carets[i]];
    return true;
  }

  return {
    next: next,
    // do: function (block, _context) { // old API
    //   return block.apply(_context, args);
    // },
    // new API because
    // https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Functions/arguments#Description
    // cautions about functions over arguments.
    get: function () {
      return args!.reduce<Map<KEY, LISTELT>>((acc, listElt, ord) => {
        if (listElt !== emptyValue)
          acc.set(keys[ord], listElt as LISTELT);
        return acc;
      }, new Map());
    }
  };
}

/* indexNeighborhood - index triples by predicate
 * returns: {
 *     byPredicate: Object: mapping from predicate to triples containing that
 *                  predicate.
 *
 *     candidates: [[1,3], [0,2]]: mapping from triple to the triple constraints
 *                 it matches.  It is initialized to []. Mappings that remain an
 *                 empty set indicate a triple which didn't matching anything in
 *                 the shape.
 *
 *     misses: list to receive value constraint failures.
 *   }
 */
function indexNeighborhood (triples: Quad[]): NeighborhoodIndex {
  return {
    byPredicate: triples.reduce(function (ret, t) {
      const p = t.predicate.value;
      if (!ret.has(p))
        ret.set(p, []);
      ret.get(p).push(t);

      return ret;
    }, new Map()),
    // candidates: _seq<number>(triples.length).map(function () {
    //   return [];
    // }),
    misses: []
  };
}

/* Return a list of n `undefined`s.
 *
 * Note that Array(n) on its own returns a "sparse array" so Array(n).map(f)
 * never calls f.
 * This doesn't work without both a fill and a map (‽):
 *   extendsToTriples: Quad[][] = Array((shape.extends || []).length).fill([]]).map(() => []);
 */
function _seq<T> (n: number): (T | undefined)[] {
  return Array.from(Array(n)); // ha ha ha, javascript, you suck.
}

/**
 * The same result with every `repairs` taken out of it, at any depth.
 *
 * Used where a failure is recorded as the reason something *succeeded* (a
 * satisfied ShapeNot), so the reader isn't handed instructions for undoing
 * the thing that just worked.  Both spellings go: a shape's nearest bag and
 * a homeless triple's `FeasibilityViolation.repairs`.
 */
function stripRepairs<T> (result: T): T {
  if (Array.isArray(result))
    return result.map(stripRepairs) as unknown as T;
  if (result === null || typeof result !== "object")
    return result;
  const proto = Object.getPrototypeOf(result);
  if (proto !== Object.prototype && proto !== null)
    return result;             // an RDF term or the like: leave it whole
  const out: {[key: string]: any} = {};
  // by key, not by entry: `repairs` is an accessor that computes on read, and
  // Object.entries would run it for every failure here only to throw the
  // answer away -- which is the whole thing this is trying not to do.
  for (const key of Object.keys(result))
    if (key !== "repairs")
      out[key] = stripRepairs((result as {[key: string]: any})[key]);
  return out as T;
}

/**
 * A property is either absent or present and wrong; a failure that says both
 * is asking the reader to resolve a contradiction.
 *
 * A `TripleConstraint` whose value expression rejects the one arc the node has
 * produces exactly that.  The arc is refuted on its value, so the matcher is
 * offered nothing to take and reports the property missing -- while the value
 * test's own complaint travels beside it, quoting the arc it just read:
 *
 *     <Patient2> doesn't satisfy <.../subject> @<PatientShape>: ...
 *     AND
 *     missing property <.../subject>
 *
 * The second sentence is false as it reads: `:subject` is right there in the
 * document, and a reader who trusts it goes looking for a triple to add.
 * What is true -- that no *conforming* `:subject` was found, and that the node
 * is one short -- is what the first sentence and `repairs` already say
 * ("to conform: add 1 <.../subject>"), so nothing is lost by dropping it.
 *
 * Only within one shape's own error list, and only for a predicate some
 * `TypeMismatch` beside it names: with no arc on that predicate at all there
 * is no mismatch to contradict it, and "missing" is then the whole story.
 */
function dropContradictedMisses (errors: error[]): error[] {
  const refuted = new Set<string>();
  for (const err of errors) {
    const e = err as unknown as {type?: string, constraint?: {predicate?: string}};
    if (e.type === "TypeMismatch" && e.constraint && typeof e.constraint.predicate === "string")
      refuted.add(e.constraint.predicate);
  }
  if (refuted.size === 0)
    return errors;
  return errors.filter(err => {
    const e = err as unknown as {type?: string, property?: string};
    return !(e.type === "MissingProperty" && typeof e.property === "string"
             && refuted.has(e.property));
  });
}

function runtimeError (... args: string[]): never {
  const errorStr = args.join("");
  const e = new Error(errorStr);
  if ("captureStackTrace" in Error) {
    Error.captureStackTrace(e, runtimeError);
  }
  throw e;
}
