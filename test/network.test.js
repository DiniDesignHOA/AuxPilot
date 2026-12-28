"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const dgram = require("node:dgram");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { listCards, mayConnect, readNetworks, readPorts } = require("../lib/network.js");
const { waitFor, startDesk, startMixer, connect, levelAddress } = require("./helpers/harness.js");

/** two network cards. Nothing is sent to these addresses */
const CARDS = [{ name: "Wi-Fi", address: "10.0.0.5" }, { name: "Dante", address: "10.9.0.5" }];
const ALL = { musicians: "", console: "" };
const env = { BIND_ADDRESS: "" };
const password = { Authorization: "Basic " + Buffer.from("admin:test-only").toString("base64"), "Content-Type": "application/json" };

/** a real address of this computer. Some build servers have none */
const [card] = listCards();
const skip = card ? false : "this computer has no network card with an address";

/** @returns {Promise<string>} the start of the answer, "" when the connection is closed without one */
const request = (host, port) => new Promise((resolve) =>
{
	let answer = "";
	const socket = net.connect(port, host, () => socket.write("GET /alive HTTP/1.1\r\nHost: test\r\nConnection: close\r\n\r\n"));
	socket.on("data", (data) => { answer += data; });
	socket.on("error", () => {});
	socket.on("close", () => resolve(answer));
});

describe("which network card is for what", () =>
{
	test("the first IPv4 address of every card, without this computer itself", () =>
	{
		assert.deepEqual(listCards({
			lo: [{ family: "IPv4", internal: true, address: "127.0.0.1" }],
			"Wi-Fi": [{ family: "IPv6", internal: false, address: "fe80::1" }, { family: "IPv4", internal: false, address: "10.0.0.5" }, { family: "IPv4", internal: false, address: "10.0.0.6" }],
			"Only IPv6": [{ family: "IPv6", internal: false, address: "fe80::2" }]
		}).map(({ name, address }) => [name, address]), [["Wi-Fi", "10.0.0.5"]]);
	});

	test("musicians only get in over their card. Without it only this computer does", () =>
	{
		const check = (address, name, cards = CARDS) => mayConnect(address, name, cards);
		for(const address of ["10.0.0.5", "10.9.0.5", "::ffff:10.9.0.5", "fe80::1"])
		{
			assert.equal(check(address, ""), true, "nothing is chosen");
		}
		assert.equal(check("::ffff:10.0.0.5", "Wi-Fi"), true);
		for(const address of ["10.9.0.5", "::ffff:10.9.0.5", "fe80::1", "", undefined, "10.0.0.50"])
		{
			assert.equal(check(address, "Wi-Fi"), false, String(address));
		}
		for(const address of ["127.0.0.1", "::1", "::ffff:127.0.0.1"])
		{
			assert.equal(check(address, "Wi-Fi", []), true);
		}
		assert.equal(check("10.9.0.5", "Wi-Fi", [CARDS[1]]), false, "no other card takes its place");
	});

	test("a damaged choice is none, macOS tells names people know", () =>
	{
		for(const stored of [undefined, null, 5, { musicians: 5, console: ["x"] }])
		{
			assert.deepEqual(readNetworks(stored), ALL);
		}
		assert.deepEqual(readPorts("\nHardware Port: Wi-Fi\nDevice: en0\nEthernet Address: 00:00:00:00:00:00\n\nHardware Port: USB 10/100/1000 LAN\nDevice: en7\nEthernet Address: 00:00:00:00:00:00\n"),
			{ en0: "Wi-Fi (en0)", en7: "USB 10/100/1000 LAN (en7)" });
	});
});

