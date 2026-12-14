import React from 'react';
import { Flame, Droplet, Power, Waves, WifiOff, ChevronRight, AlertTriangle, Fan } from 'lucide-react';
import TempStepper from '../TempStepper';
import { modeIcon } from './climateIcons';
import { climateStatus, co2Tone, formatMinutes, formatPower, formatTemp, keyOf, kindOf, limitsOf, powerCapOf, ventInfo } from '../../services/climate';
import { VentSpeed } from './VentDetail';
import { heatCardText, smartHeatView } from '../../services/smart-heat';
import DeviceImage from '../DeviceImage';

// Statusmerke: fylt + glød = jobber nå, ring = på men i ro, grått = av
export function ClimateBadge({ device, status, mode, large = false, imageChoice = '' }) {
    const kind = kindOf(device);
    const icon = status.na ? WifiOff
        : kind === 'wh' ? Droplet
        : kind === 'vent' ? Fan
        : status.off ? Power
        : kind === 'floor' ? Waves
        : modeIcon(mode);
    return (
        <DeviceImage
            device={device}
            tileSettings={{ heroImage: imageChoice }}
            slot="best"
            size={large ? 46 : 38}
            badge
            className={`climate-badge tone-${status.tone} ${status.active ? 'is-active' : ''} ${status.boost ? 'is-boost' : ''} ${large ? 'is-large' : ''}`}
            fallback={React.createElement(icon, { size: large ? 24 : 20, strokeWidth: 1.8 })}
        />
    );
}

