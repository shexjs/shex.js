# ShEx over RDF datasets, in step with triple terms — a spike

This branch (`graphs-tterms`) implements the draft
[ShEx for RDF datasets (named graphs)](https://hackmd.io/ldmzmnw2TYCgGH6i9-hR2w)
— "the draft" below. It is the [`graphs`](datasets.md) and
[`triple-terms`](triple-terms.md) experiments merged, and then the dataset
half reworked so that naming a graph and describing a triple term read the
same way. `git diff graphs...graphs-tterms` and
`git diff triple-terms...graphs-tterms` show what each experiment gained.

The draft is the specification; this file records what the code does about
it: [what is implemented](#1-what-is-implemented),
[what changed for a `graphs` schema, and what it cost to keep](#2-what-the-draft-drops-or-changes-from-graphs),
[what changed for a `triple-terms` schema](#3-against-the-triple-terms-branch),
[where the implementation stops short](#4-not-implemented-and-guessed-at) and
[how the validator does it](#5-how-the-validator-does-it).

## 1. What is implemented

One rule: **`GRAPH g` changes the current graph for everything on its
right.** A validation starts in the default graph.

| Construct | ShExC | ShExJ |
|---|---|---|
| before a shape atom | `<#P> GRAPH <people> { ex:name LITERAL }` | `{type: "ShapeGraph", graph, shapeExpr}` |
| before a property | `GRAPH <CardCatalog> ^ex:manages @<#entry>` | `TripleConstraint.graph` |
| after a property | `ex:chromosome GRAPH TERM @<#chr>` | `valueExpr: {type: "ShapeGraph", …}` |
| a graph expression | `<g>` `DEFAULT` `CURRENT` `TERM` `FRAGMENT` `NAMED` `ALL` | an IRI, or `{type: "GraphDefault"}` … `{type: "GraphAll"}` |
| a combination | `( CURRENT UNION <shared> )`, `INTERSECT`, `MINUS` | `{type: "GraphUnion" \| "GraphIntersection" \| "GraphDifference", graphs: […]}` |
| the graphs a triple is in | `ex:birthDate xsd:date IN { ex:source IRI } +` | `TripleConstraint.graphs: [{type: "GraphNameConstraint", shapeExpr?, min?, max?}]` |
| the triples of a graph | `CONTAINS <<( IRI ex:treats IRI )>> +` | `{type: "TripleConstraint", contents: true, valueExpr, …}` (no `predicate`) |
| … that need not all match | `EXTRA CONTAINS` | `Shape.extraContents: true` |
| a triple's reifiers | `ex:knows IRI {\| ex:since LITERAL \|} ?` | `TripleConstraint.reifiers: [{type: "ReifierConstraint", shapeExpr, min?, max?}]` † |
| a triple only mentioned | `NONASSERTED ex:knows IRI` | `TripleConstraint.asserted: false` † |
| a shape map's graph | `GRAPH <g> <n>@<#S>`, `GRAPH ( ALL MINUS <g> ) …` | `{node, shape, graph}` on the pair and on its result |
| … one graph at a time | `GRAPH [ <op>~ - <op-test> DEFAULT ] {FOCUS a ex:Station}@<#S>` | `graph: {type: "GraphSet", values, default?}`, expanded to a pair per graph |

† the draft takes these from a "ShEx for RDF 1.2" design that this branch
has not seen; see [§4](#4-not-implemented-and-guessed-at).

Where it lives:

| | |
|---|---|
| grammar | [`graphExpr`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-parser/lib/ShExJison.jison#L1242-L1264), [`GRAPH` before an atom](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-parser/lib/ShExJison.jison#L231-L234), [`tripleConstraint`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-parser/lib/ShExJison.jison#L1174-L1209), [reifier blocks and `IN`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-parser/lib/ShExJison.jison#L1230-L1238); [doc/bnf](bnf) |
| graph expressions | [`evalGraphExpr`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/graphs.ts#L74-L118) (their value), [`inGraph`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/graphs.ts#L119-L133) (which triples that is) |
| shape expressions | [the `ShapeGraph` case](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/shex-validator.ts#L1305-L1311) — the draft's one new `satisfies` rule |
| shapes | [`constraintGraphs`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/shex-validator.ts#L1929-L1947), [`arcsOf`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/shex-validator.ts#L1961-L2016) — steps 1–4 of the draft's "Shapes" |
| `IN`, reifier blocks | [`checkCompanions`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/shex-validator.ts#L2026-L2066) over [`assignCompanions`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/graphs.ts#L311-L334) |
| `CONTAINS`, `NONASSERTED` | [`DatasetIndex`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/graphs.ts#L234-L295) |
| shape maps | [the shape map's `graphExpr` and `graphSet`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shape-map/lib/ShapeMapJison.jison#L280-L317), [`expandGraphs`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/shex-validator.ts#L825-L866), [`resumeNodeShapePair`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/shex-validator.ts#L965-L970) |
| hosts | `validate --graph` and query maps ([validate.ts](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-cli/src/validate.ts#L570-L591)), manifests ([manifest-runner.js](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/tools/manifest-runner.js#L132-L141)) |
| writer, visitor | [`_writeGraphExpr`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-writer/src/shex-writer.ts#L241-L254), [`visitGraph`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-visitor/src/shex-visitor.ts#L300-L306) |

Tests: every example in the draft — 42 schemas, 104 table rows, its four
ShExC/ShExJ pairs and its four shape maps — is extracted from the draft's
own text ([tools/extract-hackmd-examples.js](../tools/extract-hackmd-examples.js)
→ [hackmd-examples.json](../packages/shex-validator/test/graphs-tterms/hackmd-examples.json))
and run by [Graphs-tterms-hackmd-test.js](../packages/shex-validator/test/Graphs-tterms-hackmd-test.js).
All of them agree with the draft. The `graphs` branch's own tests are
restated in the new semantics, each saying what moved, in
[Datasets-test.js](../packages/shex-validator/test/Datasets-test.js) and
[Datasets-parse-test.js](../packages/shex-parser/test/Datasets-parse-test.js),
with the corners the draft's tables don't reach. The web app's examples
(`dataset-*.shex` in [its manifest](../packages/shex-webapp/examples/manifest.yaml))
are machine-checked as before.

## 2. What the draft drops or changes from `graphs`

`GRAPH TERM` and `GRAPH FRAGMENT` are **not** dropped: the draft keeps both
and gives them more places to stand ([2.1](#21-term-and-fragment-kept-and-what-they-cost)).
What it does drop or change is below, most consequential first. "Then" is
the `graphs` branch at `4e33f1bb`.

| | `graphs` | here | decision |
|---|---|---|---|
| [2.2](#22-p-graph-g-v-moves-only-the-value-now) | `:p GRAPH <g> V`: triple and value in `<g>` | only the value | follow the draft; no shim |
| [2.3](#23-the-union-start-and-the-startgraph-option) | start in the union; `startGraph` validator option | start in the default graph; the shape map says otherwise | follow the draft, **keep `startGraph`, reworked** |
| [2.4](#24-closed-reaches-only-the-current-graph) | `CLOSED` closes the view and the fixed graphs | only the current graph | follow the draft |
| [2.5](#25-tripleconstraintgraph-in-shexj-changed-meaning) | ShExJ `TripleConstraint.graph` follows the *value* | it is the graph of the *triple*, from the *focus* | follow the draft; **a silent change** |
| [2.6](#26-graphnameviolation-kept-as-the-reason-for-no-match) | `GraphNameViolation` for a value that names no graph | "does not match" | **keep** the error, as the reason |
| [2.7](#27-everything-else-on-the-graphs-branch) | TriG at every data mouth, worker marshalling, hovers | unchanged | keep, untouched |

### 2.1 `TERM` and `FRAGMENT`: kept, and what they cost

They are why a graph expression's value depends on the node — the *n* in
the draft's `graph(e, G, n)`. Everything else about a graph expression
(`<g>`, `DEFAULT`, `NAMED`, `ALL`, the combinations, even `CURRENT`) is the
same for every node a shape meets.

``` shex
<#human-gene>  { gene:chromosome GRAPH TERM @<#chromosome> * }   # unchanged from graphs
<#ProfileDoc>  GRAPH TERM     { foaf:primaryTopic @<#Person> }   # new: before a shape
<#Person>      GRAPH FRAGMENT { foaf:knows @<#Person> * }        # says it once, not per reference
<#Doc>         { ex:title LITERAL ; GRAPH TERM ex:body LITERAL } # new: before a property (the focus names it)
```

Cost, given that graph expressions exist at all:

- two words in each grammar ([ShExJison.jison](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-parser/lib/ShExJison.jison#L1246-L1247)) and two cases of the
  evaluator ([graphs.ts](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/graphs.ts#L84-L91)) — about ten lines;
- the node-dependence itself: a constraint's graph can't be worked out once
  per shape, so [`constraintGraphs`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/shex-validator.ts#L1929-L1947) evaluates it per focus node and
  remembers it per constraint, and [the `ShapeGraph` case](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/shex-validator.ts#L1305-L1311) needs the node in
  hand. Without `TERM`/`FRAGMENT` that would be a table built when the
  schema is loaded;
- the "names no graph" case ([2.6](#26-graphnameviolation-kept-as-the-reason-for-no-match)).

On `graphs` the same two words cost [`childGraphView`](https://github.com/shexjs/shex.js/blob/4e33f1bb3ca84198ed1b8f663bc2606e71fb7765/packages/shex-validator/src/shex-validator.ts#L2513-L2528) (16 lines) and one
line of grammar each ([`graphSpec`](https://github.com/shexjs/shex.js/blob/4e33f1bb3ca84198ed1b8f663bc2606e71fb7765/packages/shex-parser/lib/ShExJison.jison#L1120-L1123)). They were cheap there because
that is *all* a graph could be. I'd keep them: the gene, WebID and
nanopublication cases have no other spelling short of variables.

One thing to notice about `FRAGMENT` before a property or a shape: it is
evaluated against the *focus*, so `<#Person> GRAPH FRAGMENT { … }` works for
`<…/card#me>` and for the document `<…/card>` itself (which has no fragment
to strip, and so names its own graph).

### 2.2 `:p GRAPH <g> V` moves only the value now

The draft calls this its most important difference, and it is the one that
breaks schemas silently: the old spelling still parses.

``` shex
<#Holder> { ex:a GRAPH <g1> @<#Thing> }
<#Thing>  { ex:v LITERAL }
```
``` trig
GRAPH <g1> { <h> ex:a <n> . <n> ex:v "1" . }      # graphs: <h> conforms.  here: it does not
<h2> ex:a <n> . GRAPH <g1> { <n> ex:v "1" . }     # graphs: <h2> does not. here: it conforms
```

To get the old reading, move `GRAPH` before the property:
`{ GRAPH <g1> ex:a @<#Thing> }`. The shipped catalog example changed exactly
so ([dataset-catalog.shex](../packages/shex-webapp/examples/dataset-catalog.shex)).

- then: [the grammar](https://github.com/shexjs/shex.js/blob/4e33f1bb3ca84198ed1b8f663bc2606e71fb7765/packages/shex-parser/lib/ShExJison.jison#L1094-L1124) put the graph on the triple constraint
  whichever of the three it was, and the validator told them apart —
  [`matchByPredicate`](https://github.com/shexjs/shex.js/blob/4e33f1bb3ca84198ed1b8f663bc2606e71fb7765/packages/shex-validator/src/shex-validator.ts#L1819-L1823) filtered the *arc* by graph only for an IRI, while
  [`childGraphView`](https://github.com/shexjs/shex.js/blob/4e33f1bb3ca84198ed1b8f663bc2606e71fb7765/packages/shex-validator/src/shex-validator.ts#L2513-L2528) moved the *value* for all three. That asymmetry is
  what the draft removes.
- now: position decides, in the grammar ([`tripleConstraint`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-parser/lib/ShExJison.jison#L1174-L1209)); the
  validator has one code path for the three.
- test: ["should leave the triple in the current graph…"](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/test/Datasets-test.js#L78-L93).

No compatibility shim: both readings are plausible for the old spelling,
and the draft picked. A lint ("`GRAPH <iri>` after a property: did you mean
before?") would be the cheap kindness if `graphs` schemas exist in the wild;
I know of none outside this repository.

### 2.3 The union start and the `startGraph` option

`graphs` started every validation in the union of the dataset's graphs, so
a schema with no `GRAPH` in it saw multi-graph data as one graph — which is
also what `main` does with whatever quads its store holds (an RDF/JS store
handed to the API, a JSON-LD document's named graphs). The draft starts in
the default graph and has the shape map say otherwise (`GRAPH ALL <n>@<#S>`),
and it lists the validator option as replaced.

``` shex
<#S> { ex:p LITERAL ; ex:q LITERAL }
```
``` trig
<x> ex:p "default" .
GRAPH <g> { <x> ex:q "named" . }      # graphs, and main: <x> conforms.  here: ex:q is missing
```

The start follows the draft. The option stays, reworked: `startGraph` takes
a graph expression now (it took an RDF/JS term), applies to the pairs that
name no graph of their own, and defaults to the default graph.
`{startGraph: {type: "GraphAll"}}` is exactly the old behaviour.

Why keep what the draft drops: a shape map is text, and half of this
repository's callers never have one. `validateShapeMap([{node, shape}])`
callers, `validate -n <node> -s <shape>` (now with `--graph ALL`), and — for
now — the web app, whose query-map pane refuses `GRAPH`
([§4](#4-not-implemented-and-guessed-at)), all need somewhere to say "the
union, as before". It is also the one-line migration for a tool that merged
graphs yesterday.

- then: [the option](https://github.com/shexjs/shex.js/blob/4e33f1bb3ca84198ed1b8f663bc2606e71fb7765/packages/shex-validator/src/shex-validator.ts#L97-L101), [the start](https://github.com/shexjs/shex.js/blob/4e33f1bb3ca84198ed1b8f663bc2606e71fb7765/packages/shex-validator/src/shex-validator.ts#L872)
- now: [the option](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/shex-validator.ts#L120), [`resumeNodeShapePair`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/shex-validator.ts#L965-L970) (three lines), `--graph` in
  [validate.ts](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-cli/src/validate.ts#L570-L591)
- tests: ["datasets: where a validation starts"](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/test/Datasets-test.js#L250-L278)

Cost: negligible in code. The cost is conceptual — two ways to say where a
validation starts — and it disappears if hosts always build shape-map pairs
with `graph` instead.

### 2.4 `CLOSED` reaches only the current graph

`graphs` closed a shape over its view *and* every graph a constraint in it
named; here a shape answers for all of the node's triples in the current
graph, and in any other graph only for the properties it mentions there
(the draft's "Shapes", steps 2, 6 and 7).

``` shex
<#Holder> CLOSED { ex:own LITERAL ; GRAPH <g1> ex:a LITERAL }
```
``` trig
<h> ex:own "x" .
GRAPH <g1> { <h> ex:a "y" ; ex:unmentioned "z" . }   # graphs: fails (CLOSED saw <g1>).  here: conforms
```

- then: [`applyGraphView`](https://github.com/shexjs/shex.js/blob/4e33f1bb3ca84198ed1b8f663bc2606e71fb7765/packages/shex-validator/src/shex-validator.ts#L2532-L2540) — one filter, `sameGraphTerm(q.graph, view) || fixed.has(q.graph.value)`
- now: [`arcsOf`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/shex-validator.ts#L1961-L2016) — other graphs contribute only triples a constraint
  of that graph mentions
- test: ["should not close CLOSED over a graph the shape only names"](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/test/Datasets-test.js#L170-L182)

Not worth keeping: with `UNION`, `ALL` and graph names that come from the
data, "the graphs this shape names" is no longer a fixed list one could
close over. To close a shape over another graph, say so there:
`AND GRAPH <g1> CLOSED { ex:a LITERAL }`.

### 2.5 `TripleConstraint.graph` in ShExJ changed meaning

The same JSON, two meanings:

``` json
{ "type": "TripleConstraint", "predicate": "http://ex.example/#chromosome",
  "graph": { "type": "GraphTerm" }, "valueExpr": "http://a.example/#chromosome" }
```

On `graphs` that is `ex:chromosome GRAPH TERM @<#chromosome>`: the value,
in the graph the *value* names. Here it is
`GRAPH TERM ex:chromosome @<#chromosome>`: the triple and the value, in the
graph the *focus* names. What `graphs` wrote is spelled
`valueExpr: {type: "ShapeGraph", graph: {type: "GraphTerm"}, shapeExpr: …}`
now.

ShExC is re-parsed and comes out right ([2.2](#22-p-graph-g-v-moves-only-the-value-now)
aside); stored ShExJ from the `graphs` branch is silently reinterpreted.
Nothing in a schema says which experiment wrote it, so there is nothing to
detect it by. Options, if it matters: rename the draft's member (say
`TripleConstraint.inGraph`) so old ShExJ fails loudly as an unknown-graph
schema, or accept it — the `graphs` ShExJ was never published as a format.
I followed the draft's names and am flagging it.

- then: [visitor](https://github.com/shexjs/shex.js/blob/4e33f1bb3ca84198ed1b8f663bc2606e71fb7765/packages/shex-visitor/src/shex-visitor.ts#L281-L283), [writer](https://github.com/shexjs/shex.js/blob/4e33f1bb3ca84198ed1b8f663bc2606e71fb7765/packages/shex-writer/src/shex-writer.ts#L329-L330)
- now: [`visitGraph`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-visitor/src/shex-visitor.ts#L300-L306), [`_writeGraphExpr`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-writer/src/shex-writer.ts#L241-L254)

### 2.6 `GraphNameViolation`: kept, as the reason for no match

`ex:p GRAPH TERM LITERAL` over `<x> ex:p "lit"`: a literal names no graph.
`graphs` reported `{type: "GraphNameViolation", graphSpec: "TERM", node}`.
The draft says such a constraint "does not match; it is not a failure of
the validation", and stops there. The error object stays: it is what the
non-match is *reported as* when it is why a node failed
([the `ShapeGraph` case](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/shex-validator.ts#L1305-L1311), [graphs.ts](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/graphs.ts#L84-L91)). The semantics are the
draft's — under `NOT`, or with `?`, the node passes — and the report still
says why (["…a literal names no graph"](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/test/Datasets-test.js#L111-L116)).

### 2.7 Everything else on the `graphs` branch

Kept and untouched, because the draft is silent on it and it is what makes
datasets usable at all: TriG at every data mouth (loader, CLI, web app, the
worker's graph marshalling), quads located inside `GRAPH` blocks for the
editors' hovers, and the six manifest examples (three schemas reworded per
[2.2](#22-p-graph-g-v-moves-only-the-value-now) and
[2.3](#23-the-union-start-and-the-startgraph-option)). `doc/datasets.md` §2
("views") is superseded by the draft's "current graph"; its §5 open
questions are mostly answered by the draft (`GRAPH` before a shape, the
default graph by name, conditions on graph names).

## 3. Against the `triple-terms` branch

- **`TRIPLE` stays a node kind.** The draft writes its ShExJ as
  `{"type": "TripleTermConstraint"}` with no components; `triple-terms`
  made it `{"type": "NodeConstraint", "nodeKind": "tripleterm"}`, which
  composes with facets and needs no new case anywhere. Kept, and the one
  place the draft's ShExJ examples and this parser disagree
  ([the test](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/test/Graphs-tterms-hackmd-test.js#L70-L74) normalizes it to compare).
- **Reifier blocks are new here.** `triple-terms` argued there should be
  [no reifier construct](triple-terms.md#1-two-constructs-no-reified): a
  reifier is an ordinary node with `rdf:reifies <<( … )>>`. The draft
  assumes `{| … |}` and uses its rule (every reifier placed in one block,
  exactly one by default) as the model for `IN`. Both now exist; the
  `rdf:reifies` spelling is untouched.
- **A bug the merge exposed**, in `triple-terms` code: the async driver
  cached neighborhoods under `term.value`, which is `""` for every triple
  term, so two triple terms shared one neighborhood. Fixed here only
  ([`keyOf`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/shex-validator.ts#L895-L897), [its test](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/test/Datasets-test.js#L433-L446)); it is independent of this spike and
  could go to `triple-terms` as it stands.

## 4. Not implemented, and guessed at

**Guessed.** The draft "starts from the design for RDF 1.2", which I could
not find (two web searches and this checkout). Reifier blocks and
`NONASSERTED` are implemented from what the draft's own examples and its
`IN` rule say of them, and their ShExJ names (`reifiers`,
`ReifierConstraint`, `asserted`) are mine. If the RDF 1.2 design names them
otherwise, the change is confined to the grammar's actions, the visitor's
member list and [`checkCompanions`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/shex-validator.ts#L2026-L2066).

**Not implemented:**

- `NONASSERTED .` (a constraint on any non-asserted triple),
  `EXTRA NONASSERTED p`, and `closedNonAsserted` — all three are the RDF
  1.2 design's and the draft only mentions them.
- The schema restrictions on negation ("a reference below `EXTRA CONTAINS`
  is negated"). `EXTENDS` is checked: a shape with `GRAPH` before it is
  refused as a base.
- `CONTAINS` cannot take `^`, a reifier block or `IN` by grammar; `ASSERTED`
  parses and means nothing.
- **The web app's query-map pane refuses `GRAPH`** with a message rather
  than drop it ([ShExShapeMapCache.ts](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-webapp/src/app/ShExShapeMapCache.ts#L124-L135)). The validator, `validate -m`/`--graph` and
  manifests read it. The page knows a pair as `node@shape` in its edit map,
  fixed map, worker results and result lookup; teaching all of them a third
  key is the largest piece of work left, and not design work.
- `CONTAINS`, `NONASSERTED` and `GRAPH [ … ]` need the whole dataset, which
  the validator asks for with `db.getQuads()`. The neighborhoods that fetch
  (SPARQL, Wikibase) put everything they return in the default graph, so
  over them every named graph is empty; nothing asks a SPARQL endpoint for
  its named graphs yet, and `getQuads()` there is the whole endpoint.
- Human-readable messages for the new errors (`GraphNameConstraintViolation`,
  `ReifierConstraintViolation`); a missing `CONTAINS` reports
  `MissingProperty` with no property.
- The result's `graph` is on the shape-map entry, not inside `appinfo`, so
  `validate`'s output, which prints `appinfo`, does not say which graph of a
  `GRAPH [ … ]` failed.

**Where I read the draft one way.** "Each name goes to one `IN`" counts
the *named* graphs holding the triple, so a triple only in the default
graph has no name to place and fails a bare `IN` (the draft's "The graph
must have a source" expects this). A graph that is in two operands of a
`UNION` holds a triple once; the same triple under two separately named
graphs (`GRAPH <a> :p . ; GRAPH <b> :p .`) is two triples, one per
constraint.

## 5. How the validator does it

- **The current graph** is a value on the validation context
  ([`ShapeExprValidationContext.graph`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/shex-validator.ts#L394-L396)) — a graph expression with `CURRENT`, `TERM` and
  `FRAGMENT` already replaced — and part of the key recursion and
  memoization use: a typing is (node, graph, shape) ([the memo key](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/shex-validator.ts#L1020-L1021)).
- **No graph is ever built.** A triple is in a graph expression's graph iff
  the *names* of the graphs holding it satisfy the expression
  ([`inGraph`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/graphs.ts#L119-L133)), so one pass over a node's quads answers for every
  graph a shape mentions. A schema with none of the new constructs takes a
  fast path: filter the neighborhood by the current graph's name.
- **`CONTAINS`** is a constraint on a pseudo-property whose values are the
  graph's triples as triple terms, so the triple-term atom, cardinalities,
  `EXTRA` and the regular-expression engines all apply unchanged.
- **`IN` and reifier blocks** share one assignment: every companion (graph
  name or reifier) to one block it fits, counts within each block's
  cardinality ([`assignCompanions`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/graphs.ts#L311-L334)).
- **The dataset index** (all triples, by graph and by mention) is built on
  first use and only for `CONTAINS`, `NONASSERTED` and graph sets
  ([`DatasetIndex`](https://github.com/shexjs/shex.js/blob/7037c12900924a7043766ba8cfbaf98a982d3384/packages/shex-validator/src/graphs.ts#L234-L295)). The draft's open question 6 (performance) is this
  index: `ALL` costs nothing extra, `CONTAINS` costs a pass over the
  dataset.

For what ShEx without these constructs pays: one filter per neighborhood
(the default-graph start), and a suffix on memo keys outside the default
graph. The ungated suite — about 7,800 tests, shexTest's validation corpus
under both engines included — is unchanged.
