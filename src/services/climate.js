// Klimaside (pageType 'climate'): utvalg av enheter, typer, status og norske navn.
// Ren logikk uten React — brukes av ClimatePage, ClimateDetail og innstillingene.

export const CLIMATE_KINDS = [
    { kind: 'hp', label: 'Varmepumper', single: 'Varmepumpe' },
    { kind: 'floor', label: 'Varmegulv', single: 'Varmegulv' },
    { kind: 'vent', label: 'Ventilasjon', single: 'Ventilasjon' },
    { kind: 'wh', label: 'Varmtvann', single: 'Varmtvannsbereder' },
];

// Innstillinger nøkles på entity-id (stabil), ikke composite-uuid — HA device-id-er kan
// byttes ut ved omregistrering, og da ville navn/skjuling/rekkefølge gått tapt.
export const keyOf = (d) => d.primaryEntityId || d.entityId || d.id;

export const isWaterHeater = (d) =>
    d.capabilities?.includes('homey_water_heater') || d.settings?.compositeType === 'water_heater';

// Ventilasjon/vifte (composite med fan-entitet, se ventilation-grenen i hub-mapper)
export const isVentilation = (d) =>
    d.capabilities?.includes('homey_ventilation') || d.settings?.compositeType === 'ventilation';

// Kjøkkenapparater har også en innstilt temperatur (airfryeren: `target_temperature` = steketemperatur),
// men varmer ikke huset og hører ikke hjemme her
const isCookingAppliance = (d) =>
    d.class === 'airfryer' || d.capabilities?.includes('homey_airfryer') || d.settings?.compositeType === 'airfryer';

export const isClimateDevice = (d) =>
    !d._inComposite && !isCookingAppliance(d) &&
    (isWaterHeater(d) || isVentilation(d) || !!d.capabilities?.includes('target_temperature'));

// Fast rekkefølge uansett hva integrasjonen oppgir (Daikin lister heat_cool først)
const MODE_ORDER = ['off', 'heat', 'cool', 'heat_cool', 'auto', 'dry', 'fan_only'];
const modeRank = (m) => { const i = MODE_ORDER.indexOf(m); return i === -1 ? 99 : i; };

export const modesOf = (d) =>
    (d.capabilitiesOptions?.thermostat_mode?.values || [])
        .map(m => (typeof m === 'object' ? m.id : m))
        .sort((a, b) => modeRank(a) - modeRank(b));

// Varmepumpe = kan kjøle eller har vifte; alt annet med termostat regnes som varmegulv
export const kindOf = (d) => {
    if (isWaterHeater(d)) return 'wh';
    if (isVentilation(d)) return 'vent';
    const modes = modesOf(d);
    if (modes.includes('cool') || d.capabilities?.includes('fan_mode')) return 'hp';
    return 'floor';
};

export const defaultNameOf = (d) => (isWaterHeater(d) ? 'Bereder' : (d.zoneName || d.name));

// ── Følerne på en gulvtermostat (des 2026) ──────────────────────────────────────────────────
// Gulvtermostatene har innebygd romføler og (oftest) gulvføler, og regulerer mot én av dem.
// Ønsket temperatur gjelder DEN føleren – 35° på badet er gulvet, 25° på toalettet er rommet.
// Følervalget leses fra select-entiteten (capability `sensor_mode`):
//   Heatit Z-TRM3: «F-Mode, floor sensor mode» | «A-Mode, internal room sensor mode» |
//     «AF-Mode, internal sensor and floor sensor mode» (rom, med gulvføleren som grense) |
//     «A2-mode, external room sensor mode» | «A2F-mode, external sensor with floor limitation»
//   Namron 4512744: «Room sensor» | «Floor sensor» | «Room and floor sensor»
// Entitetene er deaktivert som standard i HA (aktivert 1/12-2026). Mangler valget, utledes det
// av hvilken føler termostatens «nå»-temperatur er lik (HA lar den følge føleren det reguleres
// mot) – tvetydig når de to viser samme tall, og da merkes ingen.
function parseSensorMode(raw) {
    const s = String(raw ?? '').trim();
    const code = /^(A2F|A2|AF|A|F)-mode\b/i.exec(s)?.[1]?.toUpperCase();
    if (code) return { use: code === 'F' ? 'floor' : code.startsWith('A2') ? 'external' : 'room', floorLimit: code === 'AF' || code === 'A2F' };
    const l = s.toLowerCase();
    if (l === 'floor sensor') return { use: 'floor', floorLimit: false };
    if (l === 'room sensor') return { use: 'room', floorLimit: false };
    if (l === 'room and floor sensor') return { use: 'room', floorLimit: true };
    return null;
}

