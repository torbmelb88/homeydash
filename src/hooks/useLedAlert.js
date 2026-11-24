import { useEffect } from 'react';
import { hassAPI } from '../services/hass-api';
import { haId, LED_ALERT_SCRIPTS } from '../services/ha-entities';

/**
 * Blinker kant-LED-ene på kjøkken-nettbrettet rødt mens en ferdig-popup er
 * synlig. Selve lysstyringen ligger i to HA-scripts (snapshot + blink /
 * gjenoppretting) som er vaktet mot doble kall — flere åpne dashbord kan
 * trygt kalle dem samtidig.
 *
 * Modul-global teller fordi flere popups kan være synlige samtidig i samme
 * nettleser (oppvaskmaskin + vaskemaskin): start ved 0→1, stopp ved 1→0.
 * Slumring/kvittering skjuler popupen → stopp; popupen tilbake etter
 * slumring → start igjen. Følger altså popup-livssyklusen direkte.
 */

let visibleCount = 0;

const callScript = (entityId) => {
    try {
        const p = hassAPI.callService('script', 'turn_on', haId(entityId));
        if (p?.catch) p.catch(() => { /* HA utilgjengelig – popupen virker uansett */ });
    } catch { /* ikke tilkoblet enda */ }
};

export default function useLedAlert(visible) {
    useEffect(() => {
        if (!visible) return;
        visibleCount += 1;
        if (visibleCount === 1) callScript(LED_ALERT_SCRIPTS.start);
        return () => {
            visibleCount -= 1;
            if (visibleCount === 0) callScript(LED_ALERT_SCRIPTS.stop);
        };
    }, [visible]);
}
