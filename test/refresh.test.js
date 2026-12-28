"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { waitFor, startDesk, startMixer, connect, levelAddress, panAddress } = require("./helpers/harness.js");
const { createRefresh } = require("../lib/refresh.js");

/** a refresh without a desk */
function createTest(t, { urgent = () => false, perSecond } = {})
{
	t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 100000 });
	const asked = [], done = [];
	const refresh = createRefresh({ perSecond, ask: (address) => asked.push(address), isUrgent: urgent, onDone: (result) => done.push(result) });
	const pass = (ms) => { for(let i = 0; i < ms; i += 5) t.mock.timers.tick(5); };
	return { refresh, asked, done, pass };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const count = (list, item) => list.filter((other) => other === item).length;

test("values are asked for one after the other, open mixes first", (t) =>
{
	let open = "x";
	const { refresh, asked, done, pass } = createTest(t, { urgent: (address) => address.startsWith(open) });
	refresh.start(() => ["a1", "a2", "b1", "x1", "x2"]);
	pass(300);
	assert.deepEqual(asked, [], "the desk gets a moment first");
	pass(50);
	assert.deepEqual(asked, ["x1", "x2"]);
	open = "b"; //somebody opens another mix meanwhile
	pass(75);
	assert.deepEqual(asked, ["x1", "x2", "b1", "a1", "a2"]);
	asked.forEach((address) => assert.equal(refresh.accepts(address), true));
	pass(50);
	assert.equal(done.length, 1);
	assert.equal(done[0].count, 5);
	assert.equal(done[0].missing, 0);
});

test("a missing answer is asked for exactly once more", (t) =>
{
	const { refresh, asked, done, pass } = createTest(t);
	refresh.start(() => ["a", "b", "c"]);
	pass(400);
	refresh.accepts("a");
	refresh.accepts("c");
	pass(1200);
	assert.deepEqual(asked, ["a", "b", "c", "b"]);
	pass(5000);
	assert.deepEqual(asked, ["a", "b", "c", "b"]);
	assert.equal(done[0].missing, 1);
});

test("a new snapshot ends the current reading and starts again, only for the last one", (t) =>
{
	const { refresh, asked, done, pass } = createTest(t);
	refresh.start(() => ["a", "b", "c", "d"]);
	pass(350);
	assert.deepEqual(asked, ["a", "b"]);
	for(let i = 0; i < 10; i++)
	{
		refresh.start(() => ["a", "b"].map((name) => name + i));
		pass(100);
	}
	assert.deepEqual(asked, ["a", "b"], "nothing is asked while snapshots keep coming");
	pass(400);
	assert.deepEqual(asked, ["a", "b", "a9", "b9"]);
	["a9", "b9"].forEach(refresh.accepts);
	pass(50);
	assert.equal(done.length, 1);
});

test("an answer from before the last snapshot doesn't replace reading the value", (t) =>
{
	const { refresh, asked, pass } = createTest(t);
	refresh.start(() => ["a"]);
	pass(325);
	refresh.start(() => ["b", "a"]);
	pass(325);
	assert.deepEqual(asked, ["a", "b"]);
	refresh.accepts("a"); //late
	pass(25);
	assert.deepEqual(asked, ["a", "b", "a"]);
});

test("a late answer never replaces a newer value, the value is read again when it is left alone", (t) =>
{
	const { refresh, asked, pass } = createTest(t);
	refresh.start(() => ["a"]);
	pass(325);
	for(let i = 0; i < 20; i++)
	{
		refresh.wrote("a");
		pass(100);
		if(i === 2)
		{
			assert.equal(refresh.accepts("a"), false);
		}
	}
	assert.deepEqual(asked, ["a"], "nobody asks while it is moving");
	pass(1000);
	assert.deepEqual(asked, ["a", "a"]);
	assert.equal(refresh.accepts("a"), true);
	pass(3000);
	assert.deepEqual(asked, ["a", "a"]);
});

test("that also holds for answers nobody waits for any more", (t) =>
{
	const { refresh, asked, done, pass } = createTest(t);
	refresh.start(() => ["a"]);
	pass(3000);
	assert.equal(done.length, 1, "given up");
	refresh.wrote("a");
	assert.equal(refresh.accepts("a"), false);
	assert.equal(refresh.accepts("a"), false);
	pass(1100);
	assert.deepEqual(asked, ["a", "a", "a"]);
	assert.equal(refresh.accepts("a"), true);
	assert.equal(refresh.accepts("a"), true, "changes on the desk are taken over as always");
});

