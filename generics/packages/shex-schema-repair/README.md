# @shexjs/schema-repair

[![npm version](https://img.shields.io/npm/v/@shexjs/schema-repair)](https://www.npmjs.com/package/@shexjs/schema-repair)
[![CI](https://github.com/shexjs/shex.js/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/shexjs/shex.js/actions/workflows/ci.yml)

Loosens a ShEx schema until reference data conforms to it -- or writes one
from the data -- and says what in the data each change rests on.  Asked
to, it also narrows the schema to what all the data bears out, and repairs
the schemas it imports.  The reverse of synthesizing data from a schema.
A library and a command, `shex-repair`.

## Install

``` shell
npm install @shexjs/schema-repair
```

## Quick start

``` js
const {repair} = require("@shexjs/schema-repair");
const N3 = require("n3");
const {ctor: RdfJsDb} = require("@shexjs/neighborhood-rdfjs");

const schema = `PREFIX : <http://a.example/>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
<Person> {
  :name xsd:string ;      # as on the passport
  :age xsd:integer ;
  :status [ :active ]
}
`;
const data = new N3.Store(new N3.Parser().parse(`PREFIX : <http://a.example/>
:ann :name "Ann" ; :age 30 ; :status :active .
:bob :name "Bob" , "Robert" ; :status :retired .
:cy  :name "Cy" ; :age "unknown" ; :status :active .`));
const nodes = ["ann", "bob", "cy"].map(n => ({node: "http://a.example/" + n, shape: "http://a.example/Person"}));

const result = repair(schema, RdfJsDb(data), nodes, {url: "http://a.example/schema"});
console.log(result.text);
// <Person> {
//   :name xsd:string + ;      # as on the passport
//   :age xsd:integer OR xsd:string ? ;
//   :status [ :active :retired ]
// }
for (const p of result.applied)
  console.log(`${p.fixes[0].title}: ${p.message}`);
// let :age also be xsd:string: 1 of 3 nodes has a :age that `xsd:integer` doesn't admit: "unknown"
// add :retired to the values of :status: 1 of 3 nodes has a :status that `[ :active ]` doesn't admit: :retired
// allow more than one :name: 1 of 3 nodes has more than 1 :name (as many as 2)
// make :age optional: 1 of 3 nodes has no :age
console.log(result.after.map(s => s.conformant));
// [ true, true, true ]
```

On a command line:

``` shell
npx shex-repair -x schema.shex -d data.ttl -n http://a.example/bob -s Person    # the repaired schema, to standard output
npx shex-repair -x schema.shex -d data.ttl --nodes nodes.txt --tolerance 0.05 -o =   # write it back
npx shex-repair -d data.ttl --nodes nodes.txt -s Person --format     # no schema: write one
npx shex-repair -x schema.shex -d data.ttl --nodes nodes.txt --tighten --edit-imports fixed/   # and narrow it; changed imports go in fixed/
npx shex-repair -x schema.shex -d data.ttl --nodes nodes.txt --inline-imports --comment-out    # repair copies of imported shapes; flag, don't widen
```

`shex-repair --help` lists the rest.  It exits 0 when every reference node
conforms to the result and 1 when some still don't.

## Where each change is, and taking one back

A proposal's `range` and its edits are in the text of the round that made
it, which later rounds changed again.  `result.trail` (the linter's
[`Trail`](../shex-schema-lint#findings-and-fixes)) says where each change
is in `result.text`, and what it replaced:

``` js
const trail = result.trail;
const optional = result.applied.find(p => p.fixes[0].title === "make :age optional");
trail.where(optional);     // [{start, end, was: "", own: true}]: it wrote the ` ?` at [start, end)
trail.revert(optional);    // put back what was there; answers the changes that went
trail.text;                // the repaired schema without it
conformance(trail.text, db, nodes, opts).map(s => s.conformant);   // how the nodes do now
```

A change made inside what an earlier one wrote -- a repair in a shape that
`inlineImports` copied in -- is taken back by itself, and goes when the
copy does (`trail.goesWith(p)` says what would go).  A change that a later
one wrote over can't be taken back while the later one stands
(`trail.state(p)` is `"buried"`, `trail.over(p)` says by what).  Changes to
imported documents (`editImports`) are not in the trail.  Hand `repair` a
trail of your own (`{trail}`) when something was done to the text first,
as `shex-repair --lint-first` does, and the linter's fixes are in it too.
`shex-repair --json` writes each change with its `where`.

## What it does

`repair(text, db, nodes, options)` takes the schema's text (which may be
empty), a data source -- a `NeighborhoodDb`, what the validator takes, so
Turtle in memory, a SPARQL endpoint or a Wikibase all serve -- and the
nodes that ought to conform, each with its shape (`START` when left out).

It walks each node through its shape: arcs to the triple constraints that
could take them, values down into the shapes they are sent to.  Where a
node doesn't fit, it notes the fact about the *schema*: this constraint
wanted one and the node has none; this value set doesn't hold what the
node has.  The same complaint from many nodes is one proposal:

| what nodes have | proposal |
|---|---|
| fewer or more of an arc than its cardinality allows | the cardinality that fits: `?`, `*`, `+` |
| a value the constraint doesn't admit | the value added to a value set somebody wrote out; otherwise `OR` what the values have in common -- a datatype, a namespace, a node kind. Where the value may be one shape or another (`:p { … } OR { … }`), the repair is in the alternative the value has arcs for and is nearest to fitting |
| none of a group of alternatives | the group made optional |
| arcs for more than one alternative of a group | the group allowed to match more than once |
| arcs on both sides of a `\|` that, for want of parentheses, divides the whole shape | parentheses: the linter's, where it can say which two things the bar chose between; where it can't, around what stands right beside the bar (`parenthesize :phone \| :email`), the narrowest reading the nodes allow. What the nodes lack inside the bar's reach is looked at again once the parentheses are in. A bar no node has arcs on both sides of is left as written |
| an arc a `CLOSED` shape doesn't mention (or, with `grow`, any shape) | a constraint for it, written from its values |
| a shape that isn't declared | the shape, written from the nodes sent to it |

Every proposal is a text edit, so comments and layout survive, and carries
its `evidence` -- `{failing, of, examples}` -- because "none of 2,824 items
has this" and "4 of 200 lack this" are different findings: the first is
the schema's fault and the second probably the data's.  `tolerance` draws
that line: at `0.05`, a loosening that no more than one node in twenty
calls for is not made, and comes back in `held` instead.

Proposals are applied a round at a time and the nodes validated again,
since a node that fails for three reasons shows the second only once the
first is out of the way.  The result:

``` ts
{ text,          // the schema, repaired as far as it could be
  applied,       // proposals made, in order; each is a finding with evidence, a fix and the `round` it was made in
  held,          // loosenings too few nodes call for (see tolerance)
  rejected,      // [{proposal, reason}]: turned down by the linter or the validator
  preliminary,   // what was done first: syntax mended, shapes started from nothing
  unexplained,   // failures it could not turn into a proposal -- in an imported schema, behind a NOT, …
  before, after, // [{node, shape, conformant, why?}] for each reference node
  lint,          // what the linter says of the result
  rounds,
  imports }      // [{url, text}]: imported documents that were changed (see editImports)
```

A reference node the data says nothing of -- a misspelt IRI, the wrong
data -- is not evidence of anything: taken as a node, it would "conform"
once the whole shape was optional.  It is left out of the repair and comes
back in `before` and `after` as not conformant, with `why: "no triples in
the data"`.  When none of the reference nodes has data, `repair` throws a
`RepairError` (and `shex-repair` exits 2).

## It calls the linter

Findings and edits are [`@shexjs/schema-lint`](../shex-schema-lint#readme)'s,
and the repairer uses the linter three ways.  A schema that doesn't parse
is mended by the linter's syntax fix first.  Each round's result is linted,
and a proposal that would leave the schema with more errors or
unsatisfiable expressions than it had is dropped, as is one after which
fewer nodes conform.  And the result's findings come back in `lint`.
`options.linter` is the linter to use -- one with more rule packs, say.

A repair changes only what a reference node runs into.  What is wrong
whatever the nodes say -- a `|` nobody parenthesized, which makes the
whole shape a choice; `[ ]`, which admits nothing; a datatype written as
a value -- stays, listed among the result's findings, unless the linter
mends it first: `--lint-first` applies
every fix the linter and its rule packs offer, those that change the
schema's meaning included, and then repairs (in the web app, that is
*fix all* on the linter's screen before *repair* on this one).  It is often what lets a
repair get somewhere sensible: the linter and its rule packs may know
what a `|` that divides its shape was meant to choose between, where the
repairer, left to the nodes, can only take what stands beside it.

The walk is a model of validation, not validation: where an arc fits
neither of two constraints it guesses which was meant.  Nothing rests on
the guess, because the validator is asked again after every round; what
the model can't account for is reported in `unexplained`, never patched
over.

## Imports

A shape the schema imports is somebody else's text, and by default a
failure in one is reported (`unexplained`: "1 of 6 nodes has too few p:P31
for an imported shape") and left.  With `editImports` -- `--edit-imports
<dir>` -- it is repaired where it is written:

``` js
const {loadImports, parseShExC} = require("@shexjs/schema-lint");
const {imported} = await loadImports(parseShExC(text, url), fetchText, url);   // each with its text
const result = repair(text, db, nodes, {url, imported, editImports: true});
result.imports;      // [{url: ".../E485", text: "…the imported schema, repaired…"}]
result.applied[5];   // {…, document: ".../E485", location: {first_line: 19, …}}: where, in which document
```

A proposal for an imported document says so in `document`, and its
location and edits are in that document's text.  The same checks apply:
the import is linted too, and an edit the linter finds worse there is
turned down.  The command writes the changed imports into the directory
under their own names (`E485.shex`), or with `--edit-imports =` over the
ones that are files; the schema still says `IMPORT <…>` as it did, so a
changed import that lives somewhere else has to be put back there to take
effect.

When the import isn't yours to change -- an entity schema somebody else
maintains -- `inlineImports` (`--inline-imports`) repairs a copy of it
instead: the reference to the shape a node fails in is replaced by the
shape itself, written where the reference was, and the copy is repaired
like anything else in the schema.

```
p:P12949 { ps:P12949 @<coin_denomination> } * ;
```

becomes

```
p:P12949 { ps:P12949 /* FIXME repair: inlined @<coin_denomination> */ EXTRA p:P31 {
    # instance of
    p:P31 { ps:P31 [ wd:Q918448 ] } ?
} } * ;
```

The copy is the import's own text -- its comments, its layout moved in to
where it is going -- with each IRI written as the schema writes it: a
prefix of the import's that the schema lacks is declared, and one the
schema uses for something else is written out.  (An import that came
without its text is written from its parse.)  A shape reached only
through other imported shapes is inlined a step at a time, each step
where the schema then refers to it.  The import is left as it was.
Nodes sent straight to an imported shape, with nothing in the schema
referring to it, are still reported: there is nowhere to write it.

With both options the copy is what is written, wherever the schema
refers to the shape -- the result then stands by itself, which a changed
import that has yet to be put back where it lives does not -- and
`editImports` is left the shapes there is nowhere to write a copy of.

## Commenting out

A repair widens: `xsd:integer` becomes `xsd:integer OR xsd:string`
because one node had a string.  Whether that is what the schema should
say is a question for its author, and `commentOut` (`--comment-out`)
leaves it as one.  What a node doesn't fit goes into a comment, with `.`
-- anything -- in its place, and a cardinality that had to change says
what it was:

```
:age . /* FIXME repair: was xsd:integer */ ;
:nick xsd:string ? /* FIXME repair: was exactly one */ ;
```

Every such comment starts with `FIXME repair:` (the module's `FLAG`), so
what was loosened is a search away, and what was there is beside it to be
put back or rewritten.  A failure in an imported shape that isn't being
edited or inlined is commented out where the schema refers to it (`ps:P12949
. /* FIXME repair: was @<coin_denomination> */`), when the reference is
all there is to that constraint's value.  Groups are repaired as they are
otherwise, and so is a constraint added by `grow`.

## Tightening

By default it only loosens: data shows what a schema must allow, not what
it should forbid.  With `tighten` -- `--tighten` -- once the nodes conform
it also writes in what every one of them bears out:

| what all the nodes show | proposal |
|---|---|
| each has the arc of an optional constraint | the constraint required: `?` dropped, `*` made `+` |
| none has more than one of a repeatable constraint that enough of them have | the constraint single: `*` made `?`, `+` dropped |
| a datatype, a namespace or a node kind common to every value of a constraint that says `.` or only `IRI`/`LITERAL` | that, in its place |

``` text
<S> { :name . * ; :age . ? ; :nick . ? }      three nodes, each with one :name and an integer :age, one with a :nick
<S> { :name xsd:string ; :age xsd:integer ; :nick . ? }
```

Three safeguards keep this a description of the data's shape and not of
the sample.  A narrowing needs `tightenMin` nodes behind it (3; one
`:nick` says nothing about `:nick`).  Only a constraint that stands by
itself in its shape is narrowed -- not one in a group of alternatives or
beside another for the same predicate, where what a node has says how its
arcs were dealt out.  And each is checked like any other proposal: it is
dropped if a node that conformed would stop.  It is still a judgement
about data you chose: a sample from one collection will tighten to that
collection (every IIIF manifest of 196 Yale coins is a Yale URL).  Read
what it did; each change says how many nodes it rests on.

## Idiom packs

What a handful of values have in common is partly local knowledge: on a
Wikibase an IRI under `/entity/` is "an item", and the list of the four
that turned up is nobody's intent.  The core knows only RDF -- node kinds,
datatypes, namespaces, and "the same few values keep turning up" -- and
asks idiom packs first:

``` ts
{ name: string,
  prefixes?: {[prefix]: iri},                       // declared in the schema when used
  valueConstraint?(terms, kind, ctx): ShapeExpr | null,   // kind: "iri" | "bnode" | "literal"
  nest?(predicate, objects, ctx): boolean | null,   // describe these values by a nested shape?
  skipPredicate?(predicate, ctx): boolean | null,   // when writing constraints for unmentioned properties
  comparePredicates?(a, b): number | null }         // which of two properties a written shape lists first
```

A shape written for values the schema doesn't describe lists its
properties in their IRIs' order unless a pack says otherwise, never in the
order the data source gave the arcs in: the same data makes the same schema
wherever it was read from.

`repair(…, {idioms: [pack]})` and `shex-repair --plugin <module>` (which
takes the module's `repairIdioms`, and its `lintRules` for the linter).
[`@shexjs/schema-wikibase`](../shex-schema-wikibase#readme) is one.

## In the web app

`doc/ShExRepairPlugin.js` is a [plugin](../../doc/plugins.md):

```
packages/shex-webapp/doc/shex.html?plugin=../../shex-schema-repair/doc/ShExRepairPlugin.js&manifestURL=../../shex-schema-repair/examples/manifest.yaml
```

It adds a **Repair** screen: the schema, the data, and how far to go
(grow, tighten, edit imports, inline imports, comment out, tolerance --
the options above).  The
reference nodes are the shape map of the validator's screen.  **repair**
lists what it did in a *repair* results tab: each change with its line,
the text it changed, how many nodes called for it
(their names in the tooltip) and why; then what it left alone, what the
linter or the validator turned down, and what it couldn't explain.  A
schema changed in an import is shown in the report, never written back.

The schema pane is not touched.  What is written is the **repaired**
schema: a copy, in a tab beside the schema's own, until **use as schema**
makes it the schema.  The × on its tab throws it away, and so does
editing the schema it is a copy of.

What is repaired is whichever schema is up when **repair** is pressed:

| the tab that is up | |
| --- | --- |
| schema | the schema is repaired, and the repaired schema is what that made (in place of one there was) |
| repaired | the repaired schema is repaired again: with other choices, say, or after a change was taken back.  Its earlier changes stay in the list |
| linted | the [lint plugin](../shex-schema-lint#in-the-web-app)'s copy, when that is loaded too, is repaired: the report says how the nodes fared "once linted" |

So there is no "lint first" here: fix what the linter finds on its
screen, and with the linted schema up, **repair** (`--lint-first`, done
by hand, and one fix at a time if that is what is wanted).  The repaired
schema is then a copy of the linted one with the repair's changes;
taking a fix back in the linted schema afterwards doesn't reach it.

The list and the repaired schema are read against each other.  What each
change wrote is underlined in the repaired schema.  With the mouse on a
change in the list, the repaired schema comes up, what the change
wrote is lit and brought into view, and
everything but the lines it is on is dimmed.  Each change has a **&#x21B6;**
button that takes it back: with the mouse on the button, a box shows what
would be put back and the text is shown struck out; pressed, the repaired
schema is the schema without that change, and the line above the list
says how many reference nodes conform now.  A change that a later one was
written over says which has to go first.  Taking a change back is not
undone: **repair** again for that.

It reads the data the page holds.  A source that is fetched as it is asked
(a SPARQL endpoint, a Wikibase) isn't read: a repair asks for the same
neighborhoods many times over, synchronously.  Put the data in the pane.

Idiom packs and rule packs are whatever is in `ShExWebApp.SchemaPacks`
when the button is pressed, as for the [lint plugin](../shex-schema-lint#in-the-web-app),
whose bundle this one's loads first.

---

`@shexjs/schema-repair` is one of the [shex.js](https://github.com/shexjs/shex.js#readme) packages; installing [`shex`](https://www.npmjs.com/package/shex) pulls in the whole suite, and [its README](https://github.com/shexjs/shex.js/tree/main/packages/shex#the-shexjs-packages) maps them.
