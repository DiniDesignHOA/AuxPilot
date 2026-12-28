/**
 * One visit of the page: the real modules of web/app with a fake document and a real WebSocket.
 * Every worker loads its modules again, just like a browser that loads the page again.
 */
import { createRequire } from "node:module";
import { parentPort, workerData } from "node:worker_threads";
import fakes from "./fakeNode.js";

const { FakeNode } = fakes;
const { host, stored, version, session = {} } = workerData;
const byId = {}, changes = [];
let reloads = 0;

class Window extends EventTarget {}
const document = Object.assign(new EventTarget(), {
	visibilityState: "visible",
	documentElement: { clientWidth: 390, clientHeight: 844, lang: "de" },
	querySelector: () => ({ content: version }),
	createElement: () => new FakeNode(),
	createRange: () => ({ selectNodeContents() {}, getClientRects: () => [] }),
	getElementById: (id) => byId[id] ??= new FakeNode()
});
Object.assign(globalThis, {
	document,
	window: new Window(),
	location: { host, origin: `http://${host}`, reload: () => { reloads++; } },
	sessionStorage: { getItem: (key) => session[key] ?? null, setItem: (key, value) => { session[key] = value; } },
	localStorage: { getItem: (key) => stored[key] ?? null, setItem: (key, value) => { stored[key] = value; } },
	ResizeObserver: class { observe() {} disconnect() {} },
	scrollTo() {},
	matchMedia: () => ({ matches: false }),
	WebSocket: class extends WebSocket
	{
		send(text)
		{
			if(JSON.parse(text).args)
			{
				changes.push(text);
			}
			super.send(text);
		}
	}
});

const startedAt = performance.now();
//the server puts all texts into the page
byId.texts = { textContent: JSON.stringify(createRequire(import.meta.url)("../../lib/texts.js").LANGUAGES) };
await import("../../web/app/main.js");
const offline = document.getElementById("offline"), app = document.getElementById("app");
const first = { title: offline.querySelector("h1").textContent, isCovered: offline.hidden === false && app.inert === true };

const levels = () => document.getElementById("faders").all("knob").map(({ attributes }) => attributes["aria-valuetext"]);
const timer = setInterval(() =>
{
	const isMixReady = document.getElementById("mix").hidden === false && levels().length > 0 && !levels().includes("unbekannt");
	const isPickerReady = document.getElementById("picker").hidden === false;
	if(offline.hidden && !app.inert && (isMixReady || isPickerReady))
	{
		clearInterval(timer);
		parentPort.postMessage({
			usable: performance.now() - startedAt,
			first,
			mix: isMixReady ? document.getElementById("mixName").textContent : null,
			view: document.getElementById("mix").dataset.view,
			page: document.getElementById("groups").children.find((tab) => tab.attributes["aria-pressed"] === "true")?.textContent,
			selected: document.getElementById("selectedName").textContent,
			isLocked: document.getElementById("lock").attributes["aria-pressed"] === "true",
			inUse: document.getElementById("mixes").children.filter((button) => button.classes.has("inUse")).length
		});
	}
}, 5);

parentPort.on("message", (action) =>
{
	if(action === "look")
	{
		const { reloadOffline, unreachable } = byId;
		parentPort.postMessage({ hasLevels: levels().length > 0 && !levels().includes("unbekannt"), isReloadShown: reloadOffline.hidden === false, isUnreachableShown: unreachable.hidden === false, reloads,
			isLocked: byId.lock.attributes["aria-pressed"] === "true", isReloadEnabled: !reloadOffline.disabled });
	}
	else if(action === "leave")
	{
		window.dispatchEvent(new Event("pagehide"));
		parentPort.postMessage({ stored, changes, session, reloads });
	}
	else
	{
		//a click: [id of the element, number of the child]
		const [id, child] = action;
		const node = child === undefined ? byId[id] : byId[id].children[child];
		node.click();
	}
});
