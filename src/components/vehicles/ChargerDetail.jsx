import React, { useMemo } from 'react';
import { X, Zap, Plug, BatteryCharging, Lock, Unlock, Car, ChevronRight, WifiOff } from 'lucide-react';
import MiniPowerGraph from '../TileContent/MiniPowerGraph';
import { AmpsPicker, BatteryBar, Group, LoadManagerRow, Stats, fmt0, fmt1 } from './shared';
import { formatClock, formatUntil, chargerKey, FINISH_LABEL } from '../../services/vehicle';
import { smartStatusText, houseModeText, planShortText, untilTariffText, OVERRIDE_UNTIL_TARIFF, OVERRIDE_UNLESS_CRITICAL } from '../../services/load-manager';
import ChargePlan from './ChargePlan';

const capitalize = (t) => t.charAt(0).toUpperCase() + t.slice(1);
import { meterReadings, formatPower } from '../../services/climate';
import DeviceImage from '../DeviceImage';

const TONE_ICON = { charging: Zap, connected: Plug, done: BatteryCharging, idle: Plug };

// Utvidet visning for laderen: ladestrøm, Strømstyring, kabellås, bilen som henger på,
// forbruk per periode (Energikostnad-sensorene med samme prefiks), fasestrømmer og effektgraf.
export default function ChargerDetail({ charger, summary: s, car, carName, lm, lmAction, plan, ctl, devices, settings, onClose, onOpenVehicle }) {
    const Icon = TONE_ICON[s.tone] || Plug;
    const limit = ctl.capOf(charger, 'available_current_limit', s.limit);
    const limitPending = ctl.isPending(charger, 'available_current_limit', s.limit);
    const cableLocked = !!ctl.capOf(charger, 'cable_permanent_lock');

    const readings = useMemo(() => meterReadings(devices, charger, null), [devices, charger]);
    const num = (id) => {
        const v = readings[id] ?? charger.capabilitiesObj?.[id]?.value;
        return v == null || v === '' || isNaN(Number(v)) ? null : Number(v);
    };
    const kwhKr = (kwhId, krId) => {
        const parts = [num(kwhId) != null ? `${num(kwhId).toFixed(0)} kWh` : null, num(krId) != null ? `${num(krId).toFixed(0)} kr` : null].filter(Boolean);
        return parts.length ? parts.join(' · ') : null;
    };
    const kwh = (v, d = 1) => (v == null ? null : `${Number(v).toFixed(d)} kWh`);

    return (
        <>
            <div className="climate-detail-head">
                <DeviceImage device={charger} tileSettings={{ heroImage: settings.productImages?.[chargerKey(charger)] }} slot="best" size={46} badge className={`vp-badge tone-${s.tone} is-large`} fallback={<Icon size={24} strokeWidth={1.8} />} />
                <div className="climate-detail-title">
                    <strong>{s.name}</strong>
                    <span>{[s.zoneName, s.statusText].filter(Boolean).join(' · ')}</span>
                </div>
                <button type="button" className="climate-close" onClick={onClose} aria-label="Lukk"><X size={20} /></button>
            </div>

            <div className="climate-detail-body">
                <div className="vp-hero">
                    <div className="vp-hero-value">{Math.round(s.power).toLocaleString('nb-NO')}<small> W</small></div>
                    <div className={`vp-hero-sub tone-${s.tone}`}>
                        {s.statusText}
                        {s.charging && s.costCurrent != null && Number(s.costCurrent) > 0 && ` · ${fmt1(s.costCurrent)} kr/t`}
                        {!s.online && <span className="vp-err"> · <WifiOff size={13} /> frakoblet</span>}
                    </div>
                </div>

                {s.isHA && s.hasLimit && (
                    <Group label={`Ladestrøm · grense ${fmt0(limit)} A`}>
                        <AmpsPicker value={limit} pending={limitPending} disabled={!s.online} onPick={(a) => ctl.setCap(charger, 'available_current_limit', a)} />
                        <div className="climate-tiny">
                            Grensen for kretsen. «Stopp» setter 0 A. I automatikk setter Strømstyring grensen selv: dagnivå 6 A på dag-tariff,
                            og om natten regner smartladingen ut strømmen fra bilens behov (6–25 A, på nytt hvert 5. min; helg og helligdag på
                            dagtid full strøm). Et manuelt valg varer derfor bare til neste tariffskifte eller til smartladingen endrer strømmen.
                        </div>
                    </Group>
                )}
                {!s.isHA && (
                    <Group label="Lading">
                        <button type="button" className={`climate-wide-btn${s.charging ? ' is-danger' : ''}`} onClick={() => ctl.setCap(charger, 'charging_button', !s.charging)}>
                            <Zap size={18} /> {s.charging ? 'Stopp lading' : 'Start lading'}
                        </button>
                    </Group>
                )}

                {settings.showLoadManager !== false && lm && (
                    <Group label="Strømstyring">
                        <LoadManagerRow lm={lm} action={lmAction} />
                        <div className="climate-tiny">
                            {!lmAction.active
                                ? '«Lad nå» setter 25 A med en gang og overstyrer tariffplanen. Du velger om det skal vare til neste tariffskifte, eller til du slår det av.'
                                : lmAction.override === OVERRIDE_UNTIL_TARIFF
                                    ? `Strømstyringen rører ikke laderen før ${untilTariffText(lm)}, heller ikke ved kritisk kapasitet. Da går den tilbake til automatikk av seg selv. «Automatikk» gjør det med en gang.`
                                    : lmAction.override === OVERRIDE_UNLESS_CRITICAL
                                        ? 'Laderen er fredet fra tariffplanen og vanlige kapasitetsreduksjoner, men reduseres hvis huset når kritisk kapasitet, og smartladingen kan fortsatt justere strømmen om natten. «Automatikk» gir laderen tilbake til tariffplanen.'
                                        : 'Strømstyringen rører ikke laderen så lenge overstyringen er på. «Automatikk» gir laderen tilbake til tariffplanen.'}
                            {houseModeText(lm.mode) && ` Huset: ${houseModeText(lm.mode)}${lm.tariff ? ` · tariff ${lm.tariff}` : ''}.`}
                            {smartStatusText(lm.smart) && ` Smartlading: ${smartStatusText(lm.smart)}.`}
                        </div>
                    </Group>
                )}

                <ChargePlan plan={plan} lmAction={lmAction} />

                <Group label="Bil på laderen">
                    {car ? (
                        <button type="button" className="vp-car-mini" onClick={onOpenVehicle}>
                            <div className="vp-car-mini-head">
                                <Car size={16} />
                                <strong>{carName}</strong>
                                <span>{car.battery != null ? `${car.batteryEstimated ? '≈ ' : ''}${Math.round(car.battery)} %` : '–'}{car.limit != null ? ` → ${Math.round(car.limit)} %` : ''}</span>
                                <ChevronRight size={16} className="vp-dim" />
                            </div>
                            <BatteryBar battery={car.battery} limit={car.limit} charging={car.isCharging} />
                            <div className="vp-car-mini-sub">
                                {car.plan?.kind === 'forecast' ? capitalize(planShortText(car.plan))
                                    : car.isCharging && car.timeToFull
                                    ? `${FINISH_LABEL[car.finishSource] || 'Ferdig'} ${formatClock(car.timeToFull)}${formatUntil(car.timeToFull) ? ` (${formatUntil(car.timeToFull)})` : ''}${car.finishRemainingKwh != null ? ` · ${car.finishRemainingKwh.toFixed(1)} kWh igjen` : ''}`
                                    : car.stateInfo?.text || 'Tilkoblet'}
                                {car.range != null && ` · ${Math.round(car.range)} ${car.rangeUnit}`}
                            </div>
                        </button>
                    ) : (
                        <div className="climate-tiny">{s.connected ? 'Fant ikke hvilken bil som er tilkoblet. Velg bil fast i sidens innstillinger om det skjer ofte.' : 'Ingen bil er tilkoblet.'}</div>
                    )}
                </Group>

                {s.hasCableLock && (
                    <Group label="Kabel">
                        <div className="climate-toggles">
                            <button type="button" className={cableLocked ? 'is-on' : ''} onClick={() => ctl.setCap(charger, 'cable_permanent_lock', !cableLocked)}>
                                <span className="vp-row-icon">{cableLocked ? <Lock size={16} /> : <Unlock size={16} />} Lås kabelen fast i laderen</span>
                                <span className="climate-switch" />
                            </button>
                        </div>
                    </Group>
                )}

                <Stats label="Forbruk" items={[
                    { label: s.charging ? 'Denne økta' : 'Forrige økt', value: kwh(s.charging ? s.sessionEnergy : (s.lastSession ?? s.sessionEnergy), 2) },
                    { label: 'Totalt', value: s.totalEnergy != null ? `${fmt0(s.totalEnergy)} kWh` : null },
                    { label: 'I dag', value: kwhKr('energy_daily', 'cost_daily') },
                    { label: 'Denne måneden', value: kwhKr('energy_monthly', 'cost_monthly') },
                    { label: 'Forrige måned', value: kwhKr('energy_prev_month', 'cost_prev_month') },
                    { label: 'Hittil i år', value: kwhKr('energy_ytd', 'cost_ytd') },
                ]} />

                <Stats label="Målinger" items={[
                    { label: 'Fase 1', value: s.phases[0] != null ? `${fmt1(s.phases[0])} A` : null },
                    { label: 'Fase 2', value: s.phases[1] != null ? `${fmt1(s.phases[1])} A` : null },
                    { label: 'Fase 3', value: s.phases[2] != null ? `${fmt1(s.phases[2])} A` : null },
                    { label: 'Temperatur i laderen', value: s.temperature != null ? `${fmt1(s.temperature)} °C` : null },
                    { label: 'Tildelt av Zaptec', value: settings.showAllocatedCurrent && s.allocated != null ? `${fmt0(s.allocated)} A` : null },
                ]} />

                {s.powerEntityId && (
                    <MiniPowerGraph stacked deviceId={s.powerEntityId} currentValue={s.power} unit="W" title="Effekt siste 6 timer" color="#34c37a" />
                )}
                {s.power > 0 && !s.powerEntityId && <div className="climate-tiny">{formatPower(s.power)}</div>}
            </div>
        </>
    );
}
