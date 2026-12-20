const Path = require('path');
const TerserPlugin = require('terser-webpack-plugin');
const DocDir = "doc/"
const WebPacksDir = "webpacks/";

/* Modules provided by shex-webapp's bundle: resolved from the ShExWebApp
 * global's module registry at runtime, so this bundle packs only the
 * linter and the analysis it asks.  Load webpacks/n3js.js and (shex-webapp's)
 * webpacks/shex-webapp.js before this bundle.
 */
const FromCoreBundle = [
  "@shexjs/term", "@shexjs/validator", "@shexjs/neighborhood-rdfjs", "@shexjs/parser",
];

module.exports = {
  entry: {
    "shexlint-webapp"    : "./shexlint-webapp.js",
    "shexlint-webapp.min": "./shexlint-webapp.js",
  },
  externals: Object.assign(
    {
      "@shexjs/webapp": "var ShExWebApp",
      "n3":             "var N3js",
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
