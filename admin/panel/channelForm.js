import { element, setText } from "/app/element.js";
import { showToast } from "/app/toast.js";
import { later, nameOfGroup, text } from "/app/texts.js";
import { moveChannel, moveGroup, moveToGroup, moveToSuggested, newGroupName, planNew, groupsOf, namesOf, renameGroup } from "/admin/panel/arrange.js";
import { createIconGrid, createSwatches, createTextField, labelled } from "/admin/panel/fields.js";

const NO_ICON = "none";

const read = {
	name: ({ ownName }) => ownName,
	colour: ({ colour }) => colour,
	icon: ({ icon, noIcon }) => icon || (noIcon ? NO_ICON : ""),
	stereo: ({ stereoChoice }) => stereoChoice
};

/** what all of them have in common, undefined when they are different */
function common(channels, get)
{
	const values = new Set(channels.map(get));
	return values.size === 1 ? [...values][0] : undefined;
}

/** what the desk says, and what applies when it says nothing */
function describeDeskSound(channels)
{
	const [desk, isStereo] = [common(channels, ({ deskStereo }) => deskStereo), common(channels, ({ stereo }) => stereo)];
	if(desk === undefined)
	{
		return text("channels.sound.deskMixed");
	}
	if(desk === null)
	{
		const isByName = channels.every(({ stereoChoice }) => stereoChoice === null) && isStereo !== undefined;
		return text("channels.sound.deskUnknown") + (isByName ? " " + text(isStereo ? "channels.sound.nameStereo" : "channels.sound.nameMono") : "");
	}
	return text(desk ? "channels.sound.deskStereo" : "channels.sound.deskMono");
}

/**
 * The settings of the selected channels. Only what is tapped changes.
 * @param {(request: object) => Promise<boolean>} change
 * @param {() => void} onClear - select nothing any more
 */
