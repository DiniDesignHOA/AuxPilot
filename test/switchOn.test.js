"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { createSwitchOn } = require("../lib/switchOn.js");
const { waitFor, startDesk, startMixer, connect, levelAddress, panAddress } = require("./helpers/harness.js");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const onAddress = (channel, aux) => `/Input_Channels/${channel}/Aux_Send/${aux}/send_on`;
const env = { ADMIN_PASSWORD: "test-only" };
/** mix 2 is locked, mix 3 is stereo, channel 4 is hidden in mix 1, which goes up to -6 dB */
const STATE = { uuid: "", name: "", sessionName: "", channels: [], auxes: [true, false, true].map((enabled) => ({ enabled, colour: "#993333", icon: "" })) };
const MIXES = { 1: { maxLevel: -6, channels: [1, 2, 3] } };

/** all sends are off, all levels are -12 */
async function start(t, { mixes = { mixes: MIXES }, desk: options, args } = {})
{
	const desk = await startDesk(t, { stereo: "3", args, ...options });
	const set = (value) => { for(let aux = 1; aux <= 3; aux++) { for(let channel = 1; channel <= 4; channel++) { desk.command(`set ${onAddress(channel, aux)} ${value}`); } } };
	set(0);
	const mixer = await startMixer(t, desk, { env, state: STATE, mixes });
	const join = async (who) =>
	{
		const client = await connect(t, mixer, who);
		let touch = 0;
		Object.assign(client, {
			touch: () => ++touch,
			level: (channel, value, aux = who.mix) => client.sendRaw(JSON.stringify({ address: levelAddress(channel, aux), args: [value], touch })),
			isOff: (channel, aux = who.mix) => client.messages.filter(({ address }) => address === onAddress(channel, aux)).at(-1)?.args[0] === 0
		});
		for(const channel of [1, 2, 3])
		{
			await client.load(levelAddress(channel, who.mix));
			await waitFor(() => client.isOff(channel), "the state");
		}
		return client;
	};
	const ons = (channel, aux) => desk.changes.filter(({ address }) => channel ? address === onAddress(channel, aux) : address.endsWith("/send_on"));
	return { desk, mixer, join, ons };
}

