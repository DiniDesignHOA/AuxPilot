"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { waitFor, startDesk, startMixer, connect, levelAddress } = require("./helpers/harness.js");
const { loadPage } = require("./helpers/texts.js");

/** the window of the browser */
globalThis.document = { documentElement: { clientWidth: 390, clientHeight: 844 } };

/** import a module of the browser */
const load = loadPage;

const MIX = { channel: 3, stereo: false, maxLevel: 10 };

/** a model without a server */
async function openModel(t, { mix = MIX, channels = [1, 2] } = {})
{
	t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 100000 });
	const { createModel } = await load("model");
	const sent = [], changed = [];
	const model = createModel({ send: (message) => sent.push(message), onChange: (channel) => changed.push(channel) });
	model.open(mix, channels);
	return {
		model, sent, changed,
		changes: () => sent.filter((message) => message.args).map((message) => message.args[0]),
		queries: () => sent.filter((message) => !message.args).map((message) => message.address)
	};
}

test("levels and positions fit together", async () =>
{
	const { toLevel, toPosition, OFF } = await load("scale");
	assert.equal(toLevel(0), OFF);
	assert.equal(toLevel(1), 10);
	assert.equal(toPosition(OFF), 0);
	assert.equal(toPosition(10), 1);
	assert.ok(Math.abs(toPosition(0) - 0.631) < 0.001, "the 0 dB line of the design");
	for(let level = -49; level <= 10; level += 0.1)
	{
		const expected = Math.round(level * 10) / 10;
		assert.ok(Math.abs(toLevel(toPosition(expected)) - expected) < 0.001, `${expected} dB`);
	}
});

test("dragging and arrow keys always go into the right direction", async () =>
{
	const { dragLevel, stepLevel, OFF } = await load("scale");
	for(const start of [OFF, -100, -89, -60, -49.95, -20, -12.34, 0, 9.99, 10])
	{
		assert.equal(dragLevel(start, 0), start, "without a movement nothing changes");
		let [up, down] = [start, start];
		for(let distance = 0.001; distance <= 1; distance += 0.001)
		{
			assert.ok(dragLevel(start, distance) >= up && dragLevel(start, -distance) <= down, `from ${start} by ${distance}`);
			[up, down] = [dragLevel(start, distance), dragLevel(start, -distance)];
		}
		assert.equal(dragLevel(start, 1), 10);
		assert.equal(dragLevel(start, -1), OFF);
	}
	assert.ok(stepLevel(OFF, 1) > OFF, "a key gets out of off");
	assert.equal(stepLevel(OFF, -1), OFF);
	assert.equal(stepLevel(10, 1), 10);
	assert.ok(stepLevel(0, 1) > 0 && stepLevel(0, 1) < 2 && stepLevel(0, -1) < 0);
});

test("levels are written like in the design", async () =>
{
	const { formatLevel } = await load("scale");
	assert.deepEqual([undefined, -150, -90, -12, -0.04, 0, 0.5, 10].map(formatLevel), ["–", "Aus", "Aus", "−12,0 dB", "0,0 dB", "0,0 dB", "+0,5 dB", "+10,0 dB"]);
});

test("titles become groups and big groups get several pages", async () =>
{
	const { buildPages } = await load("pages");
	const channels = (count, group = "", from = 1) => Array.from({ length: count }, (_, i) => ({ channel: from + i, order: from + i, group, label: `Ch ${from + i}` }));
	const summary = (list) => buildPages(list, 8).map(({ name, channels: { length } }) => `${name}: ${length}`);

	assert.deepEqual(summary([]), []);
	assert.deepEqual(summary(channels(8)), [": 8"], "one page needs no button");
	assert.deepEqual(summary(channels(48)), ["1–8: 8", "9–16: 8", "17–24: 8", "25–32: 8", "33–40: 8", "41–48: 8"]);
	assert.deepEqual(summary(channels(9)), ["1–8: 8", "9: 1"]);
	assert.deepEqual(summary([...channels(2), ...channels(8, "Band", 3), ...channels(17, "Gesang", 11)]),
		["Weitere: 2", "Band: 8", "Gesang 1: 8", "Gesang 2: 8", "Gesang 3: 1"]);

	const shuffled = [{ channel: 1, order: 5, group: "B" }, { channel: 2, order: 0, group: "A" }, { channel: 3, order: 5, group: "B" }];
	assert.deepEqual(buildPages(shuffled, 1).map((page) => page.channels.map(({ channel }) => channel)), [[2], [1], [3]]);
});

test("unknown values stay unknown and locked, and are asked for again", async (t) =>
{
	const { model, queries, changes } = await openModel(t);
	assert.deepEqual(queries(), [levelAddress(1, 3) + "/?", levelAddress(2, 3) + "/?"]);
	assert.equal(model.level(1), undefined);
	assert.equal(model.hold(1), false);
	model.setLevel(1, 0);
	model.release(1);

	model.receive(levelAddress(1, 3), [-7]);
	assert.equal(model.level(1), -7);
	t.mock.timers.tick(3000);
	assert.deepEqual(queries().slice(2), [levelAddress(2, 3) + "/?"], "only the missing one");
	for(const [address, args] of [[levelAddress(2, 4), [0]], [levelAddress(9, 3), [0]], [levelAddress(2, 3), []], [levelAddress(2, 3), ["loud"]]])
	{
		model.receive(address, args);
	}
	assert.equal(model.level(2), undefined, "other mixes, hidden channels and broken messages");
	assert.deepEqual(changes(), [], "opening a mix never changes anything");
});

