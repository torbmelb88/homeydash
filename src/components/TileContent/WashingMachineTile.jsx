import React, { useMemo, useId } from 'react';
import { useHomey } from '../../context/HomeyContext';
import { Activity, Clock, Thermometer, Bubbles, Flower2 } from 'lucide-react';
import useIsMobile from '../../hooks/useIsMobile';
import { getMachinePopupCfg, parseKeywords } from '../../services/popup-settings';

// Dosering: hvor mye maskinen bruker per vask (HA-entitetene heter «*_type», men er mengde)
const DOSE_LABELS = { empty: 'Ingen', low: 'Lav', medium: 'Middels', high: 'Høy' };
// Doserings-capability → tilhørende «tomt»-varsel
const CAP_TITLES = { laundry_washer_temperature: 'Temperatur', laundry_washer_speed: 'Sentrifugering', laundry_washer_program: 'Program', laundry_washer_mode: 'Modus', operational_state: 'Status', meter_remaining_time: 'Tid igjen', meter_countdown: 'Nedtelling', measure_power: 'Effekt' };
const DOSE_LEVEL = { empty: 0, low: 1, medium: 2, high: 3 };
// Dosering vises som ikon + barer inne i trommelen; beholderstatus som tegnede beholdere.
// Blomsten er det vanlige tøymykner-symbolet i såpeskuffen.
const DOSES = {
    laundry_detergent_amount: { Icon: Bubbles, name: 'Vaskemiddel' },
    laundry_softener_amount: { Icon: Flower2, name: 'Tøymykner' },
};
const TANKS = {
    alarm_detergent: { Icon: Bubbles, color: '#38bdf8' },
    alarm_softener: { Icon: Flower2, color: '#c084fc' },
};

// Beholder som står full (bølger) eller tom (stiplet, oransje). Sensoren sier bare
// «må fylles» eller ikke – det finnes ikke noe nivå i prosent.
const TankGauge = ({ empty, color, Icon, name }) => {
    const clipId = `wm-tank-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
    const level = empty ? 0.06 : 0.78;
    const y = 58 - level * 50;
    return (
        <div className={`wm-tank${empty ? ' is-empty' : ''}`}>
            <div className="wm-tank-figure">
                <svg viewBox="0 0 44 62" width="44" height="62" aria-hidden="true">
                    <defs>
                        <clipPath id={clipId}><rect x="4" y="8" width="36" height="50" rx="8" /></clipPath>
                    </defs>
                    <rect className="wm-tank-cap" x="15" y="2" width="14" height="6" rx="2" />
                    <g clipPath={`url(#${clipId})`}>
                        <rect className="wm-tank-back" x="4" y="8" width="36" height="50" />
                        <g className="wm-tank-level" style={{ transform: `translateY(${y}px)` }}>
                            <path
                                className="wm-tank-wave"
                                d="M0 0 q9 -3 18 0 t18 0 t18 0 t18 0 t18 0 t18 0 V60 H0 Z"
                                fill={empty ? 'var(--color-warning, #f59e0b)' : color}
                                opacity="0.85"
                            />
                        </g>
                    </g>
                    <rect className="wm-tank-outline" x="4" y="8" width="36" height="50" rx="8" />
                </svg>
                <div className="wm-tank-icon"><Icon size={16} /></div>
            </div>
            <span className="wm-tank-name">{name}</span>
            <span className="wm-tank-status">{empty ? 'Fyll på' : 'OK'}</span>
        </div>
    );
};

// Dosering for valgt program: ikon + tre barer (lav/middels/høy), krysset ut når det ikke doseres.
// Med onClick (maskinen står stille) er den en knapp som åpner nivåvelgeren.
const DoseIndicator = ({ Icon, name, value, size, onClick, large }) => {
    const level = DOSE_LEVEL[value];
    if (level === undefined) return null;
    const text = level === 0 ? 'doseres ikke' : `${DOSE_LABELS[value].toLowerCase()} dosering`;
    const cls = `wm-dose${level === 0 ? ' is-off' : ''}${large ? ' is-large' : ''}`;
    const figure = (
        <>
            <Icon size={size} />
            <div className="wm-dose-bars">
                {[1, 2, 3].map(n => <span key={n} className={n <= level ? 'is-on' : ''} />)}
            </div>
        </>
    );
    if (!onClick) {
        return <div className={cls} title={`${name}: ${text}`} aria-label={`${name}: ${text}`}>{figure}</div>;
    }
    return (
        <button
            type="button"
            className={`${cls} is-editable`}
            title={`${name}: ${text} – trykk for å endre`}
            aria-label={`${name}: ${text} – trykk for å endre`}
            onClick={(e) => { e.stopPropagation(); onClick(); }}
        >
            {figure}
        </button>
    );
};

