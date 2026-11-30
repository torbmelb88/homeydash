// Smartvarme for varmtvannsberederen (Strømstyring, nov 2026) – ren visningslogikk.
// Rådataene leses av smartHeatOf (load-manager.js) og ligger på lm.heat (findLoadManager).
// Integrasjonen velger om natten det laveste effekttrinnet som rekker måltemperaturen før fristen:
// tid på et trinn = grader som gjenstår / (tempo på fullt trinn × målt effekt / målt effekt på
// fullt trinn). Sensoren oppgir bare tiden på VALGT trinn, men tiden på de andre følger av
// effektforholdet (timer × W valgt / W trinn) – tempoet (7,2 °C/t) trengs derfor ikke her.

import { durationText, isOverrideActive, untilTariffText, OVERRIDE_UNTIL_TARIFF, OVERRIDE_UNLESS_CRITICAL } from './load-manager';

export const HEAT_TIGHT_MIN = 15;

// «1250w» → 1250, «3 kW» → 3000, «Off» → 0
export const levelWatts = (level) => {
    const m = /(\d+(?:[.,]\d+)?)\s*(k?)w/i.exec(String(level ?? ''));
    return m ? Number(m[1].replace(',', '.')) * (m[2] ? 1000 : 1) : 0;
};

export const levelText = (level) => {
    const w = levelWatts(level);
    if (w > 0) return `${Math.round(w)} W`;
    return !level || /^(off|av)$/i.test(String(level)) ? 'Av' : String(level);
};

// «03:01» ± minutter → «HH:MM» (døgnet rundt)
function shiftClock(hhmm, minutes) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
    if (!m) return '';
    const t = (((Number(m[1]) * 60 + Number(m[2]) + Math.round(minutes)) % 1440) + 1440) % 1440;
    return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

const tempText = (v, decimals = 1) => (v == null || isNaN(v) ? '–' : `${Number(v).toFixed(decimals).replace('.', ',')}°`);

// Regnestykket som tidslinje: én rad per trinn (lavest først, slik integrasjonen prøver dem) på
// en felles akse fra nå til fristen. `actualLevel` settes når kapasitetsvakta har strupet
// berederen til et annet trinn enn det valgte. null når sensoren ikke har regnet (annen status).
export function heatPlanOf(heat, levels = [], actualLevel = null) {
    if (!heat || heat.kind !== 'plan' || !(heat.hours > 0) || !(heat.deadlineHours > 0)) return null;
    const real = (level) => Number(heat.measured?.[level]) || levelWatts(level);
    const chosenWatts = real(heat.level);
    if (!(chosenWatts > 0)) return null;

    const ids = [...new Set([...levels, heat.level])]
        .filter(l => levelWatts(l) > 0)
        .sort((a, b) => levelWatts(a) - levelWatts(b));
    const marginMin = Math.round((heat.deadlineHours - heat.hours) * 60);
    const late = heat.makesDeadline === false || marginMin < 0;
    const tone = late ? 'late' : marginMin < HEAT_TIGHT_MIN ? 'tight' : 'ok';
    // Litt luft til høyre så fristmerket ikke klistres i kanten
    const axis = Math.max(heat.deadlineHours, heat.hours) * 1.04;
    const pct = (h) => Math.max(0, Math.min(100, (h / axis) * 100));

    const rows = ids.map(level => {
        const chosen = level === heat.level;
        const hours = chosen ? heat.hours : heat.hours * chosenWatts / real(level);
        const makes = hours <= heat.deadlineHours;
        const doneClock = heat.estimatedClock ? shiftClock(heat.estimatedClock, (hours - heat.hours) * 60) : '';
        // Lavere trinn som så vidt rekker det, velges ikke: integrasjonen krever 10 % margin
        // (20 % for å gå ned et trinn)
        const narrow = !chosen && makes && real(level) < chosenWatts;
        const time = durationText(hours * 60);
        return {
            level,
            label: levelText(level),
            chosen,
            actual: !chosen && actualLevel != null && level === actualLevel,
            slow: !chosen && !makes,
            endPct: pct(hours),
            text: !chosen && !makes ? `${time} – for sakte`
                : narrow ? `${time} – for knapt`
                : `${time}${doneClock ? ` · ≈ ${doneClock}` : ''}`,
        };
    });

    return {
        tone,
        late,
        marginMin,
        rows,
        deadlinePct: pct(heat.deadlineHours),
        readyClock: heat.readyClock || '',
        doneClock: heat.estimatedClock || '',
        chosenLabel: levelText(heat.level),
        hours: heat.hours,
        need: heat.need,
        temp: heat.temp,
        target: heat.target,
        // Rekker den ikke: hvor varm tanken er ved fristen, og når buffertimen (frist + 1 t) slutter
        tempAtDeadline: late && heat.temp != null && heat.need != null ? heat.temp + heat.need * heat.deadlineHours / heat.hours : null,
        bufferEnd: heat.readyClock ? shiftClock(heat.readyClock, 60) : '',
        throttledTo: actualLevel != null && actualLevel !== heat.level ? levelText(actualLevel) : null,
    };
}

export const heatVerdictText = (plan) => (
    plan.tone === 'late' ? `Rekker ikke ${plan.readyClock}`
        : plan.tone === 'tight' ? `Knapp margin til ${plan.readyClock}`
            : `Rekker ${plan.readyClock}`);

// Høyeste effekttrinn berederen har («3000w») – det «Varm nå» setter. null uten effektvelger.
export function fullLevelOf(device) {
    const levels = (device?.capabilitiesOptions?.power_mode?.values || []).map(v => v.id).filter(l => levelWatts(l) > 0);
    return levels.sort((a, b) => levelWatts(b) - levelWatts(a))[0] || null;
}

