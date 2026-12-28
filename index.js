"use strict";

const osc = require("osc");
const express = require("express");
const http = require('http');
const webSocket = require("ws");
const fs = require('fs');
const net = require('net');
const crypto = require('crypto');
const { isDeepStrictEqual } = require('util');
const dns = require('dns/promises');

const configManager = require("./lib/config/configManager.js")
const logger = require('./lib/logging/logger.js');
const { getIPAddresses, generateColour } = require('./lib/utils/utils.js');
const { createAdminAuth, isSameOrigin } = require('./lib/adminAuth.js');
const { parseSend, isValidSendValue } = require('./lib/oscRules.js');
const { createRefresh } = require('./lib/refresh.js');
const { createEchoes } = require('./lib/echoes.js');
const { createSwitchOn } = require('./lib/switchOn.js');
const { createQuestions } = require('./lib/questions.js');
const { getStateAddress, parseSendState, isSendOff } = require('./lib/sendState.js');
const { STEREO, getStereoAddress, isStereoChannel } = require('./lib/channelStereo.js');
const { isSimulatorAddress, parseMeters } = require('./lib/simulator.js');
const { formatTimeline } = require('./lib/timeline.js');
const { readVersion, addVersion } = require('./lib/version.js');
const { createConnectionTest } = require('./lib/connectionTest/server.js');
const { changeMixes, Refusal } = require('./lib/mixAdmin.js');
const { changeChannels } = require('./lib/channelAdmin.js');
const presetFiles = require('./lib/presets.js');
const connectionSettings = require('./lib/settings.js');
const texts = require('./lib/texts.js');
const { createCapture } = require('./lib/capture.js');
const { isThisComputer, listOthers, getListenAddress } = require('./lib/offline.js');
const { findPrograms, isNode } = require('./lib/portUsers.js');
const network = require('./lib/network.js');

/**
 * Whether example levels of the simulated desk are accepted: node index.js --simulator
 */
const isSimulatorMode = process.argv.includes("--simulator");

/**
 * Whether only the offline software on this computer may be used as desk: node index.js --offline
 */
const isOfflineMode = process.argv.includes("--offline");

/**
 * Whether tools/start.js has started this server. It ends together with it: node index.js --portable
 */
const isPortable = process.argv.includes("--portable");
process.on("disconnect", () => process.exit(0));

//the first process of a container ignores these otherwise, and Docker waits 10 s before it ends it
["SIGTERM", "SIGINT"].forEach((signal) => process.on(signal, () => process.exit(0)));

/**
 * The version this server was started with. The files may change while it is running.
 */
const version = readVersion(__dirname);

/**
 * A page to measure how long connecting takes, only in simulator mode
 */
const connectionTest = isSimulatorMode ? createConnectionTest({
	log: (text) => logTime(text),
	renderPage: () => { const page = readPage(); return page.version === version ? page.html : null; },
	renderClassic: () => fs.readFileSync(__dirname + "/web/classic.html", "utf-8"),
	getConfig: () => loaded ? JSON.parse(buildConfig(false)).config : null
}) : null;

/**
 * Stores global configuration for webmixer
 */
configManager.ensureConfigDirectoryExists();
configManager.finishSaving();
let config = configManager.getGlobalConfigOrDefault();
let currentState = configManager.getCurrentStateOrDefault();
let mixSettings, mixOrder, channelSettings, snapshotReadsPerSecond, switchOnSends, previousSettings, networks;
try
{
	mixSettings = configManager.getMixSettings();
	mixOrder = configManager.getMixOrder();
	channelSettings = configManager.getChannelSettings();
	snapshotReadsPerSecond = configManager.getSnapshotReadsPerSecond();
	switchOnSends = configManager.getSwitchOnSends();
	texts.setLanguage(configManager.getLanguage());
	previousSettings = configManager.getPreviousSettings();
	networks = configManager.getNetworks();
}
catch(err)
{
	logger.error(err.message);
	process.exit(1);
}
configManager.prepareFiles();

// Configure logger to use settings from global config
logger.configure(config.debug, false);
logger.info(snapshotReadsPerSecond > 0 ?
	`After a snapshot the values are read again, at most ${snapshotReadsPerSecond} questions per second.` :
	"After a snapshot the values are not read again (snapshotReadsPerSecond is 0).");
if(isSimulatorMode)
{
	logger.warn("Simulator mode: showing example levels of tools/mock-desk.js. Don't use this at a show.");
}
if(isOfflineMode)
{
	if(listOthers(config).length > 0)
	{
		logger.error(`Offline mode: ${listOthers(config).join(", ")} is not this computer, so nothing is started.`);
		process.exit(1);
	}
	logger.warn("Offline mode: only the offline software on this computer can be the console. Don't use this at a show.");
}

/**
 * Writes all OSC messages to a file: node index.js --capture=<folder>
 */
const captureFolder = process.argv.find((arg) => arg.startsWith("--capture="))?.slice("--capture=".length);
let capture = null;
if(captureFolder)
{
	try
	{
		capture = createCapture(captureFolder, (err) => logger.error(`Recording the OSC messages has stopped: ${err.message}`));
		logger.warn(`Recording all OSC messages, with the names of the show, to ${capture.file}`);
	}
	catch(err)
	{
		logger.error(`The OSC messages can't be recorded: ${err.message}`);
		process.exit(1);
	}
}

/**
 * the osc.js UDP Listening Port
 */
let udpPort = undefined;

/**
 * Socket connections that have connected
 * @type {Array}
 */
let connections = [];

/**
 * Whether or not the system has finished loading
 * @type {Boolean}
 */
let loaded = false;

/**
 * Stores OSC messages that have been cached
 * @type {Map}
 */
let cache = new Map();

/**
 * Stores the name of the current snapshot
 * @type string
 */
let currentSnapshotName = "";

/**
 * Stores the number of the current snapshot
 * @type int
 */
let currentSnapshot = -1;

/**
 * Until when the number of the snapshot is the answer to our question after loading, not a recall
 * @type {number}
 */
let snapshotAnswerUntil = 0;

const SNAPSHOT = "/Snapshots/Current_Snapshot";
const SNAPSHOT_NAMES = "/Snapshots/names";

/**
 * Last-resort handlers so an unexpected error is logged instead of silently
 * killing the server (which would drop every connected device mid-show).
 */
process.on('uncaughtException', function(err)
{
	logger.error("Uncaught exception: " + (err && err.stack ? err.stack : err));
});
process.on('unhandledRejection', function(reason)
{
	logger.error("Unhandled promise rejection: " + (reason && reason.stack ? reason.stack : reason));
});

/**
 * The main http server
 * @type {http.Server}
 */
let server = null;

/**
 * The socket server
 * @type {WebSocketServer}
 */
let wss = null;

/**
 * The IP address of the network card to listen on. Empty = all of them.
 */
const bindAddress = process.env.BIND_ADDRESS || "";
if(bindAddress && !net.isIPv4(bindAddress))
{
	logger.error(`BIND_ADDRESS "${bindAddress}" is not an IPv4 address.`);
	process.exit(1);
}

/** BIND_ADDRESS is stronger than what has been chosen in the admin area */
const chosenNetworks = () => bindAddress ? { musicians: "", console: "" } : networks;

/**
 * Protects the admin area. Without ADMIN_PASSWORD it only opens on this computer.
 */
const adminAuth = createAdminAuth(process.env, { getLocalURL: getLocalAdminURL });
if(!adminAuth.passwordSet)
{
	logger.warn("The admin area is not protected by a password, so " + (adminAuth.opensOnServer ?
		"it only opens on this computer. Set ADMIN_PASSWORD to use it on other devices." :
		"it doesn't open at all in this virtual machine (Docker Desktop, WSL). Set ADMIN_PASSWORD to use it."));
}


/**
 * Load all plugins from the ./plugins directory
 * @returns - Array of plugins (empty if none found/enabled)
 */
function loadPlugins() {
	if (!fs.existsSync('./plugins')) {
		logger.warn("Directory ./plugins/ not found. Creating empty directory.");
		fs.mkdirSync('./plugins');
		logger.info("To use plugins, please add them to the ./plugins/ directory.");
		return [];
	}

	let plugins = [];
	const pluginFiles = fs.readdirSync('./plugins');

	for (const file of pluginFiles) {
		if (file.startsWith('_')) {
			logger.info(`Not loading plugin "${file}".`);
			continue;
		}
		if (!file.endsWith('.js')) {
			logger.warn(`Ignoring non-JS file "${file}" in plugin directory.`);
			continue;
		}
		let plugin = require('./plugins/' + file);
		plugins.push(new plugin());
		logger.info(`Loaded plugin "${file}".`);
	}

	return plugins;
}

const plugins = loadPlugins();

/**
 * Whether musicians may use a mix. It has to be enabled in the admin area.
 * @param {number} aux
 */
function isReleased(aux)
{
	return currentState.auxes?.[aux - 1]?.enabled === true;
}

/**
 * The selection of the original, the same for all mixes. It applies to a mix until it gets its own one.
 * Channels are visible unless they are disabled in the old admin area.
 * @param {number} channel
 */
function isChannelEnabled(channel)
{
	return channel <= cache.get("/Console/Input_Channels")?.args[0] &&
		(currentState.channels?.[channel - 1]?.enabled ?? true) === true;
}

/**
 * Whether musicians may see and change a channel in a mix
 * @param {number} aux
 * @param {number} channel
 */
function isChannelVisible(aux, channel)
{
	const own = mixSettings[aux]?.channels;
	return own ? channel <= cache.get("/Console/Input_Channels")?.args[0] && own.includes(channel) : isChannelEnabled(channel);
}

/** The numbers of the channels musicians see in a mix */
function listVisibleChannels(aux)
{
	const count = cache.get("/Console/Input_Channels")?.args[0] ?? 0;
	return Array.from({ length: count }, (_, i) => i + 1).filter((channel) => isChannelVisible(aux, channel));
}

const countAuxes = () => cache.get("/Console/Aux_Outputs/modes")?.args.length ?? 0;

/**
 * Whether a channel is visible in a mix musicians can open
 * @param {number} channel
 */
function isChannelInUse(channel)
{
	return Array.from({ length: countAuxes() }, (_, i) => i + 1).some((aux) => isReleased(aux) && isChannelVisible(aux, channel));
}

/**
 * Whether the desk has set up an aux as stereo
 * @param {number} aux
 */
function isDeskStereo(aux)
{
	return cache.get("/Console/Aux_Outputs/modes")?.args[aux - 1] == 2;
}

/**
 * Whether musicians have a panorama in a mix. The admin can turn it off, but not on when the desk is mono.
 * @param {number} aux
 */
function isStereo(aux)
{
	return isDeskStereo(aux) && mixSettings[aux]?.mono !== true;
}

/**
 * Whether a browser may read and change a send. Everything that isn't allowed here is forbidden.
 * @param {WebSocket} socket
 * @param {{channel: number, aux: number, parameter: string}} send
 */
function mayUseSend(socket, send)
{
	if(socket.isAdmin)
	{
		const exists = send.aux <= countAuxes() && send.channel <= cache.get("/Console/Input_Channels")?.args[0];
		if(!exists || (send.parameter == "pan" && !send.isQuery && !isStereo(send.aux)))
		{
			return false;
		}
		//values are only changed on the page "Alle Mixe", in the mix that is open there, and only with a password
		return socket.isPanel ? socket.mix === send.aux && (send.isQuery || adminAuth.passwordSet) : send.isQuery;
	}
	return socket.mix === send.aux && isReleased(send.aux) && isChannelVisible(send.aux, send.channel) &&
		(send.parameter == "level" || isStereo(send.aux));
}

/**
 * Whether a browser may receive a message
 * @param {WebSocket} socket
 * @param {string} address
 */
function mayReceive(socket, address)
{
	if(socket.isPanel)
	{
		const { aux } = parseSend(address) ?? parseSendState(address) ?? {};
		return address == "/SnapshotName" || (aux !== undefined && aux === socket.mix); //names come with pushConfig()
	}
	if(socket.isAdmin || address == "/SnapshotName")
	{
		return true;
	}

	const send = parseSend(address);
	if(send)
	{
		return !send.isQuery && mayUseSend(socket, send);
	}

	const state = parseSendState(address);
	if(state)
	{
		return socket.mix === state.aux && isReleased(state.aux) && isChannelVisible(state.aux, state.channel);
	}

	const channelName = /^\/Input_Channels\/(\d+)\/Channel_Input\/name$/.exec(address);
	if(channelName)
	{
		//a channel with its own name keeps it, see pushConfig()
		return isChannelInUse(parseInt(channelName[1], 10)) && !channelSettings[channelName[1]]?.ownName;
	}

	const auxName = /^\/Aux_Outputs\/(\d+)\/Buss_Trim\/name$/.exec(address);
	//a mix with its own name keeps it, see pushConfig()
	return auxName !== null && isReleased(parseInt(auxName[1], 10)) && !mixSettings[auxName[1]]?.name;
}

