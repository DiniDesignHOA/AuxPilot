"use strict";

/**
 * Mock DiGiCo console for developing / debugging OSCWebMixer2 without real hardware.
 *
 * It listens on the desk port and answers the OSC queries that index.js sends while
 * loading (channel count, aux modes, channel + aux names, snapshot, send levels and
 * pans), so the server reaches its "ready" state and the web mixer, plugins and
 * external-device routing can all be exercised on a workbench.
 *
 * Every message the server sends is printed, so this doubles as a way to see exactly
 * what the web mixer is doing to the desk.
 *
 * Usage:
 *   node tools/mock-desk.js                 # uses ./config/global.json (or defaults)
 *   node tools/mock-desk.js --channels 32 --auxes 8
 *   node tools/mock-desk.js --port 9000 --reply-port 8000 --host 127.0.0.1
 *   node tools/mock-desk.js --live          # also push periodic snapshot changes
 *   node tools/mock-desk.js --stereo 1,3,5  # these auxes are stereo, all others mono
 *   node tools/mock-desk.js --stereo none   # all auxes are mono
 *   node tools/mock-desk.js --stereo-inputs 5,25  # these channels are stereo, all others mono
 *   node tools/mock-desk.js --band          # 37 channels of a band. Overhead, Synth and Backing are stereo
 *   node tools/mock-desk.js --meters        # also send example levels. They are made up, and only a
 *                                           # webmixer started with --simulator shows them
 *   node tools/mock-desk.js --echo 100      # changes are reported back after 100 ms. The offline software of the
 *                                           # SD12 needs about 30, which is the default. "none" turns it off
 *   node tools/mock-desk.js --modes none    # never tell which inputs are stereo and which sends are on
 *   node tools/mock-desk.js --flood none    # after another session, don't send the state of all channels unasked
 *
 * While it runs, type a command and press Enter (type "help" for the list) to change
 * the session, take the desk offline or move a value on the desk.
 *
 * Point webmixer at it by setting the desk IP to this machine (127.0.0.1 when both
 * run on the same box) in the admin area.
 */

const fs = require("fs");
const path = require("path");
const readline = require("readline");
const osc = require("osc");
const { METERS } = require("../lib/simulator.js");

/**
 * Parse "--flag value" / "--flag" style arguments.
 * @returns {Object.<string, string|boolean>}
 */
function parseArgs(argv)
{
	const args = {};
	for(let i = 0; i < argv.length; i++)
	{
		if(!argv[i].startsWith("--"))
		{
			continue;
		}
		const key = argv[i].slice(2);
		const next = argv[i + 1];
		if(next === undefined || next.startsWith("--"))
		{
			args[key] = true;
		}
		else
		{
			args[key] = next;
			i++;
		}
	}
	return args;
}

const args = parseArgs(process.argv.slice(2));

/**
 * Read ports from ./config/global.json when it exists so the mock lines up with whatever
 * webmixer is configured to use. CLI flags win over the file.
 */
let fileConfig = {};
const configPath = path.join(process.cwd(), "config", "global.json");
if(fs.existsSync(configPath))
{
	try
	{
		fileConfig = JSON.parse(fs.readFileSync(configPath, "utf-8"));
	}
	catch(e)
	{
		console.warn(`Could not parse ${configPath}: ${e.message}. Using defaults.`);
	}
}

const DESK_PORT = parseInt(args.port ?? fileConfig?.desk?.port ?? 9000, 10);
const REPLY_PORT = parseInt(args["reply-port"] ?? fileConfig?.osc?.port ?? 8000, 10);
const HOST = args.host ?? "0.0.0.0";
const BAND = [
	"Kick In", "Kick Out", "Snare Top", "Snare Btm", "Overhead", "Hi-Hat", "Ride", "Tom 1", "Tom 2", "Tom 3", "Perc 1", "Perc 2",
	"Bass DI", "Bass Amp", "Gitarre 1", "Gitarre 2", "Gitarre 3", "Gitarre 4", "Akustik 1", "Akustik 2",
	"Keys 1", "Keys 2", "Keys 3", "Orgel", "Synth", "Trompete", "Posaune", "Saxofon 1", "Saxofon 2", "Saxofon 3",
	"Solo 1", "Solo 2", "Solo 3", "Solo 4", "Backing", "Klick", "Guide"
];
const CHANNEL_COUNT = parseInt(args.channels ?? (args.band ? BAND.length : 24), 10);
const AUX_COUNT = parseInt(args.auxes ?? args.auxilaries ?? 6, 10);

