# AuxPilot auf einem Laptop

[Zurück zur README](../README.de.md) · [English](portable.md)

Für Windows und macOS, ohne Docker. Die Startdatei für den Mac wurde noch nicht auf einem Mac ausprobiert.

## Einrichten, einmal und mit Internet

1. [Node.js](https://nodejs.org) installieren, Version 22 oder neuer („LTS“).
2. Auf GitHub *Code > Download ZIP* wählen und entpacken. Den Ordner behalten, darin liegen später die Einstellungen.
3. `start-windows.cmd` oder `start-mac.command` doppelklicken. Der erste Start lädt herunter, was AuxPilot braucht.
4. Ein Passwort wählen. Es gilt nur für diesen Start, AuxPilot fragt also jedes Mal. Ohne Passwort öffnet sich der Admin-Bereich nur am Laptop selbst.
5. Das Fenster zeigt die Adresse für die Musiker. Es muss offen bleiben. Strg+C beendet AuxPilot.

**Windows fragt vielleicht nach:** Der Herausgeber sei unbekannt, denn die Datei ist nicht signiert. Prüfen, ob sie von dieser Seite stammt, dann
*Weitere Informationen > Trotzdem ausführen* wählen. **macOS** blockiert sie zuerst: *Systemeinstellungen > Datenschutz & Sicherheit* öffnen, nach
unten scrollen und *Dennoch öffnen* wählen. Die Taste erscheint etwa eine Stunde lang nach dem ersten Versuch ([Anleitung von Apple, Englisch](https://support.apple.com/en-us/102445)).
Schutzfunktionen des Systems nicht abschalten.

**Vor dem ersten Einsatz einmal ohne Internet starten**, mit Pult oder Demo, und am Handy einen Mix öffnen.

## Aufbau vor Ort

1. **Ein eigenes WLAN** ist am besten: ein Router nur dafür. Dem Laptop im Router eine feste Adresse geben, dann bleibt die Adresse für die
   Musiker immer gleich.
2. **Laptop mit dem Pult verbinden**, per Kabel. Beide brauchen Adressen im selben Netzwerk, zum Beispiel `10.0.0.10` und `10.0.0.20`.
   Musiker und Pult dürfen ein Netzwerk teilen oder zwei benutzen.
3. **Zwei Netzwerke?** Im Admin-Bereich unter *Einstellungen > Netzwerke* wählen, welches für die Musiker ist und welches zum Pult führt.
   Fehlt später eines, sagt AuxPilot das und nimmt kein anderes stattdessen.
4. **Adresse des Pults:** unter *Einstellungen* eintragen. Dieselbe Seite zeigt, was am Pult in *External Control* stehen muss.
5. **Firewall:** Fragt Windows, den Zugriff nur für *private* Netzwerke erlauben und das eigene WLAN auf „privat“ stellen. Fragt macOS, ob Node.js
   eingehende Verbindungen annehmen oder Terminal Geräte im lokalen Netzwerk finden darf, erlauben. Später steht das unter *Datenschutz & Sicherheit > Lokales Netzwerk*.
6. **Strom:** Laptop ans Netzteil und **aufgeklappt lassen**. AuxPilot hält ihn wach, aber Zuklappen schickt ihn trotzdem in den Ruhezustand,
   und dann kann kein Musiker mehr mischen.

## Wenn etwas ausfällt

Das Pult läuft mit den letzten Werten weiter, nichts springt. Nur die Musiker können nichts ändern, bis AuxPilot wieder da ist.

* **Laptop oder AuxPilot aus:** neu starten. Die Handys verbinden sich von selbst.
* **WLAN weg:** Die Handys zeigen es an und sperren. Am Pult lassen sich die Mixe immer ändern.
* **Pult nicht gefunden:** Adressen, Ports und Kabel prüfen. *Send* und *Receive* sind schnell vertauscht.

## Einstellungen mitnehmen

Zwischen zwei Laptops oder von einem Server: auf der Seite *Presets* ein Preset speichern und herunterladen, am anderen Computer hochladen und laden.
Darin sind Mixe, Kanäle, Namen, Farben, Gruppen und Pegelgrenzen. Adresse, Ports, Netzwerke, Sprache, weitere Geräte und Passwort fehlen
absichtlich, denn die sind überall anders.
