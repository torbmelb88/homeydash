// Vaskemaskin og oppvaskmaskin på familiesiden: ren logikk bak vinduet som viser detaljer om
// kjøringen (FamilyMachines.jsx). Bare lesing – ingenting her styrer maskinene.
//
// Maskinen finnes som composite i `devices`; detaljene leses rett fra HA-entitetene på samme
// enhet (`device.entityIds`, slått opp på domene + suffiks), så ingen entity-id-er er hardkodet.
//
// Vaskemaskinen er en Roborock Zeo (vask/tørk). Grader og omdreininger kommer fra
// python-roborock (zeo_code_mappings.py), som har dem fra Roborock-appen.
// Oppvaskmaskinen er en Electrolux; fasene og tilvalgene er de integrasjonen melder.
import { washerLabel, DOSE_LABELS, WASHER_TEMP_C, WASHER_SPIN_RPM } from './washer-labels';

// Samme aktiv/inaktiv-ord som WasherWatcher i FinishedPromptManager
export const WASHER_INACTIVE_KEYWORDS = [
    'idle', 'off', 'standby', 'inactive', 'end', 'done', 'finished',
    'ferdig', 'completed', 'stopped', 'pause', 'paused', '0',
    'unavailable', 'unknown',
];

const lower = (v) => String(v ?? '').toLowerCase();
/** «Ado Drying» → «adodrying», «End Of Cycle» → «endofcycle» */
export const compact = (v) => lower(v).replace(/[^a-z0-9]/g, '');

const MISSING = new Set(['', 'unknown', 'unavailable', 'null']);
const text = (e) => (e && !MISSING.has(lower(e.state)) ? String(e.state) : null);
const number = (e) => {
    const v = parseFloat(e?.state);
    return Number.isFinite(v) ? v : null;
};

/** Entiteten på maskinens HA-enhet med dette domenet og denne endelsen. */
export const findEntityId = (device, domain, suffix) =>
    (device?.entityIds || []).find(id => id.startsWith(`${domain}.`) && id.endsWith(suffix)) || null;

/** Kan vinduet vise noe for denne enheten? (HA-composite med entitetslista) */
export const hasMachineDetails = (device) => Array.isArray(device?.entityIds) && device.entityIds.length > 0;

// ── Trinnene i en kjøring ─────────────────────────────────────────────────

const WASHER_STEPS = [
    { key: 'wash', label: 'Vask', states: ['weighing', 'soaking', 'washing', 'pre_heating', 'pre_heat_complete'] },
    { key: 'rinse', label: 'Skylling', states: ['rinsing'] },
    { key: 'spin', label: 'Sentrifugering', states: ['spinning'] },
    { key: 'dry', label: 'Tørking', states: ['drying', 'cooling', 'waiting_for_drying'] },
];
// Mellom kjøringene. Utsatt start regnes med, så kjøringen starter når maskinen faktisk begynner.
const WASHER_IDLE = new Set(['standby', 'done', 'cloth_ready', 'null', 'off', 'idle', 'under_delay_start']);

const DISH_STEPS = [
    { key: 'prewash', label: 'Forvask', states: ['prewash'] },
    { key: 'mainwash', label: 'Hovedvask', states: ['mainwash'] },
    { key: 'rinse', label: 'Skylling', states: ['coldrinse', 'hotrinse', 'extrarinse'] },
    { key: 'dry', label: 'Tørking', states: ['drying', 'adodrying'] },
];

const stepKeyOf = (steps, state) => steps.find(s => s.states.includes(state))?.key || null;

export const washerStepOf = (state) => stepKeyOf(WASHER_STEPS, lower(state));
export const washerIsIdle = (state) => WASHER_IDLE.has(lower(state));
export const dishStepOf = (state) => stepKeyOf(DISH_STEPS, compact(state));
// Fasen «Unavailable» (med stor U) er integrasjonens egen verdi for «ingen fase».
export const dishIsIdle = (state) => !dishStepOf(state);

/**
 * Den siste kjøringen i historikken til fase-entiteten: når den startet, når hvert trinn
 * begynte (`visits`), siste trinn den var i (`lastStep`), og når den sluttet (null = pågår).
 * rows: [{ state, at }] eldst først. HA sitt «unavailable»/«unknown» (små bokstaver) er brudd
 * i forbindelsen og hoppes over, så et utfall midt i en vask ikke deler kjøringen i to.
 */
