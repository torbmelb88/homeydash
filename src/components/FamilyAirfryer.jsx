import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X, SlidersHorizontal } from 'lucide-react';
import { hassAPI } from '../services/hass-api';
import { haId, AIRFRYER } from '../services/ha-entities';

/**
 * Airfryeren på familiesiden: en trykkbar linje i apparat-banneret mens den steker, og et
 * vindu der tid og temperatur kan justeres.
 *
 * Leser entitetene rett fra hassAPI.entities (holdes fersk av websocketen); banneret tegnes
 * på nytt hver gang enhetene i huset endres.
 *
 * Tiden: `number.*_cooking_time` teller selv ned hvert minutt mens airfryeren steker, så
 * tallet er gjenstående tid, og det er det som justeres her.
 *
 * Pause: statussensoren har ingen pause-tilstand (standby/cooking/done/door_open). «På pause»
 * utledes derfor av at Pause-knappen i HA er trykket etter Start-knappen, at det er tid igjen
 * og at airfryeren ikke steker. Det fanger bare pause fra dashbordet/HA, og gis opp etter en
 * halvtime.
 */

const SEND_DELAY_MS = 800;       // samlet sending etter siste trykk
const HOLD_MS = 10000;           // vår verdi vises til HA bekrefter, høyst så lenge
const PAUSE_HOLD_MS = 30 * 60000;
const TEMP_CHIPS = [160, 180, 200];
const TIME_CHIPS = [2, 5, 10];

const STATUS_TEXT = {
  cooking: 'Steker',
  done: 'Ferdig',
  standby: 'Står klar',
  door_open: 'Skuffen er åpen',
};

const ent = (id) => hassAPI.entities?.[haId(id)];
const num = (e) => {
  const v = parseFloat(e?.state);
  return Number.isFinite(v) ? v : null;
};
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const clock = (ms) => new Date(ms).toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' });

const formatMinutes = (min) => {
  const m = Math.round(min);
  const h = Math.floor(m / 60);
  return h > 0 ? `${h} t ${m % 60} min` : `${m} min`;
};

/** Airfryerens tilstand, eller null når den ikke finnes i HA. `visible` = skal stå i banneret. */
export function readAirfryer(now = Date.now()) {
  const statusE = ent(AIRFRYER.status);
  if (!statusE) return null;
  const timeE = ent(AIRFRYER.timeLeft);
  const tempE = ent(AIRFRYER.targetTemperature);
  const status = statusE.state;
  const minutes = num(timeE);
  const cooking = status === 'cooking';
  const pausedAt = Date.parse(ent(AIRFRYER.pause)?.state);
  const startedAt = Date.parse(ent(AIRFRYER.start)?.state) || 0;
  const paused = !cooking && (status === 'standby' || status === 'door_open') && minutes > 0
    && pausedAt > startedAt && now - pausedAt < PAUSE_HOLD_MS;
  const since = Date.parse(statusE.last_changed);
  return {
    now,
    status,
    cooking,
    paused,
    visible: cooking || paused,
    minutes,
    target: num(tempE),
    current: num(ent(AIRFRYER.temperature)),
    elapsed: cooking && Number.isFinite(since) ? Math.max(0, Math.round((now - since) / 60000)) : null,
    tempMin: tempE?.attributes?.min ?? 40,
    tempMax: tempE?.attributes?.max ?? 220,
    tempStep: tempE?.attributes?.step ?? 5,
    timeMax: timeE?.attributes?.max ?? 540,
  };
}

const press = (id) => hassAPI.callService('button', 'press', haId(id));
const setNumber = (id, value) => hassAPI.callService('number', 'set_value', haId(id), { value: String(value) });

/**
 * Tall som justeres med knapper: vises straks, sendes 800 ms etter siste trykk, og holdes til
 * HA melder samme verdi (høyst 10 s). Lukkes vinduet før sendingen, sendes verdien med en gang.
 */
