"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { waitFor, startDesk, startMixer, connect, levelAddress } = require("./helpers/harness.js");
const { FakeNode } = require("./helpers/fakeNode.js");
const { openMix } = require("./helpers/openMix.js");
const { loadPage, ready } = require("./helpers/texts.js");
const { LANGUAGES, SUGGESTED_GROUPS, text, getLanguage, setLanguage } = require("../lib/texts.js");

const ROOT = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf-8").replaceAll("\r\n", "\n");
const list = (folder) => fs.readdirSync(path.join(ROOT, folder)).filter((file) => file.endsWith(".js")).map((file) => `${folder}/${file}`);

/** key => text. One and several are one text */
function flatten(content, prefix = "")
{
	return Object.entries(content).flatMap(([name, value]) => typeof value === "string" ? [[prefix + name, [value]]] :
		"one" in value && "other" in value ? [[prefix + name, [value.one, value.other]]] : flatten(value, `${prefix}${name}.`));
}
const ALL = Object.fromEntries(Object.entries(LANGUAGES).map(([language, content]) => [language, new Map(flatten(content))]));

const PAGES = ["web/index.html", "admin/panel/index.html", "admin/noPassword.html"];
const SHOWING = [...list("web/app"), ...list("admin/panel")];
const SERVER = ["index.js", "lib/mixAdmin.js", "lib/channelAdmin.js", "lib/presets.js", "lib/settings.js", "lib/adminAuth.js", "lib/config/safeFiles.js"];
/** these files shorten their keys */
const PREFIX = { "admin/panel/allMixes.js": "allMixes.", "admin/panel/presets.js": "presets.", "admin/panel/settings.js": "settings.", "lib/settings.js": "settings.", "lib/config/safeFiles.js": "server.files." };
const withoutComments = (code) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[\s;{,)])\/\/ ?[^\n]*/g, "$1");

/** strings in the ${…} of a template */
const insideOf = (template) => [...template.matchAll(/\$\{((?:[^{}]|\{[^{}]*\})*)\}/g)].flatMap(([, code]) => stringsOf(code));

/** everything between quotes, "…" for what is only known later */
const stringsOf = (code) => [...code.matchAll(/"((?:[^"\\\n]|\\.)*)"|`((?:\$\{(?:[^{}`]|\{[^{}]*\}|`[^`]*`)*\}|[^`\\]|\\.)*)`/g)].flatMap(([, plain, template]) => plain !== undefined ? [plain] : [template, ...insideOf(template)]);

