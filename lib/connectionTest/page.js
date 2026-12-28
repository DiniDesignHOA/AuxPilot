/**
 * Loads itself again and measures how long the page and the live connection take.
 * Everything else is like on the real page: the same files, the same connection.js.
 * Times are taken from the clock, so they are also right when iOS had stopped the page.
 */
import { connect } from "/app/connection.js";
import { deviceName, randomName } from "/app/memory.js";
import { createTimeline } from "/app/timeline.js";

const PAGE = "/verbindungstest";
const STATE = "monitorpilot.connectionTest3";
const settings = JSON.parse(document.querySelector('meta[name="connection-test"]').content);

const RUNS_PER_VARIANT = 10;

/** later than this counts as hanging */
const LIMIT = 15000;

/** how long a connection stays open before the page is loaded again */
const STAY = 1500;

const TICK = 200;
const NUDGE_AFTER = 300;
const NUDGE_INTERVAL = 1000;
const WEB_AFTER = 1000;
const SECOND_AFTER = 2000;
const WEB_TIMEOUT = 5000;
const DELAY_DURATION = 8000;

const LOCKS = 5;
const LOCK_AT_LEAST = 25000;

/** without a sign of life for so long, iOS had stopped the page */
const STOPPED_AFTER = 5000;

const VARIANTS = {
	C: "Nie abbrechen",
	D: "Nie abbrechen, dazu Webabruf nach 0,3 s und dann jede Sekunde",
	X: "Ersatzweg: nach 1 s Daten per Webabruf",
	E: "Zweite Verbindung nach 2 s, wie im Original",
	A: "Wie in der App",
	G: "Alte Oberfläche /classic"
};

/** variants that can disturb others are in another part, with a fresh start of Safari in between */
const PARTS = [
	{ title: "Teil 1: nur warten, Webabrufe", variants: "CDX" },
	{ title: "Teil 2: wie in der App, zweite Verbindung", variants: "AE" },
	{ title: "Teil 3: alte Oberfläche", variants: "G" },
	{ title: "Teil 4: Handy sperren, 5-mal", variants: "" }
];

const emptyState = () => ({ part: null, queue: [], position: 0, current: null, results: [], delay: null, done: [], unsent: [] });
const read = () => JSON.parse(localStorage.getItem(STATE)) ?? emptyState();
const write = (state) => localStorage.setItem(STATE, JSON.stringify(state));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const node = (tag, props = {}, ...children) =>
{
	const result = Object.assign(document.createElement(tag), props);
	result.append(...children);
	return result;
};
const button = (textContent, onclick, className = "") => node("button", { textContent, onclick, className });

const view = node("main", { id: "connectionTest" });
document.head.append(node("style", { textContent: `
	#connectionTest { position: fixed; inset: 0; z-index: 100000; overflow: auto; box-sizing: border-box; display: block;
		padding: calc(24px + env(safe-area-inset-top)) 16px 40px; background: #121417; color: #EEF1F3; font: 17px/24px 'News Gothic MT Pro', 'News Gothic MT', 'News Gothic', 'News Cycle', sans-serif; text-align: left; }
	#connectionTest * { box-sizing: border-box; }
	#connectionTest h1 { margin: 0 0 12px; font-size: 26px; line-height: 32px; font-weight: 700; }
	#connectionTest h2 { margin: 24px 0 4px; font-size: 19px; font-weight: 700; }
	#connectionTest p { margin: 0 0 12px; }
	#connectionTest a { color: #6FBDE8; }
	#connectionTest button { display: block; width: 100%; min-height: 52px; margin: 0 0 8px; padding: 8px 16px; border: 0; border-radius: 6px;
		background: #2D3238; color: #EEF1F3; font: 700 17px/22px 'News Gothic MT Pro', 'News Gothic MT', 'News Gothic', 'News Cycle', sans-serif; text-align: left; }
	#connectionTest button.primary { background: #EEF1F3; color: #121417; }
	#connectionTest .big { margin: 40px 0; font-size: 30px; line-height: 38px; font-weight: 700; }
	#connectionTest table { width: 100%; margin: 0 0 8px; border-collapse: collapse; }
	#connectionTest :is(td, th) { padding: 5px 6px 5px 0; border-bottom: 1px solid #2D3238; text-align: left; font-weight: 400; }
	#connectionTest th { color: #B4BCC4; font-size: 15px; }
` }));
document.body.append(view);
const show = (title, ...content) => view.replaceChildren(node("h1", { textContent: title }), ...content.map((part) => typeof part === "string" ? node("p", { textContent: part }) : part));

