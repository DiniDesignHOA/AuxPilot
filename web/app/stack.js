/**
 * Tiles on the stage can cover each other. A tile that shows a big enough piece is tapped
 * directly. The others are reached by tapping the tile in front of them again.
 * A tile is {x, y, width, height, z}, x and y are its centre, the highest z is in front.
 */

/** a visible piece has to be at least this wide and high in px to be tapped */
const MIN_VISIBLE = 24;
const STEP = 2;

const overlaps = (a, b) =>
	Math.abs(a.x - b.x) * 2 < a.width + b.width && Math.abs(a.y - b.y) * 2 < a.height + b.height;

/** Whether no piece of a tile is big enough to be tapped */
export function isCovered(tile, tiles)
{
	const above = tiles.filter((other) => other.z > tile.z && overlaps(tile, other));
	if(above.length === 0)
	{
		return false;
	}
	const reachX = (tile.width - MIN_VISIBLE) / 2, reachY = (tile.height - MIN_VISIBLE) / 2;
	for(let x = -reachX; x <= reachX; x += STEP)
	{
		for(let y = -reachY; y <= reachY; y += STEP)
		{
			const piece = { x: tile.x + x, y: tile.y + y, width: MIN_VISIBLE, height: MIN_VISIBLE };
			if(!above.some((other) => overlaps(piece, other)))
			{
				return false;
			}
		}
	}
	return true;
}

/**
 * Find the stacks. Every covered tile belongs to exactly one tile, the one that really hides it.
 * A tile that only touches a stack has nothing to do with it.
 * @returns {Map<object, Array<object>>} tile in front => covered tiles, the next one to show first
 */
export function findStacks(tiles)
{
	const covered = new Set(tiles.filter((tile) => isCovered(tile, tiles)));
	const stacks = new Map();
	for(const tile of [...covered].sort((a, b) => a.z - b.z)) //the one that has been in front the longest time ago
	{
		const rank = (other) => [
			covered.has(other), //can't be tapped itself
			!isCovered(tile, [tile, other]), //hides it only together with others
			Math.hypot(other.x - tile.x, other.y - tile.y),
			-other.z
		];
		const [owner] = tiles
			.filter((other) => other.z > tile.z && overlaps(tile, other))
			.map((other) => ({ other, rank: rank(other) }))
			.sort((a, b) => a.rank.map((value, i) => value - b.rank[i]).find((difference) => difference !== 0) ?? 0);
		stacks.set(owner.other, [...stacks.get(owner.other) ?? [], tile]);
	}
	return stacks;
}
