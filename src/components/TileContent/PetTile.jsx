import React, { useEffect, useState } from 'react';
import { AlertTriangle, Cat, Plug, BatteryMedium, Power } from 'lucide-react';
import { useHomey } from '../../context/HomeyContext';
import useFeedLog from '../../hooks/useFeedLog';
import usePetFeeding, { startFeeding, finishFeeding, clearFeedNote } from '../../hooks/usePetFeeding';
import {
    DEFAULT_PET_SETTINGS, isPetFeeder, isPetFountain, findPetDevice, feederState, fountainState,
    feedSummary, clockText, portionsText, agoText, whenParts, daysText, VOLUME_LABELS,
} from '../../services/pet';

// Katteflisen: kattemater (Cleverio PF100) og kattefontene (PW100) i samme flis. Widget-type
// `pet` – flisen finner enhetene selv (markørene homey_pet_feeder / homey_pet_fountain).
//
// Mating: `number.*_manual_feed` ER mateknappen – å sette verdien gir så mange porsjoner med
// en gang. Antallet velges derfor lokalt her, og ingenting sendes før «Gi mat» er bekreftet.
// Den lille flisen mater aldri.

const FEED_WAIT_MS = 45000;     // materen melder fra 10–15 s etter kommandoen
const CONFIRM_MS = 20000;       // bekreftelsen forkastes hvis ingen trykker
const HOLD_MS = 15000;          // trykk på brytere vises straks, til HA har fått det med seg

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

const FeederFigure = ({ size = 48 }) => (
    <svg className="pet-fig" width={size} height={Math.round(size * 56 / 48)} viewBox="0 0 48 56" fill="none" aria-hidden="true">
        <rect className="pet-lid" x="15" y="2" width="18" height="4" rx="2" />
        <rect className="pet-hop" x="10" y="7" width="28" height="27" rx="6" />
        <g className="pet-kib">
            <path d="M12 16H36V28a4 4 0 0 1-4 4H16a4 4 0 0 1-4-4Z" />
            <circle cx="17" cy="21" r="1.6" /><circle cx="24" cy="24" r="1.6" /><circle cx="31" cy="21" r="1.6" />
            <circle cx="19" cy="28" r="1.6" /><circle cx="29" cy="28" r="1.6" />
        </g>
        <rect className="pet-base" x="5" y="36" width="38" height="17" rx="5" />
        <ellipse className="pet-bowl-hole" cx="24" cy="46" rx="10" ry="3.5" />
        <g className="pet-bowl">
            <circle cx="20" cy="46" r="1.7" /><circle cx="24" cy="46.8" r="1.7" /><circle cx="28" cy="46" r="1.7" />
        </g>
        <circle className="pet-kd" cx="24" cy="40" r="1.7" />
    </svg>
);

const WaterFigure = ({ scale = 1 }) => (
    <div className="pet-water-box" style={{ width: Math.round(48 * scale), height: Math.round(56 * scale) }} aria-hidden="true">
        <div className="pet-fig pet-water" style={scale !== 1 ? { transform: `scale(${scale})` } : undefined}>
            <svg className="pet-sp" width="20" height="14" viewBox="0 0 20 14" fill="none" strokeWidth="2" strokeLinecap="round">
                <path d="M10 13V6" /><path d="M4 9q1-6 6-6t6 6" />
            </svg>
            <div className="pet-tank">
                <div className="pet-lvl">
                    <svg className="pet-wv" width="90" height="30" viewBox="0 0 90 30" preserveAspectRatio="none">
                        <path d="M0 4q4.5-3 9 0t9 0 9 0 9 0 9 0 9 0 9 0 9 0 9 0 9 0V30H0Z" />
                    </svg>
                </div>
            </div>
        </div>
    </div>
);

const Banner = ({ title, text }) => (
    <div className="pet-banner">
        <AlertTriangle size={20} />
        <div><strong>{title}</strong><span>{text}</span></div>
    </div>
);

const Bar = ({ label, text, share, due }) => (
    <div className="pet-bar">
        <div className="pet-bar-head"><span>{label}</span><span className={due ? 'is-due' : ''}>{text}</span></div>
        <div className="pet-bar-track"><div className={`pet-bar-fill${due ? ' is-due' : ''}`} style={{ width: `${Math.max(3, Math.round((share ?? 0) * 100))}%` }} /></div>
    </div>
);

