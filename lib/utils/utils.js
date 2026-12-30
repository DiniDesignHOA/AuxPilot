const os = require('os');
const { ColorTranslator } = require('colortranslator');

/**
* Get the IP addresses for this device on the network.
* @returns string[]
*/
function getIPAddresses() {
    const interfaces = os.networkInterfaces();
    return Object.values(interfaces)
        .flat()
        .filter(a => a.family === "IPv4" && !a.internal)
        .map(a => a.address);
}

/**
 * Generate a hex colour for an aux
 * @param {int} number
 * @returns
 */
function generateColour(total = 16, index) {
    if (index < 0 || index >= total) {
        throw new Error("Index must be non-negative and less than total.");
    }

    const hue = (360 / total) * index;
    return new ColorTranslator(`hsl(${hue} 50% 40%)`).HEX;
}

module.exports = { getIPAddresses, generateColour };