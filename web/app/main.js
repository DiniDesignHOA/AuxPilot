import { isAlive } from "./alive.js";
import { autoReloadHelped, mayAutoReload } from "./autoReload.js";
import { connect } from "./connection.js";
import { closeDialog } from "./dialog.js";
import { deviceName, randomName, recallMix, rememberMix, rememberView } from "./memory.js";
import { renderPicker, setInUse } from "./picker.js";
import { showScreenHintOnce } from "./screenHint.js";
import { createMixView } from "./mix.js";
import { preventPull } from "./pullGuard.js";
import { setUpFullScreen } from "./fullScreen.js";
import { createTimeline } from "./timeline.js";
import { showToast } from "./toast.js";
import { setText } from "./element.js";
import { later, readTexts, setLanguage } from "./texts.js";
import { checkVersion } from "./version.js";

readTexts();

/** until then it is just "connecting" */
const OFFLINE_AFTER = 4000;

/** and then the page can be loaded again */
const RELOAD_AFTER = 3000;

const app = document.getElementById("app");
const picker = document.getElementById("picker");
const offline = document.getElementById("offline");
const offlineTitle = offline.querySelector("h1");
const offlineText = document.getElementById("offlineText");
const versionText = document.getElementById("versionText");
const reloadOffline = document.getElementById("reloadOffline");
const unreachable = document.getElementById("unreachable");

/** the released mixes, as sent by the server */
let mixes = [];

/** the visible channels */
let channels = [];

/** the open mix, null while choosing */
let openMix = null;

/** the configuration has arrived since connecting. Every other one brings changed settings */
let isConfigured = false;

/** times are only wanted by a server in simulator mode */
let isMeasured = false;
const timeline = createTimeline();
const [navigation] = performance.getEntriesByType("navigation");
timeline.start(navigation?.type ?? "navigate", 0);
timeline.mark("html", navigation?.responseEnd || 0);
timeline.mark("script");

let offlineTimer = null, reloadTimer = null;

/** page and server come from different versions, nothing may be used */
let isWrongVersion = false;
showConnecting();

const connection = connect(`ws://${location.host}/?device=${deviceName()}&page=${randomName()}`, {
	onMessage(message)
	{
		if(message.config)
		{
			onConfig(message.config);
		}
		else if(isWrongVersion)
		{
			//it may mean something else than this page expects
		}
		else if(message.inUse)
		{
			setInUse(message.inUse);
		}
		else if(message.exampleMeters)
		{
			mixView.setExampleMeters(message.exampleMeters);
		}
		else if(message.address)
		{
			onDeskMessage(message.address, message.args);
		}
	},
	onLost()
	{
		isConfigured = false;
		timeline.start("lost");
		mixView.disconnect();
		closeDialog();
		showConnecting();
	},
	onDoubt()
	{
		mixView.stop();
		showConnecting();
	},
	onConfirmed()
	{
		if(isWrongVersion)
		{
			return showWrongVersion();
		}
		showConnected();
		finishTimeline();
	},
	onStuck()
	{
		if(mayAutoReload())
		{
			location.reload();
		}
	},
	onStep: (name) => timeline.mark(name)
});

const mixView = createMixView({ send: (message) => connection.send(message), onChangeMix: changeMix, onReady: finishTimeline, onReload: reload });
reloadOffline.addEventListener("click", () => reload());

preventPull(() => openMix !== null);
setUpFullScreen();

/** leaving without a goodbye would make the server wait for this device */
window.addEventListener("pagehide", () =>
{
	mixView.stop();
	connection.leave();
});
function comeBack()
{
	if(document.visibilityState === "visible")
	{
		timeline.start("return");
		connection.check();
	}
}
document.addEventListener("visibilitychange", comeBack);
window.addEventListener("online", comeBack);
window.addEventListener("pageshow", (event) => event.persisted && comeBack());

/**
 * Load the page again. Without the server there would only be an error page, and the home screen
 * version has no way back from there.
 * @param {() => boolean} [mayReload] - asked again after the server has answered
 */
async function reload(mayReload = () => true)
{
	unreachable.hidden = true;
	const isReachable = await isAlive(location.origin);
	unreachable.hidden = isReachable;
	if(isReachable && mayReload())
	{
		location.reload();
	}
}

