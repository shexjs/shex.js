/** Repair a schema against reference data.
 *
 * Given a schema, a data source and nodes that ought to conform, propose
 * the smallest loosenings of the schema that would let them: a constraint
 * made optional, a value set widened, a group allowed to be absent, a
 * property the schema never mentions given a constraint.  Each proposal
 * says what in the data it rests on -- "0 of 20 nodes have this" reads
 * differently from "19 of 20" -- and is a text edit, so the author's
 * layout and comments survive.
 *
 * Proposals are applied a round at a time and the nodes validated again:
 * a node that fails for three reasons shows the second only once the
 * first is out of the way.  The result of each round is linted, and a
 * proposal that would make the schema worse by the linter's lights -- an
 * unsatisfiable expression, a reference to nothing -- is dropped.
 *
 * Two things it does only when asked.  `editImports`: a failure in a
 * shape the schema imports is repaired in the imported document, and the
 * changed documents come back beside the schema.  `tighten`: once the
 * nodes conform, what every one of them bears out is written in -- an
 * optional constraint every node has is required, `.` becomes the
 * datatype every value had -- under the same check, that no node that
 * conformed stops.
 *
 * And two ways of going about it differently.  `commentOut`: a value
 * expression a node doesn't fit is not widened but put in a comment, with
 * `.` in its place (`:p .` and then, in a block comment, `FIXME repair:
 * was xsd:integer`), and a cardinality that was changed says what it was,
 * so that everything repaired is something to search for and decide about.  `inlineImports`:
 * a failure in an imported shape is repaired in a copy of the shape
 * written where the schema refers to it; asked for both, the copy is what
 * is written, and `editImports` is left what the schema doesn't refer to.
 */

import {Observer, Deficit, Use, Shape, TripleExpr, constraintsOf} from "./observe";
import {Term, IdiomPack, IdiomContext, generalize, render, renderTripleConstraint, keyOf, kindOf} from "./generalize";
import type {Linter, LintOptions, Imported, Finding, Fix, TextEdit, Evidence, Trail, SchemaSource as Source} from "@shexjs/schema-lint";

const Lint = require("@shexjs/schema-lint");
const ShExTerm = require("@shexjs/term");

export interface ReferenceNode {
  /** an IRI, `_:label`, or an RDF/JS term */
  node: string | Term;
  /** the label of the shape it is to conform to; START when left out */
  shape?: string;
}

export interface RepairOptions {
  /** what the schema is called: relative IRIs resolve against it */
  url?: string;
  /** the schemas it imports, loaded (schema-lint's loadImports) */
  imported?: Imported[];
  idioms?: IdiomPack[];
  /** the linter that vets each round; the core rules when left out */
  linter?: Linter;
  lint?: LintOptions;
  /**
   * Hold back a loosening that only this fraction of the nodes looked at
   * call for: at 0.05, what 1 node in 20 lacks is taken for a fault in
   * the data and reported, not repaired.  0 (the default) repairs
   * everything.
   */
  tolerance?: number;
  /** also write constraints for properties the reference nodes have and their shapes don't mention */
  grow?: boolean;
  /** rounds of propose-apply-validate before giving up (8) */
  maxRounds?: number;
  /** how deep to nest shapes when writing constraints for properties the schema doesn't mention (2) */
  maxDepth?: number;
  /**
   * Also repair the schemas this one imports, where a reference node fails
   * in one of their shapes.  Only those of `imported` that came with their
   * `text` can be; what was changed comes back in the result's `imports`.
   */
  editImports?: boolean;
  /**
   * Once the nodes conform, also narrow the schema to what all of them
   * bear out: an optional constraint each has becomes required, a
   * repeatable one none repeats becomes single, and `.` or a bare node
   * kind becomes what the values have in common.  Nothing is narrowed
   * that a conforming node would then fail.
   */
  tighten?: boolean;
  /** how many nodes must bear a narrowing out before it is made (3): fewer is a description of them, not a schema */
  tightenMin?: number;
  /**
   * Don't widen what a node doesn't fit: comment it out, and flag it.  A
   * value expression goes into a block comment with `.` in its place
   * (`:p .` and the comment `FIXME repair: was xsd:integer`); a
   * cardinality is changed as it would be anyway, with what it was in a
   * comment beside it.  Every such comment starts with FLAG.
   */
  commentOut?: boolean;
  /**
   * Where a reference node fails in a shape the schema imports, write a
   * copy of the shape where the schema refers to it, flagged like the
   * above, and repair the copy.  With `editImports` too, the import is
   * edited only where the schema has no reference to write a copy at.
   */
  inlineImports?: boolean;
  /**
   * A trail (schema-lint's Trail) of the text as it is handed over, when
   * something was done to it first -- a host that linted before repairing
   * -- so that the result's trail goes back to what its author wrote.
   */
  trail?: Trail<Finding>;
}

/** what every comment this module writes into a schema starts with */
export const FLAG = "FIXME repair:";
/** a comment that can stand anywhere in a line */
const flagged = (said: string): string => `/* ${FLAG} ${said.replace(/\*\//g, "* /")} */`;

export interface Proposal extends Finding {
  evidence: Evidence;
  fixes: Fix[];
  /** the round it was made in; its location and edits are in that round's text */
  round: number;
  /** the imported document its location and edits are in, when they are not in the schema itself (see `editImports`) */
  document?: string;
}

export interface NodeStatus {
  node: string;
  shape: string | undefined;
  conformant: boolean;
  /** when the validator couldn't be asked, or wasn't: a node with no triples in the data (NO_TRIPLES) */
  why?: string;
}

export interface RepairResult {
  /** the schema, repaired as far as it could be */
  text: string;
  applied: Proposal[];
  /** loosenings that too few nodes call for (see `tolerance`): probably the data */
  held: Proposal[];
  /** proposals the linter or the validator turned down */
  rejected: {proposal: Proposal, reason: string}[];
  /** what was done to the text before any repair: syntax fixes, shapes started from nothing */
  preliminary: Finding[];
  /** failures the walk could not turn into a proposal */
  unexplained: Finding[];
  before: NodeStatus[];
  after: NodeStatus[];
  /** what the linter says of the result */
  lint: Finding[];
  rounds: number;
  /** the imported documents that were changed, as they now read (see `editImports`) */
  imports: {url: string, text: string}[];
  /**
   * Where each change is in `text`, and what it replaced: `trail.where(p)`
   * for a member of `applied` or `preliminary` (or a fix the trail came
   * with), `trail.revert(p)` to take one back.  Changes to imported
   * documents are not in it.
   */
  trail: Trail<Finding>;
}

export class RepairError extends Error {
  constructor (message: string, public findings: Finding[] = []) {
    super(message);
  }
}

const XSD = "http://www.w3.org/2001/XMLSchema#";
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";

/** why a reference node that the data says nothing of doesn't conform (NodeStatus.why) */
export const NO_TRIPLES = "no triples in the data";

const toTerm = (node: string | Term): Term => typeof node === "string" ? ShExTerm.ld2RdfJsTerm(node) : node;
const plural = (n: number, one: string, many = one + "s"): string => n === 1 ? one : many;

interface Analysis {
  schema: any;
  source: Source;
  status: NodeStatus[];
  proposals: Proposal[];
  /** narrowings every node bears out (see `tighten`) */
  tightenings: Proposal[];
  unexplained: Finding[];
  deficits: number;
}

/** a document that can be edited: the schema, or one it imports */
interface Doc {
  /** undefined for the schema itself */
  url: string | undefined;
  text: string;
  source: Source;
  /** how the document writes an IRI, for messages: no prefix is declared for it */
  show: (iri: string) => string;
  /** a renderer and the PREFIX edits that what it rendered needs; `more`: prefixes it may also write with, declaring those it uses */
  writer: (more?: {[prefix: string]: string}) => {show: (iri: string) => string, edits: () => TextEdit[]};
}

