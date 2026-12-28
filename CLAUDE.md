# CLAUDE.md

**AuxPilot** (bis 26.12.2026 MonitorPilot): Fork von castles/OSCWebMixer2 (MIT), Basis `2be020e`, Version 2.5.9. Ein Webmixer, mit dem Musiker ihren Monitormix an DiGiCo-Pulten (SD/Quantum) im Browser selbst einstellen.

**Ziel: ein Update mit neuer Oberfläche und mehr Sicherheit, kein neues System.** Installation, Start, Docker-Betrieb und Funktionsumfang bleiben wie im Original.

**Für alle mit einem DiGiCo-Pult der SD- oder Quantum-Serie**, nicht für ein bestimmtes Haus: Bands, Verleiher, Clubs, Kirchen, Festivals, Theater. Nichts Persönliches und nichts Hausspezifisches in Programm, Dateinamen, Beispielen, Anleitungen und Commits. Keine festen Annahmen über Pultmodell, Zahl der Auxe und Kanäle, Netzwerk oder Sprache. Geprüft sind SD12 und SD10 (durch den Nutzer), andere Modelle „sollten gehen“.

Der Nutzer programmiert nicht selbst und arbeitet an einem Windows-PC. Antworte auf Deutsch, erkläre kurz und verständlich, starte Simulator und Server selbst und sag ihm, welche Adresse er im Browser öffnen soll. Code, Bezeichner und Commits auf Englisch.

## Was sich nicht ändern darf

- `npm install` und `npm start` genügen auf Windows, macOS und Linux.
- `docker build -t oscwebmixer2:latest .` und `docker compose up -d` funktionieren unverändert, mit `network_mode: host` und dem Volume `./config:/webmixer/config`.
- Musiker rufen die Adresse des Servers ohne Zusatz auf (`/`), der Admin `/admin`. Standardport 80.
- Das Pult sieht den Server weiterhin als „DiGiCo iPad“.
- `config/global.json`, `state.json` und `presets.json` bleiben für das Original lesbar, damit ein Zurückwechseln klappt. Neue Einstellungen kommen in eine eigene Datei `config/mixes.json`.
- Alle Originalfunktionen bleiben: Aux-Auswahl, Pegel, Panorama, Gruppen, Icons, Farben, Reihenfolge, Snapshot-Name, Presets, externe OSC-Geräte, Plugins (`handleOSC(message, {broadcast, cache, send})`), DiGiCo-iPads parallel.

Nicht Teil des Projekts: `.exe`/`.dmg`-App, eigene Audio-Verarbeitung, FOH-Funktionen, QR-Codes in der Oberfläche.

## Sicherheit am Pult (gilt immer)

- Entwickle und teste nur gegen `tools/mock-desk.js` auf `127.0.0.1` und, wenn der Nutzer sie gestartet hat, gegen die Offline-Software auf diesem PC über `start-offline-editor.cmd`. Sende nie an ein echtes Pult, außer der Nutzer verlangt es in dieser Sitzung ausdrücklich.
- Erfinde keine OSC-Adressen. Neue Adressen erst nach Mitschnitt am echten Pult verwenden und in `docs/osc-protocol.md` mit Pultmodell und Softwareversion eintragen.
- Nach Verbindung, Wiederverbindung oder Session-Wechsel nie Werte ans Pult senden. Das Pult ist die Wahrheit: erst lesen, dann anzeigen.
- Unbekannte Werte als unbekannt anzeigen und sperren, nicht als 0 oder „Aus“.
- Session-Wechsel: nur die Meldung `/Console/Session/!` vom Pult. Zur Mix-Auswahl geht es danach nur, wenn es den Mix mit gleicher Nummer und gleichem Namen nicht mehr gibt.
- Snapshot-Wechsel (`/Snapshots/Current_Snapshot`): Der Mix bleibt offen, der Server liest Pegel und Panorama neu (`lib/refresh.js`). Nur Abfragen, höchstens 40 pro Sekunde, offene Mixe zuerst. `snapshotReadsPerSecond` in `config/mixes.json` stellt weniger ein, 0 schaltet es aus. Über die Seite „Einstellungen“ gilt es sofort, nach einer Änderung in der Datei erst nach einem Neustart. Es ist nur ein Sicherheitsnetz: Die Aux-Wege der Musiker sind am Pult gegen Snapshots geschützt. Ein weiterer Snapshot beginnt von vorn. Eine fehlende Antwort wird einmal nachgefragt. Antworten, die älter sein können als eine Bewegung, werden verworfen und später neu gelesen.
- Der Fork ist öffentlich. Keine echten IP-Adressen, WLAN-Namen, Passwörter oder Session-Daten committen.

## Bestätigte OSC-Adressen

Quelle ist der Code des Originals. Abfrage jeweils mit angehängtem `/?`.

- `/Console/Channels/?` (Antwort u. a. `/Console/Input_Channels`)
- `/Console/Aux_Outputs/modes` (1 = mono, 2 = stereo)
- `/Console/Session/!` (Session gewechselt, alles neu laden)
- `/Input_Channels/{ch}/Channel_Input/name`
- `/Input_Channels/{ch}/Aux_Send/{aux}/send_level` (dB, -150 bis +10)
- `/Input_Channels/{ch}/Aux_Send/{aux}/send_pan` (0 = links, 0.5 = Mitte, 1 = rechts)
- `/Input_Channels/{ch}/Channel_Input/stereo_mode` (1 = mono, 2 = stereo) und `/Input_Channels/{ch}/Aux_Send/{aux}/send_on` (0 = aus, 1 = an): `stereo_mode` nur lesen. Bei `send_on` sendet nur der Server selbst und nur 1, nie 0 (siehe Rechte). Mitgeschnitten nur mit der SD12-Offline-Software.
- `/Aux_Outputs/{aux}/Buss_Trim/name`
- `/Snapshots/Current_Snapshot`, `/Snapshots/names/?`, `/Snapshots/name`, `/Snapshots/Rename_Snapshot/{n}`

