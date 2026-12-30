/**
 * @shexjs/extension-wasi — the generic WASI semantic-action extension
 * <http://shex.io/extensions/WASI/>.
 *
 * Where the Test extension <http://shex.io/extensions/Test/> interprets a
 * tiny fixed grammar (print/fail), this extension's semantic-action code IS A
 * PROGRAM in WebAssembly Text (WAT): either a complete WASI command module
 * (code beginning with "(module"), or — the common, compact form — a list of
 * module fields completed by the library prelude (lib/prelude.wat), which
 * supplies the WASI imports, memory, argv loading and print helpers
 * ($put/$println, $put_s/p/o/n, $println_s/p/o/n, $fail) and calls the
 * author's (func $main …).  Each invocation compiles (cached) and runs the
 * module under wasi_snapshot_preview1 with the evaluation context passed as
 * WASI argv:
 *
 *   argv[0] = "http://shex.io/extensions/WASI/"
 *   argv[1..] = one "<letter>=<value>" per in-scope binding:
 *       s=, p=, o=   the matched triple's terms (TripleConstraint ctx)
 *       n=           the focus node (Shape and NodeConstraint ctx)
 *     (startActs run with no bindings.)
 *
 * A start action whose fields declare no $main is the schema's own library:
 * it runs nothing, and its fields are composed -- after the prelude -- into
 * every later action of the validation, so a constraint can call a function
 * the schema declared once.  A start action with $main still runs once as
 * its own program; a standalone (module ...) ignores the library along with
 * the prelude.
 *
 * Term values are serialized as in the Test extension: a term's `.value`,
 * except literals with a non-xsd:string datatype, which appear in Turtle
 * form (`"1"^^http://www.w3.org/2001/XMLSchema#integer`).
 *
 * Whatever the module writes to WASI fd 1 is collected: each
 * newline-terminated line (plus any unterminated tail at exit) is appended
 * to validator.semActHandler.results["http://shex.io/extensions/WASI/"].
 *
 * The module's exit status is the verdict:
 *   0        success
 *   1        SemActFailure (validation treats the action as failed; lines
 *            printed before exiting are still recorded, like Test's fail())
 *   2 and up invocation error (the extension throws), e.g. a module may
 *            exit(2) when a binding it needs is absent
 * A trap or a WAT compilation error is also an invocation error.
 *
 * Because ShExC code blocks escape `%` and `\` (as `\%` and `\\`), WAT
 * embedded in a schema doubles every backslash (`\n` in a WAT string is
 * written `\\n`).  The parser hands this module the unescaped text.
 *
 * WAT compilation uses the wabt toolchain, whose WebAssembly build
 * initializes asynchronously: call `await module.ready()` once before
 * validating (dispatch throws a descriptive error otherwise).
 *
 * The WASI host is chosen like @shexjs/extension-wasi-test:
 *   - "shim" (default): a self-contained implementation of the five calls a
 *     command module needs (args_sizes_get, args_get, fd_write, proc_exit,
 *     environ_sizes_get/environ_get), capturing fd 1 in memory;
 *   - "wasi": Node's built-in node:wasi, with fd 1 captured through a
 *     temporary file (proves the same .wasm runs under a stock WASI host).
 * Select with configure({impl: "shim"|"wasi"}).
 */
import Fs = require("fs");
import {preludeWat} from "./prelude-wat";
import Os = require("os");
import Path = require("path");
import type wabtFactory from "wabt"; // type only: wabt itself loads in ready()

const WasiExt = "http://shex.io/extensions/WASI/";
const XsdString = "http://www.w3.org/2001/XMLSchema#string";

/** what wabt() resolves to */
type WabtModule = Awaited<ReturnType<typeof wabtFactory>>;

/** the RDFJS term shapes read here (structurally, @rdfjs/types' Term) */
interface RdfJsLiteral { termType: "Literal"; value: string; datatype: {value: string}; language: string }
interface RdfJsNonLiteral { termType: "NamedNode" | "BlankNode" | "Variable" | "DefaultGraph"; value: string }
type RdfJsTerm = RdfJsNonLiteral | RdfJsLiteral;

/** what a host run returns */
interface RunResult { exitCode: number; stdout: Uint8Array }  // Buffer under node:wasi, a plain array from the shim

/** the subset of node:wasi's WASI used here (typed locally: the tree's
 * @types/node predates the module) */
