// Katteflisen (PetTile): kattemater + kattefontene (Cleverio PF100 / PW100 via tuya_local).
// Ren logikk – ingen React. Enhetene blir composites i hub-mapper (markørene
// `homey_pet_feeder` / `homey_pet_fountain`); flisen finner dem selv.
//
// Matelogg: HA har ikke noe «matet kl.»-felt. `event.*_fed` (dp 15) gir én hendelse per
// mating, men fyrer også én gang hver gang integrasjonen starter (første fulle avlesning) –
// de hendelsene siles bort her. `sensor.*_last_feed` brukes som reserve: den får bare ny rad
// når antallet porsjoner endrer seg, så to like matinger på rad synes ikke der.

/** Filteret varer 30 døgn og pumpa skal rengjøres hver 60. – sensorene teller minutter igjen. */
export const FILTER_TOTAL_MIN = 43200;
export const PUMP_CLEAN_TOTAL_MIN = 86400;
/** Loggen hentes for så mange døgn bakover. */
export const FEED_LOG_DAYS = 7;
/** En hendelse så kort etter at entiteten var utilgjengelig, er oppstartshendelsen. */
const STARTUP_WINDOW_MS = 90 * 1000;
/** Hendelse og sensor-endring innenfor dette er samme mating. */
const SAME_FEED_MS = 90 * 1000;

export const DEFAULT_PET_SETTINGS = {
    feederId: '',        // '' = finn selv, 'none' = ikke vis, ellers petKey
    fountainId: '',
    defaultPortions: 2,
    waterLowLevel: 0,    // vannivå ≤ dette regnes som lite vann
};

export const isPetFeeder = (d) => !!d && !d._inComposite &&
    (d.capabilities?.includes('homey_pet_feeder') || d.settings?.compositeType === 'pet_feeder');
export const isPetFountain = (d) => !!d && !d._inComposite &&
    (d.capabilities?.includes('homey_pet_fountain') || d.settings?.compositeType === 'pet_fountain');

/** Stabil nøkkel for innstillinger: entity-id, ikke composite-uuid. */
export const petKey = (d) => d?.primaryEntityId || d?.entityId || d?.id || '';

/** Enheten flisen skal vise. `choice`: '' = første som finnes, 'none' = ingen, ellers nøkkel. */
export function findPetDevice(devices, choice, test) {
    if (choice === 'none') return null;
    const all = (devices || []).filter(test);
    if (choice) {
        const hit = all.find(d => petKey(d) === choice || d.id === choice || d.entityIds?.includes(choice));
        if (hit) return hit;
    }
    return all[0] || null;
}

const capOf = (d, id) => d?.capabilitiesObj?.[id];
const valOf = (d, id) => capOf(d, id)?.value ?? null;

/** Materens tilstand som et flatt visningsobjekt. */
export function feederState(d) {
    if (!d) return null;
    const problem = capOf(d, 'alarm_problem');
    const code = Number.isFinite(problem?.code) ? problem.code : 0;
    const desc = problem?.description || '';
    const portions = capOf(d, 'feed_portions');
    const opts = d.capabilitiesOptions?.feed_portions || {};
    const volume = valOf(d, 'feed_volume');
    const volOpts = d.capabilitiesOptions?.feed_volume || {};
    const volStep = volOpts.step > 0 ? volOpts.step : 100 / 3;
    const mains = valOf(d, 'feeder_mains');
    return {
        // Mate-tallet er det som styrer – uten det kan ingenting sendes
        available: !!portions && portions.value != null,
        canFeed: !!portions?.entity_id && portions.value != null,
        min: opts.min ?? 1,
        max: opts.max ?? 20,
        empty: (code & 1) === 1 || desc === 'food_shortages',
        jam: (code & 2) === 2 || desc === 'food_jam',
        powerFault: (code & 4) === 4,
        battery: valOf(d, 'measure_battery'),
        charging: valOf(d, 'feeder_charging') === true,
        mains,
        onBattery: mains === false,
        lastPortions: valOf(d, 'feed_last_portions'),
        eventAt: valOf(d, 'feed_event'),
        eventPortions: capOf(d, 'feed_event')?.portions ?? null,
        hasEvent: !!capOf(d, 'feed_event'),
        indicator: valOf(d, 'indicator_light'),
        hasIndicator: !!capOf(d, 'indicator_light'),
        // Lyd ved mating: 0–100 % i fire trinn (av/lav/middels/høy)
        volumeLevel: volume == null ? null : Math.round(volume / volStep),
        volumeStep: volStep,
        hasVolume: !!capOf(d, 'feed_volume'),
    };
}

