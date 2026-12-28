"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { openMix } = require("./helpers/openMix.js");
const { FakeNode } = require("./helpers/fakeNode.js");

const WEB = path.join(__dirname, "..", "web");
const { ready } = require("./helpers/texts.js");
const load = (name) => ready.then(() => import(`../web/app/${name}.js?${Math.random()}`));
const group = (first, count, name) => Array.from({ length: count }, (_, i) => ({ channel: first + i, order: first + i, group: "", label: `${name} ${i + 1}`, icon: "", colour: "", stereo: false }));
const CHANNELS = [...group(1, 12, "Tom"), ...group(13, 4, "Bass")];
const UPRIGHT = { width: 390, height: 844, channels: CHANNELS };

const has = (mix, name) => mix.byId.mix.classes.has(name);

describe("the view of a mix on a phone", () =>
{
	test("Mehr shows panorama and groups, is remembered and sends nothing", async (t) =>
	{
		const stored = {};
		const mix = await openMix(t, { ...UPRIGHT, stored });
		assert.equal(has(mix, "more"), false, "folded at first");
		assert.equal(mix.byId.more.textContent, "Mehr");
		mix.byId.more.click();
		assert.equal(has(mix, "more"), true);
		assert.equal(mix.byId.more.textContent, "Weniger");
		mix.tabs()[1].onclick();
		assert.equal(has(mix, "more"), true, "stays open upright");
		assert.deepEqual(mix.changes(), []);
		t.mock.timers.reset();

		const again = await openMix(t, { ...UPRIGHT, stored });
		assert.equal(has(again, "more"), true);
		again.byId.more.click();
		t.mock.timers.reset();
		assert.equal(has(await openMix(t, { ...UPRIGHT, stored }), "more"), false);
	});

	test("the arrows go through all pages and around, a single page has none", async (t) =>
	{
		const mix = await openMix(t, UPRIGHT);
		const seen = [mix.byId.pageName.textContent];
		for(const id of ["nextPage", "nextPage", "nextPage", "previousPage"])
		{
			mix.byId[id].click();
			seen.push(mix.byId.pageName.textContent);
		}
		assert.deepEqual(seen, ["Drums 1", "Drums 2", "Bass + Gitarre", "Drums 1", "Bass + Gitarre"]);
		assert.deepEqual(mix.changes(), []);
		assert.equal(mix.byId.nextPage.hidden, false);
		t.mock.timers.reset();
		const small = await openMix(t, { ...UPRIGHT, channels: group(1, 5, "Tom") });
		assert.equal(small.byId.nextPage.hidden, true);
		assert.equal(small.byId.previousPage.hidden, true);
	});

	test("on its side the same 8 channels are vertical faders", async (t) =>
	{
		const mix = await openMix(t, UPRIGHT);
		mix.byId.nextPage.click();
		const names = mix.names();
		assert.equal(has(mix, "vertical"), false);
		mix.resize(844, 390);
		assert.equal(has(mix, "vertical"), true);
		assert.deepEqual(mix.names(), names);
		assert.ok(mix.strip("Tom 9").all("area")[0], "a vertical strip");
		assert.deepEqual(mix.changes(), []);
	});

	test("in a low window Mehr takes the place of the faders until a group is chosen", async (t) =>
	{
		const mix = await openMix(t, { ...UPRIGHT, width: 844, height: 330 });
		const isReplaced = () => has(mix, "more") && has(mix, "replaced");
		mix.byId.more.click();
		assert.equal(isReplaced(), true);
		mix.tabs()[2].onclick();
		assert.equal(isReplaced(), false);
		assert.equal(mix.byId.pageName.textContent, "Bass + Gitarre");
		mix.byId.more.click();
		mix.resize(390, 844);
		assert.equal(has(mix, "more"), false, "not remembered for upright");
		mix.byId.more.click();
		mix.resize(844, 330);
		assert.equal(has(mix, "more"), false, "faders come first");
		mix.resize(844, 390);
		assert.equal(has(mix, "more"), true);
		assert.equal(has(mix, "replaced"), false, "there is room for both");
		assert.deepEqual(mix.changes(), []);
	});

	test("opening Mehr ends a movement with its last value", async (t) =>
	{
		const mix = await openMix(t, UPRIGHT);
		const strip = mix.strip("Tom 1");
		strip.finger("down", 100, 20);
		strip.finger("move", 130, 20);
		mix.byId.more.click();
		const sent = mix.changes();
		assert.ok(sent.length > 0);
		strip.finger("move", 300, 20);
		strip.finger("up", 300, 20);
		t.mock.timers.tick(1000);
		assert.deepEqual(mix.changes(), sent);
	});
});

