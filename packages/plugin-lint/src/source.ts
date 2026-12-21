/** A schema's text and its parse, side by side: where each expression is
 * written, and the edits that change one. */

import type {SourceLocation} from "@shexjs/plugin-analysis";
import {lex, lineStartsOf, Token} from "./tokens";
import type {TextEdit} from "./edits";

export type Range = [number, number];

/** how ShExC writes a cardinality: "" for exactly one */
export function cardinalityText (min: number, max: number): string {
  if (min === 1 && max === 1) return "";
  if (min === 0 && max === 1) return "?";
  if (min === 0 && max === -1) return "*";
  if (min === 1 && max === -1) return "+";
  if (max === -1) return `{${min},}`;
  if (min === max) return `{${min}}`;
  return `{${min},${max}}`;
}

/** the parts of a triple constraint's text */
export interface ConstraintParts {
  range: Range;
  /** `^` if there, and the predicate */
  predicate: Range;
  /** the value expression, when one is written (`.` is one) */
  value: Range | null;
  cardinality: Token | null;
  /** where a cardinality goes when there is none: after the value, before annotations and actions */
  cardinalityAt: number;
}

export class SchemaSource {
  readonly tokens: Token[];
  private readonly lineStarts: number[];

  constructor (readonly text: string, readonly schema: any, readonly url?: string) {
    this.tokens = lex(text);
    this.lineStarts = lineStartsOf(text);
  }

  /** is this location in this text (rather than in something it imports) */
  owns (location: SourceLocation | undefined | null): location is SourceLocation {
    return !!location && (location.filename === undefined || this.url === undefined || location.filename === this.url);
  }

  range (location: SourceLocation): Range {
    const at = (line: number, column: number): number =>
      Math.min(this.text.length, this.lineStarts[Math.min(Math.max(line, 1), this.lineStarts.length) - 1] + column);
    return [at(location.first_line, location.first_column), at(location.last_line, location.last_column)];
  }

