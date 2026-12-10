import { useSyncExternalStore } from 'react';

// «Mater …» for katteflisen. Kompakt og utvidet visning er to forekomster av samme flis, så
// tilstanden ligger her og ikke i komponenten. Per mater:
//   feeding      { portions, prevLastAt, until } mens vi venter på at materen melder fra
//   unconfirmed  true når ventetiden gikk ut uten at en ny mating kom i loggen
const EMPTY = Object.freeze({ feeding: null, unconfirmed: false });
const store = new Map();
const listeners = new Set();
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };
const put = (feederId, next) => {
    store.set(feederId, next);
    listeners.forEach(l => l());
};

export function startFeeding(feederId, info, waitMs) {
    put(feederId, { feeding: { ...info, until: Date.now() + waitMs }, unconfirmed: false });
}

/** Ventingen er over: `confirmed` = materen meldte en ny mating. */
export function finishFeeding(feederId, confirmed) {
    if (!store.get(feederId)?.feeding) return;
    put(feederId, { feeding: null, unconfirmed: !confirmed });
}

export function clearFeedNote(feederId) {
    const cur = store.get(feederId);
    if (cur?.unconfirmed) put(feederId, { ...cur, unconfirmed: false });
}

export default function usePetFeeding(feederId) {
    return useSyncExternalStore(subscribe, () => store.get(feederId) || EMPTY);
}
