/** Helpers the manifest-driven and ShExMap unit tests share: parsing a schema or Turtle at
 * the tests' fixed bases, reading a shape map's node and shape, walking a validation result
 * for its tested triples, and comparing binding trees without the parser's blank-node labels.
 * Shared the way graphEquals.js is, so the layout of a binding tree or the shape-map syntax
 * is read in one place.
 */
"use strict";

const RdfJs = require("n3");
const ShExParser = require("@shexjs/parser");

const SCHEMA_BASE = "http://a.example/schema/";
const TURTLE_BASE = "http://a.example/turtle/";

/** parsed ShExJ with an index, at the schema base */
function parseSchema (text, base = SCHEMA_BASE) {
  return ShExParser.construct(base, {}, {index: true}).parse(text);
}

/** an RDF/JS store of the Turtle, at the data base */
function parseTurtle (text, base = TURTLE_BASE) {
  const store = new RdfJs.Store();
  store.addQuads(new RdfJs.Parser({baseIRI: base, format: "text/turtle"}).parse(text));
  return store;
}

/** the node of a "node@shape" shape-map entry, as an N3id string */
function nodeOf (map) {
  const lex = map.match(/^(<[^>]*>|[^@]*)@/)[1];
  return lex.startsWith("_:") ? lex : lex.substr(1, lex.length - 2);
}

/** the shape of a "node@shape" entry resolved against the schema base; undefined for START */
function shapeOf (map, base = SCHEMA_BASE) {
  const lex = map.match(/@(.*)$/)[1];
  return lex === "START" ? undefined : new URL(lex.replace(/^<(.*)>$/, "$1"), base).href;
}

/** the TestedTriples for `predicate` anywhere in a validation result */
function testedTriples (val, predicate) {
  const out = [];
  (function walk (v) {
    if (!v || typeof v !== "object")
      return;
    if (Array.isArray(v))
      return v.forEach(walk);
    if (v.type === "TestedTriple" && (predicate === undefined || v.predicate === predicate))
      out.push(v);
    for (const k of Object.keys(v))
      if (k !== "valueExpr" && k !== "shapeExpr" && k !== "semActs")
        walk(v[k]);
  })(val);
  return out;
}

/** a binding tree with every blank-node label replaced by "_:" (the parser numbers them per process) */
function withoutBnodeLabels (tree) {
  if (Array.isArray(tree))
    return tree.map(withoutBnodeLabels);
  if (tree && typeof tree === "object" && !("value" in tree)) {
    const out = {};
    for (const k of Object.keys(tree))
      out[k] = typeof tree[k] === "string" && tree[k].startsWith("_:") ? "_:" : tree[k];
    return out;
  }
  return tree;
}

module.exports = {SCHEMA_BASE, TURTLE_BASE, parseSchema, parseTurtle, nodeOf, shapeOf, testedTriples, withoutBnodeLabels};
