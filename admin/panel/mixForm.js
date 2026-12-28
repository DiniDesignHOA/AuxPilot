import { element } from "/app/element.js";
import { showDialog } from "/app/dialog.js";
import { later, setTextOf, text } from "/app/texts.js";
import { describeName } from "/admin/panel/overview.js";
import { createIconGrid, createSwatches, describeIcon, labelled } from "/admin/panel/fields.js";

const LEVELS = [10, 5, 0];

const describeLevel = (level) => `${level > 0 ? "+" : level < 0 ? "−" : ""}${Math.abs(level)} dB`;

/**
 * All settings of a mix but its channels. Every change applies at once.
 * @param {(request: object) => Promise<boolean>} change
 */
export function createMixForm(change)
{
	let mix = null, mixes = [];

	const set = (field, value) => change({ action: "set", mix: mix.number, field, value, before: mix[field] });

	/** nobody loses the mix because of a wrong tap */
	function setReleased(value)
	{
		const { number, devices, isReleased } = mix;
		if(value || !isReleased || devices === 0)
		{
			set("isReleased", value);
			return;
		}
		showDialog({
			title: later("mixes.closeTitle", { name: describeName(mix) }),
			content: [later("mixes.losingHere", { count: devices })],
			buttons: [{ label: later("app.cancel"), primary: true }, {
				label: later("mixes.close"),
				action: () => change({ action: "set", mix: number, field: "isReleased", value: false, before: true, affected: devices })
			}]
		});
	}

	/** buttons of which one is chosen */
	function createChoice(field, options, choose = (value) => set(field, value))
	{
		const buttons = options.map(([key, value]) => ({ value, button: element("button", { className: "control", textContent: later(key), onclick: () => choose(value) }) }));
		return {
			element: element("div", { className: "choice" }, ...buttons.map(({ button }) => button)),
			buttons,
			update: () => buttons.forEach(({ button, value }) => button.setAttribute("aria-pressed", mix[field] === value))
		};
	}

	//the name is saved when leaving the field. Until then nobody else overwrites it
	const name = element("input", { type: "text", maxLength: 40, autocomplete: "off", spellcheck: false });
	let edited = null;
	name.addEventListener("focus", () => { edited = { mix: mix.number, before: mix.ownName }; });
	name.addEventListener("keydown", (event) =>
	{
		if(event.key === "Escape")
		{
			name.value = mix.name;
		}
		if(event.key === "Enter" || event.key === "Escape")
		{
			name.blur();
		}
	});
	name.addEventListener("blur", finishName);
	const saveName = (number, value, before) => change({ action: "set", mix: number, field: "name", value, before });

	function finishName()
	{
		if(!edited)
		{
			return;
		}
		const { mix: number, before } = edited;
		edited = null;
		const shown = mixes.find((other) => other.number === number);
		const value = name.value.trim();
		//unchanged, or the name on the desk without an own one
		if(shown && value !== (before || shown.deskName))
		{
			saveName(number, value, before);
		}
		showName();
	}

	const deskName = element("span");
	const resetName = element("button", { className: "control", textContent: later("mixes.resetName"), onclick: () => saveName(mix.number, "", mix.ownName) });
	const keepName = element("button", { className: "control", textContent: later("mixes.keepName"), onclick: () => saveName(mix.number, mix.ownName, mix.ownName) });
	const nameState = element("div", { className: "nameState" }, deskName, resetName, keepName);

	function showName()
	{
		if(!edited)
		{
			name.value = mix.name;
		}
		const isOutdated = mix.ownName !== "" && mix.namedFor !== mix.deskName;
		nameState.classList.toggle("outdated", isOutdated);
		deskName.textContent = isOutdated ? text("mixes.renamed", { name: mix.deskName, before: mix.namedFor }) : text("mixes.onDesk", { name: mix.deskName });
		resetName.hidden = mix.ownName === "";
		keepName.hidden = !isOutdated;
	}

	const type = createChoice("type", [["app.types.in-ear", "in-ear"], ["app.types.wedge", "wedge"]]);
	const sound = createChoice("isMono", [["app.stereo", false], ["app.mono", true]]);
	const release = createChoice("isReleased", [["mixes.open", true], ["mixes.locked", false]], setReleased);
	const monoHint = element("p", { className: "muted", textContent: later("mixes.monoHint") });

	const maxLevel = element("select", { label: later("mixes.maxLevel"), onchange: () => set("maxLevel", Number(maxLevel.value)) });
	function showMaxLevel()
	{
		const levels = [...new Set([...LEVELS, mix.maxLevel])].sort((a, b) => b - a);
		if(maxLevel.levels !== levels.join())
		{
			maxLevel.levels = levels.join();
			maxLevel.replaceChildren(...levels.map((level) => element("option", { value: level, textContent: describeLevel(level) })));
		}
		if(document.activeElement !== maxLevel || Number(maxLevel.value) !== mix.maxLevel)
		{
			maxLevel.value = mix.maxLevel;
		}
	}

	/** the places of two neighbours are swapped */
	function move(direction)
	{
		const at = mixes.indexOf(mix);
		const pair = direction < 0 ? [mixes[at - 1], mix] : [mix, mixes[at + 1]];
		change({ action: "swap", mixes: pair.map((other) => other.number) });
	}
	const [up, down] = [["↑", "mixes.up", -1], ["↓", "mixes.down", 1]].map(([textContent, label, direction]) =>
		element("button", { className: "control square", textContent, label: later(label), onclick: () => move(direction) }));

	const colours = createSwatches((value) => set("colour", value));

	const iconImage = element("img", { alt: "", width: 28, height: 28 });
	const iconText = element("span");
	const icons = createIconGrid(pickIcon);
	const noIcon = element("button", { className: "control", textContent: later("mixes.noIcon"), onclick: () => pickIcon("") });
	const iconPicker = element("div", { className: "iconPicker", hidden: true }, noIcon, icons.element);
	const iconButton = element("button", { className: "control iconButton", onclick: toggleIcons }, iconImage, iconText);

	function toggleIcons()
	{
		iconPicker.hidden = !iconPicker.hidden;
		iconButton.setAttribute("aria-expanded", !iconPicker.hidden);
		icons.load();
	}

	function pickIcon(icon)
	{
		toggleIcons();
		set("icon", icon);
	}

	function showIcon()
	{
		iconImage.hidden = !mix.icon;
		if(mix.icon && iconImage.getAttribute("src") !== mix.icon)
		{
			iconImage.src = mix.icon;
		}
		iconText.textContent = mix.icon ? "" : text("mixes.none");
		setTextOf(iconButton, "aria-label", mix.icon ? text("mixes.iconLabel", { name: describeIcon(mix.icon) }) : text("mixes.iconLabelNone"));
		noIcon.setAttribute("aria-pressed", !mix.icon);
		icons.update(mix.icon);
	}

	const nameField = element("label", { className: "field nameField" }, element("div", { textContent: later("mixes.name") }), name);

	return {
		element: element("div", { className: "mixForm" },
			element("div", { className: "fields" },
				element("div", { className: "nameGroup" }, nameField, nameState),
				labelled(later("mixes.type"), type.element),
				labelled(later("mixes.sound"), sound.element),
				labelled(later("mixes.access"), release.element),
				labelled(later("mixes.maxLevel"), maxLevel),
				labelled(later("mixes.order"), element("div", { className: "choice" }, up, down)),
				labelled(later("mixes.colour"), colours.element),
				labelled(later("mixes.icon"), iconButton)
			),
			monoHint, iconPicker
		),

		update(next, all)
		{
			const isOther = mix?.number !== next.number;
			if(isOther && edited)
			{
				finishName();
			}
			mix = next;
			mixes = all;
			if(isOther)
			{
				iconPicker.hidden = true;
				iconButton.setAttribute("aria-expanded", false);
			}
			showName();
			[type, sound, release].forEach((choice) => choice.update());
			sound.buttons[0].button.disabled = !mix.isDeskStereo;
			monoHint.hidden = mix.isDeskStereo;
			showMaxLevel();
			up.disabled = mixes[0] === mix;
			down.disabled = mixes.at(-1) === mix;
			colours.update(mix.colour);
			showIcon();
		}
	};
}
