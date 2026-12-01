import React, { useState } from 'react';
import { Check, AlertTriangle, Clock, Sun, Moon, Pause, Zap, Flame } from 'lucide-react';
import { useHomey } from '../../context/HomeyContext';
import useLoadManagerAction from '../../hooks/useLoadManagerAction';
import OverrideChooser from '../OverrideChooser';
import { durationText } from '../../services/load-manager';
import { fullLevelOf, heatTempText, heatVerdictText, levelText, smartHeatView } from '../../services/smart-heat';

const STATUS_ICON = { warm: Check, buffer: Clock, freeDay: Sun, noTemp: AlertTriangle, override: Pause, idle: Moon, other: Clock };

// Effekttrinnet som stigende barer (ingen tent = av)
const LevelBars = ({ lit, count }) => (
    <span className="climate-sh-bars" aria-hidden="true">
        {Array.from({ length: count }, (_, i) => <i key={i} className={i < lit ? 'is-lit' : ''} style={{ height: `${Math.round(6 + (9 * i) / Math.max(1, count - 1))}px` }} />)}
    </span>
);

const GUARD_PILL = {
    active: { text: 'Fyller nå', tone: 'tight', Icon: Flame },
    ready: { text: 'Klar', tone: 'ok', Icon: Check },
    waiting: { text: 'Venter', tone: 'off', Icon: Clock },
    off: { text: 'Av – overstyrt', tone: 'off', Icon: Pause },
};

// «Nødpåfylling»: vakta som varmer tanken på dag-tariff når den blir for kald (heatGuardView i
// services/smart-heat.js). Temperaturlinje med terskelen og stoppunktet som merker og temperaturen
// nå som markør; mens den fyller er strekningen fra terskelen til nå fylt.
function HeatGuard({ guard }) {
    const pill = GUARD_PILL[guard.state];
    const active = guard.state === 'active';
    const start = heatTempText(guard.start, 0);
    const stop = guard.stop != null ? heatTempText(guard.stop, 0) : null;
    const below = guard.aboveStart != null && guard.aboveStart < 0;
    const stats = active
        ? [
            { label: stop ? `Gjenstår til ${stop}` : 'I tanken', value: guard.remaining != null ? heatTempText(guard.remaining) : heatTempText(guard.value) },
            { label: `Tilført · ${guard.levelText}`, value: guard.addedText || '–' },
        ]
        : [
            { label: below ? 'Under terskelen' : 'Over terskelen', value: guard.aboveStart != null ? heatTempText(Math.abs(guard.aboveStart)) : '–', tone: below ? 'tight' : null },
            { label: 'Fyllinger i dag', value: guard.fillsToday > 0 ? guard.todayText : 'Ingen' },
        ];
    const caption = guard.state === 'off' ? 'Kjører bare når Strømstyringen står på automatikk. Nå er berederen overstyrt.'
        : active ? `Tanken falt under ${start} på dag-tariff. Berederen varmer på ${guard.levelText}${stop ? ` til ${stop}` : ' til den er over terskelen igjen'}, og går så tilbake til dagnivå.${guard.fillsToday > 0 ? ` Tidligere i dag: ${guard.todayText}.` : ''}`
        : guard.state === 'waiting' ? `Nylig fylt. Slår ikke inn igjen før tanken har vært godt over ${start}.`
        : `Slår inn på dag-tariff hvis tanken faller under ${start}, og varmer da på ${guard.levelText}${stop ? ` til ${stop}` : ''}.`;
    const nowAlign = guard.valuePct < 14 ? 'left' : guard.valuePct > 86 ? 'right' : 'center';

    return (
        <div className={`climate-group climate-sh climate-hg is-${guard.state}`} data-testid="heat-guard" data-hg-state={guard.state}>
            <label className="climate-sh-head">
                <span>Nødpåfylling</span>
                <span className={`climate-sh-verdict is-${pill.tone}`}><pill.Icon size={13} /> {pill.text}</span>
            </label>

            <div className="climate-hg-line" role="img" aria-label={`Tanken er ${heatTempText(guard.value)}. Nødpåfylling under ${start}${stop ? `, varmer til ${stop}` : ''}.`}>
                <div className="climate-hg-above">
                    {guard.valuePct != null && <span style={{ left: `${guard.valuePct}%` }} data-align={nowAlign}>nå {heatTempText(guard.value)}</span>}
                </div>
                <div className="climate-hg-track">
                    <i className="is-danger" style={{ width: `${guard.startPct}%` }} />
                    {guard.stopPct != null && <i className="is-fill" style={{ left: `${guard.startPct}%`, width: `${guard.stopPct - guard.startPct}%` }} />}
                    {guard.progressPct != null && guard.progressPct > guard.startPct && <i className="is-progress" style={{ left: `${guard.startPct}%`, width: `${guard.progressPct - guard.startPct}%` }} />}
                    <b className="is-tick" style={{ left: `${guard.startPct}%` }} />
                    {guard.stopPct != null && <b className="is-tick" style={{ left: `${guard.stopPct}%` }} />}
                    {guard.valuePct != null && <b className="is-now" style={{ left: `${guard.valuePct}%` }} />}
                </div>
                <div className="climate-hg-below">
                    <span style={{ left: `${guard.startPct}%` }}>{start}</span>
                    {guard.stopPct != null && <span style={{ left: `${guard.stopPct}%` }}>{stop}</span>}
                    <span className="is-end">{guard.hiText}</span>
                </div>
            </div>

            <div className="climate-stats">
                {stats.map(i => <div key={i.label}><span>{i.label}</span><b className={i.tone ? `climate-sh-${i.tone}` : ''}>{i.value}</b></div>)}
            </div>

            <div className="climate-tiny">{caption}</div>
        </div>
    );
}

