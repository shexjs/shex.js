/** The core rules: what is wrong, or probably not meant, in any ShExC schema. */

import type {Finding, Fix, TextEdit} from "./edits";
import type {LintContext, Rule, RulePack} from "./linter";
import type {Token} from "./tokens";
import {format, FormatOptions} from "./format";
import {cardinalityText} from "./source";

const {unsatisfiable} = require("@shexjs/schema-analysis");

type Found = Omit<Finding, "rule" | "severity"> & Partial<Pick<Finding, "severity">>;

const XSD = "http://www.w3.org/2001/XMLSchema#";
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
/** namespaces whose terms name datatypes */
const DATATYPE_NAMESPACES = [XSD, RDF, "http://www.opengis.net/ont/geosparql#", "http://www.w3.org/1998/Math/MathML"];

/** the part of an IRI a person would call its name */
export function localName (iri: string): string {
  const m = /([^/#:]*)$/.exec(iri.replace(/[/#]+$/, ""));
  return m ? m[1] : iri;
}

/** edits between two short strings, for "did you mean" */
export function distance (a: string, b: string): number {
  const row = Array.from({length: b.length + 1}, (_, i) => i);
  for (let i = 1; i <= a.length; ++i) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; ++j) {
      const above = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return row[b.length];
}

/** the declared labels that `iri` was probably meant to be, nearest first */
export function nearMatches (iri: string, labels: Iterable<string>): string[] {
  const name = localName(iri).toLowerCase();
  const scored: [number, string][] = [];
  for (const label of labels) {
    if (label === iri) continue;
    const other = localName(label).toLowerCase();
    const d = name === other ? 0 : distance(name, other);
    if (d <= Math.max(1, Math.floor(Math.min(name.length, other.length) / 4)))
      scored.push([d, label]);
  }
  return scored.sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1])).map(s => s[1]);
}

/** visit every expression object in a schema: (object, key under its parent, parent, declaration label) */
export function walk (schema: any, visit: (obj: any, key: string | number, parent: any, shape: string) => void): void {
  const seen = new Set<object>();
  const go = (obj: any, key: string | number, parent: any, shape: string): void => {
    if (obj === null || typeof obj !== "object" || seen.has(obj)) return;
    seen.add(obj);
    if (typeof obj.type === "string") visit(obj, key, parent, shape);
    for (const k of Array.isArray(obj) ? obj.keys() : Object.keys(obj))
      if (typeof k !== "string" || k[0] !== "_")
        go(obj[k], k, obj, shape);
  };
  for (const decl of schema.shapes || [])
    go(decl, "shapes", schema, decl.id);
}

// ---- syntax

