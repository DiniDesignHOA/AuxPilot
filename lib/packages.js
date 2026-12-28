"use strict";

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const read = (file) => { try { return JSON.parse(fs.readFileSync(file, "utf-8")); } catch(err) { return null; } };

/**
 * Whether everything AuxPilot needs is there in the right version. npm writes the second file when it is completely done.
 * @param {string} folder - of AuxPilot
 */
function isInstalled(folder)
{
	const wanted = read(path.join(folder, "package-lock.json"))?.packages;
	const present = read(path.join(folder, "node_modules", ".package-lock.json"))?.packages;
	return Boolean(wanted && present) && Object.entries(wanted).every(([name, { dev, devOptional, optional, resolved }]) =>
		!name || dev || devOptional || optional || (present[name]?.resolved === resolved && fs.existsSync(path.join(folder, name, "package.json"))));
}

/** Download them. Needs the internet, but not Git @returns {boolean} whether it worked */
function install(folder)
{
	const bin = path.dirname(process.execPath);
	const npm = [path.join(bin, "node_modules"), path.join(bin, "..", "lib", "node_modules")].map((modules) => path.join(modules, "npm", "bin", "npm-cli.js")).find((file) => fs.existsSync(file));
	const args = ["ci", "--omit=dev", "--no-audit", "--no-fund", "--loglevel=error"];
	const options = { cwd: folder, stdio: "inherit" };
	const { status } = npm ? spawnSync(process.execPath, [npm, ...args], options) : spawnSync("npm", args, options);
	return status === 0 && isInstalled(folder);
}

module.exports = { isInstalled, install };
