"use strict";

const { CHANNEL_COLOURS } = require("./channelColours.js");
const { isValidSendValue } = require("./oscRules.js");
const { text } = require("./texts.js");

const MAX_NAME_LENGTH = 40;

/** A change that is not made, with a message for the admin */
class Refusal extends Error
{
	constructor(status, message)
	{
		super(message);
		this.status = status;
	}
}

const invalid = () => new Refusal(400, text("server.invalid"));
const conflict = () => new Refusal(409, text("server.conflict"));
const moreDevices = () => new Refusal(409, text("server.moreDevices"));

/**
 * All settings of a mix that can be set on their own. "isValid" gets the value and the context.
 */
const FIELDS = {
	name: (value) => typeof value === "string" && value.length <= MAX_NAME_LENGTH,
	type: (value) => ["in-ear", "wedge"].includes(value),
	isMono: (value) => typeof value === "boolean",
	maxLevel: (value) => isValidSendValue("level", value),
	isReleased: (value) => typeof value === "boolean",
	colour: (value) => Object.values(CHANNEL_COLOURS).includes(value),
	icon: (value, { icons }) => value === "" || icons.includes(value)
};

/** these stay in state.json, where the original finds them */
const AUX_KEYS = { isReleased: "enabled", colour: "colour", icon: "icon" };
const MIX_KEYS = { name: "name", type: "type", isMono: "mono", maxLevel: "maxLevel" };

/**
 * @typedef {object} MixContext
 * @property {Array<object>} mixes - what the admin area shows, in its order, see buildOverview()
 * @property {number} channelCount
 * @property {Array<string>} icons
 * @property {number} revision - changes with every change of the settings
 * @property {Array<{enabled: boolean, colour: string, icon: string}>} auxes - of state.json, complete
 * @property {Object.<string, object>} settings - of mixes.json
 * @property {(mixes: Array<number>) => number} countDevices - how many devices have one of these mixes open
 */

/**
 * Work out a change the admin asks for. Nothing is changed here.
 * Several admins may work at the same time, so every request tells what its admin has seen.
 * @param {any} request
 * @param {MixContext} context
 * @returns {{auxes?: Array<object>, settings?: object, order?: Array<number>}} the new content of the parts that change
 * @throws {Refusal}
 */
function changeMixes(request, context)
{
	const { mixes } = context;
	const find = (number) =>
	{
		const mix = mixes.find((candidate) => candidate.number === number);
		if(!mix)
		{
			throw invalid();
		}
		return mix;
	};
	const isChannelList = (list) => Array.isArray(list) && list.every((channel) => Number.isInteger(channel) && channel >= 1 && channel <= context.channelCount);
	const setChannels = (settings, number, channels) =>
		({ ...settings, [number]: { ...settings[number], channels: [...new Set(channels)].sort((a, b) => a - b) } });

	/** for changes of several mixes: nothing may have changed since, and everybody affected was counted */
	const checkSeen = (affected) =>
	{
		if(request.revision !== context.revision)
		{
			throw conflict();
		}
		if(!(context.countDevices(affected) <= request.affected))
		{
			throw moreDevices();
		}
	};

	switch(request?.action)
	{
		case "set":
		{
			const mix = find(request.mix);
			const { field } = request;
			let { value } = request;
			if(!Object.hasOwn(FIELDS, field) || !FIELDS[field](value, context))
			{
				throw invalid();
			}
			if(field === "name")
			{
				value = value.trim();
				value = value === mix.deskName ? "" : value;
			}
			if(field === "isMono" && !value && !mix.isDeskStereo)
			{
				throw new Refusal(400, text("server.mono"));
			}
			const current = field === "name" ? mix.ownName : mix[field];
			//saving the same name again tells that it still fits, although the desk has another one now
			const isConfirmed = field === "name" && value !== "" && mix.namedFor !== mix.deskName;
			if(current === value && !isConfirmed)
			{
				return {};
			}
			if(current !== request.before)
			{
				throw conflict();
			}
			if(field === "isReleased" && !value && !(context.countDevices([mix.number]) <= (request.affected ?? 0)))
			{
				throw moreDevices();
			}
			if(AUX_KEYS[field])
			{
				return { auxes: context.auxes.map((aux, i) => i === mix.number - 1 ? { ...aux, [AUX_KEYS[field]]: value } : aux) };
			}
			//the name on the desk tells later whether the mix still belongs to the same person
			const change = field === "name" ? { name: value || undefined, deskName: value ? mix.deskName : undefined } : { [MIX_KEYS[field]]: value };
			return { settings: { ...context.settings, [mix.number]: { ...context.settings[mix.number], ...change } } };
		}

		//only the channels the admin has touched, so two admins can work on the same mix
		case "channels":
		{
			const mix = find(request.mix);
			const { show = [], hide = [] } = request;
			if(!isChannelList(show) || !isChannelList(hide))
			{
				throw invalid();
			}
			return { settings: setChannels(context.settings, mix.number, [...mix.channels.filter((channel) => !hide.includes(channel)), ...show]) };
		}

		case "swap":
		{
			const order = mixes.map((mix) => mix.number);
			const [first, second] = Array.isArray(request.mixes) ? request.mixes : [];
			const at = order.indexOf(find(first).number);
			if(order[at + 1] !== find(second).number)
			{
				throw conflict();
			}
			return { order: order.with(at, second).with(at + 1, first) };
		}

		case "copyChannels":
		{
			const source = find(request.mix);
			const others = mixes.filter((mix) => mix.channels.join() !== source.channels.join());
			checkSeen(others.map((mix) => mix.number));
			return { settings: mixes.reduce((settings, mix) => setChannels(settings, mix.number, source.channels), context.settings) };
		}

		case "releaseAll":
		{
			const isReleased = new Map([["all", () => true], ["none", () => false], ["invert", (mix) => !mix.isReleased]]).get(request.release);
			if(!isReleased)
			{
				throw invalid();
			}
			checkSeen(mixes.filter((mix) => mix.isReleased && !isReleased(mix)).map((mix) => mix.number));
			return { auxes: context.auxes.map((aux, i) =>
			{
				const mix = mixes.find((candidate) => candidate.number === i + 1);
				return mix ? { ...aux, enabled: isReleased(mix) } : aux;
			}) };
		}
	}
	throw invalid();
}

module.exports = { changeMixes, Refusal, invalid, conflict, MAX_NAME_LENGTH };
