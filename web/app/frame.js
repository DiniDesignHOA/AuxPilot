/**
 * Draw at most once per frame, however many values arrive meanwhile. Sending never waits for this.
 * @param {(channels: Set<number>) => void} draw - called with everything that has changed
 */
export function createPainter(draw)
{
	let changed = new Set();
	let isWaiting = false;

	function flush()
	{
		isWaiting = false;
		const channels = changed;
		changed = new Set();
		if(channels.size > 0)
		{
			draw(channels);
		}
	}

	return {
		add(channel)
		{
			changed.add(channel);
			if(!isWaiting)
			{
				isWaiting = true;
				requestAnimationFrame(flush);
			}
		},

		/** everything is going to be drawn anyway */
		clear: () => changed.clear()
	};
}