/** the token the parser stopped at, and what it would have taken */
const syntax: Rule = {
  id: "syntax",
  description: "the text is not ShExC",
  severity: "error",
  withoutParse: true,
  check (ctx): Found[] {
    const e = ctx.parseError;
    if (!e) return [];
    const message = String(e.message || e).split("\n").filter((l: string) => l.trim() !== "");
    const found: Found = {message: message[message.length - 1] === message[0] ? message[0] : `${message[0]} ${message[message.length - 1]}`.replace(/\s+/g, " ")};
    const location = e.location || (e.hash && e.hash.loc);
    if (!location) return [found];
    found.location = Object.assign({}, location, ctx.url ? {filename: ctx.url} : {});
    const lines = ctx.text.split("\n");
    const offset = (line: number, column: number): number =>
      lines.slice(0, line - 1).reduce((sum, l) => sum + l.length + 1, 0) + column;
    const at = offset(location.first_line, location.first_column);
    found.range = [at, offset(location.last_line, location.last_column)];
    const expected: string[] = (e.hash && e.hash.expected || e.expected || []).map((x: string) => x.replace(/^'|'$/g, ""));
    const unexpected = ctx.text.slice(found.range[0], found.range[1]);
    found.message = `unexpected ${unexpected === "" ? "end of schema" : "`" + unexpected.split("\n")[0] + "`"}`
      + (expected.length && expected.length <= 6 ? `: expected ${expected.join(", ")}` : "");
    // Would one small edit let the parser get further?  Then that is very
    // likely what was left out.
    const before = [...ctx.tokens].reverse().find(t => t.end <= at && t.kind !== "comment");
    const tries: {title: string, start: number, end: number, newText: string, needs: string}[] = [];
    if (before) {
      tries.push({title: "add the missing `;`", start: before.end, end: before.end, newText: " ;", needs: ";"});
      tries.push({title: "add the missing `}`", start: before.end, end: before.end, newText: " }", needs: "}"});
      tries.push({title: "add the missing `)`", start: before.end, end: before.end, newText: " )", needs: ")"});
    }
    const fixes: Fix[] = [];
    for (const t of tries) {
      if (!expected.includes(t.needs)) continue;
      const edited = ctx.text.slice(0, t.start) + t.newText + ctx.text.slice(t.end);
      let further = false;
      try {
        ctx.parse(edited);
        further = true;
      } catch (again: any) {
        const where = again.location || (again.hash && again.hash.loc);
        further = !!where && offset(where.first_line, where.first_column) > at + t.newText.length;
      }
      if (further)
        fixes.push({title: t.title, edits: [{start: t.start, end: t.end, newText: t.newText}], changesMeaning: false});
    }
    if (fixes.length) {
      found.fixes = fixes.slice(0, 1);
      found.message += ` (${fixes[0].title.replace("add the", "is there a")}?)`.replace("?)", " before it?)");
    }
    return [found];
  },
};

// ---- unsatisfiable

/** Rule option `anyValue(predicate)`: may `[ ]` on this predicate be
 * rewritten `.`?  A pack that knows what an empty value set was meant for
 * somewhere -- and has a rule of its own to say so -- answers false there. */
const unsat: Rule = {
  id: "unsatisfiable",
  description: "an expression that no data can satisfy",
  severity: "error",
  check (ctx): Found[] {
    let found: any[];
    try {
      found = unsatisfiable(ctx.merged);
    } catch (e) {
      // a reference to nothing: `undefined-reference` says so
      return [];
    }
    const out: Found[] = [];
    for (const u of found) {
      if (!ctx.source!.owns(u.at.location) && u.at.location) continue; // in an import: lint that
      const what: {[effect: string]: string} = {
        declaration: "nothing can conform to this shape",
        alternative: "this alternative can never be taken",
        constraint: "this constraint can never be matched",
        vacuous: "this is satisfiable only by having none of it",
        part: "this part can never be satisfied",
      };
      const found: Found = {
        message: `${what[u.effect] || "unsatisfiable"}: ${u.reason}`,
        shape: u.shape,
        location: u.at.location,
        severity: u.effect === "declaration" ? "error" : "warning",
      };
      // `[ ]` and nothing else: whoever wrote it meant some value, and didn't
      // say which.  `.` is the least that can be made of that; what the
      // value should be is for its author, or a repair with data, to say.
      const empty = u.expr && u.expr.type === "NodeConstraint" && Array.isArray(u.expr.values) && u.expr.values.length === 0
            && Object.keys(u.expr).every(k => k === "type" || k === "values");
      const range = empty ? ctx.source!.shapeExpr(u.expr) : null;
      if (range && ctx.source!.text.slice(range[0], range[1]).replace(/\s+/g, "") === "[]"
          && !(ctx.options && ctx.options.anyValue && !ctx.options.anyValue(u.predicate))) {
        found.range = range;
        found.fixes = [{title: "write `.`, which admits any value", edits: [{start: range[0], end: range[1], newText: "."}], changesMeaning: true}];
      }
      out.push(found);
    }
    return out;
  },
};

// ---- a datatype written as a value

