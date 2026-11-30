// Kobling mot Strømstyring-integrasjonen i HA (custom_components/stromstyring).
// Integrasjonen styrer bl.a. billaderen etter tariff og reduserer enheter når huset nærmer seg
// kapasitetsmålet. Billaderen (nov 2026): dag-tariff = dagnivå 6 A (laveste strøm bilene lader
// på), natt-tariff = smartlading – strømmen regnes ut fra bilens behov og fordeles jevnt fram til
// klar-tiden 05:00 (6–25 A, på nytt maks hvert 5. min); uten kjent bil fast nattstrøm 25 A;
// helg/helligdag PÅ DAGTID (tariffsensorens «helgetariff») full nattstrøm til behovet er dekket.
// Per enhet finnes:
//   sensor.global_load_manager_<navn>_state     (boost = nattnivå | normal = dagnivå | redusert_N; attr entity_id = enheten den styrer)
//   select.global_load_manager_<navn>_override  (auto | override | override_unless_critical | override_til_tariffendring)
// «override_unless_critical» = integrasjonen hopper over tariff-grunnivå og vanlige reduksjoner
// for enheten, men reduserer den likevel når alle auto-enheter er uttømt. NB: smartladingen
// kjører OGSÅ i denne modusen (koordinatoren hopper bare over «override»/«…til_tariffendring»),
// så om natten kan den overskrive et manuelt valg når målet endres. Å sette overstyring endrer
// IKKE strømmen – flisen må selv sette 25 A. Tilbake til «auto» re-appliserer tariff-grunnivået.

import { haId, LOAD_MANAGER } from './ha-entities';

export const OVERRIDE_UNLESS_CRITICAL = 'override_unless_critical';
export const OVERRIDE_UNTIL_TARIFF = 'override_til_tariffendring';

// Merket ved siden av «Strømstyring» (raden farges når overstyringen er på)
export const OVERRIDE_LABEL = {
    auto: 'Automatisk',
    override: 'Overstyrt',
    override_unless_critical: 'Unntatt kritisk',
    override_til_tariffendring: 'Til tariffendring',
};

// Overstyringsknappene («Lad nå» på laderen, «Varm nå» på berederen) lar brukeren velge mellom to
// varianter (brukerønske 30/11-2026). Slik behandler integrasjonen dem (coordinator.py):
// • override_til_tariffendring: enheten røres ikke i det hele tatt – verken tariffplan,
//   smartlading/smartvarme eller kapasitetsreduksjoner, heller ikke ved kritisk kapasitet. Ved
//   neste EKTE tariffskifte settes den tilbake til «auto» og får grunnivået (boost-vinduets
//   kanter teller ikke).
// • override_unless_critical: fredet fra tariffplanen og vanlige reduksjoner til brukeren slår den
//   av, men reduseres når alle auto-enheter er uttømt («kritisk»). Smartlading/smartvarme kjører
//   fortsatt og kan sette et annet nivå om natten når målet endres.
// Ingen av dem endrer selve nivået – knappen setter full strøm / full effekt i samme slengen.
export const isOverrideActive = (override) =>
    !!override && override !== 'auto' && override !== 'unknown' && override !== 'unavailable';

// «natt-tariffen starter» / «dag-tariffen starter» – brukes etter «til» og «før»
export const untilTariffText = (lm) => (
    lm?.tariff === 'natt' ? 'dag-tariffen starter'
        : lm?.tariff === 'dag' ? 'natt-tariffen starter'
            : 'neste tariffskifte');

export const overrideChoices = (lm) => [
    {
        mode: OVERRIDE_UNTIL_TARIFF,
        title: 'Til tariffendring',
        text: `Holder til ${untilTariffText(lm)}, og går så tilbake til automatikk av seg selv. Reduseres ikke, heller ikke ved kritisk kapasitet.`,
    },
    {
        mode: OVERRIDE_UNLESS_CRITICAL,
        title: 'Unntatt kritisk',
        text: 'Holder til du slår den av. Reduseres bare når kapasiteten er kritisk.',
    },
];