## Rechte

Alles ist verboten, was nicht ausdrücklich erlaubt ist. Der Server entscheidet, nie der Browser.

- **Musiker** (ohne Anmeldung): sehen die Liste der freigegebenen Mixe und wählen einen. Danach dürfen sie nur `send_level` und bei Stereo `send_pan` der dafür sichtbaren Kanäle in genau diesem Mix lesen und ändern. Werte anderer Mixe erhalten sie nicht.
- **Admin** (`/admin`): Passwort über `ADMIN_PASSWORD` wie im Original. Der Schutz gilt für alle Admin-Seiten, Admin-Schnittstellen und Admin-WebSockets. Ohne gesetztes Passwort sind `/admin`, `/classic/admin`, „Alle Mixe“ und alle Schnittstellen dahinter nur vom Server selbst aus erreichbar, andere Geräte sehen `admin/noPassword.html`. Es zählt nur die Verbindung (`isFromServer()` in `lib/adminAuth.js`). Was ein Gerät mitschickt (`Host`, `X-Forwarded-For`), darf nur aussperren, nie einlassen. In Docker Desktop und WSL geht ohne Passwort nichts.
- **Einschalten beim Hochziehen** (`lib/switchOn.js`), die einzige Ausnahme zu „nur Pegel und Panorama“: Ist ein Weg am Pult aus und jemand zieht seinen Pegel höher als zu Beginn der Berührung, sendet der Server erst den Pegel und schaltet dann den Weg ein.
  - Voraussetzung ist, dass der Pegel selbst erlaubt ist (Mix, Kanal, Sperre, Pegelgrenze). Es gilt für Musiker, für „Alle Mixe“ und für `/classic`.
  - Nur der Server entscheidet. Nachrichten mit `send_on` aus einem Browser werden immer abgelehnt. AuxPilot schaltet nie einen Weg aus.
  - Höchstens einmal je Berührung. Schaltet jemand den Weg am Pult aus, während der Fader gehalten wird, bleibt er bis zur nächsten Berührung aus.
  - Leiser stellen, Panorama, Antippen, Öffnen, Presets, Snapshots und neu Verbinden schalten nichts ein, ein unbekannter Zustand auch nicht. Weitere OSC-Geräte lösen es nicht aus.
  - Schalter `switchOnSends` in `config/mixes.json`, Seite „Einstellungen“, Standard an.
- Jede Nachricht wird geprüft: Adresse, Mix, Kanal, endliche Zahl, Wertebereich, eingestellte Pegelgrenze.
- OSC per UDP nimmt der Server nur vom eingetragenen Pult und von eingetragenen externen Geräten an.
- Zu jeder Regel gehört ein Test, der sie zu umgehen versucht.

## Fehler im Original, zuerst beheben

1. Jeder WebSocket-Client kann beliebige Adressen und Werte ans Pult schicken.
2. Jedes Gerät im Netz kann per UDP an den OSC-Port Befehle schicken, die ans Pult weitergereicht werden.
3. `/config`, `/aux`, `/channels` und `/api/presets/*` haben keinen Admin-Schutz.
4. Nach `/Console/Session/!` startet ein zweiter WebSocket-Server auf demselben HTTP-Server (`handleUpgrade() was called more than once`).
5. Der Server lauscht auf allen Netzwerkkarten. Neu: Umgebungsvariable `BIND_ADDRESS` für HTTP und UDP und die Netzwerkwahl unter „Einstellungen“, Standard wie bisher alle.
6. Doppeltipp setzt einen Fader auf -150 dB.
7. `tools/mock-desk.js` liest die veraltete `config.json` statt `config/global.json`.
8. `npm audit` meldet Hinweise. Prüfen, welche hier wirklich relevant sind.

## Oberfläche

Maßgeblich ist der Entwurf in `entwurf/`. Farben, Maße, Texte und Verhalten von dort übernehmen. Die Dateien brauchen eine eigene Laufzeit: als Quelltext lesen, nicht ausliefern. Namen, Werte und Adressen darin sind Beispiele.

| Datei | Zeigt |
|---|---|
| `Handy.dc.html` | Mix-Auswahl, Fader, Bühne am hochkant gehaltenen Handy |
| `Handy-quer.dc.html` | dasselbe am quer gehaltenen Handy |
| `Tablet.dc.html` | dasselbe auf iPad und Tablet, quer und hoch (`Tablet-hoch.dc.html` bindet sie nur ein) |
| `Main.dc.html` | alle Mixe am Computer, nur für den Admin |
| `Zentrale.dc.html` | das ganze Admin-Panel unter `/admin`, samt der Beispielregeln `GROUPS`, `suggest` und `pagesOf` |

### Musiker

