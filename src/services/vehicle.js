// Elbiler (vehicle-composites fra hub-mapper) og koblingen til billader-flisen.
// Laderen (Zaptec) er hoveddelen av flisen; bilen som faktisk lader finnes her.

// Reserve-integrasjoner som holdes skjult så lenge hovedintegrasjonen lever (brukervalg okt 2026):
// Kona-en finnes både som kia_uvo (Bluelink, styring) og pleos_vehicle_data (kun sensorer).
// Ryker Bluelink igjen: fjern 'pleos_vehicle_data' her, så dukker Pleos-kortet opp.
export const BACKUP_VEHICLE_INTEGRATIONS = ['pleos_vehicle_data'];

export const isBackupVehicle = (d) =>
    BACKUP_VEHICLE_INTEGRATIONS.includes(d?.product?.integration) ||
    (d?.entityIds?.length > 0 && d.entityIds.every(e => e.includes('_pleos_')));

export const isVehicle = (d) =>
    !!d && !d._inComposite && !isBackupVehicle(d) &&
    (d.capabilities?.includes('homey_vehicle') || d.settings?.compositeType === 'vehicle');

// Stabil nøkkel for innstillinger: posisjons-entiteten overlever at HA gir
// enheten ny device registry-UUID (samme mønster som klimasiden).
export const vehicleKey = (v) =>
    v.entityIds?.find(e => e.startsWith('device_tracker.')) || v.primaryEntityId || v.id;

export const findVehicleByKey = (devices, key) =>
    devices.find(d => isVehicle(d) && (vehicleKey(d) === key || d.id === key)) || null;

export const VEHICLE_STATE_MAP = {
    starting:     { text: 'Starter lading', charging: true  },
    charging:     { text: 'Lader',          charging: true  },
    stopped:      { text: 'Lading stoppet', charging: false },
    complete:     { text: 'Fulladet',       charging: false },
    disconnected: { text: 'Frakoblet',      charging: false },
    no_power:     { text: 'Ingen strøm',    charging: false },
    connected:    { text: 'Tilkoblet, lader ikke', charging: false },
};

const capVal = (d, id) => d?.capabilitiesObj?.[id]?.value;
const capRO = (d, id) => !!d?.capabilitiesObj?.[id]?.readonly;

// Ladestatus: Tesla gir enum (vehicle_charging_state); Kona (Pleos) gir binær «lader» +
// tekststatus (notCharging/…) + kabel – utled samme vokabular.
function chargingStateOf(v) {
    const raw = capVal(v, 'vehicle_charging_state') || '';
    if (VEHICLE_STATE_MAP[raw]) return raw;
    const isChg = capVal(v, 'vehicle_is_charging');
    const cs = String(capVal(v, 'vehicle_charging_status') || '').toLowerCase();
    const cable = capVal(v, 'vehicle_cable_connected');
    if (isChg === true || cs === 'charging') return 'charging';
    if (cs.includes('complete') || cs.includes('finish')) return 'complete';
    if (cable === true) return 'connected';
    if (cable === false) return 'disconnected';
    return raw;
}

