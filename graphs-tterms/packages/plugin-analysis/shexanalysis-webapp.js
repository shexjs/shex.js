/* Schema-analysis webapp bundle entry: extends the ShExWebApp global created
 * by ../shex-webapp/doc/webpacks/shex-webapp.js with the analysis library.
 *
 * In HTML, load n3js.js and shex-webapp.js before this bundle: webpack
 * `externals` (see webpack.config.js) resolve the shared modules to
 * ShExWebApp.Modules / N3js at runtime instead of bundling a second copy of
 * the validator and of N3.
 *
 * Under node, require() resolves normally, so this exports the same
 * superset object.
 */
ShExWebApp = Object.assign(require("@shexjs/webapp"), {
  SchemaAnalysis: require("."),
})

if (typeof require !== 'undefined' && typeof exports !== 'undefined')
  module.exports = ShExWebApp;
