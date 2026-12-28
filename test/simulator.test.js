"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { waitFor, startDesk, startMixer, startExternalDevice, connect, levelAddress } = require("./helpers/harness.js");
const { METERS, parseMeters } = require("../lib/simulator.js");

const PLUGIN = `module.exports = class {
	handleOSC(message, { send, broadcast })
	{
		if(message.address.endsWith("send_level"))
		{
			send("desk", { address: "/Simulator/meters", args: [1, 2] });
			broadcast({ address: "/Simulator/meters", args: [1, 2] });
		}
		return message;
	}
};`;

/** wait until the server has handled everything that was sent to it before */
async function settle(desk, client)
{
	desk.command(`set ${levelAddress(2, 1)} -33.5`);
	await client.waitForMessage(levelAddress(2, 1), [-33.5]);
}

describe("example levels", () =>
{
	test("arrive in simulator mode, only for visible channels and an open mix", async (t) =>
	{
		const desk = await startDesk(t, { args: ["--meters"] });
		const channel = (enabled, displayOrder) => ({ enabled, displayOrder, title: "", icon: "" });
		const mixer = await startMixer(t, desk, {
			args: ["--simulator"],
			state: { auxes: [{ enabled: true, colour: "#993333", icon: "" }], channels: [channel(true, 0), channel(false, 1), channel(true, 2)] }
		});
		const [musician, choosing] = [await connect(t, mixer, { mix: 1 }), await connect(t, mixer)];
		await waitFor(() => musician.exampleMeters, "example levels");
		assert.deepEqual(Object.keys(musician.exampleMeters), ["1", "3", "4"]);
		assert.ok(Object.values(musician.exampleMeters).flat().every(Number.isFinite));
		assert.equal(choosing.exampleMeters, undefined);
		assert.match(mixer.output, /Simulator mode/);
	});

	test("are ignored in normal operation, wherever they come from", async (t) =>
	{
		const device = await startExternalDevice(t);
		const desk = await startDesk(t, { args: ["--meters"] });
		const mixer = await startMixer(t, desk, {
			config: device ? { externalDevices: [{ name: "Pad", ip: device.ip, port: device.port, broadcast: true, loopback: true }] } : {}
		});
		const client = await connect(t, mixer, { mix: 1 });
		device?.send(mixer, METERS, [-10, -10]);
		client.send(METERS, [-10, -10]);
		await new Promise((resolve) => setTimeout(resolve, 400)); //the desk sends every 100 ms
		await settle(desk, client);
		assert.equal(client.exampleMeters, undefined);
		assert.ok(!client.messages.some(({ address }) => address.startsWith("/Simulator/")));
		assert.ok(!desk.received.some(({ address }) => address.startsWith("/Simulator/")));
		assert.ok(!device?.received.some(({ address }) => address.startsWith("/Simulator/")));
	});

	test("in simulator mode they are only accepted from the desk", async (t) =>
	{
		const device = await startExternalDevice(t);
		if(!device)
		{
			return t.skip("needs a second loopback address");
		}
		const desk = await startDesk(t);
		const mixer = await startMixer(t, desk, {
			args: ["--simulator"],
			config: { externalDevices: [{ name: "Pad", ip: device.ip, port: device.port, broadcast: true, loopback: false }] }
		});
		const client = await connect(t, mixer, { mix: 1 });
		device.send(mixer, METERS, [-10, -10]);
		device.send(mixer, levelAddress(1, 1), [-7]);
		await client.waitForMessage(levelAddress(1, 1), [-7]);
		assert.equal(client.exampleMeters, undefined);
		assert.ok(!desk.received.some(({ address }) => address.startsWith("/Simulator/")));
	});

	test("webmixer never sends to the address, not even when a plugin tries", async (t) =>
	{
		const desk = await startDesk(t);
		const mixer = await startMixer(t, desk, { args: ["--simulator"], plugins: { "simulator.js": PLUGIN } });
		const client = await connect(t, mixer, { mix: 1 });
		await client.load(levelAddress(1, 1));
		client.send(levelAddress(1, 1), [-5]);
		await waitFor(() => desk.changes.some(({ args }) => args[0] === -5), "the change on the desk");
		await settle(desk, client);
		assert.ok(!desk.received.some(({ address }) => address.startsWith("/Simulator/")));
	});

	test("broken messages are refused", () =>
	{
		assert.deepEqual(parseMeters({ address: METERS, args: [-10, -12, -150, -150] }), [[-10, -12], [-150, -150]]);
		for(const args of [undefined, [-10], [-10, "loud"], [NaN, 0]])
		{
			assert.equal(parseMeters({ address: METERS, args }), null);
		}
		assert.equal(parseMeters({ address: "/Simulator/other", args: [] }), null);
	});
});

test("the simulated band has 37 channels", async (t) =>
{
	const desk = await startDesk(t, { channels: 37, args: ["--band"] });
	const mixer = await startMixer(t, desk, { mixes: require("../tools/example-mixes.json") });
	const { config } = await connect(t, mixer);
	assert.equal(config.channels.length, 37);
	assert.deepEqual(config.channels.filter(({ stereo }) => stereo).map(({ label }) => label), ["Overhead", "Synth", "Backing"]);
	for(const [number, { name }] of Object.entries(require("../tools/example-mixes.json").channels))
	{
		assert.equal(config.channels[number - 1].label, name);
	}
});