test("loading the page again: nothing happens while a fader is being moved or everything is locked", async (t) =>
{
	const mix = await openMix(t, UPRIGHT);
	const { reload, lock } = mix.byId;
	const strip = mix.strip("Tom 1");
	reload.click();
	assert.equal(mix.reloads.length, 1);
	const [mayReload] = mix.reloads;
	assert.equal(mayReload(), true);
	strip.finger("down", 100, 20);
	strip.finger("move", 130, 20);
	reload.click();
	assert.equal(mix.reloads.length, 1);
	assert.equal(mayReload(), false, "also when the movement started after the tap");
	strip.finger("up", 130, 20);
	reload.click();
	assert.equal(mix.reloads.length, 2);
	lock.click();
	assert.equal(reload.disabled, true);
});

describe("pulling down", () =>
{
	/** move a finger over a list and return whether the browser is kept from doing something with it */
	async function pull({ isActive = true, distance = 50, list })
	{
		const { preventPull } = await load("pullGuard");
		const body = {};
		const listeners = {};
		globalThis.document = { body, addEventListener: (type, listener, options) => { listeners[type] = { listener, options }; } };
		globalThis.getComputedStyle = ({ overflowY = "visible" }) => ({ overflowY });
		preventPull(() => isActive);
		assert.equal(listeners.touchmove.options.passive, false);
		const target = { scrollHeight: 20, clientHeight: 20, parentElement: { parentElement: body, ...list } };
		let isPrevented = false;
		const touch = (type, clientY) => listeners[type].listener({ target, cancelable: true, changedTouches: [{ identifier: 1, clientY }], preventDefault: () => { isPrevented = true; } });
		touch("touchstart", 100);
		touch("touchmove", 100 + distance);
		touch("touchend", 100 + distance);
		return isPrevented;
	}
	const list = { overflowY: "auto", scrollHeight: 300, clientHeight: 200, scrollTop: 0 };

	test("does nothing in a mix", async () => assert.equal(await pull({}), true));
	test("still works outside of a mix", async () => assert.equal(await pull({ isActive: false }), false));
	test("lists that are too long still scroll, but don't pull the page along at their end", async () =>
	{
		assert.equal(await pull({ list, distance: -50 }), false, "scroll down");
		assert.equal(await pull({ list }), true, "already at the top");
		assert.equal(await pull({ list: { ...list, scrollTop: 60 } }), false, "scroll back");
		assert.equal(await pull({ list: { ...list, scrollTop: 100 }, distance: -50 }), true, "already at the bottom");
	});
});

