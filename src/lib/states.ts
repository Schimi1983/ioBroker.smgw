/** Translated names of the objects the adapter creates. Order: en, de, ru, pt, nl, fr, it, es, pl, uk, zh-cn. */
type Translated = ioBroker.StringOrTranslated;

const LANGS = ['en', 'de', 'ru', 'pt', 'nl', 'fr', 'it', 'es', 'pl', 'uk', 'zh-cn'] as const;

/**
 * Builds a translated name from a list in the order of {@link LANGS}.
 *
 * @param texts one text per language
 */
function t(...texts: string[]): Translated {
    const result: Record<string, string> = {};
    LANGS.forEach((lang, i) => (result[lang] = texts[i] ?? texts[0]));
    return result as Translated;
}

/**
 * Translated name with a placeholder "%s" filled in.
 *
 * @param name translated name with "%s"
 * @param value text for the placeholder
 */
export function fill(name: Translated, value: string | number): Translated {
    if (typeof name === 'string') {
        return name.replace('%s', String(value));
    }
    const result: Record<string, string> = {};
    for (const [lang, text] of Object.entries(name)) {
        result[lang] = text.replace('%s', String(value));
    }
    return result as Translated;
}

export const NAMES = {
    meter: t(
        'Meter %s',
        'Zähler %s',
        'Счётчик %s',
        'Contador %s',
        'Meter %s',
        'Compteur %s',
        'Contatore %s',
        'Contador %s',
        'Licznik %s',
        'Лічильник %s',
        '电表 %s',
    ),
    import: t(
        'Import from the grid',
        'Bezug aus dem Netz',
        'Потребление из сети',
        'Consumo da rede',
        'Afname van het net',
        'Soutirage du réseau',
        'Prelievo dalla rete',
        'Consumo de la red',
        'Pobór z sieci',
        'Споживання з мережі',
        '电网取电',
    ),
    export: t(
        'Feed-in to the grid',
        'Einspeisung ins Netz',
        'Отдача в сеть',
        'Injeção na rede',
        'Teruglevering aan het net',
        'Injection dans le réseau',
        'Immissione in rete',
        'Inyección a la red',
        'Oddawanie do sieci',
        'Віддача в мережу',
        '馈入电网',
    ),
    gas: t('Gas', 'Gas', 'Газ', 'Gás', 'Gas', 'Gaz', 'Gas', 'Gas', 'Gaz', 'Газ', '燃气'),
    total: t(
        'Meter reading',
        'Zählerstand',
        'Показания счётчика',
        'Leitura do contador',
        'Meterstand',
        'Index du compteur',
        'Lettura del contatore',
        'Lectura del contador',
        'Stan licznika',
        'Показання лічильника',
        '电表读数',
    ),
    power: t(
        'Average power of the last quarter hour',
        'Durchschnittsleistung der letzten Viertelstunde',
        'Средняя мощность за последние 15 минут',
        'Potência média do último quarto de hora',
        'Gemiddeld vermogen van het laatste kwartier',
        'Puissance moyenne du dernier quart d’heure',
        'Potenza media dell’ultimo quarto d’ora',
        'Potencia media del último cuarto de hora',
        'Średnia moc z ostatniego kwadransa',
        'Середня потужність за останні 15 хвилин',
        '最近一刻钟的平均功率',
    ),
    today: t(
        'Today',
        'Heute',
        'Сегодня',
        'Hoje',
        'Vandaag',
        'Aujourd’hui',
        'Oggi',
        'Hoy',
        'Dzisiaj',
        'Сьогодні',
        '今天',
    ),
    yesterday: t(
        'Yesterday',
        'Gestern',
        'Вчера',
        'Ontem',
        'Gisteren',
        'Hier',
        'Ieri',
        'Ayer',
        'Wczoraj',
        'Вчора',
        '昨天',
    ),
    month: t(
        'This month',
        'Dieser Monat',
        'Этот месяц',
        'Este mês',
        'Deze maand',
        'Ce mois-ci',
        'Questo mese',
        'Este mes',
        'Ten miesiąc',
        'Цей місяць',
        '本月',
    ),
    tariff: t(
        'Time-variable tariff',
        'Zeitvariabler Tarif',
        'Тариф по времени суток',
        'Tarifa variável no tempo',
        'Tijdsafhankelijk tarief',
        'Tarif variable selon l’heure',
        'Tariffa variabile nel tempo',
        'Tarifa variable en el tiempo',
        'Taryfa zmienna w czasie',
        'Тариф залежно від часу',
        '分时电价',
    ),
    currentStage: t(
        'Current tariff stage',
        'Aktuelle Tarifstufe',
        'Текущая тарифная ступень',
        'Escalão tarifário atual',
        'Huidige tariefstap',
        'Niveau tarifaire actuel',
        'Fascia tariffaria attuale',
        'Tramo tarifario actual',
        'Bieżąca strefa taryfowa',
        'Поточний тарифний ступінь',
        '当前电价档位',
    ),
    schedule: t(
        'Time windows of the stages today',
        'Zeitfenster der Stufen heute',
        'Временные окна ступеней сегодня',
        'Janelas horárias dos escalões hoje',
        'Tijdvensters van de stappen vandaag',
        'Plages horaires des niveaux aujourd’hui',
        'Fasce orarie di oggi',
        'Franjas horarias de los tramos hoy',
        'Przedziały czasowe stref dzisiaj',
        'Часові вікна ступенів сьогодні',
        '今日各档位时段',
    ),
    stage: t(
        'Stage %s',
        'Stufe %s',
        'Ступень %s',
        'Escalão %s',
        'Stap %s',
        'Niveau %s',
        'Fascia %s',
        'Tramo %s',
        'Strefa %s',
        'Ступінь %s',
        '档位 %s',
    ),
    firmware: t(
        'Firmware of the gateway',
        'Firmware des Gateways',
        'Прошивка шлюза',
        'Firmware do gateway',
        'Firmware van de gateway',
        'Micrologiciel de la passerelle',
        'Firmware del gateway',
        'Firmware de la pasarela',
        'Oprogramowanie bramy',
        'Прошивка шлюзу',
        '网关固件',
    ),
    certificate: t(
        'Certificate fingerprint of the gateway',
        'Zertifikat-Fingerabdruck des Gateways',
        'Отпечаток сертификата шлюза',
        'Impressão digital do certificado do gateway',
        'Certificaatvingerafdruk van de gateway',
        'Empreinte du certificat de la passerelle',
        'Impronta del certificato del gateway',
        'Huella del certificado de la pasarela',
        'Odcisk certyfikatu bramy',
        'Відбиток сертифіката шлюзу',
        '网关证书指纹',
    ),
    measuring: t(
        'Gateway is measuring',
        'Gateway misst',
        'Шлюз выполняет измерения',
        'Gateway está a medir',
        'Gateway meet',
        'La passerelle mesure',
        'Il gateway sta misurando',
        'La pasarela está midiendo',
        'Brama wykonuje pomiary',
        'Шлюз виконує вимірювання',
        '网关正在计量',
    ),
    lastProblem: t(
        'Last problem reported by the gateway',
        'Letztes vom Gateway gemeldetes Problem',
        'Последняя проблема, сообщённая шлюзом',
        'Último problema comunicado pelo gateway',
        'Laatste door de gateway gemeld probleem',
        'Dernier problème signalé par la passerelle',
        'Ultimo problema segnalato dal gateway',
        'Último problema notificado por la pasarela',
        'Ostatni problem zgłoszony przez bramę',
        'Остання проблема, про яку повідомив шлюз',
        '网关报告的最近问题',
    ),
    lastSync: t(
        'Last contact of the gateway with the meter operator',
        'Letzter Kontakt des Gateways mit dem Messstellenbetreiber',
        'Последняя связь шлюза с оператором учёта',
        'Último contacto do gateway com o operador de medição',
        'Laatste contact van de gateway met het meetbedrijf',
        'Dernier contact de la passerelle avec l’opérateur de comptage',
        'Ultimo contatto del gateway con l’operatore di misura',
        'Último contacto de la pasarela con el operador de medida',
        'Ostatni kontakt bramy z operatorem pomiarów',
        'Останній зв’язок шлюзу з оператором обліку',
        '网关最近一次与计量运营商通信',
    ),
};
