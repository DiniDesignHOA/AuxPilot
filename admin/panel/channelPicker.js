import { element } from "/app/element.js";
import { buildPages, groupChannels } from "/app/pages.js";
import { lookOf } from "/app/suggest.js";
import { getLanguage, later, nameOfGroup, text } from "/app/texts.js";
import { describeName } from "/admin/panel/overview.js";

/** channels next to each other on an iPad */
const TABLET_PAGE = 12;

/**
 * Which channels a mix sees. Every tap applies at once.
 * @param {(request: object) => Promise<boolean>} change
 * @param {() => void} onCopy - use the same channels for all mixes
 */
export function createChannelPicker(change, onCopy)
{
	let mix = null, channels = [];
	let shown = "";
	let groups = [];

	/** what has been tapped but not answered yet: "mix/channel" => [visible, number of requests] */
	const pending = new Map();
	const key = (channel) => `${mix.number}/${channel}`;
	const isVisible = (channel) => pending.get(key(channel))?.[0] ?? mix.channels.includes(channel);

	const heading = element("h2");
	const container = element("div", { className: "channelGroups" });
	const pages = element("p", { className: "muted" });

	async function setVisible(numbers, visible)
	{
		const keys = numbers.map(key);
		keys.forEach((name) => pending.set(name, [visible, (pending.get(name)?.[1] ?? 0) + 1]));
		show();
		await change({ action: "channels", mix: mix.number, [visible ? "show" : "hide"]: numbers });
		for(const name of keys)
		{
			const [wanted, count] = pending.get(name);
			count > 1 ? pending.set(name, [wanted, count - 1]) : pending.delete(name);
		}
		show();
	}

	const setAll = (visible) => setVisible(channels.map(({ channel }) => channel), visible);

	function build()
	{
		groups = groupChannels(channels).map((group) =>
		{
			const { channels: members } = group;
			const numbers = members.map(({ channel }) => channel);
			const count = element("span", { className: "muted" });
			const title = element("button", { className: "groupName", onclick: () => setVisible(numbers, !numbers.every(isVisible)) }, `${nameOfGroup(group)} `, count);
			const tiles = members.map(({ channel, label, ...rest }) =>
			{
				const tile = element("button", { className: "channelTile", textContent: label || text("channels.unnamed", { number: channel }), title: text("mixes.channelTitle", { number: channel, name: label }), onclick: () => setVisible([channel], !isVisible(channel)) });
				const off = element("span", { className: "sendOff", textContent: later("app.sendOff"), hidden: true });
				tile.append(off);
				tile.style.setProperty("--channel-color", lookOf({ label, ...rest }).colour);
				return { channel, tile, off };
			});
			return { numbers, count, tiles, node: element("section", {}, title, element("div", { className: "channelTiles" }, ...tiles.map(({ tile }) => tile))) };
		});
		container.replaceChildren(...groups.map(({ node }) => node));
	}

	function show()
	{
		const visible = channels.filter(({ channel }) => isVisible(channel));
		heading.textContent = text("mixes.sees", { name: describeName(mix), visible: visible.length, total: channels.length });
		for(const { numbers, count, tiles } of groups)
		{
			count.textContent = text("mixes.some", { visible: numbers.filter(isVisible).length, total: numbers.length });
			tiles.forEach(({ channel, tile, off }) =>
			{
				tile.setAttribute("aria-pressed", isVisible(channel));
				off.hidden = !mix.offChannels.includes(channel);
			});
		}
		const names = buildPages(visible, TABLET_PAGE).map(({ name }) => name);
		pages.textContent = names.length === 0 ? text("mixes.empty") :
			names.length === 1 ? text("mixes.onePage") : text("mixes.pages", { names: names.join(", ") });
	}

	return {
		element: element("div", { className: "channelPicker" },
			element("div", { className: "channelHead" }, heading,
				element("button", { className: "control", textContent: later("mixes.all"), onclick: () => setAll(true) }),
				element("button", { className: "control", textContent: later("mixes.noChannels"), onclick: () => setAll(false) }),
				element("button", { className: "control", textContent: later("mixes.copy.button"), onclick: onCopy })),
			container, pages),

		update(nextMix, nextChannels)
		{
			mix = nextMix;
			channels = nextChannels;
			const next = JSON.stringify([getLanguage(), channels]);
			if(next !== shown)
			{
				shown = next;
				build();
			}
			show();
		}
	};
}
