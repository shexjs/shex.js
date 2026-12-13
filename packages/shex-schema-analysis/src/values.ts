/**
 * Node constraints, read as sets of terms: whether a term is in one, whether
 * several have anything in common, and a term that is in all of them.
 *
 * This is a second reading of what the validator reads, kept deliberately
 * smaller: it answers "could this be" for analysis and proposes candidates
 * for synthesis, and what it proposes is validated by the real validator
 * before anyone is told it conforms.
 */
import {NodeConstraint, LdTerm, XSD, RDF} from "./types";
import {sampleRegex} from "./regex-sample";

export type Kind = "iri" | "bnode" | "literal";

const NUMERIC = ["integer", "decimal", "float", "double", "nonPositiveInteger", "negativeInteger", "long", "int",
                 "short", "byte", "nonNegativeInteger", "unsignedLong", "unsignedInt", "unsignedShort",
                 "unsignedByte", "positiveInteger"].map(n => XSD + n);
const INTEGERS: {[dt: string]: [number, number]} = {
  integer: [-Infinity, Infinity], long: [-Infinity, Infinity], int: [-2147483648, 2147483647],
  short: [-32768, 32767], byte: [-128, 127], nonNegativeInteger: [0, Infinity], positiveInteger: [1, Infinity],
  nonPositiveInteger: [-Infinity, 0], negativeInteger: [-Infinity, -1], unsignedLong: [0, Infinity],
  unsignedInt: [0, 4294967295], unsignedShort: [0, 65535], unsignedByte: [0, 255],
};
const NUMERIC_FACETS = ["mininclusive", "minexclusive", "maxinclusive", "maxexclusive", "totaldigits", "fractiondigits"];
const LEXICAL: {[dt: string]: RegExp} = {
  boolean: /^(true|false|0|1)$/,
  decimal: /^[+-]?(\d+(\.\d*)?|\.\d+)$/,
  float: /^([+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?|[+-]?INF|NaN)$/,
  double: /^([+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?|[+-]?INF|NaN)$/,
  date: /^-?\d{4,}-\d\d-\d\d(Z|[+-]\d\d:\d\d)?$/,
  dateTime: /^-?\d{4,}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)?$/,
  time: /^\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)?$/,
  gYear: /^-?\d{4,}(Z|[+-]\d\d:\d\d)?$/,
};

export function kindOf (term: LdTerm): Kind {
  return typeof term !== "string" ? "literal" : term.startsWith("_:") ? "bnode" : "iri";
}

export function datatypeOf (term: LdTerm): string | null {
  if (typeof term === "string")
    return null;
  return term.language ? RDF + "langString" : term.type || XSD + "string";
}

/** what a facet is tested against: an IRI, a literal's lexical form */
export function lexicalOf (term: LdTerm): string {
  return typeof term === "string" ? (term.startsWith("_:") ? term.slice(2) : term) : term.value;
}

export function termKey (term: LdTerm): string {
  return typeof term === "string" ? term : JSON.stringify([term.value, term.type || "", (term.language || "").toLowerCase()]);
}

function numberOf (v: any): number {
  return typeof v === "object" && v !== null ? Number(v.value) : Number(v);
}

