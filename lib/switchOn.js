"use strict";

/** without a report of the desk after this time we ask, and may try again */
const REPORT_WITHIN = 1000;

/** the old interface doesn't tell when a finger lets go, so a pause this long ends a movement there */
const PAUSE = 1000;

/**
 * A send that is off on the desk is turned on when somebody raises its level here. Only the server decides
 * that. Browsers can't ask for it, and nothing ever turns a send off.
 *
 * One movement turns a send on once at most. Whoever turns it off on the desk while a fader is being held
 * wins until the fader is touched again.
 * @param {object} options
 * @param {(address: string) => boolean} options.isOff - whether the desk has told that this send is off
 * @param {(address: string) => void} options.ask - ask the desk for the state of a send
 */
function createSwitchOn({ isOff, ask })
{
	/** the movements of each connection: address of the state => {touch, from, start, wasOff, at} */
	let movements = new WeakMap();
	/** when each send was on for the last time, as a number that goes up with every movement */
	const lastOn = new Map();
	/** what we have turned on and the desk hasn't reported yet => {timer} */
	const sent = new Map();
	let count = 0;

	function forget(address)
	{
		clearTimeout(sent.get(address)?.timer);
		sent.delete(address);
	}

	return {
		/**
		 * A level is about to change. Has to be called for every change, in this order
		 * @param {object} source - the connection
		 * @param {object} change
		 * @param {string} change.address - of the state of this send
		 * @param {number} [change.touch] - the page counts how often a fader was touched
		 * @param {number} change.before
		 * @param {number} change.level
		 * @returns {boolean} whether the send has to be turned on after the level
		 */
		moved(source, { address, touch, before, level })
		{
			const now = Date.now();
			if(!movements.has(source))
			{
				movements.set(source, new Map());
			}
			const own = movements.get(source);
			let movement = own.get(address);
			if(!movement || movement.touch !== touch || (touch === undefined && now - movement.at > PAUSE))
			{
				movement = { touch, from: before, start: ++count, wasOff: isOff(address) };
				own.set(address, movement);
			}
			movement.at = now;
			return movement.wasOff && level > movement.from && isOff(address) && (lastOn.get(address) ?? 0) < movement.start && !sent.has(address);
		},

		/** It has been turned on, now the desk has to confirm it */
		turnedOn(address)
		{
			lastOn.set(address, count);
			forget(address);
			const timer = setTimeout(() =>
			{
				sent.delete(address);
				ask(address);
			}, REPORT_WITHIN);
			sent.set(address, { timer });
		},

		/** The desk has told the state of a send */
		reported(address, value)
		{
			if(value !== 0)
			{
				lastOn.set(address, count);
				forget(address);
			}
		},

		clear()
		{
			[...sent.keys()].forEach(forget);
			lastOn.clear();
			movements = new WeakMap();
		}
	};
}

module.exports = { createSwitchOn };