class Repairer {
  private readonly idioms: IdiomPack[];
  private readonly using: Linter;
  private readonly lintOpts: LintOptions;
  private readonly terms: {term: Term, shape: string | undefined}[];
  /** reference nodes the data says nothing of: not evidence of anything (see the constructor) */
  private readonly absent: NodeStatus[] = [];
  /** labels whose shapes were started here, and so are still being written */
  private readonly growLabels = new Set<string>();

  constructor (private readonly db: any, nodes: ReferenceNode[], private readonly opts: RepairOptions) {
    this.idioms = opts.idioms || [];
    this.using = opts.linter || Lint.linter();
    this.lintOpts = Object.assign({}, opts.lint, {url: opts.url});
    // A node with no triples at all is a node the data doesn't have -- a
    // misspelt IRI, the wrong data -- and not one whose every property is
    // missing.  Taken as evidence it "conforms" once everything is optional,
    // which is a repair nobody wants.  So it is set aside, and reported as
    // failing for want of data.
    this.terms = [];
    for (const n of nodes) {
      const term = toTerm(n.node);
      if (this.hasData(term))
        this.terms.push({term, shape: n.shape});
      else
        this.absent.push({node: keyOf(term), shape: n.shape, conformant: false, why: NO_TRIPLES});
    }
    if (this.terms.length === 0)
      throw new RepairError(nodes.length === 1
        ? `the reference node ${keyOf(toTerm(nodes[0].node))} has no triples in the data: nothing to repair against`
        : `none of the ${nodes.length} reference nodes has any triples in the data: nothing to repair against`);
  }

  /** does the data say anything of this node?  A literal is its own data. */
  private hasData (term: Term): boolean {
    if (term.termType === "Literal") return true;
    try {
      const neighborhood = this.db.getNeighborhood(term, undefined, {type: "Shape", closed: true}) || {};
      return (neighborhood.outgoing || []).length + (neighborhood.incoming || []).length > 0;
    } catch (e) {
      return true; // a source that can't be asked: the walk says so, in its own words
    }
  }

  /** can this import be edited: it came with its text, and its schema knows where things are in it */
  private editable (imp: Imported): boolean {
    return !!this.opts.editImports && typeof imp.text === "string" && !!imp.schema && !!imp.schema._exprLocations;
  }

  private parse (text: string): any {
    return Lint.parseShExC(text, this.opts.url);
  }

  /** how bad the linter finds a text: what a repair must not add to */
  private lintBad (text: string, imported: Imported[]): number {
    const bad = (findings: Finding[]): number => findings.filter(f => f.severity === "error" || f.rule === "unsatisfiable").length;
    let n = bad(this.using.lint(text, Object.assign({}, this.lintOpts, {imported})).findings);
    // the imports that may be edited are answerable too
    for (const imp of imported)
      if (this.editable(imp))
        n += bad(this.using.lint(imp.text!, Object.assign({}, this.opts.lint, {url: imp.url, imported: imported.filter(i => i !== imp)})).findings);
    return n;
  }

  /** what is needed to write into a document: where its prefixes go, and which it lacks */
  private doc (url: string | undefined, text: string, schema: any, source: Source): Doc {
    // prefixes: the document's, and those idioms like to write with; the
    // second kind is declared when used
    const offered: {[prefix: string]: string} = {};
    const own: {[prefix: string]: string} = schema._prefixes || {};
    for (const [prefix, ns] of Object.entries(Object.assign({xsd: XSD, rdf: RDF}, ...this.idioms.map(i => i.prefixes || {}))) as [string, string][])
      if (!(prefix in own) && !Object.values(own).includes(ns)) offered[prefix] = ns;
    const showAll = Lint.shower(Object.assign({}, offered, own), schema._base || url || this.opts.url);
    const directives = source.tokens.filter((t, i, all) => t.kind === "iri" && i >= 2 && all[i - 1].kind === "pname" && /^prefix$/i.test(all[i - 2].text));
    const lastPrefix = directives[directives.length - 1];
    const prefixAt = lastPrefix ? (text.indexOf("\n", lastPrefix.end) === -1 ? text.length : text.indexOf("\n", lastPrefix.end) + 1) : 0;
    const writer = (more?: {[prefix: string]: string}): {show: (iri: string) => string, edits: () => TextEdit[]} => {
      const all = Object.assign({}, offered);
      for (const [prefix, ns] of Object.entries(more || {}))
        if (!(prefix in own) && !(prefix in all) && !Object.values(own).includes(ns) && !Object.values(all).includes(ns)) all[prefix] = ns;
      const showWith = more ? Lint.shower(Object.assign({}, all, own), schema._base || url || this.opts.url) : showAll;
      const used = new Set<string>();
      return {
        show: iri => {
          const s: string = showWith(iri);
          const m = /^([^<:]*):/.exec(s);
          if (m && m[1] in all) used.add(m[1]);
          return s;
        },
        edits: () => [...used].sort().map(prefix => ({
          start: prefixAt, end: prefixAt,
          newText: (prefixAt === text.length && text !== "" && !text.endsWith("\n") ? "\n" : "") + `PREFIX ${prefix}: <${all[prefix]}>\n`,
        })),
      };
    };
    return {url, text, source, show: writer().show, writer};
  }

  /** Make the text something to work on: parsing, and with a declaration for every shape asked about. */
  prepare (text: string, trail: Trail<Finding>): {text: string, preliminary: Finding[]} {
    const preliminary: Finding[] = [];
    let schema: any;
    try {
      schema = this.parse(text);
    } catch (e) {
      const fixed = Lint.fixWith(this.using, text, Object.assign({only: ["syntax"], trail}, this.lintOpts));
      text = fixed.text;
      preliminary.push(...fixed.applied);
      try {
        schema = this.parse(text);
      } catch (again) {
        throw new RepairError("the schema doesn't parse, and the linter can't make it",
                              fixed.remaining.filter((f: Finding) => f.rule === "syntax"));
      }
    }
    const declared = new Set<string>((schema.shapes || []).map((d: any) => d.id));
    for (const imp of this.opts.imported || [])
      for (const d of imp.schema.shapes || []) declared.add(d.id);
    const show = Lint.shower(schema._prefixes, schema._base || this.opts.url);
    let added = "";
    const started: Finding[] = [];
    const start = (label: string): void => {
      declared.add(label);
      this.growLabels.add(label);
      added += `\n${show(label)} {\n}\n`;
      started.push({rule: "repair/new-shape", severity: "info", message: `${show(label)} is not declared: started from nothing`});
    };
    for (const {shape} of this.terms) {
      if (shape !== undefined) {
        if (!declared.has(shape)) start(shape);
      } else if (schema.start === undefined) {
        if (declared.size > 0 && !this.growLabels.size)
          throw new RepairError("the schema has no start: say which shape the reference nodes are to conform to");
        const label = new URL("Shape", schema._base || this.opts.url || "http://a.example/").href;
        if (!declared.has(label)) {
          added = `\nstart = @${show(label)}\n` + added;
          start(label);
        }
        for (const t of this.terms) if (t.shape === undefined) t.shape = label;
      }
    }
    if (added) {
      const edit: TextEdit = {
        start: text.replace(/\s*$/, "").length, end: text.length,
        newText: (text.trim() === "" ? "" : "\n") + added.replace(/^\n/, text.trim() === "" ? "" : "\n"),
      };
      text = trail.step(started.map(by => ({by, edits: [edit]})));
      preliminary.push(...started);
    }
    return {text, preliminary};
  }