// Ett kort på klimasiden. Venstre del (merke + navn) åpner utvidet visning; høyre del er
// −/+ (termostater), «Slå på» (av) eller fyllingsgrad + Boost (bereder).
export default function ClimateCard({ device, meter, lm, floorSensors: floorSensorsIn, roomReadings, name, ctl, settings, selected, onOpen }) {
    const kind = kindOf(device);
    const mode = ctl.capOf(device, 'thermostat_mode');
    const target = ctl.targetOf(device);
    const status = climateStatus(device, { mode, target, meter, capOf: ctl.capOf });
    const { min, max, step } = limitsOf(device, settings);
    const caps = device.capabilitiesObj || {};
    const vent = kind === 'vent' ? ventInfo(device, ctl.capOf) : null;
    const current = caps.measure_temperature?.value;
    const power = powerCapOf(device, meter)?.value;

    // Bereder med smartvarme-plan: «56,2° · ≈ 03:01» (mobil) / «56,2° → 70° · klar ≈ 03:01» (bred)
    const heatText = kind === 'wh' && settings.showSmartHeat !== false ? heatCardText(smartHeatView(device, lm)) : null;
    // Varmegulv: gulv- og romføler side om side, med den termostaten regulerer mot fremhevet
    const floorSensors = status.na ? null : floorSensorsIn;
    // Ekstra sensorer i rommet (roomReadingsOf): den fremhevede først og i hvit skrift, prikk på
    // den enheten regulerer mot. Uten ekstra sensorer vises gulvtermostatens to følere som før.
    const readings = status.na ? null : roomReadings;
    const sensorLine = readings
        ? readings.card.map(r => ({ key: r.key, label: r.label, temp: r.temp, lit: !!r.primary, inUse: r.inUse }))
        : floorSensors?.sensors.map(s => ({ key: s.key, label: s.label, temp: s.temp, lit: s.active, inUse: s.active }));

    let sub;
    if (status.na) sub = 'Utilgjengelig';
    else if (vent) sub = (
        <>
            <span className={vent.on && vent.boost ? 'vent-tone-boost' : ''}>{status.label}</span>
            {vent.on && vent.remaining != null
                ? ` · av om ${formatMinutes(vent.remaining)}`
                : vent.co2 != null && <> · <span className={`vent-co2-${co2Tone(vent.co2)}`}>{Math.round(vent.co2)} ppm</span></>}
        </>
    );
    else if (heatText) sub = (
        <>
            {formatTemp(current)}°
            {heatText.target && <span className="climate-card-plan-long"> → {heatText.target}</span>}
            {' · '}
            <span className={`climate-card-plan is-${heatText.tone}`}>
                <span className="climate-card-plan-short">{heatText.late && <AlertTriangle size={12} />}{heatText.short}</span>
                <span className="climate-card-plan-long">{heatText.long}</span>
            </span>
        </>
    );
    else if (kind === 'wh') sub = <>{formatTemp(current)}°<span className="climate-card-status"> · {status.active && power > 10 ? `Varmer ${formatPower(power)}` : status.label}</span></>;
    else sub = <>{current != null ? `Nå ${formatTemp(current)}°` : ''}<span className="climate-card-status"> · {status.label}</span></>;

    let control = null;
    if (status.na) {
        control = null;
    } else if (kind === 'wh') {
        const fill = caps.fill_level?.value;
        const boost = !!ctl.capOf(device, 'boost');
        control = (
            <div className="climate-wh" onClick={(e) => e.stopPropagation()}>
                {fill != null && (
                    <div className="climate-wh-fill" title="Fyllingsgrad">
                        <strong>{Math.round(fill)}<small> %</small></strong>
                        <div className="climate-wh-bar"><i style={{ width: `${Math.min(100, Math.max(0, fill))}%` }} /></div>
                    </div>
                )}
                {device.capabilities?.includes('boost') && (
                    <button
                        type="button"
                        className={`climate-boost ${boost ? 'is-on' : ''}`}
                        onClick={() => ctl.setCap(device, 'boost', !boost)}
                        title={boost ? 'Slå av boost' : 'Boost: varm tanken helt opp nå'}
                    >
                        <Flame size={18} /> <span>Boost</span>
                    </button>
                )}
            </div>
        );
    } else if (vent && vent.on) {
        control = <VentSpeed info={vent} dim={vent.boost} onPick={(l) => ctl.setVentSpeed(device, l.pct)} />;
    } else if (vent) {
        control = (
            <button type="button" className="climate-on-btn" onClick={(e) => { e.stopPropagation(); ctl.setCap(device, 'onoff', true); }}>
                <Power size={16} /> Slå på
            </button>
        );
    } else if (status.off) {
        control = (
            <button type="button" className="climate-on-btn" onClick={(e) => { e.stopPropagation(); ctl.turnOn(device); }}>
                <Power size={16} /> Slå på
            </button>
        );
    } else {
        control = (
            <TempStepper
                value={target}
                step={step}
                min={min}
                max={max}
                pending={ctl.isPending(device)}
                caption={readings ? readings.caption : floorSensors?.ref}
                onStep={(dir) => ctl.stepTarget(device, dir)}
            />
        );
    }

    return (
        <div
            className={`climate-card ${status.off ? 'is-off' : ''} ${status.na ? 'is-na' : ''} ${selected ? 'is-selected' : ''}`}
            role="button"
            tabIndex={0}
            onClick={onOpen}
            onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onOpen(); } }}
        >
            {vent ? (
                <span className="climate-badge-wrap">
                    <ClimateBadge device={device} status={status} mode={mode} imageChoice={settings.productImages?.[keyOf(device)]} />
                    {(vent.filterAlarm || vent.problem) && !status.na && <i className="climate-badge-dot" title={vent.problem ? 'Feil meldt' : 'Filterbytte'}>!</i>}
                </span>
            ) : <ClimateBadge device={device} status={status} mode={mode} imageChoice={settings.productImages?.[keyOf(device)]} />}
            <div className="climate-card-name">
                <strong>{name}</strong>
                {sensorLine?.length ? (
                    <div className="climate-card-sensors">
                        {sensorLine.map(s => (
                            <span key={s.key} className={s.lit ? 'is-active' : ''}>
                                {s.inUse && sensorLine.length > 1 && <i aria-hidden="true" />}
                                {s.label} {formatTemp(s.temp)}°
                            </span>
                        ))}
                        {/* Statusteksten («Varmer») er utelatt her: merket bærer den, og med to
                            følere brøt den over på en egen linje i de smale kortene */}
                    </div>
                ) : <span>{sub}</span>}
            </div>
            <ChevronRight className="climate-card-chevron" size={18} />
            <div className="climate-card-control">{control}</div>
        </div>
    );
}
