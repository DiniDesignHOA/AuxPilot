"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const net = require("node:net");
const path = require("node:path");
const { Worker } = require("node:worker_threads");
const { waitFor, startDesk, startMixer, connect, levelAddress } = require("./helpers/harness.js");
const { loadPage } = require("./helpers/texts.js");

/** the page is served by the same version as the server */
const version = require("../lib/version.js").readVersion(path.join(__dirname, ".."));

const load = loadPage;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** the mix has to be usable again after this time */
const LIMIT = 2000;

/**
 * Stands between browser and webmixer. The next attempts can hang like
 * in Safari: they are held back until something else is requested.
 */
async function startProxy(t, target)
{
	const sockets = new Set();
	const held = [];
	const release = () => held.splice(0).forEach((forward) => forward());
	const proxy = { hanging: 0 };
	const server = net.createServer((client) =>
	{
		sockets.add(client);
		client.on("error", () => {});
		if(proxy.isDead)
		{
			client.destroy();
			return;
		}
		if(proxy.hanging > 0)
		{
			proxy.hanging--;
			client.pause();
			held.push(() => forward(client));
			return;
		}
		client.once("data", release);
		forward(client);
	});
	function forward(client)
	{
		client.resume();
		const upstream = net.connect(target, "127.0.0.1");
		sockets.add(upstream);
		upstream.on("error", () => {});
		client.on("data", (data) => client.isFrozen || (client.stuck ? client.stuck.push(data) : upstream.write(data)));
		client.deliver = () => { client.stuck.forEach((data) => upstream.write(data)); client.stuck = null; };
		upstream.on("data", (data) => client.isFrozen || client.write(data));
		client.on("close", () => client.isFrozen || upstream.destroy());
		upstream.on("close", () => client.destroy());
	}
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	/** the WiFi is gone: existing connections get silent without being closed */
	proxy.freeze = () => sockets.forEach((socket) => { socket.isFrozen = true; });
	/** the WiFi is gone, but what is on its way arrives later */
	proxy.hold = () => sockets.forEach((socket) => { socket.stuck = []; });
	proxy.deliver = () => sockets.forEach((socket) => socket.stuck && socket.deliver?.());
	proxy.port = server.address().port;
	t.after(() => { sockets.forEach((socket) => socket.destroy()); server.close(); });
	return proxy;
}

/** load the page in a browser that remembers the given values */
async function visit(t, port, stored, session = {})
{
	const worker = new Worker(path.join(__dirname, "helpers", "pageWorker.mjs"), { workerData: { host: `127.0.0.1:${port}`, stored, version, session } });
	t.after(() => worker.terminate());
	const messages = [];
	let error;
	worker.on("message", (message) => messages.push(message));
	worker.on("error", (err) => { error = err; });
	const result = await waitFor(() => { if(error) { throw error; } return messages[0]; }, "the page to be usable");
	return {
		...result,
		click: (...action) => worker.postMessage(action[0] === "look" ? "look" : action),
		last: () => messages.at(-1),
		async leave()
		{
			worker.postMessage("leave");
			const left = await waitFor(() => messages.find((message) => message.stored), "the page to be left");
			await wait(20);
			await worker.terminate();
			return left;
		}
	};
}

const HINT_SEEN = { "monitorpilot.screenHintSeen": "true" };

