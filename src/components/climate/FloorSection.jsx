import React from 'react';
import { Thermometer, Waves } from 'lucide-react';
import { formatTemp } from '../../services/climate';
import { SensorBand } from './RoomSection';

// Varmekabelen i gulvet: en bølgelinje langs bunnen av gulvfeltet
const CABLE_PATH = `M0 6 q7.5 -6 15 0${' t15 0'.repeat(23)}`;

// Tverrsnitt av rommet for en gulvtermostat: romføleren (eller ekstern føler) over gulvflaten og
// gulvføleren under, hver med sin temperatur, og merket «i bruk» på den termostaten regulerer
// mot. Gulvfeltet lyser oransje mens kabelen varmer. `sensors` kommer fra floorSensorsOf
// (services/climate.js). `readings` (roomReadingsOf) finnes når rommet har fått ekstra sensorer:
// de tegnes øverst i rommet, og da er det den fremhevede målingen som lyser.
export default function FloorSection({ sensors: fs, readings = null, heating = false, off = false }) {
    const external = fs.use === 'external';
    const airTemp = external ? fs.external : fs.room;
    const airActive = fs.use === 'room' || external;
    const floorActive = fs.use === 'floor';
    const lit = (key, inUse) => (readings ? readings.primary?.key === key : inUse);
    const airLabel = external ? 'Ekstern føler' : 'Romføler';
    const temp = (v) => (v != null ? `${formatTemp(v)}°` : '–');

    return (
        <div
            className={`climate-fs${heating ? ' is-heating' : ''}${off ? ' is-off' : ''}`}
            role="img"
            aria-label={`${(readings?.extras || []).map(r => `${r.label} ${temp(r.temp)}, `).join('')}${airLabel} ${temp(airTemp)}${fs.floor != null ? `, gulvføler ${temp(fs.floor)}` : ', ingen gulvføler'}.${fs.modeText ? ` I bruk: ${fs.modeText.toLowerCase()}.` : ''}`}
        >
            {readings?.extras.map(r => <SensorBand key={r.key} reading={r} />)}
            <div className={`climate-fs-band is-air${lit('room', airActive) ? ' is-active' : ''}`}>
                <span className="climate-fs-label">
                    <Thermometer size={18} />
                    {airLabel}
                    {airActive && <em>i bruk</em>}
                </span>
                <b>{temp(airTemp)}</b>
            </div>
            <div className="climate-fs-surface" />
            <div className={`climate-fs-band is-floor${lit('floor', floorActive) ? ' is-active' : ''}`}>
                <svg className="climate-fs-cable" viewBox="0 0 360 12" preserveAspectRatio="none" aria-hidden="true">
                    <path d={CABLE_PATH} vectorEffect="non-scaling-stroke" />
                </svg>
                <span className="climate-fs-label">
                    <Waves size={18} />
                    {fs.floor != null ? 'Gulvføler' : 'Ingen gulvføler'}
                    {floorActive && <em>i bruk</em>}
                    {fs.floorLimit && <em className="is-limit">grense</em>}
                </span>
                {fs.floor != null && <b>{temp(fs.floor)}</b>}
            </div>
        </div>
    );
}
