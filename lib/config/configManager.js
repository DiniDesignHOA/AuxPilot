const fs = require("fs");
const logger = require("../logging/logger.js")
const { isValidSendValue } = require("../oscRules.js")
const { MAX_PER_SECOND } = require("../refresh.js")
const { CHANNEL_COLOURS } = require("../channelColours.js")
const { isValidExtra, OLD_AUTOMATIC_NAME } = require("../presets.js")
const { isLanguage, LOG_LANGUAGE } = require("../texts.js")
const { readNetworks } = require("../network.js")
const { readSettings, writeSettings, assertWritable, backUpOnce, checkFolder, getProblems } = require("./safeFiles.js")

const CONFIG_DIRECTORY_PATH = "./config"
const GLOBAL_CONFIG_PATH = `${CONFIG_DIRECTORY_PATH}/global.json`
const CURRENT_STATE_PATH = `${CONFIG_DIRECTORY_PATH}/state.json`
const USER_PRESET_PATH = `${CONFIG_DIRECTORY_PATH}/presets.json`
const MIXES_PATH = `${CONFIG_DIRECTORY_PATH}/mixes.json`

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isNumberList = (list) => Array.isArray(list) && list.every((number) => Number.isInteger(number) && number > 0);
const isGlobalConfig = (config) => ["server", "osc", "desk"].every((part) => isObject(config?.[part]));
const isState = (state) => isObject(state) && [state.auxes, state.channels].every((list) => list === undefined || Array.isArray(list));

/**
 * Creates the config directory if it doesn't exist. When that or writing there isn't possible,
 * webmixer still works with what it can read, see getProblems().
 * @returns {boolean} Whether the config directory existed prior to executing this function.
 */
function ensureConfigDirectoryExists() {
	const exists = fs.existsSync(CONFIG_DIRECTORY_PATH);
	if (!exists) {
		logger.warn(`Configuration directory "${CONFIG_DIRECTORY_PATH}" not found. Creating empty directory.`)
	}
	checkFolder(CONFIG_DIRECTORY_PATH);
	return exists;
}

/**
 * Load global config from disk. If it doesn't exist then use default values.
 * @param {string} filename 
 * @returns {AppGlobalConfig} Global config object
 */
function getGlobalConfigOrDefault() {
    const content = readSettings(GLOBAL_CONFIG_PATH, isGlobalConfig);
    if (!content) {
        logger.warn(`Global configuration file "${GLOBAL_CONFIG_PATH}" does not exist or is damaged. Using default values.`)
		return {
			debug: false,
			server: {
				port: 80
			},
			osc: {
				port: 8000
			},
			desk: {
				ip: "",
				port: 9000
			},
			externalDevices: []
		};
    }

	return content;
}

/**
 * 
 * @param {AppGlobalConfig} config 
 */
function saveGlobalConfig(config) {
	writeSettings(GLOBAL_CONFIG_PATH, config);
}


/**
 * Get application save state
 * @returns {AppWebmixerPreset}
 */
function getCurrentStateOrDefault() {
	const content = readSettings(CURRENT_STATE_PATH, isState);
	if (!content) {
		logger.warn(`Current state configuration file "${CURRENT_STATE_PATH}" does not exist or is damaged. Starting from a blank state.`)
		return {
            uuid: "",
            name: "Default",
            sessionName: "",
            auxes: [],
            channels: []
        };
	}

	return content;
}

/**
 * @returns {{mixes: any, channels: any}} content of mixes.json
 * @throws when the file can't be read
 */
function readMixesFile() {
	if (!fs.existsSync(MIXES_PATH)) {
		return { mixes: {} };
	}
	try {
		//see saveTogether()
		const { unfinished, ...content } = JSON.parse(fs.readFileSync(MIXES_PATH, "utf-8")) ?? {};
		return content;
	} catch (e) {
		throw new Error(`"${MIXES_PATH}" could not be read: ${e.message}\n` +
			"The file config/mixes.json is damaged. It contains the level limits, so AuxPilot doesn't start without it. " +
			"Please repair it or replace it with a backup. It was not changed.");
	}
}

/**
 * Get the settings per mix that the original OSCWebMixer2 doesn't know.
 * They have their own file, so the other files stay readable for the original.
 * @returns {Object.<string, AppMixSettings>} aux number => settings
 * @throws when the file is not valid. Ignoring it would drop the level limits.
 */
