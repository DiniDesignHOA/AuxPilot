"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { isStereoChannel } = require("../lib/channelStereo.js");
const { waitFor, startDesk, startMixer, connect } = require("./helpers/harness.js");

const NAMES = Object.fromEntries([1, 2, 3, 4].map((channel) => [channel, { name: "x" }]));
const stereoOf = ({ config }) => config.channels.filter(({ stereo }) => stereo).map(({ channel }) => channel);
const look = async (mixer) => (await (await fetch(mixer.url + "/admin/overview")).json()).channels;
const set = (mixer, channels, value, before) => fetch(mixer.url + "/admin/channels", {
	method: "POST", headers: { "Content-Type": "application/json", Origin: mixer.url },
	body: JSON.stringify({ action: "set", channels, field: "stereo", value, before: Object.fromEntries(channels.map((channel) => [channel, before])) })
});

describe("stereo inputs", { concurrency: true }, () =>
{
	test("the choice of the admin counts, then the desk, then the name", () =>
	{
		assert.equal(isStereoChannel({ choice: false, desk: 2, name: "Playback LR" }), false);
		assert.equal(isStereoChannel({ choice: true, desk: 1, name: "Kick" }), true);
		assert.equal(isStereoChannel({ desk: 1, name: "Playback LR" }), false);
		assert.equal(isStereoChannel({ desk: 2, name: "Kick" }), true);
		for(const [name, expected] of [["Playback LR", true], ["OH L/R", true], ["Keys Stereo", true], ["LR ", true], ["Keys L", false], ["Keys R", false], ["Kellr", false], ["Kick", false], ["", false]])
		{
			assert.equal(isStereoChannel({ name }), expected, name);
		}
	});

	test("AuxPilot asks the desk, after another session it is told, and a change arrives without loading again", async (t) =>
	{
		const desk = await startDesk(t, { args: ["--stereo-inputs", "2,4"] });
		const mixer = await startMixer(t, desk);
		const musician = await connect(t, mixer, { mix: 1 });
		await waitFor(() => String(stereoOf(musician)) === "2,4", "the inputs");
		assert.deepEqual((await look(mixer)).map(({ stereo, deskStereo, stereoChoice }) => [stereo, deskStereo, stereoChoice]), [[false, false, null], [true, true, null], [false, false, null], [true, true, null]]);

		desk.command("inputs 1");
		await waitFor(() => String(stereoOf(musician)) === "1", "the change");
		assert.equal(musician.closed, false);

		desk.command("inputs 3");
		desk.command("session");
		await mixer.ready(2);
		const again = await connect(t, mixer);
		await waitFor(() => String(stereoOf(again)) === "3", "the other session");
		assert.deepEqual(desk.changes, []);
	});

	test("the admin can choose something else and go back to the desk", async (t) =>
	{
		const desk = await startDesk(t, { args: ["--stereo-inputs", "2"] });
		//chosen before the desk told anything
		const mixer = await startMixer(t, desk, { mixes: { mixes: {}, channels: { 3: { ...NAMES[3], stereo: true } } } });
		const musician = await connect(t, mixer);
		await waitFor(() => String(stereoOf(musician)) === "2,3", "the inputs");
		assert.equal((await set(mixer, [2], false, null)).status, 200);
		await waitFor(() => String(stereoOf(musician)) === "3", "the choice");
		assert.equal(mixer.readConfig("mixes.json").channels[2].stereo, false);
		const [, second] = await look(mixer);
		assert.deepEqual([second.stereo, second.deskStereo, second.stereoChoice], [false, true, false]);
		assert.equal((await set(mixer, [2, 3], null, null)).status, 409, "somebody has chosen since");
		assert.equal((await set(mixer, [2], null, false)).status, 200);
		assert.equal((await set(mixer, [3], null, true)).status, 200);
		await waitFor(() => String(stereoOf(musician)) === "2", "the desk again");
		assert.equal(mixer.readConfig("mixes.json").channels[2].stereo, undefined);
		assert.deepEqual(desk.changes, []);
	});

	test("a desk that doesn't know it: asked three times at most, then the name counts", async (t) =>
	{
		const desk = await startDesk(t, { args: ["--modes", "none"] });
		const mixer = await startMixer(t, desk);
		const count = () => desk.received.filter(({ address }) => address.includes("stereo_mode")).length;
		await waitFor(() => count() === 12, "the questions");
		await new Promise((resolve) => setTimeout(resolve, 1500));
		assert.equal(count(), 12);
		desk.command("set /Input_Channels/2/Channel_Input/name Playback LR");
		await waitFor(async () => (await look(mixer))[1].stereo, "the name");
		assert.equal((await look(mixer))[1].deskStereo, null);
	});
});
