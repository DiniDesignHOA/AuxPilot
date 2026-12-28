"use strict";

/** Loaded before webmixer when it starts without settings: any free port instead of the standard ones */
const dgram = require("node:dgram");
const http = require("node:http");

const listen = http.Server.prototype.listen;
http.Server.prototype.listen = function(port, ...rest)
{
	this.once("listening", () => console.log(`listens on test port ${this.address().port}`));
	return listen.call(this, 0, ...rest);
};
const bind = dgram.Socket.prototype.bind;
dgram.Socket.prototype.bind = function(port, ...rest)
{
	return bind.call(this, 0, ...rest);
};
