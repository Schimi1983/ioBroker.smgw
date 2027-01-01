import type { LogEntry } from './ppc/parse';

/** Messages after which the gateway no longer measures (log messages of the PPC consumer manual and of TRuDI). */
const STOPPED = new Set([10066, 10098, 10223, 10238, 10259, 10260, 10271]);
/** "Der Messbetrieb wird wieder aufgenommen." and "Normalbetrieb aufgenommen." */
const RESUMED = new Set([10261, 30300]);
/** The consumer log reached its maximum size; older entries are overwritten from now on. */
const LOG_WRAPS = 10253;
/** A restart stops measuring for a moment; a resume within this time is normal. */
const RESTART_MS = 10 * 60_000;

/** How often the consumer log of the gateway is looked through. */
export const LOG_REVIEW_MS = 24 * 3600_000;
/** Longest range of one review: every 6 hours of log are one more request while the session is open. */
const LOG_REVIEW_MAX_MS = 3 * LOG_REVIEW_MS;

/**
 * Start of the range for the next review of the log: where the last one ended, but not too far back.
 *
 * @param reviewedUntil end of the range already looked through, 0 if there was no review yet
 * @param now time of the review
 */
export function reviewStart(reviewedUntil: number, now: number): number {
    return Math.max(reviewedUntil || now - LOG_REVIEW_MS, now - LOG_REVIEW_MAX_MS);
}

/** Result of looking through log entries. */
export interface LogReview {
    /** Whether the gateway measures after the last entry */
    measuring: boolean;
    /** Warnings and errors, oldest first */
    problems: LogEntry[];
    /** The gateway reported that the consumer log starts to overwrite old entries */
    logWraps: boolean;
}

/**
 * Looks through log entries for states that the user should know about.
 *
 * @param entries log entries in any order
 * @param measuringBefore state before the first entry
 * @param timeOf converts the gateway time text into a moment
 */
export function reviewLog(
    entries: LogEntry[],
    measuringBefore: boolean,
    timeOf: (text: string) => Date | null,
): LogReview {
    const list = entries
        .map(e => ({ e, t: timeOf(e.time)?.getTime() ?? 0 }))
        .sort((a, b) => a.t - b.t || a.e.id - b.e.id);
    let measuring = measuringBefore;
    let logWraps = false;
    const problems: LogEntry[] = [];
    list.forEach(({ e, t }, i) => {
        if (e.id === LOG_WRAPS) {
            logWraps = true;
        }
        if (RESUMED.has(e.id)) {
            measuring = true;
            return;
        }
        if (STOPPED.has(e.id)) {
            measuring = false;
            const resumedSoon = list.slice(i + 1).some(n => RESUMED.has(n.e.id) && n.t - t <= RESTART_MS);
            if (e.id === 10260 && resumedSoon) {
                // short stop during a restart of the gateway
                return;
            }
        }
        if (e.level === 'WARNING' || e.level === 'ERROR' || e.level === 'FATAL' || !e.ok) {
            problems.push(e);
        }
    });
    return { measuring, problems, logWraps };
}
