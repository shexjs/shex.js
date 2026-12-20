/** ShExC, cut into tokens.
 *
 * This is a lexer for tools that rearrange or point into a schema's text --
 * the formatter, and edits that need "the cardinality of this constraint" --
 * not for parsing it: @shexjs/parser decides what a schema means.  So it
 * keeps what a parser throws away (comments, and how tokens were spaced) and
 * knows nothing about which token may follow which.
 */

export type TokenKind =
  "comment"   // # to end of line, or /* ... */
  | "iri"     // <...>
  | "pname"   // p:local, p:, :local
  | "ref"     // @p:local, @p: -- a shape reference written as one token
  | "langtag" // @en, @en-US
  | "bnode"   // _:b
  | "string"  // "...", '...', """...""", '''...'''
  | "number"
  | "word"    // keywords, `a`, true, false
  | "regex"   // /.../flags
  | "range"   // {2}, {2,}, {2,5}, {2,*}
  | "code"    // { ... %} after a semantic action's name
  | "punct";  // { } ( ) [ ] ; | , . ~ - @ & $ ^ ^^ ? * + = // %

export interface Token {
  kind: TokenKind;
  text: string;
  /** offsets into the text: [start, end) */
  start: number;
  end: number;
  /** 1-based line and 0-based column of the first character, as the parser counts them */
  line: number;
  column: number;
  /** newlines in the whitespace before this token */
  newlinesBefore: number;
  /** was there whitespace before it at all */
  spaceBefore: boolean;
}

export class LexError extends Error {
  constructor (message: string, public offset: number, public line: number, public column: number) {
    super(`${message} at line ${line}, column ${column + 1}`);
  }
}

const NAME_START = "A-Za-z_\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\u{10000}-\\u{EFFFF}";
const NAME_CHAR = NAME_START + "0-9\\-\\u00B7\\u0300-\\u036F\\u203F\\u2040";
const PLX = "%[0-9A-Fa-f]{2}|\\\\[_~.\\-!$&'()*+,;=/?#@%]";
const PREFIX = `(?:[${NAME_START}](?:[${NAME_CHAR}.]*[${NAME_CHAR}])?)?`;
const LOCAL = `(?:(?:[${NAME_START}0-9:]|${PLX})(?:(?:[${NAME_CHAR}.:]|${PLX})*(?:[${NAME_CHAR}:]|${PLX}))?)?`;

const RE = {
  space: /[ \t\r\n\f﻿]+/uy,
  lineComment: /#[^\r\n]*/uy,
  blockComment: /\/\*[^]*?\*\//uy,
  iri: /<(?:[^\u0000- <>"{}|^`\\]|\\u[0-9A-Fa-f]{4}|\\U[0-9A-Fa-f]{8})*>/uy,
  ref: new RegExp(`@${PREFIX}:${LOCAL}`, "uy"),
  langtag: /@[A-Za-z]+(?:-[A-Za-z0-9]+)*/uy,
  bnode: new RegExp(`_:[${NAME_START}0-9](?:[${NAME_CHAR}.]*[${NAME_CHAR}])?`, "uy"),
  pname: new RegExp(`${PREFIX}:${LOCAL}`, "uy"),
  longString: /"""(?:(?:"|"")?(?:[^"\\]|\\[^]))*"""|'''(?:(?:'|'')?(?:[^'\\]|\\[^]))*'''/uy,
  string: /"(?:[^"\\\r\n]|\\[^])*"|'(?:[^'\\\r\n]|\\[^])*'/uy,
  number: /[+-]?(?:[0-9]+\.[0-9]+|\.[0-9]+|[0-9]+)(?:[eE][+-]?[0-9]+)?/uy,
  word: /[A-Za-z_][A-Za-z0-9_]*/uy,
  range: /\{[ \t\r\n]*[0-9]+(?:[ \t\r\n]*,[ \t\r\n]*(?:[0-9]+|\*)?)?[ \t\r\n]*\}/uy,
  regex: /\/(?:[^/\\\r\n]|\\[^\r\n])+\/[smix]*/uy,
  code: /\{(?:[^%\\]|\\[^])*%\}/uy,
  punct: /\^\^|\/\/|[{}()\[\];|,.~\-@&$^?*+=%!]/uy,
};