function getMixSettings() {
	const { mixes } = readMixesFile();
	if (mixes === null || typeof mixes !== "object" || Array.isArray(mixes)) {
		throw new Error(`"${MIXES_PATH}" does not contain any "mixes".`);
	}
	for (const [aux, settings] of Object.entries(mixes)) {
		if (settings?.type !== undefined && !["in-ear", "wedge"].includes(settings.type)) {
			throw new Error(`"${MIXES_PATH}": type of mix ${aux} has to be "in-ear" or "wedge".`);
		}
		if (settings?.maxLevel !== undefined && !isValidSendValue("level", settings.maxLevel)) {
			throw new Error(`"${MIXES_PATH}": maxLevel of mix ${aux} has to be a number from -150 to 10.`);
		}
		if (settings?.channels !== undefined && !isNumberList(settings.channels)) {
			throw new Error(`"${MIXES_PATH}": channels of mix ${aux} has to be a list of channel numbers.`);
		}
		if (settings?.mono !== undefined && typeof settings.mono !== "boolean") {
			throw new Error(`"${MIXES_PATH}": mono of mix ${aux} has to be true or false.`);
		}
		if ([settings?.name, settings?.deskName].some((name) => name !== undefined && typeof name !== "string")) {
			throw new Error(`"${MIXES_PATH}": the name of mix ${aux} has to be a text.`);
		}
	}
	return mixes;
}

/**
 * @returns {Array<number>} the numbers of the mixes in the order musicians see them. All others follow
 * @throws when it is not valid
 */
function getMixOrder() {
	const { mixOrder = [] } = readMixesFile();
	if (!isNumberList(mixOrder)) {
		throw new Error(`"${MIXES_PATH}": mixOrder has to be a list of mix numbers.`);
	}
	return mixOrder;
}

/**
 * Save the settings of all mixes and keep everything else in the file
 * @param {Object.<string, AppMixSettings>} mixes
 * @param {Array<number>} mixOrder
 */
function saveMixes(mixes, mixOrder) {
	writeSettings(MIXES_PATH, { ...readMixesFile(), mixes, mixOrder });
}

/**
 * How many values per second are read from the desk again after a snapshot. 0 = none at all
 * @returns {number}
 * @throws when it is not valid. Using the default instead could be more than the desk was meant to get.
 */
function getSnapshotReadsPerSecond() {
	const { snapshotReadsPerSecond = MAX_PER_SECOND } = readMixesFile();
	if (!Number.isInteger(snapshotReadsPerSecond) || snapshotReadsPerSecond < 0 || snapshotReadsPerSecond > MAX_PER_SECOND) {
		throw new Error(`"${MIXES_PATH}": snapshotReadsPerSecond has to be a whole number from 0 (off) to ${MAX_PER_SECOND}.`);
	}
	return snapshotReadsPerSecond;
}

/**
 * Whether raising a level turns on a send that is off on the desk
 * @returns {boolean} only true when nothing is set, a mistake in the file doesn't turn anything on
 */
const getSwitchOnSends = () => (readMixesFile().switchOnSends ?? true) === true;

/** Which network cards are for the musicians and for the console */
const getNetworks = () => readNetworks(readMixesFile().networks);

/**
 * The language of all pages
 * @returns {string|undefined} nothing when none or an unknown one is set
 */
function getLanguage() {
	const { language } = readMixesFile();
	return isLanguage(language) ? language : undefined;
}

function saveLanguage(language) {
	saveTogether({ mixes: { language } });
}

/**
 * Get the settings per channel that the original OSCWebMixer2 doesn't know. They are for all
 * mixes. Unlike the level limits they are only for the display, so broken ones are ignored.
 * @returns {Object.<string, AppChannelSettings>} channel number => settings
 */
function getChannelSettings() {
	const channels = readMixesFile().channels ?? {};
	const valid = {};
	for (const [channel, settings] of Object.entries(channels)) {
		const { name, colour, stereo, ownName, noIcon, autoGroup, isGroupSuggested } = settings ?? {};
		if ([name, ownName, autoGroup].some((text) => text !== undefined && typeof text !== "string") ||
			(colour !== undefined && !Object.values(CHANNEL_COLOURS).includes(colour)) ||
			[stereo, noIcon, isGroupSuggested].some((value) => value !== undefined && typeof value !== "boolean")) {
			logger.warn(`"${MIXES_PATH}": ignoring the settings of channel ${channel}, because they are not valid.`);
			continue;
		}
		valid[channel] = { name, colour, stereo, ownName, noIcon, autoGroup, isGroupSuggested };
	}
	return valid;
}