export function createChannelForm(change, onClear)
{
	let all = [], selected = [], arrangement = "";

	const numbers = () => selected.map(({ channel }) => channel);
	const set = (field, value, channels = selected, before = Object.fromEntries(channels.map((channel) => [channel.channel, read[field](channel)]))) =>
		change({ action: "set", channels: channels.map(({ channel }) => channel), field, value, before });
	const arrange = (request) => request && change({ action: "arrange", arrangement, ...request });

	/** a label that tells when the selected channels are different */
	function createField(label, ...content)
	{
		const mixed = element("span", { className: "mixed", textContent: later("channels.mixed"), hidden: true });
		const field = labelled(later(label), ...content);
		field.children[0].append(" ", mixed);
		return { element: field, setMixed: (isMixed) => { mixed.hidden = !isMixed; } };
	}

	const createButton = (label, onclick) => element("button", { className: "control", textContent: later(label), onclick });
	const createArrow = (textContent, label, onclick) =>
		element("button", { className: "control square", textContent, label: later(label), onclick });
	const press = (button, isPressed) => button.setAttribute("aria-pressed", isPressed);

	const title = element("h2");

	const name = createTextField(40, (channel, value, before) =>
	{
		change({ action: "set", channels: [channel], field: "name", value, before: { [channel]: before } });
	});
	const deskName = element("span");
	const resetName = createButton("channels.resetName", () => set("name", ""));
	const nameField = element("div", {}, element("label", { className: "field" }, element("div", { textContent: later("channels.name") }), name.input),
		element("div", { className: "nameState" }, deskName, resetName));

	const outdatedText = element("p");
	const outdated = element("div", { className: "nameState outdated" }, outdatedText,
		createButton("channels.outdated.keep", () => keep(outdatedNumbers())),
		createButton("channels.outdated.renew", () => renew(outdatedNumbers())));
	const outdatedNumbers = () => selected.filter(({ isOutdated }) => isOutdated).map(({ channel }) => channel);
	const keep = (channels) => change({ action: "keep", channels, names: namesOf(all, channels) });
	const renew = (channels) => change({ action: "auto", revision, arrangement, ...planNew(all, channels) });
	let revision = 0;

	const mono = createButton("app.mono", () => set("stereo", false));
	const stereo = createButton("app.stereo", () => set("stereo", true));
	const asDesk = createButton("channels.sound.asDesk", () => set("stereo", null));
	const deskSound = element("div", { className: "deskSound" });
	const sound = createField("channels.sound.title", element("div", { className: "choice" }, asDesk, mono, stereo), deskSound);

	const back = createArrow("←", "channels.back", () => arrange(moveChannel(all, numbers()[0], -1)));
	const forward = createArrow("→", "channels.forward", () => arrange(moveChannel(all, numbers()[0], 1)));
	const order = createField("channels.order", element("div", { className: "choice" }, back, forward));

	const autoGroup = createButton("channels.automatic", () => arrange(moveToSuggested(all, numbers())));
	const newGroup = createButton("channels.group.add", async () =>
	{
		//the new group wants its name next
		if(await arrange(moveToGroup(all, numbers(), newGroupName(all))))
		{
			groupName.input.focus();
			groupName.input.select();
		}
	});
	newGroup.classList.add("outlined");
	const groupButtons = element("div", { className: "wrap" });
	const group = createField("channels.group.title", groupButtons);
	const groupName = createTextField(20, (from, value) =>
	{
		//"Vocals" may be the name that is shown for a suggested group, which is saved as "Gesang"
		if(groupsOf(all).some((other) => other.name !== from && nameOfGroup(other) === value))
		{
			showToast(later("channels.group.exists"));
			return;
		}
		const request = value && renameGroup(all, from, value);
		if(request === null)
		{
			showToast(later("channels.group.gone", { name: from }));
			return;
		}
		arrange(request);
	});
	const currentGroup = () => common(selected, ({ channel }) => groupOf.get(channel));
	const groupBack = createArrow("←", "channels.group.back", () => arrange(moveGroup(all, currentGroup(), -1)));
	const groupForward = createArrow("→", "channels.group.forward", () => arrange(moveGroup(all, currentGroup(), 1)));
	const groupField = element("div", { className: "groupField" },
		element("label", { className: "field" }, element("div", { textContent: later("channels.group.name") }), groupName.input), groupBack, groupForward);
	let groupOf = new Map();
	let shownGroups = "";

	const autoColour = createButton("channels.automatic", () => set("colour", ""));
	const swatches = createSwatches((value) => set("colour", value));
	const colour = createField("channels.colour", autoColour, swatches.element);

	const autoIcon = createButton("channels.automatic", () => set("icon", ""));
	const noIcon = createButton("channels.noIcon", () => set("icon", NO_ICON));
	const icons = createIconGrid((value) => set("icon", value));
	const icon = createField("channels.icon", element("div", { className: "wrap" }, autoIcon, noIcon), icons.element);

	function showGroups()
	{
		const groups = groupsOf(all);
		groupOf = new Map(groups.flatMap(({ name: group, channels }) => channels.map((channel) => [channel, group])));
		const names = groups.map(({ name: group }) => group);
		const labels = new Map(groups.map((one) => [one.name, nameOfGroup(one)]));
		const key = JSON.stringify([...labels]);
		if(shownGroups !== key)
		{
			shownGroups = key;
			groupButtons.replaceChildren(autoGroup, ...names.map((group) => element("button", { className: "control", textContent: labels.get(group), onclick: () => arrange(moveToGroup(all, numbers(), group)) })), newGroup);
		}
		const shared = currentGroup();
		const isAuto = selected.every(({ isGroupAuto }) => isGroupAuto);
		press(autoGroup, isAuto);
		names.forEach((group, i) => press(groupButtons.children[i + 1], group === shared));
		group.setMixed(shared === undefined);
		groupField.hidden = shared === undefined;
		if(shared !== undefined)
		{
			groupName.update(shared, labels.get(shared));
			groupBack.disabled = names[0] === shared;
			groupForward.disabled = names.at(-1) === shared;
		}
	}

	function showName()
	{
		const [channel] = selected;
		const isOne = selected.length === 1;
		nameField.hidden = !isOne;
		if(isOne)
		{
			//the name on the desk is shown as long as there is no own one
			name.update(channel.channel, channel.ownName || channel.deskName, channel.ownName);
			setText(deskName, text("channels.onDesk", { name: channel.deskName || text("channels.noName"), number: channel.channel }));
			resetName.hidden = channel.ownName === "";
		}
		else
		{
			name.finish();
		}
		const renamed = selected.filter(({ isOutdated }) => isOutdated);
		outdated.hidden = renamed.length === 0;
		if(renamed.length > 0)
		{
			setText(outdatedText, isOne ? text("channels.outdated.one", { name: channel.deskName, before: channel.namedFor }) : text("channels.outdated.some", { count: renamed.length }));
		}
	}

	return {
		element: element("div", { className: "channelForm" },
			element("div", { className: "formHead" }, title, createButton("channels.clear", onClear)),
			outdated, nameField,
			element("div", { className: "fields" }, sound.element, order.element),
			group.element, groupField, colour.element, icon.element),
		keep, renew,

		/** the next selection starts with what is saved */
		finish()
		{
			name.finish();
			groupName.finish();
		},

		update(overview, nextSelected)
		{
			({ channels: all, arrangement, revision } = overview);
			selected = nextSelected;
			setText(title, text("channels.count", { count: selected.length }));
			showName();

			const isStereo = common(selected, read.stereo);
			press(asDesk, isStereo === null);
			press(mono, isStereo === false);
			press(stereo, isStereo === true);
			sound.setMixed(isStereo === undefined);
			setText(deskSound, describeDeskSound(selected));

			order.element.hidden = selected.length !== 1;
			if(selected.length === 1)
			{
				back.disabled = !moveChannel(all, selected[0].channel, -1);
				forward.disabled = !moveChannel(all, selected[0].channel, 1);
			}

			const currentColour = common(selected, read.colour);
			press(autoColour, currentColour === "");
			swatches.update(currentColour);
			colour.setMixed(currentColour === undefined);

			const currentIcon = common(selected, read.icon);
			press(autoIcon, currentIcon === "");
			press(noIcon, currentIcon === NO_ICON);
			icons.update(currentIcon);
			icons.load();
			icon.setMixed(currentIcon === undefined);
			showGroups();
		}
	};
}
