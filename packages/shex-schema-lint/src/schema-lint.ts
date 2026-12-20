/** @shexjs/schema-lint: format a ShExC schema, and say what is wrong or
 * probably unmeant in it.
 *
 *   const {lint, fix, format} = require("@shexjs/schema-lint");
 *   lint(text).findings      // [{rule, severity, message, location, fixes?}]
 *   fix(text).text           // the text with the fixes that change no meaning
 *   format(text)             // the same schema, laid out
 *
 * Rules are in packs.  `new Linter().use(coreRules).use(another.lintRules)`
 * makes a linter with more than the core; `lint` and `fix` here are the
 * core alone.
 */

import {Linter, LintOptions, LintResult, RulePack} from "./linter";
import {coreRules} from "./core-rules";
import {applyFixes, Finding, Fix} from "./edits";
import {Trail} from "./trail";

export * from "./edits";
export {Trail, Extent, TrailState} from "./trail";
export * from "./linter";
export {lex, Token, TokenKind, LexError} from "./tokens";
export {format, FormatOptions, FormatError} from "./format";
export {SchemaSource, ConstraintParts, Range, cardinalityText} from "./source";
export {coreRules, walk, localName, nearMatches, distance} from "./core-rules";

export const iri = "http://shex.io/extensions/SchemaLint/";

/** a linter with the core rules and these packs */
export function linter (...packs: RulePack[]): Linter {
  const l = new Linter().use(coreRules);
  for (const pack of packs) l.use(pack);
  return l;
}

const core = linter();

export function lint (text: string, opts: LintOptions = {}): LintResult {
  return core.lint(text, opts);
}

export interface FixOptions extends LintOptions {
  /** also apply fixes that change which data conforms (false) */
  meaning?: boolean;
  /** only these rules' fixes */
  only?: string[];
  /** stop after this many passes (10) */
  maxPasses?: number;
  /** a trail of the text, to be told of each pass: where every fix is in the result, and what it replaced */
  trail?: Trail<Finding>;
}

export interface FixResult {
  text: string;
  /** what was fixed, in the order it was done */
  applied: Finding[];
  /** what a last lint of the result finds */
  remaining: Finding[];
}

/**
 * Lint, apply each finding's first fix, and again until a pass fixes
 * nothing: one fix can uncover the next (a schema that didn't parse has
 * more to say once it does).  Fixes that change what the schema means are
 * left alone unless `meaning` asks for them.
 */
export function fixWith (using: Linter, text: string, opts: FixOptions = {}): FixResult {
  const applied: Finding[] = [];
  if (opts.trail && opts.trail.text !== text)
    throw Error("the trail is of another text");
  const wanted = (finding: Finding, f: Fix): boolean =>
    (opts.meaning || !f.changesMeaning) && (!opts.only || opts.only.includes(finding.rule));
  let remaining = using.lint(text, opts).findings;
  for (let pass = 0; pass < (opts.maxPasses || 10); ++pass) {
    const result = applyFixes(text, remaining, wanted);
    if (result.applied.length === 0 || result.text === text) break;
    if (opts.trail)
      opts.trail.step(result.applied.map(finding => ({by: finding, edits: finding.fixes![0].edits})));
    text = result.text;
    applied.push(...result.applied);
    remaining = using.lint(text, opts).findings;
  }
  return {text, applied, remaining};
}

export function fix (text: string, opts: FixOptions = {}): FixResult {
  return fixWith(core, text, opts);
}