// Flat oppsummering av bilen til visning
export function vehicleSummary(v) {
    if (!v) return null;
    const state = chargingStateOf(v);
    const isCharging = VEHICLE_STATE_MAP[state]?.charging ?? false;
    const limit = capVal(v, 'vehicle_charge_limit');
    const battery = capVal(v, 'measure_battery');
    const timeToFullRaw = capVal(v, 'vehicle_time_to_full');
    let timeToFull = timeToFullRaw ? new Date(timeToFullRaw) : null;
    // Kona: minutter igjen (fra siste rapport) – bare meningsfullt mens det lades. Regnes fra
    // bilens siste rapport (Pleos: reported_at på sensoren, kia_uvo: *_last_updated →
    // vehicle_last_reported) – IKKE fra «nå», ellers står nedtellingen stille (sett 16/10).
    const ttfMin = capVal(v, 'vehicle_time_to_full_minutes');
    if (!timeToFull && isCharging && ttfMin != null) {
        const base = v.capabilitiesObj.vehicle_time_to_full_minutes.reported_at || capVal(v, 'vehicle_last_reported');
        const baseDate = base ? new Date(base) : new Date();
        timeToFull = new Date((isNaN(baseDate.getTime()) ? Date.now() : baseDate.getTime()) + ttfMin * 60000);
    }
    // Låst: Tesla har én lås; Kona rapporterer per dør (locked/unlocked/open)
    let locked = capVal(v, 'vehicle_locked');
    const doors = Object.keys(v.capabilitiesObj || {}).filter(k => k.startsWith('vehicle_door.'));
    if (locked == null && doors.length) locked = doors.every(k => capVal(v, k) === 'locked');
    const lastReportedRaw = capVal(v, 'vehicle_last_reported');
    const lastReported = lastReportedRaw ? new Date(lastReportedRaw) : null;
    return {
        lastReported: lastReported && !isNaN(lastReported.getTime()) ? lastReported : null,
        dataAge: capVal(v, 'vehicle_data_age'),
        dataStale: capVal(v, 'vehicle_data_stale') === true,
        limitDc: capVal(v, 'vehicle_charge_limit_dc'),
        speed: capVal(v, 'vehicle_speed'),
        ignition: capVal(v, 'vehicle_ignition'),
        parked: capVal(v, 'vehicle_parked'),
        warnings: capVal(v, 'vehicle_warnings') || null,
        wheelHeaterOn: capVal(v, 'vehicle_wheel_heater_on'),
        defrostOn: capVal(v, 'vehicle_defrost_on'),
        rearHeaterOn: capVal(v, 'vehicle_rear_heater_on'),
        tireWarning: capVal(v, 'vehicle_tire_warning') === true,
        battery12v: capVal(v, 'vehicle_battery_12v'),
        hasRefresh: v.capabilities?.includes('vehicle_refresh'),
        doorsOpen: doors.filter(k => capVal(v, k) === 'open').map(k => k.split('.')[1]),
        id: v.id,
        key: vehicleKey(v),
        name: v.name || 'Bil',
        make: v.settings?.vehicleMake || '',
        model: v.settings?.vehicleModel || '',
        battery: battery == null ? null : Number(battery),
        batteryUsable: capVal(v, 'vehicle_battery_usable'),
        limit: limit == null ? null : Number(limit),
        limitOptions: v.capabilitiesOptions?.vehicle_charge_limit || { min: 50, max: 100, step: 1 },
        // Ideell rekkevidde = tallet Tesla-appen og bilens skjerm viser. «Battery range»
        // (model_y_battery_range) oppdateres sjelden og virker statisk; estimert er ofte unknown.
        range: capVal(v, 'vehicle_range_ideal') ?? capVal(v, 'vehicle_range') ?? capVal(v, 'vehicle_range_estimate') ?? null,
        rangeUnit: (v.capabilitiesObj?.vehicle_range_ideal || v.capabilitiesObj?.vehicle_range || v.capabilitiesObj?.vehicle_range_estimate)?.units || 'km',
        state,
        stateInfo: VEHICLE_STATE_MAP[state] || null,
        isCharging,
        chargeRate: capVal(v, 'vehicle_charge_rate'),
        chargeRateUnit: v.capabilitiesObj?.vehicle_charge_rate?.units || 'km/h',
        chargerPower: capVal(v, 'vehicle_charger_power'),
        chargerCurrent: capVal(v, 'vehicle_charger_current'),
        energyAdded: capVal(v, 'vehicle_energy_added'),
        timeToFull: timeToFull && !isNaN(timeToFull.getTime()) ? timeToFull : null,
        cableConnected: capVal(v, 'vehicle_cable_connected'),
        chargeSwitch: capVal(v, 'vehicle_charge_switch'),
        hasChargeSwitch: v.capabilities?.includes('vehicle_charge_switch'),
        // Kona: ladegrensen er en sensor (readonly) – vises, men uten stepper
        hasChargeLimit: v.capabilities?.includes('vehicle_charge_limit') && !capRO(v, 'vehicle_charge_limit'),
        location: capVal(v, 'vehicle_location'),
        atHome: capVal(v, 'vehicle_location') === 'home',
        awake: capVal(v, 'vehicle_awake'),
        locked,
        portOpen: capVal(v, 'vehicle_charge_port_open'),
        insideTemp: capVal(v, 'measure_temperature.inside'),
        scheduledCharging: capVal(v, 'vehicle_scheduled_charging'),
    };
}