/* ---------- web requests ---------- */

const nudge = (name) => fetch(`${PAGE}/nudge?run=${name}`, { cache: "no-store" }).catch(() => {});

/**
 * Get the start data and then new values with web requests, only reading
 * @param {string} name - run
 * @param {() => boolean} isActive
 * @param {() => void} onFirst
 * @returns {Promise<{values: Array<[number, number]>, offset: number}>} time of the server and arrival of every value
 */
async function pollWeb(name, isActive, onFirst)
{
	const values = [];
	let sequence = -1, best = { trip: Infinity, offset: 0 };
	while(isActive())
	{
		try
		{
			const askedAt = performance.now();
			const response = await fetch(`${PAGE}/data?run=${name}&after=${sequence}`, { cache: "no-store", signal: AbortSignal.timeout(WEB_TIMEOUT) });
			const data = await response.json();
			const arrivedAt = performance.now();
			//the two clocks differ, the fastest request tells best by how much
			const trip = arrivedAt - askedAt - (data.sent - data.received);
			if(trip < best.trip)
			{
				best = { trip, offset: (data.received - askedAt + data.sent - arrivedAt) / 2 };
			}
			if(sequence < 0)
			{
				onFirst();
			}
			sequence = data.sequence;
			values.push(...data.values.map(([, at]) => [at, arrivedAt]));
		}
		catch(err)
		{
			await wait(250);
		}
	}
	return { values, offset: best.offset };
}

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)];

/** how late values arrive, with web requests and with a live connection at the same time */
async function measureDelay()
{
	show("Verzögerung messen", "Dauert 8 Sekunden. Bitte nichts antippen.");
	const live = [], startedAt = performance.now();
	let first = null;
	const connection = openRaw("99X", { query: "&ticks=1", onMessage: (message) => message.tick && live.push([message.tick[1], performance.now()]) });
	const { values, offset } = await pollWeb("99X", () => performance.now() - startedAt < DELAY_DURATION, () => { first = performance.now() - startedAt; });
	connection.leave();
	const summarise = (list) =>
	{
		const delays = list.map(([at, arrivedAt]) => Math.max(0, arrivedAt + offset - at));
		return delays.length > 0 ? [delays.length, median(delays), Math.max(...delays)].map(Math.round) : [0, 0, 0];
	};
	return { web: summarise(values), live: summarise(live), first: first === null ? null : Math.round(first) };
}

/* ---------- loading the page again ---------- */

/** remember the result of the current run, whatever happens afterwards */
function record(state, result)
{
	const entry = { name: state.current.name, page: null, live: null, web: null, away: null, hang: null, steps: [], ...result };
	Object.assign(state, { results: [...state.results, entry], unsent: [...state.unsent, entry], position: state.position + 1, current: null });
	write(state);
}

function loadNext(state)
{
	if(state.position >= state.queue.length)
	{
		history.replaceState(null, "", PAGE);
		finishPart(state);
		return;
	}
	const startedAt = Date.now();
	state.current = { name: state.queue[state.position], startedAt, isLoaded: false };
	write(state);
	//the server knows the run before any script has started
	history.replaceState(null, "", `${PAGE}?run=${state.current.name}`);
	location.reload();
	//this page stays until the new one arrives. If that takes too long, the run is over
	const timer = setInterval(() =>
	{
		if(Date.now() - startedAt >= LIMIT)
		{
			clearInterval(timer);
			record(state, { hang: "page" });
			loadNext(state);
		}
	}, TICK);
}

function startPart(index)
{
	const state = read();
	const { variants } = PARTS[index];
	const queue = [...variants].flatMap((variant) => Array(RUNS_PER_VARIANT).fill(variant));
	const isOwn = ({ name }) => index === 3 ? name.endsWith("L") : variants.includes(name.at(-1));
	Object.assign(state, {
		part: index, position: 0, current: null,
		queue: queue.map((variant, i) => `${i + 1}${variant}`),
		//doing a part again replaces its results
		results: state.results.filter((result) => !isOwn(result)),
		done: state.done.filter((part) => part !== index),
		unsent: []
	});
	write(state);
	if(index === 3)
	{
		testLocks(state);
	}
	else
	{
		loadNext(state);
	}
}

