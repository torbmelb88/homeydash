import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Eye, EyeOff, RefreshCw } from 'lucide-react';
import { maAPI } from '../../services/ma-api';
import ConnectionLog from '../ConnectionLog';

const PHASE_TEXT = {
  connected: 'Tilkoblet',
  connecting: 'Kobler til …',
  waiting: 'Venter før nytt forsøk …',
  'auth-failed': 'Tokenet ble avvist',
  unconfigured: 'Ikke satt opp',
  idle: 'Frakoblet',
};

// Hva gikk galt? (kind fra MaError i ma-client.js)
const errorText = (e) => {
  if (e?.kind === 'auth') return 'Music Assistant avviste tokenet. Lag et nytt langtidstoken og lim det inn.';
  if (e?.kind === 'unconfigured') return 'Host og token må fylles ut.';
  return `Fikk ikke kontakt med Music Assistant – sjekk host og port. (${e?.message || 'ukjent feil'})`;
};

// Innstillinger for direkte-tilkobling til Music Assistant (host/port/token).
// Bruker felles .modal-markup fra main.css.
export default function MASettingsOverlay({ onClose }) {
  const [host,  setHost]  = useState(() => maAPI.host  || '');
  const [port,  setPort]  = useState(() => String(maAPI.port  || 8095));
  const [token, setToken] = useState(() => maAPI.token || '');
  const [showToken, setShowToken] = useState(false);
  const [status, setStatus] = useState(null); // null | 'saving' | 'ok' | 'error'
  const [error, setError] = useState('');
  const [conn, setConn] = useState(() => maAPI.status);
  const [showLog, setShowLog] = useState(false);

  useEffect(() => maAPI.onStatusChange(setConn), []);

  const connect = async (save) => {
    if (save && !token.trim()) { setError('Token mangler.'); setStatus('error'); return; }
    setStatus('saving');
    setError('');
    try {
      if (save) await maAPI.configure({ host: host.trim(), port: parseInt(port, 10) || 8095, token: token.trim() });
      await maAPI.reconnect(save ? 'nye innstillinger' : 'manuelt');
      setStatus('ok');
      if (save) setTimeout(onClose, 800);
    } catch (e) {
      setError(errorText(e));
      setStatus('error');
    }
  };

  const https = typeof window !== 'undefined' && window.location.protocol === 'https:';

  return createPortal(
    <div className="modal" style={{ zIndex: 1300 }}>
      <div className="modal-content" style={{ maxWidth: 480, display: 'flex', flexDirection: 'column' }}>
        <div className="modal-header">
          <h2>Music Assistant-tilkobling</h2>
          <button className="icon-btn close-modal" onClick={onClose}><X size={24} /></button>
        </div>

        <div className="modal-body" style={{ overflowY: 'auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
            <span
              data-testid="ma-status"
              style={{
                width: 10, height: 10, borderRadius: '50%', flexShrink: 0,
                background: conn.phase === 'connected' ? '#22c55e' : (conn.phase === 'connecting' || conn.phase === 'waiting') ? '#f59e0b' : '#ef4444',
              }}
            />
            <span style={{ flex: 1 }}>
              {PHASE_TEXT[conn.phase] || conn.phase}
              {conn.phase === 'connected' && maAPI.serverInfo?.server_version ? ` · server ${maAPI.serverInfo.server_version}` : ''}
              {conn.phase !== 'connected' && conn.error ? ` – ${conn.error}` : ''}
            </span>
            <button
              className="btn btn-secondary"
              onClick={() => connect(false)}
              disabled={status === 'saving'}
              style={{ padding: '4px 10px', fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: 6 }}
              title="Lukk tilkoblingen og koble til på nytt"
            >
              <RefreshCw size={13} /> Koble til på nytt
            </button>
          </div>

          <div className="form-group">
            <label>Host</label>
            <input
              type="text"
              value={host}
              onChange={e => setHost(e.target.value)}
              placeholder="192.168.1.x"
              spellCheck={false}
            />
            {https && (
              <p className="hint">
                Over https går trafikken via dashbordets egen proxy (/svc/{port || 8095}/), så host brukes bare over http.
              </p>
            )}
          </div>

          <div className="form-group">
            <label>Port</label>
            <input
              type="number"
              value={port}
              onChange={e => setPort(e.target.value)}
              placeholder="8095"
            />
          </div>

          <div className="form-group">
            <label>Token (langtidstoken)</label>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                type={showToken ? 'text' : 'password'}
                value={token}
                onChange={e => setToken(e.target.value)}
                placeholder="eyJ…"
                spellCheck={false}
                style={{ flex: 1, fontFamily: 'monospace', fontSize: '0.85em' }}
              />
              <button
                className="icon-btn"
                onClick={() => setShowToken(v => !v)}
                title={showToken ? 'Skjul token' : 'Vis token'}
                style={{ flexShrink: 0 }}
              >
                {showToken ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            <p className="hint">
              Lag token i Music Assistant under Innstillinger → Sikkerhet → Langtidstoken.
            </p>
          </div>

          {status === 'error' && (
            <p className="hint" style={{ color: 'var(--color-error, #ef4444)' }}>{error}</p>
          )}

          <button
            onClick={() => setShowLog(v => !v)}
            style={{ background: 'none', border: 'none', padding: '4px 0', cursor: 'pointer', textDecoration: 'underline', color: 'var(--color-text-secondary, #94a3b8)', fontSize: '0.8rem' }}
          >
            {showLog ? 'Skjul tilkoblingslogg' : 'Vis tilkoblingslogg'}
          </button>
          {showLog && <ConnectionLog api={maAPI} name="Music Assistant" />}
        </div>

        <div className="modal-footer">
          <button className="btn btn-secondary" onClick={onClose}>Lukk</button>
          <button
            className="btn btn-primary"
            onClick={() => connect(true)}
            disabled={status === 'saving'}
            style={status === 'ok' ? { background: '#22c55e', borderColor: '#22c55e' } : undefined}
          >
            {status === 'saving' ? 'Kobler til…' : status === 'ok' ? 'Tilkoblet ✓' : 'Lagre og koble til'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
