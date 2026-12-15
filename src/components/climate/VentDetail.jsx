import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Power, Rocket, Wind } from 'lucide-react';
import {
    VENT_PRESET_HINTS, co2Tone, formatMinutes, optionsOf, ventInfo, ventPresetLabel,
} from '../../services/climate';

const LIMIT_STEP = 50;          // ppm per trykk på −/+ (HA-entiteten har trinn 1)
const LIMIT_SEND_MS = 800;      // samler raske trykk til én kommando
// Timer-valgene som vises (HA har 1–12 t); et annet valg som er aktivt, vises i tillegg
const TIMER_SHOWN = ['cancel', '1h', '2h', '4h', '8h', '12h'];

const PRESET_ORDER = ['heat_recovery', 'fresh', 'extractor'];

const timerLabel = (o) => (o === 'cancel' ? 'Ingen' : /^\d+h$/.test(o) ? `${parseInt(o, 10)} t` : o);

// Hastighetsvelger: én knapp per trinn, tegnet som stigende barer (n av N tent)
export function VentSpeed({ info, onPick, size = 'md', dim = false }) {
    return (
        <div className={`vent-speed vent-speed--${size} ${dim ? 'is-dim' : ''}`} onClick={(e) => e.stopPropagation()}>
            {info.levels.map(l => (
                <button
                    key={l.n}
                    type="button"
                    className={info.on && l.n === info.level ? 'is-on' : ''}
                    onClick={() => onPick(l)}
                    aria-label={`Hastighet ${l.name.toLowerCase()}`}
                    title={l.name}
                >
                    <span className="vent-bars" aria-hidden="true">
                        {info.levels.map(b => (
                            <i key={b.n} className={b.n <= l.n ? 'is-lit' : ''} style={{ height: `${Math.round(b.n / info.count * 100)}%` }} />
                        ))}
                    </span>
                    {size === 'xl' && l.name}
                </button>
            ))}
        </div>
    );
}

// Luftretning tegnet mot en vegg (stiplet): gjenvinning veksler, tilluft inn, avtrekk ut
const DIRECTION_PATHS = {
    heat_recovery: <><path d="M5 9h22M23 5l4 4-4 4" /><path d="M29 18H7M11 14l-4 4 4 4" /></>,
    fresh: <path d="M5 13h22M22 8l5 5-5 5" />,
    extractor: <path d="M29 13H7M12 8l-5 5 5 5" />,
};

const DirectionIcon = ({ preset }) => (DIRECTION_PATHS[preset] ? (
    <svg width="34" height="26" viewBox="0 0 34 26" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M17 2v22" strokeDasharray="2 4" opacity="0.5" />
        {DIRECTION_PATHS[preset]}
    </svg>
) : <Wind size={24} />);

const Group = ({ label, children }) => (
    <div className="climate-group">
        <label>{label}</label>
        {children}
    </div>
);

