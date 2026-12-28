import { text } from "./texts.js";

/**
 * Convert between a level in dB and a position from 0 (off) to 1 (+10 dB).
 * The upper part of the scale gets more room, because that is where musicians mix.
 */

export const OFF = -150;

/** everything up to this position is off */
export const OFF_ZONE = 0.06;
const KEY_STEP = 0.012;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export const isOff = (level) => level <= -90;

/** the smallest step is 0.1 dB */
const round = (level) => Math.round(level * 10) / 10 || 0;

export function toPosition(level)
{
	return isOff(level) ? 0 : clamp(Math.pow(100, (level + 90) / 100) / 100, 0, 1);
}

export function toLevel(position)
{
	return position <= OFF_ZONE ? OFF : round(Math.min(10, Math.log(position * 100) / Math.log(100) * 100 - 90));
}

/**
 * The level after moving away from where a drag has started
 * @param {number} start - the level at the start
 * @param {number} distance - moved distance, 1 is the whole scale
 */
export function dragLevel(start, distance)
{
	const from = toPosition(start);
	const to = clamp(from + distance, 0, 1);
	if(distance === 0 || (distance > 0 && toLevel(to) < start))
	{
		return start; //very quiet levels are inside the off zone, moving up must not turn them off
	}
	return distance < 0 ? Math.min(start, toLevel(to)) : toLevel(to);
}

/**
 * The level after pressing an arrow key
 * @param {number} level
 * @param {1|-1} direction
 * @param {number} [scale] - below 1 for smaller steps
 */
export function stepLevel(level, direction, scale = 1)
{
	const position = toPosition(level);
	return dragLevel(level, direction > 0 ? Math.max(position, OFF_ZONE) + KEY_STEP * scale - position : -KEY_STEP * scale);
}

export function formatLevel(level)
{
	if(level === undefined)
	{
		return "–";
	}
	if(isOff(level))
	{
		return text("app.off");
	}
	const number = Math.abs(round(level)).toFixed(1).replace(".", text("app.decimal"));
	return `${round(level) > 0 ? "+" : round(level) < 0 ? "−" : ""}${number} dB`;
}

/**
 * The level after pressing the button for one dB more or less
 * @param {number} level
 * @param {1|-1} direction
 */
export function nudgeLevel(level, direction)
{
	if(direction > 0)
	{
		return Math.min(10, round(Math.max(level, -41) + 1));
	}
	return level <= -40 ? OFF : round(level - 1);
}

/** The panorama after moving by a distance, 1 is from left to right. The smallest step is 1 %. */
export function dragPan(start, distance)
{
	return distance === 0 ? start : clamp(Math.round((start + distance) * 200) / 200, 0, 1);
}

/** where left and right of a stereo channel are. In the middle it uses the whole width */
export const spreadPan = (pan) => [Math.max(0, 2 * pan - 1), Math.min(1, 2 * pan)];

/**
 * @param {number|undefined} pan
 * @param {boolean} isWide - whether it is a stereo channel
 */
export function formatPan(pan, isWide = false)
{
	if(pan === undefined)
	{
		return "–";
	}
	const percent = Math.round((pan - 0.5) * 200);
	const side = percent === 0 ? "centre" : percent < 0 ? "left" : "right";
	return text(`app.pan.${isWide === true ? `wide${side[0].toUpperCase()}${side.slice(1)}` : side}`, { percent: Math.abs(percent) });
}
