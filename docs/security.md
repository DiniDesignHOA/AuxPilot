# Security and settings

[Back to the README](../README.md)

## Admin Authentication

Without a password, the admin area only opens on the computer AuxPilot is running on, at
`http://localhost/admin`. Other devices get a page that explains how to set one. Musicians don't need it.
The start files ask for a password. Otherwise set these environment variables before starting the server, to use the admin area on other devices:

* `ADMIN_PASSWORD` - the admin area requires HTTP Basic Auth with this password.
* `ADMIN_USER` - username to require alongside `ADMIN_PASSWORD`. Defaults to `admin`.

With Docker, create a file called `.env` next to `docker-compose.yaml` that contains
`ADMIN_PASSWORD='your-password'`, then run `docker compose up -d`. More in [Docker on Linux](docker.md). Docker Desktop (macOS, Windows) and WSL
run AuxPilot in a virtual machine, where it can't tell which device a request comes from. There the admin
area always needs a password. The same is true when you put a proxy in front of AuxPilot.

## What a browser can change on the console

| Message | Musician | Admin, page "All mixes" | Everybody else in the admin area, or without a password |
|---|---|---|---|
| Level of a send | open mix, visible channels, up to the limit | open mix, all channels, no limit | no |
| Pan of a send | the same, only in stereo mixes | the same, only in stereo mixes | no |
| Turn on a send that is off | not directly. The server does it when the level is raised | the same | no |
| Turn off a send | no | no | no |
| Names, faders, mutes, EQ, snapshots, sessions, anything else | no | no | no |

"Without a password" means the admin area. Musicians never need one. The old interface at `/classic` has the same rights as the new one, its admin
area at `/classic/admin` changes no levels. `test/allMessages.test.js` tries all of this and compares it with what the console received.
Plugins and *other devices* are not browsers and can do more, see below.

## Rights, limits and files

* **Settings**: before this version changes the files in `config` for the first time, it copies them to a
  folder with the date, for example `config/backup-2026-12-26`. Without that copy nothing is saved.
  Damaged files are never overwritten, the log and the admin area name them. The folder is created when it is
  missing. If AuxPilot can't write there, both say so. With Docker, the container takes over the folder when it starts.
* **Musicians** need no login. They only see the auxes that are enabled in the admin area
  and can only change level and pan of the aux they have opened (see *Sends that are off* for the one exception). After a new installation
  no aux is enabled, so release them on the page "Mixes" in the admin area first.
* **OSC messages** are only accepted from the console and from devices listed under
  *Other devices* on the page "Settings". The log names every other device that tried.
* **Networks**: by default AuxPilot can be reached over all networks of the computer. Under *Networks* on the page "Settings", choose
  which one is for the musicians and the admin area, and which one leads to the console. On the computer itself it always opens.
  If the chosen network is missing, AuxPilot says so and uses no other one. When it comes back, everything goes on by itself.
  The environment variable `BIND_ADDRESS` limits everything to one address and is stronger than the settings.
  Locked out? Start AuxPilot with `BIND_ADDRESS=0.0.0.0` and choose another network.
* **Interfaces**: Musicians open the address of the server (`/`). The interface of the original stays
  available at `/classic`, with the same rights.
* **All mixes**: the page "All mixes" in the admin area changes levels and pans of every mix, also of locked mixes, hidden
  channels and above the level limit. It needs a password, even on the computer AuxPilot runs on. Without one it only
  shows the mixes. Nothing but levels and pans can be sent from there.
* **Sends that are off**: when a send is off on the console, the channel says so ("Off at console"). Raising its level turns it on.
  This is the only thing besides levels and pans that is sent to the console.
  The server decides it by itself, and only where the level may be changed: in the open mix, for visible channels, up to the
  level limit. It sends the level first, then turns the send on, once per touch. Whoever turns it off on the console while a
  fader is held wins until the fader is touched again. AuxPilot never turns a send off, and browsers can't ask for either.
  Lowering a level, pan, opening a mix, presets, snapshots and reconnecting turn on nothing. Whether a send is pre-mute,
  pre-fade or post stays as it is on the console. The page "Settings" turns this off, stored as `switchOnSends` in `config/mixes.json`.
* **Level limit**: `config/mixes.json` can limit how loud musicians can set the channels of an
  aux, for example `{"mixes": {"1": {"maxLevel": 5}}}` for +5 dB on aux 1. The page "Mixes" in the
  admin area sets it without a restart. A restart is only needed after editing the file by hand.
* **Mixes**: every mix has its own visible channels, name, colour, symbol and order. Changes apply
  at once on all devices. Own names are never sent to the console.
* **Channels**: own names, colour, symbol, stereo, groups and order are the same for all mixes. Without
  settings, stereo comes from the console and the rest is suggested by the name. Nothing of this is sent to the console.
* **After a snapshot** AuxPilot reads the levels and pans from the console again, with at most 40 questions
  per second. The page "Settings" sets a lower number, 0 turns it off. It is stored as
  `snapshotReadsPerSecond` in `config/mixes.json`. Changes the console reports by itself are always shown.
* **Connection**: the page "Settings" checks addresses and ports before it saves them. When no console
  answers with the new settings, it says so after 10 seconds and offers the previous ones. A port that is in
  use changes nothing.
* **Another port for the web server** changes the address for everybody. When AuxPilot runs in Docker without
  `network_mode: host`, publish the new port there first. Locked out? Stop AuxPilot, enter the old number in
  `config/global.json` at `"server": {"port": 80}` and start it again.
* **Additional devices** can do far more than musicians. AuxPilot passes on almost everything they send to the
  console, without the limits for musicians. They are only recognised by their IP address, so only enter devices of
  the crew with a fixed address.
* The password is sent unencrypted over HTTP, so only use the admin area in a network you
  control, and don't reuse a password from elsewhere.
