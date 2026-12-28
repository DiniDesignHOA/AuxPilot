"use strict";

const MAX_PER_SECOND = 40;
const ANSWER_WITHIN = 1000;

/**
 * All questions to the desk while loading and for whoever opens a mix share one limit per second. Nothing is asked again while its
 * answer may still be on its way, and what the desk has told by itself isn't asked at all.
 * @param {object} options
 * @param {(address: string) => void} options.send - send this question
 * @param {number} [options.perSecond]
 * @param {number} [options.within] - after this time an answer is considered lost
 */
function createQuestions({ send, perSecond = MAX_PER_SECOND, within = ANSWER_WITHIN })
{
	const pause = 1000 / perSecond;
	/** what will be asked, in this order */
	const waiting = new Set();
	/** what somebody is waiting for, comes first: group => addresses. The groups take turns */
	const first = new Map();
	/** what has been asked => when its answer is considered lost */
	const open = new Map();
	let next = 0, timer = null;

	const isOpen = (address) => open.get(address) > Date.now();

	const isFirst = (address) => [...first.values()].some((group) => group.has(address));

	function remove(address)
	{
		waiting.delete(address);
		for(const [name, group] of first)
		{
			group.delete(address);
			group.size === 0 && first.delete(name);
		}
	}

	/** somebody gets a turn */
	function took()
	{
		//timers are late. A little of that is made up for, but never more than two questions at once
		next = Math.max(next, Date.now() - pause) + pause;
	}

	function getNext()
	{
		for(const [name, group] of first)
		{
			//to the end, the next one is for another group
			first.delete(name);
			first.set(name, group);
			return group.values().next().value;
		}
		return waiting.values().next().value;
	}

	function run()
	{
		timer = null;
		while(waiting.size + first.size > 0 && next <= Date.now())
		{
			const address = getNext();
			remove(address);
			open.set(address, Date.now() + within);
			took();
			send(address);
		}
		if(waiting.size + first.size > 0)
		{
			timer = setTimeout(run, Math.max(1, next - Date.now()));
		}
	}

	return {
		/**
		 * Ask for a value as soon as it is its turn
		 * @returns {boolean} false when it will be asked anyway or its answer is on its way
		 */
		ask(address)
		{
			if(waiting.has(address) || isFirst(address) || isOpen(address))
			{
				return false;
			}
			waiting.add(address);
			timer ?? run();
			return true;
		},

		/**
		 * Somebody is waiting for this one, so it comes before all others
		 * @param {string} address
		 * @param {any} [group] - for example the mix. Groups take turns, so nobody has to wait for all of the others
		 * @returns {boolean} false when it is going to be asked first already or its answer is on its way
		 */
		askFirst(address, group)
		{
			if(isFirst(address) || isOpen(address))
			{
				return false;
			}
			waiting.delete(address);
			first.has(group) ? first.get(group).add(address) : first.set(group, new Set([address]));
			timer ?? run();
			return true;
		},

		isIdle: () => waiting.size + first.size === 0,

		/** Whether a question from elsewhere has its turn now. Timers are not exact, so a little early is fine */
		isFree: () => first.size === 0 && next <= Date.now() + 2,

		/** A question from elsewhere has been sent, it counts for the limit */
		took,

		/** The desk has told this value */
		answered(address)
		{
			remove(address);
			open.delete(address);
		},

		/** Don't ask what nobody is waiting for any more */
		drop: (isObsolete) => [...waiting, ...[...first.values()].flatMap((group) => [...group])].filter(isObsolete).forEach(remove),

		clear()
		{
			clearTimeout(timer);
			timer = null;
			waiting.clear();
			first.clear();
			open.clear();
		}
	};
}

module.exports = { createQuestions };
