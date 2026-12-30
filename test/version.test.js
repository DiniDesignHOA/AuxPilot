"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { startDesk, startMixer, connect } = require("./helpers/harness.js");

describe("version of page and server", { concurrency: true }, () =>
{
	const versionOf = (html) => /<meta name="version" content="(.*?)">/.exec(html)[1];

	test("both are the same, until the files change while the server is running", async (t) =>
	{
		const mixer = await startMixer(t, await startDesk(t));
		const { config } = await connect(t, mixer);
		const load = async (url) => versionOf(await (await fetch(mixer.url + url)).text());
		assert.match(config.version, /^[0-9a-f]{12}$/);
		assert.equal(await load("/"), config.version);
		assert.equal(await load("/index.html"), config.version);
		fs.appendFileSync(path.join(mixer.dir, "web", "app", "main.js"), "\n//update");
		assert.notEqual(await load("/"), config.version);
		assert.match(mixer.output, /Please restart it/);
	});

	test("a page of another version is loaded again once, then it asks to restart the server", async () =>
	{
		const { checkVersion } = await import("../web/app/version.js");
		const stored = {};
		let reloads = 0, content = "new";
		globalThis.document = { querySelector: () => ({ content }) };
		globalThis.location = { reload: () => { reloads++; } };
		globalThis.sessionStorage = { getItem: (key) => stored[key] ?? null, setItem: (key, value) => { stored[key] = value; } };
		assert.equal(checkVersion("new"), "ok");
		assert.equal(checkVersion("old"), "reloading");
		assert.equal(checkVersion("old"), "restartServer");
		assert.equal(checkVersion("new"), "ok", "after restarting the server");
		assert.equal(checkVersion(undefined), "reloading", "a server that doesn't know versions");
		assert.equal(checkVersion(undefined), "restartServer");
		assert.equal(reloads, 2);
		content = "";
		assert.equal(checkVersion(undefined), "reloading", "an old server delivers the page without a version");
		assert.equal(checkVersion(undefined), "restartServer");
		globalThis.sessionStorage = { getItem() { throw new Error(); } };
		assert.equal(checkVersion("x"), "restartServer", "never loads itself forever");
	});
});
