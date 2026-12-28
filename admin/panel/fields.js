import { element } from "/app/element.js";
import { COMMON_ICONS } from "/app/suggest.js";
import { later, textOr } from "/app/texts.js";
import { readIcons } from "/admin/panel/server.js";

export const COLOURS = ["#E3AC62", "#72CFC4", "#6FBDE8", "#BFA6F0", "#F2909D", "#E6D768", "#86CB97", "#C5CCD2"];

export function describeIcon(icon)
{
	const name = decodeURIComponent(icon.split("/").pop().replace(/\.svg$/, ""));
	return textOr(`fields.icons.${name}`, name.replaceAll("-", " "));
}

/**
 * A label above something that has more than one button
 * @param {() => string} label
 */
export function labelled(label, ...content)
{
	const group = element("div", { className: "field", label }, element("div", { textContent: label }), ...content);
	group.setAttribute("role", "group");
	return group;
}

/** The colours as buttons */
export function createSwatches(onPick)
{
	const buttons = COLOURS.map((value) =>
	{
		const button = element("button", { className: "swatch", label: later(`fields.colours.${value}`), onclick: () => onPick(value) });
		button.style.background = value;
		return { button, value };
	});
	return {
		element: element("div", { className: "swatches" }, ...buttons.map(({ button }) => button)),
		/** @param {string} [colour] - undefined when several channels have different ones */
		update: (colour) => buttons.forEach(({ button, value }) => button.setAttribute("aria-pressed", value === colour))
	};
}

const place = (icon) => COMMON_ICONS.includes(icon) ? COMMON_ICONS.indexOf(icon) : Infinity;

/** All symbols as buttons, the most common ones first */
export function createIconGrid(onPick)
{
	const grid = element("div", { className: "iconGrid" });
	let isLoading = false;
	let current;

	const show = () => [...grid.children].forEach((button) => button.setAttribute("aria-pressed", button.icon === current));

	return {
		element: grid,
		/** asks again when there was no answer */
		async load()
		{
			if(isLoading || grid.children.length)
			{
				return;
			}
			isLoading = true;
			const icons = (await readIcons()).sort((a, b) => place(a) - place(b) || a.localeCompare(b));
			isLoading = false;
			grid.replaceChildren(...icons.map((icon) =>
				element("button", { icon, title: () => describeIcon(icon), label: () => describeIcon(icon), onclick: () => onPick(icon) }, element("img", { src: icon, alt: "", width: 32, height: 32 }))));
			show();
		},
		update(icon)
		{
			current = icon;
			show();
		}
	};
}

/**
 * A text that is saved when leaving the field. Until then nobody else overwrites it.
 * @param {number} maxLength
 * @param {(key: any, value: string, before: any) => void} save - "key" tells whose text it was
 */
export function createTextField(maxLength, save)
{
	const input = element("input", { type: "text", maxLength, autocomplete: "off", spellcheck: false });
	let shown = { key: null, text: "", before: "" };
	let edited = null;

	function finish()
	{
		if(!edited)
		{
			return;
		}
		const { key, text: old, before } = edited;
		edited = null;
		const value = input.value.trim();
		input.value = shown.text;
		if(value !== old)
		{
			save(key, value, before);
		}
	}
	input.addEventListener("focus", () => { edited = shown; });
	input.addEventListener("blur", finish);
	input.addEventListener("keydown", (event) =>
	{
		if(event.key === "Escape" && edited)
		{
			input.value = edited.text;
		}
		if(event.key === "Enter" || event.key === "Escape")
		{
			input.blur();
		}
	});

	return {
		input,
		finish,
		/** @param {any} [before] - what has to be saved still, when the text stands for something else */
		update(key, text, before = text)
		{
			if(edited && edited.key !== key)
			{
				finish();
			}
			shown = { key, text, before };
			if(!edited && input.value !== text)
			{
				input.value = text;
			}
		}
	};
}
