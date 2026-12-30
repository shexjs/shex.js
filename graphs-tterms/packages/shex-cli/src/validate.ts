/*
validate -n <node> -d <data> -s <shape> -x <schema>
Validate node in data as shape in schema.

example invocations:
 from teh interwebs:
  validate -n http://a.example/Issue1 -d issues.ttl -s http://b.example/IssueShape -x http://tracker.example/schemas/Issue.shex

 from shex.js co with neighboring shexTest:
  ./bin/validate -x ../shexTest/schemas/1dotCode3.shex -s http://a.example/S1 -d ../shexTest/validation/IIssue1_Ip1_Io1.ttl -n http://a.example/Issue1


--extension takes a file glob or a package name, e.g. --extension @shexjs/extension-test .
Running the test extension <http://shex.io/extensions/Test/> adorns the results with:
  "semActResults": {
    "extension": "http://shex.io/extensions/Test/",
    "effects": [
      "http://a.example/Issue1",
      "http://a.example/p1",
      "http://a.example/o1"
    ]
  }

The regular expression engine is loaded from either:
  absolute path, e.g. if you git cloned shex.js into /tmp:
    --regex-module /tmp/shex.js/packages/eval-simple-1err/eval-simple-1err
    --regex-module /tmp/shex.js/packages/eval-threaded-nerr/eval-threaded-nerr
  or relative path to bin/validate directory:
    --regex-module ../packages/eval-simple-1err/eval-simple-1err
    --regex-module ../packages/eval-threaded-nerr/eval-threaded-nerr
  or a module name in lib/regex:
    --regex-module eval-simple-1err
    --regex-module eval-threaded-nerr

*/

import Fs = require("fs");
import Path = require("path");
import Util = require("util");
import JsYaml = require('js-yaml');
import ShExUtil = require("@shexjs/util");
import {ShExIndexVisitor} from "@shexjs/visitor";
const {StoreDuplicates, yyllocToString, Merger: ShExMerger} = require("@shexjs/util/lib/Merger");
import * as RdfJsModule from '@shexjs/neighborhood-rdfjs';
const { ctor: RdfJsDb } = RdfJsModule;
import { paramsToCommandLineArgs, queryMapResolverFor, extensionName, moduleId, ordered } from '@shexjs/neighborhood-api';
import type { NeighborhoodModule, NeighborhoodDb, DbParamSpec, DbQueryTracker, CliOptionDefinition } from '@shexjs/neighborhood-api';
import type { Term as RdfJsTerm } from "@rdfjs/types";
/** a neighborhood module this CLI can construct from its command line
 * options: one that declares them (dbParams) and builds from them (fromParams) */
type QueryDbModule = NeighborhoodModule & Required<Pick<NeighborhoodModule, "dbParams" | "fromParams">>;
/* Query-backed neighborhood modules this CLI can drive.  Each declares its
 * construction parameters (dbParams) and a uniform constructor (fromParams);
 * the declared parameters are appended to CommandLineOptions below, and the
 * module whose selector parameter appears on the command line supplies the
 * NeighborhoodDb (rdfjs over the loaded data files otherwise). */
const QueryDbModules: QueryDbModule[] = [
  require('@shexjs/neighborhood-sparql'),   // --endpoint
  require('@shexjs/neighborhood-wikibase'), // --wikibase
];
import * as ShExTerm from "@shexjs/term";
import * as ShExParser from "@shexjs/parser";
import ShExCWriter = require("@shexjs/writer"); // for verbose output
import {ShExValidator, resultMapToShapeExprTest} from "@shexjs/validator";
import ShapeMap = require("shape-map");
const N3 = require("n3");
import ShExNodeCjsModule = require("@shexjs/node");
import * as Manifest from "@shexjs/manifest";
import Url = require("url");
const ShExNode = ShExNodeCjsModule({
  rdfjs: N3,
  fetch: globalThis.fetch,
  jsonld: require('jsonld'),
});
const ExitCode: ExitCodes = require('../lib/ExitCode')
const ProgressLoadController = require('../lib/ProgressLoadController')(ShExNode);

/** the exit statuses in lib/ExitCode.js */
interface ExitCodes {
  help: number;
  dry_run: number;
  shape_test_pass: number;
  shape_test_fail: number;
  bad_argument: number;
  graph_match_pass: number;
  graph_match_fail: number;
  val_match_pass: number;
  val_match_fail: number;
  json_pass: number;
  shexc_pass: number;
  term_not_found: number;
  resource_not_found: number;
  file_not_found: number;
  manifest_error: number;
  manifest_not_found: number;
  unspecified_error: number;
}

/** what command-line-args parses out of CommandLineOptions.  The neighborhood
 * modules' options (--endpoint, --wikibase, ...) arrive under whatever names
 * their dbParams declare, hence the index signature. */
interface Cmds {
  verbose?: boolean;
  quiet?: boolean;
  terse?: boolean;
  human?: boolean;
  explain?: string;
  query?: boolean;
  remainder?: boolean;
  grep?: boolean;
  list?: boolean;
  track?: boolean;
  /** --slurp-all sets this to the string "true" (loadCommandLine) */
  slurp?: boolean | string;
  provenance?: boolean;
  "slurp-all"?: boolean;
  "sort-quads"?: boolean;
  graph?: string;
  help?: boolean;
  node?: string;
  "node-type"?: string;
  /** -m as typed; loadSchemaAndData replaces it with the parsed shape map */
  queryMap?: string | { node: any, shape: any }[];
  mapURL?: string;
  shape?: string;
  schemaURL: string[];
  json: string[];
  /** -r: ShExR schemas, ShEx written as RDF; a URL's #fragment names the schema node */
  shexr: string[];
  dataURL: string[];
  jsonld: string[];
  extension: string[];
  /** a file|URL, or "true"/"false" which loadCommandLine turns into booleans */
  result?: string | boolean;
  serve?: string;
  "serve-n": number;
  exec?: string;
  "duplicate-shape"?: string;
  diagnose?: boolean;
  skipCycleCheck?: boolean;
  coverage?: string;
  repairs?: boolean;
  "no-repairs"?: boolean;
  "yaml-manifest": string[];
  "json-manifest": string[];
  "turtle-manifest": string[];
  "jsonld-manifest": string[];
  "test-name": string[];
  invocation?: boolean;
  "dry-run"?: boolean;
  "regex-module"?: string;
  [option: string]: any;
}

/** what command-line-args wants: a defaultOption (the bare arguments) on top
 * of what neighborhood-api's translation covers */
interface CliOption extends CliOptionDefinition {
  defaultOption?: boolean;
}

/** options for the ShExValidator constructor; a manifest's traits add keys
 * by name (TraitToOption), hence the index signature */
interface ValidatorOpts {
  diagnose?: boolean;
  repairs?: boolean;
  coverage?: string;
  or?: string;
  regexModule?: any;
  [option: string]: any;
}

interface SchemaOpts {
  duplicateShape?: string;
  index: boolean;
  collisionPolicy: any;
  skipCycleCheck?: boolean;
}

/** one --provenance data file: its lezer-turtle provenance index and diagnostics */
interface ProvSource {
  source: string;
  provenance: any;
  diagnostics: any;
}

/** what a validation request to the server accumulates (mergeParm), keyed
 * by request parameter name */
interface ServerParms {
  schema: any;
  shape?: string;
  schemaMeta: any[];
  data: any;
  node?: string;
  dataMeta: any[];
  nodeType?: string;
  [param: string]: any;
}


const ValidatorOptions: ValidatorOpts = { diagnose: true };
const SchemaOptions: SchemaOpts = {
  duplicateShape: "abort",
  index: true,
  collisionPolicy: ShExMerger.warnDuplicates,
};

/** what reading a schema written as RDF takes, made once: ShExR.shex (the
 * schema for schemas written as RDF), a validator to check the graph against
 * it, and a neighborhood over the graph */
let ShExRGraphParser: { validator: typeof ShExValidator, schema: any, rdfjsdb: typeof RdfJsDb } | null = null;
function shexrGraphParser () {
  if (ShExRGraphParser === null)
    ShExRGraphParser = {
      validator: ShExValidator,
      schema: ShExParser.construct("http://www.w3.org/ns/shex", {}, {index: true}).parse(ShExUtil.ShExRSchema),
      rdfjsdb: RdfJsDb,
    };
  return ShExRGraphParser;
}

// const RunMode = { NORMAL: 0, ERROR: 1, DRYRUN: 2, USAGE: 4, HELP: 6 };
// the engines that ship with the suite, offered by `--regex-module ?`;
// getRegexModule also takes any package name or path exporting a RegexpModule
const KNOWN_REGEX_MODULES = ["@shexjs/eval-threaded-nerr", "@shexjs/eval-simple-1err"];
const MISC_NODES = true; // validate nodes not found in data.
const START_SHAPE_LABEL = "START";
const RDF_TYPE= "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const covgChoices = Object.keys(ShExValidator.InterfaceOptions.coverage).join("|");
const dupChoices =  ["abort", "replace", "ignore"].join("|"); // lib/ShExJison.jison::addShape(label, shape)
const TraitToOption: { [trait: string]: string } = { eachOf: "or", oneOf: "or", someOf: "or", exhaustive: "coverage", firstError: "coverage" };

