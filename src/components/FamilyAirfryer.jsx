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
 * Utsatt start: status `delayed_start`, nedtellingen står i `sensor.*_delayed_start_remaining`.
 * Skuffen ute mens den steker: statusen blir stående på `cooking`, `binary_sensor.*_basket` sier fra.
 *
 * Pause: status `paused` (airfryerens konfig fikk den 4/12-2026). Fortsett = Start-knappen;
 * et nytt trykk på Pause setter den bare i gang i noen sekunder.
 */

const SEND_DELAY_MS = 800;       // samlet sending etter siste trykk
const HOLD_MS = 10000;           // vår verdi vises til HA bekrefter, høyst så lenge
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
  const paused = status === 'paused';
  const cooking = status === 'cooking';
  const delayed = status === 'delayed_start';
  // Medgått tid: airfryerens egen teller, eller tiden siden den begynte å steke når telleren
  // står på 0 (den største av dem – vår egen starter på nytt etter en pause)
  const since = Date.parse(statusE.last_changed);
  const sinceMin = Number.isFinite(since) ? Math.max(0, Math.round((now - since) / 60000)) : 0;
  return {
    now,
    status,
    cooking,
    paused,
    delayed,
    delayMinutes: delayed ? num(ent(AIRFRYER.delayRemaining)) : null,
    // Skuffen ute mens den steker: statusen står fortsatt på «cooking»
    basketOut: (cooking || paused) && ent(AIRFRYER.basket)?.state === 'on',
    active: cooking || paused,
    visible: cooking || paused || delayed,
    minutes,
    target: num(tempE),
    current: num(ent(AIRFRYER.temperature)),
    elapsed: cooking ? Math.max(num(ent(AIRFRYER.elapsed)) || 0, sinceMin) : null,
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
  if (fryer.minutes != null) parts.push(fryer.delayed ? formatMinutes(fryer.minutes) : `${formatMinutes(fryer.minutes)} igjen`);
  let what = 'steker';
  if (fryer.delayed) what = fryer.delayMinutes != null ? `starter om ${formatMinutes(fryer.delayMinutes)}` : 'venter på utsatt start';
  else if (fryer.basketOut) what = '– skuffen er ute';
  else if (fryer.paused) what = 'er på pause';
  return (
    <button type="button" className="fp-fryer-item" onClick={onOpen} data-testid="fp-fryer-item">
      <AirfryerIcon size={22} />
      <span className="fp-appliance-banner-name">Airfryeren {what}</span>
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

  // Trykket her vises straks; etter noen sekunder gjelder det HA viser
  const [override, setOverride] = useState(null); // { paused, at }
  const paused = fryer.active
    && (override && fryer.now - override.at < PAUSE_OVERRIDE_MS ? override.paused : fryer.paused);
  const togglePause = () => {
    press(paused ? AIRFRYER.start : AIRFRYER.pause).catch(fail);
    setOverride({ paused: !paused, at: Date.now() });
  };

  const { tempMin, tempMax, tempStep, timeMax } = fryer;
  const stepTemp = (d) => temp.set(clamp((temp.value ?? tempMin) + d, tempMin, tempMax));
  const stepTime = (d) => time.set(clamp((time.value ?? 0) + d, 1, timeMax));

  let statusText = STATUS_TEXT[fryer.status] || 'Ikke tilgjengelig';
  if (fryer.delayed && fryer.delayMinutes != null) statusText = `Starter om ${formatMinutes(fryer.delayMinutes)}`;
  else if (fryer.basketOut) statusText = 'Skuffen er ute';
  else if (paused) statusText = 'På pause';
  const startAt = fryer.delayed && fryer.delayMinutes != null ? fryer.now + fryer.delayMinutes * 60000 : null;
  const running = fryer.active && !paused && time.value != null;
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
              <span className="fp-fryer-remaining">{formatMinutes(time.value)}{fryer.delayed ? ' steketid' : ' igjen'}</span>
              {running && <span className="fp-fryer-done">ferdig ca. {clock(fryer.now + time.value * 60000)}</span>}
              {startAt != null && (
                <span className="fp-fryer-done">starter ca. {clock(startAt)} · ferdig ca. {clock(startAt + time.value * 60000)}</span>
              )}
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
            <div className="fp-fryer-card-label">{fryer.delayed ? 'Steketid' : 'Tid igjen'}</div>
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
            disabled={!fryer.active} data-testid="fp-fryer-pause"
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