  /** Validate the reference nodes and say what would let the failing ones through. */
  analyze (text: string, round: number, imported: Imported[]): Analysis {
    const schema = this.parse(text);
    const source: Source = new Lint.SchemaSource(text, schema, this.opts.url);
    const merged = Lint.mergeImports(schema, imported);
    const growShapes = new Set<Shape>();
    const observer = new Observer(merged, this.db, {grow: this.opts.grow ? true : growShapes});
    for (const label of this.growLabels)
      for (const s of observer.shapesFor(merged, label).shapes) growShapes.add(s.shape);

    const main = this.doc(undefined, text, schema, source);
    // the `|`s that, for want of parentheses, divide a whole shape: the linter's finding, and its fix where it has one
    const looseBars: Finding[] = this.using.lint(text, Object.assign({}, this.lintOpts, {imported})).findings
      .filter((f: Finding) => f.rule === "unparenthesized-alternative" && !!f.range);
    const docs: Doc[] = [main].concat(imported.filter(imp => this.editable(imp))
      .map(imp => this.doc(imp.url, imp.text!, imp.schema, new Lint.SchemaSource(imp.text!, imp.schema, imp.url))));
    /** the document a constraint or shape is written in, if it is one that can be edited */
    const docOf = (o: any): Doc | null => docs.find(d => d.source.constraint(o) !== null || d.source.shapeExpr(o) !== null) || null;
    const show = main.show;

    const status: NodeStatus[] = [];
    const deficits = new Set<Deficit>();
    const visited = new Map<Shape, Set<string>>();
    /** what the nodes that conform gave each constraint: for tightening */
    const uses = new Map<any, Map<string, Use>>();
    /** the constraints of a shape that a node that fails has arcs for: which side of a `|` it is on */
    const present = new Map<Shape, Map<string, {node: Term, label: string, tcs: Set<any>}>>();
    for (const {term, shape} of this.terms) {
      const verdict = observer.conforms(term, shape);
      status.push(Object.assign({node: keyOf(term), shape, conformant: verdict.ok}, verdict.why ? {why: verdict.why} : {}));
      const found = observer.shapesFor(merged, shape);
      for (const s of found.shapes) {
        const evaluation = observer.evaluate(s.shape, s.label, term);
        for (const v of evaluation.visits) {
          if (!visited.has(v.shape)) visited.set(v.shape, new Set());
          visited.get(v.shape)!.add(keyOf(v.node));
        }
        if (!verdict.ok)
          for (const u of evaluation.uses) {
            if (u.terms.length === 0) continue;
            if (!present.has(u.shape)) present.set(u.shape, new Map());
            const byNode = present.get(u.shape)!;
            if (!byNode.has(keyOf(u.node))) byNode.set(keyOf(u.node), {node: u.node, label: u.label, tcs: new Set()});
            byNode.get(keyOf(u.node))!.tcs.add(u.tc);
          }
        // a node that conforms has nothing to repair; it may still have properties to write constraints for
        for (const d of evaluation.deficits)
          if (!verdict.ok || (d.kind === "unmentioned" && !d.closed)) deficits.add(d);
        if (verdict.ok && this.opts.tighten && evaluation.deficits.every(d => d.kind === "unmentioned"))
          for (const u of evaluation.uses) {
            if (!uses.has(u.tc)) uses.set(u.tc, new Map());
            uses.get(u.tc)!.set(keyOf(u.node), u);
          }
      }
    }

    // the same complaint from many nodes is one proposal
    const groups = new Map<string, Deficit[]>();
    const ids = new Map<object, number>();
    const id = (o: object): number => {
      if (!ids.has(o)) ids.set(o, ids.size);
      return ids.get(o)!;
    };
    for (const d of deficits) {
      const key = d.kind === "min" || d.kind === "max" ? `2 cardinality ${id(d.tc)}`
        : d.kind === "value" ? `1 value ${id(d.tc)}`
        : d.kind === "absent" || d.kind === "several" ? `3 ${d.kind} ${id(d.group)}`
        : d.kind === "unmentioned" ? `4 add ${id(d.shape)} ${d.predicate}`
        : `5 opaque ${id(d.shape)} ${d.tc ? id(d.tc) : ""}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(d);
    }

    const proposals: Proposal[] = [];
    const unexplained: Finding[] = [];
    const nodesOf = (items: Deficit[]): string[] => [...new Set(items.map(d => keyOf(d.node)))];
    const evidenceOf = (items: Deficit[]): Evidence => {
      const nodes = nodesOf(items);
      return {failing: nodes.length, of: visited.get(items[0].shape)!.size, examples: nodes.slice(0, 3)};
    };
    const tally = (e: Evidence): string => e.failing === e.of
      ? (e.of === 1 ? "the node" : e.of === 2 ? "both nodes" : `all ${e.of} nodes`)
      : `${e.failing} of ${e.of} nodes`;
    /** the verb that goes with tally(): "1 of 4 nodes has", "the node has", "all 4 nodes have" */
    const verb = (e: Evidence, one: string, many: string): string => plural(e.failing, one, many);
    const propose = (rule: string, items: Deficit[], doc: Doc, range: [number, number] | null, message: string, title: string, edits: TextEdit[]): void => {
      proposals.push(Object.assign({
        rule, severity: "info" as const, message, shape: items[0].label, evidence: evidenceOf(items),
        fixes: [{title, edits, changesMeaning: true}], round,
      }, range ? {range, location: doc.source.location(range)} : {}, doc.url === undefined ? {} : {document: doc.url}));
    };
    const cannot = (items: Deficit[], message: string): void => {
      unexplained.push({rule: "repair/unexplained", severity: "warning", message, shape: items[0].label, evidence: evidenceOf(items)});
    };
    const head = (tc: any): string => (tc.inverse ? "^" : "") + show(tc.predicate);

    // ---- a failure in a shape the schema imports, in a document that isn't being edited (or is, and a copy was asked for)
    /** the import that declares `label`, when it isn't one being edited -- or is, and a copy in place was asked for too */
    const importOf = (label: string): Imported | null =>
      imported.find(imp => (this.opts.inlineImports || !docs.some(d => d.url === imp.url))
                    && (imp.schema.shapes || []).some((d: any) => d.id === label)) || null;
    /**
     * Where the schema refers to an imported shape: to `label` itself or,
     * when it is only reached through other imported shapes, to the one of
     * those the schema does refer to.
     */
    const sitesFor = (label: string): {label: string, imp: Imported, sites: [number, number][]} | null => {
      const seen = new Set<string>([label]);
      for (const queue = [label]; queue.length;) {
        const l = queue.shift()!;
        const imp = importOf(l);
        // (a shape the reference nodes are sent straight to is not reached through anything the schema says)
        if (!imp || this.terms.some(t => t.shape === l)) continue;
        const sites = main.source.references(l).filter((r: [number, number]) => text[r[0]] === "@");
        if (sites.length) return {label: l, imp, sites};
        for (const other of imported)
          for (const decl of other.schema.shapes || [])
            if (!seen.has(decl.id) && refersTo(decl.shapeExpr, l)) {
              seen.add(decl.id);
              queue.push(decl.id);
            }
      }
      return null;
    };
    const elsewhereDone = new Set<string>();
    /** inlineImports: a copy of the imported shape where the schema refers to it, to be repaired there */
    const inline = (items: Deficit[]): boolean => {
      const found = sitesFor(items[0].label);
      if (!found) return false;
      if (elsewhereDone.has(found.label)) return true; // one proposal, however many faults the nodes find in it
      const w = main.writer(found.imp.schema._prefixes || {});
      const edits: TextEdit[] = [];
      for (const site of found.sites) {
        const indent = /^[ \t]*/.exec(text.slice(text.lastIndexOf("\n", site[0] - 1) + 1))![0];
        const written = transplant(found.imp, found.label, w.show, indent);
        if (written === null) return false;
        edits.push({start: site[0], end: site[1], newText: `${flagged("inlined " + text.slice(site[0], site[1]))} ${written}`});
      }
      elsewhereDone.add(found.label);
      const evidence = evidenceOf(items);
      propose("repair/inline-import", items, main, found.sites[0],
              `${tally(evidence)} ${verb(evidence, "fails", "fail")} in ${show(found.label)}, which the schema imports`
              + (found.label === items[0].label ? "" : ` (on the way to ${show(items[0].label)})`) + ": written in place, it can be repaired here",
              `write ${show(found.label)} in place`, edits.concat(w.edits()));
      return true;
    };
    /** commentOut: the reference to the imported shape, commented out */
    const commentOutReference = (items: Deficit[]): boolean => {
      const found = sitesFor(items[0].label);
      if (!found) return false;
      if (elsewhereDone.has(found.label)) return true;
      // only where the reference is all there is to a constraint's value
      const edits: TextEdit[] = [];
      Lint.walk(schema, (tc: any) => {
        if (tc.type !== "TripleConstraint" || tc.valueExpr !== found.label) return;
        const parts = main.source.constraintParts(tc);
        if (parts && parts.value)
          edits.push({start: parts.value[0], end: parts.value[1], newText: `. ${flagged("was " + main.source.slice(parts.value))}`});
      });
      if (edits.length === 0) return false;
      elsewhereDone.add(found.label);
      const evidence = evidenceOf(items);
      propose("repair/comment-out", items, main, [edits[0].start, edits[0].end],
              `${tally(evidence)} ${verb(evidence, "fails", "fail")} in ${show(found.label)}, which the schema imports`,
              `comment out the reference to ${show(found.label)}`, edits);
      return true;
    };
    /** a failure where nothing can be edited: taken up where the schema refers to it, if that was asked for; else reported */
    const elsewhere = (items: Deficit[], message: string): void => {
      if (this.opts.inlineImports && inline(items)) return;
      if (this.opts.commentOut && commentOutReference(items)) return;
      cannot(items, message);
    };

    // ---- a `|` that, for want of parentheses, divides a whole shape, with
    // one node's arcs on both sides of it.  The node says the `|` was meant
    // for less.  Where the linter can say which two things it chose between
    // (its fix), that; where it can't, the data has said all there is to
    // say, and the narrowest reading is taken: a choice between what stands
    // right beside the bar.  What the nodes lack or have wrong inside the
    // bar's reach is an artefact of the shape being cut in two there, and
    // is looked at again next round, when it isn't.
    const settling: {doc: Doc, range: [number, number]}[] = [];
    const placed = new Set<TripleExpr>();
    for (const [shape, byNode] of present) {
      const group: TripleExpr = shape.expression;
      if (!group || group.type !== "OneOf" || docOf(constraintsOf(group)[0]) !== main) continue;
      const extent = groupExtent(main.source, group);
      if (!extent || extent.close) continue;
      const alternatives: TripleExpr[] = group.expressions;
      const sides = alternatives.map(alt => new Set(constraintsOf(alt)));
      const on = (tcs: Set<any>, from: number, to: number): boolean => sides.slice(from, to).some(side => [...tcs].some(tc => side.has(tc)));
      const bars = barsBetween(main.source, group, looseBars).map(({bar, i}) => {
        const items: Deficit[] = [...byNode.values()].filter(n => on(n.tcs, 0, i + 1) && on(n.tcs, i + 1, alternatives.length))
              .map(n => ({kind: "several" as const, group, shape, label: n.label, node: n.node}));
        return {bar, i, items};
      }).filter(b => b.items.length);
      if (bars.length === 0) continue;
      placed.add(group);
      settling.push({doc: main, range: extent.range});
      const predicates = [...new Set(constraintsOf(group).map(head))];
      const what = `${predicates.slice(0, 4).join(", ")}${predicates.length > 4 ? ", …" : ""}`;
      /** a `;` list written straight beside a bar, with no parentheses of its own */
      const loose = (alt: TripleExpr): boolean => alt.type === "EachOf" && !groupExtent(main.source, alt)!.close;
      const beside = (i: number, last: boolean): TripleExpr =>
        loose(alternatives[i]) ? alternatives[i].expressions[last ? alternatives[i].expressions.length - 1 : 0] : alternatives[i];
      const name = (te: TripleExpr): string => te.type === "TripleConstraint" ? head(te) : "( … )";
      for (let b = 0; b < bars.length; ++b) {
        const {bar, i, items} = bars[b];
        const evidence = evidenceOf(items);
        const says = `${tally(evidence)} ${verb(evidence, "has", "have")} arcs on both sides of this \`|\`, which divides the whole shape (${what})`;
        if (bar.fixes && bar.fixes.length) {
          propose("repair/parenthesize-alternative", items, main, bar.range!, says, bar.fixes[0].title, bar.fixes[0].edits);
          continue;
        }
        // the run of bars from this one that share what stands between them
        const run = [bars[b]];
        while (b + 1 < bars.length && bars[b + 1].i === run[run.length - 1].i + 1 && !loose(alternatives[bars[b + 1].i])
               && !(bars[b + 1].bar.fixes && bars[b + 1].bar.fixes!.length))
          run.push(bars[++b]);
        const parts = [beside(i, true)].concat(run.map(r => beside(r.i + 1, false)));
        const ranges = parts.map(te => wholeExtent(main.source, te));
        if (ranges.some(r => r === null)) {
          cannot(items, `${says}: parenthesize the alternatives it was meant to choose between (${lines(run.map(r => r.bar))})`);
          continue;
        }
        const edits: TextEdit[] = [{start: ranges[0]![0], end: ranges[0]![0], newText: "( "}];
        run.forEach((r, n) => {
          // a `;` between an alternative and the bar after it goes: `( a | b )` needs none there
          const after = main.source.after(ranges[n]![1]);
          if (after && after.kind === "punct" && after.text === ";" && after.start < r.bar.range![0])
            edits.push({start: ranges[n]![1], end: after.end, newText: ""});
        });
        const end = ranges[ranges.length - 1]![1];
        edits.push({start: end, end, newText: " )" + (this.opts.commentOut ? " " + flagged("the `|` divided the whole shape") : "")});
        const all = run.flatMap(r => r.items);
        propose("repair/parenthesize-alternative", [...new Map(all.map(d => [keyOf(d.node), d])).values()], main, bar.range!,
                `${says}; nothing says how far it was meant to reach, so it is read as a choice between what stands beside it`,
                `parenthesize ${parts.map(name).join(" | ")}`, edits);
      }
    }
    const unsettled = (tc: any): boolean => {
      const doc = docOf(tc);
      const range = doc && doc.source.constraint(tc);
      return !!range && settling.some(s => s.doc === doc && range[0] >= s.range[0] && range[1] <= s.range[1]);
    };