- Start mit „Welcher Mix ist deiner?“. Ein Tipp öffnet den Mix. Das Gerät merkt sich die Wahl, „Mix wechseln“ führt zurück. Belegte Mixe zeigen „wird benutzt“ und fragen vor dem Öffnen nach.
- Handy, iPad und andere Tablets sind gleichrangig, im Browser auf iOS, iPadOS und Android.
  - Die kürzere Seite des Browserfensters entscheidet: unter 600 px Handy-Ansicht, sonst Tablet-Ansicht. Ein quer gehaltenes Handy ist kein Tablet.
  - Handy hochkant: Fader waagerecht, 8 Kanäle pro Seite, Umschalter zwischen Fader und Bühne. Kopfzeile 52 px. Unten eine schmale Zeile mit „‹“, Gruppenname, „›“ und „Mehr“. „Mehr“ klappt Panorama und alle Gruppenknöpfe aus (drei nebeneinander), „Weniger“ wieder ein. Anfangs eingeklappt, das Gerät merkt sich die Einstellung. Bei nur einer Seite entfallen die Pfeile.
  - Handy quer: Fader senkrecht wie am iPad, dieselben 8 Kanäle wie hochkant. Kopfzeile und Knöpfe stehen in einer Spalte links, die Fader bekommen die ganze Höhe.
  - Handy quer, „Mehr“: Panorama und Gruppen stehen unter den Fadern. Ist das Fenster niedriger als 360 px oder gibt es mehr als 6 Gruppenknöpfe, erscheinen sie anstelle der Fader und klappen nach der Wahl einer Gruppe wieder zu. Unter 360 px liegt „Mix wechseln“ unter „Mehr“, „Sperren“ bleibt sichtbar.
  - Handy: Das Schloss für „Panorama fixieren“ ist auf der Bühne und bei „Mehr“ immer erreichbar. Ist es aktiv, bleibt es auch eingeklappt und in der Fader-Ansicht sichtbar.
  - Abstand zu Kamera-Aussparung und Home-Balken über `env(safe-area-inset-*)`.
  - Tablet: Fader senkrecht im Pult-Look, umschaltbar zwischen „Fader“, „Bühne“ und „Beides“. 12 Kanäle nebeneinander, ein Kanalzug nie schmaler als 64 px, sonst weniger Kanäle pro Seite. Faderkappe 30 × 40 px, greifbar ist die ganze Faderfläche.
  - Tablet quer, „Beides“: Fader links, Bühne rechts.
  - Tablet hoch, „Beides“: Fader oben, Bühne darunter. Wird es niedrig, behalten die Fader mehr Höhe. Nur in fast quadratischen Fenstern unter 800 px Höhe stehen beide nebeneinander.
  - Drehen des Geräts behält Mix, Gruppe und ausgewählten Kanal. Die Ansicht richtet sich nach der Fensterbreite, nicht nach dem Gerätetyp, damit auch Split View auf dem iPad funktioniert.
  - Beim Wechsel der Ansicht und beim Drehen bleibt der gewählte Kanal gewählt, und es erscheint die Seite, auf der er liegt.
  - Drehen oder eine neue Fenstergröße während einer Bewegung beendet sie. Es gilt der letzte Wert davor, nichts springt, und es geht kein Wert ans Pult, der nur durch die neue Größe entsteht.
  - Lange Kanalnamen kleiner schreiben oder umbrechen, nicht abschneiden.
- Gruppen und Seiten: Weitere Kanäle erreicht man über Knöpfe unten, nicht durch Scrollen.
  - Grundlage sind die Abschnittstitel aus dem Admin-Bereich (`state.json`), kein zweites Gruppensystem. Ohne Titel schlägt `web/app/suggest.js` Gruppen nach dem Kanalnamen vor (Deutsch und Englisch). Der Admin hat immer Vorrang.
  - Gezählt werden nur sichtbare Kanäle. Leere Gruppen haben keinen Knopf. Passt alles auf eine Seite, gibt es keine Knöpfe. Zu große Gruppen werden geteilt („Drums 1“, „Drums 2“).
  - Gesang und Zuspieler kommen zusammen, wenn sie auf eine Tablet-Seite passen. Unbekannte Namen kommen zu „Weitere“.
  - Fader und Bühne zeigen dieselbe Seite. Ein Seitenwechsel überträgt nie einen Wert auf einen anderen Kanal.
- Farbe und Symbol je Kanal gelten für alle Mixe. Nur die 8 Farben aus `lib/channelColours.js`. Ohne Einstellung werden sie nach dem Namen vorgeschlagen. Fader zeigen Symbol und Name, die Bühne nur Farbe und Name.
- Stereokanäle: ein Kanalzug, auf der Bühne mit Linie von L bis R. „100 % L“ und „100 % R“ sind gesperrt, „Mitte“ und Ziehen bleiben. Reihenfolge der Quellen: Wahl des Admins, dann Pult, dann Vorschlag nach Namen (`lib/channelStereo.js`).
- Steht ein Weg am Pult auf aus, zeigt der Kanal überall „Am Pult aus“. Der Fader bleibt bedienbar, Hochziehen schaltet den Weg ein (siehe Rechte). Die Anzeige verschwindet erst, wenn das Pult das bestätigt. Unbekannt heißt: Es steht nichts da.
- Pegel hinter den Fadern bleiben ohne Daten unsichtbar. Es gibt noch keine bestätigte OSC-Adresse dafür. Nur der Simulator schickt Beispielwerte, sichtbar mit „Beispielpegel“ beschriftet.
- Während etwas gezogen wird, bewegt sich auf der Bühne nur dieser Kanal. Stapel und Zahlen ordnen sich erst, wenn nichts mehr gehalten wird. Gezeichnet wird höchstens einmal pro Bild und nur, was sich geändert hat (`web/app/frame.js`). Das Senden wartet nie darauf (`test/smooth.test.js`).
- Fader und Bühne sind zwei Ansichten derselben Werte. Jede Änderung ist sofort in beiden und auf allen Geräten sichtbar.
- Fader sind relativ: Berühren wählt nur aus, erst Ziehen ändert. Kein Doppeltipp-Reset. Mehrere Finger gleichzeitig. Scrollen bewegt keinen Fader.
- Bühne: waagerecht = Panorama, näher am Musiker = lauter, oberer Rand = aus.
- Tasten „100 % L“, „Mitte“, „100 % R“ für den gewählten Kanal, in der Admin-Ansicht je Kanal.
- Mono sperrt das gesamte Panorama: Tasten, Regler und waagerechtes Ziehen.
- „Panorama fixieren“ auf der Bühnenseite, auf Handy und Tablet (quer und hoch):
  - Aktiv ändert Ziehen auf der Bühne nur die Lautstärke, das Feld bewegt sich nur senkrecht. „100 % L“, „Mitte“ und „100 % R“ sind überall gesperrt, auch in der Fader-Ansicht.
  - Ein- und Ausschalten ändert keinen Wert und sendet nichts ans Pult.
  - Der Zustand ist jederzeit deutlich sichtbar (Schloss-Symbol und hervorgehobene Taste).
  - Gilt für den ganzen Mix, aber nur auf diesem Gerät, das sie sich je Mix merkt, auch nach dem Neuladen. Standard ist aus. Ändert jemand anderes das Panorama, wandert das Feld weiterhin mit.
  - Bei Mono wird die Taste nicht angezeigt. „Sperren“ bleibt davon unabhängig und sperrt weiterhin alles.
