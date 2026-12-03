import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { ShoppingCart, X } from 'lucide-react';

/**
 * Handleliste-knappen på familiesiden. Åpner handleliste-appen (en egen nettapp, samme som på
 * telefonen) i et vindu på tavla. Appen vises innebygd med `?embed=tavle`: da tar den på seg
 * tavledrakten, skjuler sin egen overskrift og melder antall varer hit med postMessage.
 *
 * Ramma lastes med en gang og ligger skjult til knappen trykkes. Da er tallet på knappen alltid
 * ferskt, og vinduet åpner uten ventetid.
 *
 * Innlogging: Fully Kiosk husker ikke innloggingen til en side i en ramme, så appen ber om den
 * hver gang den starter uten bruker (`login-needed`). Er e-post og passord fylt inn i
 * innstillingene, sendes de til ramma, og appen logger seg inn selv. Ellers logger man inn i vinduet.
 */

function embedUrl(url) {
  try {
    const u = new URL(url);
    u.searchParams.set('embed', 'tavle');
    return u;
  } catch {
    return null;
  }
}

export default function FamilyShoppingApp({ url, email, password, disabled }) {
  const [open, setOpen] = useState(false);
  const [remaining, setRemaining] = useState(null); // null = appen har ikke meldt seg (f.eks. ikke innlogget)
  const frameRef = useRef(null);
  const target = useMemo(() => embedUrl(url), [url]);
  const origin = target?.origin;
  const loginRef = useRef(null);
  useEffect(() => {
    loginRef.current = email && password ? { email, password } : null;
  }, [email, password]);

  useEffect(() => {
    if (!origin) return;
    const onMessage = (event) => {
      if (event.origin !== origin || event.data?.source !== 'handleliste') return;
      if (event.data.type === 'status' && Number.isFinite(event.data.remaining)) setRemaining(event.data.remaining);
      if (event.data.type === 'login-needed' && loginRef.current) {
        event.source?.postMessage({ source: 'homeydash', type: 'login', ...loginRef.current }, origin);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [origin]);

  const close = () => {
    setOpen(false);
    // Neste gang starter lista på standardlista, uten åpne ark fra forrige gang
    frameRef.current?.contentWindow?.postMessage({ source: 'homeydash', type: 'reset' }, origin);
  };

  // Redigeringsmodus skal ikke ha et åpent vindu oppå seg
  const visible = open && !disabled;

  if (!target) return null;

  return (
    <>
      <button
        type="button"
        className="fp-shop-btn"
        onClick={() => !disabled && setOpen(true)}
        data-testid="fp-shop-btn"
      >
        <ShoppingCart size={26} />
        <span>Handleliste</span>
        {remaining > 0 && <span className="fp-shop-count" data-testid="fp-shop-count">{remaining}</span>}
      </button>

      {createPortal(
        <div
          className={`fp-overlay${visible ? '' : ' fp-overlay--parked'}`}
          onClick={e => e.target === e.currentTarget && close()}
          aria-hidden={!visible}
        >
          <div className="fp-overlay-panel fp-shop-panel">
            <div className="fp-overlay-header">
              <ShoppingCart size={18} style={{ opacity: 0.7 }} />
              <h2 className="fp-overlay-title">Handleliste</h2>
              {remaining > 0 && <span className="fp-shop-remaining">{remaining} igjen</span>}
              <button className="icon-btn" onClick={close} aria-label="Lukk"><X size={22} /></button>
            </div>
            <iframe
              ref={frameRef}
              className="fp-shop-frame"
              src={target.href}
              title="Handleliste"
              tabIndex={visible ? 0 : -1}
            />
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
