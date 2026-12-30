/** A text's changes, kept track of.
 *
 * A fix is edits to the text it was proposed of.  The next pass edits what
 * that one left, and so on, so by the end nobody can say where in the
 * result an early change is, or what the result would be without it.  A
 * Trail takes the edits a step at a time and keeps both: for each change,
 * where what it wrote now stands, and what stood there before.  That is
 * what a host needs to show a reader one change in the result, and to take
 * one back.
 *
 *   const trail = new Trail(text);
 *   trail.step([{by: finding, edits: finding.fixes[0].edits}]);   // as often as there are passes
 *   trail.text              // the text as it now reads
 *   trail.where(finding)    // [{start, end, was}]: where its edits are in that text
 *   trail.revert(finding)   // put back what was there; answers every change that went
 *
 * Changes written one over another are kept apart where they can be:
 *
 *  - a later change written *inside* what an earlier one wrote (an edit to
 *    a shape that was pasted in a pass before) is taken back by itself, and
 *    goes when the earlier one does;
 *  - a later change that wrote *over* an earlier one buries it: the earlier
 *    one can't be taken back while the later stands, and is there again,
 *    as it was, once the later one is taken back.
 */

import {TextEdit, EditConflict, applyEdits} from "./edits";

/** one stretch of the text that changes wrote */
interface Hunk<K> {
  /** [start, end) in the text while live; in the `was` of the hunk it is under while buried */
  start: number;
  end: number;
  /** what stood there before */
  was: string;
  /** whose it is: more than one where edits of several changes can't be told apart */
  by: K[];
  state: "live" | "buried" | "reverted";
  /** the live hunk it was written inside */
  parent: Hunk<K> | null;
  /** the later hunk that wrote over it, while it is buried */
  under: Hunk<K> | null;
  /** the hunks it wrote over, in the order they stood */
  buried: Hunk<K>[];
}

/** where one of a change's edits is in the text as it now reads */
export interface Extent {
  start: number;
  end: number;
  /** what stood there before the change -- or, for a change that was since written over, before the change that wrote over it */
  was: string;
  /** false when a later change wrote over this one: the extent is that later change's */
  own: boolean;
}

/** live: in the text; buried: written over by a later change; reverted: taken back; none: it never touched this text */
export type TrailState = "live" | "buried" | "reverted" | "none";

type Relation = "before" | "after" | "inside" | "contains" | "straddle";
interface Group<K> { lo: number; hi: number; edits: TextEdit[]; by: K[]; order: number; }

/** how an edit of [lo, hi) stands to a hunk, both in the same text */
function geometry<K> (g: Group<K>, h: Hunk<K>): Relation {
  // an insertion at either end of a hunk is beside it, not in it; two at one place stand in the order they were made
  if (g.hi <= h.start && !(g.lo === g.hi && h.start === h.end && g.lo === h.start)) return "before";
  if (g.lo >= h.end) return "after";
  if (g.lo <= h.start && h.end <= g.hi) return "contains";
  if (h.start <= g.lo && g.hi <= h.end) return "inside";
  return "straddle";
}

/** ...and what is inside a hunk goes where the hunk goes */
function relation<K> (g: Group<K>, h: Hunk<K>): Relation {
  const up = h.parent ? relation(g, h.parent) : "inside";
  return up === "inside" ? geometry(g, h) : up;
}

export class Trail<K = unknown> {
  /** the text as it now reads */
  text: string;
  /** the hunks in the text, in the order they stand, each before those inside it */
  private live: Hunk<K>[] = [];
  private of = new Map<K, Hunk<K>[]>();

  constructor (text: string) {
    this.text = text;
  }

