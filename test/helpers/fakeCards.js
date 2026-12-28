"use strict";

/** Loaded into the server before everything else: its network cards are what the file in FAKE_CARDS says right now */
const fs = require("node:fs");
const os = require("node:os");

os.networkInterfaces = () => Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(process.env.FAKE_CARDS, "utf-8")))
	.map(([name, address]) => [name, [{ family: "IPv4", internal: false, address }]]));
