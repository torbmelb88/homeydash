import { useEffect, useRef, useState } from 'react';
import { hassAPI } from '../services/hass-api';
import { HISTORY_RANGES, historyIntervals, statIntervals } from '../services/climate-history';

// Historikken til grafene i utvidet visning på klimasiden.
// series = [{ key, entityId, attr? }] → { data: { start, end, intervals: { key: [[fra, til, verdi]] } }, loading }
//
// Sensorer hentes som HA-statistikk (snitt per 5 min): CO₂-sensoren har 50 000 rader rå historikk
// i uka (2 MB), statistikken er 2000 (130 kB). Sensorer uten statistikk (mangler state_class) og
// alt som ikke er sensor (number-entiteter, klimaentitetens attributter) hentes som rå historikk.
// Svaret huskes per enhet og tidsrom, vises mens nytt hentes, og fornyes hvert 5. min så lenge
// grafen er åpen (statistikken får en ny verdi hvert 5. min).
const FRESH_MS = 4 * 60 * 1000;
const REFRESH_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 24;
const cache = new Map(); // nøkkel → { at, data, promise, failed }

async function loadSeries(series, minutes) {
    const end = Date.now();
    const start = end - minutes * 60000;
    const from = new Date(start), to = new Date(end);
    // To serier fra samme entitet (klimaentitetens nå- og ønsket-temperatur) deler én henting
    const raw = new Map();
    const history = (entityId, attributes) => {
        const k = `${entityId}|${attributes}`;
        if (!raw.has(k)) raw.set(k, hassAPI.getHistory(entityId, from, to, { attributes }));
        return raw.get(k);
    };
    const one = async (s) => {
        if (!s.attr && s.entityId.startsWith('sensor.')) {
            try {
                const rows = (await hassAPI.getStatistics(s.entityId, from, to))?.[s.entityId] || [];
                if (rows.length) return statIntervals(rows);
            } catch { /* ingen statistikk → rå historikk */ }
        }
        try {
            const rows = (await history(s.entityId, !!s.attr))?.[s.entityId] || [];
            return historyIntervals(rows, s.attr, end);
        } catch {
            return [];
        }
    };
    const lists = await Promise.all(series.map(one));
    // Helt tomt svar (HA frakoblet akkurat nå) huskes ikke – neste åpning prøver på nytt
    if (lists.every(l => !l.length)) throw new Error('ingen historikk');
    return { start, end, intervals: Object.fromEntries(series.map((s, i) => [s.key, lists[i]])) };
}

export function useClimateHistory(series, rangeKey) {
    const signature = series.map(s => `${s.key}=${s.entityId}|${s.attr || ''}`).join(';');
    const key = `${signature}#${rangeKey}`;
    const [, bump] = useState(0);
    const seriesRef = useRef(series);
    useEffect(() => { seriesRef.current = series; });

    useEffect(() => {
        if (!signature) return undefined;
        let alive = true;
        const redraw = () => { if (alive) bump(n => n + 1); };
        const minutes = HISTORY_RANGES.find(r => r.key === rangeKey)?.minutes || 1440;
        const run = (force) => {
            let entry = cache.get(key);
            if (entry?.promise) { entry.promise.then(redraw); return; }
            if (!force && entry?.data && Date.now() - entry.at < FRESH_MS) return;
            if (!entry) {
                entry = {};
                cache.set(key, entry);
                if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value);
            }
            entry.promise = loadSeries(seriesRef.current, minutes)
                .then((data) => { entry.data = data; entry.at = Date.now(); entry.failed = false; })
                .catch(() => { entry.failed = true; })
                .finally(() => { entry.promise = null; });
            entry.promise.then(redraw);
            redraw();
        };
        run(false);
        const timer = setInterval(() => { if (!document.hidden) run(true); }, REFRESH_MS);
        return () => { alive = false; clearInterval(timer); };
    }, [key, signature, rangeKey]);

    const entry = cache.get(key);
    return { data: entry?.data || null, loading: !entry?.data && !entry?.failed };
}
