// Søk mot Music Assistant, lagt opp etter hvordan serveren faktisk oppfører seg
// (lest ut av MA 2.10.13 og målt nov. 2026):
//
//  - Biblioteket svarer på 10–100 ms. Strømmetjenestene er trege: Spotify hentes
//    10 treff om gangen, og uten egen klient-ID slipper MA bare gjennom ett kall
//    hvert 2. sekund. `limit: 25` ga derfor tre kall = minst 4,5 s. Vi ber om 10
//    (ett kall) i oversikten og henter flere først når en type velges.
//  - MA kan ikke avbryte et søk. Hvert søk underveis i skrivingen legger seg i kø
//    foran det endelige – derfor egen, lengre debounce før strømmetjenestene spørres.
//  - Svarer ikke en provider innen 8 s, kommer svaret UTEN dens treff, mens søket
//    fortsetter i bakgrunnen hos MA. Samme forespørsel på nytt henger seg på det
//    pågående søket (eller får det ferdige svaret fra MA sin cache). Vi spør derfor
//    igjen til svaret kommer raskere enn fristen.
//  - Radio (RadioBrowser) svarer på ~200 ms når den ikke må vente på Spotify,
//    så den søkes for seg.
//
// Ett «søkejobb»-objekt per søkeord holder resultatene og deles mellom
// visninger/omtegninger, så ingenting sendes to ganger og svar overlever navigasjon.
import { useEffect, useMemo, useRef, useState } from 'react';
import { maAPI } from '../../services/ma-api';

const MAIN_TYPES = ['track', 'artist', 'album', 'playlist'];
const ALL_TYPES = [...MAIN_TYPES, 'radio'];
const LIMIT = 10;                 // én Spotify-side
const MORE_LIMIT = 20;            // «vis alle» for én type (to Spotify-sider)
const LIB_DEBOUNCE_MS = 120;
const PROVIDER_DEBOUNCE_MS = 550;
const MIN_PROVIDER_CHARS = 2;
const SOFT_TIMEOUT_MS = 7500;     // MA gir opp en provider etter 8 s
const MAX_ROUNDS = 5;             // ~40 s før vi gir opp og tilbyr «Prøv igjen»
const JOB_TTL = 10 * 60 * 1000;
const JOB_MAX = 30;

const norm = (q) => (q || '').trim().replace(/\s+/g, ' ');
const keyOf = (q) => norm(q).toLowerCase();

const EMPTY = {
  lib: null, main: null, radio: null,
  mainDone: false, radioDone: false,
  slow: false, failed: false, error: null,
  more: {},  // type → { items, loading, failed }
};

class SearchJob {
  constructor(query) {
    this.query = query;
    this.data = { ...EMPTY };
    this.subs = new Set();
    this.ts = Date.now();
    this.libStarted = false;
    this.providersStarted = false;
  }

  update(patch) {
    this.data = { ...this.data, ...patch };
    this.ts = Date.now();
    for (const fn of [...this.subs]) fn(this.data);
  }

