// Finner Home Assistant-entiteter som dashbordet peker på, men som ikke finnes lenger.
//
//   npm run check:entities            kode + lagret oppsett i Firestore (alle profiler)
//   npm run check:entities -- --code  bare koden (trenger ikke Firebase)
//
// Kjør etter at entiteter er døpt om i HA, og før deploy. Leser HA_URL og HA_TOKEN fra .env.
// Skriver ingenting – verken til HA eller Firestore. Avslutter med kode 1 ved døde referanser.
//
// Tre utfall per referanse:
//   finnes       entiteten har en tilstand i HA nå
//   deaktivert   står i entitetsregisteret, men er slått av (f.eks. robotklipperen om vinteren)
//   DØD          finnes ikke, og står ikke i omdøpingstabellen. Må repekes for hånd.
//   venter       (bare lagret oppsett) finnes ikke, men står i omdøpingstabellen: skrives om
//                første gang profilen lastes med nytt bygg. Vis dem med --verbose.
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { ROOT, loadEnv, requireEnv, fetchHomeAssistant } from './lib.mjs';

const args = new Set(process.argv.slice(2));
const codeOnly = args.has('--code');
const env = loadEnv();
requireEnv(env, ['HA_URL', 'HA_TOKEN']);

const { states, registry } = await fetchHomeAssistant(env.HA_URL, env.HA_TOKEN);
const live = new Set(states.map(s => s.entity_id));
const registered = new Set(registry.map(e => e.entity_id));
const domains = [...new Set([...live, ...registered].map(i => i.split('.')[0]))];
const fixedRenames = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/services/entity-id-renames.json'), 'utf8')).ids || {};
let dynamicRenames = {};

const statusOf = (id) => live.has(id) ? 'ok' : registered.has(id) ? 'disabled' : 'dead';
const hint = (id) => {
    const to = dynamicRenames[id] || fixedRenames[id];
    return to ? `  → heter nå ${to}` : '';
};

// ── Koden ────────────────────────────────────────────────────────────────────
// Bare tekst i anførselstegn/backticks teller (ikke egenskaper som event.target). En ID som
// slutter på «_» eller fortsetter med ${…} er et prefiks: det holder at noe starter slik.
const literal = new RegExp('([\'"`])(' + domains.join('|') + ')[.]([a-z0-9_]+)', 'g');
const codeRefs = new Map(); // id → { prefix, locs[] }
const walk = (dir) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, f.name);
        if (f.isDirectory()) { walk(p); continue; }
        if (!/[.](jsx?|mjs)$/.test(f.name) || /demo/i.test(p)) continue;
        fs.readFileSync(p, 'utf8').split(/\r?\n/).forEach((line, i) => {
            if (/^\s*(\/\/|\*|\/\*)/.test(line)) return; // kommentarer
            if (line.includes('check-entities: valgfri')) return; // bevisst valgfri entitet
            for (const m of line.matchAll(literal)) {
                const id = `${m[2]}.${m[3]}`;
                const next = line[m.index + m[0].length] ?? '';
                const isPrefix = id.endsWith('_') || next === '$' || next === '*';
                if (!isPrefix && next !== m[1]) continue; // del av en lengre tekst, ikke en ID
                const key = (isPrefix ? 'prefix:' : 'id:') + id;
                if (!codeRefs.has(key)) codeRefs.set(key, { id, isPrefix, locs: [] });
                codeRefs.get(key).locs.push(`${path.relative(ROOT, p).replace(/\\/g, '/')}:${i + 1}`);
            }
        });
    }
};
walk(path.join(ROOT, 'src'));

const all = [...live, ...registered];
const codeDead = [], codeDisabled = [];
for (const { id, isPrefix, locs } of codeRefs.values()) {
    if (isPrefix) {
        if (!all.some(e => e.startsWith(id))) codeDead.push([`${id}*`, locs]);
    } else {
        const st = statusOf(id);
        if (st === 'dead') codeDead.push([id, locs]);
        else if (st === 'disabled') codeDisabled.push([id, locs]);
    }
}

let dead = 0;
const print = (title, rows) => {
    if (!rows.length) return;
    console.log(`\n${title}`);
    for (const [id, locs] of rows.sort((a, b) => a[0].localeCompare(b[0]))) {
        console.log(`  ${id}${hint(id)}`);
        locs.slice(0, 3).forEach(l => console.log(`      ${l}`));
        if (locs.length > 3) console.log(`      (+${locs.length - 3} til)`);
    }
};

