"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

/** everything that has to fit together: the server, the pages for musicians and the admin area */
const PARTS = ["index.js", "lib", "web/index.html", "web/app", "admin"];

/** files are only read again after they have changed */
let last = {};

function listFiles(root, name)
{
	const file = path.join(root, name);
	return fs.statSync(file).isDirectory() ? fs.readdirSync(file).sort().flatMap((child) => listFiles(root, `${name}/${child}`)) : [name];
}

/**
 * A short name for the content of these files. It changes with every update, nobody has to count.
 * @param {string} root
 */
function readVersion(root)
{
	const files = PARTS.flatMap((part) => listFiles(root, part));
	const state = root + files.map((name) => { const { mtimeMs, size } = fs.statSync(path.join(root, name)); return `${name} ${mtimeMs} ${size}`; }).join();
	if(state === last.state)
	{
		return last.version;
	}
	const hash = crypto.createHash("sha256");
	for(const name of files)
	{
		hash.update(name).update(fs.readFileSync(path.join(root, name)));
	}
	last = { state, version: hash.digest("hex").slice(0, 12) };
	return last.version;
}

/** Tell a page which version it belongs to */
function addVersion(html, version)
{
	return html.replace('<meta name="version" content="">', `<meta name="version" content="${version}">`);
}

module.exports = { readVersion, addVersion };
