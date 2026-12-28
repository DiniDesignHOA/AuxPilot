"use strict";

const { execFileSync } = require("node:child_process");

const run = (command, args) => execFileSync(command, args, { encoding: "utf-8", windowsHide: true, timeout: 10000 });

/**
 * The names of the programs that use a port, so nobody has to guess. Only known on Windows
 * @param {"tcp"|"udp"} protocol
 * @param {number} port
 * @returns {Array<string>}
 */
function findPrograms(protocol, port)
{
	if(process.platform !== "win32")
	{
		return [];
	}
	try
	{
		const lines = run("netstat", ["-ano", "-p", protocol]).split(/\r?\n/).map((line) => line.trim().split(/\s+/));
		//of TCP only who is waiting for connections, its other side is 0.0.0.0:0
		const ids = lines.filter(([, own, other]) => own?.endsWith(`:${port}`) && (protocol === "udp" || other?.endsWith(":0"))).map((parts) => parts.at(-1));
		return [...new Set([...new Set(ids)].map((id) => /^"([^"]+)"/.exec(run("tasklist", ["/fi", `PID eq ${id}`, "/fo", "csv", "/nh"]))?.[1]).filter(Boolean))];
	}
	catch(err)
	{
		return [];
	}
}

/** AuxPilot and its simulator run in Node.js */
const isNode = (program) => /^node(\.exe)?$/i.test(program);

module.exports = { findPrograms, isNode };
