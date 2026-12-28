"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { CHANNEL_COLOURS } = require("../lib/channelColours.js");
const { loadPage } = require("./helpers/texts.js");

/** import a module of the browser */
const load = loadPage;

const TABLET = 12, PHONE = 8;
const toChannels = (labels) => labels.map((label, i) => ({ channel: i + 1, order: i, group: "", label }));
const summary = (pages) => pages.map(({ name, channels }) => `${name}: ${channels.length}`);

/** 12 drums, 8 bass and guitar, 10 keys and brass, 4 vocals, click, backing and guide */
const BAND = [
	"Kick In", "Kick Out", "Snare Top", "Snare Btm", "Overhead", "Hi-Hat", "Ride", "Tom 1", "Tom 2", "Tom 3", "Perc 1", "Perc 2",
	"Bass DI", "Bass Amp", "Gitarre 1", "Gitarre 2", "Gitarre 3", "Gitarre 4", "Akustik 1", "Akustik 2",
	"Keys 1", "Keys 2", "Keys 3", "Orgel", "Synth", "Trompete", "Posaune", "Saxofon 1", "Saxofon 2", "Saxofon 3",
	"Solo 1", "Solo 2", "Solo 3", "Solo 4", "Klick", "Backing", "Guide"
];

describe("groups and pages", () =>
{
	test("a band with 37 channels has 4 buttons on a tablet and 6 on a phone", async () =>
	{
		const { buildPages } = await load("pages");
		assert.deepEqual(summary(buildPages(toChannels(BAND), TABLET)),
			["Drums: 12", "Bass + Gitarre: 8", "Keys + Bläser: 10", "Gesang + Zuspieler: 7"]);
		assert.deepEqual(summary(buildPages(toChannels(BAND), PHONE)),
			["Drums 1: 8", "Drums 2: 4", "Bass + Gitarre: 8", "Keys + Bläser 1: 8", "Keys + Bläser 2: 2", "Gesang + Zuspieler: 7"]);
	});

	test("only channels of this mix count, and one page has no buttons", async () =>
	{
		const { buildPages } = await load("pages");
		const some = toChannels(BAND).filter(({ label }) => /Bass|Solo|Klick|Gitarre|Saxofon/.test(label));
		assert.deepEqual(summary(buildPages(some, TABLET)), ["Bass + Gitarre: 6", "Keys + Bläser: 3", "Gesang + Zuspieler: 5"], "no empty drums");
		assert.deepEqual(summary(buildPages(some.slice(0, 12), TABLET)), [": 12"]);
		assert.deepEqual(buildPages([], TABLET), []);
	});

	test("vocals and tracks only share a button while they fit on a page of a tablet", async () =>
	{
		const { buildPages } = await load("pages");
		const labels = (vocals) => [...Array.from({ length: vocals }, (_, i) => `Solo ${i + 1}`), "Klick", "Backing", "Guide"];
		assert.deepEqual(summary(buildPages(toChannels([...labels(9), "Kick"]), TABLET)), ["Drums: 1", "Gesang + Zuspieler: 12"]);
		assert.deepEqual(summary(buildPages(toChannels(labels(10)), TABLET)), ["Gesang: 10", "Zuspieler: 3"]);
	});

	test("titles of the admin area always win, the same title is one group", async () =>
	{
		const { buildPages } = await load("pages");
		const channels = toChannels(BAND).map((channel, i) => ({ ...channel, group: i < 2 ? "" : i < 20 ? "Band" : i < 30 ? "Gäste" : "Band" }));
		const pages = buildPages(channels, TABLET);
		assert.deepEqual(summary(pages), ["Weitere: 2", "Band 1: 12", "Band 2: 12", "Band 3: 1", "Gäste: 10"]);
		assert.equal(new Set(pages.flatMap((page) => page.channels)).size, 37, "nobody gets lost");
	});

	test("unknown names are not taken for tracks, and without any known name the pages have numbers", async () =>
	{
		const { buildPages } = await load("pages");
		const unknown = Array.from({ length: 13 }, (_, i) => `Ch ${i + 1}`);
		assert.deepEqual(summary(buildPages(toChannels(["Kick", ...unknown]), TABLET)), ["Drums: 1", "Weitere 1: 12", "Weitere 2: 1"]);
		assert.deepEqual(summary(buildPages(toChannels(unknown), TABLET)), ["1–12: 12", "13: 1"]);
	});
});