/**
 * Build initial configuration for new connections
 * @param {boolean} isAdmin - musicians only get released mixes and visible channels
 * @returns - the initial configuration
 */
function buildConfig(isAdmin, snapshot = currentSnapshotName)
{
	let auxilaries = [];
	if(cache.has("/Console/Aux_Outputs/modes") && currentState.auxes != undefined)
	{
		let auxModes = cache.get("/Console/Aux_Outputs/modes").args;
		for(const index of auxModes.keys())
		{
			//skip auxes whose name hasn't arrived from the desk yet (matches the /aux route)
			if(!cache.has(`/Aux_Outputs/${index+1}/Buss_Trim/name`))
			{
				continue;
			}

			auxilaries.push({
				enabled: isReleased(index + 1),
				label: mixSettings[index + 1]?.name || cache.get(`/Aux_Outputs/${index+1}/Buss_Trim/name`).args[0],
				deskName: cache.get(`/Aux_Outputs/${index+1}/Buss_Trim/name`).args[0],
				channel: index + 1,
				channels: listVisibleChannels(index + 1),
				stereo: isStereo(index + 1),
				type: mixSettings[index + 1]?.type ?? "in-ear",
				maxLevel: mixSettings[index + 1]?.maxLevel ?? 10,
				colour: currentState.auxes[index] ? currentState.auxes[index].colour : generateColour(auxModes.length, index),
				icon: currentState.auxes[index] ? currentState.auxes[index].icon : ""
			});
		}
	}
	const place = (aux) => mixOrder.includes(aux.channel) ? mixOrder.indexOf(aux.channel) : Infinity;
	auxilaries.sort((a, b) => place(a) - place(b) || a.channel - b.channel);

	let channels = [];
	if(cache.has("/Console/Input_Channels") && currentState.channels != undefined)
	{
		for(let i=0; i<cache.get("/Console/Input_Channels").args[0]; i++)
		{
			if(cache.has(`/Input_Channels/${i+1}/Channel_Input/name`))
			{
				const deskName = cache.get(`/Input_Channels/${i+1}/Channel_Input/name`).args[0];
				channels.push({
					enabled: isAdmin ? isChannelEnabled(i + 1) : isChannelInUse(i + 1),
					label: channelSettings[i + 1]?.ownName || deskName,
					deskName, //"Anna" doesn't tell that it is a voice
					channel: i + 1,
					order: currentState.channels[i]?.displayOrder ?? i,
					title: currentState.channels[i] ? currentState.channels[i].title : "",
					icon: currentState.channels[i] ? currentState.channels[i].icon : "",
					colour: channelSettings[i + 1]?.colour ?? "",
					noIcon: channelSettings[i + 1]?.noIcon === true && !currentState.channels[i]?.icon,
					stereo: isStereoChannel({ choice: channelSettings[i + 1]?.stereo, desk: cache.get(getStereoAddress(i + 1))?.args[0], name: deskName })
				});
			}
		}
	}

	//a title starts a group, even when the channel that carries it is hidden
	let group = "";
	for(const channel of [...channels].sort((a, b) => a.order - b.order || a.channel - b.channel))
	{
		group = channel.title || group;
		channel.group = group;
	}

	const suggested = new Set(channels.filter(({ group, channel }) => channelSettings[channel]?.isGroupSuggested || channelSettings[channel]?.autoGroup === group).map((channel) => channel.group));
	channels.forEach((channel) => { channel.isGroupSuggested = suggested.has(channel.group); });

	return JSON.stringify({
		"config": {
			language: texts.getLanguage(),
			channels: channels.filter((channel) => isAdmin || channel.enabled),
			aux: auxilaries.filter((aux) => isAdmin || aux.enabled),
			snapshot,
			version,
			...(isAdmin && { mayChange: adminAuth.passwordSet }),
			//browsers only measure their times for the log below
			...(isSimulatorMode && { isSimulator: true })
		}
	});
}

/**
 * What the admin area shows on its first page
 */
function buildOverview()
{
	const { aux, channels } = loaded ? JSON.parse(buildConfig(true)).config : { aux: [], channels: [] };
	const port = config.server.port == 80 ? "" : ":" + config.server.port;
	const cards = listUsedCards("musicians");

	return {
		version,
		language: texts.getLanguage(),
		isSimulator: isSimulatorMode,
		passwordSet: adminAuth.passwordSet,
		problems: configManager.getProblems(),
		desk: getDeskState(),
		//the desk hasn't answered yet since the connection was changed, so there is a way back
		unconfirmed: previousSettings && {
			address: config.desk.ip, port: Number(config.desk.port),
			previous: { address: previousSettings.config.desk.ip, port: Number(previousSettings.config.desk.port) }
		},
		addresses: cards.map(({ name, label, address }) => ({ name, label, address: address + port })),
		isOnlyHere: cards.every(({ address }) => address.startsWith("127.")),
		missingCards: listMissingCards(),
		devices: countDevices(),
		//additional devices may send to the desk, so a forgotten one has to be noticed
		senders: (config.externalDevices ?? []).length,
		revision,
		mixes: aux.map(({ enabled, label, deskName, channel, channels, stereo, type, maxLevel, colour, icon }) => ({
			number: channel, name: label, deskName, isReleased: enabled, stereo, type, colour, maxLevel, icon, channels,
			ownName: mixSettings[channel]?.name ?? "",
			//what the mix was called on the desk when it got its own name
			namedFor: mixSettings[channel]?.name ? mixSettings[channel].deskName : deskName,
			isMono: !stereo,
			isDeskStereo: isDeskStereo(channel),
			devices: countDevices([channel]),
			offChannels: listOffChannels(channel)
		})),
		...describeChannels(channels),
		undo: channelUndo && { id: channelUndo.id, label: texts.text(channelUndo.label) }
	};
}

/** The channels the desk has turned off in a mix, as far as we know */
function listOffChannels(aux)
{
	const count = cache.get("/Console/Input_Channels")?.args[0] ?? 0;
	return Array.from({ length: count }, (_, i) => i + 1).filter((channel) => isSendOff(cache.get(getStateAddress(channel, aux))));
}

/** Tell a musician who opens a mix, or sees more channels now, which of them are off. The others follow when the desk answers */
function sendOffChannels(socket)
{
	listOffChannels(socket.mix).map((channel) => getStateAddress(channel, socket.mix)).filter((address) => mayReceive(socket, address))
		.forEach((address) => socket.send(JSON.stringify(cache.get(address))));
}

/**
 * What the admin area needs to know about the channels
 * @param {Array<object>} channels - see buildConfig()
 */
function describeChannels(channels)
{
	const hasTitles = channels.some(({ group }) => group);
	return {
		channels: channels.map(({ label, deskName, channel, order, group, isGroupSuggested, icon, noIcon, colour, stereo }) =>
		{
			const { name, ownName = "", autoGroup, stereo: stereoChoice = null } = channelSettings[channel] ?? {};
			const deskStereo = cache.get(getStereoAddress(channel))?.args[0];
			return {
				label, deskName, ownName, channel, order, group, isGroupSuggested, icon, noIcon, colour, stereo, stereoChoice,
				//null as long as the desk hasn't told it
				deskStereo: deskStereo === undefined ? null : deskStereo === STEREO,
				isGroupAuto: !hasTitles || autoGroup === group || !currentState.channels[channel - 1],
				//what the channel was called on the desk when it got its settings
				namedFor: name ?? deskName,
				isOutdated: name !== undefined && name !== deskName && (hasTitles || stereoChoice !== null || noIcon || [ownName, colour, icon].some((value) => value !== ""))
			};
		}),
		//sent back with every change of order or groups, so nobody overwrites what he hasn't seen
		arrangement: JSON.stringify([...channels].sort((a, b) => a.order - b.order || a.channel - b.channel).map(({ channel, group }) => [channel, group]))
	};
}

/**
 * How many devices of musicians are mixing
 * @param {Array<number>} [mixes] - only in these mixes
 */
function countDevices(mixes)
{
	const mixing = connections.filter((connection) => connection.mix && !connection.isAdmin && connection.readyState === webSocket.OPEN &&
		(!mixes || mixes.includes(connection.mix)));
	return new Set(mixing.map((connection) => connection.device ?? connection)).size;
}

/**
 * Changes whenever settings change, so the admin area notices what somebody else has done.
 * It starts with the time, so it is higher than before a restart.
 */
let revision = Date.now();

/**
 * The channels before the last big change, until something else about them changes
 * @type {{id: number, label: string, state: Array<object>, settings: object}|null}
 */
let channelUndo = null;

/** The symbols a mix can have */
const listIcons = () => fs.readdirSync(__dirname + "/web/images/instruments").filter((file) => file.endsWith(".svg")).map((file) => `/images/instruments/${file}`);

/**
 * Make a change the admin area asks for, see lib/mixAdmin.js. It is saved first, then it applies at once.
 * @throws {Error} when it isn't possible. Nothing has changed then
 */
function applyMixChange(request)
{
	if(!loaded)
	{
		throw new Refusal(409, texts.text("server.noDesk"));
	}
	const { mixes } = buildOverview();
	const change = changeMixes(request, {
		mixes,
		channelCount: cache.get("/Console/Input_Channels").args[0],
		icons: listIcons(),
		revision,
		settings: mixSettings,
		countDevices,
		auxes: Array.from({ length: Math.max(countAuxes(), currentState.auxes?.length ?? 0) }, (_, i) => currentState.auxes?.[i] ??
			{ enabled: false, colour: generateColour(countAuxes(), i), icon: "" })
	});
	if(change.auxes)
	{
		const state = { ...currentState, auxes: change.auxes };
		configManager.saveCurrentState(state);
		currentState = state;
	}
	if(change.settings || change.order)
	{
		const [settings, order] = [change.settings ?? mixSettings, change.order ?? mixOrder];
		configManager.saveMixes(settings, order);
		[mixSettings, mixOrder] = [settings, order];
	}
	if(Object.keys(change).length > 0)
	{
		revision++;
		pushConfig();
		startPriming(); //for mixes and channels that have just been released
	}
}

/**
 * The same for changes of the channels, see lib/channelAdmin.js. Nothing of it goes to the desk.
 */
function applyChannelChange(request)
{
	if(!loaded)
	{
		throw new Refusal(409, texts.text("server.noDesk"));
	}
	const { channels, arrangement } = buildOverview();
	const known = currentState.channels ?? [];
	const change = changeChannels(request, {
		channels, arrangement, revision,
		icons: listIcons(),
		settings: channelSettings,
		state: Array.from({ length: Math.max(cache.get("/Console/Input_Channels").args[0], known.length) }, (_, i) => known[i] ?? { enabled: true, displayOrder: i + 1, title: "", icon: "" }),
		undo: channelUndo
	});
	if(Object.keys(change).length === 0)
	{
		return;
	}
	const state = { ...currentState, channels: change.state ?? known };
	configManager.saveChannelSettings(state, change.settings);
	revision++;
	channelUndo = change.undoLabel ? { id: revision, label: change.undoLabel, state: known, settings: channelSettings } : null;
	[currentState, channelSettings] = [state, change.settings];
	pushConfig();
}

/**
 * What is set now, to compare it with a preset or to save it as one
 * @returns {import("./lib/presets.js").PresetContext}
 */
function describeSettings()
{
	if(!loaded)
	{
		throw new Refusal(409, texts.text("server.noDesk"));
	}
	const { mixes, channels } = buildOverview();
	const known = { auxes: currentState.auxes ?? [], channels: currentState.channels ?? [] };
	const fill = (list, count, create) => Array.from({ length: Math.max(count, list.length) }, (_, i) => list[i] ?? create(i));
	return {
		mixes, channels, mixSettings, channelSettings, mixOrder,
		savedChannels: known.channels,
		icons: listIcons(),
		state: {
			auxes: fill(known.auxes, countAuxes(), (i) => ({ enabled: false, colour: generateColour(countAuxes(), i), icon: "" })),
			channels: fill(known.channels, cache.get("/Console/Input_Channels").args[0], (i) => ({ enabled: true, displayOrder: i, title: "", icon: "" }))
		}
	};
}

const findPreset = (presets, uuid) =>
{
	const preset = presets.find((candidate) => candidate.uuid === uuid);
	if(!preset)
	{
		throw new Refusal(404, texts.text("presets.errors.gone"));
	}
	return preset;
};

/** What the admin has to know before loading a preset */
function describeLoading(uuid)
{
	const preset = findPreset(configManager.getFullPresets(), uuid);
	const plan = presetFiles.planLoad(preset, describeSettings());
	return {
		...presetFiles.describe(preset), plan,
		key: presetFiles.getKey(preset, plan, revision),
		devices: countDevices(),
		losing: countDevices(plan.closing)
	};
}