/**
 * One WebSocket without the help of connection.js. It is never closed before it is established,
 * the reason is in connection.js
 */
function openRaw(name, { onMessage, onStep = () => {}, query = "" })
{
	let isLeft = false;
	onStep("attempt");
	const socket = new WebSocket(`ws://${location.host}/?device=${deviceName()}&run=${name}${query}`);
	socket.onopen = () =>
	{
		onStep("connected");
		if(isLeft)
		{
			socket.close();
		}
	};
	socket.onmessage = (event) => onMessage(JSON.parse(event.data));
	return {
		leave()
		{
			isLeft = true;
			if(socket.readyState === WebSocket.OPEN)
			{
				socket.close();
			}
		}
	};
}

/** the ways to connect. Each one calls onData once and marks its steps */
function startLive(name, timeline, onData)
{
	const variant = name.at(-1);
	const connections = [];
	let isReady = false;
	const ready = () =>
	{
		if(!isReady)
		{
			isReady = true;
			onData();
		}
	};
	const callbacks = { onMessage: (message) => message.config && ready(), onStep: (step) => timeline.mark(step) };
	const open = () => connections.push(openRaw(name, callbacks));
	const repeat = (action, interval) =>
	{
		const timer = setInterval(() => isReady ? clearInterval(timer) : action(), interval);
	};

	if(variant === "G")
	{
		const check = () =>
		{
			const { events } = window.classicTest;
			events.splice(0).forEach(([step, at]) =>
			{
				timeline.mark(step, at);
				if(step === "config")
				{
					ready();
				}
			});
		};
		window.classicTest.onEvent = check;
		check();
	}
	else if(variant === "A")
	{
		connections.push(connect(`ws://${location.host}/?device=${deviceName()}&page=${randomName()}&run=${name}`, { ...callbacks, onLost() {} }));
	}
	else
	{
		open();
	}
	if(variant === "D")
	{
		const nudgeNow = () =>
		{
			timeline.mark("nudge");
			nudge(name);
		};
		setTimeout(() =>
		{
			if(!isReady)
			{
				nudgeNow();
				repeat(nudgeNow, NUDGE_INTERVAL);
			}
		}, NUDGE_AFTER);
	}
	else if(variant === "E")
	{
		repeat(() => connections.length < 2 && open(), SECOND_AFTER);
	}
	window.addEventListener("pagehide", () => connections.forEach((connection) => connection.leave()));
}

async function measure(state)
{
	const { name, startedAt, isLoaded } = state.current;
	const variant = name.at(-1);
	const navigation = performance.getEntriesByType("navigation")[0];
	const loadedAt = Date.now() - performance.now() + (navigation?.responseEnd || 0);
	const page = Math.max(0, Math.round(loadedAt - startedAt));
	if(isLoaded || page >= LIMIT)
	{
		//somebody has loaded the page by hand while the live connection was hanging, or the page took too long
		record(state, isLoaded ? { page: state.current.page, hang: "live" } : { page, hang: "page" });
		loadNext(state);
		return;
	}
	Object.assign(state.current, { isLoaded: true, page });
	write(state);
	show(PARTS[state.part].title, `Durchlauf ${state.position + 1} von ${state.queue.length}: ${VARIANTS[variant]}`, "Bitte nichts antippen und das Handy nicht sperren.",
		button("Abbrechen", () => { write({ ...read(), current: null, part: null }); location.replace(PAGE); }));
	if(variant !== "G")
	{
		//load and start as much as the real page
		await Promise.all(["mix", "picker", "screenHint", "pullGuard", "fullScreen"].map((module) => import(`/app/${module}.js`)));
	}

	const timeline = createTimeline();
	timeline.start("reload", 0);
	timeline.mark("html", navigation?.responseEnd || 0);
	timeline.mark("script");
	const liveFrom = Date.now();
	const result = { page, live: null, web: null, away: null };
	let isDone = false, hiddenAt = null;
	document.addEventListener("visibilitychange", () =>
	{
		if(document.visibilityState !== "visible")
		{
			hiddenAt ??= Date.now();
		}
		else if(hiddenAt)
		{
			result.away = (result.away ?? 0) + Date.now() - hiddenAt;
			hiddenAt = null;
		}
	});

	function done(hang)
	{
		if(isDone)
		{
			return;
		}
		isDone = true;
		clearInterval(timer);
		record(state, { ...result, hang, steps: timeline.stop().steps });
		setTimeout(() => loadNext(state), hang ? 0 : STAY);
	}
	const timer = setInterval(() =>
	{
		if(Date.now() - startedAt >= LIMIT)
		{
			done("live");
		}
	}, TICK);

	startLive(name, timeline, () =>
	{
		const now = Date.now();
		timeline.mark("usable");
		result.live = now - liveFrom;
		done(now - startedAt >= LIMIT ? "live" : null);
	});
	if(variant === "X")
	{
		await wait(WEB_AFTER);
		if(!isDone)
		{
			timeline.mark("nudge");
			await pollWeb(name, () => !isDone, () => { result.web = Date.now() - liveFrom; });
		}
	}
}

