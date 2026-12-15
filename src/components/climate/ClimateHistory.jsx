import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Thermometer, Wind, Zap } from 'lucide-react';
import { useClimateHistory } from '../../hooks/useClimateHistory';
import {
    DEFAULT_HISTORY_RANGE, HISTORY_RANGES, LINE_KINDS, barDomain, barText, barTick, cellMeans, clockText, energyKwh, kwhText,
    lineDomain, linePoints, stepAt, stepPoints, timeTicks, valueAt, whenText,
} from '../../services/climate-history';

// Gruppen «Historikk» i utvidet visning på klimasiden: én tidsvelger (6 t · 24 t · 7 d) for to
// grafer med samme tidsakse – hovedmålingen som linje (med ønsket temperatur stiplet) og effekten
// som søyler (snitt per kvarter/time/6 timer, alltid fra 0). Finger eller mus på en av grafene gir
// en loddrett strek i begge, og tallene i overskriften bytter til det tidspunktet.
// `spec` kommer fra historySpecOf (services/climate-history.js).

const PAD_TOP = 14;     // plass til merkelappen over høyeste punkt
const LINE_H = 116;
const BARS_H = 76;
const AXIS_W = 34;      // tallene til høyre for tegneflaten
const LABELS_H = 18;    // klokkeslettene under
const CARD_PAD = 24;
const PIN_MS = 4000;    // berøring: avlesningen står så lenge etter at fingeren er løftet
const TAIL_MS = 15 * 60000;

// Valgt tidsrom huskes mellom enhetene til siden lastes på nytt
let rememberedRange = DEFAULT_HISTORY_RANGE;

const f = (v) => String(Math.round(v * 10) / 10);

function gridLines(ticks, height) {
    const pick = (strong) => ticks.lines.filter(l => l.strong === strong)
        .map(l => `M${Math.round(l.x) + 0.5},${PAD_TOP}V${PAD_TOP + height}`).join('');
    return { weak: pick(false), strong: pick(true) };
}

function buildLine(data, spec, range, width, otherKey) {
    const { start, end, intervals } = data;
    const kind = LINE_KINDS[spec.line.kind] || LINE_KINDS.temp;
    const main = linePoints(intervals.line || [], start, end, range.grid, spec.line.value);
    const points = main.flat();
    if (!points.length) return null;
    const other = spec.others.find(o => o.key === otherKey);
    const otherSegs = other ? linePoints(intervals[other.key] || [], start, end, range.grid, other.value) : [];
    let target = spec.target ? stepPoints(intervals.target || [], start, end) : [];
    if (spec.target && !target.length && spec.target.value != null) target = [[start, spec.target.value]];

    const values = points.map(p => p[1]);
    const dMin = Math.min(...values), dMax = Math.max(...values);
    const showMarks = dMax - dMin >= kind.markSpan;
    const all = [...values, ...otherSegs.flat().map(p => p[1]), ...target.map(p => p[1])];
    const dom = lineDomain(Math.min(...all), Math.max(...all), showMarks ? dMin : null, LINE_H, kind.domain);
    const X = (t) => (t - start) / (end - start) * width;
    const Y = (v) => PAD_TOP + (dom.hi - v) / (dom.hi - dom.lo) * LINE_H;
    const path = (segments) => segments.map(seg => seg.map(([t, v], i) => `${i ? 'L' : 'M'}${f(X(t))},${f(Y(v))}`).join('')).join('');

    let targetPath = '';
    target.forEach(([t, v], i) => { targetPath += i ? `H${f(X(t))}V${f(Y(v))}` : `M${f(X(t))},${f(Y(v))}`; });
    if (targetPath) targetPath += `H${width}`;

    // Grunnlinja nederst tegnes alltid; den har bare tall når den er en av strekene
    let grid = dom.lo < dom.first ? `M0,${PAD_TOP + LINE_H + 0.5}H${width}` : '';
    const yTicks = [];
    for (let v = dom.first; v <= dom.hi + 1e-9; v += dom.step) {
        const y = Math.round(Y(v));
        grid += `M0,${y + 0.5}H${width}`;
        yTicks.push({ top: y - 6, label: kind.tick(v) });
    }

    // Merkelapp på høyeste og laveste punkt (ikke det siste – der står «nå»-prikken)
    const last = points[points.length - 1];
    const reachesNow = last[0] >= end;
    const marks = [];
    if (showMarks) {
        [[dMax, -21], [dMin, 8]].forEach(([value, dy]) => {
            const p = points.find(q => q[1] === value);
            if (!p || (reachesNow && p === last)) return;
            const x = X(p[0]);
            marks.push({ x: f(x), y: f(Y(value)), dx: f(Math.min(Math.max(x, 18), width - 18) - x), dy, label: kind.mark(value) });
        });
    }

    const ticks = timeTicks(start, end, width);
    const lines = gridLines(ticks, LINE_H);
    return {
        kind, main, other, otherSegs, target, X, Y, yTicks, marks, dMin, dMax, xLabels: ticks.labels,
        grid: grid + lines.weak, gridStrong: lines.strong,
        mainPath: path(main), otherPath: path(otherSegs), targetPath,
        endDot: reachesNow ? { left: width - 6, top: Y(last[1]) - 6 } : null,
    };
}

