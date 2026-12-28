"use strict";

/**
 * Checks everything start-offline-editor.cmd needs and creates the settings for the first start.
 * node tools/prepare-offline.js <folder>. Ends with 1 when AuxPilot must not be started.
 */

const dgram = require("node:dgram");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { getIPAddresses } = require("../lib/utils/utils.js");
const { listOthers, getListenAddress } = require("../lib/offline.js");
const { findPrograms, isNode } = require("../lib/portUsers.js");

const file = path.join(process.argv[2] ?? "offline", "config", "global.json");

function stop(...lines)
{
	console.log(["", ...lines, "", "Nothing was started."].join("\n"));
	process.exit(1);
}

function readConfig()
{
	if(!fs.existsSync(file))
	{
		//the offline software uses the address of the network card, not 127.0.0.1
		const config = { debug: false, server: { port: 80 }, osc: { port: 8000 }, desk: { ip: getIPAddresses()[0] ?? "127.0.0.1", port: 9000 }, externalDevices: [] };
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, JSON.stringify(config, null, 2));
		return config;
	}
	try
	{
		const config = JSON.parse(fs.readFileSync(file, "utf-8"));
		if([config.server.port, config.osc.port, config.desk.port].every((port) => Number(port) > 0) && config.desk.ip)
		{
			return config;
		}
	}
	catch(err) {} //the same as an incomplete file
	return stop(`The file ${file} is damaged or incomplete.`, "Delete it and start again, then a new one is created.");
}

const isFree = (socket, open) => new Promise((resolve) =>
{
	socket.once("error", () => resolve(false));
	open(() => socket.close(() => resolve(true)));
});

async function main()
{
	const config = readConfig();
	const others = listOthers(config);
	if(others.length > 0)
	{
		stop(`The settings contain ${others.join(", ")}. That is not this computer.`, "Only the offline software on this computer is allowed here, never a real console.",
			`Does this computer have another network address now? Then delete ${file} and start again.`);
	}

	const [webPort, oscPort, deskPort] = [config.server.port, config.osc.port, config.desk.port].map(Number);
	const web = net.createServer(), udp = dgram.createSocket("udp4");
	for(const [name, isPortFree, protocol, port] of [
		["web server port", await isFree(web, (done) => web.listen(webPort, done)), "tcp", webPort],
		["OSC receive port", await isFree(udp, (done) => udp.bind(oscPort, getListenAddress(config.desk.ip), done)), "udp", oscPort]
	])
	{
		const programs = findPrograms(protocol, port);
		if(programs.some(isNode))
		{
			//also when Windows would allow both, because only one of them gets the answers
			stop(`The ${name} ${port} is in use (${programs.join(", ")}).`, "That is probably AuxPilot, still running. Press Ctrl+C in its window and start again here.");
		}
		if(!isPortFree)
		{
			//only Windows tells the names, so without one it may be AuxPilot as well
			const maybeOurs = programs.length ? [] : ["Maybe AuxPilot is still running. Then press Ctrl+C in its window and start again here."];
			stop(`The ${name} ${port} is in use${programs.length ? ` (${programs.join(", ")})` : ""}.`, ...maybeOurs, ...protocol === "udp" ? [
				"The offline software opens this port, too. Here a program holds it on the same address as AuxPilot, so only one of them can work."
			] : [`End the other program or enter another port in ${file}.`]);
		}
	}

	const programs = findPrograms("udp", deskPort);
	if(programs.some(isNode))
	{
		stop(`The simulated console is still running on port ${deskPort}. It would answer instead of the offline software.`, "Press Ctrl+C in its window and start again here.");
	}

	console.log([
		"Enter this in the offline software under Setup > External Control:",
		"",
		`   IP address   ${config.desk.ip}`,
		`   Send         ${oscPort}`,
		`   Receive      ${deskPort}`,
		"",
		programs.length ? `Port ${deskPort} is already used by: ${programs.join(", ")}` : `Nothing listens on port ${deskPort} yet. That comes as soon as External Control is turned on.`,
		"",
		"If the offline software reports \"Windows socket error 10048\", another program holds one of the ports.",
		"Then turn External Control off, close all other windows of AuxPilot and turn it on again."
	].join("\n"));
}

main();