describe("suggestions by name", () =>
{
	test("German and English names", async () =>
	{
		const { lookOf, suggestGroups } = await load("suggest");
		const { orange, turquoise, blue, violet, pink, yellow, green, grey } = CHANNEL_COLOURS;
		const expected = [
			["Drums", orange, "bassdrum", ["Kick", "Bassdrum", "Bass Drum", "BD"]],
			["Drums", orange, "tom", ["Tom 1", "Floor Tom", "Rack-Tom", "TOM"]],
			["Drums", orange, "cymbals", ["OH L", "Overhead", "Becken", "Crash", "Ride"]],
			["Drums", orange, "hihat", ["HiHat", "Hi-Hat", "Hi Hat", "HH"]],
			["Bass + Gitarre", turquoise, "bass-guitar", ["Bass DI", "E-Bass", "Kontrabass"]],
			["Bass + Gitarre", blue, "acoustic-guitar", ["Akustik 1", "Acoustic", "Ac Gtr"]],
			["Bass + Gitarre", blue, "electric-guitar", ["Gitarre L", "Guitar", "Gtr 2", "Solo Gtr", "E-Git"]],
			["Keys + Bläser", violet, "synthesizer", ["Keys L", "Synth", "Keyboard"]],
			["Keys + Bläser", violet, "piano", ["Orgel", "Klavier", "Piano", "Organ"]],
			["Keys + Bläser", yellow, "trumpet", ["Trompete", "Trumpet"]],
			["Keys + Bläser", yellow, "saxophone", ["Saxofon 1", "Sax", "Saxophone"]],
			["Gesang", pink, "microphone", ["Gesang", "Lead Vox", "Vocals", "Solo 2", "Singer 1", "Sänger", "Gtr Vox", "Tom Vox"]],
			["Gesang", pink, "chor", ["Chor 1", "BV 2", "Choir", "Backing Vocals"]],
			["Zuspieler", grey, "metronome", ["Klick", "Click"]],
			["Drums", orange, "conga", ["Pauken", "Timpani", "Percussion"]],
			["Drums", orange, "vibraphone", ["Vibraphon", "Vibraphone"]],
			["Drums", orange, "xylophone", ["Xylophon", "Xylophone"]],
			["Keys + Bläser", yellow, "trombone", ["Bassposaune", "Bass Trombone"]],
			["Keys + Bläser", yellow, "flute", ["Klarinette", "Clarinet", "Fagott", "Bassoon", "Bassklarinette", "Bass Clarinet"]],
			["Keys + Bläser", yellow, "harp", ["Harfe", "Harp"]],
			["Zuspieler", grey, "audio-cable", ["Telefon", "Phone"]],
			["Zuspieler", green, "effekt", ["Donner", "Thunder", "Applaus", "Applause"]],
			["Zuspieler", grey, "sprechen", ["Talkback", "Guide", "Regie", "Erzähler", "Narrator", "Ansage", "Announcer"]],
			["Zuspieler", green, "note", ["Playback L", "Backing", "Tracks"]],
			["Zuspieler", grey, "hall", ["Hall", "Reverb", "Delay"]],
			["Weitere", grey, "", ["Ch 12", "", "Alex", "Halle", "Customer"]]
		];
		for(const [group, colour, icon, labels] of expected)
		{
			for(const label of labels)
			{
				assert.equal(suggestGroups([{ label }])[0].name, group, label);
				assert.deepEqual(lookOf({ label, colour: "", icon: "" }), { colour, icon: icon && `/images/instruments/${icon}.svg` }, label);
			}
		}
	});

	test("settings of the admin win, each on its own", async () =>
	{
		const { lookOf } = await load("suggest");
		assert.deepEqual(lookOf({ label: "Kick", colour: "#86CB97", icon: "" }), { colour: "#86CB97", icon: "/images/instruments/bassdrum.svg" });
		assert.deepEqual(lookOf({ label: "Kick", colour: "", icon: "/images/instruments/harp.svg" }), { colour: "#E3AC62", icon: "/images/instruments/harp.svg" });
	});

	test("every suggestion exists: colours to choose from and symbols that are there", async () =>
	{
		const source = fs.readFileSync(path.join(__dirname, "..", "web", "app", "suggest.js"), "utf-8");
		const colours = [...source.matchAll(/"(#[\dA-F]{6})"/g)].map((match) => match[1]);
		assert.deepEqual(colours.sort(), Object.values(CHANNEL_COLOURS).sort());
		const icons = [...source.matchAll(/, [A-Z]+, "([a-z-]+)"\)/g)].map((match) => match[1]);
		assert.ok(icons.length > 30);
		const files = fs.readdirSync(path.join(__dirname, "..", "web", "images", "instruments"));
		icons.forEach((icon) => assert.ok(files.includes(`${icon}.svg`), icon));
		["bassdrum", "chor", "effekt", "hall", "hihat", "sprechen", "tom", "video"].forEach((icon) => assert.ok(files.includes(`${icon}.svg`), icon));
	});

	test("dark text is easy to read on all eight colours", () =>
	{
		const luminance = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
			.map((c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
			.reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
		assert.equal(Object.keys(CHANNEL_COLOURS).length, 8);
		for(const [name, colour] of Object.entries(CHANNEL_COLOURS))
		{
			assert.ok((luminance(colour) + 0.05) / (luminance("#121417") + 0.05) >= 7, name);
		}
	});
});