console.log(`Home Assistant: ${live.size} entiteter med tilstand, ${registered.size} i registeret`);
console.log(`Koden: ${codeRefs.size} faste ID-er og prefikser`);
print('DØDE referanser i koden:', codeDead);
print('Deaktiverte i HA (koden):', codeDisabled);
dead += codeDead.length;
if (!codeDead.length) console.log('  Ingen døde referanser i koden.');

// ── Lagret oppsett i Firestore ───────────────────────────────────────────────
if (!codeOnly) {
    requireEnv(env, ['VITE_FIREBASE_API_KEY', 'VITE_FIREBASE_PROJECT_ID']);
    const require = createRequire(path.join(ROOT, 'package.json'));
    const { initializeApp } = require('firebase/app');
    const { getFirestore, collection, getDocs, getDoc, doc } = require('firebase/firestore');
    const db = getFirestore(initializeApp({
        apiKey: env.VITE_FIREBASE_API_KEY, authDomain: env.VITE_FIREBASE_AUTH_DOMAIN, projectId: env.VITE_FIREBASE_PROJECT_ID,
        storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET, messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID, appId: env.VITE_FIREBASE_APP_ID,
    }));

    // Den automatiske omdøpingstabellen (entity-rename-tracker.js)
    const indexDoc = await getDoc(doc(db, 'haEntityIndex', 'current'));
    if (indexDoc.exists()) {
        try { dynamicRenames = JSON.parse(indexDoc.data().renames || '{}'); } catch { /* tom */ }
        const at = indexDoc.data().updatedAt;
        console.log(`\nAutomatisk omdøpingstabell: ${Object.keys(dynamicRenames).length} oppføringer, indeks med ${indexDoc.data().entityCount ?? '?'} entiteter` +
            (at ? ` (oppdatert ${new Date(at).toLocaleString('nb-NO')})` : ''));
    } else {
        console.log('\nAutomatisk omdøpingstabell: ikke opprettet ennå (lages første gang en klient laster det nye bygget)');
    }

    const isId = new RegExp('^(' + domains.join('|') + ')[.][a-z0-9_]+$');
    const profiles = (await getDocs(collection(db, 'profiles'))).docs.map(d => ({ id: d.id, ...d.data() }));
    for (const profile of profiles) {
        const deadRefs = new Map(), disabledRefs = new Map(), pendingRefs = new Map();
        let ok = 0;
        const pageNames = {};
        const note = (id, where) => {
            const st = statusOf(id);
            if (st === 'ok') { ok++; return; }
            // Står referansen i omdøpingstabellen, skrives den om neste gang profilen lastes
            const map = st === 'disabled' ? disabledRefs : (dynamicRenames[id] || fixedRenames[id]) ? pendingRefs : deadRefs;
            if (!map.has(id)) map.set(id, []);
            map.get(id).push(where);
        };
        for (const col of ['pages', 'tiles', 'settings']) {
            const snap = await getDocs(collection(db, `${col}__${profile.id}`));
            for (const d of snap.docs) {
                const data = d.data();
                if (col === 'pages') pageNames[d.id] = data.name || d.id;
                const label = col === 'tiles'
                    ? `flis «${data.customName || data.name || data.settings?.title || data.type || d.id}» (${data.type || '?'}, side ${pageNames[data.pageId] || data.pageId})`
                    : col === 'pages' ? `side «${data.name || d.id}» (${data.pageType || 'rutenett'})` : `innstillinger/${d.id}`;
                const visit = (v, where) => {
                    if (typeof v === 'string') { if (isId.test(v)) note(v, `${label} → ${where}`); }
                    else if (Array.isArray(v)) v.forEach((x, i) => visit(x, `${where}[${i}]`));
                    else if (v && typeof v === 'object') {
                        for (const [k, x] of Object.entries(v)) {
                            // Capability-ID-er (button.display_toggle, measure_temperature.floor) er ikke entiteter
                            if (k === 'id' && /expandedCapabilities/.test(where)) continue;
                            if (isId.test(k)) note(k, `${label} → ${where} (nøkkel)`);
                            visit(x, where ? `${where}.${k}` : k);
                        }
                    }
                };
                visit(data, '');
            }
        }
        console.log(`\nProfil «${profile.name}»: ${ok} gyldige referanser, ${deadRefs.size} døde, ${pendingRefs.size} venter på migrering, ${disabledRefs.size} deaktiverte`);
        print('  DØDE:', [...deadRefs]);
        if (args.has('--verbose')) print('  Venter på migrering:', [...pendingRefs]);
        print('  Deaktiverte i HA:', [...disabledRefs]);
        dead += deadRefs.size;
    }
}

console.log(dead ? `\n${dead} døde referanser.` : '\nAlt peker på entiteter som finnes.');
process.exit(dead ? 1 : 0);