    for (const key of [...groups.keys()].sort()) {
      const items = groups.get(key)!;
      const first = items[0];
      const evidence = evidenceOf(items);
      if ((first.kind === "min" || first.kind === "max" || first.kind === "value") && unsettled(first.tc)) continue;
      if ((first.kind === "absent" || first.kind === "several") && (placed.has(first.group) || unsettled(constraintsOf(first.group)[0]))) continue;
      // a failure in an import that is being edited, where a copy in place was asked for too: the copy
      if (this.opts.inlineImports && first.kind !== "unmentioned" && importOf(first.label) && inline(items)) continue;
      switch (first.kind) {

      case "min": case "max": {
        const tc = first.tc;
        const mins = items.filter(d => d.kind === "min").map(d => (d as any).have as number);
        const maxs = items.filter(d => d.kind === "max").map(d => (d as any).have as number);
        const min = tc.min === undefined ? 1 : tc.min, max = tc.max === undefined ? 1 : tc.max;
        const newMin = mins.length ? Math.min(...mins) : min, newMax = maxs.length ? -1 : max;
        const doc = docOf(tc);
        const edit = doc && doc.source.setCardinality(tc, newMin, newMax);
        if (!doc || !edit) { elsewhere(items, `${tally(evidence)} ${verb(evidence, "has", "have")} ${mins.length ? "too few" : "too many"} ${head(tc)} for an imported shape`); break; }
        if (this.opts.commentOut) // what it was, beside what it is now
          edit.newText += ` ${flagged("was " + (Lint.cardinalityText(min, max) || "exactly one"))}`;
        const says: string[] = [];
        if (mins.length) {
          const lacking = nodesOf(items.filter(d => d.kind === "min")).length;
          says.push(`${tally({failing: lacking, of: evidence.of})} ${verb({failing: lacking, of: evidence.of}, "has", "have")} `
                    + `${newMin === 0 ? "no" : "only " + newMin} ${head(tc)}` + (min > 1 ? ` (${min} required)` : ""));
        }
        if (maxs.length) {
          const over = nodesOf(items.filter(d => d.kind === "max")).length;
          says.push(`${tally({failing: over, of: evidence.of})} ${verb({failing: over, of: evidence.of}, "has", "have")} `
                    + `more than ${max} ${head(tc)} (as many as ${Math.max(...maxs)})`);
        }
        const title = newMin === 0 && newMax === 1 ? `make ${head(tc)} optional`
          : newMin === 0 && newMax === -1 ? `allow any number of ${head(tc)}`
          : newMax === -1 ? `allow more than ${max === 1 ? "one" : max} ${head(tc)}`
          : `allow ${Lint.cardinalityText(newMin, newMax) || "exactly one"} ${head(tc)}`;
        propose("repair/cardinality", items, doc, doc.source.constraint(tc), says.join("; "), title, [edit]);
        break;
      }

      case "value": {
        const tc = first.tc;
        const terms: Term[] = items.map(d => (d as any).term);
        const doc = docOf(tc);
        const parts = doc && doc.source.constraintParts(tc);
        if (!doc || !parts || !parts.value) { elsewhere(items, `${tally(evidence)} ${verb(evidence, "has", "have")} a ${head(tc)} that an imported shape doesn't admit`); break; }
        const w = doc.writer();
        const ctx: IdiomContext = {predicate: tc.predicate, inverse: !!tc.inverse, nodes: evidence.of, depth: 0, path: []};
        const old = tc.valueExpr;
        const plainSet = (e: any): boolean => e && e.type === "NodeConstraint" && Array.isArray(e.values) && Object.keys(e).length === 2;
        const unique = [...new Map(terms.map(t => [keyOf(t), t])).values()];
        // a list somebody wrote out is a list to add to, while what is to be added is a handful
        const listed = plainSet(old) && old.values.every((v: any) => typeof v === "string" || typeof v.value === "string")
          && unique.length <= 5 && unique.every(t => kindOf(t) !== "bnode");
        const wider = listed ? {type: "NodeConstraint", values: unique.map(ShExTerm.rdfJsTerm2Ld)} : generalize(terms, ctx, this.idioms);
        const was = doc.source.slice(parts.value);
        const some = unique.slice(0, 3)
          .map(t => kindOf(t) === "iri" ? show(t.value) : kindOf(t) === "bnode" ? "a blank node" : JSON.stringify(t.value));
        let edits: TextEdit[], title: string, rule = "repair/value";
        if (this.opts.commentOut) {
          // not widened: anything, and what it was for somebody to decide about
          edits = [{start: parts.value[0], end: parts.value[1], newText: `. ${flagged("was " + was)}`}];
          title = `comment out what ${head(tc)} has to be`;
          rule = "repair/comment-out";
        } else if (wider !== undefined && plainSet(old) && plainSet(wider) && was.endsWith("]")) {
          // one value set, not two
          const more = render(wider, w.show).replace(/^\[ /, "").replace(/ \]$/, "");
          edits = [{start: parts.value[1] - 1, end: parts.value[1] - 1, newText: (/\s$/.test(was.slice(0, -1)) ? "" : " ") + more + " "}];
          title = `add ${more} to the values of ${head(tc)}`;
        } else if (wider === undefined) {
          edits = [{start: parts.value[0], end: parts.value[1], newText: "."}];
          title = `let ${head(tc)} be anything`;
        } else {
          const more = render(wider, w.show);
          edits = [{start: parts.value[1], end: parts.value[1], newText: " OR " + more}];
          title = `let ${head(tc)} also be ${more}`;
        }
        propose(rule, items, doc, parts.value,
                `${tally(evidence)} ${verb(evidence, "has", "have")} a ${head(tc)} that \`${was.replace(/\s+/g, " ")}\` doesn't admit: ${some.join(", ")}`
                + (unique.length > some.length ? ", …" : ""),
                title, edits.concat(w.edits()));
        break;
      }

      case "absent": case "several": {
        const group = first.group;
        const doc = docOf(constraintsOf(group)[0]);
        const extent = doc && groupExtent(doc.source, group);
        if (!doc || !extent) { elsewhere(items, `${tally(evidence)} ${verb(evidence, "doesn't", "don't")} fit a group of alternatives in an imported shape`); break; }
        const predicates = [...new Set(constraintsOf(group).map(head))];
        const what = `${predicates.slice(0, 4).join(", ")}${predicates.length > 4 ? ", …" : ""}`;
        const min = group.min === undefined ? 1 : group.min, max = group.max === undefined ? 1 : group.max;
        const [newMin, newMax] = first.kind === "absent" ? [0, max] : [min, -1];
        const card = Lint.cardinalityText(newMin, newMax);
        let edits: TextEdit[];
        if (extent.close) {
          const after = doc.source.after(extent.close.end);
          const has = after && (after.kind === "range" || (after.kind === "punct" && ["?", "*", "+"].includes(after.text)));
          edits = [has ? {start: after!.start, end: after!.end, newText: card} : {start: extent.close.end, end: extent.close.end, newText: " " + card}];
        } else
          edits = [{start: extent.range[0], end: extent.range[0], newText: "( "}, {start: extent.range[1], end: extent.range[1], newText: ` ) ${card}`}];
        if (first.kind === "absent")
          propose("repair/optional-group", items, doc, extent.range,
                  `${tally(evidence)} ${verb(evidence, "has", "have")} none of the alternatives (${what})`,
                  "make the group optional", edits);
        else
          propose("repair/repeated-group", items, doc, extent.range,
                  `${tally(evidence)} ${verb(evidence, "has", "have")} arcs for more than one of the alternatives (${what})`,
                  "let the group match more than once", edits);
        break;
      }

      case "unmentioned": {
        const ctx: IdiomContext = {predicate: first.predicate, nodes: evidence.of, depth: 0, path: []};
        if (!first.closed && this.idioms.some(i => i.skipPredicate && i.skipPredicate(first.predicate, ctx))) break;
        const doc = docOf(first.shape);
        const w = (doc || main).writer();
        const tc = this.growConstraint(first.predicate, items.map(d => (d as any).terms), evidence.of, 0, [], first.label);
        const edits = doc && appendConstraint(doc.source, first.shape, renderTripleConstraint(tc, w.show));
        if (!doc || !edits) { elsewhere(items, `${tally(evidence)} ${verb(evidence, "has", "have")} a ${show(first.predicate)} that an imported CLOSED shape doesn't allow`); break; }
        propose("repair/add-constraint", items, doc, doc.source.shapeExpr(first.shape),
                `${tally(evidence)} ${verb(evidence, "has", "have")} ${show(first.predicate)}, `
                + (first.closed ? "which the CLOSED shape doesn't allow" : "which the shape says nothing about"),
                `add ${renderTripleConstraint(tc, show)}`, edits.concat(w.edits()));
        break;
      }

      case "opaque":
        cannot(items, `${tally(evidence)} ${verb(evidence, "fails", "fail")}`
               + (first.tc ? ` at ${head(first.tc)}` : "") + `: ${first.why}`);
        break;
      }
    }
    const tightenings = this.opts.tighten ? this.tightenings(uses, docOf, show, round) : [];
    return {schema, source, status, proposals, tightenings, unexplained,
            deficits: [...deficits].filter(d => d.kind !== "unmentioned" || d.closed).length};
  }

  /**
   * What every conforming node bears out and the schema doesn't yet say.
   * Only constraints that stand by themselves in their shape are looked
   * at (see Use.plain): of the others, what a node has says how its arcs
   * were dealt out, not what the constraint should be.
   */
  private tightenings (uses: Map<any, Map<string, Use>>, docOf: (o: any) => Doc | null, show: (iri: string) => string, round: number): Proposal[] {
    const out: Proposal[] = [];
    const enough = this.opts.tightenMin === undefined ? 3 : this.opts.tightenMin;
    for (const [tc, byNode] of uses) {
      const all = [...byNode.values()];
      if (all.length < enough || !all.every(u => u.plain)) continue;
      const doc = docOf(tc);
      const parts = doc && doc.source.constraintParts(tc);
      if (!doc || !parts) continue;
      const head = (tc.inverse ? "^" : "") + show(tc.predicate);
      const every = all.length === 2 ? "both nodes" : `all ${all.length} nodes`;
      const evidence: Evidence = {failing: 0, of: all.length};
      const at = {range: parts.range, location: doc.source.location(parts.range)};
      const base = {severity: "info" as const, shape: all[0].label, evidence, round};
      const where = doc.url === undefined ? {} : {document: doc.url};

      const counts = all.map(u => u.terms.length);
      const min = tc.min === undefined ? 1 : tc.min, max = tc.max === undefined ? 1 : tc.max;
      const newMin = min === 0 && Math.min(...counts) >= 1 ? 1 : min;
      // "none repeats it" of a property hardly any node has is no finding
      const newMax = max === -1 && Math.max(...counts) <= 1 && counts.filter(c => c > 0).length >= enough ? 1 : max;
      if (newMin !== min || newMax !== max) {
        const edit = doc.source.setCardinality(tc, newMin, newMax);
        const says = [newMin !== min ? `${every} have ${head}` : "", newMax !== max ? `${newMin !== min ? "and none" : "none of " + all.length + " nodes"} has more than one` : ""]
          .filter(x => x).join(", ");
        const title = newMin !== min && newMax !== max ? `require exactly one ${head}`
          : newMin !== min ? `require ${head}` : `allow only one ${head}`;
        if (edit)
          out.push(Object.assign({rule: "repair/tighten-cardinality", message: says, fixes: [{title, edits: [edit], changesMeaning: true}]}, base, at, where));
      }

      // a value expression that says nothing, or only a node kind, where the values say more
      const ve = tc.valueExpr;
      const bare = ve === undefined || (ve.type === "NodeConstraint" && Object.keys(ve).every(k => k === "type" || k === "nodeKind"));
      const terms = all.flatMap(u => u.terms);
      if (bare && terms.length >= enough) {
        const ctx: IdiomContext = {predicate: tc.predicate, inverse: !!tc.inverse, nodes: all.length, depth: 0, path: []};
        const narrower = generalize(terms, ctx, this.idioms);
        const w = doc.writer();
        const now = narrower === undefined ? "." : render(narrower, w.show);
        const was = ve === undefined ? "." : render(ve, show);
        const kindOnly = narrower !== undefined && narrower.type === "NodeConstraint" && Object.keys(narrower).every(k => k === "type" || k === "nodeKind");
        // a node kind for `.` is worth having; a node kind for a node kind is not
        if (narrower !== undefined && now !== was && !(kindOnly && ve !== undefined)) {
          const edits: TextEdit[] = parts.value
            ? [{start: parts.value[0], end: parts.value[1], newText: now}]
            : [{start: parts.predicate[1], end: parts.predicate[1], newText: " " + now}];
          out.push(Object.assign({
            rule: "repair/tighten-value",
            message: `every ${head} of ${every} (${terms.length} ${plural(terms.length, "value")}) is ${now}`,
            fixes: [{title: `say ${head} is ${now}`, edits: edits.concat(w.edits()), changesMeaning: true}],
          }, base, at, where));
        }
      }
    }
    return out;
  }

  /** a constraint for a property nodes have and their shape doesn't mention; `perNode` is each such node's values */
  private growConstraint (predicate: string, perNode: Term[][], nodes: number, depth: number, path: string[], label: string): any {
    const counts = perNode.map(t => t.length);
    const min = perNode.length === nodes && Math.min(...counts) >= 1 ? 1 : 0;
    const max = Math.max(...counts) > 1 ? -1 : 1;
    const terms = perNode.flat();
    const ctx: IdiomContext = {predicate, nodes, depth, path};
    let nest: boolean | null | undefined;
    for (const idiom of this.idioms)
      if (idiom.nest && (nest = idiom.nest(predicate, terms, ctx)) != null) break;
    if (nest == null) nest = terms.every(t => kindOf(t) === "bnode");
    let valueExpr: any;
    if (nest && depth < (this.opts.maxDepth === undefined ? 2 : this.opts.maxDepth) && terms.every(t => kindOf(t) !== "literal")) {
      const shape = this.growShape(terms, label, depth + 1, path.concat(predicate));
      if (shape.expression) valueExpr = shape;
    }
    if (valueExpr === undefined) valueExpr = generalize(terms, ctx, this.idioms);
    return Object.assign({type: "TripleConstraint", predicate}, valueExpr === undefined ? {} : {valueExpr},
                         min === 1 ? {} : {min}, max === 1 ? {} : {max});
  }

  /** a shape that says what these nodes have */
  private growShape (nodes: Term[], label: string, depth: number, path: string[]): any {
    const byPredicate = new Map<string, Term[][]>();
    for (const node of [...new Map(nodes.map(n => [keyOf(n), n])).values()]) {
      let outgoing: any[] = [];
      try {
        outgoing = this.db.getNeighborhood(node, label, {type: "Shape", closed: true}).outgoing || [];
      } catch (e) {
        // no data for it: nothing to say
      }
      const mine = new Map<string, Term[]>();
      for (const q of outgoing) {
        if (!mine.has(q.predicate.value)) mine.set(q.predicate.value, []);
        mine.get(q.predicate.value)!.push(q.object);
      }
      for (const [predicate, terms] of mine) {
        if (!byPredicate.has(predicate)) byPredicate.set(predicate, []);
        byPredicate.get(predicate)!.push(terms);
      }
    }
    const count = new Set(nodes.map(keyOf)).size;
    const tcs: any[] = [];
    // in an order of the predicates' own, not the order the source gave the
    // arcs in: the same data makes the same shape wherever it was read from
    const compare = (a: string, b: string): number => {
      for (const idiom of this.idioms) {
        const said = idiom.comparePredicates && idiom.comparePredicates(a, b);
        if (said !== null && said !== undefined) return said;
      }
      return a < b ? -1 : a > b ? 1 : 0;
    };
    for (const predicate of [...byPredicate.keys()].sort(compare)) {
      const perNode = byPredicate.get(predicate)!;
      const ctx: IdiomContext = {predicate, nodes: count, depth, path};
      if (this.idioms.some(i => i.skipPredicate && i.skipPredicate(predicate, ctx))) continue;
      tcs.push(this.growConstraint(predicate, perNode, count, depth, path, label));
    }
    return Object.assign({type: "Shape"}, tcs.length === 0 ? {} : {expression: tcs.length === 1 ? tcs[0] : {type: "EachOf", expressions: tcs}});
  }

  /** how the reference nodes do against a text as it stands */
  status (text: string): NodeStatus[] {
    return this.analyze(text, 1, (this.opts.imported || []).slice()).status.concat(this.absent);
  }

  run (text: string): RepairResult {
    const trail: Trail<Finding> = this.opts.trail && this.opts.trail.text === text ? this.opts.trail : new Lint.Trail(text);
    const prepared = this.prepare(text, trail);
    text = prepared.text;
    let imported: Imported[] = (this.opts.imported || []).slice();
    const original = new Map<string, string | undefined>(imported.map(imp => [imp.url, imp.text]));
    const applied: Proposal[] = [], held = new Map<string, Proposal>(), rejected: {proposal: Proposal, reason: string}[] = [];
    const tolerance = this.opts.tolerance || 0;
    const conformant = (a: Analysis): number => a.status.filter(s => s.conformant).length;
    let analysis = this.analyze(text, 1, imported);
    const before = analysis.status;
    let bad = this.lintBad(text, imported);
    let rounds = 0;
    const turnedDown = new Set<string>();
    const sign = (p: Proposal): string => `${p.rule} ${p.document || ""} ${p.shape} ${p.message} ${p.fixes[0].title}`;
    type State = {text: string, imported: Imported[], analysis: Analysis, bad: number};

    /**
     * Apply what can be applied of `wanted` to the documents as they
     * stand, keeping only what leaves the linter no unhappier and no fewer
     * nodes conforming.  Answers what was taken, or null when nothing was.
     */
    const take = (wanted: Proposal[], round: number): Proposal[] | null => {
      const baseText = text, baseImported = imported;
      /** the documents with these proposals applied, and how they do; null when they can't be applied together */
      const attempt = (proposals: Proposal[]): State | null => {
        const edits = new Map<string, TextEdit[]>();
        const seen = new Set<string>();
        for (const p of proposals)
          for (const e of p.fixes[0].edits) {
            const k = `${p.document || ""} ${e.start} ${e.end} ${e.newText}`;
            if (seen.has(k)) continue;
            seen.add(k);
            if (!edits.has(p.document || "")) edits.set(p.document || "", []);
            edits.get(p.document || "")!.push(e);
          }
        try {
          const candidate: string = Lint.applyEdits(baseText, edits.get("") || []);
          const candidates: Imported[] = baseImported.map(imp => {
            const mine = edits.get(imp.url);
            if (!mine) return imp;
            const changed: string = Lint.applyEdits(imp.text!, mine);
            return {url: imp.url, text: changed, schema: Lint.parseShExC(changed, imp.url)};
          });
          return {text: candidate, imported: candidates, analysis: this.analyze(candidate, round + 1, candidates), bad: this.lintBad(candidate, candidates)};
        } catch (e) {
          return null; // edits collide, or the result doesn't parse
        }
      };
      const better = (now: {analysis: Analysis, bad: number}, than: {analysis: Analysis, bad: number}): boolean =>
        now.bad <= than.bad && conformant(now.analysis) >= conformant(than.analysis);
      const here = {analysis, bad};
      let taken = attempt(wanted);
      let accepted = wanted;
      if (!taken || !better(taken, here)) {
        // one of them is at fault: take them one at a time and keep those that do no harm
        accepted = [];
        taken = null;
        for (const p of wanted) {
          const trial = attempt(accepted.concat(p));
          if (trial && better(trial, taken || here)) {
            accepted.push(p);
            taken = trial;
          } else if (trial || !attempt([p])) {
            // (one that only collides with its neighbours comes round again when they are in)
            turnedDown.add(sign(p));
            rejected.push({proposal: p, reason: !trial ? "its edit leaves text that doesn't parse"
                           : trial.bad > (taken || here).bad ? "the linter finds the result worse" : "fewer nodes would conform"});
          }
        }
      }
      if (!taken || accepted.length === 0) return null;
      applied.push(...accepted);
      // (an edit to an imported document is not an edit to this text)
      trail.step(accepted.filter(p => !p.document).map(p => ({by: p, edits: p.fixes[0].edits})));
      text = taken.text;
      if (trail.text !== text)
        throw Error("schema-repair: the trail of changes and the text they made have parted");
      imported = taken.imported;
      analysis = taken.analysis;
      bad = taken.bad;
      return accepted;
    };

    const most = this.opts.maxRounds || 8;
    const everProposed = new Set<string>();
    while (rounds < most) {
      const wanted: Proposal[] = [];
      for (const p of analysis.proposals) {
        everProposed.add(sign(p));
        if (turnedDown.has(sign(p))) continue;
        if (p.rule !== "repair/add-constraint" && p.evidence.of > 1 && p.evidence.failing / p.evidence.of <= tolerance) held.set(sign(p), p);
        else wanted.push(p);
      }
      if (wanted.length === 0) break;
      ++rounds;
      const was = analysis;
      const accepted = take(wanted, rounds);
      if (!accepted) break;
      // One fault can stand in front of another -- a choice that takes in
      // the whole shape hides what is wrong inside it -- so as many
      // deficits after as before is still progress when they call for
      // something that hasn't been proposed yet.
      const progress = conformant(analysis) > conformant(was) || analysis.deficits < was.deficits
        || accepted.some(p => p.rule === "repair/add-constraint")
        || analysis.proposals.some(p => !everProposed.has(sign(p)));
      if (!progress) break; // going round in circles
    }
    // tightening comes last, and round by round too: `*` made `+` may then be made single
    for (let pass = 0; this.opts.tighten && pass < most; ++pass) {
      const wanted = analysis.tightenings.filter(p => !turnedDown.has(sign(p)));
      if (wanted.length === 0) break;
      ++rounds;
      if (!take(wanted, rounds)) break;
    }
    for (const p of applied) held.delete(sign(p));
    return {
      text, applied, held: [...held.values()], rejected, preliminary: prepared.preliminary,
      unexplained: analysis.unexplained, before: before.concat(this.absent), after: analysis.status.concat(this.absent),
      lint: this.using.lint(text, Object.assign({}, this.lintOpts, {imported})).findings, rounds,
      imports: imported.filter(imp => typeof imp.text === "string" && imp.text !== original.get(imp.url))
        .map(imp => ({url: imp.url, text: imp.text!})),
      trail,
    };
  }
}

