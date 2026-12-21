/**
 * Where in a schema something is: the declaration it is written in and the
 * path from there, which is the same in every implementation's ShExJ, and
 * -- when the schema came from a parser that kept its source map -- the
 * text it was written as.
 *
 * The analysis works on a normal form, in which `NOT (NOT A OR NOT B)` and
 * `@<A> AND @<B>` are the same two atoms side by side; what it finds is
 * about the atoms, and an atom is still the object the parser made, so it
 * can be walked back to here.
 */
import {Schema, ShapeExpr, TripleExpr} from "./types";

export type PathStep = string | number;

export interface SourceLocation {
  first_line: number;      // 1-based
  first_column: number;    // 0-based
  last_line: number;
  last_column: number;     // exclusive
  /** the document, when the parser was told */
  filename?: string;
}

export interface Where {
  /** the declaration it is written in */
  shape: string;
  /** from the declaration (the element of `schema.shapes`) to it:
   * `["shapeExpr", "shapeExprs", 1]` is the second operand of the
   * declaration's AND or OR */
  path: PathStep[];
  /** the text, when the schema carries its source map */
  location?: SourceLocation;
}

/** every expression object in the schema, and where it is written */
export function pointers (schema: Schema): Map<object, Where> {
  const found = new Map<object, Where>();
  for (const decl of (schema && schema.shapes) || []) {
    const note = (o: any, path: PathStep[]): boolean => {
      if (!o || typeof o !== "object")
        return false;
      if (!found.has(o))                 // an object written once and used twice is where it was first
        found.set(o, {shape: decl.id, path});
      return true;
    };
    const te = (t: TripleExpr, path: PathStep[]): void => {
      if (!note(t, path))
        return;
      if (t.type === "TripleConstraint")
        se(t.valueExpr, [...path, "valueExpr"]);
      else
        (t.expressions || []).forEach((x: TripleExpr, i: number) => te(x, [...path, "expressions", i]));
    };
    const se = (e: ShapeExpr, path: PathStep[]): void => {
      if (!note(e, path))
        return;
      switch (e.type) {
      case "ShapeDecl":
        return se(e.shapeExpr, [...path, "shapeExpr"]);
      case "ShapeAnd":
      case "ShapeOr":
        return e.shapeExprs.forEach((x: ShapeExpr, i: number) => se(x, [...path, "shapeExprs", i]));
      case "ShapeNot":
        return se(e.shapeExpr, [...path, "shapeExpr"]);
      case "Shape":
        (e.extends || []).forEach((x: ShapeExpr, i: number) => se(x, [...path, "extends", i]));
        return te(e.expression, [...path, "expression"]);
      }
    };
    se(decl, []);
  }
  return found;
}

/** the objects from the declaration down to what `where` names, or null if
 * the schema has no such place */
function chainTo (schema: Schema, where: Where): any[] | null {
  const decl = ((schema && schema.shapes) || []).find((d: any) => d.id === where.shape);
  if (decl === undefined)
    return null;
  const chain: any[] = [decl];
  for (const step of where.path) {
    const next = chain[chain.length - 1] === null || typeof chain[chain.length - 1] !== "object"
          ? undefined : chain[chain.length - 1][step];
    if (next === undefined)
      return null;
    chain.push(next);
  }
  return chain;
}

/** what `where` names: an expression, or the label a reference is */
export function resolve (schema: Schema, where: Where): any {
  const chain = chainTo(schema, where);
  return chain === null ? undefined : chain[chain.length - 1];
}

const before = (l: SourceLocation, r: SourceLocation): boolean =>
  l.first_line < r.first_line || (l.first_line === r.first_line && l.first_column <= r.first_column);
const endsBefore = (l: SourceLocation, r: SourceLocation): boolean =>
  l.last_line < r.last_line || (l.last_line === r.last_line && l.last_column <= r.last_column);

/**
 * The text `where` was written as, from the parser's source map
 * (`_locations`, `_exprLocations`, `_shapeExprLocations`, `_sourceMap`), or
 * null when the schema has none -- it was read from ShExJ, say.
 *
 * What the parser recorded an extent for is given exactly.  A group of
 * triple expressions is the span of its constraints; a reference is where
 * its label is written, when that can be told; and anything else is the
 * nearest thing around it that has an extent, so the answer is never
 * somewhere the expression isn't.
 */
export function locate (schema: Schema, where: Where): SourceLocation | null {
  const chain = chainTo(schema, where);
  if (chain === null || !schema)
    return null;
  const decl = chain[0];
  const filename: string | undefined = ((schema._locations || {})[decl.id] || {}).filename;
  const clean = (l: any): SourceLocation => Object.assign(
    {first_line: l.first_line, first_column: l.first_column, last_line: l.last_line, last_column: l.last_column},
    filename === undefined ? {} : {filename});
  const exact = (o: any): any => {
    if (o === null || typeof o !== "object")
      return null;
    return (schema._exprLocations && schema._exprLocations.get(o))
      || (schema._shapeExprLocations && schema._shapeExprLocations.get(o))
      || (o === decl && schema._locations && schema._locations[decl.id])
      || null;
  };
  const target = chain[chain.length - 1];
  if (exact(target))
    return clean(exact(target));
  // the span of what is written inside it
  const inside: SourceLocation[] = [];
  const collect = (o: any): void => {
    if (o === null || typeof o !== "object")
      return;
    const children: any[] = [o.shapeExpr, o.valueExpr, o.expression, ...(o.shapeExprs || []),
                             ...(o.expressions || []), ...(o.extends || [])];
    for (const child of children) {
      const l = exact(child);
      if (l)
        inside.push(l);
      else
        collect(child);
    }
  };
  collect(target);
  if (inside.length) {
    const first = inside.reduce((a, b) => before(a, b) ? a : b);
    const last = inside.reduce((a, b) => endsBefore(a, b) ? b : a);
    return clean({first_line: first.first_line, first_column: first.first_column,
                  last_line: last.last_line, last_column: last.last_column});
  }
  // what is around it
  for (let i = chain.length - 2; i >= 0; i--) {
    const around = exact(chain[i]);
    if (!around)
      continue;
    if (typeof target === "string" && schema._sourceMap) {
      const written = (schema._sourceMap.get(target) || []).filter((l: SourceLocation) => before(around, l) && endsBefore(l, around));
      if (written.length === 1)
        return clean(written[0]);
    }
    return clean(around);
  }
  return null;
}

/** the text at a location: what a report quotes */
export function excerpt (text: string, location: SourceLocation): string {
  const lines = text.split("\n");
  if (location.first_line === location.last_line)
    return lines[location.first_line - 1].slice(location.first_column, location.last_column);
  return [lines[location.first_line - 1].slice(location.first_column),
          ...lines.slice(location.first_line, location.last_line - 1),
          lines[location.last_line - 1].slice(0, location.last_column)].join("\n");
}