// Kort undertekst til Strømstyring-raden mens overstyringen er på (én linje, ~34 tegn)
export function overrideRowText(lm, override) {
    if (override === OVERRIDE_UNTIL_TARIFF) return `Holder til ${untilTariffText(lm)}`;
    if (override === OVERRIDE_UNLESS_CRITICAL) return lm?.critical ? 'Kritisk kapasitet – reduseres likevel' : 'Holder til du slår den av';
    return 'Strømstyringen rører den ikke';
}

// Per-enhet-tilstand. «boost» = enheten står på nattnivået sitt (for laderen: smartladingens
// mål eller fast nattstrøm), «normal» = dagnivå. Ikke «full strøm» – det avgjør smartladingen.
export function loadManagerStateText(state) {
    if (!state || state === 'unknown' || state === 'unavailable') return '';
    if (state === 'boost') return 'Nattnivå';
    if (state === 'normal') return 'Dagnivå';
    const m = /^redusert_(\d+)$/.exec(state);
    if (m) return `Redusert ${m[1]} steg`;
    return state;
}

// Husets modus (sensor.global_load_manager_mode) i klartekst
const HOUSE_MODE_TEXT = {
    normal: 'dagnivå, ingen reduksjoner',
    boost: 'nattnivå, ingen reduksjoner',
    reduserer: 'reduserer enheter mot kapasitetsmålet',
    kritisk: 'kritisk kapasitet – også fredede enheter reduseres',
};
export const houseModeText = (mode) => (!mode || mode === 'unknown' || mode === 'unavailable') ? '' : (HOUSE_MODE_TEXT[mode] || mode);

// Smartlading (sensor.global_load_manager_<navn>_smart_charging): kun aktiv om natten. State =
// mål-ampere, attributter = regnestykket: bil, identifisert, batteri_start_pct, batteri_sist_pct,
// ladegrense_pct, kwh_per_pct, ampere_avvik, behov_kwh, levert_kwh (fra laderens økt-energi –
// presis), gjenstaar_kwh, ferdig_tid (HH:MM = konfigurert klar-tid = planens FRIST),
// timer_til_frist, timer_til_ferdig + estimert_ferdig (HH:MM; null når behovet er dekket) =
// integrasjonens eget ANSLAG ved den strømmen som faktisk er valgt (gjenstående kWh /
// (mål − ampere_avvik) / (V × faser)), fridag, natt_tariff_til («Mon 06:00», strftime %a),
// maal_ampere, status («beregnet» | «etter ferdig-tid — tar igjen i bufferen» | «behov dekket —
// minimumsstrøm» | «helg/helligdag på dagtid — full nattstrøm» | «ikke natt» | «ingen bil
// tilkoblet» | «…— fast nattstrøm»).
//
// To regimer (okt/nov 2026):
// • Natt (22–06, også i helgen): ladingen fordeles jevnt fram til fristen ferdig_tid. Lite behov
//   klemmes opp til minimumsstrømmen (6 A) og blir ferdig lenge før fristen – derfor viser
//   dashbordet anslaget («≈ Ferdig 00:20») og nevner fristen ved siden av.
// • Fridag = natt-tariff i dagvinduet 06–22 (helg/helligdag, tariffsensorens «helgetariff»):
//   full nattstrøm til behovet er dekket, fristen gjelder IKKE.
// Anslaget regnes ved sensorens siste oppdatering (maks hvert 5. min) → forankres i `updatedAt`.
// Før 1/11-2026 var timer_til_ferdig tiden til fristen på vanlige netter; nå er det et anslag i
// begge regimer (1/11-2026, brukerens endring i integrasjonen).
// NB: krever kWh per % satt per bil i Strømstyring – ellers «fast nattstrøm» uten attributter.
export function smartChargingOf(dev) {
    if (!dev) return null;
    const a = dev.attributes || {};
    const num = (v) => (v == null || v === '' || isNaN(Number(v)) ? null : Number(v));
    const status = a.status || '';
    // Prognosen på dagtid (nov 2026) har også bil + ferdig_tid, men er IKKE aktiv smartlading
    const forecast = a.prognose === true;
    const active = !forecast && a.bil != null && a.ferdig_tid != null;
    return {
        status,
        active,
        forecast,
        forecastSoc: num(a.batteri_estimert_pct),
        chargeHours: num(a.ladetid_timer),
        nightStart: a.natt_start || null,
        marginMin: num(a.margin_min),
        tariffMarginMin: num(a.margin_natt_tariff_min),
        car: a.bil || null,
        socStart: num(a.batteri_start_pct),
        socLast: num(a.batteri_sist_pct),
        limit: num(a.ladegrense_pct),
        kwhPerPct: num(a.kwh_per_pct),
        ampOffset: num(a.ampere_avvik),
        needKwh: num(a.behov_kwh),
        deliveredKwh: num(a.levert_kwh),
        remainingKwh: num(a.gjenstaar_kwh),
        readyTime: a.ferdig_tid || null,
        deadlineHours: num(a.timer_til_frist),
        hoursLeft: num(a.timer_til_ferdig),
        estimatedClock: a.estimert_ferdig || null,
        freeDay: a.fridag === true,
        cheapUntil: a.natt_tariff_til || null,
        catchingUp: status.startsWith('etter ferdig-tid'),
        needCovered: status.startsWith('behov dekket'),
        targetAmps: num(a.maal_ampere) ?? num(dev.state),
        updatedAt: dev.lastUpdated ? new Date(dev.lastUpdated) : null,
    };
}