interface WasiHost {
  getImportObject?: () => WebAssembly.Imports;
  wasiImport: WebAssembly.ModuleImports;
  start: (instance: WebAssembly.Instance) => number;
}
interface WasiHostOptions { version?: string; args?: string[]; stdout?: number; returnOnExit?: boolean }
type WasiHostCtor = new (options: WasiHostOptions) => WasiHost;

/** one failure as SemActHandler.dispatch reports it */
interface SemActFailure { type: "SemActFailure"; errors: string[] }

/** host options: which WASI implementation runs the modules */
interface WasiExtensionOptions {
  /** "shim" (default): the self-contained host below; "wasi": node:wasi */
  impl?: "shim" | "wasi";
}

/** the extension: what require("@shexjs/extension-wasi") yields */
interface WasiExtension {
  name: string;
  description: string;
  register: (validator: any, api: any) => string[];
  done: (validator: any) => void;
  caller: () => {url: string, start: (code: string) => void, call: (code: string, context: {args: any[], where: string}) => any};
  url: string;
  ready: () => Promise<void>;
  configure: (overrides: WasiExtensionOptions) => WasiExtension;
  _internals: {
    compile: typeof compile;
    composeWat: typeof composeWat;
    prelude: typeof prelude;
    runShim: typeof runShim;
    runNodeWasi: typeof runNodeWasi;
    ctxArgs: typeof ctxArgs;
    moduleCache: typeof moduleCache;
  };
}

let wabtPromise: Promise<void> | null = null;
let wabt: WabtModule | null = null;
function ready (): Promise<void> {
  if (wabtPromise === null)
    wabtPromise = (require("wabt") as typeof wabtFactory)().then(w => { wabt = w; });
  return wabtPromise;
}

const moduleCache = new Map<string, WebAssembly.Module>(); // WAT text -> WebAssembly.Module

function prelude (): string {
  return preludeWat;   // generated from lib/prelude.wat, so no filesystem: the browser bundle has none
}

/** Complete a semantic action's WAT: code beginning with "(module" is a
 * standalone module; anything else is module fields (typically just
 * `(func $main …)` and data segments) composed with the library prelude
 * and whatever library the schema's start actions declared.  The prelude
 * comes first — WAT requires imports before other definitions — so wabt
 * error line numbers are offset by its length (and the library's).
 */
function composeWat (code: string, library: string = ""): string {
  return code.trimStart().startsWith("(module")
    ? code
    : "(module\n" + prelude() + library + code + "\n)\n";
}

function compile (code: string, library: string = ""): WebAssembly.Module {
  const wat = composeWat(code, library);   // the cache key: the same fields under a different library are a different module
  if (moduleCache.has(wat))
    return moduleCache.get(wat)!;
  if (wabt === null)
    throw Error("Invocation error: " + WasiExt + " not initialized; `await extension.ready()` before validating");
  let parsed;
  try {
    parsed = wabt.parseWat("semact.wat", wat, {});
  } catch (e) {
    throw Error("Invocation error: " + WasiExt + " WAT didn't compile: " + (e as Error).message);
  }
  const bin = parsed.toBinary({});
  parsed.destroy();
  // (the casts to BufferSource/Uint8Array[] here and in runShim: the tree's
  // @types/node 10 Buffer predates TypeScript's generic typed arrays)
  const mod = new WebAssembly.Module(bin.buffer as BufferSource);
  moduleCache.set(wat, mod);
  return mod;
}

/** run a compiled module under the ~5-call WASI shim, capturing fd 1.
 * @return {object} {exitCode, stdout: Buffer}
 */
