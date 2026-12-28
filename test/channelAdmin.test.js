"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { waitFor, startDesk, startMixer, connect, levelAddress } = require("./helpers/harness.js");

const PINK = "#F2909D", GREEN = "#86CB97";
const nameAddress = (channel) => `/Input_Channels/${channel}/Channel_Input/name`;

/** an open admin page: it knows what it has seen last */
async function openAdmin(mixer)
{
	const admin = {
		async look() { admin.seen = await (await fetch(mixer.url + "/admin/overview")).json(); return admin.seen; },
		channel: (number) => admin.seen.channels.find(({ channel }) => channel === number),
		async post(request)
		{
			const response = await fetch(mixer.url + "/admin/channels", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request) });
			const answer = await response.json();
			admin.seen = answer.overview;
			return { status: response.status, message: answer.message };
		},
		set(channels, field, value)
		{
			const read = ({ ownName, icon, noIcon, stereoChoice, ...rest }) => ({ ...rest, stereo: stereoChoice, name: ownName, icon: icon || (noIcon ? "none" : "") })[field];
			return admin.post({ action: "set", channels, field, value, before: Object.fromEntries(channels.map((number) => [number, read(admin.channel(number))])) });
		},
		arrange: (groups, more) => admin.post({ action: "arrange", arrangement: admin.seen.arrangement, groups: Object.entries(groups).map(([name, channels]) => ({ name, channels })), ...more }),
		names: (channels) => Object.fromEntries(channels.map((number) => [number, admin.channel(number).deskName]))
	};
	await waitFor(async () => (await admin.look()).channels.every(({ deskStereo }) => deskStereo !== null), "everything about the channels");
	return admin;
}

const start = async (t, options = {}) =>
{
	const desk = await startDesk(t);
	const mixer = await startMixer(t, desk, options);
	return { desk, mixer, admin: await openAdmin(mixer) };
};
const channelOf = (client, number) => client.config.channels.find(({ channel }) => channel === number);

