"use strict";

const { execFileSync } = require("node:child_process");
const os = require("node:os");

/**
 * Which network card is for what. The choice is the name of the card, because its address changes with the
 * network. A card that is missing is never replaced by another one: then nobody gets in, or nothing goes out.
 *
 * Musicians: every connection is checked by the address it was made to. AuxPilot doesn't listen on that address
 * alone, because macOS only lets normal users open port 80 on all addresses at once.
 * Console: the OSC port is opened on the address of that card only.
 */

/** @typedef {{musicians: string, console: string}} Networks - names of network cards, "" is all of them */

/** what macOS calls "en0" in its settings, for example "Wi-Fi" @returns {Object.<string, string>} */
const readPorts = (output) => Object.fromEntries([...output.matchAll(/^Hardware Port: (.+)\r?\nDevice: (\S+)/gm)].map(([, label, name]) => [name, `${label} (${name})`]));

let labels = null;

/** Windows and Linux tell names people know */
function findLabel(name)
{
	if(process.platform !== "darwin")
	{
		return name;
	}
	if(!labels)
	{
		labels = {};
		try
		{
			labels = readPorts(execFileSync("networksetup", ["-listallhardwareports"], { encoding: "utf-8", timeout: 5000 }));
		}
		catch(err) {} //"en0" has to do
	}
	return labels[name] ?? name;
}

/** @returns {Array<{name: string, label: string, address: string}>} the network cards that are connected, with their first address */
function listCards(interfaces = os.networkInterfaces())
{
	return Object.entries(interfaces).flatMap(([name, addresses]) =>
	{
		const found = (addresses ?? []).find(({ family, internal }) => (family === "IPv4" || family === 4) && !internal);
		return found ? [{ name, label: findLabel(name), address: found.address }] : [];
	});
}

/** @returns {string|undefined} the address of this card, nothing while it is missing */
const findAddress = (name, cards = listCards()) => cards.find((card) => card.name === name)?.address;

/** IPv6 sockets show IPv4 addresses as ::ffff:10.0.0.2 */
const clean = (address) => String(address ?? "").replace(/^::ffff:/i, "");
const isLoopback = (address) => address === "::1" || /^127\./.test(address);

/**
 * Whether somebody may connect to the web server. This computer always gets in, over localhost
 * @param {string} localAddress - the address of this computer the connection was made to
 * @param {string} name - the card for the musicians
 */
function mayConnect(localAddress, name, cards = listCards())
{
	const address = clean(localAddress);
	return !name || isLoopback(address) || (address !== "" && address === findAddress(name, cards));
}

/** @returns {Networks} what is stored, without anything that isn't a name */
function readNetworks(stored)
{
	const read = (name) => typeof name === "string" ? name : "";
	return { musicians: read(stored?.musicians), console: read(stored?.console) };
}

module.exports = { listCards, readPorts, findAddress, mayConnect, readNetworks, isLoopback };
