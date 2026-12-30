/**
 * The Wikibase packs, for the lint and repair plugins (doc/plugins.md is
 * the contract; ../plugin-wikibase.ts is the packs).
 *
 * This plugin has no screen of its own: it is a rule pack for the linter
 * and an idiom pack for the repairer, and what it does shows on theirs.
 * It leaves both in ShExWebApp.SchemaPacks, which is where the lint plugin
 * (packages/plugin-lint) and the repair plugin
 * (packages/plugin-repair) look each time they are asked something --
 * so the order the three are loaded in doesn't matter, and unloading this
 * one takes the Wikibase rules back out.
 */
const WIKIBASE_ID = "https://shex.js.org/plugins/Wikibase/";
const WIKIBASE_PACK = "wikibase";
const ShExWikibase = {
    id: WIKIBASE_ID,
    label: "Wikibase rules",
    // the linter the pack is written against, then the pack
    scripts: [
        "../../plugin-lint/doc/webpacks/shexlint-webapp.js",
        "./webpacks/shexwikibase-webapp.js",
    ],
    init() {
        const pack = ShExWebApp.SchemaWikibase;
        ShExWebApp.SchemaPacks = (ShExWebApp.SchemaPacks || []).filter(p => p.name !== WIKIBASE_PACK)
            .concat({ name: WIKIBASE_PACK, lintRules: pack.lintRules, repairIdioms: pack.repairIdioms });
    },
    unload() {
        ShExWebApp.SchemaPacks = (ShExWebApp.SchemaPacks || []).filter(p => p.name !== WIKIBASE_PACK);
    },
};
ShExPlugins.register(ShExWikibase);
