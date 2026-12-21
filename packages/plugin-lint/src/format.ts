/** A formatter for ShExC.
 *
 * It changes whitespace and nothing else: every token and every comment
 * comes out as it went in, in the same order.  What it decides is where
 * lines break and how far they are indented, the way Prettier decides for
 * JavaScript:
 *
 *   - the text becomes a tree of groups -- a shape's `{ }`, a triple
 *     expression's `( )`, a value set's `[ ]` -- whose items are what `;`
 *     and `|` separate;
 *   - a group is printed on one line when it fits in the print width, and
 *     with one item to a line when it doesn't (the outermost group that
 *     doesn't fit breaks first);
 *   - a `{ }` or `( )` that the author spread over several lines stays
 *     spread, as Prettier keeps an object literal the author expanded, and
 *     a comment keeps its line;
 *   - a blank line between items is kept, as one.
 *
 * Because whitespace matters in a few places in ShExC -- `"a"@en` is a
 * literal and `"a" @en` is two values -- tokens that touched stay touching
 * and tokens that were apart stay apart, except around the punctuation
 * where either is the same thing said two ways.
 */

import {lex, Token} from "./tokens";

export interface FormatOptions {
  /** columns to fit lines in (80) */
  printWidth?: number;
  /** spaces per level (2) */
  indent?: number;
  /** `:p . ;` rather than `:p .;` (true) */
  spaceBeforeSemicolon?: boolean;
  /** `:p . *` rather than `:p .*` (true) */
  spaceBeforeCardinality?: boolean;
}

// ---- the document a printer lays out (Wadler's, by way of Prettier)

type Doc = string | Doc[] | Line | Indent | Group | Suffix;
/** a comment at the end of a line: it takes no room when deciding what fits */
interface Suffix { type: "suffix"; text: string; }
/** a place a line may break: a space when its group is on one line */
interface Line { type: "line"; hard?: boolean; blank?: boolean; }
interface Indent { type: "indent"; by: number; doc: Doc; }
interface Group { type: "group"; doc: Doc; broken?: boolean; }

const LINE: Line = {type: "line"};
const HARD: Line = {type: "line", hard: true};
const BLANK: Line = {type: "line", hard: true, blank: true};
const indent = (by: number, doc: Doc): Indent => ({type: "indent", by, doc});
const group = (doc: Doc, broken = false): Group => ({type: "group", doc, broken});

/** does `doc` hold a line that has to break (so every group around it does) */
function breaks (doc: Doc): boolean {
  if (typeof doc === "string") return false;
  if (Array.isArray(doc)) {
    let any = false;
    for (const d of doc)
      if (breaks(d)) any = true; // no short cut: every group inside is to be marked
    return any;
  }
  if (doc.type === "line") return !!doc.hard;
  if (doc.type === "suffix") return false;
  if (doc.type === "indent") return breaks(doc.doc);
  if (breaks(doc.doc)) doc.broken = true;
  return !!doc.broken;
}

type Mode = "flat" | "break";
type Cmd = [number, Mode, Doc];

/** will what is left of the line -- `next`, then `rest` up to its first break -- fit in `width` */
function fits (next: Cmd, rest: Cmd[], width: number): boolean {
  const stack: Cmd[] = [next];
  let restAt = rest.length;
  while (width >= 0) {
    if (stack.length === 0) {
      if (restAt === 0) return true;
      stack.push(rest[--restAt]);
      continue;
    }
    const [ind, mode, doc] = stack.pop()!;
    if (typeof doc === "string") width -= doc.length;
    else if (Array.isArray(doc)) for (let i = doc.length - 1; i >= 0; --i) stack.push([ind, mode, doc[i]]);
    else if (doc.type === "indent") stack.push([ind + doc.by, mode, doc.doc]);
    else if (doc.type === "group") stack.push([ind, doc.broken ? "break" : mode, doc.doc]);
    else if (doc.type === "suffix") continue;
    else if (mode === "break" || doc.hard) return true;
    else width -= 1;
  }
  return false;
}

