"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { waitFor, startDesk, startMixer, connect, levelAddress } = require("./helpers/harness.js");

const PANEL = path.join(__dirname, "..", "admin", "panel");
const STATE = {
	uuid: "", name: "Default", sessionName: "", channels: [],
	auxes: [{ enabled: true, colour: "#112233", icon: "" }, { enabled: false, colour: "#445566", icon: "" }, { enabled: true, colour: "#778899", icon: "" }]
};
const read = async (mixer) => (await fetch(mixer.url + "/admin/overview")).json();

async function readUntil(mixer, check, timeout = 15000)
{
	const end = Date.now() + timeout;
	for(;;)
	{
		const overview = await read(mixer);
		if(check(overview))
		{
			return overview;
		}
		assert.ok(Date.now() < end, `still ${JSON.stringify(overview)}`);
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

describe("overview of the admin area", { concurrency: true }, () =>
{
	test("shows existing settings as they are, and changes nothing at the desk", async (t) =>
	{
		const desk = await startDesk(t);
		const mixer = await startMixer(t, desk, { state: STATE, mixes: { mixes: { 3: { type: "wedge" } } } });
		const overview = await read(mixer);
		assert.equal(overview.desk, "ready");
		assert.equal(overview.passwordSet, false);
		assert.deepEqual(overview.problems, []);
		assert.deepEqual(overview.addresses.map(({ address }) => address), [`127.0.0.1:${mixer.httpPort}`]);
		assert.deepEqual(overview.missingCards, []);
		assert.equal(overview.isOnlyHere, true);
		assert.deepEqual(overview.mixes.map(({ number, isReleased, type, stereo, colour, devices }) => [number, isReleased, type, stereo, colour, devices]), [
			[1, true, "in-ear", false, "#112233", 0], [2, false, "in-ear", false, "#445566", 0], [3, true, "wedge", true, "#778899", 0]
		]);
		assert.ok(overview.mixes.every((mix) => mix.name));
		assert.deepEqual(desk.changes, []);
		assert.deepEqual(mixer.readConfig("state.json"), STATE);
	});

	test("counts devices, not connections", async (t) =>
	{
		const mixer = await startMixer(t, await startDesk(t), { state: STATE });
		const device = (letter, page) => `?device=${letter.repeat(16)}&page=${page.repeat(16)}`;
		await connect(t, mixer, { mix: 1, query: device("a", "1") });
		await connect(t, mixer, { mix: 1, query: device("a", "2") }); //a second tab
		const second = await connect(t, mixer, { mix: 1, query: device("b", "3") });
		await connect(t, mixer, { mix: 3 }); //an older page has no names
		await connect(t, mixer, { query: device("c", "4") }); //still choosing
		await connect(t, mixer, { mix: 2 }); //not released
		await (await connect(t, mixer, { admin: true })).openMix(1);
		const { mixes, devices } = await readUntil(mixer, (overview) => overview.devices === 3);
		assert.deepEqual(mixes.map((mix) => mix.devices), [2, 0, 1]);
		assert.equal(devices, 3);
		second.disconnect();
		assert.deepEqual((await readUntil(mixer, (overview) => overview.devices === 2)).mixes.map((mix) => mix.devices), [1, 0, 1]);
	});

	test("tells when the desk is gone, when it is back, and when none is set", async (t) =>
	{
		const desk = await startDesk(t);
		const mixer = await startMixer(t, desk, { state: STATE });
		desk.command("offline");
		assert.deepEqual((await readUntil(mixer, ({ desk }) => desk === "missing")).mixes, [], "old values aren't shown as if they were true");
		desk.command("online");
		assert.equal((await readUntil(mixer, ({ desk }) => desk === "ready")).mixes.length, 3);

		const empty = await startMixer(t, desk, { config: { desk: { ip: "", port: 9000 } }, waitUntilReady: false });
		await waitFor(() => /Web Server Ready/.test(empty.output), "the web server");
		assert.equal((await read(empty)).desk, "unset");
		assert.equal((await fetch(empty.url + "/admin")).status, 200);
	});

	test("names damaged files", async (t) =>
	{
		const mixer = await startMixer(t, await startDesk(t), { damage: { "presets.json": "[{" } });
		const { problems } = await read(mixer);
		assert.match(problems[0], /config\/presets\.json ist beschädigt/);
	});

	test("the page is complete, comes without the internet, and all its parts are loaded first", async (t) =>
	{
		const mixer = await startMixer(t, await startDesk(t));
		const page = await (await fetch(mixer.url + "/admin")).text();
		assert.equal(/name="version" content="(\w+)"/.exec(page)[1], (await read(mixer)).version);
		const preloaded = [...page.matchAll(/modulepreload" href="([^"]+)"/g)].map((match) => match[1]);
		for(const [, file] of page.matchAll(/(?:src|href)="(\/[^"]+)"/g))
		{
			assert.equal((await fetch(mixer.url + file)).status, 200, file);
		}
		for(const file of fs.readdirSync(PANEL))
		{
			const source = fs.readFileSync(path.join(PANEL, file), "utf-8");
			assert.doesNotMatch(source, /https?:\/\//, file);
			for(const [, name] of source.matchAll(/^import .* from "([^"]+)"/gm))
			{
				assert.ok(preloaded.includes(name), `${name} in ${file}`);
			}
		}
	});

	test("the old admin area shows names without sending them, everything else still works", async (t) =>
	{
		const desk = await startDesk(t);
		const mixer = await startMixer(t, desk, { state: STATE });
		assert.match(await (await fetch(mixer.url + "/classic/admin")).text(), /action="\/classic\/admin"/);
		const saved = await fetch(mixer.url + "/classic/admin", { method: "POST", body: new URLSearchParams([
			["server_port", mixer.httpPort], ["osc_port", mixer.oscPort], ["desk_ip", "127.0.0.1"], ["desk_port", desk.port],
			...[false, true, true].flatMap((enabled) => [["auxEnabled[]", enabled], ["auxColour[]", "#112233"], ["auxIcon[]", ""], ["auxName[]", "Other"]]),
			...[1, 2, 3, 4].map((channel) => ["channelName[]", `Other ${channel}`])
		]) });
		assert.equal(saved.status, 200);
		assert.deepEqual((await read(mixer)).mixes.map((mix) => mix.isReleased), [false, true, true]);
		const client = await connect(t, mixer, { mix: 2 });
		await client.load(levelAddress(1, 2)); //whatever was sent before has arrived by now
		assert.deepEqual(desk.changes, []);
		assert.ok(client.config.channels.every((channel) => !channel.label.startsWith("Other")));
	});
});
