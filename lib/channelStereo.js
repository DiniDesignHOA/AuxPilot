"use strict";

/** what the desk sends for a stereo input, 1 is mono */
const STEREO = 2;

const getStereoAddress = (channel) => `/Input_Channels/${channel}/Channel_Input/stereo_mode`;

/** Only what can't mean anything else: "Playback LR", "OH L/R", "Keys Stereo". "Keys L" is one side, so it is mono */
const STEREO_NAME = /(?:^|[^a-zäöüß])(?:l ?[/+&-]? ?r|stereo)$/i;

/**
 * Whether an input is stereo: what the admin has chosen, then what the desk says, then what the name suggests
 * @param {{choice: boolean|undefined, desk: number|undefined, name: string}} known
 * @returns {boolean}
 */
const isStereoChannel = ({ choice, desk, name }) => choice ?? (desk === undefined ? STEREO_NAME.test(name.trim()) : desk === STEREO);

module.exports = { STEREO, getStereoAddress, isStereoChannel };