test("at most about 30 messages per second, and the final value always arrives", async (t) =>
{
	const { model, changes } = await openModel(t);
	model.receive(levelAddress(1, 3), [-50]);
	model.hold(1);
	for(let i = 1; i <= 200; i++) //one second with a very fast screen
	{
		model.setLevel(1, -50 + i / 10);
		t.mock.timers.tick(5);
	}
	assert.ok(changes().length >= 25 && changes().length <= 31, `${changes().length} messages`);
	model.setLevel(1, -3.3);
	model.release(1);
	assert.equal(changes().at(-1), -3.3);
	const count = changes().length;
	t.mock.timers.tick(1000);
	assert.equal(changes().length, count, "nothing afterwards");
});

test("a held fader isn't overwritten, letting go fetches the current value", async (t) =>
{
	const { model, sent, changes } = await openModel(t);
	model.receive(levelAddress(1, 3), [-20]);
	model.receive(levelAddress(2, 3), [-20]);
	model.hold(1);
	model.setLevel(1, -10);
	model.receive(levelAddress(1, 3), [-40]);
	model.receive(levelAddress(2, 3), [-30]);
	assert.equal(model.level(1), -10);
	assert.equal(model.level(2), -30, "other faders go on");
	model.release(1);
	assert.deepEqual(sent.slice(-2), [{ address: levelAddress(1, 3), args: [-10], touch: sent.at(-2).touch }, { address: levelAddress(1, 3) + "/?" }]);
	model.receive(levelAddress(1, 3), [-41]);
	assert.equal(model.level(1), -41);

	//holding without a movement sends no value
	model.hold(1);
	model.release(1);
	assert.deepEqual(changes(), [-10]);
});

test("the level limit applies in the page, too", async (t) =>
{
	const { model, changes } = await openModel(t, { mix: { channel: 3, maxLevel: -5 } });
	model.receive(levelAddress(1, 3), [-10]);
	model.hold(1);
	model.setLevel(1, 3);
	model.release(1);
	model.receive(levelAddress(2, 3), [2]);
	assert.equal(model.level(2), 2, "not pulled down");
	model.hold(2);
	model.setLevel(2, 8);
	model.release(2);
	assert.deepEqual(changes(), [-5]);
	model.hold(2);
	model.setLevel(2, 1);
	model.release(2);
	assert.deepEqual(changes(), [-5, 1]);
});

test("a lost connection ends every movement and nothing is sent later", async (t) =>
{
	const { model, sent } = await openModel(t);
	model.receive(levelAddress(1, 3), [-20]);
	model.hold(1);
	model.setLevel(1, -10);
	t.mock.timers.tick(1);
	model.setLevel(1, -9); //waits for its turn
	const count = sent.length;
	model.close();
	model.setLevel(1, 0);
	model.release(1);
	t.mock.timers.tick(10000);
	assert.equal(sent.length, count);
	model.open(MIX, [1]);
	assert.equal(model.level(1), undefined, "read again from the desk");
	model.setLevel(1, 0);
	assert.ok(sent.slice(count).every((message) => !message.args));
});

