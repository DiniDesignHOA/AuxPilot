"use strict";

const crypto = require("node:crypto");
const { CHANNEL_COLOURS } = require("./channelColours.js");
const { MAX_NAME_LENGTH, Refusal } = require("./mixAdmin.js");
const { isValidSendValue } = require("./oscRules.js");
const { inAllLanguages, text } = require("./texts.js");

/**
 * The preset that is made by itself before another one is loaded. There is only one, always the latest.
 * It is marked in mixes.json. Before that, only its name told what it is.
 */
const OLD_AUTOMATIC_NAME = "Vor dem Laden";

const MAX_PRESET_NAME = 60;

/** a file with 256 channels and 64 mixes that all have their own settings is a lot smaller */
const MAX_FILE_SIZE = 1024 * 1024;

const FORMAT = "auxpilot-preset";
const FORMAT_VERSION = 1;

/** where channels go that have no group, see OTHERS in web/app/suggest.js */
const OTHERS = "Weitere";

const MAX_NUMBER = 1000;
const MAX_DESK_NAME = 200;
const MAX_TITLE = 100;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isBoolean = (value) => typeof value === "boolean";
const isNumber = (value) => Number.isInteger(value) && value >= 1 && value <= MAX_NUMBER;
const isUnique = (list) => new Set(list).size === list.length;
const isText = (max) => (value) => typeof value === "string" && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
/** the desk decides what its names look like */
const isDeskName = (value) => typeof value === "string" && value.length <= MAX_DESK_NAME;
const isIcon = (value) => value === "" || typeof value === "string" && /^\/images\/instruments\/[\w .()-]{1,80}\.svg$/.test(value);
const isColour = (value) => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
const isChannelColour = (value) => Object.values(CHANNEL_COLOURS).includes(value);

/** everything a preset can contain. Whatever isn't listed here is refused in a file and ignored elsewhere */
const AUX = { enabled: isBoolean, colour: isColour, icon: isIcon };
const CHANNEL = { enabled: isBoolean, displayOrder: (value) => Number.isInteger(value) && value >= 0 && value <= 100000, title: isText(MAX_TITLE), icon: isIcon };
const ON_DESK = { number: isNumber, name: isDeskName };
const MIX_SETTINGS = {
	type: (value) => ["in-ear", "wedge"].includes(value),
	maxLevel: (value) => isValidSendValue("level", value),
	channels: (value) => Array.isArray(value) && value.length <= MAX_NUMBER && value.every(isNumber),
	mono: isBoolean,
	name: isText(MAX_NAME_LENGTH),
	deskName: isDeskName
};
const CHANNEL_SETTINGS = {
	name: isDeskName, colour: isChannelColour, stereo: isBoolean, ownName: isText(MAX_NAME_LENGTH), noIcon: isBoolean, autoGroup: isText(MAX_TITLE), isGroupSuggested: isBoolean
};

const keysAre = (value, shape) => isObject(value) && Object.keys(value).every((key) => Object.hasOwn(shape, key));
const matches = (value, shape, required = []) => keysAre(value, shape) && required.every((key) => Object.hasOwn(value, key)) &&
	Object.entries(value).every(([key, content]) => shape[key](content));
const isListOf = (value, shape, required) => Array.isArray(value) && value.length <= MAX_NUMBER && value.every((entry) => matches(entry, shape, required));

/**
 * @typedef {object} PresetExtra - the part the original doesn't know, stored in mixes.json
 * @property {{mixes: Array<{number: number, name: string}>, channels: Array<{number: number, name: string}>}} desk - what
 *   the names on the desk were. The mixes are in the order musicians see them
 * @property {Object.<string, object>} mixes - settings per mix, see AppMixSettings
 * @property {Object.<string, object>} channels - settings per channel, see AppChannelSettings
 */