// Er laderen i bruk (bil tilkoblet)?
export function chargerConnected(charger) {
    const mode = capVal(charger, 'charge_mode');
    // Zaptec: modusen er fasiten. `binary_sensor.*_status` (→ alarm_generic.car_connected) er
    // laderens egen connectivity og står på «on» også uten bil – brukes kun uten modus (Homey).
    if (charger?.capabilitiesObj && 'charge_mode' in charger.capabilitiesObj) return !!mode && mode !== 'disconnected' && mode !== 'unknown' && mode !== 'unavailable';
    if (mode) return mode !== 'disconnected' && mode !== 'unknown';
    if (capVal(charger, 'alarm_generic.car_connected') != null) return !!capVal(charger, 'alarm_generic.car_connected');
    return (capVal(charger, 'measure_power') ?? 0) > 10;
}

const chargerIsCharging = (charger) =>
    capVal(charger, 'charge_mode') === 'connected_charging' || (capVal(charger, 'measure_power') ?? 0) > 10;

// Poengsum per bil: hvor sannsynlig er det at denne bilen henger på laderen?
// Negative poeng = utelukket (kabel ikke tilkoblet / bilen er ikke hjemme).
export function scoreVehicle(charger, v) {
    const s = vehicleSummary(v);
    let score = 0;
    const reasons = [];

    if (s.cableConnected === true) { score += 3; reasons.push('kabel tilkoblet'); }
    else if (s.cableConnected === false) { score -= 10; reasons.push('kabel ikke tilkoblet'); }

    // Posisjonen utelukker bare bilen når kabel-sensoren ikke sier «tilkoblet». kia_uvo (Kona)
    // faller tilbake til en gammel sky-posisjon etter en tvungen oppdatering og kan stå på
    // not_home i timevis mens bilen lader hjemme (30/11-2026: 743 m unna, hele natta 26/11) –
    // med veto forsvant både «bilen på laderen» og anslått batteri-%. Med kabelen i trekker
    // «borte» bare litt ned, så en bil som står hjemme fortsatt vinner over en som lader ute.
    if (s.location === 'home') { score += 2; reasons.push('hjemme'); }
    else if (s.location && s.location !== 'unknown' && s.location !== 'unavailable') {
        if (s.cableConnected === true) { score -= 2; reasons.push('posisjonen sier borte'); }
        else { score -= 10; reasons.push('ikke hjemme'); }
    }

    const chCharging = chargerIsCharging(charger);
    if (chCharging && s.isCharging) { score += 3; reasons.push('lader samtidig'); }
    else if (chCharging && (s.state === 'disconnected' || s.state === 'no_power')) { score -= 5; }
    else if (!chCharging && (s.state === 'complete' || s.state === 'stopped')) { score += 1; }

    const chW = capVal(charger, 'measure_power') ?? 0;
    const carW = s.chargerPower;
    if (chW > 500 && carW != null && carW > 500) {
        const diff = Math.abs(chW - carW) / chW;
        if (diff < 0.3) { score += 2; reasons.push('effekt stemmer'); }
        else if (diff > 0.6) { score -= 3; }
    }
    return { vehicle: v, summary: s, score, reasons };
}

// Finn bilen som lader på denne laderen.
// settings.vehicleDeviceId: '' / undefined = auto, 'none' = av, ellers vehicleKey
// settings.excludedVehicleIds: biler som ikke skal vurderes i auto-modus
export function findChargingVehicle(devices, charger, settings = {}) {
    if (settings.vehicleDeviceId === 'none') return null;
    if (settings.vehicleDeviceId) return findVehicleByKey(devices, settings.vehicleDeviceId);
    if (!charger || !chargerConnected(charger)) return null;

    const excluded = new Set(settings.excludedVehicleIds || []);
    const candidates = devices.filter(v => isVehicle(v) && !excluded.has(vehicleKey(v)));
    if (candidates.length === 0) return null;

    const scored = candidates.map(v => scoreVehicle(charger, v)).filter(r => r.score >= 0);
    if (scored.length === 0) return null;
    // Én gjenstående kandidat (f.eks. bil uten kabel-/posisjonsdata) godtas når laderen er i bruk
    if (scored.length === 1) return scored[0].vehicle;
    scored.sort((a, b) => b.score - a.score);
    if (scored[0].score <= 0 || scored[0].score === scored[1].score) return null;
    return scored[0].vehicle;
}

