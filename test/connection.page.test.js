"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const URL_ = "ws://mixer.test/?page=x";

/** like in a browser, but closing it too early is an error */
class FakeSocket
{
	static CONNECTING = 0;
	static OPEN = 1;
	static all = [];
	readyState = 0;
	sent = [];
	constructor(url)
	{
		this.url = url;
		FakeSocket.all.push(this);
	}
	send(text) { this.sent.push(JSON.parse(text)); }
	close()
	{
		assert.notEqual(this.readyState, 0, "a WebSocket must NEVER be closed while it is connecting, see web/app/connection.js");
		this.readyState = 3;
	}
	succeed()
	{
		this.readyState = 1;
		this.onopen();
	}
	fail()
	{
		this.readyState = 3;
		this.onclose?.();
	}
	receive(message) { this.onmessage?.({ data: JSON.stringify(message) }); }
	static connecting = () => FakeSocket.all.filter(({ readyState }) => readyState === 0).length;
}

async function start(t)
{
	(await import("../web/app/alive.js")).stopNudge("http://mixer.test"); //left over from the test before
	FakeSocket.all = [];
	globalThis.WebSocket = FakeSocket;
	const requests = [];
	globalThis.fetch = async (url, options) => { requests.push({ url, options }); return { ok: true }; };
	t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 100000 });
	const { connect } = await import("../web/app/connection.js");
	const page = { requests, received: [], lost: 0, stuck: [] };
	page.connection = connect(URL_, { onMessage: (message) => page.received.push(message), onLost: () => { page.lost++; }, onStuck: () => page.stuck.push(Date.now()) });
	return page;
}