- In-Ear zeigt Fader und Bühne, Monitorbox nur Fader.
- „Sperren“ schützt vor versehentlichem Berühren.
- Verbindungsverlust groß anzeigen und Bedienung sperren.
- Neu laden, Handy entsperren und kurzer WLAN-Ausfall: Der Mix ist nach höchstens 2 s wieder bedienbar, mit derselben Ansicht, Gruppe, Auswahl und Sperre. Bis dahin steht dort sofort „Verbinde …“, nie eine leere Seite.
  - **Einen Verbindungsversuch nie abbrechen, bevor er fertig aufgebaut ist**, auch nicht beim Verlassen der Seite. Grund: Safari am iPhone hält eine neue Live-Verbindung oft zurück, bis die Seite noch etwas anderes vom Server abruft. Mit dem früheren Abbruch nach 1 s hingen 5 von 10 Versuchen über 15 s (iOS 26.3.1, Test vom 23.12.2026), und nach einem Abbruch erholt sich Safari womöglich gar nicht (WebKit 228296). `test/connection.page.test.js` verhindert, dass der Abbruch zurückkommt.
  - Hängt ein Versuch 0,3 s, folgt ein leerer Webabruf (`/alive`, nie aus dem Zwischenspeicher), dann weitere im Abstand von mindestens 1 s, bis die Verbindung steht. Er enthält keine Werte und keine Befehle. **Nie mehr als einer ist offen** (`web/app/alive.js`), nach 2 s ohne Antwort wird er abgebrochen, erst dann startet der nächste. Sonst stauen sie sich, und der Browser hat keine Verbindung mehr frei, um die Seite neu zu laden.
  - Nach 2 s kommt ein zweiter Versuch dazu, nie mehr als zwei gleichzeitig. Der erste, der steht, wird benutzt und meldet sich mit `{"claim": true}` beim Server. Der andere bekommt nichts, darf nichts, zählt nicht als Gerät und wird geschlossen, sobald er aufgebaut ist.
  - Antwortet der Server 5 s lang auf die Webabrufe, ohne dass die Live-Verbindung zustande kommt, lädt die Seite sich selbst neu (`web/app/autoReload.js`). Chrome würde sonst fast 4 Minuten warten. Nur wenn sie sichtbar ist, höchstens einmal in 30 s, und nach zwei vergeblichen Versuchen nicht mehr.
  - Bewegungen aus der Zeit ohne Verbindung werden nie nachgesendet. Befehle tragen die Uhrzeit des Geräts, der Server verwirft, was über 1,5 s unterwegs war, und die Seite liest die Werte neu.
  - „Neu laden“: am Handy unter „Mehr“, am Tablet als Symbol in der Kopfzeile, nach 3 s auch bei „Verbinde …“. Während einer Bewegung und bei „Sperren“ ohne Wirkung. Antwortet der Server nicht, wird nicht neu geladen, sonst stünde man auf dem Home-Bildschirm vor einer Fehlerseite.
  - Beim Verlassen der Seite meldet sie sich ab, bei der Rückkehr prüft sie die Verbindung. Das eigene Gerät sieht seinen Mix nie als „wird benutzt“.
  - Kein zweiter Zugang zum Pult über normale Webabrufe, außer der Nutzer gibt ihn frei. Der Plan dafür liegt als Reserve in `docs/fallback-plan.md`.
  - Oberfläche und Server vergleichen ihre Version (`lib/version.js`, aus dem Inhalt der Dateien berechnet). Passen sie nicht zusammen, lädt die Seite einmal neu. Hilft das nicht, zeigt sie gesperrt „Server neu starten“, und der Server warnt im Protokoll.
- Herunterziehen im Mix lädt die Seite nicht neu. Listen, die scrollen müssen, scrollen weiter.
- Ohne Adressleiste: „Zum Home-Bildschirm“ mit eigenem Symbol und dem Namen AuxPilot, ohne HTTPS, Internet oder Service Worker. Hinweis dazu an iPhone und iPad auf der Mix-Auswahl, bis man ihn schließt. Andere Geräte mit Vollbild-Funktion bekommen dort die Taste „Vollbild“, das iPad nicht, weil Wischen das Vollbild beenden kann. Endet das Vollbild, enden auch alle Bewegungen mit dem letzten Wert.

### Admin-Panel (Phase 3)

