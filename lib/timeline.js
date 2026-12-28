"use strict";

/**
 * Times measured by a browser until its mix can be used, only for the log of the simulator mode.
 */
const REASONS = ["navigate", "reload", "back_forward", "prerender", "lost", "return"];
const STEPS = ["html", "script", "attempt", "connected", "failed", "lost", "check", "confirmed", "config", "nudge", "usable"];
const MAX_STEPS = 60;

/**
 * Everything is checked, because it comes from a browser and ends up in the log
 * @param {any} timeline
 * @returns {string|null} one line for the log, null when it is not valid
 */
function formatTimeline(timeline)
{
	const isValid = REASONS.includes(timeline?.reason) && Array.isArray(timeline.steps) && timeline.steps.length <= MAX_STEPS &&
		timeline.steps.every((step) => Array.isArray(step) && STEPS.includes(step[0]) && Number.isFinite(step[1]));
	return isValid ? `${timeline.reason}: ${timeline.steps.map(([name, ms]) => `${name} ${Math.round(ms)}`).join(", ")} ms` : null;
}

module.exports = { formatTimeline };
