const MAX_STEPS = 40;

/**
 * Measures how long it takes until the mix can be used, from loading the page or from losing
 * the connection. Only the simulator mode asks for the result.
 */
export function createTimeline()
{
	let reason = null, startedAt = 0, steps = [];
	const stop = () =>
	{
		const result = reason && { reason, steps };
		reason = null;
		return result;
	};
	const mark = (name, at = performance.now()) => reason && steps.length < MAX_STEPS && steps.push([name, Math.round(at - startedAt)]);

	return {
		/** nothing happens when it is already running, so it covers the whole interruption */
		start(newReason, at = performance.now())
		{
			if(!reason)
			{
				reason = newReason;
				startedAt = at;
				steps = [];
			}
		},
		mark,
		/** end without having reached the goal */
		stop,
		/** @returns {{reason: string, steps: Array<[string, number]>}|null} null when nothing was measured */
		finish()
		{
			//always there, also after many steps
			reason && steps.push(["usable", Math.round(performance.now() - startedAt)]);
			return stop();
		}
	};
}