- Ziel: Ein Mix ist in unter einer Minute fertig. Eine Seite unter `/admin` mit festem Menü: Übersicht, Mixe, Kanäle, Presets, Einstellungen. Für Computer und iPad quer, auf schmaleren Fenstern bleibt alles erreichbar. Statt „Webmixer“ aus den Entwürfen heißt es „AuxPilot“.
- **Übersicht:** Verbindung zum Pult, Adresse für die Musiker, alle Mixe mit Zahl der verbundenen Geräte (Tipp öffnet die Einstellungen), „Alle Mixe öffnen“. Ohne Passwort ein deutlicher Hinweis.
- **Mixe, je Mix:** Name, In-Ear oder Monitorbox, Stereo oder Mono (Mono am Pult bleibt mono), frei oder gesperrt, höchster Pegel, Reihenfolge, Farbe, sichtbare Kanäle. Kanäle nach Gruppen, ein Tipp auf den Gruppennamen schaltet die ganze Gruppe. „Alle“, „Keine“, „Auf alle Mixe übertragen“.
- **Kanäle, für alle Mixe:** einen oder mehrere wählen und Gruppe, Farbe, Symbol, Stereo oder Mono gemeinsam einstellen, Name und Reihenfolge nur einzeln. „Alles automatisch nach Namen“, „Namen vom Pult laden“. Alle Symbole aus `web/images/instruments`, die häufigsten zuerst.
- Eigene Namen sind reine Anzeigenamen und gehen nicht ans Pult (das Original sendet sie).
- Einstellungen eines Kanals merken sich den Namen, der beim Einstellen galt (`name` in `mixes.json`). Passt er nicht mehr zum Pult: Hinweis am Kanal und Zusammenfassung oben mit „Einstellungen behalten“ und „Neu nach Namen“, nichts ändert sich automatisch.
- **Presets:** speichern, laden, löschen, mit den neuen Einstellungen aus `mixes.json`. Presets des Originals lassen sich laden, `presets.json` bleibt für das Original lesbar.
- **Einstellungen:** Adresse und Ports, ausführliches Protokoll, `snapshotReadsPerSecond`, weitere Geräte mit allen Feldern des Originals. Neue Adressen und Ports gelten erst nach „Speichern und neu verbinden“, die Werte werden vorher geprüft. Fehlt danach das Pult, wird das deutlich gesagt, und die Seite bleibt erreichbar. Neuer Webserver-Port: neue Adresse zeigen.
- **Alle Mixe am Computer:** wie `Main.dc.html`, die Linie unter der Faderkappe neutral grau `#8C949C`, mit Farben, Symbolen, Gruppen und gesperrten L/R-Tasten wie bei den Musikern. Nur von hier und nur mit Passwort darf der Admin Pegel und Panorama verstellen. Alle anderen Admin-Seiten senden keine Namen, Farben oder Pegel ans Pult.
- **Im Betrieb:** „Mixe“ und „Kanäle“ gelten sofort, bei den Musikern ohne Neuladen. Kein Fader springt, keine Bewegung geht auf einen anderen Kanal über. Wird ein Mix gesperrt oder ein Kanal verborgen, während jemand ihn bedient, endet die Bedienung mit einem kurzen Hinweis.
- Rückfrage vor: Sperren eines Mixes, in dem gerade jemand mischt (mit der Zahl der Geräte, der Server prüft sie), Preset laden, Löschen, „Auf alle Mixe übertragen“, „Alles automatisch nach Namen“, „Namen vom Pult laden“.
- Arbeiten zwei Admins gleichzeitig, überschreibt keiner unbemerkt die Änderungen des anderen.
- Ein Wert über der Pegelgrenze bleibt unverändert, der Musiker kann ihn nur senken.
- Beim ersten Start vorhandene Einstellungen übernehmen. Das alte Panel bleibt bis zur Abnahme mit demselben Schutz unter `/classic/admin` erreichbar (`/classic` ist die alte Musiker-Oberfläche) und sendet auch keine Namen mehr ans Pult.
- **Dateien** (`lib/config/safeFiles.js`): Vor der ersten Änderung kopiert der Server `config` nach `config/backup-JJJJ-MM-TT` (älter: `sicherung-…`). Klappt das nicht, speichert er nichts und sagt es. Gespeichert wird immer in eine Zwischendatei, die dann umbenannt wird. Beschädigte Dateien werden nie überschrieben; nur bei `mixes.json` startet er nicht, wegen der Pegelgrenzen.
- Vor dem Laden eines Presets den Stand als „Vor dem Laden“ ablegen. Musiker bleiben danach in ihrem Mix, wenn es ihn noch gibt und er frei ist. Preset-Dateien enthalten nie das Passwort.
- Hat ein Mix keine sichtbaren Kanäle, sieht der Musiker einen kurzen Hinweis.
- Der Rückweg zum Original steht Schritt für Schritt in `docs/docker.de.md`.
- Die Seite (`admin/panel/`) fragt jede Sekunde `/admin/overview` ab, nie mehr als eine Anfrage gleichzeitig. War der Server weg, lädt sie sich neu, damit der Browser nach dem Passwort fragen kann.
- Nach jedem Teilschritt anhalten und dem Nutzer sagen, wie er ihn ansehen kann.

### Technik der Oberfläche

- Reines HTML, CSS und JavaScript als ES-Module, kein Framework und kein zusätzlicher Build-Schritt zum Starten. In kleine Dateien aufteilen.
- Bedienung per Pointer Events. Bewegung direkt im DOM. Höchstens etwa 30 Nachrichten pro Sekunde und Fader, der Endwert wird immer gesendet.
- Während ein Finger einen Fader hält, überschreiben eingehende Werte ihn nicht.
- Keine Inhalte aus dem Internet laden, das WLAN hat womöglich keinen Zugang. Schrift in dieser Reihenfolge (`--font` in `web/app/base.css`): News Gothic MT Pro, News Gothic MT, News Gothic, News Cycle, sans-serif. Mitgeliefert wird nur News Cycle (OFL, 400 und 700). News Gothic ist eine Kaufschrift und darf weder ins Repository noch ins Docker-Image.
- Namen passt `web/app/fitText.js` ein. Es zählt Zeilen, weil jede Schrift andere Höhen hat. Nie bei jedem Wert messen, das macht „Beides“ langsam.
- Logo und App-Symbol: Vorlagen in `entwurf/logo/`. Pegel hinter den Fadern: `#1C8A4A`.
- Bedienflächen mindestens 44 px, einzige Ausnahme sind die drei schmalen Panorama-Tasten der Admin-Ansicht. Lesbar bei wenig Licht.
- Mixing Station ist nur Vorbild für die Bedienlogik. Keine Logos, Icons oder Grafiken übernehmen.
- Alte Oberfläche bis zur Abnahme unter `/classic`, mit denselben Rechten wie die neue.

## Befehle

```bash
npm install
npm run mock-desk -- --channels 48 --auxes 12   # simuliertes Pult
npm start                                       # Webmixer
npm test
npm run build                                   # nur nach Änderungen an web/mixer.js oder web/mixer.css
```

Beispielband mit 37 Kanälen und Beispielpegeln:

```bash
node tools/mock-desk.js --band --meters --auxes 12 --host 127.0.0.1
npm start -- --simulator
```

