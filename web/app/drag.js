const START_AFTER = 8; //px, a tap with a shaky finger stays below

/** when it changes, the coordinates of a finger mean something else */
const windowSize = () => `${document.documentElement.clientWidth} x ${document.documentElement.clientHeight}`;

/**
 * Relative dragging: touching only selects, moving far enough starts the change, without a jump.
 * Moving mainly along the other axis of a fader never changes anything, on a phone it scrolls.
 * Every element follows its own finger, so several can be moved at the same time.
 * Turning the device ends the movement, the last value before stays.
 * @param {HTMLElement} target
 * @param {object} options
 * @param {boolean} options.horizontal - only horizontal movements count
 * @param {boolean} options.vertical - only vertical movements count
 * @param {() => boolean} options.onPress - return false to ignore the finger
 * @param {() => void} options.onTap - the finger was lifted without moving
 * @param {() => boolean} options.onStart - return false to ignore the finger
 * @param {(x: number, y: number) => void} options.onMove - distance from the start in px
 * @param {() => void} options.onEnd - only called after onStart
 * @returns {() => void} stop the current drag
 */
export function attachDrag(target, { horizontal, vertical, onPress, onTap, onStart, onMove, onEnd })
{
	let finger = null;

	function stop()
	{
		const isMoving = finger?.isMoving;
		finger = null;
		if(isMoving)
		{
			onEnd();
		}
	}

	function move(event)
	{
		if(event.pointerId !== finger?.id)
		{
			return;
		}
		//a finger can report its new place before the page hears about its new size
		if(finger.windowSize !== windowSize())
		{
			stop();
			return;
		}
		const x = event.clientX - finger.x, y = event.clientY - finger.y;
		const distance = Math.hypot(x, y);
		if(!finger.isMoving && distance >= START_AFTER)
		{
			const isAcross = (horizontal && Math.abs(y) > Math.abs(x)) || (vertical && Math.abs(x) > Math.abs(y));
			if(isAcross || !onStart())
			{
				finger = null;
				return;
			}
			//only the first few px don't count, so a quick finger isn't left behind
			finger.x += x / distance * START_AFTER;
			finger.y += y / distance * START_AFTER;
			finger.isMoving = true;
		}
		if(finger.isMoving)
		{
			onMove(event.clientX - finger.x, event.clientY - finger.y);
		}
	}

	target.addEventListener("pointerdown", (event) =>
	{
		if(!finger && event.button === 0 && onPress())
		{
			finger = { id: event.pointerId, x: event.clientX, y: event.clientY, isMoving: false, windowSize: windowSize() };
			target.setPointerCapture(event.pointerId);
		}
	});
	target.addEventListener("pointermove", move);
	target.addEventListener("pointerup", (event) =>
	{
		move(event);
		if(event.pointerId === finger?.id)
		{
			const isTap = !finger.isMoving;
			stop();
			if(isTap)
			{
				onTap?.();
			}
		}
	});
	for(const type of ["pointercancel", "lostpointercapture"])
	{
		target.addEventListener(type, (event) => event.pointerId === finger?.id && stop());
	}
	return stop;
}
