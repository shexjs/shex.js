/* Schema-repair webapp bundle entry: extends the ShExWebApp global with the
 * repairer.
 *
 * Load n3js.js, shex-webapp.js and ../shex-schema-lint's shexlint-webapp.js
 * before this bundle: webpack `externals` (see webpack.config.js) resolve
 * the shared modules to ShExWebApp.Modules / N3js, and the linter the
 * repairer vets its work with to ShExWebApp.SchemaLint, instead of bundling
 * second copies.  The plugin's descriptor lists the lint bundle first.
 */
const core = require("@shexjs/webapp");
ShExWebApp = Object.assign(core, {
  SchemaRepair: require("."),
  SchemaPacks: core.SchemaPacks || [],
})

if (typeof require !== 'undefined' && typeof exports !== 'undefined')
  module.exports = ShExWebApp;
