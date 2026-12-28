"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { FakeNode } = require("./helpers/fakeNode.js");
const { waitFor, startDesk, startMixer, connect, upgradeStatus, levelAddress, panAddress } = require("./helpers/harness.js");
const { loadPage } = require("./helpers/texts.js");

const env = { ADMIN_PASSWORD: "test-only" };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const load = loadPage;

/** mix 2 is locked, mix 3 is stereo, channel 4 is hidden in mix 1 */
const STATE = { uuid: "", name: "", sessionName: "", channels: [], auxes: [true, false, true].map((enabled) => ({ enabled, colour: "#993333", icon: "" })) };
const MIXES = { mixes: { 1: { maxLevel: -6, channels: [1, 2, 3] } } };
const start = async (t, options = {}) =>
{
	const desk = await startDesk(t, { stereo: "3", ...options.desk });
	return { desk, mixer: await startMixer(t, desk, { env, state: STATE, mixes: MIXES, ...options.mixer }) };
};

/** everything an admin must not send to the desk */
const FORBIDDEN = [
	["/Input_Channels/1/Aux_Send/1/send_on", [1]], ["/Input_Channels/1/fader", [0]], ["/Input_Channels/1/mute", [1]], ["/Input_Channels/1/Channel_Input/name", ["x"]],
	["/Aux_Outputs/1/fader", [0]], ["/Aux_Outputs/1/Buss_Trim/name", ["x"]], ["/Snapshots/Recall_Snapshot/2", []], ["/Snapshots/Current_Snapshot", [2]], ["/Console/Session/!", []],
	["/Group_Outputs/1/fader", [0]], [levelAddress(1, 1), [10.1]], [levelAddress(1, 1), [-151]], [levelAddress(1, 1), ["0"]], [levelAddress(1, 1), [null]], [levelAddress(1, 1), []],
	[levelAddress(1, 1), [1, 2]], [levelAddress(99, 1), [0]], [levelAddress(1, 99), [0]], [levelAddress(1, 3), [0]], [panAddress(1, 1), [0]]
];

