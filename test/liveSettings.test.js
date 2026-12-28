"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { levelAddress, panAddress } = require("./helpers/harness.js");
const { openMix } = require("./helpers/openMix.js");

const CHANNELS = ["Kick", "Bass", "Solo"].map((label, i) => ({ channel: i + 1, label, order: i, group: "", colour: "", icon: "", stereo: false }));
const MIX = { channel: 3, stereo: true, type: "in-ear", maxLevel: 10, label: "Mix", deskName: "Mix", colour: "#993333" };

const level = (page, name) => page.strip(name).all("knob")[0].attributes["aria-valuenow"];
const grab = (page, name) =>
{
	const area = page.strip(name).all("area")[0];
	area.finger("down", 0, 200);
	area.finger("move", 0, 180);
	return area;
};

//faders are upright: moving up is louder
describe("the admin changes an open mix", () =>
{
	test("hiding a channel ends its movement at once, nothing goes over to another channel", async (t) =>
	{
		const page = await openMix(t, { channels: CHANNELS });
		const area = grab(page, "Bass");
		t.mock.timers.tick(50);
		const before = page.changes().length;
		assert.ok(before > 0);
		area.finger("move", 0, 150); //waits to be sent
		page.view.change(MIX, [CHANNELS[0], CHANNELS[2]]);
		area.finger("move", 0, 100);
		area.finger("up", 0, 100);
		t.mock.timers.tick(1000);
		assert.equal(page.changes().length, before);
		assert.deepEqual(page.names(), ["Kick", "Solo"]);
		assert.match(page.byId.toast.textContent, /„Bass“ gerade ausgeblendet/);

		//nothing is selected until the next touch, so a tap on "louder" can't hit another channel
		assert.equal(page.selected(), "");
		page.byId.louder.click();
		page.panButtons().forEach((button) => button.click());
		t.mock.timers.tick(1000);
		assert.equal(page.changes().length, before);
		page.setSizes();
		grab(page, "Solo").finger("up", 0, 180);
		assert.equal(page.selected(), "Solo");
		assert.equal(page.changes().at(-1).address, levelAddress(3, 3));
	});

	test("another fader stays in the hand, the page is arranged again when it is released", async (t) =>
	{
		const page = await openMix(t, { channels: CHANNELS });
		const area = grab(page, "Solo");
		page.view.change(MIX, [CHANNELS[0], CHANNELS[2]]);
		t.mock.timers.tick(500);
		assert.deepEqual(page.names(), ["Kick", "Bass", "Solo"]);
		assert.equal(page.strip("Bass").all("knob")[0].attributes["aria-valuetext"], "unbekannt", "locked already");
		area.finger("move", 0, 120);
		t.mock.timers.tick(50);
		assert.equal(page.changes().at(-1).address, levelAddress(3, 3));
		area.finger("up", 0, 120);
		t.mock.timers.tick(500);
		assert.deepEqual(page.names(), ["Kick", "Solo"]);
	});

	test("a new channel is unknown until the desk has told its value", async (t) =>
	{
		const page = await openMix(t, { channels: CHANNELS.slice(0, 2) });
		page.view.change(MIX, CHANNELS);
		assert.deepEqual(page.names(), ["Kick", "Bass", "Solo"]);
		page.setSizes();
		grab(page, "Solo").finger("up", 0, 180);
		assert.deepEqual(page.changes(), []);
		page.view.receive(levelAddress(3, 3), [-20]);
		assert.equal(level(page, "Solo"), "-20");
	});

	test("lowering the limit moves nothing, a level above it only goes down", async (t) =>
	{
		const page = await openMix(t, { channels: CHANNELS });
		page.view.receive(levelAddress(2, 3), [6]);
		page.view.change({ ...MIX, maxLevel: 0 }, CHANNELS);
		assert.equal(level(page, "Bass"), "6");
		const area = page.strip("Bass").all("area")[0];
		area.finger("down", 0, 200);
		area.finger("up", 0, 200);
		grab(page, "Bass").finger("up", 0, 100);
		page.byId.louder.click();
		t.mock.timers.tick(1000);
		assert.deepEqual(page.changes(), [], "touching and pulling up");
		area.finger("down", 0, 200);
		area.finger("move", 0, 220);
		area.finger("up", 0, 220);
		assert.ok(page.changes().length > 0 && page.changes().every(({ args }) => args[0] < 6));
	});

	test("mono ends a movement of the panorama and locks it", async (t) =>
	{
		const page = await openMix(t, { channels: CHANNELS });
		const bar = page.strip("Bass").all("panBar")[0];
		bar.finger("down", 50, 0);
		bar.finger("move", 70, 0);
		const before = page.changes().length;
		page.view.change({ ...MIX, stereo: false }, CHANNELS);
		bar.finger("move", 90, 0);
		bar.finger("up", 90, 0);
		t.mock.timers.tick(1000);
		page.panButtons().forEach((button) => button.click());
		assert.ok(page.changes().slice(before).every(({ address }) => address !== panAddress(2, 3)));
		assert.equal(page.byId.fixPan.hidden, true);
	});

	test("a mix without channels says so", async (t) =>
	{
		const page = await openMix(t, { channels: CHANNELS });
		page.view.change(MIX, []);
		assert.equal(page.byId.noChannels.hidden, false);
		page.view.change(MIX, CHANNELS);
		assert.equal(page.byId.noChannels.hidden, true);
	});

	test("while a fader is held the page waits, then the selected channel is still selected on its new page", async (t) =>
	{
		const many = Array.from({ length: 14 }, (_, i) => ({ channel: i + 1, label: `Tom ${i + 1}`, order: i + 1, group: i < 2 ? "A" : "B", colour: "", icon: "", stereo: false }));
		const page = await openMix(t, { channels: many });
		const area = grab(page, "Tom 1");
		const names = page.names();
		t.mock.timers.tick(50);
		//channel 1 goes to the end of the other group
		page.view.change(MIX, many.map((channel) => channel.channel === 1 ? { ...channel, group: "B", order: 15, stereo: true } : channel));
		t.mock.timers.tick(500);
		assert.deepEqual(page.names(), names);
		area.finger("move", 0, 150);
		t.mock.timers.tick(50);
		const { address, args } = page.changes().at(-1);
		assert.equal(address, levelAddress(1, 3));
		area.finger("up", 0, 150);
		const sent = page.changes().length;
		t.mock.timers.tick(500);
		assert.notDeepEqual(page.names(), names);
		assert.ok(page.names().includes("Tom 1"));
		assert.equal(page.selected(), "Tom 1");
		assert.equal(level(page, "Tom 1"), String(page.changes().at(-1).args[0]));
		assert.equal(page.changes().length, sent, "arranging and stereo send nothing");
		assert.deepEqual(page.panButtons().map(({ disabled }) => disabled), [true, false, true], "100 % L and R are locked");
	});

	test("a change that is none of this mix's business disturbs nobody", async (t) =>
	{
		const page = await openMix(t, { channels: CHANNELS });
		const strip = page.strip("Bass");
		page.view.change({ ...MIX, label: "Anna", maxLevel: 5 }, structuredClone(CHANNELS));
		assert.equal(page.strip("Bass"), strip);
		assert.equal(page.byId.mixName.textContent, "Anna");
	});
});
