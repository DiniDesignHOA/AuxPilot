import { element, setText } from "./element.js";
import { createFaders } from "./faders.js";
import { createPainter } from "./frame.js";
import { createStage } from "./stage.js";
import { createModel } from "./model.js";
import { buildPages } from "./pages.js";
import { createPanButtons } from "./panButtons.js";
import { isMoreShown, isPanFixed, recallView, rememberView, setMoreShown, setPanFixed } from "./memory.js";
import { formatLevel, formatPan, nudgeLevel } from "./scale.js";
import { tileColour } from "./colour.js";
import { chooseLayout } from "./layout.js";
import { fitText, onFontLoaded } from "./fitText.js";
import { lookOf } from "./suggest.js";
import { showToast } from "./toast.js";
import { later, onLanguage, setTextOf, text } from "./texts.js";

/** a new name can move a channel to another page. Not while a finger is on a fader */
const REGROUP_AGAIN_AFTER = 500;
const REARRANGE_AGAIN_AFTER = 100;
const EXAMPLE_HINT_TIMEOUT = 1000;

/** on an upright tablet, more groups get two rows */
const MAX_TABS_IN_ROW = 6;

const PAGE_NAME_SIZE = { upright: 17, landscape: 14 };
const MIX_NAME_SIZE = { tablet: 26, upright: 22, landscape: 17 };

const view = document.getElementById("mix");
const nameLabel = document.getElementById("mixName");
const snapshotLabel = document.getElementById("snapshot");
const changeButton = document.getElementById("changeMix");
const lockButton = document.getElementById("lock");
const tabs = document.getElementById("groups");
const viewSwitch = document.getElementById("viewSwitch");
const viewButtons = { faders: document.getElementById("showFaders"), stage: document.getElementById("showStage"), both: document.getElementById("showBoth") };
const header = view.querySelector("header");
const footer = view.querySelector("footer");
const pager = document.getElementById("pager");
const pageName = document.getElementById("pageName");
const moreButton = document.getElementById("more");
const turnButtons = [document.getElementById("previousPage"), document.getElementById("nextPage")];
const fadersView = document.getElementById("faders");
const stageView = document.getElementById("stage");
const selectedName = document.getElementById("selectedName");
const exampleHint = document.getElementById("exampleMeters");
const fixPanButton = document.getElementById("fixPan");
const reloadButton = document.getElementById("reload");

/**
 * The view of an open mix
 * @param {object} callbacks
 * @param {(message: object) => void} callbacks.send
 * @param {() => void} callbacks.onChangeMix
 * @param {(mayReload: () => boolean) => void} [callbacks.onReload] - load the page again, unless something is being moved
 * @param {() => void} [callbacks.onReady] - the mix is open and all its values are known
 */
