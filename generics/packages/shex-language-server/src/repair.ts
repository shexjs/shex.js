/** The `shex.repair` command: loosen a schema until the nodes of a shape
 * map conform to it, by @shexjs/schema-repair.
 *
 * Loaded lazily, like validation.  Arguments are those of `shex.validate`
 * plus options: (schemaText, dataText, shapeMapText, base?, options?),
 * where options may give `tolerance`, `grow`, `tighten` and `tightenMin`
 * as the repairer takes them.  The lint plug-ins the client configured
 * serve here too: their rules vet each round, and their `repairIdioms`
 * say what values have in common.
 *
 * The answer is the repaired text and an account a client can show:
 *   { text, changed, applied: [{title, message, rule, round, line, evidence}],
 *     held, rejected: [{title, reason}], unexplained: [message],
 *     before: [{node, conformant}], after: [...] }
 * or { errors: [message] } when there was nothing to work on.
 */
"use strict";

import { ctor as RdfJsDb } from "@shexjs/neighborhood-rdfjs";
import { parseData, parseFixedShapeMap, Start } from "./validate";
import * as Lint from "./lint";

const BASE = "http://a.example/";

export interface RepairOptions { tolerance?: number; grow?: boolean; tighten?: boolean; tightenMin?: number; }

interface Change { title: string; message: string; rule: string; round?: number; line?: number; evidence?: unknown; }

const change = (p: any): Change => Object.assign(
  { title: p.fixes && p.fixes[0] ? p.fixes[0].title : p.message, message: p.message, rule: p.rule },
  p.round === undefined ? {} : { round: p.round },
  p.location ? { line: p.location.first_line } : {},
  p.evidence ? { evidence: p.evidence } : {});

export function repair (schemaText: string, dataText: string, shapeMapText: string | undefined,
                        base: string = BASE, options: RepairOptions = {}, host: Lint.Host): unknown {
  const Repair = require("@shexjs/schema-repair");
  const SchemaLint = require("@shexjs/schema-lint");
  let store;
  try {
    store = parseData(dataText, base);
  } catch (e) {
    return { errors: ["data: " + (e as Error).message] };
  }
  // a relative shape in the map names what the schema declared: resolve it as the schema does
  let schemaBase = base;
  try { schemaBase = SchemaLint.parseShExC(schemaText, base)._base || base; } catch { /* the repairer mends syntax first */ }
  const pairs = parseFixedShapeMap(shapeMapText, base, schemaBase);
  if (pairs.length === 0)
    return { errors: ["no shape map: expected `<node>@<shape>` (or `@START`) lines"] };
  const nodes = pairs.map(p => Object.assign({ node: p.node }, p.shape === Start ? {} : { shape: p.shape as string }));
  const number = (v: unknown): number | undefined => typeof v === "number" && isFinite(v) ? v : undefined;
  try {
    const result = Repair.repair(schemaText, RdfJsDb(store), nodes, {
      url: base,
      linter: Lint.linterFor(host),
      idioms: Lint.modules(host).map(m => m.repairIdioms).filter(Boolean),
      tolerance: number(options.tolerance), grow: options.grow === true,
      tighten: options.tighten === true, tightenMin: number(options.tightenMin),
    });
    return {
      text: result.text, changed: result.text !== schemaText,
      applied: result.preliminary.concat(result.applied).map(change),
      held: result.held.map(change),
      rejected: result.rejected.map((r: any) => ({ title: r.proposal.fixes[0].title, reason: r.reason })),
      unexplained: result.unexplained.map((f: any) => f.message),
      before: result.before.map((s: any) => ({ node: s.node, conformant: s.conformant })),
      after: result.after.map((s: any) => ({ node: s.node, conformant: s.conformant })),
    };
  } catch (e) {
    if (e instanceof Repair.RepairError) return { errors: [(e as Error).message] };
    throw e;
  }
}
