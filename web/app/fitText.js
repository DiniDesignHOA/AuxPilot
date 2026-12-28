const SMALLEST = 9;

/** below this words are divided, too */
const SMALLEST_WHOLE = 11;

const LINE = 1.2;

/**
 * Lines are counted, because scrollHeight also contains the space a font leaves above and below its letters.
 * That is different for every font, and it isn't known which one the device has.
 */
function countLines(node)
{
	const range = document.createRange();
	range.selectNodeContents(node);
	return new Set([...range.getClientRects()].map(({ bottom }) => Math.round(bottom))).size;
}

/** Every font has other widths, so names have to be measured again when it arrives after them */
export const onFontLoaded = (listener) => document.fonts?.addEventListener("loadingdone", listener);

/** whole words first, then smaller letters only for what is still too long */
const attemptsFrom = (largest) => [
	...Array.from({ length: Math.max(0, largest - SMALLEST_WHOLE + 1) }, (_, i) => ({ size: largest - i, wrap: "normal" })),
	...Array.from({ length: SMALLEST_WHOLE - SMALLEST + 1 }, (_, i) => ({ size: SMALLEST_WHOLE - i, wrap: "anywhere" }))
];

/**
 * Make long names smaller until they fit, instead of cutting them off. They may use several lines.
 * @param {HTMLElement} node - needs a fixed size
 * @param {number} largest - font size in px
 */
export function fitText(node, largest)
{
	for(const { size, wrap } of attemptsFrom(largest))
	{
		const line = Math.ceil(size * LINE);
		Object.assign(node.style, { fontSize: `${size}px`, lineHeight: `${line}px`, overflowWrap: wrap });
		if(!(node.scrollWidth > node.clientWidth || countLines(node) * line > node.clientHeight))
		{
			return;
		}
	}
}
