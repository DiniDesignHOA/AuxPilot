import { element } from "/app/element.js";
import { getLanguage, later } from "/app/texts.js";

/**
 * "English | Deutsch" for all devices. It applies at once
 * @param {(request: object) => Promise<any>} send
 */
export function createLanguageChoice(send)
{
	const buttons = [["en", "English"], ["de", "Deutsch"]].map(([language, name]) =>
		element("button", { className: "control", type: "button", language, lang: language, textContent: name, onclick: () => send({ action: "language", language }) }));
	const choice = element("div", { className: "choice languages", label: later("settings.language.title") }, ...buttons);
	choice.setAttribute("role", "group");
	return {
		element: choice,
		update: () => buttons.forEach((button) => button.setAttribute("aria-pressed", button.language === getLanguage()))
	};
}