function print (doc: Doc, printWidth: number): string {
  breaks(doc);
  const out: string[] = [];
  let column = 0;
  const stack: Cmd[] = [[0, "break", doc]];
  while (stack.length) {
    const [ind, mode, d] = stack.pop()!;
    if (typeof d === "string") { out.push(d); column += d.length; }
    else if (Array.isArray(d)) for (let i = d.length - 1; i >= 0; --i) stack.push([ind, mode, d[i]]);
    else if (d.type === "indent") stack.push([ind + d.by, mode, d.doc]);
    else if (d.type === "suffix") out.push(d.text);
    else if (d.type === "group") {
      const flat: Cmd = [ind, "flat", d.doc];
      stack.push(!d.broken && fits(flat, stack, printWidth - column) ? flat : [ind, "break", d.doc]);
    } else if (mode === "flat" && !d.hard) { out.push(" "); column += 1; }
    else {
      // trailing spaces go with the line they were on
      while (out.length && /^ +$/.test(out[out.length - 1])) out.pop();
      out.push(d.blank ? "\n\n" : "\n", " ".repeat(ind));
      column = ind;
    }
  }
  return out.join("");
}

// ---- ShExC as a tree of groups

interface Bracket { open: Token; close: Token; children: Node[]; }
type Node = Token | Bracket;
const isBracket = (n: Node): n is Bracket => "children" in n;
const CLOSER: {[open: string]: string} = {"{": "}", "(": ")", "[": "]"};

export class FormatError extends Error {}

function nest (tokens: Token[]): Node[] {
  const top: Node[] = [];
  const open: {token: Token, children: Node[]}[] = [];
  for (const token of tokens) {
    const into = open.length ? open[open.length - 1].children : top;
    if (token.kind === "punct" && token.text in CLOSER)
      open.push({token, children: []});
    else if (token.kind === "punct" && (token.text === "}" || token.text === ")" || token.text === "]")) {
      const opened = open.pop();
      if (!opened || CLOSER[opened.token.text] !== token.text)
        throw new FormatError(`unmatched ${token.text} at line ${token.line}`);
      (open.length ? open[open.length - 1].children : top).push({open: opened.token, close: token, children: opened.children});
    } else
      into.push(token);
  }
  if (open.length)
    throw new FormatError(`unclosed ${open[open.length - 1].token.text} at line ${open[open.length - 1].token.line}`);
  return top;
}

const first = (n: Node): Token => isBracket(n) ? n.open : n;
const last = (n: Node): Token => isBracket(n) ? n.close : n;
const is = (n: Node | undefined, ...texts: string[]): boolean =>
  n !== undefined && !isBracket(n) && n.kind !== "string" && n.kind !== "comment" && texts.includes(n.text);
const isComment = (n: Node | undefined): n is Token => n !== undefined && !isBracket(n) && n.kind === "comment";
const isLineComment = (n: Node | undefined): boolean => isComment(n) && n.text[0] === "#";
/** a comment that shares the line of what is before it */
const trails = (n: Node | undefined): boolean => isComment(n) && n.newlinesBefore === 0;

const DIRECTIVES = ["PREFIX", "BASE", "IMPORT", "START"];
const CARDINALITY = ["?", "*", "+"];

class Formatter {
  private readonly unit: number;
  private readonly semicolonSpace: boolean;
  private readonly cardinalitySpace: boolean;

  constructor (opts: FormatOptions) {
    this.unit = opts.indent === undefined ? 2 : opts.indent;
    this.semicolonSpace = opts.spaceBeforeSemicolon !== false;
    this.cardinalitySpace = opts.spaceBeforeCardinality !== false;
  }