  location (range: Range): SourceLocation {
    const where = (offset: number): [number, number] => {
      let lo = 0, hi = this.lineStarts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (this.lineStarts[mid] <= offset) lo = mid; else hi = mid - 1;
      }
      return [lo + 1, offset - this.lineStarts[lo]];
    };
    const [first_line, first_column] = where(range[0]), [last_line, last_column] = where(range[1]);
    return Object.assign({first_line, first_column, last_line, last_column}, this.url ? {filename: this.url} : {});
  }

  slice (range: Range): string {
    return this.text.slice(range[0], range[1]);
  }

  /** the tokens that lie in a range, comments left out */
  tokensIn (range: Range): Token[] {
    return this.tokens.filter(t => t.start >= range[0] && t.end <= range[1] && t.kind !== "comment");
  }

  /** a range drawn in to the tokens it holds: parser locations can start in the space before */
  private trim (range: Range): Range {
    const inside = this.tokensIn(range);
    return inside.length ? [inside[0].start, inside[inside.length - 1].end] : range;
  }

  private located (map: string, obj: object): Range | null {
    const location = this.schema && this.schema[map] && this.schema[map].get(obj);
    return this.owns(location) ? this.trim(this.range(location)) : null;
  }

  /** a triple constraint, from its `^` or predicate to the end of its cardinality, annotations and actions */
  constraint (tc: object): Range | null {
    return this.located("_exprLocations", tc);
  }

  /** a shape, node constraint, AND, OR or NOT */
  shapeExpr (expr: object): Range | null {
    return this.located("_shapeExprLocations", expr);
  }

  declaration (label: string): Range | null {
    const location = this.schema && this.schema._locations && this.schema._locations[label];
    return this.owns(location) ? this.trim(this.range(location)) : null;
  }

  /** everywhere `label` is referred to: `@label`, `&label`, `$label` */
  references (label: string): Range[] {
    const locations: SourceLocation[] = this.schema && this.schema._sourceMap && this.schema._sourceMap.get(label) || [];
    return locations.filter(l => this.owns(l)).map(l => this.trim(this.range(l)));
  }

  /** the token before an offset, comments skipped */
  before (offset: number): Token | null {
    let found: Token | null = null;
    for (const t of this.tokens) {
      if (t.end > offset) break;
      if (t.kind !== "comment") found = t;
    }
    return found;
  }

  /** the token at or after an offset, comments skipped */
  after (offset: number): Token | null {
    return this.tokens.find(t => t.start >= offset && t.kind !== "comment") || null;
  }

  /** the bracket that closes the one at `open`, or opens the one closed at `close` */
  matching (bracket: Token): Token | null {
    const pairs: {[text: string]: string} = {"{": "}", "(": ")", "[": "]", "}": "{", ")": "(", "]": "["};
    const other = pairs[bracket.text];
    const forward = "{([".includes(bracket.text);
    const at = this.tokens.indexOf(bracket);
    let depth = 0;
    for (let i = at; i >= 0 && i < this.tokens.length; i += forward ? 1 : -1) {
      const t = this.tokens[i];
      if (t.kind !== "punct") continue;
      if (t.text === bracket.text) ++depth;
      else if (t.text === other && --depth === 0) return t;
    }
    return null;
  }

  constraintParts (tc: object): ConstraintParts | null {
    const range = this.constraint(tc);
    if (range === null) return null;
    const tokens = this.tokensIn(range);
    let i = tokens[0].text === "^" && tokens[0].kind === "punct" ? 1 : 0;
    if (i >= tokens.length) return null;
    const predicate: Range = [tokens[0].start, tokens[i].end];
    ++i;
    // the value runs to the first cardinality, annotation or action outside any bracket
    let depth = 0, cardinality: Token | null = null, valueEnd = predicate[1], sawValue = false;
    for (; i < tokens.length; ++i) {
      const t = tokens[i];
      if (depth === 0 && (t.kind === "range" || (t.kind === "punct" && ["?", "*", "+"].includes(t.text)))) { cardinality = t; break; }
      if (depth === 0 && t.kind === "punct" && (t.text === "//" || t.text === "%")) break;
      if (t.kind === "punct" && "{([".includes(t.text)) ++depth;
      if (t.kind === "punct" && "})]".includes(t.text)) --depth;
      valueEnd = t.end;
      sawValue = true;
    }
    return {range, predicate, value: sawValue ? [this.after(predicate[1])!.start, valueEnd] : null,
            cardinality, cardinalityAt: valueEnd};
  }

  /** the edit that gives a triple constraint the cardinality {min, max} (max -1 for unbounded) */
  setCardinality (tc: object, min: number, max: number): TextEdit | null {
    const parts = this.constraintParts(tc);
    if (parts === null) return null;
    const text = cardinalityText(min, max);
    if (parts.cardinality)
      return text === ""
        ? {start: parts.cardinalityAt, end: parts.cardinality.end, newText: ""}
        : {start: parts.cardinality.start, end: parts.cardinality.end, newText: text};
    return {start: parts.cardinalityAt, end: parts.cardinalityAt, newText: text === "" ? "" : " " + text};
  }

  /**
   * The edit that takes a triple constraint out of its `;`-separated list,
   * with the separator that goes with it.
   */
  removeConstraint (tc: object): TextEdit | null {
    const range = this.constraint(tc);
    if (range === null) return null;
    const next = this.after(range[1]), prev = this.before(range[0]);
    let start = range[0], end = range[1];
    if (next && next.kind === "punct" && next.text === ";")
      end = next.end; // "x ; y" -> "y"
    else if (prev && prev.kind === "punct" && prev.text === ";") {
      const kept = this.before(prev.start); // "w ; x" -> "w"
      start = kept ? kept.end : prev.start;
    }
    // lines it had to itself go with it; otherwise the space up to what follows on its line
    const lineStart = this.text.lastIndexOf("\n", start - 1) + 1;
    const rest = /^[ \t]*(\n)?/.exec(this.text.slice(end))!;
    if (this.text.slice(lineStart, start).trim() === "" && rest[1] !== undefined)
      return {start: lineStart, end: end + rest[0].length, newText: ""};
    if (end > range[1] && rest[1] === undefined)
      end += rest[0].length;
    return {start, end, newText: ""};
  }
}
