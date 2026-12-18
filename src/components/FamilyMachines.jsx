import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X, Check, Info, TriangleAlert, WashingMachine, Utensils, Waves, Droplet, ShowerHead, RotateCw, Wind,
  Thermometer, Bubbles, Flower2, Zap,
} from 'lucide-react';
import { hassAPI } from '../services/hass-api';
import { readWasher, readDishwasher, cycleFromHistory, stepStates } from '../services/machine-cycle';

/**
 * Vaskemaskinen og oppvaskmaskinen på familiesiden: linja i apparat-banneret er en knapp som
 * åpner et vindu med detaljer om kjøringen – hvor langt den er kommet, program og innstillinger.
 * Bare visning; maskinene styres ikke herfra.
 *
 * Tallene leses rett fra hassAPI.entities (se services/machine-cycle.js); banneret tegnes på
 * nytt hver gang enhetene i huset endres. Når hvert trinn startet, hentes fra HA-historikken
 * til fase-entiteten idet vinduet åpnes og hver gang fasen skifter.
 */

const HISTORY_HOURS = 12;
const FINISHED_SHOWN_MS = 30 * 60000; // kjøringen som ble ferdig mens vinduet sto åpent

const MACHINE_ICONS = { washer: WashingMachine, dishwasher: Utensils };
const STEP_ICONS = { wash: Waves, prewash: Droplet, mainwash: Waves, rinse: ShowerHead, spin: RotateCw, dry: Wind };
const SETTING_ICONS = {
  temp: Thermometer, spin: RotateCw, rinse: ShowerHead, drying: Wind, detergent: Bubbles, softener: Flower2,
  energy: Zap, water: Droplet,
};
// Myk bindestrek: lange ord får dele seg på smale skjermer
const STEP_LABELS = { Sentrifugering: 'Sentri­fugering' };

const getEntity = (id) => (id ? hassAPI.entities?.[id] : undefined);
const clock = (ms) => new Date(ms).toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' });
const formatMinutes = (min) => {
  const m = Math.round(min);
  const h = Math.floor(m / 60);
  return h > 0 ? `${h} t ${m % 60} min` : `${m} min`;
};

/** Maskinen slik vinduet viser den (kind: 'washer' | 'dishwasher'), med klokka den ble lest. */
const readMachine = (kind, device, devices, now = Date.now()) => ({
  ...(kind === 'washer' ? readWasher(device, getEntity) : readDishwasher(device, getEntity, devices)),
  now,
});

/** Fasens historikk siste timer: [{ state, at }] eldst først, null til den er hentet. */
function usePhaseHistory(entityId, changedAt) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    if (!entityId) return undefined;
    let cancelled = false;
    hassAPI.getHistory(entityId, new Date(Date.now() - HISTORY_HOURS * 3600000))
      .then((res) => {
        const list = (res?.[entityId] || [])
          .map(p => ({
            state: String(p.s ?? p.state ?? ''),
            at: Math.round((p.lc ?? p.lu ?? 0) * 1000) || Date.parse(p.last_changed || p.last_updated || '') || 0,
          }))
          .filter(r => r.at > 0)
          .sort((a, b) => a.at - b.at);
        if (!cancelled) setRows(list);
      })
      .catch(() => { /* uten historikk vises trinnene uten klokkeslett */ });
    return () => { cancelled = true; };
  }, [entityId, changedAt]);
  return rows;
}

/** Linja i apparat-banneret – en knapp som åpner vinduet. */
export function MachineBannerItem({ kind, icon, name, statusText, remaining, onOpen }) {
  const Icon = icon;
  return (
    <button type="button" className="fp-fryer-item fp-mach-item" onClick={onOpen} data-testid="fp-mach-item" data-kind={kind}>
      <Icon size={20} style={{ flexShrink: 0 }} />
      <span className="fp-appliance-banner-name">{name} {statusText}</span>
      {remaining && <span className="fp-appliance-banner-time">{remaining}</span>}
      <span className="fp-fryer-adjust"><Info size={16} /> Detaljer</span>
    </button>
  );
}

// Nivå som stigende barer
const LevelBars = ({ level, max }) => (
  <div className="fp-mach-bars" aria-hidden="true">
    {Array.from({ length: max }, (_, i) => (
      <span key={i} className={i < level ? 'is-on' : ''} style={{ height: `${35 + (65 * (i + 1)) / max}%` }} />
    ))}
  </div>
);

function SettingCard({ item }) {
  const Icon = SETTING_ICONS[item.key];
  return (
    <div className={`fp-mach-card${item.level === 0 ? ' is-off' : ''}`} data-setting={item.key}>
      <div className="fp-mach-card-label">{Icon && <Icon size={20} />}{item.label}</div>
      <div className="fp-mach-card-row">
        <div className="fp-mach-card-value">
          {item.value}{item.unit && <span className="fp-mach-unit">{item.unit}</span>}
        </div>
        <LevelBars level={item.level} max={item.max} />
      </div>
    </div>
  );
}