`tools/example-mixes.json` ist die passende `config/mixes.json`. `/Simulator/…` ist keine Pult-Adresse: Der Webmixer nimmt sie nur mit `--simulator` und nur vom Pult an und sendet selbst nie etwas dorthin. In diesem Betrieb protokolliert er auch die Zeiten des Verbindungsaufbaus (`[TIME]`), ohne Adressen und Gerätenamen.

Nur in diesem Betrieb gibt es `/verbindungstest` (`lib/connectionTest/`). Die Seite lädt sich selbst neu und vergleicht in vier getrennten Teilen mehrere Varianten des Verbindungsaufbaus, darunter die App selbst, `/classic` und das Lesen über Webabrufe. Teil 4 misst die Rückkehr nach dem Sperren. Die Seite kann keinen Mix öffnen und nichts ans Pult senden.

### Startdateien

Alle rufen `tools/start.js` auf (nur eingebaute Module): Node-Version prüfen, fehlende Pakete holen (`lib/packages.js`, ohne Git, danach ohne Internet), Passwort abfragen, Rechner wach halten (`lib/keepAwake.js`, Windows über PowerShell im selben Fenster, Mac `caffeinate`), Server mit `--portable` starten. Der Server zeigt damit groß die Adresse für die Musiker. Er endet, wenn das Startprogramm endet.

| Datei | Zweck | Einstellungen |
|---|---|---|
| `start-windows.cmd`, `start-mac.command` | echter Betrieb | `config` |
| `start-demo.cmd`, `start-demo.command` | Ausprobieren mit Simulator (`--demo`) | `demo` |
| `start-offline-editor.cmd` | Offline-Software auf diesem PC (`--offline-editor`) | `offline` |

- Das Passwort erscheint nur als Sterne, wird nirgends gespeichert und nur an den Server übergeben. Keine versteckten Fenster, keine verschlüsselten Befehle, keine geänderten PowerShell-Einstellungen. Meldet Defender etwas: anhalten.
- `npm start` macht nichts davon. Keine `.exe`, keine `.dmg`, kein Installationsprogramm.
- `.command` braucht LF und das Ausführrecht in Git, `.cmd` CRLF (`.gitattributes`).
- Auf einem Mac hat der Nutzer es ausprobiert, es läuft.

### Netzwerke

`lib/network.js`, gespeichert als `networks` (`musicians`, `console`) in `mixes.json`, jeweils der Name des Anschlusses oder nichts für alle. Der Webserver bleibt auf allen Adressen, weil macOS Port 80 nur so ohne Sonderrechte erlaubt, und prüft jede Verbindung. Der OSC-Port öffnet nur auf dem gewählten Anschluss. Fehlt ein gewählter Anschluss, wird das gemeldet und kein anderer genommen, alle 5 s wird neu nachgesehen. Am Rechner selbst öffnet sich alles immer. `BIND_ADDRESS` ist stärker.

`start-offline-editor.cmd` startet AuxPilot für die Offline-Software eines Pults auf diesem PC, ohne Simulator und mit eigenen Einstellungen im Ordner `offline` (nie in Git oder Docker). `tools/prepare-offline.js` prüft vorher Adresse und Ports. Mit `--offline` (`lib/offline.js`) ist nur dieser PC als Pult oder weiteres Gerät erlaubt, das prüft auch jedes Senden. Die Demo läuft ebenfalls damit. Die Offline-Software öffnet Send (8000) und Receive (9000) selbst, auf allen Adressen. Deshalb hört AuxPilot mit `--offline` nur auf der eingetragenen Pult-Adresse (`getListenAddress()`), dann lässt Windows beide zu. So geprüft mit SD12 (Version offen). Hört auf 9000 niemand, ist External Control in SD12 noch nicht aktiv. `start-offline-editor.cmd --capture` (`lib/capture.js`) schreibt alle OSC-Nachrichten beider Richtungen nach `offline/recordings`, auch abgelehnte. Diese Dateien enthalten Namen aus der Show und kommen nie ins Repository.

Im Simulator-Betrieb ist die Pult-Adresse `127.0.0.1`. Ist Port 80 belegt, in `config/global.json` einen anderen eintragen.

## Phasen

0. **Fundament:** Tests für das heutige Verhalten, Simulator um Session-Wechsel, Aussetzer und Mono/Stereo je Aux erweitern.
1. **Sicherheit:** Fehlerliste oben, Rechte.
2. **Musiker-Oberfläche:** Mix-Auswahl, Fader, Bühne, für Handy und Tablet.
3. **Admin-Panel:** neue Admin-Seiten.
4. **Abnahme:** Test auf dem Mac mit echtem Pult durch den Nutzer, dann Version `v3.0.0` und Anleitung für Update und Rückweg.
5. **Danach:** EQ des Aux-Ausgangs, falls das Pult ihn freigibt. Nie den Kanal-EQ anbieten, er verändert den Saalton. Standard gesperrt, Freigabe je Mix.

Phasen nicht vermischen. Vor jeder Phase einen kurzen Plan zeigen und auf Freigabe warten.

### Stand (28.12.2026)

- **Phase 0 und 1:** abgenommen.
- **Phase 2:** vorläufig abgenommen. Neu laden, Entsperren und WLAN-Ausfall am iPhone (iOS 26.3.1) und das Drehen am iPad sind bestanden. „Beides“ hinkt am echten iPad leicht hinterher, das ist angenommen.
  - **Offen vor dem ersten Einsatz** (macht der Nutzer): das iPhone nach dem iOS-Update.
