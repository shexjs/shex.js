/* Schema-wikibase webapp bundle entry: extends the ShExWebApp global with
 * the Wikibase rule pack and idiom pack.  The plugin beside it
 * (doc/ShExWikibasePlugin.js) leaves them in ShExWebApp.SchemaPacks, where
 * the lint and repair plugins look for packs.
 *
 * Load n3js.js, shex-webapp.js and ../shex-schema-lint's shexlint-webapp.js
 * before this bundle: `@shexjs/schema-lint` is resolved to
 * ShExWebApp.SchemaLint (see webpack.config.js).  The plugin's descriptor
 * lists the lint bundle first.
 */
const core = require("@shexjs/webapp");
ShExWebApp = Object.assign(core, {
  SchemaWikibase: require("."),
  SchemaPacks: core.SchemaPacks || [],
})

if (typeof require !== 'undefined' && typeof exports !== 'undefined')
  module.exports = ShExWebApp;
