"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { waitFor, startDesk, startMixer, connect } = require("./helpers/harness.js");

const MANAGER = JSON.stringify(path.join(__dirname, "..", "lib", "config", "configManager.js"));
const STATE = { uuid: "", name: "Default", sessionName: "", auxes: [{ enabled: true, colour: "#112233", icon: "" }], channels: [] };

/** a folder with these files in config, text is written as it is */
function createFolder(t, files)
{
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "webmixer-test-"));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
	fs.mkdirSync(path.join(dir, "config"));
	for(const [name, content] of Object.entries(files))
	{
		fs.writeFileSync(path.join(dir, "config", name), typeof content === "string" ? content : JSON.stringify(content));
	}
	return {
		dir,
		list: () => fs.readdirSync(path.join(dir, "config")).sort(),
		read: (name) => fs.readFileSync(path.join(dir, "config", name), "utf-8"),
		/** run code with the config manager in this folder */
		run: (code) => spawnSync(process.execPath, ["-e", `const fs = require("fs"), manager = require(${MANAGER}); ${code}`], { cwd: dir, encoding: "utf-8" })
	};
}

const isBackup = (name) => /^backup-\d{4}-\d\d-\d\d$/.test(name);
const save = (mixer) => fetch(mixer.url + "/api/presets/save-current-state", {
	method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Show" })
});
const adminForm = (mixer, desk) => new URLSearchParams({
	server_port: mixer.httpPort, osc_port: mixer.oscPort, desk_ip: "127.0.0.1", desk_port: desk.port, debug: "debug"
});

