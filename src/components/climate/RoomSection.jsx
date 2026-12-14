import React from 'react';
import { AirVent, Thermometer } from 'lucide-react';
import { formatTemp } from '../../services/climate';

const temp = (v) => (v != null ? `${formatTemp(v)}°` : '–');

// Ett bånd per ekstra sensor i rommet: navn, luftfuktighet og temperatur. Den fremhevede lyser,
// og den enheten regulerer mot er merket «i bruk». Brukes også av FloorSection (varmegulv).
export function SensorBand({ reading: r }) {
    return (
        <div className={`climate-fs-band is-extra${r.primary ? ' is-active' : ''}`}>
            <span className="climate-fs-label">
                <Thermometer size={18} />
                <span className="climate-fs-text">
                    <span>{r.label}{r.inUse && <em>i bruk</em>}</span>
                    {r.humidity != null && <small>Fukt {Math.round(r.humidity)} %</small>}
                </span>
            </span>
            <b>{temp(r.temp)}</b>
        </div>
    );
}

// Rommet til en varmepumpe: innedelen øverst (der dens egen føler sitter, i varmlufta) og
// sensorene nede i rommet under. `readings` kommer fra roomReadingsOf (services/climate.js).
export default function RoomSection({ readings, tone = 'heat', active = false, off = false }) {
    const own = readings.own[0];
    const { inUse, followMe } = readings;
    const label = [
        followMe ? `Varmepumpen styrer etter ${inUse.label}` : `Varmepumpens egen føler ${temp(own.temp)}`,
        ...readings.extras.map(r => `${r.label} ${temp(r.temp)}`),
    ].join(', ');

    return (
        <div className={`climate-fs climate-rs${active ? ` is-${tone === 'cool' ? 'cooling' : 'heating'}` : ''}${off ? ' is-off' : ''}`} role="img" aria-label={`${label}.`}>
            <div className={`climate-fs-band is-unit${own.primary ? ' is-active' : ''}`}>
                <span className="climate-fs-label">
                    <AirVent size={18} />
                    <span className="climate-fs-text">
                        <span>{own.label}{own.inUse && <em>i bruk</em>}</span>
                        <small>
                            {followMe
                                ? `Styrer etter ${inUse.label} (Follow Me)`
                                : `Føleren i innedelen${own.humidity != null ? ` · fukt ${Math.round(own.humidity)} %` : ''}`}
                        </small>
                    </span>
                </span>
                {!own.mirror && <b>{temp(own.temp)}</b>}
            </div>
            {readings.extras.map(r => <SensorBand key={r.key} reading={r} />)}
            <div className="climate-fs-surface" />
        </div>
    );
}
