import { element, setText } from "./element.js";
import { attachDrag } from "./drag.js";
import { later, setTextOf, text } from "./texts.js";
import { fitText, onFontLoaded } from "./fitText.js";
import { dragLevel, dragPan, formatLevel, formatPan, spreadPan, stepLevel, toPosition } from "./scale.js";

const TICKS = [10, 0, -10, -20, -30, -50];
const PAN_STEP = 0.02;
const FINE = 0.25;
const OFF_SIZE = 13;
const NAME_SIZE = { vertical: 16, horizontal: 18 };

/** example levels disappear when no new ones arrive */
const METERS_TIMEOUT = 1000;

/**
 * Faders for the channels of one page: horizontal rows on a phone, vertical strips with
 * their own panorama on a tablet.
 * @param {HTMLElement} container
 * @param {object} options
 * @param {object} options.model
 * @param {() => boolean} options.isVertical
 * @param {() => boolean} options.isLocked
 * @param {() => boolean} options.isPanFixed
 * @param {(channel: number) => void} options.onSelect
 * @param {() => boolean} [options.isFine] - everything moves in smaller steps
 * @param {(channel: object, row: object) => {nodes: Array<HTMLElement>, update: () => void}} [options.createParts] - more for a strip
 */
export function createFaders(container, { model, isVertical, isLocked, isPanFixed, onSelect, isFine = () => false, createParts = () => null })
{
	const rows = new Map();
	let metersTimer = null;

	const canPan = () => model.isStereo() && !isPanFixed();

	const scale = () => isFine() ? FINE : 1;

	/** what a finger has moved so far. Only the way after switching to fine counts less, so nothing jumps */
	function createWay()
	{
		let last = 0, way = 0;
		return (distance) =>
		{
			way += (distance - last) * scale();
			last = distance;
			return way;
		};
	}

	function press(channel)
	{
		if(isLocked())
		{
			return false;
		}
		onSelect(channel);
		return true;
	}

	/** change a value with the arrow keys */
	function onKey(event, channel, change)
	{
		const direction = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
		if(direction && !isLocked() && model.hold(channel))
		{
			event.preventDefault();
			onSelect(channel);
			change(direction);
			model.release(channel);
		}
	}

	function createSlider(className, label, min, max)
	{
		const node = element("div", { className, tabIndex: 0, label });
		node.setAttribute("role", "slider");
		node.setAttribute("aria-valuemin", min);
		node.setAttribute("aria-valuemax", max);
		return node;
	}

	function createPanBar({ channel, label })
	{
		const knob = createSlider("panKnob", later("app.pan.label", { name: label }), -100, 100);
		const bar = element("div", { className: "panBar" }, element("div", { className: "centre" }), element("div", { className: "spread" }), knob);
		let start, width, move;
		const stop = attachDrag(bar, {
			horizontal: true,
			onPress: () => press(channel),
			onStart()
			{
				start = model.pan(channel);
				width = bar.clientWidth;
				move = createWay();
				return !isLocked() && canPan() && start !== undefined && model.hold(channel);
			},
			onMove: (x) => canPan() && model.setPan(channel, dragPan(start, move(x / width))),
			onEnd: () => model.release(channel)
		});
		knob.addEventListener("keydown", (event) => canPan() && model.pan(channel) !== undefined &&
			onKey(event, channel, (direction) => model.setPan(channel, dragPan(model.pan(channel), direction * PAN_STEP * scale()))));
		return { bar, knob, stop };
	}

	function createRow({ channel, label, icon, colour, stereo })
	{
		const vertical = isVertical();
		const symbol = element("div", { className: "symbol" });
		if(icon)
		{
			symbol.append(element("img", { src: icon, alt: "", draggable: false }));
		}
		const off = element("div", { className: "sendOff", textContent: later("app.sendOff"), hidden: true });
		const name = element("div", { className: "name", textContent: label });
		const pan = element("div", { className: "pan" });
		const value = element("div", { className: "value" });
		const meters = [element("div", { className: "meter" }), element("div", { className: "meter" })];
		const knob = createSlider("knob", label, -150, 10);
		knob.setAttribute("aria-orientation", vertical ? "vertical" : "horizontal");
		const fill = element("div", { className: "fill" });
		const track = element("div", { className: "track" }, element("div", { className: "groove" }), fill, element("div", { className: "zero" }), knob);
		const area = element("div", { className: "area" }, ...meters, track);
		if(vertical)
		{
			track.prepend(...TICKS.map((level) =>
			{
				const tick = element("div", { className: level === 0 ? "tick zeroTick" : "tick" }, element("span", { textContent: `${level > 0 ? "+" : level < 0 ? "−" : ""}${Math.abs(level)}` }));
				tick.style.setProperty("--at", `${toPosition(level) * 100}%`);
				return tick;
			}));
		}
		const panBar = vertical ? createPanBar({ channel, label }) : null;
		const node = element("div", { className: "fader" }, symbol, off, name, pan, ...panBar ? [panBar.bar] : [], value, area);
		node.style.setProperty("--channel-color", colour);

		let start, length, move;
		const stopLevel = attachDrag(vertical ? area : node, {
			horizontal: !vertical,
			vertical,
			onPress: () => press(channel),
			onStart()
			{
				start = model.level(channel);
				length = vertical ? track.clientHeight : track.clientWidth;
				move = createWay();
				return !isLocked() && model.hold(channel);
			},
			onMove: (x, y) => model.setLevel(channel, dragLevel(start, move((vertical ? -y : x) / length))),
			onEnd: () => model.release(channel)
		});
		for(const head of vertical ? [symbol, off, name, value] : [])
		{
			head.addEventListener("click", () => press(channel));
		}
		knob.addEventListener("keydown", (event) =>
			onKey(event, channel, (direction) => model.setLevel(channel, stepLevel(model.level(channel), direction, scale()))));

		function stop()
		{
			stopLevel();
			panBar?.stop();
		}
		const parts = createParts({ channel, label, stereo }, { node, area, track, knob });
		node.append(...parts?.nodes ?? []);
		return { node, parts, symbol, off, name, pan, panBar, value, knob, fill, meters, isWide: stereo === true, vertical, stop, shown: {} };
	}

	const fitNames = () => rows.forEach(({ name, off, vertical }) =>
	{
		fitText(name, vertical ? NAME_SIZE.vertical : NAME_SIZE.horizontal);
		if(!off.hidden)
		{
			fitText(off, OFF_SIZE);
		}
	});
	//on an upright phone the values next to a name take some of its width
	const nameObserver = new ResizeObserver(fitNames);

	function hideMeters()
	{
		rows.forEach(({ meters }) => meters.forEach((meter) => { meter.style.height = "0"; }));
	}

	onFontLoaded(fitNames);

	const faders = {
		/** end all movements, the values stay where they are */
		stop: () => rows.forEach((row) => row.stop()),

		show(channels)
		{
			faders.stop();
			rows.clear();
			channels.forEach((channel) => rows.set(channel.channel, createRow(channel)));
			container.replaceChildren(...[...rows.values()].map((row) => row.node));
			rows.forEach((row, channel) => faders.update(channel));
			fitNames();
			nameObserver.disconnect();
			rows.forEach(({ name }) => nameObserver.observe(name));
		},

		/** show the current values of a channel */
		update(channel)
		{
			const row = rows.get(channel);
			if(!row)
			{
				return;
			}
			const level = model.level(channel), pan = model.pan(channel);
			const isStereo = model.isStereo();
			const { shown } = row;
			row.parts?.update();
			const isSendOff = model.isSendOff(channel);
			row.shown = { level, pan, isStereo, isSendOff };
			if(shown.isSendOff !== isSendOff)
			{
				row.node.classList.toggle("off", isSendOff);
				row.off.hidden = !isSendOff;
				if(isSendOff)
				{
					fitText(row.off, OFF_SIZE);
				}
			}
			if(shown.isStereo === undefined || shown.level !== level || shown.isSendOff !== isSendOff)
			{
				row.node.classList.toggle("unknown", level === undefined);
				//only on these two, because everything inside of the element with it gets its style again
				[row.knob, row.fill].forEach((part) => part.style.setProperty("--position", `${toPosition(level ?? -150) * 100}%`));
				//a strip has no room for the unit
				setText(row.value, row.vertical ? formatLevel(level).replace(" dB", "") : formatLevel(level));
				row.knob.setAttribute("aria-valuetext", (level === undefined ? text("app.unknown") : formatLevel(level)) + (isSendOff ? `, ${text("app.sendOff")}` : ""));
				row.knob.setAttribute("aria-valuenow", level ?? -150);
			}
			if(shown.isStereo === isStereo && shown.pan === pan)
			{
				return;
			}
			setText(row.pan, isStereo ? formatPan(pan, row.isWide) : "");
			if(row.panBar)
			{
				const { bar, knob } = row.panBar;
				const [left, right] = spreadPan(pan ?? 0.5);
				bar.classList.toggle("mono", !isStereo);
				bar.classList.toggle("unknown", isStereo && pan === undefined);
				bar.classList.toggle("wide", isStereo && row.isWide);
				bar.style.setProperty("--pan", `${(isStereo ? pan ?? 0.5 : 0.5) * 100}%`);
				bar.style.setProperty("--left", `${left * 100}%`);
				bar.style.setProperty("--right", `${(1 - right) * 100}%`);
				knob.setAttribute("aria-disabled", !isStereo || pan === undefined);
				knob.setAttribute("aria-valuetext", isStereo ? formatPan(pan, row.isWide) : text("app.mono"));
				knob.setAttribute("aria-valuenow", Math.round(((pan ?? 0.5) - 0.5) * 200));
			}
		},

		/**
		 * Levels behind the vertical faders. Without data there is nothing to see.
		 * @param {Object.<number, [number, number]>} levels - left and right in dB
		 */
		setMeters(levels)
		{
			clearTimeout(metersTimer);
			metersTimer = setTimeout(hideMeters, METERS_TIMEOUT);
			rows.forEach(({ meters, isWide, vertical, node }, channel) =>
			{
				if(!vertical)
				{
					return;
				}
				const isSplit = isWide && model.isStereo();
				const [left, right] = levels[channel] ?? [-150, -150];
				node.classList.toggle("splitMeter", isSplit);
				(isSplit ? [left, right] : [Math.max(left, right), -150]).forEach((level, i) => { meters[i].style.height = `${toPosition(level) * 100}%`; });
			});
		},

		hideMeters,

		rename(channel, label)
		{
			const row = rows.get(channel);
			if(row)
			{
				row.name.textContent = label;
				row.knob.setAttribute("aria-label", label);
				row.panBar && setTextOf(row.panBar.knob, "aria-label", later("app.pan.label", { name: label }));
				fitNames();
			}
		},

		/** the language has changed. Nothing moves, also not while a fader is held */
		translate()
		{
			rows.forEach((row, channel) =>
			{
				row.shown = {};
				faders.update(channel);
			});
			fitNames();
		},

		select: (selected) => rows.forEach((row, channel) => row.node.classList.toggle("selected", channel === selected))
	};
	return faders;
}
