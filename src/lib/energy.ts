/** A meter reading with its moment. */
export interface Reading {
    time: Date;
    /** kWh */
    value: number;
}

/** Window after midnight in which the gateway stores the reading that opens a day (it writes hh:00:01). */
export const BOUNDARY_WINDOW_MS = 15 * 60_000;

/**
 * Average power between consecutive readings, in W, stamped with the end of each interval.
 * Intervals longer than a day or with a falling meter reading (meter change) are left out.
 *
 * @param readings readings sorted by time
 * @param previous last reading before the list, if known
 */
export function averagePowers(readings: Reading[], previous?: Reading): { time: Date; watts: number }[] {
    const result: { time: Date; watts: number }[] = [];
    let prev = previous;
    for (const r of readings) {
        if (prev) {
            const hours = (r.time.getTime() - prev.time.getTime()) / 3600_000;
            const delta = r.value - prev.value;
            if (hours > 0 && hours <= 24 && delta >= 0) {
                result.push({ time: r.time, watts: Math.round((delta / hours) * 1000) });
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
