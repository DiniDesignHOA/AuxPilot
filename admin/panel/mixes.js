import { element } from "/app/element.js";
import { showDialog } from "/app/dialog.js";
import { tileColour } from "/app/colour.js";
import { later, text } from "/app/texts.js";
import { createChannelPicker } from "/admin/panel/channelPicker.js";
import { createMixForm } from "/admin/panel/mixForm.js";
import { describeDevices, describeKind, describeName } from "/admin/panel/overview.js";

const countDevices = (mixes) => mixes.reduce((sum, mix) => sum + mix.devices, 0);

/** everything is locked, released or the other way round with one tap */
const RELEASES = [
	{ release: "all", isReleased: () => true },
	{ release: "none", isReleased: () => false },
	{ release: "invert", isReleased: (mix) => !mix.isReleased }
];

/**
 * The page with the settings of all mixes. It changes in place, so a tap or the keyboard focus never gets lost.
 * @param {(request: object) => Promise<boolean>} change
 * @param {number} number - of the mix to show, otherwise the first one
 */
export function createMixes(change, number)
{
	let overview = null;
	let picked = number;

	const list = element("div", { className: "mixList" });
	const empty = element("p", { className: "muted", textContent: later("mixes.waiting") });
	const form = createMixForm(change);
	const channels = createChannelPicker(change, copyChannels);
	const editor = element("div", { className: "mixEditor" }, form.element, channels.element);
	const side = element("div", { className: "mixSide" },
		element("div", { className: "releaseAll" }, ...RELEASES.map((option) =>
			element("button", { className: "control", textContent: later(`mixes.release.${option.release}`), onclick: () => releaseAll(option) }))),
		list);

	const current = () => overview.mixes.find((mix) => mix.number === picked) ?? overview.mixes[0];

	function releaseAll({ release, isReleased })
	{
		const { mixes, revision } = overview;
		const affected = countDevices(mixes.filter((mix) => mix.isReleased && !isReleased(mix)));
		const send = () => change({ action: "releaseAll", release, revision, affected });
		if(affected === 0)
		{
			send();
			return;
		}
		showDialog({
			title: later(`mixes.releaseTitle.${release}`),
			content: [later("mixes.losing", { count: affected })],
			buttons: [{ label: later("app.cancel"), primary: true }, { label: later(`mixes.release.${release}`), action: send }]
		});
	}

	function copyChannels()
	{
		const { mixes, revision } = overview;
		const source = current();
		const others = mixes.filter((mix) => mix.channels.join() !== source.channels.join());
		const affected = countDevices(others);
		showDialog({
			title: later("mixes.copy.title"),
			content: [
				later("mixes.copy.text", { name: source.name, count: source.channels.length }),
				affected ? later("mixes.copy.affected", { count: affected }) : later("mixes.copy.nobody")
			],
			buttons: [{ label: later("app.cancel"), primary: true }, { label: later("mixes.copy.confirm"), action: () => change({ action: "copyChannels", mix: source.number, revision, affected }) }]
		});
	}

	const createEntry = (mix) => element("a", { className: "mixEntry", href: `#mixes/${mix.number}`, number: mix.number },
		element("span", { className: "colour" }),
		element("span", { className: "texts" }, element("span", { className: "name" }), element("span", { className: "info" })));

	function updateEntry(entry, mix)
	{
		entry.querySelector(".colour").style.background = tileColour(mix.colour);
		entry.querySelector(".name").textContent = describeName(mix);
		entry.querySelector(".info").textContent = [mix.number, ...mix.isReleased ?
			[describeKind(mix), ...mix.devices ? [describeDevices(mix.devices)] : []] : [text("overview.locked")]].join(" · ");
		entry.classList.toggle("closed", !mix.isReleased);
		entry.setAttribute("aria-current", mix === current());
	}

	return {
		element: element("div", { className: "page mixes" }, element("h1", { textContent: later("mixes.title") }), empty, side, editor),
		pick(next)
		{
			if(next)
			{
				picked = next;
			}
		},
		update(next)
		{
			overview = next;
			const { mixes } = overview;
			const hasMixes = mixes.length > 0;
			empty.hidden = hasMixes;
			side.hidden = editor.hidden = !hasMixes;
			if(!hasMixes)
			{
				return;
			}
			picked = current().number; //stays with this mix when the order changes
			if([...list.children].map((entry) => entry.number).join() !== mixes.map((mix) => mix.number).join())
			{
				const entries = new Map([...list.children].map((entry) => [entry.number, entry]));
				list.replaceChildren(...mixes.map((mix) => entries.get(mix.number) ?? createEntry(mix)));
			}
			mixes.forEach((mix, i) => updateEntry(list.children[i], mix));
			form.update(current(), mixes);
			channels.update(current(), overview.channels);
		}
	};
}
