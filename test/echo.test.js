"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { createEchoes } = require("../lib/echoes.js");
const { waitFor, startDesk, startMixer, connect, levelAddress } = require("./helpers/harness.js");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ADDRESS = levelAddress(1, 1);

//the SD12 reports every change back, also to who has made it. On the way it may be overtaken by the next one
describe("the desk reports our own changes back", { concurrency: true }, () =>
{
	test("an older one never replaces a newer value, on no device", async (t) =>
	{
		const desk = await startDesk(t, { args: ["--echo", "150"] });
		const mixer = await startMixer(t, desk);
		const [moving, watching] = [await connect(t, mixer, { mix: 1 }), await connect(t, mixer, { mix: 1 })];
		await Promise.all([moving, watching].map((device) => device.load(ADDRESS)));
		//the value may have come by itself. A question that is still on its way would be answered with a new value
		await watching.catchUp();
		const [before, seen] = [moving.messages.length, watching.messages.length];
		const values = Array.from({ length: 30 }, (_, i) => -50 + i);
		for(const value of values)
		{
			moving.send(ADDRESS, [value]);
			await sleep(20);
		}
		await sleep(500);
		const read = (device, from) => device.messages.slice(from).filter(({ address }) => address === ADDRESS).map(({ args }) => args[0]);
		assert.deepEqual(read(watching, seen), values);
		assert.deepEqual(read(moving, before).filter((value) => value !== values.at(-1)), [], "nothing pulls the fader back");
		assert.equal(await (await connect(t, mixer, { mix: 1 })).load(ADDRESS), values.at(-1));
	});

	test("going back to a value that is just being reported reaches the desk", async (t) =>
	{
		const desk = await startDesk(t, { args: ["--echo", "300"] });
		const mixer = await startMixer(t, desk);
		const musician = await connect(t, mixer, { mix: 1 });
		await musician.load(ADDRESS);
		musician.send(ADDRESS, [-20]);
		await sleep(200);
		musician.send(ADDRESS, [-30]);
		await sleep(200); //-20 has been reported, -30 hasn't
		musician.send(ADDRESS, [-20]);
		await waitFor(() => desk.changes.length === 3, "all three changes at the desk");
		await sleep(700);
		assert.equal(await (await connect(t, mixer, { mix: 1 })).load(ADDRESS), -20);
	});

	test("a value that is moved on the desk arrives at once, also while ours are on their way", async (t) =>
	{
		const desk = await startDesk(t, { args: ["--echo", "400"] });
		const mixer = await startMixer(t, desk);
		const musician = await connect(t, mixer, { mix: 1 });
		await musician.load(ADDRESS);
		musician.send(ADDRESS, [-20]);
		await waitFor(() => desk.changes.length === 1, "the change at the desk");
		desk.command(`set ${ADDRESS} -5`);
		await musician.waitForMessage(ADDRESS, [-5]);
	});

	test("moved on the desk just before our report arrives: in the end the value of the desk counts", async (t) =>
	{
		const desk = await startDesk(t, { args: ["--echo", "200"] });
		const mixer = await startMixer(t, desk);
		const musician = await connect(t, mixer, { mix: 1 });
		await musician.load(ADDRESS);
		musician.send(ADDRESS, [-20]);
		await waitFor(() => desk.changes.length === 1, "the change at the desk");
		desk.command(`set ${ADDRESS} -5`); //the report of -20 arrives after this
		await sleep(600);
		assert.equal(musician.messages.filter(({ address }) => address === ADDRESS).at(-1).args[0], -5);
		assert.equal(await (await connect(t, mixer, { mix: 1 })).load(ADDRESS), -5);
	});

	test("moving on while the desk is asked who was last: the old answer is not shown", async (t) =>
	{
		const desk = await startDesk(t, { args: ["--echo", "100"] });
		const mixer = await startMixer(t, desk);
		const [moving, watching] = [await connect(t, mixer, { mix: 1 }), await connect(t, mixer, { mix: 1 })];
		await Promise.all([moving, watching].map((device) => device.load(ADDRESS)));
		const from = watching.messages.length, asked = () => desk.received.filter(({ address }) => address === ADDRESS + "/?").length;
		const before = asked();
		desk.command("delay 300");
		moving.send(ADDRESS, [-20]);
		await waitFor(() => desk.changes.length === 1, "the change at the desk");
		desk.command(`set ${ADDRESS} -5`);
		await waitFor(() => asked() > before, "the question");
		moving.send(ADDRESS, [-30]); //the answer is still on its way
		await waitFor(() => asked() > before + 1, "another question, after the movement");
		await sleep(700);
		assert.deepEqual(watching.messages.slice(from).filter(({ address }) => address === ADDRESS).map(({ args }) => args[0]), [-20, -5, -30]);
		assert.equal(await (await connect(t, mixer, { mix: 1 })).load(ADDRESS), -30);
	});

	test("a desk that doesn't report back works, too", async (t) =>
	{
		const desk = await startDesk(t, { args: ["--echo", "none"] });
		const mixer = await startMixer(t, desk);
		const musician = await connect(t, mixer, { mix: 1 });
		await musician.load(ADDRESS);
		[-20, -30, -40].forEach((value) => musician.send(ADDRESS, [value]));
		await waitFor(() => desk.changes.length === 3, "the changes at the desk");
		desk.command(`set ${ADDRESS} -5`);
		await musician.waitForMessage(ADDRESS, [-5]);
	});
});