  /** what goes between two neighbours on a line: nothing or a space */
  private gap (prev: Node, next: Node): string {
    const p = last(prev), n = first(next);
    // said two ways, written one
    if (is(p, "@", "&", "$", "^", "^^", "%")) return "";
    if (is(n, "^^")) return "";
    if (is(n, "~") && (p.kind === "iri" || p.kind === "pname" || p.kind === "langtag" || is(p, "@", "."))) return "";
    if (n.kind === "code") return "";
    if (is(n, ";")) return this.semicolonSpace ? " " : "";
    if (is(n, ",")) return "";
    if (is(n, ...CARDINALITY) || n.kind === "range") return this.cardinalitySpace ? " " : "";
    if (is(p, ",", ";", "|", "//") || is(n, "|", "//", "=") || is(p, "=")) return " ";
    if (isBracket(prev) || isBracket(next)) return " ";
    // otherwise as the author had it: apart stays apart, touching stays touching
    return n.spaceBefore ? " " : "";
  }

  /** a run of neighbours that share a line, with what the author broke before an annotation, an action or AND/OR kept */
  private run (nodes: Node[]): Doc {
    const parts: Doc[] = [];
    let continued: Doc[] | null = null; // the part after the first kept break, indented as a continuation
    const into = (): Doc[] => continued || parts;
    nodes.forEach((node, i) => {
      const prev = nodes[i - 1];
      if (prev !== undefined) {
        const token = first(node);
        if (isLineComment(prev) || (isComment(node) && !trails(node)))
          { if (!continued) continued = []; continued.push(token.newlinesBefore > 1 && !isLineComment(prev) ? BLANK : HARD); }
        else if (trails(node)) {
          into().push({type: "suffix", text: "  " + token.text});
          return;
        }
        else if (token.newlinesBefore > 0 && (is(node, "//", "%") || (!isBracket(node) && node.kind === "word" && /^(AND|OR)$/i.test(node.text))))
          { if (!continued) continued = []; continued.push(HARD); }
        else
          into().push(this.gap(prev, node));
      }
      into().push(isBracket(node) ? this.bracket(node) : node.text);
    });
    return continued ? [parts, indent(this.unit, continued)] : parts;
  }

  /** `children` as the items `;` and `|` separate; each item ends with its `;` and starts with its `|` */
  private items (children: Node[]): Node[][] {
    const items: Node[][] = [[]];
    children.forEach((child, i) => {
      // a comment on a line of its own is a line of its own
      // (as is one that trails the bracket itself: it is about what follows)
      const alone = isComment(child) && (!trails(child) || i === 0);
      if ((alone || is(child, "|")) && items[items.length - 1].length)
        items.push([]);
      items[items.length - 1].push(child);
      if (alone) {
        items.push([]);
        return;
      }
      // a comment that trails a `;` belongs to its line
      if (is(child, ";") && !trails(children[i + 1]))
        items.push([]);
      else if (isComment(child) && trails(child) && is(children[i - 1], ";"))
        items.push([]);
    });
    return items.filter(item => item.length);
  }

  /** items one to a line when their group breaks; a blank line the author left between two is kept */
  private lines (items: Node[][]): Doc[] {
    const docs: Doc[] = [];
    items.forEach((item, i) => {
      if (i > 0) {
        const before = items[i - 1][items[i - 1].length - 1];
        docs.push(first(item[0]).newlinesBefore > 1 ? BLANK : isLineComment(before) || isComment(item[0]) ? HARD : LINE);
      }
      docs.push(this.run(item));
    });
    return docs;
  }