export function createMixView({ send, onChangeMix, onReload, onReady })
{
	let mix = null;
	let channels = [];
	let pages = [];
	let layout = null;
	let wantedView = "faders";
	let regroupTimer = null, rearrangeTimer = null, exampleTimer = null;
	let page = 0;
	let selected = null;
	let isLocked = false;
	let isFixed = false;
	/** in a low window the buttons take the place of the faders. They are only there until a group is chosen */
	let isReplaced = false;
	/** the selected channel was hidden. Nothing is selected until the next touch */
	let isSelectionGone = false;

	const model = createModel({ send, onChange: (channel) => painter.add(channel), onComplete: onReady });
	const faders = createFaders(fadersView, { model, isVertical: () => layout.isVertical, isLocked: () => isLocked, isPanFixed: () => isFixed, onSelect: select });
	const stage = createStage(stageView, { model, isLocked: () => isLocked, isPanFixed: () => isFixed, onSelect: select });
	const panButtons = createPanButtons(document.getElementById("panButtons"), setPan);

	/** faders and stage are two views of the same values */
	const painter = createPainter((changed) =>
	{
		changed.forEach(faders.update);
		if(!stageView.hidden)
		{
			stage.update(changed);
		}
		if(changed.has(selected))
		{
			showSelected();
		}
	});

	function select(channel)
	{
		selected = channel;
		isSelectionGone = isSelectionGone && channel === null;
		faders.select(channel);
		stage.select(channel);
		showSelected();
		remember();
	}

	/** loading the page again brings back the same view */
	function remember()
	{
		if(mix && selected !== null)
		{
			rememberView({ mix: mix.channel, view: wantedView, channel: selected, isLocked });
		}
	}

	const selectedChannel = () => pages[page]?.channels.find(({ channel }) => channel === selected);

	function showSelected()
	{
		const channel = selectedChannel();
		const pan = model.pan(selected);
		const isWide = channel?.stereo === true;
		const panText = mix?.stereo ? formatPan(pan, isWide) : text("app.mono");
		if(selectedName.textContent !== (channel?.label ?? "")) //measuring with every value would be slow
		{
			selectedName.textContent = channel?.label ?? "";
			fitSelectedName();
		}
		//the faders show the level themselves
		setText(document.getElementById("selectedValue"), !channel ? "" :
			layout?.view === "stage" ? `${formatLevel(model.level(selected))}, ${panText}` : panText);
		panButtons.update(pan, isLocked || isFixed, isWide);
	}

	function nudge(direction)
	{
		if(!isLocked && model.hold(selected))
		{
			model.setLevel(selected, nudgeLevel(model.level(selected), direction));
			model.release(selected);
		}
	}

	function setPan(pan)
	{
		const isAllowed = pan === 0.5 || !selectedChannel()?.stereo;
		if(!isLocked && !isFixed && isAllowed && model.hold(selected))
		{
			model.setPan(selected, pan);
			model.release(selected);
		}
	}

	/** Only this device stops changing the panorama, so there is nothing to send */
	function showPanFixed()
	{
		view.classList.toggle("panFixed", isFixed);
		fixPanButton.disabled = isLocked;
		fixPanButton.setAttribute("aria-pressed", isFixed);
		setText(document.getElementById("fixPanLabel"), later(isFixed ? "app.mix.panFixed" : "app.mix.fixPan"));
		showSelected();
	}

	function stopMoving()
	{
		faders.stop();
		stage.stop();
	}

	/** follow the size of the window and the chosen view. The selected channel stays selected and visible. */
	function applyLayout()
	{
		if(!mix)
		{
			return;
		}
		const { clientWidth: width, clientHeight: height } = document.documentElement;
		//somebody in front of a wedge hears no panorama
		const next = chooseLayout({ width, height, view: wantedView, hasStage: mix.type !== "wedge" });
		if(JSON.stringify(next) === JSON.stringify(layout))
		{
			return;
		}
		stopMoving();
		layout = next;
		view.classList.toggle("phone", layout.isPhone);
		view.classList.toggle("tablet", !layout.isPhone);
		view.classList.toggle("landscape", layout.isLandscape);
		view.classList.toggle("stacked", layout.isStacked);
		view.classList.toggle("vertical", layout.isVertical);
		view.classList.toggle("horizontal", !layout.isVertical);
		view.dataset.view = layout.view;
		view.style.setProperty("--page-size", layout.pageSize);
		arrange();
		isReplaced = false;
		viewButtons.both.hidden = layout.isPhone;
		fadersView.hidden = layout.view === "stage";
		stageView.hidden = layout.view === "faders";
		Object.entries(viewButtons).forEach(([name, button]) => button.setAttribute("aria-pressed", name === layout.view));
		rebuildPages();
	}

	/** some buttons have another place on every kind of device */
	function arrange()
	{
		const isColumn = layout.isPhone && layout.isLandscape;
		if(layout.isLow)
		{
			footer.append(changeButton);
		}
		else
		{
			lockButton.before(changeButton);
		}
		if(layout.isPhone)
		{
			document.getElementById("controls").append(reloadButton);
		}
		else
		{
			changeButton.before(reloadButton);
		}
		if(layout.isPhone && !isColumn)
		{
			header.after(viewSwitch);
		}
		else
		{
			exampleHint.after(viewSwitch);
		}
		if(isColumn)
		{
			viewSwitch.after(pager);
			viewSwitch.append(fixPanButton);
		}
		else
		{
			footer.prepend(pager);
			if(layout.isPhone)
			{
				moreButton.before(fixPanButton);
			}
			else
			{
				document.getElementById("panButtons").append(fixPanButton);
			}
		}
	}

	/** whether there is no room for the faders next to panorama and groups */
	const mustReplace = () => layout.isPhone && layout.isLandscape && (layout.isLow || pages.length > MAX_TABS_IN_ROW);

	function showMore()
	{
		const isShown = mustReplace() ? isReplaced : isMoreShown();
		view.classList.toggle("more", isShown);
		view.classList.toggle("replaced", mustReplace());
		setText(moreButton, later(isShown ? "app.mix.less" : "app.mix.more"));
		moreButton.setAttribute("aria-expanded", isShown);
		setTextOf(moreButton, "aria-label", later(isShown ? "app.mix.showLess" : "app.mix.showMore"));
	}

	function pickPage(index)
	{
		isSelectionGone = false;
		isReplaced = false;
		showMore();
		showPage(index);
	}

	/** one line, see mix.css. Only very long names use several on a small phone */
	function fitSelectedName()
	{
		selectedName.style.whiteSpace = "";
		fitText(selectedName, layout?.isPhone ? 16 : 18);
		const isTooLong = selectedName.scrollWidth > selectedName.clientWidth;
		selectedName.style.whiteSpace = isTooLong ? "normal" : "";
		selectedName.style.lineHeight = isTooLong ? "10px" : "";
	}

	/** names that are too long for their place get smaller */
	function fitLabels()
	{
		const isColumn = layout?.isPhone && layout.isLandscape;
		fitText(nameLabel, MIX_NAME_SIZE[!layout?.isPhone ? "tablet" : isColumn ? "landscape" : "upright"]);
		if(!isColumn)
		{
			nameLabel.style.lineHeight = ""; //one line above the name of the snapshot
		}
		fitSelectedName();
		fitText(pageName, isColumn ? PAGE_NAME_SIZE.landscape : PAGE_NAME_SIZE.upright);
	}

	function rebuildPages()
	{
		const oldName = pages[page]?.name;
		pages = buildPages(channels.map((channel) => ({ ...channel, ...lookOf(channel) })), layout.pageSize);
		tabs.hidden = pages.length < 2;
		tabs.style.setProperty("--columns", pages.length > MAX_TABS_IN_ROW ? Math.ceil(pages.length / 2) : pages.length);
		tabs.replaceChildren(...pages.map(({ name }, index) => element("button", { textContent: name, onclick: () => pickPage(index) })));
		turnButtons.forEach((button) => { button.hidden = pages.length < 2; });
		showMore();
		document.getElementById("noChannels").hidden = pages.length > 0;
		view.classList.toggle("empty", pages.length === 0);
		const places = [
			pages.findIndex((candidate) => candidate.channels.some(({ channel }) => channel === selected)),
			pages.findIndex(({ name }) => name === oldName),
			Math.min(page, pages.length - 1)
		];
		showPage(places.find((place) => place >= 0) ?? 0);
	}

	/** names decide about groups, colours and symbols */
	function regroup()
	{
		clearTimeout(regroupTimer);
		if(model.isAnyHeld())
		{
			regroupTimer = setTimeout(regroup, REGROUP_AGAIN_AFTER);
		}
		else if(mix)
		{
			rebuildPages();
		}
	}

	/**
	 * What the settings of the mix decide
	 * @param {boolean} isSame - the mix was open before
	 */
	function applySettings(isSame)
	{
		const wasFixable = isSame && !fixPanButton.hidden;
		const hasStage = mix.type !== "wedge";
		viewSwitch.hidden = !hasStage;
		//without the stage there is no button to release it again
		fixPanButton.hidden = !mix.stereo || !hasStage;
		isFixed = !fixPanButton.hidden && (wasFixable ? isFixed : isPanFixed(mix));
		layout = null;
		applyLayout();
		showPanFixed();
	}

	/** new settings can move everything to another place. Not while a finger is on a fader */
	function rearrange()
	{
		clearTimeout(rearrangeTimer);
		if(model.isAnyHeld())
		{
			rearrangeTimer = setTimeout(rearrange, REARRANGE_AGAIN_AFTER);
		}
		else if(mix)
		{
			applySettings(true);
		}
	}

	function setLocked(locked)
	{
		isLocked = locked;
		stopMoving();
		view.classList.toggle("locked", locked);
		changeButton.disabled = reloadButton.disabled = locked;
		setText(lockButton, later(locked ? "app.mix.unlock" : "app.mix.lock"));
		lockButton.setAttribute("aria-pressed", locked);
		showPanFixed();
		remember();
	}

	function showPage(index)
	{
		page = index;
		const visible = pages[page]?.channels ?? [];
		faders.show(visible);
		stage.show(visible);
		const isVisible = visible.some(({ channel }) => channel === selected);
		select(isVisible ? selected : isSelectionGone ? null : visible[0]?.channel ?? null);
		[...tabs.children].forEach((tab, i) => tab.setAttribute("aria-pressed", i === page));
		pageName.textContent = pages[page]?.name ?? "";
		fitLabels();
	}

	/** everything stays where it is, also a fader that is held */
	onLanguage(() =>
	{
		if(mix)
		{
			[...tabs.children].forEach((tab, i) => { tab.textContent = pages[i].name; });
			pageName.textContent = pages[page]?.name ?? "";
			faders.translate();
			stage.translate();
			showSelected();
			fitLabels();
		}
	});

	Object.entries(viewButtons).forEach(([name, button]) => button.addEventListener("click", () =>
	{
		wantedView = name;
		applyLayout();
		remember();
	}));
	turnButtons.forEach((button, i) => button.addEventListener("click", () => pickPage((page + (i ? 1 : -1) + pages.length) % pages.length)));
	moreButton.addEventListener("click", () =>
	{
		stopMoving();
		if(mustReplace())
		{
			isReplaced = !isReplaced;
		}
		else
		{
			setMoreShown(!isMoreShown());
		}
		showMore();
		if(mustReplace() && !isReplaced)
		{
			showPage(page); //names that changed in the meantime couldn't be measured
		}
	});
	//the last value before turning the device stays, also when the layout doesn't change
	window.addEventListener("orientationchange", stopMoving);
	//wiping down can end full screen, the finger then means something else
	for(const type of ["fullscreenchange", "webkitfullscreenchange"])
	{
		document.addEventListener(type, stopMoving);
	}
	window.addEventListener("resize", () =>
	{
		stopMoving();
		applyLayout();
	});
	//some browsers report the new size late
	new ResizeObserver(applyLayout).observe(view);
	//the title gets another width when something next to it appears
	const labelObserver = new ResizeObserver(fitLabels);
	[nameLabel, selectedName].forEach((label) => labelObserver.observe(label));
	onFontLoaded(fitLabels);
	document.getElementById("quieter").addEventListener("click", () => nudge(-1));
	document.getElementById("louder").addEventListener("click", () => nudge(1));
	fixPanButton.addEventListener("click", () =>
	{
		isFixed = !isFixed;
		setPanFixed(mix, isFixed);
		showPanFixed();
	});
	reloadButton.addEventListener("click", () =>
	{
		const mayReload = () => !model.isAnyHeld();
		if(mayReload())
		{
			onReload(mayReload);
		}
	});
	lockButton.addEventListener("click", () => setLocked(!isLocked));
	changeButton.addEventListener("click", () =>
	{
		stopMoving(); //sends the final values
		onChangeMix();
	});

	return {
		/**
		 * Open a mix. After a lost connection the same mix keeps its view, page, selection and lock.
		 */
		open(newMix, newChannels)
		{
			const isSame = mix?.channel === newMix.channel;
			mix = newMix;
			channels = newChannels;
			view.hidden = false;
			nameLabel.textContent = mix.label;
			view.style.setProperty("--mix-color", tileColour(mix.colour));
			if(!isSame)
			{
				const stored = recallView(mix);
				selected = stored?.channel ?? null;
				page = 0;
				pages = [];
				isSelectionGone = false;
				wantedView = Object.hasOwn(viewButtons, stored?.view) ? stored.view : "faders";
				setLocked(stored?.isLocked === true);
			}
			model.open(mix, channels.map(({ channel }) => channel));
			applySettings(isSame);
		},

		/**
		 * The admin has changed something while the mix is open. No fader jumps, and nothing that is
		 * being moved goes over to another channel.
		 */
		change(newMix, newChannels)
		{
			const isGone = ({ channel }) => !newChannels.some((other) => other.channel === channel);
			const ended = channels.filter((channel) => isGone(channel) && (channel.channel === selected || model.isHeld(channel.channel)));
			const isEmptied = newChannels.length === 0;
			//most changes are none of this mix's business and must not disturb anybody
			const arrangement = () => JSON.stringify([mix.type, mix.stereo, channels]);
			const before = arrangement();
			mix = newMix;
			channels = newChannels;
			model.change(mix, channels.map(({ channel }) => channel));
			nameLabel.textContent = mix.label;
			fitLabels();
			view.style.setProperty("--mix-color", tileColour(mix.colour));
			if(ended.length > 0 && !isEmptied) //otherwise the page says so
			{
				showToast(() => text("app.mix.hidden", { names: ended.map(({ label }) => label).join(text("app.mix.betweenNames")) }));
			}
			//the buttons for the selected channel must not change another one all of a sudden
			isSelectionGone = isSelectionGone || ended.some(({ channel }) => channel === selected);
			if(arrangement() !== before)
			{
				rearrange();
			}
		},

		close()
		{
			this.disconnect();
			mix = null;
			view.hidden = true;
		},

		/** nothing is known without a connection, and nothing may be sent when it comes back */
		disconnect()
		{
			clearTimeout(regroupTimer);
			clearTimeout(rearrangeTimer);
			model.close();
			stopMoving();
			faders.hideMeters();
			exampleHint.hidden = true;
		},

		/** end all movements and send their final values */
		stop: stopMoving,

		receive: model.receive,

		renameMix(label)
		{
			nameLabel.textContent = label;
			fitLabels();
			if(isFixed)
			{
				setPanFixed(mix, true); //the name belongs to what is remembered
			}
		},

		/** the label in the list of channels has already changed */
		renameChannel(channel, label)
		{
			faders.rename(channel, label);
			stage.rename(channel, label);
			regroup();
		},

		/** levels made up by the simulated desk */
		setExampleMeters(levels)
		{
			if(!mix || layout.isPhone || layout.view === "stage")
			{
				exampleHint.hidden = true;
				return;
			}
			faders.setMeters(levels);
			exampleHint.hidden = false;
			clearTimeout(exampleTimer);
			exampleTimer = setTimeout(() => { exampleHint.hidden = true; }, EXAMPLE_HINT_TIMEOUT);
		},

		setSnapshot(name)
		{
			snapshotLabel.textContent = name ?? "";
			snapshotLabel.hidden = !name;
		}
	};
}
