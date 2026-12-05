import { useState, useEffect, useRef } from 'react';

const SEND_DELAY_MS = 800; // samlet sending etter siste trykk
const HOLD_MS = 10000;     // vår verdi vises til HA bekrefter, høyst så lenge

/**
 * Tall som justeres med knapper: vises straks, sendes 800 ms etter siste trykk, og holdes til
 * HA melder samme verdi (høyst 10 s). Lukkes vinduet før sendingen, sendes verdien med en gang.
 * Brukes av airfryeren (familiesiden og flisen).
 */
export default function useAdjustable(actual, send) {
  const [draft, setDraft] = useState(null); // { value, sentAt }
  const pending = useRef(null);             // { value, timer } – ikke sendt ennå
  const sendRef = useRef(send);
  useEffect(() => { sendRef.current = send; });

  const flush = () => {
    const p = pending.current;
    if (!p) return;
    clearTimeout(p.timer);
    pending.current = null;
    sendRef.current(p.value);
    setDraft({ value: p.value, sentAt: Date.now() });
  };

  const set = (value) => {
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = { value, timer: setTimeout(flush, SEND_DELAY_MS) };
    setDraft({ value, sentAt: null });
  };

  // Sendt verdi slippes etter HOLD_MS (HA har da bekreftet, eller kommandoen nådde ikke fram)
  useEffect(() => {
    if (!draft?.sentAt) return undefined;
    const t = setTimeout(() => setDraft(null), HOLD_MS);
    return () => clearTimeout(t);
  }, [draft]);

  // Vinduet lukkes: send det som venter
  useEffect(() => () => {
    const p = pending.current;
    if (!p) return;
    clearTimeout(p.timer);
    sendRef.current(p.value);
  }, []);

  // HA har bekreftet: slipp vår verdi, så nedtellingen fra airfryeren vises videre
  if (draft?.sentAt && actual === draft.value) setDraft(null);

  return { value: draft ? draft.value : actual, pending: !!draft, set };
}