/** does a value-set member admit the term */
function memberMatches (term: LdTerm, member: any): boolean {
  const kind = kindOf(term);
  if (typeof member === "string")
    return term === member;
  if (member.type === undefined || "value" in member) {           // an ObjectLiteral
    if (kind !== "literal")
      return false;
    const lit = term as {value: string, type?: string, language?: string};
    return lit.value === member.value
      && (lit.language || "").toLowerCase() === (member.language || "").toLowerCase()
      && (lit.language ? true : (lit.type || XSD + "string") === (member.type || XSD + "string"));
  }
  const stemMatches = (stem: any, s: string): boolean =>
        typeof stem === "object" ? true /* Wildcard */ : s.startsWith(stem);
  const excluded = (test: (ex: any) => boolean): boolean => (member.exclusions || []).some(test);
  switch (member.type) {
  case "IriStem":
    return kind === "iri" && stemMatches(member.stem, term as string);
  case "IriStemRange":
    return kind === "iri" && stemMatches(member.stem, term as string)
      && !excluded(ex => typeof ex === "string" ? ex === term : (term as string).startsWith(ex.stem));
  case "LiteralStem":
    return kind === "literal" && stemMatches(member.stem, lexicalOf(term));
  case "LiteralStemRange":
    return kind === "literal" && stemMatches(member.stem, lexicalOf(term))
      && !excluded(ex => typeof ex === "string" ? ex === lexicalOf(term) : lexicalOf(term).startsWith(ex.stem));
  case "Language":
    return kind === "literal" && ((term as any).language || "").toLowerCase() === member.languageTag.toLowerCase();
  case "LanguageStem":
  case "LanguageStemRange": {
    const tag = kind === "literal" ? ((term as any).language || "").toLowerCase() : "";
    if (!tag)
      return false;
    const under = (stem: any): boolean =>
          typeof stem === "object" || stem === "" || tag === stem.toLowerCase() || tag.startsWith(stem.toLowerCase() + "-");
    return under(member.stem)
      && !excluded(ex => typeof ex === "string" ? tag === ex.toLowerCase() : under(ex.stem));
  }
  }
  return false;
}

/** is the term in the node constraint's set */
export function termMatches (term: LdTerm, nc: NodeConstraint): boolean {
  const kind = kindOf(term);
  if (nc.nodeKind !== undefined
      && !(nc.nodeKind === kind || (nc.nodeKind === "nonliteral" && kind !== "literal")))
    return false;
  if (nc.datatype !== undefined) {
    if (datatypeOf(term) !== nc.datatype)
      return false;
    const local = nc.datatype.startsWith(XSD) ? nc.datatype.slice(XSD.length) : "";
    const lexical = INTEGERS[local] ? /^[+-]?\d+$/ : LEXICAL[local];
    if (lexical && !lexical.test(lexicalOf(term)))
      return false;
    if (INTEGERS[local] && (Number(lexicalOf(term)) < INTEGERS[local][0] || Number(lexicalOf(term)) > INTEGERS[local][1]))
      return false;
  }
  if (nc.values !== undefined && !nc.values.some((m: any) => memberMatches(term, m)))
    return false;
  const lex = lexicalOf(term);
  const length = Array.from(lex).length;
  if (nc.length !== undefined && length !== nc.length) return false;
  if (nc.minlength !== undefined && length < nc.minlength) return false;
  if (nc.maxlength !== undefined && length > nc.maxlength) return false;
  if (nc.pattern !== undefined) {
    try {
      if (!new RegExp(nc.pattern, (nc.flags || "").replace(/[^imsu]/g, "")).test(lex))
        return false;
    } catch (e) {
      // a pattern JavaScript can't read is not a reason to say no
    }
  }
  if (NUMERIC_FACETS.some(f => nc[f] !== undefined)) {
    if (kind !== "literal" || !NUMERIC.includes(datatypeOf(term)!))
      return false;
    const n = Number(lex);
    if (Number.isNaN(n)) return false;
    if (nc.mininclusive !== undefined && !(n >= numberOf(nc.mininclusive))) return false;
    if (nc.minexclusive !== undefined && !(n > numberOf(nc.minexclusive))) return false;
    if (nc.maxinclusive !== undefined && !(n <= numberOf(nc.maxinclusive))) return false;
    if (nc.maxexclusive !== undefined && !(n < numberOf(nc.maxexclusive))) return false;
    const digits = lex.replace(/^[+-]/, "").replace(/[eE].*$/, "");
    const [whole, fraction = ""] = digits.split(".");
    if (nc.totaldigits !== undefined
        && (whole.replace(/^0+/, "") + fraction.replace(/0+$/, "")).length > nc.totaldigits) return false;
    if (nc.fractiondigits !== undefined && fraction.replace(/0+$/, "").length > nc.fractiondigits) return false;
  }
  return true;
}

