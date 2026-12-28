/**
 * Suggestions by the name of a channel, in German and English. What the admin has set always wins.
 */

const ORANGE = "#E3AC62", TURQUOISE = "#72CFC4", BLUE = "#6FBDE8", VIOLET = "#BFA6F0";
const PINK = "#F2909D", YELLOW = "#E6D768", GREEN = "#86CB97", GREY = "#C5CCD2";

/** these names are saved, so they stay the same in every language. See nameOfGroup() in texts.js */
const DRUMS = "Drums", STRINGS = "Bass + Gitarre", KEYS = "Keys + Bläser", VOCALS = "Gesang", TRACKS = "Zuspieler";
const VOCALS_AND_TRACKS = "Gesang + Zuspieler";
export const OTHERS = "Weitere";
const GROUPS = [DRUMS, STRINGS, KEYS, VOCALS, VOCALS_AND_TRACKS, TRACKS, OTHERS];

/** vocals and tracks share a button when they fit on a page of a tablet, also on a phone */
const TABLET_PAGE = 12;

/** parts of a word, or with "=" in front only a whole word. Older iPads don't know lookbehind */
const rule = (words, ...suggestion) =>
{
	const parts = words.split(" ").map((word) => word.replace("_", "[ -]?"));
	const whole = parts.filter((part) => part.startsWith("=")).map((part) => part.slice(1));
	const patterns = parts.filter((part) => !part.startsWith("="));
	if(whole.length)
	{
		patterns.push(`(?:^|[^a-zäöüß])(?:${whole.join("|")})(?![a-zäöüß])`);
	}
	return [new RegExp(patterns.join("|"), "i"), ...suggestion];
};

/** the first match wins, so what a channel is for comes before the instrument: "Gtr Vox" is a voice */
const RULES = [
	rule("klick click metronom", TRACKS, GREY, "metronome"),
	rule("talkback talk_back regie guide moderat sprecher speech announce narrator ansage erzähler =tb =cue =cues =host", TRACKS, GREY, "sprechen"),
	rule("chor choir backing_vo background_vo =bv =bvs =bgv", VOCALS, PINK, "chor"),
	rule("gesang vocal stimme singer sänger =vox =voc =vocs =lead_vo[a-z]*", VOCALS, PINK, "microphone"),
	rule("kick bass_drum =bd", DRUMS, ORANGE, "bassdrum"),
	rule("snare =sn =sd", DRUMS, ORANGE, "snare-drum"),
	rule("hi_hat =hh =hat", DRUMS, ORANGE, "hihat"),
	rule("floor_tom rack_tom stand_tom =tom =toms", DRUMS, ORANGE, "tom"),
	rule("overhead over_head crash cymbal becken =ride =oh =ohs", DRUMS, ORANGE, "cymbals"),
	rule("vibraphon marimba", DRUMS, ORANGE, "vibraphone"),
	rule("xylophon glockenspiel", DRUMS, ORANGE, "xylophone"),
	rule("perc conga bongo cajon shaker djembe tambourin schellen timbal timpani pauke cowbell =clap =claps", DRUMS, ORANGE, "conga"),
	rule("drum schlagzeug", DRUMS, ORANGE, "snare-drum"),
	rule("posaune trombone =tbn", KEYS, YELLOW, "trombone"),
	rule("saxo =sax", KEYS, YELLOW, "saxophone"),
	rule("tuba", KEYS, YELLOW, "tuba"),
	rule("klarinette clarinet fagott bassoon oboe holzbläser woodwind", KEYS, YELLOW, "flute"),
	rule("bass", STRINGS, TURQUOISE, "bass-guitar"),
	rule("akustik acoustic ukulele =ac_gtr =ac_git =ac_guitar", STRINGS, BLUE, "acoustic-guitar"),
	rule("banjo", STRINGS, BLUE, "banjo"),
	rule("mandolin", STRINGS, BLUE, "mandolin"),
	rule("gitarre guitar =gtr =gtrs =git =egit", STRINGS, BLUE, "electric-guitar"),
	rule("orgel organ klavier piano flügel rhodes wurli hammond", KEYS, VIOLET, "piano"),
	rule("synth keyboard moog =keys =key =pad =pads", KEYS, VIOLET, "synthesizer"),
	rule("akkordeon accordion", KEYS, VIOLET, "accordion"),
	rule("trompete trumpet flügelhorn =tpt =trp", KEYS, YELLOW, "trumpet"),
	rule("flöte flute", KEYS, YELLOW, "flute"),
	rule("bläser brass =horn =horns", KEYS, YELLOW, "trumpet"),
	rule("=harp =harfe", KEYS, YELLOW, "harp"),
	rule("violin geige streicher strings cello viola bratsche", KEYS, YELLOW, "violin"),
	rule("reverb =hall =delay =rev =echo", TRACKS, GREY, "hall"),
	rule("video =clip =clips", TRACKS, GREEN, "video"),
	rule("effekt effect donner thunder applaus =fx =sfx", TRACKS, GREEN, "effekt"),
	rule("playback musik music radio backing zuspiel =track =tracks =loop =loops =mp3 =laptop =pc", TRACKS, GREEN, "note"),
	rule("atmo ambien audience publikum =amb", TRACKS, GREEN, "loudspeaker"),
	rule("telefon iphone smartphone =phone", TRACKS, GREY, "audio-cable"),
	rule("reserve spare", OTHERS, GREY, "audio-cable"),
	rule("solo =lead", VOCALS, PINK, "microphone")
];

/** A name of the admin like "Anna" may tell nothing, then the one on the desk helps */
const find = ({ label, deskName = "" }) =>
{
	const match = (name) => RULES.find(([pattern]) => pattern.test(name));
	const [, group, colour, icon] = match(label) ?? match(deskName) ?? [null, OTHERS, GREY, null];
	return { group, colour, icon: icon ? `/images/instruments/${icon}.svg` : "" };
};

/**
 * Colour and symbol of a channel
 * @param {{label: string, deskName?: string, colour: string, icon: string, noIcon?: boolean}} channel - settings of
 *  the admin, empty when there are none
 */
export function lookOf(channel)
{
	const suggestion = find(channel);
	return { colour: channel.colour || suggestion.colour, icon: channel.noIcon ? "" : channel.icon || suggestion.icon };
}

/** The symbols that are suggested, they are needed most often */
export const COMMON_ICONS = [...new Set(RULES.map(([, , , icon]) => `/images/instruments/${icon}.svg`))];

/**
 * Suggest a group for every channel of a mix
 * @param {Array<{label: string, deskName?: string}>} channels - only the channels this mix can see
 * @returns {Array<{name: string, isSuggested: true, channels: Array<object>}>} without empty groups
 */
export function suggestGroups(channels)
{
	const names = channels.map((channel) => find(channel).group);
	const isVocalOrTrack = (name) => name === VOCALS || name === TRACKS;
	const isShared = names.filter(isVocalOrTrack).length <= TABLET_PAGE && names.includes(VOCALS) && names.includes(TRACKS);
	const final = names.map((name) => isShared && isVocalOrTrack(name) ? VOCALS_AND_TRACKS : name);
	return GROUPS.filter((name) => final.includes(name))
		.map((name) => ({ name, isSuggested: true, channels: channels.filter((channel, i) => final[i] === name) }));
}
