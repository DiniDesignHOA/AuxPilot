# AuxPilot with Docker on Linux

[Back to the README](../README.md) · [Deutsch](docker.de.md)

For Linux only, see [Docker on Windows and macOS](#docker-on-windows-and-macos). Checked with Debian 13 in an unprivileged LXC container on Proxmox (kernel 6.8), Docker 29 and Compose 5. All commands run
as root. Without root, put `sudo` in front.

## Before you start

* **LXC on Proxmox:** turn on *Nesting* and *keyctl* under *Options > Features*. Docker needs them. 512 MB of memory
  and a 4 GB disk are enough to run AuxPilot, 8 GB leave room for updates.
* **Docker:** install it as described at [docs.docker.com](https://docs.docker.com/engine/install/debian/), including the Compose plugin.
* If a container stops with `ip_unprivileged_port_start ... permission denied`, update Proxmox. Don't turn off AppArmor.
* Give the server a fixed address. The console needs it.

## Install

```bash
git clone https://github.com/DiniDesignHOA/AuxPilot.git
cd AuxPilot
docker build -t oscwebmixer2:latest .
docker compose up -d
docker compose logs webmixer
```

Set the password as described below, then open `http://<server>/admin`, open *Settings* and
enter the address of the console. Open the mixes on the page *Mixes*. On the console, enter the address of the server in *External Control*.

> [!WARNING]
> **Don't start a second copy in a folder with the same name.** Docker Compose uses the
> [name of the folder as project name](https://docs.docker.com/compose/how-tos/project-name/). Two folders called `AuxPilot` therefore count as
> the same installation, even in different places: `docker compose up -d` in the second one replaces the container of the first one.
> The settings in the first folder stay. To go back, run `docker compose up -d` in the first folder. `docker compose ls` shows which folder is running.

## Password

Create a file called `.env` next to `docker-compose.yaml`:

```bash
nano .env
```

It contains one line, with the single quotes:

```
ADMIN_PASSWORD='your-password'
```

Then:

```bash
chmod 600 .env
docker compose up -d
```

The user name is `admin`. The file ends up neither in Git nor in the image. Without a password, `/admin` only opens on
the server itself.

## Ports

| Port | For |
|---|---|
| TCP 80 | musicians and admin area |
| UDP 8000 | AuxPilot receives from the console. This is *Send* on the console |
| UDP 9000 | the console receives from AuxPilot. This is *Receive* on the console |

AuxPilot only accepts OSC from the console and from additional devices you have entered. The container starts as root for a
moment to take over the folder `config`. Then it runs as the user `node`, whose only special right is to open ports below 1024.

## Update

All settings are in the folder `config`, the password is in `.env`. An update touches neither of them.

```bash
cd AuxPilot
cp -a config config-before-update
docker tag oscwebmixer2:latest oscwebmixer2:previous
git pull
docker build -t oscwebmixer2:latest .
docker compose up -d
```

### Coming from OSCWebMixer2

First check where the settings are, while the old version is still running:

```bash
docker inspect -f '{{range .Mounts}}{{.Source}} -> {{.Destination}}{{end}}' webmixer
```

* **It shows a folder that ends in `config`:** the settings are safe there.
* **It shows nothing:** the settings are only inside the old container and would be lost with it. Copy them first:
  `docker cp webmixer:/webmixer/config ./config`
* **That folder doesn't exist in the container either:** the version is older than April 2026 and keeps everything in one file,
  `config.json`. AuxPilot can't read it. Write down the addresses and released mixes and enter them again.

Then:

```bash
docker tag oscwebmixer2:latest oscwebmixer2:previous
docker compose down
cd ..
git clone https://github.com/DiniDesignHOA/AuxPilot.git
cp -a <old folder>/config AuxPilot/config
cp -a <old folder>/.env AuxPilot/.env    # only if there is one
cd AuxPilot
docker build -t oscwebmixer2:latest .
docker compose up -d
```

Before AuxPilot changes the settings for the first time, it also copies them to `config/backup-<date>`.

## Going back

To the version before the last update:

```bash
docker compose down
docker tag oscwebmixer2:previous oscwebmixer2:latest
docker compose up -d
```

To OSCWebMixer2, do the same in its old folder. That folder still has the settings from before the change. To keep newer ones,
copy `config` from AuxPilot over it. Released mixes, order, groups, symbols and presets are kept. OSCWebMixer2 ignores what it doesn't
know, such as level limits, but doesn't delete it.

OSCWebMixer2 has two limits AuxPilot doesn't have. Its container can't open port 80 with `network_mode: host`, so set another port, for example
8080, in `config/global.json`. And it can't save when `config` belongs to root. `chown -R 1000:1000 config` helps.

## When something doesn't work

| Problem | What to do |
|---|---|
| Is it running? | `docker compose ps`, and `docker compose logs --tail 50 webmixer` |
| The page doesn't open | Is another program using port 80? The log says so. |
| "Console isn’t answering" | Compare the addresses and ports in *Settings* and in *External Control*. *Send* and *Receive* are easily swapped. |
| AuxPilot can't save | The admin area shows a notice at the top. Is the disk full? `df -h` |

## Docker on Windows and macOS

Use [Node.js](portable.md) there. Docker Desktop runs containers in a virtual machine. Its host networking has to be turned on first, and
according to the [Docker documentation](https://docs.docker.com/engine/network/drivers/host/) a container can't use the addresses of the computer
directly. So AuxPilot can't see your networks and can't tell which device a request comes from. It has not been tried with a console.