/* ---------- locking the phone ---------- */

async function testLocks(state)
{
	let returned = null, live = null, lastSeen = Date.now(); //lastSeen: the screen was on
	const timeline = createTimeline();
	const back = () =>
	{
		const now = Date.now();
		if(!returned && now - lastSeen > STOPPED_AFTER)
		{
			returned = { at: now, away: now - lastSeen };
			timeline.start("return");
			connection.check();
		}
		lastSeen = now;
	};
	const isBack = () => { live ??= returned && Date.now() - returned.at; };
	const connection = connect(`ws://${location.host}/?device=${deviceName()}&page=${randomName()}&run=1L`, {
		onMessage: (message) => message.config && isBack(),
		onLost() {},
		onConfirmed: isBack,
		onStep: (step) => timeline.mark(step)
	});
	const look = () => document.visibilityState === "visible" && back();
	document.addEventListener("visibilitychange", look);
	setInterval(look, TICK);
	window.addEventListener("pagehide", () => connection.leave());

	let hint = "";
	for(let number = 1; number <= LOCKS;)
	{
		returned = live = null;
		show(PARTS[3].title, `${hint}Runde ${number} von ${LOCKS}`, node("p", { className: "big", textContent: "Sperre jetzt das Handy, warte 30 Sekunden und entsperre es wieder." }));
		while(!returned)
		{
			await wait(TICK);
		}
		const { at, away } = returned;
		show(PARTS[3].title, "Warte auf Daten … Bitte das Handy nicht sperren.");
		while(live === null && Date.now() - at < LIMIT)
		{
			await wait(20);
		}
		const steps = timeline.stop()?.steps ?? [];
		if(away < LOCK_AT_LEAST)
		{
			hint = `Das waren nur ${Math.round(away / 1000)} Sekunden, bitte noch einmal. `;
			continue;
		}
		const isLate = live === null || live >= LIMIT;
		state.current = { name: `${number}L` };
		record(state, { live: isLate ? null : live, away, hang: isLate ? "live" : null, steps });
		hint = "";
		number++;
		await wait(1000);
	}
	connection.leave();
	finishPart(state);
}

/* ---------- results ---------- */

async function send(state)
{
	if(state.unsent.length === 0)
	{
		return true;
	}
	const response = await fetch(`${PAGE}/results`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ results: state.unsent, ...(state.part === 0 && state.delay && { delay: state.delay }) })
	}).catch(() => null);
	if(response?.ok)
	{
		write({ ...state, unsent: [], part: null });
	}
	return response?.ok === true;
}

async function finishPart(state)
{
	if(state.part === 0)
	{
		state.delay = await measureDelay();
	}
	state.done = [...state.done, state.part];
	write(state);
	showStart();
}

const seconds = (time) => time === null ? "–" : `${(time / 1000).toFixed(2).replace(".", ",")} s`;

