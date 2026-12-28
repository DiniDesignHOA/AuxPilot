"use strict";

/**
 * Loaded before webmixer: connections from 127.0.0.2 look like they come from another device
 * in the network, so tests don't need one. 192.0.2.7 is reserved for documentation.
 */

const { Server } = require("node:net");

const { emit } = Server.prototype;
Server.prototype.emit = function(event, socket, ...rest)
{
	if(event === "connection" && socket?.remoteAddress?.endsWith("127.0.0.2"))
	{
		Object.defineProperty(socket, "remoteAddress", { value: "192.0.2.7" });
	}
	return emit.call(this, event, socket, ...rest);
};
