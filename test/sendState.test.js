"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { FakeNode } = require("./helpers/fakeNode.js");
const { waitFor, startDesk, startMixer, connect, levelAddress } = require("./helpers/harness.js");
const { loadPage } = require("./helpers/texts.js");

const load = loadPage;
const onAddress = (channel, aux) => `/Input_Channels/${channel}/Aux_Send/${aux}/send_on`;
const statesOf = ({ messages }) => messages.filter(({ address }) => address?.endsWith("/send_on")).map(({ address, args }) => [address, args[0]]);
const offOf = (client) => Object.entries(Object.fromEntries(statesOf(client))).filter(([, value]) => value === 0).map(([address]) => address);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** two released mixes and a locked one, channel 4 is hidden in the first */
const STATE = { uuid: "", name: "", sessionName: "", channels: [], auxes: [true, true, false].map((enabled) => ({ enabled, colour: "#993333", icon: "" })) };
const MIXES = { mixes: { 1: { channels: [1, 2, 3] } } };

describe("a send that is off on the desk", { concurrency: true }, () =>
{
	test("musicians hear about it in their mix only, and never about hidden channels", async (t) =>
	{
		const desk = await startDesk(t);
		for(const [channel, aux] of [[1, 1], [4, 1], [2, 2], [3, 3]])
		{
			desk.command(`set ${onAddress(channel, aux)} 0`);
		}
		const mixer = await startMixer(t, desk, { state: STATE, mixes: MIXES });
		const [one, two] = [await connect(t, mixer, { mix: 1 }), await connect(t, mixer, { mix: 2 })];
		await waitFor(() => offOf(one).length === 1 && offOf(two).length === 1, "both");
		desk.command(`set ${onAddress(4, 1)} 0`);
		desk.command(`set ${onAddress(2, 1)} 0`);
		desk.command(`set ${onAddress(1, 1)} 1`);
		await waitFor(() => String(offOf(one)) === onAddress(2, 1), "the changes");
		assert.deepEqual(offOf(two), [onAddress(2, 2)]);
		assert.ok(statesOf(one).every(([address]) => /^\/Input_Channels\/[123]\/Aux_Send\/1\//.test(address)), JSON.stringify(statesOf(one)));

		//known already: whoever comes later gets it at once
		const later = await connect(t, mixer, { mix: 1 });
		await waitFor(() => String(offOf(later)) === onAddress(2, 1), "the same");
		const { mixes } = await (await fetch(mixer.url + "/admin/overview")).json();
		assert.deepEqual(mixes.map(({ offChannels }) => offChannels), [[2, 4], [2], []], "the admin also hears about hidden channels");

		//still usable
		const from = desk.changes.length;
		await one.load(levelAddress(2, 1));
		one.send(levelAddress(2, 1), [-20]);
		await waitFor(() => desk.changes.length > from, "the level");
		assert.deepEqual(desk.changes.map(({ address }) => address), [levelAddress(2, 1)]);
	});

	test("nobody can turn it on or off, or ask for it", async (t) =>
	{
		const desk = await startDesk(t);
		desk.command(`set ${onAddress(1, 1)} 0`);
		const mixer = await startMixer(t, desk, { state: STATE });
		const [musician, admin] = [await connect(t, mixer, { mix: 1 }), await connect(t, mixer, { admin: true, mix: 1 })];
		await waitFor(() => offOf(musician).length === 1, "the state");
		const asked = () => desk.received.filter(({ address }) => address === onAddress(1, 1) + "/?").length;
		const before = asked();
		for(const client of [musician, admin])
		{
			for(const address of [onAddress(1, 1), onAddress(1, 1) + "/?", onAddress(1, 1) + "/", onAddress(2, 1), "/Input_Channels/01/Aux_Send/1/send_on"])
			{
				for(const args of [[1], [0], [1.0, 1], ["1"], [true], []])
				{
					client.send(address, args);
				}
				client.sendRaw(JSON.stringify({ address }));
			}
		}
		await sleep(500);
		assert.deepEqual(desk.changes, []);
		assert.equal(asked(), before);
		assert.deepEqual(offOf(musician), [onAddress(1, 1)]);
	});

	test("after another snapshot it is read again, after another session it starts from scratch", async (t) =>
	{
		const desk = await startDesk(t);
		const mixer = await startMixer(t, desk, { state: STATE });
		const musician = await connect(t, mixer, { mix: 1 });
		await waitFor(() => statesOf(musician).length === 4, "all channels");
		desk.command(`change ${onAddress(3, 1)} 0`);
		desk.command("snapshot 2");
		await waitFor(() => String(offOf(musician)) === onAddress(3, 1), "the snapshot");
		desk.command("session");
		await mixer.ready(2);
		const again = await connect(t, mixer, { mix: 1 });
		await waitFor(() => statesOf(again).length === 4, "all channels again");
		assert.deepEqual(offOf(again), []);
		assert.deepEqual(desk.changes, []);
	});

	test("never more than 40 questions per second, a desk that doesn't know it is asked three times", async (t) =>
	{
		const desk = await startDesk(t, { channels: 48, auxes: 12, args: ["--modes", "none"] });
		const auxes = Array.from({ length: 12 }, () => STATE.auxes[0]);
		const mixer = await startMixer(t, desk, { state: { ...STATE, auxes } });
		await connect(t, mixer, { mix: 5 });
		const before = desk.received.length;
		const start = desk.received.length;
		await sleep(5000);
		const count = desk.received.length - start;
		assert.ok(count > 100 && count <= 5 * 40 + 10, `${count} questions in 5 s`);
		const states = desk.received.map(({ address }) => address).filter((address) => address.endsWith("/send_on/?"));
		assert.equal(new Set(desk.received.slice(before).map(({ address }) => address).filter((address) => address.endsWith("/send_on/?")).slice(0, 50 + 10)
			.filter((address) => address.includes("/Aux_Send/5/"))).size >= 45, true, "the open mix comes first");
		const each = new Map();
		states.forEach((address) => each.set(address, (each.get(address) ?? 0) + 1));
		assert.ok(Math.max(...each.values()) <= 3);
	});

	test("the faders and the stage show it, unknown shows nothing, and the fader still moves", async () =>
	{
		globalThis.document = { createElement: () => new FakeNode(), createRange: () => ({ selectNodeContents() {}, getClientRects: () => [] }) };
		globalThis.ResizeObserver = class { observe() {} disconnect() {} };
		const [{ createModel }, { createFaders }, { createStage }] = [await load("model"), await load("faders"), await load("stage")];
		const model = createModel({ send() {}, onChange: (channel) => { faders.update(channel); stage.update(new Set([channel])); } });
		const shared = { model, isLocked: () => false, isPanFixed: () => false, onSelect() {} };
		const [fadersNode, stageNode] = [new FakeNode(), new FakeNode()];
		const faders = createFaders(fadersNode, { ...shared, isVertical: () => true });
		const stage = createStage(stageNode, shared);
		model.open({ channel: 1, stereo: false, maxLevel: 10 }, [1, 2]);
		[1, 2].forEach((channel) => model.receive(levelAddress(channel, 1), [-10]));
		const channels = [1, 2].map((channel) => ({ channel, label: "Vox", colour: "#fff" }));
		faders.show(channels);
		stage.show(channels);
		const shown = () => [fadersNode.children, stageNode.parts[".tiles"].children].map((nodes) => nodes.map(({ classes }) => classes.has("off")));
		assert.deepEqual(shown(), [[false, false], [false, false]]);
		model.receive(onAddress(1, 1), [0]);
		model.receive(onAddress(2, 5), [0]); //another mix
		assert.deepEqual(shown(), [[true, false], [true, false]]);
		assert.match(fadersNode.children[0].all("knob")[0].attributes["aria-valuetext"], /Am Pult aus/);
		assert.match(stageNode.parts[".tiles"].children[0].attributes["aria-label"], /Am Pult aus/);
		assert.ok(model.hold(1));
		model.receive(onAddress(1, 1), [1]);
		assert.deepEqual(shown(), [[false, false], [false, false]], "also while it is being held");
		model.release(1);
		model.receive(onAddress(2, 1), [0]);
		model.close();
		assert.equal(model.isSendOff(2), false);
	});
});