const datatypeInValueSet: Rule = {
  id: "datatype-in-value-set",
  description: "a value set whose value is a datatype's name: `[ xsd:string ]` matches the IRI, not strings",
  severity: "warning",
  check (ctx): Found[] {
    const out: Found[] = [];
    walk(ctx.schema, (obj, _key, _parent, shape) => {
      if (obj.type !== "NodeConstraint" || !Array.isArray(obj.values) || obj.values.length === 0) return;
      if (!obj.values.every((v: any) => typeof v === "string" && DATATYPE_NAMESPACES.some(ns => v.startsWith(ns)))) return;
      const range = ctx.source!.shapeExpr(obj);
      const names = obj.values.map(ctx.show);
      const found: Found = {
        message: `\`[ ${names.join(" ")} ]\` admits only the IRI${names.length > 1 ? "s" : ""} ${names.join(", ")}; `
          + `for values of ${names.length > 1 ? "those datatypes" : "that datatype"}, write ${names.join(" OR ")}`,
        shape,
      };
      if (range) {
        found.range = range;
        found.location = ctx.source!.location(range);
        const tokens = ctx.source!.tokensIn(range);
        // only the plain case is rewritten: a value set and nothing else
        if (tokens.length === names.length + 2 && tokens[0].text === "[" && tokens[tokens.length - 1].text === "]")
          found.fixes = [{
            title: `write ${names.join(" OR ")}`,
            edits: [{start: range[0], end: range[1], newText: tokens.slice(1, -1).map(t => t.text).join(" OR ")}],
            changesMeaning: true,
          }];
      }
      out.push(found);
    });
    return out;
  },
};

// ---- references

const undefinedReference: Rule = {
  id: "undefined-reference",
  description: "a reference to a shape that is not declared",
  severity: "error",
  check (ctx): Found[] {
    if (!ctx.importsLoaded) return []; // it may be in an import nobody showed us
    const out: Found[] = [];
    const reported = new Set<string>();
    walk(ctx.schema, (obj, _key, _parent, shape) => {
      // references are strings where a shape expression goes
      const refs: string[] = [];
      for (const k of ["valueExpr", "shapeExpr"])
        if (typeof obj[k] === "string") refs.push(obj[k]);
      for (const k of ["shapeExprs", "extends", "restricts"])
        for (const r of Array.isArray(obj[k]) ? obj[k] : [])
          if (typeof r === "string") refs.push(r);
      for (const ref of refs) {
        if (ctx.declared.has(ref) || reported.has(ref)) continue;
        reported.add(ref);
        const near = nearMatches(ref, ctx.declared.keys());
        const places = ctx.source!.references(ref);
        const base: Found = {
          message: `${ctx.show(ref)} is not declared` + (near.length ? `; did you mean ${near.slice(0, 3).map(ctx.show).join(" or ")}?` : ""),
          shape,
        };
        if (places.length === 0) out.push(base);
        for (const range of places) {
          const found: Found = Object.assign({}, base, {range, location: ctx.source!.location(range)});
          if (near.length) {
            const sigil = /^[@&$]/.exec(ctx.source!.slice(range));
            found.fixes = near.slice(0, 3).map(label => ({
              title: `refer to ${ctx.show(label)}`,
              edits: [{start: range[0], end: range[1], newText: (sigil ? sigil[0] : "@") + ctx.show(label)}],
              changesMeaning: true,
            }));
          }
          out.push(found);
        }
      }
    });
    return out;
  },
};

const datatypeLooksLikeShape: Rule = {
  id: "datatype-is-a-shape",
  description: "a datatype with the name of a declared shape: probably a reference missing its `@`",
  severity: "warning",
  check (ctx): Found[] {
    const out: Found[] = [];
    walk(ctx.schema, (obj, _key, _parent, shape) => {
      if (obj.type !== "NodeConstraint" || typeof obj.datatype !== "string") return;
      if (DATATYPE_NAMESPACES.some(ns => obj.datatype.startsWith(ns))) return;
      const same = ctx.declared.has(obj.datatype) ? [obj.datatype]
        : [...ctx.declared.keys()].filter(label => localName(label) === localName(obj.datatype));
      if (same.length === 0) return;
      const found: Found = {
        message: `${ctx.show(obj.datatype)} is read as a datatype (literals typed ${ctx.show(obj.datatype)}); `
          + `the shape is @${ctx.show(same[0])}`,
        shape,
      };
      const range = ctx.source!.shapeExpr(obj);
      if (range) {
        const token = ctx.source!.tokensIn(range)[0];
        if (token && (token.kind === "pname" || token.kind === "iri")) {
          found.range = [token.start, token.end];
          found.location = ctx.source!.location(found.range);
          found.fixes = same.slice(0, 3).map(label => ({
            title: `refer to the shape @${ctx.show(label)}`,
            edits: [{start: token.start, end: token.end, newText: "@" + ctx.show(label)}],
            changesMeaning: true,
          }));
        }
      }
      out.push(found);
    });
    return out;
  },
};

