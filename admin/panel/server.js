const EVERY = 1000;
const TIMEOUT = 4000;

/** one lost answer is nothing to worry about */
const LOST_AFTER = 2;

const sleep = (time) => new Promise((resolve) => setTimeout(resolve, time));

const visible = () => new Promise((resolve) =>
{
	const check = () =>
	{
		if(document.visibilityState === "visible")
		{
			document.removeEventListener("visibilitychange", check);
			resolve();
		}
	};
	document.addEventListener("visibilitychange", check);
	check();
});

/** @returns {Promise<{status: number, content: object|null}|null>} null when there is no answer in time */
async function ask(url, options = {})
{
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), TIMEOUT);
	try
	{
		const response = await fetch(url, { ...options, signal: controller.signal, cache: "no-store" });
		return { status: response.status, content: response.headers.get("Content-Type")?.includes("json") ? await response.json() : null };
	}
	catch(err)
	{
		return null;
	}
	finally
	{
		clearTimeout(timer);
	}
}

/**
 * Wait until the server is back, then load the page again. It may need a password now, and only a
 * page that is being loaded can ask for it in peace. /alive never needs one.
 */
async function reloadWhenBack()
{
	for(;;)
	{
		await visible();
		if((await ask("/alive"))?.status === 204)
		{
			location.reload();
			return;
		}
		await sleep(EVERY);
	}
}

/**
 * Ask the server for its state again and again, never more than one question at a time.
 * @param {(overview: object) => void} onOverview
 * @param {(reason: "offline"|"login") => void} onLost
 */
export async function watchServer(onOverview, onLost)
{
	let failures = 0;
	for(;;)
	{
		await visible();
		const answer = await ask("/admin/overview");
		if(answer?.status === 401 || answer?.status === 403)
		{
			onLost("login");
			return;
		}
		if(answer?.status === 200 && answer.content)
		{
			failures = 0;
			onOverview(answer.content);
		}
		else if(++failures === LOST_AFTER)
		{
			onLost("offline");
			return reloadWhenBack();
		}
		await sleep(EVERY);
	}
}

let last = Promise.resolve();

/**
 * Ask for a change. One after the other, in the order they were made.
 * @param {"mixes"|"channels"|"presets"|"settings"} what
 * @param {object} request - see lib/mixAdmin.js, lib/channelAdmin.js applyPresetChange() and applyConnectionChange() in index.js
 */
export function sendChange(what, request)
{
	const send = () => ask(`/admin/${what}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request) });
	last = last.then(send);
	return last;
}

/** @returns {Promise<string|null>} what the live connection of the admin area needs. Another one after a restart */
export async function readToken()
{
	const answer = await ask("/admin/token");
	return answer?.status === 200 ? answer.content?.token ?? null : null;
}

/** @returns {Promise<Array<object>|null>} */
export async function readPresets()
{
	const answer = await ask("/admin/presets");
	return answer?.status === 200 ? answer.content : null;
}

/** @returns {Promise<{settings: object, previous: object|null, ownAddresses: Array<string>}|null>} see lib/settings.js */
export async function readSettings()
{
	const answer = await ask("/admin/settings");
	return answer?.status === 200 ? answer.content : null;
}

/** Whether a webmixer answers at another address. Browsers only tell that, not what it answers */
export const isReachable = (url) => fetch(`${url}/alive`, { mode: "no-cors", cache: "no-store", signal: AbortSignal.timeout(2000) }).then(() => true, () => false);

/** What loading a preset would do right now */
export const inspectPreset = (uuid) => ask(`/admin/presets/${encodeURIComponent(uuid)}`);

/** @returns {Promise<Array<string>>} the addresses of all symbols */
export async function readIcons()
{
	return (await ask("/admin/icons"))?.content ?? [];
}
