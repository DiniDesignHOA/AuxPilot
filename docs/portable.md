# AuxPilot on a laptop

[Back to the README](../README.md) · [Deutsch](portable.de.md)

For Windows and macOS, without Docker. The Mac start file has not been tried on a Mac yet.

## Set up, once and with internet

1. Install [Node.js](https://nodejs.org), version 22 or newer ("LTS").
2. On GitHub, choose *Code > Download ZIP* and unpack it. Keep the folder, your settings end up in it.
3. Double-click `start-windows.cmd` or `start-mac.command`. The first start downloads what AuxPilot needs.
4. Choose a password. It is only for this start, so AuxPilot asks every time. Without one, the admin area only opens on the laptop.
5. The window shows the address for the musicians. Leave it open. Ctrl+C stops AuxPilot.

**Windows may ask about the file:** it says that the publisher is unknown, because the file isn't signed. Check that it comes from
this page, then choose *More info > Run anyway*. **macOS** blocks it at first: open *System Settings > Privacy & Security*, scroll
down and choose *Open Anyway*. Apple shows this button for about an hour after the first try ([Apple's guide](https://support.apple.com/en-us/102445)).
Don't turn off any protection of the system.

**Before the first show, start it once without internet**, with the console or the demo, and open a mix on a phone.

## At the venue

1. **Your own WiFi** is best: a router whose only job is this. Give the laptop a fixed address in the router, then the address for
   the musicians is always the same.
2. **Connect the laptop to the console**, by cable. Both need addresses in the same network, for example `10.0.0.10` and `10.0.0.20`.
   Musicians and console can share one network or use two.
3. **Two networks?** Open *Settings > Networks* in the admin area and choose which one is for the musicians and which one leads to the
   console. If one of them is missing later, AuxPilot says so and uses no other one instead.
4. **Address of the console:** enter it under *Settings*. The same page shows what to enter on the console in *External Control*.
5. **Firewall:** when Windows asks, allow access for *private* networks only, and set your WiFi to "private". When macOS asks whether Node.js may
   accept incoming connections, or whether Terminal may find devices in the local network, allow it. Later it is under *Privacy & Security > Local Network*.
6. **Power:** plug the laptop in and **leave it open**. AuxPilot keeps it awake, but closing the lid still sends it to sleep,
   and then no musician can mix.

## If something fails

The console goes on with the last values, nothing jumps. Only the musicians can't change anything until AuxPilot is back.

* **Laptop or AuxPilot stopped:** start it again. The phones connect by themselves.
* **WiFi gone:** the phones say so and lock. The engineer can always change the mixes on the console.
* **Console not found:** compare addresses and ports, and check the cable. *Send* and *Receive* are easily mixed up.

## Take settings along

Between two laptops or from a server: save a preset on the page *Presets*, download it, and upload and load it on the other computer. It contains
mixes, channels, names, colours, groups and limits. Address, ports, networks, language, other devices and the password are not in it on purpose,
because they are different everywhere.