/** the kinds of term a node constraint can admit at all */
export function kindsOf (nc: NodeConstraint): Set<Kind> {
  let kinds = new Set<Kind>(["iri", "bnode", "literal"]);
  const only = (allowed: Kind[]): void => { kinds = new Set(allowed.filter(k => kinds.has(k))); };
  if (nc.nodeKind === "nonliteral") only(["iri", "bnode"]);
  else if (nc.nodeKind !== undefined) only([nc.nodeKind]);
  if (nc.datatype !== undefined || NUMERIC_FACETS.some(f => nc[f] !== undefined)) only(["literal"]);
  if (nc.values !== undefined) {
    const members = new Set<Kind>();
    for (const m of nc.values) {
      if (typeof m === "string") members.add("iri");
      else if (m.type === "IriStem" || m.type === "IriStemRange") members.add("iri");
      else members.add("literal");
    }
    only(Array.from(members));
  }
  return kinds;
}

/** a node constraint, about as ShExC writes it */
export function showNC (nc: NodeConstraint, show: (iri: string) => string): string {
  const parts: string[] = [];
  if (nc.nodeKind) parts.push(nc.nodeKind.toUpperCase());
  if (nc.datatype) parts.push(show(nc.datatype));
  if (nc.values) parts.push("[" + nc.values.map((m: any) => showMember(m, show)).join(" ") + "]");
  for (const f of ["length", "minlength", "maxlength"].concat(NUMERIC_FACETS))
    if (nc[f] !== undefined)
      parts.push(f.replace(/^(min|max|total|fraction)/, m => m.toUpperCase()).toUpperCase() + " " + (typeof nc[f] === "object" ? nc[f].value : nc[f]));
  if (nc.pattern !== undefined) parts.push("/" + nc.pattern + "/" + (nc.flags || ""));
  return parts.join(" ") || ".";
}

export function showTerm (term: LdTerm, show: (iri: string) => string): string {
  if (typeof term === "string")
    return term.startsWith("_:") ? term : show(term);
  if (term.language)
    return JSON.stringify(term.value) + "@" + term.language;
  if (term.type === XSD + "integer" || term.type === XSD + "decimal" || term.type === XSD + "boolean")
    return term.value;
  return JSON.stringify(term.value) + (term.type && term.type !== XSD + "string" ? "^^" + show(term.type) : "");
}

function showMember (m: any, show: (iri: string) => string): string {
  if (typeof m === "string" || m.type === undefined || "value" in m)
    return showTerm(m, show);
  const stem = (s: any, iri: boolean): string => typeof s === "object" ? "." : iri ? show(s) : JSON.stringify(s);
  const minus = (m.exclusions || []).map((ex: any) =>
    " - " + (typeof ex === "string" ? (m.type === "IriStemRange" ? show(ex) : m.type === "LanguageStemRange" ? "@" + ex : JSON.stringify(ex))
             : stem(ex.stem, m.type === "IriStemRange") + "~")).join("");
  switch (m.type) {
  case "IriStem":
  case "IriStemRange": return stem(m.stem, true) + "~" + minus;
  case "LiteralStem":
  case "LiteralStemRange": return stem(m.stem, false) + "~" + minus;
  case "Language": return "@" + m.languageTag;
  default: return "@" + (typeof m.stem === "object" ? "" : m.stem) + "~" + minus;
  }
}

/** the value-set members that are single terms, when every member is one */
function exactValues (nc: NodeConstraint): LdTerm[] | null {
  if (nc.values === undefined)
    return null;
  return nc.values.every((m: any) => typeof m === "string" || m.type === undefined || "value" in m) ? nc.values : null;
}

/** the constraints a node constraint makes, by facet: what it is apart from
 * what is said about it */
