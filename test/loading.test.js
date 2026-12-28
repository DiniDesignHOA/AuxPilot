"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { waitFor, startDesk, startMixer, connect, levelAddress, panAddress } = require("./helpers/harness.js");

const { createQuestions } = require("../lib/questions.js");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const LOADING = /^\/(Console\/(Channels|Aux_Outputs\/modes)|(Aux_Outputs|Input_Channels)\/\d+\/(Buss_Trim|Channel_Input)\/name)\/\?$/;
const BIG = { channels: 70, auxes: 16, stereo: "1,2,11,12,13,14,15,16" };

/** how often each question needed for loading has been asked since then */
function countQuestions(desk, from = 0)
{
	const counts = new Map();
	desk.received.slice(from).filter(({ address }) => LOADING.test(address)).forEach(({ address }) => counts.set(address, (counts.get(address) ?? 0) + 1));
	return counts;
}

function assertComplete({ aux, channels }, suffix)
{
	assert.deepEqual([aux.length, channels.length], [16, 70]);
	assert.deepEqual(aux.filter(({ stereo }) => stereo).map(({ channel }) => channel), [1, 2, 11, 12, 13, 14, 15, 16]);
	assert.ok([...aux, ...channels].every(({ deskName }) => deskName && deskName.endsWith(suffix)), "all names of this session");
}

const RELEASED = { uuid: "", name: "", sessionName: "", auxes: Array.from({ length: 16 }, () => ({ enabled: true, colour: "#993333", icon: "" })), channels: [] };

describe("questions while loading", { concurrency: 3 }, () =>
{
	test("another session: every question once, although the desk sends 1700 messages", async (t) =>
	{
		const desk = await startDesk(t, BIG);
		const mixer = await startMixer(t, desk, { state: RELEASED });
		assert.deepEqual([...countQuestions(desk).values()].filter((count) => count > 1), [], "when connecting");
		const from = desk.received.length;
		desk.command("session");
		await mixer.ready(2);
		await sleep(500);
		const counts = countQuestions(desk, from);
		assert.equal(counts.size, 70 + 16 + 2);
		assert.deepEqual([...counts].filter(([, count]) => count > 1), []);
		assertComplete((await connect(t, mixer, { admin: true })).config, " S2");
		assert.deepEqual(desk.changes, []);
	});

	for(const lost of [1, 2, 3, 40, 88])
	{
		test(`lost message ${lost}: it is asked again after a while, and everything is there`, async (t) =>
		{
			const desk = await startDesk(t, BIG);
			const mixer = await startMixer(t, desk, { state: RELEASED });
			const from = desk.received.length;
			desk.command(`lose ${lost}`);
			desk.command("session");
			await mixer.ready(2);
			assert.ok([...countQuestions(desk, from).values()].filter((count) => count > 1).length <= 1);
			assertComplete((await connect(t, mixer, { admin: true })).config, " S2");
		});
	}

	test("a slow desk isn't asked again and again", async (t) =>
	{
		const desk = await startDesk(t, BIG);
		const mixer = await startMixer(t, desk, { state: RELEASED });
		desk.command("delay 700");
		const from = desk.received.length;
		desk.command("session");
		await mixer.ready(2);
		assert.deepEqual([...countQuestions(desk, from)].filter(([, count]) => count > 1), []);
		assertComplete((await connect(t, mixer, { admin: true })).config, " S2");
	});

	test("the name of the snapshot arrives, also when an answer gets lost", async (t) =>
	{
		const desk = await startDesk(t);
		const mixer = await startMixer(t, desk);
		const last = 2 + 3 + 4; //count, modes, names
		for(const lost of [1, 2])
		{
			desk.command(`lose ${last + lost}`);
			desk.command("session");
			await mixer.ready(lost + 1);
			await waitFor(async () => (await connect(t, mixer)).config.snapshot === "Walk In", `the name, ${lost}`, 8000);
		}
	});
});

