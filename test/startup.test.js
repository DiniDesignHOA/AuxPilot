"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { waitFor, startDesk, startMixer } = require("./helpers/harness.js");

describe("starting while another webmixer is running", { concurrency: true }, () =>
{
	test("reports that it is ready once it really is", async (t) =>
	{
		const mixer = await startMixer(t, await startDesk(t));
		assert.equal(mixer.output.split("Web Server Ready").length, 2);
		assert.equal((await fetch(mixer.url)).status, 200);
	});

	test("says how to end the old one, not that it is ready", async (t) =>
	{
		const desk = await startDesk(t);
		const old = await startMixer(t, desk);
		const mixer = await startMixer(t, desk, { config: { server: { port: old.httpPort } }, waitUntilReady: false });
		await waitFor(() => mixer.exited, "the end of the second webmixer");
		assert.match(mixer.output, new RegExp(`port ${old.httpPort} is already in use by `));
		assert.match(mixer.output, /It may be an older AuxPilot.*Ctrl\+C/);
		assert.doesNotMatch(mixer.output, /Web Server Ready/);
		assert.equal((await fetch(old.url)).status, 200, "the old one isn't harmed");
	});

	test("a missing folder config is created, one that can't be written to is reported in plain words", async (t) =>
	{
		const desk = await startDesk(t);
		//the standard port 80 may be in use here, so another one is set while loading
		const env = { NODE_OPTIONS: `--require ${JSON.stringify(path.join(__dirname, "helpers", "freePorts.js")).replaceAll("\\\\", "/")}` };
		for(const [noConfig, isFine] of [[true, true], ["blocked", false]])
		{
			const mixer = await startMixer(t, desk, { noConfig, env, waitUntilReady: false });
			await waitFor(() => mixer.output.includes("listens on test port "), "the web server");
			const url = `http://127.0.0.1:${/listens on test port (\d+)/.exec(mixer.output)[1]}`;
			assert.equal((await fetch(url)).status, 200);
			const { problems } = await (await fetch(url + "/admin/overview")).json();
			assert.equal(fs.statSync(path.join(mixer.dir, "config")).isDirectory(), isFine);
			assert.deepEqual(problems.length, isFine ? 0 : 1);
			if(isFine)
			{
				assert.deepEqual(fs.readdirSync(path.join(mixer.dir, "config")), [], "nothing is left over from the check");
				continue;
			}
			assert.match(problems[0], /AuxPilot can’t save anything in the folder config/);
			assert.match(mixer.output, /can’t save anything in the folder config/);
			const refused = await fetch(url + "/api/presets/save-current-state", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Show" }) });
			assert.equal(refused.status, 500);
			assert.match((await refused.json()).message, /can’t save/);
		}
	});

	test("the same for the OSC port", async (t) =>
	{
		const desk = await startDesk(t);
		const old = await startMixer(t, desk);
		const mixer = await startMixer(t, desk, { config: { osc: { port: old.oscPort } }, waitUntilReady: false });
		await waitFor(() => mixer.exited, "the end of the second webmixer");
		assert.match(mixer.output, new RegExp(`OSC port ${old.oscPort} is already in use by `));
		assert.match(mixer.output, /offline software of a console.*start-offline-editor\.cmd/);
	});
});