function facetsOf (nc: NodeConstraint): {[facet: string]: string} {
  const out: {[facet: string]: string} = {};
  for (const k of Object.keys(nc))
    if (!["type", "id", "annotations", "semActs"].includes(k))
      out[k] = JSON.stringify(nc[k]);
  return out;
}

/** every term that satisfies `nc` satisfies `wider`: `wider` asks nothing
 * `nc` doesn't ask too (a reading by syntax -- `IRI /^a/` is within `IRI`,
 * and that `[1]` is within `xsd:integer` is not seen here) */
function within (nc: NodeConstraint, wider: NodeConstraint): boolean {
  const mine = facetsOf(nc), theirs = facetsOf(wider);
  return Object.keys(theirs).every(k => mine[k] === theirs[k]);
}

/** the kinds of conflict between node constraints: what `kind` says in a finding */
export type ValueConflictKind = "node-kind" | "datatype" | "numeric-range" | "length" | "value-set" | "excluded";

/**
 * Why no term can satisfy all of `ncs` and none of `nots`, or null when
 * that isn't shown.  Null is not "something can": patterns are not compared
 * with each other, and stems only where a finite set settles it.
 */
function ncWhy (ncs: NodeConstraint[], nots: NodeConstraint[], show: (iri: string) => string): [ValueConflictKind, string] | null {
  const all = (): string => ncs.map(nc => showNC(nc, show)).join(" AND ");
  const excluding = (): string => nots.map(nc => "NOT " + showNC(nc, show)).join(" AND ");
  // a value set with nothing in it admits nothing, whatever stands beside it
  if (ncs.some(nc => nc.values !== undefined && nc.values.length === 0))
    return ["value-set", ncs.length === 1
      ? "an empty value set admits no value"
      : `no term is ${all()}: the value set is empty`];
  // kinds: what the constraints leave, less what a bare NOT IRI (or the like) takes away
  let kinds: Kind[] = ["iri", "bnode", "literal"];
  for (const nc of ncs)
    kinds = kinds.filter(k => kindsOf(nc).has(k));
  if (ncs.length && kinds.length === 0)
    return ["node-kind", `no term is ${all()}: they are different kinds of node`];
  for (const not of nots)
    if (Object.keys(facetsOf(not)).join() === "nodeKind")
      kinds = kinds.filter(k => !kindsOf(not).has(k));
  if (kinds.length === 0)
    return ["node-kind", `no term is ${[all(), excluding()].filter(s => s).join(" AND ")}: no kind of node is left`];
  // datatypes
  const datatypes = Array.from(new Set(ncs.filter(nc => nc.datatype !== undefined).map(nc => nc.datatype)));
  if (datatypes.length > 1)
    return ["datatype", `a literal has one datatype, not both ${datatypes.map(show).join(" and ")}`];
  // numeric range
  let lo = -Infinity, loOpen = false, hi = Infinity, hiOpen = false;
  for (const nc of ncs) {
    if (nc.mininclusive !== undefined && numberOf(nc.mininclusive) > lo) { lo = numberOf(nc.mininclusive); loOpen = false; }
    if (nc.minexclusive !== undefined && numberOf(nc.minexclusive) >= lo) { lo = numberOf(nc.minexclusive); loOpen = true; }
    if (nc.maxinclusive !== undefined && numberOf(nc.maxinclusive) < hi) { hi = numberOf(nc.maxinclusive); hiOpen = false; }
    if (nc.maxexclusive !== undefined && numberOf(nc.maxexclusive) <= hi) { hi = numberOf(nc.maxexclusive); hiOpen = true; }
  }
  if (lo > hi || (lo === hi && (loOpen || hiOpen)))
    return ["numeric-range", `no number is ${all()}: the range is empty`];
  if (datatypes.length === 1 && datatypes[0].startsWith(XSD) && INTEGERS[datatypes[0].slice(XSD.length)]) {
    const [tlo, thi] = INTEGERS[datatypes[0].slice(XSD.length)];
    const first = Math.max(tlo, loOpen ? Math.floor(lo) + 1 : Math.ceil(lo));
    const last = Math.min(thi, hiOpen ? Math.ceil(hi) - 1 : Math.floor(hi));
    if (first > last)
      return ["numeric-range", `no ${show(datatypes[0])} is ${all()}: the range holds no such number`];
  }
  // lengths
  let minLen = 0, maxLen = Infinity;
  for (const nc of ncs) {
    if (nc.length !== undefined) { minLen = Math.max(minLen, nc.length); maxLen = Math.min(maxLen, nc.length); }
    if (nc.minlength !== undefined) minLen = Math.max(minLen, nc.minlength);
    if (nc.maxlength !== undefined) maxLen = Math.min(maxLen, nc.maxlength);
  }
  if (minLen > maxLen)
    return ["length", `no term is ${all()}: the lengths exclude each other`];
  // a finite set settles it
  const finite = ncs.map(exactValues).filter(v => v !== null).sort((a, b) => a!.length - b!.length)[0];
  if (finite) {
    const left = finite.filter(v => ncs.every(nc => termMatches(v, nc)) && !nots.some(nc => termMatches(v, nc)));
    if (left.length === 0)
      return ["value-set", ncs.length === 1 && nots.length
        ? `every value of ${all()} is excluded by ${excluding()}`
        : `no value satisfies ${all()}` + (nots.length ? ` AND ${excluding()}` : "")];
  }
  // what is asked for is, as written, something that is excluded
  for (const not of nots)
    if (ncs.some(nc => within(nc, not)))
      return ["excluded", `no term is ${all()} AND ${excluding()}: whatever is the first is the second too`];
  return null;
}

