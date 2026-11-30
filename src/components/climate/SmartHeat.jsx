import React, { useState } from 'react';
import { Check, AlertTriangle, Clock, Sun, Moon, Pause } from 'lucide-react';
import { useHomey } from '../../context/HomeyContext';
import { durationText } from '../../services/load-manager';
import { heatTempText, heatVerdictText } from '../../services/smart-heat';

const STATUS_ICON = { warm: Check, buffer: Clock, freeDay: Sun, noTemp: AlertTriangle, guard: AlertTriangle, override: Pause, idle: Moon, other: Clock };

// Effekttrinnet som stigende barer (ingen tent = av)
const LevelBars = ({ lit, count }) => (
    <span className="climate-sh-bars" aria-hidden="true">
        {Array.from({ length: count }, (_, i) => <i key={i} className={i < lit ? 'is-lit' : ''} style={{ height: `${Math.round(6 + (9 * i) / Math.max(1, count - 1))}px` }} />)}
    </span>
);

// «Smartvarme»: hva Strømstyring gjør med berederen i natt. `view` kommer fra smartHeatView
// (services/smart-heat.js): regnestykket som tidslinje per effekttrinn når sensoren har regnet,
// ellers en statuslinje (varm, buffertimen, fridag, overstyrt, dag-tariff …).
export default function SmartHeat({ view, lm }) {
    const { api } = useHomey();
    const [busy, setBusy] = useState(false);
    if (!view) return null;
    const plan = view.plan;

    const backToAuto = async () => {
        if (busy || !lm?.overrideEntityId) return;
        setBusy(true);
        try {
            await api.setCapability(lm.overrideEntityId, 'select', 'auto');
        } catch (err) {
            console.error('Strømstyring-overstyring feilet', err);
        } finally {
            setBusy(false);
        }
    };

    if (!plan) {
        const Icon = STATUS_ICON[view.kind] || Clock;
        return (
            <div className="climate-group climate-sh" data-testid="smart-heat" data-sh-kind={view.kind}>
                <label>Smartvarme</label>
                <div className="climate-sh-status">
                    <span className={`climate-sh-badge is-${view.tone}`}><Icon size={20} /></span>
                    <div>
                        <strong>{view.title}</strong>
                        <span>{view.text}</span>
                    </div>
                </div>
                <div className="climate-stats">
                    <div><span>I tanken</span><b>{view.tempText}</b></div>
                    <div><span>Trinn nå</span><b className="climate-sh-level"><LevelBars lit={view.bars} count={view.barCount} />{view.levelText}</b></div>
                </div>
                {view.kind === 'override' && lm?.overrideEntityId && (
                    <button type="button" className="climate-wide-btn" disabled={busy} onClick={backToAuto}>Tilbake til automatikk</button>
                )}
            </div>
        );
    }

    const late = plan.late;
    const VerdictIcon = late ? AlertTriangle : Check;
    const verdict = heatVerdictText(plan);
    const stats = [
        { label: `Gjenstår${plan.temp != null && plan.target != null ? ` · ${heatTempText(plan.temp)} → ${heatTempText(plan.target, 0)}` : ''}`, value: plan.need != null ? heatTempText(plan.need) : null },
        { label: `Varmetid · ${plan.chosenLabel}`, value: durationText(plan.hours * 60) },
        { label: 'Anslått ferdig', value: plan.doneClock ? `≈ ${plan.doneClock}` : null, tone: late ? 'late' : null },
        { label: 'Margin til frist', value: late ? `${durationText(plan.marginMin)} for sent` : durationText(plan.marginMin), tone: plan.tone !== 'ok' ? plan.tone : null },
    ].filter(i => i.value);

    return (
        <div className="climate-group climate-sh" data-testid="smart-heat" data-sh-kind="plan" data-sh-tone={plan.tone}>
            <label className="climate-sh-head">
                <span>Smartvarme i natt</span>
                <span className={`climate-sh-verdict is-${plan.tone}`}><VerdictIcon size={13} /> {verdict}</span>
            </label>

            <div className="climate-sh-rows" role="img" aria-label={`${verdict}. Valgt trinn ${plan.chosenLabel}${plan.doneClock ? `, anslått ferdig ${plan.doneClock}` : ''}, frist ${plan.readyClock}.`}>
                {plan.rows.map(r => (
                    <div key={r.level} className={`climate-sh-row${r.chosen ? ' is-chosen' : ''}${r.slow ? ' is-slow' : ''}${r.chosen && late ? ' is-late' : ''}`}>
                        <div className="climate-sh-row-head">
                            <span className="climate-sh-step">
                                {r.label}
                                {r.chosen && <em className="is-chosen">valgt</em>}
                                {r.actual && <em className="is-actual">går nå</em>}
                            </span>
                            <span className="climate-sh-time">{r.text}</span>
                        </div>
                        <div className="climate-sh-track">
                            <i className="is-bar" style={{ width: `${r.slow ? 100 : r.chosen ? Math.min(r.endPct, plan.deadlinePct) : r.endPct}%` }} />
                            {r.chosen && !late && <i className={`is-margin is-${plan.tone}`} style={{ left: `${r.endPct}%`, width: `${Math.max(0, plan.deadlinePct - r.endPct)}%` }} />}
                            {r.chosen && late && <i className="is-over" style={{ left: `${plan.deadlinePct}%`, width: `${Math.max(0, r.endPct - plan.deadlinePct)}%` }} />}
                            <b style={{ left: `${plan.deadlinePct}%` }} />
                        </div>
                    </div>
                ))}
                <div className="climate-sh-axis">
                    <span>nå</span>
                    <span className="is-deadline" style={{ left: `${plan.deadlinePct}%` }}>frist {plan.readyClock}</span>
                </div>
            </div>

            {late ? (
                <div className="climate-sh-banner is-late">
                    <AlertTriangle size={17} />
                    <span>
                        Rekker ikke {plan.target != null ? heatTempText(plan.target, 0) : 'målet'} til {plan.readyClock} selv på full effekt.
                        {plan.tempAtDeadline != null && ` Tanken er ca. ${heatTempText(plan.tempAtDeadline, 0)} kl. ${plan.readyClock},`}
                        {plan.tempAtDeadline != null ? ' og oppvarmingen' : ' Oppvarmingen'} fortsetter på full effekt i buffertimen{plan.bufferEnd ? ` til ${plan.bufferEnd}` : ''}.
                    </span>
                </div>
            ) : plan.throttledTo && (
                <div className="climate-sh-banner is-tight">
                    <AlertTriangle size={17} />
                    <span>Kapasitetsvakten struper berederen: den går på {plan.throttledTo} nå i stedet for {plan.chosenLabel}. Neste omregning tar hensyn til tapt tid.</span>
                </div>
            )}

            <div className="climate-stats">
                {stats.map(i => <div key={i.label}><span>{i.label}</span><b className={i.tone ? `climate-sh-${i.tone}` : ''}>{i.value}</b></div>)}
            </div>

            <div className="climate-tiny">
                Velger det laveste trinnet som rekker {plan.target != null ? heatTempText(plan.target, 0) : 'målet'} til kl. {plan.readyClock}, og regner på nytt hvert 5. minutt.
                Anslaget regner som om hele tanken er kald, så klokkeslettet flytter seg som regel tidligere utover natta.
            </div>
        </div>
    );
}