function buildBars(data, spec, range, width) {
    const { start, end } = data;
    let intervals = data.intervals.bars || [];
    if (!intervals.length) return null;
    // Statistikken ligger noen minutter etter klokka – de siste minuttene fylles med effekten nå
    const dataEnd = intervals[intervals.length - 1][1];
    if (spec.bars.value != null && dataEnd < end && end - dataEnd < TAIL_MS) intervals = [...intervals, [dataEnd, end, spec.bars.value]];
    const cells = cellMeans(intervals, start, end, range.bucket);
    const known = cells.filter(c => c.v != null);
    if (!known.length) return null;

    const max = Math.max(...known.map(c => c.v));
    const dom = barDomain(max);
    const base = PAD_TOP + BARS_H;
    const X = (t) => (t - start) / (end - start) * width;
    const Y = (v) => PAD_TOP + (dom.hi - v) / dom.hi * BARS_H;
    // Avrundet topp, flat bunn, 2 px luft mellom søylene
    const bar = (c) => {
        if (c.v == null || c.v < 1) return '';
        const x0 = X(c.t0) + (c.t0 > start ? 1 : 0), x1 = X(c.t1) - (c.t1 < end ? 1 : 0);
        if (x1 - x0 < 2) return '';
        const y = Math.min(Y(c.v), base - 1), r = Math.min(4, (x1 - x0) / 2, base - y);
        return `M${f(x0)},${base}V${f(y + r)}Q${f(x0)},${f(y)} ${f(x0 + r)},${f(y)}H${f(x1 - r)}Q${f(x1)},${f(y)} ${f(x1)},${f(y + r)}V${base}Z`;
    };

    let grid = '';
    const yTicks = [];
    for (let v = 0; v <= dom.hi; v += dom.step) {
        const y = Math.round(Y(v));
        grid += `M0,${y + 0.5}H${width}`;
        yTicks.push({ top: y - 6, label: barTick(v) });
    }
    const ticks = timeTicks(start, end, width);
    const lines = gridLines(ticks, BARS_H);
    const paths = cells.map(bar);
    return {
        cells, paths, max, yTicks, xLabels: ticks.labels, X,
        grid: grid + lines.weak, gridStrong: lines.strong, barsPath: paths.join(''),
        kwh: energyKwh(intervals, start, end),
    };
}

const Axes = ({ geo, width, height }) => (
    <>
        {geo.yTicks.map(k => <div key={k.label} className="climate-hist-ytick" style={{ left: width + 7, top: k.top }}>{k.label}</div>)}
        {geo.xLabels.map(k => (
            <div key={k.left} className="climate-hist-xtick" style={{ left: k.left, top: PAD_TOP + height + 5, width: k.width, textAlign: k.align }}>{k.label}</div>
        ))}
    </>
);

