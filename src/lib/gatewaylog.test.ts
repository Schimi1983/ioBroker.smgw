import { expect } from 'chai';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { reviewLog } from './gatewaylog';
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
        expect(entries).to.have.length(36);
        expect(entries[0]).to.include({ time: '2026-12-16 23:47:03', level: 'INFO', id: 10228, ok: true });
        const lock = entries.find(e => e.id === 10061);
        expect(lock?.level).to.equal('WARNING');
        expect(lock?.text).to.contain('HAN-Interface für kurze Zeit gesperrt');

        const review = reviewLog(entries, true, parseGatewayTime);
        expect(review.measuring).to.equal(true);
        expect(review.problems.map(p => p.id)).to.deep.equal([10061]);
        expect(review.logWraps).to.equal(false);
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
        expect(review).to.deep.equal({ measuring: true, problems: [], logWraps: false });
    });

    it('reports a full consumer log and stopped measuring', () => {
        const review = reviewLog(
            [entry('2026-12-20 10:00:00', 10253), entry('2026-12-21 10:00:00', 10238, 'ERROR', false)],
            true,
            parseGatewayTime,
        );
        expect(review.measuring).to.equal(false);
        expect(review.logWraps).to.equal(true);
        expect(review.problems.map(p => p.id)).to.deep.equal([10238]);
    });

    it('reports a stop without resume and a later resume', () => {
        const stopped = reviewLog([entry('2026-12-20 10:00:00', 10260, 'ERROR', false)], true, parseGatewayTime);
        expect(stopped.measuring).to.equal(false);
        expect(stopped.problems).to.have.length(1);
        const resumed = reviewLog([entry('2026-12-21 08:00:00', 10261)], false, parseGatewayTime);
        expect(resumed.measuring).to.equal(true);
    });

    it('reports a failed login', () => {
        const review = reviewLog([entry('2026-12-20 10:00:00', 10228, 'WARNING', false)], true, parseGatewayTime);
        expect(review.problems.map(p => p.id)).to.deep.equal([10228]);
    });
});
