`coins.ttl` is six Wikidata items of the Yale University Art Gallery's
ancient coins (Q100463566, Q100464043, Q100472435, Q100472568, Q100490930,
Q100562428) as `Special:EntityData/<id>.ttl` served them in December 2026,
cut down to their statements and what hangs from each statement (no
labels, truthy arcs, ranks or references), with the same for the
denominations and mints they point to, as far as entity schemas E466 and
E485 look.  Wikidata's data is CC0.

Three of the six are there for what is wrong with them: Q100463566 has
two earliest-date and two latest-date qualifiers on its inception;
Q100490930 was struck at a mint with no Nomisma ID; Q100562428's
denomination is not an instance of *coin denomination*.

The schemas themselves are in `../../shex-schema-lint/test/fixtures/`.