/**
 * Load a preset. What is set now is saved as a preset first. All of it is saved before it applies, so
 * when something fails nothing has changed. Nothing goes to the desk.
 * @param {string} uuid
 */
function loadPreset(uuid)
{
	const presets = configManager.getFullPresets();
	const preset = findPreset(presets, uuid);
	const context = describeSettings();
	const next = presetFiles.applyPreset(preset, presetFiles.planLoad(preset, context), context);
	const state = { ...currentState, ...next.state };
	const others = presets.filter(({ isAutomatic }) => !isAutomatic);
	configManager.saveFullPresets([...others, presetFiles.captureAutomatic(context)],
		{ state, mixes: { mixes: next.mixSettings, mixOrder: next.mixOrder, channels: next.channelSettings } });
	[currentState, mixSettings, mixOrder, channelSettings] = [state, next.mixSettings, next.mixOrder, next.channelSettings];
	revision++;
	channelUndo = null;
	pushConfig();
	startPriming(); //for mixes and channels that have just been released
}

/**
 * A change of the presets the admin area asks for
 * @throws {Refusal}
 */
function applyPresetChange(request)
{
	const presets = configManager.getFullPresets();

	/** add a preset. Another one with the same name is only replaced when the admin has agreed to exactly that one */
	const add = (preset) =>
	{
		const existing = presetFiles.findByName(presets, preset.name);
		if(existing && existing.uuid !== request.replace)
		{
			throw Object.assign(new Refusal(409, texts.text("presets.errors.exists", { name: existing.name })), { details: { existing: { uuid: existing.uuid, name: existing.name } } });
		}
		configManager.saveFullPresets([...presets.filter((other) => other !== existing), preset]);
		revision++;
	};

	switch(request?.action)
	{
		case "save":
		{
			const name = presetFiles.readName(request.name);
			add(presetFiles.capture(describeSettings(), name));
			return;
		}

		case "upload":
			add(presetFiles.readFile(request.text));
			return;

		case "delete":
		{
			const preset = findPreset(presets, request.uuid);
			configManager.saveFullPresets(presets.filter((other) => other !== preset));
			revision++;
			return;
		}

		case "load":
		{
			const now = describeLoading(request.uuid);
			if(now.key !== request.key)
			{
				throw new Refusal(409, texts.text("presets.errors.changed"));
			}
			if(!now.plan.fitsCompletely && request.onlyFitting !== true || now.plan.mixes.fitting.length + now.plan.channels.fitting.length === 0)
			{
				throw new Refusal(409, texts.text("presets.errors.misfit"));
			}
			if(!(now.devices <= request.devices && now.losing <= request.losing))
			{
				throw new Refusal(409, texts.text("presets.errors.moreDevices"));
			}
			loadPreset(request.uuid);
			return;
		}
	}
	throw new Refusal(400, texts.text("server.invalid"));
}

/** until when we look for the desk after its address has changed, before we say that it is missing */
const SEARCH_FOR = 10000;
let searchUntil = 0;

/** only one change of the connection at a time, because opening a port takes a moment */
let isConnecting = false;

/**
 * Make a change of the connection. The new ports are opened first and the files are saved before
 * anything applies. So when something fails, everything goes on as before.
 * Nothing but the questions we always ask when connecting goes to the desk.
 * @param {object} nextConfig - content of global.json
 * @param {object} [options]
 * @param {number} [options.reads] - snapshotReadsPerSecond
 * @param {boolean} [options.switchOn] - switchOnSends
 * @param {import("./lib/network.js").Networks} [options.nextNetworks]
 * @param {object} [options.state] - content of state.json
 * @param {boolean} [options.isRestoring] - back to the previous settings
 * @param {boolean} [options.reconnect] - also when neither the desk nor the OSC port changes
 * @returns {Promise<boolean>} whether the port of the web server has changed
 * @throws {Refusal}
 */
async function changeConnection(nextConfig, { reads = snapshotReadsPerSecond, switchOn = switchOnSends, nextNetworks = networks, state, isRestoring = false, reconnect = true } = {})
{
	if(isConnecting)
	{
		throw new Refusal(409, texts.text("settings.errors.busy"));
	}
	isConnecting = true;
	let nextServer = null, nextUDPPort = null, hasClosedOSC = false;
	try
	{
		const open = async (create, port, field) =>
		{
			try
			{
				return await create(Number(port));
			}
			catch(err)
			{
				const message = connectionSettings.explainPortError(err, port);
				logger.warn(`Port ${port} can't be used (${err.code ?? err.message}). Nothing has changed.`);
				throw Object.assign(new Refusal(409, message), { details: { errors: { [field]: message } } });
			}
		};
		if(Number(nextConfig.server.port) !== Number(config.server.port))
		{
			nextServer = await open(openWebServer, nextConfig.server.port, "webPort");
		}
		const nextAddress = getOSCAddress(nextConfig, bindAddress ? networks : nextNetworks);
		if(Number(nextConfig.osc.port) !== Number(config.osc.port) || nextAddress !== oscAddress)
		{
			if(Number(nextConfig.osc.port) === Number(config.osc.port))
			{
				hasClosedOSC = true; //the same port can't be opened twice, not even on another address
				await closeOSC(udpPort);
			}
			nextUDPPort = await open((port) => openOSC(port, nextAddress), nextConfig.osc.port, "oscPort");
		}

		//the last settings that worked stay available until the desk has answered. A second try doesn't replace them
		let nextPrevious = previousSettings;
		if(reconnect)
		{
			nextPrevious = isRestoring || !config.desk.ip ? null : previousSettings ?? { config, snapshotReadsPerSecond, networks };
			if(nextPrevious && isDeepStrictEqual(connectionSettings.describe(nextPrevious.config, nextPrevious.snapshotReadsPerSecond, switchOn, network.readNetworks(nextPrevious.networks)), connectionSettings.describe(nextConfig, reads, switchOn, nextNetworks)))
			{
				nextPrevious = null;
			}
		}
		else if(nextPrevious)
		{
			//the way back is about the desk. It doesn't bring back a device that has been removed since
			nextPrevious = {
				...nextPrevious,
				config: { ...nextPrevious.config, debug: nextConfig.debug, externalDevices: nextConfig.externalDevices },
				snapshotReadsPerSecond: reads
			};
		}
		configManager.saveConnection({ config: nextConfig, state, snapshotReadsPerSecond: reads, switchOnSends: switchOn, networks: nextNetworks, previousSettings: nextPrevious });
		previousSettings = nextPrevious;
	}
	catch(err)
	{
		nextServer?.close();
		if(nextUDPPort)
		{
			await closeOSC(nextUDPPort);
		}
		if(hasClosedOSC)
		{
			await reopenOSC();
		}
		throw err;
	}
	finally
	{
		isConnecting = false;
	}

	config = nextConfig;
	switchOnSends = switchOn;
	networks = nextNetworks;
	logger.setDebug(config.debug);
	if(state)
	{
		currentState = state;
		channelUndo = null;
	}
	if(reads !== snapshotReadsPerSecond)
	{
		refresh.stop();
		snapshotReadsPerSecond = reads;
		refresh = createSnapshotRefresh();
	}
	refreshTrustedSources();
	revision++;
	if(nextUDPPort)
	{
		hasClosedOSC || stopOSC();
		useOSC(nextUDPPort);
	}
	setTimeout(closeOtherNetworks, 1000); //the answer for the admin comes first
	if(reconnect)
	{
		lastDeskMessage = 0;
		searchUntil = Date.now() + SEARCH_FOR;
		reloadFromDesk();
	}
	if(nextServer)
	{
		moveWebServer(nextServer);
	}
	return nextServer !== null;
}

/** whether other settings mean another connection to the desk */
const needsReconnect = (before, after) => ["deskAddress", "deskPort", "oscPort", "consoleNetwork"].some((field) => before[field] !== after[field]);

const describeConnection = () => connectionSettings.describe(config, snapshotReadsPerSecond, switchOnSends, networks);

/** the addresses of this computer the desk and other devices can use */
const listOwnAddresses = () => bindAddress && bindAddress != "0.0.0.0" ? [bindAddress] : getIPAddresses();

/**
 * The network cards for one of the two purposes, with their addresses
 * @param {"musicians"|"console"} purpose
 */
function listUsedCards(purpose)
{
	const cards = network.listCards();
	if(bindAddress && bindAddress != "0.0.0.0")
	{
		return [cards.find(({ address }) => address === bindAddress) ?? { name: "", label: "", address: bindAddress }];
	}
	const chosen = chosenNetworks()[purpose];
	return chosen ? cards.filter(({ name }) => name === chosen) : cards;
}

/** The chosen network cards that aren't there */
function listMissingCards()
{
	const cards = network.listCards();
	return Object.entries(chosenNetworks()).filter(([, name]) => name && !network.findAddress(name, cards)).map(([purpose, name]) => ({ purpose, name }));
}

/**
 * Show all pages in another language, on every device and at once. Nothing goes to the desk
 * @throws {Refusal}
 */
function changeLanguage(language)
{
	if(!texts.isLanguage(language))
	{
		throw new Refusal(400, texts.text("server.invalid"));
	}
	if(language !== texts.getLanguage())
	{
		configManager.saveLanguage(language);
		texts.setLanguage(language);
		revision++;
		if(loaded) //others get it as soon as they are connected
		{
			pushConfig();
		}
	}
}

/**
 * Check or save the connection settings for the admin area. It first asks what would happen, then the
 * admin confirms exactly that.
 * @param {{action: "check"|"save"|"language", language?: string, restore?: boolean, settings?: object, seen: object, devices?: number}} request
 *   seen: the settings the admin has started from. devices: how many devices were mixing when the admin confirmed
 * @throws {Refusal}
 */
async function applyConnectionChange(request)
{
	if(request?.action === "language")
	{
		changeLanguage(request.language);
		return {};
	}
	const current = describeConnection();
	if(!["check", "save"].includes(request?.action))
	{
		throw new Refusal(400, texts.text("settings.errors.invalid"));
	}
	if(!isDeepStrictEqual(request.seen, current))
	{
		throw Object.assign(new Refusal(409, texts.text("settings.errors.conflict")), { details: { isConflict: true } });
	}

	let next;
	if(request.restore === true)
	{
		if(!previousSettings)
		{
			throw new Refusal(409, texts.text("settings.errors.nothingToRestore"));
		}
		next = { config: previousSettings.config, reads: previousSettings.snapshotReadsPerSecond, switchOn: switchOnSends, networks: network.readNetworks(previousSettings.networks) };
	}
	else
	{
		const { settings, errors } = connectionSettings.readSettings(request.settings, listOwnAddresses(), networks, isOfflineMode);
		if(Object.keys(errors).length > 0)
		{
			throw Object.assign(new Refusal(400, texts.text("settings.errors.summary")), { details: { errors } });
		}
		next = { config: connectionSettings.toConfig(settings, config), reads: settings.snapshotReadsPerSecond, switchOn: settings.switchOnSends,
			networks: { musicians: settings.musiciansNetwork, console: settings.consoleNetwork } };
	}

	const devices = countDevices();
	const { webPort, musiciansNetwork, ...others } = connectionSettings.describe(next.config, next.reads, next.switchOn, next.networks);
	const isOtherNetwork = !bindAddress && musiciansNetwork !== current.musiciansNetwork;
	//without another address or port nobody notices anything, so there is nothing to confirm
	const reconnect = webPort !== current.webPort || isOtherNetwork || needsReconnect(current, others);
	const result = { devices, reconnect, newWebPort: webPort === current.webPort ? null : webPort,
		//null when nothing changes. All cards again when none is chosen
		newNetwork: isOtherNetwork ? network.listCards().filter(({ name }) => !musiciansNetwork || name === musiciansNetwork) : null };
	if(request.action === "check")
	{
		return result;
	}
	if(reconnect && !(devices <= request.devices))
	{
		throw Object.assign(new Refusal(409, texts.text("settings.errors.moreDevices")), { details: { isOutdated: true } });
	}
	await changeConnection(next.config, { reads: next.reads, switchOn: next.switchOn, nextNetworks: next.networks, isRestoring: request.restore === true, reconnect });
	return result;
}

/**
 * @returns {"ready"|"loading"|"searching"|"missing"|"unset"}
 */
function getDeskState()
{
	if(!config.desk.ip)
	{
		return "unset";
	}
	if(loaded)
	{
		return "ready";
	}
	return Date.now() - lastDeskMessage < DESK_CHECK_AFTER ? "loading" : Date.now() < searchUntil ? "searching" : "missing";
}

/**
 * Without the network card we should listen on, webmixer can't work
 * @param {Error} err
 */
