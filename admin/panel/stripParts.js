import { element } from "/app/element.js";
import { formatLevel, toPosition } from "/app/scale.js";
import { later, setTextOf, text } from "/app/texts.js";

const PANS = [["left", 0], ["centre", 0.5], ["right", 1]];

/**
 * What a strip of the admin has in addition: the three buttons for the panorama, and the limit of the musician
 * @param {{channel: number, label: string, stereo: boolean}} channel
 * @param {{node: HTMLElement, area: HTMLElement, track: HTMLElement, knob: HTMLElement}} row
 * @param {object} options
 * @param {object} options.model
 * @param {() => boolean} options.isLocked
 * @param {number} options.limit - the highest level for the musician
 * @param {boolean} options.isHidden - the musician doesn't see this channel
 * @returns {{nodes: Array<HTMLElement>, update: () => void}}
 */
export function createStripParts({ channel, label, stereo }, { node, area, track, knob }, { model, isLocked, limit, isHidden })
{
	function setPan(pan)
	{
		if(!isLocked() && model.hold(channel))
		{
			model.setPan(channel, pan);
			model.release(channel);
		}
	}

	const buttons = PANS.map(([name, pan]) =>
	{
		const isSide = stereo && pan !== 0.5; //a stereo channel fills both sides
		const button = element("button", {
			textContent: later(`allMixes.pan.${name}.short`), onclick: () => setPan(pan),
			label: () => `${label}, ${text(`allMixes.pan.${name}.long`)}${isSide ? `, ${text("allMixes.pan.stereoLocked")}` : ""}`
		});
		return { button, pan, isSide };
	});

	if(limit < 10)
	{
		const mark = element("div", { className: "limit", title: () => text("allMixes.limit", { level: formatLevel(limit) }) });
		mark.style.setProperty("--at", `${toPosition(limit) * 100}%`);
		knob.before(mark); //behind it
	}
	node.classList.toggle("notVisible", isHidden);
	if(isHidden)
	{
		setTextOf(node, "title", later("allMixes.hiddenLegend"));
	}

	//the arrow keys go on where the mouse has been
	area.addEventListener("mousedown", (event) =>
	{
		event.preventDefault();
		knob.focus({ preventScroll: true });
	});

	return {
		nodes: [element("div", { className: "panChoice" }, ...buttons.map(({ button }) => button))],
		update()
		{
			const pan = model.isStereo() ? model.pan(channel) : undefined;
			for(const { button, pan: own, isSide } of buttons)
			{
				button.disabled = isLocked() || pan === undefined || isSide;
				button.setAttribute("aria-pressed", pan !== undefined && !isSide && Math.abs(pan - own) < 0.005);
			}
		}
	};
}