const CommandLineOptions: CliOption[] = [
  { name: "verbose",   alias: "v", type: Boolean , description: "print extra information" },           //
  { name: "quiet",     alias: "q", type: Boolean , description: "don't print anything" },              // switch to logger
  { name: "terse",     alias: "Q", type: Boolean , description: "don't print diagnistics or advice" }, //
  { name: "human",                 type: Boolean , description: "print human-readable results" }, //
  { name: "query",                 type: Boolean , description: "show matching RDF graph" },
  { name: "remainder",             type: Boolean , description: "show triples not touched by validation" },
  { name: "grep",                  type: Boolean },
  { name: "list",                  type: Boolean },
  { name: "track",                 type: Boolean , description: "display graph nodes touched by validation" },
  { name: "slurp",                 type: Boolean , description: "record minimal neighborhoods needed by validation" },
  { name: "provenance",            type: Boolean , description: "parse Turtle data with source tracking and attach each matched triple's source ranges to the results" },
  { name: "slurp-all",             type: Boolean , description: "record complete neighborhoods visited by validation. implies --slurp; may be the same as --slurp, depending on the databse" },
  { name: "sort-quads",            type: Boolean , description: "order each neighborhood's arcs canonically in the results (off by default; the order is cosmetic and never affects conformance)" },
  { name: "help",      alias: "h", type: Boolean , description: "print usage information and quit" },
  { name: "node",      alias: "n", type: String, typeLabel: "RDFTerm",   multiple: false, defaultValue: undefined, description: "node to validate" },
  { name: "node-type", alias: "t", type: String, typeLabel: "IRI",       multiple: false, defaultValue: undefined, description: "validate nodes of this type" },
  { name: "queryMap",  alias: "m", type: String, typeLabel: "string",    multiple: false, defaultValue: undefined, description: "QueryMap" },
  { name: "mapURL",    alias: "M", type: String, typeLabel: "file|URL",  multiple: false, defaultValue: undefined, description: "QueryMap" },
  { name: "shape",     alias: "s", type: String, typeLabel: "IRI|Bnode", multiple: false, defaultValue: undefined, description: "shape to validate" },
  { name: "graph",     alias: "g", type: String, typeLabel: "graph",     multiple: false, defaultValue: undefined, description: "graph to start in, as a shape map writes it after GRAPH: an IRI, DEFAULT (the default), ALL, NAMED, TERM, FRAGMENT, ( <a> UNION <b> ), or [ … ] for each graph of a set on its own. A query map pair with its own GRAPH keeps it" },
  { name: "schemaURL", alias: "x", type: String, typeLabel: "file|URL",  multiple:  true, defaultValue:        [], description: "ShExC schema" },
  { name: "json",      alias: "j", type: String, typeLabel: "file|URL",  multiple:  true, defaultValue:        [], description: "ShExJ schema" },
  { name: "shexr",     alias: "r", type: String, typeLabel: "file|URL",  multiple:  true, defaultValue:        [], description: "ShExR schema: ShEx written as RDF, in Turtle (a URL's #fragment names the schema node)" },
  { name: "dataURL",   alias: "d", type: String, typeLabel: "file|URL",  multiple:  true, defaultValue:        [], description: "Turtle data", defaultOption: true },
  { name: "jsonld",    alias: "l", type: String, typeLabel: "file|URL",  multiple:  true, defaultValue:        [], description: "JSON-LD data" },
  // --endpoint, --wikibase etc. are appended from QueryDbModules' dbParams below
  { name: "extension",             type: String, typeLabel: "glob or package", multiple:  true, defaultValue:        [], description: "semantic action extension, by file glob or package name" },
  { name: "result",                type: String, typeLabel: "file|URL",  multiple: false, defaultValue: undefined, description: "expected JSON results" },
  { name: "serve",     alias: "S", type: String, typeLabel: "URL",       multiple: false, defaultValue: undefined, description: "server" },
  { name: "serve-n",               type: Number, typeLabel: "integer",   multiple: false, defaultValue:        -1, description: "serve N times and exit" },
  { name: "exec",                  type: String, typeLabel: "javascript code",            defaultValue: undefined, description: "run some js code with results" },
  { name: "duplicate-shape",       type: String, typeLabel: dupChoices,  multiple: false, defaultValue: undefined, description: "what to do with duplicate shapes" },
  { name: "diagnose",              type: Boolean, description: "parse and diagnose schema, the exit" },
  { name: "skipCycleCheck",        type: Boolean, description: "don't look for cycles in schema" },
  { name: "coverage",              type: String, typeLabel: covgChoices, multiple: false, defaultValue: undefined, description: "whether to collect all errors or stop on the first one" },
  { name: "repairs",               type: Boolean, description: "say what would make a failing node conform: arcs to add, arcs to take away (the default)" },
  { name: "explain",               type: String, typeLabel: "both|repairs|errors", multiple: false, defaultValue: undefined,
    description: "what --human leads a failure with: the repairs and the errors under them (both, the default), the repairs alone, or the errors alone" },
  { name: "no-repairs",            type: Boolean, description: "leave out what would make a failing node conform" },
  { name: "yaml-manifest",         type: String, typeLabel: "file|URL",  multiple:  true, defaultValue:        [], description: "JSON manifest" },
  { name: "json-manifest",         type: String, typeLabel: "file|URL",  multiple:  true, defaultValue:        [], description: "JSON manifest" },
  { name: "turtle-manifest",       type: String, typeLabel: "file|URL",  multiple:  true, defaultValue:        [], description: "Turtle manifest" },
  { name: "jsonld-manifest",       type: String, typeLabel: "file|URL",  multiple:  true, defaultValue:        [], description: "JSON-LD manifest" },
  { name: "test-name",             type: String, typeLabel: "IRI",       multiple:  true, defaultValue:        [], description: "what tests to run in the manifest (.name OR .schemaLabel/.dataLabel)" },
  { name: "invocation",alias: "i", type: Boolean, description: "show invocation" },
  { name: "dry-run",   alias: "N", type: Boolean, description: "prepare validation but don't execute" },
  { name: "regex-module",          type: String, typeLabel: "js module", multiple: false, defaultValue: undefined, description: "matching engine: a package name or path, e.g. eval-simple-1err (? lists them)" },
];

// Options declared by neighborhood modules (a spec whose cli.option is
// already defined above, like sparql's allOutgoing riding --slurp-all,
// shares the existing option).
for (const mod of QueryDbModules)
  for (const opt of paramsToCommandLineArgs(mod.dbParams || []))
    if (!CommandLineOptions.some(already => already.name === opt.name))
      CommandLineOptions.push(opt);

/** The declared parameter values a command line supplies for one module,
 * keyed the way its fromParams wants them; null unless the module's
 * selector parameter is present. */
function queryDbParams (mod: NeighborhoodModule, cmds: Cmds): { [name: string]: any } | null {
  const specs = mod.dbParams || [];
  const cliName = (s: DbParamSpec) => s.cli && s.cli.option || s.name;
  // any of a module's selectors names it: --wikibase says which Wikibase,
  // --wikibase-page says which pages, and either one is a choice of source
  const selectors = specs.filter(s => s.selector);
  if (!selectors.some(s => cmds[cliName(s)] !== undefined))
    return null;
  const params: { [name: string]: any } = {};
  for (const s of specs)
    if (cmds[cliName(s)] !== undefined)
      params[s.name] = cmds[cliName(s)];
  return params;
}

function selectedQueryDbModule (cmds: Cmds): QueryDbModule | null {
  return QueryDbModules.find(mod => queryDbParams(mod, cmds) !== null) || null;
}

async function makeQueryDb (cmds: Cmds, queryTracker: DbQueryTracker | undefined): Promise<NeighborhoodDb | null> {
  const mod = selectedQueryDbModule(cmds);
  if (!mod)
    return null;
  const params = queryDbParams(mod, cmds)!; // non-null: that is what selected mod
  // A pane parameter whose documents are named by URI is *referred to* on a
  // command line -- a filename -- so the host resolves each name to its
  // content; one whose documents are plain text (a list of entity ids) is
  // typed out in full and is already what it says (see PaneSpec).
  for (const spec of (mod.dbParams || []).filter(
    s => s.pane && params[s.name] !== undefined && s.schema.items?.format === "uri"))
    params[spec.name] = await Promise.all(
      ([] as string[]).concat(params[spec.name]).map(ref => ShExNode.GET(ref).then(body => body.text)));
  // the NeighborhoodDb API is synchronous, so give ShExUtil.executeQuery and
  // friends a synchronous XMLHttpRequest to fetch with
  require('@shexjs/neighborhood-sparql/sync-fetch').installXhrShim();
  return mod.fromParams(params, queryTracker);
}

// Generate command line interface
const Argv1 = Path.relative("", process.argv[1]);
const CliDir = Path.relative("", Path.resolve(__dirname, "../test/cli")) + Path.sep;
// Extract user commands
main();