export function cycleFromHistory(rows, { isIdle, stepOf }) {
    const list = (rows || []).filter(r => r && r.at > 0 && r.state !== 'unavailable' && r.state !== 'unknown');
    let end = list.length - 1;
    let endedAt = null;
    while (end >= 0 && isIdle(list[end].state)) { endedAt = list[end].at; end--; }
    if (end < 0) return null;
    let start = end;
    while (start > 0 && !isIdle(list[start - 1].state)) start--;
    const visits = {};
    let lastStep = null;
    for (let i = start; i <= end; i++) {
        const step = stepOf(list[i].state);
        if (step && visits[step] == null) visits[step] = list[i].at;
        if (step) lastStep = step;
    }
    return { startedAt: list[start].at, endedAt, visits, lastStep };
}

/**
 * Trinnene med tilstand: done | current | todo | skipped (ikke kjørt i denne kjøringen).
 * Uten historikk (`cycle` null) regnes alt før det pågående trinnet som gjort.
 */
export function stepStates(steps, currentKey, cycle, finished) {
    const cur = steps.findIndex(s => s.key === currentKey);
    return steps.map((s, i) => {
        const at = cycle?.visits?.[s.key] ?? null;
        let state = 'todo';
        if (finished) state = !cycle || at != null ? 'done' : 'skipped';
        else if (i === cur) state = 'current';
        else if (cur >= 0 && i < cur) state = cycle && at == null ? 'skipped' : 'done';
        else if (cur < 0 && at != null) state = 'done';
        return { key: s.key, label: s.label, state, at: state === 'done' || state === 'current' ? at : null };
    });
}

// ── Vaskemaskinen ─────────────────────────────────────────────────────────

// [tekst, nivå] – nivået tegnes som barer
// Temperatur og sentrifugering: nivået er plassen i rekka fra lavest til høyest
const ranked = (table, label) => Object.fromEntries(
    Object.keys(table).sort((a, b) => table[a] - table[b]).map((key, i) => [key, [label(table[key]), i]])
);
const WASHER_TEMP = ranked(WASHER_TEMP_C, c => (c ? `${c}°` : 'Kald'));
const WASHER_SPIN = ranked(WASHER_SPIN_RPM, rpm => (rpm ? String(rpm) : 'Ingen'));
const WASHER_RINSE = { none: ['Ingen', 0], min: ['Minimum', 1], low: ['Lav', 2], mid: ['Middels', 3], high: ['Høy', 4], max: ['Maks', 5] };
// Tørrhetsgrad: stryketørt < hurtig < skaptørt
const WASHER_DRYING = { none: ['Ingen', 0], iron: ['Stryketørt', 1], quick: ['Hurtig', 2], store: ['Skaptørt', 3] };
const DOSE_LEVEL = { empty: 0, low: 1, medium: 2, high: 3 };

const WASHER_ERRORS = {
    refill_error: 'Får ikke inn vann (E1). Sjekk at kranen er åpen.',
    drain_error: 'Får ikke tømt ut vannet (E2). Sjekk avløpsslangen.',
    door_lock_error: 'Døra er ikke låst (E3). Lukk døra ordentlig.',
    water_level_error: 'Feil vannivå i trommelen (E4).',
    inverter_error: 'Feil på motoren (E5).',
    heating_error: 'Feil på varmeelementet (E6).',
    temperature_error: 'Feil vanntemperatur (E7).',
    communication_error: 'Kommunikasjonsfeil (E10).',
    spin_error: 'Ubalanse i trommelen. Fordel tøyet jevnere.',
};

const setting = (key, label, table, value, unit) => {
    const hit = value != null ? table[value] : null;
    if (!hit) return null;
    return { key, label, value: hit[0], unit: hit[1] > 0 ? unit : undefined, level: hit[1], max: Object.keys(table).length - 1 };
};

/**
 * Vaskemaskinen slik vinduet viser den. `getEntity(id)` gir HA-tilstanden.
 * Program, temperatur og sentrifugering går tilbake til maskinens standardvalg når vasken er
 * ferdig – derfor er `settings` tom når maskinen ikke går.
 */
