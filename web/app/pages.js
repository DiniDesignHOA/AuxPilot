import { OTHERS, suggestGroups } from "./suggest.js";
import { nameOfGroup } from "./texts.js";

/** the section titles of the admin area. A title that is used again belongs to the same group */
function titledGroups(channels)
{
	const groups = new Map();
	for(const channel of channels)
	{
		const name = channel.group || OTHERS;
		groups.set(name, [...groups.get(name) ?? [], channel]);
	}
	//the server knows which titles come from a suggestion
	return [...groups].map(([name, members]) => ({ name, isSuggested: members.some(({ group, isGroupSuggested }) => !group || isGroupSuggested === true), channels: members }));
}

/** in the order musicians see them */
export const sort = (channels) => [...channels].sort((a, b) => a.order - b.order || a.channel - b.channel);

/** The groups of the admin area, or suggestions as long as there are none */
export function groupChannels(channels)
{
	const sorted = sort(channels);
	return sorted.some(({ group }) => group) ? titledGroups(sorted) : suggestGroups(sorted);
}

/**
 * Spread the channels of a mix over pages. Every group gets a button, big groups several.
 * Without titles from the admin area, groups are suggested by the names of the channels.
 * @param {Array<{channel: number, order: number, group: string, label: string}>} channels
 * @param {number} pageSize
 * @returns {Array<{name: string, channels: Array<object>}>} the names follow the language. A single page has no name, because it needs no button
 */
export function buildPages(channels, pageSize)
{
	const sorted = sort(channels);
	if(sorted.length <= pageSize)
	{
		return sorted.length ? [{ name: "", channels: sorted }] : [];
	}

	const groups = groupChannels(sorted);
	const isUnnamed = groups.length === 1 && groups[0].name === OTHERS;
	return groups.flatMap((group) =>
	{
		const count = Math.ceil(group.channels.length / pageSize);
		return Array.from({ length: count }, (_, i) =>
		{
			const part = group.channels.slice(i * pageSize, (i + 1) * pageSize);
			const first = i * pageSize + 1;
			const numbers = part.length > 1 ? `${first}–${first + part.length - 1}` : `${first}`;
			return {
				get name() { return isUnnamed ? numbers : count > 1 ? `${nameOfGroup(group)} ${i + 1}` : nameOfGroup(group); },
				channels: part
			};
		});
	});
}
