/** params - call-site parameters for shared shapes.
 *
 * A Map code on a triple constraint may ASSIGN parameters, `%Map:{ bp:compRole = "sys" %}`
 * (several, comma-separated).  A parameter is named by an IRI like a variable, but its value
 * comes from the schema, not the data; it is in scope for the constraint's other codes and
 * for everything under its value expression, the innermost assignment winning.  A variable
 * NAME may then be a template, `bp:{bp:compRole}Val` or `<http://a.example/{bp:compRole}Val>`,
 * whose placeholders name parameters: a literal's lexical form is inserted IRI-safe (R2RML's
 * rule, as id()'s key templates do), an IRI verbatim.  So one shared shape binds bp:sysVal
 * under one call site and bp:diaVal under another, and everything downstream -- the binding
 * tree, the output schema, PyShEx -- sees ground variable IRIs.
 *
 * Names are resolved where the structure is known: by bindingTree after validation (a
 * constraint's codes run after its object was validated, so dispatch can only store the
 * template), by the materializer as it builds the nested shape, and by analyse once per
 * distinct assignment.  A placeholder no assignment on the path covers is an error.
 *
 * STORED FORM: dispatch writes a templated name as its CANONICAL text, every placeholder
 * replaced by `{<absolute iri>}`.  Braces cannot occur in an IRI, so such a key is
 * recognizably a template and bindingTree needs no prefixes to expand it.  Assignments are
 * stored under the reserved key "@params" (never a variable; bindingTree consumes it).
 */
"use strict";

import {expandVariable, isKeyCode, isFunctionCode, iriSafe, lexical, allMatches} from "./keys";

export const PARAMS_KEY = "@params";
const MapExt = "http://shex.io/extensions/Map/#";
const XSD = "http://www.w3.org/2001/XMLSchema#";
const PLACEHOLDER = /\{([^{}]*)\}/g;

/** a JSON term as the binding tree writes it: an IRI or _:label string, or a literal */
export type Term = string | {value: string, type?: string, language?: string};
/** parameter IRI -> value */
export type Env = {[iri: string]: Term};

export type MapCode =
  | {kind: "assign", params: Env}            // bp:p = "x", bp:q = <iri>
  | {kind: "variable", name: string}         // bp:x, <iri>
  | {kind: "template", template: NameTemplate}  // bp:{bp:p}Val, <http://a/{bp:p}>
  | {kind: "key"}                            // id(...)
  | {kind: "function"};                      // regex(...), hashmap(...), test(...)

export class ParamError extends Error {}

/** does this key hold a variable-name template rather than a variable IRI */
export function isTemplateKey (key: string): boolean {
  return /\{[^{}]*\}/.test(key);
}

/** A variable name with holes for parameters.  `canonical` is the stored form. */
export class NameTemplate {
  segments: (string | {param: string})[] = [];
  canonical: string;

  /** from canonical text: placeholders hold absolute IRIs */
  constructor (canonical: string) {
    this.canonical = canonical;
    let pos = 0;
    for (const m of allMatches(PLACEHOLDER, canonical)) {
      if (m.index! > pos)
        this.segments.push(canonical.slice(pos, m.index));
      this.segments.push({param: m[1]});
      pos = m.index! + m[0].length;
    }
    if (pos < canonical.length)
      this.segments.push(canonical.slice(pos));
  }

  /** from source text (`bp:{bp:p}Val` or `<…{bp:p}…>`): the name and each placeholder
   * expanded with `prefixes` */
  static parse (text: string, prefixes: {[p: string]: string}): NameTemplate {
    const expanded = expandVariable(text, prefixes); // leaves the braces' contents alone
    const canonical = expanded.replace(PLACEHOLDER, (_whole, inner) => {
      const name = inner.trim();
      if (name === "")
        throw new ParamError(`empty placeholder in the variable name ${text.trim()}`);
      return "{" + expandVariable(name, prefixes) + "}";
    });
    return new NameTemplate(canonical);
  }

  /** the parameters it reads, in order */
  params (): string[] {
    return this.segments.filter(s => typeof s !== "string").map((s: any) => s.param);
  }

  /** the variable IRI: a literal placeholder value is inserted IRI-safe, an IRI verbatim.
   * Throws ParamError for a parameter `lookup` does not know. */
  expand (lookup: (param: string) => Term | undefined): string {
    let out = "";
    for (const seg of this.segments) {
      if (typeof seg === "string") {
        out += seg;
        continue;
      }
      const value = lookup(seg.param);
      if (value === undefined)
        throw new ParamError(`{${seg.param}} in the variable name ${this.canonical} is not assigned on the path to this constraint`);
      if (typeof value === "string") {
        if (value.startsWith("_:"))
          throw new ParamError(`{${seg.param}} in the variable name ${this.canonical} is a blank node, which cannot name a variable`);
        out += value;
      } else {
        out += iriSafe(lexical(value));
      }
    }
    return out;
  }
}