const SENSOR_REF = { floor: 'gulv', room: 'rom', external: 'ekstern' };
const SENSOR_TARGET = { floor: 'Ønsket gulvtemperatur', room: 'Ønsket romtemperatur', external: 'Ønsket romtemperatur' };

// → { room, floor, external, use ('floor' | 'room' | 'external' | null), floorLimit, sensors[],
//     ref («gulv»/«rom» under ønsket temperatur), targetLabel, modeText } eller null når enheten
// ikke melder noen av følerne (varmepumper, andre termostater).
export function floorSensorsOf(d, devices = []) {
    const caps = d?.capabilitiesObj || {};
    const asNum = (v) => { const n = typeof v === 'number' ? v : parseFloat(v); return isNaN(n) ? null : n; };
    // Namron har følerne på samme HA-enhet som termostaten (capabilities fra hub-mapper). Heatit
    // Z-TRM3 får derimot hver føler på sin EGEN registry-enhet («Romføler», «Gulvføler», «Ekstern
    // føler») og er derfor ikke med i termostatens composite – de slås opp som frittstående
    // enheter på entity-id-prefikset (sensor.<termostat>_temperature / _floor_temperature / …).
    const prefix = (d?.primaryEntityId || d?.entityId || '').split('.')[1] || '';
    const sibling = (suffix) => {
        if (!prefix) return null;
        const id = `sensor.${prefix}_${suffix}`;
        const s = devices.find(x => x.id === id || x.entityId === id);
        return s ? asNum(s.capabilitiesObj?.measure_temperature?.value ?? s.state) : null;
    };
    // 0 fra gulv-/ekstern føler = ingen føler tilkoblet
    const read = (capId, suffix, zeroIsNone) => {
        const v = asNum(caps[capId]?.value) ?? sibling(suffix);
        return zeroIsNone && v === 0 ? null : v;
    };
    const room = read('measure_temperature.room', 'temperature', false);
    const floor = read('measure_temperature.floor', 'floor_temperature', true);
    const external = read('measure_temperature.external', 'external_temperature', true);
    if (room == null && floor == null) return null;

    let mode = parseSensorMode(caps.sensor_mode?.value);
    if (!mode) {
        const current = asNum(caps.measure_temperature?.value);
        const same = (v) => v != null && current != null && Math.abs(v - current) < 0.05;
        if (floor == null) mode = { use: 'room', floorLimit: false };
        else if (same(floor) !== same(room)) mode = { use: same(floor) ? 'floor' : 'room', floorLimit: false };
    }
    const use = mode?.use ?? null;
    const floorLimit = !!mode?.floorLimit && floor != null;
    const air = use === 'external' ? external : room;

    const sensors = [
        floor != null && { key: 'floor', label: 'Gulv', temp: floor, active: use === 'floor' },
        air != null && { key: 'room', label: use === 'external' ? 'Ekstern' : 'Rom', temp: air, active: use === 'room' || use === 'external' },
    ].filter(Boolean);

    return {
        room, floor, external, use, floorLimit, sensors,
        ref: SENSOR_REF[use] || '',
        targetLabel: SENSOR_TARGET[use] || 'Ønsket temperatur',
        modeText: use === 'floor' ? 'Gulvføler'
            : use === 'external' ? (floorLimit ? 'Ekstern føler med gulvgrense' : 'Ekstern føler')
                : use === 'room' ? (floorLimit ? 'Romføler med gulvgrense' : 'Romføler')
                    : null,
    };
}