// ---- `;` and `|` side by side

/**
 * `|` binds loosest: in `{ a ; b | c ; d }` it splits the whole shape in
 * two -- (a ; b) or (c ; d) -- which is seldom what was meant when b and c
 * are two ways to say one thing.  What gives it away is a `;` list written
 * straight beside a bar, with no parentheses of its own:
 *
 *   { a ; b | c ; d }                the rule's case
 *   { a ; ( b ) | ( c ) }            too: the first alternative is `a ; ( b )`
 *   { ( a ; b ) | ( c ; d ) }        not: each alternative says where it ends
 *   { x ; ( a ; b | c ; d ) }        not: the choice has parentheses round it
 *
 * A fix is offered where the text says which two things the bar was meant
 * to choose between: two constraints for one predicate (or a pair a rule
 * pack vouches for), or two things each in parentheses of its own.
 */

/** the edits that make `a ; | b` into `( a | b )` */
function parenthesizePair (ctx: LintContext, left: [number, number], right: [number, number], bar: number): TextEdit[] {
  const after = ctx.source!.after(left[1]);
  const edits: TextEdit[] = [{start: left[0], end: left[0], newText: "( "}];
  // a `;` after the left constraint goes: `( a | b )` needs none there
  if (after && after.text === ";" && after.start < bar)
    edits.push({start: left[1], end: after.end, newText: ""});
  edits.push({start: right[1], end: right[1], newText: " )"});
  return edits;
}

/** Rule option `pair(left, right)`: may a pack say which two constraints a
 * bar was meant to choose between (the default: two with one predicate). */
