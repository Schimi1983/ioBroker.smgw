import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    fieldsForAction,
    isLocked,
    lockRemainingMs,
    parseFooter,
    parseMeters,
    parseMeterValues,
    parseTariffProfile,
    parseTariffProfiles,
    parseTarification,
    parseToken,
} from './parse';

const page = (name: string): string => readFileSync(join(__dirname, 'fixtures', name), 'utf8');

describe('PPC pages', () => {
    it('reads session key and footer', () => {
        const html = page('login.html');
        assert.match(parseToken(html) ?? '', /^[0-9a-f]{64}$/);
        assert.deepEqual(parseFooter(html), {
            lastSync: '2026-12-16 16:30:59',
            firmware: '00950-34900',
        });
        assert.equal(isLocked(html), false);
    });

    it('lists the meters', () => {
        const meters = parseMeters(page('meterform.html'));
        assert.equal(meters.length, 1);
        assert.equal(meters[0].meterId, '1abc0012345678');
        assert.equal(meters[0].name, '01005e000002.1abc0012345678.sm');
    });

    it('finds the fresh handle of the values form', () => {
        const fields = fieldsForAction(page('meterValuesForm.html'), 'showMeterValues');
        assert.match(fields.mid, /^[0-9a-f]{32}$/);
        assert.match(fieldsForAction(page('tarificationForm.html'), 'showTarification').tid, /^[0-9a-f]{32}$/);
    });

    it('reads quarter-hour meter readings', () => {
        const values = parseMeterValues(page('meterValues.html'));
        assert.equal(values.length, 12);
        assert.deepEqual(values[0], {
            time: '2026-12-16 17:00:01',
            value: 4419.0372,
            unit: 'kWh',
            obis: '1-0:1.8.0',
            valid: true,
        });
        assert.equal(values[11].time, '2026-12-16 14:15:01');
    });

    it('reads meter readings of older firmware with a misspelled cell id', () => {
        const html = page('meterValues.html');
        const old = html.replaceAll('table_metervalues_col_obis', 'table_metervaleus_col_obis');
        assert.notEqual(old, html);
        assert.deepEqual(parseMeterValues(old), parseMeterValues(html));
    });

    it('lists the evaluation profiles', () => {
        assert.deepEqual(
            parseTariffProfiles(page('tariffform.html')).map(p => p.name),
            ['IM4G_TAF07_BEZUG_15MI_NEW', 'IM4G_TAF01_BEZUG_MON_NEW', 'IM4G_TAF2_BEZUG'],
        );
    });

    it('reads the time windows of the TAF-2 profile', () => {
        const p = parseTariffProfile(page('tariffProfile.html'));
        assert.equal(p.tafType, 'TAF2 - Zeitvariabler Tarif');
        assert.equal(p.meterId, '1abc0012345678');
        assert.equal(p.stages, 3);
        assert.deepEqual(p.seasons, [{ day: 1, month: 1, week: 'Woche 10000000-20000' }]);
        assert.deepEqual(p.weeks['Woche 10000000-20000'], Array(7).fill('200000'));
        assert.deepEqual(p.days['200000'], [
            { stage: 3, start: 0 },
            { stage: 2, start: 6 * 3600 },
            { stage: 1, start: 17 * 3600 },
            { stage: 2, start: 20.5 * 3600 },
        ]);
    });

    it('reads the register snapshots of the tariff', () => {
        const snaps = parseTarification(page('tarification.html'));
        const first = snaps[0];
        const last = snaps[snaps.length - 1];
        assert.equal(first.time, '2026-12-16 00:00:01');
        assert.partialDeepStrictEqual(first.registers, {
            [-1]: 4409.7077,
            0: 609.8973,
            1: 36.6039,
            2: 215.1695,
            3: 358.1239,
            63: 0,
        });
        assert.equal(last.registers[3], 367.1859);
        assert.deepEqual(parseTarification(page('tarificationEmpty.html')), []);
    });

    it('reads the remaining time of a HAN lock', () => {
        assert.equal(
            lockRemainingMs(
                'Zu viele fehlgeschlagene Anmeldeversuche.Das Portal ist für 3 Minuten und 29 Sekunden gesperrt.',
            ),
            209_000,
        );
        assert.equal(lockRemainingMs('Das Portal ist für 45 Sekunden gesperrt.'), 45_000);
        assert.equal(lockRemainingMs('Das Portal ist für 1 Minute gesperrt.'), 60_000);
        assert.equal(lockRemainingMs('HAN-Interface für kurze Zeit gesperrt'), null);
    });
});
