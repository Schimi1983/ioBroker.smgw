import assert from 'node:assert/strict';
import { formatGatewayTime, parseGatewayTime, startOfDay, startOfMonth } from './time';

describe('German gateway time', () => {
    it('reads winter and summer time', () => {
        assert.equal(parseGatewayTime('2026-12-16 17:00:01')?.toISOString(), '2026-12-16T16:00:01.000Z');
        assert.equal(parseGatewayTime('2026-07-01 12:00:00')?.toISOString(), '2026-07-01T10:00:00.000Z');
        assert.equal(parseGatewayTime('nonsense'), null);
    });

    it('writes query times in German time', () => {
        assert.equal(formatGatewayTime(new Date('2026-12-16T23:30:00Z')), '2026-12-17 00:30:00');
    });

    it('finds day and month starts', () => {
        const now = new Date('2026-12-16T23:30:00Z');
        assert.equal(startOfDay(now).toISOString(), '2026-12-16T23:00:00.000Z');
        assert.equal(startOfDay(now, -1).toISOString(), '2026-12-15T23:00:00.000Z');
        assert.equal(startOfMonth(now).toISOString(), '2026-11-30T23:00:00.000Z');
        // day with the change to summer time
        assert.equal(startOfDay(new Date('2026-03-29T12:00:00Z'), 1).toISOString(), '2026-03-29T22:00:00.000Z');
    });
});
