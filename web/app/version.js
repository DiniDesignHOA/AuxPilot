const RELOADED = "monitorpilot.reloadedFor";

/** the version of the files this page was loaded from, empty when the server is too old to know it */
const pageVersion = () => document.querySelector('meta[name="version"]')?.content || null;

/**
 * Page and server have to come from the same version, otherwise they don't understand each other.
 * An old page is loaded again, once. If that doesn't help, the server is the old one.
 * @param {string|undefined} serverVersion
 * @returns {"ok"|"reloading"|"restartServer"}
 */
export function checkVersion(serverVersion)
{
	const version = pageVersion();
	if(version && version === serverVersion)
	{
		return "ok";
	}
	const attempt = `${version} ${serverVersion}`;
	try
	{
		if(sessionStorage.getItem(RELOADED) !== attempt)
		{
			sessionStorage.setItem(RELOADED, attempt);
			location.reload();
			return "reloading";
		}
	}
	catch(err)
	{
		//without storage it could load itself forever
	}
	return "restartServer";
}
