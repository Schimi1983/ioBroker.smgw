import { expect } from 'chai';
import { averagePowers, boundaryReading, consumption, readingRanges } from './energy';

const at = (iso: string, value: number): { time: Date; value: number } => ({ time: new Date(iso), value });

describe('energy', () => {
    it('computes the average power per quarter hour', () => {
        const readings = [at('2026-12-16T15:45:01Z', 4419.006), at('2026-12-16T16:00:01Z', 4419.0372)];
        const previous = at('2026-12-16T15:30:01Z', 4418.9844);
        expect(averagePowers(readings, previous).map(p => p.watts)).to.deep.equal([86, 125]);
    });

    it('skips a falling meter reading', () => {
        expect(averagePowers([at('2026-12-16T16:00:01Z', 10)], at('2026-12-16T15:45:01Z', 20))).to.deep.equal([]);
    });

    it('leaves out the power of an interval longer than a quarter hour', () => {
        const previous = at('2026-12-22T22:00:01Z', 100);
        expect(averagePowers([at('2026-12-22T22:45:01Z', 101)], previous)).to.deep.equal([]);
    });

    describe('readingRanges', () => {
        const iso = (r: { from: Date; to: Date }[]): string[][] =>
            r.map(x => [x.from.toISOString().slice(0, 19), x.to.toISOString().slice(0, 19)]);
        // 2026-12-23 00:00 in Germany
        const today = new Date('2026-12-22T23:00:00Z');
        const now = new Date('2026-12-22T23:02:00Z');

        it('starts with the last reading of yesterday when nothing is known', () => {
            expect(iso(readingRanges([], today, now))).to.deep.equal([['2026-12-22T22:45:00', '2026-12-22T23:02:00']]);
        });

        it('continues from the last reading across midnight', () => {
            // hourly poll at 23:02 read up to 23:00; the poll at 00:02 must also ask for 23:15 and 23:30
            const last = Date.parse('2026-12-22T22:00:01Z');
            expect(iso(readingRanges([last], today, now))).to.deep.equal([
                ['2026-12-22T22:00:02', '2026-12-22T23:02:00'],
            ]);
        });

        it('fetches a longer outage day by day, limited to a week', () => {
            const ranges = readingRanges([Date.parse('2026-12-20T22:00:01Z')], today, now);
            expect(iso(ranges)).to.deep.equal([
                ['2026-12-20T22:00:02', '2026-12-21T22:00:02'],
                ['2026-12-21T22:00:03', '2026-12-22T22:00:03'],
                ['2026-12-22T22:00:04', '2026-12-22T23:02:00'],
            ]);
            const limited = readingRanges([Date.parse('2026-11-01T00:00:00Z')], today, now);
            expect(limited[0].from.toISOString()).to.equal('2026-12-15T23:02:00.000Z');
        });

        it('ignores a series that the gateway no longer delivers', () => {
            const lasts = [Date.parse('2026-12-22T22:00:01Z'), Date.parse('2026-12-10T22:00:01Z')];
            expect(iso(readingRanges(lasts, today, now))[0][0]).to.equal('2026-12-22T22:00:02');
        });
    });

    it('finds the reading that opens a day', () => {
        const day = new Date('2026-12-15T23:00:00Z');
        const r = boundaryReading([at('2026-12-15T23:15:01Z', 2), at('2026-12-15T23:00:01Z', 1)], day);
        expect(r?.value).to.equal(1);
        expect(consumption(4419.0372, 4409.7077)).to.be.closeTo(9.33, 0.001);
        expect(consumption(1, undefined)).to.equal(null);
    });
});