/** expand a stored (canonical) template key against `lookup` */
export function expandTemplateKey (key: string, lookup: (param: string) => Term | undefined): string {
  return new NameTemplate(key).expand(lookup);
}

/** what a Map code says.  Throws ParamError (or keys.ts's Error for an unknown prefix) for
 * a code that parses as none of the forms. */
export function classify (code: string, prefixes: {[p: string]: string}): MapCode {
  if (isKeyCode(code))
    return {kind: "key"};
  if (isFunctionCode(code))
    return {kind: "function"};
  const assigned = parseAssignments(code, prefixes);
  if (assigned !== null)
    return {kind: "assign", params: assigned};
  if (isTemplateKey(code))
    return {kind: "template", template: NameTemplate.parse(code, prefixes)};
  return {kind: "variable", name: expandVariable(code, prefixes)};
}

/** what a semantic action's code says, parsed once: the action object is immutable, so the
 * result is cached on it (and re-derived if asked with other prefixes) */
const parsedCodes: WeakMap<any, {prefixes: any, parsed: MapCode}> = new WeakMap();
export function codeOf (act: any, prefixes: {[p: string]: string}): MapCode {
  const hit = parsedCodes.get(act);
  if (hit && hit.prefixes === prefixes)
    return hit.parsed;
  const parsed = classify(act.code || "", prefixes);
  parsedCodes.set(act, {prefixes, parsed});
  return parsed;
}

/** the Map actions among `semActs` */
export function mapActions (semActs: any[] | undefined): any[] {
  return (semActs || []).filter((a: any) => a.name === MapExt);
}

/** the parameters the Map codes of `semActs` assign, merged, or null when none does */
export function assignmentsOf (semActs: any[] | undefined, prefixes: {[p: string]: string}): Env | null {
  let env: Env | null = null;
  for (const act of mapActions(semActs)) {
    const parsed = codeOf(act, prefixes);
    if (parsed.kind === "assign")
      env = Object.assign(env || {}, parsed.params);
  }
  return env;
}

/** the Map actions of `semActs` that produce a value (everything but an assignment); an
 * action whose code does not parse counts, so that it fails where it runs */
export function producingActions (semActs: any[] | undefined, prefixes: {[p: string]: string}): any[] {
  return mapActions(semActs).filter(act => {
    try {
      return codeOf(act, prefixes).kind !== "assign";
    } catch (e) {
      return true;
    }
  });
}

/** the innermost-first lookup over a stack of environments */
export function lookupIn (stack: Env[]): (param: string) => Term | undefined {
  return (param: string) => {
    for (let i = stack.length - 1; i >= 0; --i)
      if (param in stack[i])
        return stack[i][param];
    return undefined;
  };
}

/** a stable text for an environment, for memo keys */
export function envKey (env: Env): string {
  return JSON.stringify(Object.keys(env).sort().map(k => [k, env[k]]));
}

// ── parsing ──────────────────────────────────────────────────────────────────────────────

/** `name = term (, name = term)*`, or null when the code is not an assignment at all */
function parseAssignments (code: string, prefixes: {[p: string]: string}): Env | null {
  const s = new Scanner(code);
  s.skipSpace();
  const first = s.token();
  s.skipSpace();
  if (first === null || s.peek() !== "=")
    return null;                 // not an assignment: a variable, a template, or garbage
  s.pos = 0;
  const env: Env = {};
  for (;;) {
    s.skipSpace();
    const name = s.token();
    if (name === null)
      throw new ParamError(`expected a parameter name in ${code.trim()}`);
    if (isTemplateKey(name))
      throw new ParamError(`a parameter name cannot be a template: ${name}`);
    const iri = expandVariable(name, prefixes);
    s.skipSpace();
    if (s.peek() !== "=")
      throw new ParamError(`expected "=" after ${name} in ${code.trim()}`);
    s.pos++;
    s.skipSpace();
    const term = s.token();
    if (term === null)
      throw new ParamError(`expected a value after ${name} = in ${code.trim()}`);
    env[iri] = parseTerm(term, prefixes);
    s.skipSpace();
    if (s.pos >= code.length)
      return env;
    if (s.peek() !== ",")
      throw new ParamError(`expected "," or the end after ${name} = ${term} in ${code.trim()}`);
    s.pos++;
  }
}

