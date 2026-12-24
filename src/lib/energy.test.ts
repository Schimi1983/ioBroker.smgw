import assert from 'node:assert/strict';
import { averagePowers, boundaryReading, consumption, readingRanges } from './energy';

const at = (iso: string, value: number): { time: Date; value: number } => ({ time: new Date(iso), value });

describe('energy', () => {
    it('computes the average power per quarter hour', () => {
        const readings = [at('2026-12-16T15:45:01Z', 4419.006), at('2026-12-16T16:00:01Z', 4419.0372)];
        const previous = at('2026-12-16T15:30:01Z', 4418.9844);
        assert.deepEqual(
            averagePowers(readings, previous).map(p => p.watts),
            [86, 125],
        );
    });

    it('skips a falling meter reading', () => {
        assert.deepEqual(averagePowers([at('2026-12-16T16:00:01Z', 10)], at('2026-12-16T15:45:01Z', 20)), []);
    });

    it('leaves out the power of an interval longer than a quarter hour', () => {
        const previous = at('2026-12-22T22:00:01Z', 100);
        assert.deepEqual(averagePowers([at('2026-12-22T22:45:01Z', 101)], previous), []);
    });

    describe('readingRanges', () => {
        const iso = (r: { from: Date; to: Date }[]): string[][] =>
            r.map(x => [x.from.toISOString().slice(0, 19), x.to.toISOString().slice(0, 19)]);
        // 2026-12-23 00:00 in Germany
        const today = new Date('2026-12-22T23:00:00Z');
        const now = new Date('2026-12-22T23:02:00Z');

        it('starts with the last reading of yesterday when nothing is known', () => {
            assert.deepEqual(iso(readingRanges([], today, now)), [['2026-12-22T22:45:00', '2026-12-22T23:02:00']]);
        });

        it('continues from the last reading across midnight', () => {
            // hourly poll at 23:02 read up to 23:00; the poll at 00:02 must also ask for 23:15 and 23:30
            const last = Date.parse('2026-12-22T22:00:01Z');
            assert.deepEqual(iso(readingRanges([last], today, now)), [['2026-12-22T22:00:02', '2026-12-22T23:02:00']]);
        });

        it('fetches a longer outage day by day, limited to a week', () => {
            const ranges = readingRanges([Date.parse('2026-12-20T22:00:01Z')], today, now);
            assert.deepEqual(iso(ranges), [
                ['2026-12-20T22:00:02', '2026-12-21T22:00:02'],
                ['2026-12-21T22:00:03', '2026-12-22T22:00:03'],
                ['2026-12-22T22:00:04', '2026-12-22T23:02:00'],
            ]);
            const limited = readingRanges([Date.parse('2026-11-01T00:00:00Z')], today, now);
            assert.equal(limited[0].from.toISOString(), '2026-12-15T23:02:00.000Z');
        });

        it('ignores a series that the gateway no longer delivers', () => {
            const lasts = [Date.parse('2026-12-22T22:00:01Z'), Date.parse('2026-12-10T22:00:01Z')];
            assert.equal(iso(readingRanges(lasts, today, now))[0][0], '2026-12-22T22:00:02');
        });
    });

    it('finds the reading that opens a day', () => {
        const day = new Date('2026-12-15T23:00:00Z');
        const r = boundaryReading([at('2026-12-15T23:15:01Z', 2), at('2026-12-15T23:00:01Z', 1)], day);
        assert.equal(r?.value, 1);
        assert.ok(Math.abs(consumption(4419.0372, 4409.7077)! - 9.33) <= 0.001);
        assert.equal(consumption(1, undefined), null);
    });
});