describe("choosing the network cards", { concurrency: 4, skip }, () =>
{
	const start = async (t, options) =>
	{
		const desk = await startDesk(t), mixer = await startMixer(t, desk, { env: { ...env, ADMIN_PASSWORD: "test-only" }, ...options });
		const read = async (what) => (await fetch(`${mixer.url}/admin/${what}`, { headers: password })).json();
		const post = async (content) => { const answer = await fetch(`${mixer.url}/admin/settings`, { method: "POST", headers: password, body: JSON.stringify(content) }); return { status: answer.status, ...await answer.json() }; };
		const save = async (change) => { const { settings: seen } = await read("settings"); return post({ action: "save", devices: 9, seen, settings: { ...seen, ...change } }); };
		return { desk, mixer, read, post, save };
	};

	test("a card that is missing: nobody gets in over another one, and it says so", async (t) =>
	{
		const { mixer, read } = await start(t, { mixes: { networks: { musicians: "Gone", console: "" } } });
		assert.equal(await request(card.address, mixer.httpPort), "", "not even an answer");
		assert.match(await request("127.0.0.1", mixer.httpPort), /^HTTP\/1\.1 204/);
		const { missingCards, addresses } = await read("overview");
		assert.deepEqual([missingCards, addresses], [[{ purpose: "musicians", name: "Gone" }], []]);
		assert.match(mixer.output, /The network "Gone" for the musicians is missing/);
	});

	test("the choice applies at once, stays after a restart and can be taken back", async (t) =>
	{
		const { desk, mixer, read, save } = await start(t);
		assert.match(await request(card.address, mixer.httpPort), /204/);
		assert.equal((await save({ musiciansNetwork: "Not there" })).status, 400);
		const saved = await save({ musiciansNetwork: card.name });
		assert.equal(saved.status, 200);
		assert.deepEqual(saved.newNetwork.map(({ name }) => name), [card.name]);
		assert.deepEqual(mixer.readConfig("mixes.json").networks, { musicians: card.name, console: "" });
		assert.match(await request(card.address, mixer.httpPort), /204/);
		assert.deepEqual((await read("overview")).addresses, [{ ...card, address: `${card.address}:${mixer.httpPort}` }]);

		const again = await startMixer(t, desk, { env, mixes: mixer.readConfig("mixes.json") });
		assert.equal((await (await fetch(again.url + "/admin/settings")).json()).settings.musiciansNetwork, card.name);
		assert.equal((await save({ musiciansNetwork: "" })).status, 200);
		assert.deepEqual(mixer.readConfig("mixes.json").networks, ALL);
		assert.deepEqual(desk.changes, []);
	});

	/** cards that can be changed while the server is running */
	const fakeCards = (t, cards) =>
	{
		const folder = fs.mkdtempSync(path.join(os.tmpdir(), "webmixer-cards-")), file = path.join(folder, "cards.json");
		t.after(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
		const set = (next) => { fs.writeFileSync(file + ".new", JSON.stringify(next)); fs.renameSync(file + ".new", file); };
		set(cards);
		return { set, env: { ...env, ADMIN_PASSWORD: "test-only", FAKE_CARDS: file, NODE_OPTIONS: `--require ${JSON.stringify(path.join(__dirname, "helpers", "fakeCards.js")).replaceAll("\\\\", "/")}` } };
	};

	test("whoever is connected over another card is thrown out, this computer isn't", async (t) =>
	{
		const { mixer, save } = await start(t, { env: fakeCards(t, { "Wi-Fi": card.address, Dante: "10.9.0.5" }).env });
		const connectTo = async (host) =>
		{
			const client = { closed: false }, socket = net.connect(mixer.httpPort, host);
			socket.on("error", () => {}).on("close", () => { client.closed = true; });
			t.after(() => socket.destroy());
			await new Promise((resolve) => socket.once("connect", resolve));
			return client;
		};
		const [phone, local] = [await connectTo(card.address), await connectTo("127.0.0.1")];
		assert.equal((await save({ musiciansNetwork: "Dante" })).status, 200);
		await waitFor(() => phone.closed, "the end of the connection");
		assert.equal(local.closed, false);
		assert.equal(await request(card.address, mixer.httpPort), "");
		assert.equal((await save({ musiciansNetwork: "Wi-Fi" })).status, 200);
		assert.match(await request(card.address, mixer.httpPort), /204/);
	});

	test("a card that comes later is used as soon as it is there, for musicians and for the console", async (t) =>
	{
		const udp = dgram.createSocket("udp4"), received = [];
		t.after(() => udp.close());
		udp.on("message", (data) => received.push(data));
		await new Promise((resolve) => udp.bind(0, card.address, resolve));
		const cards = fakeCards(t, { Dante: "10.9.0.5" });
		const { mixer, read } = await start(t, { env: cards.env, config: { desk: { ip: card.address, port: udp.address().port } }, mixes: { networks: { musicians: "Wi-Fi", console: "Wi-Fi" } }, waitUntilReady: false });
		await waitFor(() => /for the console is missing/.test(mixer.output), "the message");
		assert.equal(await request(card.address, mixer.httpPort), "");
		assert.deepEqual(received, []);
		cards.set({ Dante: "10.9.0.5", "Wi-Fi": card.address });
		await waitFor(() => received.length > 0, "a question to the console");
		assert.match(await request(card.address, mixer.httpPort), /204/);
		assert.deepEqual((await read("overview")).missingCards, []);
		assert.match(mixer.output, /All chosen networks are there again/);
	});

	test("BIND_ADDRESS is stronger than the choice, so there is a way back in", async (t) =>
	{
		const { mixer, read } = await start(t, { env: { BIND_ADDRESS: "0.0.0.0", ADMIN_PASSWORD: "test-only" }, mixes: { networks: { musicians: "Gone", console: "Gone" } } });
		assert.match(await request(card.address, mixer.httpPort), /204/);
		assert.equal((await read("settings")).isNetworkFixed, true);
		assert.deepEqual((await read("overview")).missingCards, []);
	});

	test("the console: OSC only on the address of its card, also after a change with the same port", async (t) =>
	{
		//a second desk on the address of this computer
		const { mixer, save, read } = await start(t);
		const udp = dgram.createSocket("udp4"), questions = [];
		t.after(() => udp.close());
		udp.on("message", (data, info) => questions.push(info));
		await new Promise((resolve) => udp.bind(0, card.address, resolve));
		assert.equal((await save({ deskAddress: card.address, deskPort: udp.address().port, consoleNetwork: card.name })).status, 200);
		await waitFor(() => questions.length > 0, "a question on that card");
		assert.ok(questions.every(({ address, port }) => address === card.address && port === mixer.oscPort));
		assert.equal((await read("settings")).ownAddresses.join(), card.address);
		//nobody else has the port on that address
		await assert.rejects(new Promise((resolve, reject) =>
		{
			const other = dgram.createSocket({ type: "udp4" }).once("error", reject);
			other.bind({ port: mixer.oscPort, address: card.address, exclusive: true }, () => other.close(resolve));
		}));
	});

	test("the console: without its card nothing leaves this computer, and it says so", async (t) =>
	{
		const udp = dgram.createSocket("udp4"), received = [];
		t.after(() => udp.close());
		udp.on("message", (data) => received.push(data));
		await new Promise((resolve) => udp.bind(0, card.address, resolve));
		const { mixer, read } = await start(t, { config: { desk: { ip: card.address, port: udp.address().port } }, mixes: { networks: { musicians: "", console: "Gone" } }, waitUntilReady: false });
		await waitFor(() => /The network "Gone" for the console is missing/.test(mixer.output), "the message");
		await new Promise((resolve) => setTimeout(resolve, 2500));
		assert.deepEqual(received, []);
		assert.deepEqual((await read("overview")).missingCards, [{ purpose: "console", name: "Gone" }]);
	});

	test("a change that fails leaves the old connection as it was", async (t) =>
	{
		const { desk, mixer, save } = await start(t);
		const other = dgram.createSocket("udp4");
		t.after(() => other.close());
		await new Promise((resolve) => other.bind({ port: 0, address: "127.0.0.1", exclusive: true }, resolve));
		assert.equal((await save({ oscPort: other.address().port, consoleNetwork: card.name })).status, 409);
		const musician = await connect(t, mixer, { mix: 1 });
		await musician.load(levelAddress(1, 1));
		musician.send(levelAddress(1, 1), [-7]);
		await waitFor(() => desk.changes.length, "the level at the desk");
		assert.equal(mixer.readConfig("mixes.json").networks, undefined);
	});
});