/** @returns {boolean} whether this is a complete and valid second part of a preset */
function isValidExtra(extra)
{
	const isDesk = (list) => isListOf(list, ON_DESK, ["number", "name"]) && isUnique(list.map(({ number }) => number));
	const areSettings = (settings, list, shape) => isObject(settings) && Object.entries(settings).every(([number, value]) =>
		list.some((entry) => String(entry.number) === number) && matches(value, shape));
	return keysAre(extra, { desk: 1, mixes: 1, channels: 1 }) && keysAre(extra.desk, { mixes: 1, channels: 1 }) &&
		isDesk(extra.desk.mixes) && isDesk(extra.desk.channels) &&
		areSettings(extra.mixes, extra.desk.mixes, MIX_SETTINGS) && areSettings(extra.channels, extra.desk.channels, CHANNEL_SETTINGS);
}

/**
 * @typedef {object} PresetContext - what is there now
 * @property {Array<{number: number, deskName: string, isReleased: boolean, channels: Array<number>}>} mixes - of the desk, in the order of the musicians
 * @property {Array<{channel: number, deskName: string, order: number, group: string}>} channels - of the desk
 * @property {{auxes: Array<object>, channels: Array<object>}} state - content of state.json, complete for the desk
 * @property {Object.<string, object>} mixSettings
 * @property {Object.<string, object>} channelSettings
 * @property {Array<number>} mixOrder
 * @property {Array<string>} icons
 * @property {Array<object>} savedChannels - the channels in state.json as they are
 */

/** only what is known and valid */
const only = (shape, entry) => Object.fromEntries(Object.keys(shape).filter((key) => shape[key](entry?.[key])).map((key) => [key, structuredClone(entry[key])]));
const pick = (settings, numbers, shape) => Object.fromEntries(numbers.filter((number) => settings[number]).map((number) => [number, only(shape, settings[number])]));

/** Everything that is set for this session, as a new preset */
function capture(context, name)
{
	const mixes = context.mixes.map(({ number, deskName }) => ({ number, name: deskName }));
	const channels = context.channels.map(({ channel, deskName }) => ({ number: channel, name: deskName }));
	return {
		uuid: crypto.randomUUID(), name, sessionName: "",
		auxes: structuredClone(context.state.auxes), channels: structuredClone(context.savedChannels),
		lastChanged: new Date().toISOString(),
		extra: {
			desk: { mixes, channels },
			mixes: pick(context.mixSettings, mixes.map(({ number }) => number), MIX_SETTINGS),
			channels: pick(context.channelSettings, channels.map(({ number }) => number), CHANNEL_SETTINGS)
		}
	};
}

/** What is set now, as the automatic preset. The original shows the same name */
const captureAutomatic = (context) => ({ ...capture(context, text("presets.automatic")), isAutomatic: true });

/** The name to show. The automatic one has its name in the language of the pages */
const nameOf = ({ name, isAutomatic }) => isAutomatic ? text("presets.automatic") : String(name ?? "");

/** What the list in the admin area shows */
function describe({ uuid, name, sessionName, auxes, channels, lastChanged, extra, isAutomatic = false })
{
	return {
		uuid, name: nameOf({ name, isAutomatic }), savedAt: lastChanged, session: typeof sessionName === "string" ? sessionName : "",
		isAutomatic,
		//without the names on the desk nobody can tell whether it fits
		hasNames: extra !== undefined,
		mixes: extra ? extra.desk.mixes.length : auxes?.length ?? 0,
		channels: extra ? extra.desk.channels.length : channels?.length ?? 0
	};
}

/** Which mixes or channels of a preset are the same on the desk: the same number and the same name */
function compare(saved, onDesk)
{
	const names = new Map(onDesk);
	const others = saved.filter(({ number, name }) => !names.has(number) || name !== undefined && names.get(number) !== name);
	return {
		total: saved.length,
		fitting: saved.filter((entry) => !others.includes(entry)).map(({ number }) => number),
		others: others.map(({ number, name = "" }) => ({ number, name, deskName: names.get(number) ?? null })),
		//on the desk, but not in the preset
		unknown: onDesk.filter(([number]) => !saved.some((entry) => entry.number === number)).length
	};
}

