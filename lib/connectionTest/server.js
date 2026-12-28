"use strict";

/**
 * A page that loads itself again and again, to find out why connecting takes long on some phones.
 * It only exists in simulator mode. It can only read: neither its connections nor its web requests
 * can open a mix or change anything.
 */

const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const { formatTimeline } = require("../timeline.js");

const PAGE = "/verbindungstest";
const MAX_RESULTS = 100;

/** a run without start data is reported after this time */
const HANGS_AFTER = 15000;

/** a run that is not followed by another one ends after this time */
const RUN_TIMEOUT = 10 * 60 * 1000;

/** a made-up value that changes all the time, to measure how late values arrive */
const TICK = 100;
const KEPT_TICKS = 50;

/**
 * Number and variant of a run, for example 17C. The variants are described in page.js, L is the
 * test after locking the phone.
 */
const parseRun = (text) => /^\d{1,2}[ACDEGLX]$/.test(text) ? text : null;
const queryOf = (req) => new URLSearchParams(req.url.split("?")[1]);
const runOf = (req) => parseRun(queryOf(req).get("run"));

const isTime = (value) => value === null || Number.isFinite(value);
const formatTime = (value) => value === null ? "none" : `${Math.round(value)} ms`;

/** Everything is checked, because it ends up in the log */
function formatResult(result)
{
	const name = parseRun(result?.name), steps = formatTimeline({ reason: "reload", steps: result?.steps });
	const isValid = name && steps && [null, "page", "live"].includes(result.hang) && [result.page, result.live, result.web, result.away].every(isTime);
	return isValid ? `test result ${name}: page ${formatTime(result.page)}, live ${formatTime(result.live)}, web ${formatTime(result.web)}, ` +
		`${result.hang ? `HANGS (${result.hang})` : "ok"}${result.away === null ? "" : `, away ${formatTime(result.away)}`}; ${steps}` : null;
}

function formatDelay(delay)
{
	const isValid = ["web", "live"].every((way) => Array.isArray(delay?.[way]) && delay[way].length === 3 && delay[way].every(Number.isFinite)) && isTime(delay.first);
	const format = ([count, median, longest]) => `${count} values, median ${Math.round(median)} ms, longest ${Math.round(longest)} ms`;
	return isValid ? `test delay: web ${format(delay.web)}, first data after ${formatTime(delay.first)}; live ${format(delay.live)}` : null;
}

/**
 * @param {object} options
 * @param {(text: string) => void} options.log
 * @param {() => string|null} options.renderPage - index.html, null when it doesn't fit to this server
 * @param {() => string} options.renderClassic - the old page
 * @param {() => object|null} options.getConfig - the start data for musicians, null while it isn't loaded
 */