const CHANNEL_NAMES = args.band ? BAND : [
	"Kick", "Snare Top", "Snare Btm", "Hi Hat", "Rack Tom", "Floor Tom",
	"OH L", "OH R", "Bass DI", "Bass Mic", "Gtr Stage L", "Gtr Stage R",
	"Acoustic", "Keys L", "Keys R", "Click", "Playback L", "Playback R",
	"Lead Vox", "BV 1", "BV 2", "BV 3", "Talkback", "Amb L", "Amb R"
];
const AUX_NAMES = [
	"Drums IEM", "Bass IEM", "Gtr IEM", "Keys IEM", "Vox IEM", "MD Mix",
	"Wedge 1", "Wedge 2", "Side Fill", "Sub"
];

/**
 * Parse a list of stereo auxes such as "1,3,5" or "none".
 * @returns {number[]|null} null when the list is not valid
 */
function parseStereoList(text)
{
	if(text === "none")
	{
		return [];
	}
	return /^\d+(,\d+)*$/.test(text) ? text.split(",").map(Number) : null;
}

/**
 * Build the aux modes: 1 = mono, 2 = stereo.
 * Without a list, mono and stereo are mixed so both code paths get exercised.
 */
function buildAuxModes(count, stereoAuxes)
{
	return Array.from({ length: count }, (_, i) =>
		(stereoAuxes ? stereoAuxes.includes(i + 1) : i % 3 === 2) ? 2 : 1);
}

/** the inputs that are stereo */
let stereoInputs = parseStereoList(String(args["stereo-inputs"] ?? (args.band ? "5,25,35" : "none")));
if(stereoInputs === null)
{
	console.error('--stereo-inputs needs a list of channel numbers such as 5,25 or "none".');
	process.exit(1);
}

let stereoAuxes = null;
if(args.stereo !== undefined)
{
	stereoAuxes = parseStereoList(String(args.stereo));
	if(stereoAuxes === null)
	{
		console.error('--stereo needs a list of aux numbers such as 1,3,5 or "none".');
		process.exit(1);
	}
}

if(args.echo !== undefined && args.echo !== "none" && !(Number(args.echo) >= 0))
{
	console.error('--echo needs a number of milliseconds or "none".');
	process.exit(1);
}

/**
 * Build the mock desk state.
 */
const state = {
	channelCount: CHANNEL_COUNT,
	auxModes: buildAuxModes(AUX_COUNT, stereoAuxes),
	// names from the second session on carry a suffix, so stale names are easy to spot
	session: 1,
	channelName: (n) => CHANNEL_NAMES[(n - 1) % CHANNEL_NAMES.length] + sessionSuffix(),
	auxName: (n) => AUX_NAMES[(n - 1) % AUX_NAMES.length] + sessionSuffix(),
	// names changed on the desk, keyed by OSC address
	names: new Map(),
	// an older desk may not know everything
	knowsModes: args.modes !== "none",
	// while offline the desk neither answers nor accepts anything
	offline: false,
	// counts down to the message that gets lost, 0 = none
	loseIn: 0,
	delay: 0, // ms before anything is sent
	echo: args.echo === "none" ? null : Number(args.echo ?? 30), // ms until a change is reported back
	snapshotIndex: 1,
	snapshotNames: ["Default", "Walk In", "Band 1", "Support", "Headliner", "Walk Out"],
	// live send level (dB) / pan (0..1) values, keyed by OSC address, lazily defaulted
	sends: new Map()
};

function sessionSuffix()
{
	return state.session > 1 ? ` S${state.session}` : "";
}

/**
 * Default send level / pan for a channel->aux pair before anything has moved it.
 */
function defaultSend(address)
{
	return address.endsWith("send_pan") ? 0.5 : address.endsWith("send_on") ? 1 : -12;
}

const udpPort = new osc.UDPPort({
	localAddress: HOST,
	localPort: DESK_PORT,
	metadata: false
});