/** nothing can be touched until the values are up to date */
function showConnecting()
{
	app.inert = true; //also locks a connected keyboard
	if(offline.hidden || !offlineTimer)
	{
		offline.hidden = false;
		offline.classList.toggle("lost", false);
		setText(offlineTitle, later("app.connection.connecting"));
		offlineText.hidden = false;
		versionText.hidden = true;
		reloadOffline.hidden = unreachable.hidden = true;
		clearTimeout(reloadTimer);
		reloadTimer = setTimeout(() => { reloadOffline.hidden = false; }, RELOAD_AFTER);
		clearTimeout(offlineTimer);
		offlineTimer = setTimeout(() =>
		{
			offline.classList.toggle("lost", true);
			setText(offlineTitle, later("app.connection.lost"));
		}, OFFLINE_AFTER);
	}
}

function showWrongVersion()
{
	clearTimeout(reloadTimer);
	reloadOffline.hidden = unreachable.hidden = true;
	clearTimeout(offlineTimer);
	offlineTimer = null;
	app.inert = true;
	offline.hidden = false;
	offline.classList.toggle("lost", true);
	setText(offlineTitle, later("app.connection.restart"));
	offlineText.hidden = true;
	versionText.hidden = false;
}

function showConnected()
{
	clearTimeout(reloadTimer);
	clearTimeout(offlineTimer);
	offlineTimer = null;
	offline.hidden = true;
	app.inert = false;
}

function finishTimeline()
{
	const times = timeline.finish();
	if(times && isMeasured)
	{
		connection.send({ timeline: times });
	}
}

/**
 * The server sends the configuration whenever a connection has been opened, and again when the admin changes something
 */
function onConfig(config)
{
	autoReloadHelped();
	setLanguage(config.language);
	const version = checkVersion(config.version);
	isWrongVersion = version !== "ok";
	if(isWrongVersion)
	{
		if(version === "restartServer")
		{
			showWrongVersion();
		}
		return;
	}
	mixes = config.aux;
	channels = config.channels;
	if(isConfigured)
	{
		onSettingsChanged();
		return;
	}
	isConfigured = true;
	isMeasured = config.isSimulator === true;
	timeline.mark("config");
	mixView.setSnapshot(config.snapshot);
	showConnected();
	const mix = recallMix(mixes);
	if(mix)
	{
		open(mix);
	}
	else
	{
		showPicker();
		finishTimeline();
	}
}

/** the channels musicians see in a mix */
const channelsOf = (mix) => channels.filter(({ channel }) => mix.channels.includes(channel));

/** Everything stays as it is, only what the admin has changed is different */
function onSettingsChanged()
{
	if(!openMix)
	{
		renderPicker(mixes, open);
		return;
	}
	const mix = mixes.find(({ channel }) => channel === openMix.channel);
	if(mix)
	{
		openMix = mix;
		rememberMix(mix);
		mixView.change(mix, channelsOf(mix));
	}
	else
	{
		//the server has closed it already
		showToast(later("app.mix.closed", { name: openMix.label }));
		closeDialog();
		showPicker();
	}
}

function onDeskMessage(address, args)
{
	mixView.receive(address, args);
	if(address === "/SnapshotName")
	{
		mixView.setSnapshot(args[0]);
	}

	const channelName = /^\/Input_Channels\/(\d+)\/Channel_Input\/name$/.exec(address);
	const channel = channelName && channels.find((candidate) => candidate.channel === Number(channelName[1]));
	if(channel)
	{
		channel.label = channel.deskName = args[0];
		mixView.renameChannel(channel.channel, channel.label);
	}

	const name = /^\/Aux_Outputs\/(\d+)\/Buss_Trim\/name$/.exec(address);
	const mix = name && mixes.find((candidate) => candidate.channel === Number(name[1]));
	if(mix)
	{
		mix.label = mix.deskName = args[0];
		if(mix === openMix)
		{
			rememberMix(mix);
			mixView.renameMix(mix.label);
		}
		else if(!openMix)
		{
			renderPicker(mixes, open);
		}
	}
}

function open({ channel, label })
{
	//it may have changed while a question was on the screen
	const mix = mixes.find((candidate) => candidate.channel === channel);
	if(!mix)
	{
		showToast(later("app.picker.gone", { name: label }));
		return;
	}
	openMix = mix;
	rememberMix(mix);
	connection.send({ mix: mix.channel });
	picker.hidden = true;
	mixView.open(mix, channelsOf(mix));
	scrollTo(0, 0);
	showScreenHintOnce();
}

function changeMix()
{
	rememberMix(null);
	connection.send({ mix: null });
	showPicker();
}

function showPicker()
{
	openMix = null;
	mixView.close();
	rememberView(null);
	picker.hidden = false;
	renderPicker(mixes, open);
}