export default function ClimateHistory({ spec: liveSpec }) {
    // Nytt objekt for hver tilstandsendring i huset: geometrien skal bare regnes når noe faktisk endres
    const specKey = JSON.stringify(liveSpec);
    const spec = useMemo(() => JSON.parse(specKey), [specKey]);
    const [rangeKey, setRangeKey] = useState(rememberedRange);
    const [otherKey, setOtherKey] = useState(null);
    const [scrub, setScrub] = useState(null);
    const [width, setWidth] = useState(0);
    const rootRef = useRef(null);
    const pinTimer = useRef(null);
    const range = HISTORY_RANGES.find(r => r.key === rangeKey) || HISTORY_RANGES[1];

    const series = useMemo(() => [spec.line, spec.target, spec.bars, ...spec.others].filter(Boolean), [spec]);
    const { data, loading } = useClimateHistory(series, rangeKey);

    useLayoutEffect(() => {
        const el = rootRef.current;
        if (!el) return undefined;
        const measure = () => setWidth(Math.max(0, Math.floor(el.clientWidth) - CARD_PAD - AXIS_W));
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, []);
    useEffect(() => () => clearTimeout(pinTimer.current), []);

    const line = useMemo(
        () => (data && width > 0 && spec.line ? buildLine(data, spec, range, width, otherKey) : null),
        [data, spec, range, width, otherKey]
    );
    const bars = useMemo(
        () => (data && width > 0 && spec.bars ? buildBars(data, spec, range, width) : null),
        [data, spec, range, width]
    );

    const pickRange = (key) => {
        rememberedRange = key;
        clearTimeout(pinTimer.current);
        setScrub(null);
        setRangeKey(key);
    };

    // Avlesning: nærmeste hele rute (5/10/60 min) under fingeren
    const onScrub = (e) => {
        if (!data) return;
        clearTimeout(pinTimer.current);
        const box = e.currentTarget.getBoundingClientRect();
        const frac = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
        const step = range.grid * 60000;
        const off = new Date(data.end).getTimezoneOffset() * 60000;
        const raw = data.start + frac * (data.end - data.start);
        setScrub(Math.min(data.end, Math.max(data.start, Math.round((raw - off) / step) * step + off)));
    };
    const onLeave = (e) => {
        clearTimeout(pinTimer.current);
        if (e.pointerType === 'mouse') setScrub(null);
        else pinTimer.current = setTimeout(() => setScrub(null), PIN_MS);
    };
    // Nettleseren tok over berøringen (arket rulles loddrett) → ingen avlesning
    const onCancel = () => { clearTimeout(pinTimer.current); setScrub(null); };
    const hit = (height) => (
        <div
            className="climate-hist-hit"
            style={{ width, height: PAD_TOP + height }}
            onPointerDown={onScrub}
            onPointerMove={onScrub}
            onPointerLeave={onLeave}
            onPointerCancel={onCancel}
        />
    );

    const at = data && scrub != null ? Math.min(data.end, Math.max(data.start, scrub)) : null;
    const scrubbing = at != null;
    const empty = (geo) => !geo && <div className="climate-hist-empty">{loading ? 'Henter historikk …' : 'Ingen historikk i dette tidsrommet'}</div>;

    // ── Linjekortet ──
    const kind = LINE_KINDS[spec.line?.kind] || LINE_KINDS.temp;
    const other = spec.others.find(o => o.key === otherKey);
    const lineValue = scrubbing ? (line ? valueAt(line.main, at) : null) : spec.line?.value;
    const targetValue = !spec.target ? null : scrubbing ? (line ? stepAt(line.target, at) : null) : spec.target.value;
    const otherValue = !other ? null : scrubbing ? (line ? valueAt(line.otherSegs, at) : null) : other.value;
    const LineIcon = spec.line?.kind === 'ppm' ? Wind : Thermometer;

    // ── Søylekortet ──
    const cell = scrubbing && bars ? (bars.cells.find(c => at >= c.t0 && at < c.t1) || bars.cells[bars.cells.length - 1]) : null;
    const cellIndex = cell ? bars.cells.indexOf(cell) : -1;
    const showBars = !!spec.bars && (loading || !!bars);

    return (
        <div className="climate-group climate-hist" ref={rootRef}>
            <div className="climate-hist-top">
                <label>Historikk</label>
                <div className="climate-hist-seg" role="group" aria-label="Tidsrom">
                    {HISTORY_RANGES.map(r => (
                        <button key={r.key} type="button" className={r.key === rangeKey ? 'is-on' : ''} aria-pressed={r.key === rangeKey} onClick={() => pickRange(r.key)}>
                            {r.label}
                        </button>
                    ))}
                </div>
            </div>

            {spec.line && (
                <div className="climate-hist-card">
                    <div className="climate-hist-head">
                        <div className="climate-hist-name"><LineIcon size={16} />{spec.line.label}</div>
                        <div className="climate-hist-val">{kind.format(lineValue)}</div>
                    </div>
                    <div className="climate-hist-sub">
                        <b>{scrubbing ? whenText(at, data.end) : 'nå'}</b>
                        {spec.target && ` · ${spec.target.label.toLowerCase()} ${kind.format(targetValue)}`}
                        {other && ` · ${other.label.toLowerCase()} ${kind.format(otherValue)}`}
                    </div>
                    <div
                        className="climate-hist-plot"
                        style={{ height: PAD_TOP + LINE_H + LABELS_H }}
                        role="img"
                        aria-label={line ? `${spec.line.label} ${range.text}: lavest ${kind.format(line.dMin)}, høyest ${kind.format(line.dMax)}, nå ${kind.format(spec.line.value)}` : `${spec.line.label} ${range.text}`}
                    >
                        {line && (
                            <>
                                <svg width={width} height={PAD_TOP + LINE_H + 1} aria-hidden="true">
                                    <path d={line.grid} className="climate-hist-grid" />
                                    {line.gridStrong && <path d={line.gridStrong} className="climate-hist-grid is-strong" />}
                                    {line.otherPath && <path d={line.otherPath} className="climate-hist-other" />}
                                    {line.targetPath && <path d={line.targetPath} className="climate-hist-target" />}
                                    <path d={line.mainPath} className="climate-hist-line" />
                                </svg>
                                <Axes geo={line} width={width} height={LINE_H} />
                                {line.marks.map(m => (
                                    <div key={m.dy} className="climate-hist-mark" style={{ left: `${m.x}px`, top: `${m.y}px` }}>
                                        <i /><b style={{ left: `${m.dx}px`, top: m.dy }}>{m.label}</b>
                                    </div>
                                ))}
                                {line.endDot && <div className="climate-hist-dot" style={line.endDot} />}
                                {scrubbing && (
                                    <>
                                        <div className="climate-hist-xh" style={{ left: Math.round(line.X(at)), top: PAD_TOP, height: LINE_H }} />
                                        {lineValue != null && <div className="climate-hist-dot" style={{ left: line.X(at) - 6, top: line.Y(lineValue) - 6 }} />}
                                    </>
                                )}
                                {hit(LINE_H)}
                            </>
                        )}
                        {empty(line)}
                    </div>
                    {(spec.target || spec.others.length > 0) && (
                        <div className={`climate-hist-legend ${spec.others.length ? 'has-chips' : ''}`}>
                            <span className="climate-hist-key"><i className="is-line" />{spec.line.label}</span>
                            {spec.target && <span className="climate-hist-key"><i className="is-target" />{spec.target.label}</span>}
                            {spec.others.length > 0 && (
                                <span className="climate-hist-also">
                                    Vis også
                                    {spec.others.map(o => (
                                        <button key={o.key} type="button" className={`climate-hist-chip ${o.key === otherKey ? 'is-on' : ''}`} aria-pressed={o.key === otherKey} onClick={() => setOtherKey(o.key === otherKey ? null : o.key)}>
                                            <i />{o.label}
                                        </button>
                                    ))}
                                </span>
                            )}
                        </div>
                    )}
                </div>
            )}

            {showBars && (
                <div className="climate-hist-card is-bars">
                    <div className="climate-hist-head">
                        <div className="climate-hist-name is-power"><Zap size={16} />{spec.bars.label}</div>
                        <div className="climate-hist-val">{barText(cell ? cell.v : spec.bars.value)}</div>
                    </div>
                    <div className="climate-hist-sub">
                        <b>{cell ? `${whenText(cell.t0, data.end)}–${clockText(cell.t1)}` : 'nå'}</b>
                        {cell ? ' · snitt' : bars?.kwh != null ? ` · ${kwhText(bars.kwh)} ${range.text}` : ''}
                    </div>
                    <div
                        className="climate-hist-plot"
                        style={{ height: PAD_TOP + BARS_H + LABELS_H }}
                        role="img"
                        aria-label={bars ? `${spec.bars.label} ${range.text}, snitt per periode: høyest ${barText(bars.max)}, nå ${barText(spec.bars.value)}` : `${spec.bars.label} ${range.text}`}
                    >
                        {bars && (
                            <>
                                <svg width={width} height={PAD_TOP + BARS_H + 1} aria-hidden="true">
                                    <path d={bars.grid} className="climate-hist-grid" />
                                    {bars.gridStrong && <path d={bars.gridStrong} className="climate-hist-grid is-strong" />}
                                    {bars.barsPath && <path d={bars.barsPath} className="climate-hist-bars" />}
                                    {cellIndex >= 0 && bars.paths[cellIndex] && <path d={bars.paths[cellIndex]} className="climate-hist-bars is-picked" />}
                                </svg>
                                <Axes geo={bars} width={width} height={BARS_H} />
                                {scrubbing && <div className="climate-hist-xh is-dim" style={{ left: Math.round(bars.X(at)), top: PAD_TOP, height: BARS_H }} />}
                                {hit(BARS_H)}
                            </>
                        )}
                        {empty(bars)}
                    </div>
                </div>
            )}
        </div>
    );
}