/** Fontenens tilstand. `lowAt` = nivået som regnes som lite vann (skalaen er ikke kjent). */
export function fountainState(d, lowAt = 0) {
    if (!d) return null;
    const level = valOf(d, 'water_level');
    const pump = valOf(d, 'onoff');
    const filterMin = valOf(d, 'filter_life');
    const cleanMin = valOf(d, 'pump_cleaning_in');
    const days = (min) => (min == null ? null : Math.max(0, Math.floor(min / 1440)));
    const share = (min, total) => (min == null ? null : Math.max(0, Math.min(1, min / total)));
    return {
        available: pump != null || level != null,
        level,
        low: level != null && level <= lowAt,
        pumpOn: pump === true,
        hasPump: !!capOf(d, 'onoff'),
        filterDays: days(filterMin),
        filterShare: share(filterMin, FILTER_TOTAL_MIN),
        filterDue: filterMin != null && filterMin <= 0,
        cleanDays: days(cleanMin),
        cleanShare: share(cleanMin, PUMP_CLEAN_TOTAL_MIN),
        cleanDue: cleanMin != null && cleanMin <= 0,
        indicator: valOf(d, 'indicator_light'),
        hasIndicator: !!capOf(d, 'indicator_light'),
    };
}

// ── Matelogg ────────────────────────────────────────────────────────────

const BAD_STATES = new Set(['unknown', 'unavailable', '', 'none', 'None']);

const rowsOf = (raw) => (raw || []).map(p => ({
    t: Math.round((p.lu ?? p.last_updated_ts ?? 0) * 1000) || new Date(p.last_updated || 0).getTime(),
    s: String(p.s ?? p.state ?? ''),
    a: p.a ?? p.attributes ?? null,
})).filter(p => p.t > 0).sort((a, b) => a.t - b.t);

/**
 * Matinger fra hendelses-entitetens historikk. Tidspunktet er tilstanden selv (ISO), ikke
 * radens tid – samme tilstand kan komme i flere rader (omdøping, gjenoppretting etter omstart).
 * Kastes: første rad (entiteten ble opprettet, eller tilstanden gjaldt før vinduet) og
 * hendelser rett etter at entiteten var ukjent/utilgjengelig (oppstartshendelsen).
 */
export function feedsFromEventHistory(raw) {
    const rows = rowsOf(raw);
    const feeds = [];
    const seen = new Set();
    let lastBadAt = null;
    rows.forEach((row, i) => {
        if (BAD_STATES.has(row.s)) { lastBadAt = row.t; return; }
        const at = Date.parse(row.s);
        if (Number.isNaN(at) || seen.has(at)) return;
        seen.add(at);
        if (i === 0) return;
        if (lastBadAt != null && Math.min(at, row.t) - lastBadAt < STARTUP_WINDOW_MS) return;
        const n = parseFloat(row.a?.portions);
        feeds.push({ at, portions: Number.isNaN(n) ? null : n, source: 'event' });
    });
    return feeds;
}

/** Matinger fra `sensor.*_last_feed`: hver gang tallet endrer seg (ukjent/utilgjengelig hoppes over). */
export function feedsFromSensorHistory(raw) {
    const rows = rowsOf(raw);
    const feeds = [];
    let prev = null;
    for (const row of rows) {
        if (BAD_STATES.has(row.s)) continue;
        const n = parseFloat(row.s);
        if (Number.isNaN(n)) continue;
        if (prev != null && n !== prev) feeds.push({ at: row.t, portions: n, source: 'sensor' });
        prev = n;
    }
    return feeds;
}

/** Sensorens tall rundt et tidspunkt (for hendelser uten porsjoner i historikken). */
function portionsAt(sensorRaw, at) {
    let found = null;
    for (const row of rowsOf(sensorRaw)) {
        if (row.t > at + SAME_FEED_MS) break;
        const n = parseFloat(row.s);
        if (!BAD_STATES.has(row.s) && !Number.isNaN(n)) found = n;
    }
    return found;
}

/** Slår sammen kildene til én sortert logg. `extra` = matinger sett live etter siste henting. */
export function buildFeedLog(eventRaw, sensorRaw, extra = []) {
    const feeds = feedsFromEventHistory(eventRaw).map(f =>
        (f.portions == null ? { ...f, portions: portionsAt(sensorRaw, f.at) } : f));
    const add = (f) => {
        if (!feeds.some(e => Math.abs(e.at - f.at) < SAME_FEED_MS)) feeds.push(f);
    };
    feedsFromSensorHistory(sensorRaw).forEach(add);
    extra.forEach(add);
    return feeds.sort((a, b) => a.at - b.at);
}

const dayStart = (ms, offsetDays = 0) => {
    const d = new Date(ms);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offsetDays).getTime();
};

