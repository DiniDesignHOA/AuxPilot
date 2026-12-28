"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { waitFor, startDesk, startMixer, connect, levelAddress, panAddress } = require("./helpers/harness.js");

//aux 1 and 2 are mono, aux 3 is stereo. Channel 2 is hidden in the selection of the original
const STATE = {
	uuid: "", name: "Default", sessionName: "",
	auxes: [true, false, true].map((enabled) => ({ enabled, colour: "#112233", icon: "" })),
	channels: [true, false, true, true].map((enabled, i) => ({ enabled, displayOrder: i + 1, title: "", icon: "" }))
};

/** an open admin page: it knows what it has seen last */
async function openAdmin(mixer)
{
	const admin = {
		async look() { admin.seen = await (await fetch(mixer.url + "/admin/overview")).json(); return admin.seen; },
		mix: (number) => admin.seen.mixes.find((mix) => mix.number === number),
		async post(request)
		{
			const response = await fetch(mixer.url + "/admin/mixes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request) });
			const answer = await response.json();
			admin.seen = answer.overview;
			return { status: response.status, message: answer.message };
		},
		set: (mix, field, value, more) => admin.post({ action: "set", ...more, mix, field, value, before: field === "name" ? admin.mix(mix).ownName : admin.mix(mix)[field] })
	};
	await admin.look();
	return admin;
}

const start = async (t, options = {}) =>
{
	const desk = await startDesk(t);
	const mixer = await startMixer(t, desk, { state: STATE, ...options });
	return { desk, mixer, admin: await openAdmin(mixer) };
};
const configOf = (client, number) => client.config.aux.find((aux) => aux.channel === number);

describe("settings of the mixes", { concurrency: true }, () =>
{
	test("existing settings apply until somebody changes them, and nothing goes to the desk", async (t) =>
	{
		const { desk, mixer, admin } = await start(t);
		assert.deepEqual(admin.seen.mixes.map((mix) => mix.channels), [[1, 3, 4], [1, 3, 4], [1, 3, 4]]);
		assert.equal((await admin.post({ action: "channels", mix: 3, show: [2], hide: [1] })).status, 200);
		assert.deepEqual(admin.seen.mixes.map((mix) => mix.channels), [[1, 3, 4], [1, 3, 4], [2, 3, 4]]);
		for(const [field, value] of [["type", "wedge"], ["isMono", true], ["maxLevel", 0], ["colour", "#86CB97"], ["icon", "/images/instruments/piano.svg"], ["name", " Anna "], ["isReleased", false]])
		{
			assert.equal((await admin.set(3, field, value)).status, 200, field);
			assert.equal(admin.mix(3)[field], field === "name" ? "Anna" : value);
		}
		assert.equal((await admin.post({ action: "swap", mixes: [1, 2] })).status, 200);
		assert.deepEqual(admin.seen.mixes.map((mix) => mix.number), [2, 1, 3]);
		assert.deepEqual(mixer.readConfig("state.json"), { ...STATE, auxes: [...STATE.auxes.slice(0, 2), { enabled: false, colour: "#86CB97", icon: "/images/instruments/piano.svg" }] });
		assert.deepEqual(mixer.readConfig("mixes.json").mixOrder, [2, 1, 3]);
		assert.ok(fs.readdirSync(path.join(mixer.dir, "config")).some((name) => name.startsWith("backup-")));
		assert.deepEqual(desk.changes, []);
	});

	test("the server refuses what isn't possible, whatever the page says", async (t) =>
	{
		const { mixer, admin } = await start(t);
		const before = mixer.readConfig("state.json");
		const { revision } = admin.seen;
		for(const request of [
			[], {}, { action: "delete" },
			{ action: "set", mix: 9, field: "type", value: "wedge", before: "in-ear" },
			{ action: "set", mix: 1, field: "type", value: "box", before: "in-ear" },
			{ action: "set", mix: 1, field: "constructor", value: "x" }, { action: "set", mix: 1, field: "__proto__", value: {} },
			{ action: "set", mix: 1, field: "maxLevel", value: 11, before: 10 }, { action: "set", mix: 1, field: "maxLevel", value: "5", before: 10 },
			{ action: "set", mix: 1, field: "colour", value: "red", before: "#112233" },
			{ action: "set", mix: 1, field: "icon", value: "http://example.com/x.svg", before: "" },
			{ action: "set", mix: 1, field: "name", value: "x".repeat(41), before: "" },
			{ action: "set", mix: 1, field: "isMono", value: false, before: true },
			{ action: "channels", mix: 1, show: [5] }, { action: "channels", mix: 1, show: "1" }, { action: "channels", mix: "1", show: [2] },
			{ action: "releaseAll", release: "toString", revision, affected: 9 }, { action: "swap" }
		])
		{
			assert.equal((await admin.post(request)).status, 400, JSON.stringify(request));
		}
		assert.match((await admin.set(1, "isMono", false)).message, /am Pult|Pult meldet/);
		const form = await fetch(mixer.url + "/admin/mixes", { method: "POST", body: new URLSearchParams({ action: "copyChannels" }) });
		assert.equal(form.status, 415);
		assert.equal((await admin.look()).revision, revision);
		assert.deepEqual(mixer.readConfig("state.json"), before);
	});

	test("two admins: changes add up, but nobody overwrites what he hasn't seen", async (t) =>
	{
		const { mixer, admin: first } = await start(t);
		const second = await openAdmin(mixer);
		await first.post({ action: "channels", mix: 3, show: [2] });
		await second.post({ action: "channels", mix: 3, hide: [4] });
		assert.deepEqual(second.mix(3).channels, [1, 2, 3]);

		await first.look();
		await second.look();
		await first.set(3, "maxLevel", 0);
		await second.set(3, "type", "wedge"); //something else
		assert.deepEqual([second.mix(3).maxLevel, second.mix(3).type], [0, "wedge"]);

		await first.look();
		await second.look();
		await first.set(3, "name", "Anna");
		const late = await second.set(3, "name", "Berta");
		assert.equal(late.status, 409);
		assert.match(late.message, /Jemand anderes/);
		assert.equal(second.mix(3).name, "Anna");

		await first.look();
		const { revision } = first.seen;
		await second.set(1, "isReleased", false);
		assert.equal((await first.post({ action: "releaseAll", release: "invert", revision, affected: 0 })).status, 409);
		assert.equal((await first.post({ action: "copyChannels", mix: 3, revision, affected: 0 })).status, 409);
		assert.deepEqual(first.seen.mixes.map((mix) => mix.isReleased), [false, false, true]);
		assert.equal((await first.post({ action: "swap", mixes: [3, 1] })).status, 409);
	});

	test("changes for all mixes count everybody who is mixing", async (t) =>
	{
		const { mixer, admin } = await start(t);
		const [one, two] = [await connect(t, mixer, { mix: 1 }), await connect(t, mixer, { mix: 3 })];
		await one.load(levelAddress(1, 1));
		await two.load(levelAddress(1, 3));
		const { revision } = await admin.look();
		assert.equal((await admin.post({ action: "releaseAll", release: "none", revision, affected: 1 })).status, 409, "somebody joined in the meantime");
		assert.deepEqual(admin.seen.mixes.map((mix) => mix.isReleased), [true, false, true]);
		assert.equal((await admin.post({ action: "releaseAll", release: "none", revision, affected: 2 })).status, 200);
		assert.deepEqual(admin.seen.mixes.map((mix) => mix.isReleased), [false, false, false]);
		await waitFor(() => one.config.aux.length === 0 && two.config.aux.length === 0, "the musicians to hear about it");
		assert.equal((await admin.post({ action: "releaseAll", release: "invert", revision: admin.seen.revision, affected: 0 })).status, 200);
		assert.deepEqual(admin.seen.mixes.map((mix) => mix.isReleased), [true, true, true]);

		await admin.post({ action: "channels", mix: 1, hide: [1, 3, 4] });
		assert.equal((await admin.post({ action: "copyChannels", mix: 1, revision: admin.seen.revision, affected: 0 })).status, 200);
		assert.deepEqual(admin.seen.mixes.map((mix) => mix.channels), [[], [], []]);
	});

	test("nothing changes when saving fails", async (t) =>
	{
		const { mixer, admin } = await start(t, { damage: { "presets.json": "[{" } });
		const { status, message } = await admin.set(3, "isReleased", false);
		assert.equal(status, 500);
		assert.match(message, /beschädigt/);
		assert.equal(admin.mix(3).isReleased, true);
		assert.deepEqual(mixer.readConfig("state.json"), STATE);
	});

	test("a damaged list of channels stops the start instead of showing too much", async (t) =>
	{
		const desk = await startDesk(t);
		const mixer = await startMixer(t, desk, { mixes: { mixes: { 1: { channels: "all" } } }, waitUntilReady: false });
		await waitFor(() => mixer.exited, "the server to stop");
		assert.match(mixer.output, /channels of mix 1/);
	});
});

describe("musicians while the admin changes something", { concurrency: true }, () =>
{
	/** what a page would do that ignores the new settings, followed by something allowed */
	async function expectRefused(client, desk, messages, [marker, value])
	{
		const before = desk.changes.length;
		messages.forEach(([address, args]) => client.send(address, args));
		client.send(marker, [value]);
		await waitFor(() => desk.changes.some(({ address, args }) => address === marker && args[0] === value), "the allowed change");
		assert.deepEqual(desk.changes.slice(before), [{ address: marker, args: [value] }]);
	}

	test("every mix has its own channels, also for a page that asks for others, and for the old one", async (t) =>
	{
		const { desk, mixer, admin } = await start(t);
		await admin.post({ action: "channels", mix: 3, show: [2], hide: [1] });
		const [one, three] = [await connect(t, mixer, { mix: 1 }), await connect(t, mixer, { mix: 3 })];
		assert.deepEqual([configOf(one, 1).channels, configOf(one, 3).channels], [[1, 3, 4], [2, 3, 4]]);
		await one.load(levelAddress(1, 1));
		await three.load(levelAddress(2, 3));
		one.send(levelAddress(2, 1) + "/?");
		three.send(levelAddress(1, 3) + "/?");
		await expectRefused(one, desk, [[levelAddress(2, 1), [0]]], [levelAddress(1, 1), -33]);
		await expectRefused(three, desk, [[levelAddress(1, 3), [0]], [panAddress(1, 3), [0]]], [levelAddress(2, 3), -34]);
		assert.ok(!one.messages.some(({ address }) => address === levelAddress(2, 1)));
		assert.ok(!three.messages.some(({ address }) => address === levelAddress(1, 3)));
	});

	test("hiding a channel applies at once, without a new connection", async (t) =>
	{
		const { desk, mixer, admin } = await start(t);
		const [musician, other] = [await connect(t, mixer, { mix: 3 }), await connect(t, mixer, { mix: 3 })];
		await musician.load(levelAddress(1, 3));
		await musician.load(levelAddress(3, 3));
		musician.send(levelAddress(1, 3), [-7]);
		await other.waitForMessage(levelAddress(1, 3), [-7]);
		await admin.post({ action: "channels", mix: 3, hide: [1] });
		await waitFor(() => !configOf(musician, 3).channels.includes(1), "the new settings");
		await expectRefused(musician, desk, [[levelAddress(1, 3), [0]]], [levelAddress(3, 3), -35]);
		assert.equal(musician.closed, false);
		desk.command(`set ${levelAddress(1, 3)} -50`);
		desk.command(`set ${levelAddress(3, 3)} -51`);
		await musician.waitForMessage(levelAddress(3, 3), [-51]);
		assert.ok(!musician.messages.some(({ address, args }) => address === levelAddress(1, 3) && args[0] === -50));
	});

	test("locking a mix closes it at once, the last allowed value stays", async (t) =>
	{
		const { desk, mixer, admin } = await start(t);
		const [musician, other] = [await connect(t, mixer, { mix: 3 }), await connect(t, mixer, { mix: 1 })];
		await musician.load(levelAddress(1, 3));
		await other.load(levelAddress(1, 1));
		musician.send(levelAddress(1, 3), [-7]);
		await waitFor(() => desk.changes.length === 1, "the change at the desk");
		await admin.look();
		const late = await admin.set(3, "isReleased", false);
		assert.deepEqual([late.status, admin.mix(3).isReleased], [409, true], "the admin has to know that somebody is mixing");
		assert.equal((await admin.set(3, "isReleased", false, { affected: 1 })).status, 200);
		await waitFor(() => musician.config.aux.length === 1, "the new settings");
		musician.send(levelAddress(1, 3), [0]);
		musician.openMix(3);
		musician.send(levelAddress(1, 3), [1]);
		musician.send(levelAddress(1, 3) + "/?");
		other.send(levelAddress(1, 1), [-8]);
		await waitFor(() => desk.changes.length > 1, "the change of the other musician");
		//a second round, so the refused ones had time to arrive
		musician.openMix(1);
		await musician.load(levelAddress(1, 1));
		assert.deepEqual(desk.changes.map(({ args }) => args[0]), [-7, -8]);
		assert.equal((await admin.look()).mixes[2].devices, 0);
	});

	test("lowering the limit leaves higher levels alone, they only go down", async (t) =>
	{
		const { desk, mixer, admin } = await start(t);
		const musician = await connect(t, mixer, { mix: 3 });
		await musician.load(levelAddress(1, 3));
		musician.send(levelAddress(1, 3), [6]);
		await waitFor(() => desk.changes.length === 1, "the change at the desk");
		await admin.set(3, "maxLevel", 0);
		await waitFor(() => configOf(musician, 3).maxLevel === 0, "the new settings");
		musician.send(levelAddress(1, 3) + "/?");
		await musician.waitForMessage(levelAddress(1, 3), [6]);
		musician.send(levelAddress(1, 3), [8]);
		musician.send(levelAddress(1, 3), [4]);
		musician.send(levelAddress(1, 3), [5]);
		musician.send(levelAddress(1, 3), [-2]);
		musician.send(levelAddress(1, 3), [3]);
		await waitFor(() => desk.changes.at(-1).args[0] === 0, "the last change");
		assert.deepEqual(desk.changes.map(({ args }) => args[0]), [6, 4, -2, 0]);
	});

	test("mono takes the panorama away, also when the desk is stereo", async (t) =>
	{
		const { desk, mixer, admin } = await start(t);
		const musician = await connect(t, mixer, { mix: 3 });
		await musician.load(panAddress(1, 3));
		await musician.load(levelAddress(1, 3));
		await admin.set(3, "isMono", true);
		await waitFor(() => configOf(musician, 3).stereo === false, "the new settings");
		await expectRefused(musician, desk, [[panAddress(1, 3), [0]]], [levelAddress(1, 3), -36]);
	});

	test("an own name never goes to the desk, and devices still know their mix by the name on the desk", async (t) =>
	{
		const { desk, mixer, admin } = await start(t);
		const musician = await connect(t, mixer);
		const { deskName } = admin.mix(3);
		await admin.set(3, "name", "Anna");
		await waitFor(() => configOf(musician, 3).label === "Anna", "the new name");
		assert.equal(configOf(musician, 3).deskName, deskName);
		assert.equal(admin.mix(3).namedFor, deskName);
		desk.command("set /Aux_Outputs/3/Buss_Trim/name Someone else");
		await waitFor(() => configOf(musician, 3).deskName === "Someone else", "the name on the desk");
		assert.equal(configOf(musician, 3).label, "Anna");
		await admin.look();
		assert.deepEqual([admin.mix(3).namedFor, admin.mix(3).deskName], [deskName, "Someone else"], "the admin can see that it may belong to somebody else");
		await admin.set(3, "name", "Anna"); //it still fits
		assert.equal(admin.mix(3).namedFor, "Someone else");
		await admin.set(3, "name", "");
		assert.equal(admin.mix(3).name, "Someone else");
		assert.deepEqual(desk.changes, []);
	});
});
