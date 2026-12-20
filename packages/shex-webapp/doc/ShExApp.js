/*
  ShExApp extends ShExBaseApp to load a ShEx manifest, and validates
  wherever the #executor select says: in the page (a DirectShExValidator)
  or in ShExWorker (a RemoteShExValidator).

  This is doc/ShExApp.js's source (tsconfig.app.json compiles src/app/ into
  doc/); edit here and run `npm run build`.
 */
class ShExApp extends ShExBaseApp {
    constructor(base, validatorClass) {
        super(base);
        const manifestSelector = $("#manifestDrop");
        const manifestCache = new ManifestCache(manifestSelector, this.Caches, this.resultsWidget);
        this.Caches.manifest = manifestCache;
        const manifestParameter = { queryStringParm: "manifest", location: manifestSelector, cache: manifestCache, fail: (e) => $("#manifestDrop li").text(NO_MANIFEST_LOADED) };
        this.Getables.push(manifestParameter);
        this.QueryParams.push(manifestParameter);
        manifestCache.queryParams = this.QueryParams; // drives ManifestCache.loadExtraInputs
        // picking a schema or data (both clearData) ends a debug session left
        // standing over the old inputs
        manifestCache.onPickInputs = () => this.endActiveDebugSession();
    }
    ;
    /** a validator where this app validates now (the #executor select):
     * on the page's own thread, or in ShExWorker */
    getValidator(loaded, base, inputData) {
        if (!this.remote)
            return new DirectShExValidator(loaded, inputData, this.makeRenderer());
        // What the worker needs to have the same data source over there.  A db
        // that fetches its answers cannot be marshalled, so it is named and
        // rebuilt: the module, and the values it takes.  A source that is
        // handed its data (the local store) sends the data instead, which is
        // what `source: null` means below.
        const { moduleId } = ShExWebApp.NeighborhoodApi;
        const module = this.neighborhoods.module;
        const source = (module.capabilities || []).length > 0
            ? { neighborhood: moduleId(module), params: this.neighborhoods.params() }
            : null;
        // WorkerUrl: the page said it when it started the worker, and a cancel
        // starts another one from the same URL
        return new RemoteShExValidator(loaded, base, inputData, this.makeRenderer(), this.disableResultsAndValidate.bind(this), source, WorkerUrl);
    }
}
