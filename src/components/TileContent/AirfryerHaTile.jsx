import React, { useState, useEffect } from 'react';
import { Lock, Play, Pause, AlertTriangle } from 'lucide-react';
import { useHomey } from '../../context/HomeyContext';
import useAdjustable from '../../hooks/useAdjustable';
import AirfryerIcon from '../icons/AirfryerIcon';
import DeviceImage from '../DeviceImage';

// Airfryer fra Home Assistant (tuya_local, composite `airfryer`). Den gamle AirFryerTile er
// Homey-utgaven. Samme regler som vinduet på familiesiden (FamilyAirfryer):
// - `fryer_time_left` teller selv ned mens den steker = gjenstående tid
// - Fortsett etter pause = Start-knappen
// - utsatt start: status `delayed_start` + `fryer_delay_remaining`
// - skuffen ute: statusen står på `cooking`, `fryer_basket_out` sier fra
// I tillegg: `fryer_app_control` av = airfryeren tar ikke imot kommandoer før appstyring er
// slått på fysisk på enheten. Da låses knappene og flisen sier fra.

const PAUSE_OVERRIDE_MS = 15000; // trykket her vises straks, til HA har fått det med seg
const TEMP_CHIPS = [160, 180, 200];
const TIME_CHIPS = [2, 5, 10];

const STATUS_TEXT = {
    cooking: 'Steker',
    paused: 'På pause',
    done: 'Ferdig',
    standby: 'Står klar',
    door_open: 'Skuffen er åpen',
    delayed_start: 'Utsatt start',
};

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const clock = (ms) => new Date(ms).toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' });
const formatMinutes = (min) => {
    const m = Math.round(min);
    const h = Math.floor(m / 60);
    return h > 0 ? `${h} t ${m % 60} min` : `${m} min`;
};

