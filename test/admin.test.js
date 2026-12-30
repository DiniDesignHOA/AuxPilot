"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const { waitFor, startDesk, startMixer, connect, upgradeStatus, change, readAdmin, saveSettings, freeTcpPort, freeUdpPort, levelAddress } = require("./helpers/harness.js");

const STATE = {
	uuid: "", name: "Default", sessionName: "",
	auxes: [
		{ enabled: true, colour: "#112233", icon: "/images/instruments/piano.svg" },
		{ enabled: false, colour: "#445566", icon: "" },
		{ enabled: true, colour: "#778899", icon: "" }
	],
	channels: [
		{ enabled: true, displayOrder: 2, title: "", icon: "" },
		{ enabled: false, displayOrder: 1, title: "Drums", icon: "/images/instruments/snare-drum.svg" }
	]
};

test("the mixer opens at / with everything its page needs", async (t) =>
{
	const mixer = await startMixer(t, await startDesk(t));
	const response = await fetch(mixer.url + "/");
	assert.equal(response.status, 200);
	const page = await response.text();
	assert.ok(page.includes("<title>AuxPilot</title>"));
	for(const [, file] of page.matchAll(/(?:src|href)="(\/[^"]+\.\w+)"/g))
	{
		assert.equal((await fetch(mixer.url + file)).status, 200, file);
	}
	//old Safari versions keep showing the cached old page as long as this file exists
	assert.equal((await fetch(mixer.url + "/manifest.appcache")).status, 404);
});

test("the addresses of the old interface don't exist any more and change nothing", async (t) =>
{
	const preset = { ...STATE, uuid: "1", name: "Show", lastChanged: "" };
	const mixer = await startMixer(t, await startDesk(t), { presets: [preset] });
	const files = ["global.json", "state.json", "presets.json"];
	const before = files.map(mixer.readConfig);
	for(const [method, path] of [
		["GET", "/classic"], ["GET", "/classic.html"], ["GET", "/mixer.js"], ["GET", "/mixer.min.js"], ["GET", "/mixer.min.css"],
		["GET", "/classic/admin"], ["POST", "/classic/admin"], ["POST", "/admin"], ["GET", "/admin.html"], ["GET", "/admin.js"], ["GET", "/admin.css"],
		["GET", "/config"], ["GET", "/aux"], ["GET", "/channels"], ["GET", "/api/presets"], ["GET", "/api/presets/1/download"],
		["POST", "/api/presets/save-current-state"], ["POST", "/api/presets/1/load"], ["DELETE", "/api/presets/1"]
	])
	{
		const body = method === "POST" ? new URLSearchParams({ server_port: 1, osc_port: 1, desk_ip: "127.0.0.1", desk_port: 1, name: "New" }) : undefined;
		assert.equal((await fetch(mixer.url + path, { method, body })).status, 404, `${method} ${path}`);
	}
	assert.deepEqual(files.map(mixer.readConfig), before);
});

/** ask without letting fetch() clean up the path */
function rawRequest(mixer, method, path, headers = {}, localAddress)
{
	return new Promise((resolve, reject) =>
	{
		http.request({ host: "127.0.0.1", port: mixer.httpPort, method, path, headers, localAddress }, (response) =>
		{
			let body = "";
			response.on("data", (data) => { body += data; });
			response.on("end", () => resolve({ status: response.statusCode, body }));
		}).on("error", reject).end();
	});
}

const AUTHORIZATION = "Basic " + Buffer.from("admin:test-only").toString("base64");

/** every page and interface of the admin area */
const ADMIN_ROUTES = [
	["GET", "/admin"], ["POST", "/admin"], ["GET", "/admin/token"], ["GET", "/admin/overview"], ["GET", "/admin/icons"], ["POST", "/admin/mixes"], ["POST", "/admin/channels"], ["GET", "/admin/presets"], ["GET", "/admin/presets/1"], ["GET", "/admin/presets/1/download"], ["POST", "/admin/presets"], ["GET", "/admin/settings"], ["POST", "/admin/settings"], ["GET", "/admin/password"], ["GET", "/admin/panel/main.js"]
];