export interface ValueConflict {
  kind: ValueConflictKind;
  reason: string;
  /** the fewest of the constraints that still can't be had together: take
   * any one of them away and the rest can */
  culprits: NodeConstraint[];
}

/**
 * Why no term can satisfy all of `ncs` and none of `nots`, as the
 * constraints that are at odds: a conjunction of five in which two clash is
 * reported as the two.
 */
export function ncConflict (ncs: NodeConstraint[], nots: NodeConstraint[], show: (iri: string) => string): ValueConflict | null {
  if (ncWhy(ncs, nots, show) === null)
    return null;
  let needed = Array.from(new Set(ncs)), excluded = Array.from(new Set(nots));
  for (const nc of needed.slice()) {
    const without = needed.filter(x => x !== nc);
    if (ncWhy(without, excluded, show) !== null)
      needed = without;
  }
  for (const nc of excluded.slice()) {
    const without = excluded.filter(x => x !== nc);
    if (ncWhy(needed, without, show) !== null)
      excluded = without;
  }
  const [kind, reason] = ncWhy(needed, excluded, show)!;
  return {kind, reason, culprits: [...needed, ...excluded]};
}

export interface Wanted {
  /** the term must be able to be a subject: an IRI or a blank node */
  subject?: boolean;
  /** ...or would rather be one, where it may be either: something with a
   * shape of its own reads better as a node than as a literal */
  node?: boolean;
  /** terms (by termKey) already used where this one must differ */
  avoid?: Set<string>;
  /** mint an IRI: called with a counter that makes it distinct */
  mint (n: number): string;
  bnode (n: number): string;
}

/**
 * Terms that might satisfy `ncs`, most plausible first: value-set members,
 * then values made for the datatype and facets, then whatever kind of node
 * is allowed.  Every candidate offered has been tested against `ncs` and
 * `nots`; the generator ends when it runs out of ideas.
 */
