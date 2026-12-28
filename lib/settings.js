"use strict";

const net = require("node:net");
const { MAX_PER_SECOND } = require("./refresh.js");
const { text } = require("./texts.js");
const { isThisComputer } = require("./offline.js");
const { listCards, readNetworks } = require("./network.js");

const MAX_DEVICES = 32;
const MAX_NAME_LENGTH = 60;

/** browsers refuse to open these, see https://fetch.spec.whatwg.org/#port-blocking */
const BLOCKED_PORTS = new Set([1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110,
	111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601,
	636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);

/**
 * The connection settings as the page shows them
 * @typedef {object} Settings
 * @property {string} deskAddress
 * @property {number} deskPort
 * @property {number} webPort
 * @property {number} oscPort
 * @property {boolean} debug
 * @property {number} snapshotReadsPerSecond
 * @property {boolean} switchOnSends - raising a level turns on a send that is off on the desk
 * @property {string} musiciansNetwork - name of the network card musicians may use, "" is all of them
 * @property {string} consoleNetwork - name of the network card that leads to the console
 * @property {Array<{name: string, address: string, port: number, receives: boolean, receivesOwn: boolean}>} devices
 */

/** @returns {Settings} */
function describe(config, snapshotReadsPerSecond, switchOnSends, networks)
{
	return {
		deskAddress: config.desk.ip ?? "", deskPort: Number(config.desk.port),
		webPort: Number(config.server.port), oscPort: Number(config.osc.port),
		debug: config.debug === true, snapshotReadsPerSecond, switchOnSends,
		musiciansNetwork: networks.musicians, consoleNetwork: networks.console,
		devices: (config.externalDevices ?? []).map(({ name, ip, port, broadcast, loopback }) =>
			({ name: String(name ?? ""), address: String(ip ?? ""), port: Number(port), receives: broadcast === true, receivesOwn: loopback === true }))
	};
}

/** The content of global.json, in the form of the original. Whatever else is in there stays */
function toConfig(settings, config)
{
	return {
		...config, debug: settings.debug,
		server: { ...config.server, port: settings.webPort },
		osc: { ...config.osc, port: settings.oscPort },
		desk: { ...config.desk, ip: settings.deskAddress, port: settings.deskPort },
		externalDevices: settings.devices.map(({ name, address, port, receives, receivesOwn }) => ({ broadcast: receives, name, ip: address, port, loopback: receivesOwn }))
	};
}

/** fields of a page are texts */
const readNumber = (value) => typeof value === "number" ? value : /^\s*\d{1,5}\s*$/.test(value) ? Number(value) : NaN;
const isPort = (port) => Number.isInteger(port) && port >= 1 && port <= 65535;

/** "10.0.0" or "10.0.0.256" look like a name, but they are typing mistakes */
const isHostName = (host) => host.length <= 253 && /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/i.test(host);

/** @returns {string|undefined} the key of a message */
function checkAddress(address)
{
	if(!net.isIPv4(address))
	{
		return isHostName(address) ? undefined : "address";
	}
	const first = Number(address.split(".")[0]);
	//nothing, everybody in the network, or a whole group of devices
	return first === 0 || first >= 224 || address.endsWith(".255") ? "noDevice" : undefined;
}

/**
 * Check everything the admin has entered
 * @param {any} input
 * @param {Array<string>} ownAddresses - of this computer
 * @param {import("./network.js").Networks} networks - the current choice. It may stay while a card is missing
 * @param {boolean} [isOffline] - only this computer is allowed, see lib/offline.js
 * @returns {{settings: Settings, errors: Object.<string, string>}} errors: field => message, for example "devices.0.port"
 */
function readSettings(input, ownAddresses, networks, isOffline = false)
{
	const errors = {};
	const fail = (field, key) => { errors[field] ??= text(`settings.errors.${key}`); };
	const readAddress = (value) => typeof value === "string" ? value.trim() : "";
	const devices = Array.isArray(input?.devices) ? input.devices : [];
	const { musicians: musiciansNetwork, console: consoleNetwork } = readNetworks({ musicians: input?.musiciansNetwork, console: input?.consoleNetwork });
	const settings = {
		deskAddress: readAddress(input?.deskAddress), deskPort: readNumber(input?.deskPort),
		webPort: readNumber(input?.webPort), oscPort: readNumber(input?.oscPort),
		debug: input?.debug === true, snapshotReadsPerSecond: readNumber(input?.snapshotReadsPerSecond), switchOnSends: input?.switchOnSends === true,
		musiciansNetwork, consoleNetwork,
		devices: devices.slice(0, MAX_DEVICES).map((device) => ({
			name: typeof device?.name === "string" ? device.name.trim() : "", address: readAddress(device?.address), port: readNumber(device?.port),
			receives: device?.receives === true, receivesOwn: device?.receivesOwn === true
		}))
	};

	for(const field of ["webPort", "oscPort"])
	{
		if(!isPort(settings[field]))
		{
			fail(field, "port");
		}
	}
	const cards = listCards().map(({ name }) => name);
	for(const [field, before] of [["musiciansNetwork", networks.musicians], ["consoleNetwork", networks.console]])
	{
		if(settings[field] && settings[field] !== before && !cards.includes(settings[field]))
		{
			fail(field, "networkGone");
		}
	}
	if(BLOCKED_PORTS.has(settings.webPort))
	{
		fail("webPort", "blockedPort");
	}
	const { snapshotReadsPerSecond: reads } = settings;
	if(!Number.isInteger(reads) || reads < 0 || reads > MAX_PER_SECOND)
	{
		fail("snapshotReadsPerSecond", "snapshotReads");
	}

	const isOwn = (address) => address.startsWith("127.") || address.toLowerCase() === "localhost" || ownAddresses.includes(address);
	const used = new Set();
	const checkTarget = (address, port, addressField, portField) =>
	{
		const problem = checkAddress(address);
		if(problem)
		{
			fail(addressField, problem);
		}
		else if(isOffline && !isThisComputer(address))
		{
			fail(addressField, "offline");
		}
		if(!isPort(port))
		{
			fail(portField, "port");
		}
		if(isOwn(address) && port === settings.oscPort)
		{
			fail(portField, "self"); //it would talk to itself without end
		}
		const target = `${address.toLowerCase()}:${port}`;
		if(!problem && used.has(target))
		{
			fail(addressField, "duplicate"); //it would get everything twice
		}
		used.add(target);
	};
	checkTarget(settings.deskAddress, settings.deskPort, "deskAddress", "deskPort");
	settings.devices.forEach(({ name, address, port }, i) =>
	{
		if(!name || name.length > MAX_NAME_LENGTH)
		{
			fail(`devices.${i}.name`, "name");
		}
		checkTarget(address, port, `devices.${i}.address`, `devices.${i}.port`);
	});
	if(devices.length > MAX_DEVICES)
	{
		fail("devices", "tooMany");
	}
	return { settings, errors };
}

/**
 * Why a port can't be opened
 * @param {Error} err
 * @param {number} port
 */
const explainPortError = (err, port) => text(`settings.errors.${{ EADDRINUSE: "portInUse", EACCES: "portForbidden" }[err.code] ?? "portFailed"}`, { port, reason: err.code ?? err.message });

module.exports = { describe, toConfig, readSettings, explainPortError };
