"use strict";

const crypto = require("crypto");
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");
const { fillPage, text } = require("./texts.js");

const HELP_PAGE = path.join(__dirname, "..", "admin", "noPassword.html");

/**
 * Compare two secrets without revealing through timing where they differ.
 */
function safeEqual(a, b)
{
	const bufA = Buffer.from(a), bufB = Buffer.from(b);
	return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Whether a request comes from our own pages. Browsers name the website a request comes
 * from, so other websites can't use a device in this network to control webmixer.
 * Programs that aren't browsers send no origin.
 * @param {import('http').IncomingMessage} req
 */
function isSameOrigin(req)
{
	const origin = req.headers.origin;
	if(origin === undefined)
	{
		return true;
	}
	try
	{
		return new URL(origin).host === req.headers.host;
	}
	catch(e)
	{
		return false;
	}
}

/**
 * Whether a request comes from the computer webmixer is running on. Only the connection itself
 * counts. Nobody else can use one of our own addresses for it, because the answers wouldn't arrive.
 *
 * What a device tells about itself (Host, X-Forwarded-For) never lets anyone in. It only keeps out:
 * - a website that pretends to be this computer with its own name (DNS rebinding)
 * - devices behind a proxy on this computer
 * @param {import('http').IncomingMessage} req
 */
function isFromServer(req)
{
	const clean = (address) => String(address ?? "").replace(/^::ffff:/i, "");
	const remote = clean(req.socket?.remoteAddress);
	if(!net.isIP(remote) || !(remote === "::1" || remote.startsWith("127.") || remote === clean(req.socket.localAddress)))
	{
		return false;
	}
	if(["x-forwarded-for", "x-real-ip", "forwarded", "via"].some((name) => req.headers[name] !== undefined))
	{
		return false;
	}
	const [, host] = /^(\[[^\]]*\]|[^:]*)(?::\d+)?$/.exec(req.headers.host ?? "") ?? [];
	return host !== undefined && (host.toLowerCase() === "localhost" || net.isIP(host.replace(/^\[|\]$/g, "")) !== 0);
}

/**
 * Protects the admin area with HTTP Basic Auth. If ADMIN_PASSWORD is not set, it only opens on the
 * computer webmixer is running on. Other devices get a page that explains how to set it.
 *
 * Browsers can't be relied on to send Basic Auth when opening a WebSocket. The admin page
 * therefore requests the token through a protected route and passes it on when connecting.
 * @param {NodeJS.ProcessEnv} env
 * @param {object} options
 * @param {() => string} [options.getLocalURL] - where the admin area opens on this computer
 * @param {string} [options.system] - version of the operating system. Docker Desktop and WSL run webmixer
 *   in a virtual machine and pass connections on, so other devices may look like this computer
 */
function createAdminAuth(env = process.env, { getLocalURL = () => "http://localhost/admin", system = os.release() } = {})
{
	const isInVirtualMachine = /linuxkit|microsoft/i.test(system);
	const mayEnterWithoutPassword = (req) => !isInVirtualMachine && isFromServer(req);
	const expectedPass = env.ADMIN_PASSWORD;
	const expectedUser = env.ADMIN_USER || "admin";

	const readHelpPage = () => fillPage(fs.readFileSync(HELP_PAGE, "utf-8")).replace("{localURL}", getLocalURL());

	const token = crypto.randomBytes(32).toString("hex");

	function requireAdminAuth(req, res, next)
	{
		if(!expectedPass)
		{
			if(mayEnterWithoutPassword(req))
			{
				return next();
			}
			return res.status(403).send(readHelpPage());
		}

		const header = req.headers.authorization || "";
		const [scheme, encoded] = header.split(" ");
		let user = "", pass = "";
		if(scheme === "Basic" && encoded)
		{
			const decoded = Buffer.from(encoded, "base64").toString("utf-8");
			const sep = decoded.indexOf(":");
			user = decoded.slice(0, sep);
			pass = decoded.slice(sep + 1);
		}

		const userOk = safeEqual(user, expectedUser);
		const passOk = safeEqual(pass, expectedPass);

		if(!userOk || !passOk)
		{
			res.set("WWW-Authenticate", "Basic realm=\"Admin\"");
			return res.status(401).send(text("server.login"));
		}

		next();
	}

	return {
		middleware: requireAdminAuth,
		passwordSet: Boolean(expectedPass),
		token,
		readHelpPage,
		opensOnServer: !isInVirtualMachine,
		isValidToken: (candidate) => typeof candidate === "string" && safeEqual(candidate, token),
		/** whether a WebSocket of the admin area may be opened. Its token is passed on as protocol */
		mayConnect(req)
		{
			return this.isValidToken(req.headers["sec-websocket-protocol"]) && (this.passwordSet || mayEnterWithoutPassword(req));
		}
	};
}

module.exports = { createAdminAuth, isSameOrigin, isFromServer };
