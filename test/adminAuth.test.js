"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { createAdminAuth, isSameOrigin, isFromServer } = require("../lib/adminAuth.js");

function makeReq(headers = {})
{
	return { headers };
}

function makeRes()
{
	const res = {
		statusCode: null,
		headers: {},
		body: null,
		set(name, value) { this.headers[name] = value; return this; },
		status(code) { this.statusCode = code; return this; },
		send(body) { this.body = body; return this; }
	};
	return res;
}

function basicAuthHeader(user, pass)
{
	return "Basic " + Buffer.from(`${user}:${pass}`).toString("base64");
}

/** a request with this connection */
const from = (remoteAddress, localAddress, headers = { host: "localhost" }) => ({ headers, socket: { remoteAddress, localAddress } });

test("without ADMIN_PASSWORD requests from the server itself get through unauthenticated", () =>
{
	const middleware = createAdminAuth({}, { system: "test" }).middleware;
	const req = from("127.0.0.1", "127.0.0.1");
	const res = makeRes();
	let nextCalled = false;

	middleware(req, res, () => { nextCalled = true; });

	assert.equal(nextCalled, true);
	assert.equal(res.statusCode, null);
});

test("without ADMIN_PASSWORD other devices get a page that explains how to set it, also for Docker", () =>
{
	for(const env of [{}, { ADMIN_PASSWORD: "" }])
	{
		const res = makeRes();
		createAdminAuth(env, { getLocalURL: () => "http://localhost:8080/admin", system: "test" })
			.middleware(from("10.0.0.7", "10.0.0.20"), res, () => assert.fail("let through"));
		assert.equal(res.statusCode, 403);
		for(const text of ["http://localhost:8080/admin", "ADMIN_PASSWORD", "docker compose up -d", "npm start"])
		{
			assert.ok(res.body.includes(text), text);
		}
	}
});

test("only the connection tells whether a request comes from the server, not what a device says", () =>
{
	const local = [["127.0.0.1", "127.0.0.1"], ["127.8.9.1", "127.0.0.1"], ["::1", "::1"], ["::ffff:127.0.0.1", "::ffff:127.0.0.1"], ["10.0.0.20", "::ffff:10.0.0.20"]];
	for(const [remote, own] of local)
	{
		for(const host of ["localhost", "localhost:8080", "LOCALHOST", "127.0.0.1:80", "[::1]:8080", "10.0.0.20"])
		{
			assert.equal(isFromServer(from(remote, own, { host })), true, `${remote} ${host}`);
		}
		//a website with a name that points to this computer, and a proxy on this computer
		for(const headers of [{ host: "evil.example" }, { host: "localhost.evil.example" }, { host: "127.0.0.1.evil.example" }, { host: "localhost@evil.example" }, { host: "" }, {},
			{ host: "localhost", "x-forwarded-for": "10.0.0.7" }, { host: "localhost", forwarded: "for=10.0.0.7" }])
		{
			assert.equal(isFromServer(from(remote, own, headers)), false, JSON.stringify(headers));
		}
	}
	const others = ["10.0.0.7", "::ffff:10.0.0.7", "fe80::1", "0.0.0.0", "", undefined, "1270.0.1", "128.0.0.1"];
	for(const remote of others)
	{
		for(const headers of [{ host: "localhost" }, { host: "127.0.0.1", "x-forwarded-for": "127.0.0.1" }, { host: "localhost", "x-real-ip": "::1", origin: "http://localhost" }])
		{
			assert.equal(isFromServer(from(remote, "10.0.0.20", headers)), false, `${remote} ${JSON.stringify(headers)}`);
		}
	}
	assert.equal(isFromServer({ headers: { host: "localhost" }, socket: {} }), false);
});