function resultTables({ results, delay })
{
	const row = (tag, ...cells) => node("tr", {}, ...cells.map((cell) => node(tag, {}, cell)));
	const line = (label, own, key, isHanging) =>
	{
		const times = own.map((result) => isHanging(result) ? null : result[key]).filter((time) => time !== null);
		const hanging = own.filter(isHanging).length;
		return row("td", label, `${hanging} von ${own.length}`, times.length > 0 ? seconds(median(times)) : "–", hanging > 0 ? "über 15 s" : times.length > 0 ? seconds(Math.max(...times)) : "–");
	};
	const head = () => row("th", "", "Hängend", "Mittlerer", "Längster");
	const tables = Object.entries(VARIANTS).flatMap(([variant, text]) =>
	{
		const own = results.filter(({ name }) => name.endsWith(variant));
		if(own.length === 0)
		{
			return [];
		}
		const table = node("table", {}, head(), line("Seitenaufruf", own, "page", ({ hang }) => hang === "page"),
			line("Live-Verbindung", own.filter(({ hang }) => hang !== "page"), "live", ({ hang }) => hang === "live"));
		const web = own.filter((result) => result.web !== null);
		if(web.length > 0)
		{
			table.append(line("Daten per Webabruf", web, "web", () => false));
		}
		const away = own.filter((result) => result.away !== null).length;
		return [node("h2", { textContent: `${variant}: ${text}` }), table, ...(away > 0 ? [node("p", { textContent: `${away} Durchläufe wurden unterbrochen.` })] : [])];
	});
	const locks = results.filter(({ name }) => name.endsWith("L"));
	if(locks.length > 0)
	{
		const table = node("table", {}, row("th", "Runde", "Gesperrt", "Live-Verbindung"));
		locks.forEach(({ away, live }, i) => table.append(row("td", String(i + 1), `${Math.round(away / 1000)} s`, live === null ? "über 15 s" : seconds(live))));
		tables.push(node("h2", { textContent: "Nach dem Entsperren" }), table);
	}
	if(delay)
	{
		const table = node("table", {}, row("th", "Verzögerung neuer Werte", "Mittlere", "Längste"),
			row("td", "Webabruf", `${delay.web[1]} ms`, `${delay.web[2]} ms`), row("td", "Live-Verbindung", `${delay.live[1]} ms`, `${delay.live[2]} ms`));
		tables.push(node("h2", { textContent: "Im Betrieb" }), table);
	}
	return tables;
}

async function showStart()
{
	const state = read();
	const next = PARTS.findIndex((part, i) => !state.done.includes(i));
	const isName = !/^[\d.]+$/.test(location.hostname);
	const status = node("p", { textContent: state.unsent.length > 0 ? "Das Ergebnis wird übertragen …" : "" });
	const buttons = PARTS.map(({ title }, i) => button(`${state.done.includes(i) ? "✓ " : ""}${title}`, () => startPart(i), i === next ? "primary" : ""));
	show("Verbindungstest",
		next < 0 ? "Alle Teile sind fertig." : next > 0 ? "Beende Safari jetzt ganz und öffne diese Seite neu. Tippe dann auf den nächsten Teil." : "Vier Teile, zusammen etwa 6 Minuten. Bitte Safari vor jedem Teil ganz beenden. Ans Pult wird nichts gesendet.",
		"Für Teil 1 bis 3 muss die automatische Bildschirmsperre auf „Nie“ stehen.",
		status, ...buttons, ...resultTables(state),
		node("p", {}, isName ? "Dieser Test läuft über den Namen des PCs." : node("a", { href: `http://${settings.name}${location.port && `:${location.port}`}${PAGE}`, textContent: "Denselben Test über den Namen des PCs öffnen" })),
		button("Alle Ergebnisse löschen", () => { write(emptyState()); showStart(); }));
	if(state.unsent.length > 0)
	{
		status.textContent = await send(state) ? "Das Ergebnis steht im Server-Protokoll." : "Das Ergebnis konnte nicht übertragen werden. Bitte mach ein Bildschirmfoto.";
	}
}

const state = read();
if(state.current && new URLSearchParams(location.search).get("run") === state.current.name)
{
	measure(state);
}
else if(state.current && !state.current.name.endsWith("L"))
{
	show("Verbindungstest", "Ein Durchlauf ist noch nicht fertig, vielleicht in einem anderen Tab.",
		button("Hier weitermachen, der Durchlauf zählt als hängend", () => { record(state, { page: state.current.page ?? null, hang: state.current.isLoaded ? "live" : "page" }); loadNext(state); }, "primary"),
		button("Teil abbrechen", () => { write({ ...state, current: null, part: null }); showStart(); }));
}
else
{
	showStart();
}
