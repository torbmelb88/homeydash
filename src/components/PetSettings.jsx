import React from 'react';
import { ShowOptionsGroup } from './SettingsControls';
import { DEFAULT_PET_SETTINGS, isPetFeeder, isPetFountain, petKey, fountainState, findPetDevice } from '../services/pet';

// Innstillinger for katteflisen. Skriver til tile.settings via onChange(partial).
// Enhetene nøkles på entity-id (petKey), så valget overlever at HA gir enheten ny device-id.

const EXPANDED_OPTIONS = [
    { key: 'showTimeline', label: 'Dagens matinger på en tidslinje', def: true },
    { key: 'showPumpButton', label: 'Av/på-knapp for pumpa i fontenen', def: true },
    { key: 'showMaintenance', label: 'Filter og rengjøring av pumpa', def: true },
    { key: 'showExtras', label: 'Indikatorlys og lyd ved mating', def: true },
];

const DeviceSelect = ({ id, label, value, devices, onChange }) => (
    <div className="form-group">
        <label htmlFor={id}>{label}</label>
        <select id={id} className="select-input" value={value || ''} onChange={(e) => onChange(e.target.value)} style={{ width: '100%' }}>
            <option value="">Finn selv{devices.length === 1 ? ` (${devices[0].name})` : ''}</option>
            {devices.map(d => (
                <option key={d.id} value={petKey(d)}>
                    {d.zoneName ? `[${d.zoneName}] ` : ''}{d.name} ({petKey(d)})
                </option>
            ))}
            <option value="none">Ikke vis</option>
        </select>
    </div>
);

const PetSettings = ({ devices, settings, onChange }) => {
    const cfg = { ...DEFAULT_PET_SETTINGS, ...(settings || {}) };
    const byName = (a, b) => (a.zoneName || 'Ø').localeCompare(b.zoneName || 'Ø', 'nb') || a.name.localeCompare(b.name, 'nb');
    const feeders = devices.filter(isPetFeeder).sort(byName);
    const fountains = devices.filter(isPetFountain).sort(byName);
    const fountain = findPetDevice(devices, cfg.fountainId, isPetFountain);
    const level = fountainState(fountain)?.level;

    const numberStyle = { width: 90 };

    return (
        <div>
            <DeviceSelect id="petFeederSelect" label="Kattemater" value={cfg.feederId} devices={feeders}
                onChange={(v) => onChange({ feederId: v })} />
            <DeviceSelect id="petFountainSelect" label="Kattefontene" value={cfg.fountainId} devices={fountains}
                onChange={(v) => onChange({ fountainId: v })} />

            <div className="form-group">
                <label htmlFor="petDefaultPortions">Porsjoner som foreslås ved «Gi mat»</label>
                <input
                    id="petDefaultPortions" type="number" min={1} max={20} step={1} className="select-input" style={numberStyle}
                    value={cfg.defaultPortions}
                    onChange={(e) => onChange({ defaultPortions: Math.max(1, Math.min(20, parseInt(e.target.value, 10) || 1)) })}
                />
                <p className="hint">Antallet kan endres med −/+ før maten gis. Ingenting sendes til materen før du har bekreftet.</p>
            </div>

            <div className="form-group">
                <label htmlFor="petWaterLow">Lite vann når fontenen melder nivå</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span>≤</span>
                    <input
                        id="petWaterLow" type="number" min={0} step={1} className="select-input" style={numberStyle}
                        value={cfg.waterLowLevel}
                        onChange={(e) => onChange({ waterLowLevel: Math.max(0, parseInt(e.target.value, 10) || 0) })}
                    />
                </div>
                <p className="hint">
                    {level != null ? `Fontenen melder nå nivå ${level}. ` : ''}
                    Fontenen oppgir vannivået som et tall uten forklaring. Øk tallet hvis flisen sier «Nok vann» når den er nesten tom.
                </p>
            </div>

            <ShowOptionsGroup
                title="Utvidet visning"
                options={EXPANDED_OPTIONS}
                values={cfg}
                onChange={(key, checked) => onChange({ [key]: checked })}
            />
        </div>
    );
};

export default PetSettings;