// «Mon 06:00» (HA kjører med engelsk C-locale) → «man. 06:00»
const DAY_NB = { mon: 'man.', tue: 'tir.', wed: 'ons.', thu: 'tor.', fri: 'fre.', sat: 'lør.', sun: 'søn.' };
export function cheapUntilText(s) {
    if (!s) return '';
    const m = /^([A-Za-zæøåÆØÅ]+)\.?\s+(\d{1,2}:\d{2})$/.exec(String(s).trim());
    if (!m) return String(s);
    const day = DAY_NB[m[1].slice(0, 3).toLowerCase()];
    return day ? `${day} ${m[2]}` : String(s);
}

// ── Ladeplan for natta ─────────────────────────────────────────────────────────────────────
// Svarer på «er bilen klar i morgen tidlig?». To kilder i samme sensor:
// • forecast (dag-tariff, bil tilkoblet, `prognose: true`, nov 2026): integrasjonens prognose ved
//   FULL nattstrøm fra natt_start – ladetid_timer, margin_min mot fristen (negativ = rekker ikke,
//   da er anbefalt_start satt) og margin_natt_tariff_min mot natt-tariffens slutt. Tidligst mulig
//   ferdig-tid: smartladingen strekker i praksis ladingen mot fristen. Derfor er margin / «rekker
//   det» hovedbudskapet, ikke klokkeslettet.
// • night (smartladingen er aktiv): anslaget ved valgt strøm mot fristen (timer_til_ferdig /
//   timer_til_frist). Ikke på fridag (fristen gjelder ikke) eller når behovet er dekket.
// Alle tidspunkt regnes som Date fra sensorens oppdateringstid + varighet/margin, så vi slipper
// å gjette døgn fra «HH:MM». null når det ikke finnes noen plan (eller behovet er 0).
export const PLAN_TIGHT_MIN = 15;
const MIN = 60000, HOUR = 3600000;

// Første «HH:MM» etter `after` (valgfri engelsk ukedag «Mon» må stemme)
const DAY_INDEX = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
function clockAfter(hhmm, after, dayAbbr) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
    if (!m) return null;
    const want = dayAbbr ? DAY_INDEX[String(dayAbbr).slice(0, 3).toLowerCase()] : undefined;
    const d = new Date(after);
    d.setHours(Number(m[1]), Number(m[2]), 0, 0);
    for (let i = 0; i < 8; i++) {
        if (d >= after && (want == null || d.getDay() === want)) return d;
        d.setDate(d.getDate() + 1);
    }
    return null;
}