describe("how the page connects", () =>
{
	test("an attempt is never closed before it is established, whatever happens for 5 minutes", async (t) =>
	{
		const { connection } = await start(t);
		for(let second = 0; second < 300; second++)
		{
			t.mock.timers.tick(1000);
			if(second % 7 === 0)
			{
				connection.check();
			}
			if(second % 20 === 5)
			{
				connection.leave();
			}
			if(second % 50 === 49)
			{
				FakeSocket.all.find(({ readyState }) => readyState === 0).fail(); //the browser gives up by itself
			}
			connection.send({ mix: 1 });
			assert.ok(FakeSocket.connecting() <= 2, "never more than two attempts");
		}
		assert.ok(FakeSocket.all.length > 3);
		connection.close();
		t.mock.timers.tick(60000);
	});

	test("leaving the page while it is connecting waits, too", async (t) =>
	{
		const { connection, requests, received } = await start(t);
		connection.leave();
		t.mock.timers.tick(60000);
		const [socket] = FakeSocket.all;
		assert.deepEqual([FakeSocket.all.length, socket.readyState, requests.length], [1, 0, 0]);
		socket.succeed();
		assert.equal(socket.readyState, 3, "closed as soon as it is established");
		assert.deepEqual([socket.sent, received], [[], []]);
	});

	test("coming back uses the attempt from before and helps it at once", async (t) =>
	{
		const { connection, requests } = await start(t);
		connection.leave();
		t.mock.timers.tick(500);
		connection.check();
		t.mock.timers.tick(1);
		assert.deepEqual([FakeSocket.all.length, requests.length], [1, 1]);
		connection.leave();
		t.mock.timers.tick(30000);
		connection.check();
		assert.equal(FakeSocket.all.length, 2, "an old one gets company at once");
	});

	test("web requests help every second until there is a connection, never from the cache", async (t) =>
	{
		const { requests } = await start(t);
		t.mock.timers.tick(299);
		assert.equal(requests.length, 0);
		t.mock.timers.tick(1);
		assert.equal(requests.length, 1);
		for(let i = 0; i < 4; i++)
		{
			await new Promise(setImmediate); //the answer arrives
			t.mock.timers.tick(1000);
		}
		assert.equal(requests.length, 5);
		assert.equal(new Set(requests.map(({ url }) => url)).size, 5);
		assert.ok(requests.every(({ url, options }) => url.startsWith("http://mixer.test/alive?") && options.cache === "no-store"));
		FakeSocket.all[0].succeed();
		FakeSocket.all[0].receive({ config: {} });
		t.mock.timers.tick(1500);
		assert.equal(requests.length, 5);
	});

	/** a server that takes requests and never answers. open = requests that are neither answered nor aborted */
	function hangRequests()
	{
		const hanging = { open: 0, most: 0, times: [] };
		globalThis.fetch = (url, { signal }) => new Promise((resolve, reject) =>
		{
			hanging.times.push(Date.now());
			hanging.most = Math.max(hanging.most, ++hanging.open);
			signal.addEventListener("abort", () => { hanging.open--; reject(new Error("aborted")); });
		});
		return hanging;
	}

	test("web requests without an answer never pile up, each one ends after 2 seconds", async (t) =>
	{
		await start(t);
		const hanging = hangRequests();
		for(let i = 0; i < 600; i++)
		{
			t.mock.timers.tick(100);
			await new Promise(setImmediate);
		}
		assert.equal(hanging.most, 1);
		assert.ok(hanging.times.length >= 20, `it keeps trying, ${hanging.times.length} times`);
		assert.ok(hanging.times.every((time, i) => i === 0 || time - hanging.times[i - 1] >= 2000));
		assert.equal(FakeSocket.connecting(), 2, "the attempts are left alone");
	});

	test("loading again by hand replaces the open web request, leaving ends it", async (t) =>
	{
		const { connection } = await start(t);
		const hanging = hangRequests();
		const { isAlive } = await import("../web/app/alive.js");
		t.mock.timers.tick(300);
		const answers = [isAlive("http://mixer.test"), isAlive("http://mixer.test")];
		assert.deepEqual([hanging.times.length, hanging.open], [2, 1]);
		t.mock.timers.tick(2000);
		assert.deepEqual(await Promise.all(answers), [false, false]);
		t.mock.timers.tick(1000);
		assert.equal(hanging.open, 1);
		connection.leave();
		assert.deepEqual([hanging.open, hanging.most], [0, 1]);
	});

	test("stuck means: the server has answered web requests for 5 seconds and there still is no connection", async (t) =>
	{
		const { stuck, connection } = await start(t);
		let isAnswering = false;
		globalThis.fetch = async () => { if(!isAnswering) { throw new Error("no answer"); } return { ok: true }; };
		const pass = async (seconds) =>
		{
			for(let i = 0; i < seconds * 10; i++)
			{
				t.mock.timers.tick(100);
				await new Promise(setImmediate);
			}
		};
		await pass(20);
		assert.deepEqual(stuck, [], "a server that doesn't answer is no reason");
		isAnswering = true;
		await pass(4.9);
		assert.deepEqual(stuck, []);
		connection.check(); //back after unlocking: the attempts get another 5 seconds
		await pass(4.9);
		assert.deepEqual(stuck, []);
		await pass(1.2);
		assert.ok(stuck.length > 0);
		assert.equal(FakeSocket.connecting(), 2);
		FakeSocket.all[0].succeed();
		FakeSocket.all[0].receive({ config: {} });
		const before = stuck.length;
		await pass(1.9);
		assert.equal(stuck.length, before);
	});

	test("the page loads itself again at most every 30 seconds, only while visible, and stops after 2 failures", async () =>
	{
		const { mayAutoReload, autoReloadHelped } = await import("../web/app/autoReload.js");
		const stored = {}, { now } = Date;
		let time = 1000000;
		Date.now = () => time;
		try
		{
			globalThis.document = { visibilityState: "hidden" };
			globalThis.sessionStorage = { getItem: (key) => stored[key] ?? null, setItem: (key, value) => { stored[key] = value; } };
			assert.equal(mayAutoReload(), false);
			globalThis.document.visibilityState = "visible";
			assert.equal(mayAutoReload(), true);
			time += 29999;
			assert.equal(mayAutoReload(), false);
			autoReloadHelped();
			assert.equal(mayAutoReload(), false, "the pause also counts after it has helped");
			time++;
			assert.equal(mayAutoReload(), true);
			time += 30000;
			assert.equal(mayAutoReload(), true);
			time += 1e9;
			assert.equal(mayAutoReload(), false, "it didn't help twice");
			autoReloadHelped();
			assert.equal(mayAutoReload(), true);
			globalThis.sessionStorage = { getItem() { throw new Error("blocked"); } };
			time += 1e9;
			assert.equal(mayAutoReload(), false);
		}
		finally
		{
			Date.now = now;
			delete globalThis.document;
			delete globalThis.sessionStorage;
		}
	});

	for(const [name, first] of [["the first", 0], ["the second", 1]])
	{
		test(`a second attempt after 2 seconds, ${name} succeeds and is the only one in use`, async (t) =>
		{
			const { connection, received } = await start(t);
			t.mock.timers.tick(1999);
			assert.equal(FakeSocket.all.length, 1);
			t.mock.timers.tick(1);
			assert.equal(FakeSocket.all.length, 2);
			const used = FakeSocket.all[first], other = FakeSocket.all[1 - first];
			used.succeed();
			used.receive({ config: 1 });
			assert.equal(other.readyState, 0, "not touched yet");
			other.succeed();
			assert.equal(other.readyState, 3);
			other.receive({ config: 2 });
			connection.send({ mix: 1 });
			assert.deepEqual(received, [{ config: 1 }]);
			assert.deepEqual(other.sent, []);
			assert.deepEqual(used.sent.map(({ at, ...message }) => message), [{ claim: true }, { mix: 1 }]);
			t.mock.timers.tick(1500);
			assert.equal(FakeSocket.all.length, 2);
		});
	}

	test("an established connection without start data is replaced", async (t) =>
	{
		await start(t);
		FakeSocket.all[0].succeed();
		t.mock.timers.tick(2000);
		assert.equal(FakeSocket.all[0].readyState, 3);
		t.mock.timers.tick(1);
		assert.equal(FakeSocket.all.length, 2);
	});

	test("only connection.js opens connections", () =>
	{
		const app = path.join(__dirname, "..", "web", "app");
		const files = fs.readdirSync(app).filter((name) => name.endsWith(".js") && fs.readFileSync(path.join(app, name), "utf-8").includes("new WebSocket"));
		assert.deepEqual(files, ["connection.js"]);
	});
});
