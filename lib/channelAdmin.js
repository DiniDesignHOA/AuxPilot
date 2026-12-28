"use strict";

const { CHANNEL_COLOURS } = require("./channelColours.js");
const { MAX_NAME_LENGTH, Refusal, conflict, invalid } = require("./mixAdmin.js");
const { SUGGESTED_GROUPS, text } = require("./texts.js");

const MAX_GROUP_LENGTH = 20;
const NO_ICON = "none";

/** All settings of a channel that can be set on their own. An empty text means automatic, or the name on the desk */
const FIELDS = {
	name: {
		isValid: (value) => typeof value === "string" && value.length <= MAX_NAME_LENGTH,
		read: ({ ownName }) => ownName
	},
	colour: {
		isValid: (value) => value === "" || Object.values(CHANNEL_COLOURS).includes(value),
		read: ({ colour }) => colour
	},
	icon: {
		isValid: (value, { icons }) => ["", NO_ICON].includes(value) || icons.includes(value),
		read: ({ icon, noIcon }) => icon || (noIcon ? NO_ICON : "")
	},
	stereo: {
		//null = as the desk says
		isValid: (value) => value === null || typeof value === "boolean",
		read: ({ stereoChoice }) => stereoChoice
	}
};

/**
 * @typedef {object} ChannelContext
 * @property {Array<object>} channels - what the admin area shows, see buildOverview()
 * @property {string} arrangement - order and groups as the admin area gets them
 * @property {Array<string>} icons
 * @property {number} revision - changes with every change of the settings
 * @property {Array<{enabled: boolean, displayOrder: number, title: string, icon: string}>} state - of state.json, complete
 * @property {Object.<string, object>} settings - of mixes.json
 * @property {{id: number, state: Array<object>, settings: object}|null} undo - before the last big change
 */

/**
 * Work out a change of the channels the admin asks for. Nothing is changed here, and nothing goes to the desk.
 * Several admins may work at the same time, so every request tells what its admin has seen.
 * @param {any} request
 * @param {ChannelContext} context
 * @returns {{state?: Array<object>, settings?: object, undoLabel?: string}} undoLabel: the key of a text. The new content of the parts that change
 * @throws {Refusal}
 */