describe("without an address bar", () =>
{
	/** the page on a device */
	async function visit({ userAgent, touch = 5, canFill = false, isApp = false, stored = {} })
	{
		const byId = {};
		globalThis.document = Object.assign(new EventTarget(), {
			fullscreenEnabled: canFill,
			documentElement: canFill ? { requestFullscreen: async () => { document.fullscreenElement = {}; document.dispatchEvent(new Event("fullscreenchange")); } } : {},
			getElementById: (id) => byId[id] ??= new FakeNode()
		});
		globalThis.localStorage = { getItem: (key) => stored[key] ?? null, setItem: (key, value) => { stored[key] = value; } };
		globalThis.matchMedia = () => ({ matches: isApp });
		Object.defineProperty(globalThis, "navigator", { configurable: true, value: { userAgent, maxTouchPoints: touch } });
		(await load("fullScreen")).setUpFullScreen();
		return byId;
	}
	const shown = ({ fullScreen, installHint }) => [!fullScreen.hidden, !installHint.hidden];
	const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)";
	const ANDROID = "Mozilla/5.0 (Linux; Android 15)";

	test("a hint on the iPhone until it is closed, a button where full screen works, nothing in the app or on a computer", async () =>
	{
		const stored = {};
		const page = await visit({ userAgent: IPHONE, stored });
		assert.deepEqual(shown(page), [false, true]);
		page.closeInstallHint.click();
		assert.deepEqual(shown(page), [false, false]);
		assert.deepEqual(shown(await visit({ userAgent: IPHONE, stored })), [false, false], "never again");
		assert.deepEqual(shown(await visit({ userAgent: IPHONE, isApp: true })), [false, false]);
		assert.deepEqual(shown(await visit({ userAgent: ANDROID, canFill: true })), [true, false]);
		assert.deepEqual(shown(await visit({ userAgent: ANDROID, canFill: true, isApp: true })), [false, false]);
		assert.deepEqual(shown(await visit({ userAgent: "Mozilla/5.0 (Windows NT 10.0)", canFill: true, touch: 0 })), [false, false]);
	});

	test("the iPad gets the hint, too, although it could do full screen", async () =>
	{
		const safari = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15";
		const stored = {};
		const page = await visit({ userAgent: safari, canFill: true, stored });
		assert.deepEqual(shown(page), [false, true]);
		page.closeInstallHint.click();
		assert.deepEqual(shown(await visit({ userAgent: safari, canFill: true, stored })), [false, false], "never again");
		assert.deepEqual(shown(await visit({ userAgent: safari, canFill: true, isApp: true })), [false, false]);
		assert.deepEqual(shown(await visit({ userAgent: "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)", canFill: true })), [false, true]);
		assert.deepEqual(shown(await visit({ userAgent: safari, canFill: true, touch: 0 })), [false, false], "a real Mac");
	});

	test("the button shows how to end full screen", async () =>
	{
		const { fullScreen } = await visit({ userAgent: ANDROID, canFill: true });
		assert.equal(fullScreen.textContent, "Vollbild");
		fullScreen.click();
		assert.equal(fullScreen.textContent, "Vollbild beenden");
	});

	test("the symbol is called AuxPilot, its files exist and nothing comes from the Internet", () =>
	{
		const manifest = JSON.parse(fs.readFileSync(path.join(WEB, "manifest.json"), "utf-8"));
		assert.deepEqual([manifest.name, manifest.short_name, manifest.display], ["AuxPilot", "AuxPilot", "standalone"]);
		const html = fs.readFileSync(path.join(WEB, "index.html"), "utf-8");
		assert.match(html, /<meta name="apple-mobile-web-app-title" content="AuxPilot"/);
		assert.match(html, /viewport-fit=cover/);
		assert.doesNotMatch(html, /https?:|serviceWorker/);
		const icons = [...manifest.icons.map(({ src }) => src), html.match(/rel="apple-touch-icon".*?href="(.+?)"/)[1]];
		for(const icon of icons)
		{
			assert.ok(fs.existsSync(path.join(WEB, icon)), icon);
		}
	});
});

test("the font comes with webmixer, nothing is loaded from the internet, and no font that has to be bought is included", () =>
{
	const css = fs.readFileSync(path.join(WEB, "app", "base.css"), "utf-8");
	const urls = [...css.matchAll(/url\("(.+?)"\)/g)].map(([, url]) => url);
	assert.deepEqual([...new Set([...css.matchAll(/font-weight: (\d+); font-display/g)].map(([, weight]) => weight))], ["400", "700"]);
	assert.equal(urls.length, 4);
	urls.forEach((url) => assert.ok(fs.existsSync(path.join(WEB, url)), url));
	assert.deepEqual(fs.readdirSync(path.join(WEB, "fonts")).filter((file) => !file.startsWith("news-cycle-")), ["OFL.txt"]);
	for(const file of fs.readdirSync(path.join(WEB, "app")).filter((name) => name.endsWith(".css")))
	{
		assert.doesNotMatch(fs.readFileSync(path.join(WEB, "app", file), "utf-8"), /https?:|font-weight: [56]00|Barlow/, file);
	}
});