function exitOnWrongBindAddress(err)
{
	if(err.code == "EADDRNOTAVAIL" && err.syscall != "send")
	{
		logger.error(`This computer has no network card with the address ${bindAddress}. Check BIND_ADDRESS.`);
		process.exit(1);
	}
}

/**
 * Explain why a port can't be used and what to do about it, also for people who don't program
 * @param {string} name
 * @param {number} port
 * @param {Error} err
 * @param {string} setting - its name in the admin area
 */
function logPortError(name, port, err, setting)
{
	if(err.code == "EACCES")
	{
		logger.error(`${name} port ${port} is not permitted (ports below 1024 may need elevated privileges).`);
		logger.error(`Please use another one, for example ${port == 80 ? 8080 : Number(port) + 1}.`);
		return;
	}
	const isOSC = name == "OSC";
	const programs = findPrograms(isOSC ? "udp" : "tcp", port);
	const by = programs.length ? programs.join(", ") : "another program";
	logger.error(`${name} port ${port} is already in use by ${by}.`);
	if(!programs.length || programs.some(isNode))
	{
		const howTo = process.platform == "win32" ? "end \"Node.js JavaScript Runtime\" in the Task Manager" : `find it with: lsof -i :${port}`;
		logger.error(`It may be an older AuxPilot that is still running. Press Ctrl+C in its window, then start again. No window? Then ${howTo}.`);
	}
	if(isOSC && !isOfflineMode)
	{
		logger.error("The offline software of a console uses this port, too. Use start-offline-editor.cmd for it.");
	}
	logger.error(`Otherwise end the other program or change the ${setting} in the admin area.`);
}

let hasWarnedAboutVersion = false;

/**
 * The page for musicians, together with the version its files have now
 */
function readPage()
{
	const current = readVersion(__dirname);
	if(current !== version && !hasWarnedAboutVersion)
	{
		hasWarnedAboutVersion = true;
		logger.warn("The files of AuxPilot have changed since it was started. Please restart it, pages that are loaded now don't work.");
	}
	return { version: current, html: texts.fillPage(addVersion(fs.readFileSync(__dirname + "/web/index.html", "utf-8"), current)) };
}

/** Problems with saving have a message for people, everything else is only for the log */
const explainError = (err, otherwise) => err.code === "NOT_SAVED" ? err.explain() : otherwise;

/** every connection to the web server
 * @type {Set<net.Socket>} */
const openSockets = new Set();

/** After another choice, or when a card has got another address, nobody stays connected over the wrong one */
function closeOtherNetworks()
{
	const cards = network.listCards();
	for(const socket of openSockets)
	{
		if(!network.mayConnect(socket.localAddress, chosenNetworks().musicians, cards))
		{
			socket.destroy();
		}
	}
}

/**
 * Create the web server without starting it
 */
function createWebServer()
{
	const created = http.createServer(app);
	created.prependListener("connection", (socket) =>
	{
		openSockets.add(socket);
		socket.on("close", () => openSockets.delete(socket));
		if(!network.mayConnect(socket.localAddress, chosenNetworks().musicians))
		{
			socket.destroy(); //nothing has been read yet
		}
	});
	connectionTest?.watch(created);
	return created;
}

/**
 * Open the web server on another port, next to the one that is running
 * @param {number} port
 * @returns {Promise<http.Server>} rejected when the port can't be used
 */
function openWebServer(port)
{
	return new Promise((resolve, reject) =>
	{
		const created = createWebServer();
		created.once("error", reject);
		created.listen(port, bindAddress || undefined, () =>
		{
			created.off("error", reject);
			created.on("error", (err) => logger.error("Web server error: " + (err && err.stack ? err.stack : err)));
			resolve(created);
		});
	});
}

/**
 * Use another web server from now on. The old one still finishes its answers.
 * @param {http.Server} next
 */
function moveWebServer(next)
{
	const [oldServer, oldSockets] = [server, wss];
	server = next;
	startWebSocketServer();
	closeAllWebsocketConnections();
	oldSockets.clients.forEach((socket) => socket.close());
	oldSockets.close();
	oldServer.close();
	setTimeout(() => oldServer.closeAllConnections(), 2000);
	logger.warn(`Server port has changed. Please visit ${getServerURL()} to continue.`);
}

/**
 * All pages and interfaces, the same for every port
 * @type {express.Express}
 */
let app = null;

/**
 * Start the main web server
 */
function startServer()
{
	// Create an Express-based Web Socket server that clients can connect to
	app = express();

	// Only our own pages may change something
	app.use((req, res, next) => {
		if(!["GET", "HEAD", "OPTIONS"].includes(req.method) && !isSameOrigin(req))
		{
			return res.status(403).send("Forbidden");
		}
		next();
	});

	// A sign that the server is there and nothing else. Safari on the iPhone needs a web request to
	// get a stuck WebSocket going, see web/app/connection.js
	app.get("/alive", (req, res) => res.set("Cache-Control", "no-store").status(204).end());

	// Everything that belongs to the admin area needs the password and must not be cached.
	// The admin files are kept outside of /web, so the static files below can't expose them.
	app.use(["/admin", "/admin.html", "/admin.js", "/admin.css", "/classic/admin", "/config", "/aux", "/channels", "/api"], (req, res, next) => {
		res.set({ "Cache-Control": "no-store", "X-Frame-Options": "DENY" });
		next();
	}, adminAuth.middleware);

	if(isSimulatorMode)
	{
		app.get("/", (req, res, next) => {
			logTime("page requested");
			next();
		});
		connectionTest.addRoutes(app);
	}

	app.get(["/", "/index.html"], (req, res) => {
		res.set("Cache-Control", "no-cache").type("html").send(readPage().html);
	});

	app.get("/manifest.json", (req, res) => {
		res.json({ ...JSON.parse(fs.readFileSync(__dirname + "/web/manifest.json", "utf-8")), lang: texts.getLanguage(), description: texts.text("server.description") });
	});

	// Tell express to use all the static files in /web
	app.use("/", express.static(__dirname + "/web"));

	// Tell express that we are expecting post data
	app.use(express.urlencoded({
		extended: true
	}));

	//uploaded presets are bigger than everything else
	app.use('/admin/presets', express.json({ limit: 2 * presetFiles.MAX_FILE_SIZE }), (err, req, res, next) => {
		const isTooLarge = err.type === "entity.too.large";
		res.status(isTooLarge ? 413 : 400).json({ message: texts.text(isTooLarge ? "presets.tooLarge" : "server.unreadable") });
	});
	app.use(express.json());

	// Create the web server
	server = createWebServer();
	server.on("error", function(err)
	{
		exitOnWrongBindAddress(err);
		if(err.code == "EADDRINUSE" || err.code == "EACCES")
		{
			logPortError("Web server", config.server.port, err, "Webserver Port");
			process.exit(1);
		}
		logger.error("Web server error: " + (err && err.stack ? err.stack : err));
	});
	server.on("listening", function()
	{
		logger.info(`Web Server Ready. Please visit ${adminAuth.passwordSet ? getServerURL() + "/admin" : getLocalAdminURL()} in a web browser to configure AuxPilot.`);
		showAddresses();
	});
	server.listen(config.server.port, bindAddress || undefined);
	startWebSocketServer();

	//when a post request occurs in the admin area
	app.post(['/admin', '/classic/admin'], async (req, res) => {
		const { body } = req;
		const { settings, errors } = connectionSettings.readSettings({
			deskAddress: body.desk_ip, deskPort: body.desk_port, webPort: body.server_port, oscPort: body.osc_port,
			debug: body.debug == "debug", snapshotReadsPerSecond, switchOnSends,
			musiciansNetwork: networks.musicians, consoleNetwork: networks.console,
			devices: (body.externalName ?? []).map((name, x) => ({
				name, address: body.externalIP?.[x], port: body.externalReceive?.[x],
				receives: body.externalBroadcast?.[x] == "true", receivesOwn: body.externalLoopback?.[x] == "true"
			}))
		}, listOwnAddresses(), networks, isOfflineMode);
		if(Object.keys(errors).length > 0)
		{
			return res.status(400).type("text").send(Object.entries(errors).map(([field, message]) => `${field}: ${message}`).join("\n"));
		}
		const nextConfig = connectionSettings.toConfig(settings, config);

		const state = { ...currentState };
		if (body.auxEnabled && body.auxColour && body.auxIcon) {
			state.auxes = body.auxEnabled.map((enabledValue, index) => ({
				enabled: enabledValue === "true",
				colour: body.auxColour[index],
				icon: body.auxIcon[index]
			}));
		}

		if(body.channelEnabled && body.channelOrder && body.channelIcon)
		{
			state.channels = body.channelEnabled.map((enabledValue, index) => ({
				enabled: enabledValue === "true",
				displayOrder: parseInt(body.channelOrder[index]) || index,
				title: body.sectionTitle ? body.sectionTitle[index] : "",
				icon: body.channelIcon ? body.channelIcon[index] : ""
			}))
		}

		//names are not sent to the desk any more. They only change what webmixer shows

		const reconnect = needsReconnect(describeConnection(), settings);
		let hasMoved;
		try
		{
			hasMoved = await changeConnection(nextConfig, { state, reconnect });
		}
		catch(err)
		{
			logger.error(err instanceof Refusal || err.code === "NOT_SAVED" ? err.message : err.stack);
			return res.status(err.status ?? 500).type("text").send(explainError(err, err instanceof Refusal ? err.message : texts.text("server.failed")));
		}
		logger.info("Configuration updated via web interface.");

		//force webmixer client and admin connections to reload
		closeAllWebsocketConnections();
		if(loaded)
		{
			startPriming(); //for mixes and channels that have just been released
		}

		if(hasMoved)
		{
			//respond with redirection to the new port
			res.send(`<script>document.location.href="${getServerURL()}/admin";</script>`);
			return;
		}

		res.sendFile(__dirname + "/admin/admin.html");
	});

	//the interface of the original
	app.get('/classic', (req, res) => {
		res.sendFile(__dirname + "/web/classic.html");
	});

	//when a get request occurs in the admin area
	app.get(['/admin', '/admin.html'], (req, res) => {
		res.type("html").send(texts.fillPage(addVersion(fs.readFileSync(__dirname + "/admin/panel/index.html", "utf-8"), readVersion(__dirname))));
	});
	app.use('/admin/panel', express.static(__dirname + "/admin/panel", { index: false, cacheControl: false }));
	app.get('/admin/password', (req, res) => {
		res.type("html").send(adminAuth.readHelpPage());
	});
	app.get('/admin/overview', (req, res) => {
		res.json(buildOverview());
	});
	app.get('/admin/icons', (req, res) => {
		res.json(listIcons());
	});
	const changeWith = (apply) => async (req, res) => {
		if(!req.is("json")) //other pages can send a form without being asked, but not this
		{
			res.sendStatus(415);
			return;
		}
		try
		{
			const result = await apply(req.body);
			res.json({ ...result, overview: buildOverview() });
		}
		catch(err)
		{
			if(!(err instanceof Refusal))
			{
				logger.error(`Error changing the settings: ${err.code === "NOT_SAVED" ? err.message : err.stack}`);
			}
			res.status(err.status ?? 500).json({ message: explainError(err, err instanceof Refusal ? err.message : texts.text("server.failed")), ...err.details, overview: buildOverview() });
		}
	};
	app.post('/admin/mixes', changeWith(applyMixChange));
	app.post('/admin/channels', changeWith(applyChannelChange));
	app.post('/admin/presets', changeWith(applyPresetChange));
	app.post('/admin/settings', changeWith(applyConnectionChange));
	app.get('/admin/settings', (req, res) => {
		res.json({
			settings: describeConnection(),
			previous: previousSettings && connectionSettings.describe(previousSettings.config, previousSettings.snapshotReadsPerSecond, switchOnSends, network.readNetworks(previousSettings.networks)),
			cards: network.listCards(),
			//BIND_ADDRESS decides instead
			isNetworkFixed: bindAddress !== "",
			ownAddresses: listUsedCards("console").map(({ address }) => address)
		});
	});
	const answerWith = (read) => (req, res) => {
		try
		{
			read(req, res);
		}
		catch(err)
		{
			if(!(err instanceof Refusal))
			{
				logger.error(`Error reading the presets: ${err.stack}`);
			}
			res.status(err.status ?? 500).json({ message: err instanceof Refusal ? err.message : texts.text("server.failed") });
		}
	};
	app.get('/admin/presets', answerWith((req, res) => {
		res.json(configManager.getFullPresets().map(presetFiles.describe));
	}));
	app.get('/admin/presets/:uuid', answerWith((req, res) => {
		res.json(describeLoading(req.params.uuid));
	}));
	app.get('/admin/presets/:uuid/download', answerWith((req, res) => {
		const preset = findPreset(configManager.getFullPresets(), req.params.uuid);
		res.attachment(`AuxPilot ${presetFiles.nameOf(preset).replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")}.json`);
		res.send(presetFiles.writeFile(preset));
	}));

	//the admin area of the original
	app.get('/classic/admin', (req, res) => {
		res.sendFile(__dirname + "/admin/admin.html");
	});
	app.get('/admin.js', (req, res) => {
		res.sendFile(__dirname + "/admin/admin.js");
	});
	app.get('/admin.css', (req, res) => {
		res.sendFile(__dirname + "/admin/admin.css");
	});

	//the admin page needs this token to open its web socket
	app.get('/admin/token', (req, res) => {
		res.json({ token: adminAuth.token });
	});

	//provide the current config to the admin area when it has been requested by ajax.
	app.get('/config', (req, res) => {
		res.json({ ...config, server: { ...config.server, ip: listUsedCards("musicians")[0]?.address }, adminPasswordSet: adminAuth.passwordSet });
	});

	app.get('/api/presets', (req, res) => {
		let presets = configManager.getPresets()

		res.json(presets.map(p => ({
			uuid: p.uuid,
			name: p.name,
			lastChanged: p.lastChanged
		})));
	});

	app.post('/api/presets/:uuid/load', (req, res) => {
		try {
			const { uuid } = req.params;

			if (!uuid) {
				return res.status(400).json({
					success: false,
					message: "Preset UUID is required."
				});
			}

			const preset = configManager.getPresetById(uuid);

			if (!preset) {
				return res.status(404).json({
					success: false,
					message: `Preset with ID "${uuid}" not found.`
				});
			}

			if(configManager.getFullPresets().find((candidate) => candidate.uuid === uuid)?.extra)
			{
				//it was made for certain mixes and channels. What doesn't fit to the desk stays as it is
				loadPreset(uuid);
			}
			else
			{
				//the other settings stay, so without the desk its names are missing in the backup, but nothing else
				const backup = loaded ? presetFiles.captureAutomatic(describeSettings()) :
					{ ...structuredClone(currentState), uuid: crypto.randomUUID(), name: texts.text("presets.automatic"), isAutomatic: true, lastChanged: new Date().toISOString() };
				const others = configManager.getFullPresets().filter(({ isAutomatic }) => !isAutomatic);
				configManager.saveFullPresets([...others, backup], { state: preset });
				currentState = structuredClone(preset);
				revision++;
				channelUndo = null;
			}
			closeAllWebsocketConnections();
			if(loaded)
			{
				startPriming();
			}

			res.json({
				success: true,
				message: `Preset "${preset.name}" loaded successfully.`,
				state: currentState
			});
		} catch (err) {
			logger.error(`Error loading preset: ${err}`);
			res.status(err.status ?? 500).json({
				success: false,
				message: err instanceof Refusal ? err.message : explainError(err, "An internal server error occurred.")
			});
		}
	});

	app.post('/api/presets/save-current-state', (req, res) => {
		try {
			const { name } = req.body;

			if (!name || name.trim() === "") {
				return res.status(400).json({ success: false, message: "Preset name is required." });
			}

			if(configManager.getPresetByName(name))
			{
				return res.status(409).json({ success: false, message: `A preset named '${name}' already exists.` });
			}
			const { extra, ...newPreset } = loaded ? presetFiles.capture(describeSettings(), name) :
				{ ...structuredClone(currentState), uuid: crypto.randomUUID(), name, lastChanged: new Date().toISOString() };
			configManager.saveFullPresets([...configManager.getFullPresets(), { ...newPreset, extra }]);
			revision++;

			res.status(201).json({
				success: true,
				message: "Preset saved successfully.",
				preset: newPreset
			});
		} catch (err) {
			logger.error(`Error saving preset: ${err}`);
			res.status(err.status ?? 500).json({
				success: false,
				message: err instanceof Refusal ? err.message : explainError(err, "An internal server error occurred.")
			});
		}
	});

	app.delete('/api/presets/:uuid', (req, res) => {
		try {
			const { uuid } = req.params;
			const presets = configManager.getFullPresets();
			if(!presets.some((preset) => preset.uuid === uuid))
			{
				return res.status(404).json({ success: false, message: `Preset with UUID "${uuid}" not found.` });
			}
			configManager.saveFullPresets(presets.filter((preset) => preset.uuid !== uuid));
			revision++;

			res.json({ 
				success: true, 
				message: "Preset deleted successfully." 
			});

		} catch (err) {
			logger.error(`Error deleting preset: ${err}`);
			res.status(500).json({ 
				success: false, 
				message: explainError(err, "Failed to delete preset.")
			});
		}
	});

	app.get('/api/presets/:uuid/download', (req, res) => {
		try {
			const { uuid } = req.params;
			const preset = configManager.getPresetById(uuid);

			if (!preset) {
				return res.status(404).json({ success: false, message: "Preset not found." });
			}

			const filename = `${preset.name.replace(/\s+/g, '_')}.json`;
			res.setHeader('Content-Type', 'application/json');
			res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

			res.send(JSON.stringify(preset, null, 4));
		} catch (err) {
			res.status(500).send("Error generating download.");
		}
	});

	//provide the current config for the auxilaries
	app.get('/aux', (req, res) => {
		let auxDetails = [];

		if(cache.has("/Console/Aux_Outputs/modes"))
		{
			let auxModes = cache.get("/Console/Aux_Outputs/modes").args;
			for(let i=0; i<auxModes.length; i++)
			{
				if(!cache.has(`/Aux_Outputs/${i+1}/Buss_Trim/name`))
				{
					continue;
				}

				let colour = generateColour(auxModes.length, i);
				let icon = "";
				if(currentState.auxes && currentState.auxes[i])
				{
					if(currentState.auxes[i].colour != undefined)
					{
						colour = currentState.auxes[i].colour;
					}
					if(currentState.auxes[i].icon != undefined)
					{
						icon = currentState.auxes[i].icon;
					}
				}
				auxDetails.push({
					"enabled": isReleased(i + 1),
					"name": cache.get(`/Aux_Outputs/${i+1}/Buss_Trim/name`).args[0],
					"colour": colour,
					"icon": icon
				});
			}
		}
		res.json(auxDetails);
	});

	//provide the current config for the channels
	app.get('/channels', (req, res) => {

		let channelDetails = [];
		if(cache.has("/Console/Input_Channels"))
		{
			for(let i=0; i<cache.get("/Console/Input_Channels").args[0]; i++)
			{
				if(!cache.has(`/Input_Channels/${i+1}/Channel_Input/name`))
				{
					continue;
				}

				let order = i + 1;
				let title = "";
				let icon = "";
				if(currentState.channels && currentState.channels[i])
				{
					if(currentState.channels[i].displayOrder != undefined)
					{
						order = currentState.channels[i].displayOrder;
					}
					if(currentState.channels[i].title != undefined)
					{
						title = currentState.channels[i].title;
					}
					if(currentState.channels[i].icon != undefined)
					{
						icon = currentState.channels[i].icon;
					}
				}
				channelDetails.push({
					"enabled": isChannelEnabled(i + 1),
					"name": cache.get(`/Input_Channels/${i+1}/Channel_Input/name`).args[0],
					"order": order,
					"title": title,
					"icon": icon
				});
			}
		}
		res.json(channelDetails);
	});
}