async function main () {

  let cmds: Cmds;
  try {
    cmds = require("command-line-args")(CommandLineOptions);
  } catch (e: any) {
    abort(e.message, ExitCode.bad_argument);
  }

  if (cmds.help)
    abort("", ExitCode.help);

  if ("duplicate-shape" in cmds)
    SchemaOptions.duplicateShape = cmds["duplicate-shape"];

  // what would make a failing node conform (doc/error-normalization.md §4).
  // On by default, so --repairs is a no-op kept for the scripts that pass
  // it; --no-repairs is how a caller declines the search.
  if (cmds["no-repairs"])
    ValidatorOptions.repairs = false;
  if (cmds.explain !== undefined && ["both", "repairs", "errors"].indexOf(cmds.explain) === -1)
    abort("--explain takes both, repairs or errors, not " + cmds.explain, ExitCode.bad_argument);

  if (cmds.coverage) {
    if (!(cmds.coverage in ShExValidator.InterfaceOptions.coverage)) // a usage error, like --explain's
      abort("unknown coverage option \"" + cmds.coverage + "\" - expected one of " + Object.keys(ShExValidator.InterfaceOptions.coverage).join(", ") + "\".", ExitCode.bad_argument);
    ValidatorOptions.coverage = cmds.coverage;
  }

  if (cmds["turtle-manifest"].length || cmds["jsonld-manifest"].length) {
    const exitCode = await loadRDFmanifest(cmds);
    process.on('exit', function() { process.exit(exitCode); });
  } else if (cmds["yaml-manifest"].length) {
    const results = await Promise.all(loadJSONmanifest(cmds["yaml-manifest"], JsYaml.load, cmds));
    // exit with a 0 if all returned 0, else a failure code.
    process.on('exit', function() { process.exit(results.reduce(function (soFar, result) {
      return soFar ? soFar : result;
    }, 0)); });
  } else if (cmds["json-manifest"].length) {
    const results = await Promise.all(loadJSONmanifest(cmds["json-manifest"], JSON.parse, cmds));
    // exit with a 0 if all returned 0, else a failure code.
    process.on('exit', function() { process.exit(results.reduce(function (soFar, result) {
      return soFar ? soFar : result;
    }, 0)); });
  } else {
    const ret = await loadCommandLine(cmds);
    process.on('exit', function() { process.exit(ret); });
  }
}

function abort (msg: string, exitCode: number): never {
  const output = exitCode === ExitCode.help ? console.log : console.error;
  output(msg);
  output(require('command-line-usage')([
    {
      header: 'validate',
      content: 'validate nodes in RDF graphs with respect to ShEx schemas.'
    },
    {
      header: 'Synopsis',
      content: [
        "validate (-x <ShExC> | -j <ShExJ>) -s <start shape> (-d <Turtle> | -l <JSON-LD>) -n <start node>",
        "validate (-x |-j)? (-s)? (-d|-l)? (-n)? -S http://localhost:8088/validate"
      ]
    },
    {
      header: 'Options',
      optionList: CommandLineOptions
    },
    {
      header: 'Examples',
      content: [
        { l: "validate local files by node and shape:",
          r: Util.format('  validate -x %s1dotOr2dot.shex -d %sp2p3.ttl -n x -s http://a.example/S1', CliDir, CliDir) },
        { l: "validate local files with a ShapeMap:",
          r: Util.format('  validate -x %s1dotOr2dot.shex -d %sp2p3.ttl -m \'<x>@<http://a.example/S1>\'', CliDir, CliDir) },
        { l: "validate local files with a QueryMap:",
          r: Util.format('  validate -x %s1dotOr2dot.shex -d %sp2p3.ttl -m \'\\{FOCUS :p2 _\\}@<http://a.example/S1>\'', CliDir, CliDir) },
        { l: "validate web resources:",
          r: "  validate -x http://shex.io/examples/IssueSchema.shex -d http://shex.io/examples/Issue1.ttl -m '<#Issue1>@<#IssueShape>'" },
        { l: "validate schema:",
          r: "  validate -x http://shex.io/examples/IssueSchema.shex --diagnose" },
        { l: "run as a server:",
          r: Util.format('  validate -S http://localhost:8088/validate') },
        { l: "",
          r: Util.format('  curl -i http://localhost:8088/validate -F "schema=@%s1dotOr2dot.shex" -F "shape=http://a.example/S1" -F "data=@%sp2p3.ttl" -F "node=x"', CliDir, CliDir) },
        { l: "run as a preloaded server:",
          r: Util.format('  validate -x %s1dotOr2dot.shex -s http://a.example/S1 -S http://localhost:8088/validate', CliDir) },
        { l: "",
          r: Util.format('  curl -i http://localhost:8088/validate -F "data=@%sp2p3.ttl" -F "node=x"', CliDir) }
      ]
    },
    {
      content: "Project home: " + (process.stdout.isTTY ? "\u001b[4mhttps://github.com/shexSpec/shex.js\u001b[24m" : "https://github.com/shexSpec/shex.js")
    }
  ]));
  process.exit(exitCode);
}

class TermError extends Error {  }

/* Leverage N3.js's relative IRI parsing.
 * !! requires intimate (so intimate it makes me blush) knowledge of N3.js.
 */
async function findNodesAndValidate (loaded: any, parms: any, options: any, schemaStart: any, cmds: Cmds) {
  let shapeIndex = loaded.schema._shapes || ShExIndexVisitor.index(loaded.schema)
  function knownShape (label: string) {
    return label in shapeIndex.shapeExprs;
  }
  function unknownShape (label: string): never {
    throw new TermError(label + " not found in\n" + Object.keys(shapeIndex.shapeExprs).map(n => "  " + n + "\n").join(''));
  }
  function someShape () {
    return Object.keys(shapeIndex.shapeExprs)[0];
  }
  function knownNode (label: string) {
    return (loaded.data.getQuads(label, null, null).length > 0 ||
            loaded.data.getQuads(null, null, label).length > 0);
  }
  function knownType (label: string) {
    return (loaded.data.getQuads(null, RDF_TYPE, label).length > 0);
  }
  function someIRInode () {
    const triples = loaded.data.getQuads(null, null, null);
    for (let i = 0; i < triples.length; ++i)
      if (triples[i].subject.termType === "NamedNode")
        return triples[i].subject;
    return triples.length > 0 ? triples[0].subject : ShExUtil.NotSupplied;
  };
  function allNodesWithType (type: string) {
    const triples = loaded.data.getQuads(null, RDF_TYPE, type);
    return triples.length > 0 ? triples.map((t: any) => ShExTerm.rdfJsTerm2Ld(t.subject)) : [ShExUtil.NotSupplied];
  };
  function getQuads (s: any, p: any, o: any) {
    const get = s === ShapeMap.Focus ? "subject" : "object";
    return loaded.data.getQuads(mine(s), mine(p), mine(o)).map(
      (t: any) => t[get]
    );
    function mine (term: any) {
      return term === ShapeMap.Focus || term === ShapeMap.Wildcard
        ? null
        : term;
    }
  }
  /** Resolve a query map extension by asking the data source: which
   * questions can be asked depends on where the data comes from, and only
   * the source knows what it means (see QueryMapResolver). */
  function resolveShapeMapExtension (language: string, lexical: string) {
    const mod = selectedQueryDbModule(parms) || RdfJsModule;
    const resolver = queryMapResolverFor(mod, language);
    if (!resolver)
      throw new TermError(`the QueryMap extension ${extensionName(language)} is not supported ` +
                          `by the neighborhood ${moduleId(mod)}`);
    // this walk is synchronous, so a resolver had better answer outright
    return (resolver.resolve(lexical, loaded.data) as RdfJsTerm[]).map(ShExTerm.rdfJsTerm2Ld);
  }

  function _makeShapeMap (nodeP: any, shapeP: any, nodeTypeP: any, schemaStart: any, graphP?: any) {
    // resolve relative shape and focus node names against the first schema and data source respectively.
    let nodes = nodeTypeP
        ? allNodesWithType(ShExUtil.parsePassedNode(nodeTypeP, loaded.dataMeta[0],
						    null, knownType, x =>  x))
        : typeof nodeP === "object" && nodeP.type === "TriplePattern"
        // beside a graph, a pattern is asked of that graph, and only the
        // validator knows which triples those are (ShExValidator.expandGraphs)
        ? graphP !== undefined ? [nodeP]
        : getQuads(nodeP.subject, nodeP.predicate, nodeP.object).map(ShExTerm.rdfJsTerm2Ld)
        : typeof nodeP === "object" && nodeP.type === "Extension"
          ? resolveShapeMapExtension(nodeP.language, nodeP.lexical)
        : [ShExUtil.parsePassedNode(nodeP, loaded.dataMeta[0], someIRInode,
                                 MISC_NODES ? () => true : knownNode, x => x)]; // accept unknown nodes
    let shape: any, shapeLabel: any;

    if (!shapeP && loaded.schema.start) {
      shape = loaded.schema.start;
      shapeLabel = ShExValidator.Start;
      ret.shape = shapeLabel;
    } else {
      // a string is resolved against the schema; none at all is guessed
      // (parsePassedNode falls back to someShape); anything else is already
      // a token like .start
      const found = typeof shapeP === "string" || shapeP === undefined
            ? ShExUtil.parsePassedNode(shapeP, loaded.schemaMeta[0],
				       someShape, knownShape, unknownShape)
            : shapeP;
      if (found === ShExUtil.NotSupplied || found === ShExUtil.UnknownIRI)
        throw Error("shape " + shapeP + " not defined" + optsStr(shapeP, loaded.schema.shapes));
      // shape = { type: "ShapeRef", reference: found };

      shape = found;
      shapeLabel = shapeP;
      if (shapeP === undefined)
        console.log("Guessing shape " + found);
    }

    if (nodes[0] === ShExUtil.NotSupplied)
      throw Error("node not defined and no default found" +
                  ("node-type" in parms ?
                   " looking for type " + nodeTypeP :
                   ""));
    if (!MISC_NODES && nodes[0] === ShExUtil.UnknownIRI) {
      console.warn("node " + nodeP + " not found in data" +
                   optsStr("node" in parms ? nodeP : nodes[0], loaded.data._entities));
      nodes = [nodeP];
    }

    // console.log("runValidator ("+graph+", "+node+", "+schema+", "+shape+")");
    if (nodes[0] === undefined || (shape === undefined && schemaStart === undefined)) {
      const msgs: string[] = [];
      if (nodes[0] === undefined) {
        const subjectNodes = loaded.data.size < 50 ? Object.keys(loaded.data.getQuads(null, null, null).reduce(function (r: any, t: any) { r[t.subject] = t.subject; return r; }, {})) : [];
        msgs.push("No starting node specified" +
                  (subjectNodes.length ?
                   "; try -n with one of:\n" + subjectNodes.map(n => "  " + n + "\n").join("") :
                   "")
                 );
      }
      // Make sure we have a start node.
      if (shape === undefined && !("start" in loaded.schema)) {
        const schemaKeys = (loaded.schema.shapes || []).map((decl: any) => decl.id);
        msgs.push("No shape specified on command line or in ShEx schema" +
                  (schemaKeys.length < 50 ?
                   "; try -s with one of: " + schemaKeys.join(", ") :
                   "")
                 );
      }
      abort(msgs.join("\n"), ExitCode.bad_argument);
    }
    return nodes.map((node: any) => graphP === undefined
                     ? { node: node, shape: shape }
                     : { node: node, shape: shape, graph: graphP });
  }

  // --graph: where the pairs that name no graph start (doc/graphs-tterms.md).
  // It is written the way a shape map writes a graph, so the shape map's
  // parser reads it.
  const startGraph = parms.graph === undefined ? undefined
        : ShapeMap.Parser.construct((loaded.dataMeta[0] || loaded.schemaMeta[0] || {}).base,
                                    loaded.schemaMeta[0] || {}, loaded.dataMeta[0] || {})
            .parse("GRAPH " + parms.graph + " <x>@START")[0].graph;

  const ret: { shape?: any, results?: any } = {};

  // A query map's selectors can expand to the same node more than once; drop
  // repeated (node, shape) pairs, but keep a node paired with each of its shapes.
  const shapeMap = "queryMap" in parms
      ? parms.queryMap.reduce(
        (acc: any, pair: any) => acc.concat(_makeShapeMap(pair.node, pair.shape, null, schemaStart,
                                                          pair.graph === undefined ? startGraph : pair.graph)), []
      ).filter(
        (pair: any, i: number, pairs: any[]) =>
          pairs.findIndex(p => p.node === pair.node && p.shape === pair.shape
                          && JSON.stringify(p.graph) === JSON.stringify(pair.graph)) === i
      )
      : _makeShapeMap(parms.node, parms.shape, parms["node-type"], schemaStart, startGraph);
  if (cmds.verbose) {
    let tz = shapeMap.map((p: any) => { return p.node + " AS " + p.shape; });
    tz = tz.length > 1 ? JSON.stringify(tz) : tz[0];
    let w: string | undefined;
    new ShExCWriter({simplifyParentheses: false }).
      writeSchema(loaded.schema, function (error: any, text: string) {
        if (error) throw error;
        else w = text;
      });
    const shapeIn = shapeMap ? shapeMap + " in" : "";
    console.log("validating " + tz + " over " + loaded.data.size + " triples against " + w);
  }

  ret.results = await runValidator(loaded.data, shapeMap, loaded.schema, options, cmds);
  if (typeof ret.results === 'object' && !("errors" in ret.results)) {
    if (cmds.query || cmds.remainder) {
      ret.results.graph = new N3.Store();

      // Test for .solution because `<S> .` or `<S> {}` will pass with no sollutions.
      // This is analogous to testing for `("referenced" in s)` in a TestedTriple.
      if ("solution" in ret.results)
        ShExUtil.getProofGraph(ret.results.solution, ret.results.graph, N3.DataFactory);
    }
    if (cmds.remainder) {
      const remainder = new N3.Store();
      remainder.addQuads(loaded.data.getQuads());
      ret.results.graph.getQuads().forEach((q: any) => remainder.removeQuad(q));
      ret.results.graph = remainder;
    }
  }
  return ret;

  function optsStr (key: string, dict: any) {
    const r = RegExp(key.substr(key.lastIndexOf("/")).toLowerCase(), "i");
    const opts = Object.keys(dict).reduce(function (ret: string[], k) {
      if (k.match(r))
        ret.push(k);
      return ret;
    }, []);
    return opts.length === 0 ? "" :
      opts.length === 1 ? ": try " + opts[0] :
      ": try one of " + opts.join(" , ");
  }
}

