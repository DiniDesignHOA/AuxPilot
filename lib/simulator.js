"use strict";

/**
 * Example levels from tools/mock-desk.js. Real desks don't know these addresses: they only
 * exist between the simulated desk and a webmixer that was started with --simulator.
 */
const PREFIX = "/Simulator/";
const METERS = "/Simulator/meters";

/**
 * @param {any} address
 */
const isSimulatorAddress = (address) => typeof address === "string" && address.startsWith(PREFIX);

/**
 * @param {object} oscMsg - left and right level in dB of every channel, one after the other
 * @returns {Array<[number, number]>|null} the levels per channel, null when the message is not valid
 */
function parseMeters({ address, args })
{
	if(address !== METERS || !Array.isArray(args) || args.length % 2 !== 0 || !args.every(Number.isFinite))
	{
		return null;
	}
	return Array.from({ length: args.length / 2 }, (_, i) => [args[2 * i], args[2 * i + 1]]);
}

module.exports = { METERS, isSimulatorAddress, parseMeters };
