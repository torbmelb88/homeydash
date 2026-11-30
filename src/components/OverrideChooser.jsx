import React from 'react';
import { overrideChoices } from '../services/load-manager';

const stop = (e) => e.stopPropagation();

// Valget som kommer opp når man trykker «Lad nå» / «Varm nå»: hvilken overstyringsvariant
// Strømstyring skal få – til neste tariffskifte, eller til brukeren slår den av (unntatt ved
// kritisk kapasitet). Felles for bilsiden, billader-flisen og berederen. CSS: `.lm-choose*` i
// climate-page.css (lastes globalt).
export default function OverrideChooser({ lm, title, intro, busy, onPick, onCancel }) {
    return (
        <div className="lm-choose" data-testid="override-chooser" onClick={stop} onPointerDown={stop}>
            <div className="lm-choose-head">
                <strong>{title}</strong>
                <button type="button" className="lm-choose-cancel" onClick={onCancel}>Avbryt</button>
            </div>
            {intro && <span className="lm-choose-intro">{intro}</span>}
            {overrideChoices(lm).map(c => (
                <button key={c.mode} type="button" className="lm-choose-opt" data-mode={c.mode} disabled={busy} onClick={() => onPick(c.mode)}>
                    <strong>{c.title}</strong>
                    <span>{c.text}</span>
                </button>
            ))}
        </div>
    );
}