/** Siste mating + dagens og gårsdagens matinger. */
export function feedSummary(feeds, now = Date.now()) {
    const today0 = dayStart(now);
    const yesterday0 = dayStart(now, -1);
    const today = feeds.filter(f => f.at >= today0);
    const yesterday = feeds.filter(f => f.at >= yesterday0 && f.at < today0);
    return {
        last: feeds.length ? feeds[feeds.length - 1] : null,
        today,
        yesterday,
        todayPortions: today.reduce((sum, f) => sum + (f.portions || 0), 0),
        today0,
    };
}

// ── Etterfylling (popupene i FinishedPromptManager) ─────────────────────

/** Så langt bakover ser popupene etter når behovet oppsto. */
export const REFILL_HISTORY_MS = 48 * 3600 * 1000;
const REFILL_WINDOW_MS = 15 * 60 * 1000;

/**
 * Når varselet starter (samlet lav tid av de siste 15 min) og er over (sammenhengende ok).
 *
 * Vann: føleren vipper 0/1 fordi vannflata beveger seg. Med nok vann kom det ingen blaff på tre
 * døgn, så første melding gjelder. I starten kan det gå over tre timer mellom meldingene
 * (natt til 16/12-2026: 198 og 209 min) – derfor må det være ok i seks timer før det er over.
 */
export const FOOD_REFILL_RULE = { lowMs: 60 * 1000, okMs: 10 * 60 * 1000 };
export const WATER_REFILL_RULE = { lowMs: 0, okMs: 6 * 3600 * 1000 };

/** Historikkrad → true (må fylles), false (ok) eller null (ukjent). */
export const isFoodEmptyRow = (row) => {
    if (BAD_STATES.has(row.s)) return null;
    if (row.s !== 'on') return false;
    return (Number(row.a?.fault_code) & 1) === 1 || row.a?.description === 'food_shortages';
};
export const isWaterLowRow = (row) => {
    const n = parseFloat(row.s);
    if (BAD_STATES.has(row.s) || Number.isNaN(n)) return null;
    return n <= DEFAULT_PET_SETTINGS.waterLowLevel;
};

/**
 * Når det ble behov for etterfylling (ms), eller null når alt er i orden.
 * Utilgjengelig teller verken som lavt eller ok.
 */
export function refillSince(raw, isLow, { lowMs, okMs: okLimit }, start, now = Date.now()) {
    const rows = rowsOf(raw);
    let lows = [];    // [fra, til] innenfor vinduet
    let okMs = 0;
    let since = null;
    rows.forEach((row, i) => {
        const from = Math.max(row.t, start);
        const to = Math.min(rows[i + 1]?.t ?? now, now);
        if (to <= from) return;
        const low = isLow(row);
        if (low == null) return;
        if (!low) {
            okMs += to - from;
            if (okMs >= okLimit) since = null;
            return;
        }
        okMs = 0;
        if (since != null) return;
        lows = lows.filter(([, end]) => end > from - REFILL_WINDOW_MS);
        const before = lows.reduce((sum, [a, b]) => sum + b - Math.max(a, from - REFILL_WINDOW_MS), 0);
        const at = from + Math.max(0, lowMs - before);
        if (at <= to) { since = at; lows = []; } else lows.push([from, to]);
    });
    return since;
}

// ── Tekst ───────────────────────────────────────────────────────────────

export const clockText = (ms) => new Date(ms).toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' });

export const portionsText = (n) => (n == null ? '' : `${n} ${n === 1 ? 'porsjon' : 'porsjoner'}`);

/** «2 t 16 min siden» / «nå nettopp» / «3 d siden». */
export function agoText(ms, now = Date.now()) {
    const min = Math.max(0, Math.round((now - ms) / 60000));
    if (min < 1) return 'nå nettopp';
    if (min < 60) return `${min} min siden`;
    const h = Math.floor(min / 60);
    if (h < 24) return `${h} t${min % 60 ? ` ${min % 60} min` : ''} siden`;
    return `${Math.floor(h / 24)} d siden`;
}

/** Når det sist ble matet: `{ main, day }` – day er '' i dag, ellers «I går» / «8. des.». */
export function whenParts(ms, now = Date.now()) {
    const today0 = dayStart(now);
    const main = clockText(ms);
    if (ms >= today0) return { main, day: '' };
    if (ms >= dayStart(now, -1)) return { main, day: 'I går' };
    return { main, day: new Date(ms).toLocaleDateString('nb-NO', { day: 'numeric', month: 'short' }) };
}

export const daysText = (n) => (n == null ? '–' : n === 1 ? '1 dag' : `${n} dager`);

export const VOLUME_LABELS = ['Av', 'Lav', 'Middels', 'Høy'];
