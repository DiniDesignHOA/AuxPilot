/** smallest window side of a tablet. An iPad in split view may be a phone, a phone on its side is never a tablet */
const TABLET_FROM = 600;

const PHONE_CHANNELS = 8;
const TABLET_CHANNELS = 12;

/** a strip is never narrower, plus the line next to it */
const STRIP_WIDTH = 64 + 1;
export const STAGE_WIDTH = 358;
const GAP = 2;

/** upright, faders and stage are below each other. Only a nearly square window is too low for that. */
const STACKED_FROM = 800;

/** a lower phone on its side has no room for faders and the other buttons at the same time */
const LOW_BELOW = 360;

/**
 * Decide how a mix looks like in a window
 * @param {object} options
 * @param {number} options.width
 * @param {number} options.height
 * @param {"faders"|"stage"|"both"} options.view - what the musician has chosen
 * @param {boolean} options.hasStage
 */
export function chooseLayout({ width, height, view, hasStage })
{
	const isPhone = Math.min(width, height) < TABLET_FROM;
	const isLandscape = width > height;
	const shown = !hasStage || (isPhone && view === "both") ? "faders" : view;
	const isStacked = shown === "both" && !isLandscape && height >= STACKED_FROM;
	const room = shown === "both" && !isStacked ? width - STAGE_WIDTH - GAP : width;
	return {
		isPhone,
		isLandscape,
		isVertical: !isPhone || isLandscape,
		isLow: isPhone && isLandscape && height < LOW_BELOW,
		view: shown,
		isStacked,
		pageSize: isPhone ? PHONE_CHANNELS : Math.min(TABLET_CHANNELS, Math.floor((room + 1) / STRIP_WIDTH))
	};
}
