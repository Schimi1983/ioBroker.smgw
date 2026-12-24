import assert from 'node:assert/strict';
import type { TariffProfile } from './ppc/parse';
import { scheduleText, stageAt } from './tariff';
import { fromLocal } from './time';

const profile: TariffProfile = {
    name: 'TAF2',
    meterId: '',
    tafType: 'TAF2 - Zeitvariabler Tarif',
    stages: 3,
    seasons: [{ day: 1, month: 1, week: 'W' }],
    weeks: { W: Array(7).fill('D') },
    days: {
        D: [
            { stage: 3, start: 0 },
            { stage: 2, start: 6 * 3600 },
            { stage: 1, start: 17 * 3600 },
            { stage: 2, start: 20.5 * 3600 },
        ],
    },
};

describe('tariff stages', () => {
    it('finds the stage now and the next change', () => {
        const info = stageAt(profile, fromLocal(2026, 12, 16, 17, 11));
        assert.equal(info.stage, 1);
        assert.equal(info.next?.toISOString(), fromLocal(2026, 12, 16, 20, 30).toISOString());
    });

    it('crosses midnight', () => {
        const info = stageAt(profile, fromLocal(2026, 12, 16, 22, 0));
        assert.equal(info.stage, 2);
        assert.equal(info.next?.toISOString(), fromLocal(2026, 12, 17, 0, 0).toISOString());
    });

    it('writes readable time windows', () => {
        assert.equal(
            scheduleText(profile.days.D, 'Stufe'),
            '00:00-06:00 Stufe 3, 06:00-17:00 Stufe 2, 17:00-20:30 Stufe 1, 20:30-24:00 Stufe 2',
        );
    });
});
