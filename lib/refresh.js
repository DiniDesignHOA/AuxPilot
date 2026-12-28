"use strict";

const MAX_PER_SECOND = 40; //questions the desk gets at most
const START_AFTER = 300; //the desk may still be busy with the snapshot, and more may follow quickly
const ANSWER_WITHIN = 1000;
const QUIET_FOR = 1000; //a value that is being moved is read once it has been left alone this long
const FORGET_AFTER = 10000; //no answer takes longer than this
const ATTEMPTS = 2;

/**
 * Reads values from the desk again after a snapshot, because we don't rely on the desk to
 * report everything a snapshot changes. It only asks and never sends a value.
 *
 * An answer can't be told from a change made on the desk, and it may have been sent before the
 * desk got a newer value from us. So when a value was written while a question was open, the
 * next message from the desk is ignored and the value is read again later.
 * @param {object} options
 * @param {number} [options.perSecond] - questions per second, 0 = never read again
 * @param {(address: string) => void} options.ask - ask the desk for a value
 * @param {() => boolean} [options.mayAsk] - false while others ask, together they would ask too much
 * @param {(address: string) => boolean} options.isUrgent - whether somebody is looking at this value
 * @param {(result: {count: number, missing: number, duration: number}) => void} [options.onDone]
 */
function createRefresh({ perSecond = MAX_PER_SECOND, ask, mayAsk = () => true, isUrgent, onDone = () => {} })
{
	let startDelay = null;
	let timer = null;
	let startedAt = 0;
	let count = 0;
	let missing = 0;
	let isRunning = false;

	/** what is still to be read => how often it has been asked for */
	const waiting = new Map();
	/** what has been asked for and not been answered in time yet => {attempts, at} */
	const pending = new Map();
	/** when each question without an answer was asked, also those we don't wait for any more */
	const questions = new Map();
	/** when we last sent a value to the desk */
	const written = new Map();

	function askNext()
	{
		const now = Date.now();
		for(const [address, { attempts, at }] of pending)
		{
			if(now - at < ANSWER_WITHIN)
			{
				continue;
			}
			pending.delete(address);
			if(attempts < ATTEMPTS)
			{
				waiting.set(address, attempts);
			}
			else
			{
				missing++;
			}
		}
		for(const [address, times] of questions)
		{
			if(now - times.at(-1) > FORGET_AFTER)
			{
				questions.delete(address);
			}
		}

		if(waiting.size > 0 && !mayAsk())
		{
			return;
		}
		const ready = [...waiting.keys()].filter((address) => now - (written.get(address) ?? -Infinity) >= QUIET_FOR);
		const address = ready.find(isUrgent) ?? ready[0];
		if(address !== undefined)
		{
			const attempts = waiting.get(address) + 1;
			waiting.delete(address);
			pending.set(address, { attempts, at: now });
			questions.set(address, [...(questions.get(address) ?? []), now]);
			count++;
			ask(address);
		}
		else if(isRunning && waiting.size === 0 && pending.size === 0)
		{
			isRunning = false;
			onDone({ count, missing, duration: now - startedAt });
		}

		//keep watching for late answers after everything is done
		if(!isRunning && questions.size === 0)
		{
			clearInterval(timer);
			timer = null;
			written.clear();
		}
	}

	function startTimer()
	{
		//0 turns off reading after a snapshot, not what is asked for because of a movement
		timer ??= setInterval(askNext, Math.ceil(1000 / (perSecond || MAX_PER_SECOND)));
	}

	function run()
	{
		isRunning = true;
		startTimer();
	}

	/** stop reading. Open questions stay known, their answers may still arrive */
	function cancel()
	{
		clearTimeout(startDelay);
		waiting.clear();
		pending.clear();
		isRunning = false;
	}

	return {
		/**
		 * Read values again. Replaces what is still running.
		 * @param {() => Iterable<string>} list - the addresses, called when reading starts
		 */
		start(list)
		{
			if(perSecond === 0)
			{
				return;
			}
			cancel();
			startDelay = setTimeout(() =>
			{
				startedAt = Date.now();
				count = missing = 0;
				for(const address of list())
				{
					waiting.set(address, 0);
				}
				run();
			}, START_AFTER);
		},

		isReading: () => isRunning,

		/** forget everything, because the values are loaded from scratch */
		stop()
		{
			cancel();
			clearInterval(timer);
			timer = null;
			questions.clear();
			written.clear();
		},

		/** somebody else has asked the desk for a value. That answer may be older than what is sent meanwhile, too */
		asked(address)
		{
			questions.set(address, [...(questions.get(address) ?? []), Date.now()]);
			startTimer();
		},

		/** a value has been sent to the desk */
		wrote(address)
		{
			if(isRunning || questions.size > 0)
			{
				written.set(address, Date.now());
			}
		},

		/**
		 * The desk has sent a value
		 * @returns {boolean} false when it may be older than what we sent to the desk
		 */
		accepts(address)
		{
			const times = questions.get(address);
			if(!times)
			{
				return true;
			}
			const askedAt = times.shift();
			if(times.length === 0)
			{
				questions.delete(address);
			}
			if((written.get(address) ?? -Infinity) < askedAt)
			{
				//an answer to a question from before the last snapshot doesn't count, the value is read again
				if(askedAt >= startedAt)
				{
					waiting.delete(address);
					pending.delete(address);
				}
				return true;
			}
			pending.delete(address);
			waiting.set(address, 0);
			if(!isRunning)
			{
				startedAt = Date.now();
				count = missing = 0;
				run();
			}
			return false;
		}
	};
}

module.exports = { createRefresh, MAX_PER_SECOND };
