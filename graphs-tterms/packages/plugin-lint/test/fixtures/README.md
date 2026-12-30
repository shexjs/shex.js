`E466.shex` and `E485.shex` are Wikidata entity schemas E466 (ancient coin)
and E485 (coin denomination) as published in December 2026 at
`https://www.wikidata.org/wiki/Special:EntitySchemaText/E466` and `…/E485`
(CC0).  They are kept as found, mistakes and all: E466 is here for its
mistakes.

`E21.shex`, `E98.shex`, `E107.shex` and `E108.shex` are four more, as
published in December 2026 (CC0), kept for what a rule must and must not
say of them.  They come from a run of the rules over some 200 published
entity schemas, which is where two rules were found saying too much:

- E21 (rower) writes `( a ; b ) | ( c ; d )`, each alternative in its own
  parentheses.  Nothing is wrong with that.
- E98 (organization) writes `( a ) | ( b ) ; …the rest of the shape`, so
  that the rest belongs to the second alternative only, and
  `x ; ( a ) | ( b )`: the two places `unparenthesized-alternative` is for.
- E107 (chromosome) imports E108 (sequence assembly) and refers to its
  shape as `E108:sequence_assembly` with `PREFIX E108: <…/E108#>`, which is
  right, because E108 declares `<#sequence_assembly>`.  E485 declares
  `<coin_denomination>`, for which the same prefix is wrong.