/**
 * Compare a preset with the desk. The desk decides which mixes and channels there are.
 * @param {object} preset
 * @param {PresetContext} context
 */
function planLoad(preset, context)
{
	const numbered = (list) => (list ?? []).map((_, i) => ({ number: i + 1 }));
	const mixes = compare(preset.extra?.desk.mixes ?? numbered(preset.auxes), context.mixes.map(({ number, deskName }) => [number, deskName]));
	const channels = compare(preset.extra?.desk.channels ?? numbered(preset.channels), context.channels.map(({ channel, deskName }) => [channel, deskName]));
	//musicians lose these mixes
	const closing = context.mixes.filter(({ number, isReleased }) => isReleased && mixes.fitting.includes(number) && preset.auxes?.[number - 1]?.enabled !== true).map(({ number }) => number);
	return { mixes, channels, closing, fitsCompletely: mixes.others.length === 0 && channels.others.length === 0 };
}

/** Channels in the order musicians see them, each with its group. A title starts a group */
function readGroups(channels, numbers)
{
	let group = "";
	return numbers.map((number) => ({ number, order: channels?.[number - 1]?.displayOrder ?? number - 1, title: channels?.[number - 1]?.title || "" }))
		.sort((a, b) => a.order - b.order || a.number - b.number)
		.map(({ number, title }) => ({ number, group: group = title || group }));
}

/**
 * Work out what is set after loading a preset. Nothing is changed here. Mixes and channels that are
 * something else on the desk keep the settings they have now.
 * @param {object} preset
 * @param {ReturnType<typeof planLoad>} plan
 * @param {PresetContext} context
 * @returns {{state: {auxes: Array<object>, channels: Array<object>}, mixSettings: object, mixOrder: Array<number>, channelSettings: object}}
 */
function applyPreset(preset, plan, context)
{
	const { extra } = preset;
	const [fittingMixes, fittingChannels] = [new Set(plan.mixes.fitting), new Set(plan.channels.fitting)];
	const deskChannels = context.channels.map(({ channel }) => channel);
	const readIcon = (icon) => context.icons.includes(icon) ? icon : "";

	//a preset of the original replaces the whole list. Whatever it doesn't know is closed then, as in the original
	const known = extra ? context.state.auxes : context.state.auxes.slice(0, Math.max(...context.mixes.map(({ number }) => number)));
	const auxes = known.map((aux, i) =>
	{
		const saved = isObject(preset.auxes?.[i]) ? preset.auxes[i] : {};
		return !fittingMixes.has(i + 1) ? aux :
			{ enabled: saved.enabled === true, colour: isColour(saved.colour) ? saved.colour : aux.colour, icon: readIcon(saved.icon) };
	});
	const isSavedEnabled = (number) => (preset.channels?.[number - 1]?.enabled ?? true) === true;
	const channels = context.state.channels.map((channel, i) => fittingChannels.has(i + 1) ?
		{ ...channel, enabled: isSavedEnabled(i + 1), icon: readIcon(preset.channels?.[i]?.icon) } : { ...channel });

	const withoutGroup = arrange(channels, preset, context, fittingChannels, deskChannels);

	const mixSettings = { ...context.mixSettings };
	for(const { number, channels: visibleNow } of context.mixes)
	{
		const isFitting = fittingMixes.has(number);
		const saved = extra?.mixes[number];
		if(isFitting && extra)
		{
			mixSettings[number] = { ...saved };
		}
		const isVisible = (channel) => isFitting && fittingChannels.has(channel) ?
			(saved?.channels ? saved.channels.includes(channel) : isSavedEnabled(channel)) : visibleNow.includes(channel);
		const visible = deskChannels.filter(isVisible).sort((a, b) => a - b);
		const isShared = visible.join() === deskChannels.filter((channel) => channels[channel - 1].enabled).sort((a, b) => a - b).join();
		if(isShared && (isFitting ? !saved?.channels : !mixSettings[number]?.channels))
		{
			const { channels: own, ...others } = mixSettings[number] ?? {};
			mixSettings[number] = others;
			if(Object.keys(others).length === 0)
			{
				delete mixSettings[number];
			}
			continue;
		}
		//channels of other sessions stay in the list
		const elsewhere = (context.mixSettings[number]?.channels ?? []).filter((channel) => !deskChannels.includes(channel));
		mixSettings[number] = { ...mixSettings[number], channels: [...visible, ...elsewhere] };
	}

	const channelSettings = { ...context.channelSettings };
	for(const { channel, deskName } of context.channels.filter(({ channel }) => fittingChannels.has(channel)))
	{
		channelSettings[channel] = extra ? { ...extra.channels[channel] } :
			{ ...channelSettings[channel], name: channelSettings[channel]?.name ?? deskName, autoGroup: undefined, isGroupSuggested: undefined };
	}
	for(const channel of withoutGroup)
	{
		channelSettings[channel] = { ...channelSettings[channel], isGroupSuggested: true };
	}

	//every mix that isn't in the preset keeps its place
	const wanted = (extra?.desk.mixes ?? []).map(({ number }) => number).filter((number) => fittingMixes.has(number));
	const order = context.mixes.map(({ number }) => wanted.includes(number) ? null : number);
	const mixOrder = extra ? order.map((number) => number ?? wanted.shift()) : context.mixOrder;

	return { state: { auxes, channels }, mixSettings, mixOrder, channelSettings };
}

