import { setTextOf } from "./texts.js";

/** these follow the language when they are a function */
const TEXTS = { textContent: "textContent", title: "title", placeholder: "placeholder", label: "aria-label" };

/**
 * Create an element with properties and children
 * @param {string} tag
 * @param {object} properties - "label" is for screen readers. A text can be a function, see later() in texts.js
 * @param {...(Node|string)} children
 */
export function element(tag, properties = {}, ...children)
{
	const { textContent, title, placeholder, label, ...others } = properties;
	const result = Object.assign(document.createElement(tag), others);
	for(const [name, value] of Object.entries({ textContent, title, placeholder, label }))
	{
		if(value !== undefined)
		{
			setTextOf(result, TEXTS[name], value);
		}
	}
	result.append(...children);
	return result;
}

/** @param {string|(() => string)} text */
export const setText = (node, text) => setTextOf(node, "textContent", text);
