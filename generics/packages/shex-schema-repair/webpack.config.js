const Path = require('path');
const TerserPlugin = require('terser-webpack-plugin');
const DocDir = "doc/"
const WebPacksDir = "webpacks/";

/* Modules provided by the bundles loaded before this one: shex-webapp's
 * (ShExWebApp.Modules) and schema-lint's (ShExWebApp.SchemaLint), so this
 * bundle packs only the repairer.  Load webpacks/n3js.js, shex-webapp's
 * webpacks/shex-webapp.js and shex-schema-lint's webpacks/shexlint-webapp.js
 * before it.
 */
const FromCoreBundle = [
  "@shexjs/term", "@shexjs/validator", "@shexjs/neighborhood-rdfjs",
];

module.exports = {
  entry: {
    "shexrepair-webapp"    : "./shexrepair-webapp.js",
    "shexrepair-webapp.min": "./shexrepair-webapp.js",
  },
  externals: Object.assign(
    {
      "@shexjs/webapp": "var ShExWebApp",
      "n3":             "var N3js",
      "@shexjs/schema-lint": "var ShExWebApp.SchemaLint",
    },
    ...FromCoreBundle.map(id => ({[id]: `var ShExWebApp.Modules[${JSON.stringify(id)}]`}))
  ),
  output: {
    filename: "[name].js",
    path: Path.resolve(__dirname, DocDir, WebPacksDir),
    publicPath: WebPacksDir,
  },
  optimization: {
    minimize: true,
    minimizer: [new TerserPlugin({
      terserOptions: {
        "keep_classnames": false
      },
      include: /\.min\.js$/
    })]
  },
};