// → [{ kind, label, devices[] }] (tomme seksjoner utelates). Rekkefølge: settings.order, deretter navn.
export function buildClimateSections(devices, settings = {}, { includeExcluded = false } = {}) {
    const excluded = new Set(settings.excludedDeviceIds || []);
    const order = settings.order || [];
    const rank = (d) => { const i = order.indexOf(keyOf(d)); return i === -1 ? 9999 : i; };
    const list = devices.filter(d => isClimateDevice(d) && (includeExcluded || !excluded.has(keyOf(d))));
    return CLIMATE_KINDS.map(({ kind, label }) => ({
        kind,
        label,
        devices: list
            .filter(d => kindOf(d) === kind)
            .sort((a, b) => rank(a) - rank(b) || defaultNameOf(a).localeCompare(defaultNameOf(b), 'nb')),
    })).filter(s => s.devices.length > 0);
}

// Grenser og trinn for −/+. Bereder: samme standard som WaterHeaterTile (30–90, trinn 1).
export function limitsOf(d, settings = {}) {
    const o = d.capabilitiesOptions?.target_temperature || {};
    const wh = isWaterHeater(d);
    const custom = Number(settings.steps?.[keyOf(d)]);
    return {
        min: o.min ?? (wh ? 30 : 5),
        max: o.max ?? (wh ? 90 : 35),
        step: custom > 0 ? custom : (o.step || (wh ? 1 : 0.5)),
    };
}

// ── Strømmåler (smartplugg) per enhet ────────────────────────────────────────
// settings.powerDevices[keyOf(enhet)]: '' / mangler = auto, 'none' = av, ellers keyOf(måler).
// Auto: en måler der primær-entiteten inneholder klimaenhetens object_id
// (climate.living_room_heat_pump ↔ switch.tech_outlet_living_room_heat_pump_on_off).
export const isPowerCandidate = (d) =>
    !d._inComposite && !isClimateDevice(d) && d.capabilitiesObj?.measure_power !== undefined;

export function findPowerDevice(devices, d, settings = {}) {
    const choice = settings.powerDevices?.[keyOf(d)];
    if (choice === 'none') return null;
    if (choice) {
        // Composite først: pluggens bryter finnes også som frittstående enhet (_inComposite) med
        // samme nøkkel, men uten effektmåling
        return devices.find(x => !x._inComposite && keyOf(x) === choice)
            || devices.find(x => !x._inComposite && x.entityIds?.includes(choice))
            || devices.find(x => x.id === choice)
            || null;
    }
    const objectId = keyOf(d).split('.')[1];
    if (!objectId) return null;
    // Prefiks-treff, ikke «inneholder»: living_room_heat_pump skal ikke treffe
    // tech_outlet_basement_living_room_heat_pump_*
    const matches = (x) => {
        const o = keyOf(x).split('.')[1] || '';
        return [objectId, `tech_outlet_${objectId}`].some(p => o === p || o.startsWith(`${p}_`));
    };
    return devices.find(x => isPowerCandidate(x) && matches(x)) || null;
}

// Effekt for en enhet: tilknyttet måler foretrekkes (den måler hele apparatet på stikkontakten)
export const powerCapOf = (d, meter) => meter?.capabilitiesObj?.measure_power || d.capabilitiesObj?.measure_power;

// Energi- og kostnadstall. «Energikostnad»-integrasjonen legger måneds-/årssensorene på en EGEN
// sensor-only HA-enhet («Outlet Kjellerstue Kostnad») som aldri blir composite, så de finnes
// bare som frittstående enheter. De deler prefiks med effektsensoren:
// sensor.<prefiks>_power ↔ sensor.<prefiks>_consumption_monthly / _total_cost_monthly / ...
const METER_SENSORS = {
    energy_daily: '_consumption_today',
    energy_monthly: '_consumption_monthly',
    energy_prev_month: '_consumption_prev_month',
    energy_ytd: '_consumption_ytd',
    cost_monthly: '_total_cost_monthly',
    cost_prev_month: '_total_cost_prev_month',
    cost_ytd: '_total_cost_ytd',
};
// Energikostnad vinner over enhetens egne tellere for disse (berederens egne
// månedssensorer ruller på UTC-døgn); dagstallet tar enhetens egen først.
const PREFER_COST_SENSOR = new Set(['energy_monthly', 'energy_prev_month', 'energy_ytd', 'cost_monthly', 'cost_prev_month', 'cost_ytd']);

