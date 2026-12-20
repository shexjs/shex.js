/** Findings and the edits that answer them: what the linter, the repairer
 * and whatever is plugged into either say to each other and to a host.
 *
 * A finding is one thing noticed about a schema, at a place in its text.  It
 * may carry fixes; a fix is a set of text edits that go together.  A fix
 * says whether it changes which data conforms (`changesMeaning`), because
 * that is the line between tidying a schema and deciding something for its
 * author: a host can apply the first kind without asking.
 */

import type {SourceLocation} from "@shexjs/schema-analysis";

/** replace [start, end) of the text -- offsets, in UTF-16 units as String counts them -- with newText */
export interface TextEdit {
  start: number;
  end: number;
  newText: string;
}

export interface Fix {
  title: string;
  edits: TextEdit[];
  /** would data that conformed stop conforming, or the other way round */
  changesMeaning: boolean;
}

export type Severity = "error" | "warning" | "info";

/** what in the data a finding rests on: `failing` of the `of` nodes looked at */
export interface Evidence {
  failing: number;
  of: number;
  /** some of the nodes, as the data names them */
  examples?: string[];
}

export interface Finding {
  /** the rule that found it, e.g. "datatype-in-value-set" or "wikibase/unknown-value" */
  rule: string;
  severity: Severity;
  message: string;
  /** the declaration it is in */
  shape?: string;
  location?: SourceLocation;
  /** [start, end) in the text, when the finding is in the text that was linted */
  range?: [number, number];
  evidence?: Evidence;
  /** the first is the one to apply when nobody is asked */
  fixes?: Fix[];
}

export class EditConflict extends Error {}

/** `text` with `edits` made; edits may not overlap (two insertions at one place are made in the order given) */
export function applyEdits (text: string, edits: TextEdit[]): string {
  const ordered = edits.map((edit, i) => ({edit, i}))
    .sort((a, b) => a.edit.start - b.edit.start || a.edit.end - b.edit.end || a.i - b.i)
    .map(e => e.edit);
  let out = "", at = 0;
  for (const edit of ordered) {
    if (edit.start < at || edit.end < edit.start || edit.end > text.length)
      throw new EditConflict(`edits overlap at offset ${edit.start}`);
    out += text.slice(at, edit.start) + edit.newText;
    at = edit.end;
  }
  return out + text.slice(at);
}

const overlaps = (a: TextEdit, b: TextEdit): boolean =>
  a.start < b.end && b.start < a.end || (a.start === b.start && (a.start === a.end || b.start === b.end));

/**
 * Apply the first fix of each finding `want` accepts, skipping a fix that
 * touches text an earlier one touched (lint again and it will come round).
 */
export function applyFixes (text: string, findings: Finding[], want: (finding: Finding, fix: Fix) => boolean = () => true):
{text: string, applied: Finding[], skipped: Finding[]} {
  const taken: TextEdit[] = [];
  const applied: Finding[] = [], skipped: Finding[] = [];
  for (const finding of findings) {
    const fix = finding.fixes && finding.fixes[0];
    if (!fix || !want(finding, fix))
      continue;
    if (fix.edits.some(edit => taken.some(t => overlaps(edit, t)))) {
      skipped.push(finding);
      continue;
    }
    taken.push(...fix.edits);
    applied.push(finding);
  }
  return {text: applyEdits(text, taken), applied, skipped};
}
