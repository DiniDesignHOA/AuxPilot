import { setText } from "./element.js";

const SHOWN_FOR = 7000;

let timer = null;

/**
 * Show a short message for a few seconds. It covers no controls for long and needs no answer.
 * @param {string|(() => string)} text
 */
export function showToast(text)
{
	const toast = document.getElementById("toast");
	setText(toast, text);
	toast.hidden = false;
	clearTimeout(timer);
	timer = setTimeout(() => { toast.hidden = true; }, SHOWN_FOR);
}