// Utvidet visning for ventilasjon (innholdet under hodet i ClimateDetail).
// Bygges av det enheten faktisk har: boost, CO₂-styring, timer og ekstra-brytere er valgfrie.
// `history` = Historikk-gruppen (CO₂-grafen), bygd i ClimateDetail.
export default function VentDetail({ device, ctl, status, history }) {
    const caps = device.capabilitiesObj || {};
    const has = (capId) => device.capabilities?.includes(capId);
    const info = ventInfo(device, ctl.capOf);
    // Fast rekkefølge uansett hva integrasjonen oppgir: gjenvinning (normaldrift) først
    const presetRank = (p) => { const i = PRESET_ORDER.indexOf(p); return i === -1 ? 99 : i; };
    const presets = optionsOf(device, 'vent_preset').sort((a, b) => presetRank(a) - presetRank(b));
    const co2Control = !!ctl.capOf(device, 'vent_co2_control');
    const extra = (device.capabilities || []).filter(c => c.startsWith('vent_switch.'));

    // CO₂-grensen: −/+ endrer tallet straks og sender 800 ms etter siste trykk
    const limitOpts = device.capabilitiesOptions?.vent_co2_limit || {};
    const limitMin = limitOpts.min ?? 400;
    const limitMax = limitOpts.max ?? 2000;
    const [limitDraft, setLimitDraft] = useState(null);
    const limitTimer = useRef(null);
    useEffect(() => () => clearTimeout(limitTimer.current), []);
    const limit = limitDraft ?? ctl.capOf(device, 'vent_co2_limit');
    const stepLimit = (dir) => {
        const next = Math.min(limitMax, Math.max(limitMin, Math.round(((limit ?? 800) + dir * LIMIT_STEP) / LIMIT_STEP) * LIMIT_STEP));
        setLimitDraft(next);
        clearTimeout(limitTimer.current);
        limitTimer.current = setTimeout(() => {
            ctl.setCap(device, 'vent_co2_limit', next);
            setLimitDraft(null);
        }, LIMIT_SEND_MS);
    };
    const scalePos = (v) => `${Math.min(100, Math.max(0, (v - limitMin) / (limitMax - limitMin) * 100))}%`;

    const timer = ctl.capOf(device, 'vent_timer');
    const timerOptions = optionsOf(device, 'vent_timer').filter(o => TIMER_SHOWN.includes(o) || o === timer);

    return (
        <div className="climate-detail-body">
            {info.filterAlarm && (
                <div className="vent-banner">
                    <AlertTriangle size={18} />
                    <span><b>Filterbytte</b> – ventilatoren melder at filteret bør byttes eller rengjøres.</span>
                </div>
            )}
            {info.problem && (
                <div className="vent-banner">
                    <AlertTriangle size={18} />
                    <span><b>Feil</b> – ventilatoren melder et problem. Se på enheten.</span>
                </div>
            )}

            <div className="climate-hero vent-hero">
                <div className="climate-hero-label">Hastighet</div>
                <VentSpeed info={info} size="xl" dim={info.boost} onPick={(l) => ctl.setVentSpeed(device, l.pct)} />
                <div className="climate-hero-now">
                    {info.co2 != null && <span>CO₂ <b className={`vent-co2-${co2Tone(info.co2)}`}>{Math.round(info.co2)} ppm</b></span>}
                    <span className={status.off ? '' : info.boost ? 'vent-tone-boost' : 'vent-tone-air'}>{status.label}</span>
                    {info.remaining != null && <span>av om {formatMinutes(info.remaining)}</span>}
                </div>
                <button
                    type="button"
                    className={`climate-wide-btn vent-power ${info.on ? 'is-running' : ''}`}
                    disabled={status.na}
                    onClick={() => ctl.setCap(device, 'onoff', !info.on)}
                >
                    <Power size={18} /> {info.on ? 'Slå av' : 'Slå på'}
                </button>
            </div>

            {presets.length > 0 && (
                <Group label="Luftretning">
                    <div className="vent-dirs">
                        {presets.map(p => (
                            <button key={p} type="button" className={p === info.preset ? 'is-on' : ''} onClick={() => ctl.setCap(device, 'vent_preset', p)}>
                                <DirectionIcon preset={p} />
                                {ventPresetLabel(p)}
                                {VENT_PRESET_HINTS[p] && <small>{VENT_PRESET_HINTS[p]}</small>}
                            </button>
                        ))}
                    </div>
                </Group>
            )}

            {has('vent_boost') && (
                <Group label="Boost">
                    <button type="button" className={`climate-wide-btn ${info.boost ? 'vent-boost-on' : ''}`} onClick={() => ctl.setCap(device, 'vent_boost', !info.boost)}>
                        <Rocket size={18} /> {info.boost ? 'Boost er på – trykk for å slå av' : 'Start boost'}
                    </button>
                </Group>
            )}

            {has('vent_co2_control') && (
                <Group label="CO₂-styring">
                    <div className="climate-toggles">
                        <button type="button" className={co2Control ? 'is-on' : ''} onClick={() => ctl.setCap(device, 'vent_co2_control', !co2Control)}>
                            Øk luftmengden når CO₂ går over grensen
                            <span className="climate-switch" />
                        </button>
                        {limit != null && (
                            <div className={`vent-scale ${co2Control ? '' : 'is-off'}`}>
                                <div className="vent-track">
                                    {info.co2 != null && <span className="vent-now" style={{ left: scalePos(info.co2) }}><em>Nå {Math.round(info.co2)}</em></span>}
                                    <span className="vent-limit" style={{ left: scalePos(limit) }}><em>Grense {limit}</em></span>
                                </div>
                                <div className="vent-limit-row">
                                    <span>Grense</span>
                                    <div className="vent-mini">
                                        <button type="button" disabled={limit <= limitMin} onClick={() => stepLimit(-1)} aria-label="Lavere grense">−</button>
                                        <b className={limitDraft != null ? 'is-pending' : ''}>{limit} ppm</b>
                                        <button type="button" disabled={limit >= limitMax} onClick={() => stepLimit(1)} aria-label="Høyere grense">+</button>
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                </Group>
            )}

            {timerOptions.length > 0 && (
                <Group label="Slå av etter">
                    <div className="climate-chips">
                        {timerOptions.map(o => (
                            <button key={o} type="button" className={o === timer ? 'is-on' : ''} onClick={() => ctl.setCap(device, 'vent_timer', o)}>
                                {timerLabel(o)}
                            </button>
                        ))}
                    </div>
                    <div className="climate-tiny">
                        {info.remaining != null ? `Slår seg av om ${formatMinutes(info.remaining)}.` : 'Går til den slås av.'}
                    </div>
                </Group>
            )}

            {extra.length > 0 && (
                <Group label="Ekstra">
                    <div className="climate-toggles">
                        {extra.map(capId => {
                            const on = !!ctl.capOf(device, capId);
                            return (
                                <button key={capId} type="button" className={on ? 'is-on' : ''} onClick={() => ctl.setCap(device, capId, !on)}>
                                    {caps[capId]?.title || capId.split('.')[1]}
                                    <span className="climate-switch" />
                                </button>
                            );
                        })}
                    </div>
                </Group>
            )}

            {history}

            {(has('alarm_filter') || has('alarm_problem')) && (
                <Group label="Status">
                    <div className="climate-stats">
                        {has('alarm_filter') && <div><span>Filter</span><b className={info.filterAlarm ? 'vent-warn' : ''}>{info.filterAlarm ? 'Bør byttes' : 'OK'}</b></div>}
                        {has('alarm_problem') && <div><span>Feil</span><b className={info.problem ? 'vent-warn' : ''}>{info.problem ? 'Meldt' : 'Ingen'}</b></div>}
                    </div>
                </Group>
            )}
        </div>
    );
}
