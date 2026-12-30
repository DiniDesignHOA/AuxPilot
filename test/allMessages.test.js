"use strict";

/**
 * Everything a browser could send to the server, tried by everyone who can connect. What must not reach the
 * console is compared with what the console really received. The table in docs/security.md says the same.
 */

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { waitFor, startDesk, startMixer, connect, levelAddress, panAddress } = require("./helpers/harness.js");

const onAddress = (channel, aux) => `/Input_Channels/${channel}/Aux_Send/${aux}/send_on`;

/** Mix 1 is mono, 2 is locked, 3 is stereo and goes up to -6 dB. Channel 4 is hidden in mix 3, whose sends are off */
const STATE = { uuid: "", name: "", sessionName: "", channels: [], auxes: [true, false, true].map((enabled) => ({ enabled, colour: "#993333", icon: "" })) };
const MIXES = { 3: { maxLevel: -6, channels: [1, 2, 3] } };

/** what nobody may change from a browser. The addresses are those the console knows, and spellings that look like allowed ones */
const NEVER = [
	[onAddress(1, 3), [1]], [onAddress(1, 3), [0]], [onAddress(2, 3), [1]],
	["/Input_Channels/1/Channel_Input/name", ["x"]], ["/Input_Channels/1/Channel_Input/stereo_mode", [2]],
	["/Input_Channels/1/fader", [0]], ["/Input_Channels/1/mute", [1]], ["/Input_Channels/1/solo", [1]], ["/Input_Channels/1/EQ/eq_gain_2", [6]],
	["/Aux_Outputs/3/Buss_Trim/name", ["x"]], ["/Aux_Outputs/3/fader", [0]], ["/Aux_Outputs/3/mute", [1]], ["/Aux_Outputs/3/EQ/eq_gain_2", [6]],
	["/Console/Session/!", []], ["/Console/Session/Filename", ["x"]], ["/Console/Aux_Outputs/modes", [2, 2, 2]], ["/Console/Input_Channels", [1]], ["/Console/Channels/?", []],
	["/Snapshots/Current_Snapshot", [2]], ["/Snapshots/Recall_Snapshot/2", []], ["/Snapshots/Rename_Snapshot/1", ["x"]], ["/Snapshots/names/?", []], ["/SnapshotName", ["x"]],
	["/Simulator/meters", [1]], ["/Group_Outputs/1/fader", [0]], ["/Control_Groups/1/fader", [0]], ["/Matrix_Outputs/1/fader", [0]],
	[levelAddress(1, 3) + "/", [-20]], [levelAddress("01", 3), [-20]], ["/" + levelAddress(1, 3), [-20]], [levelAddress(1, 3).toLowerCase(), [-20]],
	[levelAddress("*", 3), [-20]], [levelAddress("{1,2}", 3), [-20]], [levelAddress("[1-3]", 3), [-20]], [levelAddress("1/../2", 3), [-20]], [levelAddress(1, 3) + "\n", [-20]],
	[levelAddress(0, 3), [-20]], [levelAddress(5, 3), [-20]], [levelAddress(-1, 3), [-20]], [levelAddress(1, 0), [-20]], [levelAddress(1, 4), [-20]], [levelAddress(1, 1e9), [-20]],
	["/Input_Channels/1/Aux_Send/3/send_pre", [1]], ["/Input_Channels/1/Aux_Send/3/", [1]], ["#bundle", [1]], ["", [1]], [null, [1]], [{}, [1]], [[levelAddress(1, 3)], [-20]]
];

/** values that aren't a level or a pan */
const INVALID = [[], [-20, 1], ["-20"], [null], [true], [{}], [[-20]], [10.1], [-150.1], [1e308], "-20", -20, { 0: -20, length: 1 }];
const INVALID_PANS = [[], [-0.01], [1.01], ["0.5"], [null], [0.5, 0.5]];

/** messages that aren't about one value */
const OTHER = ["", "x", "null", "[]", "1", "\"/\"", "{", "[{}]", "{\"mix\":99}", "{\"mix\":\"3\"}", "{\"mix\":[3]}", "{\"mix\":3.5}", "{\"config\":{}}", "{\"claim\":true}", "{\"check\":\"x\"}", "{\"timeline\":{}}",
	"{\"action\":\"load\",\"uuid\":\"x\"}", "{\"isAdmin\":true,\"isPanel\":true}", "{\"__proto__\":{\"isAdmin\":true}}", "{\"alive\":true}", "{\"inUse\":[]}"];

const isQuestion = ({ address }) => address.endsWith("/?");

/** @returns everything from the list that has changed something at the console */
async function start(t, { password = true } = {})
{
	const desk = await startDesk(t, { stereo: "3" });
	[1, 2, 3, 4].forEach((channel) => desk.command(`set ${onAddress(channel, 3)} 0`));
	const mixer = await startMixer(t, desk, { env: password ? { ADMIN_PASSWORD: "test-only" } : {}, state: STATE, mixes: { mixes: MIXES } });

	//makes all values known, otherwise they would be refused only because they are unknown
	const admin = await connect(t, mixer, { admin: true });
	for(let aux = 1; aux <= 3; aux++)
	{
		admin.openMix(aux);
		for(let channel = 1; channel <= 4; channel++)
		{
			await admin.load(levelAddress(channel, aux));
			aux === 3 && await admin.load(panAddress(channel, aux));
		}
	}
	await waitFor(() => [1, 2, 3].every((channel) => desk.received.some(({ address }) => address === onAddress(channel, 3) + "/?")), "the questions for the states");
	await new Promise((resolve) => setTimeout(resolve, 100)); //for the answers

	/** Everything is sent. The question at the end is answered when the server has read all of it */
	const send = async (client, messages) =>
	{
		messages.forEach((message) => client.sendRaw(typeof message === "string" ? message : JSON.stringify({ address: message[0], args: message[1], touch: message[2] ?? 1 })));
		await new Promise((resolve) => setTimeout(resolve, 400));
	};
	return { desk, mixer, send, join: (who) => connect(t, mixer, who) };
}