describe("all mixes, the server", { concurrency: 4 }, () =>
{
	test("the admin changes level and panorama of the open mix, also of locked mixes, hidden channels and above the limit", async (t) =>
	{
		const { desk, mixer } = await start(t);
		const admin = await connect(t, mixer, { panel: true });
		assert.equal(admin.config.mayChange, true);
		assert.deepEqual(admin.config.aux.map(({ enabled }) => enabled), [true, false, true]);
		assert.equal(admin.config.channels.length, 4);
		for(const [mix, address, value] of [[1, levelAddress(4, 1), 10], [2, levelAddress(1, 2), -3], [3, panAddress(2, 3), 0.25]])
		{
			admin.openMix(mix);
			await admin.load(address);
			admin.send(address, [value]);
			await waitFor(() => desk.changes.some((msg) => msg.address === address && Math.abs(msg.args[0] - value) < 0.001), address);
		}
		assert.equal(desk.changes.length, 3);
	});

	test("nothing else reaches the desk, from the page, the old admin area and without an open mix", async (t) =>
	{
		const { desk, mixer } = await start(t);
		const [admin, idle] = [await connect(t, mixer, { panel: true, mix: 1 }), await connect(t, mixer, { panel: true })];
		const musician = await connect(t, mixer, { mix: 3 });
		await admin.load(levelAddress(1, 1));
		await musician.load(levelAddress(1, 3));
		const old = await connect(t, mixer, { admin: true });
		await old.load(levelAddress(1, 1));
		FORBIDDEN.forEach(([address, args]) => admin.send(address, args));
		for(const client of [idle, old])
		{
			[...FORBIDDEN, [levelAddress(1, 1), [-3]], [panAddress(1, 3), [0]]].forEach(([address, args]) => client.send(address, args));
		}
		for(const mix of [0, -1, 99, 1.5, "1", [1]])
		{
			idle.sendRaw(JSON.stringify({ mix }));
			idle.send(levelAddress(1, 1), [-3]);
		}
		musician.sendRaw(JSON.stringify({ mix: 2 }));
		musician.send(levelAddress(1, 2), [-3]);
		await sleep(500);
		assert.deepEqual(desk.changes, []);
	});

	test("a snapshot name doesn't count as another setting, so the old admin area stays connected", async (t) =>
	{
		//its own choice for channel 1, so nothing changes for anybody when the desk tells its mode
		const { desk, mixer } = await start(t, { mixer: { mixes: { ...MIXES, channels: { 1: { stereo: false } } } } });
		const [old, musician] = [await connect(t, mixer, { admin: true }), await connect(t, mixer, { mix: 1 })];
		desk.command("snapshot 2");
		await old.waitForMessage("/SnapshotName", ["Band 1"]); //the one from before may still be on its way
		await sleep(300);
		desk.command("inputs 1");
		await sleep(600);
		assert.equal(old.closed, false);
		//a real change still closes it, because its form shows the old values
		desk.command("inputs 2");
		await waitFor(() => old.closed, "the old admin area to load its form again");
		assert.equal(musician.closed, false);
		await waitFor(() => musician.config.snapshot === "Band 1", "the settings with the current name");
	});

	test("without a password the page is only for looking, also on the server itself", async (t) =>
	{
		const { desk, mixer } = await start(t, { mixer: { env: {} } });
		const admin = await connect(t, mixer, { panel: true, mix: 3 });
		assert.equal(admin.config.mayChange, false);
		assert.equal(await admin.load(levelAddress(1, 3)), -12);
		admin.send(levelAddress(1, 3), [-3]);
		admin.send(panAddress(1, 3), [0]);
		await sleep(400);
		assert.deepEqual(desk.changes, []);
	});

	test("the connection needs the token, whatever the query says", async (t) =>
	{
		const { mixer } = await start(t);
		assert.equal(await upgradeStatus(t, mixer, { path: "/admin?panel=1" }), 401);
		assert.equal(await upgradeStatus(t, mixer, { path: "/admin?panel=1", protocols: ["wrong"] }), 401);
		//a musician who calls himself admin stays a musician
		const musician = await connect(t, mixer, { query: "?panel=1", mix: 2 });
		assert.equal(musician.config.mayChange, undefined);
		assert.equal(musician.config.aux.length, 2);
	});

	test("opening mixes asks at most 40 questions per second, sends nothing, and musicians don't see the mix as used", async (t) =>
	{
		const { desk, mixer } = await start(t, { desk: { channels: 48, auxes: 12, stereo: "1,3,5" }, mixer: { state: { ...STATE, auxes: [] } } });
		const musician = await connect(t, mixer);
		const admin = await connect(t, mixer, { panel: true });
		const from = desk.received.length, startedAt = Date.now();
		for(const mix of [1, 2, 3, 4, 5])
		{
			admin.openMix(mix);
			for(let channel = 1; channel <= 48; channel++)
			{
				admin.send(levelAddress(channel, mix) + "/?");
			}
			await sleep(100);
		}
		//only the last one matters. The others would take 5 s
		await waitFor(() => admin.messages.filter(({ address }) => /Aux_Send\/5\/send_level$/.test(address)).length === 48, "the last mix");
		const seconds = (Date.now() - startedAt) / 1000, count = desk.received.length - from;
		assert.ok(seconds < 4, `${seconds} s`);
		assert.ok(count <= seconds * 40 + 10, `${count} questions in ${seconds} s`);
		assert.deepEqual(desk.changes, []);
		assert.deepEqual(musician.inUse ?? [], []);
	});

	test("the admin gets new settings and names without another connection, and only values of the open mix", async (t) =>
	{
		const { desk, mixer } = await start(t);
		const admin = await connect(t, mixer, { panel: true, mix: 1 });
		await admin.load(levelAddress(1, 1));
		desk.command(`set ${levelAddress(1, 3)} -1`);
		desk.command("set /Aux_Outputs/2/Buss_Trim/name Gesang");
		await waitFor(() => admin.config.aux[1].label === "Gesang", "the name");
		const authorization = "Basic " + Buffer.from("admin:test-only").toString("base64");
		const overview = await (await fetch(mixer.url + "/admin/overview", { headers: { authorization } })).json();
		assert.equal(overview.mixes[0].devices, 0, "the admin is no musician");
		const response = await fetch(mixer.url + "/admin/mixes", { method: "POST", headers: { authorization, "Content-Type": "application/json" }, body: JSON.stringify({ action: "channels", mix: 1, show: [4] }) });
		assert.equal(response.status, 200, await response.text());
		await waitFor(() => admin.config.aux[0].channels.length === 4, "the visible channels");
		assert.equal(admin.closed, false);
		assert.ok(admin.messages.every(({ address }) => address === "/SnapshotName" || address.includes("/Aux_Send/1/")), JSON.stringify(admin.messages));
	});

	test("two admins and two musicians move the same fader: all see the same afterwards, and so does the desk", async (t) =>
	{
		const { desk, mixer } = await start(t, { mixer: { mixes: { mixes: {} } } });
		const { createModel } = await load("model");
		const people = await Promise.all([{ panel: true }, { panel: true }, {}, {}].map(async (who) =>
		{
			const client = await connect(t, mixer, { ...who, mix: 1 });
			const model = createModel({ send: (message) => client.sendRaw(JSON.stringify(message)), onChange() {} });
			client.deliver = (message) => model.receive(message.address, message.args);
			let seen = 0;
			const timer = setInterval(() => { while(seen < client.messages.length) { client.deliver(client.messages[seen++]); } }, 1);
			t.after(() => { clearInterval(timer); model.close(); });
			model.open({ channel: 1, stereo: false, maxLevel: 10 }, [1]);
			return model;
		}));
		await waitFor(() => people.every((model) => model.level(1) !== undefined), "the values");
		people.forEach((model) => assert.ok(model.hold(1)));
		for(let i = 0; i < 40; i++)
		{
			people.forEach((model, who) =>
			{
				const own = -40 + who * 10 + i / 10;
				model.setLevel(1, own);
				assert.equal(model.level(1), own, "whoever holds it sees his own value");
			});
			await sleep(10);
		}
		for(const model of people)
		{
			model.release(1);
			await sleep(30);
		}
		await sleep(300);
		const levels = people.map((model) => model.level(1));
		assert.equal(new Set(levels).size, 1, String(levels));
		assert.ok(Math.abs(desk.changes.at(-1).args[0] - levels[0]) < 0.001);
	});

	test("above the limit nothing jumps for the musician, he can only go down", async (t) =>
	{
		const { desk, mixer } = await start(t);
		const [admin, musician] = [await connect(t, mixer, { panel: true, mix: 1 }), await connect(t, mixer, { mix: 1 })];
		await musician.load(levelAddress(1, 1));
		await admin.load(levelAddress(1, 1));
		admin.send(levelAddress(1, 1), [3]);
		await musician.waitForMessage(levelAddress(1, 1), [3]);
		musician.send(levelAddress(1, 1), [5]);
		musician.send(levelAddress(1, 1), [2]);
		await admin.waitForMessage(levelAddress(1, 1), [2]);
		assert.deepEqual(desk.changes.map(({ args }) => args[0]), [3, 2]);
	});
});