let replyTo = null; // { address, port } of the webmixer server, learned from its first packet

/**
 * Send an OSC message back to the webmixer server.
 */
function reply(address, oscArgs)
{
	if(state.offline)
	{
		return;
	}
	const target = replyTo || { address: "127.0.0.1", port: REPLY_PORT };
	const send = () =>
	{
		udpPort.send({ address: address, args: oscArgs }, target.address, target.port);
		console.log(`  -> ${address} ${JSON.stringify(oscArgs)}`);
	};
	if(state.delay > 0)
	{
		setTimeout(send, state.delay);
		return;
	}
	send();
}

udpPort.on("ready", function()
{
	console.log(`Simulated DiGiCo console listening on ${HOST}:${DESK_PORT}`);
	console.log(`Replies go to the webmixer OSC port ${REPLY_PORT} (learned from incoming packets).`);
	console.log(`${state.channelCount} channels, ${state.auxModes.length} auxes ` +
		`(${state.auxModes.filter(m => m === 2).length} stereo).`);
	console.log("Enter the address of this computer as the address of the console in the admin area.");
	console.log('Type "help" for commands (session change, offline, ...).\n');
});

udpPort.on("error", function(err)
{
	console.error("UDP error:", err && err.stack ? err.stack : err);
});

udpPort.on("message", function(oscMsg, timeTag, info)
{
	if(state.offline)
	{
		return;
	}

	if(state.loseIn > 0 && --state.loseIn === 0)
	{
		console.log(`[desk] lost ${oscMsg.address}`);
		return;
	}

	replyTo = { address: info.address, port: info.port };

	const address = oscMsg.address;
	console.log(`<- ${address} ${oscMsg.args && oscMsg.args.length ? JSON.stringify(oscMsg.args) : ""}`.trimEnd());

	// --- query for a value (address ends with /?) ---
	if(address.endsWith("/?"))
	{
		const q = address.slice(0, -2);
		let m;

		if(q === "/Console/Channels")
		{
			return reply("/Console/Input_Channels", [state.channelCount]);
		}

		if(q === "/Console/Aux_Outputs/modes")
		{
			return reply("/Console/Aux_Outputs/modes", state.auxModes.slice());
		}

		if((m = q.match(/^\/Aux_Outputs\/(\d+)\/Buss_Trim\/name$/)))
		{
			return reply(`/Aux_Outputs/${m[1]}/Buss_Trim/name`, [state.names.get(q) ?? state.auxName(parseInt(m[1], 10))]);
		}

		if((m = q.match(/^\/Input_Channels\/(\d+)\/Channel_Input\/name$/)))
		{
			return reply(`/Input_Channels/${m[1]}/Channel_Input/name`, [state.names.get(q) ?? state.channelName(parseInt(m[1], 10))]);
		}

		if((m = q.match(/^\/Input_Channels\/(\d+)\/Channel_Input\/stereo_mode$/)))
		{
			return state.knowsModes && reply(q, [getStereoMode(Number(m[1]))]);
		}

		if(q === "/Snapshots/Current_Snapshot")
		{
			return reply("/Snapshots/Current_Snapshot", [state.snapshotIndex]);
		}

		if(q === "/Snapshots/names")
		{
			const name = state.snapshotNames[state.snapshotIndex] || `Snapshot ${state.snapshotIndex}`;
			// webmixer expects args[0] === current index and the name as the last arg
			return reply("/Snapshots/name", [state.snapshotIndex, name]);
		}

		if((m = q.match(/^\/Input_Channels\/\d+\/Aux_Send\/\d+\/send_(level|pan|on)$/)) && (m[1] !== "on" || state.knowsModes))
		{
			const value = state.sends.has(q) ? state.sends.get(q) : defaultSend(q);
			return reply(q, [value]);
		}

		// unknown query - stay quiet, a real desk simply wouldn't answer
		return;
	}

	// --- a value being set by a web client (forwarded through webmixer) ---
	let m = address.match(/^\/Input_Channels\/\d+\/Aux_Send\/\d+\/send_(level|pan|on)$/);
	if(m && oscMsg.args && oscMsg.args.length)
	{
		const value = oscMsg.args[0], { session } = state;
		state.sends.set(address, value);
		if(state.echo !== null)
		{
			//like the SD12: also to who has made the change, and also when it has changed again since
			setTimeout(() => state.session === session && reply(address, [value]), state.echo);
		}
		return;
	}

	// --- session reload ---
	if(address === "/Console/Session/!")
	{
		console.log("  (session reload requested)");
		return;
	}
});