for(const perSecond of [40, 10, 3])
{
	test(`never more than ${perSecond} questions per second when that is the setting`, (t) =>
	{
		const { refresh, asked, pass } = createTest(t, { perSecond });
		refresh.start(() => Array.from({ length: 100 }, (_, i) => `a${i}`));
		pass(300);
		for(let second = 0; second < 2; second++)
		{
			const before = asked.length;
			pass(1000);
			assert.ok(asked.length - before <= perSecond && asked.length - before >= perSecond - 1, `${asked.length - before} questions`);
		}
	});
}

test("0 turns it off, answers are taken over as always", (t) =>
{
	const { refresh, asked, done, pass } = createTest(t, { perSecond: 0 });
	refresh.start(() => ["a"]);
	refresh.wrote("a");
	pass(5000);
	assert.deepEqual([asked, done, refresh.accepts("a")], [[], [], true]);
});

describe("reading again after a snapshot", { concurrency: true }, () =>
{
	const start = async (t, { channels = 4, auxes = 3, stereo = "3", mixes } = {}) =>
	{
		const desk = await startDesk(t, { channels, auxes, stereo });
		const mixer = await startMixer(t, desk, { mixes, config: { debug: true } });
		return { desk, mixer };
	};
	const queries = (desk, from = 0) => desk.received.slice(from).map(({ address }) => address).filter((address) => /send_(level|pan)\/\?$/.test(address));
	const done = (mixer, times = 1) => waitFor(() => mixer.output.split("Read the values again").length > times, "reading to end");
	/** loading in the background has ended. Otherwise its questions would be counted, too */
	const primed = (mixer) => waitFor(() => mixer.output.includes("Cache Primed"), "all values to be loaded");

	test("a desk that reports nothing by itself: all devices show the new values, nothing is written", async (t) =>
	{
		const { desk, mixer } = await start(t);
		const phone = await connect(t, mixer, { mix: 3 });
		const tablet = await connect(t, mixer, { mix: 3 });
		const other = await connect(t, mixer, { mix: 1 });
		for(const client of [phone, tablet])
		{
			for(let channel = 1; channel <= 4; channel++)
			{
				await client.load(levelAddress(channel, 3));
				await client.load(panAddress(channel, 3));
			}
		}
		await other.load(levelAddress(1, 1));

		for(let channel = 1; channel <= 4; channel++)
		{
			desk.command(`change ${levelAddress(channel, 3)} ${-channel}`);
			desk.command(`change ${panAddress(channel, 3)} 0.25`);
		}
		desk.command(`change ${levelAddress(1, 1)} -33`);
		desk.command("snapshot 4");
		for(const client of [phone, tablet])
		{
			for(let channel = 1; channel <= 4; channel++)
			{
				await client.waitForMessage(levelAddress(channel, 3), [-channel]);
				await client.waitForMessage(panAddress(channel, 3), [0.25]);
			}
		}
		await other.waitForMessage(levelAddress(1, 1), [-33]);
		await done(mixer);
		assert.deepEqual([phone, tablet, other].map(({ closed }) => closed), [false, false, false], "nobody is sent back");
		assert.deepEqual(desk.changes, []);
	});

	test("ten quick snapshots: only the last one is read, once and completely", async (t) =>
	{
		const { desk, mixer } = await start(t);
		const client = await connect(t, mixer, { mix: 3 });
		await client.load(levelAddress(2, 3));
		await primed(mixer);
		const from = desk.received.length;
		//all at once. With pauses, a busy computer could make one so long that reading rightly starts in between
		desk.command(Array.from({ length: 10 }, (_, i) => `change ${levelAddress(2, 3)} ${-21 - i}\nsnapshot ${(i + 1) % 6}`).join("\n"));
		await client.waitForMessage(levelAddress(2, 3), [-30]);
		await done(mixer);
		await sleep(500);
		const asked = queries(desk, from);
		assert.equal(asked.length, 16, "4 channels, 2 mono and 1 stereo mix");
		assert.equal(new Set(asked).size, 16);
		assert.equal(mixer.output.split("Read the values again").length, 2);
		assert.deepEqual(desk.changes, []);
	});

	test("a lost answer is asked for again, no channel is missing", async (t) =>
	{
		const { desk, mixer } = await start(t);
		const client = await connect(t, mixer, { mix: 3 });
		await primed(mixer);
		for(let channel = 1; channel <= 4; channel++)
		{
			desk.command(`change ${levelAddress(channel, 3)} -5`);
		}
		desk.command("lose 4");
		desk.command("snapshot 2");
		await done(mixer);
		assert.match(desk.output, /\[desk\] lost \/Input_Channels/);
		for(let channel = 1; channel <= 4; channel++)
		{
			await client.waitForMessage(levelAddress(channel, 3), [-5]);
		}
		assert.doesNotMatch(mixer.output, /didn't answer/);
		assert.deepEqual(desk.changes, []);
	});

	test("a fader that is being moved isn't pulled away by a slow desk", async (t) =>
	{
		const { desk, mixer } = await start(t);
		const mover = await connect(t, mixer, { mix: 3 });
		const watcher = await connect(t, mixer, { mix: 3 });
		await mover.load(levelAddress(1, 3));
		await watcher.load(levelAddress(1, 3));
		await primed(mixer);

		desk.command("delay 400");
		const before = desk.received.length;
		desk.command("snapshot 2");
		//the finger moves after the question and before the answer, which still has the old value
		await waitFor(() => queries(desk, before).includes(levelAddress(1, 3) + "/?"), "the question");
		const from = watcher.messages.length;
		const moved = [];
		for(let i = 0; i < 40; i++)
		{
			moved.push(-40 + i / 2);
			mover.send(levelAddress(1, 3), [moved.at(-1)]);
			await sleep(40);
		}
		await done(mixer);
		await sleep(600);
		const seen = watcher.messages.slice(from).filter(({ address }) => address === levelAddress(1, 3)).map(({ args }) => args[0]);
		assert.deepEqual(seen, moved, "the watcher sees the movement and never an older value");
		assert.equal(mover.messages.filter(({ address, args }) => address === levelAddress(1, 3) && args[0] !== -12).length, 0);
		assert.deepEqual(desk.changes.map(({ args }) => args[0]), moved, "only the movement is sent to the desk");
		assert.ok(count(queries(desk), levelAddress(1, 3) + "/?") >= 2, "and it is read again afterwards");
	});

	test("the number of the snapshot after loading starts nothing", async (t) =>
	{
		const { mixer } = await start(t);
		await sleep(2500);
		assert.doesNotMatch(mixer.output, /Read the values again/);
	});

	test("turned off in mixes.json: a snapshot asks for no values, but what the desk reports is shown", async (t) =>
	{
		const { desk, mixer } = await start(t, { mixes: { mixes: {}, snapshotReadsPerSecond: 0 } });
		assert.match(mixer.output, /not read again/);
		const client = await connect(t, mixer, { mix: 3 });
		await client.load(levelAddress(1, 3));
		await primed(mixer);
		const from = desk.received.length;
		desk.command("snapshot 2");
		desk.command(`set ${levelAddress(1, 3)} -7`);
		await client.waitForMessage(levelAddress(1, 3), [-7]);
		await sleep(1500);
		assert.deepEqual(queries(desk, from), []);
		assert.equal(client.closed, false);
		assert.deepEqual(desk.changes, []);
	});

	test("10 per second in mixes.json: the desk gets no more, and everything is read", async (t) =>
	{
		const { desk, mixer } = await start(t, { mixes: { mixes: {}, snapshotReadsPerSecond: 10 } });
		await primed(mixer);
		const from = desk.received.length;
		desk.command("snapshot 2");
		await done(mixer);
		assert.equal(queries(desk, from).length, 16);
		const [, seconds] = mixer.output.match(/28 questions in ([\d.]+) s/); //with whether the sends are on
		assert.ok(Number(seconds) >= 2.7, `${seconds} s`);
	});

	test("a wrong number stops the start instead of asking more than wanted", async (t) =>
	{
		const desk = await startDesk(t);
		for(const snapshotReadsPerSecond of [-1, 41, 2.5, "10", null, false])
		{
			const mixer = await startMixer(t, desk, { mixes: { mixes: {}, snapshotReadsPerSecond }, waitUntilReady: false });
			await waitFor(() => mixer.exited, "the end");
			assert.match(mixer.output, /snapshotReadsPerSecond has to be/);
		}
	});
});