// Nivåvelger som legger seg over flisen: ett valg per nivå, tegnet som ikon + barer.
const DosePicker = ({ Icon, name, value, options, onSelect, onClose }) => (
    <div className="wm-dose-picker-layer" onClick={(e) => { e.stopPropagation(); onClose(); }}>
        <div className="wm-dose-picker" role="dialog" aria-label={`${name}: velg dosering`} onClick={(e) => e.stopPropagation()}>
            <div className="wm-dose-picker-title">{name}</div>
            <div className="wm-dose-picker-sub">Dosering per vask</div>
            <div className="wm-dose-picker-options">
                {options.map(opt => (
                    <button
                        key={opt}
                        type="button"
                        className={`wm-dose-option${opt === value ? ' is-selected' : ''}`}
                        onClick={() => onSelect(opt)}
                    >
                        <DoseIndicator Icon={Icon} name={name} value={opt} size={22} large />
                        <span>{DOSE_LABELS[opt]}</span>
                    </button>
                ))}
            </div>
        </div>
    </div>
);

const DOSE_HOLD_MS = 15000;


// Norske navn for HA-integrasjonens rå verdier (Homey leverer egne titler via options).
const SPIN_LABELS = { none: 'Ingen', very_low: 'Svært lav', low: 'Lav', mid: 'Middels', high: 'Høy', very_high: 'Svært høy', max: 'Maks' };
const WASHER_LABELS = {
    operational_state: {
        standby: 'Standby', weighing: 'Veier', soaking: 'Bløtlegger', washing: 'Vasker', rinsing: 'Skyller',
        spinning: 'Sentrifugerer', drying: 'Tørker', cooling: 'Kjøler ned', under_delay_start: 'Utsatt start',
        done: 'Ferdig', updating: 'Oppdaterer', aftercare: 'Etterbehandling', waiting_for_aftercare: 'Venter',
        steam_caring: 'Damp', descaling: 'Avkalker', cloth_ready: 'Ferdig', waiting_for_drying: 'Venter på tørking',
        pre_heating: 'Forvarmer', pre_heat_complete: 'Forvarmet', in_care: 'Pleie',
    },
    laundry_washer_program: {
        standard: 'Standard', quick: 'Hurtig', sanitize: 'Hygiene', wool: 'Ull', air_refresh: 'Oppfriskning',
        custom: 'Egendefinert', bedding: 'Sengetøy', down: 'Dun', silk: 'Silke', rinse_and_spin: 'Skyll og sentrifuger',
        spin: 'Sentrifugering', baby_care: 'Babytøy', anti_allergen: 'Antiallergi', sportswear: 'Sportstøy',
        night: 'Natt', new_clothes: 'Nye klær', shirts: 'Skjorter', synthetics: 'Syntetisk', underwear: 'Undertøy',
        gentle: 'Skånsom', intensive: 'Intensiv', cotton_linen: 'Bomull/lin', boiling_wash: 'Kokevask',
        soaking: 'Bløtlegging', socks: 'Sokker', towels: 'Håndklær', anti_mite: 'Antimidd', twenty_c: '20 °C',
        t_shirts: 'T-skjorter', stain_removal: 'Flekkfjerning', mixing: 'Blandet', bath_towel: 'Badehåndklær',
        jeans: 'Jeans', outdoors: 'Turtøy', timed_drying: 'Tidsstyrt tørking', outdoor_jackets: 'Turjakker',
        sport_shoes: 'Joggesko', steam_care: 'Damp', descaling: 'Avkalking', deep_self_clean: 'Trommelrens',
        pet_care: 'Kjæledyr',
    },
    laundry_washer_temperature: { normal: 'Normal', low: 'Lav', medium: 'Middels', high: 'Høy', max: 'Maks', twenty_c: '20 °C', ninety_c: '90 °C' },
    laundry_washer_speed: SPIN_LABELS,
    laundry_washer_mode: { wash: 'Vask', wash_and_dry: 'Vask og tørk', dry: 'Tørk', treatment: 'Pleie' },
};
// Ukjent snake_case-verdi («small_things») → «Small things»
const prettify = (v) => {
    const t = String(v).replace(/_/g, ' ');
    return t.charAt(0).toUpperCase() + t.slice(1);
};

