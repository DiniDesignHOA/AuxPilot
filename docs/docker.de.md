# AuxPilot mit Docker unter Linux

[Zurück zur README](../README.de.md) · [English](docker.md)

Nur für Linux, siehe [Docker unter Windows und macOS](#docker-unter-windows-und-macos). Geprüft mit Debian 13 in einem unprivilegierten LXC-Container auf Proxmox (Kernel 6.8), Docker 29 und Compose 5. Alle Befehle
laufen als root. Sonst `sudo` davorsetzen.

## Vorher

* **LXC auf Proxmox:** unter *Options > Features* „Nesting“ und „keyctl“ einschalten. Docker braucht beides. 512 MB
  Arbeitsspeicher und 4 GB Platte reichen für den Betrieb, mit 8 GB bleibt Platz für Updates.
* **Docker:** installieren wie auf [docs.docker.com](https://docs.docker.com/engine/install/debian/) beschrieben, samt Compose-Plugin.
* Bricht ein Container mit `ip_unprivileged_port_start ... permission denied` ab, Proxmox aktualisieren. AppArmor nicht abschalten.
* Der Server braucht eine feste Adresse, denn sie wird im Pult eingetragen.

## Einbau

```bash
git clone https://github.com/DiniDesignHOA/AuxPilot.git
cd AuxPilot
docker build -t oscwebmixer2:latest .
docker compose up -d
docker compose logs webmixer
```

Danach das Passwort setzen (nächster Abschnitt), `http://<Server>/admin` öffnen, unter „Einstellungen“ die Adresse des Pults
eintragen und unter „Mixe“ die Mixe freigeben. Am Pult in *External Control* die Adresse des Servers eintragen.

> [!WARNING]
> **Keine zweite Kopie in einem gleichnamigen Ordner starten.** Docker Compose nimmt den
> [Namen des Ordners als Projektnamen](https://docs.docker.com/compose/how-tos/project-name/). Zwei Ordner namens `AuxPilot` gelten deshalb als
> dieselbe Installation, auch wenn sie an verschiedenen Stellen liegen: `docker compose up -d` im zweiten ersetzt den Container des ersten.
> Die Einstellungen im ersten Ordner bleiben. Zurück geht es mit `docker compose up -d` im ersten Ordner. `docker compose ls` zeigt, welcher Ordner läuft.

## Passwort

Neben `docker-compose.yaml` eine Datei `.env` anlegen:

```bash
nano .env
```

Darin steht eine Zeile, mit den einfachen Anführungszeichen:

```
ADMIN_PASSWORD='dein-passwort'
```

Dann:

```bash
chmod 600 .env
docker compose up -d
```

Der Benutzername ist `admin`. Die Datei landet weder in Git noch im Image. Ohne Passwort öffnet sich `/admin` nur auf dem Server selbst.

## Ports

| Port | Wofür |
|---|---|
| TCP 80 | Musiker und Admin-Bereich |
| UDP 8000 | AuxPilot empfängt vom Pult. Am Pult ist das *Send* |
| UDP 9000 | Das Pult empfängt von AuxPilot. Am Pult ist das *Receive* |

AuxPilot nimmt OSC nur vom eingetragenen Pult und von eingetragenen weiteren Geräten an. Der Container startet kurz als root, um den
Ordner `config` zu übernehmen. Danach läuft er als Benutzer `node`. Dessen einziges Sonderrecht ist, Ports unter 1024 zu öffnen.

## Update

Alle Einstellungen liegen im Ordner `config`, das Passwort in `.env`. Ein Update ändert beides nicht.

```bash
cd AuxPilot
cp -a config config-vor-update
docker tag oscwebmixer2:latest oscwebmixer2:previous
git pull
docker build -t oscwebmixer2:latest .
docker compose up -d
```

### Umstieg von OSCWebMixer2

Zuerst nachsehen, wo die Einstellungen liegen, solange die alte Version noch läuft:

```bash
docker inspect -f '{{range .Mounts}}{{.Source}} -> {{.Destination}}{{end}}' webmixer
```

* **Es erscheint ein Ordner, der auf `config` endet:** Dort liegen die Einstellungen sicher.
* **Es erscheint nichts:** Die Einstellungen stecken nur im alten Container und gingen mit ihm verloren. Erst herauskopieren:
  `docker cp webmixer:/webmixer/config ./config`
* **Auch diesen Ordner gibt es im Container nicht:** Die Version ist älter als April 2026 und speichert alles in einer Datei
  `config.json`. Die kann AuxPilot nicht lesen. Adressen und freigegebene Mixe aufschreiben und neu eintragen.

Dann:

```bash
docker tag oscwebmixer2:latest oscwebmixer2:previous
docker compose down
cd ..
git clone https://github.com/DiniDesignHOA/AuxPilot.git
cp -a <alter Ordner>/config AuxPilot/config
cp -a <alter Ordner>/.env AuxPilot/.env    # nur falls vorhanden
cd AuxPilot
docker build -t oscwebmixer2:latest .
docker compose up -d
```

Bevor AuxPilot die Einstellungen zum ersten Mal ändert, kopiert es sie zusätzlich nach `config/backup-<Datum>`.

## Rückweg

Zur Version vor dem letzten Update:

```bash
docker compose down
docker tag oscwebmixer2:previous oscwebmixer2:latest
docker compose up -d
```

Zu OSCWebMixer2: dasselbe im alten Ordner. Dort liegen noch die Einstellungen von vor dem Umstieg. Sollen neuere mit, den Ordner
`config` von AuxPilot darüberkopieren. Freigegebene Mixe, Reihenfolge, Gruppen, Symbole und Presets bleiben erhalten. Was
OSCWebMixer2 nicht kennt, etwa Pegelgrenzen, beachtet es nicht, löscht es aber auch nicht.

OSCWebMixer2 hat zwei Grenzen, die AuxPilot nicht hat. Sein Container darf mit `network_mode: host` Port 80 nicht öffnen, deshalb in
`config/global.json` einen anderen eintragen, zum Beispiel 8080. Und es kann nicht speichern, wenn `config` root gehört. Dann hilft
`chown -R 1000:1000 config`.

## Wenn etwas nicht geht

| Problem | Was tun |
|---|---|
| Läuft es? | `docker compose ps` und `docker compose logs --tail 50 webmixer` |
| Die Seite öffnet sich nicht | Belegt ein anderes Programm Port 80? Das steht im Protokoll. |
| „Pult antwortet nicht“ | Adressen und Ports unter „Einstellungen“ und in *External Control* vergleichen. *Send* und *Receive* sind schnell vertauscht. |
| AuxPilot kann nicht speichern | Oben im Admin-Bereich steht ein Hinweis. Ist die Platte voll? `df -h` |

## Docker unter Windows und macOS

Dort besser [Node.js](portable.de.md) verwenden. Docker Desktop betreibt Container in einer virtuellen Maschine. Das Host-Netzwerk muss man erst
einschalten, und laut [Docker-Dokumentation](https://docs.docker.com/engine/network/drivers/host/) kann ein Container die Adressen des Computers nicht
direkt benutzen. AuxPilot sieht deine Netzwerke dann nicht und erkennt nicht, von welchem Gerät eine Anfrage kommt. Mit einem Pult wurde das nicht ausprobiert.