export function meterReadings(devices, d, meter) {
    const powerEntity = powerCapOf(d, meter)?.entity_id || '';
    const prefix = powerEntity.startsWith('sensor.') ? powerEntity.slice(7).replace(/_power$/, '') : null;
    const out = {};
    for (const [capId, suffix] of Object.entries(METER_SENSORS)) {
        const own = meter?.capabilitiesObj?.[capId]?.value ?? d.capabilitiesObj?.[capId]?.value;
        let tracked = null;
        if (prefix && (own == null || PREFER_COST_SENSOR.has(capId))) {
            const sensor = devices.find(x => x.id === `sensor.${prefix}${suffix}`);
            const n = parseFloat(sensor?.state);
            if (!isNaN(n)) tracked = n;
        }
        const v = PREFER_COST_SENSOR.has(capId) ? (tracked ?? own) : (own ?? tracked);
        if (v != null) out[capId] = v;
    }
    return out;
}

export const isUnavailable = (d) =>
    d.state === 'unavailable' || d.capabilitiesObj?.thermostat_mode?.value === 'unavailable' ||
    d.capabilitiesObj?.vent_state?.value === 'unavailable';

// ── Ventilasjon ──────────────────────────────────────────────────────────────────────────────
// Hastigheten er en prosent i faste trinn (Arida Venti 160: 33/66/100 = tre trinn).
// capOf = ctl.capOf (optimistiske verdier); uten den leses enheten direkte.
export const VENT_PRESET_LABELS = { heat_recovery: 'Gjenvinning', fresh: 'Tilluft', extractor: 'Avtrekk' };
export const VENT_PRESET_HINTS = { heat_recovery: 'veksler inn/ut', fresh: 'frisk luft inn', extractor: 'luft ut' };
export const ventPresetLabel = (p) => VENT_PRESET_LABELS[p] || optionLabel(String(p ?? '').replace(/_/g, ' '));

const VENT_LEVEL_NAMES = { 1: ['På'], 2: ['Lav', 'Høy'], 3: ['Lav', 'Middels', 'Høy'] };

// CO₂-nivå → fargeklasse (under 800 ppm regnes som god luft)
export const co2Tone = (ppm) => (ppm == null ? '' : ppm < 800 ? 'ok' : ppm < 1200 ? 'mid' : 'bad');

export function ventInfo(d, capOf) {
    const get = capOf ? (id) => capOf(d, id) : (id) => d.capabilitiesObj?.[id]?.value;
    const step = d.capabilitiesOptions?.vent_speed?.step || 100;
    const count = Math.min(6, Math.max(1, Math.round(100 / step)));
    const pct = get('vent_speed');
    const level = pct ? Math.min(count, Math.max(1, Math.round(pct / (100 / count)))) : null;
    const remaining = d.capabilitiesObj?.vent_time_remaining?.value;
    return {
        on: !!get('onoff'),
        count,
        level,
        levels: Array.from({ length: count }, (_, i) => ({
            n: i + 1,
            // Samme avrunding som HA (33 / 66 / 100), så bekreftelsen treffer den sendte verdien
            pct: Math.floor((i + 1) * 100 / count),
            name: VENT_LEVEL_NAMES[count]?.[i] || `Trinn ${i + 1}`,
        })),
        preset: get('vent_preset') ?? null,
        boost: !!get('vent_boost'),
        co2: d.capabilitiesObj?.measure_co2?.value ?? null,
        remaining: remaining > 0 ? remaining : null,
        filterAlarm: !!d.capabilitiesObj?.alarm_filter?.value,
        problem: !!d.capabilitiesObj?.alarm_problem?.value,
    };
}

// 100 → «1 t 40 min», 45 → «45 min»
export const formatMinutes = (min) => {
    const m = Math.round(min);
    return m >= 60 ? `${Math.floor(m / 60)} t${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`;
};

// Effekt over dette regnes som «jobber» når enheten ikke oppgir hvac_action (standby ≈ 10–35 W)
const ACTIVE_POWER_W = 60;
const ACTIVE_LABEL = { heat: 'Varmer', cool: 'Kjøler', dry: 'Tørker', fan: 'Vifte' };