  /**
   * Make the edits of some changes, all of them edits to the text as it
   * now reads, and answer what it reads then.  The same edit asked for by
   * two changes is made once, and is both's; edits that overlap otherwise
   * are an EditConflict, as they are to applyEdits.
   */
  step (changes: {by: K, edits: TextEdit[]}[]): string {
    const text = this.text;
    let groups: Group<K>[] = [];
    const same = new Map<string, Group<K>>();
    for (const {by, edits} of changes) {
      if (!this.of.has(by)) this.of.set(by, []);
      for (const e of edits) {
        const k = `${e.start} ${e.end} ${e.newText}`;
        const had = same.get(k);
        if (had) {
          if (!had.by.includes(by)) had.by.push(by);
          continue;
        }
        const g = {lo: e.start, hi: e.end, edits: [e], by: [by], order: groups.length};
        same.set(k, g);
        groups.push(g);
      }
    }
    const inOrder = (a: Group<K>, b: Group<K>): number => a.lo - b.lo || a.hi - b.hi || a.order - b.order;
    groups.sort(inOrder);
    let at = 0;
    for (const g of groups) {
      if (g.lo < at || g.hi < g.lo || g.hi > text.length)
        throw new EditConflict(`edits overlap at offset ${g.lo}`);
      at = g.hi;
    }
    // An edit that takes in part of what an earlier change wrote takes in
    // the rest of it: what the two wrote can't be told apart afterwards.
    // Edits that then run into each other are one.
    for (let again = true; again;) {
      again = false;
      for (const g of groups)
        for (const h of this.live)
          if (relation(g, h) === "straddle") {
            g.lo = Math.min(g.lo, h.start);
            g.hi = Math.max(g.hi, h.end);
            again = true;
          }
      groups.sort(inOrder);
      for (let i = 0; i + 1 < groups.length;) {
        const a = groups[i], b = groups[i + 1];
        if (b.lo < a.hi) {
          a.hi = Math.max(a.hi, b.hi);
          a.edits.push(...b.edits);
          for (const by of b.by) if (!a.by.includes(by)) a.by.push(by);
          groups.splice(i + 1, 1);
          again = true;
        } else
          ++i;
      }
    }

    // what each writes, and where that will be
    const made: {g: Group<K>, hunk: Hunk<K>, written: string, delta: number}[] = [];
    let shift = 0;
    for (const g of groups) {
      const written = applyEdits(text.slice(g.lo, g.hi), g.edits.map(e => ({start: e.start - g.lo, end: e.end - g.lo, newText: e.newText})));
      const delta = written.length - (g.hi - g.lo);
      made.push({g, written, delta, hunk: {start: g.lo + shift, end: g.lo + shift + written.length, was: text.slice(g.lo, g.hi),
                                           by: g.by, state: "live", parent: null, under: null, buried: []}});
      shift += delta;
    }
    // the hunks that were there: written over, or moved along
    const relations = this.live.map(h => made.map(m => relation(m.g, h)));
    const kept: Hunk<K>[] = [], keptRelations: Relation[][] = [];
    this.live.forEach((h, i) => {
      const over = relations[i].indexOf("contains");
      if (over !== -1)
        made[over].hunk.buried.push(h);
      else {
        kept.push(h);
        keptRelations.push(relations[i]);
      }
    });
    for (const m of made) {
      const going = new Set(m.hunk.buried);
      for (const h of m.hunk.buried) {
        // the outermost of them will be inside whatever the hunk over them is in, when they are there again
        if (h.parent && !going.has(h.parent)) h.parent = null;
        h.state = "buried";
        h.under = m.hunk;
        h.start -= m.g.lo;
        h.end -= m.g.lo;
      }
    }
    made.forEach((m, j) => {
      // the innermost hunk it is in: the last of them, as they stand
      for (let i = kept.length - 1; i >= 0; --i)
        if (keptRelations[i][j] === "inside") {
          m.hunk.parent = kept[i];
          break;
        }
    });
    const next: Hunk<K>[] = [];
    let pending = 0;
    kept.forEach((h, i) => {
      while (pending < made.length && keptRelations[i][pending] === "before") next.push(made[pending++].hunk);
      let before = 0, inside = 0;
      keptRelations[i].forEach((r, j) => {
        if (r === "before") before += made[j].delta;
        else if (r === "inside") inside += made[j].delta;
      });
      h.start += before;
      h.end += before + inside;
      next.push(h);
    });
    while (pending < made.length) next.push(made[pending++].hunk);
    this.live = next;
    for (const m of made)
      for (const by of m.hunk.by) this.of.get(by)!.push(m.hunk);
    this.text = applyEdits(text, made.map(m => ({start: m.g.lo, end: m.g.hi, newText: m.written})));
    return this.text;
  }

