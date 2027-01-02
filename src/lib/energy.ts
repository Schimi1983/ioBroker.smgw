/** A meter reading with its moment. */
export interface Reading {
    time: Date;
    /** kWh */
    value: number;
}

/** Window after midnight in which the gateway stores the reading that opens a day (it writes hh:00:01). */
export const BOUNDARY_WINDOW_MS = 15 * 60_000;

/**
 * How far from midnight a reading may lie to calculate a missing opening reading: seven quarter hours, plus a minute
 * because the gateway writes a few seconds late.
 */
export const NEIGHBOUR_WINDOW_MS = 7 * 15 * 60_000 + 60_000;
/** Longest distance of the two readings around a gap that is filled: seven missing quarter hours in a row. */
const MAX_GAP_MS = 8 * 15 * 60_000 + 60_000;
/** Longest distance of two readings that still counts as a quarter hour (the gateway writes a few seconds late). */
const QUARTER_HOUR_MAX_MS = 20 * 60_000;
/** How far back missed readings are fetched after a long outage. */
export const MAX_CATCH_UP_MS = 7 * 24 * 3600_000;
/** Longest range of one query, as used by the official display software TRuDI. */
const MAX_QUERY_MS = 4 * 24 * 3600_000;
/** A series without a reading for this long is no longer delivered by the gateway. */
const SERIES_GONE_MS = 24 * 3600_000;

/**
 * Ranges of time to ask the gateway for, oldest first. Continues right after the last known reading, also across
 * midnight and after an outage (at most {@link MAX_CATCH_UP_MS}). Without a known reading it starts with the last
 * reading of yesterday, so that the first quarter hour of today gets its average power too.
 *
 * @param lastTimes times of the last known reading of every series of the meter
 * @param today start of the current day
 * @param now end of the range
 */
export function readingRanges(lastTimes: number[], today: Date, now: Date): { from: Date; to: Date }[] {
    let from = today.getTime() - BOUNDARY_WINDOW_MS;
    if (lastTimes.length > 0) {
        // A series that the gateway no longer delivers must not hold back the others.
        const newest = Math.max(...lastTimes);
        const oldest = Math.min(...lastTimes.filter(t => newest - t <= SERIES_GONE_MS));
        from = Math.max(oldest + 1000, now.getTime() - MAX_CATCH_UP_MS);
    }
    const ranges: { from: Date; to: Date }[] = [];
    while (from < now.getTime()) {
        const to = Math.min(from + MAX_QUERY_MS, now.getTime());
        ranges.push({ from: new Date(from), to: new Date(to) });
        from = to + 1000;
    }
    return ranges;
}

/**
 * Average power between consecutive readings, in W, stamped with the end of each interval.
 * Intervals longer than a quarter hour or with a falling meter reading (meter change) are left out.
 *
 * @param readings readings sorted by time
 * @param previous last reading before the list, if known
 */
export function averagePowers(readings: Reading[], previous?: Reading): { time: Date; watts: number }[] {
    const result: { time: Date; watts: number }[] = [];
    let prev = previous;
    for (const r of readings) {
        if (prev) {
            const ms = r.time.getTime() - prev.time.getTime();
            const delta = r.value - prev.value;
            if (ms > 0 && ms <= QUARTER_HOUR_MAX_MS && delta >= 0) {
                result.push({ time: r.time, watts: Math.round((delta / (ms / 3600_000)) * 1000) });
            }
        }
        prev = r;
    }
    return result;
}

/**
 * Reading that opens the period starting at a moment (the first one within {@link BOUNDARY_WINDOW_MS}).
 *
 * @param readings readings in any order
 * @param start start of the period (midnight)
 */
export function boundaryReading(readings: Reading[], start: Date): Reading | undefined {
    const from = start.getTime();
    return readings
        .filter(r => r.time.getTime() >= from && r.time.getTime() < from + BOUNDARY_WINDOW_MS)
        .sort((a, b) => a.time.getTime() - b.time.getTime())[0];
}

/**
 * Meter reading at the start of a period in kWh. If the gateway has no reading for that moment (e.g. because it was
 * restarting), it is calculated in a straight line from the readings before and after the gap. That is not done for
 * more than seven missing quarter hours or with a falling meter reading (meter change).
 *
 * @param readings readings in any order
 * @param start start of the period (midnight)
 */
export function openingValue(readings: Reading[], start: Date): number | undefined {
    const exact = boundaryReading(readings, start);
    if (exact) {
        return exact.value;
    }
    const at = start.getTime();
    let before: Reading | undefined;
    let after: Reading | undefined;
    for (const r of readings) {
        const time = r.time.getTime();
        if (time < at) {
            before = before && before.time.getTime() > time ? before : r;
        } else {
            after = after && after.time.getTime() < time ? after : r;
        }
    }
    if (!before || !after || after.value < before.value) {
        return undefined;
    }
    const gap = after.time.getTime() - before.time.getTime();
    if (gap > MAX_GAP_MS) {
        return undefined;
    }
    return before.value + ((after.value - before.value) * (at - before.time.getTime())) / gap;
}

/**
 * Difference of two meter readings in kWh, rounded to Wh; null if one is missing or the meter ran backwards.
 *
 * @param end later reading
 * @param start earlier reading
 */
export function consumption(end: number | undefined, start: number | undefined): number | null {
    if (end === undefined || start === undefined || end < start) {
        return null;
    }
    return Math.round((end - start) * 1000) / 1000;
}
