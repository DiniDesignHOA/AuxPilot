"use strict";

const fs = require("node:fs");
const path = require("node:path");
const osc = require("osc");

const pad = (number, length = 2) => String(number).padStart(length, "0");
const formatDate = (date) => [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("-");
const formatTime = (date) => [date.getHours(), date.getMinutes(), date.getSeconds()].map((part) => pad(part)).join(":") + "." + pad(date.getMilliseconds(), 3);

/** Bundles contain messages or more bundles */
const listMessages = (packet) => packet.packets ? packet.packets.flatMap(listMessages) : [packet];

/** The type tells a whole number (i) from one with decimals (f), desks can be particular about that */
const formatArgument = ({ type, value }) => `${type}:${value instanceof Uint8Array ? Buffer.from(value).toString("hex") : JSON.stringify(value)}`;

function formatPacket(data)
{
	try
	{
		return listMessages(osc.readPacket(data, { metadata: true })).map(({ address, args = [] }) => [address, ...args.map(formatArgument)].join("\t"));
	}
	catch(err)
	{
		return [`not readable\t${Buffer.from(data).toString("hex")}`];
	}
}

/**
 * Write all OSC messages of both directions with their time into a new file. It contains names
 * of a show, so it must never get into the repository. IP addresses are left out.
 * @param {string} folder
 * @param {(err: Error) => void} onError - nothing more is written then
 * @throws when the file can't be created
 */
function createCapture(folder, onError)
{
	fs.mkdirSync(folder, { recursive: true });
	const now = new Date();
	const file = path.join(folder, `mitschnitt-${formatDate(now)}_${formatTime(now).replace(/[:.]/g, "-")}.txt`);
	const target = fs.openSync(file, "wx");
	let isBroken = false;
	//at once, so nothing is missing when webmixer ends
	const append = (text) =>
	{
		if(isBroken)
		{
			return;
		}
		try
		{
			fs.writeSync(target, text);
		}
		catch(err)
		{
			isBroken = true;
			onError(err);
		}
	};
	const write = (direction, data) =>
	{
		const time = formatTime(new Date());
		append(formatPacket(data).map((message) => `${time}\t${direction}\t${message}\n`).join(""));
	};
	append("time\tfrom -> to (with the port of the other side)\taddress\tvalues (i: whole number, f: number, s: text)\n");

	return {
		file,
		/** @param {Uint8Array} data @param {string} sender */
		received: (data, sender) => write(`${sender} -> AuxPilot`, data),
		/** @param {object} msg @param {string} receiver */
		sent: (msg, receiver) => write(`AuxPilot -> ${receiver}`, osc.writePacket(msg))
	};
}

module.exports = { createCapture };