// Alle biler (til lista «Biler» når ingen lader, og til innstillingsvelgeren)
export const allVehicles = (devices) => devices.filter(isVehicle);

// «kl. 18:06» i dag, «i morgen 07:30», ellers dato
export function formatClock(date) {
    if (!date) return '';
    const now = new Date();
    const hhmm = date.toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' });
    const sameDay = date.toDateString() === now.toDateString();
    if (sameDay) return hhmm;
    const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1);
    if (date.toDateString() === tomorrow.toDateString()) return `i morgen ${hhmm}`;
    return `${date.toLocaleDateString('nb-NO', { day: 'numeric', month: 'short' })} ${hhmm}`;
}

// «om 1 t 20 min» / «om 12 min» / '' når passert
export function formatUntil(date) {
    if (!date) return '';
    const min = Math.round((date.getTime() - Date.now()) / 60000);
    if (min <= 0) return '';
    if (min < 60) return `om ${min} min`;
    const h = Math.floor(min / 60), m = min % 60;
    return m ? `om ${h} t ${m} min` : `om ${h} t`;
}

export const locationText = (loc) => {
    if (!loc || loc === 'unknown' || loc === 'unavailable') return 'Ukjent sted';
    if (loc === 'home') return 'Hjemme';
    if (loc === 'not_home') return 'Borte';
    return loc;
};

// ── Bilsiden (pageType 'vehicles') ──────────────────────────────────────────
// Siden finner selv laderen(e) og bilene. Innstillinger nøkles på vehicleKey /
// chargerKey (entity-id), ikke composite-uuid, slik at de overlever ny device-id i HA.

export const isCharger = (d) =>
    !!d && !d._inComposite &&
    (d.capabilities?.includes('homey_ev_charger') || d.settings?.compositeType === 'ev_charger');

// Zaptec gir TRE composites som alle matcher isEVCharger (installasjon, krets, lader – alle
// entitetene heter outdoor_car_charger_*). Bare selve laderen har modus/effekt; kretsen har
// strømgrensen og en «circuit_status»-connectivity som ikke betyr «bil tilkoblet». Sortér derfor
// den ekte laderen først.
const chargerScore = (d) =>
    (d.capabilities?.includes('charge_mode') ? 4 : 0) +
    (d.capabilities?.includes('measure_power') ? 2 : 0) +
    (d.capabilities?.includes('meter_power') ? 1 : 0);

export const allChargers = (devices) =>
    devices.filter(isCharger).sort((a, b) => chargerScore(b) - chargerScore(a) || (a.name || '').localeCompare(b.name || '', 'nb'));

export const chargerKey = (c) => c.primaryEntityId || c.entityId || c.id;

// Laderen bilsiden viser: settings.chargerDeviceId (chargerKey) eller den best scorede
export function findPageCharger(devices, settings = {}) {
    const all = allChargers(devices);
    if (settings.chargerDeviceId) {
        const chosen = all.find(c => chargerKey(c) === settings.chargerDeviceId || c.id === settings.chargerDeviceId);
        if (chosen) return chosen;
    }
    return all.find(c => chargerScore(c) > 0) || all[0] || null;
}

// Biler i visningsrekkefølge, uten de skjulte (includeExcluded: true gir alle, til innstillingene)
export function buildVehicleList(devices, settings = {}, { includeExcluded = false } = {}) {
    const excluded = new Set(settings.excludedVehicleIds || []);
    const order = settings.order || [];
    const idx = (v) => { const i = order.indexOf(vehicleKey(v)); return i < 0 ? 999 : i; };
    return allVehicles(devices)
        .filter(v => includeExcluded || !excluded.has(vehicleKey(v)))
        .sort((a, b) => idx(a) - idx(b) || (a.name || '').localeCompare(b.name || '', 'nb'));
}