describe("all mixes, the page", () =>
{
	for(const direction of [1, -1])
	{
		test(`fine: smaller steps ${direction > 0 ? "up" : "down"}, switching while dragging doesn't jump, the arrow keys too`, async () =>
		{
			globalThis.document = { documentElement: { clientWidth: 1180, clientHeight: 820 }, createElement: () => new FakeNode(), createRange: () => ({ selectNodeContents() {}, getClientRects: () => [] }) };
			globalThis.ResizeObserver = class { observe() {} disconnect() {} };
			const [{ createModel }, { createFaders }, { toPosition }] = [await load("model"), await load("faders"), await load("scale")];
			let isFine = false;
			const model = createModel({ send() {}, onChange() {} });
			const container = new FakeNode();
			const faders = createFaders(container, { model, isVertical: () => true, isLocked: () => false, isPanFixed: () => false, isFine: () => isFine, onSelect() {} });
			model.open({ channel: 1, stereo: true, maxLevel: 10 }, [1]);
			model.receive(levelAddress(1, 1), [-12]);
			model.receive(panAddress(1, 1), [0.5]);
			faders.show([{ channel: 1, label: "Vox", colour: "#fff" }]);
			const [area] = container.children[0].all("area"), [knob] = container.children[0].all("knob"), [bar] = container.children[0].all("panBar"), [panKnob] = bar.all("panKnob");
			container.children[0].all("track")[0].clientHeight = 400;
			const at = () => toPosition(model.level(1));

			area.finger("down", 0, 300);
			area.finger("move", 0, 300 - direction * 48); //8 px don't count
			const coarse = model.level(1);
			assert.ok(Math.abs(at() - toPosition(-12) - direction * 0.1) < 0.002);
			isFine = true;
			area.finger("move", 0, 300 - direction * 48);
			assert.equal(model.level(1), coarse, "no jump");
			area.finger("move", 0, 300 - direction * 88);
			assert.ok(Math.abs(at() - toPosition(-12) - direction * 0.125) < 0.002);
			isFine = false;
			const before = model.level(1);
			area.finger("move", 0, 300 - direction * 88);
			assert.equal(model.level(1), before, "no jump back either");
			area.finger("up", 0, 300 - direction * 88);

			for(const key of direction > 0 ? ["ArrowUp", "ArrowRight"] : ["ArrowDown", "ArrowLeft"])
			{
				const steps = [false, true].map((fine) =>
				{
					isFine = fine;
					const [level, pan] = [at(), model.pan(1)];
					knob.press(key);
					panKnob.press(key);
					return [Math.abs(at() - level), Math.abs(model.pan(1) - pan)];
				});
				assert.ok(steps[1][0] > 0 && steps[1][0] < steps[0][0] / 2, JSON.stringify(steps));
				assert.ok(steps[1][1] > 0 && steps[1][1] < steps[0][1] / 2, JSON.stringify(steps));
			}
			model.close();
		});
	}
});