test("in the virtual machine of Docker Desktop or WSL nobody counts as the server", () =>
{
	for(const system of ["6.10.14-linuxkit", "5.15.167.4-microsoft-standard-WSL2"])
	{
		const auth = createAdminAuth({}, { system }), res = makeRes();
		auth.middleware(from("127.0.0.1", "127.0.0.1"), res, () => assert.fail("let through"));
		assert.equal(res.statusCode, 403);
		assert.equal(auth.mayConnect(from("127.0.0.1", "127.0.0.1", { host: "localhost", "sec-websocket-protocol": auth.token })), false);
	}
});

test("auth enabled with valid credentials calls next()", () =>
{
	const middleware = createAdminAuth({ ADMIN_PASSWORD: "secret", ADMIN_USER: "admin" }).middleware;
	const req = makeReq({ authorization: basicAuthHeader("admin", "secret") });
	const res = makeRes();
	let nextCalled = false;

	middleware(req, res, () => { nextCalled = true; });

	assert.equal(nextCalled, true);
	assert.equal(res.statusCode, null);
});

test("auth enabled with missing Authorization header returns 401", () =>
{
	const middleware = createAdminAuth({ ADMIN_PASSWORD: "secret" }).middleware;
	const req = makeReq();
	const res = makeRes();
	let nextCalled = false;

	middleware(req, res, () => { nextCalled = true; });

	assert.equal(nextCalled, false);
	assert.equal(res.statusCode, 401);
	assert.match(res.headers["WWW-Authenticate"], /Basic/);
});

test("auth enabled with wrong password returns 401", () =>
{
	const middleware = createAdminAuth({ ADMIN_PASSWORD: "secret", ADMIN_USER: "admin" }).middleware;
	const req = makeReq({ authorization: basicAuthHeader("admin", "wrong") });
	const res = makeRes();
	let nextCalled = false;

	middleware(req, res, () => { nextCalled = true; });

	assert.equal(nextCalled, false);
	assert.equal(res.statusCode, 401);
});

test("auth enabled with wrong user returns 401", () =>
{
	const middleware = createAdminAuth({ ADMIN_PASSWORD: "secret", ADMIN_USER: "admin" }).middleware;
	const req = makeReq({ authorization: basicAuthHeader("someone-else", "secret") });
	const res = makeRes();
	let nextCalled = false;

	middleware(req, res, () => { nextCalled = true; });

	assert.equal(nextCalled, false);
	assert.equal(res.statusCode, 401);
});

test("the same protected middleware instance guards both the admin page and the admin POST action", () =>
{
	// index.js wires this single middleware into both `app.get('/admin', requireAdminAuth, ...)`
	// and `app.post('/admin', requireAdminAuth, ...)` - the middleware itself is method-agnostic,
	// so protecting one call site protects both.
	const middleware = createAdminAuth({ ADMIN_PASSWORD: "secret" }).middleware;

	const getReq = makeReq();
	const getRes = makeRes();
	middleware(getReq, getRes, () => {});
	assert.equal(getRes.statusCode, 401);

	const postReq = makeReq();
	const postRes = makeRes();
	middleware(postReq, postRes, () => {});
	assert.equal(postRes.statusCode, 401);
});

test("only the exact token opens an admin WebSocket", () =>
{
	const { token, isValidToken } = createAdminAuth({});
	assert.equal(isValidToken(token), true);
	for(const wrong of [undefined, "", "x", token.slice(1), token + "x", token.toUpperCase() + " "])
	{
		assert.equal(isValidToken(wrong), false);
	}
	assert.notEqual(createAdminAuth({}).token, token);
});

test("requests from other websites are recognised", () =>
{
	const check = (origin) => isSameOrigin({ headers: { host: "10.0.0.20:8080", origin } });
	assert.equal(check("http://10.0.0.20:8080"), true);
	assert.equal(check(undefined), true); //not a browser
	for(const origin of ["http://evil.example", "http://10.0.0.20", "http://10.0.0.20:8080.evil.example", "null", ""])
	{
		assert.equal(check(origin), false, origin);
	}
});
