import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { hassAPI } from '../services/hass-api';
import { buildFeedLog, FEED_LOG_DAYS } from '../services/pet';

const REFRESH_MS = 10 * 60 * 1000;
const RETRY_MS = 60 * 1000;
const RECORDER_DELAY_MS = 8000; // HA skriver til databasen hvert ~5. s
const EMPTY = Object.freeze([]);

// Én logg per mater, delt mellom alle forekomster av flisen. Kompakt og utvidet visning er to
// forekomster, og «Mater …» avsluttes når loggen får en ny mating – de må derfor se samme logg.
const logs = new Map();

function logFor(key, eventEntityId, sensorEntityId) {
    let log = logs.get(key);
    if (!log) {
        log = { eventEntityId, sensorEntityId, event: [], sensor: [], live: [], feeds: EMPTY, seen: null, listeners: new Set(), timer: null, run: 0 };
        logs.set(key, log);
    }
    return log;
}

function publish(log) {
    log.feeds = buildFeedLog(log.event, log.sensor, log.live);
    log.listeners.forEach(l => l());
}

async function load(log) {
    log.timer = null;
    if (log.listeners.size === 0) return;
    const run = ++log.run;
    const start = new Date(Date.now() - FEED_LOG_DAYS * 86400000);
    let wait = REFRESH_MS;
    try {
        const [ev, se] = await Promise.all([
            log.eventEntityId ? hassAPI.getHistory(log.eventEntityId, start, new Date(), { attributes: true }) : null,
            log.sensorEntityId ? hassAPI.getHistory(log.sensorEntityId, start) : null,
        ]);
        if (run !== log.run) return; // en nyere henting er i gang
        log.event = ev?.[log.eventEntityId] || [];
        log.sensor = se?.[log.sensorEntityId] || [];
        log.live = log.live.filter(f => f.at >= start.getTime());
        publish(log);
    } catch (err) {
        console.warn('Kunne ikke hente mateloggen fra historikken', err);
        wait = RETRY_MS;
    }
    if (run === log.run && log.listeners.size > 0) schedule(log, wait);
}

function schedule(log, delay) {
    clearTimeout(log.timer);
    log.timer = setTimeout(() => load(log), delay);
}

function subscribe(log, listener) {
    log.listeners.add(listener);
    if (log.listeners.size === 1) schedule(log, 0);
    return () => {
        log.listeners.delete(listener);
        if (log.listeners.size === 0) {
            clearTimeout(log.timer);
            log.timer = null;
            log.seen = null; // neste gang flisen vises, er det historikken som gjelder
        }
    };
}

/**
 * Ny tilstand fra HA. En ny hendelse legges til med en gang bare når forrige tilstand også var
 * en gyldig hendelse. Rett etter at entiteten har vært utilgjengelig fyrer integrasjonen én
 * hendelse av seg selv (første avlesning) – den legges ikke til; historikken hentes på nytt i
 * stedet, og silingen i services/pet.js avgjør.
 */
function observe(log, signal, feed) {
    const seen = log.seen;
    if (!seen) {
        log.seen = { signal, lastValid: signal, gap: signal == null };
        return;
    }
    if (seen.signal === signal) return;
    seen.signal = signal;
    if (signal == null) { seen.gap = true; return; }
    if (signal === seen.lastValid) return;
    const add = !seen.gap && feed && !Number.isNaN(feed.at);
    seen.lastValid = signal;
    seen.gap = false;
    if (add) {
        log.live = [...log.live, { ...feed, source: 'live' }];
        publish(log);
    }
    if (log.listeners.size > 0) schedule(log, RECORDER_DELAY_MS); // vent til HA har lagret den
}

/**
 * Mateloggen for katteflisen: historikken til hendelses-entiteten (`event.*_fed`) og
 * `sensor.*_last_feed`, pluss matinger som kommer inn mens flisen står åpen.
 *
 * `live` = { eventAt, eventPortions, sensorPortions, sensorChangedAt } fra enhetens capabilities.
 */
export default function useFeedLog(eventEntityId, sensorEntityId, live) {
    const { eventAt = null, eventPortions = null, sensorPortions = null, sensorChangedAt = null } = live || {};
    // Uten hendelses-entitet er sensoren eneste kilde
    const signal = eventEntityId ? eventAt : (sensorPortions == null ? null : String(sensorPortions));
    const key = eventEntityId || sensorEntityId ? `${eventEntityId || ''}|${sensorEntityId || ''}` : '';

    useEffect(() => {
        if (!key) return;
        observe(logFor(key, eventEntityId, sensorEntityId), signal, {
            at: Date.parse(eventEntityId ? eventAt : sensorChangedAt),
            portions: eventEntityId ? eventPortions : sensorPortions,
        });
    }, [key, eventEntityId, sensorEntityId, signal, eventAt, sensorChangedAt, eventPortions, sensorPortions]);

    const sub = useCallback(
        (listener) => (key ? subscribe(logFor(key, eventEntityId, sensorEntityId), listener) : () => {}),
        [key, eventEntityId, sensorEntityId],
    );
    return useSyncExternalStore(sub, () => (key ? logs.get(key)?.feeds : null) || EMPTY);
}
