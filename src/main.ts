/*
 * ioBroker.smgw - reads meter readings and the time-variable tariff from a smart meter gateway (currently PPC)
 * through its local HAN customer interface.
 */
import * as utils from '@iobroker/adapter-core';
import { GatewayError, normalizeHost, SmgwSession } from './lib/ppc/client';
import { LOG_REVIEW_MS, reviewLog, reviewStart } from './lib/gatewaylog';
import { hasExport, parseExport, parseLogExport } from './lib/ppc/export';
import {
    averagePowers,
    BOUNDARY_WINDOW_MS,
    consumption,
    NEIGHBOUR_WINDOW_MS,
    openingValue,
    type Reading,
    readingRanges,
} from './lib/energy';
import {
    fieldsForAction,
    type Meter,
    parseFooter,
    parseLog,
    type LogEntry,
    parseMeters,
    parseMeterValues,
    parseTariffProfile,
    parseTariffProfiles,
    parseTarification,
    type TariffProfile,
    type TariffProfileRef,
} from './lib/ppc/parse';
import { fill, NAMES } from './lib/states';
import { scheduleText, stageAt } from './lib/tariff';
import { formatGatewayTime, localParts, parseGatewayTime, queryStart, startOfDay, startOfMonth } from './lib/time';

/** Time limit for one request to the gateway. */
const REQUEST_TIMEOUT_MS = 30_000;
/** The gateway stores readings at hh:00:01, hh:15:01, ...; asking two minutes later leaves it time to finish. */
const POLL_OFFSET_MS = 2 * 60_000;
/** Pause after the gateway reported that the HAN login is locked without naming the remaining time. */
const LOCKED_PAUSE_MS = 30 * 60_000;
const ALLOWED_INTERVALS = [15, 30, 60];
/** Length of one log query on the web page, which shows at most 100 entries per query. */
const LOG_CHUNK_MS = 6 * 3600_000;
/** Length of one query of readings on the web page, which shows at most 100 readings (one day has 96). */
const VALUES_CHUNK_MS = 24 * 3600_000;
/** Time until the XML exports are tried again after an answer that could not be read. */
const EXPORT_RETRY_MS = 24 * 3600_000;

/** What a meter value series measures, by OBIS code. */
interface SeriesKind {
    key: 'import' | 'export' | 'gas';
    unit: string;
    energyRole: string;
    powerRole?: string;
}

/**
 * Kind of a series for an OBIS code; null for codes the adapter does not show.
 *
 * @param obis OBIS code from the gateway
 */
function seriesKind(obis: string): SeriesKind | null {
    if (/^1-\d+:1\.8\.0(\*\d+)?$/.test(obis)) {
        return { key: 'import', unit: 'kWh', energyRole: 'value.energy.consumed', powerRole: 'value.power.consumed' };
    }
    if (/^1-\d+:2\.8\.0(\*\d+)?$/.test(obis)) {
        return { key: 'export', unit: 'kWh', energyRole: 'value.energy.produced', powerRole: 'value.power.produced' };
    }
    if (/^7-\d+:3\.[01]\.0(\*\d+)?$/.test(obis)) {
        return { key: 'gas', unit: 'm³', energyRole: 'value.energy' };
    }
    return null;
}

/** State of one value series (one OBIS code of one meter) between polls. */
interface Series {
    last?: Reading;
    /** Reading at the start of a German calendar day, by "YYYY-MM-DD" */
    starts: Map<string, number>;
    /** Starts the gateway has no readings for, with the day of the last search, which is repeated once a day */
    searched: Map<string, string>;
}

/** Registers of a tariff at one moment. */
interface Snapshot {
    time: Date;
    /** kWh per tariff stage */
    registers: Record<number, number>;
}

/** Data of one time-variable tariff (one TAF-2 profile) kept between polls. */
interface TariffCache {
    /** Object id of the tariff channel, e.g. "1abc0012345678.tariff" */
    base: string;
    profile: TariffProfile;
    /** German day for which the profile was read */
    profileDay: string;
    /** Register snapshot at the start of a day, by "YYYY-MM-DD" */
    starts: Map<string, Record<number, number>>;
}

/**
 * "YYYY-MM-DD" of the German calendar day of a moment.
 *
 * @param date moment
 */
