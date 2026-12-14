import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { CheckboxRow } from '../SettingsControls';
import {
    defaultSensorName, floorSensorsOf, formatTemp, keyOf, kindOf, ownSensorLabel, roomReadingsOf, sensorTitle, suggestedRoomSensors,
} from '../../services/climate';

const temp = (v) => (v != null ? `${formatTemp(v)}°` : '–');

// «Sensorer i rommet» for én varmepumpe / ett varmegulv i Enheter-fanen på klimasiden:
// legg til rommets andre temperatursensorer, gi dem navn, velg hvilken som fremheves på kortet
// og (varmepumper) hva pumpa styrer etter. Lagres som settings.roomSensors[keyOf(enhet)],
// se roomReadingsOf i services/climate.js. onChange(null) = ingen sensorer igjen.
export default function RoomSensorsSettings({ device, devices, tempSensors, settings, onChange }) {
    const cfg = settings.roomSensors?.[keyOf(device)] || {};
    const sensors = cfg.sensors || [];
    const kind = kindOf(device);
    const fs = kind === 'floor' ? floorSensorsOf(device, devices) : null;
    const readings = roomReadingsOf(device, devices, settings, fs);
    const suggestions = suggestedRoomSensors(devices, device, settings);
    const unused = tempSensors.filter(t => !sensors.some(s => s.id === t.entityId));
    const hasFollowMe = device.capabilitiesObj?.['measure_temperature.follow_me'] !== undefined;

    const save = (patch) => {
        const next = { ...cfg, ...patch };
        onChange(next.sensors?.length ? next : null);
    };
    // Navn som er opptatt: sensorene som er lagt til og enhetens egne («Gulv»/«Rom» eller «Pumpe»)
    const taken = [...sensors.map(s => s.name), ...(fs ? fs.sensors.map(s => s.label) : [cfg.ownName || ownSensorLabel(device)])];
    const add = (sensor) => save({
        sensors: [...sensors, { id: sensor.entityId, name: defaultSensorName(sensor, device, taken) }],
    });
    const update = (id, patch) => save({ sensors: sensors.map(s => (s.id === id ? { ...s, ...patch } : s)) });
    const remove = (id) => save({
        sensors: sensors.filter(s => s.id !== id),
        primary: cfg.primary === id ? '' : cfg.primary,
        control: cfg.control === id ? '' : cfg.control,
    });

    const own = readings?.own[0];
    const ownText = fs ? 'termostatens føler i bruk' : (own?.label || ownSensorLabel(device));

    return (
        <div className="climate-rset">
            <div className="climate-rset-title">Sensorer i rommet</div>

            {readings && (
                <>
                    {/* Enhetens egen måling */}
                    <div className="climate-rset-row">
                        {fs ? (
                            <span className="climate-rset-fixed">{fs.sensors.map(s => `${s.label} ${temp(s.temp)}`).join(' · ')}</span>
                        ) : (
                            <>
                                <input
                                    type="text"
                                    value={cfg.ownName || ''}
                                    placeholder={ownSensorLabel(device)}
                                    aria-label="Navn på enhetens egen måling"
                                    onChange={(e) => save({ ownName: e.target.value })}
                                />
                                <b>{own.mirror ? '–' : temp(own.temp)}</b>
                            </>
                        )}
                        <CheckboxRow
                            label="På kortet"
                            checked={!own.mirror && (readings.own.some(o => o.primary) || cfg.ownCard !== false)}
                            disabled={own.mirror || readings.own.some(o => o.primary)}
                            onChange={(checked) => save({ ownCard: checked })}
                        />
                        <small>
                            {own.mirror
                                ? `Samme måling som ${readings.inUse.label} (Follow Me) – vises ikke for seg`
                                : fs ? 'Termostatens egne følere' : kind === 'hp' ? 'Varmepumpens egen føler i innedelen' : 'Termostatens egen føler'}
                        </small>
                    </div>

                    {readings.extras.map(r => (
                        <div key={r.key} className="climate-rset-row">
                            <input
                                type="text"
                                value={sensors.find(s => s.id === r.key)?.name || ''}
                                placeholder={r.label}
                                aria-label={`Navn på ${r.source}`}
                                onChange={(e) => update(r.key, { name: e.target.value })}
                            />
                            <b>{temp(r.temp)}</b>
                            <CheckboxRow
                                label="På kortet"
                                checked={!!r.primary || r.card}
                                disabled={!!r.primary}
                                onChange={(checked) => update(r.key, { card: checked })}
                            />
                            <button type="button" className="icon-btn" onClick={() => remove(r.key)} title="Fjern sensoren"><Trash2 size={16} /></button>
                            <small>{r.temp == null ? 'Ingen måling akkurat nå · ' : ''}{r.source} · {r.key}</small>
                        </div>
                    ))}

                    <select
                        className="select-input"
                        value={cfg.primary || sensors[0].id}
                        onChange={(e) => save({ primary: e.target.value })}
                        title="Målingen som står først og i hvit skrift på kortet"
                    >
                        {readings.extras.map(r => <option key={r.key} value={r.key}>Fremhevet på kortet: {r.label}</option>)}
                        {/* Følger pumpa en sensor, er dens egen måling den samme – da er det ikke noe å velge */}
                        {!own.mirror && <option value="own">Fremhevet på kortet: {ownText}</option>}
                    </select>

                    {kind === 'hp' && !fs && (
                        <select
                            className="select-input"
                            value={cfg.control || ''}
                            onChange={(e) => save({ control: e.target.value })}
                            title="Målingen varmepumpa regulerer mot. Velg sensoren når pumpa får romtemperaturen tilsendt (Follow Me)."
                        >
                            <option value="">{hasFollowMe ? 'Styrer etter: automatisk (Follow Me-temperaturen i HA)' : 'Styrer etter: pumpas egen føler'}</option>
                            {hasFollowMe && <option value="own">Styrer etter: pumpas egen føler</option>}
                            {readings.extras.map(r => <option key={r.key} value={r.key}>Styrer etter: {r.label} (Follow Me)</option>)}
                        </select>
                    )}
                </>
            )}

            {suggestions.map(sensor => (
                <div key={sensor.entityId} className="climate-rset-suggest">
                    <span>I samme rom: <b>{sensorTitle(sensor)}</b> · {temp(sensor.capabilitiesObj?.measure_temperature?.value)}</span>
                    <button type="button" className="btn btn-secondary" onClick={() => add(sensor)}><Plus size={14} /> Legg til</button>
                </div>
            ))}

            <select
                className="select-input"
                value=""
                onChange={(e) => { const sensor = unused.find(t => t.entityId === e.target.value); if (sensor) add(sensor); }}
                title="Vis en annen temperatursensor sammen med denne enheten"
            >
                <option value="">Legg til sensor …</option>
                {unused.map(t => (
                    <option key={t.entityId} value={t.entityId}>{t.zoneName ? `[${t.zoneName}] ` : ''}{sensorTitle(t)} ({t.entityId})</option>
                ))}
            </select>

            {readings && (
                <p className="hint">
                    Den fremhevede står først og i hvit skrift på kortet. Prikken viser hva enheten styrer etter.
                </p>
            )}
        </div>
    );
}