describe("saving settings", { concurrency: true }, () =>
{
	test("a power failure at any moment leaves the old or the new file, never half of one", (t) =>
	{
		const next = { ...STATE, name: "New", channels: Array.from({ length: 48 }, () => ({ enabled: true })) };
		const failures = [
			//half of the text is written, then the computer is gone
			"const write = fs.writeFileSync; fs.writeFileSync = (file, data) => { write(file, String(data).slice(0, 100)); process.exit(9); };",
			"fs.fsyncSync = () => process.exit(9);",
			"fs.renameSync = () => process.exit(9);",
			"const rename = fs.renameSync; fs.renameSync = (...args) => { rename(...args); process.exit(9); };"
		];
		for(const [index, failure] of failures.entries())
		{
			const folder = createFolder(t, { "state.json": STATE });
			assert.equal(folder.run("manager.prepareFiles();").status, 0);
			assert.equal(folder.run(`${failure} manager.saveCurrentState(${JSON.stringify(next)});`).status, 9);
			assert.deepEqual(JSON.parse(folder.read("state.json")), index == 3 ? next : STATE, failure);

			//what is left over doesn't matter for the next time
			assert.equal(folder.run(`manager.saveCurrentState(${JSON.stringify(next)});`).status, 0);
			assert.deepEqual(JSON.parse(folder.read("state.json")), next);
			assert.ok(!folder.list().some((name) => name.endsWith(".tmp")));
		}
	});

	test("the existing files are copied once, byte by byte, before anything changes", async (t) =>
	{
		const mixer = await startMixer(t, await startDesk(t), { state: STATE, mixes: { mixes: { 1: { maxLevel: 0 } } } });
		const config = path.join(mixer.dir, "config");
		const [folder, ...others] = fs.readdirSync(config).filter(isBackup);
		assert.equal(others.length, 0);
		assert.deepEqual(fs.readdirSync(path.join(config, folder)).sort(), ["global.json", "mixes.json", "state.json"]);
		assert.match(mixer.output, new RegExp(`Copied the existing settings to ".*${folder}"`));
		const copy = (name) => fs.readFileSync(path.join(config, folder, name), "utf-8");
		assert.equal(copy("state.json"), fs.readFileSync(path.join(config, "state.json"), "utf-8"));

		assert.equal((await save(mixer)).status, 201);
		assert.deepEqual(JSON.parse(copy("state.json")), STATE);
		assert.equal(fs.readdirSync(config).filter(isBackup).length, 1);
		assert.ok(!fs.existsSync(path.join(config, folder, "presets.json")), "the copy isn't changed any more");
	});

	test("a new installation has nothing to copy", (t) =>
	{
		const folder = createFolder(t, {});
		assert.equal(folder.run(`manager.prepareFiles(); manager.saveCurrentState(${JSON.stringify(STATE)});`).status, 0);
		assert.deepEqual(folder.list(), ["state.json"]);
	});

	test("without a copy nothing is changed, and it says so. Later it works again", (t) =>
	{
		const folder = createFolder(t, { "state.json": STATE, "global.json": {} });
		const saveNew = `manager.saveCurrentState(${JSON.stringify({ ...STATE, name: "New" })});`;
		for(const failure of ["fs.mkdirSync = () => { throw Object.assign(new Error(), { code: 'ENOSPC' }); };", "fs.renameSync = () => { throw Object.assign(new Error(), { code: 'EIO' }); };"])
		{
			const { status, stderr } = folder.run(`${failure} manager.prepareFiles(); ${saveNew}`);
			assert.equal(status, 1);
			assert.match(stderr, /\[ERROR\] Backing up the existing settings didn’t work/);
			assert.deepEqual(JSON.parse(folder.read("state.json")), STATE);
			assert.ok(!folder.list().some(isBackup));
		}
		assert.equal(folder.run(saveNew).status, 0);
		assert.equal(JSON.parse(folder.read("state.json")).name, "New");
		const backup = folder.list().find(isBackup);
		assert.deepEqual(JSON.parse(folder.read(`${backup}/state.json`)), STATE);
	});

	test("damaged files: webmixer starts, says so and overwrites nothing", async (t) =>
	{
		const desk = await startDesk(t);
		for(const [file, content] of [["state.json", '{"auxes": [{"ena'], ["state.json", ""], ["state.json", '{"auxes": 5}'], ["presets.json", '[{"uuid": "1"'], ["presets.json", "{}"]])
		{
			const mixer = await startMixer(t, desk, { damage: { [file]: content } });
			assert.match(mixer.output, new RegExp(`\\[ERROR\\] The file config/${file.replace(".", "\\.")} is damaged`));
			const read = () => fs.readFileSync(path.join(mixer.dir, "config", file), "utf-8");

			const answer = await fetch(mixer.url + "/admin", { method: "POST", body: adminForm(mixer, desk) });
			assert.equal(answer.status, 500);
			assert.match(await answer.text(), /beschädigt/);
			assert.equal(mixer.readConfig("global.json").debug, false, "the other file isn't changed either");
			assert.equal((await (await fetch(mixer.url + "/config")).json()).debug, false);
			const preset = await save(mixer);
			assert.equal(preset.status, 500);
			assert.match((await preset.json()).message, /beschädigt/);
			assert.equal(read(), content);

			//musicians get nothing that the damaged file might have forbidden
			assert.equal((await connect(t, mixer)).config.aux.length, file == "state.json" ? 0 : 3);
		}
	});

	test("a damaged global.json is kept, too", (t) =>
	{
		for(const content of ['{"server"', "{}", "null"])
		{
			const folder = createFolder(t, { "global.json": content });
			const { status, stderr } = folder.run("const config = manager.getGlobalConfigOrDefault(); manager.prepareFiles(); if(config.server.port !== 80) process.exit(5); manager.saveConnection({ config });");
			assert.equal(status, 1);
			assert.match(stderr, /config\/global\.json is damaged/);
			assert.equal(folder.read("global.json"), content);
		}
	});

	test("a damaged mixes.json stops the start in plain words, because of the level limits", async (t) =>
	{
		const mixer = await startMixer(t, await startDesk(t), { damage: { "mixes.json": '{"mixes": {"1"' }, waitUntilReady: false });
		await waitFor(() => mixer.exited, "the end");
		assert.match(mixer.output, /config\/mixes\.json is damaged/);
		assert.equal(fs.readFileSync(path.join(mixer.dir, "config", "mixes.json"), "utf-8"), '{"mixes": {"1"');
		assert.equal(fs.readdirSync(path.join(mixer.dir, "config")).some(isBackup), false);
	});
});
