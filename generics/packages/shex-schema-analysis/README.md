# @shexjs/schema-analysis

[![npm version](https://img.shields.io/npm/v/@shexjs/schema-analysis)](https://www.npmjs.com/package/@shexjs/schema-analysis)
[![CI](https://github.com/shexjs/shex.js/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/shexjs/shex.js/actions/workflows/ci.yml)

Questions about a ShEx schema rather than about data: which shape
expressions nothing can satisfy, which shapes one node can satisfy together,
data synthesized to conform, a schema leaned down to chosen shapes, and how
shapes connect.  A library, and a plugin that puts it on the web app's page.

``` shell
npm install @shexjs/schema-analysis
```

``` js
const Analysis = require("@shexjs/schema-analysis");
const schema = require("@shexjs/parser").construct("http://a.example/", {}, {index: true}).parse(`
PREFIX : <http://a.example/>
<S1> { :p [ 1 ] } AND { :p [ 2 ] }
<S21> { :foo . ; :bar . ? }
<S22> { :foo . ; :baz . ? }
<S51> { :foo @<S52> } <S52> { ^:bar @<S53> } <S53> { :bar . ; :baz . }`);
const S = name => "http://a.example/" + name;

Analysis.unsatisfiable(schema);
// [{shape: ".../S1", effect: "declaration", kind: "arc-value",
//   reason: "no :p value suits all of its shapes: no value satisfies [1] AND [2]",
//   at: {shape: ".../S1", path: ["shapeExpr"], location: {first_line: 2, first_column: 5, …}},
//   culprits: [{…the constraint `:p [ 1 ]`…}, {…and `:p [ 2 ]`…}], cause: {kind: "value-set", …}}]

Analysis.ambiguous(schema, [S("S21"), S("S22")])[0];
// {a: ".../S21", b: ".../S22", status: "ambiguous", witness: {turtle: ':s21_1\n  :foo "string" .\n', …}}

Analysis.synthesizeAndVerify(schema, [S("S51"), S("S53")]);
// {conformant: true, queryMap: "<…s51_1>@<…S51>,\n<…s53_1>@<…S53>",
//  turtle: ':s51_1\n  :foo :s52_1 .\n\n:s53_1\n  :bar :s52_1 ;\n  :baz "string" .\n', …}

Analysis.lean(schema, [S("S51")]).kept;                 // [".../S51", ".../S52", ".../S53"]

Analysis.connect(schema, [S("S51"), S("S53")]);
// {connections: [{text: "@:S51/:foo@:S52/^:bar@:S53", length: 2, …}], additional: [".../S52"], …}
```

A schema is ShExJ as `@shexjs/parser` gives it.  One with `IMPORT`s wants
them merged in first (`@shexjs/loader` does that): everything here follows
references.

## What each answers, and how far to trust it

| | |
| --- | --- |
| `unsatisfiable(schema)` | The shape expressions nothing can satisfy, where they are written and why: [below](#what-cant-be-satisfied).  **Sound, not complete**: what it reports can't be satisfied; what it doesn't report may or may not be. |
| `ambiguous(schema, labels?)` | For each pair: `ambiguous`, with a `witness` -- the least data in which one node conforms to both, checked by the validator; `distinct`, with the reason nothing can be both; or `unknown`.  Open shapes are ambiguous more often than their authors expect: a node with a `:foo` is an `<S21>` and an `<S22>` whatever else it has. |
| `synthesize(schema, targets)` | One graph in which each target has a conforming node.  A target is a label, or several labels one node must satisfy.  **Mutually consistent**: one node per shape, so where two targets refer to each other they share the nodes -- which is also what makes a recursive shape terminate.  The least that will do: required arcs only, the first alternative that can work.  Returns `triples`, `turtle`, a `shapeMap`/`queryMap` naming the node made for each target, and `problems` for anything it could not make. |
| `verify(schema, synthesized)` | What the validator says of that data.  `synthesizeAndVerify` does both and adds `conformant`.  The synthesizer reads node constraints its own way; this is the judge.  Over the conformance suite's schemas the validator accepts what was made for 481 of 522 shapes; the rest are `RESTRICTS`, `EXTENDS` of a conjunction, `EXTERNAL`, and patterns the sampler doesn't read, and are reported as not conformant rather than passed off. |
| `lean(schema, labels)` | The schema with only those shapes and what they depend on -- references, `EXTENDS`, and the shape an included `&<triple expression>` is written in.  `start` survives if what it names does; `imports` only where something kept is still undefined. |
| `connect(schema, labels)` | The shortest property paths joining the shapes, as a tree (`@<S51>/:foo@<S52>/^:bar@<S53>`): a reference is an arc in the data, and can be walked from either end, so `^` marks one walked backwards.  `additional` is the shapes those paths pass through that were not asked for, `groups` says which shapes nothing connects. |

Every function takes `{show}`: how to write an IRI in a reason or a path.
It defaults to the schema's own prefixes.

## What can't be satisfied

There are two long tails here, and the analysis keeps them apart.  One is
the ways to *write* a thing: `{ :p [1] } AND { :p [2] }` is also
`{ :p [1] AND [2] }`, `NOT (NOT { :p [1] } OR NOT { :p [2] })`, and
`@<A> AND @<B>` with the two shapes declared somewhere else.  The other is
the things that *are* unsatisfiable.  So everything is compiled to a normal
form first, and the search is made there:

- a shape expression becomes a disjunction of conjuncts, each a set of node
  constraints and shapes a node must and must not satisfy -- references
  followed, `NOT` pushed down to the atoms;
- a shape's triple expression becomes a disjunction of *ways*, one per
  choice at each `|`, each saying how many arcs of each predicate it takes
  and what they may be (`{ (:a . | :b .) } AND { :a . ; :b . }` is found
  because neither way has both);
- and a short list of rules says when a set of atoms can't be had together.
  That list is `kind`:

| kind | |
| --- | --- |
| `node-kind` | node constraints for different kinds of node: `IRI AND LITERAL` |
| `datatype` | two datatypes for one literal |
| `numeric-range` | bounds with no number between them, or none of the datatype |
| `length` | lengths that exclude each other |
| `value-set` | a value set none of whose values the rest allows, or one with nothing in it (`[ ]`) |
| `excluded` | something asked for that is, as written, also excluded: `IRI /^a/ AND NOT IRI /^a/` |
| `cardinality` | more arcs of a predicate needed than allowed: by a count, or by `CLOSED` |
| `arc-value` | shapes that each constrain a predicate's value, with no value suiting all |
| `required-value` | a constraint that must be matched, whose value can't be satisfied |
| `literal-with-arcs` | a literal asked for arcs out of it |
| `contradiction` | one shape both required and excluded |
| `not-anything` | `NOT` of something everything satisfies |
| `abstract` | an `ABSTRACT` shape nothing concrete extends |
| `reference` | a reference to a declaration that can't be satisfied |
| `no-alternative` | alternatives that each fail, for reasons of different kinds |

An atom of the normal form is still the object the parser made, so a
finding is about the schema as written, not about the normal form:

| | |
| --- | --- |
| `shape` | the declaration it is in |
| `at` | the smallest expression that can't be satisfied -- `{shape, path, location}`: the path from the declaration (`["shapeExpr", "shapeExprs", 1]` is the second operand of its OR), which is the same in any implementation's ShExJ, and the text's lines and columns when the schema was parsed with `{index: true}` |
| `culprits` | what is at odds, the same way -- wherever it is written: behind `@<A> AND @<B>` that is in `<A>` and `<B>`, and through an `IMPORT` it is in another document (`location.filename`) |
| `cause` | what the conflict follows from, down to the bottom of it: two shapes disagree about `:p` (`arc-value`) *because* `[1]` and `[2]` share no value (`value-set`) |
| `effect` | what it does to the declaration |

There is one finding per thing that is wrong -- the smallest expression, not
also everything that falls with it -- and `effect` says how far that goes:

| effect | |
| --- | --- |
| `declaration` | nothing can conform to the declaration |
| `alternative` | one alternative of an `OR`, or of a `|`, can never be taken, and the others still can: `<S> { :q [1] } OR { :p [1] } AND { :p [2] }` is satisfiable, and half of it is dead.  `inContext` marks one that is fine on its own and ruled out by what it is ANDed with: the `LITERAL` of `(IRI OR LITERAL) AND { :p . }` |
| `constraint` | a triple constraint that needn't be matched never will be: `:mark ["a"] AND ["b"] ?` |
| `vacuous` | it is under a `NOT`, which therefore excludes nothing |
| `part` | it is in something else that survives it |

`locate(schema, where)` gives the text of a `{shape, path}` in any schema
that has its source map, and `excerpt(text, location)` cuts it out --
which is how a report made on a merged schema is shown in the document each
part came from.

What it doesn't see: patterns are not compared with each other; a repeated
group of alternatives (`(:a . | :b .)+`) is read by its bounds; `EXTERNAL`
shapes, and `NOT` of a shape that isn't also required, are taken to be
satisfiable; and expansions are capped (256 conjuncts, 32 ways through a
triple expression), past which nothing is concluded.

### The same answers from another implementation

The questions and the terms of the answers -- the kinds, the effects, a
place as a declaration and a path -- are meant to be a definition, not a
description of this code: `http://shex.io/extensions/SchemaAnalysis/`
(`Analysis.iri`; unpublished).  An extension in the sense ShEx has always
used the word is a semantic-action language, named by an IRI so that two
implementations can say they run the same thing; this is the same idea for
a utility.  [`test/unsatisfiable-cases.yaml`](test/unsatisfiable-cases.yaml)
is the start of its test suite, and is written to be run by anything: each
case is a schema and the findings to expect, named by declaration, kind,
effect and the *text* each is about.  It holds families of spellings of one
unsatisfiable thing, which must all come down to the same rule about the
same atoms; near misses, which must not be reported; and reports whose
places, culprits and causes are compared as source text.

## In the web app

`doc/ShExAnalysisPlugin.js` is a [plugin](../../doc/plugins.md):

```
packages/shex-webapp/doc/shex.html?plugin=../../shex-schema-analysis/doc/ShExAnalysisPlugin.js&manifestURL=../../shex-schema-analysis/examples/manifest.yaml
```

It adds an **Analysis** screen: the schema, a list of its shapes, and five
buttons.  Pick shapes by ticking them in the list or by putting a dot in the
schema's gutter beside any line of one (the debugger's breakpoint gutter:
one column of marks, one meaning).  A schema's `IMPORT`s are followed, and
the imported shapes are in the list with the document they came from.

| button | |
| --- | --- |
| unsatisfiable | every shape expression nothing can satisfy: where, what it does to its declaration (can't be satisfied, dead alternative, never matches), the text quoted, and why.  Point at a finding and what is at odds lights up in the schema, or in the imported document it is written in; press the quotation to go there |
| ambiguous | the picked shapes (or all of them) pairwise, with the node that is both |
| synthesize | data for the picked shapes, in a *synthesized data* tab; **use as data** puts it in the data pane and its nodes in the query map, ready to validate |
| lean | the schema cut down to the picked shapes, in a *lean schema* tab; **use as schema** replaces the schema with it |
| connect | the paths joining the picked shapes; **pick these too** adds the shapes on the way, so the next synthesis covers the whole path |

The bundle (`doc/webpacks/shexanalysis-webapp.min.js`, built with
`npm run webpack`) is the analysis alone, about 40 KB, on top of the
validator's.

---

`@shexjs/schema-analysis` is one of the [shex.js](https://github.com/shexjs/shex.js#readme) packages; installing [`shex`](https://www.npmjs.com/package/shex) pulls in the whole suite, and [its README](https://github.com/shexjs/shex.js/tree/main/packages/shex#the-shexjs-packages) maps them.
