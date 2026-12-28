"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { levelAddress, panAddress } = require("./helpers/harness.js");
const { openMix } = require("./helpers/openMix.js");
const { loadPage } = require("./helpers/texts.js");

/** import a module of the browser */
const load = loadPage;

describe("phone or tablet", () =>
{
	const layout = async (width, height, view = "faders", hasStage = true) => (await load("layout")).chooseLayout({ width, height, view, hasStage });

	test("the shorter side of the window decides", async () =>
	{
		for(const [width, height] of [[390, 844], [844, 390], [932, 430], [375, 550], [590, 820], [375, 1024]])
		{
			const { isPhone, pageSize } = await layout(width, height);
			assert.deepEqual([isPhone, pageSize], [true, 8], `${width} x ${height}`);
		}
		for(const [width, height] of [[1180, 820], [1024, 768], [820, 1180], [744, 1133], [782, 820]])
		{
			assert.equal((await layout(width, height)).isPhone, false, `${width} x ${height}`);
		}
	});

	test("a strip is never narrower than 64 px, there are never more than 12", async () =>
	{
		for(let width = 600; width <= 2600; width += 7)
		{
			for(const height of [600, 820, 1180])
			{
				for(const view of ["faders", "both"])
				{
					const { pageSize, isStacked } = await layout(width, height, view);
					const room = view === "both" && !isStacked ? width - 360 : width;
					assert.ok(pageSize >= 1 && pageSize <= 12);
					assert.ok((room - (pageSize - 1)) / pageSize >= 64, `${width} px, ${view}: ${pageSize}`);
				}
			}
		}
		assert.equal((await layout(1180, 820, "both")).pageSize, 12);
		assert.equal((await layout(1024, 768, "faders")).pageSize, 12);
		assert.equal((await layout(1024, 768, "both")).pageSize, 10);
	});

	test("an upright tablet has faders above the stage and never less channels side by side than fit", async () =>
	{
		for(const [width, height] of [[820, 1180], [744, 1133], [768, 954], [768, 1024], [820, 1090], [834, 1194], [1024, 1366], [800, 1280]])
		{
			const { isStacked, pageSize } = await layout(width, height, "both");
			assert.equal(isStacked, true, `${width} x ${height}`);
			assert.equal(pageSize, Math.min(12, Math.floor((width + 1) / 65)), `${width} x ${height}`);
		}
		assert.equal((await layout(1180, 820, "both")).isStacked, false);
		assert.equal((await layout(700, 720, "both")).isStacked, false, "too low");
	});

	test("a wedge has no stage, a phone not both at once", async () =>
	{
		assert.equal((await layout(1180, 820, "both", false)).view, "faders");
		assert.equal((await layout(390, 844, "both")).view, "faders");
		assert.equal((await layout(390, 844, "stage")).view, "stage");
	});
});

const channel = (number, label, more = {}) => ({ channel: number, order: number, group: "", label, icon: "", colour: "", stereo: false, ...more });
const drums = (count) => Array.from({ length: count }, (_, i) => channel(i + 1, `Tom ${i + 1}`));
const WITH_BASS = [...drums(12), ...Array.from({ length: 4 }, (_, i) => channel(13 + i, `Bass ${i + 1}`))];