/** does a shape expression refer to `label` */
function refersTo (expr: any, label: string): boolean {
  if (typeof expr === "string") return expr === label;
  if (expr === null || typeof expr !== "object") return false;
  if (Array.isArray(expr)) return expr.some(e => refersTo(e, label));
  if (expr.type === "TripleConstraint") return refersTo(expr.valueExpr, label);
  return ["shapeExpr", "shapeExprs", "expression", "expressions", "extends"].some(k => refersTo(expr[k], label));
}

/**
 * The shape an imported document declares as `label`, as it would be
 * written in another document: the import's own text where there is any
 * -- its layout and comments with it, and each IRI as `show` writes it
 * there -- and otherwise what can be written from its parse.  Null when
 * neither can be had.
 */
function transplant (imp: Imported, label: string, show: (iri: string) => string, indent: string): string | null {
  const decl = (imp.schema.shapes || []).find((d: any) => d.id === label);
  if (!decl) return null;
  const expr = decl.shapeExpr;
  const atom = (written: string): string => expr && expr.type === "Shape" ? written : `( ${written} )`;
  const source: Source | null = typeof imp.text === "string" && imp.schema._shapeExprLocations ? new Lint.SchemaSource(imp.text, imp.schema, imp.url) : null;
  const range = source && expr && typeof expr === "object" ? source.shapeExpr(expr) : null;
  if (!source || !range) {
    try {
      return typeof expr === "string" ? render(expr, show) : atom(render(expr, show));
    } catch (e) {
      return null;
    }
  }
  const prefixes: {[prefix: string]: string} = imp.schema._prefixes || {};
  const base: string = imp.schema._base || imp.url;
  const expand = (pname: string): string | null => {
    const colon = pname.indexOf(":");
    const ns = prefixes[pname.slice(0, colon)];
    return ns === undefined ? null : ns + pname.slice(colon + 1).replace(/\\(.)/g, "$1");
  };
  const resolve = (iri: string): string | null => {
    try {
      return new URL(iri.slice(1, -1), base).href;
    } catch (e) {
      return null;
    }
  };
  let out = "", at = range[0];
  for (const t of source.tokens) {
    if (t.start < range[0] || t.end > range[1]) continue;
    out += source.text.slice(at, t.start);
    at = t.end;
    const iri = t.kind === "pname" ? expand(t.text) : t.kind === "ref" ? expand(t.text.slice(1)) : t.kind === "iri" ? resolve(t.text) : null;
    out += iri === null ? t.text : (t.kind === "ref" ? "@" : "") + show(iri);
  }
  out += source.text.slice(at, range[1]);
  // its lines, moved to where it is going
  const from = /^[ \t]*/.exec(source.text.slice(source.text.lastIndexOf("\n", range[0] - 1) + 1))![0];
  out = out.split("\n").map((line, i) => i === 0 ? line : line.startsWith(from) ? indent + line.slice(from.length) : line).join("\n");
  return atom(out);
}