describe("loading the page again", { concurrency: true }, () =>
{
	for(const [name, isHanging] of [["", false], [", while an attempt to connect hangs", true]])
	{
		test(`10 times with two devices: same mix, view, group, channel and lock within 2 seconds${name}`, async (t) =>
		{
			const desk = await startDesk(t, { channels: 37, auxes: 12, args: ["--band"] });
			const mixer = await startMixer(t, desk);
			/** @param {number} mix - position in the list */
			const runDevice = async (mix) =>
			{
				const proxy = await startProxy(t, mixer.httpPort);
				let page = await visit(t, proxy.port, { ...HINT_SEEN });
				assert.equal(page.mix, null);
				page.click("mixes", mix);
				page.click("groups", 2);
				//the first time the server has to ask the console, at most 40 questions a second for everybody. That isn't loading again
				await waitFor(() => { page.click("look"); return page.last().hasLevels; }, "the levels of the mix");
				page.click("showStage");
				page.click("lock");
				await wait(100);
				let before = null;
				for(let i = 0; i < 10; i++)
				{
					const { stored, changes } = await page.leave();
					assert.deepEqual(changes, []);
					proxy.hanging = isHanging ? 1 : 0;
					page = await visit(t, proxy.port, stored);
					const { usable, first, mix: name, view, page: group, selected, isLocked } = page;
					assert.ok(usable < LIMIT, `usable after ${usable} ms`);
					assert.deepEqual(first, { title: "Verbinde …", isCovered: true });
					const now = { name, view, group, selected, isLocked };
					before ??= now;
					assert.deepEqual(now, before);
					assert.equal(view, "stage");
					assert.equal(isLocked, true);
				}
				return before;
			};
			const [one, two] = await Promise.all([runDevice(2), runDevice(4)]);
			assert.notEqual(one.name, two.name);
			assert.deepEqual(desk.changes, []);
		});
	}

	test("the own device never finds its mix in use, not even without a goodbye", async (t) =>
	{
		const mixer = await startMixer(t, await startDesk(t));
		const stored = { ...HINT_SEEN, "monitorpilot.device": JSON.stringify("d".repeat(32)) };
		const old = await connect(t, mixer, { mix: 1, query: `?device=${"d".repeat(32)}` });
		old.pause();
		assert.equal((await visit(t, mixer.httpPort, stored)).inUse, 0);
		assert.equal((await visit(t, mixer.httpPort, { ...HINT_SEEN })).inUse, 1, "another device does");
	});
});