function runShim (mod: WebAssembly.Module, args: string[]): RunResult {
  const encoder = new TextEncoder();
  const argBufs = args.map(a => encoder.encode(a + "\0"));
  const chunks: Uint8Array[] = [];
  let memory: WebAssembly.Memory | null = null;
  const ExitSentinel = {};
  let exitCode = 0;
  const importObject = {
    wasi_snapshot_preview1: {
      args_sizes_get: function (argcPtr: number, argvBufSizePtr: number): number {
        const view = new DataView(memory!.buffer);
        view.setUint32(argcPtr, argBufs.length, true);
        view.setUint32(argvBufSizePtr, argBufs.reduce((sum, b) => sum + b.length, 0), true);
        return 0;
      },
      args_get: function (argvPtr: number, argvBufPtr: number): number {
        const view = new DataView(memory!.buffer);
        const mem = new Uint8Array(memory!.buffer);
        let cursor = argvBufPtr;
        argBufs.forEach((b, i) => {
          view.setUint32(argvPtr + 4 * i, cursor, true);
          mem.set(b, cursor);
          cursor += b.length;
        });
        return 0;
      },
      environ_sizes_get: function (countPtr: number, bufSizePtr: number): number {
        const view = new DataView(memory!.buffer);
        view.setUint32(countPtr, 0, true);
        view.setUint32(bufSizePtr, 0, true);
        return 0;
      },
      environ_get: function (_environPtr: number, _environBufPtr: number): number { return 0; },
      fd_write: function (fd: number, iovs: number, iovsLen: number, nwrittenPtr: number): number {
        if (fd !== 1 && fd !== 2)
          return 8; // WASI errno badf
        const view = new DataView(memory!.buffer);
        let total = 0;
        for (let i = 0; i < iovsLen; ++i) {
          const base = view.getUint32(iovs + 8 * i, true);
          const len = view.getUint32(iovs + 8 * i + 4, true);
          if (fd === 1)
            chunks.push(new Uint8Array(memory!.buffer, base, len).slice()); // copy; buffer may move
          total += len;
        }
        view.setUint32(nwrittenPtr, total, true);
        return 0;
      },
      proc_exit: function (code: number): void {
        exitCode = code;
        throw ExitSentinel;
      },
    }
  };
  const instance = new WebAssembly.Instance(mod, importObject);
  memory = instance.exports.memory as WebAssembly.Memory;
  try {
    (instance.exports._start as () => void)();
  } catch (e) {
    if (e !== ExitSentinel)
      throw Error("Invocation error: " + WasiExt + " module trapped: " + (e as Error).message);
  }
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const stdout = new Uint8Array(total);
  chunks.reduce((at, c) => { stdout.set(c, at); return at + c.length; }, 0);
  return {exitCode: exitCode, stdout};   // no Buffer: this path runs in browsers too
}

/** run a compiled module under Node's built-in node:wasi, capturing fd 1
 * through a temporary file.
 * @return {object} {exitCode, stdout: Buffer}
 */
function runNodeWasi (mod: WebAssembly.Module, args: string[]): RunResult {
  const {WASI} = require("node:wasi") as {WASI: WasiHostCtor};
  const tmp = Path.join(Os.tmpdir(), "shex-wasi-" + process.pid + "-" + Math.random().toString(36).slice(2));
  const fd = Fs.openSync(tmp, "w+");
  try {
    let wasi: WasiHost;
    try {
      wasi = new WASI({version: "preview1", args: args, stdout: fd, returnOnExit: true});
    } catch (e) {
      wasi = new WASI({args: args, stdout: fd, returnOnExit: true});
    }
    const importObject = typeof wasi.getImportObject === "function"
          ? wasi.getImportObject()
          : {wasi_snapshot_preview1: wasi.wasiImport};
    const instance = new WebAssembly.Instance(mod, importObject);
    const exitCode = wasi.start(instance);
    return {exitCode: exitCode, stdout: Fs.readFileSync(tmp) as Uint8Array};  // (@types/node 10 again)
  } finally {
    Fs.closeSync(fd);
    Fs.unlinkSync(tmp);
  }
}

/** serialize an RDFJS term as the Test extension does */
function termValue (term: RdfJsTerm): string {
  return term.termType === "Literal" && term.datatype.value !== XsdString
    ? rdfJsTerm2TurtleLiteral(term)
    : term.value;
}
function rdfJsTerm2TurtleLiteral (term: RdfJsLiteral): string { // matches @shexjs/term rdfJsTerm2Turtle's Literal case
  const RdfLangString = "http://www.w3.org/1999/02/22-rdf-syntax-ns#langString";
  return "\"" + term.value.replace(/"/g, '\\"') + "\"" + (
    term.datatype.value === RdfLangString ? "@" + term.language : "^^" + term.datatype.value);
}

/** assemble WASI argv from a dispatch ctx: null for startActs, else the
 * result under construction plus `node` (Shape and NodeConstraint) and/or
 * `triples` (Shape and TripleConstraint) — only those two are read */
function ctxArgs (ctx: any): string[] {
  const args = [WasiExt];
  if (ctx !== null && typeof ctx === "object") {
    if (Array.isArray(ctx.triples) && ctx.triples.length > 0) {
      const t = ctx.triples[0];
      args.push("s=" + termValue(t.subject), "p=" + termValue(t.predicate), "o=" + termValue(t.object));
    }
    if (ctx.node && typeof ctx.node === "object" && "termType" in ctx.node)
      args.push("n=" + termValue(ctx.node));
  }
  return args;
}