describe("fingers", () =>
{
	async function createTarget({ horizontal = true, press = true, start = true } = {})
	{
		const { attachDrag } = await load("drag");
		const target = new EventTarget();
		target.setPointerCapture = () => {};
		const log = [];
		const stop = attachDrag(target, {
			horizontal,
			onPress: () => { log.push("press"); return press; },
			onStart: () => { log.push("start"); return start; },
			onMove: (x, y) => log.push([x, y]),
			onEnd: () => log.push("end")
		});
		const fire = (type, clientX = 0, clientY = 0, pointerId = 1, button = 0) =>
			target.dispatchEvent(Object.assign(new Event("pointer" + type), { clientX, clientY, pointerId, button }));
		return { fire, stop, log };
	}

	test("touching only selects, even as a double tap", async () =>
	{
		const { fire, log } = await createTarget();
		for(let i = 0; i < 2; i++)
		{
			fire("down", 200, 50);
			fire("move", 203, 52);
			fire("up", 203, 52);
		}
		assert.deepEqual(log, ["press", "press"]);
	});

	test("dragging is relative and starts without a jump", async () =>
	{
		const { fire, log } = await createTarget();
		fire("down", 200, 50);
		fire("move", 210, 50);
		fire("move", 230, 90);
		fire("up", 235, 90);
		fire("move", 300, 90);
		assert.deepEqual(log, ["press", "start", [2, 0], [22, 40], [27, 40], "end"]);
	});

	test("a quick finger isn't left behind", async () =>
	{
		const { fire, log } = await createTarget({ horizontal: false });
		fire("down", 100, 400);
		fire("move", 100, 300); //the first message is already far away
		fire("up", 100, 200);
		assert.deepEqual(log, ["press", "start", [0, -92], [0, -192], "end"]);
	});

	test("scrolling moves no fader", async () =>
	{
		const { fire, log } = await createTarget();
		fire("down", 200, 50);
		fire("move", 204, 62);
		fire("move", 300, 62); //sideways later on doesn't count any more
		fire("cancel");
		fire("down", 200, 50);
		fire("cancel"); //the browser scrolls
		fire("move", 300, 50);
		assert.deepEqual(log, ["press", "press"]);
	});

	test("a second finger on the same fader is ignored", async () =>
	{
		const { fire, log } = await createTarget();
		fire("down", 0, 0, 1);
		fire("move", 10, 0, 1);
		fire("down", 0, 0, 2);
		fire("move", 90, 0, 2);
		fire("up", 90, 0, 2);
		fire("move", 15, 0, 1);
		fire("up", 15, 0, 1);
		assert.deepEqual(log, ["press", "start", [2, 0], [7, 0], [7, 0], "end"]);
	});

	test("locking ends the movement, and a refused finger does nothing", async () =>
	{
		const { fire, stop, log } = await createTarget();
		fire("down");
		fire("move", 10);
		stop();
		stop();
		fire("move", 50);
		fire("up", 50);
		assert.deepEqual(log, ["press", "start", [2, 0], "end"]);
		for(const options of [{ press: false }, { start: false }])
		{
			const refused = await createTarget(options);
			refused.fire("down");
			refused.fire("move", 10);
			refused.fire("move", 50);
			refused.fire("up", 50);
			assert.ok(!refused.log.some((entry) => Array.isArray(entry) || entry === "end"));
		}
		const mouse = await createTarget();
		mouse.fire("down", 0, 0, 1, 2);
		assert.deepEqual(mouse.log, [], "right mouse button");
	});
});

describe("faders and server", { concurrency: true }, () =>
{
	/** a device with the real model of the page */
	async function openDevice(t, mixer, mix)
	{
		const client = await connect(t, mixer, { mix });
		const { createModel } = await load("model");
		const model = createModel({ send: (message) => client.sendRaw(JSON.stringify(message)), onChange() {} });
		t.after(() => model.close());
		model.open(client.config.aux.find((aux) => aux.channel === mix), client.config.channels.map(({ channel }) => channel));
		let handled = 0;
		const sync = () => { for(; handled < client.messages.length; handled++) { model.receive(client.messages[handled].address, client.messages[handled].args); } };
		return { client, model, level: (channel) => { sync(); return model.level(channel); } };
	}

	test("two devices share a mix with 48 channels", async (t) =>
	{
		const desk = await startDesk(t, { channels: 48, auxes: 3 });
		const mixer = await startMixer(t, desk);
		const [one, two] = [await openDevice(t, mixer, 1), await openDevice(t, mixer, 1)];
		const channels = one.client.config.channels.map(({ channel }) => channel);
		assert.equal(channels.length, 48);
		for(const device of [one, two])
		{
			await waitFor(() => channels.every((channel) => device.level(channel) !== undefined), "all 48 levels");
		}
		assert.deepEqual(desk.changes, [], "opening changes nothing");

		one.model.hold(48);
		two.model.hold(48);
		two.model.hold(1);
		one.model.setLevel(48, -5);
		two.model.setLevel(1, -6);
		two.model.setLevel(48, -7);
		one.model.release(48);
		await waitFor(() => desk.changes.some(({ args }) => args[0] === -5), "the first device");
		two.model.release(48);
		two.model.release(1);
		await waitFor(() => one.level(1) === -6 && two.level(1) === -6, "channel 1 on both devices");
		await waitFor(() => one.level(48) === two.level(48) && desk.changes.findLast(({ address }) => address === levelAddress(48, 1)).args[0] === one.level(48),
			"both devices and the desk to agree");
	});

	test("the page knows limit and groups, also when the channel with the title is hidden", async (t) =>
	{
		const channel = (index, enabled, title) => ({ enabled, title, icon: "", displayOrder: index });
		const state = {
			auxes: [{ enabled: true, colour: "#993333", icon: "" }, { enabled: true, colour: "#993333", icon: "" }],
			channels: [channel(0, true, ""), channel(1, false, "Band"), channel(2, true, ""), channel(3, true, "Gesang")]
		};
		const mixer = await startMixer(t, await startDesk(t, { channels: 5, auxes: 2 }), { state, mixes: { mixes: { 1: { maxLevel: -5 } } } });
		const { config } = await connect(t, mixer);
		assert.deepEqual(config.aux.map((aux) => aux.maxLevel), [-5, 10]);
		assert.deepEqual(config.channels.map((entry) => [entry.channel, entry.group]), [[1, ""], [3, "Band"], [4, "Gesang"], [5, "Gesang"]]);
	});
});