async function loadSchemaAndData (valParms: any, validatorOptions: any, schemaOptions: any, cmds: Cmds) {
  valParms.shexr = valParms.shexr || []; // a manifest's entry or a suite's test may not say
  if (valParms.schemaURL.length > 1 && valParms.dataURL.length === 0) {
    valParms.dataURL = valParms.schemaURL.splice(1); // push all but first into data
  }
  if (valParms.json.length > 1 && valParms.dataURL.length === 0) {
    valParms.dataURL = valParms.json.splice(1); // push all but first into data
  }
  if (!valParms.serve && !valParms["dry-run"]) {
    if (valParms.schemaURL.length === 0 && valParms.json.length === 0 && valParms.shexr.length === 0) abort("No schemaURL specified", ExitCode.bad_argument);
    if (!valParms.diagnose) {
      if (valParms.dataURL.length === 0 && valParms.jsonld.length === 0 && !selectedQueryDbModule(valParms))
        abort("No dataURL specified", ExitCode.bad_argument);
    }
  }

  const errors: { error: any, yylloc: any }[] = [];
  const storeDuplicatesInstance = valParms.diagnose ? new StoreDuplicates() : null;
  const loadOptions = Object.assign(
    {},
    schemaOptions,
    valParms.diagnose
    ? {
      index: true,
      collisionPolicy: storeDuplicatesInstance,
      loadController: new ProgressLoadController(valParms.schemaURL.concat(valParms.json, valParms.shexr)),
      missingReferent: (error: any, yylloc: any) => { errors.push({error, yylloc}); },
      skipCycleCheck: true,
    }
    : {  }
  );

  // a schema written as RDF (-r, or a manifest's Turtle schema) is read by
  // validating its graph against ShExR.shex
  if (valParms.shexr.length > 0)
    loadOptions.graphParser = shexrGraphParser();

  // Loaded schema and data.
  const schemaAndDataP = ShExNode.load(
    {shexc: valParms.schemaURL, json: valParms.json, turtle: valParms.shexr},
    {turtle: valParms.dataURL, jsonld: valParms.jsonld},
    loadOptions, undefined
  );

  // Expected results, if provided.
  const expectedResultsP = !("result" in valParms)
        ? Promise.resolve(undefined)
        : typeof valParms.result === "boolean"
        ? Promise.resolve(valParms.result)
        : ShExNode.GET(valParms.result).then(function (body) {
          return ShExUtil.absolutizeResults(JSON.parse(body.text), body.url);
        })

  // ShapeMap, if provided.
  const shapeMapP = "mapURL" in valParms
        ? ShExNode.GET(valParms.mapURL).then(function (body) {
          return { shapeMapBody: body.text, shapeMapBase: valParms.mapURL };
        })
        : Promise.resolve("queryMap" in valParms
                          ? { shapeMapBody: valParms.queryMap,
                              shapeMapBase: "file://" + Path.resolve(process.cwd()) }
                          : undefined)

  try {
    const [schemaAndData, expectedResults, shapeMap] = await Promise.all([schemaAndDataP, expectedResultsP, shapeMapP])
    /* loadedAndResults is something like: [
         { data: N3Store {…},
           dataMeta: [{
             base: "http://instance.example/",
             mediaType: "text/turtle",
             prefixes: {xsd: "http://www.w3.org/2001/XMLSchema#", …},
             url: "file:///…/shex.js/examples/ClinObs-with-birthdate.ttl"
           }],
           schema: {type: "Schema", …},
           schemaMeta: [{
             base: "http://schema.example/",
             mediaType: "text/shex",
             prefixes: {xsd: "http://www.w3.org/2001/XMLSchema#", …},
             url: "file:///…/shex.js/examples/ClinObs.shex"
           }]
         },
         { type: "ShapeTest", … },
         { shapeMapBody: '{node:"a", shape:"b"}' || "<a>@<b>"
           shapeMapBase: "http://shapeMap.example/"
         }
       ] */

    const queryTracker = valParms.track || valParms.slurp
          ? makeQueryTracker(
            metaToResolver(schemaAndData.schemaMeta[0]),
            metaToResolver(schemaAndData.dataMeta[0]))
          : undefined;
    let provSources: ProvSource[] | null = null;
    if (valParms.provenance) {
      if (selectedQueryDbModule(valParms) || valParms.jsonld.length)
        abort("--provenance requires Turtle data files (-d)", ExitCode.bad_argument);
      // reparse the data with source tracking and validate over THOSE quads,
      // so results' blank node labels align with the provenance index
      const {parseTurtle} = await import("lezer-turtle/emit");
      const store = new N3.Store();
      provSources = await Promise.all(valParms.dataURL.map(async (u: string) => {
        const body = await ShExNode.GET(u);
        const parsed = parseTurtle(body.text, {factory: N3.DataFactory, baseIRI: body.url});
        parsed.quads.forEach((q: any) => store.addQuad(q));
        return {source: body.url, provenance: parsed.provenance, diagnostics: parsed.diagnostics};
      }));
      schemaAndData.data = store;
    }
    schemaAndData.data = (await makeQueryDb(valParms, queryTracker))
      || RdfJsDb(schemaAndData.data, queryTracker);
    if (typeof schemaAndData.data.setSchema === "function")
      schemaAndData.data.setSchema(schemaAndData.schema); // e.g. sparql narrows queries by shape
    if (valParms["sort-quads"]) // opt in to a stable arc order; native order otherwise
      schemaAndData.data = ordered(schemaAndData.data);

    if (valParms.diagnose) {
      const redefined = Object.keys(storeDuplicatesInstance.duplicates);
      process.stdout.write(`Found ${Object.keys(redefined).length} redefinitions, ${errors.length} errors.\n`);
      if (redefined.length > 0) {
        console.log(`${redefined.length} Redefinitions:`);
        redefined.forEach(id => {
          const llocs = storeDuplicatesInstance.duplicates[id];
          console.log('  %s: %d defintions:%s', ShExTerm.shExJsTerm2Turtle(id), llocs.length, llocs.map((yylloc: any) => "\n    " + yyllocToString(yylloc)).join(""));
        });
      }
      if (errors.length > 0)
        console.log(`${errors.length} Errors:\n%s`, errors.map(({error, yylloc}) => `  ${yylloc ? yyllocToString(yylloc) : ""}\n    ${error}`).join("\n"));
      if (valParms["dry-run"]) {
        return redefined.length === 0 && errors.length === 0
          ? ExitCode.dry_run
          : ExitCode.shape_test_fail;
      }
    }

    if (valParms.serve) {
      if (valParms.shape) {
        const index = ShExIndexVisitor.index(schemaAndData.schema);
        function knownShape (label: string) {
          return label in index.shapeExprs;
        }
        const found = ShExUtil.parsePassedNode(valParms.shape, schemaAndData.schemaMeta[0],
                                               null, knownShape, schemaAndData.schema.prefixes);
        if (found === ShExUtil.UnknownIRI)
          console.warn("Warning: could not resolve "+valParms.shape+" with loaded schema");
      }
      runServer(schemaAndData, valParms, validatorOptions, cmds);
    } else {
      if (shapeMap) { // if we loaded a queryMap
        try {
          valParms.queryMap = ShExUtil.absolutizeShapeMap(JSON.parse(shapeMap.shapeMapBody),
                                                     schemaAndData.dataMeta[0].base); // @@ relative to data[0]'s base instead of shapeMap.shapeMapBase -- is that good?
        } catch (e) {
          valParms.queryMap = ShapeMap.Parser.construct(shapeMap.shapeMapBase,
                                                   schemaAndData.schemaMeta[0],
                                                   schemaAndData.dataMeta[0] || {})
            .parse(shapeMap.shapeMapBody);
        }
      }

      const valOpts2 = valParms.slurp
            ? Object.assign({}, {noResults: true}, validatorOptions)
            : validatorOptions;
      const res = (await findNodesAndValidate(schemaAndData, valParms, valOpts2, schemaAndData.schema.start, cmds)).results;
      if (provSources)
        attachProvenance(res, provSources);

      if (cmds["dry-run"])
        return res || ExitCode.dry_run;

      const passed = !("errors" in res);
      // display results and return error codes
      if (expectedResults !== undefined) {
        const match =
              typeof expectedResults === "boolean" && expectedResults !== !passed ||
              JSON.stringify(expectedResults) == JSON.stringify(res);
        if (!valParms.quiet)
          // as a string: console.log hands a boolean to util.inspect, which
          // paints it yellow wherever the environment says colour is wanted
          // (npm sets FORCE_COLOR), and this line is read by whatever ran us
          console.log(String(match));
        return match ? ExitCode.val_match_pass : ExitCode.val_match_fail;
      } else {
        if (res.graph) {
          const wr = new N3.Writer({ prefixes: schemaAndData.dataMeta[0].prefixes || {} });
          wr.addQuads(res.graph.getQuads());
          let text: string | null = null;
          wr.end((error: any, results: any) => {
            if (error)
              throw error;
            text = ""
              + (res.solutions || [res]).map(
                (r2: any) =>
                  "# <" + r2.node + ">@<" + r2.shape + ">\n").join('')
              + results.trim();
          });
          delete res.graph;
          if (text)
            console.log(text);
          else
            console.log(JSON.stringify(res, null, "  "));
          return passed ? ExitCode.graph_match_pass : ExitCode.graph_match_fail;
        } else if (!valParms.quiet && !valParms.slurp) {
          console.log(
            cmds["human"]
              ? passed
              // a query map extension, or a triple pattern, yields a node
              // per match rather than the one node -n names
              ? (res.solutions || [res]).map((s: any) => `${s.node}@${s.shape}`).join("\n")
              // lines, not an array literal; the schema's own prefixes so a
              // quoted fragment reads as the schema spells it
              : ShExUtil.errsToSimple(
                res, (schemaAndData.schemaMeta[0] || {}).prefixes,
                {explain: cmds.explain as "both" | "repairs" | "errors" | undefined}).join("\n")
              : JSON.stringify(res, null, "  ")
          );
          return passed ? ExitCode.shape_test_pass : ExitCode.shape_test_fail;
        }
      }
    }
  } catch (e: any) {
    let exitCode: number;
    if (e instanceof TermError) {
      exitCode = ExitCode.term_not_found;
      console.error("Term argument error:", e.message);
    } else if (e instanceof ShExNode.WebError) {
      exitCode = ExitCode.resource_not_found;
      console.error("Resource error:", e.message);
    } else if (e instanceof Error) {
      if ("origError" in e && e.origError) {
        e = e.origError;
      }
      exitCode = e.code === "ENOENT"
        ? ExitCode.file_not_found
        : ExitCode.unspecified_error;
      console.error(e.stack);
    } else {
      exitCode = ExitCode.unspecified_error;
      console.error("Aborting:", e);
      e = Error(e);
    }
    return exitCode;
  };

  function makeQueryTracker (schemaMeta: any, dataMeta: any): DbQueryTracker {
    if (valParms.slurp) {
      console.log(Object.keys(dataMeta.meta.prefixes).map(
        prefix => `PREFIX ${prefix}: <${dataMeta.meta.prefixes[prefix]}>\n`
      ).join(""));
    }
    return {
      start: function (isOut, term, shapeLabel) {
        if (valParms.track) {
          var node = rdflib_termToLex(term, dataMeta);
          var shape = rdflib_termToLex(shapeLabel, schemaMeta);
          var slurpStatus = (isOut ? "←" : "→") + " " + node + "@" + shape;
          process.stdout.write("# " + slurpStatus);
        }
      },
      end: function (triples, time) {
        if (valParms.track)
          process.stdout.write(" " + triples.length + " triples (" + time + " μs)\n");
        if (valParms.slurp) {
          const wr = new N3.Writer({ prefixes: dataMeta.meta.prefixes || {} });
          wr.addQuads(triples);
          wr.end((error: any, results: any) => {
            if (error)
              console.warn(error.replace(/^/mg, "# "));
            else
              console.log(results.replace(/^(@prefix [^:]*: *<[^>]*> *.\n)*\n*/g, ''));
          });
        }
      }
    }
  }

  function metaToResolver (meta: any) {
    return meta
      ? { _base: meta.url, _basePath: meta.url, meta: {prefixes: meta.prefixes} }
      : {url: "foo:bar", prefixes: {}} ;
  }
}

