import { expect } from 'chai';
import { averagePowers, boundaryReading, consumption } from './energy';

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

    it('finds the reading that opens a day', () => {
        const day = new Date('2026-12-15T23:00:00Z');
        const r = boundaryReading([at('2026-12-15T23:15:01Z', 2), at('2026-12-15T23:00:01Z', 1)], day);
        expect(r?.value).to.equal(1);
        expect(consumption(4419.0372, 4409.7077)).to.be.closeTo(9.33, 0.001);
        expect(consumption(1, undefined)).to.equal(null);
    });
});
