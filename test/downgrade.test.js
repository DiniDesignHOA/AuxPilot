"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { startDesk, startMixer, connect, change, readAdmin, saveSettings, levelAddress } = require("./helpers/harness.js");

const ORIGINAL = "2be020e";
const ROOT = path.join(__dirname, "..");

/** unpack the original, null when its commit isn't available (shallow clone, download without git) */
function unpackOriginal(t)
{
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "webmixer-test-"));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
	try
	{
		const archive = execFileSync("git", ["archive", ORIGINAL, "index.js", "lib", "web"], { cwd: ROOT, maxBuffer: 1e8, stdio: ["ignore", "pipe", "ignore"] });
		execFileSync("tar", ["-xf", "-"], { cwd: dir, input: archive });
		//the original requires this package but never uses it, and this version doesn't install it any more
		fs.mkdirSync(path.join(dir, "lib", "node_modules", "ora"), { recursive: true });
		fs.writeFileSync(path.join(dir, "lib", "node_modules", "ora", "index.js"), "");
		return dir;
	}
	catch(err)
	{
		return null;
	}
}

test("the original reads the files written by this version, and the other way round", async (t) =>
{
	const source = unpackOriginal(t);
	if(!source)
	{
		return t.skip("the original version is not available");
	}
	const desk = await startDesk(t);
	const files = ["global.json", "state.json", "presets.json"];
	const read = (mixer) => files.map((file) => mixer.readConfig(file));

	//write all files with this version, through the admin area
	//hidden channels only come from the original, this version stores them for each mix
	const existing = { uuid: "", name: "Default", sessionName: "", auxes: [], channels: [true, false, true, true].map((enabled, i) => ({ enabled, displayOrder: i + 1, title: "", icon: "" })) };
	const current = await startMixer(t, desk, { state: existing, mixes: { mixes: { 1: { maxLevel: 0 } } } });
	assert.equal((await saveSettings(current, { devices: [{ name: "TouchOSC", address: "127.0.0.2", port: 9001, receives: true, receivesOwn: false }] })).status, 200);
	const { mixes, arrangement } = await readAdmin(current, "overview");
	for(const [mix, field, value] of [[1, "colour", "#F2909D"], [2, "colour", "#86CB97"], [1, "isReleased", true], [3, "isReleased", true]])
	{
		assert.equal((await change(current, "mixes", { action: "set", mix, field, value, before: mixes[mix - 1][field] })).status, 200);
	}
	assert.equal((await change(current, "channels", { action: "arrange", arrangement, groups: [{ name: "Drums", channels: [2, 1, 3, 4] }], own: [1, 2, 3, 4] })).status, 200);
	assert.equal((await change(current, "presets", { action: "save", name: "Show" })).status, 200);
	const written = read(current);
	await current.stop();

	//start the original with exactly these files
	const [config, state, presets] = written;
	const original = await startMixer(t, desk, { source, config, state, presets, mixes: { mixes: { 1: { maxLevel: 0 } } } });
	const client = await connect(t, original);
	assert.deepEqual(client.config.aux.map((aux) => [aux.enabled, aux.colour]), [[true, "#F2909D"], [false, "#86CB97"], [true, mixes[2].colour]]);
	assert.deepEqual(client.config.channels.map((c) => [c.enabled, c.order, c.title]), [[true, 2, ""], [false, 1, "Drums"], [true, 3, ""], [true, 4, ""]]);
	assert.equal((await (await fetch(original.url + "/config")).json()).externalDevices[0].name, "TouchOSC");
	assert.equal((await fetch(`${original.url}/api/presets/${presets[0].uuid}/load`, { method: "POST" })).status, 200);
	assert.doesNotMatch(original.output, /Uncaught|ERROR/);
	const rewritten = read(original);
	await original.stop();

	//and back again
	const again = await startMixer(t, desk, { config: rewritten[0], state: rewritten[1], presets: rewritten[2] });
	assert.deepEqual((await connect(t, again)).config.aux.map((aux) => aux.channel), [1, 3]);
	assert.equal(await (await connect(t, again, { mix: 3 })).load(levelAddress(1, 3)), -12);
});
