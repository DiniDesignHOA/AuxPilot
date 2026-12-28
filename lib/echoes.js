"use strict";

/** after this time a report is not on its way any more */
const WAIT = 1000;

/** the SD12 reports a panorama of 0.1 as 0.09999999. The steps of the faders are far bigger than this */
const TOLERANCE = 0.0001;

/**
 * A desk may report every change back, also to who has made it. The SD12 needs about 30 ms for that. When
 * a fader is moving, the next value is already on its way then, so the report is older than what we know.
 * @param {object} options
 * @param {(address: string) => void} options.ask - ask the desk for a value
 * @param {number} [options.wait]
 */
function createEchoes({ ask, wait = WAIT })
{
	/** @type {Map<string, {sent: Array<{value: number, at: number}>, timer: NodeJS.Timeout|null, isMoved: boolean}>} what hasn't been reported back */
	const open = new Map();

	function forget(address)
	{
		clearTimeout(open.get(address)?.timer);
		open.delete(address);
	}

	return {
		/** A value goes to the desk */
		wrote(address, value)
		{
			const entry = open.get(address) ?? { sent: [], timer: null, isMoved: false };
			const now = Date.now();
			//not every desk reports back
			entry.sent = entry.sent.filter(({ at }) => now - at < wait);
			entry.sent.push({ value, at: now });
			open.set(address, entry);
		},

		/**
		 * The desk has sent a value
		 * @returns {boolean} true when it is the report of a change that has been replaced since, or may have been
		 */
		isOutdated(address, value)
		{
			const entry = open.get(address);
			if(!entry)
			{
				return false;
			}
			entry.sent = entry.sent.filter(({ at }) => Date.now() - at < wait);
			const place = entry.sent.findIndex((sent) => Math.abs(sent.value - value) < TOLERANCE);
			if(place >= 0)
			{
				entry.sent.splice(0, place + 1);
			}
			if(entry.sent.length === 0)
			{
				const { isMoved } = entry;
				forget(address);
				if(isMoved && place >= 0)
				{
					//our last value and the one from the desk have met on the way, only the desk knows which one counts
					ask(address);
					return true;
				}
				return false;
			}
			if(place < 0)
			{
				entry.isMoved = true;
				return false; //somebody has moved it on the desk
			}
			//should the last report never come, nobody would know what the desk has
			clearTimeout(entry.timer);
			entry.timer = setTimeout(() =>
			{
				forget(address);
				ask(address);
			}, wait);
			return true;
		},

		clear()
		{
			[...open.keys()].forEach(forget);
		}
	};
}

module.exports = { createEchoes };
