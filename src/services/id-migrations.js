// Engangsmigrering av lagrede Home Assistant-ID-er.
//
// Når entiteter døpes om i HA (navnestandard-opprydding nov. 2026) peker lagrede fliser,
// sideinnstillinger og energioppsett fortsatt på de gamle ID-ene. Tabellen i
// entity-id-renames.json (gammel → ny) brukes på alt som leses fra localStorage/Firestore,
// og resultatet skrives tilbake, så hver klient rydder sin egen cache første gang den laster.
// Idempotent: allerede migrerte data gir ingen endring.
import renames from './entity-id-renames.json';

const IDS = renames.ids || {};
const PREFIXES = renames.prefixes || {};
const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

// Dyp erstatning: strengverdier og objektnøkler som er nøyaktig en gammel entity-ID,
// pluss energikostnad-prefikser (`prefix`-felt og nøkler i devicePowerEntities).
// Energiflisens lagrede oppsett: devices[].entities.<periode>.energy er alltid energikostnads
// kWh-sensor. Den het før «_energy_<periode>» og heter nå «_consumption_<periode>». For
// berederen er den gamle ID-en gjenbrukt av berederens egen sensor, så den kan ikke stå i
// tabellen (en tabelloppføring ville truffet den nye, riktige ID-en ved neste lasting).
const ENERGY_PERIODS = new Set(['monthly', 'ytd', 'prev_month', 'prev_year']);
const OLD_COST_KWH = /_energy_(monthly|ytd|prev_month|prev_year)$/;

function walk(value, state, parentKey, grandKey) {
    if (typeof value === 'string') {
        if (hasOwn(IDS, value)) { state.changed = true; return IDS[value]; }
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
            if (hasOwn(IDS, k)) nk = IDS[k];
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
        if (active && hasOwn(IDS, active)) localStorage.setItem('mp_active_player', IDS[active]);
        for (const key of Object.keys(localStorage)) {
            const m = KEYED.exec(key);
            if (!m || !hasOwn(IDS, m[2])) continue;
            const target = `${m[1]}:${IDS[m[2]]}`;
            if (localStorage.getItem(target) === null) localStorage.setItem(target, localStorage.getItem(key));
            localStorage.removeItem(key);
        }
    } catch { /* localStorage utilgjengelig: ingenting å migrere */ }
}