/** a group's text: its parentheses when it has its own, else from its first constraint to its last */
function groupExtent (source: Source, te: TripleExpr): {range: [number, number], close: any | null} | null {
  if (!te || typeof te !== "object") return null;
  if (te.type === "TripleConstraint") {
    const range = source.constraint(te);
    return range ? {range, close: null} : null;
  }
  const parts = (te.expressions || []).map((sub: TripleExpr) => groupExtent(source, sub));
  if (parts.length === 0 || parts.some((p: any) => p === null)) return null;
  // a part with parentheses of its own may have a cardinality after them
  const endOf = (p: {range: [number, number], close: any | null}): number => {
    if (!p.close) return p.range[1];
    const after = source.after(p.close.end);
    return after && (after.kind === "range" || (after.kind === "punct" && ["?", "*", "+"].includes(after.text))) ? after.end : p.range[1];
  };
  const union: [number, number] = [parts[0].range[0], endOf(parts[parts.length - 1])];
  const open = source.before(union[0]);
  if (open && open.kind === "punct" && open.text === "(") {
    const close = source.matching(open);
    let after = source.after(union[1]);
    if (after && after.text === ";" && after.kind === "punct") after = source.after(after.end);
    if (close && after === close) return {range: [open.start, close.end], close};
  }
  return {range: union, close: null};
}