/** all of `text` as tokens; whitespace is recorded on the token after it */
export function lex (text: string): Token[] {
  const tokens: Token[] = [];
  let offset = 0, line = 1, lineStart = 0;
  let newlines = 0, space = false;
  const at = (re: RegExp): string | null => {
    re.lastIndex = offset;
    const m = re.exec(text);
    return m === null ? null : m[0];
  };
  const advance = (taken: string): void => {
    for (let i = 0; i < taken.length; ++i)
      if (taken[i] === "\n") { ++line; lineStart = offset + i + 1; }
    offset += taken.length;
  };
  const push = (kind: TokenKind, taken: string): void => {
    tokens.push({kind, text: taken, start: offset, end: offset + taken.length, line, column: offset - lineStart,
                 newlinesBefore: newlines, spaceBefore: space});
    newlines = 0; space = false;
    advance(taken);
  };
  // a semantic action is % name { code %} or % name %: after the name, a
  // brace opens code rather than a shape
  let action: "no" | "percent" | "name" = "no";
  while (offset < text.length) {
    const ws = at(RE.space);
    if (ws !== null) {
      newlines += (ws.match(/\n/g) || []).length;
      space = true;
      advance(ws);
      continue;
    }
    const c = text[offset];
    let taken: string | null;
    if (c === "#" && (taken = at(RE.lineComment)) !== null) { push("comment", taken); continue; }
    if (c === "/" && (taken = at(RE.blockComment)) !== null) { push("comment", taken); continue; }
    const was = action;
    action = "no";
    if (was === "name" && c === "{" && (taken = at(RE.code)) !== null) { push("code", taken); continue; }
    if (c === "<" && (taken = at(RE.iri)) !== null) { push("iri", taken); if (was === "percent") action = "name"; continue; }
    if (c === "@") {
      if ((taken = at(RE.ref)) !== null) { push("ref", taken); continue; }
      if ((taken = at(RE.langtag)) !== null) { push("langtag", taken); continue; }
    }
    if (c === "_" && (taken = at(RE.bnode)) !== null) { push("bnode", taken); continue; }
    if (c === '"' || c === "'") {
      if ((taken = at(RE.longString)) !== null || (taken = at(RE.string)) !== null) { push("string", taken); continue; }
      throw new LexError("unterminated string", offset, line, offset - lineStart);
    }
    if (c === "{" && (taken = at(RE.range)) !== null) { push("range", taken); continue; }
    if ((taken = at(RE.pname)) !== null) { push("pname", taken); if (was === "percent") action = "name"; continue; }
    if ((taken = at(RE.number)) !== null) { push("number", taken); continue; }
    if ((taken = at(RE.word)) !== null) { push("word", taken); continue; }
    if (c === "/" && text[offset + 1] !== "/" && (taken = at(RE.regex)) !== null) { push("regex", taken); continue; }
    if ((taken = at(RE.punct)) !== null) {
      push("punct", taken);
      if (taken === "%" && was !== "name") action = "percent";
      continue;
    }
    throw new LexError(`unexpected ${JSON.stringify(c)}`, offset, line, offset - lineStart);
  }
  return tokens;
}

/** the offset of a parser location's start or end in `text` */
export function offsetOf (lineStarts: number[], line: number, column: number): number {
  return lineStarts[Math.min(Math.max(line, 1), lineStarts.length) - 1] + column;
}

/** where each line of `text` starts */
export function lineStartsOf (text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; ++i)
    if (text[i] === "\n")
      starts.push(i + 1);
  return starts;
}
