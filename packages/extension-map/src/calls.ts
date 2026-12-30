/** calls - a `%Map` code that hands a computation to another semantic-action extension:
 *
 *   %Map:{ Reduce:(qv:m) { num($1) * 100 } %}              computes an output value
 *   %Map:{ Reduce:(@value) { num($1) / 100 } -> qv:m %}    binds from an input value
 *
 *   Call ::= extension '(' args ')' '{' code '}' ( '->' variable )?
 *
 * `extension` is the IRI another extension is registered under, `<…>` or prefixed (so
 * `PREFIX Reduce: <http://shex.io/extensions/Reduce/>` makes `Reduce:` a whole name).
 * The argument list is Map's: the variables the code needs, by name, so iteration scopes,
 * static checks and provenance never read the other language.  `code` is that extension's,
 * verbatim, with the arguments as its $1, $2, …
 *
 * Without `->` a call COMPUTES the value of an output constraint, and on the input side
 * binds nothing (as id() does).  With `->` it BINDS a variable from the value an input
 * constraint matched -- `@value`, the only argument it may take -- and on the output side
 * emits nothing.  One of each on a constraint is a lens: the schema serves both directions.
 *
 * Map runs none of this itself.  The host passes CALLERS, each {url, call, start?}; a code
 * naming an extension with no caller is an error, never skipped.  A caller answers with a
 * number, string or boolean (read as a lexical form; the constraint's value expression says
 * what kind of term it is), a term {value, type?, language?}, or {failure: why}, which
 * fails the constraint as an unbound variable does.
 */
"use strict";

import {expandVariable} from "./keys";

export const VALUE_ARGUMENT = "@value";
const CALL = /^\s*(<[^<>]*>|(?:[A-Za-z][\w.-]*)?:[\w.-]*)\s*\(([^(){}]*)\)\s*\{([\s\S]*)\}\s*(?:->\s*(\S+)\s*)?$/;

export interface Call { url: string; args: string[]; code: string; binds: string | null; }

/** what a call is told besides its code */
export interface CallContext {
  args: any[];                              // the arguments' values, as JSON terms
  names: string[];                          // the variables they came from, absolute
  prefixes: {[prefix: string]: string};
  where: string;                            // for error messages
}

export interface Caller {
  url: string;
  call (code: string, context: CallContext): any;
  /** a start action of the schema, before any call: a library, or shared state */
  start? (code: string, prefixes: {[prefix: string]: string}): void;
}

export function isCall (code: string | null | undefined): boolean {
  return typeof code === "string" && CALL.test(code);
}

export function parseCall (code: string, prefixes: {[p: string]: string}): Call {
  const m = CALL.exec(code);
  if (!m)
    throw Error(`not an extension call: ${code.trim()}`);
  const args = m[2].trim() ? m[2].split(",").map(a => a.trim()) : [];
  const binds = m[4] === undefined ? null : expandVariable(m[4], prefixes);
  if (binds === null && args.indexOf(VALUE_ARGUMENT) !== -1)
    throw Error(`${VALUE_ARGUMENT} is only what an input constraint matched; add "-> variable": ${code.trim()}`);
  if (binds !== null && !args.every(a => a === VALUE_ARGUMENT))
    throw Error(`a call that binds reads only ${VALUE_ARGUMENT}: no other variable is sure to be bound while matching: ${code.trim()}`);
  return {url: expandVariable(m[1], prefixes), code: m[3], binds,
          args: args.map(a => a === VALUE_ARGUMENT ? a : expandVariable(a, prefixes))};
}

/** the callers a host passed, by extension IRI, with the schema's start actions run */
export class Callers {
  private byUrl: Map<string, Caller> = new Map();

  constructor (callers: Caller[] = [], schema: any = {}, private prefixes: {[p: string]: string} = {}) {
    for (const c of callers)
      this.byUrl.set(c.url, c);
    for (const act of schema.startActs || []) {
      const caller = this.byUrl.get(act.name);
      if (caller && caller.start && act.code)
        caller.start(act.code, prefixes);
    }
  }

  /** the value `call` computes, a JSON term, or {failure} */
  run (call: Call, args: any[], where: string): any {
    const caller = this.byUrl.get(call.url);
    if (!caller)
      throw Error(`Invocation error: %Map code on ${where} calls <${call.url}>, and no caller for it was passed` +
                  (this.byUrl.size ? ` (there are: ${Array.from(this.byUrl.keys()).join(", ")})` : ""));
    return asTerm(caller.call(call.code, {args, names: call.args, prefixes: this.prefixes, where}));
  }
}

function asTerm (result: any): any {
  if (result === undefined || result === null)
    return {failure: "the call answered with nothing"};
  if (typeof result === "number" && !Number.isFinite(result))
    return {failure: "the call answered with " + result};
  if (typeof result !== "object")
    return {value: String(result)};
  if ("failure" in result || "value" in result)
    return result;
  throw Error("a call answers with a number, string, boolean, {value, type?, language?} or {failure}, not " + JSON.stringify(result));
}
