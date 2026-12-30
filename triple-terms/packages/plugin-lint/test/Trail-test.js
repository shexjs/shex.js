/** The trail: where each change is in a text that was changed again, and what it replaced. */
"use strict";

const expect = require("chai").expect;
const {Trail, applyEdits, EditConflict} = require("..");

const edit = (start, end, newText) => ({start, end, newText});
/** what a change wrote, as the text now has it */
const reads = (trail, by) => trail.where(by).map(e => trail.text.slice(e.start, e.end));
const was = (trail, by) => trail.where(by).map(e => e.was);

describe("plugin-lint trail", function () {

  it("says where each change is, and what was there", function () {
    const trail = new Trail("<S> { :a [ ] ; :b xsd:int }");
    expect(trail.step([
      {by: "any", edits: [edit(9, 12, ".")]},
      {by: "integer", edits: [edit(18, 25, "xsd:integer")]},
    ])).to.equal("<S> { :a . ; :b xsd:integer }");
    expect(reads(trail, "any")).to.deep.equal(["."]);
    expect(was(trail, "any")).to.deep.equal(["[ ]"]);
    expect(reads(trail, "integer")).to.deep.equal(["xsd:integer"]);
    expect(trail.where("integer")[0]).to.deep.equal({start: 16, end: 27, was: "xsd:int", own: true});
    expect(trail.state("any")).to.equal("live");
    expect(trail.state("nobody")).to.equal("none");
    expect(trail.changes()).to.deep.equal(["any", "integer"]);
  });

  it("carries a change along as later ones move the text around it", function () {
    const trail = new Trail("<S> { :a [ ] ; :b xsd:int }");
    trail.step([{by: "integer", edits: [edit(18, 25, "xsd:integer")]}]);
    trail.step([{by: "prefix", edits: [edit(0, 0, "PREFIX : <http://a.example/>\n")]},
                {by: "any", edits: [edit(9, 12, ".")]},
                {by: "optional", edits: [edit(29, 29, " ?")]}]);
    expect(trail.text).to.equal("PREFIX : <http://a.example/>\n<S> { :a . ; :b xsd:integer ? }");
    expect(reads(trail, "integer")).to.deep.equal(["xsd:integer"]);
    expect(reads(trail, "optional")).to.deep.equal([" ?"]);
    expect(reads(trail, "prefix")).to.deep.equal(["PREFIX : <http://a.example/>\n"]);
  });

  it("takes one back and leaves the others where they are", function () {
    const trail = new Trail("<S> { :a [ ] ; :b xsd:int }");
    trail.step([{by: "any", edits: [edit(9, 12, ".")]}, {by: "integer", edits: [edit(18, 25, "xsd:integer")]}]);
    trail.step([{by: "parens", edits: [edit(6, 6, "( "), edit(27, 27, " )")]}]);
    expect(trail.text).to.equal("<S> { ( :a . ; :b xsd:integer ) }");
    expect(reads(trail, "parens")).to.deep.equal(["( ", " )"]);
    expect(trail.revert("any")).to.deep.equal(["any"]);
    expect(trail.text).to.equal("<S> { ( :a [ ] ; :b xsd:integer ) }");
    expect(trail.state("any")).to.equal("reverted");
    expect(trail.where("any")).to.deep.equal([]);
    expect(reads(trail, "integer")).to.deep.equal(["xsd:integer"]);
    expect(reads(trail, "parens")).to.deep.equal(["( ", " )"]);
    expect(trail.revert("parens")).to.deep.equal(["parens"]);
    expect(trail.text).to.equal("<S> { :a [ ] ; :b xsd:integer }");
    expect(trail.revert("parens")).to.deep.equal([]);     // it is not there to take back
    expect(trail.revert("integer")).to.deep.equal(["integer"]);
    expect(trail.text).to.equal("<S> { :a [ ] ; :b xsd:int }");
  });

  it("keeps a change made inside what an earlier one wrote: it goes by itself, and with the earlier one", function () {
    const start = "<S> { :a @<T> }";
    const inlined = () => {
      const trail = new Trail(start);
      trail.step([{by: "inline", edits: [edit(9, 13, "{ :b . ; :c . }")]}]);
      trail.step([{by: "optional", edits: [edit(15, 15, " ?")]}, {by: "elsewhere", edits: [edit(0, 0, "# repaired\n")]}]);
      expect(trail.text).to.equal("# repaired\n<S> { :a { :b . ? ; :c . } }");
      expect(reads(trail, "inline")).to.deep.equal(["{ :b . ? ; :c . }"]);
      return trail;
    };
    let trail = inlined();
    expect(trail.goesWith("optional")).to.deep.equal(["optional"]);
    trail.revert("optional");
    expect(trail.text).to.equal("# repaired\n<S> { :a { :b . ; :c . } }");
    expect(reads(trail, "inline")).to.deep.equal(["{ :b . ; :c . }"]);

    trail = inlined();
    expect(trail.goesWith("inline")).to.deep.equal(["inline", "optional"]);
    expect(trail.revert("inline")).to.deep.equal(["inline", "optional"]);
    expect(trail.text).to.equal("# repaired\n" + start);
    expect(trail.state("optional")).to.equal("reverted");
    expect(trail.state("elsewhere")).to.equal("live");
  });

  it("takes back the whole of a change that lost a part", function () {
    // one change with an edit inside an earlier hunk and one outside: without the first it is half a change
    const trail = new Trail("<S> { :a @<T> }");
    trail.step([{by: "inline", edits: [edit(9, 13, "{ :b p:x }")]}]);
    trail.step([{by: "prefixed", edits: [edit(0, 0, "PREFIX q: <q>\n"), edit(14, 15, "q")]}]);
    expect(trail.text).to.equal("PREFIX q: <q>\n<S> { :a { :b q:x } }");
    expect(trail.revert("inline")).to.deep.equal(["inline", "prefixed"]);
    expect(trail.text).to.equal("<S> { :a @<T> }");
  });

  it("buries a change that a later one wrote over, until the later one is taken back", function () {
    const trail = new Trail("<S> { :a xsd:int }");
    trail.step([{by: "integer", edits: [edit(9, 16, "xsd:integer")]}]);
    trail.step([{by: "comment", edits: [edit(6, 20, ":a . /* was xsd:integer */")]}]);
    expect(trail.text).to.equal("<S> { :a . /* was xsd:integer */ }");
    expect(trail.state("integer")).to.equal("buried");
    expect(trail.over("integer")).to.deep.equal(["comment"]);
    expect(trail.where("integer")).to.deep.equal([{start: 6, end: 32, was: ":a xsd:integer", own: false}]);
    expect(trail.goesWith("integer")).to.deep.equal([]);
    expect(trail.revert("integer")).to.deep.equal([]);
    expect(trail.revert("comment")).to.deep.equal(["comment"]);
    expect(trail.text).to.equal("<S> { :a xsd:integer }");
    expect(trail.state("integer")).to.equal("live");
    expect(trail.where("integer")).to.deep.equal([{start: 9, end: 20, was: "xsd:int", own: true}]);
    trail.revert("integer");
    expect(trail.text).to.equal("<S> { :a xsd:int }");
  });

  it("takes an edit that overlaps an earlier change to have written over all of it", function () {
    const trail = new Trail("abcdefgh");
    trail.step([{by: "first", edits: [edit(2, 5, "CDE")]}]);
    trail.step([{by: "second", edits: [edit(4, 7, "xyz")]}]);
    expect(trail.text).to.equal("abCDxyzh");
    expect(trail.state("first")).to.equal("buried");
    expect(reads(trail, "second")).to.deep.equal(["CDxyz"]);
    expect(trail.revert("second")).to.deep.equal(["second"]);
    expect(trail.text).to.equal("abCDEfgh");
    expect(reads(trail, "first")).to.deep.equal(["CDE"]);
  });

  it("makes the same edit once for the changes that ask for it, and takes them back together", function () {
    const trail = new Trail("<S> { :a p:x ; :b q:y }");
    const prefix = edit(0, 0, "PREFIX p: <p>\n");
    trail.step([{by: "a", edits: [prefix, edit(9, 12, ".")]}, {by: "b", edits: [prefix, edit(18, 21, ".")]}]);
    expect(trail.text).to.equal("PREFIX p: <p>\n<S> { :a . ; :b . }");
    expect(trail.goesWith("a")).to.deep.equal(["a", "b"]);
    trail.revert("b");
    expect(trail.text).to.equal("<S> { :a p:x ; :b q:y }");
  });

  it("puts two insertions at one place in the order they were asked for", function () {
    const trail = new Trail("ab");
    expect(trail.step([{by: 1, edits: [edit(1, 1, "X")]}, {by: 2, edits: [edit(1, 1, "Y")]}])).to.equal("aXYb");
    trail.step([{by: 3, edits: [edit(2, 2, "-")]}]);
    expect(trail.text).to.equal("aX-Yb");
    trail.revert(1);
    expect(trail.text).to.equal("a-Yb");
    expect(reads(trail, 3)).to.deep.equal(["-"]);
    expect(reads(trail, 2)).to.deep.equal(["Y"]);
  });

  it("keeps deletions at one place in order", function () {
    const trail = new Trail("xABy");
    trail.step([{by: "A", edits: [edit(1, 2, "")]}]);
    trail.step([{by: "B", edits: [edit(1, 2, "")]}]);
    expect(trail.text).to.equal("xy");
    trail.revert("B");
    expect(trail.text).to.equal("xBy");
    trail.revert("A");
    expect(trail.text).to.equal("xABy");
  });

  it("keeps changes that don't touch apart, whatever they are: text taken out, text put in", function () {
    const trail = new Trail("a-b-c-d-e");
    trail.step([{by: "out1", edits: [edit(1, 2, "")]}, {by: "out2", edits: [edit(5, 6, "")]}]);
    trail.step([{by: "in", edits: [edit(2, 2, "+")]}, {by: "out3", edits: [edit(5, 6, "")]}]);
    expect(trail.text).to.equal("ab+-cde");
    for (const by of ["out1", "out2", "in", "out3"]) {
      expect(trail.state(by), by).to.equal("live");
      expect(trail.goesWith(by), by).to.deep.equal([by]);
    }
    expect(trail.where("in")).to.deep.equal([{start: 2, end: 3, was: "", own: true}]);
    expect(trail.where("out2")).to.deep.equal([{start: 5, end: 5, was: "-", own: true}]);
    trail.revert("out2");
    expect(trail.text).to.equal("ab+-c-de");
  });

  it("turns down edits that overlap", function () {
    const trail = new Trail("abcdef");
    expect(() => trail.step([{by: 1, edits: [edit(1, 4, "")]}, {by: 2, edits: [edit(3, 5, "")]}])).to.throw(EditConflict);
    expect(trail.text).to.equal("abcdef");
  });

  it("reads as applyEdits would have it, step after step, and comes back to where it started", function () {
    // a small generator, so that a failure says the same thing twice
    let seed = 20261219;
    const random = n => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    for (let run = 0; run < 300; ++run) {
      const original = "0123456789abcdefghijklmnopqrstuvwxyz".slice(0, 8 + random(28));
      const trail = new Trail(original);
      const texts = [original];
      let id = 0;
      for (let step = 0, steps = 1 + random(5); step < steps; ++step) {
        const text = trail.text, changes = [];
        for (let at = random(4); at <= text.length && changes.length < 4; at += random(6)) {
          const end = Math.min(text.length, at + random(4));
          changes.push({by: `${run}.${++id}`, edits: [edit(at, end, "ABCD".slice(0, random(5)).toLowerCase() === "" && end === at ? "+" : "ABCD".slice(0, random(5)))]});
          at = end + (random(3) === 0 ? 0 : 1);
        }
        let expected;
        try {
          // (the same edit asked for twice is made once: see the test above)
          const asked = new Set();
          expected = applyEdits(text, changes.flatMap(c => c.edits).filter(
            e => !asked.has(`${e.start} ${e.end} ${e.newText}`) && asked.add(`${e.start} ${e.end} ${e.newText}`)));
        } catch (e) {
          continue;
        }
        const before = trail.changes().map(by => [by, trail.where(by)]);
        expect(trail.step(changes), `run ${run}`).to.equal(expected);
        // a change no edit of this step came near is as it was, moved along at most
        const edits = changes.flatMap(c => c.edits);
        for (const [by, extents] of before)
          if (extents.every(x => x.own && edits.every(e => e.end < x.start || e.start > x.end)))
            expect(trail.where(by).map(x => [x.end - x.start, x.was, x.own]), `run ${run} ${by}`).to.deep.equal(extents.map(x => [x.end - x.start, x.was, true]));
        texts.push(expected);
        for (const by of trail.changes())
          for (const e of trail.where(by))
            expect(e.start >= 0 && e.start <= e.end && e.end <= trail.text.length, `run ${run} ${by}`).to.equal(true);
      }
      // taken back in whatever order they can be, every change goes and the text is the one it started as
      for (let guard = 0; guard < 1000; ++guard) {
        const can = trail.changes().filter(by => trail.goesWith(by).length > 0);
        if (can.length === 0) break;
        const went = trail.revert(can[random(can.length)]);
        expect(went.length, `run ${run}`).to.be.greaterThan(0);
      }
      expect(trail.changes().filter(by => trail.state(by) !== "reverted"), `run ${run}`).to.deep.equal([]);
      expect(trail.text, `run ${run}`).to.equal(original);
    }
  });

  it("takes the last step back to the text before it, whatever came earlier", function () {
    let seed = 7;
    const random = n => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    for (let run = 0; run < 300; ++run) {
      const trail = new Trail("0123456789abcdefghijklmnopqrstuvwxyz");
      let before = trail.text, last = [];
      for (let step = 0; step < 4; ++step) {
        const text = trail.text, changes = [];
        for (let at = random(8); at < text.length && changes.length < 3; at += 1 + random(10)) {
          const end = Math.min(text.length, at + random(5));
          changes.push({by: `${run}.${step}.${changes.length}`, edits: [edit(at, end, "WXYZ".slice(0, random(5)) || (end === at ? "_" : ""))]});
          at = end;
        }
        before = text;
        last = changes.map(c => c.by);
        trail.step(changes);
      }
      while (last.length) trail.revert(last.splice(random(last.length), 1)[0]);
      expect(trail.text, `run ${run}`).to.equal(before);
    }
  });
});