function dayKey(date: Date): string {
    const p = localParts(date);
    return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/**
 * Object id part for a meter number, e.g. "1abc0012345678".
 *
 * @param meterId meter number from the gateway
 */
function meterKey(meterId: string): string {
    return meterId.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
}

/** Adapter instance: one HAN session per poll, all values written with the gateway's time stamps. */
class Smgw extends utils.Adapter {
    private pollTimer: ioBroker.Timeout | undefined;
    private stageTimer: ioBroker.Timeout | undefined;
    private intervalMin = 60;
    private busy = false;
    /** HAN session of a running poll */
    private session: SmgwSession | null = null;
    private unloading = false;
    /** Read the XML exports of the gateway instead of its web pages */
    private useExport = false;
    private exportRetryAt = 0;
    /** Why the latest export failed, until the web pages show whether there was anything to export */
    private exportFailure: string | null = null;
    private failures = 0;
    private stageWord = 'stage';
    private readonly series = new Map<string, Series>();
    /** Last readings written before the adapter started, by meter and kind, until the first new reading arrives */
    private readonly restored = new Map<string, Map<string, Reading>>();
    /** Whether tariff states left over from an earlier run were checked */
    private oldTariffsChecked = false;
    /** Time-variable tariffs by profile name */
    private readonly tariffs = new Map<string, TariffCache>();
    private readonly created = new Set<string>();
    /** Accepted certificate fingerprint of the gateway, empty until the first successful login */
    private fingerprint = '';
    /** Firmware for which the BSI HAN interface was last looked for */
    private probedFirmware: string | null = null;
    /** End of the range of the gateway log that was looked through successfully */
    private logReviewedUntil = 0;
    /** Earliest time of the next log review */
    private nextLogReview = 0;
    /** Whether the user was already told that the gateway lists no meter */
    private noMeterWarned = false;
    /** Whether the gateway measures, according to its log */
    private measuring = true;
    /** Gateway time text of the newest problem already reported */
    private lastProblemTime = '';

    /** @param options adapter options */
    public constructor(options: Partial<utils.AdapterOptions> = {}) {
        super({ ...options, name: 'smgw' });
        this.on('ready', this.onReady.bind(this));
        this.on('unload', this.onUnload.bind(this));
        this.on('message', this.onMessage.bind(this));
    }

    /** Checks the settings and starts polling. */
    private async onReady(): Promise<void> {
        await this.setState('info.connection', false, true);
        const cfg = this.config;
        this.intervalMin = ALLOWED_INTERVALS.includes(Number(cfg.interval)) ? Number(cfg.interval) : 60;
        try {
            const sys = await this.getForeignObjectAsync('system.config');
            this.stageWord = sys?.common?.language === 'de' ? 'Stufe' : 'stage';
        } catch {
            // keep English
        }
        if (cfg.gatewayType && cfg.gatewayType !== 'ppc') {
            this.log.error(`Gateway type "${cfg.gatewayType}" is not supported. Please choose PPC in the settings.`);
            return;
        }
        if (!cfg.host?.trim() || !cfg.username?.trim() || !cfg.password) {
            this.log.warn(
                'Please enter the address of the gateway and the HAN user name and password in the settings of this instance.',
            );
            return;
        }
        if (!URL.canParse(normalizeHost(cfg.host))) {
            this.log.error(
                `The address of the gateway "${cfg.host}" is not valid. Please enter an IP address or a host name in the settings of this instance, e.g. 192.168.1.200.`,
            );
            return;
        }
        const stored = await this.getStateAsync('info.certificate');
        this.fingerprint = typeof stored?.val === 'string' ? stored.val : '';
        const measuring = await this.getStateAsync('info.measuring');
        this.measuring = measuring?.val !== false;
        const problem = await this.getStateAsync('info.lastProblem');
        this.lastProblemTime = typeof problem?.val === 'string' ? problem.val.slice(0, 19) : '';
        this.log.info(`Reading the gateway every ${this.intervalMin} minutes`);
        this.pollTimer = this.setTimeout(
            () => void this.poll().catch(e => this.log.error(`Polling failed: ${String(e)}`)),
            2_000,
        );
    }

    /**
     * Button "accept new certificate" in the settings: forgets the stored certificate and starts again.
     *
     * @param obj message from the settings page
     */
    private onMessage(obj: ioBroker.Message): void {
        if (!obj?.command) {
            return;
        }
        const reply = (answer: Record<string, string>): void => {
            if (obj.callback) {
                this.sendTo(obj.from, obj.command, answer, obj.callback);
            }
        };
        if (obj.command !== 'acceptCertificate') {
            reply({ error: `Unknown command "${obj.command}"` });
            return;
        }
        void (async () => {
            await this.writeState('info.certificate', '', { name: NAMES.certificate, type: 'string', role: 'text' });
            this.log.info('The stored certificate of the gateway was reset; the next login stores the new one');
            reply({ result: 'OK' });
            this.restart();
        })().catch(e => {
            const text = `Resetting the certificate failed: ${String(e)}`;
            this.log.error(text);
            reply({ error: text });
        });
    }

    /**
     * Stops all timers.
     *
     * @param callback must be called when done
     */
    private onUnload(callback: () => void): void {
        this.unloading = true;
        try {
            this.clearTimeout(this.pollTimer);
            this.clearTimeout(this.stageTimer);
        } catch {
            // stopping anyway
        }
        // The gateway allows one session at a time: log out a running poll so that TRuDI works right away.
        // Best effort: if the gateway does not answer in time, js-controller ends the adapter anyway.
        void Promise.allSettled([this.setState('info.connection', false, true), this.session?.logout()]).finally(
            callback,
        );
    }

    /**
     * Plans the next poll: a few minutes after the next full interval (aligned to the quarter hours).
     *
     * @param minDelayMs earliest start, e.g. after a lock of the HAN login
     * @returns time of the next poll
     */
    private scheduleNext(minDelayMs = 0): Date {
        const period = this.intervalMin * 60_000;
        const now = Date.now();
        let next = Math.floor((now - POLL_OFFSET_MS) / period) * period + period + POLL_OFFSET_MS;
        while (next - now < Math.max(minDelayMs, 30_000)) {
            next += period;
        }
        this.pollTimer = this.setTimeout(
            () => void this.poll().catch(e => this.log.error(`Polling failed: ${String(e)}`)),
            next - now,
        );
        return new Date(next);
    }

    /** One complete read of the gateway in a single HAN session. */
    private async poll(): Promise<void> {
        if (this.busy) {
            return;
        }
        this.busy = true;
        const session = new SmgwSession({
            host: this.config.host,
            username: this.config.username.trim(),
            password: this.config.password,
            timeoutMs: REQUEST_TIMEOUT_MS,
            fingerprint: this.fingerprint || undefined,
        });
        this.session = session;
        let pause = 0;
        let stop = false;
        let lockedMessage = '';
        try {
            const now = new Date();
            const start = await session.login();
            await this.rememberCertificate(session.fingerprint);
            const firmware = await this.writeFooter(start);
            this.useExport = hasExport(firmware) && now.getTime() >= this.exportRetryAt;
            if (firmware !== this.probedFirmware) {
                this.probedFirmware = firmware;
                await this.lookForHanApi(session);
            }
            const meters = parseMeters(await session.post({ action: 'meterform' }));
            if (meters.length === 0) {
                // Only the meter operator can change this, so one warning is enough.
                this.log[this.noMeterWarned ? 'debug' : 'warn']('The gateway lists no meter for this HAN user');
            }
            this.noMeterWarned = meters.length === 0;
            for (const meter of meters) {
                await this.readMeter(session, meter, now);
            }
            await this.readTariffs(
                session,
                now,
                meters.map(m => m.meterId),
            );
            if (now.getTime() >= this.nextLogReview) {
                await this.reviewGatewayLog(session, now);
            }
            if (this.unloading) {
                return;
            }
            if (this.failures > 0) {
                this.log.info('Connection to the gateway is back');
            }
            this.failures = 0;
            await this.setState('info.connection', true, true);
        } catch (err) {
            if (this.unloading) {
                return;
            }
            await this.setState('info.connection', false, true);
            const e = err instanceof GatewayError ? err : new GatewayError('protocol', String(err));
            this.failures++;
            if (e.kind === 'certificate') {
                this.log.error(
                    `${e.message}. Reading is stopped so that no access data goes to an unknown device. If the gateway was replaced or updated by your meter operator, click "Accept new certificate" in the settings of this instance.`,
                );
                stop = true;
            } else if (e.kind === 'auth') {
                // Every failed login counts towards the lock of the HAN login, so do not try again.
                this.log.error(
                    `${e.message}. Polling is stopped so that the gateway does not lock the HAN access. Please check user name and password in the settings.`,
                );
                stop = true;
            } else if (e.kind === 'locked') {
                // The PPC lock lasts about five minutes and the page names the rest; wait a minute longer.
                pause = e.retryAfterMs !== null ? e.retryAfterMs + 60_000 : LOCKED_PAUSE_MS;
                lockedMessage = e.message;
            } else if (this.failures === 1 || this.failures % 8 === 0) {
                this.log.warn(`Reading the gateway failed: ${e.message}`);
            } else {
                this.log.debug(`Reading the gateway failed again: ${e.message}`);
            }
        } finally {
            await session.logout();
            this.session = null;
            this.busy = false;
        }
        if (this.unloading) {
            return;
        }
        if (!stop) {
            const next = this.scheduleNext(pause);
            if (lockedMessage) {
                const p = localParts(next);
                const hhmm = `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
                this.log.warn(`${lockedMessage} - next try at ${hhmm}`);
            }
        }
    }

    /**
     * Stores the certificate fingerprint after the first successful login (trust on first use).
     *
     * @param fingerprint SHA-256 fingerprint presented by the gateway
     */
    private async rememberCertificate(fingerprint: string): Promise<void> {
        if (this.fingerprint || !fingerprint) {
            return;
        }
        this.fingerprint = fingerprint;
        await this.writeState('info.certificate', fingerprint, {
            name: NAMES.certificate,
            type: 'string',
            role: 'text',
        });
        this.log.info('Certificate of the gateway stored; from now on the adapter only talks to this gateway');
    }

    /**
     * Looks once per firmware whether the gateway offers the HAN interface of BSI TR-03109-1, which would allow
     * live values. The request carries no access data and does not appear in the gateway log.
     *
     * @param session open session
     */
    private async lookForHanApi(session: SmgwSession): Promise<void> {
        try {
            const status = await session.probeHanApi();
            if (status === 404) {
                this.log.debug('The gateway does not offer the BSI HAN interface (HTTP 404)');
            } else {
                this.log.info(
                    `The gateway answers on the BSI HAN interface (HTTP ${status}). Live values may become possible; please tell the developer in an issue: https://github.com/Schimi1983/ioBroker.smgw/issues`,
                );
            }
        } catch (e) {
            this.log.debug(`Looking for the BSI HAN interface failed: ${String(e)}`);
        }
    }

    /**
     * Looks once a day through the consumer log of the gateway for messages the user should know about:
     * measuring stopped, full memory, self test with errors, invalid time, locked HAN access.
     * Needs no extra login; errors are only logged, the readings are not affected.
     *
     * @param session open session
     * @param now time of this poll
     */
    private async reviewGatewayLog(session: SmgwSession, now: Date): Promise<void> {
        // One try per day, also after an error.
        this.nextLogReview = now.getTime() + LOG_REVIEW_MS;
        const from = reviewStart(this.logReviewedUntil, now.getTime());
        const entries: LogEntry[] = [];
        try {
            await session.post({ action: 'logform' });
            const exported = await this.readExport(
                session,
                {
                    action: 'exportLogData',
                    from: formatGatewayTime(queryStart(new Date(from))),
                    to: formatGatewayTime(now),
                },
                parseLogExport,
            );
            entries.push(...(exported ?? (await this.readLogPages(session, from, now.getTime()))));
            this.judgeExport(entries.length > 0);
        } catch (e) {
            // The review of tomorrow starts here again; the readings are not affected.
            this.logReviewedUntil = from;
            this.log.debug(`Reading the gateway log failed: ${String(e)}`);
            return;
        }
        this.logReviewedUntil = now.getTime();
        const review = reviewLog(entries, this.measuring, parseGatewayTime);
        for (const p of review.problems) {
            if (p.time <= this.lastProblemTime) {
                continue;
            }
            this.lastProblemTime = p.time;
            this.log.warn(`The gateway reports (${p.time}, ID ${p.id}): ${p.text}`);
            await this.writeState('info.lastProblem', `${p.time} ${p.text} (ID ${p.id})`, {
                name: NAMES.lastProblem,
                type: 'string',
                role: 'text',
            });
        }
        if (review.logWraps) {
            this.log.info('The gateway log reached its maximum size; the gateway now overwrites its oldest entries');
        }
        if (review.measuring !== this.measuring) {
            if (review.measuring) {
                this.log.info('The gateway reports that it measures again');
            } else {
                this.log.error(
                    'The gateway reports that it stopped measuring. Please tell your meter operator (Messstellenbetreiber).',
                );
            }
        }
        this.measuring = review.measuring;
        await this.writeState('info.measuring', review.measuring, {
            name: NAMES.measuring,
            type: 'boolean',
            role: 'indicator',
        });
    }

    /**
     * Reads the consumer log from the web page, for firmware without XML exports.
     *
     * @param session open session
     * @param from start of the range
     * @param to end of the range
     */
    private async readLogPages(session: SmgwSession, from: number, to: number): Promise<LogEntry[]> {
        const entries: LogEntry[] = [];
        for (let start = from; start < to; start += LOG_CHUNK_MS) {
            const end = Math.min(start + LOG_CHUNK_MS, to);
            const page = parseLog(
                await session.post({
                    action: 'log',
                    from: formatGatewayTime(new Date(start)),
                    to: formatGatewayTime(new Date(end)),
                }),
            );
            if (page.length >= 100) {
                this.log.debug(
                    `The gateway log may hold more entries between ${new Date(start).toISOString()} and ${new Date(end).toISOString()}`,
                );
            }
            entries.push(...page);
        }
        return entries;
    }

    /**
     * Asks for an XML export. If the gateway answers with something else, the caller reads the web pages and passes
     * what they show to {@link judgeExport}.
     *
     * @param session open session
     * @param fields form fields of the export
     * @param parse parser for the answer
     * @returns parsed answer; null if the web pages must be read instead
     */
    private async readExport<T>(
        session: SmgwSession,
        fields: Record<string, string>,
        parse: (body: string) => T | null,
    ): Promise<T | null> {
        if (!this.useExport) {
            return null;
        }
        let reason = 'unknown format';
        try {
            const result = parse(await session.post(fields));
            if (result !== null) {
                return result;
            }
        } catch (e) {
            if (!(e instanceof GatewayError && e.kind === 'protocol') || this.unloading) {
                throw e;
            }
            reason = e.message;
        }
        this.exportFailure = `"${fields.action}" of the gateway cannot be used (${reason})`;
        return null;
    }

    /**
     * Decides about a failed export after the web pages were read for the same range. The gateway also answers with
     * HTTP 500 if the range holds no data, e.g. right after a restart of the adapter. Only if the web pages do show
     * data, the exports are unusable and the adapter reads the web pages until the next day.
     *
     * @param pagesHadData the web pages showed data for the range
     */
    private judgeExport(pagesHadData: boolean): void {
        const failure = this.exportFailure;
        this.exportFailure = null;
        if (!failure) {
            return;
        }
        if (!pagesHadData) {
            this.log.debug(`${failure}, but its web pages show no data for this time either`);
            return;
        }
        this.useExport = false;
        this.exportRetryAt = Date.now() + EXPORT_RETRY_MS;
        this.log.info(`${failure}, reading its web pages instead`);
    }

    /**
     * Firmware and last synchronisation from the page footer.
     *
     * @param html start page
     * @returns firmware version, null if not shown
     */
    private async writeFooter(html: string): Promise<string | null> {
        const footer = parseFooter(html);
        if (footer.firmware) {
            await this.writeState('info.firmware', footer.firmware, {
                name: NAMES.firmware,
                type: 'string',
                role: 'info.firmware',
            });
        }
        const lastSync = footer.lastSync ? parseGatewayTime(footer.lastSync) : null;
        if (lastSync) {
            // A time stamp instead of the gateway text, so that vis and scripts can show and compare it.
            await this.writeState('info.lastSync', lastSync.getTime(), {
                name: NAMES.lastSync,
                type: 'number',
                role: 'date',
            });
        }
        return footer.firmware;
    }

    /**
     * Readings of one range of time for one meter, grouped by OBIS code.
     *
     * @param session open session
     * @param meter meter
     * @param from start of the range
     * @param to end of the range
     */
    private async fetchValues(
        session: SmgwSession,
        meter: Meter,
        from: Date,
        to: Date,
    ): Promise<Map<string, Reading[]>> {
        const start = queryStart(from);
        const result = new Map<string, Reading[]>();
        let invalid = 0;
        const add = (obis: string, time: Date, value: number, valid: boolean): void => {
            if (!valid) {
                invalid++;
                return;
            }
            const list = result.get(obis) ?? [];
            list.push({ time, value });
            result.set(obis, list);
        };
        const registers = await this.readExport(
            session,
            {
                action: 'exportMeterValues',
                mid: meter.mid,
                from: formatGatewayTime(start),
                to: formatGatewayTime(to),
            },
            parseExport,
        );
        if (registers) {
            for (const r of registers) {
                r.values.forEach(v => add(r.obis, v.time, v.value, v.valid));
            }
        } else {
            const newest = new Map<string, number>();
            for (let t = start.getTime(); t < to.getTime(); t += VALUES_CHUNK_MS) {
                const form = await session.post({ action: 'showMeterValuesForm', mid: meter.mid });
                const page = await session.post({
                    action: 'showMeterValues',
                    mid: fieldsForAction(form, 'showMeterValues').mid || meter.mid,
                    from: formatGatewayTime(new Date(t)),
                    to: formatGatewayTime(new Date(Math.min(t + VALUES_CHUNK_MS - 1000, to.getTime()))),
                });
                // The page lists the newest reading first.
                for (const v of parseMeterValues(page).reverse()) {
                    const time = parseGatewayTime(v.time);
                    if (time) {
                        // At the end of summer time an hour appears twice without any mark but the order.
                        const second = time.getTime() <= (newest.get(v.obis) ?? 0);
                        const at = second ? new Date(time.getTime() + 3600_000) : time;
                        newest.set(v.obis, at.getTime());
                        add(v.obis, at, v.value, v.valid);
                    }
                }
            }
            this.judgeExport(newest.size > 0);
        }
        if (invalid > 0) {
            this.log.debug(`${meter.meterId}: ${invalid} readings marked invalid by the gateway were left out`);
        }
        for (const list of result.values()) {
            list.sort((a, b) => a.time.getTime() - b.time.getTime());
        }
        return result;
    }

    /**
     * Reads new readings of a meter and writes meter reading, average power and consumption per period.
     *
     * @param session open session
     * @param meter meter
     * @param now moment of this poll
     */
    private async readMeter(session: SmgwSession, meter: Meter, now: Date): Promise<void> {
        const today = startOfDay(now);
        const yesterday = startOfDay(now, -1);
        const month = startOfMonth(now);
        const mKey = meterKey(meter.meterId);
        const known = [...this.series.entries()].filter(([k]) => k.startsWith(`${mKey}|`)).map(([, s]) => s);

        // Continue after the last known reading, after a restart after the last one written before it.
        const restored = await this.restoreLast(mKey, now);
        const lastTimes = [...known.map(s => s.last), ...restored.values()]
            .filter(r => r !== undefined)
            .map(r => r.time.getTime());
        const fresh = new Map<string, Reading[]>();
        for (const range of readingRanges(lastTimes, today, now)) {
            for (const [obis, readings] of await this.fetchValues(session, meter, range.from, range.to)) {
                fresh.set(obis, [...(fresh.get(obis) ?? []), ...readings]);
            }
        }

        for (const [obis, readings] of fresh) {
            const s = this.getSeries(mKey, obis);
            const kind = seriesKind(obis);
            if (kind) {
                s.last ??= restored.get(kind.key);
                restored.delete(kind.key);
            }
            for (const day of [today, yesterday, month]) {
                const value = openingValue(s.last ? [s.last, ...readings] : readings, day);
                if (value !== undefined && !s.starts.has(dayKey(day))) {
                    s.starts.set(dayKey(day), value);
                }
            }
        }

        // Opening readings that are not known yet (e.g. after a restart): one small query each.
        // It includes the readings around midnight, in case the one at midnight is missing.
        for (const day of [today, yesterday, month]) {
            const key = dayKey(day);
            const open = [...fresh.keys()]
                .map(obis => this.getSeries(mKey, obis))
                .filter(s => !s.starts.has(key) && s.searched.get(key) !== dayKey(today));
            if (open.length === 0) {
                continue;
            }
            const end = day.getTime() + NEIGHBOUR_WINDOW_MS;
            const window = await this.fetchValues(
                session,
                meter,
                new Date(day.getTime() - NEIGHBOUR_WINDOW_MS),
                new Date(Math.min(end, now.getTime())),
            );
            for (const [obis, readings] of window) {
                const value = openingValue(readings, day);
                if (value !== undefined) {
                    this.getSeries(mKey, obis).starts.set(key, value);
                }
            }
            if (end < now.getTime()) {
                open.filter(s => !s.starts.has(key)).forEach(s => s.searched.set(key, dayKey(today)));
            }
        }

        const keep = new Set([dayKey(today), dayKey(yesterday), dayKey(month)]);
        for (const [obis, readings] of fresh) {
            const kind = seriesKind(obis);
            if (!kind) {
                this.log.debug(`${meter.meterId}: values with OBIS ${obis} are not shown`);
                continue;
            }
            const s = this.getSeries(mKey, obis);
            const newer = readings.filter(r => !s.last || r.time.getTime() > s.last.time.getTime());
            await this.writeSeries(mKey, meter.meterId, kind, s, newer);
            for (const days of [s.starts, s.searched]) {
                for (const k of days.keys()) {
                    if (!keep.has(k)) {
                        days.delete(k);
                    }
                }
            }
            if (newer.length > 0) {
                s.last = newer[newer.length - 1];
            }
            const last = s.last?.value;
            const base = `${mKey}.${kind.key}`;
            const ts = s.last?.time.getTime();
            const common = { type: 'number' as const, role: kind.energyRole, unit: kind.unit };
            await this.writeState(
                `${base}.today`,
                consumption(last, s.starts.get(dayKey(today))),
                { ...common, name: NAMES.today },
                ts,
            );
            await this.writeState(
                `${base}.yesterday`,
                consumption(s.starts.get(dayKey(today)), s.starts.get(dayKey(yesterday))),
                { ...common, name: NAMES.yesterday },
                ts,
            );
            await this.writeState(
                `${base}.month`,
                consumption(last, s.starts.get(dayKey(month))),
                { ...common, name: NAMES.month },
                ts,
            );
        }
    }

    /**
     * Last readings of a meter written before the adapter started, by kind. They let the adapter fetch what it
     * missed while it was stopped, and keep it from writing readings twice.
     *
     * @param mKey object id part of the meter
     * @param now moment of this poll
     */
    private async restoreLast(mKey: string, now: Date): Promise<Map<string, Reading>> {
        let result = this.restored.get(mKey);
        if (!result) {
            result = new Map();
            for (const kind of ['import', 'export', 'gas']) {
                const state = await this.getStateAsync(`${mKey}.${kind}.total`);
                if (typeof state?.val === 'number' && state.ts <= now.getTime()) {
                    result.set(kind, { time: new Date(state.ts), value: state.val });
                }
            }
            this.restored.set(mKey, result);
        }
        return result;
    }

    /**
     * Series for a meter and OBIS code, created on first use.
     *
     * @param mKey object id part of the meter
     * @param obis OBIS code
     */
    private getSeries(mKey: string, obis: string): Series {
        const key = `${mKey}|${obis}`;
        let s = this.series.get(key);
        if (!s) {
            s = { starts: new Map(), searched: new Map() };
            this.series.set(key, s);
        }
        return s;
    }

    /**
     * Writes new readings and the average powers between them, each with the time stamp of the gateway,
     * so that history adapters store the quarter hours at the right time.
     *
     * @param mKey object id part of the meter
     * @param meterId meter number
     * @param kind what the series measures
     * @param s series
     * @param newer readings after the last written one, sorted
     */
    private async writeSeries(
        mKey: string,
        meterId: string,
        kind: SeriesKind,
        s: Series,
        newer: Reading[],
    ): Promise<void> {
        await this.ensureObject(mKey, 'device', { name: fill(NAMES.meter, meterId.toUpperCase()) });
        await this.ensureObject(`${mKey}.${kind.key}`, 'channel', { name: NAMES[kind.key] });
        const base = `${mKey}.${kind.key}`;
        const powers = kind.powerRole ? averagePowers(newer, s.last) : [];
        for (const r of newer) {
            await this.writeState(
                `${base}.total`,
                Math.round(r.value * 10_000) / 10_000,
                { name: NAMES.total, type: 'number', role: kind.energyRole, unit: kind.unit },
                r.time.getTime(),
            );
        }
        if (kind.powerRole) {
            for (const p of powers) {
                await this.writeState(
                    `${base}.power`,
                    p.watts,
                    { name: NAMES.power, type: 'number', role: kind.powerRole, unit: 'W' },
                    p.time.getTime(),
                );
            }
        }
    }

    /**
     * Reads all time-variable tariffs (TAF-2). Each one belongs to the meter it evaluates, so with several
     * meters (e.g. in an apartment building) every meter gets its own tariff channel.
     *
     * @param session open session
     * @param now moment of this poll
     * @param meterIds meter numbers of this HAN user
     */
    private async readTariffs(session: SmgwSession, now: Date, meterIds: string[]): Promise<void> {
        const refs = parseTariffProfiles(await session.post({ action: 'tariffform' })).filter(p =>
            /TAF0?2(?!\d)/i.test(p.name),
        );
        for (const name of this.tariffs.keys()) {
            if (!refs.some(r => r.name === name)) {
                // The meter operator removed the time-variable tariff: stop showing a stage that no longer applies.
                this.log.info(`The time-variable tariff ${name} is no longer set up in the gateway`);
                this.tariffs.delete(name);
                this.oldTariffsChecked = false;
            }
        }
        for (const ref of refs) {
            await this.readTariff(session, ref, now, meterIds);
        }
        if (!this.oldTariffsChecked) {
            await this.clearOldTariffs();
            this.oldTariffsChecked = true;
        }
        await this.updateStages();
    }

    /** Empties the states of tariffs that are no longer set up, also if they were removed while the adapter was off. */
    private async clearOldTariffs(): Promise<void> {
        const active = [...this.tariffs.values()].map(t => `${this.namespace}.${t.base}.`);
        const states = await this.getStatesAsync('*.tariff.*');
        for (const [id, state] of Object.entries(states)) {
            if (active.some(base => id.startsWith(base))) {
                continue;
            }
            const empty = id.endsWith('.schedule') ? '' : null;
            if (state && state.val !== empty) {
                await this.setState(id.slice(this.namespace.length + 1), { val: empty, ack: true });
            }
        }
    }

    /**
     * Reads one time-variable tariff: its time windows and the consumption per stage.
     *
     * @param session open session
     * @param ref profile from the list of the gateway
     * @param now moment of this poll
     * @param meterIds meter numbers of this HAN user
     */
    private async readTariff(
        session: SmgwSession,
        ref: TariffProfileRef,
        now: Date,
        meterIds: string[],
    ): Promise<void> {
        const today = startOfDay(now);
        const month = startOfMonth(now);
        let t = this.tariffs.get(ref.name);
        // Read the time windows again every day, so that changes by the meter operator show up.
        if (!t || t.profileDay !== dayKey(today)) {
            const profile = parseTariffProfile(await session.post({ action: 'showTariffProfile', tid: ref.tid }));
            if (!/^TAF ?2\b/i.test(profile.tafType) || profile.stages < 1) {
                this.log.debug(`Profile ${ref.name} is not a time-variable tariff (${profile.tafType})`);
                return;
            }
            // Older firmware may not name the meter; that is only unambiguous with a single meter.
            const meterId = profile.meterId || (meterIds.length === 1 ? meterIds[0] : '');
            if (!meterId) {
                this.log.debug(`Profile ${ref.name} names no meter and the gateway has several, so it is left out`);
                return;
            }
            const base = `${meterKey(meterId)}.tariff`;
            const other = [...this.tariffs.values()].find(o => o.base === base && o.profile.name !== ref.name);
            if (other) {
                this.log.debug(`${meterId} already shows the tariff ${other.profile.name}, ${ref.name} is left out`);
                return;
            }
            await this.ensureObject(meterKey(meterId), 'device', { name: fill(NAMES.meter, meterId.toUpperCase()) });
            await this.ensureObject(base, 'channel', { name: NAMES.tariff });
            t = { base, profile, profileDay: dayKey(today), starts: t?.starts ?? new Map() };
            this.tariffs.set(ref.name, t);
        }
        const tariff = t;

        const snapshots = await this.fetchTarification(session, ref.tid, today, now);
        const current = snapshots[snapshots.length - 1];
        const store = (list: Snapshot[], day: Date): void => {
            const from = day.getTime();
            const hit = list.find(sn => sn.time.getTime() >= from && sn.time.getTime() < from + BOUNDARY_WINDOW_MS);
            if (hit) {
                tariff.starts.set(dayKey(day), hit.registers);
            }
        };
        store(snapshots, today);
        if (!tariff.starts.has(dayKey(month))) {
            store(
                await this.fetchTarification(
                    session,
                    ref.tid,
                    month,
                    new Date(month.getTime() + BOUNDARY_WINDOW_MS - 1000),
                ),
                month,
            );
        }
        for (const k of tariff.starts.keys()) {
            if (k !== dayKey(today) && k !== dayKey(month)) {
                tariff.starts.delete(k);
            }
        }
        if (!current) {
            return;
        }
        const ts = current.time.getTime();
        const startToday = tariff.starts.get(dayKey(today));
        const startMonth = tariff.starts.get(dayKey(month));
        for (let stage = 1; stage <= tariff.profile.stages; stage++) {
            const id = `${tariff.base}.stage${stage}`;
            await this.ensureObject(id, 'channel', { name: fill(NAMES.stage, stage) });
            const common = { type: 'number' as const, role: 'value.energy.consumed', unit: 'kWh' };
            await this.writeState(
                `${id}.today`,
                consumption(current.registers[stage], startToday?.[stage]),
                { ...common, name: NAMES.today },
                ts,
            );
            await this.writeState(
                `${id}.month`,
                consumption(current.registers[stage], startMonth?.[stage]),
                { ...common, name: NAMES.month },
                ts,
            );
        }
    }

    /**
     * Register snapshots of the tariff for a range of time.
     *
     * @param session open session
     * @param tid handle of the profile
     * @param from start of the range
     * @param to end of the range
     */
    private async fetchTarification(session: SmgwSession, tid: string, from: Date, to: Date): Promise<Snapshot[]> {
        const query = { from: formatGatewayTime(from), to: formatGatewayTime(to) };
        const registers = await this.readExport(session, { action: 'exportTarification', tid, ...query }, parseExport);
        if (registers) {
            const byTime = new Map<number, Record<number, number>>();
            for (const r of registers) {
                // The tariff stage is the last group of the OBIS code, e.g. 2 in "1-0:1.8.2".
                const stage = Number(/\.8\.(\d+)/.exec(r.obis)?.[1] ?? NaN);
                for (const v of Number.isFinite(stage) ? r.values : []) {
                    byTime.set(v.time.getTime(), { ...byTime.get(v.time.getTime()), [stage]: v.value });
                }
            }
            return [...byTime.entries()]
                .sort(([a], [b]) => a - b)
                .map(([time, values]) => ({ time: new Date(time), registers: values }));
        }
        const form = await session.post({ action: 'showTarificationForm', tid });
        const handle = fieldsForAction(form, 'showTarification').tid || tid;
        const snapshots: Snapshot[] = [];
        for (const sn of parseTarification(await session.post({ action: 'showTarification', tid: handle, ...query }))) {
            const time = parseGatewayTime(sn.time);
            if (time) {
                snapshots.push({ time, registers: sn.registers });
            }
        }
        this.judgeExport(snapshots.length > 0);
        return snapshots;
    }

    /**
     * Writes the stage in force now and the time windows of today for every tariff, and plans the next update
     * at the next change of a stage. This needs no request to the gateway.
     */
    private async updateStages(): Promise<void> {
        this.clearTimeout(this.stageTimer);
        if (this.tariffs.size === 0 || this.unloading) {
            return;
        }
        const now = new Date();
        let next = startOfDay(now, 1).getTime();
        for (const t of this.tariffs.values()) {
            const info = stageAt(t.profile, now);
            await this.writeState(`${t.base}.current`, info.stage, {
                name: NAMES.currentStage,
                type: 'number',
                role: 'value',
                min: 1,
                max: t.profile.stages,
            });
            await this.writeState(`${t.base}.schedule`, scheduleText(info.today, this.stageWord), {
                name: NAMES.schedule,
                type: 'string',
                role: 'text',
            });
            next = Math.min(next, info.next?.getTime() ?? next);
        }
        this.stageTimer = this.setTimeout(
            () => void this.updateStages().catch(e => this.log.error(`Updating the tariff stage failed: ${String(e)}`)),
            Math.max(next - now.getTime() + 1000, 1000),
        );
    }

    /**
     * Creates an object once per adapter run (it is extended, not skipped, so that updates of the adapter reach it).
     * A name changed by the user stays.
     *
     * @param id object id below the instance
     * @param type object type
     * @param common common part
     */
    private async ensureObject(
        id: string,
        type: 'device' | 'channel' | 'state',
        common: Partial<ioBroker.StateCommon> | Partial<ioBroker.ChannelCommon>,
    ): Promise<void> {
        if (this.created.has(id)) {
            return;
        }
        await this.extendObject(id, { type, common, native: {} } as ioBroker.SettableObject, {
            preserve: { common: ['name'] },
        });
        this.created.add(id);
    }

    /**
     * Writes a state, creating its object on first use.
     *
     * @param id object id below the instance
     * @param val value
     * @param common common part of the state object
     * @param ts time stamp of the value (default: now)
     */
    private async writeState(
        id: string,
        val: ioBroker.StateValue,
        common: Partial<ioBroker.StateCommon>,
        ts?: number,
    ): Promise<void> {
        await this.ensureObject(id, 'state', { read: true, write: false, ...common });
        await this.setState(id, ts ? { val, ack: true, ts } : { val, ack: true });
    }
}

if (require.main !== module) {
    module.exports = (options: Partial<utils.AdapterOptions> | undefined) => new Smgw(options);
} else {
    (() => new Smgw())();
}