/** everything that is forbidden for everybody, plus what is only forbidden for this one */
const forbidden = (channel, aux, more = []) => [
	...NEVER, ...OTHER,
	...INVALID.map((args) => [levelAddress(channel, aux), args]), ...INVALID_PANS.map((args) => [panAddress(channel, aux), args]), ...more
];
const changeAll = (aux) => [1, 2, 3, 4].flatMap((channel) => [[levelAddress(channel, aux), [-20 - channel]], [panAddress(channel, aux), [0.25]]]);

describe("everything a browser can send", { concurrency: 3 }, () =>
{
	test("a musician: only level and pan of the open mix, and the server turns the send on", async (t) =>
	{
		const { desk, mixer, send, join } = await start(t);
		const client = await join({ mix: 3 });
		await send(client, forbidden(1, 3, [...changeAll(1), ...changeAll(2), [levelAddress(4, 3), [-20]], [panAddress(4, 3), [0.25]]]));
		assert.deepEqual(desk.changes, []);
		assert.equal(client.closed, false, "the connection still works, so everything has been read");

		//one of the messages above has closed the mix
		client.openMix(3);
		await send(client, [[levelAddress(1, 3), [5]], [panAddress(1, 3), [0.25]]]);
		assert.deepEqual(desk.changes, [
			{ address: levelAddress(1, 3), args: [-6] }, { address: onAddress(1, 3), args: [1] }, { address: panAddress(1, 3), args: [0.25] }
		], "up to the limit, first the level");
		assert.match(mixer.output, /Refused message from browser/);
	});

	test("a musician without a mix, or in a mix that is mono or locked", async (t) =>
	{
		const { desk, send, join } = await start(t);
		for(const mix of [undefined, null, 2])
		{
			await send(await join({ mix }), [...changeAll(1), ...changeAll(2), ...changeAll(3), ...NEVER]);
		}
		await send(await join({ mix: 1 }), [[panAddress(1, 1), [0.25]], ...changeAll(2), ...changeAll(3), ...NEVER]);
		assert.deepEqual(desk.changes, []);
	});

	test("the admin without an open mix changes nothing", async (t) =>
	{
		const { desk, send, join } = await start(t);
		await send(await join({ admin: true }), forbidden(1, 3, [...changeAll(1), ...changeAll(2), ...changeAll(3)]));
		assert.deepEqual(desk.changes, []);
	});

	test("the admin on the page with all mixes: level and pan of the open mix, also where musicians may not", async (t) =>
	{
		const { desk, send, join } = await start(t);
		const client = await join({ admin: true, mix: 3 });
		await send(client, forbidden(1, 3, [...changeAll(1), ...changeAll(2)]));
		assert.deepEqual(desk.changes, []);
		client.openMix(3);
		await client.waitForMessage(onAddress(4, 3), [0]); //only asked now, because no musician sees this channel
		await send(client, [[levelAddress(4, 3), [5]], [panAddress(4, 3), [0.25]]]);
		client.openMix(2);
		await send(client, [[levelAddress(4, 2), [-20]], [panAddress(4, 2), [0.25]]]);
		const expected = [{ address: levelAddress(4, 3), args: [5] }, { address: onAddress(4, 3), args: [1] }, { address: panAddress(4, 3), args: [0.25] }, { address: levelAddress(4, 2), args: [-20] }];
		assert.deepEqual(desk.changes, expected, "hidden channel, above the limit, locked mix. No pan in mono");
	});

	test("without a password nobody changes anything from the admin area, not even on this computer", async (t) =>
	{
		const { desk, send, join } = await start(t, { password: false });
		const client = await join({ admin: true, mix: 3 });
		await send(client, [...changeAll(3), ...forbidden(1, 3)]);
		assert.deepEqual(desk.changes, []);
		client.openMix(3);
		await send(client, [...changeAll(3)]);
		assert.deepEqual(desk.changes, []);
	});

	test("questions that go to the console are only those for values the browser may read", async (t) =>
	{
		const { desk, send, join } = await start(t);
		const client = await join({ mix: 3 });
		const before = desk.received.length;
		const questions = [...NEVER.map(([address]) => `${address}/?`), "/?", "/Console/Channels/?", "/Input_Channels/?", levelAddress(1, 2) + "/?", levelAddress(4, 3) + "/?"];
		await send(client, questions.map((address) => [address, []]));
		const asked = desk.received.slice(before).filter(isQuestion).map(({ address }) => address).filter((address) => !/^\/Input_Channels\/\d+\/(Aux_Send\/\d+\/send_(level|pan|on)|Channel_Input\/stereo_mode)\/\?$/.test(address));
		assert.deepEqual(asked, []);
		assert.ok(!client.messages.some(({ address }) => address === levelAddress(1, 2) || address === levelAddress(4, 3)));
	});
});
