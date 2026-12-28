/**
 * What this device remembers. Without storage (private browsing) it just forgets.
 */

//the old name of this project stays here, otherwise every device would forget its settings
const MIX = "monitorpilot.mix";
const FIXED_PAN = "monitorpilot.fixedPan";
const SCREEN_HINT = "monitorpilot.screenHintSeen";
const VIEW = "monitorpilot.view";
const INSTALL_HINT = "monitorpilot.installHintHidden";
const MORE = "monitorpilot.more";
const DEVICE = "monitorpilot.device";

function read(key)
{
	try
	{
		return JSON.parse(localStorage.getItem(key));
	}
	catch(err)
	{
		return null;
	}
}

function write(key, value)
{
	try
	{
		localStorage.setItem(key, JSON.stringify(value));
	}
	catch(err)
	{
		//nothing we can do
	}
}

/** the name on the desk says whose mix it is, the admin can show another one */
export const rememberMix = (mix) => write(MIX, mix && { channel: mix.channel, label: mix.deskName });

/**
 * Find the mix this device used last. The name has to match as well, because another
 * session on the desk may use the same aux for somebody else.
 * @param {Array<{channel: number, deskName: string}>} mixes - the released mixes
 */
export function recallMix(mixes)
{
	const stored = read(MIX);
	return mixes.find((mix) => mix.channel === stored?.channel && mix.deskName === stored?.label) ?? null;
}

/**
 * What the open mix looked like, so loading the page again changes nothing.
 * @param {{mix: number, view: string, channel: number, isLocked: boolean}|null} view
 */
export const rememberView = (view) => write(VIEW, view);

/** @param {object} mix */
export function recallView(mix)
{
	const stored = read(VIEW);
	return stored?.mix === mix.channel ? stored : null;
}

/** whether the panorama and all groups are shown on a phone */
export const isMoreShown = () => read(MORE) === true;
export const setMoreShown = (isShown) => write(MORE, isShown);

/** crypto.randomUUID() needs HTTPS */
export const randomName = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");

/** a random name, so the server doesn't take this device for another one after loading the page again */
export function deviceName()
{
	const name = read(DEVICE) ?? randomName();
	write(DEVICE, name);
	return name;
}

export const isInstallHintHidden = () => read(INSTALL_HINT) === true;
export const hideInstallHint = () => write(INSTALL_HINT, true);

export const isScreenHintSeen = () => read(SCREEN_HINT) === true;
export const setScreenHintSeen = () => write(SCREEN_HINT, true);

/** Whether the panorama of a mix is fixed on this device. Like above, number and name have to match. */
export const isPanFixed = (mix) => read(FIXED_PAN)?.[mix.channel] === mix.deskName;

export function setPanFixed(mix, isFixed)
{
	write(FIXED_PAN, { ...read(FIXED_PAN), [mix.channel]: isFixed ? mix.deskName : undefined });
}
