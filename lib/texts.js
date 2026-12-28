"use strict";

/**
 * All texts of the server and the pages, one file per language. A text with {"one": …, "other": …}
 * depends on the value "count". The log doesn't use them, except for some problems, see LOG_LANGUAGE.
 */
const LANGUAGES = { de: require("./texts/de.json"), en: require("./texts/en.json") };

/** for a new installation. Once somebody has chosen one, it stays */
const DEFAULT_LANGUAGE = "en";

/** the log doesn't change with the language of the pages */
const LOG_LANGUAGE = "en";

/** the part musicians need. The admin area needs all of it */
const MUSICIANS = "app";

let current = DEFAULT_LANGUAGE;

const isLanguage = (language) => typeof language === "string" && Object.hasOwn(LANGUAGES, language);

/** The language of all pages. It is stored in config/mixes.json */
const getLanguage = () => current;
function setLanguage(language)
{
	current = isLanguage(language) ? language : DEFAULT_LANGUAGE;
}

/**
 * The same as text() in web/app/texts.js
 * @param {string} key - for example "settings.save"
 * @param {object} [values] - replace {name} in the text
 * @param {string} [language]
 */
function text(key, values = {}, language = current)
{
	let entry = key.split(".").reduce((part, name) => part?.[name], LANGUAGES[language]);
	if(entry !== null && typeof entry === "object")
	{
		entry = values.count === 1 ? entry.one : entry.other;
	}
	if(typeof entry !== "string")
	{
		throw new Error(`There is no text "${key}".`);
	}
	return entry.replace(/\{(\w+)\}/g, (match, name) => values[name] ?? match);
}

/** the same text in all languages */
const inAllLanguages = (key, values) => Object.keys(LANGUAGES).map((language) => text(key, values, language));

/** the names of suggested groups as they are saved. Pages only translate them when showing them */
const SUGGESTED_GROUPS = Object.keys(LANGUAGES.de.app.groups);

const escape = (content) => content.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;");

/**
 * Put the texts into a page, so it is in the right language before any script runs:
 * data-text="key" is the content, data-label="key" the label for screen readers, **…** is bold.
 * The page gets all languages, so it can change them without being loaded again.
 * @param {string} html
 */
function fillPage(html)
{
	const embed = (parts) => JSON.stringify(parts === "all" ? LANGUAGES :
		Object.fromEntries(Object.entries(LANGUAGES).map(([language, content]) => [language, { [MUSICIANS]: content[MUSICIANS] }]))).replaceAll("<", "\\u003c");
	return html.replace(/<html lang="\w*">/, `<html lang="${current}">`)
		.replace(/(<[^<>]*\sdata-text="([\w.]+)"[^<>]*>)/g, (tag, _, key) => tag + escape(text(key)).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>"))
		.replace(/\sdata-label="([\w.]+)"/g, (attribute, key) => `${attribute} aria-label="${escape(text(key))}"`)
		.replace(/(<script type="application\/json" id="texts" data-parts="(\w+)">)/, (tag, _, parts) => tag + embed(parts));
}

module.exports = { text, inAllLanguages, getLanguage, setLanguage, isLanguage, fillPage, LANGUAGES, LOG_LANGUAGE, SUGGESTED_GROUPS };
