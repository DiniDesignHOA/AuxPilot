import { element } from "./element.js";
import { later } from "./texts.js";

const POSITIONS = [["left", 0], ["centre", 0.5], ["right", 1]];

/**
 * The three buttons for the panorama of the selected channel
 * @param {HTMLElement} container
 * @param {(pan: number) => void} onPan
 */
export function createPanButtons(container, onPan)
{
	const buttons = POSITIONS.map(([name, pan]) =>
	{
		const button = element("button", { textContent: later(`app.panButtons.${name}.short`), label: later(`app.panButtons.${name}.long`), onclick: () => onPan(pan) });
		return { button, pan };
	});
	let shown = "";
	container.prepend(...buttons.map(({ button }) => button));

	return {
		/**
		 * @param {number|undefined} current - the panorama of the selected channel
		 * @param {boolean} isLocked
		 * @param {boolean} isWide - a stereo channel fills both sides, so it can't go to one of them
		 */
		update(current, isLocked, isWide = false)
		{
			const next = [current, isLocked, isWide].join();
			if(next === shown)
			{
				return;
			}
			shown = next;
			for(const { button, pan } of buttons)
			{
				button.disabled = isLocked || current === undefined || (isWide && pan !== 0.5);
				button.setAttribute("aria-pressed", !button.disabled && Math.abs(current - pan) < 0.005);
			}
		}
	};
}
