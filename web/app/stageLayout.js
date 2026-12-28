import { OFF_ZONE, isOff, toPosition } from "./scale.js";

const TILE = { width: 76, height: 48 };
export const MARGIN_X = 40;
const MIN_WIDTH = 44;

const TRAY_LABEL = 18;
const TRAY_ROW = 48;
const TRAY_GAP = 4;
const TRAY_TILE_HEIGHT = 44;
const TRAY_MIN_WIDTH = 56;

/** how many rows the tray needs, so that its tiles stay big enough */
export const trayRows = (width, count) => count * TRAY_MIN_WIDTH > width ? 2 : 1;

/** the measures of the stage in px */
export function measure(width, height, rows)
{
	const trayHeight = TRAY_LABEL + rows * TRAY_ROW;
	const top = trayHeight + TILE.height / 2;
	const scale = (height - TILE.height / 2 - top) / (1 - OFF_ZONE);
	return {
		trayHeight,
		panWidth: width - 2 * MARGIN_X,
		/** px for the whole scale of a level */
		scale,
		toY: (position) => top + (Math.max(position, OFF_ZONE) - OFF_ZONE) * scale
	};
}

/** without the panorama of a stereo mix there is no place, too */
const isKnown = ({ level, pan }, isStereo) => level !== undefined && (!isStereo || pan !== undefined);

/**
 * Find the place of one tile outside of the tray. It doesn't depend on the values of the others.
 * @param {object} stage - see layoutStage()
 * @param {{level: number, pan: number}} channel
 * @param {number} index - of the channel on its page
 * @param {number} count - channels on the page
 */
export function placeOnStage({ width, height, rows, isStereo }, channel, index, count)
{
	if(!isKnown(channel, isStereo))
	{
		return null;
	}
	const { panWidth, trayHeight, toY } = measure(width, height, rows);
	//without a panorama the tiles can be narrow, so that all names stay readable
	const tileWidth = isStereo ? TILE.width : Math.min(TILE.width, Math.max(MIN_WIDTH, width / count - 2));
	const spread = count > 1 ? index / (count - 1) : 0.5;
	return {
		x: isStereo ? MARGIN_X + channel.pan * panWidth : tileWidth / 2 + 1 + spread * (width - tileWidth - 2),
		y: isOff(channel.level) ? trayHeight / 2 : toY(toPosition(channel.level)),
		width: tileWidth,
		height: TILE.height,
		isInTray: false
	};
}

/**
 * Find the place of every tile. Channels that are off are side by side in the tray at the top.
 * @param {object} stage
 * @param {number} stage.width
 * @param {number} stage.height
 * @param {number} stage.rows - rows of the tray
 * @param {boolean} stage.isStereo - in mono the tiles are spread, just to see them all
 * @param {Array<{level: number, pan: number, isHeld: boolean, isFromTray: boolean}>} channels - all channels of the page
 * @returns {Array<{x: number, y: number, width: number, height: number, isInTray: boolean}|null>} null for unknown values
 */
export function layoutStage({ width, height, rows, isStereo }, channels)
{
	//a tile that is being pushed up to the edge gets its place in the tray when it is let go
	const isInTray = (channel) => isKnown(channel, isStereo) && isOff(channel.level) && (!channel.isHeld || channel.isFromTray);
	const tray = channels.filter(isInTray);
	const perRow = Math.ceil(tray.length / rows);
	const slotWidth = Math.min(TILE.width, (width - TRAY_GAP * (perRow + 1)) / perRow);

	return channels.map((channel, index) =>
	{
		if(isInTray(channel))
		{
			const slot = tray.indexOf(channel);
			return {
				x: TRAY_GAP + slotWidth / 2 + (slot % perRow) * (slotWidth + TRAY_GAP),
				y: TRAY_LABEL + TRAY_TILE_HEIGHT / 2 + Math.floor(slot / perRow) * TRAY_ROW,
				width: slotWidth,
				height: TRAY_TILE_HEIGHT,
				isInTray: true
			};
		}
		return placeOnStage({ width, height, rows, isStereo }, channel, index, channels.length);
	});
}