export const vehicleName = (v, settings = {}) =>
    settings.customNames?.[vehicleKey(v)] || v.name || v.settings?.vehicleMake || 'Bil';

// Hvordan bilen styrer kupéklima: 'entity' = HA climate-entitet (Tesla), ellers null.
// Hyundai/Kia Connect har ingen climate-entitet (forvarming er én kommando) og får en egen
// variant ('command') når bil nr. 2 er i HA.
// 'status' = bilen rapporterer klima (Kona via Pleos: sensorer), men kan ikke styres herfra.
export const climateKindOf = (v) => {
    const cap = v?.capabilitiesObj?.vehicle_climate_on;
    if (!cap) return null;
    return cap.readonly ? 'status' : 'entity';
};

// Hyundai/Kia Bluelink (kia_uvo): forvarming er én kommando (`kia_uvo.start_climate`) med
// temperatur, avising og «heating1» (1 = ratt + sidespeil + bakrute). Bilen kjører alltid
// 15 min uansett `duration` (testet 1/11-2026 med 30 → av etter 15). climate.turn_on sender
// samme kommando, men uten ratt/avising – derfor egne valg per bil i sideinnstillingene
// (`page.vehicleSettings.climateOptions[vehicleKey]`, også sist valgte temperatur).
export const isBluelinkVehicle = (v) => v?.product?.integration === 'kia_uvo';

export const climateOptionsOf = (settings, v) => ({
    heating: false, defrost: false, temperature: null,
    ...(settings?.climateOptions?.[vehicleKey(v)] || {}),
});

// «12:25» / «i går 18:40» for siste rapport fra bilen, pluss alder i minutter
export function reportedText(car) {
    if (!car?.lastReported) return '';
    const min = Math.round((Date.now() - car.lastReported.getTime()) / 60000);
    const when = formatClock(car.lastReported);
    if (min < 2) return 'nå nettopp';
    if (min < 60) return `${when} (${min} min siden)`;
    return `${when}`;
}

// Laderens status (Zaptec-modus, ellers effekt/tilkobling)
export const CHARGER_MODE_TEXT = {
    disconnected: { text: 'Frakoblet', tone: 'idle', charging: false },
    connected_requesting: { text: 'Tilkoblet', tone: 'connected', charging: false },
    connected_charging: { text: 'Lader', tone: 'charging', charging: true },
    connected_finished: { text: 'Ferdigladet', tone: 'done', charging: false },
    waiting: { text: 'Venter', tone: 'connected', charging: false },
    charging: { text: 'Lader', tone: 'charging', charging: true },
    charge_done: { text: 'Ferdigladet', tone: 'done', charging: false },
    completed: { text: 'Ferdigladet', tone: 'done', charging: false },
};

export const CHARGER_PRESETS = [0, 6, 10, 16, 25];

