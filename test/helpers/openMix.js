"use strict";

const { levelAddress, panAddress } = require("./harness.js");
const { FakeNode } = require("./fakeNode.js");
const { ready } = require("./texts.js");

/** the real view of a mix with the real model, all levels at -12 dB */
async function openMix(t, { width = 1024, height = 768, channels, stereo = true, type = "in-ear", stored = {} })
{
	const byId = {};
	const root = { clientWidth: width, clientHeight: height };
	const listeners = {};
	globalThis.document = Object.assign(new EventTarget(), { createElement: () => new FakeNode(), createRange: () => ({ selectNodeContents() {}, getClientRects: () => [] }), getElementById: (id) => byId[id] ??= new FakeNode(), documentElement: root });
	globalThis.window = { addEventListener: (event, listener) => { listeners[event] = listener; } };
	globalThis.ResizeObserver = class { observe() {} disconnect() {} };
	globalThis.localStorage = { getItem: (key) => stored[key] ?? null, setItem: (key, value) => { stored[key] = value; } };
	t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 100000 });
	//a query makes a new copy, because the page looks up its elements only once
	await ready;
	const { createMixView } = await import(`../../web/app/mix.js?${Math.random()}`);
	const sent = [], reloads = [];
	const view = createMixView({ send: (message) => sent.push(message), onChangeMix() {}, onReload: (mayReload) => reloads.push(mayReload) });
	view.open({ channel: 3, stereo, type, maxLevel: 10, label: "Mix", deskName: "Mix", colour: "#993333" }, channels);
	for(const { channel } of channels)
	{
		view.receive(levelAddress(channel, 3), [-12]);
		view.receive(panAddress(channel, 3), [0.5]);
	}
	const faders = byId.faders;
	const setSizes = () => [...faders.all("track"), ...faders.all("panBar")].forEach((node) => { node.clientHeight = 400; node.clientWidth = 100; });
	setSizes();
	return {
		view, byId, setSizes, reloads,
		changes: () => sent.filter(({ args }) => args),
		tabs: () => byId.groups.children,
		page: () => byId.groups.children.findIndex((tab) => tab.attributes["aria-pressed"] === "true"),
		names: () => faders.all("name").map((node) => node.textContent),
		selected: () => byId.selectedName.textContent,
		tile: (name) => byId.stage.querySelector(".tiles").children.find((tile) => tile.children[0].textContent === name),
		strip: (name) => faders.children.find((strip) => strip.all("name")[0].textContent === name),
		panButtons: () => byId.panButtons.children.slice(0, 3),
		/** the window has a new size, but the page hasn't been told yet */
		turn(newWidth, newHeight)
		{
			root.clientWidth = newWidth;
			root.clientHeight = newHeight;
		},
		resize(newWidth, newHeight)
		{
			this.turn(newWidth, newHeight);
			listeners.resize();
			setSizes();
		}
	};
}

module.exports = { openMix };