/**
 * Save what has changed about the channels: both files or none of them. Every channel keeps the name
 * its settings were made for. When another session uses it for something else, the name tells that.
 * @param {AppWebmixerPreset} state
 * @param {Object.<string, AppChannelSettings>} settings - channel number => settings. Others stay in the file
 */
function saveChannelSettings(state, settings) {
	saveTogether({ state, mixes: { channels: { ...readMixesFile().channels, ...settings } } });
}

/** the files that can be written together with mixes.json */
const PARTS = {
	global: { file: GLOBAL_CONFIG_PATH, isUsable: isGlobalConfig },
	state: { file: CURRENT_STATE_PATH, isUsable: isState },
	presets: { file: USER_PRESET_PATH, isUsable: (presets) => Array.isArray(presets) && presets.every(isState) }
};

/** whether mixes.json still contains a change that was taken back, see saveTogether() */
let hasLeftover = false;

/**
 * Save several files, all of them or none. mixes.json is written first and contains the others, too.
 * When the power fails before they are written, the next start does that, see finishSaving().
 * @param {object} content
 * @param {AppWebmixerPreset} [content.state]
 * @param {AppWebmixerPreset[]} [content.presets]
 * @param {object} content.mixes - the parts of mixes.json that change
 * @throws nothing has changed then
 */
function saveTogether({ mixes, ...others }) {
	const names = Object.keys(PARTS).filter((name) => others[name] !== undefined);
	[MIXES_PATH, ...names.map((name) => PARTS[name].file)].forEach(assertWritable);
	const existed = fs.existsSync(MIXES_PATH);
	const before = readMixesFile();
	const after = { ...before, mixes: before.mixes ?? {}, ...mixes };
	const old = names.map((name) => fs.existsSync(PARTS[name].file) ? JSON.parse(fs.readFileSync(PARTS[name].file, "utf-8")) : undefined);
	const written = [];
	writeSettings(MIXES_PATH, { ...after, unfinished: Object.fromEntries(names.map((name) => [name, others[name]])) });
	try {
		for (const name of names) {
			writeSettings(PARTS[name].file, others[name]);
			written.push(name);
		}
		writeSettings(MIXES_PATH, after);
		hasLeftover = false;
	} catch (err) {
		try {
			for (const name of written) {
				const content = old[names.indexOf(name)];
				content === undefined ? fs.rmSync(PARTS[name].file) : writeSettings(PARTS[name].file, content);
			}
			existed ? writeSettings(MIXES_PATH, before) : fs.rmSync(MIXES_PATH, { force: true });
			hasLeftover = false;
		} catch (undoError) {
			hasLeftover = true;
			logger.error(`The files in "${CONFIG_DIRECTORY_PATH}" could not be restored: ${undoError.message}`);
		}
		throw err;
	}
}

/** Before anything else is saved, a change that was taken back must not come true with the next start */
function removeLeftover() {
	if (hasLeftover) {
		writeSettings(MIXES_PATH, readMixesFile());
		hasLeftover = false;
	}
}

/** Finish what was being saved when the power failed. Has to be called before the settings are read */
function finishSaving() {
	try {
		const { unfinished, ...content } = JSON.parse(fs.readFileSync(MIXES_PATH, "utf-8"));
		if (!isObject(unfinished)) {
			return;
		}
		for (const [name, { file, isUsable }] of Object.entries(PARTS)) {
			readSettings(file, isUsable); //a damaged file is never overwritten
			if (isUsable(unfinished[name])) {
				writeSettings(file, unfinished[name]);
			}
		}
		writeSettings(MIXES_PATH, content);
		logger.warn("Finished saving the settings, webmixer was interrupted while doing that.");
	} catch (err) {
		if (err.code === "NOT_SAVED") {
			logger.error(err.message);
		} //there is no such file, or getMixSettings() tells what is wrong with it
	}
}

/**
 * All presets. "extra" is the part the original doesn't know. Without it, nobody can tell which
 * mixes and channels a preset was made for. "isAutomatic" marks the one that is made before loading another one.
 * @returns {Array<AppWebmixerPreset & {isAutomatic?: true, extra?: import("../presets.js").PresetExtra}>}
 */
