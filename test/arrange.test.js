"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { registerHooks } = require("node:module");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

//the addresses the browser uses
const ROOTS = { "/app/": "../web/app/", "/admin/panel/": "../admin/panel/" };
registerHooks({
	resolve(specifier, context, next)
	{
		const root = Object.keys(ROOTS).find((prefix) => specifier.startsWith(prefix));
		return next(root ? pathToFileURL(path.join(__dirname, ROOTS[root], specifier.slice(root.length))).href : specifier, context);
	}
});
const { ready } = require("./helpers/texts.js");
const load = () => ready.then(() => import("../admin/panel/arrange.js"));

/** channels as the server describes them, without any settings */
const channelsOf = (...names) => names.map((label, i) => ({ label, deskName: label, ownName: "", channel: i + 1, order: i + 1, group: "", colour: "", icon: "", noIcon: false, stereo: false, isGroupAuto: true }));

/** what the server makes of it */
function apply(channels, { groups, own, auto })
{
	const order = groups.flatMap((group) => group.channels);
	const isUntitled = groups[0].name === "";
	return channels.map((channel) => ({
		...channel,
		order: order.indexOf(channel.channel) + 1,
		group: groups.find((group) => group.channels.includes(channel.channel)).name,
		isGroupAuto: isUntitled || auto.includes(channel.channel) || channel.isGroupAuto && !own.includes(channel.channel)
	}));
}
const show = (groups) => groups.map(({ name, channels }) => `${name}: ${channels.join(" ")}`);

describe("groups and order in the admin area", () =>
{
	const BAND = ["Kick", "Snare", "Bass", "Solo 1", "Solo 2", "Klick"];

	test("a channel comes to the end of its new group, everything else stays as it was suggested", async () =>
	{
		const { groupsOf, moveToGroup } = await load();
		const channels = channelsOf(...BAND);
		assert.deepEqual(show(groupsOf(channels)), ["Drums: 1 2", "Bass + Gitarre: 3", "Gesang + Zuspieler: 4 5 6"]);
		const request = moveToGroup(channels, [6, 1], "Bass + Gitarre");
		assert.deepEqual(show(request.groups), ["Drums: 2", "Bass + Gitarre: 3 1 6", "Gesang + Zuspieler: 4 5"]);
		assert.deepEqual([request.own, request.auto], [[1, 6], [2, 3, 4, 5]]);
		//from now on only what is touched is told
		const next = moveToGroup(apply(channels, request), [2], "Neu");
		assert.deepEqual(show(next.groups), ["Bass + Gitarre: 3 1 6", "Gesang + Zuspieler: 4 5", "Neu: 2"], "an empty group is gone");
		assert.deepEqual([next.own, next.auto], [[2], []]);
	});

	test("moving a channel swaps neighbours of a group and doesn't make titles", async () =>
	{
		const { groupsOf, moveChannel } = await load();
		const channels = channelsOf("Kick", "Bass", "Snare");
		const request = moveChannel(channels, 1, 1);
		assert.deepEqual(request, { groups: [{ name: "", channels: [3, 2, 1] }], own: [], auto: [] });
		assert.deepEqual(show(groupsOf(apply(channels, request))), ["Drums: 3 1", "Bass + Gitarre: 2"]);
		assert.equal(moveChannel(channels, 1, -1), null);
		assert.equal(moveChannel(channels, 2, 1), null);
	});

	test("groups can be renamed and moved", async () =>
	{
		const { moveGroup, newGroupName, renameGroup } = await load();
		const channels = channelsOf(...BAND);
		const renamed = apply(channels, renameGroup(channels, "Drums", "Gruppe 1"));
		assert.deepEqual(renamed.map(({ isGroupAuto }) => isGroupAuto), [false, false, true, true, true, true]);
		assert.equal(newGroupName(renamed), "Gruppe 2");
		assert.deepEqual(show(moveGroup(renamed, "Gruppe 1", 1).groups), ["Bass + Gitarre: 3", "Gruppe 1: 1 2", "Gesang + Zuspieler: 4 5 6"]);
		assert.equal(moveGroup(renamed, "Gruppe 1", -1), null);
		assert.equal(renameGroup(renamed, "Drums", "X"), null, "somebody else was faster");
	});

	test("the question before \"Alles automatisch\" counts what really changes", async () =>
	{
		const { moveToGroup, planAuto } = await load();
		let channels = channelsOf(...BAND, "Kick");
		assert.equal(planAuto(channels).all.changed, 0);

		channels[2] = { ...channels[2], colour: "#F2909D" };
		channels[3] = { ...channels[3], colour: "#F2909D" }; //the same as suggested
		channels[4] = { ...channels[4], noIcon: true };
		let plan = planAuto(channels);
		assert.deepEqual([plan.all.changed, plan.all.own, plan.rest.changed], [2, 2, 0]);

		channels = apply(channels, moveToGroup(channels, [1], "Bass + Gitarre"));
		channels[1] = { ...channels[1], label: "Trompete", deskName: "Trompete" }; //another session
		plan = planAuto(channels);
		assert.deepEqual([plan.all.changed, plan.all.own, plan.rest.changed], [4, 3, 1]);
		assert.deepEqual(show(plan.rest.request.groups), ["Drums: 7", "Bass + Gitarre: 3 1", "Gesang + Zuspieler: 4 5 6", "Keys + Bläser: 2"]);
		assert.deepEqual([plan.rest.request.reset, plan.rest.request.auto], [[], [2]]);
		assert.deepEqual(plan.all.request.groups.map(({ name }) => name), [""]);
	});

	test("\"Automatisch\" for the last channel that was moved ends with suggestions again", async () =>
	{
		const { moveGroup, moveToGroup, moveToSuggested } = await load();
		const channels = channelsOf(...BAND);
		const moved = apply(channels, moveToGroup(channels, [6], "Drums"));
		assert.deepEqual(moveToSuggested(moved, [6]).groups.map(({ name }) => name), [""]);
		//but an own order of the groups stays
		const turned = apply(moved, moveGroup(moved, "Drums", 1));
		assert.deepEqual(show(moveToSuggested(turned, [6]).groups), ["Bass + Gitarre: 3", "Drums: 1 2", "Gesang + Zuspieler: 4 5 6"]);
	});

	test("an own name decides, and when it tells nothing the one on the desk does", async () =>
	{
		const { lookOf } = await import("../web/app/suggest.js");
		const look = (label, deskName) => lookOf({ label, deskName, colour: "", icon: "" }).icon.split("/").pop();
		assert.equal(look("Trompete", "Ch 14"), "trumpet.svg");
		assert.equal(look("Anna", "Vox 3"), "microphone.svg");
		assert.equal(look("Anna", "Ch 14"), "");
		assert.equal(lookOf({ label: "Kick", colour: "", icon: "", noIcon: true }).icon, "");
	});
});

test("a name for a preset can be typed, and Enter saves it", async () =>
{
	const { FakeNode } = require("./helpers/fakeNode.js");
	globalThis.document = { createElement: () => new FakeNode() };
	await ready;
	const { createPresets } = await import("../admin/panel/presets.js");
	const sent = [];
	const page = createPresets(async (request) => { sent.push(request); return null; }).element;
	const [input] = page.all("presetNew")[0].children;
	input.value = "Show";
	//false would keep the browser from typing the letter
	assert.notEqual(input.onkeydown({ key: "S" }), false);
	assert.deepEqual(sent, []);
	input.onkeydown({ key: "Enter" });
	assert.deepEqual(sent, [{ action: "save", name: "Show" }]);
});
