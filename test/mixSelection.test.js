"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { waitFor, startDesk, startMixer, connect, levelAddress } = require("./helpers/harness.js");
const { loadPage } = require("./helpers/texts.js");

/** import a module of the browser */
const load = loadPage;

const inUse = (client, expected) => waitFor(() => JSON.stringify(client.inUse) === JSON.stringify(expected), `${JSON.stringify(expected)} in use, not ${JSON.stringify(client.inUse)}`);

describe("mix selection", { concurrency: true }, () =>
{
	test("every device learns which mixes are open on other devices", async (t) =>
	{
		const mixer = await startMixer(t, await startDesk(t));
		const [one, two] = [await connect(t, mixer), await connect(t, mixer)];
		await inUse(one, []);

		one.openMix(3);
		await inUse(two, [3]);
		two.openMix(1);
		await inUse(one, [1]);
		assert.deepEqual(two.inUse, [3], "the own mix is not listed");

		//a third device opens the same mix, a late one gets the current state
		const three = await connect(t, mixer, { mix: 3 });
		await inUse(one, [1, 3]);
		await inUse(await connect(t, mixer), [1, 3]);

		one.openMix(null);
		three.disconnect();
		await inUse(two, []);
		assert.doesNotMatch(mixer.output, /Refused/);
	});

	test("after leaving a mix its values are out of reach", async (t) =>
	{
		const desk = await startDesk(t);
		const mixer = await startMixer(t, desk);
		const [leaver, other] = [await connect(t, mixer, { mix: 1 }), await connect(t, mixer, { mix: 1 })];
		await leaver.load(levelAddress(1, 1));
		await other.load(levelAddress(1, 1));
		await inUse(other, [1]);
		leaver.openMix(null);
		await inUse(other, []); //the server has noticed, the order between two connections is not fixed
		leaver.messages.length = 0;
		leaver.send(levelAddress(1, 1), [0]);
		other.send(levelAddress(1, 1), [-9]);
		await waitFor(() => desk.changes.length, "the allowed change");
		assert.deepEqual(desk.changes, [{ address: levelAddress(1, 1), args: [-9] }]);
		await other.disconnect();
		await inUse(leaver, []); //everything sent before has arrived by now
		assert.deepEqual(leaver.messages.filter((msg) => msg.address !== "/SnapshotName"), []);
	});

	test("a device that vanished without a goodbye frees its mix", async (t) =>
	{
		const mixer = await startMixer(t, await startDesk(t));
		const [gone, watcher] = [await connect(t, mixer, { mix: 2 }), await connect(t, mixer)];
		await inUse(watcher, [2]);
		gone.pause(); //no answer to a ping any more
		await waitFor(() => JSON.stringify(watcher.inUse) === "[]", "the mix to become free");
		assert.equal(watcher.closed, false);
	});

	test("the kind of a mix comes from mixes.json, stereo from the desk", async (t) =>
	{
		const desk = await startDesk(t, { auxes: 3, stereo: "1" });
		const mixer = await startMixer(t, desk, { mixes: { mixes: { 3: { type: "wedge" } } } });
		const { config } = await connect(t, mixer);
		assert.deepEqual(config.aux.map((aux) => [aux.type, aux.stereo]), [["in-ear", true], ["in-ear", false], ["wedge", false]]);
		assert.deepEqual(desk.changes, []);
	});

	test("the page connects again by itself after a session change", async (t) =>
	{
		const desk = await startDesk(t);
		const mixer = await startMixer(t, desk);
		const page = await load("connection");
		const configs = [];
		let lost = 0;
		const connection = page.connect(`ws://127.0.0.1:${mixer.httpPort}/`, {
			onMessage: (msg) => msg.config && configs.push(msg.config),
			onLost: () => { lost++; }
		});
		t.after(() => connection.close());
		await waitFor(() => configs.length === 1, "the first configuration");
		desk.command("session");
		await waitFor(() => configs.length === 2, "the new configuration");
		assert.ok(lost >= 1);
		assert.equal(configs[1].aux[0].label, "Drums IEM S2");
	});

	test("the page notices a server that went silent", async (t) =>
	{
		const page = await load("connection");
		const { WebSocketServer } = require("ws");
		const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
		t.after(() => { server.clients.forEach((client) => client.terminate()); server.close(); });
		let connections = 0, lost = 0;
		server.on("connection", (socket) => { connections++; socket.send('{"config":{}}'); });
		await waitFor(() => server.address(), "the server");
		const connection = page.connect(`ws://127.0.0.1:${server.address().port}/`, { onMessage() {}, onLost: () => { lost++; } });
		t.after(() => connection.close());
		await waitFor(() => connections === 1, "the connection");
		await waitFor(() => lost === 1, "the silence to be noticed");
		await waitFor(() => connections === 2, "a new connection");
	});
});

test("a device remembers its mix only as long as number and name match", async () =>
{
	const stored = {};
	globalThis.localStorage = { getItem: (key) => stored[key] ?? null, setItem: (key, value) => { stored[key] = value; } };
	const memory = await load("memory");
	const mix = (channel, deskName) => ({ channel, deskName, label: "Shown" });

	assert.equal(memory.recallMix([mix(3, "Gitarre")]), null);
	memory.rememberMix(mix(3, "Gitarre"));
	assert.equal(memory.recallMix([mix(1, "Bass"), mix(3, "Gitarre")]).channel, 3);
	assert.equal(memory.recallMix([mix(3, "Bass"), mix(4, "Gitarre")]), null, "another session");
	assert.equal(memory.recallMix([]), null, "no longer released");
	memory.rememberMix(null);
	assert.equal(memory.recallMix([mix(3, "Gitarre")]), null);

	assert.equal(memory.isScreenHintSeen(), false);
	memory.setScreenHintSeen();
	assert.equal(memory.isScreenHintSeen(), true);

	globalThis.localStorage = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
	memory.rememberMix(mix(3, "Gitarre"));
	assert.equal(memory.recallMix([mix(3, "Gitarre")]), null);
});

test("every mix colour is readable with dark text", async () =>
{
	const { tileColour } = await load("colour");
	assert.equal(tileColour("#993333"), "hsl(0, 70%, 70%)");
	assert.equal(tileColour("#336699"), "hsl(210, 70%, 70%)");
	for(const grey of ["#808080", "#000000", "#FFFFFF", "", undefined, "red;"])
	{
		assert.equal(tileColour(grey), "#C5CCD2");
	}
	//contrast of hsl(hue, 70%, 70%) to #121417 as defined by WCAG
	const linear = (c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	const luminance = (rgb) => rgb.map(linear).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
	const dark = luminance([0x12, 0x14, 0x17].map((c) => c / 255));
	for(let hue = 0; hue < 360; hue++)
	{
		const channel = (n) => { const k = (n + hue / 30) % 12; return 0.7 - 0.21 * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
		assert.ok((luminance([channel(0), channel(8), channel(4)]) + 0.05) / (dark + 0.05) >= 4.5, `hue ${hue}`);
	}
});
