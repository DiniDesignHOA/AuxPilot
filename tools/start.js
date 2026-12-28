"use strict";

/**
 * Behind the start files for a double click. Works the same on Windows, macOS and Linux:
 *   node tools/start.js                    AuxPilot for real use
 *   node tools/start.js --demo             with a simulated console, in its own folder "demo"
 *   node tools/start.js --offline-editor   for the offline software of a console on this computer, folder "offline".
 *                                          With --capture it also writes all OSC messages to a file
 * It installs what is missing, asks for the password and keeps the computer awake. "npm start" does nothing of this.
 */

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { keepAwake } = require("../lib/keepAwake.js");
const { install, isInstalled } = require("../lib/packages.js");

const ROOT = path.join(__dirname, "..");
const MIN_VERSION = 22;
const isDemo = process.argv.includes("--demo"), isOfflineEditor = process.argv.includes("--offline-editor");
const CTRL_C = "\u0003";

const say = (...lines) => console.log(lines.join("\n"));

/** Call this for every key. Ctrl+C arrives as a key as well, so the start file doesn't ask whether to stop it */
function readKeys(onKey)
{
	const { stdin } = process;
	stdin.isTTY && stdin.setRawMode(true);
	stdin.setEncoding("utf-8");
	stdin.on("data", onKey);
	stdin.resume();
	return () => { stdin.off("data", onKey); stdin.isTTY && stdin.setRawMode(false); stdin.pause(); };
}

/** The password is never shown, only a star for every key. It is only handed over to AuxPilot and isn't stored anywhere */
function askPassword()
{
	say("Choose a password for the admin area. It is only for this start and isn't saved.",
		"Leave it empty and press Enter: then the admin area only opens on this computer.", "");
	process.stdout.write("Password: ");
	return new Promise((resolve) =>
	{
		let password = "";
		const stop = readKeys((text) =>
		{
			//arrow keys and the like come as several characters
			for(const key of text.startsWith("\u001b") ? "" : text)
			{
				if(key === "\r" || key === "\n")
				{
					stop();
					say("", "");
					resolve(password);
					return;
				}
				if(key === CTRL_C)
				{
					say("");
					process.exit(0);
				}
				if(key === "\b" || key === "\u007f")
				{
					password && process.stdout.write("\b \b");
					password = [...password].slice(0, -1).join("");
				}
				else if(key >= " ")
				{
					password += key;
					process.stdout.write("*");
				}
			}
		});
	});
}

/** The window stays open, so the message can be read */
async function fail(...lines)
{
	say("", ...lines, "");
	if(process.stdin.isTTY)
	{
		process.stdout.write("Press any key to close.");
		await new Promise((resolve) => { const stop = readKeys(() => { stop(); resolve(); }); });
		say("");
	}
	process.exit(1);
}

/** settings for the simulated console. They are only created when there are none */
function prepareDemo()
{
	const write = (file, content) =>
	{
		const target = path.join(ROOT, "demo", "config", file);
		fs.existsSync(target) || fs.writeFileSync(target, JSON.stringify(content, null, 2));
	};
	fs.mkdirSync(path.join(ROOT, "demo", "config"), { recursive: true });
	write("global.json", { debug: false, server: { port: 80 }, osc: { port: 8000 }, desk: { ip: "127.0.0.1", port: 9000 }, externalDevices: [] });
	write("state.json", { uuid: "", name: "Default", sessionName: "", channels: [], auxes: Array.from({ length: 12 }, () => ({ enabled: true, colour: "#993333", icon: "" })) });
	write("mixes.json", JSON.parse(fs.readFileSync(path.join(__dirname, "example-mixes.json"), "utf-8")));
	return JSON.parse(fs.readFileSync(path.join(ROOT, "demo", "config", "global.json"), "utf-8"));
}

async function main()
{
	const [title, folder] = isDemo ? ["AuxPilot DEMO with a simulated console - not for a show", "demo"] :
		isOfflineEditor ? ["AuxPilot for the OFFLINE SOFTWARE on this computer - not for a show", "offline"] : ["AuxPilot", "."];
	say("", "=".repeat(70), `  ${title}`, "=".repeat(70), "");

	if(Number(process.versions.node.split(".")[0]) < MIN_VERSION)
	{
		return fail(`Node.js ${process.versions.node} is too old. AuxPilot needs version ${MIN_VERSION} or newer.`, "Download it at https://nodejs.org, install it and start this file again.");
	}
	if(!isInstalled(ROOT))
	{
		say("Downloading what AuxPilot needs. This needs the internet, but only the first time and after an update.", "");
		if(!install(ROOT))
		{
			return fail("The download didn't work. Is this computer connected to the internet?", "Then start this file again. After that, no internet is needed any more.");
		}
		say("Done. From now on it starts without internet.", "");
	}

	const args = [path.join(ROOT, "index.js"), "--portable"];
	const children = [];
	if(isOfflineEditor)
	{
		const check = spawn(process.execPath, [path.join(__dirname, "prepare-offline.js"), folder], { cwd: ROOT, stdio: ["ignore", "inherit", "inherit"] });
		if(await new Promise((resolve) => check.on("exit", resolve)) !== 0)
		{
			return fail("AuxPilot was not started.");
		}
		say("");
		args.push("--offline");
		process.argv.includes("--capture") && args.push("--capture=recordings");
	}
	const settings = isDemo && prepareDemo();

	//somebody may have set it already, for example in a script of their own
	const password = process.env.ADMIN_PASSWORD || (process.stdin.isTTY ? await askPassword() : "");
	const { ADMIN_PASSWORD, ...env } = process.env;
	if(isDemo)
	{
		//--offline: whatever is entered in the settings, nothing reaches a real console from here
		args.push("--simulator", "--offline");
		const desk = spawn(process.execPath, [path.join(__dirname, "mock-desk.js"), "--band", "--meters", "--auxes", "12", "--host", "127.0.0.1", "--port", String(settings.desk.port)], { cwd: ROOT, env, stdio: "ignore" });
		children.push(desk);
	}

	const server = spawn(process.execPath, args, { cwd: path.join(ROOT, folder), env: password ? { ...env, ADMIN_PASSWORD: password } : env, stdio: ["ignore", "inherit", "inherit", "ipc"] });
	const awake = keepAwake(server.pid);
	let isStopping = false;
	const stop = () =>
	{
		if(!isStopping)
		{
			isStopping = true;
			say("", "AuxPilot is stopping ...");
			server.connected && server.disconnect(); //it ends by itself then, also when this window is closed
			setTimeout(() => server.kill(), 3000).unref();
		}
	};
	const stopKeys = readKeys((text) => text.includes(CTRL_C) && stop());
	["SIGINT", "SIGTERM", "SIGHUP"].forEach((signal) => process.on(signal, stop));
	awake.then(({ works }) => works || isStopping || process.platform === "linux" || say("[WARN]  AuxPilot can't keep this computer awake. Please turn off sleep in the system settings."));

	const code = await new Promise((resolve) => server.on("exit", resolve));
	stopKeys();
	children.forEach((child) => child.kill());
	(await awake).stop();
	if(!isStopping)
	{
		return fail(`AuxPilot has ended by itself (code ${code}). The reason is above.`);
	}
	say("AuxPilot has stopped. This window can be closed.");
	process.exit(0);
}

main();
