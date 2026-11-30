import React, { useState } from 'react';
import { Check, AlertTriangle, Zap, Moon } from 'lucide-react';
import { clockText, durationText, planVerdictText } from '../../services/load-manager';
import OverrideChooser from '../OverrideChooser';
import { CHARGE_NOW_INTRO, fmt1, stop } from './shared';

const HOUR = 3600000;
// Natt-tariffens slutt tegnes bare når den ligger nær planen (i helgene varer den til mandag)
const TARIFF_MARKER_MAX_MS = 3 * HOUR;
const TARIFF_MARGIN_MAX_MIN = 12 * 60;

// «Ladeplan i natt»: tidslinje fra nå til fristen med ventetid, ladeblokk og margin, pluss tallene
// bak. `plan` kommer fra chargePlanOf (services/load-manager.js) – prognose på dagtid eller
// smartladingens anslag om natten. `lmAction` (valgfri) gir «Lad nå» når planen ikke rekker fristen.
export default function ChargePlan({ plan, lmAction }) {
    const [choosing, setChoosing] = useState(false);
    if (!plan) return null;
    const now = plan.now.getTime();
    const forecast = plan.kind === 'forecast';
    const from = forecast ? plan.start.getTime() : now;   // der ladeblokka starter
    const done = plan.done.getTime();
    const deadline = plan.deadline.getTime();
    const late = !plan.makesDeadline;

    const t0 = Math.min(now, from);
    const planEnd = Math.max(done, deadline);
    const tariffEnd = plan.tariffEnd?.getTime() ?? null;
    const showTariff = tariffEnd != null && tariffEnd > t0 && tariffEnd - planEnd <= TARIFF_MARKER_MAX_MS;
    // Litt luft til høyre når fristen er siste punkt, så merket ikke klistres i kanten
    const t1 = Math.max(planEnd + (planEnd - t0) * 0.04, showTariff ? tariffEnd : 0);
    const pos = (t) => Math.max(0, Math.min(100, ((t - t0) / (t1 - t0)) * 100));

    const pFrom = pos(from), pDone = pos(done), pDeadline = pos(deadline), pTariff = showTariff ? pos(tariffEnd) : null;
    // Frist-teksten står til venstre for merket sitt når merket er på høyre halvdel
    const deadlineRight = pDeadline > 50;
    const seg = (a, b) => ({ left: `${a}%`, width: `${Math.max(0, b - a)}%` });

    // Etiketter under linja: start og ferdig hver for seg, eller samlet når blokka er kort
    const startText = forecast ? clockText(plan.start) : 'nå';
    const doneText = `≈ ${clockText(plan.done)}`;
    const merged = pDone - pFrom < 30;
    const below = merged
        ? [pFrom <= 55
            ? { key: 'm', text: `${startText} – ${doneText}`, left: pFrom, align: 'left' }
            : { key: 'm', text: `${startText} – ${doneText}`, left: pDone, align: 'right' }]
        : [
            { key: 's', text: startText, left: pFrom, align: 'left' },
            { key: 'd', text: doneText, left: pDone, align: pDone < 20 ? 'left' : 'right', strong: true },
        ];
    if (forecast && pFrom >= 14) below.unshift({ key: 'n', text: 'nå', left: 0, align: 'left' });

    const tariffFar = plan.tariffMarginMin != null && plan.tariffMarginMin > TARIFF_MARGIN_MAX_MIN;
    const stats = [
        forecast
            ? { label: `Behov${plan.socFrom != null && plan.socTo != null ? ` · ${Math.round(plan.socFrom)} → ${Math.round(plan.socTo)} %` : ''}`, value: plan.needKwh != null ? `${fmt1(plan.needKwh)} kWh` : null }
            : { label: 'Gjenstår', value: plan.needKwh != null ? `${fmt1(plan.needKwh)} kWh` : null },
        { label: forecast ? 'Ladetid' : 'Ladetid igjen', value: `${durationText(plan.hours * 60)}${plan.amps != null ? ` · ${Math.round(plan.amps)} A` : ''}` },
        { label: 'Margin til frist', value: late ? `${durationText(plan.marginMin)} for sent` : durationText(plan.marginMin), tone: plan.tone },
        plan.tariffMarginMin == null ? null
            : tariffFar ? { label: 'Natt-tariff til', value: plan.cheapUntilText }
            : plan.makesTariff ? { label: 'Margin til natt-tariff', value: durationText(plan.tariffMarginMin) }
            : { label: 'På dagtariff', value: `siste ${durationText(plan.tariffMarginMin)}`, tone: 'tight' },
    ].filter(i => i && i.value);

    const recStart = plan.recommendedStart;
    const VerdictIcon = late ? AlertTriangle : Check;

    return (
        <div className="climate-group vp-plan" data-testid="charge-plan" data-plan-tone={plan.tone}>
            <label className="vp-plan-head">
                <span>Ladeplan i natt{plan.car ? ` · ${plan.car}` : ''}</span>
                <span className={`vp-plan-verdict is-${plan.tone}`}><VerdictIcon size={13} /> {planVerdictText(plan)}</span>
            </label>

            <div className="vp-plan-line" role="img" aria-label={`${planVerdictText(plan)}. Lading ${startText} til ${doneText}, frist ${plan.readyClock}.`}>
                <div className="vp-plan-above">
                    <span className="is-deadline" style={{ left: `${pDeadline}%` }} data-align={deadlineRight ? 'right' : 'left'}>frist {plan.readyClock}</span>
                    {/* Natt-tariffens slutt får plassen mellom frist-teksten og merket sitt. CSS velger
                        full tekst, måne + klokkeslett eller ingenting etter hvor bred den plassen er. */}
                    {showTariff && pTariff > pDeadline && (
                        <div
                            className="vp-plan-tariff"
                            style={deadlineRight
                                ? { left: `${pDeadline}%`, width: `${pTariff - pDeadline}%` }
                                : { left: `calc(${pDeadline}% + 5.5rem)`, width: `calc(${pTariff - pDeadline}% - 5.5rem)` }}
                        >
                            <span className="is-long">natt-tariff til {clockText(plan.tariffEnd)}</span>
                            <span className="is-short" title={`Natt-tariff til ${clockText(plan.tariffEnd)}`}><Moon size={11} />{clockText(plan.tariffEnd)}</span>
                        </div>
                    )}
                </div>
                <div className="vp-plan-track">
                    {pFrom > 0 && <i className="is-wait" style={seg(0, pFrom)} />}
                    <i className="is-charge" style={seg(pFrom, Math.min(pDone, pDeadline))} />
                    {late
                        ? <i className="is-over" style={seg(Math.max(pFrom, pDeadline), pDone)} />
                        : <i className={`is-margin is-${plan.tone}`} style={seg(pDone, pDeadline)} />}
                    {showTariff && <b className="is-tariff" style={{ left: `${pTariff}%` }} />}
                    <b className={`is-deadline is-${plan.tone}`} style={{ left: `${pDeadline}%` }} />
                </div>
                <div className="vp-plan-below">
                    {below.map(l => <span key={l.key} className={l.strong ? 'is-strong' : ''} style={{ left: `${l.left}%` }} data-align={l.align}>{l.text}</span>)}
                </div>
            </div>

            {late && (
                <div className="vp-plan-warn" onClick={stop} onPointerDown={stop}>
                    <span>
                        {recStart && recStart.getTime() > now
                            ? <>Start senest <strong>{clockText(recStart)}</strong> for å være ferdig {plan.readyClock}.</>
                            : forecast
                                ? <>Rekker ikke {plan.readyClock} selv med start nå. Lad nå for å bli ferdig tidligst mulig.</>
                                : <>Ladingen blir ikke ferdig til {plan.readyClock} med strømmen som er tilgjengelig.</>}
                    </span>
                    {forecast && lmAction && !lmAction.active && (
                        <button type="button" className="vp-lm-btn" disabled={lmAction.busy} aria-expanded={choosing} onClick={() => setChoosing(c => !c)}><Zap size={15} /> Lad nå</button>
                    )}
                </div>
            )}
            {late && forecast && choosing && lmAction && !lmAction.active && (
                <OverrideChooser
                    lm={lmAction.lm}
                    title="Lad nå – hvor lenge?"
                    intro={CHARGE_NOW_INTRO}
                    busy={lmAction.busy}
                    onPick={(mode) => { setChoosing(false); lmAction.set(mode); }}
                    onCancel={() => setChoosing(false)}
                />
            )}

            <div className="climate-stats">
                {stats.map(i => <div key={i.label}><span>{i.label}</span><b className={i.tone && i.tone !== 'ok' ? `vp-plan-${i.tone}` : ''}>{i.value}</b></div>)}
            </div>

            {forecast && (
                <div className="climate-tiny">
                    Prognosen gjelder full nattstrøm fra {clockText(plan.start)} og er tidligst mulig ferdig-tid. Smartladingen fordeler
                    ladingen fram mot fristen {plan.readyClock}.
                    {plan.makesTariff === false && ' Siste del av ladingen går på dagtariff.'}
                </div>
            )}
        </div>
    );
}