// Flat oppsummering av laderen. Strømgrensen (number.*_circuit_available_current) ligger hos
// Zaptec på kretsen (egen HA-enhet) og leses som frittstående enhet via effektsensorens prefiks.
export function chargerSummary(charger, devices) {
    if (!charger) return null;
    const caps = charger.capabilitiesObj || {};
    const power = Number(caps.measure_power?.value ?? 0) || 0;
    const mode = caps.charge_mode?.value || '';
    const modeInfo = CHARGER_MODE_TEXT[mode] || null;
    const charging = modeInfo?.charging || power > 10;
    const connected = chargerConnected(charger);
    const limitEid = charger.settings?.availableCurrentEntityId
        || (caps.measure_power?.entity_id || '').replace(/^sensor\./, 'number.').replace(/_power$/, '_circuit_available_current');
    const standalone = limitEid ? devices.find(d => d.id === limitEid) : null;
    const rawLimit = caps.available_current_limit?.value ?? (standalone ? parseFloat(standalone.state) : NaN);
    const hasLimit = rawLimit != null && !isNaN(rawLimit);
    const status = modeInfo || (charging
        ? { text: 'Lader', tone: 'charging', charging: true }
        : connected ? { text: 'Tilkoblet', tone: 'connected', charging: false }
        : { text: 'Frakoblet', tone: 'idle', charging: false });
    return {
        id: charger.id,
        key: chargerKey(charger),
        name: charger.name || 'Lader',
        zoneName: charger.zoneName || '',
        isHA: !!(charger.isHA || charger.hubType === 'hass'),
        power,
        mode,
        charging,
        connected,
        statusText: status.text,
        tone: status.tone,
        hasLimit,
        limit: hasLimit ? Number(rawLimit) : null,
        allocated: caps.allocated_current?.value ?? null,
        sessionEnergy: caps['meter_power.current_session']?.value ?? null,
        lastSession: caps['meter_power.last_session']?.value ?? null,
        totalEnergy: caps.meter_power?.value ?? null,
        phases: ['phase1', 'phase2', 'phase3'].map(p => caps[`measure_current.${p}`]?.value ?? null),
        temperature: caps.measure_temperature?.value ?? null,
        online: caps.online?.value ?? true,
        cableLocked: !!caps.cable_permanent_lock?.value,
        hasCableLock: 'cable_permanent_lock' in caps,
        costCurrent: caps.cost_current?.value ?? null,
        powerEntityId: caps.measure_power?.entity_id || null,
    };
}

// ── Ferdig-tid for lading (okt 2026) ──────────────────────────────────────────
// Kona melder batteri-% til skyen bare for hver hele 10 %, så bilens eget «tid til fulladet»
// stemmer kun i rapportøyeblikket. Rangering av kilder:
//   1. Strømstyring smartlading (om natten): laderen styres mot klar-tiden → «planlagt ferdig».
//   2. Bilens eget anslag når rapporten er fersk (Tesla streamer; Kona < 5 min).
//   3. Eget anslag: batteri-% framskrevet med laderens økt-energi siden bilens siste rapport
//      (kWh per % inkl. ladetap), delt på laderens effekt nå.
//   4. Bilens (gamle) anslag som siste utvei.
export const DEFAULT_KWH_PER_PCT = [
    { match: /tesla/i, value: 0.79 },           // fra Strømstyring-konfigen (Model Y)
    { match: /hyundai|kona/i, value: 0.72 },    // Kona Electric 64 kWh ≈ 0,65 netto + ladetap
];

export function kwhPerPctOf(v, settings = {}) {
    const own = Number(settings.kwhPerPct?.[vehicleKey(v)]);
    if (own > 0) return own;
    const hay = `${v.settings?.vehicleMake || ''} ${v.settings?.vehicleModel || ''} ${v.name || ''}`;
    return DEFAULT_KWH_PER_PCT.find(d => d.match.test(hay))?.value ?? null;
}

const FRESH_REPORT_MS = 5 * 60 * 1000;

// HH:MM (lokal) → neste forekomst fra nå
function nextClock(hhmm, now = new Date()) {
    const m = /^(\d{1,2}):(\d{2})/.exec(hhmm || '');
    if (!m) return null;
    const t = new Date(now);
    t.setHours(Number(m[1]), Number(m[2]), 0, 0);
    if (t <= now) t.setDate(t.getDate() + 1);
    return t;
}

// Strømstyring sin estimat-sensor gjelder «bilen på laderen» – sjekk at navnet passer denne bilen
export const haSocMatches = (haSoc, car) => {
    if (!haSoc || haSoc.pct == null) return false;
    if (!haSoc.car || !car?.name) return true;
    const a = haSoc.car.toLowerCase(), b = car.name.toLowerCase();
    return a.includes(b) || b.includes(a);
};

