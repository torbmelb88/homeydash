import { useEffect, useState } from 'react';
import { hassAPI } from '../services/hass-api';
import { refillSince, REFILL_HISTORY_MS } from '../services/pet';

const REFRESH_MS = 5 * 60 * 1000;
const RETRY_MS = 60 * 1000;

/**
 * Når kattemateren/fontenen begynte å melde at den må fylles på (ms), eller null.
 * Leses alltid fra HA-historikken, så alle skjermer får samme tidspunkt – også de som
 * sov da det skjedde. `isLow` og `rule` må være stabile (definert utenfor komponenten).
 */
export default function useRefillNeed(entityId, isLow, rule) {
    const [since, setSince] = useState(null);

    useEffect(() => {
        if (!entityId) return undefined;
        let cancelled = false;
        let timer = null;

        const load = async () => {
            let wait = REFRESH_MS;
            const now = Date.now();
            const start = now - REFILL_HISTORY_MS;
            try {
                const res = await hassAPI.getHistory(entityId, new Date(start), new Date(now), { attributes: true, allChanges: true });
                if (cancelled) return;
                const next = refillSince(res?.[entityId], isLow, rule, start, now);
                // Varte behovet allerede da historikken starter, flytter tidspunktet seg med
                // vinduet – behold det første, ellers ville kvitteringen sluttet å gjelde.
                setSince(prev => (prev && next && next - start < 30 * 60 * 1000 ? prev : next));
            } catch (err) {
                console.warn('useRefillNeed: klarte ikke hente historikk', entityId, err);
                wait = RETRY_MS;
            }
            if (!cancelled) timer = setTimeout(load, wait);
        };

        load();
        return () => { cancelled = true; clearTimeout(timer); };
    }, [entityId, isLow, rule]);

    return entityId ? since : null;
}
