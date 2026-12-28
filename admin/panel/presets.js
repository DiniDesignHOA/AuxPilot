import { element } from "/app/element.js";
import { showDialog } from "/app/dialog.js";
import { showToast } from "/app/toast.js";
import { later, text } from "/app/texts.js";
import { inspectPreset, readPresets } from "/admin/panel/server.js";

const MAX_FILE_SIZE = 1024 * 1024;

const t = (key, values) => text(`presets.${key}`, values);
const l = (key, values) => () => t(key, values);

/** "3 mixes and 1 channel", without what there isn't */
function countBoth(mixes, channels)
{
	const [first, second] = [t("mixes", { count: mixes }), t("channels", { count: channels })];
	return !channels ? first : !mixes ? second : t("and", { first, second });
}

function describeDate(savedAt)
{
	const date = new Date(savedAt);
	return !savedAt || Number.isNaN(date.getTime()) ? t("noDate") : date.toLocaleString(t("locale"), { dateStyle: "medium", timeStyle: "short" });
}

/** what is in a preset, in one line */
const describeContent = ({ savedAt, mixes, channels, session }) =>
	[describeDate(savedAt), t("mixes", { count: mixes }), t("channels", { count: channels }), ...session ? [t("session", { name: session })] : []].join(" · ");

/** @param {"Mix"|"Channel"} kind */
const describeOther = (kind) => ({ number, name, deskName }) => deskName !== null ? l(`plan.other${kind}`, { number, name, deskName }) :
	name ? l(`plan.named${kind}Gone`, { number, name }) : l(`plan.${kind.toLowerCase()}Gone`, { number });

/** What the admin should know before loading. The desk decides which mixes and channels there are */
function describePlan({ plan: { mixes, channels, fitsCompletely }, hasNames })
{
	const about = (key, mixCount, channelCount) => () => t(key, { count: mixCount + channelCount, what: countBoth(mixCount, channelCount) });
	const content = [];
	if(!hasNames)
	{
		content.push(l("plan.noNames"), l("plan.replaced"));
	}
	if(!fitsCompletely)
	{
		content.push(
			element("p", { className: "misfit", textContent: about("plan.misfit", mixes.others.length, channels.others.length) }),
			element("ul", { className: "misfits" }, ...[...mixes.others.map(describeOther("Mix")), ...channels.others.map(describeOther("Channel"))].map((textContent) => element("li", { textContent }))),
			mixes.fitting.length + channels.fitting.length === 0 ? l("plan.nothing") : about("plan.fitting", mixes.fitting.length, channels.fitting.length));
	}
	if(mixes.unknown + channels.unknown > 0)
	{
		content.push(about("plan.unknown", mixes.unknown, channels.unknown));
	}
	return content;
}

function describeDevices({ devices, losing })
{
	if(devices === 0)
	{
		return t("devices.nobody");
	}
	const then = losing === 0 ? t("devices.staying", { count: devices }) : losing === devices ? t("devices.allLosing", { count: devices }) : t("devices.someLosing", { count: losing });
	return `${t("devices.mixing", { count: devices })} ${then}`;
}

/**
 * The page with the presets
 * @param {(request: object) => Promise<{status: number, content: object}|null>} send
 */