describe("raising a level turns on a send that is off", { concurrency: 4 }, () =>
{
	test("first the level, then on, once per movement. Everybody sees it when the desk has confirmed it", async (t) =>
	{
		const { desk, join, ons } = await start(t, { args: ["--echo", "300"] });
		const [one, two] = [await join({ mix: 1 }), await join({ mix: 1 })];
		one.touch();
		for(let value = -11; value <= -7; value++)
		{
			one.level(1, value);
			await sleep(20);
		}
		await waitFor(() => desk.changes.length === 6, "level and state");
		assert.deepEqual(desk.changes.slice(0, 3), [{ address: levelAddress(1, 1), args: [-11] }, { address: onAddress(1, 1), args: [1] }, { address: levelAddress(1, 1), args: [-10] }]);
		assert.ok(one.isOff(1) && two.isOff(1), "nobody knows yet whether the desk has done it");
		await waitFor(() => !one.isOff(1) && !two.isOff(1), "the confirmation");
		assert.equal(ons().length, 1);
		assert.ok(one.isOff(2) && two.isOff(3));
	});

	test("lowering, going back up to where it was, panorama, touching and opening turn on nothing", async (t) =>
	{
		const { desk, join, ons } = await start(t);
		const [one, three] = [await join({ mix: 1 }), await join({ mix: 3 })];
		one.touch();
		for(const value of [-20, -30, -25, -12.1, -12, -12, -13])
		{
			one.level(1, value);
		}
		one.touch();
		one.level(2, -12);
		one.level(3, -150);
		await three.load(panAddress(1, 3));
		three.send(panAddress(1, 3), [0.9]);
		await waitFor(() => desk.changes.some(({ address }) => address === panAddress(1, 3)), "the panorama");
		await sleep(300);
		assert.deepEqual(ons(), []);
		//another movement starts from the lower level
		one.touch();
		one.level(1, -12.5);
		await waitFor(() => ons(1, 1).length === 1, "now it was raised");
	});

	test("turned off on the desk while the fader is held: it stays off until the fader is touched again", async (t) =>
	{
		const { desk, join, ons } = await start(t);
		const [one, two] = [await join({ mix: 1 }), await join({ mix: 1 })];
		one.touch();
		two.touch();
		one.level(1, -11);
		two.level(1, -10.5);
		await waitFor(() => !one.isOff(1) && !two.isOff(1), "on");
		desk.command(`set ${onAddress(1, 1)} 0`);
		await waitFor(() => one.isOff(1) && two.isOff(1), "off again");
		for(let i = 1; i <= 40; i++)
		{
			one.level(1, -10 + i / 20);
			two.level(1, -10 + i / 19);
			await sleep(30); //longer than any time we wait for something
		}
		await sleep(200);
		assert.equal(ons().length, 1);
		two.touch();
		two.level(1, -6.5);
		await waitFor(() => ons().length === 2, "touched again");
	});

	test("only where the level may be changed: not in other mixes, for hidden channels, above the limit, or without a password", async (t) =>
	{
		const { desk, mixer, join, ons } = await start(t);
		const [one, admin] = [await join({ mix: 1 }), await join({ mix: 1, panel: true })];
		one.touch();
		[[4, 1], [1, 2], [1, 3], [99, 1]].forEach(([channel, aux]) => one.level(channel, -7, aux));
		one.level(1, 99);
		one.level(1, "5");
		admin.touch();
		admin.level(1, 3, 2);
		//the admin goes above the limit of the musician, who can't raise it there
		admin.level(3, 3);
		await one.waitForMessage(levelAddress(3, 1), [3]);
		await waitFor(() => ons(3, 1).length === 1, "the admin");
		desk.command(`set ${onAddress(3, 1)} 0`);
		await waitFor(() => one.isOff(3), "off again");
		one.touch();
		one.level(3, 5);
		one.level(3, 2);
		one.level(3, 2.5);
		await sleep(400);
		assert.deepEqual([ons().length, desk.changes.filter(({ address }) => address !== levelAddress(3, 1) && address !== onAddress(3, 1)).length], [1, 0]);
		//hidden and locked for musicians, not for the admin
		await admin.load(levelAddress(4, 1));
		admin.level(4, -7);
		await waitFor(() => ons(4, 1).length === 1, "the hidden channel");

		const old = await connect(t, mixer, { admin: true });
		await old.load(levelAddress(1, 1));
		old.send(levelAddress(1, 1), [-7]);
		await sleep(300);
		assert.equal(ons().length, 2);
	});

	test("no browser can send it, whatever it adds to a message", async (t) =>
	{
		const { desk, join } = await start(t);
		const clients = [await join({ mix: 1 }), await join({ mix: 1, panel: true })];
		for(const client of clients)
		{
			for(const value of [0, 1])
			{
				client.send(onAddress(1, 1), [value]);
				client.sendRaw(JSON.stringify({ address: onAddress(1, 1), args: [value], touch: 5 }));
				client.sendRaw(JSON.stringify({ address: levelAddress(1, 1), args: [-12, value], touch: 6, send_on: value, on: value }));
			}
			for(const touch of [null, "1", 1.5, {}, [], -1])
			{
				client.sendRaw(JSON.stringify({ address: levelAddress(1, 1), args: [-12], touch }));
			}
		}
		await sleep(400);
		assert.deepEqual(desk.changes, []);
	});

	test("unknown or on already: nothing is sent", async (t) =>
	{
		const desk = await startDesk(t, { args: ["--modes", "none"] });
		const other = await startDesk(t);
		for(const each of [desk, other])
		{
			const mixer = await startMixer(t, each, { state: STATE });
			const client = await connect(t, mixer, { mix: 1 });
			await client.load(levelAddress(1, 1));
			await sleep(500);
			client.send(levelAddress(1, 1), [-5]);
			await waitFor(() => each.changes.length > 0, "the level");
			await sleep(200);
			assert.deepEqual(each.changes.map(({ address }) => address), [levelAddress(1, 1)]);
		}
	});

	test("turned off in the settings: only the level is sent. The setting works at once and stays", async (t) =>
	{
		const { desk, mixer, join, ons } = await start(t, { mixes: { mixes: MIXES, switchOnSends: false } });
		const one = await join({ mix: 1 });
		one.touch();
		one.level(1, -11);
		await waitFor(() => desk.changes.length === 1, "the level");
		await sleep(200);
		assert.deepEqual(ons(), []);
		const headers = { authorization: "Basic " + Buffer.from("admin:test-only").toString("base64"), "Content-Type": "application/json" };
		const { settings: seen } = await (await fetch(mixer.url + "/admin/settings", { headers })).json();
		assert.equal(seen.switchOnSends, false);
		const response = await fetch(mixer.url + "/admin/settings", { method: "POST", headers, body: JSON.stringify({ action: "save", seen, settings: { ...seen, switchOnSends: true } }) });
		assert.equal(response.status, 200, await response.text());
		assert.equal(mixer.readConfig("mixes.json").switchOnSends, true);
		assert.equal(one.closed, false);
		one.touch();
		one.level(1, -10);
		await waitFor(() => ons().length === 1, "now it is turned on");
	});

	test("a snapshot, another session and connecting again turn on nothing, also while a fader is held", async (t) =>
	{
		const { desk, mixer, join, ons } = await start(t);
		const one = await join({ mix: 1 });
		one.touch();
		one.level(1, -11);
		await waitFor(() => !one.isOff(1), "on");
		desk.command(`change ${onAddress(1, 1)} 0`);
		desk.command("snapshot 2");
		await waitFor(() => one.isOff(1), "the snapshot has turned it off");
		one.level(1, -10);
		one.disconnect();
		const again = await join({ mix: 1 });
		await sleep(500);
		assert.equal(ons().length, 1);
		const count = desk.changes.length;
		desk.command("session");
		await mixer.ready(2);
		await waitFor(() => again.closed, "the end of the old session");
		await sleep(500);
		assert.equal(desk.changes.length, count);
	});

	test("presets change nothing on the desk", async (t) =>
	{
		const { desk, mixer } = await start(t);
		const headers = { authorization: "Basic " + Buffer.from("admin:test-only").toString("base64"), "Content-Type": "application/json" };
		const post = async (body) => (await fetch(mixer.url + "/admin/presets", { method: "POST", headers, body: JSON.stringify(body) })).status;
		assert.equal(await post({ action: "save", name: "Show" }), 200);
		const [{ uuid }] = await (await fetch(mixer.url + "/admin/presets", { headers })).json();
		const { fingerprint, ...seen } = await (await fetch(`${mixer.url}/admin/presets/${uuid}`, { headers })).json();
		await post({ action: "load", uuid, fingerprint, ...seen });
		await sleep(300);
		assert.deepEqual(desk.changes, []);
	});
});

