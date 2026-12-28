import { element, setText } from "/app/element.js";
import { showDialog } from "/app/dialog.js";
import { buildPages, groupChannels } from "/app/pages.js";
import { lookOf } from "/app/suggest.js";
import { later, nameOfGroup, text } from "/app/texts.js";
import { showToast } from "/app/toast.js";
import { planAuto } from "/admin/panel/arrange.js";
import { createChannelForm } from "/admin/panel/channelForm.js";

/** channels next to each other on an iPad */
const TABLET_PAGE = 12;

/** renamed channels that are listed one by one */
const MAX_LISTED = 5;

/**
 * The page with the settings of the channels, they are the same for all mixes. It changes in place,
 * so the selection and the keyboard focus never get lost.
 * @param {(request: object) => Promise<boolean>} change
 */
export function createChannels(change)
{
	let overview = null;
	let selected = new Set();
	/** where a range with the shift key starts */
	let anchor = null;
	/** the channels from top to bottom */
	let shownOrder = [];

	const tiles = new Map();
	const sections = new Map();

	const empty = element("p", { className: "muted", textContent: later("channels.waiting") });
	const intro = element("p", { className: "muted", textContent: later("channels.intro") });
	const groups = element("div", { className: "channelGroups" });
	const form = createChannelForm(change, () => select([]));

	const outdatedTitle = element("h2");
	const outdatedList = element("ul");
	const outdated = element("section", { className: "notice", hidden: true }, outdatedTitle, outdatedList,
		element("div", { className: "wrap" },
			element("button", { className: "control", textContent: later("channels.outdated.keep"), onclick: () => form.keep(outdatedNumbers()) }),
			element("button", { className: "control", textContent: later("channels.outdated.renew"), onclick: () => form.renew(outdatedNumbers()) }),
			element("button", { className: "control", textContent: later("channels.outdated.select"), onclick: () => select(outdatedNumbers()) })),
		element("p", { className: "muted", textContent: later("channels.outdated.hint") }));

	const undoText = element("span");
	const undo = element("section", { className: "notice undo", hidden: true }, undoText,
		element("button", { className: "control", textContent: later("channels.undo.button"), onclick: () => change({ action: "undo", id: overview.undo?.id }) }));

	const resetNames = element("button", { className: "control", textContent: later("channels.names.reset"), onclick: askResetNames });
	const nameState = element("p", { className: "muted" });
	const pages = element("div", { className: "wrap" });
	const quick = element("div", { className: "quick" },
		element("h2", { textContent: later("channels.quick") }),
		element("button", { className: "primary", textContent: later("channels.auto"), onclick: askAuto }),
		element("p", { className: "muted", textContent: later("channels.autoHint") }),
		resetNames, nameState,
		element("h2", { textContent: later("channels.buttonsTitle") }), pages);
	const side = element("aside", { className: "channelSide" }, quick, form.element);
	const main = element("div", { className: "channelMain" }, undo, outdated, intro, groups);

	const outdatedNumbers = () => overview.channels.filter(({ isOutdated }) => isOutdated).map(({ channel }) => channel);

	function select(numbers)
	{
		form.finish();
		selected = new Set(numbers);
		if(selected.size === 0)
		{
			anchor = null;
		}
		show();
	}

	function tap(number, isRange)
	{
		if(isRange && shownOrder.includes(anchor))
		{
			const [from, to] = [shownOrder.indexOf(anchor), shownOrder.indexOf(number)].sort((a, b) => a - b);
			select([...selected, ...shownOrder.slice(from, to + 1)]);
			return;
		}
		anchor = number;
		select(selected.has(number) ? [...selected].filter((other) => other !== number) : [...selected, number]);
	}

	function tapGroup(numbers)
	{
		const isComplete = numbers.every((number) => selected.has(number));
		select(isComplete ? [...selected].filter((number) => !numbers.includes(number)) : [...selected, ...numbers]);
	}

	function askAuto()
	{
		const { revision, arrangement, channels } = overview;
		const { all, rest } = planAuto(channels);
		if(all.changed === 0)
		{
			showToast(later("channels.autoDialog.nothing"));
			return;
		}
		const send = ({ request }) => change({ action: "auto", revision, arrangement, ...request });
		showDialog({
			title: later("channels.autoDialog.title"),
			content: [
				() => `${text("channels.autoDialog.all", { count: all.changed })} ${text(all.own === 0 ? "channels.autoDialog.ownNone" : "channels.autoDialog.own", { count: all.own })}`,
				later(rest.changed === 0 ? "channels.autoDialog.restNone" : "channels.autoDialog.rest", { count: rest.changed }),
				later("channels.autoDialog.stays")
			],
			buttons: [{ label: later("app.cancel"), primary: true }, { label: later("channels.autoDialog.onlyRest"), disabled: rest.changed === 0, action: () => send(rest) }, { label: later("channels.autoDialog.everything"), action: () => send(all) }]
		});
	}

	function askResetNames()
	{
		const { revision, channels } = overview;
		const count = channels.filter(({ ownName }) => ownName).length;
		showDialog({
			title: later("channels.names.title"),
			content: [later("channels.names.text", { count })],
			buttons: [{ label: later("app.cancel"), primary: true }, { label: later("channels.names.confirm"), action: () => change({ action: "resetNames", revision }) }]
		});
	}

	function createTile(number)
	{
		const icon = element("img", { alt: "", width: 28, height: 28 });
		const [name, info, warning] = [element("span", { className: "name" }), element("span", { className: "info" }), element("span", { className: "warning" })];
		const tile = element("button", { className: "channelCard", onclick: (event) => tap(number, event.shiftKey) },
			element("span", { className: "symbol" }, icon), element("span", { className: "texts" }, name, info, warning));
		return { tile, icon, name, info, warning };
	}

	function updateTile({ tile, icon, name, info, warning }, channel)
	{
		const look = lookOf(channel);
		tile.style.setProperty("--channel-color", look.colour);
		icon.hidden = !look.icon;
		if(look.icon && icon.getAttribute("src") !== look.icon)
		{
			icon.src = look.icon;
		}
		setText(name, channel.label || text("channels.unnamed", { number: channel.channel }));
		setText(info, `${channel.channel} · ${text(channel.stereo ? "app.stereo" : "app.mono")}`);
		warning.hidden = !channel.isOutdated;
		setText(warning, channel.isOutdated ? text("channels.nowCalled", { name: channel.deskName }) : "");
		tile.setAttribute("aria-pressed", selected.has(channel.channel));
	}

	function createSection()
	{
		const name = element("span"), count = element("span", { className: "muted" });
		const grid = element("div", { className: "channelCards" });
		const section = { numbers: [], name, count, grid };
		section.node = element("section", {}, element("button", { className: "groupName", onclick: () => tapGroup(section.numbers) }, name, " ", count), grid);
		return section;
	}

	/** nodes that are at the right place already aren't touched, so they keep the focus */
	function arrangeNodes(parent, nodes)
	{
		if(nodes.length !== parent.children.length || nodes.some((node, i) => node !== parent.children[i]))
		{
			const focused = document.activeElement;
			parent.replaceChildren(...nodes);
			if(focused && focused !== document.activeElement && parent.contains(focused))
			{
				focused.focus({ preventScroll: true });
			}
		}
	}

	function showOutdated(channels)
	{
		const renamed = channels.filter(({ isOutdated }) => isOutdated);
		outdated.hidden = renamed.length === 0;
		const lines = renamed.slice(0, MAX_LISTED).map(({ channel, namedFor, deskName }) => text("channels.outdated.line", { number: channel, before: namedFor, name: deskName }));
		if(renamed.length > MAX_LISTED)
		{
			lines.push(text("channels.outdated.more", { count: renamed.length - MAX_LISTED }));
		}
		setText(outdatedTitle, text("channels.outdated.title", { count: renamed.length }));
		if([...outdatedList.children].map(({ textContent }) => textContent).join("\n") !== lines.join("\n"))
		{
			outdatedList.replaceChildren(...lines.map((textContent) => element("li", { textContent })));
		}
	}

	function show()
	{
		const { channels, undo: lastChange } = overview;
		const hasChannels = channels.length > 0;
		empty.hidden = hasChannels;
		main.hidden = side.hidden = !hasChannels;
		if(!hasChannels)
		{
			return;
		}
		selected = new Set([...selected].filter((number) => channels.some(({ channel }) => channel === number)));

		const shown = groupChannels(channels);
		shownOrder = shown.flatMap(({ channels: members }) => members.map(({ channel }) => channel));
		for(const group of shown)
		{
			const { name, channels: members } = group;
			if(!sections.has(name))
			{
				sections.set(name, createSection());
			}
			const section = sections.get(name);
			setText(section.name, nameOfGroup(group));
			section.numbers = members.map(({ channel }) => channel);
			const chosen = section.numbers.filter((number) => selected.has(number)).length;
			setText(section.count, chosen ? text("channels.selected", { count: chosen, total: members.length }) : String(members.length));
			arrangeNodes(section.grid, members.map((channel) =>
			{
				if(!tiles.has(channel.channel))
				{
					tiles.set(channel.channel, createTile(channel.channel));
				}
				const tile = tiles.get(channel.channel);
				updateTile(tile, channel);
				return tile.tile;
			}));
		}
		arrangeNodes(groups, shown.map(({ name }) => sections.get(name).node));

		showOutdated(channels);
		undo.hidden = !lastChange;
		setText(undoText, lastChange ? text("channels.undo.text", { name: lastChange.label }) : "");

		quick.hidden = selected.size > 0;
		form.element.hidden = selected.size === 0;
		if(selected.size > 0 !== side.classList.contains("active"))
		{
			side.classList.toggle("active", selected.size > 0);
			side.scrollTop = 0;
		}
		if(selected.size > 0)
		{
			form.update(overview, channels.filter(({ channel }) => selected.has(channel)));
		}
		const ownNames = channels.filter(({ ownName }) => ownName).length;
		resetNames.disabled = ownNames === 0;
		setText(nameState, ownNames === 0 ? text("channels.names.none") : text("channels.names.own", { count: ownNames }));
		const names = buildPages(channels, TABLET_PAGE).map(({ name }) => name || text("channels.onePage"));
		if([...pages.children].map(({ textContent }) => textContent).join("\n") !== names.join("\n"))
		{
			pages.replaceChildren(...names.map((textContent) => element("span", { className: "pageName", textContent })));
		}
	}

	return {
		element: element("div", { className: "page channels" }, element("h1", { textContent: later("channels.title") }), empty, main, side),
		update(next)
		{
			overview = next;
			show();
		}
	};
}
