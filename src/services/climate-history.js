// Historikk i utvidet visning på klimasiden (des 2026): temperatur som linje, ønsket temperatur
// som stiplet trapp og effekt som søyler (snitt per periode). Ren logikk – hentingen ligger i
// hooks/useClimateHistory.js og tegningen i components/climate/ClimateHistory.jsx.
//
// Alle serier gjøres om til «intervaller» [fra ms, til ms, verdi] (verdien gjelder i hele
// intervallet), enten de kommer fra HA-statistikk (snitt per 5 min) eller rå historikk
// (tilstandsendringer). Resten av regningen er lik for begge kildene.
import { formatPower, formatTemp, historySourceOf, powerCapOf } from './climate';

const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const WEEKDAYS = ['søn.', 'man.', 'tir.', 'ons.', 'tor.', 'fre.', 'lør.'];
const pad2 = (n) => String(n).padStart(2, '0');

// grid = ruta linja tegnes med, bucket = én søyle (begge i minutter, klokkejustert)
export const HISTORY_RANGES = [
    { key: 'h6', label: '6 t', minutes: 360, grid: 5, bucket: 15, text: 'siste 6 timer' },
    { key: 'h24', label: '24 t', minutes: 1440, grid: 10, bucket: 60, text: 'siste døgn' },
    { key: 'd7', label: '7 d', minutes: 10080, grid: 60, bucket: 360, text: 'siste 7 døgn' },
];
export const DEFAULT_HISTORY_RANGE = 'h24';

const toNum = (v) => {
    if (v == null || v === '') return null;
    const n = typeof v === 'number' ? v : parseFloat(v);
    return Number.isFinite(n) ? n : null;
};
const toMs = (t) => (typeof t === 'number' ? (t < 1e12 ? t * 1000 : t) : new Date(t).getTime());

// ── Kilder → intervaller ───────────────────────────────────────────────────────────────────

// HA-statistikk (recorder/statistics_during_period, snitt per 5 min)
export const statIntervals = (rows = []) =>
    rows.filter(r => r.mean != null).map(r => [toMs(r.start), toMs(r.end), r.mean]);

// Rå historikk: verdien gjelder til neste rad. `attr` leser et attributt i stedet for tilstanden
// (klimaentitetens current_temperature / temperature). unknown/unavailable gir hull.
export function historyIntervals(rows = [], attr, endMs) {
    const out = [];
    let prev = null;
    const push = (until) => { if (prev && prev[1] != null && until > prev[0]) out.push([prev[0], until, prev[1]]); };
    for (const r of rows) {
        const t = toMs(r.lu ?? r.lc);
        push(t);
        prev = [t, toNum(attr ? r.a?.[attr] : r.s)];
    }
    push(endMs);
    return out;
}

// ── Snitt per rute ─────────────────────────────────────────────────────────────────────────

// Tidsvektet snitt per klokkejustert rute (hele kvarter/timer i lokal tid). Første og siste rute
// klippes til vinduet. → [{ t0, t1, v }] der v er null når ruta ikke har data.
export function cellMeans(intervals, startMs, endMs, stepMin) {
    const step = stepMin * MIN;
    const off = new Date(endMs).getTimezoneOffset() * MIN;
    const first = Math.floor((startMs - off) / step) * step + off;
    const cells = [];
    for (let t = first; t < endMs; t += step) cells.push({ t0: Math.max(t, startMs), t1: Math.min(t + step, endMs), sum: 0, w: 0 });
    for (const [a, b, v] of intervals) {
        if (b <= startMs || a >= endMs) continue;
        for (let i = Math.max(0, Math.floor((Math.max(a, startMs) - first) / step)); i < cells.length && cells[i].t0 < b; i++) {
            const overlap = Math.min(b, cells[i].t1) - Math.max(a, cells[i].t0);
            if (overlap > 0) { cells[i].sum += v * overlap; cells[i].w += overlap; }
        }
    }
    return cells.map(c => ({ t0: c.t0, t1: c.t1, v: c.w > 0 ? c.sum / c.w : null }));
}

// Energi i vinduet fra effekt-intervaller (W) → kWh, eller null uten data
export function energyKwh(intervals, startMs, endMs) {
    let wms = 0, covered = 0;
    for (const [a, b, v] of intervals) {
        const overlap = Math.min(b, endMs) - Math.max(a, startMs);
        if (overlap > 0) { wms += v * overlap; covered += overlap; }
    }
    return covered > 0 ? wms / 3.6e9 : null;
}

// ── Linje ──────────────────────────────────────────────────────────────────────────────────

