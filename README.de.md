![AuxPilot auf Tablet und Handy](docs/images/de/banner.png)

# AuxPilot

**Musiker stellen ihren Monitormix selbst ein, am Handy oder Tablet, direkt am DiGiCo-Pult.**

[English](README.md) | [Installation](#installation) | [Laptop](docs/portable.de.md) | [Docker](docs/docker.de.md) | [Sicherheit (Englisch)](docs/security.md) | [Entwicklung (Englisch)](docs/development.md) | [Credits](#credits)

AuxPilot ist ein kleiner Server neben einem DiGiCo-Pult der SD- oder Quantum-Serie. Musiker öffnen seine Adresse im
Browser, tippen auf ihren Mix und legen los. Auf ihren Geräten muss nichts installiert werden, und sie brauchen keine Anmeldung.

> [!NOTE]
> AuxPilot ist ein Fork von **[OSCWebMixer2](https://github.com/castles/OSCWebMixer2)** von Marc Castles, mit neuer
> Oberfläche und strengeren Rechten. Die Verbindung zum Pult ist seine Arbeit. Mehr unter [Credits](#credits).

> [!WARNING]
> **In Entwicklung.** Geprüft mit einem simulierten Pult, mit der Offline-Software der SD12 und mit Docker unter Linux, aber noch nicht mit
> einem echten Pult. Weiterhin nicht für Shows verwenden.

## Für Musiker

<table>
  <tr>
    <td width="33%"><img src="docs/images/de/phone-pick.png" alt="Handy: Liste der Mixe"></td>
    <td width="33%"><img src="docs/images/de/phone-faders.png" alt="Handy: waagerechte Fader eines Mixes"></td>
    <td width="33%"><img src="docs/images/de/phone-stage.png" alt="Handy: Bühnenansicht desselben Mixes"></td>
  </tr>
  <tr>
    <td>Mix antippen. Das Gerät merkt ihn sich.</td>
    <td>Fader bewegen sich erst beim Ziehen, nicht schon beim Berühren.</td>
    <td>Auf der Bühne gilt: näher bei dir ist lauter. Links und rechts ist das Panorama.</td>
  </tr>
</table>

Am Tablet liegen bis zu 12 Fader nebeneinander. Fader und Bühne lassen sich auch gleichzeitig zeigen.

![Tablet: Fader und Bühne nebeneinander](docs/images/de/tablet-both.png)

* **In-Ear oder Monitorbox:** In-Ear zeigt Fader und Bühne, Monitorbox nur Fader. Mono-Mixe haben kein Panorama.
* **Panorama fixieren:** Danach lässt sich an diesem Gerät nur noch die Lautstärke ändern.
* **Sperren:** schützt vor versehentlichem Berühren.
* **Verbindung weg:** AuxPilot zeigt es an und sperrt die Fader, bis sie wieder da ist.

## Für die Technik

![Admin-Bereich: Einstellungen eines Mixes](docs/images/de/admin-mixes.png)

* **Namen, Mixe und Mono oder Stereo kommen vom Pult.** Ist ein Weg dort aus, steht das am Kanal, und Hochziehen des Pegels schaltet ihn ein. Namen lassen sich in AuxPilot ändern. Ans Pult gesendet werden sie nie.
* **Jeder Mix** hat eigene sichtbare Kanäle, Farbe, Reihenfolge und einen höchsten Pegel.
* **Kanäle** bekommen Farbe, Symbol und Gruppe nach ihrem Namen. Alles davon ist änderbar.
* **Presets** speichern und laden alle Einstellungen einer Show.
* **DiGiCo-iPad-Apps laufen gleichzeitig weiter**, auch mehrere.
* **Deutsch und Englisch:** Umschalten unten im Menü. Die Sprache wechselt sofort auf allen Geräten, ohne Neuladen.
* **Plugins und andere OSC-Geräte** wie TouchOSC oder Reaper funktionieren wie in OSCWebMixer2.

Musiker können nur Pegel und Panorama des Mixes ändern, den sie geöffnet haben. Das prüft der Server bei jeder
Nachricht, nicht der Browser. Einzelheiten stehen unter [Security and settings](docs/security.md).

## Installation

Nötig sind ein DiGiCo-Pult der SD- oder Quantum-Serie und ein Computer mit Windows, macOS oder Linux im selben Netzwerk.

| Welcher Weg passt? | Für | Start |
|---|---|---|
| [Laptop mit Windows](#auf-einem-laptop) | unterwegs, Verleih, Ausprobieren | Doppelklick auf `start-windows.cmd` |
| [Laptop mit macOS](#auf-einem-laptop) (noch nicht auf einem Mac ausprobiert) | dasselbe | Doppelklick auf `start-mac.command` |
| [Server mit Docker unter Linux](#mit-docker-unter-linux) | ein festes Haus, in dem es immer läuft | `docker compose up -d` |

### Auf einem Laptop

1. [Node.js](https://nodejs.org) installieren, Version 22 oder neuer.
2. Auf dieser Seite *Code > Download ZIP* wählen und entpacken.
3. Die Startdatei doppelklicken. Beim ersten Mal braucht sie Internet, danach nicht mehr.
4. Ein Passwort wählen. Danach zeigt das Fenster die Adresse für die Musiker. Es muss offen bleiben.

Windows und macOS fragen nach, bevor sie eine heruntergeladene Datei ausführen. Was dann zu tun ist, der Aufbau vor Ort, zwei Netzwerke und was
bei einem Ausfall passiert: **[AuxPilot auf einem Laptop](docs/portable.de.md)**.

**Kein Pult da?** `start-demo.cmd` (Windows) oder `start-demo.command` (macOS) startet eine simulierte Band mit 37 Kanälen und eigenen Einstellungen.
Alle Mixe sind offen. `start-offline-editor.cmd` ist für die Offline-Software eines Pults auf demselben Windows-Computer. Beides ist nicht für Shows.

### Mit Docker unter Linux

```bash
git clone https://github.com/DiniDesignHOA/AuxPilot.git
cd AuxPilot
docker build -t oscwebmixer2:latest .
echo "ADMIN_PASSWORD='eigenes-passwort'" > .env
docker compose up -d
```

`docker compose logs -f webmixer` zeigt die Adresse. Das Image heißt weiter wie bei OSCWebMixer2, damit eine
vorhandene Installation nicht umgebaut werden muss. Updates, Rückweg und Ports stehen in
[Docker unter Linux](docs/docker.de.md).

### Im Terminal

`npm install` und `npm start` funktionieren wie bei OSCWebMixer2, auf allen drei Systemen. Linux lässt normale Benutzer Port 80 nicht öffnen. Docker
verwenden oder es bis zum nächsten Neustart des Computers erlauben: `sudo sysctl net.ipv4.ip_unprivileged_port_start=80`.

### Pult verbinden

1. Am Pult *External Control* öffnen und den Server wie im Bild eintragen.
2. Auf dem Server `/admin` öffnen und die Adresse des Pults eintragen. Ohne Passwort geht das nur an dem Computer,
   auf dem AuxPilot läuft, unter `http://localhost/admin`. Die Oberfläche startet auf Englisch, *Deutsch* steht unten im Menü.
3. Die Mixe freigeben. Nach einer neuen Installation sind alle gesperrt.
4. Die Adresse des Servers am Handy oder Tablet öffnen.

<img width="538" alt="Einstellungen unter External Control am Pult" src="https://github.com/user-attachments/assets/c8c01ec9-e153-4555-a19f-ef87dcff3ee5">

## Umstieg von OSCWebMixer2

Start, Docker und der Ordner `config` bleiben gleich. Das Original kann seine Dateien weiterhin lesen, ein Zurückwechseln
ist also möglich. Vor der ersten Änderung legt AuxPilot eine Kopie an. Die alte Oberfläche gibt es weiter unter `/classic`.

## Fragen

<details>
<summary>Welche Pulte funktionieren?</summary>

Geprüft ist bisher nur die Offline-Software der **SD12**. Andere Modelle der SD- und Quantum-Serie sollten genauso gehen, das hat aber noch niemand
geprüft. Wer eines ausprobiert: Bitte [schreib uns, wie es lief](https://github.com/DiniDesignHOA/AuxPilot/issues/new/choose), auch wenn alles klappt.
Für die S-Serie gibt es [Version 1 von OSCWebMixer](https://github.com/castles/OSCWebMixer).
</details>
<details>
<summary>Welche Handys, Tablets und Computer funktionieren?</summary>

Jedes Gerät mit aktuellem Browser: iOS, iPadOS, Android, Windows, macOS und Linux.
</details>
<details>
<summary>Ein Gerät verbindet sich nicht</summary>

Prüfen, ob der Server läuft und das Gerät im selben Netzwerk ist. Danach die Adresse des Pults im Admin-Bereich prüfen.
</details>
<details>
<summary>Wie schalte ich ein Plugin ein?</summary>

Das Skript in den Ordner `plugins` legen, der Name darf nicht mit einem Unterstrich beginnen. Danach AuxPilot neu starten.
Einige der mitgelieferten Beispiele ändern Werte am Pult, deshalb vorher durchlesen.
</details>
## Mitmachen

Ideen, Fehlermeldungen und Erfahrungen mit deinem Pult sind willkommen, auch auf Deutsch: [Contributing](CONTRIBUTING.md). Sicherheitslücken bitte
[nicht öffentlich melden](SECURITY.md).

## Credits

Ohne **[OSCWebMixer2](https://github.com/castles/OSCWebMixer2)** und den Vorgänger
**[OSCWebMixer](https://github.com/castles/OSCWebMixer)** gäbe es AuxPilot nicht.

* **[Marc Castles](https://github.com/castles)** hat beide entwickelt. Die Verbindung zum Pult, die Plugins, die
  OSC-Geräte und vieles mehr in AuxPilot stammen von ihm.
* **[Georg Hameder](https://github.com/mederham)** hat einen großen Teil von OSCWebMixer2 beigetragen, darunter die Presets und dessen Admin-Bereich.
* **Anupam Mediratta** und **Magnitaizer** haben ebenfalls an OSCWebMixer2 mitgearbeitet.

**Wenn AuxPilot dir hilft, unterstütze bitte das Original.** Dieser Link führt zur Spendenseite von OSCWebMixer, nicht zu AuxPilot:

[![Mit PayPal für OSCWebMixer spenden](https://www.paypalobjects.com/de_DE/i/btn/btn_donateCC_LG.gif)](https://www.paypal.com/cgi-bin/webscr?cmd=_s-xclick&hosted_button_id=VL5VBHN57FVS2&item_name=OSCWebMixer)

Außerdem enthalten: [Instrumentensymbole](https://www.smashingmagazine.com/2016/05/freebie-music-instrument-icons-39-icons-png-svg/)
von IconCrafts, veröffentlicht vom Smashing Magazine ([CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)), acht weitere, für AuxPilot gezeichnet, und die Schrift News Cycle von Nathan Willis ([SIL Open Font License](web/fonts/OFL.txt)).

## Lizenz

[MIT](LICENSE), wie das Original.

AuxPilot ist ein unabhängiges Projekt und wird von DiGiCo weder hergestellt noch unterstützt oder empfohlen. DiGiCo und
die Namen der Pulte gehören ihren Inhabern und stehen hier nur, um zu sagen, mit welchen Pulten AuxPilot arbeitet.