export function chargePlanOf(smart, now = new Date()) {
    if (!smart) return null;
    const anchor = smart.updatedAt || now;
    let plan = null;

    if (smart.forecast) {
        if (smart.chargeHours == null || !(smart.chargeHours > 0) || smart.marginMin == null) return null;
        // natt_start er «22:00» i kveld (eller «nå» hvis vinduet alt er åpent)
        const floor = new Date(anchor.getTime() - MIN);
        const start = clockAfter(smart.nightStart, floor) || anchor;
        const done = new Date(start.getTime() + smart.chargeHours * HOUR);
        const deadline = new Date(done.getTime() + smart.marginMin * MIN);
        plan = {
            kind: 'forecast', start, done, deadline,
            marginMin: smart.marginMin,
            tariffEnd: smart.tariffMarginMin != null ? new Date(done.getTime() + smart.tariffMarginMin * MIN) : null,
            recommendedStart: smart.marginMin < 0 ? new Date(deadline.getTime() - smart.chargeHours * HOUR) : null,
            hours: smart.chargeHours, needKwh: smart.needKwh, socFrom: smart.forecastSoc, amps: null,
        };
    } else if (smart.active && !smart.freeDay && !smart.needCovered && smart.hoursLeft != null && smart.deadlineHours != null) {
        const done = new Date(anchor.getTime() + smart.hoursLeft * HOUR);
        const deadline = new Date(anchor.getTime() + smart.deadlineHours * HOUR);
        const [day, clock] = String(smart.cheapUntil || '').trim().split(/\s+/);
        plan = {
            kind: 'night', start: anchor, done, deadline,
            marginMin: Math.round((deadline - done) / MIN),
            tariffEnd: clock ? clockAfter(clock, anchor, day) : null,
            recommendedStart: null,
            hours: smart.hoursLeft, needKwh: smart.remainingKwh, socFrom: null, amps: smart.targetAmps,
        };
    }
    if (!plan) return null;

    plan.now = now;
    plan.car = smart.car;
    plan.socTo = smart.limit;
    plan.readyClock = smart.readyTime || clockText(plan.deadline);
    plan.makesDeadline = plan.marginMin >= 0;
    plan.tone = plan.marginMin < 0 ? 'late' : plan.marginMin < PLAN_TIGHT_MIN ? 'tight' : 'ok';
    plan.tariffMarginMin = plan.tariffEnd ? Math.round((plan.tariffEnd - plan.done) / MIN) : null;
    plan.makesTariff = plan.tariffMarginMin == null ? null : plan.tariffMarginMin >= 0;
    plan.cheapUntilText = cheapUntilText(smart.cheapUntil);
    return plan;
}

// Laderen lader NÅ på dagtid (typisk «Lad nå»): da er prognosen for natta («rekker ikke 05:00»)
// misvisende – den forutsetter at ladingen først starter ved natt_start. Gir anslått ferdig-tid
// ved effekten laderen leverer nå (prognosens behov_kwh / effekt), eller null når prognosen
// fortsatt gjelder: overstyrt → alltid anslaget; automatikk (dagnivå 6 A) → bare når ladingen
// blir ferdig før natta begynner.
export function chargingNowEstimate(lm, powerW, now = new Date()) {
    const smart = lm?.smart;
    if (!smart?.forecast || !(powerW > 100) || !(smart.needKwh > 0)) return null;
    const done = new Date(now.getTime() + (smart.needKwh / (powerW / 1000)) * HOUR);
    if (!lm.overrideActive) {
        const nightStart = clockAfter(smart.nightStart, now);
        if (!nightStart || done > nightStart) return null;
    }
    return { done, needKwh: smart.needKwh };
}