const unparenthesizedAlternative: Rule = {
  id: "unparenthesized-alternative",
  description: "`|` beside `;`-separated constraints, with no parentheses to say how far it reaches",
  severity: "warning",
  check (ctx): Found[] {
    const out: Found[] = [];
    const source = ctx.source!;
    const tokens = source.tokens.filter(t => t.kind !== "comment");
    const punct = (t: Token | null | undefined, text: string): boolean => !!t && t.kind === "punct" && t.text === text;
    const edge = (te: any, last: boolean): any => typeof te === "object" && te !== null && Array.isArray(te.expressions)
      ? edge(te.expressions[last ? te.expressions.length - 1 : 0], last) : te;
    const rangeOf = (te: any, last: boolean): [number, number] | null => {
      const tc = edge(te, last);
      return tc && typeof tc === "object" ? source.constraint(tc) : null;
    };
    /** the bracket a place in the text is directly inside */
    const container = (offset: number): Token | null => {
      let depth = 0;
      for (let i = tokens.length - 1; i >= 0; --i) {
        const t = tokens[i];
        if (t.start >= offset || t.kind !== "punct") continue;
        if (")}]".includes(t.text)) ++depth;
        else if ("({[".includes(t.text)) { if (depth === 0) return t; --depth; }
      }
      return null;
    };
    /** a closing parenthesis and the cardinality that may follow it */
    const through = (close: Token): number => {
      const next = source.after(close.end);
      return next && (next.kind === "range" || (next.kind === "punct" && ["?", "*", "+"].includes(next.text))) ? next.end : close.end;
    };
    /** the parentheses that hold exactly this expression, if it has them */
    const parensOf = (te: any): [number, number] | null => {
      const first = rangeOf(te, false), last = rangeOf(te, true);
      if (!first || !last) return null;
      // outward from its first constraint to the first bracket that holds its last
      for (let open = container(first[0]); open; open = container(open.start)) {
        if (!punct(open, "(")) return null;
        const close = source.matching(open);
        if (!close) return null;
        if (close.start < last[1]) continue;
        // its own, if nothing else is in them
        if (te.type === "TripleConstraint") {
          const inside = tokens.filter(t => t.start >= open.end && t.end <= close.start);
          if (inside.length === 0 || inside[0].start !== first[0] || inside.some(t => t.kind === "punct" && (t.text === ";" || t.text === "|") && t.start >= last[1])) return null;
        }
        return [open.start, through(close)];
      }
      return null;
    };
    walk(ctx.schema, (obj, _key, _parent, shape) => {
      if (obj.type !== "OneOf") return;
      const alternatives: any[] = obj.expressions;
      const first = rangeOf(alternatives[0], false), end = rangeOf(alternatives[alternatives.length - 1], true);
      if (!first || !end) return;
      // A choice is everything in its brackets: the innermost that hold its
      // first constraint and its last.  In parentheses, the author has said
      // how far it reaches.
      let open = container(first[0]), close = open && source.matching(open);
      while (open && close && close.start < end[1]) {
        open = container(open.start);
        close = open && source.matching(open);
      }
      if (!open || !close || !punct(open, "{")) return;
      const opened: Token = open, closed: Token = close;
      const bars: (Token | null)[] = [];
      for (let i = 0; i + 1 < alternatives.length; ++i) {
        const left = rangeOf(alternatives[i], true), right = rangeOf(alternatives[i + 1], false);
        const bar = left && right ? tokens.find(t => t.start >= left[1] && punct(t, "|")) : null;
        bars.push(bar && right && bar.start <= right[0] ? bar : null);
      }
      /** a `;` list written straight into the choice, with no parentheses of its own */
      const loose = (i: number): boolean => {
        const alt = alternatives[i];
        if (!alt || alt.type !== "EachOf") return false;
        const from = i === 0 ? opened.end : bars[i - 1] ? bars[i - 1]!.end : -1;
        const head = from === -1 ? null : source.after(from);
        const last = rangeOf(alt, true);
        if (!head || !last) return false;
        if (!punct(head, "(")) return true;
        const match = source.matching(head);
        // parentheses from its start that don't reach its end are a part's, not its own
        if (!match || match.start < last[1]) return true;
        const next = source.after(through(match));
        return !(next === null || punct(next, "|") || next === closed || (punct(next, ";") && (source.after(next.end) === closed || punct(source.after(next.end), "|"))));
      };
      /** what stands next to a bar: an alternative, or the part of a `;` list nearest it */
      const beside = (i: number, last: boolean): any => {
        const alt = alternatives[i];
        return loose(i) ? alt.expressions[last ? alt.expressions.length - 1 : 0] : alt;
      };
      for (let i = 0; i + 1 < alternatives.length; ++i) {
        const bar = bars[i];
        if (!bar || !(loose(i) || loose(i + 1))) continue;
        const found: Found = {
          message: "this `|` divides the whole shape: everything before it, or everything after it",
          shape,
          range: [bar.start, bar.end],
          location: source.location([bar.start, bar.end]),
        };
        const left = beside(i, true), right = beside(i + 1, false);
        const leftParens = left && parensOf(left), rightParens = right && parensOf(right);
        const leftRange = left && left.type === "TripleConstraint" ? source.constraint(left) : null;
        const rightRange = right && right.type === "TripleConstraint" ? source.constraint(right) : null;
        if (leftParens && rightParens) {
          // each in parentheses of its own: the author marked them off, and the run of them is the choice
          let j = i + 1, end = rightParens;
          while (j + 1 < alternatives.length && bars[j] && !loose(j)) {
            const next = parensOf(beside(j + 1, false));
            if (!next) break;
            end = next;
            ++j;
          }
          found.message += "; if it chooses between the parenthesized groups beside it, parenthesize them together";
          found.fixes = [{title: "parenthesize the groups beside the `|` together",
                          edits: [{start: leftParens[0], end: leftParens[0], newText: "( "}, {start: end[1], end: end[1], newText: " )"}],
                          changesMeaning: true}];
        } else if (leftRange && rightRange && !leftParens && !rightParens
                   && (ctx.options && ctx.options.pair ? ctx.options.pair(left, right) : left.predicate === right.predicate)) {
          found.message += `; if it chooses between the ${ctx.show(left.predicate)} before it and the ${ctx.show(right.predicate)} after it, parenthesize those two`;
          found.fixes = [{title: "parenthesize the two constraints beside the `|`",
                          edits: parenthesizePair(ctx, leftRange, rightRange, bar.start), changesMeaning: true}];
        } else
          found.message += "; parenthesize the alternatives to say how far it reaches";
        out.push(found);
      }
    });
    return out;
  },
};