describe("when a send is turned on", { concurrency: true }, () =>
{
	const create = () =>
	{
		const states = new Map(), asked = [];
		return { states, asked, switchOn: createSwitchOn({ isOff: (address) => states.get(address) === 0, ask: (address) => asked.push(address) }) };
	};
	const move = (switchOn, source, touch, before, level) => switchOn.moved(source, { address: "/a", touch, before, level });

	test("a report that never comes: the desk is asked once, and the next movement may try again", async (t) =>
	{
		const { states, asked, switchOn } = create(), [one, two] = [{}, {}];
		t.after(() => switchOn.clear());
		states.set("/a", 0);
		assert.equal(move(switchOn, one, 1, -20, -19), true);
		switchOn.turnedOn("/a");
		assert.equal(move(switchOn, one, 1, -19, -18), false);
		assert.equal(move(switchOn, two, 1, -18, -17), false, "it is on its way already");
		await sleep(1100);
		assert.deepEqual(asked, ["/a"]);
		assert.equal(move(switchOn, one, 1, -17, -16), false);
		assert.equal(move(switchOn, one, 2, -16, -15), true);
	});

	test("the state becomes known while the fader is held: nothing happens until the next movement", () =>
	{
		const { states, switchOn } = create(), one = {};
		assert.equal(move(switchOn, one, 1, -20, -19), false);
		states.set("/a", 0);
		assert.equal(move(switchOn, one, 1, -19, -18), false);
		assert.equal(move(switchOn, one, 2, -18, -17), true);
	});

	test("the old interface doesn't count: a pause of a second starts another movement", (t) =>
	{
		t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 100000 });
		const { states, switchOn } = create(), one = {};
		states.set("/a", 0);
		assert.equal(move(switchOn, one, undefined, -20, -30), false);
		t.mock.timers.tick(900);
		assert.equal(move(switchOn, one, undefined, -30, -25), false, "still lower than at the start");
		t.mock.timers.tick(1100);
		assert.equal(move(switchOn, one, undefined, -25, -24), true);
	});

	test("on in between, turned on by somebody else: whoever turned it off since wins", () =>
	{
		const { states, switchOn } = create(), one = {};
		states.set("/a", 0);
		assert.equal(move(switchOn, one, 1, -20, -21), false);
		switchOn.reported("/a", 1);
		switchOn.reported("/a", 0);
		assert.equal(move(switchOn, one, 1, -21, -10), false);
	});
});