const WashingMachineTile = ({ tile, device, expanded = false }) => {
    const { api, settings: globalSettings } = useHomey();
    const isMobile = useIsMobile();
    const [fullDevice, setFullDevice] = React.useState(null);

    React.useEffect(() => {
        const fetchFullDevice = async () => {
            if (device && device.id) {
                try {
                    const full = await api.getDevice(device.id);
                    setFullDevice(full);
                } catch (e) {
                    // console.error('[WashingMachine] Failed to fetch full device', e);
                }
            }
        };
        fetchFullDevice();
    }, [device?.id]);

    // Helper to get capability value
    const getCapValue = (capId) => device?.capabilitiesObj?.[capId]?.value;

    // Helper to get friendly display value from options
    const getCapDisplayValue = (capId) => {
        const val = getCapValue(capId);

        // Use fullDevice if available for options, otherwise fall back to device
        const targetDevice = fullDevice || device;

        if (val === undefined || val === null) return null;

        // Try to find options in capabilitiesOptions or capabilitiesObj
        let options = targetDevice?.capabilitiesOptions?.[capId];

        // Fallback: Check capabilitiesObj[capId].values (Found via debug)
        if (!options && targetDevice?.capabilitiesObj?.[capId]?.values) {
            options = { values: targetDevice.capabilitiesObj[capId].values };
        }

        if (options && options.values) {
            const foundOption = options.values.find(v => v.id == val);
            if (foundOption) return foundOption.title;
        }
        const labels = WASHER_LABELS[capId];
        if (labels && typeof val === 'string') {
            if (labels[val]) return labels[val];
            if (val.includes('_') && /^[a-z0-9_]+$/.test(val)) return prettify(val);
        }
        return val;
    };

    const opState = getCapDisplayValue('operational_state');
    const program = getCapDisplayValue('laundry_washer_program');
    const mode = getCapDisplayValue('laundry_washer_mode');
    const temperature = getCapDisplayValue('laundry_washer_temperature');
    const spinSpeed = getCapDisplayValue('laundry_washer_speed');

    // Logic for "active" state
    // Check both raw value and resolved text for "inactive" keywords
    const rawOpState = getCapValue('operational_state');
    // Egendefinerte inaktiv-ord ligger i de globale popup-innstillingene
    // (Innstillinger → Popups → Vaskemaskin) — samme som FinishedPromptManager.
    const customKeywords = parseKeywords(
        getMachinePopupCfg(globalSettings, 'washer', tile.settings).inactiveKeywords
    );
    const inactiveKeywords = [
        'idle', 'off', 'standby', 'inactive', 'end', 'done', 'finished',
        'ferdig', 'completed', 'stopped', 'pause', 'paused', '0',
        ...customKeywords
    ];

    const isActive = rawOpState &&
        !inactiveKeywords.includes(String(rawOpState).toLowerCase()) &&
        (!opState || !inactiveKeywords.includes(String(opState).toLowerCase()));

    // External Power Logic
    const externalPowerDeviceId = tile.settings?.externalPowerDeviceId;
    const externalPowerCapability = tile.settings?.externalPowerCapability || 'measure_power';
    const [externalPowerValue, setExternalPowerValue] = React.useState(null);

    React.useEffect(() => {
        if (!externalPowerDeviceId) return;

        const fetchExternalPower = async () => {
            try {
                const device = await api.getDevice(externalPowerDeviceId);
                if (device && device.capabilitiesObj && device.capabilitiesObj[externalPowerCapability]) {
                    setExternalPowerValue(device.capabilitiesObj[externalPowerCapability].value);
                }
            } catch (e) {
                console.warn('Failed to fetch external power', e);
            }
        };

        fetchExternalPower();
        // Ideally we would subscribe to changes, but polling or parent refresh handles it for now.
        // If we need real-time, we would need to check if useHomey provides live updates for all devices or specific ones.
        // Assuming global device list updates trigger re-renders if passed down, but here we fetch manually.
        // Better: Find the device in the global 'devices' list if available via context.
    }, [externalPowerDeviceId, externalPowerCapability, api]);

    // Better approach: Use global devices list if available to get reactive updates
    const { devices } = useHomey();
    const externalPowerDevice = useMemo(() => {
        if (!externalPowerDeviceId || !devices) return null;
        return devices.find(d => d.id === externalPowerDeviceId);
    }, [devices, externalPowerDeviceId]);

    const liveExternalPower = externalPowerDevice?.capabilitiesObj?.[externalPowerCapability]?.value ?? externalPowerValue;

    // Auto-discovery logic for time remaining
    const resolvedTimeCapability = useMemo(() => {
        // meter_remaining_time = total remaining (HA remaining_time entity or Homey native)
        // meter_countdown = phase countdown (HA, fallback only)
        const commonTimeCaps = ['meter_remaining_time', 'meter_countdown', 'time_remaining', 'sensor_remaining_time', 'remaining_time'];
        const found = commonTimeCaps.find(c => device?.capabilities?.includes(c));
        return found || null;
    }, [device?.capabilities]);

    const resolvedTimeValue = resolvedTimeCapability ? getCapValue(resolvedTimeCapability) : null;

    const expandedCaps = tile.expandedCapabilities || [];
    // Dosering vises i trommelen (utvidet), beholdere samlet i ett kort – resten som vanlige kort
    const doseCaps = expandedCaps.filter(c => DOSES[c.id] && getCapValue(c.id) != null);
    const tankCaps = expandedCaps.filter(c => TANKS[c.id] && typeof getCapValue(c.id) === 'boolean');
    const panelCaps = expandedCaps.filter(c => !DOSES[c.id]);

    // Dosering kan endres når maskinen står stille: trykk på ikonet → nivåvelger.
    // Valget vises straks og holdes til HA har rukket å bekrefte (faller tilbake etter 15 s).
    const [dosePicker, setDosePicker] = React.useState(null);
    const [pendingDose, setPendingDose] = React.useState({});
    const doseTimers = React.useRef({});
    React.useEffect(() => () => Object.values(doseTimers.current).forEach(clearTimeout), []);
    const doseValue = (capId) => pendingDose[capId] ?? getCapValue(capId);
    const doseOptions = (capId) => {
        const opts = device?.capabilitiesObj?.[capId]?.options;
        const known = Object.keys(DOSE_LEVEL);
        return Array.isArray(opts) && opts.length ? known.filter(o => opts.includes(o)) : known;
    };
    const chooseDose = (capId, value) => {
        setDosePicker(null);
        if (value === doseValue(capId)) return;
        setPendingDose(p => ({ ...p, [capId]: value }));
        api.setCapability(device.id, capId, value);
        clearTimeout(doseTimers.current[capId]);
        doseTimers.current[capId] = setTimeout(() => {
            setPendingDose(p => { const next = { ...p }; delete next[capId]; return next; });
        }, DOSE_HOLD_MS);
    };

    // Lange statusord («Sentrifugerer») krympes så de får plass i trommelen
    const longestWord = String(opState || '').split(/\s+/).reduce((m, w) => Math.max(m, w.length), 0);
    const fitChars = expanded ? (isMobile ? 8 : 10) : 7.5;
    const stateFontRem = (expanded ? 1.5 : 1) * Math.min(1, fitChars / (longestWord || 1));

    // Ferdig-popupen («Er den tømt?») håndteres globalt av
    // FinishedPromptManager i App.jsx — vises uansett aktiv side.

    return (
        <div className="tile-content" style={{
            display: 'flex',
            flexDirection: 'column',
            height: '100%',
            padding: '8px',
            position: 'relative',
            overflow: 'hidden'
        }}>
            {/* Top "Control Panel" */}
            <div style={{
                display: 'flex',
                justifyContent: expanded ? 'center' : 'space-between',
                alignItems: 'center',
                marginBottom: '10px',
                background: 'rgba(0,0,0,0.2)',
                padding: expanded ? '6px 16px' : '4px 8px', // More padding when expanded
                borderRadius: expanded ? '20px' : '4px', // Rounder when expanded
                fontSize: '0.70rem',
                width: expanded ? 'fit-content' : '100%', // Auto width when expanded
                alignSelf: expanded ? 'center' : 'stretch', // Center itself when expanded
                boxSizing: 'border-box',
                overflow: 'hidden', // Ensure it doesn't spill out
                whiteSpace: 'nowrap' // Keep single line
            }}>
                {/* minHeight: topplinjen skal ikke krympe når W/temp/sentrifuge mangler */}
                <div style={{ display: 'flex', gap: '4px', overflow: 'hidden', minHeight: '14px', alignItems: 'center' }}>
                    {/* External Power Display */}
                    {liveExternalPower !== null && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '1px', color: 'var(--color-accent)' }}>
                            <Activity size={9} />
                            <span>{Math.round(liveExternalPower)}W</span>
                        </div>
                    )}
                    {temperature && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '1px' }}>
                            <Thermometer size={9} />
                            <span>{temperature}{/^\d+([.,]\d+)?$/.test(String(temperature)) ? '°' : ''}</span>
                        </div>
                    )}
                    {spinSpeed && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '1px' }}>
                            <Activity size={9} />
                            <span>{spinSpeed}</span>
                        </div>
                    )}
                </div>
                {/* Status LED */}
                <div style={{
                    width: '6px',
                    height: '6px',
                    borderRadius: '50%',
                    background: isActive ? 'var(--color-success)' : 'var(--color-text-tertiary)',
                    boxShadow: isActive ? '0 0 4px var(--color-success)' : 'none'
                }} />
            </div>

            {/* Main "Door" Area */}
            <div style={{
                flex: 1,
                display: 'flex',
                flexDirection: (expanded && !isMobile) ? 'row' : 'column',
                alignItems: 'center',
                justifyContent: 'center',
                position: 'relative',
                gap: expanded ? '24px' : 0
            }}>
                {/* Door Frame */}
                <div style={{
                    width: expanded ? (isMobile ? '140px' : '180px') : '90px',
                    height: expanded ? (isMobile ? '140px' : '180px') : '90px',
                    borderRadius: '50%',
                    border: '8px solid var(--color-border)',
                    boxShadow: 'inset 0 0 10px rgba(0,0,0,0.5), 0 4px 6px rgba(0,0,0,0.3)',
                    background: 'rgba(0,0,0,0.3)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    position: 'relative',
                    transition: 'all 0.3s ease',
                    overflow: 'hidden' // Clip the spinning content
                }}>
                    {/* Door Handle (formerly reflection) */}
                    <div style={{
                        position: 'absolute',
                        top: '50%',
                        left: '12px',
                        width: '6px', // Fixed width instead of % to ensure visibility
                        height: '24px', // Slightly taller
                        background: 'rgba(255,255,255,0.5)', // Much brighter (was 0.15)
                        borderRadius: '10px',
                        transform: 'translateY(-50%)',
                        zIndex: 3
                    }} />

                    {/* Spinning Content (Water/Clothes) - Improved Compatibility */}
                    <div className={isActive ? "washing-spin" : ""} style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        height: '100%',
                        borderRadius: '50%',
                        // Fallback/Alternative to conic-gradient for better WebView compatibility
                        border: '8px solid rgba(255,255,255,0.1)',
                        borderTopColor: 'rgba(255,255,255,0.6)',
                        background: 'transparent',
                        zIndex: 1
                    }} />

                    {/* Inner Display (Static Text) */}
                    <div style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        textAlign: 'center',
                        zIndex: 2,
                        position: 'relative',
                        width: '80%' // Restrict width to ensure wrapping happens inside bubble
                    }}>
                        <span style={{
                            fontSize: `${stateFontRem}rem`,
                            fontWeight: 'bold',
                            color: 'var(--color-text-primary)',
                            textShadow: '0 2px 4px rgba(0,0,0,0.8)',
                            lineHeight: 1.2,
                            marginBottom: '2px'
                        }}>
                            {opState || '-'}
                        </span>
                        {isActive && program && !tile.settings?.hideProgram && (
                            <span style={{
                                fontSize: expanded ? '0.9rem' : '0.6rem', // Slightly smaller base size
                                color: 'var(--color-text-secondary)',
                                width: '100%',
                                lineHeight: '1.1',
                                display: '-webkit-box',
                                WebkitLineClamp: 2,
                                WebkitBoxOrient: 'vertical',
                                overflow: 'hidden'
                            }}>
                                {program}
                            </span>
                        )}

                        {/* Time Remaining Display */}
                        {(() => {
                            // Check if machine is active before showing time
                            if (!isActive) return null;

                            const timeVal = resolvedTimeValue;

                            if (timeVal !== undefined && timeVal !== null && timeVal > 0) {
                                const val = Number(timeVal);
                                let display = "";
                                if (!isNaN(val)) {
                                    let minutes = 0;
                                    const val = Number(timeVal);
                                    const timeUnit = tile.settings?.timeUnit || 'auto';

                                    if (timeUnit === 'seconds') {
                                        minutes = val / 60;
                                    } else if (timeUnit === 'minutes') {
                                        minutes = val;
                                    } else if (timeUnit === 'hours') {
                                        minutes = val * 60;
                                    } else {
                                        // Auto detection of unit (seconds vs minutes vs hours)
                                        if (val > 500) {
                                            // > 500 likely seconds (>8 mins)
                                            minutes = val / 60;
                                        } else if (val < 10 && val % 1 !== 0) { // Small float likely hours
                                            minutes = val * 60;
                                        } else {
                                            // Standard minutes
                                            minutes = val;
                                        }
                                    }

                                    const h = Math.floor(minutes / 60);
                                    const m = Math.round(minutes % 60);
                                    display = h > 0 ? `${h}t ${m}m` : `${m}m`;
                                } else {
                                    display = String(timeVal);
                                }

                                return (
                                    <div style={{
                                        marginTop: '4px',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                        color: 'var(--color-accent)',
                                        fontWeight: 600,
                                        fontSize: expanded ? '1rem' : '0.8rem'
                                    }}>
                                        <Clock size={expanded ? 16 : 12} />
                                        <span>{display}</span>
                                    </div>
                                );
                            }
                            return null;
                        })()}

                        {expanded && doseCaps.length > 0 && (
                            <div className="wm-doses">
                                {doseCaps.map(c => (
                                    <DoseIndicator
                                        key={c.id}
                                        Icon={DOSES[c.id].Icon}
                                        name={c.title || DOSES[c.id].name}
                                        value={doseValue(c.id)}
                                        size={isMobile ? 15 : 17}
                                        onClick={isActive ? undefined : () => setDosePicker(c.id)}
                                    />
                                ))}
                            </div>
                        )}
                    </div>
                </div>

                {/* Expanded Capabilities Panel – kun i stor visning */}
                {expanded && panelCaps.length > 0 && (
                    <div style={{
                        display: isMobile ? 'grid' : 'flex',
                        gridTemplateColumns: isMobile ? '1fr 1fr' : undefined,
                        flexDirection: 'column',
                        gap: '10px',
                        width: isMobile ? '100%' : undefined,
                        minWidth: isMobile ? '0' : '160px',
                        maxWidth: isMobile ? '100%' : '220px',
                        alignSelf: 'center',
                    }}>
                        {panelCaps.map(capConfig => {
                            // Beholderne tegnes samlet i ett kort, der den første av dem står
                            if (TANKS[capConfig.id]) {
                                if (tankCaps[0]?.id !== capConfig.id) return null;
                                return (
                                    <div key="tanks" className="wm-tanks" style={{ gridColumn: isMobile ? '1 / -1' : undefined }}>
                                        {tankCaps.map(c => (
                                            <TankGauge
                                                key={c.id}
                                                empty={getCapValue(c.id) === true}
                                                color={TANKS[c.id].color}
                                                Icon={TANKS[c.id].Icon}
                                                name={c.title || device?.capabilitiesObj?.[c.id]?.title || c.id}
                                            />
                                        ))}
                                    </div>
                                );
                            }
                            const rawVal = getCapValue(capConfig.id);
                            let displayVal = getCapDisplayValue(capConfig.id);
                            if (rawVal === undefined || rawVal === null) return null;
                            const capTitle = capConfig.title || device?.capabilitiesObj?.[capConfig.id]?.title || CAP_TITLES[capConfig.id] || capConfig.id;
                            // React rendrer ikke rå boolean-verdier — formater som tekst
                            let valueColor;
                            if (typeof rawVal === 'boolean') {
                                displayVal = rawVal ? 'Ja' : 'Nei';
                                if (rawVal && capConfig.id.startsWith('alarm_')) valueColor = 'var(--color-warning, #f59e0b)';
                            }
                            return (
                                <div key={capConfig.id} style={{
                                    display: 'flex',
                                    flexDirection: 'column',
                                    background: 'rgba(255,255,255,0.06)',
                                    borderRadius: '10px',
                                    padding: '10px 14px',
                                }}>
                                    <span style={{ fontSize: '0.72rem', color: 'var(--color-text-secondary)', marginBottom: '4px' }}>{capTitle}</span>
                                    <span style={{ fontSize: '1rem', fontWeight: 600, color: valueColor }}>{displayVal}</span>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>

            {expanded && dosePicker && !isActive && DOSES[dosePicker] && (
                <DosePicker
                    Icon={DOSES[dosePicker].Icon}
                    name={DOSES[dosePicker].name}
                    value={doseValue(dosePicker)}
                    options={doseOptions(dosePicker)}
                    onSelect={(v) => chooseDose(dosePicker, v)}
                    onClose={() => setDosePicker(null)}
                />
            )}
        </div>
    );
};

export default WashingMachineTile;