describe("connection of the page", { concurrency: true }, () =>
{
	/** connection.js with everything it reports */
	async function start(t, port)
	{
		const page = { steps: [], values: [], configs: 0, lost: 0, confirmed: 0, doubts: 0 };
		const { connect: open } = await load("connection");
		page.connection = open(`ws://127.0.0.1:${port}/?page=${randomBytes(16).toString("hex")}`, {
			onMessage: (message) =>
			{
				page.configs += message.config ? 1 : 0;
				page.isStarted ||= message.config !== undefined;
				page.values.push(...message.address?.endsWith("/send_level") ? [message.args[0]] : []);
			},
			onLost: () => { page.lost++; },
			onDoubt: () => { page.doubts++; },
			onConfirmed: () => { page.confirmed++; },
			onStep: (name) =>
			{
				page.steps.push(name);
				page.isStarted &&= name !== "connected"; //settings also come later, without another connection
			}
		});
		t.after(() => page.connection.close());
		return page;
	}

	test("an attempt that hangs is released by a web request", async (t) =>
	{
		const mixer = await startMixer(t, await startDesk(t));
		const proxy = await startProxy(t, mixer.httpPort);
		proxy.hanging = 1;
		const page = await start(t, proxy.port);
		await waitFor(() => page.configs === 1, "the start data", 1000);
		assert.deepEqual(page.steps, ["attempt", "nudge", "connected"]);
	});

	test("movements from the time without WiFi don't reach the desk later, the page reads the current value", async (t) =>
	{
		const desk = await startDesk(t);
		const mixer = await startMixer(t, desk);
		const proxy = await startProxy(t, mixer.httpPort);
		const page = await start(t, proxy.port);
		await waitFor(() => page.configs === 1, "the start data");
		page.connection.send({ mix: 1 });
		page.connection.send({ address: levelAddress(1, 1) + "/?" });
		await waitFor(() => page.values.length > 0, "the value");
		const [before] = page.values;
		proxy.hold();
		page.connection.send({ address: levelAddress(1, 1), args: [7] });
		await wait(1800);
		page.connection.send({ address: levelAddress(1, 1), args: [8] });
		proxy.deliver();
		await waitFor(() => page.steps.filter((name) => name === "connected").length === 2 && page.isStarted, "new start data");
		page.values.length = 0;
		page.connection.send({ mix: 1 });
		page.connection.send({ address: levelAddress(1, 1) + "/?" });
		await waitFor(() => page.values.length > 0, "the value");
		assert.ok(page.values.every((value) => value === before), `${page.values}`);
		page.connection.send({ address: levelAddress(1, 1), args: [-9] });
		await waitFor(() => desk.changes.length > 0, "a new change");
		assert.deepEqual(desk.changes.map(({ args }) => args[0]), [-9]);
		assert.match(mixer.output, /too late/);
	});

	test("a dead connection is replaced within 2 seconds when the page comes back", async (t) =>
	{
		const mixer = await startMixer(t, await startDesk(t));
		const proxy = await startProxy(t, mixer.httpPort);
		const page = await start(t, proxy.port);
		await waitFor(() => page.configs === 1, "the start data");
		page.connection.check();
		assert.equal(page.doubts, 1, "locked at once");
		await waitFor(() => page.confirmed === 1, "the answer", 900);
		assert.equal(page.lost, 0);

		proxy.freeze();
		const start_ = Date.now();
		page.connection.check();
		page.connection.check(); //unlocking a phone causes several events
		await waitFor(() => page.configs === 2, "new start data");
		assert.ok(Date.now() - start_ < LIMIT, `${Date.now() - start_} ms`);
		assert.equal(page.doubts, 2);
		assert.equal(page.confirmed, 1);
	});

	test("leaving the page ends the connection at once, coming back opens it again", async (t) =>
	{
		const mixer = await startMixer(t, await startDesk(t), { args: ["--simulator"] });
		const page = await start(t, mixer.httpPort);
		await waitFor(() => page.configs === 1, "the start data");
		page.connection.leave();
		await waitFor(() => /closed after \d+ ms/.test(mixer.output), "the goodbye", 500);
		await wait(1500);
		assert.equal(page.configs, 1, "nothing happens while it is away");
		page.connection.check();
		await waitFor(() => page.configs === 2, "new start data", 1000);
	});
});

