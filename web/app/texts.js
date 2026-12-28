/**
 * All texts of the pages, in the language that is chosen in the admin area. The server puts them into
 * the page, see lib/texts.js. No other file contains texts.
 */
let texts = {};
let language = "en";

const listeners = new Set();

/** texts that follow the language by themselves: element => property => function */
const following = new WeakMap();

/**
 * @param {object} all - language => texts
 * @param {string} first - the language the page was loaded with
 */
export function useTexts(all, first)
{
	texts = all;
	language = Object.hasOwn(all, first) ? first : "en";
}

/** the texts the server has put into the page */
export const readTexts = () => useTexts(JSON.parse(document.getElementById("texts").textContent), document.documentElement.lang);

export const getLanguage = () => language;

const find = (key) => key.split(".").reduce((part, name) => part?.[name], texts[language]);

/** for names of files somebody else may have added */
export const textOr = (key, otherwise) => typeof find(key) === "string" ? text(key) : otherwise;

/**
 * @param {string} key - for example "app.mix.lock"
 * @param {object} [values] - replace {name} in the text. "count" chooses between one and several
 */
export function text(key, values = {})
{
	let entry = find(key);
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

/** the same as a function, for texts that follow the language */
export const later = (key, values) => () => text(key, values);

/** A suggested group is saved with its German name and only shown in the chosen language. Other names are never translated */
export const nameOfGroup = ({ name, isSuggested }) => isSuggested ? texts[language].app.groups[name] ?? name : name;

const write = (node, property, value) => property === "aria-label" ? node.setAttribute(property, value) : node[property] = value;

/**
 * Set a text of an element
 * @param {HTMLElement} node
 * @param {"textContent"|"title"|"placeholder"|"aria-label"} property
 * @param {string|(() => string)} value - a function is asked again when the language changes
 */
export function setTextOf(node, property, value)
{
	const isFollowing = typeof value === "function";
	if(isFollowing || following.has(node))
	{
		following.set(node, { ...following.get(node), [property]: isFollowing ? value : undefined });
	}
	const next = isFollowing ? value() : value;
	if(property === "aria-label" || node[property] !== next) //the same text again would make the browser lay out the page once more
	{
		write(node, property, next);
	}
}

/** @param {() => void} listener - called after the language has changed */
export const onLanguage = (listener) => listeners.add(listener);

/** Show everything in another language, without loading the page again */
export function setLanguage(next)
{
	if(next === language || !Object.hasOwn(texts, next))
	{
		return;
	}
	language = next;
	document.documentElement.lang = next;
	for(const node of document.querySelectorAll("*"))
	{
		const { text: key, label } = node.dataset ?? {};
		if(key)
		{
			node.textContent = text(key);
		}
		if(label)
		{
			node.setAttribute("aria-label", text(label));
		}
		for(const [property, read] of Object.entries(following.get(node) ?? {}))
		{
			read && write(node, property, read());
		}
	}
	listeners.forEach((listener) => listener());
}