function changeChannels(request, context)
{
	const known = new Map(context.channels.map((channel) => [channel.channel, channel]));
	const state = context.state.map((entry) => ({ ...entry }));
	const settings = { ...context.settings };

	/** @returns {Array<object>} the channels with these numbers */
	const find = (numbers) =>
	{
		if(!Array.isArray(numbers) || new Set(numbers).size !== numbers.length || !numbers.every((number) => known.has(number)))
		{
			throw invalid();
		}
		return numbers.map((number) => known.get(number));
	};

	/**
	 * Settings remember the name on the desk they were made for. When it is another one now, only the
	 * admin decides whether they still fit.
	 */
	const patch = ({ channel, deskName, isOutdated }, change) =>
	{
		settings[channel] = { ...settings[channel], ...!isOutdated && { name: deskName }, ...change };
	};

	/** what the admin has read must still be there */
	const checkNames = (channels) =>
	{
		if(channels.some(({ channel, deskName }) => request.names?.[channel] !== deskName))
		{
			throw conflict();
		}
	};

	/** the title is on the first channel of a group, as in the original */
	const arrange = ({ groups, own = [], auto = [], typed }) =>
	{
		if(request.arrangement !== context.arrangement)
		{
			throw conflict();
		}
		if(!Array.isArray(groups) || !groups.every((group) => typeof group?.name === "string" && Array.isArray(group.channels) && group.channels.length > 0))
		{
			throw invalid();
		}
		const names = groups.map(({ name }) => name.trim());
		const order = groups.flatMap(({ channels }) => channels);
		find(order);
		//without any titles the groups are suggested
		const isUntitled = names.length === 1 && names[0] === "";
		if(order.length !== known.size || !isUntitled && !names.every((name) => name.length > 0 && name.length <= MAX_GROUP_LENGTH))
		{
			throw invalid();
		}
		if(new Set(names).size !== names.length)
		{
			throw new Refusal(400, text("channels.group.exists"));
		}
		[own, auto] = [find(own), find(auto)];

		//channels this session doesn't have keep their order behind the others
		const others = state.map((entry, i) => i + 1).filter((number) => !known.has(number))
			.sort((a, b) => state[a - 1].displayOrder - state[b - 1].displayOrder || a - b);
		[...order, ...others].forEach((number, i) => { state[number - 1].displayOrder = i + 1; });
		order.forEach((number) => { state[number - 1].title = ""; });
		groups.forEach(({ channels }, i) => { state[channels[0] - 1].title = names[i]; });

		const groupOf = new Map(groups.flatMap(({ channels }, i) => channels.map((number) => [number, names[i]])));
		if(isUntitled)
		{
			find(order).filter(({ channel }) => settings[channel]?.autoGroup !== undefined || settings[channel]?.isGroupSuggested !== undefined)
				.forEach((channel) => patch(channel, { autoGroup: undefined, isGroupSuggested: undefined }));
			return;
		}
		//a suggested name stays one until the admin types a name, so it can be shown in other languages
		const wasUntitled = context.channels.every(({ group }) => !group);
		const suggested = new Set(SUGGESTED_GROUPS.filter((name) => name !== typed &&
			(wasUntitled || context.channels.some(({ group, isGroupSuggested }) => isGroupSuggested && group === name))));
		own.forEach((channel) => patch(channel, { autoGroup: undefined, isGroupSuggested: suggested.has(groupOf.get(channel.channel)) || undefined }));
		auto.forEach((channel) => patch(channel, { autoGroup: groupOf.get(channel.channel) }));
	};

	const checkRevision = () =>
	{
		if(request.revision !== context.revision)
		{
			throw conflict();
		}
	};

	switch(request?.action)
	{
		case "set":
		{
			const channels = find(request.channels);
			const field = Object.hasOwn(FIELDS, request.field) ? FIELDS[request.field] : null;
			let { value } = request;
			if(!field?.isValid(value, context) || channels.length === 0 || request.field === "name" && channels.length > 1)
			{
				throw invalid();
			}
			if(request.field === "name")
			{
				value = value.trim();
				value = value === channels[0].deskName ? "" : value;
			}
			const changed = channels.filter((channel) => field.read(channel) !== value);
			if(changed.some((channel) => field.read(channel) !== request.before?.[channel.channel]))
			{
				throw conflict();
			}
			if(changed.length === 0)
			{
				return {};
			}
			for(const channel of changed)
			{
				if(request.field === "icon")
				{
					state[channel.channel - 1].icon = value === NO_ICON ? "" : value;
				}
				patch(channel, {
					name: { ownName: value || undefined },
					colour: { colour: value || undefined },
					icon: { noIcon: value === NO_ICON || undefined },
					stereo: { stereo: value ?? undefined }
				}[request.field]);
			}
			return { state, settings };
		}

		case "arrange":
			arrange(request);
			return { state, settings };

		//by the names again. "isNew" is for channels that are used for something else now, so not even their own name stays.
		//A name doesn't tell whether a channel is stereo, so that always stays
		case "auto":
		{
			checkRevision();
			const channels = find(request.reset);
			if(request.isNew)
			{
				checkNames(channels);
			}
			for(const { channel, deskName } of channels)
			{
				state[channel - 1].icon = "";
				settings[channel] = request.isNew ? { name: deskName, stereo: settings[channel]?.stereo } : { ...settings[channel], colour: undefined, noIcon: undefined };
				known.get(channel).isOutdated &&= !request.isNew;
			}
			arrange(request);
			return { state, settings, undoLabel: request.isNew ? "channels.outdated.renew" : "channels.auto" };
		}

		//the settings still fit, although the name on the desk is another one
		case "keep":
		{
			const channels = find(request.channels);
			checkNames(channels);
			channels.forEach((channel) => patch({ ...channel, isOutdated: false }, {}));
			return { settings };
		}

		case "resetNames":
			checkRevision();
			context.channels.filter(({ ownName }) => ownName).forEach((channel) => patch(channel, { ownName: undefined }));
			return { settings, undoLabel: "channels.names.reset" };

		case "undo":
			if(!context.undo || context.undo.id !== request.id)
			{
				throw new Refusal(409, text("server.undoGone"));
			}
			return { state: context.undo.state, settings: { ...Object.fromEntries(Object.keys(settings).map((channel) => [channel, {}])), ...context.undo.settings } };
	}
	throw invalid();
}

module.exports = { changeChannels };
