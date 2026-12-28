"use strict";

/**
 * Whether a send is on. Browsers can't change that, so nothing here belongs to the rules for what they may
 * send, see oscRules.js. Only the server turns a send on, see switchOn.js. Nothing turns one off.
 */
const ADDRESS = /^\/Input_Channels\/([1-9]\d{0,2})\/Aux_Send\/([1-9]\d{0,2})\/send_on$/;

const getStateAddress = (channel, aux) => `/Input_Channels/${channel}/Aux_Send/${aux}/send_on`;

/** @returns {{channel: number, aux: number}|null} null for any other address */
function parseSendState(address)
{
	const match = ADDRESS.exec(address);
	return match && { channel: Number(match[1]), aux: Number(match[2]) };
}

/** @param {object} [message] - from the desk. As long as there is none, nobody knows */
const isSendOff = (message) => message?.args[0] === 0;

module.exports = { getStateAddress, parseSendState, isSendOff };
