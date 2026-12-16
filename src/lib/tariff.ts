import type { Switch, TariffProfile } from './ppc/parse';
import { fromLocal, localParts } from './time';

/** Stage in force at a moment and when the next change is due. */
export interface StageInfo {
    /** Tariff stage now, null if the profile does not say */
    stage: number | null;
    /** Next change of the stage, null if none within the next 8 days */
    next: Date | null;
    /** Switching points of today's daily profile */
    today: Switch[];
}

/**
 * Daily profile that applies on a calendar day.
 *
 * @param profile evaluation profile
 * @param year full year
 * @param month 1-12
 * @param day 1-31
 */
export function dayProfile(profile: TariffProfile, year: number, month: number, day: number): Switch[] {
    if (profile.seasons.length === 0) {
        return [];
    }
    const seasons = [...profile.seasons].sort((a, b) => a.month - b.month || a.day - b.day);
    // The last season starting on or before the day applies; before the first one the last season of
    // the previous year is still in force.
    let season = seasons[seasons.length - 1];
    for (const s of seasons) {
        if (s.month < month || (s.month === month && s.day <= day)) {
            season = s;
        }
    }
    const week = profile.weeks[season.week];
    if (!week) {
        return [];
    }
    // Week profiles list Monday first; getUTCDay counts from Sunday.
    const weekday = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
    return profile.days[week[weekday]] ?? [];
}

/**
 * Stage in force at a moment.
 *
 * @param profile evaluation profile
 * @param now moment
 */
export function stageAt(profile: TariffProfile, now: Date): StageInfo {
    const p = localParts(now);
    const today = dayProfile(profile, p.year, p.month, p.day);
    const seconds = p.hour * 3600 + p.minute * 60 + p.second;
    let stage: number | null = null;
    for (const s of today) {
        if (s.start <= seconds) {
            stage = s.stage;
        }
    }
    if (stage === null && today.length > 0) {
        // Before the first switching point of the day the last stage of the previous day goes on.
        const prev = new Date(Date.UTC(p.year, p.month - 1, p.day - 1));
        const yesterday = dayProfile(profile, prev.getUTCFullYear(), prev.getUTCMonth() + 1, prev.getUTCDate());
        stage = yesterday.length > 0 ? yesterday[yesterday.length - 1].stage : null;
    }
    return { stage, next: nextChange(profile, now, stage), today };
}

/**
 * Next moment at which the stage differs from the given one.
 *
 * @param profile evaluation profile
 * @param now moment
 * @param current stage now
 */
function nextChange(profile: TariffProfile, now: Date, current: number | null): Date | null {
    const p = localParts(now);
    for (let offset = 0; offset <= 8; offset++) {
        const d = new Date(Date.UTC(p.year, p.month - 1, p.day + offset));
        const y = d.getUTCFullYear();
        const m = d.getUTCMonth() + 1;
        const day = d.getUTCDate();
        for (const s of dayProfile(profile, y, m, day)) {
            const at = fromLocal(
                y,
                m,
                day,
                Math.floor(s.start / 3600),
                Math.floor((s.start % 3600) / 60),
                s.start % 60,
            );
            if (at.getTime() > now.getTime() && s.stage !== current) {
                return at;
            }
        }
    }
    return null;
}

/**
 * Readable list of the time windows of a daily profile, e.g. "00:00-06:00 stage 3, 06:00-17:00 stage 2".
 *
 * @param switches switching points of the day, sorted
 * @param stageWord word for "stage" in the user's language
 */
export function scheduleText(switches: Switch[], stageWord: string): string {
    const hhmm = (sec: number): string =>
        `${String(Math.floor(sec / 3600)).padStart(2, '0')}:${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}`;
    const merged: Switch[] = [];
    for (const s of switches) {
        if (merged.length === 0 || merged[merged.length - 1].stage !== s.stage) {
            merged.push(s);
        }
    }
    return merged
        .map(
            (s, i) =>
                `${hhmm(s.start)}-${hhmm(i + 1 < merged.length ? merged[i + 1].start : 86400)} ${stageWord} ${s.stage}`,
        )
        .join(', ');
}
