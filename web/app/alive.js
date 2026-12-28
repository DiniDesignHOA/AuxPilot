/** a request without an answer is given up after this time */
const TIMEOUT = 2000;

/**
 * The request that is still open for each server. There is NEVER more than one: a browser only has 6 connections
 * per server. Requests that pile up while the server hangs would leave none to load the page again.
 * @type {Map<string, {promise: Promise<boolean>, abort: () => void, isNudge: boolean}>}
 */
const open = new Map();

/** The answer is empty: there are no values, no commands and no way to the desk. It must never come from a cache */
function request(origin, isNudge)
{
	const controller = new AbortController();
	const own = { isNudge };
	own.end = () =>
	{
		clearTimeout(timer);
		if(open.get(origin) === own)
		{
			open.delete(origin);
		}
	};
	own.abort = () =>
	{
		own.end();
		controller.abort();
	};
	const timer = setTimeout(own.abort, TIMEOUT);
	own.promise = fetch(`${origin}/alive?${Date.now()}`, { cache: "no-store", signal: controller.signal })
		.then(({ ok }) => ok, () => false)
		.finally(own.end);
	open.set(origin, own);
	return own.promise;
}

/**
 * Ask the server for a sign with a normal web request
 * @param {string} origin
 * @returns {Promise<boolean>} whether the server has answered
 */
export function isAlive(origin)
{
	const current = open.get(origin);
	if(current && !current.isNudge)
	{
		return current.promise;
	}
	stopNudge(origin);
	return request(origin, false);
}

/**
 * The same without waiting for the answer, only to get a connection going. Does nothing while a request is open
 * @returns {Promise<boolean>|undefined} whether the server has answered
 */
export function nudge(origin)
{
	return open.has(origin) ? undefined : request(origin, true);
}

/** Give up an open nudge. This never concerns a connection that is being established */
export function stopNudge(origin)
{
	const current = open.get(origin);
	if(current?.isNudge)
	{
		current.abort();
	}
}
