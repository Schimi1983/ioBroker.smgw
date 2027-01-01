import assert from 'node:assert/strict';
import { formatGatewayTime, parseGatewayTime, queryStart, startOfDay, startOfMonth } from './time';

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

    it('starts a query before the repeated hour at the end of summer time', () => {
        const from = (iso: string): string => formatGatewayTime(queryStart(new Date(iso)));
        assert.equal(from('2026-10-24T23:45:02Z'), '2026-10-25 01:45:02');
        assert.equal(from('2026-10-25T00:15:02Z'), '2026-10-25 00:15:02', 'first 02:15');
        assert.equal(from('2026-10-25T01:15:02Z'), '2026-10-25 01:15:02', 'second 02:15');
        assert.equal(from('2026-10-25T02:00:02Z'), '2026-10-25 03:00:02');
    });
});