// «Smartvarme»: hva Strømstyring gjør med berederen i natt (smartHeatView i services/smart-heat.js):
// regnestykket som tidslinje per effekttrinn når sensoren har regnet, ellers en statuslinje (varm,
// buffertimen, fridag, overstyrt, dag-tariff …). Nederst «Varm nå», som åpner valget mellom
// overstyringsvariantene og setter berederen på høyeste trinn, eller «Tilbake til automatikk».
export default function SmartHeat({ device, lm }) {
    const { api } = useHomey();
    const full = fullLevelOf(device);
    const action = useLoadManagerAction(api, lm, full ? () => api.setCapability(device.id, 'power_mode', full) : null);
    const [choosing, setChoosing] = useState(false);
    // Optimistisk overstyring, så visningen skifter med en gang knappen er trykket
    const view = smartHeatView(device, lm ? { ...lm, override: action.override } : lm);
    if (!view) return null;
    const plan = view.plan;

    const open = choosing && !action.active;
    const controls = view.kind === 'override' ? (
        <button type="button" className="climate-wide-btn" disabled={action.busy} onClick={() => action.set('auto')}>Tilbake til automatikk</button>
    ) : lm?.overrideEntityId && full ? (
        <>
            <button type="button" className="climate-wide-btn" disabled={action.busy} aria-expanded={open} onClick={() => setChoosing(c => !c)}>
                <Zap size={18} /> Varm nå
            </button>
            {open && (
                <OverrideChooser
                    lm={lm}
                    title="Varm nå – hvor lenge?"
                    intro={`Setter berederen på ${levelText(full)} med en gang, uavhengig av tariffplanen.`}
                    busy={action.busy}
                    onPick={(mode) => { setChoosing(false); action.set(mode); }}
                    onCancel={() => setChoosing(false)}
                />
            )}
        </>
    ) : null;

    // Nødpåfyllingen har egen gruppe: øverst mens den fyller, ellers under smartvarmen
    const guard = view.guard;
    const guardGroup = guard?.show === 'full' ? <HeatGuard guard={guard} /> : null;
    const guardFirst = guard?.state === 'active';
    const guardSummary = guard?.show === 'summary'
        ? <div className="climate-tiny" data-testid="heat-guard-summary">Nødpåfylling i dag: {guard.todayText}.</div>
        : null;
    const wrap = (main) => <>{guardFirst && guardGroup}{main}{!guardFirst && guardGroup}</>;

    if (!plan) {
        const Icon = STATUS_ICON[view.kind] || Clock;
        return wrap(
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
                {guardSummary}
                {controls}
            </div>
        );
    }

    // `late` = bom på fristen (rødt). `near` = ferdig like etter fristen, men tanken er da bare
    // noen få grader under målet: tegnes som forbi fristen (`overdue`), uten alarm.
    const { late, near, overdue } = plan;
    const VerdictIcon = late ? AlertTriangle : near ? Clock : Check;
    const verdict = heatVerdictText(plan);
    const overText = durationText(Math.abs(plan.marginMin));
    const stats = [
        { label: `Gjenstår${plan.temp != null && plan.target != null ? ` · ${heatTempText(plan.temp)} → ${heatTempText(plan.target, 0)}` : ''}`, value: plan.need != null ? heatTempText(plan.need) : null },
        { label: `Varmetid · ${plan.chosenLabel}`, value: durationText(plan.hours * 60) },
        { label: 'Anslått ferdig', value: plan.doneClock ? `≈ ${plan.doneClock}` : null, tone: late ? 'late' : null },
        { label: 'Margin til frist', value: late ? `${overText} for sent` : near ? `${overText} etter fristen` : durationText(plan.marginMin), tone: plan.tone !== 'ok' ? plan.tone : null },
    ].filter(i => i.value);

    return wrap(
        <div className="climate-group climate-sh" data-testid="smart-heat" data-sh-kind="plan" data-sh-tone={plan.tone}>
            <label className="climate-sh-head">
                <span>Smartvarme i natt</span>
                <span className={`climate-sh-verdict is-${plan.tone}`}><VerdictIcon size={13} /> {verdict}</span>
            </label>

            <div className="climate-sh-rows" role="img" aria-label={`${verdict}. Valgt trinn ${plan.chosenLabel}${plan.doneClock ? `, anslått ferdig ${plan.doneClock}` : ''}, frist ${plan.readyClock}.`}>
                {plan.rows.map(r => (
                    <div key={r.level} className={`climate-sh-row${r.chosen ? ' is-chosen' : ''}${r.slow ? ' is-slow' : ''}${r.chosen && late ? ' is-late' : ''}${r.chosen && near ? ' is-near' : ''}`}>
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
                            {r.chosen && !overdue && <i className={`is-margin is-${plan.tone}`} style={{ left: `${r.endPct}%`, width: `${Math.max(0, plan.deadlinePct - r.endPct)}%` }} />}
                            {r.chosen && overdue && <i className="is-over" style={{ left: `${plan.deadlinePct}%`, width: `${Math.max(0, r.endPct - plan.deadlinePct)}%` }} />}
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
            ) : near ? (
                <div className="climate-sh-banner is-tight" data-testid="smart-heat-near">
                    <Clock size={17} />
                    <span>
                        Tanken er ca. {heatTempText(plan.tempAtDeadline)} kl. {plan.readyClock}, {heatTempText(plan.shortfall)} under målet.
                        {' '}Berederen varmer videre{plan.doneClock ? ` og er ferdig ≈ ${plan.doneClock}` : ''}.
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

            {guardSummary}
            {controls}
        </div>
    );
}
