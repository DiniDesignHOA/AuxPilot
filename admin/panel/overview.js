import { element, setText } from "/app/element.js";
import { tileColour } from "/app/colour.js";
import { later, text } from "/app/texts.js";

export const describeDevices = (count) => count ? text("overview.devices", { count }) : text("overview.free");

/** "In-Ear, Stereo" */
export const describeKind = ({ type, stereo }) => `${text(`app.types.${type}`)}, ${text(stereo ? "app.stereo" : "app.mono")}`;

export const describeName = ({ number, name }) => name || text("app.unnamedMix", { number });

function createTile(number)
{
	return element("a", { className: "mixTile", href: `#mixes/${number}`, number },
		element("span", { className: "colour" }),
		element("span", { className: "texts" }, element("span", { className: "name" }), element("span", { className: "info" })),
		element("span", { className: "devices" })
	);
}

function updateTile(tile, mix)
{
	const set = (name, content) => setText(tile.querySelector(name), content);
	tile.classList.toggle("closed", !mix.isReleased);
	tile.querySelector(".colour").style.background = tileColour(mix.colour);
	set(".name", describeName(mix));
	set(".info", `${mix.number} · ${mix.isReleased ? describeKind(mix) : text("overview.locked")}`);
	set(".devices", mix.isReleased ? describeDevices(mix.devices) : "");
}

/**
 * The first page. It changes in place, so a tap or the keyboard focus never gets lost.
 */
export function createOverview()
{
	const state = element("p", { className: "muted" });
	const address = element("div", { className: "address" });
	const others = element("div", { className: "muted" });
	const tiles = element("div", { className: "mixTiles" });
	const empty = element("p", { className: "muted" });
	const sendersCount = element("h2"), sendersHint = element("p");
	const senders = element("section", { className: "notice", hidden: true }, sendersCount,
		sendersHint, element("a", { href: "#settings", textContent: later("overview.sendersLink") }));

	return {
		element: element("div", { className: "page" },
			element("header", {}, element("h1", { textContent: later("overview.title") }), state),
			element("section", { className: "card" },
				element("div", {}, element("div", { className: "muted", textContent: later("overview.address") }), address, others),
				element("a", { className: "primary", href: "#all-mixes", textContent: later("overview.openAll") })
			),
			senders, tiles, empty
		),
		update({ desk, devices, addresses: [first, ...rest], isOnlyHere, mixes, senders: count })
		{
			senders.hidden = count === 0;
			sendersCount.textContent = text("overview.senders", { count });
			sendersHint.textContent = text("overview.sendersHint", { count });
			state.textContent = text(`overview.desk.${desk}`) + (desk === "ready" ? `, ${text(devices ? "overview.mixing" : "overview.nobody", { count: devices })}` : "");
			address.textContent = first?.address ?? text("overview.noNetwork");
			address.classList.toggle("missing", !first);
			const show = (card) => card.label ? `${card.label} ${card.address}` : card.address;
			others.textContent = !first ? text("overview.noNetworkHint") :
				isOnlyHere ? text("overview.onlyHere") :
				rest.length ? text("overview.others", { name: first.label, addresses: rest.map(show).join(", ") }) : "";
			empty.textContent = mixes.length ? "" : text(`overview.noMixes.${desk}`);

			if([...tiles.children].map((tile) => tile.number).join() !== mixes.map((mix) => mix.number).join())
			{
				tiles.replaceChildren(...mixes.map((mix) => createTile(mix.number)));
			}
			mixes.forEach((mix, i) => updateTile(tiles.children[i], mix));
		}
	};
}
