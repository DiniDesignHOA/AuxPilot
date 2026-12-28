"use strict";

const { spawn } = require("node:child_process");

/**
 * Tells Windows that somebody needs the computer until the input is closed. Windows forgets that by itself
 * as soon as this process ends, whatever ends it. No setting is changed.
 * 0x80000001 = ES_CONTINUOUS | ES_SYSTEM_REQUIRED, 0 is the answer when it didn't work
 */
const WINDOWS = `
$power = Add-Type -PassThru -Namespace AuxPilot -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'
if($power::SetThreadExecutionState(2147483649) -eq 0) { exit 1 }
'awake'
[Console]::In.ReadLine() | Out-Null
`;

/** What keeps this system awake as long as the process with this id is running. Linux servers don't fall asleep by themselves */
const getCommand = (platform, pid) => ({
	darwin: ["caffeinate", ["-i", "-w", String(pid)]],
	win32: ["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS]]
})[platform];

/**
 * The computer doesn't fall asleep while AuxPilot is running. Closing a laptop still sends it to sleep.
 * @param {number} pid - of AuxPilot
 * @returns {Promise<{works: boolean, stop: () => void}>}
 */
function keepAwake(pid, platform = process.platform)
{
	return new Promise((resolve) =>
	{
		const command = getCommand(platform, pid);
		if(!command)
		{
			resolve({ works: false, stop() {} });
			return;
		}
		const child = spawn(command[0], command[1], { stdio: ["pipe", "pipe", "ignore"] });
		const stop = () => { child.stdin.end(); platform === "darwin" && child.kill(); };
		const answer = (works) => { clearTimeout(timer); resolve({ works, stop }); };
		//caffeinate says nothing while it works
		const timer = setTimeout(() => answer(platform === "darwin"), platform === "darwin" ? 500 : 15000);
		child.on("error", () => answer(false));
		child.on("exit", () => answer(false));
		child.stdin.on("error", () => {});
		child.stdout.on("data", (data) => /awake/.test(data) && answer(true));
	});
}

module.exports = { keepAwake, getCommand };
