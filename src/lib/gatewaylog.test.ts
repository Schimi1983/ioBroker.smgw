import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LOG_REVIEW_MS, reviewLog, reviewStart } from './gatewaylog';
import { type LogEntry, parseLog } from './ppc/parse';
import { parseGatewayTime } from './time';

const entry = (time: string, id: number, level = 'INFO', ok = true): LogEntry => ({
    time,
    id,
    level,
    text: `#${id}`,
    ok,
});

describe('gateway log', () => {
    it('reads the log page', () => {
        const entries = parseLog(readFileSync(join(__dirname, 'ppc', 'fixtures', 'log.html'), 'utf8'));
        assert.equal(entries.length, 36);
        assert.partialDeepStrictEqual(entries[0], { time: '2026-12-16 23:47:03', level: 'INFO', id: 10228, ok: true });
        const lock = entries.find(e => e.id === 10061);
        assert.equal(lock?.level, 'WARNING');
        assert.ok(lock?.text?.includes('HAN-Interface für kurze Zeit gesperrt'));

        const review = reviewLog(entries, true, parseGatewayTime);
        assert.equal(review.measuring, true);
        assert.deepEqual(
            review.problems.map(p => p.id),
            [10061],
        );
        assert.equal(review.logWraps, false);
    });

    it('ignores the short stop of a restart', () => {
        const review = reviewLog(
            [
                entry('2026-12-14 06:39:11', 10261),
                entry('2026-12-14 06:39:07', 10260, 'ERROR', false),
                entry('2026-12-14 06:39:08', 10064),
            ],
            true,
            parseGatewayTime,
        );
        assert.deepEqual(review, { measuring: true, problems: [], logWraps: false });
    });

    it('reports a full consumer log and stopped measuring', () => {
        const review = reviewLog(
            [entry('2026-12-20 10:00:00', 10253), entry('2026-12-21 10:00:00', 10238, 'ERROR', false)],
            true,
            parseGatewayTime,
        );
        assert.equal(review.measuring, false);
        assert.equal(review.logWraps, true);
        assert.deepEqual(
            review.problems.map(p => p.id),
            [10238],
        );
    });

    it('reports a stop without resume and a later resume', () => {
        const stopped = reviewLog([entry('2026-12-20 10:00:00', 10260, 'ERROR', false)], true, parseGatewayTime);
        assert.equal(stopped.measuring, false);
        assert.equal(stopped.problems.length, 1);
        const resumed = reviewLog([entry('2026-12-21 08:00:00', 10261)], false, parseGatewayTime);
        assert.equal(resumed.measuring, true);
    });

    it('knows the messages of other firmware', () => {
        const integrity = reviewLog([entry('2026-12-20 10:00:00', 10066, 'FATAL')], true, parseGatewayTime);
        assert.equal(integrity.measuring, false);
        assert.equal(reviewLog([entry('2026-12-21 08:00:00', 30300)], false, parseGatewayTime).measuring, true);
    });

    it('continues where the last review ended, at most three days back', () => {
        const now = Date.parse('2026-12-24T12:00:00Z');
        assert.equal(reviewStart(0, now), now - LOG_REVIEW_MS, 'first review: the last day');
        assert.equal(reviewStart(now - LOG_REVIEW_MS, now), now - LOG_REVIEW_MS);
        // the review of yesterday failed
        assert.equal(reviewStart(now - 2 * LOG_REVIEW_MS, now), now - 2 * LOG_REVIEW_MS);
        assert.equal(reviewStart(now - 9 * LOG_REVIEW_MS, now), now - 3 * LOG_REVIEW_MS);
    });

    it('reports a failed login', () => {
        const review = reviewLog([entry('2026-12-20 10:00:00', 10228, 'WARNING', false)], true, parseGatewayTime);
        assert.deepEqual(
            review.problems.map(p => p.id),
            [10228],
        );
    });
});