// Punktene linja tegnes gjennom, som sammenhengende biter (hull i dataene deler linja).
// Like naboverdier slås sammen til ett punkt: en sensor som bare melder noen ganger i døgnet
// tegnes da som rette strekk mellom meldingene i stedet for en trapp. Siste bit holdes fram til
// nå og avsluttes i `live` (verdien enheten viser akkurat nå).
export function linePoints(intervals, startMs, endMs, gridMin, live = null) {
    const cells = cellMeans(intervals, startMs, endMs, gridMin);
    const segments = [];
    let seg = null, last = null, dataEnd = 0;
    const close = () => { if (seg && last) seg.push([last.t1, last.v]); seg = null; last = null; };
    for (const c of cells) {
        if (c.v == null) { close(); continue; }
        if (!seg) { seg = [[c.t0, c.v]]; segments.push(seg); }
        else if (Math.abs(c.v - last.v) > 1e-6) seg.push([(c.t0 + c.t1) / 2, c.v]);
        last = c;
        dataEnd = c.t1;
    }
    close();
    // Statistikken ligger 5–10 min etter klokka: når dataene går (nesten) helt fram, føres linja
    // videre til nå
    if (segments.length && dataEnd >= endMs - Math.max(2 * gridMin, 15) * MIN) {
        const tail = segments[segments.length - 1];
        const end = tail[tail.length - 1];
        end[0] = endMs;
        if (live != null) end[1] = live;
    }
    return segments;
}

// Verdien på linja ved tidspunktet t (lineært mellom punktene), null i et hull
export function valueAt(segments, t) {
    for (const seg of segments) {
        if (t < seg[0][0] || t > seg[seg.length - 1][0]) continue;
        for (let i = 1; i < seg.length; i++) {
            const [t0, v0] = seg[i - 1], [t1, v1] = seg[i];
            if (t <= t1) return t1 === t0 ? v1 : v0 + (v1 - v0) * (t - t0) / (t1 - t0);
        }
    }
    return null;
}

// ── Trapp (ønsket temperatur) ──────────────────────────────────────────────────────────────

// Endringspunktene i vinduet: [[t, verdi], …] – verdien gjelder til neste punkt
export function stepPoints(intervals, startMs, endMs) {
    const out = [];
    for (const [a, b, v] of intervals) {
        if (b <= startMs || a >= endMs) continue;
        if (!out.length || Math.abs(out[out.length - 1][1] - v) > 1e-6) out.push([Math.max(a, startMs), v]);
    }
    return out;
}

export function stepAt(points, t) {
    let v = null;
    for (const p of points) { if (p[0] <= t) v = p[1]; else break; }
    return v ?? (points[0]?.[1] ?? null);
}

// ── Akser ──────────────────────────────────────────────────────────────────────────────────

// Y-akse for linja: runde tall på strekene, minst tre enheter høy og høyst `maxFields` felt.
// `unit` = hva ett trinn minst er (1° for temperatur, 100 ppm for CO₂). → { lo, hi, step, first }:
// strekene går fra `first` til `hi`. Skal laveste punkt ha merkelapp (`dataMin`, ellers null),
// forlenges flaten akkurat så langt under nederste strek at lappen får plass (`height` = flatens
// høyde i px) – et helt trinn til ville gitt berederen en akse fra 0° for en tank på 24–70°.
export function lineDomain(min, max, dataMin, height, { unit = 1, maxFields = 4 } = {}) {
    let lo = Math.floor(min / unit - 0.15), hi = Math.ceil(max / unit + 0.15);
    while (hi - lo < 3) { if ((hi - lo) % 2) hi++; else lo--; }
    const steps = [1, 2, 5, 10, 20, 50, 100];
    let step = 1;
    for (let i = 0; i < steps.length; i++) {
        step = steps[i];
        const l = Math.floor(lo / step) * step, h = Math.ceil(hi / step) * step;
        if ((h - l) / step <= maxFields || i === steps.length - 1) { lo = l; hi = h; break; }
    }
    const first = lo;
    if (dataMin != null) {
        const k = 14 / height;
        lo = Math.min(lo, (dataMin / unit - k * hi) / (1 - k));
    }
    return { lo: lo * unit, hi: hi * unit, step: step * unit, first: first * unit };
}

// Y-akse for søylene: alltid fra 0, runde trinn, høyst tre felt
export function barDomain(max) {
    const steps = [50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000];
    for (const step of steps) {
        const n = Math.ceil(max * 1.05 / step);
        if (n <= 3) return { hi: Math.max(n, 2) * step, step };
    }
    return { hi: 20000, step: 10000 };
}

// Loddrette streker og tekstene under: klokkeslett (6 t: annenhver time, 24 t: hver sjette, med
// sterkere strek ved midnatt) eller ukedag ved hvert døgnskifte (7 d)
export function timeTicks(startMs, endMs, width) {
    const span = endMs - startMs;
    const X = (t) => (t - startMs) / span * width;
    const lines = [], labels = [];
    if (span > 2 * DAY) {
        const d = new Date(endMs);
        d.setHours(0, 0, 0, 0);
        for (; d.getTime() > startMs; d.setDate(d.getDate() - 1)) {
            const x = X(d.getTime());
            lines.push({ x, strong: false });
            labels.push({ left: Math.round(x) + 4, width: 40, align: 'left', label: WEEKDAYS[d.getDay()] });
        }
    } else {
        const every = span > 8 * HOUR ? 6 : 2;
        const d = new Date(startMs);
        d.setHours(0, 0, 0, 0);
        for (; d.getTime() <= endMs; d.setHours(d.getHours() + every)) {
            const x = X(d.getTime());
            if (d.getTime() < startMs || x < 14) continue;
            lines.push({ x, strong: d.getHours() === 0 });
            labels.push({ left: Math.round(x) - 24, width: 48, align: 'center', label: `${pad2(d.getHours())}:00` });
        }
    }
    return { lines, labels };
}

