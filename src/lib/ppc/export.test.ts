import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hasExport, parseExport, parseLogExport } from './export';

/**
 * Answer of the gateway: the XML text inside a binary container, decoded like in the client.
 *
 * @param name fixture with the XML text
 */
const answer = (name: string): string =>
    Buffer.concat([
        Buffer.from('3083045392a082c3', 'hex'),
        readFileSync(join(__dirname, 'fixtures', name)),
        Buffer.from('a082ffd8043c3030', 'hex'),
    ]).toString('utf8');

describe('XML exports', () => {
    it('knows which firmware offers them', () => {
        assert.equal(hasExport('00950-34900'), true);
        assert.equal(hasExport('00950-34175'), false);
        assert.equal(hasExport(null), false);
    });

    it('reads the repeated hour at the end of summer time without gap', () => {
        const registers = parseExport(answer('exportMeterValues.xml'));
        assert.equal(registers?.length, 1);
        const { obis, values } = registers[0];
        assert.equal(obis, '1-0:1.8.0');
        assert.equal(values.length, 20);
        assert.deepEqual(values[0], { time: new Date('2026-10-24T22:30:01Z'), value: 3234.6291, valid: true });
        assert.deepEqual(values[19], { time: new Date('2026-10-25T03:15:01Z'), value: 3275.8143, valid: true });
        values.slice(1).forEach((v, i) => assert.equal(v.time.getTime() - values[i].time.getTime(), 15 * 60_000));
    });

    it('reads the registers of the tariff', () => {
        const registers = parseExport(answer('exportTarification.xml'));
        assert.deepEqual(
            registers?.map(r => r.obis),
            ['1-0:1.8.0', '1-0:1.8.1', '1-0:1.8.2', '1-0:1.8.3', '1-0:1.8.63'],
        );
        // the gateway shortens 963.4330 to 963433 with another scaler
        assert.deepEqual(
            registers?.[0].values.map(v => [v.time.toISOString(), v.value]),
            [
                ['2026-12-31T23:00:00.000Z', 963.433],
                ['2027-01-01T17:00:00.000Z', 995.1449],
            ],
        );
        assert.ok(registers?.every(r => r.values.every(v => v.valid)));
    });

    it('marks invalid values', () => {
        const values = (xml: string): boolean[] | undefined => parseExport(xml)?.[0].values.map(v => v.valid);
        const status = answer('exportMeterValues.xml');
        assert.equal(values(status.replace('<ns2:unsigned>0<', '<ns2:unsigned>4<'))?.at(-1), false);
        const word = answer('exportTarification.xml');
        // bit 9 of the gateway status word: time of the gateway is invalid
        assert.equal(values(word.replace('a000000020943800', 'a040000020943800'))?.[0], false);
    });

    it('tells an empty range from an answer it cannot read', () => {
        assert.deepEqual(parseExport('Keine Daten vorhanden.\n'), []);
        assert.deepEqual(parseLogExport('Keine Daten vorhanden.\n'), []);
        assert.equal(parseExport('<html><body>Fehler</body></html>'), null);
        assert.equal(parseLogExport('<html><body>Fehler</body></html>'), null);
        const xml = answer('exportMeterValues.xml');
        assert.equal(parseExport(xml.replace('column count="20"', 'column count="21"')), null, 'an entry is missing');
    });

    it('reads the log with its texts', () => {
        const entries = parseLogExport(answer('exportLogData.xml'));
        assert.deepEqual(
            entries?.map(e => e.id),
            [10228, 10272, 10165, 10220, 10221],
        );
        assert.deepEqual(entries?.[1], {
            time: '2027-01-01 17:00:03',
            level: 'INFO',
            id: 10272,
            text: 'Die Tarifstufe des Tarifprofils IM4G_TAF2_BEZUG wurde zum 2027-01-01.17.00.01.000000 auf die Stufe 1 gewechselt.',
            ok: true,
        });
        assert.match(entries?.[0].text ?? '', /aufgetreten:$/);
    });
});