function useAdjustable(actual, send) {
  const [draft, setDraft] = useState(null); // { value, sentAt }
  const pending = useRef(null);             // { value, timer } – ikke sendt ennå
  const sendRef = useRef(send);
  useEffect(() => { sendRef.current = send; });

  const flush = () => {
    const p = pending.current;
    if (!p) return;
    clearTimeout(p.timer);
    pending.current = null;
    sendRef.current(p.value);
    setDraft({ value: p.value, sentAt: Date.now() });
  };

  const set = (value) => {
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = { value, timer: setTimeout(flush, SEND_DELAY_MS) };
    setDraft({ value, sentAt: null });
  };

  // Sendt verdi slippes etter HOLD_MS (HA har da bekreftet, eller kommandoen nådde ikke fram)
  useEffect(() => {
    if (!draft?.sentAt) return undefined;
    const t = setTimeout(() => setDraft(null), HOLD_MS);
    return () => clearTimeout(t);
  }, [draft]);

  // Vinduet lukkes: send det som venter
  useEffect(() => () => {
    const p = pending.current;
    if (!p) return;
    clearTimeout(p.timer);
    sendRef.current(p.value);
  }, []);

  // HA har bekreftet: slipp vår verdi, så nedtellingen fra airfryeren vises videre
  if (draft?.sentAt && actual === draft.value) setDraft(null);

  return { value: draft ? draft.value : actual, pending: !!draft, set };
}

export function AirfryerIcon({ size = 24, strokeWidth = 2 }) {
  return (
    <svg
      aria-hidden="true" width={size} height={size * 28 / 26} viewBox="0 0 26 28" fill="none"
      stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round"
      style={{ flexShrink: 0 }}
    >
      <path d="M8 4c-1-1.2 1-1.8 0-3" /><path d="M13 4c-1-1.2 1-1.8 0-3" /><path d="M18 4c-1-1.2 1-1.8 0-3" />
      <path d="M5 8h16a2 2 0 0 1 2 2v13a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V10a2 2 0 0 1 2-2Z" />
      <path d="M3 15h20" /><path d="M10 20h6" /><circle cx="18.5" cy="11.5" r="1" />
    </svg>
  );
}

/** Linja i apparat-banneret – en knapp som åpner vinduet. */
export function AirfryerBannerItem({ fryer, onOpen }) {
  const parts = [];
  if (fryer.target != null) parts.push(`${fryer.target}°`);
  if (fryer.minutes != null) parts.push(`${formatMinutes(fryer.minutes)} igjen`);
  return (
    <button type="button" className="fp-fryer-item" onClick={onOpen} data-testid="fp-fryer-item">
      <AirfryerIcon size={22} />
      <span className="fp-appliance-banner-name">Airfryeren {fryer.paused ? 'er på pause' : 'steker'}</span>
      {parts.length > 0 && <span className="fp-appliance-banner-time">{parts.join(' · ')}</span>}
      <span className="fp-fryer-adjust"><SlidersHorizontal size={16} /> Juster</span>
    </button>
  );
}