/** a group's text with the cardinality after its parentheses, when it has both */
function wholeExtent (source: Source, te: TripleExpr): [number, number] | null {
  const extent = groupExtent(source, te);
  if (!extent) return null;
  if (!extent.close) return extent.range;
  const after = source.after(extent.close.end);
  return after && (after.kind === "range" || (after.kind === "punct" && ["?", "*", "+"].includes(after.text)))
    ? [extent.range[0], after.end] : extent.range;
}

/** those of `bars` (the linter's unparenthesized-alternative findings) that stand between two alternatives of `group`: `i` is the alternative before */
function barsBetween (source: Source, group: TripleExpr, bars: Finding[]): {bar: Finding, i: number}[] {
  const parts = (group.expressions || []).map((sub: TripleExpr) => groupExtent(source, sub));
  const found: {bar: Finding, i: number}[] = [];
  for (let i = 0; i + 1 < parts.length; ++i) {
    const left = parts[i], right = parts[i + 1];
    if (!left || !right) continue;
    const bar = bars.find(b => b.range![0] >= left.range[1] && b.range![1] <= right.range[0]);
    if (bar) found.push({bar, i});
  }
  return found;
}

/** "line 3", "lines 3 and 9", "lines 3, 9 and 12" */
function lines (findings: Finding[]): string {
  const ns = [...new Set(findings.map(f => f.location ? f.location.first_line : 0).filter(n => n > 0))];
  if (ns.length === 0) return "its line";
  return ns.length === 1 ? `line ${ns[0]}` : `lines ${ns.slice(0, -1).join(", ")} and ${ns[ns.length - 1]}`;
}