- **Phase 3:** abgenommen.
- **Branches:** Öffentlich ist nur `main`. Die Branches `phase-…` sind alte Zwischenstände, bleiben lokal und werden nie hochgeladen. Neue Arbeit beginnt auf `main`.
- **Echte Pulte:** Der Nutzer hat AuxPilot an SD12 und SD10 geprüft. Ob diese Einzelheiten dabei waren, ist offen:
  - Nachlesen nach Snapshots in dieser Reihenfolge prüfen, jeweils unter „Einstellungen“ ändern: zuerst mit 0 (aus) verbinden, dann mit 10, dann mit 40.
  - Schickt ein Snapshot nie `/Console/Session/!`? Bleiben alle Mixe offen, stimmen alle Fader, auch bei Überblendzeiten? Verträgt das Pult die Abfragen?
  - Ein Snapshot, der einen Mix umbenennt, während ein Handy gesperrt ist: Das Handy landet heute in der Mix-Auswahl. Absichtlich so gelassen.
  - Verbindung als „DiGiCo iPad“, echter Session-Wechsel, Namen, Mono/Stereo, DiGiCo-iPads parallel, Ladezeit, externe OSC-Geräte, Klang eines Stereokanals, Adresse für Pegelanzeigen.

### Was man über den Code wissen muss

- Offline-Software, Stand 27.12.2026: Verbindung, Namen, Mono/Stereo, Skala, 40 Abfragen pro Sekunde, Snapshot und Session-Wechsel geprüft (`docs/osc-protocol.md`). Offen: Hören am Stereokanal. „Commands Allowed“ bietet unter „load“ nur zwei fertige Listen und „clear all“, einzelne Befehle lassen sich nicht erkennbar abschalten. Vorerst nichts weiter tun, keine eigenen Listen bauen.
- SD12 meldet jede Änderung nach etwa 30 ms zurück, der Simulator auch (`--echo`). Ältere Rückmeldungen überholter Werte verwirft der Server (`lib/echoes.js`). Fehlt die letzte, fragt er einmal nach.
- Beobachtet, noch nicht genutzt: `/Console/Session/Filename` (Name der Session).
- Fragen ans Pult laufen über `lib/questions.js`: höchstens 40 pro Sekunde, nichts doppelt, solange eine Antwort unterwegs sein kann. Ob Kanäle stereo und Wege an sind, wird nebenbei gefragt, jeweils höchstens dreimal (`askForOptional()`).
- Einschalten beim Hochziehen: Ein höherer Pegel allein schaltet am Pult nichts ein, dafür braucht es `send_on` 1. An der Offline-Software geprüft: Der Weg bleibt an, Pegel und Panorama ändern sich nicht.
- Seite „Alle Mixe“: `admin/panel/allMixes.js` und `stripParts.js`, sonst dieselben Bausteine wie bei den Musikern (`web/app/model.js`, `faders.js`, `connection.js`). Die Verbindung ist `/admin?panel=1` mit dem Schlüssel aus `/admin/token`. Der Server (`mayUseSend()`) nimmt Pegel und Panorama nur von dort, nur im offenen Mix und nur mit gesetztem Passwort, auch am PC selbst.
- Weitere Geräte: Sind welche eingetragen, steht das in der „Übersicht“ (`senders`). Die Sprache wird nur global im Admin-Panel umgestellt.
- Ändern sich weder Adresse noch Ports, speichert die Seite „Einstellungen“ ohne Rückfrage und ohne neue Verbindung.
- Seite „Einstellungen“: `GET` und `POST /admin/settings`. `lib/settings.js` prüft, `applyConnectionChange()` und `changeConnection()` in `index.js` führen aus: neue Ports zuerst öffnen, dann alle Dateien speichern, erst dann umschalten. Das alte Formular unter `/classic/admin` nutzt denselben Weg.
- Bis das Pult mit neuen Einstellungen geantwortet hat, stehen die vorherigen als `previousSettings` in `mixes.json`. Ein zweiter falscher Versuch ersetzt sie nicht.
- Weitere Geräte dürfen fast jede Adresse ans Pult senden (außer `/Console/…`), ohne Freigabe, sichtbare Kanäle und Pegelgrenze, und bekommen alle Änderungen. Erkannt werden sie nur an der IP-Adresse. Das ist wie im Original.
- **Sprache:** Umschalter „English / Deutsch“ im Menü und oben unter „Einstellungen“ (`POST /admin/settings` mit `action: "language"`, `changeLanguage()` in `index.js`), gespeichert als `language` in `mixes.json`, Standard Englisch. Das Pult heißt auf Englisch überall „console“. Der Wechsel kommt mit den Einstellungen zu allen Geräten, ohne Neuladen, ohne neue Verbindung und ohne Nachricht ans Pult.
  - Alle Texte stehen in `lib/texts/de.json` und `en.json`, immer in beiden. Der Server liest sie mit `text()` aus `lib/texts.js` und setzt sie mit `fillPage()` in die Seiten ein (`data-text`, `data-label`). Musiker bekommen nur den Teil `app`. Im Browser: `web/app/texts.js`, `later()` für Texte, die der Sprache von selbst folgen, `translate()` der Ansichten für den Rest. Nie `text()` beim Laden eines Moduls aufrufen.
  - Kein Text im Code. `test/language.test.js` meldet fehlende, überzählige und fest eingetragene Texte.
  - Gruppen aus Vorschlägen werden mit deutschem Namen gespeichert und nur in der Anzeige übersetzt (`isGroupSuggested`). Selbst getippte Namen bleiben.
  - „Vor dem Laden“ erkennt der Server an `automaticPreset` in `mixes.json`, nur ohne diesen Eintrag noch am Namen. Beide Namen sind reserviert.
  - Das Protokoll im Serverfenster ist immer Englisch. `/classic` und `/verbindungstest` bleiben, wie sie sind.
  - Die Testhilfe startet mit `language = "de"`, weil viele Tests deutsche Texte vergleichen. `null` heißt neue Installation.
  - Seiten im Admin-Panel: `#overview`, `#all-mixes`, `#mixes`, `#channels`, `#presets`, `#settings`.
  - Bilder der READMEs: `docs/images/en` und `docs/images/de`, `social-preview.png` auf Englisch.