function createConnectionTest({ log, renderPage, renderClassic, getConfig })
{
	/** the current run of every address. Addresses are never logged */
	const runs = new Map();
	/** what is known about a TCP connection, and the open ones of every address */
	const sockets = new WeakMap();
	const open = new Map();

	const ticks = [];
	const listeners = new Set(), waiting = new Set();
	let sequence = 0, ticker = null;

	function startTicking()
	{
		ticker ??= setInterval(() =>
		{
			ticks.push([++sequence, Date.now()]);
			ticks.splice(0, ticks.length - KEPT_TICKS);
			listeners.forEach((listener) => listener(ticks.at(-1)));
			waiting.forEach((answer) => answer());
			waiting.clear();
		}, TICK).unref();
	}

	const since = (run, at = Date.now()) => at - run.startedAt;

	function describeOpen(address)
	{
		const uses = [...open.get(address) ?? []].map(({ use }) => use ?? "without request");
		const counts = [...new Set(uses)].map((use) => `${uses.filter((other) => other === use).length} ${use}`);
		return `open connections: ${counts.join(", ") || "none"}`;
	}

	function finish(address)
	{
		const run = runs.get(address);
		if(run)
		{
			clearTimeout(run.timer);
			clearTimeout(run.hangTimer);
			runs.delete(address);
			const tcp = run.tcp.map(({ at, use, closedAt }) => `${since(run, at)} ${use ?? `without request${closedAt ? ` (closed ${since(run, closedAt)})` : ""}`}`);
			log(`test run ${run.name}: page by ${run.host} on ${run.isNew ? "new" : "kept"} connection; new TCP: ${tcp.join(", ") || "none"}; ${run.events.join(", ") || "no WebSocket request"}; ${describeOpen(address)}`);
		}
	}

	function start(req, name)
	{
		const address = req.socket.remoteAddress;
		finish(address);
		const host = net.isIP(req.headers.host?.replace(/:\d+$/, "")) ? "address" : "name";
		const run = { name, host, startedAt: Date.now(), isNew: sockets.get(req.socket)?.requests === 1, isAnswered: false, tcp: [], events: [] };
		run.timer = setTimeout(() => finish(address), RUN_TIMEOUT).unref();
		run.hangTimer = setTimeout(() => run.isAnswered || log(`test run ${name}: NO START DATA after ${HANGS_AFTER} ms; ${run.events.join(", ") || "no WebSocket request"}; ${describeOpen(address)}`), HANGS_AFTER).unref();
		runs.set(address, run);
	}

	/** requests that belong to an earlier run are marked, they were stuck in the browser */
	function note(req, text)
	{
		const run = runs.get(req.socket.remoteAddress), name = runOf(req);
		if(!run || name.endsWith("L"))
		{
			log(`test ${name}: ${text}`);
			return;
		}
		run.events.push(`${text} ${since(run)}${name === run.name ? "" : ` of run ${name}`}`);
		run.isAnswered ||= text === "answered" && name === run.name;
	}

	const count = (req, use) =>
	{
		const info = sockets.get(req.socket);
		info.requests++;
		info.use = use;
	};

	function watch(server)
	{
		server.on("connection", (socket) =>
		{
			const address = socket.remoteAddress;
			const info = { at: Date.now(), requests: 0, use: null, closedAt: null };
			sockets.set(socket, info);
			runs.get(address)?.tcp.push(info);
			if(!open.has(address))
			{
				open.set(address, new Set());
			}
			open.get(address).add(info);
			socket.on("close", () =>
			{
				info.closedAt = Date.now();
				open.get(address)?.delete(info);
				if(open.get(address)?.size === 0)
				{
					open.delete(address);
				}
			});
		});
		//before the server handles the request
		server.prependListener("request", (req) => count(req, "http"));
		server.prependListener("upgrade", (req) =>
		{
			count(req, "websocket");
			if(runOf(req))
			{
				note(req, "WebSocket request");
			}
		});
	}

	/** the page as it is, with the scripts of the test */
	function render(name)
	{
		const html = renderPage();
		if(!html)
		{
			return null;
		}
		const settings = JSON.stringify({ name: `${os.hostname()}.local` }).replace(/"/g, "&quot;");
		const meta = `<meta name="connection-test" content="${settings}">`;
		const script = `<script type="module" src="${PAGE}/page.js"></script>`;
		return name?.endsWith("G") ?
			renderClassic().replace("<head>", `<head>${meta}<script src="${PAGE}/classic.js"></script>`).replace("</body>", `${script}</body>`) :
			html.replace("<head>", `<head>${meta}`).replace('<script type="module" src="/app/main.js"></script>', script);
	}

	return {
		addRoutes(app)
		{
			const sendFile = (name) => (req, res) => res.set("Cache-Control", "no-cache").type("js").send(fs.readFileSync(path.join(__dirname, name)));

			app.get(PAGE, (req, res) =>
			{
				res.set("Cache-Control", "no-store");
				const name = runOf(req), html = render(name);
				if(!html)
				{
					return res.status(503).type("text").send("Bitte den Server neu starten: Seine Dateien haben sich seit dem Start geändert.");
				}
				if(name)
				{
					start(req, name);
				}
				res.type("html").send(html);
			});
			app.get(`${PAGE}/page.js`, sendFile("page.js"));
			app.get(`${PAGE}/classic.js`, sendFile("classic.js"));
			app.get(`${PAGE}/nudge`, (req, res) =>
			{
				if(runOf(req))
				{
					note(req, "nudge");
				}
				res.set("Cache-Control", "no-store").status(204).end();
			});

			//the start data and then new values, each request waits until there are some
			app.get(`${PAGE}/data`, (req, res) =>
			{
				const received = Date.now();
				const config = getConfig(), after = Number(queryOf(req).get("after") ?? NaN);
				res.set("Cache-Control", "no-store");
				if(!config || !runOf(req) || !Number.isInteger(after))
				{
					return res.status(config ? 400 : 503).end();
				}
				startTicking();
				if(after < 0)
				{
					note(req, "web data");
					return res.json({ config, received, sent: Date.now(), sequence, values: [] });
				}
				const answer = () => res.json({ received, sent: Date.now(), sequence, values: ticks.filter(([number]) => number > after) });
				if(sequence > after)
				{
					return answer();
				}
				waiting.add(answer);
				res.on("close", () => waiting.delete(answer));
			});

			app.post(`${PAGE}/results`, express.json(), (req, res) =>
			{
				finish(req.socket.remoteAddress);
				const { results, delay } = req.body ?? {};
				const lines = Array.isArray(results) && results.length <= MAX_RESULTS ? results.map(formatResult) : [];
				if(delay !== undefined)
				{
					lines.push(formatDelay(delay));
				}
				if(lines.length === 0 || lines.includes(null))
				{
					return res.status(400).end();
				}
				lines.forEach(log);
				res.status(204).end();
			});
		},

		watch,

		/** whether a WebSocket belongs to the test */
		isTest: (req) => runOf(req) !== null,

		/** the start data has been sent */
		answered(req, socket)
		{
			note(req, "answered");
			if(queryOf(req).has("ticks"))
			{
				startTicking();
				const listener = (tick) => socket.send(JSON.stringify({ tick }));
				listeners.add(listener);
				socket.on("close", () => listeners.delete(listener));
			}
		}
	};
}

module.exports = { createConnectionTest };