/** the edits that put one more constraint at the end of a shape's braces */
function appendConstraint (source: Source, shape: Shape, constraint: string): TextEdit[] | null {
  const range = source.shapeExpr(shape);
  if (!range) return null;
  const open = source.tokensIn(range).find(t => t.kind === "punct" && t.text === "{");
  const close = open && source.matching(open);
  if (!open || !close) return null;
  const text = source.text;
  const edits: TextEdit[] = [];
  const last = source.before(close.start)!;
  if (last !== open && !(last.kind === "punct" && last.text === ";"))
    edits.push({start: last.end, end: last.end, newText: " ;"});
  const lineStart = text.lastIndexOf("\n", close.start - 1) + 1;
  const ownLine = text.slice(lineStart, close.start).trim() === "";
  const outer = /^[ \t]*/.exec(text.slice(text.lastIndexOf("\n", open.start - 1) + 1))![0];
  const firstInside = source.after(open.end);
  const inner = firstInside && firstInside !== close && firstInside.newlinesBefore > 0
    ? /^[ \t]*/.exec(text.slice(text.lastIndexOf("\n", firstInside.start - 1) + 1))![0] : outer + "  ";
  if (ownLine)
    edits.push({start: lineStart, end: lineStart, newText: `${inner}${constraint} ;\n`});
  else {
    // braces on one line: open them out (the same edit from every constraint added, so it is made once)
    edits.push({start: close.start, end: close.start, newText: "\n"});
    edits.push({start: close.start, end: close.start, newText: `${inner}${constraint} ;\n${outer}`});
  }
  return edits;
}

/**
 * Loosen `text`, a ShExC schema (which may be empty), until `nodes`
 * conform to it, as far as that can be done.  `db` is where the nodes'
 * data is: a NeighborhoodDb, as the validator takes.
 */
export function repair (text: string, db: any, nodes: ReferenceNode[], opts: RepairOptions = {}): RepairResult {
  if (nodes.length === 0)
    throw new RepairError("no reference nodes: nothing to repair against");
  return new Repairer(db, nodes, opts).run(text);
}

/**
 * How reference nodes do against a schema as it stands, nothing changed:
 * what a host asks of a repaired schema once a change has been taken back
 * (`result.trail.revert`).  Throws what the parser throws for a text that
 * doesn't parse.
 */
export function conformance (text: string, db: any, nodes: ReferenceNode[], opts: RepairOptions = {}): NodeStatus[] {
  if (nodes.length === 0)
    throw new RepairError("no reference nodes: nothing to ask");
  return new Repairer(db, nodes, opts).status(text);
}