function getFullPresets() {
	const { presets: extras, automaticPreset } = readMixesFile();
	const presets = getPresets();
	//until it is marked, the name tells
	const automatic = automaticPreset === undefined ? presets.find(({ name }) => name === OLD_AUTOMATIC_NAME)?.uuid : automaticPreset;
	return presets.map((preset) => {
		const extra = isObject(extras) && Object.hasOwn(extras, preset.uuid) ? extras[preset.uuid] : undefined;
		return { ...preset, ...isValidExtra(extra) && { extra }, ...automatic && preset.uuid === automatic && { isAutomatic: true } };
	});
}

/**
 * Save all presets, and what is set after loading one of them: all files or none
 * @param {ReturnType<typeof getFullPresets>} presets
 * @param {{state?: AppWebmixerPreset, mixes?: object}} [others] - see saveTogether()
 */
function saveFullPresets(presets, { state, mixes } = {}) {
	getPresets(); //notices when somebody has damaged the file in the meantime
	const extras = Object.fromEntries(presets.filter(({ extra }) => extra).map(({ uuid, extra }) => [uuid, extra]));
	const automaticPreset = presets.find(({ isAutomatic }) => isAutomatic)?.uuid ?? null;
	saveTogether({ state, presets: presets.map(({ extra, isAutomatic, ...preset }) => preset), mixes: { ...mixes, presets: extras, automaticPreset } });
}

/**
 * Saves the current runtime state to state.json
 * @param {AppWebmixerPreset} state 
 */
function saveCurrentState(state) {
	removeLeftover();
	writeSettings(CURRENT_STATE_PATH, state);
}

/**
 * The connection settings that worked last, until the desk has answered with the new ones
 * @returns {{config: AppGlobalConfig, snapshotReadsPerSecond: number}|null}
 */
function getPreviousSettings() {
	const { previousSettings } = readMixesFile();
	return isGlobalConfig(previousSettings?.config) && Number.isInteger(previousSettings.snapshotReadsPerSecond) ? previousSettings : null;
}

/**
 * Save the connection settings, all files or none
 * @param {object} settings
 * @param {AppGlobalConfig} settings.config
 * @param {AppWebmixerPreset} [settings.state] - the old admin area sends it at the same time
 * @param {number} settings.snapshotReadsPerSecond
 * @param {boolean} settings.switchOnSends
 * @param {import("../network.js").Networks} settings.networks
 * @param {ReturnType<typeof getPreviousSettings>} settings.previousSettings
 */
function saveConnection({ config, state, snapshotReadsPerSecond, switchOnSends, networks, previousSettings }) {
	saveTogether({ global: config, state, mixes: { snapshotReadsPerSecond, switchOnSends, networks, previousSettings: previousSettings ?? undefined } });
}

/** The desk has answered, nobody has to go back any more */
function forgetPreviousSettings() {
	saveTogether({ mixes: { previousSettings: undefined } });
}

/**
 * Before this version changes anything, the existing files are copied. Without a copy nothing is saved.
 */
function prepareFiles() {
	getPresets(); //the other files have been read already
	const folder = backUpOnce(CONFIG_DIRECTORY_PATH);
	if (folder) {
		logger.info(`Copied the existing settings to "${CONFIG_DIRECTORY_PATH}/${folder}".`);
	}
	for (const problem of getProblems(LOG_LANGUAGE)) {
		logger.error(problem);
	}
}


/**
 * @returns {AppWebmixerPreset[]}
 */
function getPresets() {
	return readSettings(USER_PRESET_PATH, (presets) => Array.isArray(presets) && presets.every(isState)) ?? [];
}

/**
 * @param {string} uuid 
 * @returns {AppWebmixerPreset | undefined}
 */
function getPresetById(uuid) {
    return getPresets().find(p => p.uuid === uuid);
}

/**
 * @param {string} name 
 * @returns {AppWebmixerPreset | undefined}
 */
function getPresetByName(name) {
    return getPresets().find(p => p.name === name);
}

module.exports = {
	ensureConfigDirectoryExists,
	getGlobalConfigOrDefault,
	getCurrentStateOrDefault,
	getMixSettings,
	getMixOrder,
	saveMixes,
	getChannelSettings,
	getSwitchOnSends,
	getNetworks,
	getLanguage,
	saveLanguage,
	getSnapshotReadsPerSecond,
	saveChannelSettings,
	saveGlobalConfig,
	saveCurrentState,
	getPreviousSettings,
	saveConnection,
	forgetPreviousSettings,
	prepareFiles,
	getProblems,
	finishSaving,
	getFullPresets,
	saveFullPresets,
	getPresets,
	getPresetById,
	getPresetByName
}