describe("which reports are outdated", { concurrency: true }, () =>
{
	const start = () =>
	{
		const asked = [];
		return { asked, echoes: createEchoes({ ask: (address) => asked.push(address), wait: 60 }) };
	};

	test("all but the last one, also when a value comes twice and is rounded on the way", async () =>
	{
		const { asked, echoes } = start();
		[-20.1, -30, -20.1].forEach((value) => echoes.wrote("/a", value));
		assert.equal(echoes.isOutdated("/b", -20.1), false);
		assert.deepEqual([-20.1, -30, -20.1].map((value) => echoes.isOutdated("/a", Math.fround(value))), [true, true, false]);
		assert.equal(echoes.isOutdated("/a", -30), false, "now it was moved on the desk");
		await sleep(120);
		assert.deepEqual(asked, []);
	});

	test("the SD12 reports a panorama with a tiny difference", () =>
	{
		const { echoes } = start();
		[0.1, 0.42].forEach((value) => echoes.wrote("/a", value));
		assert.equal(echoes.isOutdated("/a", 0.09999999403953552), true);
		assert.equal(echoes.isOutdated("/a", 0.41999998688697815), false);
		[0.1, 0.42].forEach((value) => echoes.wrote("/a", value));
		assert.equal(echoes.isOutdated("/a", 0.105), false, "the next step is another value");
	});

	test("nobody knows whether the desk or we were last: it is asked once, when all reports are there", () =>
	{
		const { asked, echoes } = start();
		[1, 2].forEach((value) => echoes.wrote("/a", value));
		assert.equal(echoes.isOutdated("/a", 7), false);
		assert.equal(echoes.isOutdated("/a", 1), true);
		assert.deepEqual(asked, []);
		assert.equal(echoes.isOutdated("/a", 2), true);
		assert.deepEqual(asked, ["/a"]);
		assert.equal(echoes.isOutdated("/a", 2), false, "the answer");
	});

	test("when the last report never comes, the desk is asked once", async () =>
	{
		const { asked, echoes } = start();
		echoes.wrote("/a", 1);
		echoes.wrote("/a", 2);
		assert.equal(echoes.isOutdated("/a", 1), true);
		assert.deepEqual(asked, []);
		await sleep(150);
		assert.deepEqual(asked, ["/a"]);
		assert.equal(echoes.isOutdated("/a", 1), false, "the answer counts, whatever it is");
	});

	test("nothing is remembered for long, and nothing after another session", async () =>
	{
		const { asked, echoes } = start();
		echoes.wrote("/a", 1);
		echoes.wrote("/a", 2);
		await sleep(100);
		assert.equal(echoes.isOutdated("/a", 1), false);
		echoes.wrote("/a", 1);
		echoes.wrote("/a", 2);
		echoes.isOutdated("/a", 1);
		echoes.clear();
		assert.equal(echoes.isOutdated("/a", 1), false);
		await sleep(100);
		assert.deepEqual(asked, []);
	});
});