describe("devices and pages on the server", { concurrency: true }, () =>
{
	const [DEVICE, OTHER, PAGE] = ["a".repeat(32), "b".repeat(32), "c".repeat(32)];
	const isInUse = (client, expected) => waitFor(() => JSON.stringify(client.inUse) === JSON.stringify(expected), `${JSON.stringify(expected)} in use`);

	test("an old connection of the same device doesn't count, for others it does", async (t) =>
	{
		const mixer = await startMixer(t, await startDesk(t));
		const old = await connect(t, mixer, { mix: 2, query: `?device=${DEVICE}` });
		old.pause();
		await isInUse(await connect(t, mixer, { query: `?device=${DEVICE}` }), []);
		await isInUse(await connect(t, mixer, { query: `?device=${OTHER}` }), [2]);
		await isInUse(await connect(t, mixer), [2]);
		//without a valid name nobody is the same device
		await connect(t, mixer, { mix: 1, query: "?device=x" });
		await isInUse(await connect(t, mixer, { query: "?device=x" }), [1, 2]);
	});

	test("changes that are stuck in the old connection of a page don't reach the desk", async (t) =>
	{
		const desk = await startDesk(t);
		const mixer = await startMixer(t, desk);
		const old = await connect(t, mixer, { mix: 1, query: `?page=${PAGE}` });
		await old.load(levelAddress(1, 1));
		const page = await connect(t, mixer, { mix: 1, query: `?page=${PAGE}` });
		old.send(levelAddress(1, 1), [5]);
		await waitFor(() => old.closed, "the old connection to end");
		page.send(levelAddress(1, 1), [-9]);
		await waitFor(() => desk.changes.length > 0, "the change");
		await wait(100);
		assert.deepEqual(desk.changes, [{ address: levelAddress(1, 1), args: [-9] }]);
	});

	test("an attempt that isn't used gets nothing, may do nothing and doesn't count", async (t) =>
	{
		const desk = await startDesk(t);
		const mixer = await startMixer(t, desk);
		const query = `?device=${DEVICE}&page=${PAGE}&claim=1`;
		const open = async (first) =>
		{
			const socket = new WebSocket(`ws://127.0.0.1:${mixer.httpPort}/${query}`);
			const result = { socket, messages: [], isClosed: false, send: (message) => socket.send(JSON.stringify(message)) };
			socket.addEventListener("message", ({ data }) => result.messages.push(JSON.parse(data)));
			socket.addEventListener("close", () => { result.isClosed = true; });
			t.after(() => socket.close());
			await new Promise((resolve) => socket.addEventListener("open", resolve));
			first && result.send(first);
			return result;
		};
		const used = await open({ claim: true });
		await waitFor(() => used.messages[0]?.config, "the start data");
		used.send({ mix: 1 });
		used.send({ address: levelAddress(1, 1) + "/?" });
		const late = await open();
		await isInUse(await connect(t, mixer, { query: `?device=${OTHER}` }), [1]);
		const other = await connect(t, mixer, { mix: 1 });
		await other.load(levelAddress(1, 1));
		other.send(levelAddress(1, 1), [-9]);
		await waitFor(() => used.messages.some(({ args }) => args?.[0] === -9), "the value");
		assert.deepEqual(late.messages, []);
		assert.equal(used.isClosed, false, "a second attempt doesn't end the first");
		late.send({ address: levelAddress(1, 1), args: [5] });
		await waitFor(() => late.isClosed, "the end of the unused connection");
		const changes = desk.changes.map(({ args }) => args[0]);
		assert.deepEqual(changes, [-9]);

		//the page has lost its connection without the server knowing
		const next = await open({ claim: true });
		await waitFor(() => next.messages[0]?.config && used.isClosed, "the new connection to take over");
		assert.deepEqual(desk.changes.map(({ args }) => args[0]), changes);
	});

	test("the sign that the server is there contains nothing and isn't cached", async (t) =>
	{
		const mixer = await startMixer(t, await startDesk(t));
		const response = await fetch(`${mixer.url}/alive?1`);
		assert.deepEqual([response.status, response.headers.get("cache-control"), await response.text()], [204, "no-store", ""]);
	});

	test("times are only logged in simulator mode, without addresses and names of devices", async (t) =>
	{
		const desk = await startDesk(t);
		const [normal, simulator] = [await startMixer(t, desk), await startMixer(t, await startDesk(t), { args: ["--simulator"] })];
		const timeline = { reason: "reload", steps: [["html", 12], ["attempt", 30.4], ["usable", 99]] };
		for(const mixer of [normal, simulator])
		{
			const client = await connect(t, mixer, { query: `?device=${DEVICE}&page=${PAGE}` });
			assert.equal(client.config.isSimulator, mixer === simulator ? true : undefined);
			client.sendRaw(JSON.stringify({ timeline }));
			client.sendRaw(JSON.stringify({ timeline: { reason: "hello", steps: [] } }));
			await waitFor(() => /Refused/.test(mixer.output), "the refusal");
		}
		assert.match(simulator.output, /device 1, connection 1: browser: reload: html 12, attempt 30, usable 99 ms/);
		const lines = simulator.output.split("\n").filter((line) => line.includes("[TIME]")).join("\n");
		assert.doesNotMatch(lines, /127\.0\.0|aaaa|cccc/);
		assert.doesNotMatch(normal.output, /\[TIME\]/);

		const { formatTimeline } = require("../lib/timeline.js");
		for(const broken of [null, {}, { reason: "reload" }, { reason: "reload", steps: [["html\n", 1]] }, { reason: "reload", steps: [["html", "1"]] },
			{ reason: "reload", steps: Array(61).fill(["html", 1]) }])
		{
			assert.equal(formatTimeline(broken), null);
		}
	});
});

