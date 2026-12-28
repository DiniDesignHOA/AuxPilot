import { element } from "./element.js";
import { showDialog } from "./dialog.js";
import { later } from "./texts.js";
import { isScreenHintSeen, setScreenHintSeen } from "./memory.js";

/**
 * Without HTTPS a page can't keep the screen on, so ask once to do it on the device.
 */
export function showScreenHintOnce()
{
	if(isScreenHintSeen())
	{
		return;
	}
	showDialog({
		title: later("app.screen.title"),
		content: [
			later("app.screen.text"),
			element("p", { className: "detail", textContent: later("app.screen.apple") }),
			element("p", { className: "detail", textContent: later("app.screen.android") })
		],
		buttons: [{ label: later("app.screen.ok"), primary: true, action: setScreenHintSeen }]
	});
}