test("without a password other devices reach nothing of the admin area, the musicians notice nothing", async (t) =>
{
	if(process.platform == "darwin")
	{
		return t.skip("this computer has no second loopback address");
	}
	const preset = { ...STATE, uuid: "1", name: "Show", lastChanged: "" };
	const desk = await startDesk(t);
	const mixer = await startMixer(t, desk, { presets: [preset], env: { NODE_OPTIONS: `--require ${JSON.stringify(path.join(__dirname, "helpers", "otherDevice.js").replaceAll("\\", "/"))}` } });
	const other = "127.0.0.2";
	const before = ["global.json", "state.json", "presets.json"].map(mixer.readConfig);
	const { token } = JSON.parse((await rawRequest(mixer, "GET", "/admin/token")).body);

	//whatever a device says about itself doesn't help
	const claims = [{}, { host: "localhost" }, { "x-forwarded-for": "127.0.0.1" }, { "x-real-ip": "127.0.0.1", forwarded: "for=127.0.0.1", host: "127.0.0.1" }, { authorization: AUTHORIZATION }];
	for(const [method, path] of ADMIN_ROUTES)
	{
		for(const headers of claims)
		{
			const { status, body } = await rawRequest(mixer, method, path, headers, other);
			assert.equal(status, 403, `${method} ${path} ${JSON.stringify(headers)}`);
			assert.match(body, /ADMIN_PASSWORD/);
		}
		if(method == "GET")
		{
			assert.equal((await rawRequest(mixer, method, path)).status, 200, `${path} on the server itself`);
		}
	}
	assert.deepEqual(["global.json", "state.json", "presets.json"].map(mixer.readConfig), before);
	assert.equal(await upgradeStatus(t, mixer, { path: "/admin", protocols: [token], localAddress: other }), 401);
	assert.equal(await upgradeStatus(t, mixer, { path: "/admin", protocols: [token] }), 101);

	assert.equal((await rawRequest(mixer, "GET", "/", {}, other)).status, 200);
	assert.equal(await upgradeStatus(t, mixer, { localAddress: other }), 101);
	assert.doesNotMatch(mixer.output, /Uncaught/);
});

test("ADMIN_PASSWORD protects every admin page and interface", async (t) =>
{
	const preset = { ...STATE, uuid: "1", name: "Show", lastChanged: "" };
	const mixer = await startMixer(t, await startDesk(t), { env: { ADMIN_PASSWORD: "test-only" }, presets: [preset] });
	for(const [method, path] of ADMIN_ROUTES)
	{
		assert.equal((await rawRequest(mixer, method, path)).status, 401, `${method} ${path}`);
	}
	assert.equal(mixer.readConfig("presets.json").length, 1);

	for(const path of ["/admin", "/admin/overview", "/admin/token", "/admin/icons", "/admin/settings", "/admin/presets", "/admin/password", "/admin/panel/main.js"])
	{
		assert.equal((await rawRequest(mixer, "GET", path, { authorization: AUTHORIZATION })).status, 200, path);
	}
	assert.equal((await fetch(mixer.url + "/")).status, 200);
});

test("unusual spellings do not get around the password", async (t) =>
{
	const mixer = await startMixer(t, await startDesk(t), { env: { ADMIN_PASSWORD: "test-only" } });
	const paths = [
		"/ADMIN", "/%61dmin", "//admin", "/./admin", "/images/../admin", "/images/..%2fadmin", "/admin/", "/admin.", "/admin::$DATA", "/admin?x", "/admin;x",
		"/Admin/Overview", "/admin/%6fverview", "/admin//overview", "/admin/overview/", "/ADMIN/settings", "/%61dmin/settings", "/admin/x/../settings", "/admin/Token", "/admin//panel/main.js", "/admin/PANEL/main.js",
		"/../admin/panel/index.html", "/..%2fadmin%2fpanel%2findex.html", "/..%5cadmin%5cpanel%5cindex.html", "/app/..%2f..%2fadmin/noPassword.html",
		"/admin.html", "/config", "/Config", "//config", "/config/global.json", "/..%2fconfig%2fglobal.json", "/API/presets"
	];
	for(const path of paths)
	{
		const { status, body } = await rawRequest(mixer, "GET", path);
		assert.ok(status >= 400, `${path} answered ${status}`);
		assert.doesNotMatch(body, /"desk"|deskAddress|"token"|modulepreload/, path);
	}
});

