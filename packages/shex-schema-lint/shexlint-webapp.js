/* Schema-lint webapp bundle entry: extends the ShExWebApp global created by
 * ../shex-webapp/doc/webpacks/shex-webapp.js with the linter (and the
 * analysis its `unsatisfiable` rule asks).
 *
 * In HTML, load n3js.js and shex-webapp.js before this bundle: webpack
 * `externals` (see webpack.config.js) resolve the shared modules to
 * ShExWebApp.Modules / N3js at runtime instead of bundling a second copy of
 * the parser, the validator and N3.
 *
 * SchemaPacks is where rule packs and idiom packs are left for the lint
 * and repair plugins to find: anything that loads after (the Wikibase
 * plugin's bundle, say) pushes `{name, lintRules?, repairIdioms?}` onto it.
 */
const core = require("@shexjs/webapp");
ShExWebApp = Object.assign(core, {
  SchemaLint: require("."),
  SchemaAnalysis: core.SchemaAnalysis || require("@shexjs/schema-analysis"),
  SchemaPacks: core.SchemaPacks || [],
})

if (typeof require !== 'undefined' && typeof exports !== 'undefined')
  module.exports = ShExWebApp;
