"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { waitFor, startDesk, freeTcpPort, freeUdpPort } = require("./helpers/harness.js");
const { isInstalled } = require("../lib/packages.js");
const { getCommand } = require("../lib/keepAwake.js");

const ROOT = path.join(__dirname, "..");
const CTRL_C = "\u0003";

/** folder => what was started in it */
const running = new Map();

/** a copy, because the start files use the settings next to them. The name has everything a folder of a download may have */
async function createCopy(t, { withPackages = true } = {})
{
	const parent = fs.mkdtempSync(path.join(os.tmpdir(), "webmixer-start-")), folder = path.join(parent, "Aux Pilot (1) ü");
	//hooks run in the order they were made, and Windows doesn't delete a folder that is in use
	t.after(async () =>
	{
		await Promise.all((running.get(folder) ?? []).map(async ({ child, exited }) => { child.kill(); await exited; }));
		await fs.promises.rm(parent, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
	});
	for(const name of ["index.js", "lib", "web", "admin", "tools", "plugins", "package.json", "package-lock.json"])
	{
		//not cpSync: on Windows, Node.js 22 copies folders to the wrong place when the name of the target has an "ü"
		await fs.promises.cp(path.join(ROOT, name), path.join(folder, name), { recursive: true });
	}
	withPackages && fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(folder, "node_modules"), "junction");
	return folder;
}

/** without a terminal it doesn't ask for a password */
function start(folder, args = [], env = {})
{
	const { ADMIN_PASSWORD, BIND_ADDRESS, ...clean } = process.env;
	const child = spawn(process.execPath, [path.join("tools", "start.js"), ...args], { cwd: folder, env: { ...clean, ...env } });
	const run = { child, output: "", code: undefined, press: (key) => child.stdin.write(key) };
	child.stdout.on("data", (data) => { run.output += data; });
	child.stderr.on("data", (data) => { run.output += data; });
	run.exited = new Promise((resolve) =>
	{
		child.on("exit", (code) => { run.code = code; resolve(); });
		//it didn't even start. Without this the test would wait for its end for ever
		child.on("error", (err) => { run.output += err.message; run.code = null; resolve(); });
	});
	running.set(folder, [...running.get(folder) ?? [], run]);
	return run;
}

const isOpen = (url) => fetch(url).then(({ status }) => status === 200, () => false);
const writeSettings = async (folder, desk) =>
{
	const port = await freeTcpPort();
	fs.mkdirSync(path.join(folder, "config"), { recursive: true });
	fs.writeFileSync(path.join(folder, "config", "global.json"), JSON.stringify({ debug: false, server: { port }, osc: { port: await freeUdpPort() }, desk: { ip: "127.0.0.1", port: desk }, externalDevices: [] }));
	return `http://127.0.0.1:${port}`;
};

