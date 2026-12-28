"use strict";

const { getIPAddresses } = require("./utils/utils.js");

/**
 * For the offline software of a desk that runs on this computer: node index.js --offline
 * Nothing may ever reach a real desk then, so only the addresses of this computer are allowed.
 * They are read every time, because another network brings other ones.
 * @param {string} host
 */
const isThisComputer = (host) => /^127\.\d+\.\d+\.\d+$/.test(host) || String(host).toLowerCase() === "localhost" || getIPAddresses().includes(host);

/**
 * @param {AppGlobalConfig} config - content of global.json
 * @returns {Array<string>} the addresses in it that are not this computer
 */
const listOthers = ({ desk, externalDevices }) => [desk?.ip, ...(externalDevices ?? []).map(({ ip }) => ip)].filter((host) => host && !isThisComputer(host));

/**
 * Where AuxPilot listens for OSC. The offline software of the SD12 opens the port we receive on, too, and on all
 * addresses. Windows only allows both when one of them takes a single address, and that one gets the messages.
 * @param {string} deskAddress - an address of this computer
 */
const getListenAddress = (deskAddress) => String(deskAddress).toLowerCase() === "localhost" ? "127.0.0.1" : deskAddress;

module.exports = { isThisComputer, listOthers, getListenAddress };
