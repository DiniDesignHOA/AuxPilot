"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { levelAddress, panAddress } = require("./helpers/harness.js");
const { loadPage } = require("./helpers/texts.js");

/** the window of the browser */
globalThis.document = { documentElement: { clientWidth: 390, clientHeight: 844 } };

/** import a module of the browser */
const load = loadPage;

const tile = (id, x, y, z) => ({ id, x, y, z, width: 76, height: 48 });

describe("stacks", () =>
{
	/** tap the front tile again and again, like the page does */
	async function tapThrough(tiles, first, taps)
	{
		const { findStacks } = await load("stack");
		const order = [first.id];
		let current = first;
		for(let i = 0; i < taps; i++)
		{
			const next = findStacks(tiles).get(current)?.[0];
			if(!next)
			{
				break;
			}
			next.z = Math.max(...tiles.map(({ z }) => z)) + 1;
			current = next;
			order.push(next.id);
		}
		return order;
	}

	test("eight channels with exactly the same value come up one after the other", async () =>
	{
		const tiles = Array.from({ length: 8 }, (_, i) => tile(i, 179, 200, 8 - i));
		const order = await tapThrough(tiles, tiles[0], 8);
		assert.equal(new Set(order.slice(0, 8)).size, 8, "every channel is reached");
		assert.equal(order[8], order[0], "then it starts again");
	});

	test("partly covered tiles are never switched through", async () =>
	{
		const { findStacks, isCovered } = await load("stack");
		for(const [dx, dy] of [[24, 0], [-24, 0], [0, 24], [0, -24], [40, 10], [60, 40], [80, 0]])
		{
			const [front, back] = [tile("front", 200, 200, 2), tile("back", 200 + dx, 200 + dy, 1)];
			assert.equal(isCovered(back, [front, back]), false, `${dx}, ${dy}`);
			assert.equal(findStacks([front, back]).size, 0);
		}
		for(const [dx, dy] of [[0, 0], [22, 0], [15, 15], [-20, 22]])
		{
			const [front, back] = [tile("front", 200, 200, 2), tile("back", 200 + dx, 200 + dy, 1)];
			assert.deepEqual([...findStacks([front, back])], [[front, [back]]], `${dx}, ${dy}`);
		}

		//a tile that touches a stack doesn't switch it through
		const stack = [tile(1, 200, 200, 1), tile(2, 200, 200, 2), tile(3, 200, 210, 3), tile(4, 150, 230, 9)];
		assert.deepEqual([...findStacks(stack)], [[stack[2], [stack[0], stack[1]]]]);
	});

	test("a tile hidden by its neighbours on both sides can be reached, too", async () =>
	{
		const { isCovered } = await load("stack");
		const tiles = [tile("left", 100, 200, 3), tile("middle", 130, 200, 1), tile("right", 160, 200, 2)];
		assert.equal(isCovered(tiles[1], tiles), true);
		assert.deepEqual(await tapThrough(tiles, tiles[0], 1), ["left", "middle"]);
		assert.equal(isCovered(tiles[0], tiles) || isCovered(tiles[2], tiles), false, "now both neighbours can be tapped");
	});

	test("every channel can be reached, wherever the tiles are", async () =>
	{
		const { findStacks } = await load("stack");
		let seed = 1;
		const random = (max) => (seed = seed * 48271 % 2147483647) % max;
		for(let round = 0; round < 150; round++)
		{
			const tiles = Array.from({ length: 8 }, (_, i) => tile(i, 100 + random(90), 100 + random(60), i + 1));
			for(const wanted of tiles)
			{
				//tap the wanted tile, or the one that hides it
				const visible = (t) => { const owner = [...findStacks(tiles)].find(([, under]) => under.includes(t))?.[0]; return owner ? visible(owner) : t; };
				let current = null, taps = 0;
				while(current !== wanted && taps++ < 20)
				{
					const hit = visible(wanted);
					current = hit === current ? findStacks(tiles).get(hit)?.[0] : hit;
					assert.ok(current, `round ${round}: channel ${wanted.id} is stuck`);
					current.z = Math.max(...tiles.map(({ z }) => z)) + 1;
				}
				assert.equal(current, wanted, `round ${round}: channel ${wanted.id}`);
			}
		}
	});
});

