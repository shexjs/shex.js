#!/usr/bin/env node
/* Extract the machine-checkable examples from the "ShEx for RDF datasets
 * (named graphs)" draft (https://hackmd.io/ldmzmnw2TYCgGH6i9-hR2w) into the
 * fixture Graphs-tterms-hackmd-test.js runs (doc/graphs-tterms.md).
 *
 *   curl -sL https://hackmd.io/ldmzmnw2TYCgGH6i9-hR2w/download > draft.md
 *   node tools/extract-hackmd-examples.js draft.md \
 *     > packages/shex-validator/test/graphs-tterms/hackmd-examples.json
 *
 * The draft's own convention: a ```shex block, one or more ```trig blocks,
 * and after each a table headed "Focus node" whose rows are the expected
 * results.  A table with a "Graph" column starts each row in that graph.
 * "ShExC: `…`" followed by a ```json block is a ShExC/ShExJ pair.
 */
"use strict";
const Fs = require("fs");

const lines = Fs.readFileSync(process.argv[2], "utf8").split("\n");
const examples = [], shexj = [];
let section = "", schema = null, data = null, shapeMapText = null, shexc = null;

const cells = line => line.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim());
const unTick = cell => cell.replace(/^`|`$/g, "");

for (let i = 0; i < lines.length; ++i) {
  const line = lines[i];
  let m;
  if ((m = line.match(/^#+\s+(.*)$/))) {
    section = m[1].replace(/`/g, "");
    shapeMapText = null;
  } else if ((m = line.match(/^```(\w+)\s*$/))) {
    const body = [];
    for (++i; !lines[i].startsWith("```"); ++i)
      body.push(lines[i]);
    const text = body.join("\n") + "\n";
    if (m[1] === "shex") { schema = text; data = null; }
    else if (m[1] === "trig") { data = text; }
    else if (m[1] === "json" && shexc !== null) { shexj.push({section, shexc, shexj: JSON.parse(text)}); shexc = null; }
  } else if ((m = line.match(/^ShExC: `(.*)`\s*$/))) {
    shexc = m[1];
  } else if ((m = line.match(/shape map (?:is )?`([^`]*@[^`]*)`/i))) {
    shapeMapText = m[1]; // prose: which pairs, in which graphs
  } else if (/^\|\s*Focus node\s*\|/.test(line) && schema !== null) {
    const header = cells(line).map(h => h.toLowerCase());
    const col = name => header.indexOf(name);
    const rows = [];
    for (i += 2; i < lines.length && lines[i].trim().startsWith("|"); ++i) {
      const c = cells(lines[i]);
      rows.push(Object.assign(
        {node: unTick(c[col("focus node")])},
        col("graph") === -1 ? {} : {graph: unTick(c[col("graph")])},
        {shape: unTick(c[col("shape")]), result: c[col("result")]},
        col("reason") !== -1 && c[col("reason")] ? {reason: c[col("reason")]} : {}));
    }
    --i;
    // a row can test a node the data never mentions (a graph that isn't there)
    examples.push(Object.assign({section, schema, data: data || ""},
                                shapeMapText ? {shapeMap: shapeMapText} : {}, {rows}));
  }
}

process.stdout.write(JSON.stringify({
  source: "https://hackmd.io/ldmzmnw2TYCgGH6i9-hR2w",
  prefixes: {"": "http://a.example/", rdf: "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
             rdfs: "http://www.w3.org/2000/01/rdf-schema#", xsd: "http://www.w3.org/2001/XMLSchema#"},
  examples, shexj,
}, null, 2) + "\n");
