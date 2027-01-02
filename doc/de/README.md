![Logo](../../admin/smgw.png)

# ioBroker.smgw – Smart-Meter-Gateway auslesen

[![GitHub Sponsors](https://img.shields.io/badge/GitHub%20Sponsors-Schimi1983-ea4aaa?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/Schimi1983)
[![PayPal](https://img.shields.io/badge/PayPal-Spenden-00457C?logo=paypal&logoColor=white)](https://paypal.me/Schimi1983)

## Was macht der Adapter?

Wer ein intelligentes Messsystem (iMSys) hat, hat neben dem Stromzähler ein **Smart-Meter-Gateway**. Es speichert alle 15 Minuten den Zählerstand und schickt ihn an den Messstellenbetreiber. Über die Buchse für dein Heimnetz (**HAN**) darfst du diese Werte selbst lesen.

Der Adapter holt sie in ioBroker:

- **Zählerstand** (Bezug, und Einspeisung, falls dein Gateway sie liefert) – jeder Wert mit der Uhrzeit, zu der das Gateway ihn gemessen hat
- **Durchschnittsleistung jeder Viertelstunde**, berechnet aus zwei Zählerständen
- **Verbrauch heute, gestern und in diesem Monat**
- **Zeitvariabler Tarif** (TAF-2, z. B. zeitvariable Netzentgelte nach §14a): aktuelle Stufe, Zeitfenster von heute und Verbrauch je Stufe
- Gaszähler, die am selben Gateway hängen (Zählerstand, heute, gestern, Monat; noch nicht mit einem echten Gaszähler getestet, Rückmeldung willkommen)

Verpasste Viertelstunden werden später nachgeholt und mit ihrer eigenen Uhrzeit geschrieben. History, SQL oder InfluxDB bekommen so lückenlose 15-Minuten-Werte, auch wenn du nur einmal pro Stunde ausliest. Nach einer längeren Pause (Adapter gestoppt, Gateway nicht erreichbar) werden bis zu 7 Tage nachgeholt.

**Nicht möglich:** Live-Leistung im Sekundentakt. Das Gateway speichert nur Viertelstundenwerte. Für Live-Werte brauchst du einen optischen Lesekopf am Zähler (z. B. mit dem [smartmeter-Adapter](https://github.com/Apollon77/ioBroker.smartmeter)) oder ein Gerät wie den Tibber Pulse.

Unterstützte Gateways: **PPC** ([Power Plus Communications](https://www.ppc-ag.de)). Weitere Hersteller kommen auf Nachfrage dazu, wenn jemand testen kann – bitte ein [Issue](https://github.com/Schimi1983/ioBroker.smgw/issues) anlegen.

Der Adapter ist für **Deutschland** gemacht: Smart-Meter-Gateways mit HAN-Schnittstelle gibt es nur hier. Zähler in anderen Ländern haben andere Kundenschnittstellen (z. B. den P1-Port in den Niederlanden und Belgien oder den HAN-Port am Zähler in Skandinavien), die dieser Adapter nicht liest.

## Was du brauchst

1. **HAN-Zugangsdaten** (Benutzername und Passwort) von deinem Messstellenbetreiber. Oft sind es dieselben wie für die Software TRuDI. Hast du keine, frag deinen Messstellenbetreiber nach dem „HAN-Zugang für Letztverbraucher“.
2. Ein **Netzwerkkabel** von der HAN-Buchse des Gateways zu deinem Router oder Switch. Die HAN-Buchse ist die Netzwerkbuchse mit der Aufschrift „HAN“; die Buchsen WAN, LMN oder CLS nicht verwenden.

   ![Zähler, Gateway mit HAN-Buchse, Router und ioBroker](../connection.svg)
3. Die **IP-Adresse** des Gateways. Sie legt der Messstellenbetreiber fest und steht im Schreiben mit den HAN-Zugangsdaten. PPC-Gateways haben ab Werk `192.168.1.200`, andere z. B. `192.168.178.200` oder `192.168.168.168`. Liegt sie nicht in deinem Heimnetz, lies [Gateway in einem anderen Adressbereich](#gateway-in-einem-anderen-adressbereich). Hat der Messstellenbetreiber das Gateway auf DHCP gestellt, vergibt dein Router die Adresse; sie steht dann in der Geräteliste des Routers.
4. **ioBroker** mit Node.js 22 oder neuer, js-controller 6.0.11 oder neuer und Admin 7.6.20 oder neuer.

So prüfst du, ob es klappt: Öffne `https://<Adresse des Gateways>` im Browser. Nach einer Warnung zum Zertifikat (normal, das Gateway nutzt ein eigenes Zertifikat) fragt es nach Benutzername und Passwort. Das Gateway antwortet nicht auf `ping`, ein fehlgeschlagener Ping sagt also nichts.

Manche Messstellenbetreiber erlauben den HAN-Zugang nur mit ihrer Software TRuDI oder bieten gar keine Web-Anmeldung an. Dann kann sich der Adapter nicht anmelden; frag in dem Fall deinen Messstellenbetreiber.

### Gateway in einem anderen Adressbereich

Dein Heimnetz verwendet oft Adressen wie `192.168.178.x`, das Gateway hat aber eine feste Adresse wie `192.168.1.200`. Dann erreicht ioBroker es noch nicht. So verbindest du beide:

1. Stecke das Kabel von der HAN-Buchse in denselben Router oder Switch, an dem auch der ioBroker-Rechner hängt.
2. Gib dem ioBroker-Rechner eine **zweite** Adresse aus dem Bereich des Gateways, z. B. `192.168.1.10` mit der Netzmaske `255.255.255.0`. Seine bisherige Adresse behält er. Die letzte Zahl ist frei wählbar, solange sie noch nicht vergeben ist.
3. Trage im Adapter die Adresse des Gateways ein (`192.168.1.200`), nicht die neue.

Zum Ausprobieren unter Linux ersetzt du `eth0` durch den Namen deiner Netzwerkschnittstelle (`ip -br addr` zeigt ihn an). Nach dem nächsten Neustart ist die Adresse wieder weg. Wenn alles klappt, trage sie in den Netzwerkeinstellungen deines Systems dauerhaft ein.

```bash
sudo ip addr add 192.168.1.10/24 dev eth0
```

Läuft ioBroker in einer virtuellen Maschine, braucht die virtuelle Maschine die zweite Adresse, nicht der Rechner, auf dem sie läuft.

Eine Route im Router (z. B. FRITZ!Box) reicht allein nicht: Sie braucht ein Gerät, das in beiden Netzen hängt und die Daten weiterleitet.

## Einstellungen

| Einstellung | Bedeutung |
| --- | --- |
| Hersteller des Gateways | Steht vorn auf dem Gateway |
| Adresse des Gateways | IP-Adresse oder Hostname, z. B. `192.168.1.200` |
| HAN-Benutzername / HAN-Passwort | Vom Messstellenbetreiber. Das Passwort wird verschlüsselt gespeichert. |
| Gateway auslesen | Alle 15 Minuten, alle 30 Minuten oder jede Stunde (Standard). Jeder Abruf ist eine Anmeldung, die das Gateway in sein Logbuch schreibt; seltener abrufen hält das Logbuch klein. Bei stündlichem Abruf sind die Werte höchstens etwa eine Stunde alt, der Verlauf bleibt in jedem Fall lückenlos. |

**Wichtig:** Mehrere falsche Passwörter sperren den HAN-Zugang des Gateways eine Zeit lang. Nach einer abgelehnten Anmeldung hört der Adapter deshalb auf und meldet das im Log. Zugangsdaten korrigieren und speichern, dann startet er neu.

Das Gateway erlaubt nur **eine Anmeldung gleichzeitig**. Der Adapter meldet sich pro Abruf nur für ein paar Sekunden an und danach wieder ab, TRuDI oder der Browser bleiben also nutzbar. Treffen beide aufeinander, versucht der Adapter es beim nächsten Abruf wieder und holt die verpassten Werte nach. Es geht nichts verloren.

## Datenpunkte

Unter `smgw.0` (`<Zähler>` ist die Zählernummer, z. B. `1abc0012345678`):

| Datenpunkt | Bedeutung |
| --- | --- |
| `<Zähler>.import.total` | Zählerstand Bezug in kWh, mit der Uhrzeit des Gateways |
| `<Zähler>.import.power` | Durchschnittsleistung der letzten Viertelstunde in W |
| `<Zähler>.import.today` / `.yesterday` / `.month` | Verbrauch heute / gestern / diesen Monat in kWh |
| `<Zähler>.export.*` | Dasselbe für die Einspeisung, nur wenn das Gateway sie liefert |
| `<Zähler>.gas.*` | Gaszähler in m³ (Zählerstand, heute, gestern, Monat) |
| `<Zähler>.tariff.current` | Aktuelle Tarifstufe (nur bei zeitvariablem Tarif) |
| `<Zähler>.tariff.schedule` | Zeitfenster von heute, z. B. `00:00-06:00 Stufe 3, 06:00-17:00 Stufe 2, …` |
| `<Zähler>.tariff.stage1.today` / `.month` … | Verbrauch je Stufe in kWh |
| `info.connection` | Letztes Auslesen erfolgreich |
| `info.firmware` | Firmware des Gateways |
| `info.measuring` | `false`, wenn das Gateway in seinem Logbuch meldet, dass es nicht mehr misst |
| `info.lastProblem` | Letzte Warnung oder letzter Fehler aus dem Gateway-Logbuch, mit Uhrzeit und Meldungsnummer |
| `info.certificate` | Fingerabdruck des Gateway-Zertifikats, gespeichert beim ersten Anmelden |
| `info.lastSync` | Datum und Uhrzeit des letzten Kontakts des Gateways mit dem Messstellenbetreiber |

Welche Werte es gibt, hängt davon ab, was dein Messstellenbetreiber im Gateway eingerichtet hat. Viele Gateways liefern nur den Bezug; die Einspeisung erscheint automatisch, sobald das Gateway sie liefert. Ändert oder entfernt der Messstellenbetreiber den zeitvariablen Tarif, zieht der Adapter von selbst nach (spätestens am nächsten Tag). Wasser- und Wärmezähler werden noch nicht angezeigt; hängt so einer an deinem Gateway, leg bitte ein Issue mit dem Debug-Log an. Hängen mehrere Zähler am Gateway (z. B. im Mehrfamilienhaus), bekommt jeder Zähler einen eigenen Ordner; der HAN-Zugang zeigt nur die Zähler, die dir zugeordnet sind.

## Wenn es nicht klappt

- **Keine Verbindung:** Adresse prüfen und ob ioBroker sie erreicht (siehe „Was du brauchst“, Punkt 3).
- **„rejected the HAN user name or password“:** Zugangsdaten prüfen. Stimmen sie, muss der Messstellenbetreiber den HAN-Zugang eventuell erst freischalten.
- **„HAN access is locked“:** Zu viele falsche Anmeldungen (fünf innerhalb von fünf Minuten, z. B. ein Browser mit altem Passwort). Das Gateway sperrt den Zugang für etwa fünf Minuten. Der Adapter versucht es beim nächsten regulären Abruf nach Ende der Sperre wieder; melde dich während der Sperre nicht von Hand an, jeder Versuch kann sie verlängern. Im Browser am besten ein Inkognito-Fenster und die volle Adresse `https://<Adresse>/cgi-bin/hanservice.cgi` nehmen; fragt er nach einem Zertifikat, auf Abbrechen klicken.
- **„presents a different certificate than before“:** Der Adapter merkt sich beim ersten Anmelden das Zertifikat des Gateways und spricht danach nur noch mit diesem Gateway. Hat dein Messstellenbetreiber das Gateway getauscht oder aktualisiert, klicke in den Einstellungen der Instanz auf **Neues Zertifikat übernehmen**.
- **„The gateway reports that it stopped measuring“:** Das Gateway hat selbst ein Problem festgestellt (z. B. Speicher voll, Uhrzeit ungültig) und zeichnet bis zur Behebung keine Werte auf. Sag deinem Messstellenbetreiber Bescheid; die Meldungsnummer in `info.lastProblem` hilft ihm.
- **TRuDI kann sich nicht anmelden:** Der Adapter liest gerade. Nach ein paar Sekunden erneut versuchen.
- **Anmeldung klappt, aber keine Werte:** Manche Gateways für Octopus Energy (eingebaut von Energy Metering Germany) muss der Messstellenbetreiber erst umstellen, bevor die HAN-Schnittstelle Werte zeigt.
- **Bezug (1.8.0) fehlt, nur Einspeisung oder gar nichts zu sehen:** Welche Werte das Gateway dir zeigt, legt der Messstellenbetreiber fest. Bitte ihn, den Bezugswert für deinen HAN-Zugang freizugeben; der Adapter kann nur lesen, was das Gateway anbietet.

## Unterstützung

Der Adapter ist kostenlos und bleibt es. Wenn er dir nützt und du Danke sagen möchtest, kannst du die Entwicklung unterstützen:

[![GitHub Sponsors](https://img.shields.io/badge/GitHub%20Sponsors-Schimi1983-ea4aaa?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/Schimi1983)
[![PayPal](https://img.shields.io/badge/PayPal-Spenden-00457C?logo=paypal&logoColor=white)](https://paypal.me/Schimi1983)

Fehlermeldungen und Ideen in den [Issues](https://github.com/Schimi1983/ioBroker.smgw/issues) helfen genauso.
