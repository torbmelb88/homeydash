// Oppdager omdøpte Home Assistant-entiteter automatisk.
//
// HAs entitetsregister gir hver entitet en registry-id som overlever omdøping. Dashbordet
// lagrer et kart «registry-id → sist kjente entity-id» i Firestore (felles for alle profiler).
// Hver gang en klient har lastet registeret, sammenlignes de to: samme registry-id med ny
// entity-id = en omdøping. Omdøpingene legges i en felles tabell (gammel → ny) som alle
// klienter henter, og som id-migrations.js bruker på lagrede fliser og innstillinger – på
// samme måte som den faste tabellen entity-id-renames.json.
//
// Dekker ikke: entiteter som slettes og opprettes på nytt (ny registry-id, f.eks. når en
// integrasjon reinstalleres), entiteter uten registeroppføring, og to entiteter som bytter
// navn med hverandre (begge de gamle navnene er da i bruk, og oppføringene forkastes).
import { storage } from './storage';
import { getDynamicRenames, setDynamicRenames } from './id-migrations';

const COLLECTION = 'haEntityIndex';
const DOC_ID = 'current';
// Deler lagret indeks og gjeldende register færre registry-id-er enn dette, er klienten
// koblet til en annen HA-installasjon (testoppsett) – da røres ingenting.
const MIN_OVERLAP = 0.5;

const parse = (raw) => {
    try {
        const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
        return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch { return {}; }
};
const stable = (map) => JSON.stringify(Object.keys(map).sort().map(k => [k, map[k]]));

// Ren logikk (testbar): gammel indeks + gammel tabell + gjeldende register → ny tabell.
// Returnerer null når registeret ser ut til å tilhøre en annen HA-installasjon.
export function computeRenames(previousIndex, previousRenames, registry) {
    const index = {};
    for (const e of registry) if (e?.id && e?.entity_id) index[e.id] = e.entity_id;

    const prevIds = Object.keys(previousIndex);
    if (prevIds.length > 0) {
        const shared = prevIds.filter(id => index[id] !== undefined).length;
        if (shared / prevIds.length < MIN_OVERLAP) return null;
    }

    const renames = { ...previousRenames };
    const found = [];
    for (const id of prevIds) {
        const from = previousIndex[id];
        const to = index[id];
        if (!to || to === from) continue;
        // Kjeder slås sammen: a → b fra før og b → c nå gir a → c
        for (const key of Object.keys(renames)) if (renames[key] === from) renames[key] = to;
        renames[from] = to;
        found.push([from, to]);
    }

    // En gammel ID som er i bruk igjen (av en annen entitet, eller fordi omdøpingen ble
    // angret) kan ikke stå i tabellen: den ville skrevet om en gyldig ID.
    const inUse = new Set(Object.values(index));
    for (const key of Object.keys(renames)) {
        if (inUse.has(key) || renames[key] === key || typeof renames[key] !== 'string') delete renames[key];
    }
    return { index, renames, found };
}

let running = null;

// Sammenlign registeret med den felles indeksen og oppdater omdøpingstabellen.
// Returnerer true når denne klienten fikk en endret tabell (lagret oppsett bør migreres).
export function syncEntityRenames(registry) {
    if (running) return running;
    running = (async () => {
        if (!storage.useFirebase || !Array.isArray(registry) || registry.length === 0) return false;
        const remote = await storage.getShared(COLLECTION, DOC_ID);
        if (remote === undefined) return false; // kunne ikke lese: ikke skriv noe

        const previousIndex = parse(remote?.index);
        const previousRenames = parse(remote?.renames);
        const result = computeRenames(previousIndex, previousRenames, registry);
        if (!result) {
            console.warn('HA-register: annen installasjon enn den lagrede indeksen – omdøpinger spores ikke');
            return false;
        }

        if (result.found.length) {
            console.log(`🔁 HA: ${result.found.length} omdøpte entiteter oppdaget`, result.found.slice(0, 20));
        }
        if (stable(result.index) !== stable(previousIndex) || stable(result.renames) !== stable(previousRenames)) {
            await storage.setShared(COLLECTION, DOC_ID, {
                index: JSON.stringify(result.index),
                renames: JSON.stringify(result.renames),
                entityCount: Object.keys(result.index).length,
                updatedAt: Date.now(),
            });
        }
        return setDynamicRenames(result.renames);
    })().catch((e) => {
        console.warn('Sporing av omdøpte entiteter feilet:', e);
        return false;
    }).finally(() => { running = null; });
    return running;
}

// Siden lastes på nytt når lagret oppsett er skrevet om, så alle fliser leser de nye ID-ene.
// Vern mot løkker: høyst én automatisk omlasting per minutt.
const RELOAD_GUARD_KEY = 'haRenameReloadAt';
function reloadOnce() {
    try {
        const last = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) || 0);
        if (Date.now() - last < 60_000) return;
        sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
    } catch { /* sessionStorage utilgjengelig: last likevel */ }
    window.location.reload();
}

// Gjenoppkobling skjer ofte (mobilen våkner): les den felles indeksen høyst hvert 10. minutt
const SYNC_INTERVAL_MS = 10 * 60_000;
let lastSyncAt = 0;

// Kalles når HA-registeret er lastet. `force` = registeret meldte selv fra om en omdøping
// mens siden var åpen; enhetslista må da uansett bygges på nytt.
export async function trackEntityRenames(registry, { force = false } = {}) {
    if (!force && Date.now() - lastSyncAt < SYNC_INTERVAL_MS) return false;
    lastSyncAt = Date.now();
    const tableChanged = await syncEntityRenames(registry);
    if (!tableChanged && !force) return false;
    const dataChanged = await storage.migrateStored();
    if (dataChanged || force) reloadOnce();
    return dataChanged;
}

export const knownRenameCount = () => Object.keys(getDynamicRenames()).length;