const PetTile = ({ tile, expanded = false }) => {
    const { api, devices } = useHomey();
    const cfg = { ...DEFAULT_PET_SETTINGS, ...(tile.settings || {}) };
    const feeder = findPetDevice(devices, cfg.feederId, isPetFeeder);
    const fountain = findPetDevice(devices, cfg.fountainId, isPetFountain);
    const fs = feederState(feeder);
    const ws = fountainState(fountain, Number(cfg.waterLowLevel) || 0);

    // Klokkeslett og «N min siden» skal følge med selv om ingenting endres i HA
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const t = setInterval(() => setNow(Date.now()), 30000);
        return () => clearInterval(t);
    }, []);

    const feeds = useFeedLog(
        feeder?.capabilitiesObj?.feed_event?.entity_id || null,
        feeder?.capabilitiesObj?.feed_last_portions?.entity_id || null,
        {
            eventAt: fs?.eventAt, eventPortions: fs?.eventPortions,
            sensorPortions: fs?.lastPortions, sensorChangedAt: feeder?.capabilitiesObj?.feed_last_portions?.changedAt,
        },
    );
    const summary = feedSummary(feeds, now);
    const last = summary.last;
    const lastAt = last?.at ?? 0;

    // «Mater …»: til materen melder en ny mating, høyst FEED_WAIT_MS
    const feederId = feeder?.id || '';
    const { feeding, unconfirmed } = usePetFeeding(feederId);
    useEffect(() => {
        if (!feeding) return undefined;
        if (lastAt > feeding.prevLastAt) { finishFeeding(feederId, true); return undefined; }
        const t = setTimeout(() => finishFeeding(feederId, false), Math.max(0, feeding.until - Date.now()));
        return () => clearTimeout(t);
    }, [feeding, lastAt, feederId]);

    const [portions, setPortions] = useState(() => clamp(Number(cfg.defaultPortions) || 2, 1, 20));
    const [step, setStep] = useState('idle'); // idle | confirm
    useEffect(() => {
        if (step !== 'confirm') return undefined;
        const t = setTimeout(() => setStep('idle'), CONFIRM_MS);
        return () => clearTimeout(t);
    }, [step, portions]);

    // Brytere: trykket vises straks og holdes til HA har fått det med seg
    const [over, setOver] = useState({});
    const shown = (key, actual) => {
        const o = over[key];
        return o && now - o.at < HOLD_MS ? o.value : actual;
    };
    const send = (key, device, capId, value) => {
        setOver(prev => ({ ...prev, [key]: { value, at: Date.now() } }));
        api.setCapability(device.id, capId, value);
    };

    const title = tile.name || 'Katt';
    const isFeeding = !!feeding;
    const feederGone = !!feeder && !fs.available;
    const fountainGone = !!fountain && !ws.available;
    const pumpOn = ws ? shown('pump', ws.pumpOn) : false;

    const foodCls = feederGone ? 'is-gone' : isFeeding ? 'is-feeding' : fs?.empty ? 'is-empty' : '';
    const waterCls = fountainGone ? 'is-gone' : ws?.low ? 'is-low' : !pumpOn ? 'is-off' : '';

    const when = last ? whenParts(last.at, now) : null;
    const filterSoon = !!ws && ws.filterDays != null && ws.filterDays <= 3;

    const warnings = [];
    if (feederGone) warnings.push({ key: 'feeder-gone', title: 'Materen svarer ikke', text: 'Materen er ikke tilgjengelig i Home Assistant akkurat nå.' });
    if (fs?.empty && !feederGone) warnings.push({ key: 'empty', title: 'Tomt for fôr', text: 'Materen melder at fôrbeholderen er tom. Varselet forsvinner når den er fylt.' });
    if (fs?.jam && !feederGone) warnings.push({ key: 'jam', title: 'Fôret sitter fast', text: 'Materen melder at fôret har kilt seg. Se etter at utløpet er fritt.' });
    if (fs?.onBattery && !feederGone) warnings.push({ key: 'battery', title: 'Materen går på batteri', text: `Strømmen fra adapteren er borte${fs.battery != null ? ` – batteriet har ${Math.round(fs.battery)} %` : ''}.` });
    if (fountainGone) warnings.push({ key: 'fountain-gone', title: 'Fontenen svarer ikke', text: 'Fontenen er ikke tilgjengelig i Home Assistant akkurat nå.' });
    if (ws?.low && !fountainGone) warnings.push({ key: 'low', title: 'Lite vann i fontenen', text: 'Fyll på vann i fontenen.' });
    if (ws?.filterDue && !fountainGone) warnings.push({ key: 'filter', title: 'Filteret må byttes', text: 'Filteret har gått de 30 dagene det er beregnet for.' });
    if (ws?.cleanDue && !fountainGone) warnings.push({ key: 'clean', title: 'Pumpa bør rengjøres', text: 'Det er 60 dager siden pumpa sist ble rengjort.' });

    // ── Kompakt ─────────────────────────────────────────────────────────
    if (!expanded) {
        let foodMain = '–';
        let foodSub = 'Ingen mating registrert';
        if (feederGone) foodSub = 'Ikke tilkoblet';
        else if (isFeeding) { foodMain = 'Mater …'; foodSub = portionsText(feeding.portions); }
        else if (fs?.empty) { foodMain = 'Tomt'; foodSub = 'Fyll på fôr'; }
        else if (fs?.jam) { foodMain = 'Fôrstopp'; foodSub = 'Se til materen'; }
        else if (last) {
            foodMain = when.day || when.main;
            foodSub = when.day ? `${when.main} · ${portionsText(last.portions)}` : portionsText(last.portions);
        }

        let waterMain = '–';
        let waterSub = 'Ikke tilkoblet';
        if (ws && !fountainGone) {
            waterMain = ws.low ? 'Lite vann' : 'Nok vann';
            waterSub = ws.low ? 'Fyll på'
                : ws.filterDue ? 'Bytt filter'
                : ws.cleanDue ? 'Rengjør pumpa'
                : !pumpOn ? 'Pumpa er av'
                : filterSoon ? `Filter: ${ws.filterDays} d igjen` : 'Pumpa går';
        }
        const waterSubWarn = !!ws && !fountainGone && (ws.low || ws.filterDue || ws.cleanDue);

        return (
            <div className="tile-content pet-tile" data-testid="pet-tile">
                <div className="pet-head">
                    <span className="pet-title"><Cat size={18} />{title}</span>
                    {warnings.length > 0 && <AlertTriangle size={18} className="pet-warn" role="img" aria-label="Varsel" />}
                </div>
                {!feeder && !fountain ? (
                    <div className="pet-none">Fant ingen kattemater eller fontene i Home Assistant.</div>
                ) : (
                    <div className="pet-halves">
                        {feeder && (
                            <div className={`pet-half ${foodCls}`} data-testid="pet-food">
                                <FeederFigure />
                                <div className="pet-half-text">
                                    <span className="pet-half-label">Sist matet</span>
                                    <span className={`pet-main${fs.empty || fs.jam ? ' is-warn' : ''}`}>{foodMain}</span>
                                    <span className={`pet-sub${fs.empty || fs.jam ? ' is-warn' : ''}`}>{foodSub}</span>
                                </div>
                            </div>
                        )}
                        {fountain && (
                            <div className={`pet-half ${waterCls}`} data-testid="pet-water">
                                <WaterFigure />
                                <div className="pet-half-text">
                                    <span className="pet-half-label">Vann</span>
                                    <span className={`pet-main${ws.low ? ' is-warn' : ''}`}>{waterMain}</span>
                                    <span className={`pet-sub${waterSubWarn ? ' is-warn' : ''}`}>{waterSub}</span>
                                </div>
                            </div>
                        )}
                    </div>
                )}
            </div>
        );
    }

    // ── Utvidet ─────────────────────────────────────────────────────────
    const foodHead = !feeder ? null
        : feederGone ? 'Materen svarer ikke'
        : fs.empty ? 'Tomt for fôr'
        : fs.jam ? 'Fôret sitter fast'
        : last ? `Sist matet ${when.day ? `${when.day.toLowerCase()} ` : ''}${when.main}` : 'Ingen mating registrert';
    const waterHead = !fountain ? null
        : fountainGone ? 'fontenen svarer ikke'
        : ws.low ? 'lite vann'
        : !pumpOn ? 'pumpa er av' : 'nok vann';
    const headline = [foodHead, waterHead].filter(Boolean).join(' · ');

    const dayShare = (ms) => clamp(((ms - summary.today0) / 86400000) * 100, 0, 100);
    const yesterday = summary.yesterday;
    const yesterdayText = yesterday.length === 0 ? 'I går: ingen mating registrert'
        : yesterday.length === 1 ? `I går: ${clockText(yesterday[0].at)} · ${portionsText(yesterday[0].portions)}`
        : `I går: ${yesterday.length} matinger · ${portionsText(yesterday.reduce((s, f) => s + (f.portions || 0), 0))} · sist ${clockText(yesterday[yesterday.length - 1].at)}`;

    const min = fs?.min ?? 1;
    const max = fs?.max ?? 20;
    const stepPortions = (delta) => { setPortions(p => clamp(p + delta, min, max)); clearFeedNote(feederId); };
    const giveFood = () => {
        setStep('idle');
        startFeeding(feederId, { portions, prevLastAt: lastAt }, FEED_WAIT_MS);
        api.setCapability(feeder.id, 'feed_portions', portions);
    };

    const lights = [
        feeder && fs.hasIndicator && { key: 'light-feeder', label: 'Mater', device: feeder, on: shown('light-feeder', fs.indicator === true), ok: fs.indicator != null },
        fountain && ws.hasIndicator && { key: 'light-fountain', label: 'Fontene', device: fountain, on: shown('light-fountain', ws.indicator === true), ok: ws.indicator != null },
    ].filter(Boolean);
    const volumeLevel = fs?.hasVolume ? shown('volume', fs.volumeLevel) : null;
    const showExtras = cfg.showExtras !== false && (lights.length > 0 || fs?.hasVolume);

    return (
        <div className="pet-expanded" data-testid="pet-expanded" onClick={e => e.stopPropagation()}>
            <div className="pet-x-head">
                <span className="pet-x-badge"><Cat size={26} /></span>
                <div>
                    <h2>{title}</h2>
                    <span data-testid="pet-headline">{headline || 'Fant ingen kattemater eller fontene'}</span>
                </div>
            </div>

            {warnings.map(w => <Banner key={w.key} title={w.title} text={w.text} />)}

            <div className="pet-cards">
                {feeder && (
                    <section className="pet-card" data-testid="pet-food-card">
                        <div className="pet-card-title">Mat</div>
                        <div className={`pet-hero ${foodCls}`}>
                            <FeederFigure size={77} />
                            <div className="pet-hero-text">
                                <span className="pet-hero-label">Sist matet</span>
                                <span className="pet-hero-main" data-testid="pet-last">{last ? when.main : '–'}</span>
                                <span className="pet-hero-sub">
                                    {last
                                        ? [when.day, portionsText(last.portions), agoText(last.at, now)].filter(Boolean).join(' · ')
                                        : 'Ingen mating registrert den siste uka'}
                                </span>
                            </div>
                        </div>

                        {cfg.showTimeline !== false && (
                            <div className="pet-day" data-testid="pet-day">
                                <div className="pet-day-head">
                                    <span className="pet-card-title">I dag</span>
                                    <span>{summary.today.length === 0 ? 'Ikke matet ennå' : portionsText(summary.todayPortions)}</span>
                                </div>
                                <div className="pet-line">
                                    <div className="pet-line-track" />
                                    <div className="pet-line-past" style={{ width: `${dayShare(now)}%` }} />
                                    <div className="pet-line-now" style={{ left: `${dayShare(now)}%` }} />
                                    {summary.today.map(f => (
                                        <div key={f.at} className="pet-dot" style={{ left: `${dayShare(f.at)}%` }} title={`${clockText(f.at)} · ${portionsText(f.portions)}`}>
                                            {f.portions ?? ''}
                                        </div>
                                    ))}
                                </div>
                                <div className="pet-line-axis"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
                                <div className="pet-yesterday">{yesterdayText}</div>
                            </div>
                        )}

                        {isFeeding ? (
                            <div className="pet-feeding" data-testid="pet-feeding">Mater … {portionsText(feeding.portions)}</div>
                        ) : step === 'confirm' ? (
                            <div className="pet-confirm" data-testid="pet-confirm">
                                <strong>Gi {portionsText(portions)} nå?</strong>
                                <div>
                                    <button type="button" className="pet-btn" onClick={() => setStep('idle')}>Avbryt</button>
                                    <button type="button" className="pet-btn is-food" onClick={giveFood} data-testid="pet-feed-yes">Ja, gi mat</button>
                                </div>
                            </div>
                        ) : (
                            <div className="pet-feed" data-testid="pet-feed">
                                <div className="pet-stepper">
                                    <button type="button" aria-label="Færre porsjoner" disabled={!fs.canFeed || portions <= min} onClick={() => stepPortions(-1)}>−</button>
                                    <span><strong>{portions}</strong><small>{portions === 1 ? 'porsjon' : 'porsjoner'}</small></span>
                                    <button type="button" aria-label="Flere porsjoner" disabled={!fs.canFeed || portions >= max} onClick={() => stepPortions(1)}>+</button>
                                </div>
                                <button type="button" className="pet-btn is-food" disabled={!fs.canFeed} onClick={() => { setStep('confirm'); clearFeedNote(feederId); }} data-testid="pet-feed-btn">Gi mat</button>
                            </div>
                        )}
                        {unconfirmed && !isFeeding && (
                            <div className="pet-note" data-testid="pet-note">Materen har ikke bekreftet matingen. Sjekk skåla før du prøver igjen.</div>
                        )}

                        <div className="pet-chips">
                            <span className={`pet-chip ${fs.empty || fs.jam ? 'is-warn' : 'is-ok'}`}>
                                <i />{feederGone ? 'Ikke tilkoblet' : fs.empty ? 'Tomt for fôr' : fs.jam ? 'Fôret sitter fast' : 'Fôrbeholder OK'}
                            </span>
                            {(fs.mains != null || fs.battery != null) && (
                                <span className={`pet-chip${fs.onBattery ? ' is-warn' : ''}`}>
                                    {fs.onBattery ? <BatteryMedium size={14} /> : <Plug size={14} />}
                                    {[fs.onBattery ? 'Går på batteri' : fs.mains ? 'På nett' : null, fs.battery != null ? `${fs.mains && !fs.onBattery ? 'batteri ' : ''}${Math.round(fs.battery)} %` : null].filter(Boolean).join(' · ')}
                                </span>
                            )}
                        </div>
                    </section>
                )}

                {fountain && (
                    <section className="pet-card" data-testid="pet-water-card">
                        <div className="pet-card-title">Vann</div>
                        <div className={`pet-hero ${waterCls}`}>
                            <WaterFigure scale={1.6} />
                            <div className="pet-hero-text">
                                <span className="pet-hero-label">Vannivå</span>
                                <span className={`pet-hero-main is-text${ws.low ? ' is-warn' : ''}`}>{fountainGone ? '–' : ws.low ? 'Lite vann' : 'Nok vann'}</span>
                                <span className="pet-hero-sub">{fountainGone ? 'Ikke tilkoblet' : pumpOn ? 'Pumpa går' : 'Pumpa er av'}</span>
                            </div>
                        </div>

                        {cfg.showPumpButton !== false && ws.hasPump && (
                            <button
                                type="button" className={`pet-btn pet-pump${pumpOn ? '' : ' is-water'}`} aria-pressed={pumpOn}
                                disabled={fountainGone} data-testid="pet-pump"
                                onClick={() => send('pump', fountain, 'onoff', !pumpOn)}
                            >
                                <Power size={18} />{pumpOn ? 'Slå av pumpa' : 'Slå på pumpa'}
                            </button>
                        )}

                        {cfg.showMaintenance !== false && (ws.filterDays != null || ws.cleanDays != null) && (
                            <div className="pet-bars" data-testid="pet-bars">
                                {ws.filterDays != null && (
                                    <Bar label="Filter" share={ws.filterShare} due={ws.filterDue}
                                        text={ws.filterDue ? 'Bytt nå' : `${daysText(ws.filterDays)} igjen`} />
                                )}
                                {ws.cleanDays != null && (
                                    <Bar label="Rengjøring av pumpa" share={ws.cleanShare} due={ws.cleanDue}
                                        text={ws.cleanDue ? 'Rengjør nå' : `om ${daysText(ws.cleanDays)}`} />
                                )}
                            </div>
                        )}
                    </section>
                )}
            </div>

            {showExtras && (
                <div className="pet-extras" data-testid="pet-extras">
                    {lights.length > 0 && (
                        <div>
                            <div className="pet-card-title">Indikatorlys</div>
                            <div className="pet-row">
                                {lights.map(l => (
                                    <button key={l.key} type="button" className="pet-toggle" aria-pressed={l.on} disabled={!l.ok}
                                        onClick={() => send(l.key, l.device, 'indicator_light', !l.on)}>
                                        <span>{l.label}</span><i className={l.on ? 'is-on' : ''} />
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}
                    {fs?.hasVolume && (
                        <div>
                            <div className="pet-card-title">Lyd ved mating</div>
                            <div className="pet-row" data-testid="pet-volume">
                                {VOLUME_LABELS.map((label, i) => (
                                    <button key={label} type="button" className={`pet-seg${volumeLevel === i ? ' is-on' : ''}`} aria-pressed={volumeLevel === i}
                                        disabled={volumeLevel == null}
                                        onClick={() => { setOver(prev => ({ ...prev, volume: { value: i, at: Date.now() } })); api.setCapability(feeder.id, 'feed_volume', Math.round(i * fs.volumeStep * 100) / 100); }}>
                                        {label}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

export default PetTile;
