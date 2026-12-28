import { setText } from "./element.js";
import { later } from "./texts.js";
import { isInstallHintHidden, hideInstallHint } from "./memory.js";

const page = document.documentElement;
const request = page.requestFullscreen ?? page.webkitRequestFullscreen;
const exit = document.exitFullscreen ?? document.webkitExitFullscreen;
const current = () => document.fullscreenElement ?? document.webkitFullscreenElement ?? null;

/** opened with the symbol on the home screen, there is no address bar */
const isApp = () => navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;

/** An iPad says that it is a Mac, but no Mac has a touch screen */
const isApple = () => /iPhone|iPod|iPad/.test(navigator.userAgent) || /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;

/**
 * Get rid of the address bar: on iPhone and iPad with a hint how to put the page on the home screen,
 * elsewhere with a button if the browser allows it. An iPad could do full screen, but a swipe ends it.
 */
export function setUpFullScreen()
{
	const button = document.getElementById("fullScreen");
	const hint = document.getElementById("installHint");
	const isTouch = navigator.maxTouchPoints > 0;
	const canFill = isTouch && !isApple() && Boolean(request) && (document.fullscreenEnabled ?? document.webkitFullscreenEnabled) === true;

	button.hidden = isApp() || !canFill;
	hint.hidden = isApp() || !isApple() || isInstallHintHidden();
	document.getElementById("closeInstallHint").addEventListener("click", () =>
	{
		hideInstallHint();
		hint.hidden = true;
	});

	const update = () => { setText(button, later(current() ? "app.fullScreen.end" : "app.fullScreen.start")); };
	button.addEventListener("click", () => Promise.resolve(current() ? exit.call(document) : request.call(page)).catch(() => {}));
	document.addEventListener("fullscreenchange", update);
	document.addEventListener("webkitfullscreenchange", update);
	update();
}