/* attachProvenance - decorate every TestedTriple in a validation result with
 * the source ranges of its utterances, looked up by canonical quad value in
 * the per-file provenance indexes built when --provenance re-parsed the data.
 */
function attachProvenance (result: any, provSources: ProvSource[]) {
  walk(result);
  function walk (node: any) {
    if (Array.isArray(node))
      return node.forEach(walk);
    if (node === null || typeof node !== "object")
      return;
    if (node.type === "TestedTriple" && "subject" in node) {
      const quad = N3.DataFactory.quad(ShExTerm.ld2RdfJsTerm(node.subject),
                                       ShExTerm.ld2RdfJsTerm(node.predicate),
                                       ShExTerm.ld2RdfJsTerm(node.object));
      const utterances = provSources.flatMap(
        ({source, provenance}) => provenance.get(quad).map(
          (utt: any) => ({source,
                   subject: utt.subject, predicate: utt.predicate, object: utt.object})));
      if (utterances.length > 0)
        node.provenance = utterances;
    }
    Object.values(node).forEach(walk);
  }
}

function rdflib_termToLex (node: any, resolver: any) {
  if (typeof node === "object") {
    let ret = node.value
        .replace(/"/g, "\\\"")
        .replace(/\r/g, "\\r")
        .replace(/\n/g, "\\n")
        .replace(/\t/g, "\\t");
    ret = "\"" + ret + "\"";
    if ("language" in node)
      ret = ret + "@" + node.language;
    if ("datatype" in node)
      ret = ret + "^^" + rdflib_termToLex(node.datatype, resolver);
    return ret;
  }
  if (node.startsWith("_:"))
    return node;
  if (node === "http://www.w3.org/1999/02/22-rdf-syntax-ns#type")
    return "a";
  if (node === ShExValidator.Start)
    return START_SHAPE_LABEL;
  if (node === resolver._base)
    return "<>";
  if (node.indexOf(resolver._base) === 0/* &&
                                           ['#', '?'].indexOf(node.substr(resolver._base.length)) !== -1 */)
    return "<" + node.substr(resolver._base.length) + ">";
  if (node.indexOf(resolver._basePath) === 0 &&
      ['#', '?', '/', '\\'].indexOf(node.substr(resolver._basePath.length)) === -1)
    return "<" + node.substr(resolver._basePath.length) + ">";
  return new N3.Writer({ prefixes:resolver.meta.prefixes || {} })._encodeObject(N3.DataFactory.namedNode(node));
}