const describeURL = (host) => `http://${host}${config.server.port == 80 ? "" : ":" + config.server.port}`;

/**
 * Get the current server url
 */
function getServerURL()
{
	return describeURL(listUsedCards("musicians")[0]?.address ?? "localhost");
}

/**
 * Where the admin area opens on this computer, with and without a password
 */
function getLocalAdminURL()
{
	const host = bindAddress && bindAddress != "0.0.0.0" ? bindAddress : "localhost";
	return `${describeURL(host)}/admin`;
}

/**
 * Whether a web socket is opened by the admin page
 * @param {http.IncomingMessage} req
 */
function isAdminSocket(req)
{
	return req.url.split("?")[0] == "/admin";
}

/**
 * Numbers for the log, so it shows no addresses and none of the random names of browsers
 * @type {Map<string, number>}
 */
const deviceNumbers = new Map();

/**
 * In simulator mode, log when something happened, to find out why connecting takes long
 * @param {string} text
 * @param {WebSocket} [socket]
 */
function logTime(text, socket)
{
	if(isSimulatorMode)
	{
		const from = socket ? `device ${socket.deviceNumber}, connection ${socket.number}: ` : "";
		logger.info(`[TIME] ${new Date().toISOString().slice(11, 23)} ${from}${text}`);
	}
}

let connectionCount = 0;

/** a browser with two attempts to connect has to choose one of them within this time */
const CLAIM_TIMEOUT = 10000;

/** changes that were on their way for longer are refused */
const MAX_DELAY = 1500;

/**
 * Browsers name their device and their page with random values. The device doesn't count as another
 * one after loading the page again, and a page never uses two connections.
 * @param {WebSocket} socket
 * @param {http.IncomingMessage} req
 */
function identify(socket, req)
{
	const query = new URLSearchParams(req.url.split("?")[1]);
	const read = (name) => /^[a-z0-9]{16,64}$/.test(query.get(name)) ? query.get(name) : null;
	socket.device = read("device");
	socket.page = read("page");
	socket.mustClaim = query.has("claim");
	socket.number = ++connectionCount;
	socket.openedAt = Date.now();
	if(isSimulatorMode)
	{
		if(!deviceNumbers.has(socket.device) && deviceNumbers.size < 1000)
		{
			deviceNumbers.set(socket.device, deviceNumbers.size + 1);
		}
		socket.deviceNumber = deviceNumbers.get(socket.device);
	}
}

function startWebSocketServer() {
	// Create the web socket server
	wss = new webSocket.Server({
		server: server,
		maxPayload: 4096,
		verifyClient: function(info, callback)
		{
			if(!isSameOrigin(info.req))
			{
				return callback(false, 403);
			}
			if(isAdminSocket(info.req) && !adminAuth.mayConnect(info.req))
			{
				return callback(false, 401);
			}
			callback(true);
		}
	});

	//when a webmixer user has connected
	wss.on("connection", function(socket, req)
	{
		socket.isAdmin = isAdminSocket(req);
		//the page "Alle Mixe". The old admin area opens the same connection without a query
		socket.isPanel = socket.isAdmin && new URLSearchParams(req.url.split("?")[1]).has("panel");
		identify(socket, req);
		socket.isTest = connectionTest?.isTest(req) === true;

		//the mix a musician has opened
		socket.mix = null;

		//only allow connections once everything has loaded
		if(!loaded)
		{
			socket.close();
			return;
		}

		//invalid data closes the connection, "close" below does the rest
		socket.on("error", function(err)
		{
			logger.warn("Websocket client error: " + err.message);
		});

		//A page may have two attempts to connect. It claims the one it uses, the other one gets
		//nothing and may do nothing until the page closes it
		if(!socket.mustClaim)
		{
			startConnection(socket, req);
			return;
		}
		const timer = setTimeout(() => socket.terminate(), CLAIM_TIMEOUT);
		socket.on("close", () => clearTimeout(timer));
		socket.once("message", function(data)
		{
			clearTimeout(timer);
			if(loaded && readClaim(socket, data))
			{
				startConnection(socket, req);
				return;
			}
			socket.close();
		});
	});

	//when a websocket error occurs
	wss.on("error", function (err)
	{
		logger.error("wss error: " + (err && err.stack ? err.stack : err));
	});
}

/**
 * @param {WebSocket} socket
 * @param {Buffer} data - its first message
 */
function readClaim(socket, data)
{
	try
	{
		const msg = JSON.parse(data);
		if(msg?.claim === true)
		{
			isTooLate(socket, msg); //the first time to compare with
			return true;
		}
	}
	catch(e)
	{
		//refused below
	}
	refuse(socket, "connection is not claimed", data);
	return false;
}

/**
 * Without WiFi, changes get stuck in the browser and arrive when it is back. By then they are
 * outdated. The clocks of browser and server differ, so the fastest message is what others are
 * compared with.
 * @param {WebSocket} socket
 * @param {{at: number, args: Array}} msg - "at" is the time of the browser. Older pages don't send it
 * @returns {boolean} whether it is a change that must not be used any more
 */
function isTooLate(socket, msg)
{
	if(!Number.isFinite(msg?.at))
	{
		return false;
	}
	const delay = Date.now() - msg.at;
	socket.leastDelay = Math.min(socket.leastDelay ?? Infinity, delay);
	return msg.args !== undefined && delay - socket.leastDelay > MAX_DELAY;
}

/**
 * From now on the browser gets values and may send changes
 * @param {WebSocket} socket
 * @param {http.IncomingMessage} req
 */