describe("opening mixes nobody has loaded yet", { concurrency: true }, () =>
{
	/** the most questions the desk got within one second */
	function countPerSecond(times)
	{
		return Math.max(...times.map((at) => times.filter((other) => other >= at && other < at + 1000).length));
	}

	test("musicians at 4 mixes at once, then a snapshot: never more than 40 questions per second, everybody gets the first channels first", async (t) =>
	{
		const desk = await startDesk(t, BIG);
		const mixer = await startMixer(t, desk, { state: RELEASED });
		const times = [];
		let seen = desk.received.length;
		const watch = setInterval(() => { for(const { length } = desk.received; seen < length; seen++) { times.push(Date.now()); } }, 5);
		t.after(() => clearInterval(watch));
		const from = seen;
		const clients = await Promise.all([16, 15, 14, 13].map((mix) => connect(t, mixer, { mix })));
		const start = Date.now();
		clients.forEach((client, i) =>
		{
			for(let channel = 1; channel <= 70; channel++)
			{
				client.send(levelAddress(channel, 16 - i) + "/?");
				client.send(panAddress(channel, 16 - i) + "/?");
			}
		});
		await Promise.all(clients.map((client, i) => client.waitForMessage(panAddress(8, 16 - i))));
		assert.ok(Date.now() - start < 3000, `the first page of all took ${Date.now() - start} ms`);
		desk.command("snapshot 2");
		await sleep(4000);
		const asked = desk.received.slice(from).map(({ address }) => address).filter((address) => address.endsWith("/?"));
		assert.ok(asked.length > 150, `${asked.length} questions`);
		//they are counted when they are seen, which is a little later than they were sent
		assert.ok(countPerSecond(times) <= 44, `${countPerSecond(times)} in one second`);
	});
});

describe("asking", { concurrency: true }, () =>
{
	const start = (options) =>
	{
		const sent = [];
		return { sent, questions: createQuestions({ send: (address) => sent.push({ address, at: Date.now() }), ...options }) };
	};

	test("never more than 40 per second, in the order they were asked", async () =>
	{
		const { sent, questions } = start();
		const addresses = Array.from({ length: 60 }, (_, i) => `/${i}`);
		addresses.forEach(questions.ask);
		addresses.forEach(questions.ask);
		await waitFor(() => sent.length === 60, "all questions");
		assert.deepEqual(sent.map(({ address }) => address), addresses);
		for(const { at } of sent)
		{
			const count = sent.filter((other) => other.at >= at && other.at < at + 1000).length;
			assert.ok(count <= 42, `${count} in one second`);
		}
		await sleep(100);
		assert.equal(sent.length, 60);
	});

	test("what the desk tells by itself isn't asked", async () =>
	{
		const { sent, questions } = start();
		["/a", "/b", "/c", "/d"].forEach(questions.ask);
		questions.answered("/c");
		await sleep(200);
		assert.deepEqual(sent.map(({ address }) => address), ["/a", "/b", "/d"]);
	});

	test("who is waiting comes first, several of them take turns", async () =>
	{
		const { sent, questions } = start();
		["/a", "/b", "/c", "/d"].forEach((address) => questions.ask(address)); //two at once make up for late timers
		["/1/a", "/1/b", "/1/c", "/d"].forEach((address) => questions.askFirst(address, 1));
		["/2/a", "/2/b"].forEach((address) => questions.askFirst(address, 2));
		assert.equal(questions.askFirst("/2/b", 2), false);
		questions.answered("/1/b");
		assert.equal(questions.isFree(), false);
		await waitFor(() => sent.length === 8, "all questions");
		assert.deepEqual(sent.map(({ address }) => address), ["/a", "/b", "/1/a", "/2/a", "/1/c", "/2/b", "/d", "/c"]);
	});

	test("what others ask counts as well", async () =>
	{
		const { sent, questions } = start();
		questions.took();
		questions.took();
		const at = Date.now();
		questions.askFirst("/a");
		await waitFor(() => sent.length === 1, "the question");
		assert.ok(sent[0].at - at >= 20, `after ${sent[0].at - at} ms`);
	});

	test("not again before the answer is late", async () =>
	{
		const { sent, questions } = start({ within: 150 });
		["/a", "/b", "/c", "/d"].forEach((address) => questions.ask(address));
		assert.equal(questions.askFirst("/a"), false);
		await sleep(100);
		assert.equal(questions.askFirst("/d"), false);
		assert.equal(sent.length, 4);
		await sleep(200);
		assert.equal(questions.askFirst("/d"), true, "the answer is lost");
		questions.ask("/x");
		questions.ask("/y");
		questions.clear();
		await sleep(100);
		assert.ok(!sent.some(({ address }) => address === "/y"));
	});
});