test("the admin WebSocket needs the token, with and without a password", async (t) =>
{
	const desk = await startDesk(t);
	for(const env of [{}, { ADMIN_PASSWORD: "test-only" }])
	{
		const mixer = await startMixer(t, desk, { env });
		assert.equal(await upgradeStatus(t, mixer, { path: "/admin" }), 401);
		assert.equal(await upgradeStatus(t, mixer, { path: "/admin", protocols: ["wrong"] }), 401);
		assert.equal(await upgradeStatus(t, mixer, { path: "/admin?token=wrong" }), 401);
		const { token } = JSON.parse((await rawRequest(mixer, "GET", "/admin/token", { authorization: AUTHORIZATION })).body);
		assert.equal(await upgradeStatus(t, mixer, { path: "/admin", protocols: [token] }), 101);
	}
});

test("other websites can neither change settings nor connect", async (t) =>
{
	const desk = await startDesk(t);
	const mixer = await startMixer(t, desk);
	const origin = "http://evil.example";
	const post = (headers) => saveSettings(mixer, { debug: true }, headers);

	assert.equal((await post({ origin })).status, 403);
	assert.equal(mixer.readConfig("global.json").debug, false);
	assert.equal((await post({ origin: mixer.url })).status, 200);
	assert.equal(mixer.readConfig("global.json").debug, true);

	assert.equal(await upgradeStatus(t, mixer, { headers: { origin } }), 403);
	assert.equal(await upgradeStatus(t, mixer, { headers: { origin: mixer.url } }), 101);
});

test("a missing password is reported to the admin page and in the log", async (t) =>
{
	const desk = await startDesk(t);
	const open = await startMixer(t, desk);
	assert.equal((await readAdmin(open, "overview")).passwordSet, false);
	assert.match(open.output, /admin area is not protected/);

	const closed = await startMixer(t, desk, { env: { ADMIN_PASSWORD: "test-only" } });
	assert.equal((await readAdmin(closed, "overview")).passwordSet, true);
	assert.doesNotMatch(closed.output, /not protected|test-only/);
});

test("the selection saved in state.json is used", async (t) =>
{
	const mixer = await startMixer(t, await startDesk(t), { state: STATE });
	const { config } = await connect(t, mixer, { admin: true });
	assert.deepEqual(config.aux.map(({ enabled, colour, icon }) => ({ enabled, colour, icon })), STATE.auxes);
	assert.deepEqual(
		config.channels.slice(0, 2).map(({ enabled, order, title, icon }) => ({ enabled, displayOrder: order, title, icon })),
		STATE.channels
	);
	const { mixes } = await readAdmin(mixer, "overview");
	assert.deepEqual(mixes.map(({ isReleased, channels }) => [isReleased, channels]), [true, false, true].map((isReleased) => [isReleased, [1, 3, 4]]));
});

test("saving in the admin area keeps the file formats, also with 48 channels", async (t) =>
{
	const desk = await startDesk(t, { channels: 48, auxes: 3 });
	const mixer = await startMixer(t, desk);
	const client = await connect(t, mixer, { mix: 1 });
	const channels = Array.from({ length: 48 }, (_, i) => i + 1);

	assert.equal((await saveSettings(mixer, { devices: [{ name: "TouchOSC", address: "127.0.0.2", port: 9001, receives: true, receivesOwn: false }] })).status, 200);
	const saved = mixer.readConfig("global.json");
	assert.deepEqual(Object.keys(saved).sort(), ["debug", "desk", "externalDevices", "osc", "server"]);
	assert.equal(saved.desk.ip, "127.0.0.1");
	assert.deepEqual(saved.externalDevices, [{ broadcast: true, name: "TouchOSC", ip: "127.0.0.2", port: 9001, loopback: false }]);

	const { mixes, arrangement } = await readAdmin(mixer, "overview");
	assert.equal((await change(mixer, "mixes", { action: "set", mix: 1, field: "colour", value: "#86CB97", before: mixes[0].colour })).status, 200);
	assert.equal((await change(mixer, "mixes", { action: "set", mix: 2, field: "isReleased", value: false, before: true })).status, 200);
	const groups = [{ name: "Drums", channels: [2, 1] }, { name: "Others", channels: channels.slice(2) }];
	assert.equal((await change(mixer, "channels", { action: "arrange", arrangement, groups, own: channels })).status, 200);
	const state = mixer.readConfig("state.json");
	assert.deepEqual(state.auxes.slice(0, 3), [{ enabled: true, colour: "#86CB97", icon: "" }, { enabled: false, colour: "#993333", icon: "" }, { enabled: true, colour: "#993333", icon: "" }]);
	assert.deepEqual(state.channels.map(({ enabled, displayOrder, title, icon }) => [enabled, displayOrder, title, icon]),
		channels.map((channel) => [true, channel < 3 ? 3 - channel : channel, { 2: "Drums", 3: "Others" }[channel] ?? "", ""]));
	assert.ok(state.channels.every((channel) => Object.keys(channel).length === 4));

	//musicians get it at once, and nothing goes to the desk
	await waitFor(() => client.config.channels[1]?.title === "Drums", "the new settings");
	await client.load(levelAddress(1, 1));
	await new Promise((resolve) => setTimeout(resolve, 300));
	assert.deepEqual(desk.changes, []);
});