  private bracket (b: Bracket): Doc {
    const open = b.open.text, close = b.close.text;
    if (b.children.length === 0)
      return open + " " + close;
    const lastChild = b.children[b.children.length - 1];
    const closing: Doc = isLineComment(lastChild) ? HARD : LINE;
    if (open === "[") {
      // a value set: its values, one to a line when they don't fit on one
      const docs: Doc[] = [];
      let value: Node[] = [];
      const flush = (before: Token | null): void => {
        if (value.length === 0) return;
        if (docs.length) docs.push(before && isLineComment(before) ? HARD : LINE);
        docs.push(this.run(value));
        value = [];
      };
      b.children.forEach((child, i) => {
        const prev = b.children[i - 1];
        // a new value starts where the author left space, unless what is before or after binds across it
        if (prev !== undefined && first(child).spaceBefore && this.gap(prev, child) === " "
            && !is(prev, "-", "~") && !is(child, "-", "~") && !(isComment(child) && trails(child)))
          flush(isComment(prev) ? prev : null);
        value.push(child);
      });
      flush(null);
      return group([open, indent(this.unit, [LINE, docs]), closing, close]);
    }
    const items = this.items(b.children);
    // spread by the author, spread still
    const spread = last(lastChild).end < b.close.start && b.close.newlinesBefore > 0
      || b.children.some(child => first(child).newlinesBefore > 0);
    if (open === "(" && items.some(item => is(item[0], "|"))) {
      // alternatives: ( a | b ), or with a bar leading each line after the first
      const docs: Doc[] = [];
      let alternative: Node[][] = [];
      const flush = (): void => {
        if (alternative.length === 0) return;
        const bar = is(alternative[0][0], "|");
        if (bar) alternative[0] = alternative[0].slice(1);
        alternative = alternative.filter(item => item.length);
        if (docs.length) docs.push(LINE);
        docs.push(bar ? "| " : "( ", indent(2, this.lines(alternative)));
        alternative = [];
      };
      for (const item of items) {
        if (is(item[0], "|")) flush();
        alternative.push(item);
      }
      flush();
      return group([docs, closing, close], spread);
    }
    return group([open, indent(this.unit, [LINE, this.lines(items)]), closing, close], spread);
  }

  /** the schema: directives and declarations, each starting a line as the author started them */
  document (nodes: Node[]): Doc {
    const docs: Doc[] = [];
    let line: Node[] = [];
    let continuation = false;
    const flush = (): void => {
      if (line.length === 0) return;
      const doc = group(this.run(line));
      docs.push(continuation ? indent(this.unit, [" ".repeat(this.unit), doc]) : doc);
      line = [];
    };
    nodes.forEach((node, i) => {
      const token = first(node), prev = nodes[i - 1];
      const directive = !isBracket(node) && node.kind === "word" && DIRECTIVES.includes(node.text.toUpperCase())
        && !(prev !== undefined && is(prev, "@"));
      if (prev !== undefined && (token.newlinesBefore > 0 || directive || isLineComment(prev))) {
        flush();
        docs.push(token.newlinesBefore > 1 ? BLANK : HARD);
        // a line that picks up in the middle of a shape expression hangs under its start
        continuation = isBracket(node) || is(node, "@", ".", "//", "%", "&")
          || (node.kind === "ref")
          || (node.kind === "word" && /^(AND|OR|NOT|CLOSED|EXTRA|EXTENDS|RESTRICTS|IRI|BNODE|LITERAL|NONLITERAL)$/i.test(node.text)
              && !startsDeclaration(nodes, i));
      }
      line.push(node);
    });
    flush();
    return docs;
  }
}

/** is the keyword at `i` the start of something, rather than the rest of the shape expression before it */
function startsDeclaration (nodes: Node[], i: number): boolean {
  // a shape expression can't start a line by itself at the top of a schema,
  // so a line that starts with one continues what is above it -- unless
  // nothing is above it but directives and comments
  for (let j = i - 1; j >= 0; --j) {
    const n = nodes[j];
    if (isComment(n)) continue;
    return false;
  }
  return true;
}

/**
 * `text`, formatted.  Throws FormatError (or the lexer's LexError) for text
 * whose brackets don't pair or that isn't made of ShExC's tokens; anything
 * else comes back with the same tokens it came with.
 */
export function format (text: string, opts: FormatOptions = {}): string {
  const tokens = lex(text);
  if (tokens.length === 0)
    return "";
  const formatter = new Formatter(opts);
  const printed = print(formatter.document(nest(tokens)), opts.printWidth === undefined ? 80 : opts.printWidth);
  return printed.replace(/[ \t]+$/gm, "").replace(/^\n+/, "") + "\n";
}