udpPort.open();

const HELP = `Commands:
  session [channels] [auxes]   load another session (new names, default values)
  offline [seconds]            stop answering, optionally only for some seconds
  online                       answer again
  lose <n>                     lose the n-th message from now on, once
  stereo 1,3,5 | none          set the stereo auxes. Nothing is sent, webmixer sees it on the next load
  inputs 5,25 | none           set the stereo inputs
  set <address> <value>        change a send level, pan, name or whether a send is on (send_on 0 or 1)
  change <address> <value>     move a send level or pan without telling anybody
  delay <ms>                   send everything that much later
  snapshot <index>             recall a snapshot (-1 = none)`;

/** what the SD12 has sent after another session, without having been asked. AuxPilot needs almost nothing of it */
const FLOOD = {
	Input_Channels: ["Channel_Input/stereo_mode", "Channel_Input/input_type", "Channel_Input/phantom", "Channel_Input/analog_gain", "solo",
		"Filters/lo_filter_in", "Filters/hi_filter_in", "EQ/eq_in", "EQ/eq_curve_2", "EQ/eq_curve_3", "EQ/eq_gain_2", "EQ/eq_gain_3",
		"EQ/eq_freq_2", "EQ/eq_freq_3", "EQ/eq_Q_2", "EQ/eq_Q_3", "Dynamics/gate_freq_width", "Dynamics/gate_centre_freq",
		"Dynamics/comp_all_thresh", "Dynamics/comp_all_gain", "Dynamics/comp_in", "Dynamics/gate_thresh"],
	Aux_Outputs: ["fader", "mute", "solo", "EQ/eq_curve_2", "EQ/eq_curve_3", "Dynamics/gate_freq_width", "Dynamics/gate_centre_freq",
		"Dynamics/comp_all_thresh", "Dynamics/comp_all_gain"]
};

const getStereoMode = (channel) => stereoInputs.includes(channel) ? 2 : 1;

/** The state of all channels and outputs after another session, about as fast as the SD12 */
function sendFlood()
{
	if(args.flood === "none")
	{
		return;
	}
	const messages = Object.entries(FLOOD).flatMap(([kind, parameters]) => parameters.flatMap((parameter) =>
		Array.from({ length: kind === "Input_Channels" ? state.channelCount : state.auxModes.length }, (_, i) =>
			[`/${kind}/${i + 1}/${parameter}`, [parameter.endsWith("stereo_mode") ? getStereoMode(i + 1) : 0]])));
	const { session } = state;
	const timer = setInterval(() =>
	{
		if(state.session !== session || messages.length === 0)
		{
			clearInterval(timer);
			return;
		}
		messages.splice(0, 20).forEach(([address, values]) => reply(address, values));
	}, 15);
}

let onlineTimer = null;

/**
 * Take the desk offline or bring it back.
 */
function setOffline(offline)
{
	clearTimeout(onlineTimer);
	state.offline = offline;
	console.log(`[desk] ${offline ? "offline" : "online"}`);
}

/**
 * Run a command typed into the terminal.
 * @returns {boolean} false when the command is not valid
 */
