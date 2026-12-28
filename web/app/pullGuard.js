/** whether something under the finger can still scroll in this direction */
function canScroll(node, isDown)
{
	for(; node && node !== document.body; node = node.parentElement)
	{
		const room = node.scrollHeight - node.clientHeight;
		if(room > 0 && /auto|scroll/.test(getComputedStyle(node).overflowY) && (isDown ? node.scrollTop > 0 : node.scrollTop < room))
		{
			return true;
		}
	}
	return false;
}

/**
 * Pulling the page down would load it again. overscroll-behavior isn't enough in Safari, so the
 * movement itself is stopped. Faders, stage and buttons use pointer events and don't notice it.
 * @param {() => boolean} isActive
 */
export function preventPull(isActive)
{
	const starts = new Map();
	document.addEventListener("touchstart", (event) =>
	{
		for(const { identifier, clientY } of event.changedTouches)
		{
			starts.set(identifier, clientY);
		}
	}, { passive: true });
	document.addEventListener("touchmove", (event) =>
	{
		const [touch] = event.changedTouches;
		if(event.cancelable && isActive() && !canScroll(event.target, touch.clientY > starts.get(touch.identifier)))
		{
			event.preventDefault();
		}
	}, { passive: false });
	for(const type of ["touchend", "touchcancel"])
	{
		document.addEventListener(type, (event) => [...event.changedTouches].forEach(({ identifier }) => starts.delete(identifier)), { passive: true });
	}
}
