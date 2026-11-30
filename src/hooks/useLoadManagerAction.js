import { useState } from 'react';
import { isOverrideActive } from '../services/load-manager';

// Overstyring av én enhet i Strømstyring-integrasjonen («Lad nå» på laderen, «Varm nå» på
// berederen) og tilbake til automatikk. `lm` kommer fra findLoadManager. Overstyringen alene
// endrer ikke nivået, så `applyFull` (valgfri) kjøres rett etter at en overstyring er satt:
// laderen settes til 25 A, berederen til høyeste effekttrinn. `set('auto')` gir enheten tilbake
// til tariffplanen; integrasjonen setter da grunnivået selv. Optimistisk i maks 15 s.
// Variantene (til tariffendring / unntatt kritisk) er beskrevet i services/load-manager.js.
export default function useLoadManagerAction(api, lm, applyFull) {
    const [busy, setBusy] = useState(false);
    const [optimistic, setOptimistic] = useState(null);
    const override = (optimistic != null && lm?.override !== optimistic) ? optimistic : lm?.override;
    const active = isOverrideActive(override);

    const set = async (mode) => {
        if (!lm || busy) return;
        setBusy(true);
        setOptimistic(mode);
        try {
            await api.setCapability(lm.overrideEntityId, 'select', mode);
            if (mode !== 'auto' && applyFull) await applyFull();
        } catch (err) {
            console.error('Strømstyring-overstyring feilet', err);
            setOptimistic(null);
        } finally {
            setBusy(false);
            setTimeout(() => setOptimistic(null), 15000);
        }
    };
    return { lm, override, active, busy, set };
}
