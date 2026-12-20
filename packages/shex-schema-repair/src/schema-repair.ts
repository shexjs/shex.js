/** @shexjs/schema-repair: loosen a schema until reference data conforms.
 *
 *   const {repair} = require("@shexjs/schema-repair");
 *   const result = repair(schemaText, db, [{node: "http://a.example/n1", shape: "http://a.example/S"}]);
 *   result.text      // the schema, repaired
 *   result.applied   // what was changed, each with the nodes it rests on
 *   result.trail     // where each change is in result.text, what it replaced, and a way to take it back
 */

export const iri = "http://shex.io/extensions/SchemaRepair/";
export {repair, conformance, RepairOptions, RepairResult, RepairError, ReferenceNode, Proposal, NodeStatus, FLAG} from "./repair";
export {IdiomPack, IdiomContext, generalize, render, renderTripleConstraint, enumerable, namespaceOf, keyOf, kindOf, Term} from "./generalize";
export {Observer, Deficit, Evaluation, constraintsOf} from "./observe";
