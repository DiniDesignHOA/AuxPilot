# AuxPilot by OSCWebmixer2

We have used OSCWebmixer2 some time now, after some testing i found it needed a mockup and some tweekings for easier handling. Now it got better security restrictions and new browser interface like the other mixing apps for other consoles out there. I tested it on Macs, Windows Machines, Android tablets, iPads, Android phone and iPhones. Theres no lag and has now dynamic sizes of all the devices. 
If you found something strange, make it an issue so i can look into it fast. 

[Deutsch](README.de.md) | [Quick start](#quick-start) | [Laptop](docs/portable.md) | [Docker](docs/docker.md) | [Security](docs/security.md) | [Development](docs/development.md) | [Credits](#credits)

AuxPilot is a small server that runs next to a DiGiCo SD Series or Quantum console. Musicians open its address in
the browser, tap their mix and start mixing. There is nothing to install on their devices and no login.

> [!NOTE]
> AuxPilot is a fork of **[OSCWebMixer2](https://github.com/castles/OSCWebMixer2)** by Marc Castles, with a new
> interface and stricter rights. The connection to the console is his work. See [Credits](#credits).

## Screenshots
### For musicians

<table>
  <tr>
    <td width="33%"><img src="docs/images/en/phone-pick.png" alt="Phone: list of the mixes"></td>
    <td width="33%"><img src="docs/images/en/phone-faders.png" alt="Phone: horizontal faders of a mix"></td>
    <td width="33%"><img src="docs/images/en/phone-stage.png" alt="Phone: stage view of the same mix"></td>
  </tr>
  <tr>
    <td>Tap your mix. The device remembers it.</td>
    <td>Faders only move when you drag them, not when you touch them.</td>
    <td>On the stage, closer to you is louder. Left and right is the pan.</td>
  </tr>
</table>

On a tablet there are up to 12 faders side by side, and you can show faders and stage at the same time.

![Tablet: faders and stage next to each other](docs/images/en/tablet-both.png)

* **Panning like an Engine:** the musicians can now pan like its an engine behind
* **In-ear or wedge:** in-ear mixes have faders and the stage, wedges only faders. Mono mixes have no pan.
* **Fix the pan:** then only the level can be changed on that device.
* **Lock:** protects against accidental touches.
* **Lost connection:** AuxPilot says so and locks the faders until it is back.

### For the engineer

![Admin area: settings of a mix](docs/images/en/admin-mixes.png)

* **Names, mixes and mono or stereo come from the console.** If a send is off there, the channel says so, and raising its level turns it on. You can change names in AuxPilot. They are never sent back.
* **Each mix** has its own visible channels, colour, order and maximum level.
* **Channels** get a colour, a symbol and a group by their name. You can change all of it.
* **Presets** save and load all settings of a show.
* **DiGiCo iPad apps keep working** at the same time, even several of them.
* **English and German:** switch the language at the bottom of the menu. It changes on all devices at once, nobody has to reload.
* **Plugins and other OSC devices** such as TouchOSC or Reaper work as in OSCWebMixer2.

Musicians can only change level and pan of the mix they have opened. The server checks every message, not the browser.
The details are in [Security and settings](docs/security.md).

## Quick start

You need a DiGiCo SD Series or Quantum console and a computer with Windows, macOS or Linux in the same network.

| Which way fits? | For | Start |
|---|---|---|
| [Laptop with Windows](#on-a-laptop) | touring, rental, trying it out | double-click `start-windows.cmd` |
| [Laptop with macOS](#on-a-laptop) | the same | double-click `start-mac.command` |
| [Server with Docker on Linux](#with-docker-on-linux) | a venue where it always runs | `docker compose up -d` |

### start the server just with a laptop and a configurated wifi

1. Install [Node.js](https://nodejs.org), version 22 or newer.
2. On this page, choose *Code > Download ZIP* and unpack it.
3. Double-click the start file. The first time it needs the internet (loading the needed files from github), after that it doesn't.
4. Choose a password. The window then shows the address for the musicians, and has to stay open.

#### need help?
Windows and macOS ask before they run a downloaded file. What to do then, setting up at the venue, two networks, and what happens when something fails:
**[AuxPilot on a laptop](docs/portable.md)**.

**no console at hand?**

`start-demo.cmd` (Windows) or `start-demo.command` (macOS) starts a simulated band with 37 channels, with its own settings.
All mixes are open. `start-offline-editor.cmd` is for the offline software of a console on the same Windows computer. Neither is for a show.

### With Docker on Linux

```bash
git clone https://github.com/DiniDesignHOA/AuxPilot.git
cd AuxPilot
docker build -t oscwebmixer2:latest .
echo "ADMIN_PASSWORD='choose-your-own'" > .env
docker compose up -d
```

`docker compose logs -f webmixer` shows the address. The image keeps its name from OSCWebMixer2, so an existing
setup doesn't have to change. Updates, going back and ports are in [Docker on Linux](docs/docker.md).

### In a terminal

`npm install` and `npm start` work as in OSCWebMixer2, on all three systems. Linux doesn't let normal users open port 80. Use Docker, or
allow it until the next restart of the computer with `sudo sysctl net.ipv4.ip_unprivileged_port_start=80`.

### Connect the console

1. On the console, open *External Control* and add the server as shown below like in the OSCWebMixer2.
2. Switch over to the Browser and open `192.1xx.1xx.xx/admin` on the server and enter the address of the console. Without a password this only works on the computer AuxPilot runs on, at `http://localhost/admin`.
3. Open the mixes for the musicians on the page *Mixes*. After a new installation all of them are locked.
4. Open the address of the server on a phone or tablet.

<img width="538" alt="External Control settings on the console" src="https://github.com/user-attachments/assets/c8c01ec9-e153-4555-a19f-ef87dcff3ee5">

## Coming from OSCWebMixer2

Starting, Docker and the `config` folder stay the same. The original can still read its files, so you can go back.
Before AuxPilot changes them for the first time, it makes a copy.

## Questions

<details>
<summary>Which consoles work?</summary>

So far the **SD12** and the **SD10** have been checked. Other models of the SD and Quantum series should work the same way, but nobody has
checked them yet. If you try one, please [tell us how it went](https://github.com/DiniDesignHOA/AuxPilot/issues/new/choose), also when everything works.
For the S-Series, use [version 1 of OSCWebMixer](https://github.com/castles/OSCWebMixer).
</details>
<details>
<summary>Which phones, tablets and computers work?</summary>

Any device with a recent browser: iOS, iPadOS, Android, Windows, macOS and Linux.
</details>
<details>
<summary>A device can't connect</summary>

Check that the server is running and that the device is in the same network. Then check the console's address in the admin area.
</details>
<details>
<summary>How do I enable a plugin?</summary>

Put the script into the folder `plugins`, with a name that doesn't start with an underscore, and restart AuxPilot.
Some of the included examples change values on the console, so read them first.
</details>
## Taking part

Ideas, bug reports and results from your console are welcome: [Contributing](CONTRIBUTING.md). Please report security problems [privately](SECURITY.md).

## Credits

AuxPilot exists because of **[OSCWebMixer2](https://github.com/castles/OSCWebMixer2)** and its predecessor
**[OSCWebMixer](https://github.com/castles/OSCWebMixer)**.

* **[Marc Castles](https://github.com/castles)** created both. The connection to the console, the plugins, the OSC
  devices and much more in AuxPilot come from him.
* **[Georg Hameder](https://github.com/mederham)** contributed a large part of OSCWebMixer2, including the presets and its admin area.
* **Anupam Mediratta** and **Magnitaizer** contributed to OSCWebMixer2 as well.

**If AuxPilot helps you, please support the original.** This link goes to the donation page of OSCWebMixer, not to AuxPilot:

[![Donate to OSCWebMixer with PayPal](https://www.paypalobjects.com/en_US/i/btn/btn_donateCC_LG.gif)](https://www.paypal.com/cgi-bin/webscr?cmd=_s-xclick&hosted_button_id=VL5VBHN57FVS2&item_name=OSCWebMixer)

Also included: [instrument icons](https://www.smashingmagazine.com/2016/05/freebie-music-instrument-icons-39-icons-png-svg/)
by IconCrafts, published by Smashing Magazine ([CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)), eight more drawn for AuxPilot, and the font News Cycle by Nathan Willis ([SIL Open Font License](web/fonts/OFL.txt)).

AuxPilot was developed with the help of AI (Claude by Anthropic).

## License

[MIT](LICENSE), like the original.

AuxPilot is an independent project. It is not made, supported or endorsed by DiGiCo. DiGiCo and the names of its
products belong to their owners and are only used to say which consoles AuxPilot works with.
