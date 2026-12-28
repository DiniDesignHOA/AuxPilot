"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const dgram = require("node:dgram");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { waitFor, startDesk, startMixer, connect, startExternalDevice, freeTcpPort, freeUdpPort, levelAddress, channelNameAddress, ALL_RELEASED } = require("./helpers/harness.js");
const { readSettings } = require("../lib/settings.js");
const { text } = require("../lib/texts.js");

const FILES = ["global.json", "state.json", "mixes.json"];
const VALID = { deskAddress: "10.0.0.2", deskPort: "9000", webPort: "80", oscPort: "8000", debug: false, snapshotReadsPerSecond: "40", switchOnSends: true, devices: [] };
const DEVICE = { name: "Tablet", address: "10.0.0.5", port: "9000", receives: true, receivesOwn: false };

function createAdmin(url)
{
	const admin = {
		url,
		async post(request)
		{
			const response = await fetch(admin.url + "/admin/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request) });
			return { status: response.status, ...await response.json() };
		},
		read: async () => (await fetch(admin.url + "/admin/settings")).json(),
		look: async () => (await fetch(admin.url + "/admin/overview")).json(),
		/** change some settings like the page does */
		async save(change, more = {})
		{
			const seen = (await admin.read()).settings;
			const request = { settings: { ...seen, ...change }, seen, ...more };
			const check = await admin.post({ ...request, action: "check" });
			return check.status === 200 ? admin.post({ devices: check.devices, ...request, action: "save" }) : check;
		},
		async until(state)
		{
			while((await admin.look()).desk !== state)
			{
				await new Promise((resolve) => setTimeout(resolve, 50));
			}
		}
	};
	return admin;
}

const readFiles = (mixer) => FILES.map((file) => { try { return mixer.readConfig(file); } catch(err) { return null; } });

const ALL = { musicians: "", console: "" };

test("only addresses and ports that can work are accepted", () =>
{
	const check = (change) => readSettings({ ...VALID, ...change }, ["10.0.0.9"], ALL).errors;
	assert.deepEqual(readSettings(VALID, [], ALL), { errors: {}, settings: { ...VALID, musiciansNetwork: "", consoleNetwork: "", deskPort: 9000, webPort: 80, oscPort: 8000, snapshotReadsPerSecond: 40 } });
	for(const deskAddress of ["10.0.0.2", " 10.0.0.2 ", "desk", "desk-1.local", "localhost"])
	{
		assert.deepEqual(check({ deskAddress }), {}, deskAddress);
	}
	for(const deskAddress of ["", " ", "10.0.0", "10.0.0.256", "10.0.0.2.3", "10,0,0,2", "http://10.0.0.2", "10.0.0.2:9000", "::1", "a b", "-a", "0.0.0.0", "255.255.255.255", "10.0.0.255", "224.0.0.1", 5, null, undefined, ["10.0.0.2"], {}])
	{
		assert.deepEqual(Object.keys(check({ deskAddress })), ["deskAddress"], JSON.stringify(deskAddress));
	}
	for(const port of ["", "0", "65536", "-1", "80.5", "1e3", "0x50", "abc", 0, 65536, 1.5, null, undefined, true, {}])
	{
		assert.deepEqual(Object.keys(check({ deskPort: port, webPort: port, oscPort: port })).sort(), ["deskPort", "oscPort", "webPort"], JSON.stringify(port));
	}
	assert.deepEqual(check({ webPort: "6000" }), { webPort: text("settings.errors.blockedPort") });
	for(const snapshotReadsPerSecond of ["", "-1", "41", "2.5", null])
	{
		assert.deepEqual(Object.keys(check({ snapshotReadsPerSecond })), ["snapshotReadsPerSecond"]);
	}
	//webmixer itself, it would talk to itself without end
	for(const deskAddress of ["127.0.0.1", "localhost", "10.0.0.9"])
	{
		assert.deepEqual(check({ deskAddress, deskPort: "8000" }), { deskPort: text("settings.errors.self") });
	}
	assert.deepEqual(check({ devices: [DEVICE] }), {});
	assert.deepEqual(Object.keys(check({ devices: [DEVICE, { ...DEVICE, name: "" }, { ...DEVICE, address: "x y", port: "0" }, { ...DEVICE, address: "10.0.0.2" }, null] })),
		["devices.1.name", "devices.1.address", "devices.2.address", "devices.2.port", "devices.3.address", "devices.4.name", "devices.4.address", "devices.4.port"]);
	assert.deepEqual(Object.keys(check({ devices: Array.from({ length: 33 }, (_, i) => ({ ...DEVICE, port: 1000 + i })) })), ["devices"]);
	assert.ok(Object.keys(readSettings(null, [], ALL).errors).length >= 5);
});

describe("changing the connection", { concurrency: 3 }, () =>
{
	test("another desk: moving faders end, nothing is sent to it, and it stays after a restart", async (t) =>
	{
		//both have the same address, so a late report of the first one would look like one of the second
		const [first, second] = [await startDesk(t, { args: ["--echo", "none"] }), await startDesk(t, { channels: 6 })];
		const mixer = await startMixer(t, first);
		const admin = createAdmin(mixer.url);
		const musicians = [await connect(t, mixer, { mix: 1 }), await connect(t, mixer, { mix: 2 })];
		await musicians[0].load(levelAddress(1, 1));
		await musicians[1].load(levelAddress(1, 2));
		let isMoving = true;
		t.after(() => { isMoving = false; }); //else a failure never ends
		const moving = (async () =>
		{
			for(let i = 0; isMoving; i++)
			{
				musicians.forEach((musician, m) => musician.send(levelAddress(1, m + 1), [-60 + i % 50]));
				await new Promise((resolve) => setTimeout(resolve, 5));
			}
		})();
		await waitFor(() => first.changes.length > 20, "the movement");
		assert.equal((await admin.save({ deskPort: second.port })).status, 200);
		await waitFor(() => musicians.every(({ closed }) => closed), "the end of the old connections");
		await admin.until("ready");
		const mix = await connect(t, mixer, { mix: 1 });
		assert.equal(mix.config.channels.length, 6);
		assert.equal(await mix.load(levelAddress(1, 1)), -12, "the value of the new desk");
		await new Promise((resolve) => setTimeout(resolve, 500));
		isMoving = false;
		await moving;
		assert.deepEqual(second.changes, []);
		assert.equal((await admin.read()).previous, null, "the new desk has answered");

		await mixer.stop();
		const again = await startMixer(t, second, { config: mixer.readConfig("global.json"), mixes: mixer.readConfig("mixes.json") });
		assert.equal((await connect(t, again)).config.channels.length, 6);
		assert.deepEqual(second.changes, []);
	});

	test("no desk at the new address: it says so after 10 seconds and offers the way back, also after a restart", async (t) =>
	{
		const desk = await startDesk(t);
		const mixer = await startMixer(t, desk);
		const admin = createAdmin(mixer.url);
		const before = (await admin.read()).settings;
		const [wrong, worse] = [await freeUdpPort(), await freeUdpPort()];
		const startedAt = Date.now();
		assert.equal((await admin.save({ deskPort: wrong, snapshotReadsPerSecond: 10 })).overview.desk, "searching");
		await admin.until("missing");
		assert.ok(Date.now() - startedAt > 9000);
		assert.deepEqual((await admin.read()).previous, before);
		assert.equal((await admin.read()).settings.deskPort, wrong, "nothing goes back by itself");
		//a second wrong try still leads back to what worked
		assert.equal((await admin.save({ deskPort: worse })).status, 200);
		assert.deepEqual((await admin.read()).previous, before);

		await mixer.stop();
		const again = await startMixer(t, desk, { config: mixer.readConfig("global.json"), mixes: mixer.readConfig("mixes.json"), waitUntilReady: false });
		const there = createAdmin(again.url);
		await waitFor(() => again.output.includes("Web Server Ready"), "the web server");
		assert.equal((await there.look()).desk, "missing");
		assert.equal((await there.save({}, { restore: true })).status, 200);
		await there.until("ready");
		assert.deepEqual((await there.read()).settings, before);
		assert.equal((await there.read()).previous, null);
		assert.equal((await there.save({}, { restore: true })).status, 409, "only once");
		assert.deepEqual(desk.changes, []);
	});

	test("a port that is in use: everything goes on as before", async (t) =>
	{
		const desk = await startDesk(t);
		const mixer = await startMixer(t, desk);
		const admin = createAdmin(mixer.url);
		const musician = await connect(t, mixer, { mix: 1 });
		await musician.load(levelAddress(1, 1));
		const before = readFiles(mixer);
		const web = net.createServer().listen(0, "127.0.0.1"), udp = dgram.createSocket("udp4").bind(0, "127.0.0.1");
		await Promise.all([web, udp].map((socket) => new Promise((resolve) => socket.once("listening", resolve))));
		t.after(() => { web.close(); udp.close(); });
		const [webPort, oscPort, free] = [web.address().port, udp.address().port, await freeTcpPort()];
		for(const [change, field] of [[{ webPort }, "webPort"], [{ oscPort }, "oscPort"], [{ webPort: free, oscPort, deskPort: 9 }, "oscPort"]])
		{
			const answer = await admin.save(change);
			assert.equal(answer.status, 409);
			assert.deepEqual(Object.keys(answer.errors), [field]);
			assert.match(answer.errors[field], /belegt/);
		}
		await assert.rejects(fetch(`http://127.0.0.1:${free}/alive`), "the other new port is closed again");
		//the same in the old admin area
		const form = await fetch(mixer.url + "/classic/admin", { method: "POST", body: new URLSearchParams({ server_port: webPort, osc_port: mixer.oscPort, desk_ip: "127.0.0.1", desk_port: desk.port }) });
		assert.equal(form.status, 409);
		assert.deepEqual(readFiles(mixer), before);
		assert.equal(mixer.exited, false);
		assert.equal(musician.closed, false);
		musician.send(levelAddress(1, 1), [-20]);
		await waitFor(() => desk.changes.length === 1, "the change at the desk");
	});

	test("new ports: everything works there and nothing on the old one, also after a restart", async (t) =>
	{
		const desk = await startDesk(t);
		const mixer = await startMixer(t, desk);
		const admin = createAdmin(mixer.url);
		const musician = await connect(t, mixer, { mix: 1 });
		for(let i = 0; i < 100 && (await admin.look()).devices === 0; i++);
		const [webPort, oscPort] = [await freeTcpPort(), await freeUdpPort()];
		const seen = (await admin.read()).settings;
		const { devices, newWebPort } = await admin.post({ action: "check", seen, settings: { ...seen, webPort, oscPort } });
		assert.deepEqual([devices, newWebPort], [1, webPort]);
		assert.equal((await admin.save({ webPort, oscPort })).status, 200);
		await waitFor(() => musician.closed, "the musician to be disconnected");
		await assert.rejects(fetch(mixer.url + "/alive"));
		admin.url = `http://127.0.0.1:${webPort}`;
		await admin.until("ready");
		assert.equal((await connect(t, { ...mixer, url: admin.url, httpPort: webPort })).config.channels.length, 4);
		assert.deepEqual(desk.changes, []);
		await mixer.stop();
		const again = await startMixer(t, desk, { config: mixer.readConfig("global.json") });
		assert.equal((await createAdmin(admin.url).read()).settings.oscPort, oscPort);
		assert.ok(again);
	});

	test("two admins: nobody overwrites what he hasn't seen, and new devices are asked about", async (t) =>
	{
		const mixer = await startMixer(t, await startDesk(t));
		const admin = createAdmin(mixer.url);
		const seen = (await admin.read()).settings;
		assert.equal((await admin.save({ snapshotReadsPerSecond: 10 })).status, 200);
		await admin.until("ready");
		const before = readFiles(mixer);
		const late = await admin.post({ action: "save", seen, settings: { ...seen, debug: true }, devices: 0 });
		assert.deepEqual([late.status, late.isConflict], [409, true]);

		const now = (await admin.read()).settings;
		await connect(t, mixer, { mix: 1 });
		for(let i = 0; i < 100 && (await admin.look()).devices === 0; i++);
		const [oscPort, other] = [await freeUdpPort(), await freeUdpPort()];
		const more = await admin.post({ action: "save", seen: now, settings: { ...now, oscPort }, devices: 0 });
		assert.deepEqual([more.status, more.isOutdated], [409, true]);
		for(const request of [{}, { action: "x" }, { action: "save" }, { action: "save", seen: now, settings: null, devices: 9 }, { action: "save", seen: now, settings: { ...now, oscPort } }])
		{
			assert.ok([400, 409].includes((await admin.post(request)).status), JSON.stringify(request));
		}
		assert.deepEqual(readFiles(mixer), before);

		//both at the same moment, with a port that has to be opened first
		const answers = await Promise.all([oscPort, other].map((oscPort) => admin.post({ action: "save", seen: now, settings: { ...now, oscPort }, devices: 1 })));
		assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 409]);
	});

	test("without another address or port nobody is interrupted", async (t) =>
	{
		const desk = await startDesk(t);
		const mixer = await startMixer(t, desk);
		const admin = createAdmin(mixer.url);
		const musician = await connect(t, mixer, { mix: 1 });
		await musician.load(levelAddress(1, 1));
		assert.equal((await admin.look()).senders, 0);
		const device = { name: "Tablet", address: "127.0.0.9", port: 9000, receives: false, receivesOwn: false };
		for(const change of [{ debug: true }, { snapshotReadsPerSecond: 10 }, { devices: [device] }, { debug: false }])
		{
			const seen = (await admin.read()).settings;
			const request = { seen, settings: { ...seen, ...change } };
			assert.equal((await admin.post({ ...request, action: "check" })).reconnect, false);
			//the number of devices doesn't matter, nobody has been asked
			const answer = await admin.post({ ...request, action: "save" });
			assert.deepEqual([answer.status, answer.overview.desk], [200, "ready"]);
			assert.deepEqual((await admin.read()).settings, request.settings);
			assert.equal((await admin.read()).previous, null);
		}
		assert.equal((await admin.look()).senders, 1);
		assert.equal(musician.closed, false);
		musician.send(levelAddress(1, 1), [-20]);
		await waitFor(() => desk.changes.length === 1, "the change at the desk");
		assert.equal(desk.received.filter(({ address }) => address === "/Console/Channels/?").length, 1, "nothing is loaded again");
	});

	test("the way back to the last desk doesn't bring back a device that has been removed", async (t) =>
	{
		const desk = await startDesk(t);
		const externalDevices = [{ broadcast: false, name: "Tablet", ip: "127.0.0.9", port: 9000, loopback: false }];
		const mixer = await startMixer(t, desk, { config: { externalDevices } });
		const admin = createAdmin(mixer.url);
		assert.equal((await admin.save({ deskPort: await freeUdpPort() })).status, 200);
		assert.equal((await admin.save({ devices: [] })).status, 200);
		assert.equal((await admin.save({}, { restore: true })).status, 200);
		const { settings } = await admin.read();
		assert.deepEqual([settings.deskPort, settings.devices], [desk.port, []]);
	});

	test("when the files can't be saved, the old connection goes on", async (t) =>
	{
		const desk = await startDesk(t);
		const mixer = await startMixer(t, desk);
		const admin = createAdmin(mixer.url);
		const musician = await connect(t, mixer, { mix: 1 });
		const webPort = await freeTcpPort();
		for(const file of ["global.json", "mixes.json"])
		{
			const before = readFiles(mixer);
			const obstacle = path.join(mixer.dir, "config", file + ".tmp");
			fs.mkdirSync(obstacle);
			fs.writeFileSync(path.join(obstacle, "x"), "");
			const answer = await admin.save({ webPort, deskPort: 9 });
			fs.rmSync(obstacle, { recursive: true });
			assert.equal(answer.status, 500);
			assert.match(answer.message, /konnte nicht gespeichert werden/);
			assert.deepEqual(readFiles(mixer), before);
		}
		assert.equal(musician.closed, false);
		await assert.rejects(fetch(`http://127.0.0.1:${webPort}/alive`));
	});

	test("the password is never shown, and presets contain nothing of these settings", async (t) =>
	{
		const mixer = await startMixer(t, await startDesk(t), { env: { ADMIN_PASSWORD: "test-only" } });
		const headers = { authorization: "Basic " + Buffer.from("admin:test-only").toString("base64"), "Content-Type": "application/json" };
		const read = async (url) => (await fetch(mixer.url + url, { headers })).text();
		assert.equal((await fetch(mixer.url + "/admin/settings")).status, 401);
		const all = await read("/admin/settings") + await read("/admin/overview");
		assert.doesNotMatch(all, /test-only/);
		assert.match(all, /"passwordSet":true/);
		await fetch(mixer.url + "/admin/presets", { method: "POST", headers, body: JSON.stringify({ action: "save", name: "Show" }) });
		const [{ uuid }] = JSON.parse(await read("/admin/presets"));
		assert.doesNotMatch(await read(`/admin/presets/${uuid}/download`), new RegExp(`127\\.0\\.0\\.1|"port"|${mixer.oscPort}`));
	});

	test("what an additional device may do: far more than a musician. A musician on the same address gets nothing of that", async (t) =>
	{
		const device = await startExternalDevice(t);
		if(!device)
		{
			return t.skip("this computer has no second loopback address");
		}
		const desk = await startDesk(t);
		const state = structuredClone(ALL_RELEASED);
		state.auxes[1].enabled = false;
		const mixer = await startMixer(t, desk, { state, mixes: { mixes: { 1: { maxLevel: -10, channels: [1] } } } });
		const admin = createAdmin(mixer.url);
		device.send(mixer, levelAddress(1, 1), [-20]);
		await waitFor(() => /Ignoring OSC messages/.test(mixer.output), "the unknown device to be refused");
		assert.deepEqual(desk.changes, []);

		assert.equal((await admin.save({ devices: [{ name: "Tablet", address: device.ip, port: device.port, receives: true, receivesOwn: false }] })).status, 200);
		await admin.until("ready");
		//above the limit, a hidden channel, a locked mix, a name, and an address nobody here knows
		const messages = [[levelAddress(1, 1), [5]], [levelAddress(2, 1), [-3]], [levelAddress(1, 2), [-4]], [channelNameAddress(1), ["Tuba"]], ["/Anything/1/else", [1]]];
		for(const [address, args] of messages)
		{
			device.send(mixer, address, args);
			await waitFor(() => desk.changes.some((change) => change.address === address), address);
		}

		const musician = await connect(t, mixer, { mix: 1, localAddress: device.ip });
		await musician.load(levelAddress(1, 1));
		const count = desk.changes.length;
		musician.openMix(2);
		musician.send(levelAddress(1, 2), [-9]);
		musician.openMix(1);
		musician.send(levelAddress(2, 1), [-9]);
		musician.send(channelNameAddress(1), ["x"]);
		musician.send(levelAddress(1, 1), [-15]);
		await waitFor(() => desk.changes.length > count, "the change that is allowed");
		assert.deepEqual(desk.changes.slice(count), [{ address: levelAddress(1, 1), args: [-15] }]);
	});
});
