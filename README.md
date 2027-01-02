![Logo](admin/smgw.png)

# ioBroker.smgw

[![NPM version](https://img.shields.io/npm/v/iobroker.smgw.svg)](https://www.npmjs.com/package/iobroker.smgw)
[![Downloads](https://img.shields.io/npm/dm/iobroker.smgw.svg)](https://www.npmjs.com/package/iobroker.smgw)
![Number of Installations](https://iobroker.live/badges/smgw-installed.svg)
[![Test and Release](https://github.com/Schimi1983/ioBroker.smgw/workflows/Test%20and%20Release/badge.svg)](https://github.com/Schimi1983/ioBroker.smgw/actions/workflows/test-and-release.yml)

[![GitHub Sponsors](https://img.shields.io/badge/GitHub%20Sponsors-Schimi1983-ea4aaa?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/Schimi1983)
[![PayPal](https://img.shields.io/badge/PayPal-Donate-00457C?logo=paypal&logoColor=white)](https://paypal.me/Schimi1983)

**Deutsche Anleitung: [doc/de/README.md](doc/de/README.md)**

## What this adapter does

German households with an intelligent metering system (iMSys) have a **smart meter gateway** next to their electricity meter. The gateway stores the meter reading every 15 minutes and sends it to the meter operator. Through its home network socket (**HAN**) you may read these values yourself.

This adapter reads them into ioBroker:

- **Meter reading** (import, and feed-in if your gateway provides it), each value with the time the gateway measured it
- **Average power of every quarter hour**, calculated from two readings
- **Consumption today, yesterday and this month**
- **Time-variable tariff** (TAF-2, e.g. time-variable grid fees): current stage, today's time windows and consumption per stage
- Gas meters connected to the same gateway (meter reading, today, yesterday, month; not yet tested with a real gas meter, feedback welcome)

Missed quarter hours are fetched later and written with their own time, so history adapters (History, SQL, InfluxDB) get gap-free 15-minute data even if you read only once an hour. After a longer break (adapter stopped, gateway not reachable) up to 7 days are fetched.

**Not possible:** live power in seconds. The gateway only stores quarter-hour values. For live values you need an optical reading head on the meter (e.g. with the [smartmeter adapter](https://github.com/Apollon77/ioBroker.smartmeter)) or a device such as the Tibber Pulse.

Supported gateways: **PPC** ([Power Plus Communications](https://www.ppc-ag.de)). Other manufacturers can be added on request if someone can test them; please open an [issue](https://github.com/Schimi1983/ioBroker.smgw/issues).

The adapter is made for **Germany**: smart meter gateways with a HAN interface only exist there. Meters in other countries have other customer interfaces (e.g. the P1 port in the Netherlands and Belgium or the HAN port on the meter in Scandinavia), which this adapter does not read.

## What you need

1. **HAN access data** (user name and password) from your meter operator (Messstellenbetreiber). Often they are the same as for the TRuDI software. If you do not have them, ask your meter operator for "HAN-Zugang für Letztverbraucher".
2. A **network cable** from the HAN socket of the gateway to your router or switch. The HAN socket is the network socket labelled "HAN"; do not use the sockets labelled WAN, LMN or CLS.

   ![Meter, gateway with HAN socket, router and ioBroker](doc/connection.svg)
3. The **IP address** of the gateway. The meter operator sets it; you find it in the letter with the HAN access data. PPC gateways use `192.168.1.200` from the factory, others e.g. `192.168.178.200` or `192.168.168.168`. If it is not in your home network, see [Gateway in another address range](#gateway-in-another-address-range). If the meter operator switched the gateway to DHCP, your router assigns the address; look it up in the router.
4. **ioBroker** with Node.js 22 or newer, js-controller 6.0.11 or newer and Admin 7.6.20 or newer.

Test whether it works: open `https://<address of the gateway>` in a browser. After a warning about the certificate (normal, the gateway uses its own certificate) it asks for user name and password. The gateway does not answer `ping`, so a failed ping says nothing.

Some meter operators allow the HAN access only with their TRuDI software or do not offer a web login at all. Then the adapter cannot log in; ask your meter operator.

### Gateway in another address range

Your home network often uses addresses such as `192.168.178.x`, while the gateway has a fixed address such as `192.168.1.200`. Then ioBroker cannot reach it yet. This is how to connect them:

1. Plug the cable from the HAN socket into the same router or switch that the ioBroker host is connected to.
2. Give the ioBroker host a **second** address in the range of the gateway, e.g. `192.168.1.10` with the netmask `255.255.255.0`. It keeps its present address. Any last number that is not in use will do.
3. In the adapter, enter the address of the gateway (`192.168.1.200`), not the new one.

To try it on Linux, replace `eth0` with the name of your network interface (shown by `ip -br addr`). The address is gone after the next restart; if everything works, add it permanently in the network settings of your system.

```bash
sudo ip addr add 192.168.1.10/24 dev eth0
```

If ioBroker runs in a virtual machine, the virtual machine needs the second address, not the computer it runs on.

A route in the router (e.g. FRITZ!Box) alone is not enough: it needs a device that is in both networks and forwards the data.

## Settings

| Setting | Meaning |
| --- | --- |
| Manufacturer | Manufacturer of the gateway (printed on the front) |
| Address of the gateway | IP address or host name, e.g. `192.168.1.200` |
| HAN user name / password | From your meter operator. The password is stored encrypted. |
| Read the gateway | Every 15 minutes, every 30 minutes or every hour (default). Every reading is a login that the gateway writes into its log, so reading less often keeps that log small; with one reading per hour the values are at most about an hour old. The history stays complete in every case. |

**Important:** several wrong passwords lock the HAN access of the gateway for a while. After a rejected login the adapter therefore stops reading and reports this in the log. Correct the access data and save; the adapter then starts again.

The gateway allows only **one login at a time**. The adapter logs in for a few seconds per reading and logs out again, so you can still use TRuDI or the browser. If both meet, the adapter tries again at the next interval and fetches the missed values; nothing is lost.

## Data points

Below `smgw.0` (`<meter>` is the meter number, e.g. `1abc0012345678`):

| Data point | Meaning |
| --- | --- |
| `<meter>.import.total` | Meter reading import in kWh, time stamp of the gateway |
| `<meter>.import.power` | Average power of the last quarter hour in W |
| `<meter>.import.today` / `.yesterday` / `.month` | Consumption in kWh |
| `<meter>.export.*` | The same for feed-in, only if the gateway provides it |
| `<meter>.gas.*` | Gas meter in m³ (meter reading, today, yesterday, month) |
| `<meter>.tariff.current` | Current tariff stage (only with a time-variable tariff) |
| `<meter>.tariff.schedule` | Time windows of today, e.g. `00:00-06:00 stage 3, 06:00-17:00 stage 2, …` |
| `<meter>.tariff.stage1.today` / `.month` … | Consumption per stage in kWh |
| `info.connection` | Last reading succeeded |
| `info.firmware` | Firmware of the gateway |
| `info.measuring` | `false` if the gateway reports in its log that it stopped measuring |
| `info.lastProblem` | Last warning or error from the gateway log, with time and message number |
| `info.certificate` | Fingerprint of the gateway certificate stored at the first login |
| `info.lastSync` | Date and time of the last contact of the gateway with the meter operator |

Which values exist depends on what your meter operator set up in the gateway. Many gateways only provide the import; feed-in appears automatically once the gateway delivers it. If the meter operator changes or removes the time-variable tariff, the adapter follows on its own (at the latest the next day). Water and heat meters are not shown yet; if you have one at your gateway, please open an issue with the debug log. If several meters are connected to the gateway (e.g. in an apartment building), each meter gets its own folder; the HAN login only shows the meters assigned to you.

## Troubleshooting

- **No connection:** check the address and whether ioBroker can reach it (see "What you need", point 3).
- **"rejected the HAN user name or password":** check the access data. If they are correct, the meter operator may have to activate the HAN access.
- **"HAN access is locked":** too many wrong logins (five within five minutes, e.g. a browser with an old password). The gateway locks the access for about five minutes. The adapter tries again at the next regular reading after the lock; do not log in by hand during the lock, every attempt can extend it. In the browser use a private window and the full address `https://<address>/cgi-bin/hanservice.cgi`; if it asks for a certificate, click Cancel.
- **"presents a different certificate than before":** the adapter stores the certificate of the gateway at the first login and afterwards only talks to that gateway. If your meter operator replaced or updated the gateway, click **Accept new certificate** in the settings of the instance.
- **"The gateway reports that it stopped measuring":** the gateway itself found a problem (e.g. full memory, invalid time). It does not record values until it is fixed. Tell your meter operator; the message number in `info.lastProblem` helps them.
- **TRuDI cannot log in:** the adapter is reading just now. Try again after a few seconds.
- **No values although the login works:** some gateways for Octopus Energy (installed by Energy Metering Germany) need to be reconfigured by the meter operator before the HAN interface shows values.
- **Grid consumption (1.8.0) is missing, only feed-in or nothing is shown:** the meter operator decides which values the gateway shows to you. Ask them to release the consumption value for your HAN access; the adapter can only read what the gateway offers.

## Support

The adapter is free and stays free. If it is useful to you and you want to say thanks, you can support the development:

[![GitHub Sponsors](https://img.shields.io/badge/GitHub%20Sponsors-Schimi1983-ea4aaa?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/Schimi1983)
[![PayPal](https://img.shields.io/badge/PayPal-Donate-00457C?logo=paypal&logoColor=white)](https://paypal.me/Schimi1983)

Bug reports and ideas in the [issues](https://github.com/Schimi1983/ioBroker.smgw/issues) help just as much.

## Changelog

<!--
    Placeholder for the next version (at the beginning of the line):
    ### **WORK IN PROGRESS**
-->
### **WORK IN PROGRESS**

- (Schimi1983) Fixed: after a restart within the same quarter of an hour the adapter used the web pages of the gateway instead of its XML files until the next day
- (Schimi1983) If the gateway has no reading for midnight (e.g. because it was restarting), the adapter calculates it from the readings before and after, so that today, yesterday and this month are still shown

### 0.3.0 (2027-01-01)

- (Schimi1983) Newer gateways deliver readings, tariff and log as XML files; the adapter now uses them, which needs fewer requests and shorter logins. Gateways without them are still read through their web pages
- (Schimi1983) Fixed: at the end of summer time the readings of the repeated hour got a wrong time
- (Schimi1983) Fixed: the message "system integrity can no longer be ensured, measuring is stopped" of the gateway now also sets `info.measuring` to false

### 0.2.3 (2026-12-24)

- (Schimi1983) Fixed: if the gateway log could not be read, its messages of that day were never reported; they are now looked at with the next daily check (up to 3 days back)
- (Schimi1983) When the instance is stopped or restarted during a reading, it now has time to log out of the gateway, so that TRuDI or the restarted instance can log in right away
- (Schimi1983) An invalid gateway address is reported in the log with a hint what to correct
- (Schimi1983) "The gateway lists no meter for this HAN user" is only logged once as a warning instead of with every reading
- (Schimi1983) "Accept new certificate" can only be clicked while the instance is running and shows an error if it fails

### 0.2.2 (2026-12-23)

- (Schimi1983) Fixed: quarter hours before midnight were missing with intervals of 30 or 60 minutes
- (Schimi1983) Readings missed while the adapter was stopped or the gateway was not reachable are fetched later (up to 7 days), and a restart no longer writes the readings of the day twice
- (Schimi1983) The certificate check now also covers the very first session, and data is only handed over after the check
- (Schimi1983) `power` is only written for real quarter hours, not as an average over a longer gap
- (Schimi1983) States of a time-variable tariff that is no longer set up are emptied, names changed by the user are kept, `info.connection` is set to `false` when the adapter stops

### 0.2.1 (2026-12-20)

- (Schimi1983) After a lock of the HAN access the adapter tries again at the next regular reading once the lock has ended, instead of waiting 30 minutes (30 minutes remain if the gateway names no time)
- (Schimi1983) Troubleshooting: hints for HAN locks, browser login and missing consumption values

### 0.2.0 (2026-12-20)

- (Schimi1983) Once a day the adapter looks through the gateway log and reports warnings and errors (e.g. stopped measuring, full memory, self test with errors) in the log and in `info.measuring` / `info.lastProblem`

Older changes: [CHANGELOG_OLD.md](CHANGELOG_OLD.md)

## License

MIT License

Copyright (c) 2026-2027 Schimi <github@world-mg.de>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