test("presets can be saved, listed, loaded, downloaded and deleted", async (t) =>
{
	const existing = { ...STATE, uuid: "11111111-1111-4111-8111-111111111111", name: "Old show", lastChanged: "2025-01-01T00:00:00.000Z" };
	const mixer = await startMixer(t, await startDesk(t), { presets: [existing] });
	const save = (name) => change(mixer, "presets", { action: "save", name });
	const remove = () => change(mixer, "presets", { action: "delete", uuid: existing.uuid });

	assert.deepEqual((await readAdmin(mixer, "presets")).map(({ uuid, name, savedAt }) => ({ uuid, name, savedAt })), [{ uuid: existing.uuid, name: existing.name, savedAt: existing.lastChanged }]);

	const { key } = await readAdmin(mixer, `presets/${existing.uuid}`);
	assert.equal((await change(mixer, "presets", { action: "load", uuid: existing.uuid, key, devices: 0, losing: 0, onlyFitting: true })).status, 200);
	assert.deepEqual(mixer.readConfig("state.json").auxes.slice(0, 3), STATE.auxes);
	assert.deepEqual((await connect(t, mixer)).config.aux.map((aux) => aux.channel), [1, 3]);

	assert.equal((await save("New show")).status, 200);
	assert.equal((await save("New show")).status, 409);
	assert.equal((await save(" ")).status, 400);
	//what was set before loading is kept
	assert.deepEqual(mixer.readConfig("presets.json").map((preset) => preset.name), ["Old show", "Vor dem Laden", "New show"]);
	const [, backup, saved] = mixer.readConfig("presets.json");
	assert.equal(backup.auxes.every((aux) => aux.enabled), true);
	assert.deepEqual(Object.keys(mixer.readConfig("mixes.json").presets), [backup.uuid, saved.uuid]);
	assert.deepEqual(Object.keys(saved).sort(), ["auxes", "channels", "lastChanged", "name", "sessionName", "uuid"]);
	assert.deepEqual(saved.channels.slice(0, 2), STATE.channels);

	assert.match(JSON.stringify(await readAdmin(mixer, `presets/${existing.uuid}/download`)), /Old show/);
	assert.equal((await remove()).status, 200);
	assert.equal((await remove()).status, 404);
	assert.deepEqual(mixer.readConfig("presets.json").map((preset) => preset.name), ["Vor dem Laden", "New show"]);
});

test("changing both ports in the admin area keeps everything working", async (t) =>
{
	const desk = await startDesk(t);
	const mixer = await startMixer(t, desk, { env: { ADMIN_PASSWORD: "test-only" } });
	const old = await connect(t, mixer);
	const [httpPort, oscPort] = [await freeTcpPort(), await freeUdpPort()];
	assert.equal((await saveSettings(mixer, { webPort: httpPort, oscPort })).newWebPort, httpPort);
	await waitFor(() => old.closed, "the old connection to close");
	await mixer.ready(2); //another OSC port is another connection, so everything is read again

	const moved = { ...mixer, httpPort, oscPort, url: `http://127.0.0.1:${httpPort}` };
	assert.equal((await rawRequest(moved, "GET", "/admin/settings")).status, 401);
	assert.equal(await upgradeStatus(t, moved, { path: "/admin" }), 401);
	const [sender, other] = [await connect(t, moved, { mix: 1 }), await connect(t, moved, { mix: 1 })];
	assert.equal(await sender.load(levelAddress(4, 1)), -12);
	await other.load(levelAddress(4, 1));
	sender.send(levelAddress(4, 1), [-7]);
	await other.waitForMessage(levelAddress(4, 1), [-7]);
	await waitFor(() => desk.changes.length, "the change at the desk");

	//a session change on the new port
	desk.command("session");
	await mixer.ready(3);
	assert.equal((await connect(t, moved)).config.channels[0].label, "Kick S2");
	assert.doesNotMatch(mixer.output, /Uncaught/);
});
