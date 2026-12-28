import { element, setText } from "./element.js";
import { showDialog } from "./dialog.js";
import { tileColour } from "./colour.js";
import { later } from "./texts.js";

/** mixes that are open on other devices */
let inUse = new Set();

/** what the buttons show at the moment */
let shown = null;

/**
 * Mark the mixes that are open on other devices. This changes the buttons in place,
 * because replacing one while it is being touched would swallow the tap.
 * @param {Array<number>} channels
 */
export function setInUse(channels)
{
	inUse = new Set(channels);
	for(const button of document.getElementById("mixes").children)
	{
		updateInfo(button);
	}
}

function updateInfo(button)
{
	const isInUse = inUse.has(button.mix.channel);
	button.classList.toggle("inUse", isInUse);
	setText(button.querySelector(".info"), later(isInUse ? "app.picker.inUse" : `app.types.${button.mix.type}`));
}

/**
 * Show all mixes. A mix that is open on another device has to be confirmed.
 * @param {Array<object>} mixes
 * @param {(mix: object) => void} onPick
 */
export function renderPicker(mixes, onPick)
{
	document.getElementById("noMixes").hidden = mixes.length > 0;
	const next = JSON.stringify(mixes.map(({ channel, label, type, colour, icon }) => [channel, label, type, colour, icon]));
	if(next === shown)
	{
		return; //the buttons can stay
	}
	shown = next;
	document.getElementById("mixes").replaceChildren(...mixes.map((mix) =>
	{
		const button = element("button", {
			mix,
			onclick: () => inUse.has(mix.channel) ? confirmMix(mix, onPick) : onPick(mix)
		});
		if(mix.icon)
		{
			button.append(element("img", { src: mix.icon, alt: "", width: 36, height: 36 }));
		}
		button.append(
			element("span", { className: "name", textContent: mix.label }),
			element("span", { className: "info" })
		);
		updateInfo(button);
		button.style.background = tileColour(mix.colour);
		return button;
	}));
}

function confirmMix(mix, onPick)
{
	showDialog({
		title: later("app.picker.confirmTitle", { name: mix.label }),
		content: [later("app.picker.confirmText")],
		buttons: [
			{ label: later("app.cancel"), primary: true },
			{ label: later("app.picker.openAnyway"), action: () => onPick(mix) }
		]
	});
}
