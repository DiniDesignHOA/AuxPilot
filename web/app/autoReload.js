/**
 * Loading the page again by itself is the only way out when the server answers web requests, but the
 * browser waits for a connection that will never be established (Chrome does so for 4 minutes).
 * It must never become a loop.
 */
const STORED = "monitorpilot.autoReload";
const PAUSE = 30000;
const MAX_FAILED = 2;

/**
 * Whether the page may load itself again now. If so, that is remembered.
 */
export function mayAutoReload()
{
	if(document.visibilityState !== "visible")
	{
		return false;
	}
	try
	{
		const { failed = 0, at = -Infinity } = JSON.parse(sessionStorage.getItem(STORED)) ?? {};
		if(failed >= MAX_FAILED || Math.abs(Date.now() - at) < PAUSE)
		{
			return false;
		}
		sessionStorage.setItem(STORED, JSON.stringify({ failed: failed + 1, at: Date.now() }));
		return true;
	}
	catch(err)
	{
		return false; //without storage it could load itself forever
	}
}

/** The page is connected, so it has helped. The pause stays */
export function autoReloadHelped()
{
	try
	{
		const stored = JSON.parse(sessionStorage.getItem(STORED));
		if(stored?.failed)
		{
			sessionStorage.setItem(STORED, JSON.stringify({ ...stored, failed: 0 }));
		}
	}
	catch(err)
	{
		//then it never loads itself anyway
	}
}