function makeModule (opts: WasiExtensionOptions): WasiExtension {

  function register (validator: any, api: any): string[] {
    if (api === undefined || !('ShExTerm' in api))
      throw Error('SemAct extensions must be called with register(validator, {ShExTerm, ...)')

    const run = (opts.impl || "shim") === "wasi" ? runNodeWasi : runShim;

    // the schema's library: fields a start action declared for the whole
    // validation.  Per register() call, so validators don't share it.
    let library = "";
    let sawAction = false;

    validator.semActHandler.results[WasiExt] = [];
    validator.semActHandler.register(
      WasiExt,
      {
        /**
         * Callback for extension invocation.
         *
         * @param {string} code - WAT source of a WASI command module.
         * @param {object} ctx - matched triple or results subset.
         * @param {object} _extensionStorage - place where the extension writes into the result structure.
         * @return {object[]} SemActFailure list — [] reports success.
         */
        dispatch: function (code: string | null, ctx: any, _extensionStorage: any): SemActFailure[] {
          if (typeof code !== "string")
            throw Error("Invocation error: " + WasiExt + " expected WAT code to dispatch, got: " + code);
          if ((ctx === null || ctx === undefined)
              && !code.trimStart().startsWith("(module") && !/\(func\s+\$main\b/.test(code)) {
            // a start action declaring no $main is the schema's library:
            // nothing to run -- its fields join the prelude in every later
            // action's module.  startActs come first, so a start action
            // arriving after constraint actions opens the next validation.
            if (sawAction) {
              library = "";
              sawAction = false;
            }
            library += code + "\n";
            return [];
          }
          if (ctx !== null && ctx !== undefined)
            sawAction = true;
          const res = run(compile(code, library), ctxArgs(ctx));
          const lines = new TextDecoder().decode(res.stdout).split("\n");
          const tail = lines.pop()!; // "" after a final "\n", else an unterminated tail
          if (tail !== "")
            lines.push(tail);
          lines.forEach(line => validator.semActHandler.results[WasiExt].push(line));
          if (res.exitCode === 0)
            return [];
          if (res.exitCode === 1)
            return [{type: "SemActFailure", errors: ["exit(1)" + (lines.length ? ": " + lines.join("; ") : "")]}];
          throw Error("Invocation error: " + WasiExt + " module exited with status " + res.exitCode);
        }
      }
    );
    return validator.semActHandler.results[WasiExt];
  }

  function done (validator: any): void {
    if (validator.semActHandler.results[WasiExt].length === 0)
      delete validator.semActHandler.results[WasiExt];
  }

  /** This extension as something another one calls: ShExMap's
   * `%Map:{ WASI:(qv:value, qv:unit) { (func $main …) } %}` hands over a
   * program and the values of the variables it names.  They arrive as argv
   * entries "1=<lexical form>", "2=…" (bare lexical forms, so a number is
   * ready to parse).  What the program writes to fd 1, less one final newline,
   * is the value; exit 1 refuses, 2 and up is an invocation error, as in
   * dispatch.  A start action declaring no $main is the calls' library.
   */
  function caller () {
    const run = (opts.impl || "shim") === "wasi" ? runNodeWasi : runShim;
    let library = "";
    return {
      url: WasiExt,
      start: function (code: string): void {
        if (!code.trimStart().startsWith("(module") && !/\(func\s+\$main\b/.test(code))
          library += code + "\n";
      },
      call: function (code: string, {args, where}: {args: any[], where: string}): any {
        const argv = [WasiExt].concat(args.map((a, i) =>
          (i + 1) + "=" + (typeof a === "object" && a !== null ? a.value : a)));
        const res = run(compile(code, library), argv);
        const out = new TextDecoder().decode(res.stdout).replace(/\n$/, "");
        if (res.exitCode === 0)
          return out;
        if (res.exitCode === 1)
          return {failure: "exit(1)" + (out ? ": " + out : "")};
        throw Error("Invocation error: " + WasiExt + " module called for " + where + " exited with status " + res.exitCode);
      },
    };
  }

  return {
    name: "Wasi",
    description: `generic WASI semantic-action extension: the code is the WAT source of a WASI command run per invocation
url: ${WasiExt}`,
    register: register,
    done: done,
    caller: caller,
    url: WasiExt,
    ready: ready,
    /**
     * Derive a module bound to different host options.
     *
     * @param {object} overrides - {impl: "shim"|"wasi"}.
     */
    configure: function (overrides: WasiExtensionOptions): WasiExtension {
      return makeModule(Object.assign({}, opts, overrides));
    },
    _internals: {compile, composeWat, prelude, runShim, runNodeWasi, ctxArgs, moduleCache},
  };
}

export = makeModule({});
