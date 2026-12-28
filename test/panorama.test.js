"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { levelAddress, panAddress } = require("./helpers/harness.js");
const { FakeNode } = require("./helpers/fakeNode.js");
const { loadPage } = require("./helpers/texts.js");

/** import a module of the browser */
const load = loadPage;

/** the real stage with the real model, channel 1 at -12 dB in the middle */
async function openStage(t, { stereo = true, level = -12 } = {})
{
	globalThis.document = { createElement: () => new FakeNode(), createRange: () => ({ selectNodeContents() {}, getClientRects: () => [] }), documentElement: { clientWidth: 390, clientHeight: 844 } };
	globalThis.ResizeObserver = class { observe() {} disconnect() {} };
	t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 100000 });
	const [{ createModel }, { createStage }] = [await load("model"), await load("stage")];
	const state = { isPanFixed: false, isLocked: false };
	const sent = [];
	const model = createModel({ send: (message) => sent.push(message), onChange: (channel) => stage.update(new Set([channel])) });
	const container = new FakeNode();
	const stage = createStage(container, { model, isLocked: () => state.isLocked, isPanFixed: () => state.isPanFixed, onSelect: (channel) => stage.select(channel) });
	model.open({ channel: 3, stereo, maxLevel: 10 }, [1, 2]);
	stage.show([{ channel: 1, label: "Kick" }, { channel: 2, label: "Snare" }], "#fff");
	for(const channel of [1, 2])
	{
		model.receive(levelAddress(channel, 3), [level]);
		model.receive(panAddress(channel, 3), [0.5]);
	}
	const [tile] = container.querySelector(".tiles").children;
	return { model, state, tile, changes: () => sent.filter(({ args }) => args) };
}

const isPan = ({ address }) => address.endsWith("send_pan");

describe("panorama on the stage", () =>
{
	test("without fixing, dragging changes level and panorama", async (t) =>
	{
		const { model, tile, changes } = await openStage(t);
		tile.finger("down", 100, 200);
		tile.finger("move", 160, 240);
		tile.finger("up", 160, 240);
		assert.ok(model.pan(1) > 0.6 && model.level(1) > -12);
		assert.ok(changes().some(isPan));
	});

	test("fixed: a finger sliding sideways moves the tile only up and down", async (t) =>
	{
		const { model, state, tile, changes } = await openStage(t);
		state.isPanFixed = true;
		const left = tile.style.left;
		tile.finger("down", 100, 200);
		for(let i = 1; i <= 20; i++)
		{
			tile.finger("move", 100 + i * 10, 200 + i * 2);
			t.mock.timers.tick(40);
			assert.equal(tile.style.left, left);
		}
		tile.finger("up", 300, 240);
		tile.press("ArrowLeft");
		assert.equal(model.pan(1), 0.5);
		assert.ok(model.level(1) > -12);
		assert.ok(changes().length > 1 && !changes().some(isPan));

		//somebody else changes the panorama
		model.receive(panAddress(1, 3), [1]);
		assert.notEqual(tile.style.left, left);
	});

	test("fixing or releasing while a finger is down never makes the panorama jump", async (t) =>
	{
		const { model, state, tile, changes } = await openStage(t);
		state.isPanFixed = true;
		tile.finger("down", 100, 200);
		tile.finger("move", 200, 200);
		state.isPanFixed = false;
		tile.finger("move", 210, 205);
		tile.finger("up", 210, 205);
		assert.equal(model.pan(1), 0.5);
		assert.ok(!changes().some(isPan));

		tile.finger("down", 100, 200);
		tile.finger("move", 128, 200);
		const pan = model.pan(1);
		assert.ok(pan > 0.5);
		state.isPanFixed = true;
		tile.finger("move", 200, 200);
		tile.finger("up", 200, 200);
		assert.equal(model.pan(1), pan);
	});

	test("pulling a channel out of the tray keeps its panorama", async (t) =>
	{
		const { model, tile, changes } = await openStage(t, { level: -150 });
		tile.finger("down", 40, 40);
		tile.finger("move", 200, 240);
		tile.finger("up", 200, 240);
		assert.ok(model.level(1) > -50);
		assert.equal(model.pan(1), 0.5);
		assert.ok(!changes().some(isPan));
	});

	test("in mono and while locked nothing changes the panorama", async (t) =>
	{
		const mono = await openStage(t, { stereo: false });
		mono.tile.finger("down", 100, 200);
		mono.tile.finger("move", 250, 200);
		mono.tile.finger("up", 250, 200);
		mono.tile.press("ArrowRight");
		assert.deepEqual(mono.changes(), []);
		t.mock.timers.reset();

		const locked = await openStage(t);
		locked.state.isLocked = true;
		locked.tile.finger("down", 100, 200);
		locked.tile.finger("move", 250, 300);
		locked.tile.finger("up", 250, 300);
		locked.tile.press("ArrowDown");
		assert.deepEqual(locked.changes(), []);
	});
});

test("the panorama buttons show the position and can be locked", async () =>
{
	globalThis.document = { createElement: () => new FakeNode(), createRange: () => ({ selectNodeContents() {}, getClientRects: () => [] }), documentElement: { clientWidth: 390, clientHeight: 844 } };
	const { createPanButtons } = await load("panButtons");
	const container = new FakeNode(), pressed = [];
	const buttons = createPanButtons(container, (pan) => pressed.push(pan));
	container.children.forEach((button) => button.onclick());
	assert.deepEqual(pressed, [0, 0.5, 1]);
	const state = () => container.children.map((button) => [button.disabled, button.attributes["aria-pressed"]]);
	buttons.update(1, false);
	assert.deepEqual(state(), [[false, "false"], [false, "false"], [false, "true"]]);
	buttons.update(0.4, false);
	assert.deepEqual(state().map(([, isPressed]) => isPressed), ["false", "false", "false"]);
	for(const [pan, isLocked] of [[0.5, true], [undefined, false]])
	{
		buttons.update(pan, isLocked);
		assert.deepEqual(state(), [[true, "false"], [true, "false"], [true, "false"]]);
	}
});

test("a device remembers for every mix whether the panorama is fixed", async () =>
{
	const stored = {};
	globalThis.localStorage = { getItem: (key) => stored[key] ?? null, setItem: (key, value) => { stored[key] = value; } };
	const { isPanFixed, setPanFixed } = await load("memory");
	const [guitar, keys] = [{ channel: 3, deskName: "Gitarre" }, { channel: 6, deskName: "Keys" }];
	assert.equal(isPanFixed(guitar), false, "off by default");
	setPanFixed(guitar, true);
	setPanFixed(keys, true);
	setPanFixed(keys, false);
	assert.deepEqual([isPanFixed(guitar), isPanFixed(keys)], [true, false]);
	assert.equal(isPanFixed({ channel: 3, deskName: "Bass" }), false, "another session");
	setPanFixed(keys, true);
	setPanFixed(guitar, false);
	assert.deepEqual([isPanFixed(guitar), isPanFixed(keys)], [false, true]);
});