// ── Tekst ──────────────────────────────────────────────────────────────────────────────────

export const clockText = (t) => { const d = new Date(t); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };

// «i dag 02:30» · «i går 15:30» · «lør. 06:00»
export function whenText(t, nowMs = Date.now()) {
    const d = new Date(t), today = new Date(nowMs);
    today.setHours(0, 0, 0, 0);
    const days = Math.round((today.getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / DAY);
    return `${days <= 0 ? 'i dag' : days === 1 ? 'i går' : WEEKDAYS[d.getDay()]} ${clockText(t)}`;
}

// Hvordan en måling skrives og tegnes. temp: hele grader på aksen; ppm: hundretall.
export const LINE_KINDS = {
    temp: {
        format: (v) => (v == null ? '–' : `${formatTemp(v)}°`),
        tick: (v) => `${String(v).replace('-', '−')}°`,
        mark: (v) => `${formatTemp(v)}°`,
        domain: { unit: 1, maxFields: 4 },
        markSpan: 0.5,       // merkelapp på høyeste/laveste bare når utslaget er minst så stort
    },
    ppm: {
        format: (v) => (v == null ? '–' : `${Math.round(v)} ppm`),
        tick: (v) => String(v),
        mark: (v) => String(Math.round(v)),
        domain: { unit: 100, maxFields: 6 },
        markSpan: 100,
    },
};

export const barText = (w) => (w == null ? '–' : formatPower(w));
export const barTick = (w) => (w === 0 ? '0' : w >= 1000 ? `${String(w / 1000).replace('.', ',')} kW` : `${w} W`);
export const kwhText = (kwh) => `${kwh.toFixed(kwh >= 100 ? 0 : 1).replace('.', ',')} kWh`;

// ── Hva grafen skal vise for én enhet ──────────────────────────────────────────────────────

// → { line, others[], target, bars } eller null når enheten ikke har noe å tegne.
//   line   = hovedmålingen (den fremhevede temperaturen / tanken / CO₂)
//   others = rommets andre målinger, kan legges på som grå linje («Vis også»)
//   target = ønsket temperatur / CO₂-grensen (stiplet), bars = effekt
// Hver serie: { key, label, entityId, attr?, value (nå) }. `room` = roomReadingsOf,
// `fs` = floorSensorsOf, `meter` = tilknyttet strømmåler, `target` = ønsket temperatur nå.
export function historySpecOf(d, { kind, room, fs, meter, target, co2Control } = {}) {
    const caps = d?.capabilitiesObj || {};
    const series = (key, label, source, value, extra) =>
        (source?.entityId ? { key, label, entityId: source.entityId, attr: source.attr, value: toNum(value), ...extra } : null);

    if (kind === 'vent') {
        const line = series('line', 'CO₂', historySourceOf(d, 'measure_co2'), caps.measure_co2?.value, { kind: 'ppm' });
        if (!line) return null;
        return {
            line, others: [], bars: null,
            target: co2Control ? series('target', 'Grense', historySourceOf(d, 'vent_co2_limit'), caps.vent_co2_limit?.value) : null,
        };
    }

    const powerCap = powerCapOf(d, meter);
    const powerOwner = meter?.capabilitiesObj?.measure_power ? meter : d;
    const bars = powerCap?.value != null ? series('bars', 'Effekt', historySourceOf(powerOwner, 'measure_power'), powerCap.value) : null;
    const targetSeries = (label) => series('target', label, historySourceOf(d, 'target_temperature'), target ?? caps.target_temperature?.value);

    if (kind === 'wh') {
        const line = series('line', 'I tanken', historySourceOf(d, 'measure_temperature'), caps.measure_temperature?.value, { kind: 'temp' });
        return line || bars ? { line, others: [], target: line ? targetSeries('Mål') : null, bars } : null;
    }

    // Varmepumpe / varmegulv: den fremhevede målingen, ellers føleren termostaten regulerer mot,
    // ellers enhetens egen «nå»-temperatur
    const readings = room ? [...room.own, ...room.extras].filter(r => !r.mirror) : (fs?.sensors || []);
    const main = room ? room.primary : (fs?.sensors.find(s => s.active) || fs?.sensors[0]);
    let line = main && series('line', main.label, main, main.temp, { kind: 'temp' });
    const others = line
        ? readings.filter(r => r !== main && r.temp != null).map(r => series(`other:${r.key}`, r.label, r, r.temp)).filter(Boolean)
        : [];
    if (!line) line = series('line', 'Temperatur', historySourceOf(d, 'measure_temperature'), caps.measure_temperature?.value, { kind: 'temp' });
    return line || bars ? { line, others, target: line ? targetSeries('Ønsket') : null, bars } : null;
}