describe("the start files", { concurrency: 3 }, () =>
{
	test("shows the address, and Ctrl+C ends everything", async (t) =>
	{
		const folder = await createCopy(t), desk = await startDesk(t), url = await writeSettings(folder, desk.port);
		const run = start(folder);
		await waitFor(() => run.output.includes("ready to use"), () => `AuxPilot. Output:\n${run.output}`, 60000);
		assert.match(run.output, /MUSICIANS OPEN THIS ADDRESS:/);
		assert.ok(run.output.includes(`http://localhost:${new URL(url).port}/admin  (on this computer)`));
		assert.ok(await isOpen(url));
		assert.deepEqual(desk.changes, []);
		run.press(CTRL_C);
		await waitFor(() => run.code !== undefined, "the end");
		assert.equal(run.code, 0);
		assert.match(run.output, /AuxPilot has stopped/);
		assert.equal(await isOpen(url), false);
	});

	test("when the window is closed, AuxPilot ends as well", async (t) =>
	{
		const folder = await createCopy(t), desk = await startDesk(t), url = await writeSettings(folder, desk.port);
		const run = start(folder);
		await waitFor(() => isOpen(url), () => `the page. Output:\n${run.output}`, 60000);
		run.child.kill("SIGKILL");
		await waitFor(async () => !await isOpen(url), "the end of the server");
	});

	test("the demo works at once, with its own settings", async (t) =>
	{
		const folder = await createCopy(t), demo = path.join(folder, "demo");
		const url = await writeSettings(demo, await freeUdpPort());
		const run = start(folder, ["--demo"]);
		await waitFor(() => run.output.includes("ready to use"), () => `the demo. Output:\n${run.output}`, 60000);
		const { mixes, desk, isSimulator } = await (await fetch(url + "/admin/overview")).json();
		assert.deepEqual([desk, isSimulator, mixes.length, mixes.every(({ isReleased }) => isReleased)], ["ready", true, 12, true]);
		assert.equal(fs.existsSync(path.join(folder, "config")), false, "the real settings aren't touched");
		assert.match(run.output, /not for a show/);
		run.press(CTRL_C);
		await waitFor(() => run.code !== undefined, "the end");
		assert.equal(run.code, 0);
	});

	test("the demo never talks to another computer", async (t) =>
	{
		const folder = await createCopy(t), demo = path.join(folder, "demo");
		await writeSettings(demo, 9000);
		const file = path.join(demo, "config", "global.json"), settings = JSON.parse(fs.readFileSync(file, "utf-8"));
		fs.writeFileSync(file, JSON.stringify({ ...settings, desk: { ip: "10.255.255.1", port: 9000 } }));
		const run = start(folder, ["--demo"]);
		await waitFor(() => run.code !== undefined, () => `the end. Output:\n${run.output}`, 60000);
		assert.equal(run.code, 1);
		assert.match(run.output, /10\.255\.255\.1 is not this computer, so nothing is started/);
	});

	test("a port that is in use: it says so and doesn't pretend to run", async (t) =>
	{
		const folder = await createCopy(t), desk = await startDesk(t), url = await writeSettings(folder, desk.port);
		const first = start(folder);
		await waitFor(() => isOpen(url), () => `the page. Output:\n${first.output}`, 60000);
		const second = start(folder);
		await waitFor(() => second.code !== undefined, () => `the end. Output:\n${second.output}`, 60000);
		assert.equal(second.code, 1);
		assert.match(second.output, /already in use[\s\S]*AuxPilot has ended by itself/);
		assert.doesNotMatch(second.output, /MUSICIANS OPEN/);
	});

	test("without internet at the first start it says what to do", async (t) =>
	{
		const folder = await createCopy(t, { withPackages: false });
		const run = start(folder, [], { npm_config_registry: "http://127.0.0.1:9/", npm_config_fetch_retries: "0", npm_config_cache: path.join(folder, "cache"), npm_config_offline: "true" });
		await waitFor(() => run.code !== undefined, () => `the end. Output:\n${run.output}`, 90000);
		assert.equal(run.code, 1);
		assert.match(run.output, /only the first time[\s\S]*The download didn't work\. Is this computer connected to the internet\?/);
	});

	test("packages that are missing, incomplete or outdated are noticed", async (t) =>
	{
		const folder = await createCopy(t, { withPackages: false });
		assert.equal(isInstalled(ROOT), true);
		assert.equal(isInstalled(folder), false);
		const packages = { "": {}, "node_modules/a": { resolved: "a-1" }, "node_modules/b": { resolved: "b-1", optional: true }, "node_modules/c": { resolved: "c-1", dev: true } };
		const write = (file, content) => { fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true }); fs.writeFileSync(path.join(folder, file), JSON.stringify(content)); };
		write("package-lock.json", { packages });
		write("node_modules/a/package.json", {});
		assert.equal(isInstalled(folder), false, "npm hasn't finished");
		write("node_modules/.package-lock.json", { packages: { "node_modules/a": { resolved: "a-0" } } });
		assert.equal(isInstalled(folder), false, "another version");
		write("node_modules/.package-lock.json", { packages: { "node_modules/a": { resolved: "a-1" } } });
		assert.equal(isInstalled(folder), true);
	});

	test("keeping awake is bound to AuxPilot, so nothing stays behind", () =>
	{
		assert.deepEqual(getCommand("darwin", 42), ["caffeinate", ["-i", "-w", "42"]]);
		assert.match(getCommand("win32", 42)[1].at(-1), /ReadLine/);
		assert.equal(getCommand("linux", 42), undefined);
	});
});