export function* candidates (ncs: NodeConstraint[], nots: NodeConstraint[], wanted: Wanted): Generator<LdTerm> {
  const ok = (t: LdTerm): boolean =>
        (!wanted.subject || kindOf(t) !== "literal")
        && !(wanted.avoid && wanted.avoid.has(termKey(t)))
        && ncs.every(nc => termMatches(t, nc)) && !nots.some(nc => termMatches(t, nc));
  const offered = new Set<string>();
  function* offer (t: LdTerm): Generator<LdTerm> {
    if (!offered.has(termKey(t)) && ok(t)) {
      offered.add(termKey(t));
      yield t;
    }
  }
  const TRIES = 24;
  const merged: NodeConstraint = Object.assign({}, ...ncs);
  const pattern = ncs.find(nc => nc.pattern !== undefined);
  let minLen = 0, maxLen = Infinity;
  for (const nc of ncs) {
    if (nc.length !== undefined) { minLen = Math.max(minLen, nc.length); maxLen = Math.min(maxLen, nc.length); }
    if (nc.minlength !== undefined) minLen = Math.max(minLen, nc.minlength);
    if (nc.maxlength !== undefined) maxLen = Math.min(maxLen, nc.maxlength);
  }
  /** strings the facets might take: from the pattern, else fitted to the lengths */
  function* strings (seed: string): Generator<string> {
    for (let n = 0; n < TRIES; n++) {
      let s: string | null;
      if (pattern) {
        s = sampleRegex(pattern.pattern, pattern.flags || "", n);
        if (s === null)
          return;
      } else {
        s = n === 0 ? seed : seed + n;
      }
      if (s.length < minLen) s = s + "x".repeat(minLen - s.length);
      if (s.length > maxLen) s = (n ? String(n) : "") + s.slice(0, Math.max(0, maxLen - (n ? String(n).length : 0)));
      yield s;
    }
  }

  // value sets
  for (const nc of ncs.filter(nc => nc.values !== undefined)) {
    for (const m of nc.values) {
      if (typeof m === "string" || m.type === undefined || "value" in m) {
        yield* offer(m);
        continue;
      }
      const stem = typeof m.stem === "string" ? m.stem : "";
      for (let n = 0; n < TRIES; n++) {
        const tail = "x" + (n || "");
        switch (m.type) {
        case "IriStem": case "IriStemRange":
          yield* offer(stem ? stem + tail : wanted.mint(n)); break;
        case "LiteralStem": case "LiteralStemRange":
          yield* offer({value: stem + tail}); break;
        case "Language":
          yield* offer({value: "text" + (n || ""), language: m.languageTag}); break;
        default:
          yield* offer({value: "text" + (n || ""), language: stem || "en"});
          yield* offer({value: "text" + (n || ""), language: (stem || "en") + "-x" + n});
        }
      }
    }
  }
  if (ncs.some(nc => nc.values !== undefined))
    return;                                           // nothing outside a value set is in it

  const kinds = (["iri", "bnode", "literal"] as Kind[]).filter(k => ncs.every(nc => kindsOf(nc).has(k)));
  // literals of a datatype
  const datatype: string | undefined = merged.datatype;
  const numericFacets = NUMERIC_FACETS.some(f => merged[f] !== undefined);
  if (kinds.includes("literal") && !wanted.subject && (datatype !== undefined || numericFacets)) { // (a datatype leaves no choice of kind)
    const dt = datatype || XSD + "integer";
    const local = dt.startsWith(XSD) ? dt.slice(XSD.length) : "";
    if (NUMERIC.includes(dt)) {
      let lo = -Infinity, hi = Infinity, loOpen = false, hiOpen = false;
      for (const nc of ncs) {
        if (nc.mininclusive !== undefined && numberOf(nc.mininclusive) > lo) { lo = numberOf(nc.mininclusive); loOpen = false; }
        if (nc.minexclusive !== undefined && numberOf(nc.minexclusive) >= lo) { lo = numberOf(nc.minexclusive); loOpen = true; }
        if (nc.maxinclusive !== undefined && numberOf(nc.maxinclusive) < hi) { hi = numberOf(nc.maxinclusive); hiOpen = false; }
        if (nc.maxexclusive !== undefined && numberOf(nc.maxexclusive) <= hi) { hi = numberOf(nc.maxexclusive); hiOpen = true; }
      }
      if (INTEGERS[local]) {
        lo = Math.max(lo, INTEGERS[local][0]);
        hi = Math.min(hi, INTEGERS[local][1]);
        // from the bottom of the range if it has one, from the top if only
        // that is known, else from 1
        const start = lo !== -Infinity ? (loOpen ? Math.floor(lo) + 1 : Math.ceil(lo))
              : hi !== Infinity ? (hiOpen ? Math.ceil(hi) - 1 : Math.floor(hi)) : 1;
        const step = lo === -Infinity && hi !== Infinity ? -1 : 1;
        for (let n = 0; n < TRIES; n++)
          yield* offer({value: String(start + n * step), type: dt});
      } else {
        const start = lo !== -Infinity ? lo : hi !== Infinity ? hi - 1 : 1;
        for (let n = 0; n < TRIES; n++) {
          // inside an open or a narrow range: step by less each time
          const v = hi !== Infinity && lo !== -Infinity ? lo + (hi - lo) * (n + 1) / (TRIES + 2) : start + n + (loOpen ? 1 : 0);
          const written = local === "decimal" ? (Number.isInteger(v) ? v + ".5" : String(Number(v.toFixed(6))))
                : v.toExponential().replace("e+", "E").replace("e", "E");
          yield* offer({value: written, type: dt});
          if (local === "decimal")
            yield* offer({value: Number.isInteger(v) ? v + ".0" : String(v), type: dt});
        }
      }
    } else if (local === "boolean") {
      yield* offer({value: "true", type: dt});
      yield* offer({value: "false", type: dt});
    } else if (local === "date") {
      for (let n = 0; n < TRIES; n++)
        yield* offer({value: "2000-01-" + String(n + 1).padStart(2, "0"), type: dt});
    } else if (local === "dateTime") {
      for (let n = 0; n < TRIES; n++)
        yield* offer({value: "2000-01-01T00:00:" + String(n).padStart(2, "0") + "Z", type: dt});
    } else if (local === "time") {
      for (let n = 0; n < TRIES; n++)
        yield* offer({value: "00:00:" + String(n).padStart(2, "0"), type: dt});
    } else if (local === "gYear") {
      for (let n = 0; n < TRIES; n++)
        yield* offer({value: String(2000 + n), type: dt});
    } else if (dt === RDF + "langString") {
      for (const s of strings("text"))
        yield* offer({value: s, language: "en"});
    } else if (local === "anyURI") {
      for (let n = 0; n < TRIES; n++)
        yield* offer({value: wanted.mint(n), type: dt});
    } else if (local === "string" || local === "") {
      for (const s of strings(local === "string" ? "string" : "value"))
        yield* offer(local === "string" ? {value: s} : {value: s, type: dt});
    } else {
      for (const s of strings("value"))
        yield* offer({value: s, type: dt});
    }
    return;
  }
  // by kind.  A subject is an IRI by preference; so is anything a pattern
  // or a length is asked of when it may be one and may not be a literal.
  const order: Kind[] = wanted.subject || wanted.node || !kinds.includes("literal") ? ["iri", "bnode", "literal"] : ["literal", "iri", "bnode"];
  for (const kind of order.filter(k => kinds.includes(k))) {
    if (kind === "iri") {
      if (pattern || minLen > 0 || maxLen < Infinity) {
        for (const s of strings("http://a.example/n"))
          yield* offer(s);
      }
      for (let n = 0; n < TRIES; n++)
        yield* offer(wanted.mint(n));
    } else if (kind === "bnode") {
      for (let n = 0; n < TRIES; n++)
        yield* offer(wanted.bnode(n));
    } else {
      for (const s of strings("string"))
        yield* offer({value: s});
    }
  }
}
