"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { waitFor, startDesk, startMixer, connect, levelAddress, auxNameAddress, channelNameAddress } = require("./helpers/harness.js");

const PINK = "#F2909D", GREEN = "#86CB97";
const AUTOMATIC = "Vor dem Laden";
const PIANO = "/images/instruments/piano.svg";
const FILES = ["state.json", "presets.json", "mixes.json"];

/** what OSCWebMixer2 has saved: no names of the desk */
const ORIGINAL = {
	uuid: "11111111-1111-4111-8111-111111111111", name: "Old show", sessionName: "", lastChanged: "2025-01-01T00:00:00.000Z",
	auxes: [{ enabled: false, colour: "#112233", icon: "" }, { enabled: true, colour: "#445566", icon: PIANO }, { enabled: true, colour: "#778899", icon: "" }],
	channels: [
		{ enabled: true, displayOrder: 2, title: "", icon: "" }, { enabled: false, displayOrder: 1, title: "Drums", icon: "/images/instruments/snare-drum.svg" },
		{ enabled: true, displayOrder: 4, title: "", icon: "" }, { enabled: true, displayOrder: 3, title: "Keys", icon: "" }
	]
};

async function openAdmin(mixer)
{
	const ask = async (url, options) =>
	{
		const response = await fetch(mixer.url + url, options);
		const text = await response.text();
		return { status: response.status, headers: response.headers, text, content: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : null };
	};
	const send = (what, request) => ask(`/admin/${what}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request) });
	const admin = {
		ask, send,
		look: async () => (await ask("/admin/overview")).content,
		list: async () => (await ask("/admin/presets")).content,
		find: async (name) => (await admin.list()).find((preset) => preset.name === name),
		post: (request) => send("presets", request),
		inspect: async (name) => (await ask(`/admin/presets/${(await admin.find(name)).uuid}`)).content,
		load(seen, more) { return admin.post({ action: "load", uuid: seen.uuid, key: seen.key, devices: seen.devices, losing: seen.losing, ...more }); },
		download: async (name) => (await ask(`/admin/presets/${(await admin.find(name)).uuid}/download`)).text,
		async setMix(mix, field, value, before, more)
		{
			assert.equal((await send("mixes", { action: "set", mix, field, value, before, ...more })).status, 200, field);
		},
		async setChannels(channels, field, value, before)
		{
			assert.equal((await send("channels", { action: "set", channels, field, value, before: Object.fromEntries(channels.map((number) => [number, before])) })).status, 200, field);
		},
		async arrange(groups)
		{
			const { arrangement } = await admin.look();
			assert.equal((await send("channels", { action: "arrange", arrangement, groups: Object.entries(groups).map(([name, channels]) => ({ name, channels })), own: Object.values(groups).flat() })).status, 200);
		}
	};
	return admin;
}

const start = async (t, { desk: deskOptions, ...options } = {}) =>
{
	const desk = await startDesk(t, { stereo: "1", ...deskOptions });
	const mixer = await startMixer(t, desk, options);
	return { desk, mixer, admin: await openAdmin(mixer) };
};

/** everything a preset is about, without what changes by itself */
const settingsOf = ({ mixes, channels }) => ({
	mixes: mixes.map(({ number, name, isReleased, type, colour, maxLevel, icon, channels: visible, isMono }) => ({ number, name, isReleased, type, colour, maxLevel, icon, visible, isMono })),
	channels: channels.map(({ channel, label, group, icon, noIcon, colour, stereo, isGroupAuto }) => ({ channel, label, group, icon, noIcon, colour, stereo, isGroupAuto }))
		.sort((a, b) => a.channel - b.channel),
	order: [...channels].sort((a, b) => a.order - b.order).map(({ channel }) => channel)
});

/** settings of every kind */
async function setUp(admin)
{
	const { mixes } = await admin.look();
	await admin.setMix(1, "name", "Anna", "");
	await admin.setMix(1, "maxLevel", 0, 10);
	await admin.setMix(1, "isMono", true, false);
	await admin.setMix(2, "type", "wedge", "in-ear");
	await admin.setMix(3, "colour", GREEN, mixes.find(({ number }) => number === 3).colour);
	await admin.send("mixes", { action: "channels", mix: 1, hide: [2] });
	await admin.send("mixes", { action: "swap", mixes: [1, 2] });
	await admin.setChannels([1], "name", "Bernd", "");
	await admin.setChannels([1, 3], "colour", PINK, "");
	await admin.setChannels([3], "stereo", true, null);
	await admin.setChannels([4], "icon", "none", "");
	await admin.arrange({ Band: [3, 1], Rest: [4, 2] });
}

/** settings of every kind, all different from setUp() */
async function changeAll(admin)
{
	await admin.setMix(1, "name", "", "Anna");
	await admin.setMix(1, "maxLevel", 10, 0);
	await admin.setMix(1, "isMono", false, true);
	await admin.setMix(2, "type", "in-ear", "wedge");
	await admin.setMix(3, "colour", PINK, GREEN);
	await admin.send("mixes", { action: "channels", mix: 1, show: [2], hide: [1] });
	await admin.send("mixes", { action: "swap", mixes: [2, 1] });
	await admin.setChannels([1], "name", "", "Bernd");
	await admin.setChannels([1, 3], "colour", GREEN, PINK);
	await admin.setChannels([3], "stereo", false, true);
	await admin.setChannels([4], "icon", PIANO, "none");
	await admin.arrange({ Other: [1, 2, 3, 4] });
}

//every test starts its own desk and webmixer, more of them at once are too much for a small computer
describe("presets", { concurrency: 3 }, () =>
{
	test("contain everything that can be set, and loading one can be taken back", async (t) =>
	{
		const { desk, mixer, admin } = await start(t);
		await setUp(admin);
		const before = settingsOf(await admin.look());
		assert.equal((await admin.post({ action: "save", name: "  Revue " })).status, 200);
		await changeAll(admin);
		const changed = settingsOf(await admin.look());
		assert.notDeepEqual(changed, before);

		const seen = await admin.inspect("Revue");
		assert.deepEqual([seen.mixes, seen.channels, seen.hasNames, seen.plan.fitsCompletely, seen.plan.mixes.others, seen.plan.channels.others], [3, 4, true, true, [], []]);
		assert.equal((await admin.load(seen)).status, 200);
		assert.deepEqual(settingsOf(await admin.look()), before);

		//what was there is a preset now, and only one of them exists
		assert.equal((await admin.load(await admin.inspect(AUTOMATIC))).status, 200);
		assert.deepEqual(settingsOf(await admin.look()), changed);
		assert.deepEqual((await admin.list()).map(({ name, isAutomatic }) => [name, isAutomatic]), [["Revue", false], [AUTOMATIC, true]]);
		assert.equal((await admin.load(await admin.inspect(AUTOMATIC))).status, 200);
		assert.deepEqual(settingsOf(await admin.look()), before);
		assert.deepEqual(desk.changes, []);

		//also after the next start
		await mixer.stop();
		const again = await startMixer(t, desk, { state: mixer.readConfig("state.json"), mixes: mixer.readConfig("mixes.json"), presets: mixer.readConfig("presets.json") });
		const next = await openAdmin(again);
		assert.deepEqual(settingsOf(await next.look()), before);
		assert.equal((await next.inspect("Revue")).plan.fitsCompletely, true);
		//nothing new is in the files of the original
		assert.deepEqual(Object.keys(mixer.readConfig("presets.json")[0]).sort(), ["auxes", "channels", "lastChanged", "name", "sessionName", "uuid"]);
	});

	test("another show: only what has the same number and name is loaded, everything else stays", async (t) =>
	{
		const { desk, mixer, admin } = await start(t);
		await setUp(admin);
		await admin.post({ action: "save", name: "Revue" });
		await changeAll(admin);
		//mix 1 and channel 3 are something else now, mix 2 and channel 4 are gone
		const next = await startDesk(t, { channels: 3, auxes: 1 });
		await mixer.stop();
		const files = Object.fromEntries(FILES.map((file) => [file, mixer.readConfig(file)]));
		next.command(`set ${channelNameAddress(3)} Tuba`);
		const other = await startMixer(t, next, { state: files["state.json"], mixes: files["mixes.json"], presets: files["presets.json"] });
		const there = await openAdmin(other);
		const before = settingsOf(await there.look());

		const seen = await there.inspect("Revue");
		assert.equal(seen.plan.fitsCompletely, false);
		assert.deepEqual(seen.plan.mixes.fitting, [1]);
		assert.deepEqual(seen.plan.mixes.others.map(({ number, deskName }) => [number, deskName]), [[2, null], [3, null]]);
		assert.deepEqual(seen.plan.channels.others.map(({ number, deskName }) => [number, deskName]), [[3, "Tuba"], [4, null]]);
		assert.equal((await there.load(seen)).status, 409, "the admin has to agree");
		assert.deepEqual(settingsOf(await there.look()), before);
		assert.equal((await there.load(seen, { onlyFitting: true })).status, 200);

		const after = settingsOf(await there.look());
		assert.deepEqual([after.mixes[0].name, after.mixes[0].maxLevel], ["Anna", 0]);
		assert.deepEqual(after.channels[0], { ...before.channels[0], label: "Bernd", colour: PINK, group: "Band" });
		//the Tuba isn't what channel 3 was in the preset
		assert.deepEqual([after.channels[2].colour, after.channels[2].stereo, after.channels[2].label], [before.channels[2].colour, false, "Tuba"]);
		assert.equal(after.channels[2].group, "Other", "it stays in its group");
		assert.deepEqual(after.order, [1, 2, 3]);
		assert.deepEqual(before.mixes[0].visible, [2, 3]);
		assert.deepEqual(after.mixes[0].visible, [1, 3], "from the preset for channels 1 and 2, as it was for the Tuba");
		//what the desk doesn't have now is still there for the old show
		assert.equal(other.readConfig("mixes.json").mixes[2].type, "in-ear");
		assert.equal(other.readConfig("state.json").auxes[2].colour, PINK);
		assert.deepEqual([...desk.changes, ...next.changes], []);
	});

	test("the same numbers with other names, and a name that moved: nothing is loaded by mistake", async (t) =>
	{
		const { desk, mixer, admin } = await start(t);
		await admin.setMix(1, "name", "Anna", "");
		await admin.setMix(2, "maxLevel", -10, 10);
		await admin.post({ action: "save", name: "Revue" });
		await admin.setMix(2, "maxLevel", 5, -10);
		const { mixes } = await admin.look();
		const nameOf = (number) => mixes.find((mix) => mix.number === number).deskName;
		//mix 1 and 2 have changed places on the desk
		desk.command(`set ${auxNameAddress(1)} ${nameOf(2)}`);
		desk.command(`set ${auxNameAddress(2)} ${nameOf(1)}`);
		for(let i = 0; i < 100 && (await admin.look()).mixes.find(({ number }) => number === 2).deskName !== nameOf(1); i++);
		const seen = await admin.inspect("Revue");
		assert.deepEqual(seen.plan.mixes.fitting, [3]);
		assert.equal((await admin.load(seen, { onlyFitting: true })).status, 200);
		assert.equal((await admin.look()).mixes.find(({ number }) => number === 2).maxLevel, 5);
		assert.ok(mixer);
	});

	test("a preset of the original can be loaded and replaces only what it contains", async (t) =>
	{
		const { desk, mixer, admin } = await start(t, { presets: [ORIGINAL] });
		await setUp(admin);
		const [listed] = await admin.list();
		assert.deepEqual([listed.hasNames, listed.mixes, listed.channels], [false, 3, 4]);
		const musicians = [await connect(t, mixer, { mix: 1 }), await connect(t, mixer, { mix: 2 })];
		await musicians[0].load(levelAddress(1, 1));
		await musicians[1].load(levelAddress(1, 2));
		const seen = await admin.inspect("Old show");
		assert.deepEqual([seen.plan.closing, seen.devices, seen.losing], [[1], 2, 1]);
		assert.equal((await admin.load(seen)).status, 200);

		const { mixes, channels } = settingsOf(await admin.look());
		const mix = (number) => mixes.find((candidate) => candidate.number === number);
		assert.deepEqual([1, 2, 3].map((number) => [mix(number).isReleased, mix(number).colour, mix(number).icon]), [[false, "#112233", ""], [true, "#445566", PIANO], [true, "#778899", ""]]);
		assert.deepEqual(mixes.map(({ visible }) => visible), [[1, 3, 4], [1, 3, 4], [1, 3, 4]]);
		assert.deepEqual([mix(1).name, mix(1).maxLevel, mix(2).type], ["Anna", 0, "wedge"], "the original doesn't know these");
		assert.deepEqual(channels.map(({ label, group, colour, stereo }) => [group, colour, stereo, label === "Bernd"]),
			[["Drums", PINK, false, true], ["Drums", "", false, false], ["Keys", PINK, true, false], ["Keys", "", false, false]]);

		//one musician stays connected in the mix, the other one has lost it and can't change anything any more
		await waitFor(() => musicians[0].config.aux.every((aux) => aux.channel !== 1), "the new settings");
		assert.equal(musicians.some((musician) => musician.closed), false);
		musicians[0].send(levelAddress(1, 1), [-30]);
		musicians[1].send(levelAddress(1, 2), [-31]);
		await waitFor(() => desk.changes.length, "the change");
		assert.deepEqual(desk.changes, [{ address: levelAddress(1, 2), args: [-31] }]);
	});

	test("nothing is loaded when something has changed since the admin has looked, or when more devices are mixing", async (t) =>
	{
		const { desk, mixer, admin } = await start(t);
		await admin.post({ action: "save", name: "Revue" });
		await admin.setMix(2, "type", "wedge", "in-ear");
		const refuse = async (change, pattern) =>
		{
			const seen = await admin.inspect("Revue");
			await change();
			const before = FILES.map(mixer.readConfig);
			const answer = await admin.load(seen);
			assert.equal(answer.status, 409);
			assert.match(answer.content.message, pattern);
			assert.deepEqual(FILES.map(mixer.readConfig), before);
		};
		await refuse(() => admin.setMix(1, "maxLevel", 0, 10), /etwas geändert/);
		await refuse(async () => { (await connect(t, mixer, { mix: 1 })); for(let i = 0; i < 100 && (await admin.look()).devices === 0; i++); }, /mehr Geräte/);
		await refuse(async () =>
		{
			desk.command(`set ${channelNameAddress(1)} Tuba`);
			for(let i = 0; i < 100 && (await admin.look()).channels[0].deskName !== "Tuba"; i++);
		}, /etwas geändert/);
		assert.equal((await admin.post({ action: "load", uuid: "nothing" })).status, 404);
	});

	test("names: nothing is replaced without asking, also when somebody else was faster", async (t) =>
	{
		const { mixer, admin } = await start(t);
		assert.equal((await admin.post({ action: "save", name: "Revue" })).status, 200);
		const { uuid } = await admin.find("Revue");
		const refused = await admin.post({ action: "save", name: " revue" });
		assert.deepEqual([refused.status, refused.content.existing], [409, { uuid, name: "Revue" }]);
		assert.equal((await admin.post({ action: "save", name: "Revue", replace: uuid })).status, 200);
		assert.equal((await admin.list()).length, 1);
		assert.equal((await admin.post({ action: "save", name: "Revue", replace: uuid })).status, 409, "this one is gone, another admin has replaced it");
		for(const name of ["", "  ", 5, undefined, "x".repeat(61), "a\nb", AUTOMATIC, " vor  dem laden"])
		{
			assert.equal((await admin.post({ action: "save", name })).status, 400, String(name));
		}
		assert.equal((await admin.post({ action: "delete", uuid })).status, 404);
		assert.equal((await admin.post({ action: "delete", uuid: (await admin.find("Revue")).uuid })).status, 200);
		assert.deepEqual([mixer.readConfig("presets.json"), mixer.readConfig("mixes.json").presets], [[], {}]);
		assert.equal((await admin.post({ action: "format" })).status, 400);
	});

	test("a downloaded file can be read on another server, and contains no addresses, ports or passwords", async (t) =>
	{
		const { desk, admin } = await start(t, { env: {} });
		await setUp(admin);
		const before = settingsOf(await admin.look());
		await admin.post({ action: "save", name: "Größe: 1/2" });
		const { headers } = await admin.ask(`/admin/presets/${(await admin.find("Größe: 1/2")).uuid}/download`);
		assert.match(headers.get("content-disposition"), /^attachment; .*json/);
		const file = await admin.download("Größe: 1/2");
		assert.doesNotMatch(file, /127\.0\.0\.1|password|port"|"ip"/i);

		const other = await openAdmin(await startMixer(t, desk));
		assert.equal((await other.post({ action: "upload", text: "\uFEFF" + file })).status, 200);
		assert.equal((await other.post({ action: "upload", text: file })).status, 409, "the name is there already");
		assert.notDeepEqual(settingsOf(await other.look()), before, "uploading doesn't load it");
		assert.equal((await other.load(await other.inspect("Größe: 1/2"))).status, 200);
		assert.deepEqual(settingsOf(await other.look()), before);

		//the copy of the automatic one doesn't take its place
		assert.equal((await other.post({ action: "upload", text: await other.download(AUTOMATIC) })).status, 200);
		assert.deepEqual((await other.list()).filter(({ isAutomatic }) => isAutomatic).length, 1);
		//a file of the original
		assert.equal((await other.post({ action: "upload", text: JSON.stringify(ORIGINAL) })).status, 200);
		assert.equal((await other.inspect("Old show")).hasNames, false);
		assert.deepEqual(desk.changes, []);
	});

	test("files that are damaged, too big or contain anything else are refused", async (t) =>
	{
		const { mixer, admin } = await start(t);
		await setUp(admin);
		await admin.post({ action: "save", name: "Revue" });
		const file = JSON.parse(await admin.download("Revue"));
		file.name = "Neu";
		const before = FILES.map(mixer.readConfig);
		const change = (edit) => { const copy = structuredClone(file); edit(copy); return JSON.stringify(copy); };
		const files = {
			damaged: JSON.stringify(file).slice(0, -20), empty: "", text: "hello", list: "[]", nothing: "null", other: "{}", number: 5,
			"another format": change((copy) => { copy.format = "x"; }), "a newer version": change((copy) => { copy.version = 2; }),
			address: change((copy) => { copy.desk = { ip: "10.0.0.9", port: 9000 }; }),
			password: change((copy) => { copy.extra.password = "x"; }),
			"hidden in a mix": change((copy) => { copy.extra.mixes[1].ip = "10.0.0.9"; }),
			"level above the range": change((copy) => { copy.extra.mixes[1].maxLevel = 11; }),
			"level as text": change((copy) => { copy.extra.mixes[1].maxLevel = "0"; }),
			"other colour": change((copy) => { copy.extra.channels[1].colour = "red;background:url(//x)"; }),
			"colour of a mix": change((copy) => { copy.auxes[0].colour = "url(//x)"; }),
			"symbol from elsewhere": change((copy) => { copy.auxes[0].icon = "http://example.org/x.svg"; }),
			"symbol outside": change((copy) => { copy.auxes[0].icon = "/images/instruments/../../admin.svg"; }),
			"released as text": change((copy) => { copy.auxes[0].enabled = "true"; }),
			"mix without number": change((copy) => { copy.extra.desk.mixes[0].number = 0; }),
			"mix twice": change((copy) => { copy.extra.desk.mixes[0].number = copy.extra.desk.mixes[1].number; }),
			"settings of an unknown mix": change((copy) => { copy.extra.mixes[9] = {}; }),
			"prototype": JSON.stringify(file).replace('"mixes":{', '"mixes":{"__proto__":{"maxLevel":5},'),
			"half of it": change((copy) => { delete copy.extra.desk.channels; }),
			"no name": change((copy) => { copy.name = " "; }),
			"too many": change((copy) => { copy.channels = Array.from({ length: 1001 }, () => ({ enabled: true })); }),
			"too big": JSON.stringify(file) + " ".repeat(1024 * 1024)
		};
		for(const [name, text] of Object.entries(files))
		{
			const answer = await admin.post({ action: "upload", text });
			assert.equal(answer.status, 400, name);
			assert.match(answer.content.message, /lässt sich nicht einlesen: .*Es wurde nichts geändert/, name);
		}
		const huge = await admin.post({ action: "upload", text: "x".repeat(3 * 1024 * 1024) });
		assert.deepEqual([huge.status, /zu groß/.test(huge.content.message)], [413, true]);
		assert.deepEqual(FILES.map(mixer.readConfig), before);
		assert.equal((await admin.post({ action: "upload", text: change(() => {}) })).status, 200, "without these changes it works");
	});

	test("all or nothing: when a file can't be saved, everything stays as it was", async (t) =>
	{
		const { mixer, admin } = await start(t);
		await setUp(admin);
		await admin.post({ action: "save", name: "Revue" });
		await changeAll(admin);
		const [seen, before, files] = [await admin.inspect("Revue"), settingsOf(await admin.look()), FILES.map(mixer.readConfig)];
		for(const file of ["mixes.json", "state.json", "presets.json"])
		{
			//a folder in its place, so the new content can't be written
			const obstacle = path.join(mixer.dir, "config", file + ".tmp");
			fs.mkdirSync(obstacle);
			fs.writeFileSync(path.join(obstacle, "x"), "");
			const answer = await admin.load(seen);
			fs.rmSync(obstacle, { recursive: true });
			assert.equal(answer.status, 500, file);
			assert.match(answer.content.message, /konnte nicht gespeichert werden/);
			assert.deepEqual(FILES.map(mixer.readConfig), files, file);
			assert.deepEqual(settingsOf(await admin.look()), before);
		}
		assert.equal((await admin.load(seen)).status, 200);
	});

	test("when the power fails while saving, the next start finishes it", async (t) =>
	{
		const { desk, mixer, admin } = await start(t);
		await setUp(admin);
		await mixer.stop();
		const { mixes, "state.json": state } = { mixes: mixer.readConfig("mixes.json"), "state.json": mixer.readConfig("state.json") };
		//only the first of the files was written
		const again = await startMixer(t, desk, { mixes: { ...mixes, unfinished: { state, presets: [ORIGINAL] } } });
		assert.deepEqual(settingsOf(await (await openAdmin(again)).look()).channels[0].group, "Band");
		assert.deepEqual([again.readConfig("state.json"), again.readConfig("presets.json"), again.readConfig("mixes.json")], [state, [ORIGINAL], mixes]);
	});

	test("without the desk presets can't be saved or loaded, but read, deleted and uploaded", async (t) =>
	{
		const { desk, admin } = await start(t, { presets: [ORIGINAL] });
		const seen = await admin.inspect("Old show");
		desk.command("offline");
		while((await admin.look()).desk === "ready")
		{
			await new Promise((resolve) => setTimeout(resolve, 200));
		}
		assert.equal((await admin.post({ action: "save", name: "Revue" })).status, 409);
		assert.equal((await admin.load(seen)).status, 409);
		assert.equal((await admin.list()).length, 1);
		assert.equal((await admin.post({ action: "upload", text: JSON.stringify({ ...ORIGINAL, name: "Copy" }) })).status, 200);
		assert.equal((await admin.post({ action: "delete", uuid: ORIGINAL.uuid })).status, 200);
	});
});
