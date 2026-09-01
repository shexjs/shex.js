/** Wrapper around the generated ShExJison parser which manages base IRI
 * resolution, prefix expansion, blank node generation and error recovery.
 */
import * as ShExJ from 'shexj';

const {ShExJisonParser, ShExJisonLexer} = require('./ShExJison');

/* The generated parser builds its tables in its constructor: a 175 KB
 * function with 600-odd locals and 4500 calls, some 4 ms to run.  A parser
 * is made for every schema, so a process that reads many schemas runs it
 * many times, and once it counts as hot V8's mid-tier compiler takes it on.
 * Under Node 26 (V8 14) Maglev spends tens of seconds on that one function
 * and, for 15 s or more of them, keeps garbage collection from starting:
 * the main thread stops dead at its next allocation.  A test suite sees
 * timeouts in whichever test is running; a server or an editor just
 * freezes.  The tables never change, so they are built once and every
 * parser shares them.
 */
let ParserTables: { [table: string]: any } | null = null;
const JisonParserBase = Object.getPrototypeOf(ShExJisonParser);

function newJisonParser (yy: any): any {
  if (ParserTables === null) {
    // whatever the generated constructor sets beyond the base class's own
    const template = new ShExJisonParser(yy);
    ParserTables = {};
    for (const key of Object.keys(template))
      if (key !== "yy" && key !== "lexer")
        ParserTables[key] = template[key];
  }
  // what `new ShExJisonParser(yy)` makes, without running its constructor:
  // the base class's constructor, on an object that is a ShExJisonParser
  const parser: any = Reflect.construct(JisonParserBase, [yy, new ShExJisonLexer(yy)], ShExJisonParser);
  return Object.assign(parser, ParserTables);
}

