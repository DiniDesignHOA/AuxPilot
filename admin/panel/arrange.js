import { groupChannels, sort } from "/app/pages.js";
import { lookOf, suggestGroups } from "/app/suggest.js";
import { text } from "/app/texts.js";

/**
 * Order and groups of the channels, as they are sent to the server. It checks them, see
 * lib/channelAdmin.js. As long as no group has a title, all of them are suggested by the names.
 * @typedef {{groups: Array<{name: string, channels: Array<number>}>, own: Array<number>, auto: Array<number>, typed?: string}} Arrangement -
 *  "typed" is a name the admin has typed. It is never translated, even when a suggested group is called the same
 */

const numbersOf = (channels) => channels.map(({ channel }) => channel);
const isTitled = (channels) => channels.some(({ group }) => group);

/** The groups the admin sees */
export const groupsOf = (channels) => groupChannels(channels).map(({ name, isSuggested, channels: members }) => ({ name, isSuggested, channels: numbersOf(members) }));

/** "own" is chosen by the admin. The first group with a title makes titles of all suggestions */
const titled = (channels, groups, own = []) => ({
	groups: groups.filter((group) => group.channels.length > 0),
	own,
	auto: isTitled(channels) ? [] : numbersOf(channels).filter((number) => !own.includes(number))
});

/** no titles, so the groups follow the names */
const untitled = (order) => ({ groups: [{ name: "", channels: order }], own: [], auto: [] });

const append = (groups, moved, name) =>
{
	const isThere = (number) => groups.some((group) => group.name === name && group.channels.includes(number));
	const added = moved.filter((number) => !isThere(number));
	const rest = groups.map((group) => ({ ...group, channels: group.channels.filter((number) => !added.includes(number)) }));
	return rest.some((group) => group.name === name) ?
		rest.map((group) => group.name === name ? { name, channels: [...group.channels, ...added] } : group) :
		[...rest, { name, channels: added }];
};

/** Channels come to the end of their new group, in the order they had */
export function moveToGroup(channels, numbers, name)
{
	const moved = numbersOf(sort(channels)).filter((number) => numbers.includes(number));
	return titled(channels, append(groupsOf(channels), moved, name), moved);
}

/** @returns {Map<number, string>} the group every channel would get by its name */
function suggestedNames(channels)
{
	const suggested = new Map();
	const existing = isTitled(channels) ? groupsOf(channels).map(({ name }) => name) : [];
	for(const { name, channels: members } of suggestGroups(sort(channels)))
	{
		for(const channel of members)
		{
			//two groups may share a button only because both are small
			const single = suggestGroups([channel])[0].name;
			suggested.set(channel.channel, !existing.includes(name) && existing.includes(single) ? single : name);
		}
	}
	return suggested;
}

/** Put channels into the groups that fit their names. When nothing else is left, no group needs a title any more */
export function moveToSuggested(channels, numbers)
{
	const order = numbersOf(sort(channels));
	if(!isTitled(channels))
	{
		return untitled(order);
	}
	const names = suggestedNames(channels);
	const moved = order.filter((number) => numbers.includes(number));
	const groups = moved.reduce((list, number) => append(list, [number], names.get(number)), groupsOf(channels)).filter((group) => group.channels.length > 0);
	const isAllAuto = channels.every(({ channel, isGroupAuto }) => isGroupAuto || numbers.includes(channel));
	const suggested = suggestGroups(sort(channels)).map(({ name }) => name);
	return isAllAuto && groups.map(({ name }) => name).join("\n") === suggested.join("\n") ? untitled(groups.flatMap((group) => group.channels)) : { groups, own: [], auto: moved };
}

/** @returns {Arrangement|null} null when somebody else has removed this group */
export function renameGroup(channels, name, next)
{
	const groups = groupsOf(channels);
	const renamed = groups.find((group) => group.name === name);
	return renamed ? { ...titled(channels, groups.map((group) => group === renamed ? { ...group, name: next } : group), renamed.channels), typed: next } : null;
}

const swap = (list, a, b) => list.with(a, list[b]).with(b, list[a]);

/** @returns {Arrangement|null} null at the end of the list */
export function moveGroup(channels, name, direction)
{
	const groups = groupsOf(channels);
	const at = groups.findIndex((group) => group.name === name);
	return groups[at] && groups[at + direction] ? titled(channels, swap(groups, at, at + direction)) : null;
}

/** Swap a channel with its neighbour in the same group */
export function moveChannel(channels, number, direction)
{
	const groups = groupsOf(channels);
	const group = groups.find((candidate) => candidate.channels.includes(number));
	const at = group?.channels.indexOf(number);
	const neighbour = group?.channels[at + direction];
	if(neighbour === undefined)
	{
		return null;
	}
	if(isTitled(channels))
	{
		return titled(channels, groups.map((other) => other === group ? { ...group, channels: swap(group.channels, at, at + direction) } : other));
	}
	const order = numbersOf(sort(channels));
	return untitled(swap(order, order.indexOf(number), order.indexOf(neighbour)));
}

/** "Gruppe 1" or the next number that is free */
export function newGroupName(channels)
{
	const names = groupsOf(channels).map(({ name }) => name);
	let number = 1;
	while(names.includes(text("channels.group.newName", { number })))
	{
		number++;
	}
	return text("channels.group.newName", { number });
}

const isSet = ({ colour, icon, noIcon, isGroupAuto }) => Boolean(colour || icon || noIcon) || !isGroupAuto;

/**
 * What happens when everything follows the names again
 * @returns {{all: {changed: number, own: number, request: object}, rest: {changed: number, request: object}}} "rest" are
 *  only the channels the admin hasn't set. Their colours and symbols follow the names anyway
 */
export function planAuto(channels)
{
	const plain = channels.map((channel) => ({ ...channel, colour: "", icon: "", noIcon: false, group: "" }));
	const describe = (list) => new Map(groupChannels(list).flatMap(({ name, channels: members }) =>
		members.map((channel) => [channel.channel, JSON.stringify([name, lookOf(channel)])])));
	const [before, after] = [describe(channels), describe(plain)];
	const changed = channels.filter(({ channel }) => before.get(channel) !== after.get(channel));

	const names = suggestedNames(channels);
	const rest = channels.filter(({ channel, group, isGroupAuto }) => isTitled(channels) && isGroupAuto && names.get(channel) !== group);
	return {
		all: { changed: changed.length, own: changed.filter(isSet).length, request: { reset: numbersOf(channels), ...untitled(numbersOf(sort(channels))) } },
		rest: { changed: rest.length, request: { reset: [], ...moveToSuggested(channels, numbersOf(rest)) } }
	};
}

/** These channels are used for something else now: forget all their settings */
export function planNew(channels, numbers)
{
	const renamed = channels.map((channel) => numbers.includes(channel.channel) ? { ...channel, label: channel.deskName } : channel);
	return { isNew: true, reset: numbers, names: namesOf(channels, numbers), ...moveToSuggested(renamed, numbers) };
}

/** the names on the desk the admin has seen */
export const namesOf = (channels, numbers) => Object.fromEntries(channels.filter(({ channel }) => numbers.includes(channel)).map(({ channel, deskName }) => [channel, deskName]));
