"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { levelAddress } = require("./helpers/harness.js");
const { openMix } = require("./helpers/openMix.js");

//all of them at the same place, so they are one stack on the stage
const CHANNELS = Array.from({ length: 10 }, (_, i) => ({ channel: i + 1, label: `Ch ${i + 1}`, order: i, group: "", colour: "", icon: "", stereo: false }));

/** open faders and stage next to each other, with frames that are only drawn when the test says so */
async function open(t)
{
	const page = await openMix(t, { width: 1180, height: 820, channels: CHANNELS });
	page.byId.showBoth.click();
	page.setSizes();
	const waiting = [];
	const original = globalThis.requestAnimationFrame;
	globalThis.requestAnimationFrame = (draw) => waiting.push(draw);
	t.after(() => { globalThis.requestAnimationFrame = original; });

	/** what is written to the tiles: name => list */
	const writes = {};
	for(const tile of page.byId.stage.querySelector(".tiles").children)
	{
		const [name, , badge] = tile.children;
		const list = writes[name.textContent] = [];
		tile.style = new Proxy(tile.style, { set(style, key, value) { style[key] !== value && list.push(key); style[key] = value; return true; } });
		let { hidden, textContent } = badge;
		Object.defineProperty(badge, "hidden", { get: () => hidden, set(value) { value !== hidden && list.push("number shown"); hidden = value; } });
		Object.defineProperty(badge, "textContent", { get: () => textContent, set(value) { value !== textContent && list.push("number"); textContent = value; } });
	}
	return {
		...page, writes,
		clear: () => Object.values(writes).forEach((list) => { list.length = 0; }),
		written: () => Object.keys(writes).filter((name) => writes[name].length > 0),
		numbers: () => page.byId.stage.querySelector(".tiles").children.filter(({ children: [, , badge] }) => !badge.hidden).map(({ children: [, , badge] }) => badge.textContent),
		frame() { waiting.splice(0).forEach((draw) => draw()); return this; },
		waiting
	};
}

function drag(t, page, area, from, to, steps)
{
	for(let i = 1; i <= steps; i++)
	{
		area.finger("move", 0, from + (to - from) * i / steps);
		t.mock.timers.tick(16);
		page.frame();
	}
}

describe("smooth movements", () =>
{
	for(const what of ["a fader", "a tile"])
	{
		test(`while ${what} is dragged only this channel moves, the stacks are arranged afterwards`, async (t) =>
		{
			const page = await open(t);
			const target = what === "a fader" ? page.strip("Ch 3").all("area")[0] : page.tile("Ch 3");
			target.finger("down", 0, 200);
			target.finger("move", 0, 190);
			t.mock.timers.tick(16);
			page.frame().clear();
			const order = page.byId.stage.querySelector(".tiles").children.map(({ style }) => style.zIndex);
			drag(t, page, target, 190, 90, 40);
			t.mock.timers.tick(1000); //the finger rests
			page.frame();
			assert.deepEqual(page.written(), ["Ch 3"]);
			assert.deepEqual([...new Set(page.writes["Ch 3"])], ["top"]);
			target.finger("up", 0, 90);
			t.mock.timers.tick(500);
			page.frame();
			assert.deepEqual(page.numbers(), ["9"], "the others are still one stack");
			assert.deepEqual(page.byId.stage.querySelector(".tiles").children.map(({ style }) => style.zIndex), order);
		});
	}

	test("two fingers move two channels and nothing else", async (t) =>
	{
		const page = await open(t);
		const areas = ["Ch 3", "Ch 5"].map((name) => page.strip(name).all("area")[0]);
		areas.forEach((area) => { area.finger("down", 0, 200); area.finger("move", 0, 190); });
		t.mock.timers.tick(16);
		page.frame().clear();
		areas.forEach((area) => drag(t, page, area, 190, 120, 20));
		assert.deepEqual(page.written(), ["Ch 3", "Ch 5"]);
	});

	test("values from the desk are drawn once per frame, and only what has changed", async (t) =>
	{
		const page = await open(t);
		page.frame().clear();
		const knobs = ["Ch 4", "Ch 7"].map((name) => page.strip(name).all("knob")[0]);
		let drawn = 0;
		knobs.forEach((knob) => { const set = knob.setAttribute; knob.setAttribute = function(...args) { drawn += args[0] === "aria-valuenow"; set.apply(this, args); }; });
		for(let i = 0; i < 50; i++)
		{
			page.view.receive(levelAddress(4, 3), [-40 + i / 10]);
		}
		assert.equal(page.waiting.length, 1);
		assert.equal(drawn, 0);
		page.frame();
		assert.equal(drawn, 1);
		assert.equal(knobs[0].attributes["aria-valuenow"], "-35.1");
		assert.deepEqual(page.written(), ["Ch 4"]);
		t.mock.timers.tick(500);
		assert.deepEqual(page.numbers(), ["9"]);
	});

	test("sending doesn't wait for frames, and the last value always goes out", async (t) =>
	{
		const page = await open(t);
		const area = page.strip("Ch 3").all("area")[0];
		area.finger("down", 0, 200);
		for(let i = 1; i <= 50; i++)
		{
			area.finger("move", 0, 200 - 2 * i);
			t.mock.timers.tick(10);
		}
		assert.ok(page.changes().length >= 10, `${page.changes().length} values without a single frame`);
		area.finger("move", 0, 171);
		area.finger("up", 0, 171);
		page.frame();
		assert.equal(String(page.changes().at(-1).args[0]), page.strip("Ch 3").all("knob")[0].attributes["aria-valuenow"]);
	});

	test("a tile pushed into the tray by its fader finds its place when it is let go", async (t) =>
	{
		const page = await open(t);
		page.view.receive(levelAddress(1, 3), [-150]);
		page.frame();
		t.mock.timers.tick(500);
		const area = page.strip("Ch 3").all("area")[0];
		area.finger("down", 0, 200);
		area.finger("move", 0, 220);
		t.mock.timers.tick(16);
		page.frame().clear();
		drag(t, page, area, 220, 900, 10);
		assert.deepEqual(page.written(), ["Ch 3"], "the tray waits");
		area.finger("up", 0, 900);
		page.frame();
		t.mock.timers.tick(500);
		assert.equal(page.tile("Ch 3").style.top, page.tile("Ch 1").style.top);
		assert.notEqual(page.tile("Ch 3").style.left, page.tile("Ch 1").style.left);
	});
});