export function chargeFinish({ car, charger, smart, kwhPerPct, energyAtReport, haSoc, now = new Date() }) {
    if (!car?.isCharging) return null;
    const reportAge = car.lastReported ? now.getTime() - car.lastReported.getTime() : null;
    const fresh = reportAge == null || reportAge < FRESH_REPORT_MS;

    // Batteri-% framskrevet mellom bilens rapporter – uavhengig av hvilken kilde ferdig-tiden
    // kommer fra (også under smartlading, brukerønske 18/10). Primært fra Strømstyring sin
    // `_estimated_battery`-sensor (19/10, følger økt-energien live i HA); ellers egen utregning
    // fra bilens siste rapport + laderens økt-energi siden (historikk-oppslag). Vises bare når
    // anslaget ligger over bilens rapporterte verdi – ny rapport fra bilen nullstiller det.
    let socEstimate = null;
    if (haSocMatches(haSoc, car) && car.battery != null) {
        const soc = Math.min(car.limit ?? 100, haSoc.pct);
        if (soc > car.battery + 0.05) socEstimate = soc;
    } else if (!fresh && kwhPerPct > 0 && car.battery != null && car.limit != null
        && energyAtReport != null && charger?.sessionEnergy != null && charger.sessionEnergy >= energyAtReport) {
        const soc = Math.min(car.limit, car.battery + (charger.sessionEnergy - energyAtReport) / kwhPerPct);
        if (soc > car.battery + 0.05) socEstimate = soc;
    }

    // Strømstyring smartlading. «Behov dekket» = bilen har fått det den trenger og står på
    // minimumsstrøm til den selv melder ferdig → bilens egne tall under tar over.
    if (smart?.active && !smart.needCovered) {
        const base = { remainingKwh: smart.remainingKwh, amps: smart.targetAmps, status: smart.status, socEstimate };
        // Planens frist (klar-tiden). Fridag: fristen gjelder ikke (full nattstrøm til behovet er
        // dekket). Etter fristen, men ikke ferdig: integrasjonen sikter på bufferen (frist + 1 t)
        // i dag – ikke fristen i morgen, som nextClock ellers ville gitt.
        let deadline = smart.freeDay ? null : nextClock(smart.readyTime, now);
        if (deadline && smart.catchingUp) {
            deadline = new Date(deadline); deadline.setDate(deadline.getDate() - 1); deadline.setHours(deadline.getHours() + 1);
            if (deadline <= now) deadline = null;
        }
        // Integrasjonens eget anslag ved den strømmen som faktisk er valgt (timer_til_ferdig,
        // 1/11-2026 i begge regimer) – forankret i når den regnet det ut (maks hvert 5. min).
        // Lite behov klemmes opp til 6 A og blir ferdig lenge før fristen; vis det.
        if (smart.hoursLeft != null) {
            const time = new Date((smart.updatedAt || now).getTime() + smart.hoursLeft * 3600000);
            if (time > now) return { time, source: 'smart', deadline, ...base };
        }
        // Anslag passert (bilen trakk mindre enn antatt) eller mangler (eldre integrasjon) →
        // planens frist, ellers vanlig kjede under
        if (deadline) return { time: deadline, source: 'smart-plan', deadline, ...base };
    }
    if (car.timeToFull && fresh) {
        return { time: car.timeToFull, source: 'car', remainingKwh: null, socEstimate };
    }
    const power = charger?.power ?? 0;
    if (kwhPerPct > 0 && car.battery != null && car.limit != null && power > 100) {
        const soc = socEstimate ?? car.battery;
        const remainingKwh = Math.max(0, (car.limit - soc) * kwhPerPct);
        const hours = remainingKwh / (power / 1000);
        return { time: new Date(now.getTime() + hours * 3600000), source: 'estimate', remainingKwh, socEstimate };
    }
    if (car.timeToFull) return { time: car.timeToFull, source: 'car-stale', remainingKwh: null, socEstimate };
    return null;
}

// smart = Strømstyring sitt anslag (begge regimer), smart-plan = planens frist når anslaget mangler/er passert
export const FINISH_LABEL = { smart: '≈ Ferdig', 'smart-plan': 'Planlagt ferdig', car: 'Ferdig', estimate: '≈ Ferdig', 'car-stale': 'Ferdig (bilens anslag)' };
// Kilder der tallene kommer fra Strømstyring (vises som «· Strømstyring» i utvidet visning)
export const isSmartFinish = (source) => source === 'smart' || source === 'smart-plan';
