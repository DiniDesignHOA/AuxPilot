"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { startDesk, startMixer, connect, waitFor, levelAddress } = require("./helpers/harness.js");

const PAGE = "/verbindungstest";
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe("connection test", { concurrency: true }, () =>
{
	test("only exists in simulator mode", async (t) =>
	{
		const mixer = await startMixer(t, await startDesk(t));
		for(const url of [PAGE, `${PAGE}/page.js`, `${PAGE}/nudge`, `${PAGE}/classic.js`, `${PAGE}/data?run=1X&after=-1`])
		{
			assert.equal((await fetch(mixer.url + url)).status, 404);
		}
		assert.equal((await fetch(`${mixer.url}${PAGE}/results`, { method: "POST" })).status, 404);
	});

	const get = async (mixer, url) => fetch(mixer.url + PAGE + url);

	test("logs TCP connections, requests and answers of a run, but no addresses", async (t) =>
	{
		const mixer = await startMixer(t, await startDesk(t), { args: ["--simulator"] });
		const page = await (await get(mixer, "?run=1C")).text();
		assert.match(page, /src="\/verbindungstest\/page\.js"/);
		assert.doesNotMatch(page, /app\/main\.js"><\/script>/);
		const silent = net.connect(mixer.httpPort, "127.0.0.1");
		silent.on("error", () => {});
		t.after(() => silent.destroy());
		await wait(50);
		await get(mixer, "/nudge?run=1C");
		await connect(t, mixer, { query: "?run=1C" });
		await get(mixer, "?run=2A");
		await connect(t, mixer, { query: "?run=1C" });
		const send = (body) => fetch(`${mixer.url}${PAGE}/results`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
		const result = { name: "1C", page: 15, live: null, web: 1040, away: null, hang: "live", steps: [["attempt", 80], ["nudge", 380]] };
		const delay = { web: [80, 12, 40], live: [80, 5, 20], first: 30 };
		assert.equal((await send({ results: [result], delay })).status, 204);
		for(const broken of [{}, { results: [] }, { results: [{ ...result, name: "1Z" }] }, { results: [{ ...result, name: "1C\n" }] }, { results: [{ ...result, page: "x" }] },
			{ results: [{ ...result, hang: "x" }] }, { results: [{ ...result, steps: null }] }, { results: Array(101).fill(result) }, { results: [result], delay: { web: ["x", 1, 1], live: [1, 1, 1], first: 1 } }])
		{
			assert.equal((await send(broken)).status, 400);
		}
		await waitFor(() => /test delay: web 80 values, median 12 ms/.test(mixer.output), "the delay");
		assert.match(mixer.output, /test result 1C: page 15 ms, live none, web 1040 ms, HANGS \(live\); reload: attempt 80, nudge 380 ms/);
		const line = (name) => mixer.output.split("\n").find((text) => text.includes(`test run ${name}:`));
		assert.match(line("1C"), /page by address on .*new TCP: .*\d+ without request.*\d+ websocket; nudge \d+, WebSocket request \d+, answered \d+; open connections: .*1 without request/);
		assert.match(line("2A"), /WebSocket request \d+ of run 1C/, "stuck requests of an earlier run are marked");
		assert.doesNotMatch(mixer.output.split("\n").filter((text) => text.includes("[TIME]")).join(), /127\.0\.0/);
	});

	test("web requests get the start data and then only new values", async (t) =>
	{
		const desk = await startDesk(t);
		const mixer = await startMixer(t, desk, { args: ["--simulator"] });
		const data = async (after) => (await get(mixer, `/data?run=1X&after=${after}`)).json();
		//the name of the snapshot is asked for last, so it may arrive after the desk is ready
		let first;
		await waitFor(async () => (first = await data(-1)).config.snapshot !== "", "the name of the snapshot");
		assert.deepEqual(first.config, (await connect(t, mixer)).config, "the same as every musician gets");
		let { sequence } = first;
		for(let i = 0; i < 3; i++)
		{
			const next = await data(sequence);
			assert.ok(next.values.length > 0 && next.values.every(([number]) => number > sequence));
			assert.equal(next.config, undefined);
			sequence = next.sequence;
		}
		assert.equal((await get(mixer, "/data?after=-1")).status, 400);
		assert.equal((await get(mixer, "/data?run=1X&after=x")).status, 400);
		assert.equal((await fetch(`${mixer.url}${PAGE}/data?run=1X`, { method: "POST" })).status, 404, "only reading");
		assert.deepEqual(desk.changes, []);
	});

	test("the old page is watched in its own variant, the others are gone", async (t) =>
	{
		const mixer = await startMixer(t, await startDesk(t), { args: ["--simulator"] });
		const classic = await (await get(mixer, "?run=3G")).text();
		assert.equal((await get(mixer, "?run=2F")).headers.get("connection"), "keep-alive");
		assert.doesNotMatch(await (await get(mixer, "")).text(), /&quot;port&quot;/);
		assert.equal((await get(mixer, "/data?run=1P&after=-1")).status, 400);
		assert.ok(classic.indexOf("/verbindungstest/classic.js") < classic.indexOf("/mixer.min.js"));
		assert.match(classic, /verbindungstest\/page\.js/);
	});

	test("its connections can't open a mix, read or change anything", async (t) =>
	{
		const desk = await startDesk(t);
		const mixer = await startMixer(t, desk, { args: ["--simulator"] });
		const client = await connect(t, mixer, { mix: 1, query: "?run=1C" });
		client.send(levelAddress(1, 1) + "/?");
		client.send(levelAddress(1, 1), [-3]);
		await wait(300);
		//the name of the snapshot goes to every connection, it may still have been on its way
		assert.deepEqual(client.messages.filter(({ address }) => address !== "/SnapshotName"), []);
		assert.deepEqual(desk.changes, []);
		assert.match(mixer.output, /Refused message from browser \(connection test\)/);
	});
});

describe("version of page and server", { concurrency: true }, () =>
{
	const versionOf = (html) => /<meta name="version" content="(.*?)">/.exec(html)[1];

	test("both are the same, until the files change while the server is running", async (t) =>
	{
		const mixer = await startMixer(t, await startDesk(t), { args: ["--simulator"] });
		const { config } = await connect(t, mixer);
		const load = async (url) => versionOf(await (await fetch(mixer.url + url)).text());
		assert.match(config.version, /^[0-9a-f]{12}$/);
		assert.equal(await load("/"), config.version);
		assert.equal(await load("/index.html"), config.version);
		fs.appendFileSync(path.join(mixer.dir, "web", "app", "main.js"), "\n//update");
		assert.notEqual(await load("/"), config.version);
		assert.match(mixer.output, /Please restart it/);
		assert.equal((await fetch(mixer.url + PAGE)).status, 503);
	});

	test("a page of another version is loaded again once, then it asks to restart the server", async () =>
	{
		const { checkVersion } = await import("../web/app/version.js");
		const stored = {};
		let reloads = 0, content = "new";
		globalThis.document = { querySelector: () => ({ content }) };
		globalThis.location = { reload: () => { reloads++; } };
		globalThis.sessionStorage = { getItem: (key) => stored[key] ?? null, setItem: (key, value) => { stored[key] = value; } };
		assert.equal(checkVersion("new"), "ok");
		assert.equal(checkVersion("old"), "reloading");
		assert.equal(checkVersion("old"), "restartServer");
		assert.equal(checkVersion("new"), "ok", "after restarting the server");
		assert.equal(checkVersion(undefined), "reloading", "a server that doesn't know versions");
		assert.equal(checkVersion(undefined), "restartServer");
		assert.equal(reloads, 2);
		content = "";
		assert.equal(checkVersion(undefined), "reloading", "an old server delivers the page without a version");
		assert.equal(checkVersion(undefined), "restartServer");
		globalThis.sessionStorage = { getItem() { throw new Error(); } };
		assert.equal(checkVersion("x"), "restartServer", "never loads itself forever");
	});
});
