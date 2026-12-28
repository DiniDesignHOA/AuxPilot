import { element, setText } from "./element.js";
import { attachDrag } from "./drag.js";
import { later, text } from "./texts.js";
import { fitText, onFontLoaded } from "./fitText.js";
import { dragLevel, dragPan, formatLevel, formatPan, isOff, spreadPan, stepLevel } from "./scale.js";
import { MARGIN_X, layoutStage, measure, placeOnStage, trayRows } from "./stageLayout.js";
import { findStacks } from "./stack.js";

const PAN_STEP = 0.02;
const NAME_SIZE = 16;

/** stacks and numbers are arranged again when nothing has moved for this long */
const SETTLE_AFTER = 150;

/**
 * The channels of one page around the musician: sideways is panorama, closer is louder.
 * @param {HTMLElement} container
 * @param {object} options
 * @param {object} options.model
 * @param {() => boolean} options.isLocked
 * @param {() => boolean} options.isPanFixed - only the level can be changed
 * @param {(channel: number) => void} options.onSelect
 */
export function createStage(container, { model, isLocked, isPanFixed, onSelect })
{
	const field = container.querySelector(".tiles");
	//the line runs behind the tiles, L and R are in front of them
	const spread = [container.querySelector(".spreadLine"), container.querySelector(".spreadMarks")];
	const unknownLabel = container.querySelector(".unknownChannels");
	const tiles = new Map();
	let selected = null;
	let front = 0;
	let rows = 1;
	/** asking for it while tiles move would make the browser lay out the page twice per frame */
	let size = { width: 0, height: 0 };
	let settleTimer = null;
	/** tiles are moving. Until they rest, nothing but their place changes */
	let isMoving = false;

	function createTile({ channel, label, colour, stereo })
	{
		const name = element("span", { className: "name", textContent: label });
		const badge = element("span", { className: "badge" });
		const node = element("button", { className: "tile" }, name, element("span", { className: "sendOff", textContent: later("app.sendOff") }), badge);
		node.style.setProperty("--channel-color", colour);
		const tile = { channel, node, name, badge, colour, isWide: stereo === true, z: 0, isFromTray: false, hasMoved: false, place: null };

		let wasSelected, start;
		tile.stop = attachDrag(node, {
			horizontal: false,
			onPress()
			{
				if(isLocked())
				{
					return false;
				}
				wasSelected = selected === channel;
				onSelect(channel);
				return true;
			},
			onTap: () => wasSelected && showNext(tile),
			onStart()
			{
				if(isLocked() || !tile.place || !model.hold(channel))
				{
					return false;
				}
				const { scale, panWidth } = measure(container.clientWidth, container.clientHeight, rows);
				start = { level: model.level(channel), pan: model.pan(channel), isPanFixed: isPanFixed(), scale, panWidth };
				startMoving(tile);
				return true;
			},
			onMove(x, y)
			{
				model.setLevel(channel, dragLevel(start.level, y / start.scale));
				//the place in the tray says nothing about the panorama, so pulling out changes only the level
				//releasing the panorama while a finger is down must not let the tile jump sideways
				if(model.isStereo() && !tile.isFromTray && !start.isPanFixed && !isPanFixed())
				{
					model.setPan(channel, dragPan(start.pan, x / start.panWidth));
				}
			},
			onEnd()
			{
				model.release(channel);
				settle();
			}
		});
		node.addEventListener("keydown", (event) => onKey(event, tile));
		return tile;
	}

	/** bring the next channel to the front that can't be tapped, because this one covers it */
	function showNext(tile)
	{
		for(const [owner, [next]] of findStacks(visiblePlaces()))
		{
			if(owner.channel === tile.channel)
			{
				onSelect(next.channel);
				return;
			}
		}
	}

	function onKey(event, tile)
	{
		if(isLocked())
		{
			return;
		}
		if(event.key === "Enter" || event.key === " ")
		{
			event.preventDefault();
			selected === tile.channel ? showNext(tile) : onSelect(tile.channel);
			tiles.get(selected).node.focus({ preventScroll: true });
			return;
		}
		const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
		if(direction && tile.place && model.hold(tile.channel))
		{
			event.preventDefault();
			onSelect(tile.channel);
			if(direction[1])
			{
				model.setLevel(tile.channel, stepLevel(model.level(tile.channel), direction[1]));
			}
			else if(model.isStereo() && !isPanFixed())
			{
				model.setPan(tile.channel, dragPan(model.pan(tile.channel), direction[0] * PAN_STEP));
			}
			model.release(tile.channel);
		}
	}

	const visiblePlaces = () => [...tiles.values()]
		.filter((tile) => tile.place)
		.map((tile) => ({ ...tile.place, z: tile.z, channel: tile.channel }));

	/** a tile is about to leave its place. The number on it belongs to the stack, which stays */
	function startMoving(tile)
	{
		hideBadge(tile);
		showHeld(tile);
	}

	function hideBadge({ badge })
	{
		if(!badge.hidden)
		{
			badge.hidden = true;
		}
	}

	function showHeld({ channel, node, isFromTray })
	{
		const isHeld = model.isHeld(channel);
		node.classList.toggle("held", isHeld);
		node.classList.toggle("pulledOut", isHeld && isFromTray); //slides to its panorama
	}

	function settleSoon()
	{
		clearTimeout(settleTimer);
		settleTimer = setTimeout(settle, SETTLE_AFTER);
	}

	/** arrange everything, as soon as no finger holds a channel any more */
	function settle()
	{
		clearTimeout(settleTimer);
		if(model.isAnyHeld())
		{
			tiles.forEach(showHeld);
			settleSoon();
			return;
		}
		isMoving = false;
		layout();
	}

	/**
	 * Move only the tiles that have changed. All others keep their place, their order and their number.
	 * @returns {boolean} false when everything has to be arranged
	 */
	function moveTiles(changed)
	{
		const { width, height } = size;
		const list = [...tiles.values()];
		const moves = list.flatMap((tile, index) =>
		{
			if(!changed.has(tile.channel))
			{
				return [];
			}
			const values = { level: model.level(tile.channel), pan: model.pan(tile.channel) };
			const place = tile.isFromTray && isOff(values.level ?? 0) ? tile.settled : placeOnStage({ width, height, rows, isStereo: model.isStereo() }, values, index, list.length);
			return [{ tile, values, place }];
		});
		if(moves.some(({ tile, place }) => !tile.place || !place)) //it wasn't known before, or isn't any more
		{
			return false;
		}
		isMoving = true;
		for(const { tile, values, place } of moves)
		{
			const old = tile.place;
			tile.place = place;
			if(["x", "y", "width"].some((measure) => old[measure] !== place[measure]))
			{
				hideBadge(tile);
				tile.node.classList.toggle("streaming", tile.hasMoved);
				tile.hasMoved = true;
				showPlace(tile);
			}
			showHeld(tile);
			describe(tile, values);
			showOff(tile);
			if(tile.channel === selected)
			{
				showSpread(width);
			}
		}
		settleSoon();
		return true;
	}

	const showPlace = ({ node, place }) => Object.assign(node.style, { //the same value again costs nothing
		 left: `${place.x}px`, top: `${place.y}px`, width: `${place.width}px`, height: `${place.height}px` });

	function describe({ channel, node, name, isWide }, { level, pan })
	{
		node.setAttribute("aria-label", [name.textContent, formatLevel(level), model.isStereo() ? formatPan(pan, isWide) : text("app.mono"), ...model.isSendOff(channel) ? [text("app.sendOff")] : []].join(", "));
	}

	function showOff(tile)
	{
		const isSendOff = model.isSendOff(tile.channel);
		if(tile.isSendOff !== isSendOff)
		{
			tile.isSendOff = isSendOff;
			tile.node.classList.toggle("off", isSendOff);
			fitNames([tile]);
		}
	}

	function layout()
	{
		const width = container.clientWidth, height = container.clientHeight;
		size = { width, height };
		if(!width || !height)
		{
			return; //not on the screen
		}
		const isStereo = model.isStereo();
		const list = [...tiles.values()];
		const channels = list.map(({ channel, isFromTray }) => ({ level: model.level(channel), pan: model.pan(channel), isHeld: model.isHeld(channel), isFromTray }));
		if(!model.isAnyHeld()) //the measures must not change under a finger
		{
			const places = layoutStage({ width, height, rows: 1, isStereo }, channels);
			rows = trayRows(width, places.filter((place) => place?.isInTray).length);
		}
		container.style.setProperty("--tray", `${measure(width, height, rows).trayHeight}px`);
		container.style.setProperty("--zero", `${measure(width, height, rows).toY(0.631)}px`);
		container.style.setProperty("--minus10", `${measure(width, height, rows).toY(0.398)}px`);

		layoutStage({ width, height, rows, isStereo }, channels).forEach((place, i) =>
		{
			const { node, z } = list[i];
			list[i].place = list[i].settled = place;
			if(!model.isAnyHeld())
			{
				list[i].isFromTray = place?.isInTray === true;
			}
			node.hidden = !place;
			if(place)
			{
				showPlace(list[i]);
				node.style.zIndex = z;
			}
			showHeld(list[i]);
			list[i].hasMoved = false;
			node.classList.toggle("streaming", false);
			node.classList.toggle("wide", isStereo && list[i].isWide);
			node.classList.toggle("selected", list[i].channel === selected);
			node.setAttribute("aria-pressed", list[i].channel === selected);
			describe(list[i], channels[i]);
			showOff(list[i]);
		});

		showSpread(width);
		fitNames(list);

		const counts = new Map([...findStacks(visiblePlaces())].map(([owner, under]) => [owner.channel, under.length + 1]));
		for(const { channel, badge } of list)
		{
			badge.hidden = !counts.has(channel) || model.isHeld(channel);
			if(counts.has(channel))
			{
				setText(badge, String(counts.get(channel)));
			}
		}
		const unknown = list.filter(({ place }) => !place).map(({ name }) => name.textContent);
		unknownLabel.hidden = unknown.length === 0;
		setText(unknownLabel, later("app.mix.stillUnknown", { names: unknown.join(", ") }));
	}

	/** the line from left to right of the selected stereo channel */
	function showSpread(width)
	{
		const tile = tiles.get(selected);
		const isShown = tile?.isWide === true && model.isStereo() && tile.place !== null && !tile.place.isInTray;
		for(const part of spread)
		{
			part.hidden = !isShown;
			if(!isShown)
			{
				continue;
			}
			const [left, right] = spreadPan(model.pan(selected)).map((side) => MARGIN_X + side * (width - 2 * MARGIN_X));
			Object.assign(part.style, { left: `${left}px`, width: `${right - left}px`, top: `${tile.place.y}px` });
			part.style.setProperty("--channel-color", tile.colour);
			part.classList.toggle("held", model.isHeld(selected));
		}
	}

	/** only when name or width have changed, measuring is slow */
	function fitNames(list)
	{
		for(const tile of list.filter(({ place }) => place))
		{
			const key = `${tile.name.textContent} ${tile.place.width} ${tile.isSendOff}`;
			if(tile.fitted !== key)
			{
				tile.fitted = key;
				fitText(tile.name, NAME_SIZE);
			}
		}
	}

	/** a new size or new tiles: whatever was moving has another place now */
	function arrange()
	{
		clearTimeout(settleTimer);
		isMoving = false;
		layout();
	}

	new ResizeObserver(arrange).observe(container);
	onFontLoaded(() =>
	{
		tiles.forEach((tile) => { tile.fitted = null; });
		if(container.clientWidth > 0) //otherwise they are measured when the stage is shown
		{
			fitNames([...tiles.values()]);
		}
	});

	const stage = {
		/** end all movements, the values stay where they are */
		stop: () => tiles.forEach((tile) => tile.stop()),

		show(channels)
		{
			stage.stop();
			tiles.clear();
			channels.forEach((channel) => tiles.set(channel.channel, createTile(channel)));
			//the first channel is in front
			[...tiles.values()].reverse().forEach((tile) => { tile.z = ++front; });
			if(tiles.has(selected)) //stays in front when the view or the page changes
			{
				tiles.get(selected).z = ++front;
			}
			field.replaceChildren(...[...tiles.values()].map(({ node }) => node));
			container.classList.toggle("mono", !model.isStereo());
			setText(container.querySelector(".left"), later(model.isStereo() ? "app.mix.left" : "app.mono"));
			arrange();
		},

		/**
		 * Show new values
		 * @param {Set<number>} changed
		 */
		update(changed)
		{
			if([...changed].some((channel) => tiles.has(channel)) && size.width && !moveTiles(changed))
			{
				layout();
			}
		},

		rename(channel, label)
		{
			if(tiles.has(channel))
			{
				tiles.get(channel).name.textContent = label;
				layout();
			}
		},

		/** the language has changed. No tile moves */
		translate()
		{
			tiles.forEach((tile) =>
			{
				describe(tile, { level: model.level(tile.channel), pan: model.pan(tile.channel) });
				tile.fitted = null;
			});
			if(size.width) //otherwise they are measured when the stage is shown
			{
				fitNames([...tiles.values()]);
			}
		},

		/** the selected channel is always in front. Only this changes the order. */
		select(channel)
		{
			if(channel !== selected && tiles.has(channel))
			{
				tiles.get(channel).z = ++front;
			}
			selected = channel;
			if(isMoving)
			{
				tiles.forEach(({ channel: other, node, z }) =>
				{
					node.style.zIndex = z;
					node.classList.toggle("selected", other === selected);
					node.setAttribute("aria-pressed", other === selected);
				});
				showSpread(size.width);
				return;
			}
			layout();
		}
	};
	return stage;
}
