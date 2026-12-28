# Developing without a console

[Back to the README](../README.md)

`tools/mock-desk.js` is a fake DiGiCo console. It answers the OSC queries AuxPilot
sends while loading, so the server reaches its "ready" state and the whole system
- web mixer, plugins, external device routing - can be exercised on a workbench
with no hardware. It also prints every message the server sends, so you can see
exactly what the web mixer is doing.

1. In one shell, start the simulated console:

```bash
npm run mock-desk
```

2. In another shell, start AuxPilot as usual (`npm run start`).
3. In the admin area, open the page "Settings" and set the address of the console
   to the machine running the mock (`127.0.0.1` if it is the same box), then save.

Options:

```bash
node tools/mock-desk.js --channels 32 --auxes 8   # bigger console
node tools/mock-desk.js --live                     # also push periodic snapshot changes
node tools/mock-desk.js --stereo 1,3,5             # these auxes are stereo, all others mono ("none" = all mono)
node tools/mock-desk.js --stereo-inputs 5,25       # these inputs are stereo ("inputs 5,25" changes it later)
node tools/mock-desk.js --modes none               # never tell which inputs are stereo and which sends are on
node tools/mock-desk.js --flood none               # after "session", don't send the state of all channels unasked
node tools/mock-desk.js --echo 100                 # report changes back after 100 ms (default 30, "none" = never)
node tools/mock-desk.js --port 9000 --reply-port 8000 --host 127.0.0.1
```

An example band with 37 channels and example levels behind the faders:

```shell
node tools/mock-desk.js --band --meters --auxes 12 --host 127.0.0.1
npm start -- --simulator
```

## Start files

They all lead to `tools/start.js`, which installs what is missing, asks for the password and keeps the computer awake.

| File | For | Settings in |
|---|---|---|
| `start-windows.cmd`, `start-mac.command` | real use | `config` |
| `start-demo.cmd`, `start-demo.command` | trying it out with a simulated band, without a console | `demo` |
| `start-offline-editor.cmd` | the offline software of a console on the same Windows computer | `offline` |

The demo and the offline software are not for a show: both refuse every console address but this computer (`--offline`).
On Linux, use `node tools/start.js`, also with `--demo`. `npm start` does nothing but start the server.

The offline software opens our OSC port, too. With `--offline` AuxPilot only listens on the address of the console, so
Windows allows both next to each other. `start-offline-editor.cmd --capture` also writes all OSC messages of both directions
to `offline/recordings`. These files contain the names of the show, so don't publish them.

`tools/example-mixes.json` contains matching settings for `config/mixes.json`. Consoles don't
send these levels. AuxPilot only accepts them when it is started with `--simulator`, so don't
use that option with a real console.

The colour of a channel is stored in `config/mixes.json`, too. Whether it is stereo comes from the console, unless
the admin has chosen something else:
`"channels": {"5": {"name": "Overhead", "colour": "#E3AC62", "stereo": true}}`

While the simulated console runs, type a command into its shell and press Enter:

| Command | Effect |
|---|---|
| `session [channels] [auxes]` | load another session with new names and default values |
| `offline [seconds]` / `online` | stop answering, and answer again |
| `lose <n>` | lose the n-th message from now on, once |
| `stereo 1,3,5` or `stereo none` | set the stereo auxes, visible after the next load |
| `inputs 5,25` or `inputs none` | set the stereo inputs, reported at once |
| `set <address> <value>` | change a send level, pan or name on the console, or turn a send off and on (`…/send_on 0`) |
| `change <address> <value>` | the same for a send, without telling anybody |
| `snapshot <index>` | recall a snapshot |

`npm test` starts its own simulated consoles and AuxPilots on free ports. It never touches
your `config` folder or a running AuxPilot.

With no flags it reads the port numbers from `config/global.json` when present.

## Texts and languages

All texts are in `lib/texts/de.json` and `lib/texts/en.json`, with the same keys. The server puts them into the pages
(`fillPage()` in `lib/texts.js`), the browser reads them with `text()` and `later()` from `web/app/texts.js`. A text made with
`later()` follows the language by itself. Names of suggested groups are saved in German and only translated when they are shown.
`test/language.test.js` reports missing and unused texts, and text that is written directly into the code.
The log is always in English. `/classic` and the page `/verbindungstest`, which measures connections in simulator mode, are not translated.