describe("places on the stage", () =>
{
	const at = (level, pan = 0.5, more = {}) => ({ level, pan, isHeld: false, isFromTray: false, ...more });
	const STAGE = { width: 358, height: 440, rows: 1, isStereo: true };

	test("sideways is panorama, closer is louder", async () =>
	{
		const { layoutStage } = await load("stageLayout");
		const [left, right, quiet, loud] = layoutStage(STAGE, [at(0, 0), at(0, 1), at(-30), at(10)]);
		assert.deepEqual([left.x, right.x, quiet.x, left.y === right.y], [40, 318, 179, true]);
		assert.ok(quiet.y < left.y && left.y < loud.y && loud.y <= 440 - 24);
	});

	test("channels that are off lie side by side and stay big enough", async () =>
	{
		const { layoutStage, trayRows } = await load("stageLayout");
		for(const width of [288, 328, 358, 398, 696])
		{
			for(let count = 1; count <= 8; count++)
			{
				const rows = trayRows(width, count);
				const places = layoutStage({ ...STAGE, width, rows }, Array.from({ length: count }, () => at(-150)));
				for(const [i, a] of places.entries())
				{
					assert.ok(a.isInTray && a.width >= 44 && a.height >= 44, `${count} on ${width} px: ${a.width}`);
					assert.ok(a.x - a.width / 2 >= 0 && a.x + a.width / 2 <= width + 0.01);
					assert.ok(places.every((b, j) => i === j || Math.abs(a.x - b.x) >= a.width || Math.abs(a.y - b.y) >= a.height), "no overlap");
				}
			}
		}
		const mixed = layoutStage(STAGE, [at(-50), at(-150)]);
		assert.ok(mixed[0].y - 24 >= mixed[1].y + 22, "the quietest channel doesn't cover the tray");
	});

	test("mono spreads the tiles without looking at the panorama", async () =>
	{
		const { layoutStage } = await load("stageLayout");
		const { isCovered } = await load("stack");
		for(const width of [288, 358])
		{
			const places = layoutStage({ ...STAGE, width, isStereo: false }, Array.from({ length: 8 }, () => ({ ...at(-12), pan: undefined })));
			const tiles = places.map((place, z) => ({ ...place, z }));
			assert.equal(new Set(places.map(({ x }) => x)).size, 8);
			assert.ok(tiles.every((t) => !isCovered(t, tiles)), "all eight can be tapped directly");
			assert.ok(tiles.every((t) => t.width >= 44 && t.x - t.width / 2 >= 0 && t.x + t.width / 2 <= width));
		}
	});

	test("unknown values have no place", async () =>
	{
		const { layoutStage } = await load("stageLayout");
		assert.deepEqual(layoutStage(STAGE, [at(undefined), { ...at(-150), pan: undefined }, { ...at(0), pan: undefined }]), [null, null, null]);
	});

	test("a held tile only moves into the tray when it is let go", async () =>
	{
		const { layoutStage } = await load("stageLayout");
		const [pushedUp] = layoutStage(STAGE, [at(-150, 1, { isHeld: true })]);
		assert.deepEqual([pushedUp.x, pushedUp.isInTray], [318, false]);
		const [pulling] = layoutStage(STAGE, [at(-150, 1, { isHeld: true, isFromTray: true })]);
		assert.equal(pulling.isInTray, true);
	});
});

test("the buttons change one dB and find the way out of off", async () =>
{
	const { nudgeLevel, dragPan, formatPan, OFF } = await load("scale");
	assert.deepEqual([OFF, -60, -12.3, 9.5, 10].map((level) => nudgeLevel(level, 1)), [-40, -40, -11.3, 10, 10]);
	assert.deepEqual([OFF, -60, -40, -39.5, 0].map((level) => nudgeLevel(level, -1)), [OFF, OFF, OFF, -40.5, -1]);
	assert.deepEqual([dragPan(0.333, 0), dragPan(0.5, -2), dragPan(0.5, 2), dragPan(0.5, 0.101)], [0.333, 0, 1, 0.6]);
	assert.deepEqual([undefined, 0, 0.35, 0.5, 1].map(formatPan), ["–", "Links 100 %", "Links 30 %", "Mitte", "Rechts 100 %"]);
});

test("a tap is only a tap without a movement", async () =>
{
	const { attachDrag } = await load("drag");
	const target = Object.assign(new EventTarget(), { setPointerCapture() {} });
	const log = [];
	attachDrag(target, { horizontal: false, onPress: () => true, onTap: () => log.push("tap"), onStart: () => { log.push("start"); return true; }, onMove: (x, y) => log.push([x, y]), onEnd: () => log.push("end") });
	const fire = (type, clientX = 0, clientY = 0) => target.dispatchEvent(Object.assign(new Event("pointer" + type), { clientX, clientY, pointerId: 1, button: 0 }));
	fire("down");
	for(const [x, y] of [[3, 2], [-4, 5], [6, -5], [0, 7]]) //a shaky finger
	{
		fire("move", x, y);
	}
	fire("up", 2, 2);
	assert.deepEqual(log.splice(0), ["tap"]);
	fire("down");
	fire("move", 0, 9);
	fire("move", 0, 10);
	fire("up", 0, 10);
	assert.deepEqual(log.splice(0), ["start", [0, 1], [0, 2], [0, 2], "end"], "the value starts without a jump");
	fire("down");
	fire("cancel");
	assert.deepEqual(log, []);
});

describe("panorama values", () =>
{
	async function openModel(t, stereo)
	{
		t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 100000 });
		const { createModel } = await load("model");
		const sent = [];
		const model = createModel({ send: (message) => sent.push(message), onChange() {} });
		model.open({ channel: 3, stereo, maxLevel: 10 }, [1]);
		return { model, sent, changes: () => sent.filter(({ args }) => args).map(({ address, args }) => [address, args[0]]) };
	}

	test("in mono nobody asks for or changes the panorama", async (t) =>
	{
		const { model, sent } = await openModel(t, false);
		model.receive(levelAddress(1, 3), [-12]);
		model.receive(panAddress(1, 3), [0.2]);
		assert.equal(model.pan(1), undefined);
		model.hold(1);
		model.setPan(1, 0.9);
		model.setLevel(1, -10);
		model.release(1);
		t.mock.timers.tick(5000);
		assert.ok(sent.every(({ address }) => !address.includes("pan")));
	});

	test("level and panorama move together, an unknown panorama stays untouched", async (t) =>
	{
		const { model, changes } = await openModel(t, true);
		model.receive(levelAddress(1, 3), [-12]);
		model.hold(1);
		model.setPan(1, 0.9);
		model.release(1);
		assert.deepEqual(changes(), []);

		model.receive(panAddress(1, 3), [0.5]);
		model.hold(1);
		model.setLevel(1, -10);
		model.setPan(1, 0.6);
		model.receive(panAddress(1, 3), [0.1]);
		assert.equal(model.pan(1), 0.6, "the finger wins");
		model.release(1);
		assert.deepEqual(changes(), [[levelAddress(1, 3), -10], [panAddress(1, 3), 0.6]]);
	});
});
