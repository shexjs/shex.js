# @shexjs/schema-wikibase

[![npm version](https://img.shields.io/npm/v/@shexjs/schema-wikibase)](https://www.npmjs.com/package/@shexjs/schema-wikibase)
[![CI](https://github.com/shexjs/shex.js/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/shexjs/shex.js/actions/workflows/ci.yml)

What a linter and a repairer need to know about Wikibase to be useful on
Wikidata entity schemas: a rule pack for
[`@shexjs/schema-lint`](../shex-schema-lint#readme) and an idiom pack for
[`@shexjs/schema-repair`](../shex-schema-repair#readme).  Neither of those
knows this package exists; it is plugged into either, or both.

## Install

``` shell
npm install @shexjs/schema-wikibase
```

## Quick start

``` js
const {linter, fixWith} = require("@shexjs/schema-lint");
const {lintRules} = require("@shexjs/schema-wikibase");

const text = `PREFIX p: <http://www.wikidata.org/prop/>
PREFIX ps: <http://www.wikidata.org/prop/statement/>
PREFIX psv: <http://www.wikidata.org/prop/statement/value/>
PREFIX pq: <http://www.wikidata.org/prop/qualifier/>
PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
<coin> {
  p:P31 { ps:P31 [ wd:Q41207 ] } ;
  p:P186 { ps:P186 [ wd:~ ] } + ;
  | p:P186 { ps:P186 [ ] ; psv:P186 [ <http://www.wikidata.org/.well-known/genid>~ ] } ;
  pq:P7379 xsd:decimal ?
}`;

const wikibase = linter(lintRules);
for (const f of wikibase.lint(text).findings)
  console.log(`${f.location.first_line}: ${f.rule}`);
// 10: unparenthesized-alternative
// 10: unsatisfiable
// 10: wikibase/unknown-value
// 11: wikibase/qualifier-outside-statement

const fixed = fixWith(wikibase, text, {meaning: true}).text;
console.log(fixed.slice(fixed.indexOf("<coin>")));
// <coin> {
//   p:P31 { ps:P31 [ wd:Q41207 ] } ;
//   ( p:P186 { ps:P186 [ wd:~ ] ; pq:P7379 xsd:decimal ? } +
//   | p:P186 { ps:P186 BNODE OR [ <http://www.wikidata.org/.well-known/genid/>~ ] ; pq:P7379 xsd:decimal ? } ) ;
// }
```

On a command line it is a `--plugin` for both tools:

``` shell
npx shex-lint --plugin @shexjs/schema-wikibase --fix-meaning --format E466.shex
npx shex-repair --plugin @shexjs/schema-wikibase --lint-first -x E466.shex -o E466-repaired.shex
```

The second line, given no data and no nodes, takes both from Wikidata: the
nodes are a sample of what the schema's own `# QUERY MAP:` query selects
(`--sample 20`), and the data is read through
[`@shexjs/neighborhood-wikibase`](../neighborhood-wikibase#readme)
(`--param cacheDir=<dir>` keeps the pages).

## Lint rules

All are warnings, and all their fixes change what the schema means: they
are for `--fix-meaning`, and for reading afterwards.

| rule | finds | fix |
|---|---|---|
| `wikibase/unknown-value` | `ps:Pn [ ]` beside `psv:Pn [ <…/.well-known/genid>~ ]`: "unknown value" is a blank node in `ps:Pn` itself (an IRI under `/.well-known/genid/` on the query service), and has no value node | `ps:Pn BNODE OR [ <…/.well-known/genid/>~ ]`, and the `psv:` dropped |
| `wikibase/qualifier-outside-statement` | `pq:`, `ps:` or value arcs written beside an item's statements | moves them into the statement before -- into each way it is written, when it is written two ways |
| `wikibase/statement-property-mismatch` | `ps:P797` in a `p:P186` statement; `psv:P7379` for the qualifier `pq:P7379`; a `p:` arc inside a statement | the right name (`ps:P186`, `pqv:P7379`, declaring the prefix if need be); for `p:Pn { … \| p:Pn { … } }`, the braces closed where they were meant to close |
| `wikibase/statement-value-cardinality` | `ps:Pn … *` in a statement, which has one value | `?` or exactly one |
| `wikibase/derived-triple-required` | a required `psn:`, `pqn:` or `wdtn:`: normalized values exist only where there is something to normalize, and not at all in data read from the JSON API | makes it optional |
| `wikibase/entity-schema-prefix` | `PREFIX E485: <…/Special:EntitySchemaText/E485#>` and `@E485:x`, where E485 doesn't declare `x` there -- or isn't imported (see below) | points the prefix where E485 does declare it; adds the `IMPORT` |
| `wikibase/entity-schema-label-collision` | a shape declared here and in an imported entity schema: relative labels in all entity schemas are one namespace | -- |

A prefix for another entity schema's address and `#` is the usual way to
refer to its shapes, and whether it works is up to the other schema.  One
that declares `<#x>` has its shape at `…/E485#x`, and the prefix is right.
One that declares `<x>` has it at `…/Special:EntitySchemaText/x`, because a
relative label resolves against the address the schema is read from --
which also makes every such label, in every entity schema, one namespace
(the next rule).  So the rule goes by what the imported schema declares,
and says nothing until the import has been read: both commands read
imports, and read them again after a fix adds one.

These rules were run over some 200 published entity schemas to see what
they say of schemas other than the one they were written for; two said too
much and were rewritten, and the schemas that showed it are test fixtures.
The fixes that move text -- `qualifier-outside-statement` and the brace
fix of `statement-property-mismatch` -- had one schema in the 200 to act
on, so they remain the least proven: read what they do.

The pack also tells the core's `unparenthesized-alternative` rule that
statements of two different properties either side of a `|` are a choice
(`p:P1343 { … } + ; | p:P973 { … } +` is "described by source, or at URL"),
so that rule can parenthesize them.  (Two ways to write one property's
statement are then one constraint, by the core's
`same-predicate-alternative` -- `p:P571 { … } OR { … }` -- and the
pack's rules look into each.)  And it tells `unsatisfiable` to keep
its `.` off a `ps:` or `pq:` arc's `[ ]`: that is an unknown value, and
`wikibase/unknown-value` writes it as one.

## Repair idioms

- **Values**: IRIs under `/entity/` are `[ wd:~ ]` -- or the items
  themselves when the same few keep turning up (`ps:P31 [ wd:Q41207 ]`);
  value nodes are `[ wdv:~ ]`, media files the `Special:FilePath/` stem.
  A blank node in `ps:`/`pq:` is an unknown value, written
  `BNODE OR [ <…/.well-known/genid/>~ ]` so the schema fits a dump and the
  query service alike.
- **Shapes from nothing**: an item is described by its statements and a
  statement by its value and qualifiers -- `p:Pn { ps:Pn … ; pq:Pm … }` --
  leaving out truthy `wdt:` arcs, labels, ranks, references and the
  `psv:`/`psn:` value nodes.
- **Prefixes**: `wd:`, `p:`, `ps:`, `pq:` and the rest are declared when a
  repair writes with them.

`repairDefaults` is what a host does when it isn't told: `source` names
the data source for the Wikibase's pages, and `referenceNodes(text,
{limit})` runs the query a schema carries in its `# QUERY MAP:` comment
(`queryMap(text)` extracts it) on the query service.

## Another Wikibase

`lintRules`, `repairIdioms` and `repairDefaults` are for Wikidata.
`forWikibase({conceptBase, site, sparql, filePath})` makes the same for
another:

``` js
const {forWikibase} = require("@shexjs/schema-wikibase");
const mine = forWikibase({conceptBase: "https://wb.example/", site: "https://wb.example/", sparql: "https://wb.example/sparql"});
console.log(mine.roleOf("https://wb.example/prop/statement/P1"));
// { role: 'ps', id: 'P1' }
```

## In the web app

`doc/ShExWikibasePlugin.js` is a [plugin](../../doc/plugins.md) with no
screen of its own.  Loaded beside the [lint](../shex-schema-lint#in-the-web-app)
and [repair](../shex-schema-repair#in-the-web-app) plugins, it gives them
this package's rules and idioms (Wikidata's; another Wikibase's needs
`forWikibase`, above, and a plugin of its own):

```
packages/shex-webapp/doc/shex.html?plugin=../../shex-schema-lint/doc/ShExLintPlugin.js&plugin=../../shex-schema-repair/doc/ShExRepairPlugin.js&plugin=../../shex-schema-wikibase/doc/ShExWikibasePlugin.js&manifestURL=../../shex-schema-wikibase/examples/manifest.yaml
```

The lint report then says "rules: core, wikibase".  Unloading it takes
the rules back out.  The example is a coin written the way entity schemas
are, and one made-up coin: it fails as written, and conforms once **fix
all** has made the normalized value optional and moved the qualifier into
its statement, in the linted schema, and **use as schema** has made
that the schema.

---

`@shexjs/schema-wikibase` is one of the [shex.js](https://github.com/shexjs/shex.js#readme) packages; installing [`shex`](https://www.npmjs.com/package/shex) pulls in the whole suite, and [its README](https://github.com/shexjs/shex.js/tree/main/packages/shex#the-shexjs-packages) maps them.