function startConnection(socket, req)
{
	//the page has given up its old connection. Changes that are still stuck in it would be too late
	for(const old of connections.filter((other) => socket.page && other.page === socket.page))
	{
		old.mix = null;
		old.terminate();
	}

	//save the new connection
	connections.push(socket);

	logger.debug(`New WebSocket client connected. (Total: ${connections.length})`);

	//send config for new connections
	socket.lastConfig = buildSettings(socket.isAdmin);
	socket.send(buildConfig(socket.isAdmin));
	sendMixesInUse();
	if(socket.isTest)
	{
		connectionTest.answered(req, socket);
	}
	else
	{
		logTime("connected, start data sent", socket);
	}

	//browsers answer a ping by themselves
	socket.missedPings = 0;
	socket.on("pong", function()
	{
		socket.missedPings = 0;
	});

	//when a message has been sent from a webmixer user
	socket.on('message', function message(data)
	{
		//messages may still arrive while a connection is being closed, for example
		//after a session change. They belong to the old session or to old rights
		if(socket.readyState !== webSocket.OPEN)
		{
			return;
		}
		handleBrowserMessage(socket, data);
	});

	//drop it from the list as soon as it closes, rather than waiting for the next broadcast to prune it
	socket.on("close", function(code)
	{
		connections = connections.filter(conn => conn !== socket);
		sendMixesInUse();
		if(!socket.isTest)
		{
			logTime(`closed after ${Date.now() - socket.openedAt} ms (code ${code})`, socket);
		}
		logger.debug(`Websocket client disconnected. (Total: ${connections.length})`);
	});
}

/** What the pages compare: every browser gets another snapshot name by itself, see processSnapshotMsg() */
const buildSettings = (isAdmin) => buildConfig(isAdmin, "");

/**
 * Give changed settings to the musicians at once. Their pages stay as they are and only change what is
 * different. The rights have changed already, so nothing depends on whether a page does its part.
 */
function pushConfig()
{
	const configs = [buildConfig(false), buildConfig(true)], settings = [buildSettings(false), buildSettings(true)];
	for(const connection of connections)
	{
		if(connection.isAdmin && !connection.isPanel)
		{
			connection.close(); //the old admin area loads its form again then
			continue;
		}
		if(connection.mix && !connection.isPanel && !isReleased(connection.mix))
		{
			connection.mix = null;
		}
		const kind = connection.isPanel ? 1 : 0;
		if(!connection.isTest && connection.readyState === webSocket.OPEN && connection.lastConfig !== settings[kind])
		{
			connection.lastConfig = settings[kind];
			connection.send(configs[kind]);
			watchMix(connection);
		}
	}
	sendMixesInUse();
}

/** Somebody looks at this mix now */
function watchMix(socket)
{
	if(loaded && socket.mix)
	{
		sendOffChannels(socket);
		startPriming(); //its questions come first
	}
}

let modesTimer = null;

/** Many of them arrive at once, and most of them change nothing */
function pushChannelModes()
{
	clearTimeout(modesTimer);
	modesTimer = setTimeout(() =>
	{
		const settings = [buildSettings(false), buildSettings(true)];
		if(loaded && connections.some(({ lastConfig, isAdmin }) => lastConfig !== settings[isAdmin ? 1 : 0]))
		{
			pushConfig();
		}
	}, 200);
}

/**
 * Tell every browser which mixes are open on other devices
 */
function sendMixesInUse()
{
	for(const connection of connections)
	{
		if(connection.readyState !== webSocket.OPEN)
		{
			continue;
		}
		const others = connections.filter((other) => other !== connection && other.mix && !other.isAdmin && other.readyState === webSocket.OPEN &&
			!(other.device && other.device === connection.device));
		const message = JSON.stringify({ inUse: [...new Set(others.map((other) => other.mix))].sort((a, b) => a - b) });
		if(message !== connection.lastInUse)
		{
			connection.lastInUse = message;
			connection.send(message);
		}
	}
}

/**
 * Show example levels of the simulated desk to musicians, only for the channels they can see
 * @param {Array<[number, number]>|null} meters - levels per channel
 */
function sendExampleMeters(meters)
{
	if(!meters)
	{
		return;
	}
	const messages = new Map();
	const all = JSON.stringify({ exampleMeters: Object.fromEntries(meters.map((levels, i) => [i + 1, levels])) });
	const readMessage = (aux) =>
	{
		if(!messages.has(aux))
		{
			const visible = meters.map((levels, i) => [i + 1, levels]).filter(([channel]) => isChannelVisible(aux, channel));
			messages.set(aux, JSON.stringify({ exampleMeters: Object.fromEntries(visible) }));
		}
		return messages.get(aux);
	};
	for(const connection of connections)
	{
		//a slow device skips some
		if(connection.mix && (connection.isPanel || isReleased(connection.mix)) && connection.readyState === webSocket.OPEN && connection.bufferedAmount === 0)
		{
			connection.send(connection.isPanel ? all : readMessage(connection.mix));
		}
	}
}

/**
 * Notice devices that left without saying goodbye, for example when the WiFi is gone.
 * The message lets the browser notice the same the other way round.
 */
function checkBrowsers()
{
	for(const connection of [...connections])
	{
		if(connection.missedPings >= 2)
		{
			connection.terminate();
			continue;
		}
		connection.missedPings++;
		connection.ping();
		connection.send('{"alive":true}');
	}
}

/**
 * Log that a message from a browser was refused, only once per connection
 */
function refuse(socket, reason, data)
{
	const text = `Refused message from browser (${reason}): ${data}`;
	if(socket.hasRefusal)
	{
		logger.debug(text);
		return;
	}
	socket.hasRefusal = true;
	logger.warn(text);
}

/**
 * Handle a message from a browser. A browser can
 * - open a mix: {"mix": 3}, or leave it: {"mix": null}
 * - ask for a level or pan: {"address": "/Input_Channels/1/Aux_Send/3/send_level/?"}
 * - change a level or pan: {"address": "/Input_Channels/1/Aux_Send/3/send_level", "args": [-6]}
 * - ask whether the connection still works: {"check": 1}
 * - in simulator mode, tell how long connecting took: {"timeline": {...}}
 * Anything else is refused, see mayUseSend().
 * @param {WebSocket} socket
 * @param {Buffer} data
 */
function handleBrowserMessage(socket, data)
{
	let msg;
	try
	{
		msg = JSON.parse(data);
	}
	catch(e)
	{
		logger.warn("Ignoring malformed message from socket client: " + data);
		return;
	}
	logger.debug("Message recieved from websocket client: " + data);

	if(isTooLate(socket, msg))
	{
		//the page connects again and reads the current values
		refuse(socket, "too late", data);
		socket.terminate();
		return;
	}

	if(socket.isTest && !Number.isInteger(msg?.check))
	{
		refuse(socket, "connection test", data);
		return;
	}

	if(msg?.mix !== undefined)
	{
		const released = Number.isInteger(msg.mix) && (socket.isPanel ? msg.mix >= 1 && msg.mix <= countAuxes() : isReleased(msg.mix));
		const old = socket.mix;
		socket.mix = released ? msg.mix : null;
		if(old && !connections.some(({ mix }) => mix === old))
		{
			questions.drop((address) => parseSend(address)?.aux === old); //nobody waits for it any more
		}
		sendMixesInUse();
		watchMix(socket);
		if(!released && msg.mix !== null)
		{
			refuse(socket, "mix is not released", data);
		}
		return;
	}

	if(Number.isInteger(msg?.check))
	{
		socket.send(JSON.stringify({ checked: msg.check }));
		return;
	}

	if(isSimulatorMode && msg?.timeline !== undefined)
	{
		const line = formatTimeline(msg.timeline);
		if(line)
		{
			logTime("browser: " + line, socket);
		}
		else
		{
			refuse(socket, "invalid times", data);
		}
		return;
	}

	const send = parseSend(msg?.address);
	if(!send || !mayUseSend(socket, send))
	{
		refuse(socket, "not allowed", data);
		return;
	}

	let oscMsg;
	if(send.isQuery)
	{
		oscMsg = { address: msg.address, args: [] };
	}
	else
	{
		//a value the desk hasn't told us yet is unknown, so nobody can change it
		const current = cache.get(msg.address);
		const isValid = Array.isArray(msg.args) && msg.args.length == 1 && isValidSendValue(send.parameter, msg.args[0]);
		if(!current || !isValid)
		{
			refuse(socket, current ? "invalid value" : "value is unknown", data);
			if(current)
			{
				socket.send(JSON.stringify(current));
			}
			return;
		}

		let value = msg.args[0];
		if(send.parameter == "level" && !socket.isAdmin)
		{
			//a level that is already above the limit isn't pulled down, it just can't go up
			const limit = Math.max(mixSettings[send.aux]?.maxLevel ?? 10, current.args[0]);
			if(value > limit)
			{
				value = limit;
				socket.send(JSON.stringify({ address: msg.address, args: [value] }));
			}
		}

		if(value === current.args[0])
		{
			return;
		}
		oscMsg = { address: msg.address, args: [value] };
	}

	oscMsg = processPlugins(oscMsg);
	if(oscMsg === false)
	{
		return;
	}

	//respond from cache if a value exists
	const key = oscMsg.address.slice(0,-2);
	if(oscMsg.address.endsWith("/?") && cache.has(key))
	{
		socket.send(JSON.stringify(cache.get(key)));
		return;
	}

	//the level goes first, so nothing is heard that is louder than what has been set
	const isRaised = !send.isQuery && send.parameter == "level" && oscMsg.address === msg.address && switchOn.moved(socket, {
		address: getStateAddress(send.channel, send.aux),
		touch: Number.isSafeInteger(msg.touch) ? msg.touch : undefined,
		before: cache.get(msg.address).args[0],
		level: oscMsg.args[0]
	});

	maybeCacheResponse(oscMsg);

	broadcast(oscMsg, socket);

	if(isRaised && switchOnSends)
	{
		turnOn(getStateAddress(send.channel, send.aux));
	}
}

/**
 * Turn on a send. Everybody sees it once the desk has confirmed it. There is nothing that turns one off
 * @param {string} address - of its state
 */
function turnOn(address)
{
	refresh.wrote(address);
	udpPort.send({ address, args: [1] }, config.desk.ip, config.desk.port);
	switchOn.turnedOn(address);
	logger.debug(`Turned on ${address}, because its level was raised.`);
}

let fetchTimeout = null;

/**
 * Callback to request values from the desk. Will keep trying until values have loaded.
 * @returns null
 */
function fetchValues()
{
	clearTimeout(fetchTimeout);
	if(loaded)
	{
		return;
	}

	refreshTrustedSources();

	logger.debug("Requesting values from Mixing Desk");
	loadNextRequiredParameter();

	//a lost message only causes a delay. A desk that isn't there is asked less often
	fetchTimeout = setTimeout(fetchValues, cache.size > 0 ? 500 : 3000);
}

/**
 * Forget everything we know about the desk, disconnect all browsers and load again.
 * Nothing is written to the desk.
 */
function reloadFromDesk()
{
	loaded = false;
	cache.clear();
	questions.clear();
	optionalAttempts.clear();
	echoes.clear();
	switchOn.clear();
	stopPriming();
	refresh.stop();
	currentSnapshot = -1;
	currentSnapshotName = "";
	closeAllWebsocketConnections();
	fetchValues();
}

const DESK_CHECK_AFTER = 2000;
const DESK_LOST_AFTER = 8000;

/**
 * When the last message from the desk arrived
 * @type {number}
 */
let lastDeskMessage = 0;

/**
 * Notice when the desk stops answering. An idle desk sends nothing, so ask it for a
 * value we already know.
 */
function checkDesk()
{
	if(!loaded)
	{
		return;
	}

	const silence = Date.now() - lastDeskMessage;
	if(silence > DESK_LOST_AFTER)
	{
		logger.warn("The console is not responding. AuxPilot is locked until it answers again.");
		reloadFromDesk();
	}
	else if(silence > DESK_CHECK_AFTER)
	{
		questions.askFirst("/Console/Aux_Outputs/modes");
	}
}

/**
 * The IP addresses we accept OSC messages from => the address as entered in the admin area
 * @type {Map<string, string>}
 */
let trustedSources = new Map();

/**
 * Update the list of trusted IP addresses. The desk comes last, so it wins when an
 * external device runs on the same address.
 */
async function refreshTrustedSources()
{
	const desk = config.desk.ip;
	const hosts = [...(config.externalDevices ?? []).map((external) => external.ip), desk].filter(Boolean);
	const sources = new Map();
	for(const host of hosts)
	{
		if(net.isIPv4(host))
		{
			sources.set(host, host);
			continue;
		}
		try
		{
			sources.set((await dns.lookup(host, { family: 4 })).address, host);
		}
		catch(e)
		{
			logger.warn(`Could not find the address of "${host}".`);
		}
	}

	//ignore a slow lookup when the config has changed in the meantime
	if(desk === config.desk.ip)
	{
		trustedSources = sources;
	}
}

