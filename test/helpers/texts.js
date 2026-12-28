"use strict";

const { LANGUAGES } = require("../../lib/texts.js");

/** modules of web/app get their texts from the page, here from the files */
const ready = import("../../web/app/texts.js").then((texts) => { texts.useTexts(LANGUAGES, "de"); return texts; });

/**
 * Import a module of the browser that shows texts
 * @param {string} name - for example "scale"
 */
const loadPage = (name) => ready.then(() => import(`../../web/app/${name}.js`));

module.exports = { loadPage, ready };
