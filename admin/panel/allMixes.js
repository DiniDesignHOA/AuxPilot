import { connect } from "/app/connection.js";
import { element, setText } from "/app/element.js";
import { createFaders } from "/app/faders.js";
import { createPainter } from "/app/frame.js";
import { deviceName, randomName } from "/app/memory.js";
import { createModel } from "/app/model.js";
import { buildPages } from "/app/pages.js";
import { formatLevel } from "/app/scale.js";
import { lookOf } from "/app/suggest.js";
import { tileColour } from "/app/colour.js";
import { createStripParts } from "/admin/panel/stripParts.js";
import { describeDevices, describeName } from "/admin/panel/overview.js";
import { readToken } from "/admin/panel/server.js";
import { text } from "/app/texts.js";

const t = (key, values) => text(`allMixes.${key}`, values);
const l = (key) => () => t(key);

const STRIPS = 12, MIN_STRIP = 64, GAP = 4;
const HIGHEST = 10;

const TOKEN_AGAIN_AFTER = 1000;
const REARRANGE_AGAIN_AFTER = 100;

/**
 * All mixes for the admin, like entwurf/Main.dc.html. Opening it, turning pages and changing the mix
 * send nothing to the desk. The server checks every change, too.
 * @param {number} [number] - of the mix to show, otherwise the first one
 */