const AirfryerHaTile = ({ tile, device, expanded = false }) => {
    const { api } = useHomey();
    const cap = (id) => device.capabilitiesObj?.[id]?.value;
    const opts = (id) => device.capabilitiesOptions?.[id] || {};

    // Klokkeslettene («ferdig ca.») skal følge med selv om ingenting endres i HA
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const t = setInterval(() => setNow(Date.now()), 30000);
        return () => clearInterval(t);
    }, []);

    const status = cap('fryer_status');
    const available = !!status && status !== 'unavailable' && status !== 'unknown';
    const cooking = status === 'cooking';
    const delayed = status === 'delayed_start';
    const active = cooking || status === 'paused';
    // Appstyring må slås på fysisk på airfryeren før den tar imot noe herfra
    const locked = available && cap('fryer_app_control') === false;
    const canControl = available && !locked;

    const temp = useAdjustable(cap('target_temperature') ?? null, (v) => api.setCapability(device.id, 'target_temperature', v));
    const time = useAdjustable(cap('fryer_time_left') ?? null, (v) => api.setCapability(device.id, 'fryer_time_left', v));

    // Trykket her vises straks; etter noen sekunder gjelder det HA viser
    const [override, setOverride] = useState(null); // { paused, at }
    const paused = active
        && (override && now - override.at < PAUSE_OVERRIDE_MS ? override.paused : status === 'paused');
    const running = active && !paused;

    const basketOut = active && cap('fryer_basket_out') === true;
    const delayMinutes = delayed ? cap('fryer_delay_remaining') : null;
    const elapsed = cooking ? (cap('fryer_elapsed') || 0) : null;
    const current = cap('measure_temperature');

    let statusText = available ? (STATUS_TEXT[status] || status) : 'Ikke tilgjengelig';
    if (delayed && delayMinutes != null) statusText = `Starter om ${formatMinutes(delayMinutes)}`;
    else if (basketOut) statusText = 'Skuffen er ute';
    else if (paused) statusText = 'På pause';

    const tone = !available ? 'offline' : running ? 'cooking' : paused ? 'paused' : delayed ? 'delayed' : 'idle';
    const total = running && time.value != null ? (elapsed || 0) + time.value : 0;
    const progress = total > 0 ? Math.round(((elapsed || 0) / total) * 100) : 0;

    const badge = (size, slot) => (
        <div className="fry-badge" style={running ? { '--fry-progress': `${progress}%` } : undefined}>
            <DeviceImage
                device={device} tileSettings={tile.settings} slot={slot} plain size={size}
                fallback={<AirfryerIcon size={size * 0.62} strokeWidth={1.6} />}
            />
        </div>
    );

    if (!expanded) {
        return (
            <div className={`tile-content fry-tile is-${tone}`} data-testid="fry-tile">
                {badge(44, 'hero')}
                <div className="fry-status">{statusText}</div>
                <div className="fry-main">
                    <div className="fry-fig">
                        <span className="fry-num">{temp.value != null ? `${temp.value}°` : '–'}</span>
                        <span className="fry-cap">temperatur</span>
                    </div>
                    <div className="fry-fig">
                        <span className="fry-num">{time.value != null ? time.value : '–'}<small>min</small></span>
                        <span className="fry-cap">{active ? 'igjen' : 'steketid'}</span>
                    </div>
                </div>
                {locked && (
                    <div className="fry-lock" data-testid="fry-lock">
                        <Lock size={12} /> Slå på appstyring på airfryeren
                    </div>
                )}
            </div>
        );
    }

    const tempMin = opts('target_temperature').min ?? 40;
    const tempMax = opts('target_temperature').max ?? 220;
    const tempStep = opts('target_temperature').step ?? 5;
    const timeMax = opts('fryer_time_left').max ?? 540;
    const stepTemp = (d) => temp.set(clamp((temp.value ?? tempMin) + d, tempMin, tempMax));
    const stepTime = (d) => time.set(clamp((time.value ?? 0) + d, 1, timeMax));
    const tempPct = temp.value != null ? Math.round(((temp.value - tempMin) / (tempMax - tempMin)) * 100) : 0;
    const startAt = delayed && delayMinutes != null ? now + delayMinutes * 60000 : null;

    // Hovedknappen: Start når den står klar, Pause mens den steker, Fortsett (= Start) på pause
    const mainAction = running ? 'pause' : 'start';
    const mainLabel = running ? 'Pause' : paused ? 'Fortsett' : 'Start';
    const pressMain = () => {
        api.setCapability(device.id, mainAction === 'pause' ? 'fryer_pause' : 'fryer_start', true);
        if (active) setOverride({ paused: !paused, at: Date.now() });
    };

    return (
        <div className={`tile-content fry-expanded is-${tone}`} data-testid="fry-expanded" onClick={e => e.stopPropagation()}>
            <div className="fry-head">
                {badge(64, 'best')}
                <div className="fry-head-text">
                    <div className="fry-title">{tile.name || device.name}</div>
                    <div className="fry-head-status">
                        {statusText}{available && current != null && ` · ${Math.round(current)}° i kurven nå`}
                    </div>
                </div>
            </div>

            {locked && (
                <div className="fry-banner is-lock" data-testid="fry-lock">
                    <Lock size={20} />
                    <div>
                        <strong>Appstyring er av</strong>
                        <span>Slå på appstyring på selve airfryeren for å styre den herfra. Tallene under viser bare det den står på.</span>
                    </div>
                </div>
            )}
            {cap('alarm_problem') === true && (
                <div className="fry-banner is-warn">
                    <AlertTriangle size={20} />
                    <div><strong>Airfryeren melder en feil</strong><span>Se på displayet på enheten.</span></div>
                </div>
            )}

            {available && time.value != null && (
                <div className="fry-progress">
                    <div className="fry-progress-row">
                        <span className="fry-remaining">{formatMinutes(time.value)}{active ? ' igjen' : ' steketid'}</span>
                        {running && <span className="fry-done">ferdig ca. {clock(now + time.value * 60000)}</span>}
                        {startAt != null && (
                            <span className="fry-done">starter ca. {clock(startAt)} · ferdig ca. {clock(startAt + time.value * 60000)}</span>
                        )}
                    </div>
                    {running && <div className="fry-bar"><div style={{ width: `${progress}%` }} /></div>}
                </div>
            )}

            <div className="fry-cards">
                <div className="fry-card" data-testid="fry-temp">
                    <div className="fry-card-label">Temperatur</div>
                    <div className="fry-stepper">
                        <button type="button" aria-label={`Ned ${tempStep} grader`} onClick={() => stepTemp(-tempStep)} disabled={!canControl || temp.value == null || temp.value <= tempMin}>−</button>
                        <div className={`fry-value${temp.pending ? ' is-pending' : ''}`}>{temp.value != null ? `${temp.value}°` : '–'}</div>
                        <button type="button" aria-label={`Opp ${tempStep} grader`} onClick={() => stepTemp(tempStep)} disabled={!canControl || temp.value == null || temp.value >= tempMax}>+</button>
                    </div>
                    <div className="fry-scale">
                        {tempMin}°
                        <div className="fry-scale-bar"><div style={{ width: `${tempPct}%` }} /></div>
                        {tempMax}°
                    </div>
                    <div className="fry-chips">
                        {TEMP_CHIPS.map(t => (
                            <button type="button" key={t} className={temp.value === t ? 'is-on' : ''} onClick={() => temp.set(t)} disabled={!canControl}>{t}°</button>
                        ))}
                    </div>
                </div>

                <div className="fry-card" data-testid="fry-time">
                    <div className="fry-card-label">{active ? 'Tid igjen' : 'Steketid'}</div>
                    <div className="fry-stepper">
                        <button type="button" aria-label="Ett minutt mindre" onClick={() => stepTime(-1)} disabled={!canControl || time.value == null || time.value <= 1}>−</button>
                        <div className={`fry-value${time.pending ? ' is-pending' : ''}`}>
                            {time.value != null ? time.value : '–'}<small>min</small>
                        </div>
                        <button type="button" aria-label="Ett minutt mer" onClick={() => stepTime(1)} disabled={!canControl || time.value == null || time.value >= timeMax}>+</button>
                    </div>
                    <div className="fry-scale">{elapsed != null ? `${formatMinutes(elapsed)} er gått` : ' '}</div>
                    <div className="fry-chips">
                        {TIME_CHIPS.map(m => (
                            <button type="button" key={m} onClick={() => stepTime(m)} disabled={!canControl || time.value == null}>+{m}</button>
                        ))}
                    </div>
                </div>
            </div>

            <div className="fry-foot">
                <button type="button" className="fry-main-btn" onClick={pressMain} disabled={!canControl || delayed} data-testid="fry-main-btn">
                    {mainAction === 'pause' ? <Pause size={20} /> : <Play size={20} />} {mainLabel}
                </button>
                <div className="fry-note">
                    {locked ? 'Knappene er låst til appstyring er slått på.' : 'Endringer sendes til airfryeren et øyeblikk etter siste trykk.'}
                </div>
            </div>
        </div>
    );
};

export default AirfryerHaTile;
