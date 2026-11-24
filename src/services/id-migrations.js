// Migrering av lagrede Home Assistant-ID-er.
//
// Når entiteter døpes om i HA peker lagrede fliser, sideinnstillinger og energioppsett fortsatt
// på de gamle ID-ene. To kilder til «gammel → ny» brukes på alt som leses fra localStorage og
// Firestore, og resultatet skrives tilbake:
//
//  1. Den faste tabellen entity-id-renames.json (navnestandard-oppryddingen nov. 2026).
//  2. Den automatiske tabellen fra entity-rename-tracker.js: HAs entitetsregister gir hver
//     entitet en id som overlever omdøping, så dashbordet oppdager nye omdøpinger selv og deler
//     dem mellom klientene. Kopien i localStorage gjør at den er på plass før HA er tilkoblet.
//
// Idempotent: allerede migrerte data gir ingen endring.
import renames from './entity-id-renames.json';

const IDS = renames.ids || {};
const PREFIXES = renames.prefixes || {};
const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

const DYNAMIC_KEY = 'haEntityRenames';
let DYNAMIC = {};
try {
    const stored = JSON.parse(localStorage.getItem(DYNAMIC_KEY) || '{}');
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) DYNAMIC = stored;
} catch { /* ingen lagret tabell */ }

export const getDynamicRenames = () => DYNAMIC;

// Returnerer true når tabellen faktisk ble endret
export function setDynamicRenames(map) {
    const next = map && typeof map === 'object' ? map : {};
    const sorted = (m) => JSON.stringify(Object.keys(m).sort().map(k => [k, m[k]]));
    if (sorted(next) === sorted(DYNAMIC)) return false;
    DYNAMIC = next;
    try { localStorage.setItem(DYNAMIC_KEY, JSON.stringify(next)); } catch { /* full/utilgjengelig */ }
    return true;
}

// Ny ID for en omdøpt entitet, ellers null. Følger kjeder (a → b i den faste tabellen, b → c
// oppdaget senere) og stopper ved sirkler.
function renamedId(id) {
    let current = id;
    for (let i = 0; i < 8; i++) {
        const next = hasOwn(DYNAMIC, current) ? DYNAMIC[current] : hasOwn(IDS, current) ? IDS[current] : null;
        if (typeof next !== 'string' || next === current) break;
        if (next === id) return null;
        current = next;
    }
    return current === id ? null : current;
}

// Gjeldende ID for en entitet koden kjenner under et fast navn (se ha-entities.js)
export const currentId = (id) => (typeof id === 'string' && renamedId(id)) || id;

// Dyp erstatning: strengverdier og objektnøkler som er nøyaktig en gammel entity-ID,
// pluss energikostnad-prefikser (`prefix`-felt og nøkler i devicePowerEntities).
// Energiflisens lagrede oppsett: devices[].entities.<periode>.energy er alltid energikostnads
// kWh-sensor. Den het før «_energy_<periode>» og heter nå «_consumption_<periode>». For
// berederen er den gamle ID-en gjenbrukt av berederens egen sensor, så den kan ikke stå i
// tabellen (en tabelloppføring ville truffet den nye, riktige ID-en ved neste lasting).
const ENERGY_PERIODS = new Set(['monthly', 'ytd', 'prev_month', 'prev_year']);
const OLD_COST_KWH = /_energy_(monthly|ytd|prev_month|prev_year)$/;
// Raskt forfilter: bare strenger som ser ut som en entity-ID slås opp
const LOOKS_LIKE_ID = /^[a-z_]+\.[a-z0-9_]+$/;

function walk(value, state, parentKey, grandKey) {
    if (typeof value === 'string') {
        const renamed = LOOKS_LIKE_ID.test(value) ? renamedId(value) : null;
        if (renamed) { state.changed = true; return renamed; }
        if (parentKey === 'prefix' && hasOwn(PREFIXES, value)) { state.changed = true; return PREFIXES[value]; }
        if (parentKey === 'energy' && ENERGY_PERIODS.has(grandKey) && OLD_COST_KWH.test(value)) {
            state.changed = true;
            return value.replace(OLD_COST_KWH, '_consumption_$1');
        }
        return value;
    }
    if (Array.isArray(value)) return value.map(v => walk(v, state, parentKey, grandKey));
    if (value && typeof value === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(value)) {
            let nk = k;
            const renamed = LOOKS_LIKE_ID.test(k) ? renamedId(k) : null;
            if (renamed) nk = renamed;
            else if (parentKey === 'devicePowerEntities' && hasOwn(PREFIXES, k)) nk = PREFIXES[k];
            if (nk !== k) state.changed = true;
            // Finnes både gammel og ny nøkkel, vinner den som allerede er ny
            if (nk !== k && hasOwn(value, nk)) continue;
            out[nk] = walk(v, state, k, parentKey);
        }
        return out;
    }
    return value;
}

// Returnerer [data, endret]
export function migrateIds(data) {
    const state = { changed: false };
    const out = walk(data, state, null, null);
    return [state.changed ? out : data, state.changed];
}

// Nøkler som bare finnes i localStorage og har en entity-ID i selve nøkkelen eller verdien.
const KEYED = /^(climateLastMode|applianceState|finishedPrompt|washerFinishedAt|bladeDueSince):(.+)$/;
export function migrateLocalKeys() {
    try {
        const active = localStorage.getItem('mp_active_player');
        const activeNow = active && renamedId(active);
        if (activeNow) localStorage.setItem('mp_active_player', activeNow);
        for (const key of Object.keys(localStorage)) {
            const m = KEYED.exec(key);
            const renamed = m && renamedId(m[2]);
            if (!renamed) continue;
            const target = `${m[1]}:${renamed}`;
            if (localStorage.getItem(target) === null) localStorage.setItem(target, localStorage.getItem(key));
            localStorage.removeItem(key);
        }
    } catch { /* localStorage utilgjengelig: ingenting å migrere */ }
}
