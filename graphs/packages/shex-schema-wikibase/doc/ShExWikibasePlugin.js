/**
 * The Wikibase packs, for the lint and repair plugins (doc/plugins.md is
 * the contract; ../schema-wikibase.ts is the packs).
 *
 * This plugin has no screen of its own: it is a rule pack for the linter
 * and an idiom pack for the repairer, and what it does shows on theirs.
 * It leaves both in ShExWebApp.SchemaPacks, which is where the lint plugin
 * (packages/shex-schema-lint) and the repair plugin
 * (packages/shex-schema-repair) look each time they are asked something --
 * so the order the three are loaded in doesn't matter, and unloading this
 * one takes the Wikibase rules back out.
 */
const WIKIBASE_ID = "http://shex.io/extensions/SchemaWikibase/";
const WIKIBASE_PACK = "wikibase";
const ShExWikibase = {
    id: WIKIBASE_ID,
    label: "Wikibase rules",
    // the linter the pack is written against, then the pack
    scripts: [
        "../../shex-schema-lint/doc/webpacks/shexlint-webapp.js",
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