export const clockText = (date) => (date ? date.toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' }) : '');

// 95 → «1 t 35 min», 30 → «30 min», 120 → «2 t»
export function durationText(minutes) {
    const min = Math.abs(Math.round(minutes));
    if (min < 60) return `${min} min`;
    const h = Math.floor(min / 60), m = min % 60;
    return m ? `${h} t ${m} min` : `${h} t`;
}

// Merket øverst i planen: «Rekker 05:00» / «Knapp margin» / «Rekker ikke 05:00»
export const planVerdictText = (plan) => (
    plan.tone === 'late' ? `Rekker ikke ${plan.readyClock}`
        : plan.tone === 'tight' ? `Knapp margin til ${plan.readyClock}`
            : `Rekker ${plan.readyClock}`);

// Kort tekst til sammendrag (header, lader-kort): «lades i natt, ferdig ≈ 04:30» / «rekker ikke 05:00»
export function planShortText(plan) {
    if (!plan) return '';
    if (!plan.makesDeadline) return `rekker ikke ${plan.readyClock} (ferdig ≈ ${clockText(plan.done)})`;
    return plan.kind === 'forecast' ? `lades i natt, ferdig ≈ ${clockText(plan.done)}` : `ferdig ≈ ${clockText(plan.done)}`;
}

const ampsText = (smart) => (smart?.targetAmps != null ? `${Math.round(smart.targetAmps)} A` : '');
const prettyStatus = (status) => {
    const t = String(status).replace(/\s+—\s+/g, ' – ');
    return t.charAt(0).toUpperCase() + t.slice(1);
};

// Én linje om hva smartladingen gjør akkurat nå (utvidet visning). '' når den ikke er i spill.
export function smartStatusText(smart) {
    if (!smart?.status || smart.status === 'ikke natt' || smart.status === 'av') return '';
    const a = ampsText(smart);
    if (smart.active) {
        if (smart.needCovered) return `Behovet er dekket – holder minimumsstrøm${a ? ` (${a})` : ''} til bilen sier seg ferdig`;
        if (smart.freeDay) return `Helg/helligdag på dagtid – full nattstrøm${a ? ` (${a})` : ''} til behovet er dekket${smart.cheapUntil ? `, natt-tariff til ${cheapUntilText(smart.cheapUntil)}` : ''}`;
        const est = smart.estimatedClock ? ` – anslått ferdig ${smart.estimatedClock}` : '';
        if (smart.catchingUp) return `Etter fristen ${smart.readyTime} – tar igjen i bufferen${a ? ` (${a})` : ''}${est}`;
        return `Fordeler ladingen fram til fristen ${smart.readyTime}${a ? ` (${a} nå)` : ''}${est}`;
    }
    return prettyStatus(smart.status);
}

// Kort undertekst til Strømstyring-raden (kort og flis) når laderen er i automatikk: hva
// integrasjonen gjør med laderen akkurat nå. Må få plass på én linje i kortet på 390 px (~34 tegn),
// så tariffen nevnes bare når smartladingen ikke er aktiv (aktiv smartlading = natt-tariff).
export function loadManagerRowText(lm) {
    if (!lm) return '';
    const smart = lm.smart;
    const a = ampsText(smart);
    if (smart?.active) {
        if (smart.needCovered) return `Behovet dekket${a ? ` · holder ${a}` : ''}`;
        if (smart.freeDay) return `Fridag · full nattstrøm${a ? ` ${a}` : ''}`;
        if (smart.catchingUp) return `Tar igjen etter ${smart.readyTime}${a ? ` · ${a}` : ''}`;
        return `Smartlading${a ? ` ${a}` : ''} · ${smart.estimatedClock ? `klar ≈ ${smart.estimatedClock}` : `ferdig ${smart.readyTime}`}`;
    }
    // Dagtid med bil tilkoblet: prognosen forteller når smartladingen tar over
    if (smart?.forecast && smart.nightStart) return `${lm.stateText || 'Dagnivå'} · smartlading fra ${smart.nightStart}`;
    const main = smart?.status && smart.status !== 'ikke natt' && smart.status !== 'av' ? prettyStatus(smart.status) : lm.stateText;
    return [main, lm.tariff ? `tariff ${lm.tariff}` : ''].filter(Boolean).join(' · ') || 'Lader etter tariffplanen';
}

// Estimert batteri-% for bilen på laderen (sensor.global_load_manager_<navn>_estimated_battery,
// okt 2026): integrasjonen følger bilens %-rapporter mot laderens økt-energi og framskriver
// imellom (bilens siste % + levert kWh siden / kWh per %), uavhengig av tariff. Attributter:
// bil, siste_rapport_pct, ladet_siden_rapport_kwh, kwh_per_pct, ladegrense_pct. Ukjent/unavailable
// når ingen kjent bil står på laderen. Foretrekkes over dashbordets egen historikk-baserte
// utregning (samme tall på alle skjermer, ingen historikk-oppslag).
export function socEstimateOf(dev) {
    if (!dev) return null;
    const pct = Number(dev.state);
    if (dev.state == null || dev.state === 'unknown' || dev.state === 'unavailable' || isNaN(pct)) return null;
    const a = dev.attributes || {};
    const num = (v) => (v == null || v === '' || isNaN(Number(v)) ? null : Number(v));
    return {
        pct,
        car: a.bil || null,
        lastReportPct: num(a.siste_rapport_pct),
        chargedKwh: num(a.ladet_siden_rapport_kwh),
        kwhPerPct: num(a.kwh_per_pct),
        limit: num(a.ladegrense_pct),
    };
}

// Smartvarme (varmtvannsbereder, nov 2026): på natt-tariff velger integrasjonen det laveste
// effekttrinnet som får tanken opp til målet før klar-tiden. Regnestykket ligger som
// smartvarme_*-attributter på sensor.global_load_manager_<navn>_state: status («beregnet» |
// «varm — venter på lavt nivå» | «etter ferdig-tid — fullt nivå i bufferen» | «helg/helligdag på
// dagtid — fullt nivå» | «mangler temperatur — fullt nivå» | «ikke natt»), nivaa (valgt trinn,
// «1250w»), temperatur, maal, ferdig_tid (fristen, HH:MM), maalt_effekt_w ({trinn: W}, lært), og
// bare ved «beregnet»: gjenstaar_grader, timer_til_frist, timer_til_ferdig (på valgt trinn),
// estimert_ferdig (HH:MM) og rekker_fristen. «ikke natt» har bare status. Regnes på nytt hvert
// 5. min, mens sensorens last_updated flytter seg oftere (minstenivaa_verdi følger temperaturen) –
// tidspunkt hentes derfor fra klokkeslettene i attributtene, ikke fra updatedAt + varighet.
// Visningslogikken ligger i services/smart-heat.js.
export function smartHeatOf(dev) {
    const a = dev?.attributes;
    if (!a || a.smartvarme_status == null) return null;
    const num = (v) => (v == null || v === '' || isNaN(Number(v)) ? null : Number(v));
    const status = String(a.smartvarme_status);
    const kind = status.startsWith('beregnet') ? 'plan'
        : status.startsWith('varm') ? 'warm'
        : status.startsWith('etter ferdig-tid') ? 'buffer'
        : status.startsWith('helg') ? 'freeDay'
        : status.startsWith('mangler temperatur') ? 'noTemp'
        : status === 'ikke natt' ? 'idle'
        : 'other';
    return {
        status,
        kind,
        level: a.smartvarme_nivaa || null,
        temp: num(a.smartvarme_temperatur),
        target: num(a.smartvarme_maal),
        readyClock: a.smartvarme_ferdig_tid || null,
        measured: a.smartvarme_maalt_effekt_w && typeof a.smartvarme_maalt_effekt_w === 'object' ? a.smartvarme_maalt_effekt_w : {},
        need: num(a.smartvarme_gjenstaar_grader),
        deadlineHours: num(a.smartvarme_timer_til_frist),
        hours: num(a.smartvarme_timer_til_ferdig),
        estimatedClock: a.smartvarme_estimert_ferdig || null,
        makesDeadline: a.smartvarme_rekker_fristen == null ? null : a.smartvarme_rekker_fristen === true,
        guard: heatGuardOf(a),
    };
}

// Nødpåfylling («minstenivå»-vakta i integrasjonen, minstenivaa_*-attributter på samme sensor):
// på DAG-tariff og bare med overstyring = auto. Leser sensoren under `start_under` to ganger på
// rad, settes enheten på nattnivået (`nivaa`) til sensoren er over `stopp_over` (eller til
// tariffskiftet). `klar` = armert: etter en fylling må sensoren over start + 2° før den kan slå
// inn igjen. `tilfoert_kwh` finnes bare mens fyllingen pågår; `fyllinger_i_dag`/`kwh_i_dag` telles
// opp først når en fylling er FERDIG. Ingen starttid og intet anslag for når den er ferdig.
// null når vakta ikke er satt opp for enheten.
function heatGuardOf(a) {
    if (a.minstenivaa_aktiv == null && a.minstenivaa_start_under == null) return null;
    const num = (v) => (v == null || v === '' || isNaN(Number(v)) ? null : Number(v));
    return {
        active: a.minstenivaa_aktiv === true,
        armed: a.minstenivaa_klar !== false,
        value: num(a.minstenivaa_verdi),
        start: num(a.minstenivaa_start_under),
        stop: num(a.minstenivaa_stopp_over),
        level: a.minstenivaa_nivaa || null,
        addedKwh: num(a.minstenivaa_tilfoert_kwh),
        fillsToday: num(a.minstenivaa_fyllinger_i_dag) ?? 0,
        kwhToday: num(a.minstenivaa_kwh_i_dag) ?? 0,
    };
}

const isLmState = (id) => /^sensor\.global_load_manager_.+_state$/.test(id);
const isLmOverride = (id) => /^select\.global_load_manager_.+_override$/.test(id);

export const allOverrideSelects = (devices) =>
    devices.filter(d => !d.settings?.isComposite && isLmOverride(d.id));

// Finn Strømstyring-enheten som styrer denne laderen.
// settings.loadManagerOverrideEntityId: '' = auto (match på entity_id-attributtet), 'none' = av,
// ellers en konkret select.*_override.
export function findLoadManager(devices, charger, settings = {}) {
    const choice = settings.loadManagerOverrideEntityId;
    if (choice === 'none') return null;

    let overrideDev = null;
    let stateDev = null;

    if (choice) {
        overrideDev = devices.find(d => d.id === choice) || null;
        if (!overrideDev) return null;
        stateDev = devices.find(d => d.id === choice.replace(/^select\./, 'sensor.').replace(/_override$/, '_state')) || null;
    } else {
        // Auto: enhetssensoren har attributtet entity_id = det den styrer (laderens strømgrense).
        // Zaptec: number.*_circuit_available_current ligger på en EGEN HA-enhet (kretsen), ikke
        // laderens — den er derfor ikke i composite-ens entityIds. Match også på felles prefiks
        // («outdoor_car_charger» fra sensor.outdoor_car_charger_power / _mode).
        const targets = new Set([
            charger?.settings?.availableCurrentEntityId,
            ...(charger?.entityIds || []),
        ].filter(Boolean));
        const prefixes = [
            charger?.capabilitiesObj?.measure_power?.entity_id?.split('.')[1]?.replace(/_power$/, ''),
            charger?.capabilitiesObj?.charge_mode?.entity_id?.split('.')[1]?.replace(/_mode$/, ''),
        ].filter(Boolean);
        if (targets.size === 0 && prefixes.length === 0) return null;
        const controls = (d) => {
            const eid = d.attributes?.entity_id || '';
            if (targets.has(eid)) return true;
            const obj = eid.split('.')[1] || '';
            return prefixes.some(p => obj.startsWith(p + '_'));
        };
        stateDev = devices.find(d => isLmState(d.id) && controls(d)) || null;
        if (!stateDev) return null;
        overrideDev = devices.find(d => d.id === stateDev.id.replace(/^sensor\./, 'select.').replace(/_state$/, '_override')) || null;
        if (!overrideDev) return null;
    }

    const tariffDev = devices.find(d => d.id === haId(LOAD_MANAGER.tariff));
    const modeDev = devices.find(d => d.id === haId(LOAD_MANAGER.mode));
    const override = overrideDev.state || 'auto';
    return {
        overrideEntityId: overrideDev.id,
        override,
        overrideActive: override !== 'auto' && override !== 'unknown' && override !== 'unavailable',
        state: stateDev?.state || '',
        stateText: loadManagerStateText(stateDev?.state),
        stepsReduced: Number(stateDev?.attributes?.steg_redusert ?? 0) || 0,
        tariff: tariffDev?.state || '',
        mode: modeDev?.state || '',
        critical: modeDev?.state === 'kritisk',
        smart: smartChargingOf(stateDev ? devices.find(d => d.id === stateDev.id.replace(/_state$/, '_smart_charging')) : null),
        socEstimate: socEstimateOf(stateDev ? devices.find(d => d.id === stateDev.id.replace(/_state$/, '_estimated_battery')) : null),
        heat: smartHeatOf(stateDev),
    };
}