- `test/allMessages.test.js` schickt jede denkbare Nachricht als Musiker, Admin und ohne Passwort. Die Tabelle dazu steht in `docs/security.md`, beide zusammen pflegen.
- Der alte Admin-Bereich wird nur neu verbunden, wenn sich etwas geändert hat (`buildSettings()`). Der Snapshot-Name zählt nicht.
- Seite „Presets“: `lib/presets.js` prüft und vergleicht, `applyPresetChange()` und `loadPreset()` in `index.js` führen aus. Schnittstellen: `GET /admin/presets`, `GET /admin/presets/:uuid` (was das Laden bewirken würde), `GET /admin/presets/:uuid/download`, `POST /admin/presets`.
- `presets.json` behält genau die Felder des Originals. Alles Neue steht unter `presets` in `mixes.json`, je Preset mit den Namen am Pult. Passend heißt gleiche Nummer und gleicher Name am Pult. Presets ohne diese Namen (aus dem Original) werden nach Nummern zugeordnet und ersetzen nur, was sie enthalten.
- Mehrere Dateien speichert `saveTogether()` in `lib/config/configManager.js`: alle oder keine. Während des Speicherns steht der Rest unter `unfinished` in `mixes.json`, nach einem Absturz führt der nächste Start es zu Ende.
- Den Namen der Pult-Session kennen wir nicht, dafür gibt es keine bestätigte OSC-Adresse. Angezeigt wird er nur, wenn er im Preset steht.
- Seite „Kanäle“: `POST /admin/channels` (`lib/channelAdmin.js`), Reihenfolge und Gruppen rechnet `admin/panel/arrange.js` aus. Symbol, Reihenfolge und Gruppentitel stehen in `state.json`, alles andere unter `channels` in `mixes.json`: `name` (Name am Pult beim Einstellen), `ownName`, `colour`, `stereo`, `noIcon`, `autoGroup` (vorgeschlagene Gruppe, damit selbst gewählte erkennbar bleiben).
- Ohne Titel sind alle Gruppen Vorschläge. Die erste selbst gewählte Gruppe macht aus allen Vorschlägen Titel.
- „Rückgängig“ gilt für die letzte große Änderung, nur bis zur nächsten Änderung an den Kanälen und nur bis zum Neustart.
- Seit Schritt 2 hat jeder Mix seine eigene Kanalauswahl (`channels` in `mixes.json`). Bis zur ersten Änderung gilt die gemeinsame Auswahl aus `state.json`. Danach wirkt „Channels“ im alten Admin-Bereich für diesen Mix nicht mehr.
- Änderungen gehen über `POST /admin/mixes` (`lib/mixAdmin.js`). Jede nennt den Stand, den der Admin gesehen hat, sonst wird sie abgelehnt. Danach schickt `pushConfig()` allen Musikern die neuen Einstellungen, ohne neue Verbindung.
- **Docker und Linux** (28.12.2026, Debian 13 in einem LXC-Container): Bauen, Port 80, Schreiben in `config`, Neustarts, Update, Rückweg und alle Tests geprüft. Auch mit der SD12-Offline-Software geprüft.
- Das Image startet kurz als root und übergibt nur `config` an `node` (`tools/docker-start.sh`), danach läuft es ohne root. Port 80 geht über das Recht `cap_net_bind_service` an Node. `sh test/docker.sh` prüft das unter Linux mit Docker und gehört nicht zu `npm test`. Shell-Skripte brauchen LF (`.gitattributes`).
- Zwei gleichnamige Ordner sind für Docker Compose dieselbe Installation, der zweite ersetzt den Container des ersten. Probe-Installationen deshalb immer in einem anders benannten Ordner. Docker ist auf diesem PC nicht installiert. Anleitung für den Einbau: `docs/docker.md` und `docs/docker.de.md`, immer zusammen pflegen. Unter Linux ohne Docker braucht `npm start` für Port 80 eine Erlaubnis (README).
- Jeden Schritt mit In-Ear Stereo, In-Ear Mono und Monitorbox, mit 48 Kanälen und mit zwei Geräten testen.
- Bei kleinem Fenster hochkant (etwa 390 × 664) scrollen die Fader etwas, solange „Mehr“ offen ist.
- Die READMEs haben den Titel „AuxPilot OSCWebmixer2“, vom Nutzer so gewählt. Oberfläche und Repository heißen AuxPilot. Der Name ist endgültig. Weder „DiGiCo“ noch „SD“ gehören hinein. Lokaler Ordner und Docker-Name `oscwebmixer2` bleiben unverändert. Die Schlüssel im Browser-Speicher (`monitorpilot.…`) heißen absichtlich weiter so, sonst vergäßen alle Geräte ihren Mix und ihre Einstellungen.

## Arbeitsweise

- Ein Branch je Aufgabe, kleine Commits. Fehlerbehebungen getrennt von der neuen Oberfläche, damit sie dem Original angeboten werden können.
- Zu jeder Fehlerbehebung ein Test, der vorher fehlschlägt.
- Am Ende jedes Schritts eine Sicherung aller Branches: `git bundle create ../austausch/sicherung/AuxPilot-JJJJ-MM-TT.bundle --all`, mit `git bundle verify` prüfen, die letzten drei behalten. Nichts aus `config`, keine `.env`, keine Passwörter. Nicht hochladen.
- Fertig heißt: Tests grün, gegen den Simulator im Browser geprüft, Oberfläche in 390 × 844, 744 × 1133, 820 × 1180, 1024 × 768 und 1180 × 820 px angesehen.
- Pull Requests ans Original nur, wenn der Nutzer es verlangt.
- Neue Abhängigkeiten nur mit Begründung.
- `LICENSE` bleibt unverändert, das Original wird in der README genannt.
- Auf GitHub ist Englisch die Hauptsprache: `README.md`, alles unter `docs/`, Commit-Texte, Kurzbeschreibung und Themen. Deutsch gibt es nur als `README.de.md`, `docs/docker.de.md` und `docs/portable.de.md`. Alte Commits bleiben, wie sie sind.
- `README.md` (Englisch) und `README.de.md` (Deutsch) werden immer zusammen gepflegt, Einzelheiten kommen nach `docs/`. Die Credits bleiben. Bilder liegen in `docs/images/en` und `docs/images/de`.