export function createPresets(send)
{
	let presets = [];
	let shownRevision = null;
	let isReady = false;

	const name = element("input", { placeholder: l("placeholder"), label: l("nameLabel"), maxLength: 60, autocomplete: "off", onkeydown: (event) => event.key === "Enter" && save() });
	const saveButton = element("button", { className: "primary", textContent: l("save"), onclick: save });
	const file = element("input", { type: "file", accept: ".json,application/json", hidden: true, onchange: upload });
	const list = element("div", { className: "presetList" });
	const empty = element("p", { className: "muted", textContent: l("none"), hidden: true });
	const offline = element("p", { className: "muted", textContent: l("waiting"), hidden: true });

	async function refresh()
	{
		const next = await readPresets();
		if(next)
		{
			presets = next;
			show();
		}
		else
		{
			shownRevision = null; //ask again with the next update
		}
	}

	/** @returns {Promise<boolean>} whether it was done. A name that exists already needs a confirmation */
	async function add(request)
	{
		const answer = await send(request);
		const existing = answer?.content?.existing;
		if(existing)
		{
			showDialog({
				title: l("replace.title", { name: existing.name }),
				content: [l(request.action === "save" ? "replace.bySaving" : "replace.byFile")],
				buttons: [{ label: later("app.cancel"), primary: true }, { label: l("replace.confirm"), action: () => add({ ...request, replace: existing.uuid }) }]
			});
			return;
		}
		if(answer?.status === 200)
		{
			showToast(request.action === "save" ? l("saved", { name: request.name }) : l("uploaded"));
			name.value = request.action === "save" ? "" : name.value;
		}
	}

	function save()
	{
		const wanted = name.value.trim();
		if(!wanted)
		{
			showToast(l("nameMissing"));
			name.focus();
			return;
		}
		add({ action: "save", name: wanted });
	}

	async function upload()
	{
		const [chosen] = file.files;
		if(chosen?.size > MAX_FILE_SIZE)
		{
			showToast(l("tooLarge"));
		}
		else if(chosen)
		{
			try
			{
				await add({ action: "upload", text: await chosen.text() });
			}
			catch(err)
			{
				showToast(l("unreadable"));
			}
		}
		file.value = ""; //otherwise the same file can't be chosen again
	}

	async function askLoad(preset)
	{
		const answer = await inspectPreset(preset.uuid);
		if(answer?.status !== 200)
		{
			showToast(answer?.content?.message ?? l("noAnswer"));
			return;
		}
		const seen = answer.content;
		const { plan: { fitsCompletely, mixes, channels }, uuid, key, devices, losing } = seen;
		const isPossible = mixes.fitting.length + channels.fitting.length > 0;
		showDialog({
			title: l("load.title", { name: preset.name }),
			content: [
				element("p", { className: "detail", textContent: () => describeContent(seen) }),
				...describePlan(seen),
				...isPossible ? [() => describeDevices(seen), l("load.safe")] : []
			],
			buttons: [{ label: later("app.cancel"), primary: true }, ...isPossible ? [{
				label: l(fitsCompletely ? "load.button" : "load.onlyFitting"),
				action: async () =>
				{
					if((await send({ action: "load", uuid, key, devices, losing, onlyFitting: !fitsCompletely }))?.status === 200)
					{
						showToast(l("load.done", { name: preset.name }));
					}
				}
			}] : []]
		});
	}

	const askDelete = (preset) => showDialog({
		title: l("remove.title", { name: preset.name }),
		content: [l("remove.text")],
		buttons: [{ label: later("app.cancel"), primary: true }, { label: l("remove.button"), action: async () =>
		{
			if((await send({ action: "delete", uuid: preset.uuid }))?.status === 200)
			{
				showToast(l("remove.done", { name: preset.name }));
			}
		} }]
	});

	function createEntry(preset)
	{
		const label = (action) => l(`${action}.label`, { name: preset.name });
		return element("div", { className: "presetEntry" },
			element("div", { className: "texts" },
				element("div", { className: "name", textContent: preset.name }),
				element("div", { className: "muted", textContent: () => describeContent(preset) }),
				...preset.isAutomatic ? [element("div", { className: "muted", textContent: l("automaticHint") })] :
					preset.hasNames ? [] : [element("div", { className: "muted", textContent: l("noNames") })]),
			element("div", { className: "wrap" },
				element("button", { className: "control load", textContent: l("load.button"), label: label("load"), disabled: !isReady, onclick: () => askLoad(preset) }),
				element("a", { className: "control", textContent: l("download.button"), label: label("download"), href: `/admin/presets/${encodeURIComponent(preset.uuid)}/download`, download: "" }),
				element("button", { className: "control", textContent: l("remove.button"), label: label("remove"), onclick: () => askDelete(preset) })));
	}

	function show()
	{
		//the newest first, the automatic one on top
		const sorted = [...presets].sort((a, b) => b.isAutomatic - a.isAutomatic || String(b.savedAt).localeCompare(String(a.savedAt)));
		list.replaceChildren(...sorted.map(createEntry));
		empty.hidden = presets.length > 0;
	}

	return {
		element: element("div", { className: "page presets" },
			element("header", {}, element("h1", { textContent: l("title") }),
				element("p", { className: "muted", textContent: l("intro") })),
			element("div", { className: "presetNew" }, name, saveButton),
			offline, list, empty,
			element("div", {}, element("button", { className: "control", textContent: l("upload"), onclick: () => file.click() }), file,
				element("p", { className: "muted hint", textContent: l("uploadHint") }))),

		update({ revision, desk })
		{
			const wasReady = isReady;
			isReady = desk === "ready";
			saveButton.disabled = !isReady;
			offline.hidden = isReady;
			if(revision !== shownRevision)
			{
				shownRevision = revision;
				refresh();
			}
			else if(wasReady !== isReady)
			{
				list.querySelectorAll(".load").forEach((button) => { button.disabled = !isReady; });
			}
		}
	};
}