export function createAllMixes(number)
{
	let mixes = [], channels = [], pages = [];
	let mix = null, wanted = number, page = 0, size = 0;
	let isFine = false;
	/** connected, and the server has told the settings */
	let isReady = false;
	/** only with a password */
	let mayChange = false;
	let overview = null;
	let connection = null, isClosed = false, rearrangeTimer = null;

	const model = createModel({ send: (message) => connection.send(message), onChange: (channel) => painter.add(channel) });
	const isLocked = () => !isReady || !mayChange;

	const strips = element("div", { id: "faders" });
	const faders = createFaders(strips, {
		model, isLocked,
		isVertical: () => true,
		isPanFixed: () => false,
		isFine: () => isFine,
		onSelect() {},
		createParts: (channel, row) => createStripParts(channel, row, { model, isLocked, limit: mix.maxLevel, isHidden: !mix.channels.includes(channel.channel) })
	});
	const painter = createPainter((changed) => changed.forEach(faders.update));

	const title = element("h1"), kind = element("div", { className: "kind" }), snapshot = element("div", { className: "snapshot" });
	const deskText = element("span"), desk = element("div", { className: "desk" }, element("span", { className: "dot" }), deskText);
	const fine = element("button", { className: "control", textContent: l("fine"), title: l("fineHint"), onclick: () => { isFine = !isFine; showFine(); } });
	const list = element("nav", { className: "mixButtons", label: l("mixes") });
	const tabs = element("nav", { className: "tabs", label: l("groups") });
	const legend = element("div", { className: "legend", textContent: l("hiddenLegend") });
	const viewOnly = element("p", { className: "viewOnly", hidden: true }, element("span", { textContent: l("viewOnly") }), " ", element("a", { href: "/admin/password", textContent: l("viewOnlyLink") }));
	const waitingTitle = element("h2"), waiting = element("div", { className: "waiting" }, waitingTitle, element("p", { textContent: l("waiting") }));
	waiting.setAttribute("role", "status");
	const area = element("div", { className: "stripArea vertical tablet" }, strips, waiting);

	const example = element("div", { className: "example", hidden: true, textContent: l("exampleMeters") });
	let exampleTimer = null;

	const showFine = () => fine.setAttribute("aria-pressed", isFine);
	showFine();

	/** nothing can be moved and nothing old is shown until the values are up to date */
	function showState()
	{
		const state = overview?.desk ?? "loading";
		desk.className = `desk ${state}`;
		setText(deskText, text(`overview.desk.${state}`));
		waiting.hidden = isReady;
		strips.inert = !isReady;
		setText(waitingTitle, state === "ready" ? t("connecting") : text(`overview.desk.${state}`));
		viewOnly.hidden = !isReady || mayChange;
	}

	function showMix()
	{
		title.textContent = mix ? describeName({ number: mix.channel, name: mix.label }) : "";
		kind.textContent = !mix ? "" : [t(mix.stereo ? "stereo" : "mono"), ...mix.maxLevel < HIGHEST ? [t("limit", { level: formatLevel(mix.maxLevel) })] : []].join(" · ");
	}

	const createEntry = ({ channel }) => element("a", { number: channel, href: `#all-mixes/${channel}` },
		element("span", { className: "colour" }), element("span", { className: "texts" }, element("span", { className: "name" }), element("span", { className: "info" })));

	/** in place, so the keyboard focus stays */
	function showList()
	{
		if([...list.children].map((entry) => entry.number).join() !== mixes.map(({ channel }) => channel).join())
		{
			list.replaceChildren(...mixes.map(createEntry));
		}
		mixes.forEach((entry, i) =>
		{
			const node = list.children[i];
			const devices = overview?.mixes.find((other) => other.number === entry.channel)?.devices ?? 0;
			node.style.setProperty("--mix-color", tileColour(entry.colour));
			setText(node.querySelector(".name"), describeName({ number: entry.channel, name: entry.label }));
			setText(node.querySelector(".info"), !entry.enabled ? t("closed") : devices ? describeDevices(devices) : "");
			node.classList.toggle("closed", !entry.enabled);
			node.setAttribute("aria-current", entry.channel === mix?.channel);
		});
	}

	/** as many channels next to each other as stay wide enough */
	const countStrips = () => Math.max(1, Math.min(STRIPS, Math.floor((strips.clientWidth + GAP) / (MIN_STRIP + GAP))));

	/** the pages for this window. The first channel of the page stays visible */
	function arrange()
	{
		const first = pages[page]?.channels[0]?.channel;
		size = countStrips();
		area.style.setProperty("--page-size", size);
		pages = buildPages(channels.map((channel) => ({ ...channel, ...lookOf(channel) })), size);
		page = Math.max(0, pages.findIndex((candidate) => candidate.channels.some(({ channel }) => channel === first)));
		tabs.replaceChildren(...(pages.length > 1 ? pages : []).map(({ name }, index) => element("button", { className: "control", textContent: name, onclick: () => showPage(index) })));
	}

	function showPage(index)
	{
		page = index;
		const visible = pages[page]?.channels ?? [];
		faders.show(visible);
		[...tabs.children].forEach((tab, i) => tab.setAttribute("aria-pressed", i === page));
		legend.hidden = visible.every(({ channel }) => mix.channels.includes(channel));
	}

	/** what the admin may do, not what musicians may */
	const settings = () => ({ channel: mix.channel, stereo: mix.stereo, maxLevel: HIGHEST });

	function open(next)
	{
		faders.stop(); //sends the last value, still to the old mix
		mix = next;
		connection.send({ mix: mix.channel });
		showMix();
		showList();
		arrange();
		//what is on the screen is asked first
		const order = [...pages[page]?.channels ?? [], ...pages.flatMap((other, i) => i === page ? [] : other.channels)];
		model.open(settings(), order.map(({ channel }) => channel));
		showPage(page);
	}

	/** new settings can move everything to another place. Not while a fader is held */
	function rearrange()
	{
		clearTimeout(rearrangeTimer);
		if(model.isAnyHeld())
		{
			rearrangeTimer = setTimeout(rearrange, REARRANGE_AGAIN_AFTER);
		}
		else if(isReady)
		{
			arrange();
			showPage(page);
		}
	}

	function onConfig(config)
	{
		const before = JSON.stringify([mix, channels, mayChange]);
		mixes = config.aux;
		channels = config.channels;
		mayChange = config.mayChange === true;
		setSnapshot(config.snapshot);
		//after another session the same number can be another mix
		const same = mix && mixes.find(({ channel, deskName }) => channel === mix.channel && (isReady || deskName === mix.deskName));
		const wasReady = isReady;
		isReady = mixes.length > 0;
		showState();
		if(!isReady)
		{
			return;
		}
		if(!wasReady || !same)
		{
			open(same ?? mixes.find(({ channel }) => channel === wanted) ?? mixes[0]);
			return;
		}
		mix = same;
		model.change(settings(), channels.map(({ channel }) => channel));
		showMix();
		showList();
		if(JSON.stringify([mix, channels, mayChange]) !== before)
		{
			rearrange();
		}
	}

	let snapshotName = null;
	function setSnapshot(name)
	{
		snapshotName = name;
		snapshot.textContent = name ? t("snapshot", { name }) : "";
		snapshot.title = name ?? "";
	}

	/** nothing is known without a connection, and nothing is sent when it comes back */
	function disconnect()
	{
		isReady = false;
		clearTimeout(rearrangeTimer);
		model.close();
		faders.stop();
		faders.hideMeters();
		showState();
	}

	const events = new AbortController();

	async function start()
	{
		const token = await readToken();
		if(isClosed)
		{
			return;
		}
		if(!token)
		{
			setTimeout(start, TOKEN_AGAIN_AFTER);
			return;
		}
		connection = connect(`ws://${location.host}/admin?panel=1&device=${deviceName()}&page=${randomName()}`, {
			protocols: [token],
			onMessage(message)
			{
				if(message.config)
				{
					onConfig(message.config);
				}
				else if(message.exampleMeters)
				{
					faders.setMeters(message.exampleMeters);
					example.hidden = false;
					clearTimeout(exampleTimer);
					exampleTimer = setTimeout(() => { example.hidden = true; }, 1000);
				}
				else if(message.address === "/SnapshotName")
				{
					setSnapshot(message.args[0]);
				}
				else if(message.address)
				{
					model.receive(message.address, message.args);
				}
			},
			async onLost()
			{
				disconnect();
				const current = isClosed ? null : await readToken();
				if(current && current !== token && !isClosed)
				{
					location.reload(); //the server has been started again
				}
			},
			onDoubt()
			{
				faders.stop();
				isReady = false;
				showState();
			},
			onConfirmed()
			{
				isReady = mix !== null;
				showState();
				pages[page]?.channels.forEach(({ channel }) => painter.add(channel)); //their buttons were locked
			}
		});
		const listen = (target, type, listener) => target.addEventListener(type, listener, { signal: events.signal });
		listen(window, "pagehide", () => { faders.stop(); connection.leave(); });
		listen(window, "pageshow", (event) => event.persisted && connection.check());
		listen(window, "online", () => connection.check());
		listen(document, "visibilitychange", () => document.visibilityState === "visible" && connection.check());
		listen(window, "resize", () => faders.stop());
	}

	const observer = new ResizeObserver(() =>
	{
		if(isReady && countStrips() !== size)
		{
			faders.stop();
			rearrange();
		}
	});
	observer.observe(strips);
	showState();
	start();

	return {
		element: element("div", { className: "allMixes" },
			element("header", {}, element("a", { className: "control back", href: "#overview", textContent: l("back") }), title, example, kind, snapshot, desk, fine),
			viewOnly,
			element("div", { className: "body" }, list, area),
			element("footer", {}, tabs, legend)),
		isWide: true,

		pick(next)
		{
			wanted = next || wanted;
			const found = mixes.find(({ channel }) => channel === wanted);
			if(isReady && found && found !== mix)
			{
				open(found);
			}
		},

		update(next)
		{
			overview = next;
			showState();
			showList();
		},

		/** the language has changed. No fader moves, also not while it is held */
		translate()
		{
			showMix();
			setSnapshot(snapshotName);
			[...tabs.children].forEach((tab, i) => { tab.textContent = pages[i].name; });
			faders.translate();
		},

		close()
		{
			faders.stop(); //sends the last value
			isClosed = true;
			events.abort();
			observer.disconnect();
			connection?.close();
			disconnect();
		}
	};
}