describe("the view of a mix", () =>
{
	test("another view and turning the device keep the channel, and show its page", async (t) =>
	{
		const mix = await openMix(t, { channels: WITH_BASS });
		assert.deepEqual(mix.tabs().map((tab) => tab.textContent), ["Drums", "Bass + Gitarre"]);
		mix.strip("Tom 11").all("name")[0].click();
		assert.equal(mix.selected(), "Tom 11");
		const isShown = (label, names) =>
		{
			assert.equal(mix.selected(), "Tom 11", label);
			assert.ok(mix.names().includes("Tom 11"), label);
			assert.deepEqual(mix.names(), names, label);
		};
		const all = drums(12).map(({ label }) => label);

		mix.byId.showBoth.click();
		assert.deepEqual(mix.tabs().map((tab) => tab.textContent), ["Drums 1", "Drums 2", "Bass + Gitarre"]);
		assert.equal(mix.page(), 1);
		isShown("both", all.slice(10));
		mix.byId.showStage.click();
		isShown("stage", all);
		mix.byId.showBoth.click();
		mix.resize(768, 1024);
		isShown("upright", all.slice(0, 11));
		mix.resize(390, 844);
		isShown("phone", all.slice(8));
		mix.resize(844, 390);
		isShown("phone on its side", all.slice(8));
		mix.resize(1024, 768);
		assert.equal(mix.page(), 1);
		isShown("back again, still both", all.slice(10));
		mix.byId.showFaders.click();
		isShown("faders", all);
		assert.deepEqual(mix.changes(), [], "nothing is sent");
	});

	test("changing the page during a movement never moves another channel", async (t) =>
	{
		const mix = await openMix(t, { channels: WITH_BASS });
		const area = mix.strip("Tom 1").all("area")[0];
		area.finger("down", 50, 300);
		area.finger("move", 50, 260);
		mix.tabs()[1].onclick();
		mix.setSizes();
		assert.deepEqual(mix.names(), ["Bass 1", "Bass 2", "Bass 3", "Bass 4"]);
		const count = mix.changes().length;
		const last = mix.changes().at(-1);
		assert.equal(last.address, levelAddress(1, 3), "the final value of the moved channel is sent");
		assert.ok(last.args[0] > -12);
		area.finger("move", 50, 100);
		mix.strip("Bass 1").all("area")[0].finger("move", 50, 100);
		area.finger("up", 50, 100);
		t.mock.timers.tick(1000);
		assert.equal(mix.changes().length, count, "the finger does nothing any more");
	});

	/** all things a finger can move, on a tablet and on a phone */
	const MOVABLE = {
		"vertical fader": { from: [1180, 820], to: [820, 1180], node: (mix) => mix.strip("Tom 2").all("area")[0], path: [[50, 300], [50, 250], [50, 230]] },
		"panorama of a strip": { from: [1180, 820], to: [820, 1180], node: (mix) => mix.strip("Tom 2").all("panBar")[0], path: [[50, 10], [70, 10], [78, 10]] },
		"tile on the stage": { from: [1180, 820], to: [820, 1180], view: "showStage", node: (mix) => mix.tile("Tom 2"), path: [[100, 200], [130, 230], [150, 240]] },
		"horizontal fader": { from: [390, 844], to: [844, 390], node: (mix) => mix.strip("Tom 2"), path: [[100, 20], [130, 20], [140, 20]] },
		"fader of a phone on its side": { from: [844, 390], to: [390, 844], node: (mix) => mix.strip("Tom 2").all("area")[0] ?? mix.strip("Tom 2"), path: [[50, 300], [50, 250], [50, 230]] },
		"fader without a new layout": { from: [1180, 820], to: [1100, 820], node: (mix) => mix.strip("Tom 2").all("area")[0], path: [[50, 300], [50, 250], [50, 230]] }
	};
	for(const [name, { from, to, view, node, path }] of Object.entries(MOVABLE))
	{
		for(const isLate of [true, false])
		{
			test(`turning the device during a movement keeps the last value: ${name}${isLate ? ", finger reports first" : ""}`, async (t) =>
			{
				/** what is sent and shown after the movement, with or without turning the device in the middle of it */
				const run = async (isTurned) =>
				{
					const mix = await openMix(t, { width: from[0], height: from[1], channels: WITH_BASS });
					if(view)
					{
						mix.byId[view].click();
					}
					const target = node(mix);
					target.finger("down", ...path[0]);
					target.finger("move", ...path[1]);
					t.mock.timers.tick(1);
					target.finger("move", ...path[2]); //not sent yet, the last message was just now
					if(isTurned)
					{
						mix.turn(...to);
						if(isLate)
						{
							target.finger("move", 700, 700);
						}
						mix.resize(...to);
						target.finger("move", 20, 20);
						node(mix).finger("move", 20, 20);
						target.finger("up", 20, 20);
					}
					else
					{
						target.finger("up", ...path[2]);
					}
					t.mock.timers.tick(1000);
					node(mix).finger("down", ...path[0]);
					node(mix).finger("up", ...path[0]);
					t.mock.timers.reset();
					return { changes: mix.changes(), shown: mix.byId.faders.all("knob").map(({ attributes }) => attributes["aria-valuenow"]), selected: mix.selected() };
				};
				const expected = await run(false);
				assert.ok(expected.changes.length > 0);
				assert.equal(expected.selected, "Tom 2");
				assert.deepEqual(await run(true), expected);
			});
		}
	}

	test("turning the device keeps mix, group, view, lock and the fixed panorama, and sends nothing", async (t) =>
	{
		const mix = await openMix(t, { width: 1180, height: 820, channels: WITH_BASS });
		mix.byId.showBoth.click();
		mix.tabs()[1].onclick();
		mix.strip("Bass 3").all("name")[0].click();
		mix.byId.fixPan.click();
		mix.byId.lock.click();
		for(const size of [[820, 1180], [1180, 820], [390, 844], [844, 390], [820, 1180]])
		{
			mix.resize(...size);
			assert.equal(mix.selected(), "Bass 3");
			assert.equal(mix.tabs()[mix.page()].textContent, "Bass + Gitarre");
			assert.equal(mix.byId.fixPan.attributes["aria-pressed"], "true");
			assert.equal(mix.byId.lock.attributes["aria-pressed"], "true");
		}
		assert.equal(mix.byId.mix.dataset.view, "both");
		assert.deepEqual(mix.changes(), []);
	});

	test("the end of full screen ends a movement with its last value", async (t) =>
	{
		for(const type of ["fullscreenchange", "webkitfullscreenchange"])
		{
			const mix = await openMix(t, { channels: WITH_BASS });
			const area = mix.strip("Tom 1").all("area")[0];
			area.finger("down", 50, 200);
			area.finger("move", 50, 230);
			t.mock.timers.tick(1);
			area.finger("move", 50, 240);
			document.dispatchEvent(new Event(type));
			const sent = mix.changes();
			const shown = mix.byId.faders.all("knob")[0].attributes["aria-valuenow"];
			assert.ok(sent.at(-1).args[0] < -12);
			area.finger("move", 50, 390);
			area.finger("up", 50, 390);
			t.mock.timers.tick(1000);
			assert.deepEqual(mix.changes(), sent);
			assert.equal(mix.byId.faders.all("knob")[0].attributes["aria-valuenow"], shown);
			t.mock.timers.reset();
		}
	});

	test("vertical faders: tapping only selects, dragging moves, sideways does nothing", async (t) =>
	{
		const mix = await openMix(t, { channels: WITH_BASS });
		const area = mix.strip("Tom 3").all("area")[0];
		area.finger("down", 50, 20);
		area.finger("move", 53, 22);
		area.finger("up", 53, 22);
		assert.equal(mix.selected(), "Tom 3");
		area.finger("down", 50, 200);
		area.finger("move", 90, 205);
		area.finger("up", 90, 260);
		assert.deepEqual(mix.changes(), []);
		area.finger("down", 50, 200);
		area.finger("move", 50, 240);
		area.finger("up", 50, 240);
		assert.ok(mix.changes().at(-1).args[0] < -12, "down is quieter");
	});

	test("the panorama of a strip moves with its bar, but not when it is fixed or mono", async (t) =>
	{
		const mix = await openMix(t, { channels: WITH_BASS });
		const drag = () =>
		{
			const bar = mix.strip("Tom 2").all("panBar")[0];
			bar.finger("down", 50, 10);
			bar.finger("move", 78, 10);
			bar.finger("up", 78, 10);
		};
		drag();
		assert.deepEqual(mix.changes(), [{ address: panAddress(2, 3), args: [0.7], touch: 1 }]);
		mix.byId.fixPan.click();
		drag();
		assert.equal(mix.changes().length, 1);
		t.mock.timers.reset();

		const mono = await openMix(t, { channels: WITH_BASS, stereo: false });
		const bar = mono.strip("Tom 2").all("panBar")[0];
		bar.finger("down", 50, 10);
		bar.finger("move", 78, 10);
		bar.finger("up", 78, 10);
		assert.deepEqual(mono.changes(), []);
	});

	test("stereo channels: left and right are locked, middle and dragging work", async (t) =>
	{
		const mix = await openMix(t, { channels: [channel(1, "Kick"), channel(2, "Overhead", { stereo: true })] });
		assert.deepEqual(mix.panButtons().map(({ disabled }) => disabled), [false, false, false], "a mono channel");
		mix.strip("Overhead").all("name")[0].click();
		assert.deepEqual(mix.panButtons().map(({ disabled }) => disabled), [true, false, true]);
		assert.equal(mix.byId.selectedValue.textContent, "Stereo, Mitte");
		mix.panButtons()[0].onclick(); //also without the button being disabled
		mix.panButtons()[2].onclick();
		assert.deepEqual(mix.changes(), []);

		const bar = mix.strip("Overhead").all("panBar")[0];
		bar.finger("down", 50, 10);
		bar.finger("move", 78, 10);
		bar.finger("up", 78, 10);
		assert.equal(mix.byId.selectedValue.textContent, "Stereo, rechts 40 %");
		mix.panButtons()[1].onclick();
		assert.deepEqual(mix.changes().map(({ args }) => args[0]), [0.7, 0.5]);

		mix.byId.fixPan.click();
		assert.ok(mix.panButtons().every(({ disabled }) => disabled), "fixed locks the middle, too");
	});

	test("a new name on the desk moves the channel to its group, but not under a finger", async (t) =>
	{
		const channels = WITH_BASS.map((entry) => ({ ...entry }));
		const mix = await openMix(t, { channels });
		const area = mix.strip("Tom 1").all("area")[0];
		area.finger("down", 50, 300);
		area.finger("move", 50, 260);
		channels[0].label = "Bass 5";
		mix.view.renameChannel(1, "Bass 5");
		assert.equal(mix.names()[0], "Bass 5");
		assert.equal(mix.page(), 0, "still under the finger");
		area.finger("up", 50, 260);
		t.mock.timers.tick(600);
		assert.equal(mix.page(), 1);
		assert.equal(mix.selected(), "Bass 5");
	});

	test("levels are invisible without data and disappear when it stops", async (t) =>
	{
		const mix = await openMix(t, { channels: [channel(1, "Kick"), channel(2, "Overhead", { stereo: true })] });
		const heights = () => mix.byId.faders.all("meter").map(({ style }) => style.height ?? "0");
		assert.deepEqual(heights(), ["0", "0", "0", "0"]);
		mix.view.setExampleMeters({ 1: [-20, -10], 2: [-20, -10] });
		const [kick, kickRight, left, right] = heights().map(parseFloat);
		assert.ok(kick === right && left < right && kickRight === 0);
		assert.equal(mix.byId.exampleMeters.hidden, false, "marked as example");
		t.mock.timers.tick(1500);
		assert.deepEqual(heights(), ["0", "0", "0", "0"]);
		assert.equal(mix.byId.exampleMeters.hidden, true);
	});
});

test("a stereo channel uses the whole width in the middle", async () =>
{
	const { spreadPan, formatPan } = await load("scale");
	assert.deepEqual([0, 0.25, 0.5, 0.75, 1].map(spreadPan), [[0, 0], [0, 0.5], [0, 1], [0.5, 1], [1, 1]]);
	assert.deepEqual([0.5, 0.33, 1].map((pan) => formatPan(pan, true)), ["Stereo, Mitte", "Stereo, links 34 %", "Stereo, rechts 100 %"]);
});
