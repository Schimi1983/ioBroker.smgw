/**
 * The gateway speaks German legal time (CET/CEST) without a zone in its texts and expects the same in
 * queries. The ioBroker host may run in another zone (Docker containers often run in UTC), so all
 * conversions go through Europe/Berlin explicitly.
 */
const ZONE = 'Europe/Berlin';

const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
});

/** Calendar fields of a moment as seen in Germany. */
export interface LocalParts {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
    second: number;
    /** 0 = Sunday ... 6 = Saturday */
    weekday: number;
}

/**
 * Splits a moment into its German calendar fields.
 *
 * @param date moment to split
 */
export function localParts(date: Date): LocalParts {
    const p: Record<string, number> = {};
    for (const part of formatter.formatToParts(date)) {
        if (part.type !== 'literal') {
            p[part.type] = Number(part.value);
        }
    }
    const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
    return { year: p.year, month: p.month, day: p.day, hour: p.hour, minute: p.minute, second: p.second, weekday };
}

/**
 * Offset of German time to UTC at a moment, in milliseconds.
 *
 * @param date moment
 */
function offsetMs(date: Date): number {
    const p = localParts(date);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * Converts German wall-clock fields to a moment. In the repeated hour at the end of summer time the
 * earlier (summer time) moment is returned.
 *
 * @param year full year
 * @param month 1-12
 * @param day 1-31
 * @param hour 0-23
 * @param minute 0-59
 * @param second 0-59
 */
export function fromLocal(year: number, month: number, day: number, hour = 0, minute = 0, second = 0): Date {
    const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
    // Two passes find the right offset also next to a change between winter and summer time.
    const summer = asUtc - 2 * 3600_000;
    const winter = asUtc - 3600_000;
    if (offsetMs(new Date(summer)) === 2 * 3600_000) {
        return new Date(summer);
    }
    return new Date(winter);
}

/**
 * Parses a gateway time text such as "2026-12-16 17:00:01".
 *
 * @param text time text in German local time
 */
export function parseGatewayTime(text: string): Date | null {
    const m = /^\s*(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(text);
    if (!m) {
        return null;
    }
    return fromLocal(+m[1], +m[2], +m[3], +m[4], +m[5], +m[6]);
}

/**
 * Formats a moment the way the gateway expects it in queries ("YYYY-MM-DD hh:mm:ss", German time).
 *
 * @param date moment
 */
export function formatGatewayTime(date: Date): string {
    const p = localParts(date);
    const two = (n: number): string => String(n).padStart(2, '0');
    return `${p.year}-${two(p.month)}-${two(p.day)} ${two(p.hour)}:${two(p.minute)}:${two(p.second)}`;
}

/**
 * Start of a query for values from a moment on. The query text has no zone, so during the repeated hour at the end
 * of summer time the gateway could take it for the later of the two moments and leave out values. The query then
 * starts before the repeated hour; the caller drops what it already knows.
 *
 * @param date moment
 */
export function queryStart(date: Date): Date {
    const hour = 3600_000;
    const text = formatGatewayTime(date);
    const repeated = [-hour, hour].some(ms => formatGatewayTime(new Date(date.getTime() + ms)) === text);
    return repeated ? new Date(date.getTime() - 2 * hour) : date;
}

/**
 * Start of the German day that contains a moment, shifted by whole days.
 *
 * @param date moment
 * @param addDays days to add (negative for earlier days)
 */
export function startOfDay(date: Date, addDays = 0): Date {
    const p = localParts(date);
    const d = new Date(Date.UTC(p.year, p.month - 1, p.day + addDays));
    return fromLocal(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/**
 * Start of the German month that contains a moment.
 *
 * @param date moment
 */
export function startOfMonth(date: Date): Date {
    const p = localParts(date);
    return fromLocal(p.year, p.month, 1);
}