/** Vinduet: tid igjen og temperatur med −/+ og hurtigvalg, pause/fortsett. */
export function AirfryerPopup({ fryer, onClose, onError }) {
  const fail = () => onError?.('Kunne ikke sende til airfryeren');
  const temp = useAdjustable(fryer.target, (v) => setNumber(AIRFRYER.targetTemperature, v).catch(fail));
  const time = useAdjustable(fryer.minutes, (v) => setNumber(AIRFRYER.timeLeft, v).catch(fail));

  // Pause trykket her: Fortsett skal virke selv om HA ikke viser pausen slik vi venter
  const [pausedHere, setPausedHere] = useState(false);
  const paused = !fryer.cooking && (fryer.paused || pausedHere);
  const togglePause = () => {
    press(paused ? AIRFRYER.start : AIRFRYER.pause).catch(fail);
    setPausedHere(!paused);
  };

  const { tempMin, tempMax, tempStep, timeMax } = fryer;
  const stepTemp = (d) => temp.set(clamp((temp.value ?? tempMin) + d, tempMin, tempMax));
  const stepTime = (d) => time.set(clamp((time.value ?? 0) + d, 1, timeMax));

  const statusText = paused ? 'På pause' : (STATUS_TEXT[fryer.status] || 'Ikke tilgjengelig');
  const running = fryer.cooking && time.value != null;
  const total = running ? (fryer.elapsed || 0) + time.value : 0;
  const progress = total > 0 ? Math.round(((fryer.elapsed || 0) / total) * 100) : 0;
  const tempPct = temp.value != null ? Math.round(((temp.value - tempMin) / (tempMax - tempMin)) * 100) : 0;

  return createPortal(
    <div className="fp-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="fp-fryer-popup" data-testid="fp-fryer-popup" role="dialog" aria-label="Airfryeren">
        <div className="fp-fryer-head">
          <span className="fp-fryer-head-icon"><AirfryerIcon size={48} strokeWidth={1.6} /></span>
          <div className="fp-fryer-head-text">
            <div className="fp-fryer-title">Airfryeren</div>
            <div className="fp-fryer-status" data-testid="fp-fryer-status">
              {statusText}{fryer.current != null && ` · ${Math.round(fryer.current)}° i kurven nå`}
            </div>
          </div>
          <button type="button" className="fp-fryer-close" onClick={onClose} aria-label="Lukk"><X size={24} /></button>
        </div>

        {time.value != null && (
          <div className="fp-fryer-progress">
            <div className="fp-fryer-progress-row">
              <span className="fp-fryer-remaining">{formatMinutes(time.value)} igjen</span>
              {running && <span className="fp-fryer-done">ferdig ca. {clock(fryer.now + time.value * 60000)}</span>}
            </div>
            {running && (
              <div className="fp-fryer-bar"><div style={{ width: `${progress}%` }} /></div>
            )}
          </div>
        )}

        <div className="fp-fryer-cards">
          <div className="fp-fryer-card" data-testid="fp-fryer-temp">
            <div className="fp-fryer-card-label">Temperatur</div>
            <div className="fp-fryer-stepper">
              <button type="button" aria-label={`Ned ${tempStep} grader`} onClick={() => stepTemp(-tempStep)} disabled={temp.value == null || temp.value <= tempMin}>−</button>
              <div className={`fp-fryer-value${temp.pending ? ' is-pending' : ''}`}>{temp.value != null ? `${temp.value}°` : '–'}</div>
              <button type="button" aria-label={`Opp ${tempStep} grader`} onClick={() => stepTemp(tempStep)} disabled={temp.value == null || temp.value >= tempMax}>+</button>
            </div>
            <div className="fp-fryer-scale">
              {tempMin}°
              <div className="fp-fryer-scale-bar"><div style={{ width: `${tempPct}%` }} /></div>
              {tempMax}°
            </div>
            <div className="fp-fryer-chips">
              {TEMP_CHIPS.map(t => (
                <button type="button" key={t} className={temp.value === t ? 'is-on' : ''} onClick={() => temp.set(t)}>{t}°</button>
              ))}
            </div>
          </div>

          <div className="fp-fryer-card" data-testid="fp-fryer-time">
            <div className="fp-fryer-card-label">Tid igjen</div>
            <div className="fp-fryer-stepper">
              <button type="button" aria-label="Ett minutt mindre" onClick={() => stepTime(-1)} disabled={time.value == null || time.value <= 1}>−</button>
              <div className={`fp-fryer-value${time.pending ? ' is-pending' : ''}`}>
                {time.value != null ? time.value : '–'}<span className="fp-fryer-unit">min</span>
              </div>
              <button type="button" aria-label="Ett minutt mer" onClick={() => stepTime(1)} disabled={time.value == null || time.value >= timeMax}>+</button>
            </div>
            <div className="fp-fryer-scale">
              {fryer.elapsed != null ? `${formatMinutes(fryer.elapsed)} er gått` : ' '}
            </div>
            <div className="fp-fryer-chips">
              {TIME_CHIPS.map(m => (
                <button type="button" key={m} onClick={() => stepTime(m)} disabled={time.value == null}>+{m}</button>
              ))}
            </div>
          </div>
        </div>

        <div className="fp-fryer-foot">
          <button
            type="button" className="fp-fryer-pause" onClick={togglePause}
            disabled={!fryer.cooking && !paused} data-testid="fp-fryer-pause"
          >
            {paused ? 'Fortsett' : 'Pause'}
          </button>
          <div className="fp-fryer-note">Endringer sendes til airfryeren et øyeblikk etter siste trykk.</div>
          <button type="button" className="fp-fryer-ok" onClick={onClose}>Ferdig</button>
        </div>
      </div>
    </div>,
    document.body
  );
}
