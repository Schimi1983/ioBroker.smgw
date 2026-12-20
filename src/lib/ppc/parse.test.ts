import { expect } from 'chai';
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
        expect(parseToken(html)).to.match(/^[0-9a-f]{64}$/);
        expect(parseFooter(html)).to.deep.equal({
            gatewayTime: '2026-12-16 17:09:14',
            lastSync: '2026-12-16 16:30:59',
            firmware: '00950-34900',
        });
        expect(isLocked(html)).to.equal(false);
    });

    it('lists the meters', () => {
        const meters = parseMeters(page('meterform.html'));
        expect(meters).to.have.length(1);
        expect(meters[0].meterId).to.equal('1abc0012345678');
        expect(meters[0].name).to.equal('01005e000002.1abc0012345678.sm');
    });

    it('finds the fresh handle of the values form', () => {
        const fields = fieldsForAction(page('meterValuesForm.html'), 'showMeterValues');
        expect(fields.mid).to.match(/^[0-9a-f]{32}$/);
        expect(fieldsForAction(page('tarificationForm.html'), 'showTarification').tid).to.match(/^[0-9a-f]{32}$/);
    });

    it('reads quarter-hour meter readings', () => {
        const values = parseMeterValues(page('meterValues.html'));
        expect(values).to.have.length(12);
        expect(values[0]).to.deep.equal({
            time: '2026-12-16 17:00:01',
            value: 4419.0372,
            unit: 'kWh',
            obis: '1-0:1.8.0',
            valid: true,
        });
        expect(values[11].time).to.equal('2026-12-16 14:15:01');
    });

    it('lists the evaluation profiles', () => {
        expect(parseTariffProfiles(page('tariffform.html')).map(p => p.name)).to.deep.equal([
            'IM4G_TAF07_BEZUG_15MI_NEW',
            'IM4G_TAF01_BEZUG_MON_NEW',
            'IM4G_TAF2_BEZUG',
        ]);
    });

    it('reads the time windows of the TAF-2 profile', () => {
        const p = parseTariffProfile(page('tariffProfile.html'));
        expect(p.tafType).to.equal('TAF2 - Zeitvariabler Tarif');
        expect(p.meterId).to.equal('1abc0012345678');
        expect(p.stages).to.equal(3);
        expect(p.seasons).to.deep.equal([{ day: 1, month: 1, week: 'Woche 10000000-20000' }]);
        expect(p.weeks['Woche 10000000-20000']).to.deep.equal(Array(7).fill('200000'));
        expect(p.days['200000']).to.deep.equal([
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
        expect(first.time).to.equal('2026-12-16 00:00:01');
        expect(first.registers).to.include({
            [-1]: 4409.7077,
            0: 609.8973,
            1: 36.6039,
            2: 215.1695,
            3: 358.1239,
            63: 0,
        });
        expect(last.registers[3]).to.equal(367.1859);
        expect(parseTarification(page('tarificationEmpty.html'))).to.deep.equal([]);
    });

    it('reads the remaining time of a HAN lock', () => {
        expect(
            lockRemainingMs(
                'Zu viele fehlgeschlagene Anmeldeversuche.Das Portal ist für 3 Minuten und 29 Sekunden gesperrt.',
            ),
        ).to.equal(209_000);
        expect(lockRemainingMs('Das Portal ist für 45 Sekunden gesperrt.')).to.equal(45_000);
        expect(lockRemainingMs('Das Portal ist für 1 Minute gesperrt.')).to.equal(60_000);
        expect(lockRemainingMs('HAN-Interface für kurze Zeit gesperrt')).to.equal(null);
    });
});