const schemeAuthority = /^(?:([a-z][a-z0-9+.-]*:))?(?:\/\/[^\/]*)?/i,
    dotSegments = /(?:^|\/)\.\.?(?:$|[\/#?])/;

export interface Location {
  filename?: string | null;
  first_line: number;
  first_column: number;
  last_line: number;
  last_column: number;
}

export interface SchemaOptions {
  /** what to do when a shape label is defined twice: "replace", "ignore" or (default) error */
  duplicateShape?: "replace" | "ignore" | string;
  /** receives the parsed base and prefixes */
  meta?: { base?: string | null, prefixes?: { [prefix: string]: string } };
  index?: boolean;
  [key: string]: any;
}

export interface ShExParser {
  parse (input: string, base?: string | null, options?: SchemaOptions, filename?: string | null): ShExJ.Schema;
  _setBase (base: string | null): void;
  yy: any;
}

export class ShExCParserState {
  blankId = 0;
  _fileName: string | null | undefined = undefined; // for debugging
  EmptyObject = {  };
  EmptyShape: ShExJ.Shape = { type: "Shape" };
  skipped = { // space eaten by whitespace and comments
    first_line: 0,
    first_column: 0,
    last_line: 0,
    last_column: 0,
  };
  locations: { [label: string]: Location } = {  };

  _prefixes: { [prefix: string]: string } | null = null;
  _imports: string[] | null = null;
  _sourceMap: Map<object, Location[]> | null = null;
  _exprLocations: Map<object, Location> | null = null;
  _shapeExprLocations: Map<object, Location> | null = null;
  shapes: { [label: string]: any } | null = null;
  templates: { [label: string]: any } | null = null;
  productions: { [label: string]: any } | null = null;
  start: any = null;
  startActs: any = null;
  _base: string | null = null;
  _basePath: string | undefined;
  _baseRoot: string | undefined;
  _baseScheme: string | undefined;
  _baseIRI: null = null;
  _baseIRIPath: null = null;
  _baseIRIRoot: null = null;
  options: SchemaOptions = {};
  lexer: any;
  recoverable: ((e: Error) => void) | undefined;

  reset () {
    this._prefixes = this._imports = this._sourceMap = this._exprLocations = this._shapeExprLocations = this.shapes = this.templates = this.productions = this.start = this.startActs = null; // Reset state.
    this._base = this._baseIRI = this._baseIRIPath = this._baseIRIRoot = null;
  }

  _setFileName (fn: string | null | undefined) { this._fileName = fn; }

  // Creates a new blank node identifier
  blank () {
    return '_:b' + this.blankId++;
  };
  _resetBlanks (value?: number) { this.blankId = value === undefined ? 0 : value; }

  // N3.js:lib/N3Parser.js<0.4.5>:58 with
  //   s/this\./ShExJisonParser./g
  // ### `_setBase` sets the base IRI to resolve relative IRIs.
  _setBase (baseIRI: string | null) {
    if (!baseIRI)
      baseIRI = null;

    // baseIRI '#' check disabled to allow -x 'data:text/shex,...#'
    // else if (baseIRI.indexOf('#') >= 0)
    //   throw new Error('Invalid base IRI ' + baseIRI);

    // Set base IRI and its components
    if (this._base = baseIRI) {
      this._basePath   = baseIRI.replace(/[^\/?]*(?:\?.*)?$/, '');
      const match = baseIRI.match(schemeAuthority)!;
      this._baseRoot   = match[0];
      this._baseScheme = match[1];
    }
  }

  // N3.js:lib/N3Parser.js<0.4.5>:576 with
  //   s/this\./ShExJisonParser./g
  //   s/token/iri/
  // ### `_resolveIRI` resolves a relative IRI token against the base path,
  // assuming that a base path has been set and that the IRI is indeed relative.
  _resolveIRI (iri: string): string | null {
    switch (iri[0]) {
    // An empty relative IRI indicates the base IRI
    case undefined: return this._base;
    // Resolve relative fragment IRIs against the base IRI
    case '#': return this._base + iri;
    // Resolve relative query string IRIs by replacing the query string
    case '?': return this._base!.replace(/(?:\?.*)?$/, iri);
    // Resolve root-relative IRIs at the root of the base IRI
    case '/':
      // Resolve scheme-relative IRIs to the scheme
      return (iri[1] === '/' ? this._baseScheme : this._baseRoot) + this._removeDotSegments(iri);
    // Resolve all other IRIs at the base IRI's path
    default: {
      return this._removeDotSegments(this._basePath + iri);
    }
    }
  }

  // ### `_removeDotSegments` resolves './' and '../' path segments in an IRI as per RFC3986.
  _removeDotSegments (iri: string): string {
    // Don't modify the IRI if it does not contain any dot segments
    if (!dotSegments.test(iri))
      return iri;

    // Start with an imaginary slash before the IRI in order to resolve trailing './' and '../'
    const length = iri.length;
    let result = '', i = -1, pathStart = -1, next = '/', segmentStart = 0;

    while (i < length) {
      switch (next) {
      // The path starts with the first slash after the authority
      case ':':
        if (pathStart < 0) {
          // Skip two slashes before the authority
          if (iri[++i] === '/' && iri[++i] === '/')
            // Skip to slash after the authority
            while ((pathStart = i + 1) < length && iri[pathStart] !== '/')
              i = pathStart;
        }
        break;
      // Don't modify a query string or fragment
      case '?':
      case '#':
        i = length;
        break;
      // Handle '/.' or '/..' path segments
      case '/':
        if (iri[i + 1] === '.') {
          next = iri[++i + 1];
          switch (next) {
          // Remove a '/.' segment
          case '/':
            result += iri.substring(segmentStart, i - 1);
            segmentStart = i + 1;
            break;
          // Remove a trailing '/.' segment
          case undefined:
          case '?':
          case '#':
            return result + iri.substring(segmentStart, i) + iri.substr(i + 1);
          // Remove a '/..' segment
          case '.':
            next = iri[++i + 1];
            if (next === undefined || next === '/' || next === '?' || next === '#') {
              result += iri.substring(segmentStart, i - 2);
              // Try to remove the parent path from result
              if ((segmentStart = result.lastIndexOf('/')) >= pathStart)
                result = result.substr(0, segmentStart);
              // Remove a trailing '/..' segment
              if (next !== '/')
                return result + '/' + iri.substr(i + 1);
              segmentStart = i + 1;
            }
          }
        }
      }
      next = iri[++i];
    }
    return result + iri.substring(segmentStart);
  }

  error (e: Error & { hash?: any }) {
    const hash = {
      text: this.lexer.match,
      // token: this.terminals_[symbol] || symbol,
      line: this.lexer.yylineno,
      loc: this.lexer.yylloc,
      // expected: expected
      pos: this.lexer.showPosition()
    }
    e.hash = hash;
    if (this.recoverable) {
      this.recoverable(e)
    } else {
      throw e;
    }
  }

  // Expand declared prefix or throw Error
  expandPrefix (prefix: string): string {
    if (!(prefix in this._prefixes!))
      this.error(new Error('Parse error; unknown prefix "' + prefix + ':"'));
    return this._prefixes![prefix];
  }

  // Add a shape to the list of shape(Expr)s
  addShape (label: string, shape: any, start: Location, end: Location) {
    if (shape === this.EmptyShape)
      shape = { type: "Shape" };
    // a label declared twice, once as each kind: the names in one document
    // decide it, which is the negativeSyntax side of the line
    if (this.productions && label in this.productions)
      this.error(new Error("Parse error: "+label+" is a triple expression"));
    if (!this.shapes)
      this.shapes = {};
    if (label in this.shapes) {
      if (this.options.duplicateShape === "replace") {
        // the later declaration wins, id and location and all
        this.shapes[label] = Object.assign({id: label}, shape);
        this.locations[label] = this.makeLocation(start, end);
      }
      else if (this.options.duplicateShape !== "ignore")
        this.error(new Error("Parse error: "+label+" already defined"));
    } else {
      this.shapes[label] = Object.assign({id: label}, shape);
      this.locations[label] = this.makeLocation(start, end);
    }
  }

  // Add a template declaration (strawman: doc/templates.md). Templates share
  // the label namespace with shapes and triple expressions.
  addTemplate (label: string, template: any, start: Location, end: Location) {
    if (this.shapes && label in this.shapes)
      this.error(new Error("Parse error: "+label+" is a shape expression"));
    if (this.productions && label in this.productions)
      this.error(new Error("Parse error: "+label+" is a triple expression"));
    if (!this.templates)
      this.templates = {};
    if (label in this.templates && this.options.duplicateShape !== "replace" && this.options.duplicateShape !== "ignore")
      this.error(new Error("Parse error: "+label+" already defined"));
    if (!(label in this.templates) || this.options.duplicateShape === "replace") {
      this.templates[label] = Object.assign({id: label}, template);
      this.locations[label] = this.makeLocation(start, end);
    }
  }

  // A use of a template parameter (a fresh object per use, so source maps
  // and expression locations can key off identity like everything else).
  paramRef (name: string) {
    return { type: "ParamRef", name: name };
  }

  makeLocation (start: Location, end: Location): Location {
    if (end.first_line === this.skipped.last_line && end.first_column === this.skipped.last_column)
      end = this.skipped
    return {
      filename: this._fileName,
      first_line: start.first_line,
      first_column: start.first_column,
      last_line: end.first_line,
      last_column: end.first_column,
    }
  }


  // Add a production to the map
  addProduction (label: string, production: any) {
    if (this.shapes && label in this.shapes)
      this.error(new Error("Parse error: "+label+" is a shape expression"));
    if (!this.productions)
      this.productions = {};
    if (label in this.productions) {
      if (this.options.duplicateShape === "replace")
        this.productions[label] = production;
      else if (this.options.duplicateShape !== "ignore")
        this.error(new Error("Parse error: "+label+" already defined"));
    } else
      this.productions[label] = production;
  }

  addSourceMap (obj: object, location?: Location) {
    if (!this._sourceMap)
      this._sourceMap = new Map();
    let list = this._sourceMap.get(obj)
    if (!list)
      this._sourceMap.set(obj, list = []);
    // the production's own location; lexer.yylloc (the historical fallback)
    // is the lookahead token, one past the reference
    list.push(location || this.lexer.yylloc);
    return obj;
  }

  // Records the source extent of a schema object (e.g. a TripleConstraint)
  // keyed by object identity, so editors can anchor validation errors --
  // validator results reference these same objects.
  addExprLocation (obj: object, location: Location) {
    if (!this._exprLocations)
      this._exprLocations = new Map();
    this._exprLocations.set(obj, location);
    return obj;
  }

  // The same for shape expressions -- a Shape, a NodeConstraint, an AND, OR
  // or NOT -- in a map of their own: what reads _exprLocations reads it as
  // "the triple constraints, in order".  From where `from` starts to where
  // `to` ends; the first extent recorded for an object is the one kept (a
  // junction of one is its atom).  A reference is a string, and has no
  // identity to key on: _sourceMap has those, by label.
  addShapeExprLocation (obj: any, from: Location, to: Location = from) {
    if (obj === null || typeof obj !== "object" || obj === this.EmptyShape)
      return obj;
    if (!this._shapeExprLocations)
      this._shapeExprLocations = new Map();
    if (!this._shapeExprLocations.has(obj))
      this._shapeExprLocations.set(obj, {
        first_line: from.first_line, first_column: from.first_column,
        last_line: to.last_line, last_column: to.last_column,
      });
    return obj;
  }

  // `copy` stands where `original` was written
  sameShapeExprLocation (copy: any, original: any) {
    const location = this._shapeExprLocations && this._shapeExprLocations.get(original);
    if (location)
      this._shapeExprLocations!.set(copy, location);
    return copy;
  }

}

// Creates a ShEx parser with the given pre-defined prefixes
const prepareParser = function (baseIRI: string | null, prefixes?: { [prefix: string]: string } | null, schemaOptions?: SchemaOptions): ShExParser {
                                                                                schemaOptions = schemaOptions || {};
  // Create a copy of the prefixes
  const prefixesCopy: { [prefix: string]: string } = {};
  for (const prefix in prefixes || {})
    prefixesCopy[prefix] = prefixes![prefix];

  // Create a new parser with the given prefixes
  // (Workaround for https://github.com/zaach/jison/issues/241)
  const parser = newJisonParser(ShExCParserState);
  const oldParse = parser.parse;

  function runParser (input: string, base: string | null = baseIRI, options: SchemaOptions = schemaOptions!, _filename: string | null = null): ShExJ.Schema {
    const parserState = (globalThis as any).PS = new ShExCParserState();
    parserState._prefixes = Object.create(prefixesCopy);
    parserState._imports = [];
    parserState._setBase(base);
    parserState._setFileName(baseIRI);
    parserState.options = schemaOptions!;
    let errors: any[] = [];
    parserState.recoverable = e =>
      errors.push(e);
    let ret = null;
    try {
      ret = oldParse.call(parser, input, parserState);
    } catch (e) {
      errors.push(e);
    }
    if ("meta" in options) {
      options.meta!.base = parserState._base;
      options.meta!.prefixes = parserState._prefixes!;
    }
    parserState.reset();
    errors.forEach(e => {
      if ("hash" in e) {
        const hash = e.hash;
        const location = hash.loc;
        delete hash.loc;
        Object.assign(e, hash, {location: location});
      }
      return e;
    })
    if (errors.length == 1) {
      errors[0].parsed = ret;
      throw errors[0];
    } else if (errors.length) {
      const all: any = new Error("" + errors.length  + " parser errors:\n" + errors.map(
        e => contextError(e, parser.yy.lexer)
      ).join("\n"));
      all.errors = errors;
      all.parsed = ret;
      throw all;
    } else {
      return ret;
    }
  }
  parser.parse = runParser;
  parser._setBase = function (base: string | null) {
    baseIRI = base;
  }
  return parser;

  function contextError (e: any, _lexer: any) {
    // use the lexer's pretty-printing
    const line = e.location.first_line;
    const col  = e.location.first_column + 1;
    const posStr = "pos" in e.hash ? "\n" + e.hash.pos : ""
    return `${baseIRI}\n line: ${line}, column: ${col}: ${e.message}${posStr}`;
  }
}

export const construct = prepareParser;