function getInvocation (parms: any) {
  function shortenFile (u: string) {
    const m = u.match(/file:\/\/(\/.*)$/);
    if (m)
      u = Path.relative(process.cwd(), m[1]);
    return "'"+u+"'";
  }
  function shexFileArg (u: string) { return u ? "-x "+shortenFile(u) : ''; }
  function jsonFileArg (u: string) { return u ? "-j "+shortenFile(u) : ''; }
  function shexrFileArg (u: string) { return u ? "-r "+shortenFile(u) : ''; }
  function dataFileArg (u: string) { return u ? "-d "+shortenFile(u) : ''; }
  function jsonldFileArg (u: string) { return u ? "-l "+shortenFile(u) : ''; }
  const res = [Path.relative(process.cwd(), Argv1),
             parms.schemaURL.map(shexFileArg).join(' '),
             parms.json.map(jsonFileArg).concat((parms.shexr || []).map(shexrFileArg)).join(' '),
             parms.dataURL.map(dataFileArg).join(' '),
             parms.jsonld.map(jsonldFileArg).join(' '),
             parms.shape ? "-s " + parms.shape : '',
             parms.node ? "-n " + parms.node : '',
             parms.mapURL ? "-M " + parms.mapURL : '',
             parms.queryMap ? "-m " + parms.queryMap : ''
            ];
  if ("options" in parms)
    Object.keys(parms.options).forEach(k => { // e.g. --regex-module eval-simple-1err
      res.push("--" + k.replace(/([A-Z])/g, function (c) {
        return "-" + c.toLowerCase();
      }) + " " + parms.options[k]);
    });
  if ("result" in parms)
    res.push("--result " + // results are booleans or filenames
             (typeof parms.result === "string" ?
              shortenFile(parms.result) :
              parms.result));
  return res.join(' ');
}

/* queueTests - take a structure like
[ { json: [],
    validatorOptions: {},
    schemaURL: [ 'file:///tmp/t/t.shex' ],
    shape: 'http://www.w3.org/fhir-rdf-shapes/MedicationOrder',
    dataURL: [ 'file:///tmp/t/t.ttl' ],
    node: 'file:///tmp/t/MedicationOrder/12345-67' } ]
and some constructor args like {or: "someOf", coverage: "exhaustive"}
*/
async function queueTests (tests: any[], cmds: Cmds) {
  const results = await Promise.all(tests.map(function (test) {
    // run each test and return the result (0 or 2, so far)
    if (cmds.invocation) {
      console.log(getInvocation(test));
    }
    if ("regexModule" in test.validatorOptions)
      test.validatorOptions.regexModule = getRegexModule(cmds["regexModule"]);
    const schemaOptions = Object.assign({}, SchemaOptions, test.schemaOptions || {});
    return loadSchemaAndData(test, test.validatorOptions, schemaOptions, cmds);
  }))
  // exit with a 0 if all returned 0, else hightest (worst) ExitCode.x code.
  return results.reduce(function (worst: number, result: number) {
    return worst < result ? result : worst;
  }, 0);
}

async function runValidator (db: any, shapeMap: any, schema: any, options: any, cmds: Cmds) {
  // prepare validator
  const validator = new ShExValidator(schema, db, options);
  const extensions = ShExNode.loadExtensions(cmds.extension);
  // An extension that initializes asynchronously (extension-wasi loads wabt)
  // exports ready(); it must settle before the first action is dispatched.
  await Promise.all(Object.values(extensions).map((ext: any) =>
    typeof ext.ready === "function" ? ext.ready() : undefined));
  Object.keys(extensions).forEach(function (ext) {
    extensions[ext].register(validator, {ShExTerm});
  });
  // An extension whose actions answer with promises (extension-shacl-sparql asks
  // a query engine) says so, and gets the resumable driver that waits for
  // them.  Everything else keeps the synchronous one, which costs nothing
  // per node.
  const asynchronous = Object.values(extensions).some((ext: any) => ext.asynchronous === true);
  const validate = async (map: any) => asynchronous
        ? validator.validateShapeMapAsync(map)
        : validator.validateShapeMap(map);

  if (cmds["dry-run"])
    return 0;

  // run validator
  const res = cmds.grep
      ? await grep(shapeMap)
      : resultMapToShapeExprTest(await validate(shapeMap));

  Object.keys(extensions).forEach(function (ext) {
    extensions[ext].done(validator);
  });

  // display results
  if (cmds.exec) {
    /* example usage:
       ./bin/validate -x test/Map/BPFHIR.shex -d test/Map/BPFHIR.ttl -n tag:BPfhir123 -e '
       return require("@shexjs/node").load({shexc: ["test/Map/BPunitsDAM.shex"]}, null).
       then(function (loaded) {
       const db = require("@shexjs/extension-map").materializer(loaded.schema).
       materialize(validator.semActHandler.results["http://shex.io/extensions/Map/#"], "tag:b0").
       getQuads(null, null, null);
       const w = require("n3").Writer({ prefixes: { map: "http://shex.io/extensions/Map/#" } });
       w.addTriples(db); w.end(function (error, result) { console.log(result); });
       });'
    */
    // parenthesized: a bare `function (validator) {…}` is a statement, and a
    // function statement needs a name, so --exec always failed with a SyntaxError
    return eval("(function (validator) {\n" + cmds.exec + "\n})")(validator);
  } else {
    if (!cmds.quiet)
      if ("errors" in res && Object.keys(validator.semActHandler.results).length) {
        res.semActResults = validator.semActHandler.results;
      }
    return res;
  }

  async function grep (fixedMap: any): Promise<any> {
    let passes: any[] = [];
    for (const row of fixedMap) {
      if (cmds.verbose)
        process.stdout.write('checking ' + JSON.stringify(row))
      const res = resultMapToShapeExprTest(await validate([row]));
      if (cmds.verbose)
        process.stdout.write(' -> ' + !('errors' in res) + "\n")
      if (!("errors" in res))
        passes = passes.concat(cmds.list ? row.node : res);
    }
    return cmds.list
      ? passes
    :passes.length > 1
      ? { type: "SolutionList", solutions: passes }
    : passes.length === 1
      ? passes[0]
      : {};
  }
}

async function loadRDFmanifest (cmds: Cmds) {

  // from a manifest supplied on the command line
  const mf = "http://www.w3.org/2001/sw/DataAccess/tests/test-manifest#"; // mf: namespace in the manifest file.
  const sht = "http://www.w3.org/ns/shacl/test-suite#";
  try {
    const loaded = await ShExNode.load(
      null, // no schema
      {turtle: cmds["turtle-manifest"] || [], jsonld: cmds["jsonld-manifest"] || []},
      SchemaOptions, undefined
    );
    const manifestUrl = ((cmds["turtle-manifest"] || []).concat(cmds["jsonld-manifest"] || []))[0];
    if (loaded.data.getQuads(null, mf+"action", null).length === 0) {
      // not the test-suite format: an examples manifest as RDF (the graph
      // tools/yamlld-to-nested-turtle.js writes), read back by predicate
      const entries = await Manifest.entriesFromGraph(loaded.data, {loadContext});
      return await runExampleEntries(entries, urlOf(manifestUrl), cmds);
    }
    const testNodes = cmds["test-name"].length ?
        cmds["test-name"].reduce((ret: any[], testName) => {
          const pattern = RegExp(testName);
          loaded.data.getQuads(null, mf+"name", null).filter(function (triple: any) {
            if (triple.object.value.match(pattern))
              ret.push(triple.subject);
          });
          return ret;
        }, []) :
        loaded.data.getQuads(null, mf+"action", null).map(function (t: any) {
          return t.subject;
        });
    const tests = testNodes.map(function (subject: any) {
      const action = loaded.data.getQuads(subject, mf+"action", null)[0].object;
      const validatorOptions = Object.assign({}, ValidatorOptions);
      const schemaOptions = Object.assign({}, SchemaOptions);
      const traits = loaded.data.getQuads(subject, sht+"trait", null);
      traits.forEach(function (t: any) {
        let tStr = t.object.value.substr(sht.length);
        tStr = tStr.substr(0, 1).toLowerCase() + tStr.substr(1);
        if (tStr in TraitToOption)
          validatorOptions[TraitToOption[tStr]] = tStr;
      });

      return [["schema", "schemaURL", true ],
              ["shape" , "shape"    , false],
              ["data"  , "dataURL"  , true ],
              ["focus" , "node"     , false],
              ["map"   , "mapURL"   , false]].reduce(function (ret: any, elt: any) {
                // Command like arguments override *each* manifest entry.
                if (cmds[elt[1]] &&
                    !(Array.isArray(cmds[elt[1]]) && cmds[elt[1]].length === 0)) {
                  ret[elt[1]] = cmds[elt[1]];
                } else {
                  const m = loaded.data.getQuads(action, sht+elt[0], null);
                  if (m.length > 0) {
                    const v = ShExTerm.rdfJsTerm2Ld(m[0].object);
                    ret[elt[1]] = elt[2] ? [v] : v;
                  }
                }
                return ret;
              }, {json: [], jsonld: [],
                  validatorOptions: validatorOptions,
                  schemaOptions: schemaOptions}); // @@ no way to specify jsonld in manifest
    });
    return queueTests(tests, cmds);
  } catch (e: any) {
    console.error("failed to load manifest file \"" +
                  ((cmds["turtle-manifest"] || []).concat(cmds["jsonld-manifest"] || [])) +
                  "\":", e, e.stack);
    return ExitCode.manifest_not_found;
  }
}

function injectCertainCommandLineArgs (run: any, cmds: Cmds) {
  const ret = Object.assign({}, run);
  if ("quiet" in cmds)
    ret.quiet = cmds.quiet;
  return ret;
}