export function readWasher(device, getEntity) {
    const ent = (domain, suffix) => getEntity(findEntityId(device, domain, suffix));
    const phaseEntityId = findEntityId(device, 'sensor', '_status');
    const statusE = getEntity(phaseEntityId);
    const status = lower(text(statusE) ?? '');
    // Maskinen faller ofte ut av HA i et minutts tid midt i en vask – da vet vi ikke hva den gjør
    const offline = !status;
    const active = !!status && !WASHER_INACTIVE_KEYWORDS.includes(status);
    const finished = status === 'done' || status === 'cloth_ready';
    const mode = text(ent('select', '_mode'));
    const currentStep = active ? washerStepOf(status) : null;

    const remaining = active ? number(ent('sensor', '_remaining_time')) : null;
    const detergent = text(ent('select', '_detergent_type'));
    const softener = text(ent('select', '_softener_type'));
    const dose = (key, label, value) => (DOSE_LEVEL[value] === undefined ? null : {
        key, label, level: DOSE_LEVEL[value], max: 3,
        value: DOSE_LEVEL[value] === 0 ? 'Doseres ikke' : DOSE_LABELS[value],
    });
    const drying = mode === 'wash_and_dry' || mode === 'dry';

    const settings = active ? [
        mode !== 'dry' && setting('temp', 'Temperatur', WASHER_TEMP, text(ent('select', '_temp'))),
        mode !== 'dry' && setting('spin', 'Sentrifugering', WASHER_SPIN, text(ent('select', '_spin')), 'o/min'),
        mode !== 'dry' && setting('rinse', 'Skylling', WASHER_RINSE, text(ent('select', '_rinse'))),
        drying && setting('drying', 'Tørking', WASHER_DRYING, text(ent('select', '_drying'))),
        mode !== 'dry' && dose('detergent', 'Vaskemiddel', detergent),
        mode !== 'dry' && dose('softener', 'Tøymykner', softener),
    ].filter(Boolean) : [];

    const warnings = [];
    const error = text(ent('sensor', '_error'));
    if (error && error !== 'none') {
        const drying_error = error.startsWith('drying_error') ? 'Feil under tørkingen.' : null;
        warnings.push({ key: 'error', tone: 'error', text: WASHER_ERRORS[error] || drying_error || `Maskinen melder feil: ${washerLabel('error', error)}` });
    }
    // Tom beholder er bare et problem når det faktisk skal doseres
    if (ent('binary_sensor', '_detergent')?.state === 'on' && DOSE_LEVEL[detergent] > 0) warnings.push({ key: 'detergent', text: 'Tomt for vaskemiddel – fyll på beholderen' });
    if (ent('binary_sensor', '_softener')?.state === 'on' && DOSE_LEVEL[softener] > 0) warnings.push({ key: 'softener', text: 'Tomt for tøymykner – fyll på beholderen' });

    // Tørketrinnet vises når det hører til kjøringen
    const steps = WASHER_STEPS.filter(s => (s.key === 'dry' ? drying || currentStep === 'dry' : mode !== 'dry'));
    // Trinn som faktisk er kjørt, vises uansett (modusen kan være endret etter at vasken var ferdig)
    const stepsFor = (cycle) => WASHER_STEPS.filter(s => steps.includes(s) || cycle?.visits?.[s.key] != null);

    return {
        kind: 'washer',
        title: 'Vaskemaskinen',
        active,
        offline,
        finished,
        statusText: offline ? 'Ingen kontakt med maskinen' : active ? washerLabel('operational_state', status) : 'Ferdig',
        remaining: remaining > 0 ? remaining : null,
        approx: false,
        phaseEntityId,
        phaseChangedAt: Date.parse(statusE?.last_changed) || null,
        isIdle: washerIsIdle,
        stepOf: washerStepOf,
        stepsFor,
        currentStep,
        program: active ? washerLabel('laundry_washer_program', text(ent('select', '_program'))) : null,
        programNote: active && mode ? washerLabel('laundry_washer_mode', mode) : null,
        options: [],
        settings,
        warnings,
    };
}

// ── Oppvaskmaskinen ───────────────────────────────────────────────────────

