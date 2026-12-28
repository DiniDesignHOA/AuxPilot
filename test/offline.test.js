"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const dgram = require("node:dgram");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const osc = require("osc");
const { waitFor, startDesk, startMixer, connect, startExternalDevice, freeTcpPort, freeUdpPort, levelAddress } = require("./helpers/harness.js");

const SOMEBODY_ELSE = "192.0.2.1"; //only for documentation, nobody has it

function createFolder(t)
{
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), "webmixer-offline-"));
	t.after(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
	return folder;
}

/** @returns {Promise<{code: number, output: string}>} */
const prepare = (folder) => new Promise((resolve) =>
{
	const child = spawn(process.execPath, [path.join(__dirname, "..", "tools", "prepare-offline.js"), folder]);
	let output = "";
	child.stdout.on("data", (data) => { output += data; });
	child.stderr.on("data", (data) => { output += data; });
	child.on("close", (code) => resolve({ code, output }));
});

describe("the offline software of the desk on this computer", { concurrency: 3 }, () =>
{
	test("in offline mode any other computer is refused: at the start, in both admin areas and as device", async (t) =>
	{
		const desk = await startDesk(t);
		const args = ["--offline"];
		for(const config of [{ desk: { ip: SOMEBODY_ELSE, port: 9000 } }, { externalDevices: [{ broadcast: true, name: "x", ip: SOMEBODY_ELSE, port: 9000, loopback: false }] }])
		{
			const refused = await startMixer(t, desk, { args, config, waitUntilReady: false });
			await waitFor(() => refused.exited, "the end of webmixer");
			assert.match(refused.output, /is not this computer/);
		}

		const mixer = await startMixer(t, desk, { args });
		const read = async () => (await (await fetch(mixer.url + "/admin/settings")).json()).settings;
		const seen = await read();
		for(const [change, field] of [
			[{ deskAddress: SOMEBODY_ELSE }, "deskAddress"], [{ deskAddress: "desk.example" }, "deskAddress"],
			[{ devices: [{ name: "x", address: SOMEBODY_ELSE, port: 9000, receives: true, receivesOwn: false }] }, "devices.0.address"]
		])
		{
			const answer = await fetch(mixer.url + "/admin/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "save", seen, settings: { ...seen, ...change }, devices: 0 }) });
			assert.equal(answer.status, 400);
			assert.deepEqual(Object.keys((await answer.json()).errors), [field]);
		}
		const form = await fetch(mixer.url + "/classic/admin", { method: "POST", body: new URLSearchParams({ server_port: mixer.httpPort, osc_port: mixer.oscPort, desk_ip: SOMEBODY_ELSE, desk_port: desk.port }) });
		assert.equal(form.status, 400);
		assert.deepEqual(await read(), seen);
	});

	test("the recording contains both directions with time and types, also what is refused, but no addresses of the network", async (t) =>
	{
		const desk = await startDesk(t);
		const folder = createFolder(t);
		const mixer = await startMixer(t, desk, { args: [`--capture=${path.join(folder, "new")}`] });
		const musician = await connect(t, mixer, { mix: 1 });
		await musician.load(levelAddress(1, 1));
		musician.send(levelAddress(1, 1), [-20.5]);
		await waitFor(() => desk.changes.length === 1, "the change at the desk");
		const device = await startExternalDevice(t);
		device?.send(mixer, "/Console/Session/!");
		const [file] = fs.readdirSync(path.join(folder, "new"));
		const read = () => fs.readFileSync(path.join(folder, "new", file), "utf-8");
		const time = "\\d\\d:\\d\\d:\\d\\d\\.\\d{3}";
		for(const line of [
			`${time}\tAuxPilot -> console:${desk.port}\t/Console/Channels/\\?`,
			`${time}\tconsole:${desk.port} -> AuxPilot\t/Console/Input_Channels\tf:4`,
			`${time}\tconsole:${desk.port} -> AuxPilot\t/Input_Channels/1/Channel_Input/name\ts:"`,
			`${time}\tAuxPilot -> console:${desk.port}\t${levelAddress(1, 1)}\tf:-20.5`,
			...device ? [`${time}\trefused:${device.port} -> AuxPilot\t/Console/Session/!`] : []
		])
		{
			await waitFor(() => new RegExp(`^${line}`, "m").test(read()), () => `${line} in\n${read()}`);
		}
		//something that is no OSC at all
		const socket = dgram.createSocket("udp4");
		t.after(() => socket.close());
		socket.send(Buffer.from("no osc"), mixer.oscPort, "127.0.0.1");
		await waitFor(() => /not readable/.test(read()), "the unreadable message");
		assert.doesNotMatch(read(), /127\.0\.0/);
		assert.equal(mixer.exited, false);
	});

	test("the offline software opens our port, too, on all addresses. Both work next to each other", { skip: process.platform !== "win32" && "only Windows allows that, and only there the offline software runs" }, async (t) =>
	{
		const desk = await startDesk(t);
		for(const isFirst of [true, false])
		{
			const oscPort = await freeUdpPort();
			const software = dgram.createSocket("udp4"), received = [];
			t.after(() => software.close());
			software.on("message", (message) => received.push(message));
			const open = () => new Promise((resolve, reject) => { software.once("error", reject); software.bind(oscPort, resolve); });
			isFirst && await open();
			const mixer = await startMixer(t, desk, { args: ["--offline"], config: { osc: { port: oscPort } }, env: { BIND_ADDRESS: "" } });
			isFirst || await open();
			const musician = await connect(t, mixer, { mix: 1 });
			assert.equal(await musician.load(levelAddress(1, 1)), -12);
			assert.deepEqual(received, [], "every answer reaches AuxPilot");

			//another address of this computer needs another socket
			const seen = (await (await fetch(mixer.url + "/admin/settings")).json()).settings;
			const { status } = await fetch(mixer.url + "/admin/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "save", seen, settings: { ...seen, deskAddress: "localhost" }, devices: 9 }) });
			assert.equal(status, 200);
			await mixer.ready(2);
		}
	});

	test("bundles are recorded message by message", (t) =>
	{
		const folder = createFolder(t);
		const { createCapture } = require("../lib/capture.js");
		const capture = createCapture(folder, assert.fail);
		capture.received(osc.writePacket({ timeTag: osc.timeTag(0), packets: [{ address: "/a", args: [1.5] }, { address: "/b", args: ["Tür"] }] }), "console:9000");
		return waitFor(() => /\t\/a\tf:1\.5\n.*\t\/b\ts:"Tür"\n$/.test(fs.readFileSync(capture.file, "utf-8")), "both messages");
	});

	test("the check before the start: creates the settings, refuses other computers, and says which program is in the way", async (t) =>
	{
		const folder = createFolder(t);
		const file = path.join(folder, "config", "global.json");
		await prepare(folder);
		const created = JSON.parse(fs.readFileSync(file, "utf-8"));
		assert.deepEqual([created.server.port, created.osc.port, created.desk.port, created.externalDevices], [80, 8000, 9000, []]);
		assert.ok(created.desk.ip);

		const [webPort, oscPort, deskPort] = [await freeTcpPort(), await freeUdpPort(), await freeUdpPort()];
		const check = (change = {}) =>
		{
			fs.writeFileSync(file, JSON.stringify({ ...created, server: { port: webPort }, osc: { port: oscPort }, desk: { ip: "127.0.0.1", port: deskPort }, ...change }));
			return prepare(folder);
		};
		const fine = await check();
		assert.equal(fine.code, 0, fine.output);
		assert.match(fine.output, new RegExp(`Send +${oscPort}[\\s\\S]*Receive +${deskPort}`));

		const other = await check({ desk: { ip: SOMEBODY_ELSE, port: 9000 } });
		assert.equal(other.code, 1);
		assert.match(other.output, /not this computer/);

		//on all addresses Windows would allow both, on the same address no system does
		for(const address of ["0.0.0.0", "127.0.0.1"])
		{
			const socket = dgram.createSocket("udp4").bind(oscPort, address);
			await new Promise((resolve) => socket.once("listening", resolve));
			const busy = await check();
			await new Promise((resolve) => socket.close(resolve));
			assert.equal(busy.code, 1, address);
			assert.match(busy.output, /OSC receive port \d+ is in use[\s\S]*Ctrl\+C/);
		}

		fs.writeFileSync(file, "{");
		const damaged = await prepare(folder);
		assert.equal(damaged.code, 1);
		assert.match(damaged.output, /damaged/);
		assert.equal(fs.readFileSync(file, "utf-8"), "{");
	});

	test("the simulator that is still running is noticed", { skip: process.platform !== "win32" && "the names of programs are only known on Windows" }, async (t) =>
	{
		const desk = await startDesk(t);
		const folder = createFolder(t);
		fs.mkdirSync(path.join(folder, "config"));
		fs.writeFileSync(path.join(folder, "config", "global.json"), JSON.stringify({ server: { port: await freeTcpPort() }, osc: { port: await freeUdpPort() }, desk: { ip: "127.0.0.1", port: desk.port } }));
		const { code, output } = await prepare(folder);
		assert.equal(code, 1);
		assert.match(output, /simulated console/);
	});
});
