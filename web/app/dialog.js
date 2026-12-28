import { element } from "./element.js";

let close = null;

export function closeDialog()
{
	close?.();
}

/**
 * Show a message on top of everything. Tapping next to it is the same as the first button.
 * Texts can be functions, then they follow the language, see later() in texts.js.
 * @param {object} options
 * @param {string} options.title
 * @param {Array<string|HTMLElement>} options.content - one paragraph each
 * @param {Array<{label: string, primary?: boolean, disabled?: boolean, action?: () => void}>} options.buttons - the first one dismisses
 */
export function showDialog({ title, content, buttons })
{
	closeDialog();
	const dialog = element("div", { className: "dialog", label: title },
		element("h2", { textContent: title }),
		...content.map((part) => typeof part === "object" ? part : element("p", { textContent: part })),
		element("div", { className: "buttons" }, ...buttons.map(({ label, primary, disabled = false, action }) =>
			element("button", { textContent: label, className: primary ? "primary" : "", disabled, onclick: () => finish(action) })))
	);
	dialog.setAttribute("role", "dialog");
	dialog.setAttribute("aria-modal", "true");
	const backdrop = element("div", { className: "backdrop" }, dialog);
	const app = document.getElementById("app");

	function finish(action)
	{
		close();
		action?.();
	}
	const onKey = (event) => event.key === "Escape" && finish(buttons[0].action);
	backdrop.onclick = (event) => event.target === backdrop && finish(buttons[0].action);
	document.addEventListener("keydown", onKey);
	close = () =>
	{
		close = null;
		document.removeEventListener("keydown", onKey);
		backdrop.remove();
		app.inert = false;
	};

	app.inert = true;
	document.getElementById("dialogs").append(backdrop);
	dialog.querySelector("button.primary").focus({ preventScroll: true });
}