const DISH_PROGRAMS = {
    auto: 'Auto', eco: 'Eco', intensive: 'Intensiv', machinecare: 'Maskinrens',
    normal90: 'Normal 90 min', quick30: 'Hurtig 30 min', quick60: 'Hurtig 60 min', rinse: 'Skylling',
};
const DISH_PHASE_TEXT = {
    prewash: 'Forvask', mainwash: 'Hovedvask', coldrinse: 'Kald skylling', hotrinse: 'Varm skylling',
    extrarinse: 'Ekstra skylling', drying: 'Tørker', adodrying: 'Tørker med åpen dør',
};
// Tilvalg per vask (brytere på maskinens HA-enhet). Bare de som står på, vises.
const DISH_OPTIONS = [
    ['_extra_power', 'Ekstra kraft'], ['_spray_zone', 'Spylesone'], ['_extra_dry', 'Ekstra tørk'],
    ['_extra_silent', 'Ekstra stille'], ['_glass_care', 'Glasspleie'], ['_one_rack', 'Én kurv'],
    ['_sanitize', 'Hygiene'], ['_zone_clean', 'Sonerengjøring'],
];
const TABLETS_LOW = 3;

/** Fasen der vasken er ferdig og døra har åpnet seg (maskinen melder fortsatt «Running» en stund). */
export const dishDoorDrying = (phase) => compact(phase) === 'adodrying';

/**
 * Oppvaskmaskinen slik vinduet viser den. `devices` brukes til tablettelleren (egen hjelper i HA).
 */
export function readDishwasher(device, getEntity, devices = []) {
    const ent = (domain, suffix) => getEntity(findEntityId(device, domain, suffix));
    const state = compact(text(ent('sensor', '_appliance_state')) ?? '');
    const phaseEntityId = findEntityId(device, 'sensor', '_cycle_phase');
    const phaseE = getEntity(phaseEntityId);
    const phase = compact(text(phaseE) ?? '');
    const paused = state === 'paused';
    const active = state === 'running' || paused;
    const doorOpen = ent('binary_sensor', '_door_state')?.state === 'on';
    const washDone = active && dishDoorDrying(phase);
    const seconds = active && !washDone ? number(ent('sensor', '_time_to_end')) : null;

    let statusText = 'Ferdig';
    if (paused) statusText = doorOpen ? 'På pause – døra er åpen' : 'På pause';
    else if (active) statusText = DISH_PHASE_TEXT[phase] || 'Vasker';
    else if (state === 'delayedstart') statusText = 'Utsatt start';

    const program = text(ent('select', '_program_uid'));
    const options = DISH_OPTIONS
        .filter(([suffix]) => ent('switch', suffix)?.state === 'on')
        .map(([suffix, label]) => ({ key: suffix.slice(1), label }));

    // Forbruksnivå for valgt program og tilvalg (0–7, høyere = mer), satt av maskinen ved start
    const score = (key, label, suffix) => {
        const v = number(ent('sensor', suffix));
        return v > 0 ? { key, label, value: `${v} av 7`, level: v, max: 7 } : null;
    };
    const settings = active ? [
        score('energy', 'Strømforbruk', '_energy_score'),
        score('water', 'Vannforbruk', '_water_score'),
    ].filter(Boolean) : [];

    const warnings = [];
    if (device?.capabilitiesObj?.alarm_salt?.value === true) warnings.push({ key: 'salt', text: 'Mangler salt' });
    if (device?.capabilitiesObj?.alarm_rinse_aid?.value === true) warnings.push({ key: 'rinse_aid', text: 'Lite glansemiddel' });
    // Samme oppslag som ApplianceTile: counter-hjelperen med «tablet» i id-en
    const tablets = parseInt(devices.find(d => typeof d.id === 'string' && d.id.startsWith('counter.') && d.id.includes('tablet'))?.state, 10);
    if (tablets <= TABLETS_LOW) warnings.push({ key: 'tablets', text: tablets === 0 ? 'Tomt for oppvasktabletter' : `Få oppvasktabletter igjen (${tablets})` });

    return {
        kind: 'dishwasher',
        title: 'Oppvaskmaskinen',
        active,
        // Maskinen slår seg av og blir «ukjent» i HA når programmet er ferdig – det er ikke et utfall
        offline: false,
        finished: !active,
        washDone,
        statusText,
        remaining: seconds > 0 ? Math.max(1, Math.round(seconds / 60)) : null,
        approx: true,
        phaseEntityId,
        phaseChangedAt: Date.parse(phaseE?.last_changed) || null,
        isIdle: dishIsIdle,
        stepOf: dishStepOf,
        stepsFor: () => DISH_STEPS,
        currentStep: active ? dishStepOf(phase) : null,
        program: active && program ? (DISH_PROGRAMS[compact(program)] || program) : null,
        programNote: null,
        options: active ? options : [],
        settings,
        warnings,
    };
}