function runCommand(line)
{
	const [command, ...params] = line.trim().split(/\s+/);
	const isCount = (text) => /^[1-9]\d*$/.test(text);

	if(command === "session" && params.length <= 2 && params.every(isCount))
	{
		state.session++;
		state.channelCount = parseInt(params[0] ?? state.channelCount, 10);
		state.auxModes = buildAuxModes(parseInt(params[1] ?? state.auxModes.length, 10), stereoAuxes);
		state.sends.clear();
		state.names.clear();
		console.log(`[desk] session ${state.session}`);
		reply("/Console/Session/!", []);
		sendFlood();
		return true;
	}

	if(command === "offline" && (params.length === 0 || (params.length === 1 && Number(params[0]) > 0)))
	{
		setOffline(true);
		if(params.length)
		{
			onlineTimer = setTimeout(() => setOffline(false), Number(params[0]) * 1000);
		}
		return true;
	}

	if(command === "online" && params.length === 0)
	{
		setOffline(false);
		return true;
	}

	if(command === "lose" && params.length === 1 && isCount(params[0]))
	{
		state.loseIn = parseInt(params[0], 10);
		console.log(`[desk] losing message ${state.loseIn}`);
		return true;
	}

	if(command === "stereo" && params.length === 1 && parseStereoList(params[0]))
	{
		stereoAuxes = parseStereoList(params[0]);
		state.auxModes = buildAuxModes(state.auxModes.length, stereoAuxes);
		console.log(`[desk] aux modes ${JSON.stringify(state.auxModes)}`);
		return true;
	}

	if(command === "inputs" && params.length === 1 && parseStereoList(params[0]))
	{
		const before = stereoInputs;
		stereoInputs = parseStereoList(params[0]);
		new Set([...before, ...stereoInputs]).forEach((channel) => reply(`/Input_Channels/${channel}/Channel_Input/stereo_mode`, [getStereoMode(channel)]));
		return true;
	}

	if(command === "set" && params.length >= 2)
	{
		const address = params[0];
		const text = params.slice(1).join(" ");
		if(/^\/Input_Channels\/\d+\/Aux_Send\/\d+\/send_(level|pan|on)$/.test(address) && Number.isFinite(Number(text)))
		{
			state.sends.set(address, Number(text));
			reply(address, [Number(text)]);
			return true;
		}
		if(/^\/(Input_Channels\/\d+\/Channel_Input|Aux_Outputs\/\d+\/Buss_Trim)\/name$/.test(address))
		{
			state.names.set(address, text);
			reply(address, [text]);
			return true;
		}
		return false;
	}

	if(command === "change" && params.length === 2 && /^\/Input_Channels\/\d+\/Aux_Send\/\d+\/send_(level|pan|on)$/.test(params[0]) && Number.isFinite(Number(params[1])))
	{
		state.sends.set(params[0], Number(params[1]));
		return true;
	}

	if(command === "delay" && params.length === 1 && Number(params[0]) >= 0)
	{
		state.delay = Number(params[0]);
		return true;
	}

	if(command === "snapshot" && params.length === 1 && /^(-1|\d+)$/.test(params[0]))
	{
		state.snapshotIndex = parseInt(params[0], 10);
		reply("/Snapshots/Current_Snapshot", [state.snapshotIndex]);
		return true;
	}

	return false;
}

// terminal: false keeps Ctrl-C working as before
readline.createInterface({ input: process.stdin, terminal: false }).on("line", function(line)
{
	if(line.trim() !== "" && !runCommand(line))
	{
		console.log(HELP);
	}
});

/**
 * Optional: periodically move the snapshot on so the snapshot-name display and the
 * reload path can be tested without touching a desk.
 */
if(args.live)
{
	setInterval(function()
	{
		state.snapshotIndex = (state.snapshotIndex + 1) % state.snapshotNames.length;
		console.log(`\n[live] snapshot -> ${state.snapshotIndex} "${state.snapshotNames[state.snapshotIndex]}"`);
		reply("/Snapshots/Current_Snapshot", [state.snapshotIndex]);
	}, 15000);
}

/**
 * Optional: made up levels, so the level display can be seen without a desk. The address
 * belongs to this simulator, real desks don't know it.
 */
if(args.meters)
{
	console.log("Sending example levels (made up).");
	const levels = [];
	setInterval(function()
	{
		if(state.offline || !replyTo)
		{
			return;
		}
		levels.length = 0;
		for(let i = 0; i < state.channelCount; i++)
		{
			const level = -22 + (i * 7) % 15 + 9 * Math.sin(Date.now() / (260 + (i * 37) % 200) + i);
			levels.push(level + Math.random() * 3, level + Math.random() * 3);
		}
		udpPort.send({ address: METERS, args: levels }, replyTo.address, replyTo.port);
	}, 100);
}

process.on("SIGINT", function()
{
	console.log("\nStopping the simulated console.");
	udpPort.close();
	process.exit(0);
});