test("a server that takes connections but doesn't answer for 60 seconds: nothing piles up, then everything works again", async (t) =>
{
	const mixer = await startMixer(t, await startDesk(t));
	let isHanging = true, isReleased = false;
	const waiting = [], open = new Set(), sockets = new Set();
	const most = { alive: 0, live: 0, all: 0 };
	let longest = 0;
	const server = net.createServer((client) =>
	{
		sockets.add(client);
		client.on("error", () => {});
		client.on("close", () => sockets.delete(client));
		client.once("data", (data) =>
		{
			const forward = () =>
			{
				const upstream = net.connect(mixer.httpPort, "127.0.0.1");
				upstream.on("error", () => {});
				upstream.write(data);
				client.pipe(upstream).pipe(client);
				client.on("close", () => upstream.destroy());
			};
			if(!isHanging)
			{
				return forward();
			}
			const entry = { type: String(data).startsWith("GET /alive") ? "alive" : "live", at: Date.now() };
			open.add(entry);
			//on Linux the next request may be seen just before the end of the one that was given up
			setTimeout(() =>
			{
				const count = (type) => [...open].filter((other) => other.type === type).length;
				most.alive = Math.max(most.alive, count("alive"));
				most.live = Math.max(most.live, count("live"));
				most.all = Math.max(most.all, open.size);
			}, 50);
			client.on("close", () =>
			{
				open.delete(entry);
				if(!isReleased)
				{
					assert.equal(entry.type, "alive", "a live connection is never given up");
					longest = Math.max(longest, Date.now() - entry.at);
				}
			});
			waiting.push(() => client.destroyed || forward());
		});
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	t.after(() => { sockets.forEach((socket) => socket.destroy()); server.close(); });

	const worker = new Worker(path.join(__dirname, "helpers", "pageWorker.mjs"), { workerData: { host: `127.0.0.1:${server.address().port}`, stored: { ...HINT_SEEN }, version } });
	t.after(() => worker.terminate());
	const messages = [];
	worker.on("message", (message) => messages.push(message));
	await wait(30000);
	worker.postMessage(["reloadOffline"]); //the person tries it, too
	await wait(30000);
	assert.deepEqual(messages, []);
	assert.deepEqual(most, { alive: 1, live: 2, all: 3 });
	assert.ok(longest > 1000 && longest < 2500, `given up after ${longest} ms`);

	isHanging = false;
	isReleased = true;
	waiting.forEach((forward) => forward());
	await waitFor(() => messages[0]?.usable, "the page to connect by itself", LIMIT);
	worker.postMessage(["reloadOffline"]);
	await waitFor(() => { worker.postMessage("look"); return messages.at(-1).reloads === 1; }, "the page to be loaded again", LIMIT);
});

test("a connection that stays half established for ever: the page loads itself again and nothing is lost", async (t) =>
{
	const desk = await startDesk(t, { channels: 37, auxes: 12, args: ["--band"], stereo: "1" });
	const mixer = await startMixer(t, desk);
	const sockets = new Set();
	let isMute = false;
	//web requests are answered, but the live connections of this time never are
	const server = net.createServer((client) =>
	{
		sockets.add(client);
		client.on("error", () => {});
		client.once("data", (data) =>
		{
			if(isMute)
			{
				//closed, otherwise the next live connection would use it
				return String(data).startsWith("GET /alive") && client.end("HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n");
			}
			const upstream = net.connect(mixer.httpPort, "127.0.0.1");
			upstream.on("error", () => {});
			upstream.write(data);
			client.pipe(upstream).pipe(client);
			client.on("close", () => upstream.destroy());
		});
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	t.after(() => { sockets.forEach((socket) => socket.destroy()); server.close(); });
	const { port } = server.address();

	let page = await visit(t, port, { ...HINT_SEEN });
	page.click("mixes", 0);
	page.click("groups", 2);
	page.click("showStage");
	page.click("fixPan");
	page.click("lock");
	await wait(200);
	const { stored } = await page.leave();
	page = await visit(t, port, stored);
	const look = ({ mix, view, page, selected, isLocked }) => ({ mix, view, page, selected, isLocked });
	const before = look(page);
	assert.equal(before.isLocked, true);
	const fixed = stored["monitorpilot.fixedPan"];
	assert.match(fixed, /"1":/);

	isMute = true;
	sockets.forEach((socket) => socket.destroy());
	const lostAt = Date.now();
	await waitFor(() => { page.click("look"); return page.last().reloads > 0; }, "the page to load itself again", 9000);
	assert.ok(Date.now() - lostAt >= 5000, `after ${Date.now() - lostAt} ms`);
	await wait(2500);
	const left = await page.leave();
	assert.equal(left.reloads, 1, "only once");
	assert.deepEqual(left.changes, []);

	isMute = false;
	page = await visit(t, port, left.stored, left.session);
	assert.ok(page.usable < LIMIT);
	assert.deepEqual(look(page), before);
	assert.equal(left.stored["monitorpilot.fixedPan"], fixed);
	assert.deepEqual(desk.changes, []);
});

describe("loading the page again by hand", () =>
{
	const visitOffline = async (t, port) =>
	{
		const worker = new Worker(path.join(__dirname, "helpers", "pageWorker.mjs"), { workerData: { host: `127.0.0.1:${port}`, stored: { ...HINT_SEEN }, version } });
		t.after(() => worker.terminate());
		return { click: () => worker.postMessage(["reloadOffline"]), look: () => new Promise((resolve) =>
		{
			worker.once("message", resolve);
			worker.postMessage("look");
		}) };
	};

	test("also works while the mix is locked", async (t) =>
	{
		const mixer = await startMixer(t, await startDesk(t));
		const proxy = await startProxy(t, mixer.httpPort);
		const page = await visit(t, proxy.port, { ...HINT_SEEN });
		page.click("mixes", 0);
		page.click("lock");
		await wait(200);
		proxy.isDead = true;
		proxy.freeze();
		const state = await waitFor(() => { page.click("look"); return page.last()?.isReloadShown && page.last(); }, "the button");
		assert.deepEqual([state.isLocked, state.isReloadEnabled], [true, true]);
		proxy.isDead = false;
		page.click("reloadOffline");
		await waitFor(() => { page.click("look"); return page.last()?.reloads === 1; }, "the page to be loaded again", 3000);
	});

	test("the button appears after 3 seconds without a connection, but never leads to an error page", async (t) =>
	{
		let isAnswering = false;
		const server = net.createServer((socket) =>
		{
			socket.on("error", () => {});
			//web requests are answered, the live connection never is
			socket.on("data", (data) => /^GET \/alive/.test(data) && isAnswering && socket.end("HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n"));
		});
		await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
		t.after(() => { server.close(); });
		const page = await visitOffline(t, server.address().port);
		await wait(2000);
		assert.equal((await page.look()).isReloadShown, false);
		await wait(1500);
		assert.partialDeepStrictEqual(await page.look(), { isReloadShown: true, isUnreachableShown: false, reloads: 0 });
		page.click();
		await wait(3300);
		assert.partialDeepStrictEqual(await page.look(), { isReloadShown: true, isUnreachableShown: true, reloads: 0 });
		isAnswering = true;
		page.click();
		await wait(300);
		assert.partialDeepStrictEqual(await page.look(), { isReloadShown: true, isUnreachableShown: false, reloads: 1 });
	});
});

test("the page names all its modules, so a browser can load them at the same time", () =>
{
	const fs = require("node:fs");
	const web = path.join(__dirname, "..", "web");
	const named = [...fs.readFileSync(path.join(web, "index.html"), "utf-8").matchAll(/rel="modulepreload" href="\/app\/(.+?)"/g)].map((match) => match[1]);
	assert.deepEqual(named, fs.readdirSync(path.join(web, "app")).filter((name) => name.endsWith(".js") && name !== "main.js").sort());
});
