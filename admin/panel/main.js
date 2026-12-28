import { element, setText } from "/app/element.js";
import { getLanguage, later, onLanguage, readTexts, setLanguage } from "/app/texts.js";
import { showToast } from "/app/toast.js";
import { checkVersion } from "/app/version.js";
import { createLanguageChoice } from "/admin/panel/language.js";
import { createAllMixes } from "/admin/panel/allMixes.js";
import { createChannels } from "/admin/panel/channels.js";
import { createMixes } from "/admin/panel/mixes.js";
import { createOverview } from "/admin/panel/overview.js";
import { createPresets } from "/admin/panel/presets.js";
import { createMissingNotice, createSettings } from "/admin/panel/settings.js";
import { sendChange, watchServer } from "/admin/panel/server.js";

readTexts();

const byId = (id) => document.getElementById(id);

let page = null, pageName = null;
let overview = null;

/** Show the page named in the address, for example #mixes/3 */
function openPage()
{
	const [name, number] = location.hash.slice(1).split("/");
	if(name === pageName && page.pick)
	{
		page.pick(Number(number)); //the same page with another mix
		update();
		return;
	}
	page?.close?.();
	pageName = name;
	page = name === "mixes" ? createMixes((request) => change("mixes", request), Number(number)) :
		name === "channels" ? createChannels((request) => change("channels", request)) :
			name === "presets" ? createPresets((request) => send("presets", request)) :
				name === "settings" ? createSettings((request) => send("settings", request)) :
					name === "all-mixes" ? createAllMixes(Number(number)) : createOverview();
	byId("app").classList.toggle("wide", page.isWide === true);
	const current = ["all-mixes", "mixes", "channels", "presets", "settings"].includes(name) ? name : "overview";
	for(const link of byId("menu").querySelectorAll("a"))
	{
		if(link.hash === `#${current}`)
		{
			link.setAttribute("aria-current", "page");
		}
		else
		{
			link.removeAttribute("aria-current");
		}
	}
	byId("page").replaceChildren(page.element);
	window.scrollTo(0, 0);
	update();
}

function update()
{
	//nothing is known yet, so nothing is shown
	byId("page").hidden = !overview;
	if(overview)
	{
		page.update(overview);
	}
}

function showDeskState(state, text)
{
	byId("deskState").className = state;
	setText(byId("deskState").querySelector(".text"), text);
}

/** @param {string} name - of its texts */
const notice = (name, isUrgent, values, ...more) => element("section", { className: isUrgent ? "notice urgent" : "notice" },
	element("h2", { textContent: later(`panel.notices.${name}.title`, values) }), element("p", { textContent: later(`panel.notices.${name}.text`, values) }), ...more);

/** also here, so whoever opens the admin area for the first time finds it */
const languages = createLanguageChoice((request) => send("settings", request));
byId("deskState").before(languages.element);

let lastNotices = "";

/** Everything the admin should know, on every page */
function showNotices({ problems, missingCards, desk, passwordSet, mixes, unconfirmed })
{
	const key = JSON.stringify([getLanguage(), problems, missingCards, desk, unconfirmed, passwordSet, mixes.length > 0, mixes.some((mix) => mix.isReleased)]);
	if(key === lastNotices)
	{
		return;
	}
	lastNotices = key;
	const link = (href, name) => element("p", {}, element("a", { href, textContent: later(`panel.${name}`) }));
	byId("notices").replaceChildren(
		...problems.map((problem) => element("section", { className: "notice urgent" }, element("h2", { textContent: later("panel.notices.problem") }), element("p", { textContent: problem }))),
		...missingCards.map(({ purpose, name }) => notice(purpose === "musicians" ? "musiciansNetwork" : "consoleNetwork", true, { name }, link("#settings", "toSettings"))),
		...(desk === "missing" && unconfirmed ? [createMissingNotice(unconfirmed, (request) => send("settings", request))] : []),
		...(desk === "missing" && !unconfirmed ? [notice("missing", true, {}, link("#settings", "toSettings"))] : []),
		...(desk === "unset" ? [notice("unset", true, {}, link("#settings", "toSettings"))] : []),
		...(passwordSet ? [] : [notice("password", false, {}, link("/admin/password", "toPassword"))]),
		...(mixes.length && !mixes.some((mix) => mix.isReleased) ? [notice("noMix", false, {}, link("#mixes", "toMixes"))] : [])
	);
}

function showLost(reason)
{
	const lost = byId("lost");
	lost.hidden = !reason;
	byId("page").hidden = byId("notices").hidden = Boolean(reason);
	if(reason)
	{
		setText(lost.querySelector("h1"), later(`panel.lost.${reason}.title`));
		setText(lost.querySelector("p"), later(`panel.lost.${reason}.text`));
		showDeskState("missing", later("panel.unknown"));
	}
}

byId("lost").querySelector("button").onclick = () => location.reload();
/** texts that don't follow the language by themselves. The page isn't made again, so nothing that is being entered or moved gets lost */
onLanguage(() => page.translate?.());

window.addEventListener("hashchange", openPage);
openPage();

/**
 * Make a change. The answer always tells the new state, also when somebody else was faster.
 * @returns {Promise<{status: number, content: object}|null>} null without an answer
 */
async function send(what, request)
{
	const answer = await sendChange(what, request);
	if(answer?.content?.overview)
	{
		onOverview(answer.content.overview);
	}
	//the page asks what to do with a preset that exists already
	if(answer?.status !== 200 && !answer?.content?.existing)
	{
		showToast(answer?.content?.message ?? later("panel.noAnswer"));
	}
	return answer;
}

/** @returns {Promise<boolean>} whether the change was made */
const change = async (what, request) => (await send(what, request))?.status === 200;

function onOverview(next)
{
	if(next.revision < overview?.revision)
	{
		return; //it was on its way while something was changed
	}
	const version = checkVersion(next.version);
	if(version !== "ok")
	{
		showLost(version === "restartServer" ? "version" : null);
		return;
	}
	overview = next;
	setLanguage(next.language);
	languages.update();
	showLost(null);
	showDeskState(next.desk, next.isSimulator && next.desk === "ready" ? later("panel.simulator") : later(`overview.desk.${next.desk}`));
	showNotices(next);
	update();
}

watchServer(onOverview, showLost);
