/**
 * A string some regular expression matches, for the simple ones.
 *
 * Synthesizing data for `/^[A-Z]{3}-\d+$/` needs a string that matches it,
 * and for the patterns schemas actually carry -- literals, classes,
 * counted repeats, alternation, anchors -- walking the pattern and writing
 * the least it asks for is enough.  Anything this doesn't read
 * (lookarounds, backreferences, Unicode property classes) returns null, and
 * every answer is tested against the real RegExp before it is given, so a
 * wrong reading is a null rather than a wrong string.
 */

const CLASS_ESCAPES: {[c: string]: string} = {d: "0", w: "a", s: " ", D: "a", W: "-", S: "a"};
const CHAR_ESCAPES: {[c: string]: string} = {n: "\n", r: "\r", t: "\t", f: "\f", v: "\v", "0": "\0"};

/** `variant` asks for a different string than variant 0 gave, where the
 * pattern leaves room for one. */
export function sampleRegex (pattern: string, flags: string = "", variant: number = 0): string | null {
  let at = 0;
  let room = variant;   // how many more "something else" choices to make
  const fail = (): never => { throw Error("unsupported"); };

  /** a member of a character class, the `n`th where there are several */
  const fromClass = (): string => {
    at++;                                           // [
    const negated = pattern[at] === "^";
    if (negated)
      at++;
    const members: string[] = [];
    let first = true;
    while (at < pattern.length && (pattern[at] !== "]" || first)) {
      first = false;
      let c = pattern[at++];
      if (c === "\\") {
        const e = pattern[at++];
        if (CLASS_ESCAPES[e] !== undefined) { members.push(CLASS_ESCAPES[e]); if (e === "d") members.push("1", "2"); if (e === "w") members.push("b", "c"); continue; }
        c = CHAR_ESCAPES[e] !== undefined ? CHAR_ESCAPES[e] : e;
      }
      if (pattern[at] === "-" && pattern[at + 1] !== "]" && at + 1 < pattern.length) {
        let hi = pattern[at + 1];
        at += 2;
        if (hi === "\\")
          hi = pattern[at++];
        for (let code = c.charCodeAt(0), n = 0; code <= hi.charCodeAt(0) && n < 8; code++, n++)
          members.push(String.fromCharCode(code));
      } else {
        members.push(c);
      }
    }
    if (pattern[at] !== "]")
      fail();
    at++;
    if (negated) {
      const pick = "ax0_ -".split("").filter(c => !members.includes(c));
      return pick.length ? pick[0] : fail();
    }
    if (members.length === 0)
      fail();
    const n = Math.min(room, members.length - 1);
    room -= n;
    return members[n];
  };

  const atom = (): string => {
    const c = pattern[at];
    if (c === "(") {
      at++;
      if (pattern[at] === "?") {
        if (pattern[at + 1] !== ":")
          fail();                                   // lookaround, named group
        at += 2;
      }
      const inner = alternation();
      if (pattern[at] !== ")")
        fail();
      at++;
      return inner;
    }
    if (c === "[")
      return fromClass();
    if (c === ".") {
      at++;
      const n = Math.min(room, 25);
      room -= n;
      return String.fromCharCode(97 + n);
    }
    if (c === "\\") {
      at++;
      const e = pattern[at++];
      if (e === undefined || /[bBpPk1-9]/.test(e))
        fail();
      if (e === "d") { const n = Math.min(room, 9); room -= n; return String(n); }
      if (e === "w") { const n = Math.min(room, 25); room -= n; return String.fromCharCode(97 + n); }
      if (CLASS_ESCAPES[e] !== undefined)
        return CLASS_ESCAPES[e];
      return CHAR_ESCAPES[e] !== undefined ? CHAR_ESCAPES[e] : e;
    }
    at++;
    return c;
  };

  const sequence = (): string => {
    let out = "";
    while (at < pattern.length && pattern[at] !== "|" && pattern[at] !== ")") {
      if (pattern[at] === "^" || pattern[at] === "$") {
        at++;
        continue;
      }
      const start = at;
      let piece = atom();
      let min = 1;
      const q = pattern[at];
      if (q === "?" || q === "*") { min = 0; at++; }
      else if (q === "+") { min = 1; at++; }
      else if (q === "{") {
        const m = /^\{(\d+)(,(\d*))?\}/.exec(pattern.slice(at));
        if (!m)
          fail();
        min = Number(m![1]);
        at += m![0].length;
      }
      if (pattern[at] === "?" || pattern[at] === "+")
        at++;                                       // lazy, possessive
      if (min === 0) {
        piece = "";
      } else if (min > 1) {
        // the repeats re-read the atom, so each may choose for itself
        const end = at;
        let repeated = piece;
        for (let i = 1; i < min; i++) {
          at = start;
          repeated += atom();
        }
        at = end;
        piece = repeated;
      }
      out += piece;
    }
    return out;
  };

  const alternation = (): string => {
    const first = sequence();
    while (pattern[at] === "|") {
      at++;
      sequence();                                   // read past the others
    }
    return first;
  };

  try {
    const made = alternation();
    if (at !== pattern.length)
      return null;
    return new RegExp(pattern, flags.replace(/[^imsu]/g, "")).test(made) ? made : null;
  } catch (e) {
    return null;
  }
}
