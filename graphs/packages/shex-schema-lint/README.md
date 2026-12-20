# @shexjs/schema-lint

[![npm version](https://img.shields.io/npm/v/@shexjs/schema-lint)](https://www.npmjs.com/package/@shexjs/schema-lint)
[![CI](https://github.com/shexjs/shex.js/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/shexjs/shex.js/actions/workflows/ci.yml)

A formatter and a linter for ShExC: lays a schema out, and says what in it
is wrong or probably not what was meant, with the text edit that would fix
it.  A library and a command, `shex-lint`.

## Install

``` shell
npm install @shexjs/schema-lint
```

## Quick start

``` js
const {lint, fix, format} = require("@shexjs/schema-lint");
const text = `PREFIX : <http://a.example/>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
<Person> {
  :name [ xsd:string ]
  :knows @<Persn> * ;
  :age xsd:integer AND xsd:string ?
}`;

for (const f of lint(text).findings)
  console.log(`${f.location.first_line}: ${f.severity} ${f.rule}: ${f.message}`);
// 5: error syntax: unexpected `:knows` (is there a missing `;` before it?)

const fixed = fix(text, {meaning: true});     // every fix; without `meaning`, only those that change no data's conformance
console.log(fixed.applied.map(f => f.fixes[0].title));
// [ 'add the missing `;`', 'write xsd:string', 'refer to <Person>' ]
console.log(fixed.remaining.map(f => `${f.rule}: ${f.message}`));
// [ 'unsatisfiable: this constraint can never be matched: a literal has one datatype, not both xsd:integer and xsd:string' ]

console.log(format("<S>{<p> [1 2]*;<q> @<T>?}"));
// <S> { <p> [ 1 2 ] * ; <q> @<T> ? }
```

On a command line:

``` shell
npx shex-lint schema.shex                 # report
npx shex-lint --fix --format schema.shex  # apply the safe fixes, lay it out, write it back
npx shex-lint --fix-meaning -o - schema.shex   # every fix, to standard output: read the result
```

`shex-lint --help` lists the rest: `--rule <id>=<off|error|warning|info>`,
`--plugin <module>`, `--json`, `--print-width`, `--indent`, `--no-imports`.
It exits 1 when a finding is an error.

## Findings and fixes

`lint(text, options)` answers `{findings, parsed}`.  A finding is

``` ts
{ rule: string, severity: "error" | "warning" | "info", message: string,
  shape?: string,                       // the declaration it is in
  location?: {first_line, first_column, last_line, last_column, filename?},
  range?: [start, end],                 // offsets into the text
  evidence?: {failing, of, examples?},  // from tools that look at data
  fixes?: [{title, edits: [{start, end, newText}], changesMeaning}] }
```

A fix says whether it `changesMeaning` -- whether data that conformed might
stop, or the other way round.  Adding a missing `;` or dropping an unused
`PREFIX` does not; rewriting `[ xsd:string ]` to `xsd:string` does, however
sure it is that the author meant it.  `fix(text)` and `shex-lint --fix`
apply only the first kind; `{meaning: true}` and `--fix-meaning` apply
both, and are for reading afterwards, not for trusting.  Fixing goes round
until a pass changes nothing, since one fix uncovers the next: a schema
that didn't parse has more to say once it does.

`applyEdits(text, edits)` and `applyFixes(text, findings, want)` are there
for a host that applies them itself.  This format is shared: 
[`@shexjs/schema-repair`](../shex-schema-repair#readme) proposes its
changes as findings too.

A fix's edits are in the text it was proposed of, and the next pass edits
what that one left.  A `Trail` keeps track: hand one to `fixWith` (or call
its `step` yourself, a pass at a time) and it says where each fix is in
the text as it now reads and what it replaced, and takes one back.

``` js
const {Trail, linter, fixWith} = require("@shexjs/schema-lint");
const trail = new Trail(text);
const fixed = fixWith(linter(), text, {meaning: true, trail});
trail.where(fixed.applied[0]);    // [{start, end, was, own}] in fixed.text
trail.revert(fixed.applied[0]);   // trail.text is then fixed.text without that fix
```

## Rules

| rule | finds | fix |
|---|---|---|
| `syntax` | text that isn't ShExC | the `;`, `}` or `)` that lets the parser go on, when one does |
| `unsatisfiable` | an expression no data can satisfy, by [`@shexjs/schema-analysis`](../shex-schema-analysis#readme): `[ ]`, `xsd:integer AND xsd:string`, a required arc that would have to be two things. An error when nothing can conform to a shape, a warning when only an alternative or an optional part is dead | for `[ ]` by itself, `.`: any value, which is the least it can have meant (rule option `anyValue(predicate)` lets a pack keep a predicate's for a rule of its own) |
| `undefined-reference` | `@<Persn>` with no such declaration | the declared shape whose name is nearly that |
| `datatype-is-a-shape` | `:p :Address` where `:Address` is a shape: read as a datatype | `@:Address` |
| `datatype-in-value-set` | `[ xsd:dateTime ]`, which admits the IRI and no date | `xsd:dateTime` |
| `unparenthesized-alternative` | `{ a ; b \| c ; d }`, `{ ( a ) \| ( b ) ; c }`: a `;` list with no parentheses of its own beside a bar, which divides the whole shape. Not `{ ( a ; b ) \| ( c ; d ) }`, where each alternative says where it ends | parentheses around the two constraints beside the bar when they have one predicate, or around the groups beside it when each has its own: `{ ( ( a ) \| ( b ) ) ; c }` |
| `same-predicate-alternative` | `( :p A \| :p B )`: alternatives that are all constraints for one predicate, with one cardinality and no annotations or actions of their own (info) | one constraint whose value is either: `:p A OR B`, with the group's cardinality when each alternative is once, or theirs. It says the same -- and is a safe fix -- unless the alternatives may repeat: `( :p A * \| :p B * )` is all A or all B, and `:p A OR B *` also admits some of each, so there the fix is one that changes what conforms |
| `unused-prefix` | a `PREFIX` nothing uses (info) | removes it |
| `format` | layout that isn't the formatter's (off unless asked: `--rule format=warning`) | the formatter's |

Rules that need every declaration (`undefined-reference`) keep quiet until
the schema's `IMPORT`s are supplied: `loadImports(schema, fetchText, url)`
fetches and parses them for `lint(text, {imported})`, and the command does
this itself.

## The formatter

`format(text, {printWidth: 80, indent: 2})` moves whitespace and nothing
else: every token and comment comes out in the order it went in, so it can
be run on a schema that doesn't parse, as long as its brackets pair.  It
fits lines the way Prettier does:

- a `{ }`, `( )` or `[ ]` group stays on one line when it fits the print
  width, and otherwise gets one item to a line -- the outermost group that
  doesn't fit breaks first, so a long shape opens out while the short
  statement shapes inside it stay whole;
- a group the author spread over several lines stays spread;
- alternatives hang under their parenthesis, a `|` leading each line;
- a comment keeps its line, a blank line between items is kept (as one),
  and annotations and semantic actions keep the line they were given.

```
<Coin> EXTRA p:P31 {
  # instance of
  p:P31 { ps:P31 [ wd:Q41207 ] } ;

  ( p:P571 { ps:P571 xsd:dateTime } ?
  | p:P571 {
      ps:P571 BNODE ;
      pq:P1319 xsd:dateTime ? ;
      pq:P1326 xsd:dateTime ?
    } +
  ) ;
}
```

It is tested against every schema of the
[shexTest](https://github.com/shexSpec/shexTest) suite: the same tokens,
the same parse, and nothing changed by a second pass.

## Rule packs

Rules come in packs, and the core above is one.  A module adds to it by
exporting a pack as `lintRules`:

``` js
const {linter} = require("@shexjs/schema-lint");

const house = {
  name: "house",
  rules: [{
    id: "house/no-closed",
    description: "we don't write CLOSED",
    severity: "warning",
    check: ctx => ctx.tokens.filter(t => t.kind === "word" && t.text === "CLOSED").map(t => ({
      message: "CLOSED shapes break when the data grows",
      range: [t.start, t.end],
      fixes: [{title: "open it", edits: [{start: t.start, end: t.end + 1, newText: ""}], changesMeaning: true}],
    })),
  }],
};

console.log(linter(house).lint("<S> CLOSED { <p> . }").findings.map(f => f.rule));
// [ 'house/no-closed' ]
```

A rule's `check(ctx)` gets the text, its tokens (comments included), the
parsed schema, a `SchemaSource` that maps schema objects to text ranges and
makes the common edits (`constraintParts`, `setCardinality`,
`removeConstraint`), the imported schemas, and `show(iri)` to write an IRI
the way the schema would.  A pack may also give options to rules that are
not its own (`ruleOptions`), and replace a rule by reusing its id.
`shex-lint --plugin <module>` loads a pack;
[`@shexjs/schema-wikibase`](../shex-schema-wikibase#readme) is one, for
Wikidata entity schemas.

## In the web app

`doc/ShExLintPlugin.js` is a [plugin](../../doc/plugins.md):

```
packages/shex-webapp/doc/shex.html?plugin=../../shex-schema-lint/doc/ShExLintPlugin.js&manifestURL=../../shex-schema-lint/examples/manifest.yaml
```

It adds a **Lint** screen: the schema and five buttons.  What it finds is
listed in a *lint* results tab, each finding with its line, its rule, the
text it is about (press it to see where) and a button for each fix.  A
fix that changes which data conforms has a dashed border and says so.

| button | |
| --- | --- |
| lint | what `shex-lint` would say of the schema as it stands, imports followed |
| fix | every fix that changes no data's conformance, round and round until none is left (`shex-lint --fix`) |
| fix all | those that do change it as well (`--fix-meaning`): read the result |
| format | the formatter |
| use as schema | the schema that is up -- the linted one, or the repaired -- becomes the schema |

A fix is not written over the schema.  It is written to the **linted**
schema: a copy, in a tab beside the schema's own.  Under the findings the
report lists every change made there.  With the mouse on one, the linted
schema comes up, what the change wrote is lit and the rest dimmed; its
**&#x21B6;** button takes it back, and shows on the way what it would put
back.  **use as schema** makes the copy that is up the schema; the × on
its tab throws it away, and so does editing the schema it is a copy of.

What is linted, and what a fix starts from, is whichever schema is up
when the button is pressed (the report says which: "3 findings in the
linted schema"):

| the tab that is up | |
| --- | --- |
| schema | the schema is linted; a fix makes the linted schema the schema with that fix (in place of one there was) |
| linted | the linted schema is linted, and a fix goes on with it |
| repaired | the [repair plugin](../shex-schema-repair#in-the-web-app)'s copy, when that is loaded too, is linted; a fix makes the linted schema the repaired one with that fix |

Rule packs are whatever is in `ShExWebApp.SchemaPacks` when a button is
pressed: `{name, lintRules}` entries left there by plugins loaded beside
this one.  [`@shexjs/schema-wikibase`](../shex-schema-wikibase#in-the-web-app)'s
is one.  The report says which rules it ran ("rules: core, wikibase").

The bundle (`doc/webpacks/shexlint-webapp.min.js`, built with
`npm run webpack`) carries the linter and the analysis its `unsatisfiable`
rule asks; the parser and the validator are the page's own.

---

`@shexjs/schema-lint` is one of the [shex.js](https://github.com/shexjs/shex.js#readme) packages; installing [`shex`](https://www.npmjs.com/package/shex) pulls in the whole suite, and [its README](https://github.com/shexjs/shex.js/tree/main/packages/shex#the-shexjs-packages) maps them.