/** @returns {Array<number>} channels that have come to OTHERS. Order and groups. Channels the preset doesn't know stay in their group, or come at the end */
function arrange(channels, preset, context, fittingChannels, deskChannels)
{
	const savedNumbers = preset.extra?.desk.channels.map(({ number }) => number) ?? (preset.channels ?? []).map((_, i) => i + 1);
	const saved = readGroups(preset.channels, savedNumbers).filter(({ number }) => fittingChannels.has(number));
	const others = readGroups(channels, deskChannels).filter(({ number }) => !fittingChannels.has(number));
	if(saved.length === 0)
	{
		return [];
	}

	const groups = new Map();
	const add = (name, number) => groups.set(name, [...groups.get(name) ?? [], number]);
	//without any titles all groups are suggested, so there must not be a single one
	const hasTitles = saved.some(({ group }) => group);
	saved.forEach(({ number, group }) => add(group, number));
	others.forEach(({ number, group }) => add(hasTitles ? group || OTHERS : "", number));

	const order = [...groups.values()].flat();
	const elsewhere = channels.map((_, i) => i + 1).filter((number) => !deskChannels.includes(number))
		.sort((a, b) => channels[a - 1].displayOrder - channels[b - 1].displayOrder || a - b);
	[...order, ...elsewhere].forEach((number, i) => { channels[number - 1].displayOrder = i + 1; });
	order.forEach((number) => { channels[number - 1].title = ""; });
	groups.forEach((numbers, name) => { channels[numbers[0] - 1].title = name; });
	return hasTitles ? others.filter(({ group }) => !group).map(({ number }) => number) : [];
}

/** @returns {string} what the admin has seen before loading. It changes with everything that matters */
const getKey = (preset, plan, revision) => crypto.createHash("sha256").update(JSON.stringify([preset, plan, revision])).digest("hex");

const normalise = (name) => name.trim().replace(/\s+/g, " ").toLowerCase();
const findByName = (presets, name) => presets.find((preset) => !preset.isAutomatic && normalise(String(preset.name ?? "")) === normalise(name));

/** in no language, so nobody mistakes a preset for the automatic one */
const isReserved = (name) => inAllLanguages("presets.automatic").some((reserved) => normalise(name) === normalise(reserved));