  /** for a host that writes a result out whole: each change's state and extents, in the order of `changes()` */
  toJSON (): {state: TrailState, where: Extent[]}[] {
    return this.changes().map(by => ({state: this.state(by), where: this.where(by)}));
  }

  /** every change this trail was told of, in the order it heard of them */
  changes (): K[] {
    return [...this.of.keys()];
  }

  /** a hunk as it now stands: one written over by a hunk that has itself gone is gone */
  private standing (h: Hunk<K>): "live" | "buried" | "reverted" {
    let top: Hunk<K> | null = h;
    while (top && top.state === "buried") top = top.under;
    return !top || top.state !== "live" ? "reverted" : top === h ? "live" : "buried";
  }

  state (by: K): TrailState {
    const hunks = (this.of.get(by) || []).map(h => this.standing(h));
    return hunks.length === 0 ? "none"
      : hunks.includes("buried") ? "buried"
      : hunks.includes("live") ? "live"
      : "reverted";
  }

  /**
   * Where a change's edits are in the text as it now reads.  One that a
   * later change wrote over is where that later change is (`own` false);
   * one that was taken back is nowhere.
   */
  where (by: K): Extent[] {
    const out: Extent[] = [];
    for (const h of this.of.get(by) || []) {
      let top: Hunk<K> | null = h;
      while (top && top.state === "buried") top = top.under;
      if (!top || top.state !== "live") continue;
      if (!out.some(e => e.start === top!.start && e.end === top!.end))
        out.push({start: top.start, end: top.end, was: top.was, own: top === h});
    }
    return out.sort((a, b) => a.start - b.start || a.end - b.end);
  }

  /** the later changes that wrote over this one, and have to be taken back before it can be */
  over (by: K): K[] {
    const out: K[] = [];
    for (const h of this.of.get(by) || [])
      for (let top = h.state === "buried" ? h.under : null; top; top = top.state === "buried" ? top.under : null)
        for (const k of top.by) if (!out.includes(k)) out.push(k);
    return out;
  }

  /**
   * The changes that go when this one is taken back: itself, those whose
   * edits can't be told from its own, and those written inside what it
   * wrote.  Empty when it can't be taken back: it isn't in the text, or a
   * later change wrote over it or over one that would go with it.
   */
  goesWith (by: K): K[] {
    if (this.state(by) !== "live") return [];
    const all: K[] = [by];
    for (let i = 0; i < all.length; ++i)
      for (const h of this.of.get(all[i]) || []) {
        const standing = this.standing(h);
        if (standing === "buried") return [];
        if (standing !== "live") continue;
        for (const other of this.live)
          if (other === h || this.within(other, h))
            for (const k of other.by) if (!all.includes(k)) all.push(k);
      }
    return all;
  }

  private within (h: Hunk<K>, ancestor: Hunk<K>): boolean {
    for (let up = h.parent; up; up = up.parent)
      if (up === ancestor) return true;
    return false;
  }

  /** Take a change back.  Answers the changes that went (see `goesWith`); none when it can't be. */
  revert (by: K): K[] {
    const going = this.goesWith(by);
    const hunks = new Set<Hunk<K>>();
    for (const k of going)
      for (const h of this.of.get(k) || []) if (h.state === "live") hunks.add(h);
    // from the end of the text back, so that what is still to go stays where it was
    for (let i = this.live.length - 1; i >= 0; --i) {
      if (hunks.has(this.live[i]))
        this.undo(i);
    }
    return going;
  }

  private undo (index: number): void {
    const h = this.live[index];
    let end = index + 1;
    while (end < this.live.length && this.within(this.live[end], h)) ++end;
    for (const inside of this.live.slice(index + 1, end)) inside.state = "reverted";
    const delta = h.was.length - (h.end - h.start);
    this.text = this.text.slice(0, h.start) + h.was + this.text.slice(h.end);
    for (let up = h.parent; up; up = up.parent) up.end += delta;
    for (let i = end; i < this.live.length; ++i) {
      this.live[i].start += delta;
      this.live[i].end += delta;
    }
    for (const b of h.buried) {
      b.start += h.start;
      b.end += h.start;
      b.state = "live";
      b.under = null;
      if (b.parent === null) b.parent = h.parent;
    }
    this.live.splice(index, end - index, ...h.buried);
    h.buried = [];
    h.state = "reverted";
  }
}