/**
 * `( :p A | :p B )`: a choice between constraints that are all for one
 * predicate, which is one constraint whose value is either -- `:p A OR B`.
 *
 * The two say the same where the cardinalities line up: each alternative
 * once (the group's cardinality is then the constraint's), or each at
 * most once.  Where each alternative may repeat, one constraint also
 * admits a mix -- `( :p A * | :p B * )` is all A or all B, `:p A OR B *`
 * is any of either -- so there the fix says that it changes what
 * conforms.  Nothing is offered where the alternatives differ in
 * cardinality, or carry annotations or actions of their own: there is no
 * one constraint to hang them on.
 */
const samePredicateAlternative: Rule = {
  id: "same-predicate-alternative",
  description: "alternatives that are all constraints for one predicate: one constraint whose value is either",
  severity: "info",
  check (ctx): Found[] {
    const out: Found[] = [];
    const source = ctx.source!;
    const bare = (te: any): boolean => !te.annotations && !te.semActs && !te.id;
    const card = (te: any): [number, number] => [te.min === undefined ? 1 : te.min, te.max === undefined ? 1 : te.max];
    walk(ctx.schema, (obj, _key, _parent, shape) => {
      if (obj.type !== "OneOf" || !bare(obj)) return;
      const alternatives: any[] = obj.expressions;
      const first = alternatives[0];
      if (alternatives.length < 2 || !alternatives.every(a => a && typeof a === "object" && a.type === "TripleConstraint" && bare(a)
                                                         && a.predicate === first.predicate && !!a.inverse === !!first.inverse
                                                         && card(a).join() === card(first).join()))
        return;
      const [innerMin, innerMax] = card(first), [outerMin, outerMax] = card(obj);
      let min: number, max: number;
      if (innerMin === 1 && innerMax === 1) [min, max] = [outerMin, outerMax];
      else if (outerMin === 1 && outerMax === 1) [min, max] = [innerMin, innerMax];
      else return;
      const same = innerMax === 0 || innerMax === 1;
      const parts = alternatives.map(a => source.constraintParts(a));
      if (parts.some(p => p === null || p.value === null)) return;
      // all of the choice: its parentheses and their cardinality when it has its own, else from its first constraint to its last
      let range: [number, number] = [parts[0]!.range[0], parts[parts.length - 1]!.range[1]];
      const open = source.before(range[0]);
      if (open && open.kind === "punct" && open.text === "(") {
        const close = source.matching(open);
        let after = source.after(range[1]);
        if (after && after.kind === "punct" && after.text === ";") after = source.after(after.end);
        if (close && after === close) {
          const next = source.after(close.end);
          range = [open.start, next && (next.kind === "range" || (next.kind === "punct" && ["?", "*", "+"].includes(next.text))) ? next.end : close.end];
        }
      }
      // comments between the alternatives stay, each after the value it followed
      const indent = /^[ \t]*/.exec(ctx.text.slice(ctx.text.lastIndexOf("\n", range[0] - 1) + 1))![0];
      const comments = (from: number, to: number): string[] =>
        source.tokens.filter(t => t.kind === "comment" && t.start >= from && t.end <= to).map(t => t.text);
      let text = source.slice(parts[0]!.predicate);
      for (let i = 0; i < parts.length; ++i) {
        const kept = i === 0 ? comments(range[0], parts[0]!.value![0]) : comments(parts[i - 1]!.value![1], parts[i]!.value![0]);
        text += (i === 0 ? "" : " OR") + (kept.length ? " " + kept.join("\n" + indent + "  ") + "\n" + indent + "  " : " ")
          + source.slice(parts[i]!.value!);
      }
      const cardinality = cardinalityText(min, max);
      if (cardinality) text += " " + cardinality;
      const trailing = comments(parts[parts.length - 1]!.value![1], range[1]);
      if (trailing.length) text += " " + trailing.join("\n" + indent + "  ") + "\n" + indent;
      const name = (first.inverse ? "^" : "") + ctx.show(first.predicate);
      out.push({
        message: `these alternatives are all ${name}: one constraint whose value is either `
          + (same ? "says the same" : "says nearly the same (it also admits some of each, where this is all of one or all of another)"),
        shape, range, location: source.location(range),
        fixes: [{title: `write one ${name} constraint, with OR`, edits: [{start: range[0], end: range[1], newText: text}],
                 changesMeaning: !same}],
      });
    });
    return out;
  },
};