/**
 * @param {any} name - from the admin
 * @returns {string}
 * @throws {Refusal}
 */
function readName(name)
{
	const trimmed = typeof name === "string" ? name.trim() : "";
	if(!trimmed || !isText(MAX_PRESET_NAME)(trimmed))
	{
		throw new Refusal(400, text("presets.errors.name", { max: MAX_PRESET_NAME }));
	}
	if(isReserved(trimmed))
	{
		throw new Refusal(400, text("presets.errors.reserved", { name: trimmed }));
	}
	return trimmed;
}

/** The content of a file for this preset. Addresses, ports and passwords aren't part of a preset */
function writeFile({ name, isAutomatic, sessionName, auxes, channels, lastChanged, extra })
{
	return JSON.stringify({
		format: FORMAT, version: FORMAT_VERSION, name: nameOf({ name, isAutomatic }), savedAt: lastChanged, ...sessionName && { session: sessionName },
		auxes: (auxes ?? []).map((aux) => only(AUX, aux)), channels: (channels ?? []).map((channel) => only(CHANNEL, channel)), ...extra && { extra }
	}, null, "\t");
}

const TOP_LEVEL = {
	own: { format: 1, version: 1, name: 1, savedAt: 1, session: 1, auxes: 1, channels: 1, extra: 1 },
	original: { uuid: 1, name: 1, sessionName: 1, lastChanged: 1, auxes: 1, channels: 1 }
};

/**
 * Read a file somebody uploads. It may come from anywhere, so nothing is taken that isn't known.
 * @param {any} file - its text
 * @returns {object} a new preset
 * @throws {Refusal}
 */
function readFile(file)
{
	const refuse = (reason) => new Refusal(400, text("presets.errors.file", { reason: text(`presets.errors.${reason}`) }));
	if(typeof file !== "string" || file.length > MAX_FILE_SIZE)
	{
		throw refuse("fileTooLarge");
	}
	let content;
	try
	{
		content = JSON.parse(file.replace(/^\uFEFF/, ""));
	}
	catch(err)
	{
		throw refuse("fileDamaged");
	}
	if(!isObject(content) || !Array.isArray(content.auxes) || !Array.isArray(content.channels))
	{
		throw refuse("fileForeign");
	}
	const isOwn = content.format !== undefined;
	if(isOwn && (content.format !== FORMAT || !Number.isInteger(content.version)))
	{
		throw refuse("fileForeign");
	}
	if(isOwn && content.version > FORMAT_VERSION)
	{
		throw refuse("fileNewer");
	}
	if(!keysAre(content, TOP_LEVEL[isOwn ? "own" : "original"]))
	{
		throw refuse("fileExtra");
	}
	const { name, auxes, channels, extra } = content;
	const session = (isOwn ? content.session : content.sessionName) ?? "";
	const savedAt = isOwn ? content.savedAt : content.lastChanged;
	if(!isText(MAX_PRESET_NAME)(name) || !name.trim() || !isText(MAX_DESK_NAME)(session) || !isListOf(auxes, AUX, ["enabled"]) || !isListOf(channels, CHANNEL, ["enabled"]) ||
		extra !== undefined && !isValidExtra(extra))
	{
		throw refuse("fileInvalid");
	}
	const time = typeof savedAt === "string" ? Date.parse(savedAt) : NaN;
	return {
		uuid: crypto.randomUUID(),
		name: isReserved(name) ? text("presets.fromFile", { name: name.trim() }) : name.trim(),
		sessionName: session, auxes, channels,
		lastChanged: new Date(Number.isNaN(time) ? Date.now() : time).toISOString(),
		...extra && { extra }
	};
}

module.exports = { OLD_AUTOMATIC_NAME, MAX_FILE_SIZE, capture, captureAutomatic, nameOf, describe, planLoad, applyPreset, getKey, findByName, readName, writeFile, readFile, isValidExtra };