describe("settings of the channels", { concurrency: true }, () =>
{
	test("several channels at once, musicians hear about it, nothing goes to the desk", async (t) =>
	{
		const { desk, mixer, admin } = await start(t);
		const musician = await connect(t, mixer, { mix: 1 });
		const deskName = admin.channel(1).deskName;
		for(const [channels, field, value] of [[[1, 2], "colour", PINK], [[2], "colour", GREEN], [[1, 3], "stereo", true], [[1], "icon", "/images/instruments/piano.svg"], [[2], "icon", "none"], [[1], "name", " Anna "]])
		{
			assert.equal((await admin.set(channels, field, value)).status, 200, field);
		}
		await waitFor(() => channelOf(musician, 1).label === "Anna", "the settings");
		assert.deepEqual([1, 2, 3].map((number) => { const { colour, stereo, icon, noIcon } = channelOf(musician, number); return [colour, stereo, icon, noIcon]; }),
			[[PINK, true, "/images/instruments/piano.svg", false], [GREEN, false, "", true], ["", true, "", false]]);
		assert.deepEqual(mixer.readConfig("mixes.json").channels[1], { name: deskName, colour: PINK, stereo: true, ownName: "Anna" });
		//the original has to be able to read this
		assert.deepEqual(mixer.readConfig("state.json").channels[0], { enabled: true, displayOrder: 1, title: "", icon: "/images/instruments/piano.svg" });

		await admin.set([1, 2], "colour", "");
		await admin.set([2], "icon", "");
		await admin.set([1], "name", "");
		assert.deepEqual([admin.channel(1).colour, admin.channel(2).noIcon, admin.channel(1).label], ["", false, deskName]);
		assert.deepEqual(desk.changes, []);
	});

	test("an own name stays when the desk sends another one, and it never leaves the server as the name on the desk", async (t) =>
	{
		const { desk, mixer, admin } = await start(t);
		await admin.set([1], "name", "Anna");
		const musician = await connect(t, mixer, { mix: 1 });
		desk.command(`set ${nameAddress(1)} Flute`);
		await waitFor(() => channelOf(musician, 1).deskName === "Flute", "the new name");
		assert.equal(channelOf(musician, 1).label, "Anna");
		assert.ok(!musician.messages.some(({ address }) => address === nameAddress(1)));
		assert.deepEqual(desk.changes, []);
	});

	test("groups are titles the original understands", async (t) =>
	{
		const { desk, mixer, admin } = await start(t);
		assert.equal((await admin.arrange({ Drums: [3, 1], Band: [4, 2] }, { own: [3], auto: [1, 2, 4] })).status, 200);
		assert.deepEqual(mixer.readConfig("state.json").channels.map(({ displayOrder, title }) => [displayOrder, title]), [[2, ""], [4, ""], [1, "Drums"], [3, "Band"]]);
		assert.deepEqual(admin.seen.channels.map(({ group, isGroupAuto }) => [group, isGroupAuto]), [["Drums", true], ["Band", true], ["Drums", false], ["Band", true]]);
		assert.equal((await admin.arrange({ "": [1, 2, 3, 4] })).status, 200);
		assert.ok(admin.seen.channels.every(({ group, isGroupAuto }) => group === "" && isGroupAuto));
		assert.deepEqual(desk.changes, []);
	});

	test("titles of the old admin area count as chosen", async (t) =>
	{
		const channels = ["Rhythm", "", "Voices", ""].map((title, i) => ({ enabled: true, displayOrder: i + 1, title, icon: "" }));
		const { admin } = await start(t, { state: { uuid: "", name: "", sessionName: "", auxes: [], channels } });
		assert.deepEqual(admin.seen.channels.map(({ group, isGroupAuto }) => [group, isGroupAuto]), [["Rhythm", false], ["Rhythm", false], ["Voices", false], ["Voices", false]]);
	});

	test("the server refuses what isn't possible, whatever the page says", async (t) =>
	{
		const { mixer, admin } = await start(t);
		const { revision, arrangement } = admin.seen;
		const before = mixer.readConfig("state.json");
		const set = { action: "set", channels: [1], before: { 1: "" } };
		for(const request of [
			[], {}, { action: "delete" }, { ...set, field: "constructor", value: "" }, { ...set, field: "colour", value: "red" }, { ...set, field: "icon", value: "http://example.com/x.svg" },
			{ ...set, field: "name", value: "x".repeat(41) }, { ...set, field: "stereo", value: "yes" }, { ...set, channels: [], field: "colour", value: PINK },
			{ ...set, channels: [5], field: "colour", value: PINK }, { ...set, channels: ["1"], field: "colour", value: PINK }, { ...set, channels: [1, 1], field: "colour", value: PINK },
			{ ...set, channels: [1, 2], field: "name", value: "Both", before: { 1: "", 2: "" } },
			...[
				null, [], [{ name: "A", channels: [1, 2, 3] }], [{ name: "A", channels: [1, 2, 3, 3] }], [{ name: "A", channels: [1, 2, 3, 4, 5] }], [{ name: "x".repeat(21), channels: [1, 2, 3, 4] }],
				[{ name: "", channels: [1, 2] }, { name: "A", channels: [3, 4] }], [{ name: "A", channels: [1, 2] }, { name: " A ", channels: [3, 4] }], [{ name: "A", channels: [1, 2, 3, 4] }, { name: "B", channels: [] }]
			].map((groups) => ({ action: "arrange", arrangement, groups })),
			{ action: "auto", revision, arrangement, reset: "all", groups: [] }
		])
		{
			assert.equal((await admin.post(request)).status, 400, JSON.stringify(request));
		}
		const form = await fetch(mixer.url + "/admin/channels", { method: "POST", body: new URLSearchParams({ action: "resetNames" }) });
		assert.equal(form.status, 415);
		assert.equal((await admin.look()).revision, revision);
		assert.deepEqual(mixer.readConfig("state.json"), before);
	});

	test("two admins: changes add up, but nobody overwrites what he hasn't seen", async (t) =>
	{
		const { mixer, admin: first } = await start(t);
		const second = await openAdmin(mixer);
		await first.set([1, 2], "colour", PINK);
		assert.equal((await second.set([1], "stereo", true)).status, 200, "something else");
		assert.deepEqual([second.channel(1).colour, second.channel(1).stereo], [PINK, true]);

		await first.look();
		await first.set([2], "colour", GREEN);
		const late = await second.set([1, 2, 3], "colour", "#E3AC62");
		assert.equal(late.status, 409);
		assert.match(late.message, /Jemand anderes/);
		assert.deepEqual(second.seen.channels.map(({ colour }) => colour), [PINK, GREEN, "", ""], "nothing at all was changed");

		await first.look();
		await first.arrange({ A: [1, 2], B: [3, 4] }, { own: [1, 2, 3, 4] });
		assert.equal((await second.arrange({ C: [1, 2, 3, 4] }, { own: [1, 2, 3, 4] })).status, 409);
		assert.deepEqual(second.seen.channels.map(({ group }) => group), ["A", "A", "B", "B"]);
		await first.set([1], "stereo", false);
		assert.equal((await second.post({ action: "auto", revision: second.seen.revision, arrangement: second.seen.arrangement, reset: [1], groups: [{ name: "", channels: [1, 2, 3, 4] }] })).status, 409);
		assert.equal((await second.post({ action: "resetNames", revision: 1 })).status, 409);
	});

	test("another name on the desk is only reported. The admin decides, once for each channel", async (t) =>
	{
		const { desk, mixer, admin } = await start(t);
		await admin.set([1, 2], "colour", PINK);
		await admin.set([2], "stereo", true);
		const [one, two] = [admin.channel(1).deskName, admin.channel(2).deskName];
		//both have the same name now
		[1, 2, 3].forEach((number) => desk.command(`set ${nameAddress(number)} Solo`));
		for(let i = 0; i < 100 && (await admin.look()).channels[2].deskName !== "Solo"; i++);
		assert.deepEqual(admin.seen.channels.map(({ isOutdated, namedFor }) => isOutdated && namedFor), [one, two, false, false]);
		assert.deepEqual([admin.channel(1).colour, admin.channel(2).stereo], [PINK, true]);

		await admin.set([1], "stereo", true);
		assert.equal(admin.channel(1).isOutdated, true, "another setting doesn't answer the question");
		assert.equal((await admin.post({ action: "keep", channels: [1], names: { 1: one } })).status, 409, "the name has changed again since");
		assert.equal((await admin.post({ action: "keep", channels: [1], names: admin.names([1]) })).status, 200);
		assert.deepEqual([admin.channel(1).isOutdated, admin.channel(1).colour, admin.channel(2).isOutdated], [false, PINK, true]);

		const renew = { action: "auto", isNew: true, reset: [2], groups: [{ name: "", channels: [1, 2, 3, 4] }] };
		assert.equal((await admin.post({ ...renew, names: admin.names([2]), revision: admin.seen.revision, arrangement: admin.seen.arrangement })).status, 200);
		assert.deepEqual([admin.channel(2).isOutdated, admin.channel(2).colour, admin.channel(2).stereo], [false, "", true], "a name doesn't tell whether it is stereo");
		assert.deepEqual([admin.channel(1).colour, admin.channel(1).stereo], [PINK, true]);
		assert.deepEqual(desk.changes, []);

		//also after the next start
		await mixer.stop();
		assert.equal(mixer.readConfig("mixes.json").channels[2].name, "Solo");
	});

	test("the last big change can be undone once, but not after something else has changed", async (t) =>
	{
		const { mixer, admin } = await start(t);
		await admin.set([1, 2], "colour", PINK);
		await admin.set([3], "icon", "/images/instruments/piano.svg");
		await admin.arrange({ A: [2, 1], B: [4, 3] }, { own: [1, 2, 3, 4] });
		const files = () => [mixer.readConfig("state.json").channels, admin.seen.channels];
		const before = files();
		const auto = () => admin.post({ action: "auto", revision: admin.seen.revision, arrangement: admin.seen.arrangement, reset: [1, 2, 3, 4], groups: [{ name: "", channels: [2, 1, 4, 3] }] });
		assert.equal(admin.seen.undo, null);
		await auto();
		assert.ok(admin.seen.channels.every(({ colour, icon, group }) => !colour && !icon && !group));
		const { id } = admin.seen.undo;
		assert.equal((await admin.post({ action: "undo", id })).status, 200);
		assert.deepEqual(files(), before);
		assert.equal(admin.seen.undo, null);
		assert.equal((await admin.post({ action: "undo", id })).status, 409);

		await auto();
		const second = admin.seen.undo.id;
		await admin.set([1], "colour", GREEN);
		assert.equal(admin.seen.undo, null);
		assert.equal((await admin.post({ action: "undo", id: second })).status, 409);
		assert.equal(admin.channel(1).colour, GREEN);
	});

	test("nothing changes when saving fails", async (t) =>
	{
		const { mixer, admin } = await start(t, { damage: { "presets.json": "[{" } });
		const { status, message } = await admin.set([1], "colour", PINK);
		assert.equal(status, 500);
		assert.match(message, /beschädigt/);
		assert.equal(admin.channel(1).colour, "");
		assert.equal(admin.seen.undo, null);
		assert.deepEqual(mixer.readConfig("state.json").channels, []);
	});

	test("stereo leaves the panorama on the desk alone", async (t) =>
	{
		const { desk, mixer, admin } = await start(t);
		const musician = await connect(t, mixer, { mix: 3 });
		await musician.load(levelAddress(1, 3));
		const pan = "/Input_Channels/1/Aux_Send/3/send_pan";
		desk.command(`set ${pan} 0`);
		await musician.load(pan);
		await admin.set([1], "stereo", true);
		await waitFor(() => channelOf(musician, 1).stereo, "the settings");
		musician.send(pan + "/?");
		await musician.waitForMessage(pan, [0]);
		assert.deepEqual(desk.changes, []);
	});
});