/**
 * IP addresses whose messages were refused, to log each of them only once
 * @type {Set<string>}
 */
const refusedSources = new Set();

/**
 * Whether an OSC message is allowed to come from this source
 * @param {object} oscMsg
 * @param {boolean} fromDesk
 */
function isAcceptable(oscMsg, fromDesk)
{
	//only the desk knows about its session and structure, others may just ask
	if(!fromDesk && oscMsg.address.startsWith("/Console/") && !oscMsg.address.endsWith("/?"))
	{
		return false;
	}

	const send = parseSend(oscMsg.address);
	if(parseSendState(oscMsg.address) && fromDesk)
	{
		return Number.isFinite(oscMsg.args?.[0]);
	}
	if(send && !send.isQuery)
	{
		const value = oscMsg.args?.[0];
		return fromDesk ? Number.isFinite(value) : isValidSendValue(send.parameter, value);
	}
	return true;
}

const NOWHERE = "127.0.0.1";

/**
 * Where we listen for OSC and send it from
 * @param {AppGlobalConfig} settings
 * @param {network.Networks} [chosen]
 */
function getOSCAddress(settings, chosen = networks)
{
	if(isOfflineMode && settings.desk.ip)
	{
		return getListenAddress(settings.desk.ip);
	}
	if(bindAddress || !chosen.console)
	{
		return bindAddress || "0.0.0.0";
	}
	if(network.isLoopback(settings.desk.ip))
	{
		return NOWHERE; //the simulator is on this computer
	}
	return network.findAddress(chosen.console) ?? NOWHERE; //without that card nothing leaves this computer, see mayLeave()
}

/** the address the OSC port is open on */
let oscAddress = getOSCAddress(config);

/** Without the chosen network card, nothing goes out through another one */
const mayLeave = (address, host) => address !== NOWHERE || bindAddress !== "" || isOfflineMode || !networks.console || network.isLoopback(host);

/**
 * @param {number} localPort
 * @param {string} localAddress
 */
function createOSC(localPort, localAddress)
{
	const created = new osc.UDPPort({ localAddress, localPort });

	//nothing is ever sent to the addresses of the simulator, not even by a plugin
	const send = created.send.bind(created);
	created.send = (msg, host, port) =>
	{
		if(isSimulatorAddress(msg.address) || (isOfflineMode && !isThisComputer(host)) || !mayLeave(localAddress, host))
		{
			return;
		}
		capture?.sent(msg, `${host === config.desk.ip ? "console" : "device"}:${port}`);
		send(msg, host, port);
	};
	if(capture)
	{
		//also what is refused, that tells why a desk seems to be missing
		created.on("raw", (data, { address, port }) =>
		{
			const source = trustedSources.get(address);
			capture.received(data, `${source === undefined ? "refused" : source === config.desk.ip ? "console" : "device"}:${port}`);
		});
	}
	return created;
}

/**
 * Open another OSC port, next to the one that is in use
 * @param {number} localPort
 * @param {string} localAddress
 * @returns {Promise<osc.UDPPort>} rejected when the port can't be used
 */
function openOSC(localPort, localAddress)
{
	return new Promise((resolve, reject) =>
	{
		const created = createOSC(localPort, localAddress);
		created.once("error", reject);
		created.once("ready", () =>
		{
			created.off("error", reject);
			handleOSC(created);
			resolve(created);
		});
		created.open();
	});
}

/**
 * Start listening to OSC messages from the network
 */
function startOSC()
{
	oscAddress = getOSCAddress(config);
	udpPort = createOSC(config.osc.port, oscAddress);
	handleOSC(udpPort);
	udpPort.on("ready", fetchValues);
	udpPort.open();
	logger.info("Loading values from the console...");
}

/**
 * Handle everything that arrives at an OSC port
 * @param {osc.UDPPort} port
 */
function handleOSC(port)
{
	port.on("error", function (err)
	{
		exitOnWrongBindAddress(err);
		if(err.code == "EHOSTDOWN" || err.code == "EHOSTUNREACH")
		{
			logger.error(err.address + " is not responding");
			return;
		}
		if(err.code == "EADDRINUSE" || err.code == "EACCES")
		{
			//can't receive OSC without this port - retrying is pointless, so fail loudly
			logger.error("Could not open OSC port.");
			logPortError("OSC", config.osc.port, err, "OSC Receive Port");
			process.exit(1);
		}
		logger.error("UDP error: " + (err && err.stack ? err.stack : err));
	});

	port.on("message", function(oscMsg, timeTag, info)
	{
		if(port !== udpPort)
		{
			return; //not in use yet or not any more
		}
		logger.debug("Message received over UDP: " + JSON.stringify(oscMsg));

		//the address as entered in the admin area. broadcast() uses it to skip the sender
		const source = trustedSources.get(info.address);
		if(source === undefined)
		{
			if(!refusedSources.has(info.address) && refusedSources.size < 100)
			{
				refusedSources.add(info.address);
				logger.warn(`Ignoring OSC messages from ${info.address}, because it is not registered as console or external device.`);
			}
			return;
		}

		const fromDesk = source === config.desk.ip;
		if(isSimulatorAddress(oscMsg.address))
		{
			if(isSimulatorMode && fromDesk)
			{
				sendExampleMeters(parseMeters(oscMsg));
			}
			return;
		}

		if(fromDesk)
		{
			lastDeskMessage = Date.now();
			questions.answered(oscMsg.address === "/Console/Input_Channels" ? "/Console/Channels" :
				oscMsg.address === "/Snapshots/name" ? SNAPSHOT_NAMES : oscMsg.address);
		}

		if(!isAcceptable(oscMsg, fromDesk))
		{
			logger.warn(`Ignoring invalid message from ${info.address}: ${JSON.stringify(oscMsg)}`);
			return;
		}

		//session has changed. Reload
		if(oscMsg.address == "/Console/Session/!")
		{
			reloadFromDesk();
			return;
		}

		if(fromDesk && parseSendState(oscMsg.address))
		{
			switchOn.reported(oscMsg.address, oscMsg.args[0]);
		}

		if(fromDesk && parseSend(oscMsg.address) && echoes.isOutdated(oscMsg.address, oscMsg.args[0]))
		{
			logger.debug("Ignoring the report of a change that has been replaced since " + JSON.stringify(oscMsg));
			return;
		}

		//the answer to a question may be older than what a musician has set since
		if(fromDesk && !refresh.accepts(oscMsg.address))
		{
			logger.debug("Ignoring a value that may be outdated " + JSON.stringify(oscMsg));
			return;
		}

		//ignore messages that are already cached
		if(cache.has(oscMsg.address) && JSON.stringify(cache.get(oscMsg.address)) == JSON.stringify(oscMsg))
		{
			logger.debug("Message already in cache " + JSON.stringify(oscMsg));
			return;
		}

		oscMsg = processPlugins(oscMsg);
		if(oscMsg === false)
		{
			return;
		}

		//while loading only the desk can tell us its values
		if(!loaded && !fromDesk)
		{
			return;
		}

		processSnapshotMsg(oscMsg);

		const isStereoMode = oscMsg.address.endsWith("/Channel_Input/stereo_mode");
		if(!(isStereoMode || parseSendState(oscMsg.address)) || fromDesk)
		{
			maybeCacheResponse(oscMsg);
		}
		if(isStereoMode && fromDesk && loaded)
		{
			pushChannelModes();
		}

		const renamedMix = /^\/Aux_Outputs\/(\d+)\/Buss_Trim\/name$/.exec(oscMsg.address);
		const renamedChannel = /^\/Input_Channels\/(\d+)\/Channel_Input\/name$/.exec(oscMsg.address);
		if(loaded && (mixSettings[renamedMix?.[1]]?.name || channelSettings[renamedChannel?.[1]]?.ownName ||
			((renamedMix || renamedChannel) && connections.some(({ isPanel }) => isPanel))))
		{
			//devices remember their mix by its name on the desk, and the one of a channel suggests its look
			pushConfig();
		}

		if(!loaded)
		{
			loadNextRequiredParameter();
			return;
		}

		//respond from cache if a value exists
		const key = oscMsg.address.slice(0,-2);
		if(oscMsg.address.substr(-2) == "/?" && cache.has(key))
		{
			broadcast(cache.get(key), config.desk.ip); //the desk knows its own values
			return;
		}

		broadcast(oscMsg, source); //send to everyone except the IP that it came from
	});
}

/**
 * Handles Current Snapshot messages sent by the console
 * @param {object} oscMsg
 */
function processSnapshotMsg(oscMsg)
{
	if(oscMsg.address == "/Snapshots/Current_Snapshot")
	{
		currentSnapshot = oscMsg.args[0];
		missingSnapshot = currentSnapshot < 0 ? null : SNAPSHOT_NAMES;
		snapshotAttempts = 0;
		const isAnswer = Date.now() < snapshotAnswerUntil;
		snapshotAnswerUntil = 0;
		if(loaded && !isAnswer && currentSnapshot >= 0)
		{
			refresh.start(listSends);
		}

		//when the current snapshot has been deleted
		if(currentSnapshot < 0)
		{
			currentSnapshotName = "";
			broadcast({
				"address": "/SnapshotName",
				args: [
					currentSnapshotName
				]
			}, config.desk.ip);
			return;
		}

		//request the names for the current snapshots. We will use the response to store the snapshot name below.
		questions.answered(SNAPSHOT_NAMES); //an answer that is on its way may be about the snapshot before
		questions.askFirst(SNAPSHOT_NAMES);

		return;
	}

	//rename the current snapshot
	let renameSnapshot = oscMsg.address.match(/^\/Snapshots\/Rename_Snapshot\/([0-9]+)$/);
	if(renameSnapshot !== null && renameSnapshot[1] == currentSnapshot)
	{
		currentSnapshotName = oscMsg.args[0];

		broadcast({
			"address": "/SnapshotName",
			args: [
				currentSnapshotName
			]
		}, config.desk.ip);

		return;
	}

	//if the message is the snapshot name we are waiting for
	if(oscMsg.address == "/Snapshots/name" && oscMsg.args[0] == currentSnapshot)
	{
		currentSnapshotName = oscMsg.args[oscMsg.args.length - 1];
		missingSnapshot = null;

		broadcast({
			"address": "/SnapshotName",
			args: [
				currentSnapshotName
			]
		}, config.desk.ip);
	}
}

/**
 * Close all webmixer connections
 */
function closeAllWebsocketConnections()
{
	for(let connection of connections)
	{
		connection.close();
	}
	connections = [];
}

/**
 * Broadcast an OSC message to all connections
 * @param {Object} oscMsg - the OSC message to send
 * @param {string|WebSocketConnection} source - don't broadcast to this connection
 * @returns {void}
 */
function broadcast(oscMsg, source)
{
	//notify desk
	if(config.desk.ip != source)
	{
		refresh.wrote(oscMsg.address);
		const send = parseSend(oscMsg.address);
		if(send && !send.isQuery)
		{
			echoes.wrote(oscMsg.address, oscMsg.args[0]);
		}
		if(send?.isQuery)
		{
			//everybody gets the answer, so one question is enough
			//a mix nobody has loaded yet means many of them, so the open mixes take turns
			questions.askFirst(oscMsg.address.slice(0, -2), send.aux);
		}
		else
		{
			udpPort.send(oscMsg, config.desk.ip, config.desk.port);
		}
		logger.debug(`Sent ${JSON.stringify(oscMsg)} to the console (${config.desk.ip}:${config.desk.port})`);
	}

	//notify all external devices
	if(config.externalDevices)
	{
		for(let external of config.externalDevices)
		{
			if(external.broadcast && (external.loopback || external.ip != source))
			{
				udpPort.send(oscMsg, external.ip, external.port);
				logger.debug(`Sent ${JSON.stringify(oscMsg)} to External "${external.name}" (${external.ip}:${external.port})`);
			}
		}
	}

	//notify all webmixer connections
	let validConnections = [];
	connections.forEach(function(connection)
	{
		/**
		* CONNECTING = 0
		* OPEN = 1
		*/
		if(connection.readyState <= 1)
		{
			validConnections.push(connection);
			//only the desk knows whether a send is on
			const isGuess = parseSendState(oscMsg.address) && source !== config.desk.ip;
			if(connection != source && !isGuess && mayReceive(connection, oscMsg.address))
			{
				connection.send(JSON.stringify(oscMsg));
				logger.debug(`Sent ${JSON.stringify(oscMsg)} to socket ${validConnections.length}`);
			}
		}
	});
	connections = validConnections;
}

/**
 * Stop listening to OSC messages
 */