describe("the texts", () =>
{
	test("both languages have the same texts, with the same values in them, and none is empty", () =>
	{
		assert.deepEqual([...ALL.en.keys()].sort(), [...ALL.de.keys()].sort());
		const valuesOf = (texts) => [...new Set(texts.join(" ").match(/\{\w+\}/g) ?? [])].sort();
		for(const [key, texts] of ALL.de)
		{
			const english = ALL.en.get(key);
			assert.equal(english.length, texts.length, key);
			assert.deepEqual(valuesOf(english), valuesOf(texts), key);
			assert.ok([...texts, ...english].every((content) => content.trim() !== ""), key);
		}
		//German words in the English texts
		const german = [...ALL.en].filter(([, texts]) => /[äöüß„]|\b(?:und|nicht|der|die|das|Pult|Kanal|Kanäle|Mixe|Pegel)\b/i.test(texts.join(" "))).map(([key]) => key);
		assert.deepEqual(german, []);
	});

	test("no page has a text of its own", () =>
	{
		for(const file of PAGES)
		{
			const page = read(file).replace(/<!--[\s\S]*?-->|<style[\s\S]*?<\/style>|<head>[\s\S]*?<\/head>|<svg[\s\S]*?<\/svg>/g, "");
			const words = [...page.matchAll(/>([^<>]*\p{L}{2}[^<>]*)</gu)].map(([, content]) => content.trim());
			assert.deepEqual(words.filter((word) => !["AuxPilot", "Aux", "Pilot", "Docker", "docker compose up -d", "{localURL}", "0 dB"].includes(word)), [], file);
			assert.doesNotMatch(page, /\s(?:aria-label|title|placeholder)="(?!Admin")/, file);
		}
		for(const file of SHOWING.filter((name) => !["web/app/suggest.js", "web/app/element.js"].includes(name)))
		{
			const code = withoutComments(read(file));
			assert.doesNotMatch(code, /[äöüßÄÖÜ„“…]/, file);
			assert.deepEqual([...code.matchAll(/(?:textContent|title|label|placeholder)(?::| =) ["`]([^"`]*\p{L}{2}[^"`]*)["`]/gu)].map(([, content]) => content).filter((content) => !content.startsWith("${")), [], file);
			//a sentence, or a word with a capital letter that is no key of the browser, event or class
			const phrases = stringsOf(code).filter((content) => /^[A-Z][a-z]+(?: [a-zA-Z]+)+[.?!]?$/.test(content));
			assert.deepEqual(phrases, [], file);
		}
		for(const file of SERVER)
		{
			const refusals = [...withoutComments(read(file)).matchAll(/new Refusal\(\d+, (["`][^"`]*)/g)].map(([, content]) => content);
			assert.deepEqual(refusals, [], file);
		}
	});

	test("every text that is asked for exists, and every text is asked for", () =>
	{
		const used = new Set(), missing = [];
		for(const file of [...SHOWING, ...SERVER])
		{
			const code = withoutComments(read(file)), prefix = PREFIX[file] ?? "";
			for(const [, name, key] of code.matchAll(/(?<![\w.])(text|later|t|l|createButton|createField|texts\.text)\("([\w.-]+)"/g))
			{
				const full = ["t", "l"].includes(name) ? prefix + key : key;
				ALL.de.has(full) || missing.push(`${file}: ${full}`);
			}
			for(const content of stringsOf(code))
			{
				//a template can mean several texts
				const pattern = content.replace(/\$\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}/g, "\0").replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll("\0", ".+");
				if(/^[\w\\.+ -]+$/.test(pattern) && !/^[.+]+$/.test(pattern))
				{
					const matches = new RegExp(`^(?:${prefix.replaceAll(".", "\\.")})?${pattern}$`);
					ALL.de.forEach((_, key) => { matches.test(key) && used.add(key); });
				}
			}
		}
		for(const file of PAGES)
		{
			for(const [, key] of read(file).matchAll(/data-(?:text|label)="([\w.-]+)"/g))
			{
				ALL.de.has(key) ? used.add(key) : missing.push(`${file}: ${key}`);
			}
		}
		assert.deepEqual(missing, []);
		//names of the groups and symbols are looked up by what is saved
		const unused = [...ALL.de.keys()].filter((key) => !used.has(key) && !key.startsWith("app.groups.") && !key.startsWith("fields.icons."));
		assert.deepEqual(unused, []);
		const icons = fs.readdirSync(path.join(ROOT, "web", "images", "instruments")).filter((file) => file.endsWith(".svg")).map((file) => file.slice(0, -4));
		assert.deepEqual(Object.keys(LANGUAGES.de.fields.icons).sort(), icons.sort());
	});

	test("an unknown language is never used, an unknown text is an error", (t) =>
	{
		t.after(() => setLanguage("de"));
		for(const language of [undefined, null, "fr", "constructor", "__proto__", {}, 1])
		{
			setLanguage(language);
			assert.equal(getLanguage(), "en");
		}
		assert.throws(() => text("app.nothing"));
		assert.equal(text("overview.devices", { count: 1 }, "en").includes("devices"), false);
		//values are never read as a pattern
		assert.ok(text("mixes.closeTitle", { name: "$& {name}" }, "en").includes("$& {name}"));
	});

	test("suggested groups are shown in the chosen language, own ones never change", async (t) =>
	{
		const { nameOfGroup, ...texts } = await ready;
		t.after(() => texts.setLanguage("de"));
		const { buildPages } = await loadPage("pages"), { suggestGroups } = await loadPage("suggest");
		globalThis.document = { documentElement: {}, querySelectorAll: () => [] };
		const channels = [["Gesang", true], ["Gesang", true], ["Drums", true], ["Meine Leute", false]]
			.flatMap(([group, isGroupSuggested], i) => Array.from({ length: 5 }, (_, n) => ({ channel: i * 5 + n + 1, order: i * 5 + n, label: "x", group, isGroupSuggested })));
		const pages = buildPages(channels, 12);
		assert.deepEqual(pages.map(({ name }) => name), ["Gesang", "Drums", "Meine Leute"]);
		texts.setLanguage("en");
		assert.deepEqual(pages.map(({ name }) => name), [LANGUAGES.en.app.groups.Gesang, "Drums", "Meine Leute"]);
		//somebody has typed the name
		assert.equal(nameOfGroup({ name: "Gesang", isSuggested: false }), "Gesang");
		//what is suggested doesn't depend on the language
		for(const label of ["Lead Vox", "Gesang 1", "Bass", "Posaune", "Trombone", "Klick", "?"])
		{
			assert.ok(SUGGESTED_GROUPS.includes(suggestGroups([{ label }])[0].name), label);
		}
	});
});

describe("changing the language in an open mix", () =>
{
	const CHANNELS = Array.from({ length: 20 }, (_, i) => ({ channel: i + 1, label: `Ch ${i + 1}`, order: i, group: i < 10 ? "Gesang" : "Eigene", isGroupSuggested: i < 10, colour: "", icon: "", stereo: false }));

	for(const [width, height] of [[390, 844], [1024, 768]])
	{
		test(`${width} x ${height}: a fader that is held goes on, nothing jumps and nothing is sent`, async (t) =>
		{
			const texts = await ready;
			t.after(() => texts.setLanguage("de"));
			const page = await openMix(t, { width, height, channels: CHANNELS });
			const all = (node) => [node, ...(node.children ?? []).filter((child) => child instanceof FakeNode).flatMap(all)];
			document.querySelectorAll = () => Object.values(page.byId).flatMap(all);
			const isPhone = width < 600;
			page.tabs()[isPhone ? 2 : 1].click();
			page.setSizes();
			const name = page.names()[1];
			const area = isPhone ? page.strip(name) : page.strip(name).all("area")[0], knob = page.strip(name).all("knob")[0];
			const move = (at) => { area.finger("move", isPhone ? at : 0, isPhone ? 0 : -at); t.mock.timers.tick(100); };
			area.finger("down", 0, 0);
			move(30);
			move(60);
			const before = { page: page.page(), names: page.names(), selected: page.selected(), sent: page.changes().length, lock: page.byId.lock.textContent, level: knob.attributes["aria-valuetext"] };
			assert.match(before.level, /,/);
			assert.ok(before.sent > 0);

			for(const [language, mark] of [["en", "."], ["de", ","], ["en", "."]])
			{
				texts.setLanguage(language);
				t.mock.timers.tick(100);
				assert.equal(document.documentElement.lang, language);
				assert.equal(page.changes().length, before.sent, "nothing is sent");
				assert.deepEqual([page.page(), page.names(), page.selected()], [before.page, before.names, before.selected]);
				assert.equal(knob.attributes["aria-valuetext"], before.level.replace(",", mark));
				assert.equal(page.byId.lock.textContent, LANGUAGES[language].app.mix.lock);
				assert.ok(page.tabs()[0].textContent.startsWith(LANGUAGES[language].app.groups.Gesang));
				assert.ok(page.tabs().at(-1).textContent.startsWith("Eigene"));
			}
			//still held, and it goes on from where it was
			move(62);
			assert.equal(page.changes().length, before.sent + 1);
			area.finger("up", isPhone ? 62 : 0, isPhone ? 0 : -62);
			assert.match(knob.attributes["aria-valuetext"], /\./);
		});
	}

	test("stage, mono and unknown levels", async (t) =>
	{
		const texts = await ready;
		t.after(() => texts.setLanguage("de"));
		const page = await openMix(t, { stereo: false, channels: CHANNELS.slice(0, 3) });
		document.querySelectorAll = () => [];
		texts.setLanguage("en");
		const words = page.byId.stage.querySelector(".tiles").children.map(({ attributes }) => JSON.stringify(attributes)).join(" ");
		assert.match(words, /-?12\.0 dB|−12\.0 dB/);
		assert.equal(page.changes().length, 0);
	});
});

const env = { ADMIN_PASSWORD: "test-only" };
const headers = { Authorization: "Basic " + Buffer.from("admin:test-only").toString("base64"), "Content-Type": "application/json" };
const post = async (mixer, what, request, more = {}) => fetch(`${mixer.url}/admin/${what}`, { method: "POST", headers: { ...headers, ...more }, body: JSON.stringify(request) });
const change = (mixer, language, more) => post(mixer, "settings", { action: "language", language }, more);

describe("changing the language, the server", { concurrency: 4 }, () =>
{
	test("everybody gets it at once without a new connection, the desk notices nothing, it stays after a restart", async (t) =>
	{
		const desk = await startDesk(t), mixer = await startMixer(t, desk, { env });
		const musician = await connect(t, mixer, { mix: 1 }), admin = await connect(t, mixer, { admin: true, mix: 1 });
		await musician.load(levelAddress(1, 1));
		assert.equal(musician.config.language, "de");
		//what is asked by the way is over
		for(let before = -1; before !== desk.received.length;)
		{
			before = desk.received.length;
			await new Promise((resolve) => setTimeout(resolve, 700));
		}
		const files = ["global.json", "state.json"].map((file) => JSON.stringify(mixer.readConfig(file)));
		const received = desk.received.length;
		assert.equal((await change(mixer, "en")).status, 200);
		await waitFor(() => musician.config.language === "en" && admin.config.language === "en", "the new language");
		assert.equal(musician.closed || admin.closed, false);
		await new Promise((resolve) => setTimeout(resolve, 300));
		//after 2 s of silence the server asks whether the console is still there, that has nothing to do with it
		assert.deepEqual(desk.received.slice(received).filter(({ address }) => address !== "/Console/Aux_Outputs/modes/?"), [], "neither a value nor a question");
		assert.equal(mixer.readConfig("mixes.json").language, "en");
		assert.deepEqual(["global.json", "state.json"].map((file) => JSON.stringify(mixer.readConfig(file))), files);

		//the connection works on
		musician.send(levelAddress(1, 1), [-7]);
		await waitFor(() => desk.changes.some(({ args }) => args[0] === -7), "the level");
		assert.equal(desk.changes.length, 1);

		await mixer.stop();
		const again = await startMixer(t, desk, { env, mixes: mixer.readConfig("mixes.json") });
		const page = await (await fetch(again.url)).text();
		assert.match(page, /<html lang="en">/);
		assert.ok(page.includes(LANGUAGES.en.app.connection.connecting), "also before there is a connection");
		assert.ok(page.includes(LANGUAGES.en.app.picker.title));
		assert.equal((await (await fetch(again.url + "/manifest.json")).json()).lang, "en");
		assert.equal(await (await fetch(again.url + "/admin")).text(), LANGUAGES.en.server.login);
		const refused = await post(again, "mixes", { action: "nothing" });
		assert.equal(refused.status, 400);
		assert.ok((await refused.text()).includes(LANGUAGES.en.server.invalid));
		assert.match(again.output, /AuxPilot ready to use/);
	});

	test("nobody but the admin changes it, and only to a language there is", async (t) =>
	{
		const desk = await startDesk(t), mixer = await startMixer(t, desk, { env });
		const musician = await connect(t, mixer, { mix: 1 });
		assert.equal((await change(mixer, "en", { Authorization: "" })).status, 401);
		assert.equal((await change(mixer, "en", { Origin: "http://other.test" })).status, 403);
		for(const language of ["fr", "", null, undefined, 1, {}, ["en"], "constructor", "__proto__"])
		{
			assert.equal((await change(mixer, language)).status, 400, String(language));
		}
		for(const message of [{ language: "en" }, { action: "language", language: "en" }, { config: { language: "en" } }])
		{
			musician.sendRaw(JSON.stringify(message));
		}
		await new Promise((resolve) => setTimeout(resolve, 300));
		assert.equal((await (await fetch(mixer.url + "/admin/overview", { headers })).json()).language, "de");
		assert.equal(musician.config.language, "de");
		//musicians don't get the texts of the admin area
		const page = await (await fetch(mixer.url)).text();
		assert.equal(page.includes(LANGUAGES.de.settings.password.isMissing), false);
	});

	test("a new installation is in English, and so is a language in the file that doesn't exist", async (t) =>
	{
		for(const mixes of [undefined, { mixes: {}, language: "xx" }])
		{
			const mixer = await startMixer(t, await startDesk(t), { env, mixes, language: null });
			assert.match(await (await fetch(mixer.url)).text(), /<html lang="en">/);
			assert.equal((await connect(t, mixer)).config.language, "en");
		}
	});

	test("without a password the help page is in the chosen language too", async (t) =>
	{
		const mixer = await startMixer(t, await startDesk(t), { mixes: { mixes: {}, language: "en" } });
		const page = await (await fetch(mixer.url + "/admin/password")).text();
		assert.match(page, /<html lang="en">/);
		assert.ok(page.includes(LANGUAGES.en.password.title));
		assert.doesNotMatch(page, /\{localURL\}|\*\*/);
	});

	test("the backup before loading a preset is known by its mark, in both languages, also one from before", async (t) =>
	{
		const uuid = "11111111-1111-4111-8111-111111111111", own = "22222222-2222-4222-8222-222222222222";
		const preset = (name, id) => ({ uuid: id, name, sessionName: "", lastChanged: "2025-01-01T00:00:00.000Z", auxes: [{ enabled: true, colour: "#112233", icon: "" }], channels: [{ enabled: true, displayOrder: 1, title: "", icon: "" }] });
		const mixer = await startMixer(t, await startDesk(t), { env, mixes: { mixes: {}, language: "en" }, presets: [preset("Vor dem Laden", uuid), preset("Show", own)] });
		const presets = async () => (await fetch(mixer.url + "/admin/presets", { headers })).json();
		const names = async () => (await presets()).map(({ name, isAutomatic }) => [name, isAutomatic]);
		const automatic = LANGUAGES.en.presets.automatic;
		assert.deepEqual((await names()).sort(), [[automatic, true], ["Show", false]].sort());
		//both names stay reserved, whatever the language is
		for(const name of ["Vor dem Laden", automatic, automatic.toUpperCase()])
		{
			assert.equal((await post(mixer, "presets", { action: "save", name })).status, 400, name);
		}
		const seen = await (await fetch(`${mixer.url}/admin/presets/${own}`, { headers })).json();
		assert.equal((await post(mixer, "presets", { action: "load", uuid: own, key: seen.key, devices: seen.devices, losing: seen.losing })).status, 200);
		assert.equal((await presets()).filter(({ isAutomatic }) => isAutomatic).length, 1);
		assert.equal((await presets()).length, 2);
		const marked = mixer.readConfig("mixes.json").automaticPreset;
		assert.ok(marked && marked !== uuid);
		//the original finds nothing it doesn't know
		assert.ok(mixer.readConfig("presets.json").every((saved) => !("isAutomatic" in saved)));
		await change(mixer, "de");
		assert.deepEqual((await names()).sort(), [["Show", false], ["Vor dem Laden", true]]);
	});

	test("a group stays a suggested one until somebody types its name", async (t) =>
	{
		const mixer = await startMixer(t, await startDesk(t), { env });
		const look = async () => (await fetch(mixer.url + "/admin/overview", { headers })).json();
		const arrange = async (groups, more) =>
		{
			const response = await post(mixer, "channels", { action: "arrange", arrangement: (await look()).arrangement, groups, ...more });
			assert.equal(response.status, 200, await response.text());
			return Object.fromEntries((await look()).channels.map(({ channel, group, isGroupSuggested }) => [channel, [group, isGroupSuggested]]));
		};
		const moved = await arrange([{ name: "Gesang", channels: [1, 2] }, { name: "Meine", channels: [3, 4] }], { own: [1, 2, 3, 4] });
		assert.deepEqual(moved, { 1: ["Gesang", true], 2: ["Gesang", true], 3: ["Meine", false], 4: ["Meine", false] });
		const typed = await arrange([{ name: "Gesang", channels: [1, 2] }, { name: "Drums", channels: [3, 4] }], { own: [1, 2, 3, 4], typed: "Drums" });
		assert.deepEqual(typed, { 1: ["Gesang", true], 2: ["Gesang", true], 3: ["Drums", false], 4: ["Drums", false] });
	});
});