// Trinnene i kjøringen: gjort (hake + klokkeslett), pågår, gjenstår, eller ikke med i denne kjøringen
function CycleSteps({ steps }) {
  return (
    <ol className="fp-mach-steps" data-testid="fp-mach-steps">
      {steps.map((s) => {
        const Icon = s.state === 'done' ? Check : STEP_ICONS[s.key];
        let note = '';
        if (s.at) note = clock(s.at);
        else if (s.state === 'current') note = 'nå';
        else if (s.state === 'skipped') note = 'ikke med';
        return (
          <li key={s.key} className={`fp-mach-step is-${s.state}`} data-step={s.key} data-state={s.state}>
            <span className="fp-mach-step-dot"><Icon size={24} strokeWidth={s.state === 'done' ? 3 : 2} /></span>
            <span className="fp-mach-step-label">{STEP_LABELS[s.label] || s.label}</span>
            <span className="fp-mach-step-time">{note}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** Vinduet: tid igjen, trinnene i kjøringen, program og innstillinger. */
export function MachinePopup({ kind, device, devices, onClose }) {
  const view = readMachine(kind, device, devices);
  const { now } = view;
  const rows = usePhaseHistory(view.phaseEntityId, view.phaseChangedAt);

  // Historikken ligger noen sekunder etter – fasen akkurat nå legges på til slutt
  const live = getEntity(view.phaseEntityId);
  const timeline = rows && live && view.phaseChangedAt && (!rows.length || rows[rows.length - 1].at < view.phaseChangedAt)
    ? [...rows, { state: String(live.state), at: view.phaseChangedAt }]
    : rows;
  const found = timeline ? cycleFromHistory(timeline, view) : null;
  // Uten kontakt med maskinen vises kjøringen slik den sist var kjent
  const running = view.active || (view.offline && !!found && found.endedAt == null);
  let cycle = null;
  if (found && running && found.endedAt == null) cycle = found;
  else if (found && !running && found.endedAt != null && now - found.endedAt < FINISHED_SHOWN_MS) cycle = found;

  const currentStep = view.active ? view.currentStep : (running && cycle?.lastStep) || null;
  const steps = stepStates(view.stepsFor(cycle), currentStep, cycle, !running && !view.offline);
  const Icon = MACHINE_ICONS[kind];

  // Den store linja: tid igjen, eller at den er ferdig
  let main = null;
  let side = null;
  let progress = null;
  if (view.offline) {
    main = null;
  } else if (!view.active) {
    main = 'Ferdig';
    if (cycle?.endedAt) side = `kl. ${clock(cycle.endedAt)}`;
  } else if (view.washDone) {
    main = 'Vasken er ferdig';
    side = 'døra er åpnet for tørking';
    progress = 100;
  } else if (view.remaining != null) {
    main = `${view.approx ? '≈ ' : ''}${formatMinutes(view.remaining)} igjen`;
    side = `ferdig ca. ${clock(now + view.remaining * 60000)}`;
    if (cycle) {
      const elapsed = Math.max(0, now - cycle.startedAt);
      progress = Math.round((elapsed / (elapsed + view.remaining * 60000)) * 100);
    }
  }
  const started = cycle ? `Startet ${clock(cycle.startedAt)}` : '';

  return createPortal(
    <div className="fp-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="fp-fryer-popup fp-mach-popup" data-testid="fp-mach-popup" data-kind={kind} role="dialog" aria-label={view.title}>
        <div className="fp-fryer-head">
          <span className="fp-fryer-head-icon"><Icon size={48} strokeWidth={1.6} /></span>
          <div className="fp-fryer-head-text">
            <div className="fp-fryer-title">{view.title}</div>
            <div className="fp-fryer-status" data-testid="fp-mach-status">{view.statusText}</div>
          </div>
          <button type="button" className="fp-fryer-close" onClick={onClose} aria-label="Lukk"><X size={24} /></button>
        </div>

        {main && (
          <div className="fp-fryer-progress" data-testid="fp-mach-time">
            <div className="fp-fryer-progress-row">
              <span className="fp-fryer-remaining">{main}</span>
              {side && <span className="fp-fryer-done">{side}</span>}
            </div>
            {progress != null && (
              <div className="fp-fryer-bar"><div style={{ width: `${progress}%` }} /></div>
            )}
          </div>
        )}

        <CycleSteps steps={steps} />

        {(view.program || view.settings.length > 0) && (
          <div className="fp-mach-grid">
            {view.program && (
              <div className="fp-mach-card fp-mach-card--program" data-setting="program">
                <div className="fp-mach-card-label">Program</div>
                <div className="fp-mach-card-row">
                  <div className="fp-mach-card-value">{view.program}</div>
                  {view.programNote && <div className="fp-mach-card-note">{view.programNote}</div>}
                </div>
                {kind === 'dishwasher' && (
                  <div className="fp-mach-options" data-testid="fp-mach-options">
                    {view.options.length > 0
                      ? view.options.map(o => <span key={o.key}>+ {o.label}</span>)
                      : <span className="is-none">Ingen tilvalg</span>}
                  </div>
                )}
              </div>
            )}
            {view.settings.map(item => <SettingCard key={item.key} item={item} />)}
          </div>
        )}

        {view.warnings.length > 0 && (
          <div className="fp-mach-warnings" data-testid="fp-mach-warnings">
            {view.warnings.map(w => (
              <div key={w.key} className={`fp-mach-warn${w.tone === 'error' ? ' is-error' : ''}`}>
                <TriangleAlert size={22} />{w.text}
              </div>
            ))}
          </div>
        )}

        <div className="fp-fryer-foot">
          <div className="fp-fryer-note" data-testid="fp-mach-started">{started}</div>
          <button type="button" className="fp-fryer-ok" onClick={onClose}>Lukk</button>
        </div>
      </div>
    </div>,
    document.body
  );
}
