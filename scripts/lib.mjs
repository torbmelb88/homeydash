// Felles hjelpere for skriptene i scripts/ (ingen avhengigheter utover Node).
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Les .env (gitignored). Variabler satt i miljøet vinner.
export function loadEnv() {
    const env = {};
    const file = path.join(ROOT, '.env');
    if (fs.existsSync(file)) {
        for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
            if (!line.includes('=') || line.trim().startsWith('#')) continue;
            const i = line.indexOf('=');
            env[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^["']|["']$/g, '');
        }
    }
    return { ...env, ...process.env };
}

export function requireEnv(env, names) {
    const missing = names.filter(n => !env[n]);
    if (missing.length) {
        console.error(`Mangler i .env: ${missing.join(', ')} (se .env.example)`);
        process.exit(2);
    }
}

// Hent states og registre fra Home Assistant over WebSocket
export function fetchHomeAssistant(url, token, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(url.replace(/^http/, 'ws').replace(/\/$/, '') + '/api/websocket');
        const pending = new Map();
        let id = 1;
        const timer = setTimeout(() => { ws.close(); reject(new Error('Tidsavbrudd mot Home Assistant')); }, timeoutMs);
        const cmd = (type) => new Promise((res, rej) => { const i = id++; pending.set(i, [res, rej]); ws.send(JSON.stringify({ id: i, type })); });
        ws.onerror = () => { clearTimeout(timer); reject(new Error(`Fikk ikke kontakt med Home Assistant på ${url}`)); };
        ws.onmessage = async (ev) => {
            const m = JSON.parse(ev.data);
            if (m.type === 'auth_required') ws.send(JSON.stringify({ type: 'auth', access_token: token }));
            else if (m.type === 'auth_invalid') { clearTimeout(timer); ws.close(); reject(new Error('Home Assistant avviste tokenet (HA_TOKEN)')); }
            else if (m.type === 'result') {
                const [res, rej] = pending.get(m.id) || [];
                pending.delete(m.id);
                if (m.success) res?.(m.result); else rej?.(new Error(m.error?.message || 'kommando feilet'));
            } else if (m.type === 'auth_ok') {
                try {
                    const [states, entities] = await Promise.all([cmd('get_states'), cmd('config/entity_registry/list')]);
                    clearTimeout(timer);
                    ws.close();
                    resolve({ states, registry: entities });
                } catch (e) { clearTimeout(timer); ws.close(); reject(e); }
            }
        };
    });
}