  subscribe(fn) {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  /** Spør til svaret kommer raskere enn MA sin 8 s-frist. onPartial får mellomsvarene. */
  async untilComplete(opts, onPartial) {
    let last = null;
    for (let round = 1; round <= MAX_ROUNDS; round++) {
      const t0 = Date.now();
      last = await maAPI.search(this.query, opts);
      if (Date.now() - t0 < SOFT_TIMEOUT_MS) return { result: last || {}, complete: true };
      onPartial?.(last || {});
      if (!this.subs.size) break; // ingen ser på lenger – la MA bli ferdig i fred
    }
    return { result: last || {}, complete: false };
  }

  startLibrary() {
    if (this.libStarted || this.data.mainDone) return;
    this.libStarted = true;
    maAPI.search(this.query, { mediaTypes: ALL_TYPES, limit: LIMIT, providers: ['library'] })
      .then(r => this.update({ lib: r || {} }))
      .catch((e) => {
        this.libStarted = false;
        // Ett tegn søker bare i biblioteket – da er dette hele søket, og feilen må vises.
        // Ellers melder hovedsøket eventuell feil.
        if (this.query.length < MIN_PROVIDER_CHARS) this.update({ lib: {}, error: e?.message || String(e) });
      });
  }

  startProviders() {
    if (this.providersStarted) return;
    if (this.data.mainDone && this.data.radioDone && !this.data.failed) return;
    this.providersStarted = true;
    this.update({ failed: false, error: null, mainDone: false, radioDone: !!this.data.radio });

    if (!this.data.radio) {
      maAPI.search(this.query, { mediaTypes: ['radio'], limit: LIMIT })
        .then(r => this.update({ radio: r || {}, radioDone: true }))
        .catch(() => this.update({ radioDone: true }));
    }

    this.untilComplete({ mediaTypes: MAIN_TYPES, limit: LIMIT }, (partial) => this.update({ main: partial, slow: true }))
      .then(({ result, complete }) => {
        this.providersStarted = false;
        this.update({ main: result, mainDone: true, slow: false, failed: !complete });
      })
      .catch((e) => {
        this.providersStarted = false;
        this.update({ mainDone: true, slow: false, failed: true, error: e?.message || String(e) });
      });
  }

  /** Flere treff for én type (når brukeren velger «Spor», «Album» …). */
  loadMore(type) {
    const cur = this.data.more[type];
    if (cur && (cur.loading || (cur.items && !cur.failed))) return;
    const set = (v) => this.update({ more: { ...this.data.more, [type]: v } });
    const pick = (r) => (type === 'radio' ? r.radio || r.radios : r[`${type}s`]) || [];
    set({ items: cur?.items || null, loading: true, failed: false });
    this.untilComplete({ mediaTypes: [type], limit: MORE_LIMIT }, (partial) => set({ items: pick(partial), loading: true, failed: false }))
      .then(({ result, complete }) => set({ items: pick(result), loading: false, failed: !complete }))
      .catch(() => set({ items: cur?.items || null, loading: false, failed: true }));
  }
}

const jobs = new Map(); // key → SearchJob

function jobFor(query) {
  const key = keyOf(query);
  if (!key) return null;
  let job = jobs.get(key);
  if (job && Date.now() - job.ts > JOB_TTL && !job.subs.size && !job.providersStarted) job = null;
  if (!job) job = new SearchJob(norm(query));
  jobs.delete(key);
  jobs.set(key, job); // sist brukt sist
  while (jobs.size > JOB_MAX) jobs.delete(jobs.keys().next().value);
  return job;
}

const memo = { query: '' }; // søkeordet overlever navigasjon bort fra søket

const listOf = (res, type) => {
  if (!res) return null;
  return (type === 'radio' ? res.radio || res.radios : res[`${type}s`]) || null;
};

/**
 * @param {boolean} on  tilkoblet Music Assistant
 * @returns {{ query, setQuery, searchNow, retry, loadMore, results, hasAny,
 *   busy, pending, slow, failed, error, more }}
 *   busy = ingenting å vise ennå · pending = strømmetjenestene søkes fortsatt
 */
export function useMusicSearch(on) {
  const [query, setQueryState] = useState(memo.query);
  // Det som vises: { key, data } – key sier hvilket søkeord dataene gjelder
  const [view, setView] = useState(() => {
    const job = jobs.get(keyOf(memo.query));
    return { key: keyOf(memo.query), data: job ? job.data : EMPTY };
  });
  const [nonce, setNonce] = useState(0);
  const immediateRef = useRef(false);

  useEffect(() => { memo.query = query; }, [query]);
  const setQuery = (q) => {
    setQueryState(q);
    const key = keyOf(q);
    const job = jobs.get(key);
    setView({ key, data: job ? job.data : EMPTY });
  };

  useEffect(() => {
    const job = jobFor(query);
    if (!job) return undefined;
    const key = keyOf(query);
    const unsub = job.subscribe((data) => setView(v => (v.key === key ? { key, data } : v)));
    // Jobben kan ha fått svar mellom tegning og abonnement
    queueMicrotask(() => setView(v => (v.key === key && v.data !== job.data ? { key, data: job.data } : v)));
    if (!on) {
      maAPI.kick(); // noen venter – ikke vent ut backoff
      return unsub;
    }
    const immediate = immediateRef.current;
    immediateRef.current = false;
    const timers = [];
    timers.push(setTimeout(() => job.startLibrary(), immediate ? 0 : LIB_DEBOUNCE_MS));
    if (key.length >= MIN_PROVIDER_CHARS) {
      timers.push(setTimeout(() => job.startProviders(), immediate ? 0 : PROVIDER_DEBOUNCE_MS));
    }
    return () => { unsub(); timers.forEach(clearTimeout); };
  }, [query, on, nonce]);

  /** Enter: søk med en gang, uten debounce. */
  const searchNow = () => { immediateRef.current = true; setNonce(n => n + 1); };
  const retry = searchNow;
  const loadMore = (type) => { if (on) jobFor(query)?.loadMore(type); };

  const key = keyOf(query);
  const d = view.key === key ? view.data : EMPTY;

  const results = useMemo(() => {
    const out = {};
    for (const type of MAIN_TYPES) out[type] = listOf(d.main, type) || listOf(d.lib, type) || [];
    out.radio = listOf(d.radio, 'radio') || listOf(d.lib, 'radio') || [];
    return out;
  }, [d.main, d.lib, d.radio]);

  const hasAny = ALL_TYPES.some(t => results[t].length > 0);
  const providersWanted = key.length >= MIN_PROVIDER_CHARS;
  const pending = !!key && on && providersWanted && !(d.mainDone && d.radioDone);
  const gotSomething = !!(d.lib || d.main || d.radio);
  const busy = !!key && on && !gotSomething && (providersWanted ? !d.mainDone : true);

  return {
    query, setQuery, searchNow, retry, loadMore,
    results, hasAny, busy, pending,
    slow: d.slow, failed: d.failed, error: d.error, more: d.more,
    shortQuery: !!key && !providersWanted,
  };
}
