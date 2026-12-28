/**
 * Turn a colour from the admin area into one from the palette of this interface:
 * the same hue, but always light enough for dark text and gentle in the dark.
 * @param {string} hex - for example "#993333"
 */
export function tileColour(hex)
{
	const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex);
	if(!match)
	{
		return "#C5CCD2";
	}
	const [r, g, b] = match.slice(1).map((part) => parseInt(part, 16) / 255);
	const max = Math.max(r, g, b), range = max - Math.min(r, g, b);
	if(range < 0.06)
	{
		return "#C5CCD2";
	}
	const sector = max === r ? ((g - b) / range + 6) % 6 : max === g ? (b - r) / range + 2 : (r - g) / range + 4;
	return `hsl(${Math.round(sector * 60)}, 70%, 70%)`;
}