/** a Turtle-style term as a JSON term: IRI, prefixed name, quoted literal with optional
 * language or datatype, integer, decimal, double or boolean */
export function parseTerm (text: string, prefixes: {[p: string]: string}): Term {
  if (text.startsWith('"')) {
    const m = /^("(?:[^"\\]|\\.)*")(?:@([a-zA-Z]+(?:-[a-zA-Z0-9]+)*)|\^\^(.+))?$/s.exec(text);
    if (!m)
      throw new ParamError(`malformed literal ${text}`);
    const value = unescapeTurtle(m[1].slice(1, -1), text);
    if (m[2] !== undefined)
      return {value, language: m[2].toLowerCase()};
    if (m[3] !== undefined)
      return {value, type: expandVariable(m[3], prefixes)};
    return {value};
  }
  if (/^[+-]?\d+$/.test(text))
    return {value: text, type: XSD + "integer"};
  if (/^[+-]?(\d+\.\d*|\.\d+)$/.test(text))
    return {value: text, type: XSD + "decimal"};
  if (/^[+-]?(\d+\.?\d*|\.\d+)[eE][+-]?\d+$/.test(text))
    return {value: text, type: XSD + "double"};
  if (text === "true" || text === "false")
    return {value: text, type: XSD + "boolean"};
  if (text.startsWith("_:"))
    throw new ParamError(`a parameter cannot be a blank node: ${text}`);
  return expandVariable(text, prefixes); // <iri> or prefix:local; throws for an unknown prefix
}

/** the string a Turtle quoted literal's body denotes: ECHAR (\\t \\b \\n \\r \\f \\" \\' \\\\) and
 * UCHAR (\\uXXXX, \\UXXXXXXXX) escapes decoded, anything else after a backslash refused */
function unescapeTurtle (body: string, whole: string): string {
  const ECHAR: {[c: string]: string} = {t: "\t", b: "\b", n: "\n", r: "\r", f: "\f", '"': '"', "'": "'", "\\": "\\"};
  return body.replace(/\\(u([0-9A-Fa-f]{4})|U([0-9A-Fa-f]{8})|(.)|$)/gs, (_all, _u, hex4, hex8, echar) => {
    if (hex4 !== undefined)
      return String.fromCodePoint(parseInt(hex4, 16));
    if (hex8 !== undefined) {
      const cp = parseInt(hex8, 16);
      if (cp > 0x10FFFF)
        throw new ParamError(`\\U${hex8} is not a code point, in ${whole}`);
      return String.fromCodePoint(cp);
    }
    if (echar !== undefined && echar in ECHAR)
      return ECHAR[echar];
    throw new ParamError(`malformed escape \\${echar === undefined ? "" : echar} in the literal ${whole}`);
  });
}

/** tokens of an assignment code: <iri>, "literal"(@lang|^^dt)?, or a bare word */
class Scanner {
  pos = 0;
  constructor (public text: string) {}
  peek (): string { return this.text[this.pos]; }
  skipSpace (): void { while (this.pos < this.text.length && /\s/.test(this.text[this.pos])) this.pos++; }
  token (): string | null {
    const start = this.pos;
    if (this.pos >= this.text.length)
      return null;
    const c = this.text[this.pos];
    if (c === "<") {
      const end = this.text.indexOf(">", this.pos);
      if (end < 0)
        throw new ParamError(`unterminated <iri> in ${this.text.trim()}`);
      this.pos = end + 1;
    } else if (c === '"') {
      this.pos++;
      while (this.pos < this.text.length && this.text[this.pos] !== '"') {
        if (this.text[this.pos] === "\\")
          this.pos++;
        this.pos++;
      }
      if (this.pos >= this.text.length)
        throw new ParamError(`unterminated literal in ${this.text.trim()}`);
      this.pos++;
      if (this.text[this.pos] === "@") {
        while (this.pos < this.text.length && /[a-zA-Z0-9@-]/.test(this.text[this.pos])) this.pos++;
      } else if (this.text.startsWith("^^", this.pos)) {
        this.pos += 2;
        const dt = this.token();
        if (dt === null)
          throw new ParamError(`expected a datatype after ^^ in ${this.text.trim()}`);
      }
    } else {
      while (this.pos < this.text.length && !/[\s,=]/.test(this.text[this.pos])) this.pos++;
      if (this.pos === start)
        return null;
    }
    return this.text.slice(start, this.pos);
  }
}
