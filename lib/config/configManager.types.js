/**
 * @typedef {Object} OSCConfig
 * @property {number} port
 */

/**
 * @typedef {Object} ServerConfig
 * @property {string} ip
 * @property {number} port
 */

/**
 * @typedef {Object} DeskConfig
 * @property {string} ip
 * @property {number} port
 */

/**
 * @typedef {Object} DeskConfig
 * @property {string} ip
 * @property {number} port
 */

/**
 * Configuration for an external device (e.g., iPad, Tablet)
 * @typedef {Object} ExternalDevice
 * @property {string} name - Friendly name of the device
 * @property {string} ip - IP address of the device
 * @property {number} port - Port number
 * @property {boolean} broadcast - Whether to broadcast OSC messages to the device
 * @property {boolean} loopback - Whether to loopback own OSC messages to the device
 */

/**
 * @typedef {Object} AppGlobalConfig
 * @property {boolean} debug
 * @property {ServerConfig} server
 * @property {OSCConfig} osc
 * @property {DeskConfig} desk
 * @property {ExternalDeviceConfig[]} externalDevices - Description of what the external array contains
 */



/**
 * @typedef {Object} AuxConfig
 * @property {boolean} enabled - Whether the aux is enabled
 * @property {string} colour - Hexadecimal color string (e.g., "#993333")
 * @property {string} icon - Path or identifier for the icon
 */

/**
 * @typedef {Object} ChannelConfig
 * @property {boolean} enabled - Whether the channel is enabled
 * @property {number} displayOrder - The display or processing order
 * @property {string} title - The display name of the channel
 * @property {string} icon - Path or identifier for the icon
 */

/**
 * @typedef {Object} AppMixSettings
 * @property {"in-ear"|"wedge"} [type] - decides which views musicians get, "in-ear" when missing
 * @property {number} [maxLevel] - highest level in dB musicians can set, +10 when missing
 * @property {Array<number>} [channels] - the channels musicians see, the selection in state.json when missing
 * @property {boolean} [mono] - no panorama, although the desk is stereo
 * @property {string} [name] - what musicians see instead of the name on the desk. It is never sent to the desk
 * @property {string} [deskName] - name of the mix on the desk when "name" was set
 */

/**
 * @typedef {Object} AppChannelSettings
 * @property {string} [name] - name of the channel when this was set, see saveChannelSettings()
 * @property {string} [colour] - one of the colours in channelColours.js, suggested by name when missing
 * @property {boolean} [stereo] - what the admin has chosen. Without it the desk tells whether the channel is a stereo input
 * @property {string} [ownName] - what webmixer shows instead of the name on the desk. It is never sent to the desk
 * @property {boolean} [noIcon] - no symbol at all. Without it, a missing symbol in state.json is suggested by name
 * @property {string} [autoGroup] - the group that was suggested by name. When it is in another one, somebody chose that
 * @property {boolean} [isGroupSuggested] - somebody chose the group, but its name is still a suggested one. Those are shown in the language of the pages
 */

/**
 * @typedef {Object} AppWebmixerPreset
 * @property {string} uuid
 * @property {string} name
 * @property {string} sessionName 
 * @property {Date} lastChanged
 * @property {AuxConfig[]} auxes
 * @property {ChannelConfig[]} channels
 */