// Status for merke og tekst. mode/target kan overstyres med optimistiske verdier;
// meter = tilknyttet strømmåler (se findPowerDevice).
// → { tone: 'heat'|'cool'|'fan'|'air'|'off', active, label, off, na }
// capOf (valgfri) = ctl.capOf, brukes av ventilasjon for optimistisk av/på, boost og retning.
export function climateStatus(d, { mode, target, meter, capOf } = {}) {
    if (isUnavailable(d)) return { tone: 'off', active: false, label: 'Utilgjengelig', off: false, na: true };

    if (isVentilation(d)) {
        const v = ventInfo(d, capOf);
        if (!v.on) return { tone: 'off', active: false, label: 'Av', off: true, na: false };
        return { tone: 'air', active: true, boost: v.boost, label: v.boost ? 'Boost' : ventPresetLabel(v.preset), off: false, na: false };
    }
    const caps = d.capabilitiesObj || {};
    const power = powerCapOf(d, meter)?.value;

    if (isWaterHeater(d)) {
        const active = (power != null && power > 10) || !!caps.element_1_active?.value || !!caps.element_2_active?.value;
        return { tone: 'heat', active, label: active ? 'Varmer' : 'Standby', off: false, na: false };
    }

    const m = String(mode ?? caps.thermostat_mode?.value ?? (caps.onoff?.value === false ? 'off' : 'heat')).toLowerCase();
    if (m === 'off') return { tone: 'off', active: false, label: 'Av', off: true, na: false };

    const tone = (m === 'cool' || m === 'dry') ? 'cool' : m === 'fan_only' ? 'fan' : 'heat';
    const action = caps.thermostat_state?.value;
    const cur = caps.measure_temperature?.value;
    const tgt = target ?? caps.target_temperature?.value;

    // Målt effekt vinner over hvac_action: Stue-pumpa melder «idle» så snart innedelens egen
    // føler (sitter i varmluften, viser 24–26°) passerer måltemperaturen, mens den i praksis
    // varmer kontinuerlig på ~400 W (sett nov 2026).
    let active;
    if (m === 'fan_only') active = true;
    else if (power != null) active = power > ACTIVE_POWER_W;
    else if (action) active = !['idle', 'off'].includes(action);
    else if (cur != null && tgt != null) active = m === 'cool' ? tgt < cur : m === 'dry' ? true : tgt > cur;
    else active = false;

    const key = m === 'dry' ? 'dry' : tone;
    return { tone, active, label: active ? ACTIVE_LABEL[key] : 'I ro', off: false, na: false };
}

export const MODE_LABELS = {
    off: 'Av', heat: 'Varme', cool: 'Kjøling', heat_cool: 'Auto', auto: 'Auto', dry: 'Tørk', fan_only: 'Vifte',
};

// Norske navn på vifte-/sving-/programvalg på tvers av integrasjoner (Midea, Daikin, Z-Wave)
const OPTION_LABELS = {
    automatic: 'Auto', auto: 'Auto', night: 'Natt', sleep: 'Natt', silent: 'Stille', quiet: 'Stille',
    low: 'Lav', lowmedium: 'Lav+', medium: 'Medium', mediumhigh: 'Medium+', high: 'Høy',
    off: 'Av', on: 'På', both: 'Begge', vertical: 'Vertikal', horizontal: 'Horisontal',
    h: 'Horisontal', v: 'Vertikal', 'h+v': 'Begge', c: 'Komfort',
    none: 'Ingen', normal: 'Normal', powerful: 'Kraftig', boost: 'Boost', eco: 'Øko', home: 'Hjemme',
    away: 'Borte', comfort: 'Komfort', 'freeze protection': 'Frostsikring', 'energy heat': 'Energisparing',
};

export const optionLabel = (v) => {
    const s = String(v ?? '');
    return OPTION_LABELS[s.toLowerCase()] || (s.charAt(0).toUpperCase() + s.slice(1));
};

export const optionsOf = (d, capId) =>
    (d.capabilitiesOptions?.[capId]?.values || []).map(m => (typeof m === 'object' ? m.id : m));

// 21.5 → «21,5», 22 → «22,0» (trinn < 1) eller «22» (hele grader)
export const formatTemp = (v, step = 0.5) => {
    if (v == null || isNaN(v)) return '–';
    const n = Number(v);
    return (step < 1 || n % 1 !== 0 ? n.toFixed(1) : n.toFixed(0)).replace('.', ',');
};

export const formatPower = (w) =>
    w >= 1000 ? `${(w / 1000).toFixed(1).replace('.', ',')} kW` : `${Math.round(w)} W`;
