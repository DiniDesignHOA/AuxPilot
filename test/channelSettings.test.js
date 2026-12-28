"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { startDesk, startMixer, connect } = require("./helpers/harness.js");

test("colour and stereo come from mixes.json, without them a channel is mono", async (t) =>
{
	const channels = { 1: { name: "Kick", colour: "#86CB97" }, 2: { name: "Old name", stereo: true, colour: "#6FBDE8" } };
	const mixer = await startMixer(t, await startDesk(t), { mixes: { mixes: {}, channels } });
	const { config } = await connect(t, mixer);
	assert.deepEqual(config.channels.map(({ colour, stereo }) => [colour, stereo]), [["#86CB97", false], ["#6FBDE8", true], ["", false], ["", false]]);
	assert.notEqual(config.channels[1].label, "Old name", "the name on the desk is different now, still nothing changes by itself");
	assert.deepEqual(mixer.readConfig("mixes.json"), { mixes: {}, language: "de", channels });
});

test("broken settings of a channel are ignored, the level limits still apply", async (t) =>
{
	const mixer = await startMixer(t, await startDesk(t), {
		mixes: { mixes: { 1: { maxLevel: -5 } }, channels: { 1: { colour: "#000000" }, 2: { stereo: "yes" }, 3: null, 4: { stereo: true } } }
	});
	const { config } = await connect(t, mixer);
	assert.deepEqual(config.channels.map(({ colour, stereo }) => [colour, stereo]), [["", false], ["", false], ["", false], ["", true]]);
	assert.equal(config.aux[0].maxLevel, -5);
	assert.match(mixer.output, /ignoring the settings of channel 1/);
});

test("saving keeps everything else in the file", (t) =>
{
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "webmixer-test-"));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	fs.mkdirSync(path.join(dir, "config"));
	const file = path.join(dir, "config", "mixes.json");
	fs.writeFileSync(file, JSON.stringify({ mixes: { 1: { maxLevel: 5 } }, channels: { 7: { name: "Synth", stereo: true } } }));
	const manager = JSON.stringify(path.join(__dirname, "..", "lib", "config", "configManager.js"));
	execFileSync(process.execPath, ["-e", `require(${manager}).saveChannelSettings({ auxes: [], channels: [] }, { 5: { name: "Overhead", stereo: true, colour: "#E3AC62" } })`], { cwd: dir });
	assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf-8")), {
		mixes: { 1: { maxLevel: 5 } },
		channels: { 5: { name: "Overhead", colour: "#E3AC62", stereo: true }, 7: { name: "Synth", stereo: true } }
	});
});
