# Contributing

Thank you for helping. Ideas, bug reports and results from real consoles are all welcome, in English or German.

**The most useful thing right now: tell us how it works with your console.** Only the offline software of the SD12 has been checked so far.
Open an [issue](https://github.com/DiniDesignHOA/AuxPilot/issues/new/choose) with the model, the software version and what worked.
Try it on an unimportant aux first, never during a show.

**Never post** passwords, network addresses, WiFi names, or files with the names of a show. That includes `config`, `.env` and recordings of OSC messages.
Report security problems [privately](SECURITY.md).

## Changing the code

* Start with [Development](docs/development.md). The simulated console is enough, no hardware is needed.
* `npm test` has to pass. A bug fix comes with a test that fails without it.
* Nothing but level, pan and turning on a send may reach the console from a browser. [Security](docs/security.md) has the whole list.
* Don't guess OSC addresses. New ones need a recording from a console or its offline software, see [OSC protocol](docs/osc-protocol.md).
* Texts belong in `lib/texts/en.json` and `lib/texts/de.json`, always in both.
* Plain HTML, CSS and JavaScript, no framework, no build step to start it. Please explain why when you add a package.

A fix that also helps [OSCWebMixer2](https://github.com/castles/OSCWebMixer2) is welcome there, too.