function relUrlOrFile (rel: string, base: string) {
  if (rel.match(/^[a-z]+:\/\//))
    return rel; // already absolute (an RDF manifest's resolved IRIs)
  if (base.match(/^[a-z]+:\/\//))
    return new URL(rel, base).href;
  return Path.join(base, base.endsWith('/') ? '.' : '..', rel);
}

/** a manifest's location as a URL, for resolving what it refers to */
function urlOf (fileOrUrl: string): string {
  return fileOrUrl.match(/^[a-z]+:\/\//) ? fileOrUrl : Url.pathToFileURL(Path.resolve(fileOrUrl)).href;
}

/** "does this URL name a resource?" -- @shexjs/manifest's probe, which
 * settles whether an entry's `schema` (or data, queryMap, overlay) is a
 * reference to rename `schemaURL` or the document's own text */
async function resourceExists (url: string): Promise<boolean> {
  try {
    await ShExNode.GET(url);
    return true;
  } catch (e) {
    return false;
  }
}

/** a context document by URL, for @shexjs/manifest's graph reader to
 * spell a vocabulary's attributes the way its YAML writes them: the known
 * roll-up first, then fetched */
async function loadContext (url: string): Promise<any> {
  return Manifest.loadContext(url, async (u: string) => (await ShExNode.GET(u)).text);
}

const arrayOf = (v: any): any[] => Array.isArray(v) ? v : [v];

/** run an examples manifest's entries (the shape @shexjs/manifest gives,
 * whether the manifest was YAML, JSON or RDF): each becomes a validation
 * like a command line's, documents named by `x` as text and by `xURL` by
 * reference, resolved against the manifest */
async function runExampleEntries (d: any[], manifestUrl: string, cmds: Cmds) {
  d = d.map((x: any) => injectCertainCommandLineArgs(x, cmds));

  if (cmds["test-name"].length) // Include only tests listed in --test-name.
    d = d.filter(function (elt: any) {
      return cmds["test-name"].reduce(function (ret: any, n) {
        const pattern = RegExp(n);
        const name = "name" in elt
              ? elt.name
              : "".concat(elt.schemaLabel || '', '/', elt.dataLabel || '');
        return ret || name.match(pattern);
      }, false);
    });

  for (const elt of d) {
    // change .shex as found in test manifest to .schema as found in demo manifests
    if ("shex" in elt) {
      elt["schema"] = elt["shex"]
      delete elt["shex"];
    }
    if ("queryMapURL" in elt) {
      elt["mapURL"] = elt["queryMapURL"]
      delete elt["queryMapURL"];
    }

    // x holds a document's text and xURL says where it is; @shexjs/manifest
    // has settled which is which (probing, for an old manifest that wrote a
    // URL under x).  Both become the URL list the validator takes, text as
    // {text, url: the manifest}.
    for (const pair of [{text: "schema", asUrl: "schemaURL"},
                        {text: "data"  , asUrl: "dataURL"  }]) {
      const texts: string[] = pair.text in elt ? arrayOf(elt[pair.text]) : [];
      const urls: string[] = pair.asUrl in elt ? arrayOf(elt[pair.asUrl]) : [];
      delete elt[pair.text];
      // a reference without an extension (the conformance suite's
      // `../schemas/1dot`) is read in the first of its representations that
      // is there: .shex, .json, .ttl, in that order
      let found: string[] = await Promise.all(urls.map(async (u: string) =>
        Manifest.representations(u).length > 1
          ? (await Manifest.resolveRepresentation(u, resourceExists, manifestUrl)) || u
          : u));
      if (pair.text === "schema") {
        // a ShExJ representation is loaded as the schema's JSON
        const json = found.filter(u => /\.json$/.test(u));
        if (json.length)
          elt.json = arrayOf(elt.json || []).concat(json);
        found = found.filter(u => !/\.json$/.test(u));
        // a Turtle one as ShExR -- the schema may be one node, named by a
        // fragment, of a document that is also the manifest and the data
        const turtle = found.filter(u => /\.ttl(#.*)?$/.test(u));
        if (turtle.length)
          elt.shexr = arrayOf(elt.shexr || []).concat(turtle.map(u => relUrlOrFile(u, manifestUrl)));
        found = found.filter(u => !turtle.includes(u));
      }
      elt[pair.asUrl] = (texts.map(text => ({ text, url: manifestUrl })) as any[])
        .concat(found.map(u => relUrlOrFile(u, manifestUrl)));
    }
    // ShExJ and JSON-LD, which nothing probes: text if it has whitespace or
    // a bracket, else a reference
    ["json", "jsonld"].forEach(key => {
      elt[key] = key in elt
        ? arrayOf(elt[key]).map((text: string) => /[ <>]/.test(text) ? { text, url: manifestUrl } : relUrlOrFile(text, manifestUrl))
        : [];
    });

    // Command like arguments override *each* manifest entry.
    ["node", "shape", "queryMap", "mapURL"].forEach(function (attr) {
      if (attr in cmds)
        elt[attr] = cmds[attr];
    });

    // Resolve URL parameters.
    ["mapURL"].forEach(function (attr) {
      if (attr in elt) {
        elt[attr] = relUrlOrFile(elt[attr], manifestUrl)
      }
    });

    elt.schemaOptions = Object.assign({}, SchemaOptions);
    if ("options" in elt) {
      elt.validatorOptions = elt.options;
      delete elt.options;
    } else
      elt.validatorOptions = ValidatorOptions;
    if ("result" in elt && elt.result !== null && typeof elt.result !== "boolean")
      elt.result = relUrlOrFile(elt.result, manifestUrl);
  }
  return await queueTests(d, cmds);
}

function loadJSONmanifest (jsonManifests: string[], parser: (text: string) => any, cmds: Cmds) {
  return jsonManifests.map(async function (jm) {
    let [curAct, errorCode]: [string, number] = ["load", ExitCode.manifest_not_found];
    try {
      const p = await ShExNode.GET(jm);
      [curAct, errorCode] = ["process", ExitCode.manifest_error];
      let d = parser(p.text);

        // normalize the input
        if (!Array.isArray(d) && "@graph" in d) { // Extract from the JSON-LD manifest format.
          d = d["@graph"][0].entries.map(function (t: any) {
            const options = Object.assign({}, ValidatorOptions);
            (t.trait || []).forEach(function (tStr: string) {
              tStr = tStr.substr(0, 1).toLowerCase() + tStr.substr(1);
              if (tStr in TraitToOption)
                options[TraitToOption[tStr]] = tStr;
            });
            return Object.assign(
              { name: t.name,
                schemaURL: t.action.schema,
                dataURL: t.action.data,
                options: options },
              "shape" in t.action ? {shape: t.action.shape} : {},
              "focus" in t.action ? {node: t.action.focus} : {},
              "map" in t.action ? {queryMap: t.action.map} : {}
            );
          });
        } else {
          // an examples manifest: @shexjs/manifest brings whatever was deployed
          // (the classic list, one entry, a test manifest's `shex`) up to the
          // canonical YAML-LD form, settles x/xURL, and reads it -- plainly
          // when that is its JSON-LD reading, through jsonld when it is not --
          // into flat entries with the scopes flattened and plugins collected
          d = await Manifest.readJson(d, {
            base: urlOf(p.url), probe: resourceExists, loadContext,
            jsonld: async () => require("jsonld"), // only for a document that is JSON-LD but not framed
          });
        }
        return await runExampleEntries(d, urlOf(p.url), cmds);
    } catch (e: any) {
      console.error(`failed to ${curAct} json manifest: ` + (e.stack || e));
      return errorCode;
    }
  });
}

function loadCommandLine (cmds: Cmds) {

  // Set implicit commands
  if ("result" in cmds) { // "true" and "false" are reserved.
    if (cmds.result === "true") cmds.result = true;
    else if (cmds.result === "false") cmds.result = false;
  }
  if ("slurp-all" in cmds)
    cmds.slurp = "true";

  if (cmds.invocation) {
    console.log(getInvocation(cmds));
  }
  if ("regex-module" in cmds) {
    if (cmds["regex-module"] === "?") {
      // "--regex-module ?" lists the known regular expression modules.
      KNOWN_REGEX_MODULES.forEach(pkg => {
        const m = require(pkg).RegexpModule;
        console.log("  --regex-module " + m.name + " -- " + m.description);
      });
      return Promise.resolve(0);
    } else {
      ValidatorOptions.regexModule = getRegexModule(cmds["regex-module"]);
    }
  }
  const schemaOptions = Object.assign({}, SchemaOptions);
  if (cmds.skipCycleCheck)
    schemaOptions.skipCycleCheck = true;
  return loadSchemaAndData(cmds, ValidatorOptions, schemaOptions, cmds);
}

class FileCache {
  seen: { [path: string]: Promise<string> };

  constructor () { this.seen = {}; }

  async read (path: string) {
    if (!(path in this.seen))
      this.seen[path] = Fs.promises.readFile(Path.resolve(__dirname, path), "utf8");
    return this.seen[path];
  }
}

function runServer (serverLoaded: any, serverParms: any, serverOptions: any, cmds: Cmds) {
  const app       = new (require("koa"))();
  const {koaBody} = require("koa-body");
  const log: typeof console.log = serverParms.quiet ? () => undefined : console.log;
  const fileCache = new FileCache();
  let serverUrl: URL;
  try {
    serverUrl = new URL(serverParms.serve);
  } catch (e) {
    throw Error(`Unable to parse requested server URL "${serverParms.serve}"`)
  }
  const requestedPort = serverUrl.port === '' ? 80 : serverUrl.port;

  let stopAfter = serverParms["serve-n"];
  if (stopAfter === undefined || stopAfter === -1)
    stopAfter = Infinity;

  const parsedMethods = ["GET", "POST"];

  const server = app.use(koaBody({
    parsedMethods,
    multipart: true,
    // formLimit: "64 kb",
    formidable: {
      uploadDir: Path.resolve(__dirname, "../rest/uploads")
    }
  })).use(koaHandler).listen(requestedPort);
  const serverAddress = server.address();
  if (!serverAddress) {
    const suggestion = serverUrl.port === ''
          ? ` Try adding a port (> 1024) like http://${serverUrl.hostname}:1234${serverUrl.pathname}`:
          Number(serverUrl.port) < 1024 ?
          ' Try a port > 1023'
          : '';
    throw Error(`Unable to bind port ${serverUrl.port || 80}.${suggestion}`);
  }

  const rootUrl = new URL(`http://${serverUrl.hostname}:${serverAddress.port}/`);
  const baseUrl = new URL(serverUrl.pathname, rootUrl)

  if (serverParms.terse) {
    log('host: %s port: %s', serverUrl.hostname, serverAddress.port);
  } else {
      log('Web interface: <%s>', baseUrl.href);
    if (baseUrl.pathname !== '/')
      log('HTML interface: <%s>', rootUrl.href);
    log();
    log('Test with a supplied schema and data:');
    log(`  curl -i %s \\
    -F "schema=@./node_modules/shex-examples/IssueSchema.shex" \\
    -F "shape=#IssueShape" \\
    -F "data=@./node_modules/shex-examples/Issue1.ttl" \\
    -F "node=#Issue1"`, baseUrl.href);
    log('or preload the schema and just supply the data:');
    log(`  %s \\
    -x ./node_modules/shex-examples/IssueSchema.shex \\
    -s \'#IssueShape\' \\
    -S `, Argv1, serverParms.serve);
    log('and pass only the data parameters:');
    log(`  curl -i %s \\
    -F "data=@./node_modules/shex-examples/Issue1.ttl" \\
    -F "node=#Issue1"`, baseUrl.href);
    log('Note that shape and node can be relative or prefixed URLs.');
    log();
    log('Press CTRL+C to stop...');
  }

  async function koaHandler (ctx: any, next: () => Promise<void>) {
    switch (new URL(ctx.originalUrl, "http://a.example").pathname) {
    case serverUrl.pathname:
      await serveKoaValidationRequest(ctx);
      await next;
      break;
    case "/":
      ctx.body = await fileCache.read("../rest/index.html");
      ctx.type = 'text/html'
      break;
    default:
      ctx.status = 404;
      ctx.body = `failed to ${ctx.method} ${ctx.request.url}\n`
      ctx.type = 'text/plain';
    }
    log(`${ctx.ips.length > 0 ? ctx.ips[ctx.ips.length - 1] : ctx.ip}: ${ctx.method} ${ctx.request.url} ${ctx.status} ${ctx.type} ${ctx.length}`);
    if (!--stopAfter)
      server.close();
  }

  async function serveKoaValidationRequest (ctx: any) {
      const parms: ServerParms = {
        schema: { type: "Schema" }, shape:undefined, schemaMeta: [],
        data: new N3.Store(), node:undefined, dataMeta: [], nodeType:undefined
      };
      if (parsedMethods.indexOf(ctx.request.method) === -1)
        ctx.throw(500, `only supports ${parsedMethods.join(', ')} now`);

      const unlinkMe = await Promise.all(Object.keys(ctx.request.files || []).reduce((acc: any[], key) => {
        let fz = ctx.request.files[key];
        if (!Array.isArray(fz))
          fz = [fz];
        return acc.concat(fz.map(
          async (file: any) => {
            const url = new URL(file.originalFilename, baseUrl);
            const text = await Fs.promises.readFile(file.filepath, "utf8");
            await mergeParm(parms, key, text, url, file.type);
            return {key, text, url, file}; // only really need file.path; rest for debugging
          }
        ))
      }, []))

      try {
        for (let key of ['query', 'body'])
          // e.g. schema, shape, data, node, ...
          for (let param in ctx.request[key])
            await mergeParm(parms, param, ctx.request[key][param], baseUrl, null);

        // Default to serverLoaded (data loaded with server).
        (['schema', 'data']).forEach(
          key => {
            if (parms[key + "Meta"].length === 0) {
              if (serverLoaded[key + "Meta"].length > 0) {
                parms[key] = serverLoaded[key];
                parms[key + "Meta"] = serverLoaded[key + "Meta"];
              } else {
                throw makeError(`No ${key} specified.`, 400);
              }
            }
          });

        if (parms['queryMap']) { // if we loaded a queryMap
          try {
            // try parsing as JSON
            parms.queryMap = ShExUtil.absolutizeShapeMap(JSON.parse(parms['queryMap']),
                                                            baseUrl.href);
          } catch (e) {
            // try parsing as ShapeMap string
            const schemaMeta = parms.schemaMeta.length > 0
                  ? parms.schemaMeta[0]
                  : { base: baseUrl.href, prefixes: {} };
            const dataMeta = parms.dataMeta.length > 0
                  ? parms.dataMeta[0]
                  : { base: baseUrl.href, prefixes: {} };
            parms.queryMap = ShapeMap.Parser.construct(baseUrl.href, schemaMeta, dataMeta)
              .parse(parms['queryMap']);
          }
        } else { // else look for node and shape
          (['node', 'shape']).forEach(
            key => {
              if (!parms[key]) {
                if (key in serverParms)
                  parms[key] = serverParms[key];
                else
                  throw makeError(`No ${key} specified.`, 400);
              }
            }
          )
        }

        let options = serverOptions;
        if ("regex-module" in parms)
          options = extend(options, {
            regexModule: getRegexModule(parms["regex-module"])
          });

        // Wrap in RdfJsDb for neighborhood-api.
        if (!("getNeighborhood" in parms.data)) // !! clean up db chaos
          parms.data = RdfJsDb(parms.data);
        let result: any = await findNodesAndValidate(parms, parms, options, parms.schema.start, cmds);

        if ("results" in result)
          result = result.results; // otherwise just report the invoked parms.

        if (ctx.request.body.output === "html") {
          ctx.body = populateTemplate(
            await fileCache.read("../rest/validate.template"),
            Object.assign({}, parms,
                          {result: JSON.stringify(result, null, 2)}
                         )
          );
          ctx.type = 'text/html'
        } else if (parms['report'] === "boolean") {
          ctx.body = !('errors' in result); // passed if there were no errors
          ctx.type = 'application/json'
        } else {
          ctx.body = JSON.stringify(result, null, 2)+"\n";
          ctx.type = 'application/json'
        }

      } catch (e: any) {
        const stack = typeof e === "object" && "stack" in e ? e.stack : e;
        const msg = typeof e === "object" && "message" in e ? e.message : e;
        console.warn(stack);
        ctx.body = {
          type: "ParsingError",
          errors: [msg]
        };
        ctx.type = 'application/json'
        ctx.status = "status" in e ? e.status : 500;
      }

    unlinkMe.forEach(x => Fs.unlinkSync(x.file.filepath));
  }
}

function populateTemplate (templateStr: string, vars: { [name: string]: any }) {
  return Object.keys(vars).reduce((r, p) => {
    return r.replace("["+p+"]", vars[p]);
  }, templateStr)
}

async function mergeParm (parms: ServerParms, parm: string, text: string, url: URL, _type: any) {
  switch (parm) {
  case "schema":
    let part: any = null;
    const prefixes = {};
    try {
      part = JSON.parse(text);
    } catch (e) {
      const parser = ShExParser.construct(url.href, prefixes);
      part = parser.parse(text/*, base, opts, filename*/);
    }
    const left = { schema: parms.schema, schemaMeta: parms.schemaMeta[0] };
    const right = { schema: part, schemaMeta: {
      url: url.href, importers: [], base: url.href, prefixes
    } };
    new ShExMerger(left, right, true, true).merge();
    parms.schemaMeta.push({prefixes, base: url.href})
    break;
  case "data":
    const tpz = await new Promise((resolve, reject) => {
      const parser = new N3.Parser({ baseIRI: url.href });
      parser.parse(text, function (error: any, quad: any, prefixes: any) {
        if (error) {
          error.message = 'Error parsing data: ' + error.message;
          if (text.indexOf("\n") === -1)
            error.message += "\n  did you send a filename instead of a file?";
          reject(error);
        }
        if (quad)
          parms.data.addQuad(quad);
        else
          resolve(prefixes);
      });
    })
    parms.dataMeta.push({prefixes: tpz, base: url.href})
    break;
  default:
    // These have no merge semantics so just overwrite.
    // node and shape will be evaluated as relative URLs in findNodesAndValidate.
    parms[parm] = text;
  }
}

function makeError (msg: string, status: number) {
  const ret: Error & { status?: number } = Error(msg);
  ret.status = status;
  return ret;
}

function getRegexModule (module: any) {
  if (module) {
    try {
      return require(module).RegexpModule;
    } catch (e1) {
      try {
        // the short form: "eval-simple-1err" names @shexjs/eval-simple-1err
        return require("@shexjs/" + module).RegexpModule;
      } catch (e2) {
        throw e1;
      }
    }
  }
}

function extend (base: any, ...args: any[]) {
  if (!base) base = {};
  for (let i = 0, l = args.length, arg: any; i < l && (arg = args[i] || {}); i++)
    for (let name in arg)
      base[name] = arg[name];
  return base;
}