function stopOSC()
{
	udpPort.close();
}

/** @param {osc.UDPPort} port */
const closeOSC = (port) => new Promise((resolve) => { port.socket.once("close", resolve); port.close(); });

/** @param {osc.UDPPort} port - from now on */
function useOSC(port)
{
	udpPort = port;
	oscAddress = port.options.localAddress;
}

/** Open the OSC port again with the current settings */
async function reopenOSC()
{
	try
	{
		useOSC(await openOSC(config.osc.port, getOSCAddress(config)));
	}
	catch(err)
	{
		logPortError("OSC", config.osc.port, err, "OSC receive port");
		process.exit(1); //without it nothing works, and a restart tells why
	}
}

let shownAddresses = "";

/** In the window of a portable computer: what the musicians have to open, big enough to find it */
function showAddresses()
{
	const cards = listUsedCards("musicians");
	const key = JSON.stringify([cards, config.server.port]);
	if(!isPortable || !server?.listening || key === shownAddresses)
	{
		return;
	}
	shownAddresses = key;
	const line = "#".repeat(70);
	console.log(["", line, "#", "#   MUSICIANS OPEN THIS ADDRESS:", "#",
		...cards.length ? cards.flatMap(({ label, address }) => [`#        ${describeURL(address)}${cards.length > 1 && label ? `     (${label})` : ""}`, "#"]) : ["#        No network. Connect this computer to the WiFi of the musicians.", "#"],
		...cards.length > 1 ? ["#   Several networks: the settings of the admin area limit AuxPilot to one.", "#"] : [],
		`#   Admin area:  ${getLocalAdminURL()}  (on this computer)`,
		...adminAuth.passwordSet && cards.length ? [`#                ${getServerURL()}/admin  (other devices, user "${process.env.ADMIN_USER || "admin"}")`] : [],
		"#   To stop:     press Ctrl+C in this window", "#", line, ""].join("\n"));
}

let missingCards = "[]";

/** Network cards come and go, for example WiFi that connects after AuxPilot has started. Then their address may be another one */
async function checkNetworks()
{
	const missing = listMissingCards();
	if(JSON.stringify(missing) !== missingCards)
	{
		missingCards = JSON.stringify(missing);
		revision++;
		missing.forEach(({ purpose, name }) => logger.error(purpose === "musicians" ?
			`The network "${name}" for the musicians is missing. Until it is back, AuxPilot only opens on this computer. Another one can be chosen at ${getLocalAdminURL()}` :
			`The network "${name}" for the console is missing. Until it is back, AuxPilot doesn't connect to the console and uses no other network.`));
		missing.length || logger.info("All chosen networks are there again.");
	}
	closeOtherNetworks();
	showAddresses();
	if(!isConnecting && getOSCAddress(config) !== oscAddress)
	{
		isConnecting = true;
		try
		{
			await closeOSC(udpPort);
			await reopenOSC();
			reloadFromDesk();
		}
		finally
		{
			isConnecting = false;
		}
	}
}

/**
 * Determine if we should cache the message and store it in memory.
 * @param {object} msg - the osc message to
 */
function maybeCacheResponse(msg)
{
	let matchAddresses = [
		/^\/Input_Channels\/(\d{1,3})\/Aux_Send\/(\d{1,3})\/send_level$/, //cache channel aux level
		/^\/Input_Channels\/(\d{1,3})\/Aux_Send\/(\d{1,3})\/send_pan$/, //cache channel aux pan
		/^\/Input_Channels\/(\d{1,3})\/Aux_Send\/(\d{1,3})\/send_on$/, //cache whether the send is on
		/^\/Input_Channels\/(\d{1,3})\/Channel_Input\/name$/, //cache channel name
		/^\/Aux_Outputs\/([0-9]+)\/Buss_Trim\/name$/, //cache aux name
		/^\/Console\/Aux_Outputs\/modes$/, //cache aux modes (stereo or mono)
		/^\/Input_Channels\/(\d{1,3})\/Channel_Input\/stereo_mode$/, //cache whether an input is stereo
		/^\/Console\/Input_Channels$/ //cache total number of channels
	];

	for(let address of matchAddresses)
	{
		if(address.test(msg.address))
		{
			cache.set(msg.address, msg);
			logger.debug(`Cached ${JSON.stringify(msg)}`);
			return;
		}
	}
}

/**
 * Ask for what is still missing to get started. This gets called every time a message arrives until
 * everything has loaded. Nothing is asked twice while the answer may still be on its way.
 */
function loadNextRequiredParameter()
{
	const count = cache.get("/Console/Input_Channels")?.args[0];
	const auxes = cache.get("/Console/Aux_Outputs/modes")?.args.length;
	if(count === undefined)
	{
		//request channel count (among other things)
		questions.ask("/Console/Channels");
		return;
	}
	if(auxes === undefined)
	{
		//request aux modes
		questions.ask("/Console/Aux_Outputs/modes");
		return;
	}

	const missing = [
		...Array.from({ length: auxes }, (_, i) => `/Aux_Outputs/${i + 1}/Buss_Trim/name`),
		...Array.from({ length: count }, (_, i) => `/Input_Channels/${i + 1}/Channel_Input/name`)
	].filter((address) => !cache.has(address));
	if(missing.length > 0)
	{
		missing.forEach(questions.ask);
		return;
	}

	//request current snapshot. If there is a snapshot then the index on the snapshot will be returned.
	//We can then request the name of that snapshot
	snapshotAttempts = 0;
	askForSnapshot();

	loaded = true;
	searchUntil = 0;
	if(previousSettings)
	{
		previousSettings = null;
		try
		{
			configManager.forgetPreviousSettings();
		}
		catch(err)
		{
			logger.error(err.message);
		}
	}
	startPriming();
	logger.info("Loaded values from the console.");
	logger.info("AuxPilot ready to use.");
}

/** what we are waiting for: the number of the snapshot, its name or nothing any more */
let missingSnapshot = null;

/** a desk that doesn't know the answer isn't asked forever */
let snapshotAttempts = 0;

function askForSnapshot()
{
	missingSnapshot = SNAPSHOT;
	snapshotAnswerUntil = Date.now() + 2000;
	return questions.askFirst(SNAPSHOT);
}

/**
 * The levels and pans of all released mixes, levels first
 * @returns {Array<string>}
 */
function listReleasedSends()
{
	const list = [];
	const auxes = cache.get("/Console/Aux_Outputs/modes").args.map((mode, i) => i + 1).filter(isReleased);
	for(const parameter of ["level", "pan"])
	{
		for(let channel=1; channel<=cache.get("/Console/Input_Channels").args[0]; channel++)
		{
			for(const aux of auxes)
			{
				if(isChannelVisible(aux, channel) && (parameter == "level" || isStereo(aux)))
				{
					list.push(`/Input_Channels/${channel}/Aux_Send/${aux}/send_${parameter}`);
				}
			}
		}
	}
	return list;
}

/** Everything a snapshot may have changed, including what the admin has loaded besides */
const listSends = () => new Set([...listReleasedSends(), ...[...cache.keys()].filter((address) => parseSend(address) || parseSendState(address))]);

/** @param {string} address - of the value */
const askDesk = (address) => udpPort.send({ address: address + "/?", args: [] }, config.desk.ip, config.desk.port);

const createSnapshotRefresh = () => createRefresh({
	perSecond: snapshotReadsPerSecond,
	mayAsk: () => questions.isFree(),
	ask: (address) =>
	{
		questions.took();
		askDesk(address);
	},
	isUrgent: (address) =>
	{
		const { aux } = parseSend(address) ?? parseSendState(address);
		return connections.some((connection) => connection.mix === aux);
	},
	onDone({ count, missing, duration })
	{
		logger.info(`Read the values again after a snapshot: ${count} questions in ${(duration / 1000).toFixed(1)} s.`);
		if(missing > 0)
		{
			logger.warn(`The console didn't answer ${missing} of them, those may be outdated.`);
		}
	}
});

let refresh = createSnapshotRefresh();

const echoes = createEchoes({
	ask: (address) =>
	{
		questions.took();
		askDesk(address);
		refresh.asked(address);
	}
});

const questions = createQuestions({ send: askDesk });

const switchOn = createSwitchOn({ isOff: (address) => isSendOff(cache.get(address)), ask: questions.ask });

/** how often we have asked for something not every desk may know */
const optionalAttempts = new Map();
const MAX_ATTEMPTS = 3;

/**
 * Ask for values we can do without, a few times at most
 * @param {Array<string>} addresses
 * @param {number} [limit] - this many at once
 * @returns {boolean} whether some of them are still missing
 */
function askForOptional(addresses, limit = Infinity)
{
	const countAttempts = (address) => optionalAttempts.get(address) ?? 0;
	//what the desk hasn't answered waits until everything else has been asked once
	const missing = addresses.filter((address) => !cache.has(address) && countAttempts(address) < MAX_ATTEMPTS).sort((a, b) => countAttempts(a) - countAttempts(b));
	let count = 0;
	for(const address of missing)
	{
		if(count >= limit)
		{
			break;
		}
		if(questions.ask(address))
		{
			count++;
			optionalAttempts.set(address, countAttempts(address) + 1);
		}
	}
	return missing.length > 0;
}

/** whether the sends are on, in the open mixes first. All others are only read for the page "Mixe" */
function askForSendStates(limit)
{
	const open = connections.filter(({ mix }) => mix);
	const released = Array.from({ length: countAuxes() }, (_, i) => i + 1).filter(isReleased);
	//the admin sees all channels
	const isForAdmin = (aux) => open.some(({ mix, isPanel }) => isPanel && mix === aux);
	const list = (aux) => isForAdmin(aux) ? Array.from({ length: cache.get("/Console/Input_Channels").args[0] }, (_, i) => i + 1) : listVisibleChannels(aux);
	return askForOptional([...new Set([...open.map(({ mix }) => mix), ...released])].flatMap((aux) => list(aux).map((channel) => getStateAddress(channel, aux))), limit);
}

/** whether the inputs are stereo. The desk only tells it by itself after another session */
const askForChannelModes = (limit) => askForOptional(Array.from({ length: cache.get("/Console/Input_Channels").args[0] }, (_, i) => getStereoAddress(i + 1)), limit);

let cachePrimeInterval = null;

/**
 * Load the levels and pans of all released mixes into the cache.
 * These aren't essential to using webmixer so they can load in the background.
 */
function startPriming()
{
	stopPriming();

	let missing = listReleasedSends();
	askForChannelModes();
	cachePrimeInterval = setInterval(function()
	{
		if(refresh.isReading())
		{
			return; //together they would ask too much
		}
		if(missingSnapshot)
		{
			const isAsked = missingSnapshot === SNAPSHOT ? askForSnapshot() : questions.askFirst(SNAPSHOT_NAMES);
			if(isAsked && ++snapshotAttempts >= 5)
			{
				missingSnapshot = null;
			}
		}
		missing = missing.filter((address) => !cache.has(address));
		//nothing piles up, so whoever opens a mix later doesn't wait for the others
		const isIdle = questions.isIdle();
		const isAsking = [askForSendStates(isIdle ? 2 : 0), askForChannelModes(isIdle ? 1 : 0)].includes(true);
		if(missing.length == 0 && !missingSnapshot && !isAsking)
		{
			stopPriming();
			logger.debug("Cache Primed");
			return;
		}

		//ask for one value at a time and put it at the end, in case the answer gets lost
		const address = missing.shift();
		if(!address)
		{
			return;
		}
		missing.push(address);
		questions.ask(address);
	}, 100);
}

function stopPriming()
{
	clearInterval(cachePrimeInterval);
}

/**
 * Send a OSC message to a device via UDP
 * @param {string} name - the name of the device to send to
 * @param {object} msg - the OSC message to send
 */
function sendUDP(name, msg)
{
	if(config.externalDevices)
	{
		for(let external of config.externalDevices)
		{
			if(external.name == name)
			{
				udpPort.send(msg, external.ip, external.port);
					logger.debug(`Sent ${JSON.stringify(msg)} to External "${external.name}" (${external.ip}:${external.port})`);
			}
		}
	}
}

/**
 * Processes all loaded plugins.
 * @param {Object} oscMsg
 * @return {bool|object} - false when nothing should happen after the plugins have executed or the OSC message which may have been modified.
 */
function processPlugins(oscMsg)
{
	for(const plugin of plugins)
	{
		let response = plugin.handleOSC(oscMsg, {broadcast: broadcast, cache: cache, send: sendUDP});
		if(response === false)
		{
			return false;
		}
		if(response !== undefined)
		{
			oscMsg = response;
		}
	}
	return oscMsg;
}

startServer();
startOSC();
checkNetworks();
setInterval(checkNetworks, 5000);
setInterval(checkDesk, 1000);
setInterval(checkBrowsers, 5000);