// ---- prefixes

const unusedPrefix: Rule = {
  id: "unused-prefix",
  description: "a PREFIX that nothing uses",
  severity: "info",
  check (ctx): Found[] {
    const out: Found[] = [];
    const tokens = ctx.tokens.filter(t => t.kind !== "comment");
    const declared: {prefix: string, from: Token, to: Token}[] = [];
    const used = new Set<string>();
    tokens.forEach((t, i) => {
      const prev = tokens[i - 1], next = tokens[i + 1];
      if (t.kind === "pname" && prev && prev.kind === "word" && /^prefix$/i.test(prev.text) && next && next.kind === "iri")
        declared.push({prefix: t.text.slice(0, -1), from: prev, to: next});
      else if (t.kind === "pname" || t.kind === "ref")
        used.add(t.text.replace(/^@/, "").split(":")[0]);
    });
    for (const d of declared) {
      if (used.has(d.prefix)) continue;
      // the directive and, when it has a line to itself, the line
      let start = d.from.start, end = d.to.end;
      const lineStart = ctx.text.lastIndexOf("\n", start - 1) + 1;
      const lineEnd = ctx.text.indexOf("\n", end);
      if (ctx.text.slice(lineStart, start).trim() === "" && lineEnd !== -1 && ctx.text.slice(end, lineEnd).trim() === "") {
        start = lineStart;
        end = lineEnd + 1;
      }
      out.push({
        message: `PREFIX ${d.prefix}: is never used`,
        range: [d.from.start, d.to.end],
        location: ctx.source!.location([d.from.start, d.to.end]),
        fixes: [{title: `remove PREFIX ${d.prefix}:`, edits: [{start, end, newText: ""}], changesMeaning: false}],
      });
    }
    return out;
  },
};

// ---- layout

const formatRule: Rule = {
  id: "format",
  description: "the schema is not laid out as the formatter would lay it out",
  severity: "info",
  optIn: true,
  check (ctx): Found[] {
    let formatted: string;
    try {
      formatted = format(ctx.text, ctx.options as FormatOptions || {});
    } catch (e) {
      return [];
    }
    if (formatted === ctx.text) return [];
    // point at the first line that would change
    const was = ctx.text.split("\n"), now = formatted.split("\n");
    let line = 0;
    while (line < was.length && was[line] === now[line]) ++line;
    return [{
      message: "the formatter would lay this out differently",
      location: {first_line: line + 1, first_column: 0, last_line: line + 1, last_column: (was[line] || "").length},
      fixes: [{title: "format the schema", edits: [{start: 0, end: ctx.text.length, newText: formatted}], changesMeaning: false}],
    }];
  },
};

export const coreRules: RulePack = {
  name: "core",
  rules: [syntax, unsat, undefinedReference, datatypeLooksLikeShape, datatypeInValueSet, unparenthesizedAlternative,
          samePredicateAlternative, unusedPrefix, formatRule],
};
