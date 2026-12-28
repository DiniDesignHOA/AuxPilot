import { element, setText } from "/app/element.js";
import { showDialog } from "/app/dialog.js";
import { showToast } from "/app/toast.js";
import { setTextOf, text } from "/app/texts.js";
import { createLanguageChoice } from "/admin/panel/language.js";
import { isReachable, readSettings } from "/admin/panel/server.js";

const MOVE_CHECKS = 10;

const t = (key, values) => text(`settings.${key}`, values);
const l = (key, values) => () => t(key, values);

/** @param {number} port */
const describeUrl = (host, port) => `${location.protocol}//${host}${port === 80 ? "" : `:${port}`}`;

/** The server has another port now, so this page has to move, too. It only does that when somebody answers there */
async function moveTo(port)
{
	const url = describeUrl(location.hostname, port);
	const open = () => { location.href = `${url}/admin#settings`; };
	const state = element("p", { textContent: l("moved.waiting") });
	showDialog({
		title: l("moved.title"),
		content: [l("moved.text"), element("p", { className: "newAddress", textContent: url }), state],
		buttons: [{ label: l("moved.open"), primary: true, action: open }]
	});
	for(let i = 0; i < MOVE_CHECKS; i++)
	{
		if(await isReachable(url))
		{
			open();
			return;
		}
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
	setText(state, l("moved.unreachable"));
	state.className = "misfit";
}

/**
 * Check a change, ask the admin and make it. When nothing is interrupted, there is nothing to ask
 * @param {(request: object) => Promise<{status: number, content: object}|null>} send
 * @param {object} change - {settings} or {restore: true}
 * @param {object} options
 * @param {object} options.seen - the settings the admin has started from
 * @param {{address: string, port: number}} [options.target] - what is restored
 * @param {(content: object) => void} [options.onRefused]
 */
async function confirmChange(send, change, { seen, target, onRefused = () => {} })
{
	const request = { ...change, seen };
	const check = await send({ ...request, action: "check" });
	if(check?.status !== 200)
	{
		onRefused(check?.content);
		return;
	}
	const { devices, reconnect, newWebPort, newNetwork, overview } = check.content;
	const hosts = overview.isOnlyHere || !overview.addresses.length ? [location.hostname] : overview.addresses.map(({ address }) => address.split(":")[0]);
	const isOneNetwork = newNetwork && change.settings?.musiciansNetwork !== "";

	async function save()
	{
		const answer = await send({ ...request, action: "save", devices });
		if(answer?.status === 200)
		{
			newWebPort && moveTo(newWebPort);
		}
		else if(answer?.content?.isOutdated)
		{
			confirmChange(send, change, { seen, target, onRefused });
		}
		else
		{
			onRefused(answer?.content);
		}
	}

	if(!reconnect)
	{
		save();
		return;
	}
	showDialog({
		title: l(target ? "confirm.restoreTitle" : "confirm.title"),
		content: [
			...target ? [l("confirm.restored", target)] : [],
			devices === 0 ? l("confirm.nobody") : l("confirm.devices", { count: devices }),
			l("confirm.interruption"),
			...newWebPort ? [
				element("p", { className: "misfit", textContent: l("confirm.newAddress") }),
				...hosts.map((host) => element("p", { className: "newAddress", textContent: describeUrl(host, newWebPort) })),
				l("confirm.docker", { port: newWebPort }),
				l("confirm.lockedOut", { port: seen.webPort })
			] : [],
			...newNetwork ? [
				element("p", { className: "misfit", textContent: l(isOneNetwork ? "confirm.newNetwork" : "confirm.allNetworks") }),
				...newNetwork.map((card) => element("p", { className: "newAddress", textContent: l("network.card", { name: card.label, address: card.address }) })),
				...isOneNetwork ? [l("confirm.lockedOutNetwork")] : []
			] : []
		],
		buttons: [{ label: l("cancel"), primary: true }, { label: l(target ? "confirm.restore" : "save"), action: save }]
	});
}

/** Shown on every page while the desk doesn't answer with new settings */
export function createMissingNotice({ address, port, previous }, send)
{
	const restore = async () =>
	{
		const now = await readSettings();
		now ? confirmChange(send, { restore: true }, { seen: now.settings, target: previous }) : showToast(l("noAnswer"));
	};
	return element("section", { className: "notice urgent" },
		element("h2", { textContent: l("result.missingTitle") }),
		element("p", { textContent: l("result.missing", { address, port }) }),
		element("p", { textContent: l("result.previous", previous) }),
		element("button", { className: "control restore", textContent: l("result.restore"), onclick: restore }));
}

/** One setting with its hint and, when needed, what is wrong with it */
function createRow(field, label, control, hint)
{
	const error = element("span", { className: "fieldError", id: `error-${field}`, hidden: true });
	control.dataset.field = field;
	control.setAttribute("aria-describedby", error.id);
	return element("label", { className: "settingRow" },
		element("span", { className: "texts" }, element("span", { className: "label", textContent: label }), ...hint ? [element("span", { className: "muted", textContent: hint })] : [], error),
		control);
}

const createInput = (value, properties) => element("input", { type: "text", value, autocomplete: "off", spellcheck: false, ...properties });
const createPort = (value) => createInput(value, { inputMode: "numeric", maxLength: 5, placeholder: l("portHint") });
/** @param {Array<{name: string, label: string, address: string}>} cards - the connected ones. A chosen one stays in the list without a connection */
function createCardChoice(value, cards, disabled)
{
	const options = [element("option", { value: "", textContent: l("network.all") }),
		...cards.map((card) => element("option", { value: card.name, textContent: l("network.card", { name: card.label, address: card.address }) })),
		...!value || cards.some(({ name }) => name === value) ? [] : [element("option", { value, textContent: l("network.isMissing", { name: value }) })]];
	const choice = element("select", { disabled }, ...options);
	choice.value = value;
	return choice;
}
const createCheckbox = (checked) => element("input", { type: "checkbox", checked });

/** a value to read off, not to change */
const createValue = (label, ...values) => element("div", { className: "settingRow" }, element("span", { className: "label", textContent: label }), element("span", { className: "values" }, ...values));

/**
 * The page with the connection to the desk, the ports and other devices
 * @param {(request: object) => Promise<{status: number, content: object}|null>} send
 */
export function createSettings(send)
{
	/** what the server has told, the form started with it */
	let seen = null;
	let controls = {};
	let deviceForms = [];
	let shownRevision = null;
	let isWaiting = false;
	let ownAddresses = [], cards = [], isNetworkFixed = false;

	const saveButton = element("button", { className: "primary", type: "submit" });
	const form = element("form", { className: "settingsForm", noValidate: true, oninput: () => nameButton(), onsubmit: (event) => { event.preventDefault(); save(); } });
	const status = element("p", { className: "notice", hidden: true });
	status.setAttribute("role", "status");
	const changed = element("section", { className: "notice", hidden: true }, element("p", { textContent: l("result.changed") }),
		element("button", { className: "control", type: "button", textContent: l("result.showChanged"), onclick: () => refresh(true) }));
	const password = element("span", { className: "label" });
	const passwordHelp = element("a", { href: "/admin/password", textContent: l("password.help") });

	const read = () => ({
		...Object.fromEntries(Object.entries(controls).map(([field, control]) => [field, control.type === "checkbox" ? control.checked : control.value.trim()])),
		devices: deviceForms.map((device) => device.read())
	});
	/** the settings of the server the way the form contains them */
	const asForm = (settings) => ({
		...settings, ...Object.fromEntries(["deskPort", "webPort", "oscPort", "snapshotReadsPerSecond"].map((field) => [field, String(settings[field])])),
		devices: settings.devices.map((device) => ({ ...device, port: String(device.port) }))
	});
	/** the same as needsReconnect() in index.js. It decides, this is only for the name of the button */
	const nameButton = () =>
	{
		const now = read(), before = asForm(seen);
		setText(saveButton, l(["deskAddress", "deskPort", "webPort", "oscPort", "musiciansNetwork", "consoleNetwork"].some((field) => now[field] !== before[field]) ? "save" : "saveOnly"));
	};
	const isChanged = () => JSON.stringify(Object.entries(read()).sort()) !== JSON.stringify(Object.entries(asForm(seen)).sort());

	async function refresh(isWanted)
	{
		const next = await readSettings();
		if(!next)
		{
			shownRevision = null; //ask again with the next update
			return;
		}
		if(seen && !isWanted && JSON.stringify(next.settings) === JSON.stringify(seen))
		{
			return;
		}
		if(seen && !isWanted && isChanged())
		{
			changed.hidden = false;
			return;
		}
		changed.hidden = true;
		({ settings: seen, ownAddresses, cards, isNetworkFixed } = next);
		show();
	}

	function showErrors(errors = {})
	{
		for(const error of form.querySelectorAll(".fieldError"))
		{
			const message = errors[error.id.slice("error-".length)];
			error.textContent = message ?? "";
			error.hidden = !message;
		}
		for(const control of form.querySelectorAll("[data-field]"))
		{
			control.setAttribute("aria-invalid", String(control.dataset.field in errors));
		}
		form.querySelector("[aria-invalid=true]")?.focus();
	}

	function save()
	{
		const settings = read();
		showErrors();
		confirmChange((request) => send(request).then((answer) =>
		{
			if(request.action === "save" && answer?.status === 200)
			{
				refresh(true);
				if(answer.content.reconnect)
				{
					isWaiting = true;
					window.scrollTo(0, 0); //there it says whether the desk answers
				}
				else
				{
					showToast(l("result.saved"));
				}
			}
			return answer;
		}), { settings }, { seen, onRefused(content)
		{
			showErrors(content?.errors);
			if(content?.isConflict)
			{
				refresh(false);
			}
		} });
	}

	function createDevice({ name, address, port, receives, receivesOwn })
	{
		const fields = { name: createInput(name, { maxLength: 60 }), address: createInput(address), port: createPort(port), receives: createCheckbox(receives), receivesOwn: createCheckbox(receivesOwn) };
		const title = element("h3");
		const remove = element("button", { className: "control", type: "button", textContent: l("devices.remove"), onclick()
		{
			deviceForms = deviceForms.filter((other) => other !== device);
			showDevices();
			form.querySelector(".addDevice").focus();
		} });
		const device = {
			read: () => ({ name: fields.name.value.trim(), address: fields.address.value.trim(), port: fields.port.value.trim(), receives: fields.receives.checked, receivesOwn: fields.receivesOwn.checked }),
			fields, element: null,
			place(i)
			{
				//errors are told by the number of the device
				const rename = () =>
				{
					const shown = fields.name.value.trim() || t("devices.unnamed", { number: i + 1 });
					title.textContent = shown;
					setTextOf(remove, "aria-label", l("devices.removeLabel", { name: shown }));
				};
				fields.name.oninput = rename;
				rename();
				device.translate = rename;
				const row = (field, hint) => createRow(`devices.${i}.${field}`, l(`devices.${field}`), fields[field], hint);
				device.element = element("div", { className: "settingRows device" }, element("div", { className: "settingRow" }, title, remove),
					row("name"), row("address"), row("port"), row("receives", l("devices.receivesHint")), row("receivesOwn", l("devices.receivesOwnHint")));
				return device.element;
			}
		};
		return device;
	}

	const deviceList = element("div", { className: "deviceList" });
	const noDevices = element("span", { className: "muted", textContent: l("devices.none") });
	const deviceHowTo = element("p", { className: "muted" });
	function showDevices()
	{
		deviceList.replaceChildren(...deviceForms.map((device, i) => device.place(i)));
		noDevices.hidden = deviceForms.length > 0;
		deviceHowTo.hidden = deviceForms.length === 0;
	}

	function show()
	{
		controls = {
			deskAddress: createInput(seen.deskAddress, { placeholder: "10.0.0.2" }), deskPort: createPort(seen.deskPort),
			webPort: createPort(seen.webPort), oscPort: createPort(seen.oscPort),
			debug: createCheckbox(seen.debug), snapshotReadsPerSecond: createInput(seen.snapshotReadsPerSecond, { inputMode: "numeric", maxLength: 2 }),
			switchOnSends: createCheckbox(seen.switchOnSends),
			musiciansNetwork: createCardChoice(seen.musiciansNetwork, cards, isNetworkFixed), consoleNetwork: createCardChoice(seen.consoleNetwork, cards, isNetworkFixed)
		};
		const row = (field, label, hint) => createRow(field, l(label), controls[field], hint && l(hint));
		const sendPort = element("strong"), receivePort = element("strong");
		//what has to be entered on the desk follows the fields at once
		const follow = () =>
		{
			sendPort.textContent = controls.oscPort.value.trim();
			receivePort.textContent = controls.deskPort.value.trim();
			setText(deviceHowTo, l("devices.howTo", { address: ownAddresses.join(" / ") || "?", port: sendPort.textContent }));
		};
		controls.oscPort.oninput = controls.deskPort.oninput = follow;
		follow();
		deviceForms = seen.devices.map(createDevice);

		const deviceError = element("p", { className: "fieldError", id: "error-devices", hidden: true });
		form.replaceChildren(
			element("h2", { textContent: l("desk.title") }),
			element("div", { className: "settingRows" }, row("deskAddress", "desk.address"), row("deskPort", "desk.port")),
			element("p", { className: "muted", textContent: l("desk.howTo") }),
			element("div", { className: "settingRows readOnly" },
				createValue(l("desk.ownAddress"), ...ownAddresses.length ? ownAddresses.map((address) => element("strong", { textContent: address })) : [element("span", { textContent: l("desk.noAddress") })]),
				createValue(l("desk.sendPort"), sendPort), createValue(l("desk.receivePort"), receivePort)),
			...ownAddresses.length > 1 ? [element("p", { className: "muted", textContent: l("desk.manyAddresses") })] : [],
			element("h2", { textContent: l("network.title") }),
			...isNetworkFixed ? [element("p", { className: "muted", textContent: l("network.isFixed") })] : [],
			element("div", { className: "settingRows" }, row("musiciansNetwork", "network.musicians", "network.musiciansHint"), row("consoleNetwork", "network.console", "network.consoleHint")),
			element("h2", { textContent: l("server.title") }),
			element("div", { className: "settingRows" }, row("webPort", "server.webPort", "server.webPortHint"), row("oscPort", "server.oscPort", "server.oscPortHint"),
				row("switchOnSends", "server.switchOnSends", "server.switchOnSendsHint"),
				row("snapshotReadsPerSecond", "server.snapshotReads", "server.snapshotReadsHint"), row("debug", "server.debug", "server.debugHint")),
			element("h2", { textContent: l("devices.title") }),
			element("p", { className: "notice", textContent: l("devices.warning") }),
			deviceList, deviceHowTo, deviceError,
			element("div", { className: "settingRow single" }, noDevices, element("button", { className: "control addDevice", type: "button", textContent: l("devices.add"), onclick()
			{
				deviceForms.push(createDevice({ name: "", address: "", port: 9000, receives: true, receivesOwn: false }));
				showDevices();
				deviceForms.at(-1).fields.name.focus();
			} })),
			saveButton
		);
		showDevices();
		nameButton();
	}

	/** it applies at once and on all devices, without the button below */
	const languages = createLanguageChoice(send);

	return {
		element: element("div", { className: "page settings" },
			element("header", {}, element("h1", { textContent: l("title") }), element("p", { className: "muted", textContent: l("intro") })),
			status,
			element("div", { className: "settingRow single" }, element("span", { className: "texts" }, element("span", { className: "label", textContent: l("language.title") }),
				element("span", { className: "muted", textContent: l("language.hint") })), languages.element),
			changed, form,
			element("h2", { textContent: l("password.title") }),
			element("div", { className: "settingRow single" }, element("span", { className: "texts" }, password, element("span", { className: "muted", textContent: l("password.hint") })), passwordHelp),
			element("p", { className: "muted donate" }, element("span", { textContent: l("donate.text") }), " ", element("a", { href: t("donate.url"), target: "_blank", rel: "noreferrer", textContent: l("donate.link") }))),

		/** whatever has been entered stays */
		translate: () => deviceForms.forEach((device) => device.translate()),

		update({ revision, desk, passwordSet })
		{
			languages.update();
			setText(password, l(passwordSet ? "password.isSet" : "password.isMissing"));
			status.hidden = desk !== "searching" || !seen;
			if(!status.hidden)
			{
				setText(status, l("result.searching", { address: seen.deskAddress, port: seen.deskPort }));
			}
			if(isWaiting && ["ready", "missing"].includes(desk))
			{
				isWaiting = false;
				desk === "ready" && showToast(l("result.found"));
			}
			if(revision !== shownRevision)
			{
				shownRevision = revision;
				refresh(false);
			}
		}
	};
}