// Alt smartvarme-seksjonen trenger for én bereder. `kind`:
//   plan     – sensoren har regnet (tidslinje + tall)
//   override – en overstyring er på. Planen vises ikke: med «override»/«…til_tariffendring»
//              hoppes smartvarmen over i integrasjonen (smartvarme-attributtene er da gamle), og
//              med «…unless_critical» står berederen på det brukeren valgte, ikke på valgt trinn
//   warm | buffer | freeDay | noTemp | guard | idle | other – statuslinje med ikon og forklaring
// null når Strømstyring ikke har smartvarme for enheten.
export function smartHeatView(device, lm) {
    const heat = lm?.heat;
    if (!heat) return null;
    const caps = device?.capabilitiesObj || {};
    const levels = (device?.capabilitiesOptions?.power_mode?.values || []).map(v => v.id);
    const steps = levels.filter(l => levelWatts(l) > 0).sort((a, b) => levelWatts(a) - levelWatts(b));
    const actual = caps.power_mode?.value ?? null;
    const liveTemp = caps.measure_temperature?.value ?? heat.temp;
    const full = levelText(steps[steps.length - 1] || heat.level);
    const base = {
        heat,
        tempText: liveTemp == null ? '–' : `${tempText(liveTemp)}${heat.target != null ? ` av ${tempText(heat.target, 0)}` : ''}`,
        levelText: levelText(actual ?? heat.level),
        bars: Math.max(0, steps.indexOf(actual) + 1),
        barCount: steps.length || 3,
    };
    const status = (kind, tone, title, text) => ({ ...base, kind, tone, title, text, plan: null });

    if (isOverrideActive(lm.override)) {
        if (lm.override === OVERRIDE_UNTIL_TARIFF) {
            return status('override', 'warn', 'Overstyrt til tariffendring',
                `Strømstyringen rører ikke berederen før ${untilTariffText(lm)}, heller ikke ved kritisk kapasitet. Da går den tilbake til automatikk av seg selv.`);
        }
        if (lm.override === OVERRIDE_UNLESS_CRITICAL) {
            return status('override', 'warn', 'Overstyrt – unntatt kritisk',
                lm.critical
                    ? 'Kapasiteten er kritisk, så berederen reduseres likevel.'
                    : 'Fredet fra tariffplanen og vanlige reduksjoner til du slår det av. Reduseres likevel ved kritisk kapasitet, og smartvarmen kan velge et annet trinn om natten.');
        }
        return status('override', 'warn', 'Overstyrt – smartvarmen står stille',
            'Strømstyringen rører ikke berederen så lenge overstyringen er på.');
    }

    if (heat.kind === 'plan') {
        const throttled = lm.stepsReduced > 0 && actual != null && actual !== heat.level;
        const plan = heatPlanOf(heat, levels, throttled ? actual : null);
        if (plan) return { ...base, kind: 'plan', tone: plan.tone, plan };
    }
    const ready = heat.readyClock || 'fristen';
    switch (heat.kind) {
        case 'warm':
            return status('warm', 'ok', 'Varm – venter på lavt trinn',
                `Tanken er nær målet og elementet har slått seg av. Berederen står parkert på ${levelText(heat.level)}, så neste småpåfyll blir skånsomt.`);
        case 'buffer':
            return status('buffer', 'warn', 'Buffertimen – full effekt',
                `Tanken ble ikke ferdig til ${ready}. Berederen varmer på full effekt${heat.readyClock ? ` fram til ${shiftClock(heat.readyClock, 60)}` : ''}.`);
        case 'freeDay':
            return status('freeDay', 'info', 'Fridag – full effekt',
                'Helg eller helligdag på dagtid. Natt-tariffen gjelder hele dagen, så berederen varmer på full effekt uten å fordele.');
        case 'noTemp':
            return status('noTemp', 'warn', 'Mangler temperatur – full effekt',
                'Får ikke lest temperaturen i tanken. Berederen varmer på full effekt for sikkerhets skyld.');
        case 'idle':
            if (heat.guardActive) {
                return status('guard', 'warn', 'Minstenivå – fyller opp nå',
                    `Tanken ble for kald, så berederen varmer${heat.guardStop != null ? ` opp til ${tempText(heat.guardStop, 0)}` : ''} selv om det er dag-tariff.`);
            }
            return status('idle', 'off', 'Venter på natt-tariff',
                levelWatts(actual) > 0
                    ? 'Smartvarmen velger trinn når natt-tariffen starter.'
                    : 'På dag-tariff står berederen av. Smartvarmen velger trinn når natt-tariffen starter.');
        default: {
            const t = heat.status.replace(/\s+—\s+/g, ' – ');
            return status('other', 'off', t.charAt(0).toUpperCase() + t.slice(1), `Valgt trinn: ${levelText(heat.level) || full}.`);
        }
    }
}

// Kort tekst til bereder-kortet på Klima-siden: «≈ 03:01» (mobil) / «klar ≈ 03:01» (bred).
// null når det ikke finnes noen plan.
export function heatCardText(view) {
    const plan = view?.plan;
    if (!plan || !plan.doneClock) return null;
    return {
        tone: plan.tone,
        late: plan.late,
        short: `≈ ${plan.doneClock}`,
        long: plan.late ? `rekker ikke ${plan.readyClock}` : `klar ≈ ${plan.doneClock}`,
        target: plan.late || plan.target == null ? '' : tempText(plan.target, 0),
    };
}

export const heatTempText = tempText;
