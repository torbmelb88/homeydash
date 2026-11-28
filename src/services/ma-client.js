// Music Assistant WebSocket-klient: tilkobling, gjenoppkobling og kommandoer.
//
// ws://HOST:PORT/ws → serveren sender serverinfo → vi sender `auth` med token →
// deretter kommandoer (message_id) og hendelser (event).
//
// Fila har ingen avhengigheter til resten av appen (lagring injiseres), så den
// kan kjøres i Node for tester (_lokalt/_lokalt_test_ma_client.mjs).
//
// Tilkoblingen holdes i live på samme måte som mot Home Assistant (hass-api.js):
//  - MA-serveren pinger hvert 25. s og lukker når nettleseren ikke svarer. Sover
//    enheten, er socketen derfor død når den våkner – ofte «halvåpen»
//    (readyState OPEN, onclose fyrer aldri). Vi pinger ved vekking og hvert
//    30. s mens siden er synlig, og kobler til på nytt med en gang ved feil.
//  - Hvert forsøk har korte frister (kontakt 4 s, innlogging 8 s) og kort
//    backoff mens noen ser på. Uten fristene kunne ett forsøk henge i minutter.
//  - Kun den gjeldende socketen får røre tilstanden. Hendelser fra en socket som
//    er byttet ut, ignoreres (før kunne en gammel `close` rive ned en ny).

const DEFAULT_PORT = 8095;
const LEGACY_KEYS = { host: 'ma_host', port: 'ma_port', token: 'ma_token' };
const LOG_KEY = 'maConnLog';
const LOG_LIMIT = 60;

// Feilkoder fra MA-serveren
const ERR_AUTH_REQUIRED = 20;
const ERR_INVALID_TOKEN = 23;

export const MA_TIMING = {
  CMD_TIMEOUT_MS: 10_000,
  SLOW_TIMEOUT_MS: 60_000,           // søk og oppslag mot strømmetjenester
  OPEN_TIMEOUT_MS: 4_000,            // socketen må nå `open` innen dette
  OPEN_TIMEOUT_WAKE_MIN_MS: 1_500,   // rett etter vekking: 2 × sist målte tid, minst dette
  HANDSHAKE_TIMEOUT_MS: 8_000,       // kontakt + innlogging
  FRESH_WAKE_MS: 15_000,             // så lenge etter vekking brukes de korte fristene
  HEARTBEAT_MS: 30_000,
  PING_TIMEOUT_MS: 5_000,
  WAKE_PING_TIMEOUT_MS: 1_500,
  WATCHDOG_MS: 4_000,                // helt stille så lenge etter en kommando → ping
  RECONNECT_AFTER_HIDDEN_MS: 60_000, // skjult lenger enn dette → ny tilkobling uten å pinge først
  RESYNC_AFTER_HIDDEN_MS: 20_000,    // skjult lenger enn dette → hent spillere/kø på nytt
  STALE_CONNECT_MS: 3_000,
  VISIBLE_BACKOFF_MAX_MS: 5_000,
  HIDDEN_BACKOFF_MAX_MS: 30_000,
  AUTH_RETRY_MS: 30_000,             // avvist token: ikke hamre på serveren
  CONNECT_WAIT_MS: 8_000,            // så lenge venter en kommando på tilkobling
  RELEASE_GRACE_MS: 3_000,           // release() → lukking (remount/StrictMode rekker retain())
  TICK_MS: 5_000,                    // søvn-detektor: klokka hoppet mer enn PAUSE_GAP_MS mellom to tikk
  PAUSE_GAP_MS: 20_000,              // → siden har stått frosset (Fully Kiosk-skjermsparer, PC i dvale)
};

/** kind: 'connection' | 'timeout' | 'auth' | 'unconfigured' | 'server' */
export class MaError extends Error {
  constructor(message, kind = 'server', code = null) {
    super(message);
    this.name = 'MaError';
    this.kind = kind;
    this.code = code;
  }
}

const hasWindow = () => typeof window !== 'undefined';
const lsGet = (key) => {
  try { return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null; } catch { return null; }
};

export class MusicAssistantClient {
  /**
   * @param {{ store?: { load: () => Promise<object|null>, save: (cfg: object) => Promise<unknown> },
   *           WebSocketImpl?: typeof WebSocket, timing?: Partial<typeof MA_TIMING> }} opts
   */
  constructor({ store = null, WebSocketImpl = null, timing = {} } = {}) {
    this._store = store;
    this._WS = WebSocketImpl || (typeof WebSocket !== 'undefined' ? WebSocket : null);
    this.timing = { ...MA_TIMING, ...timing };

    this._ws = null;                // gjeldende socket – den eneste som får røre tilstanden
    this._gen = 0;                  // øker for hvert forsøk/nedriving; eldre forsøk er utdatert
    this._msgId = 0;
    this._pending = new Map();      // message_id → { resolve, reject, timer, watch, parts, command }
    this._listeners = new Map();    // hendelsestype → Set<handler>
    this._connectListeners = new Set();
    this._statusListeners = new Set();

    this._wanted = false;           // noen vil ha tilkoblingen (connect/retain) → hold den i live
    this._retainCount = 0;
    this._releaseTimer = null;
    this._attempts = 0;             // forsøk på rad uten hell
    this._attemptPromise = null;
    this._attemptSettle = null;
    this._attemptStartedAt = 0;
    this._reconnectTimer = null;
    this._openTimer = null;
    this._handshakeTimer = null;
    this._heartbeatTimer = null;
    this._tickTimer = null;
    this._lastTickAt = 0;
    this._checking = false;
    this._wakeBound = false;
    this._hiddenSince = null;
    this._lastWakeAt = 0;
    this._lastOpenMs = 0;
    this._lastRxAt = 0;

    this.connected = false;         // innlogget og klar for kommandoer
    this.authError = null;          // satt når serveren avviste tokenet
    this.serverInfo = null;
    this.status = { phase: 'idle', attempt: 0, since: Date.now() };
    this.events = this._loadEvents();

    // Synkrone startverdier (gammel localStorage-cache); loadConfig() er den
    // autoritative kilden.
    this.host = lsGet(LEGACY_KEYS.host) || '';
    this.port = parseInt(lsGet(LEGACY_KEYS.port) || String(DEFAULT_PORT), 10) || DEFAULT_PORT;
    this.token = lsGet(LEGACY_KEYS.token) || '';
    this._configLoaded = false;
    this._configLoading = null;
  }

  // ── Konfigurasjon ───────────────────────────────────────────────

  /** Leser host/port/token fra lageret. Mangler token etterpå, leses det på nytt ved neste forsøk. */
  async loadConfig() {
    if (this._configLoaded) return;
    if (this._configLoading) return this._configLoading;
    this._configLoading = (async () => {
      try {
        const cfg = this._store ? await this._store.load() : null;
        if (cfg && (cfg.token || cfg.host)) {
          if (cfg.host) this.host = cfg.host;
          if (cfg.port) this.port = parseInt(cfg.port, 10) || this.port;
          if (cfg.token) this.token = cfg.token;
        } else if (this._store && (this.token || this.host)) {
          // Engangsmigrering: gammel localStorage-konfig lagres i det felles lageret
          await this._store.save({ host: this.host, port: this.port, token: this.token });
        }
      } catch { /* bruk det vi har */ }
      // En mislykket lesing (f.eks. skyen utilgjengelig ved oppstart) skal ikke
      // låse klienten til «ikke satt opp» til siden lastes på nytt.
      this._configLoaded = !!this.token;
      this._configLoading = null;
    })();
    return this._configLoading;
  }

  /** Lagrer nye verdier. Kall reconnect() etterpå for å ta dem i bruk. */
  async configure({ host, port, token } = {}) {
    if (host !== undefined) this.host = host;
    if (port !== undefined) this.port = port;
    if (token !== undefined) this.token = token;
    this._configLoaded = true; // verdiene i minnet gjelder nå
    this.authError = null;
    try {
      if (this._store) await this._store.save({ host: this.host, port: this.port, token: this.token });
    } catch { /* ikke kritisk */ }
  }

  get _https() {
    return hasWindow() && window.location?.protocol === 'https:';
  }

  get wsUrl() {
    // Over HTTPS kan ikke dashbordet åpne usikret ws:// – trafikken går via
    // nginx-proxyen på samme opphav (/svc/<port>/ → MA). Se utils.js.
    if (this._https) return `wss://${window.location.host}/svc/${this.port}/ws`;
    return `ws://${this.host}:${this.port}/ws`;
  }

  /** HTTP-base for MA (bildeproxy m.m.). */
  get httpBase() {
    if (this._https) return `${window.location.origin}/svc/${this.port}`;
    return this.host ? `http://${this.host}:${this.port}` : '';
  }

  get configured() {
    return !!this.token && (this._https || !!this.host);
  }

  // ── Tilkoblingslogg (konsollen er utilgjengelig på mobil) ───────

  _loadEvents() {
    try {
      const list = JSON.parse(lsGet(LOG_KEY) || '[]');
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  logEvent(text, level = 'log') {
    this.events.push({ t: Date.now(), text });
    if (this.events.length > LOG_LIMIT) this.events.splice(0, this.events.length - LOG_LIMIT);
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(LOG_KEY, JSON.stringify(this.events));
    } catch { /* fullt/privat modus – uviktig */ }
    (level === 'warn' ? console.warn : console.log)(`MA: ${text}`);
  }

  getEvents() { return this.events.slice(); }

  clearEvents() {
    this.events = [];
    try { localStorage.removeItem(LOG_KEY); } catch { /* ignore */ }
  }

  // ── Lyttere ─────────────────────────────────────────────────────

  /** Abonner på en MA-hendelse. handler(data, melding). Returnerer avmelding. */
  on(eventType, handler) {
    if (!this._listeners.has(eventType)) this._listeners.set(eventType, new Set());
    this._listeners.get(eventType).add(handler);
    return () => this._listeners.get(eventType)?.delete(handler);
  }

  off(eventType, handler) {
    this._listeners.get(eventType)?.delete(handler);
  }

  /** handler(connected: bool) ved tilkobling/frakobling. */
  onConnectionChange(handler) {
    this._connectListeners.add(handler);
    return () => this._connectListeners.delete(handler);
  }

  /** handler(status) når fasen endres: idle | unconfigured | connecting | connected | waiting | auth-failed */
  onStatusChange(handler) {
    this._statusListeners.add(handler);
    return () => this._statusListeners.delete(handler);
  }

  /** handler() når hendelser kan ha gått tapt (siden har sovet) – hent tilstanden på nytt. */
  onResync(handler) {
    return this.on('_resync', handler);
  }

  _emit(eventType, data, msg) {
    const handlers = this._listeners.get(eventType);
    if (!handlers) return;
    for (const h of [...handlers]) {
      try { h(data, msg); } catch (e) { console.error('MA: feil i hendelseslytter', e); }
    }
  }

  _setStatus(phase, extra = {}) {
    this.status = { phase, attempt: this._attempts, since: Date.now(), ...extra };
    for (const h of [...this._statusListeners]) {
      try { h(this.status); } catch (e) { console.error('MA: feil i statuslytter', e); }
    }
  }

  _setConnected(value) {
    if (this.connected === value) return;
    this.connected = value;
    for (const h of [...this._connectListeners]) {
      try { h(value); } catch (e) { console.error('MA: feil i tilkoblingslytter', e); }
    }
  }

  // ── Tilkobling ──────────────────────────────────────────────────

  /** Ber om tilkobling og holder den i live. Løses når vi er innlogget. */
  connect() {
    this._wanted = true;
    this._bindWakeHandlers();
    if (this.connected) return Promise.resolve();
    if (this._attemptPromise) return this._attemptPromise;
    return this._attempt();
  }

  /** Slipp socketen (død eller ikke) og koble til på nytt nå. Løses/avvises med utfallet av forsøket. */
  reconnect(reason = '') {
    this._wanted = true;
    this._bindWakeHandlers();
    if (reason) this.logEvent(`Kobler til på nytt (${reason})`);
    this._teardown(new MaError('Tilkoblingen til Music Assistant ble startet på nytt', 'connection'));
    this._attempts = 0;
    return this._attempt();
  }

  /** Lukk og hold lukket til connect()/retain() kalles igjen. */
  disconnect() {
    this._wanted = false;
    clearTimeout(this._releaseTimer);
    this._releaseTimer = null;
    this._teardown(new MaError('Koblet fra Music Assistant', 'connection'));
    this._setStatus('idle');
  }

  /**
   * En del av UI-et trenger tilkoblingen (musikksiden er montert). Par med release().
   * Lukkingen etter siste release() er utsatt, så remount (og Reacts StrictMode)
   * ikke river ned en frisk tilkobling.
   */
  retain() {
    this._retainCount++;
    clearTimeout(this._releaseTimer);
    this._releaseTimer = null;
    this.connect().catch(() => {});
  }

  release() {
    this._retainCount = Math.max(0, this._retainCount - 1);
    if (this._retainCount > 0) return;
    clearTimeout(this._releaseTimer);
    this._releaseTimer = setTimeout(() => {
      this._releaseTimer = null;
      if (this._retainCount === 0) this.disconnect();
    }, this.timing.RELEASE_GRACE_MS);
  }

  /** Noen venter på tilkoblingen nå – ikke vent ut backoff. */
  kick() {
    if (!this._wanted || this.connected || this._attemptPromise) return;
    const minGap = this.authError ? 5000 : 1000;
    if (Date.now() - this._attemptStartedAt < minGap) return;
    this._attempt();
  }

  /** Løses når vi er tilkoblet; avvises etter timeoutMs. Setter fart på et ventende forsøk. */
  whenConnected(timeoutMs = this.timing.CONNECT_WAIT_MS) {
    if (this.connected) return Promise.resolve();
    return new Promise((resolve, reject) => {
      let off = null;
      const timer = setTimeout(() => {
        off?.();
        if (this.authError) reject(new MaError('Music Assistant avviste tokenet', 'auth'));
        else if (!this.configured) reject(new MaError('Music Assistant er ikke satt opp', 'unconfigured'));
        else reject(new MaError('Ikke kontakt med Music Assistant', 'connection'));
      }, timeoutMs);
      off = this.onConnectionChange((c) => {
        if (!c) return;
        clearTimeout(timer);
        off();
        resolve();
      });
      this._wanted = true;
      this.kick();
    });
  }

  _teardown(error) {
    this._gen++;
    clearTimeout(this._reconnectTimer);
    this._reconnectTimer = null;
    this._clearAttemptTimers();
    this._stopHeartbeat();
    this._dropSocket();
    this._rejectPending(error);
    this._finishAttempt(false, error);
    this._setConnected(false);
  }

  _dropSocket() {
    const ws = this._ws;
    this._ws = null;
    if (!ws) return;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    try { ws.close(); } catch { /* allerede lukket */ }
  }

  _clearAttemptTimers() {
    clearTimeout(this._openTimer);
    clearTimeout(this._handshakeTimer);
    this._openTimer = null;
    this._handshakeTimer = null;
  }

  _finishAttempt(ok, error) {
    const settle = this._attemptSettle;
    this._attemptSettle = null;
    this._attemptPromise = null;
    if (!settle) return;
    if (ok) settle.resolve();
    else settle.reject(error);
  }

  _attempt() {
    const gen = ++this._gen;
    clearTimeout(this._reconnectTimer);
    this._reconnectTimer = null;
    let settle;
    const promise = new Promise((resolve, reject) => { settle = { resolve, reject }; });
    promise.catch(() => {}); // den som venter på løftet ser fortsatt feilen
    this._attemptPromise = promise;
    this._attemptSettle = settle;
    this._attemptStartedAt = Date.now();
    this._attempts++;
    this._setStatus('connecting');
    this.loadConfig().then(() => {
      if (gen === this._gen) this._openSocket(gen);
    });
    return promise;
  }

  _openSocket(gen) {
    if (!this.configured || !this._WS) {
      this._attemptFailed(gen, new MaError('Music Assistant er ikke satt opp (host eller token mangler)', 'unconfigured'),
        { retry: false, phase: 'unconfigured' });
      return;
    }
    let ws;
    try {
      ws = new this._WS(this.wsUrl);
    } catch (e) {
      this._attemptFailed(gen, new MaError(`Kunne ikke opprette WebSocket: ${e.message}`, 'unconfigured'),
        { retry: false, phase: 'unconfigured' });
      return;
    }
    this._ws = ws;
    const t0 = Date.now();
    const openMs = this._openTimeoutMs();
    const fail = (error, opts) => {
      if (this._ws !== ws) return; // byttet ut i mellomtiden
      this._clearAttemptTimers();
      this._dropSocket();
      this._attemptFailed(gen, error, opts);
    };

    // En SYN som droppes stille (wifi på vei opp etter opplåsing) ville ellers
    // hengt til nettleserens egen frist – minutter.
    this._openTimer = setTimeout(() => {
      if (ws.readyState === 0) fail(new MaError(`Ingen kontakt på ${(openMs / 1000).toFixed(1).replace('.', ',')} s`, 'connection'));
    }, openMs);
    this._handshakeTimer = setTimeout(
      () => fail(new MaError('Innloggingen mot Music Assistant tok for lang tid', 'connection')),
      this.timing.HANDSHAKE_TIMEOUT_MS,
    );

    ws.onopen = () => {
      if (this._ws !== ws) return;
      clearTimeout(this._openTimer);
      this._lastOpenMs = Date.now() - t0;
      this._send({ message_id: 'auth', command: 'auth', args: { token: this.token } },
        this.timing.HANDSHAKE_TIMEOUT_MS, { watchdog: false })
        .then(() => {
          if (this._ws !== ws) return;
          this._clearAttemptTimers();
          this._attempts = 0;
          this.authError = null;
          this._lastRxAt = Date.now();
          this._startHeartbeat();
          this.logEvent(`Tilkoblet (kontakt ${this._lastOpenMs} ms, totalt ${Date.now() - t0} ms)`);
          this._setStatus('connected');
          this._finishAttempt(true);
          this._setConnected(true);
        })
        .catch((e) => {
          if (e?.code === ERR_INVALID_TOKEN || e?.code === ERR_AUTH_REQUIRED) {
            fail(new MaError('Music Assistant avviste tokenet', 'auth', e.code), { auth: true });
          } else {
            fail(e);
          }
        });
    };

    ws.onmessage = (evt) => {
      if (this._ws !== ws) return;
      this._lastRxAt = Date.now();
      let msg;
      try { msg = JSON.parse(evt.data); } catch { return; }
      this._handleMessage(msg);
    };

    ws.onerror = () => { /* `close` følger alltid og håndterer feilen */ };

    ws.onclose = (evt) => {
      if (this._ws !== ws) return;
      this._clearAttemptTimers();
      this._ws = null;
      const error = new MaError(`Tilkoblingen ble lukket (kode ${evt?.code ?? '?'})`, 'connection');
      if (this.connected) this._connectionLost(error);
      else this._attemptFailed(gen, error);
    };
  }

  _attemptFailed(gen, error, { auth = false, retry = true, phase = null } = {}) {
    if (gen !== this._gen) return;
    this._rejectPending(error);
    this._setConnected(false);
    if (auth) this.authError = error.message;
    this.logEvent(`Forsøk ${this._attempts} feilet: ${error.message}`, 'warn');
    this._finishAttempt(false, error);
    if (this._wanted && retry) this._scheduleReconnect({ auth, error: error.message });
    else this._setStatus(phase || 'idle', { error: error.message });
  }

  _connectionLost(error) {
    this._gen++;
    this._stopHeartbeat();
    this._rejectPending(new MaError('Tilkoblingen til Music Assistant ble brutt', 'connection'));
    this.logEvent(error.message, 'warn');
    this._setConnected(false);
    if (this._wanted) this._scheduleReconnect({ error: error.message });
    else this._setStatus('idle');
  }

  _scheduleReconnect({ auth = false, error = null } = {}) {
    clearTimeout(this._reconnectTimer);
    let delay;
    if (auth) {
      delay = this.timing.AUTH_RETRY_MS;
    } else if (this._attempts === 0) {
      delay = 250; // en etablert tilkobling falt ut – prøv straks
    } else {
      const base = this._isFreshWake() ? 300 : 1000;
      const max = this._isVisible() ? this.timing.VISIBLE_BACKOFF_MAX_MS : this.timing.HIDDEN_BACKOFF_MAX_MS;
      delay = Math.min(base * 2 ** (this._attempts - 1), max);
    }
    this._setStatus(auth ? 'auth-failed' : 'waiting', { retryAt: Date.now() + delay, error });
    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null;
      if (this._wanted && !this.connected && !this._attemptPromise) this._attempt();
    }, delay);
  }

  // ── Liveness: vekking, ping og hjerteslag ───────────────────────

  _isVisible() {
    return typeof document === 'undefined' || document.visibilityState === 'visible';
  }

  _isFreshWake() {
    return Date.now() - this._lastWakeAt < this.timing.FRESH_WAKE_MS;
  }

  _openTimeoutMs() {
    const t = this.timing;
    if (!this._isFreshWake()) return t.OPEN_TIMEOUT_MS;
    return Math.min(t.OPEN_TIMEOUT_MS, Math.max(t.OPEN_TIMEOUT_WAKE_MIN_MS, 2 * this._lastOpenMs));
  }

  _bindWakeHandlers() {
    if (this._wakeBound || !hasWindow() || typeof document === 'undefined') return;
    this._wakeBound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') this._onWake('visible');
      else this._hiddenSince = Date.now();
    });
    window.addEventListener('pageshow', () => this._onWake('pageshow'));
    window.addEventListener('online', () => this._onWake('online'));
    window.addEventListener('focus', () => this._onWake('focus'));
    // Fully Kiosk sin skjermsparer fryser JS uten å si fra (ingen visibilitychange),
    // og det samme gjør en PC som har ligget i dvale. Et hopp i klokka mellom to
    // tikk avslører det. Skjulte faner strupes av nettleseren (opptil ett tikk i
    // minuttet) – der gjør visibilitychange jobben.
    this._lastTickAt = Date.now();
    this._tickTimer = setInterval(() => {
      const now = Date.now();
      const gap = now - this._lastTickAt;
      this._lastTickAt = now;
      if (gap > this.timing.PAUSE_GAP_MS && this._isVisible()) {
        if (!this._hiddenSince) this._hiddenSince = now - gap;
        this._onWake('pause');
      }
    }, this.timing.TICK_MS);
  }

  /** Siden kom tilbake (synlig/pageshow/online/fokus): sørg for at vi er live. */
  _onWake(reason) {
    if (!this._wanted) return;
    const now = Date.now();
    const hiddenFor = this._hiddenSince ? now - this._hiddenSince : 0;
    if (reason === 'visible' || reason === 'pause') this._hiddenSince = null;
    // visible + focus + pageshow kommer gjerne i samme øyeblikk – behandle én
    const burst = now - this._lastWakeAt < 1000;
    this._lastWakeAt = now;
    if (burst) return;
    if (hiddenFor > 0) this.logEvent(`Vekket (${reason}) etter ${Math.round(hiddenFor / 1000)} s skjult`);

    this._attempts = 0; // backoffen var tilpasset en skjult side
    if (this._reconnectTimer) {
      this._attempt();
      return;
    }
    if (this._attemptPromise) {
      // Et forsøk uten kontakt ennå (startet i bakgrunnen eller før nettet var
      // oppe) startes på nytt og får den korte vekkingsfristen.
      const stuck = this._ws?.readyState === 0 || now - this._attemptStartedAt > this.timing.STALE_CONNECT_MS;
      if (stuck) this.reconnect('hengende forsøk ved vekking').catch(() => {});
      return;
    }
    if (!this.connected) {
      // Ikke satt opp, eller avvist token: prøv igjen nå som noen ser på
      this.kick();
      return;
    }
    if (hiddenFor > this.timing.RECONNECT_AFTER_HIDDEN_MS) {
      // Serveren har for lengst gitt opp en enhet som sov – en ping er bortkastet ventetid
      this.reconnect('lenge skjult').catch(() => {});
      return;
    }
    // Fokus/pageshow uten at siden har vært skjult, og socketen leverte nettopp: ingenting å sjekke
    if (hiddenFor === 0 && now - this._lastRxAt < 10_000) return;
    this.check(reason, {
      timeoutMs: this.timing.WAKE_PING_TIMEOUT_MS,
      resync: hiddenFor > this.timing.RESYNC_AFTER_HIDDEN_MS,
    });
  }

  /**
   * Sjekk at tilkoblingen faktisk virker (ping). Kobler til på nytt ved feil.
   * Med { resync: true } varsles onResync-lyttere når pingen går bra.
   */
  async check(reason = '', { timeoutMs = this.timing.PING_TIMEOUT_MS, resync = false, quiet = false } = {}) {
    if (!this.connected) return false;
    if (this._checking) return true;
    const ws = this._ws;
    const t0 = Date.now();
    this._checking = true;
    try {
      await this._send({ message_id: String(++this._msgId), command: 'info', args: {} }, timeoutMs, { watchdog: false });
    } catch {
      this._checking = false;
      if (this._ws === ws && this.connected) {
        this.logEvent(`Ping uten svar (${reason}, ${Date.now() - t0} ms)`, 'warn');
        this.reconnect().catch(() => {});
      }
      return false;
    }
    this._checking = false;
    if (!quiet && reason !== 'heartbeat') this.logEvent(`Ping OK (${reason}, ${Date.now() - t0} ms)`);
    if (resync && this._ws === ws) this._emit('_resync', { reason });
    return true;
  }

  _startHeartbeat() {
    this._stopHeartbeat();
    this._heartbeatTimer = setInterval(() => {
      if (this._isVisible()) this.check('heartbeat');
    }, this.timing.HEARTBEAT_MS);
  }

  _stopHeartbeat() {
    clearInterval(this._heartbeatTimer);
    this._heartbeatTimer = null;
    this._checking = false;
  }

  // ── Kommandoer ──────────────────────────────────────────────────

  /**
   * Send en kommando. Venter på tilkobling når vi er frakoblet.
   * @param {{ retry?: boolean }} opts retry: send én gang til dersom tilkoblingen røk
   *   underveis. Bare for lesing – en handling kan allerede ha nådd serveren.
   */
  async command(cmd, args = {}, timeoutMs = this.timing.CMD_TIMEOUT_MS, { retry = false } = {}) {
    if (!this.connected) await this.whenConnected();
    const send = () => this._send({ message_id: String(++this._msgId), command: cmd, args }, timeoutMs);
    try {
      return await send();
    } catch (e) {
      if (!retry || e?.kind !== 'connection') throw e;
      await this.whenConnected();
      return send();
    }
  }

  /** Lesekommando: sendes på nytt etter gjenoppkobling. */
  _read(cmd, args = {}, timeoutMs = this.timing.CMD_TIMEOUT_MS) {
    return this.command(cmd, args, timeoutMs, { retry: true });
  }

  _send(msg, timeoutMs = this.timing.CMD_TIMEOUT_MS, { watchdog = true } = {}) {
    return new Promise((resolve, reject) => {
      const ws = this._ws;
      if (!ws || ws.readyState !== 1) {
        reject(new MaError('Ikke tilkoblet Music Assistant', 'connection'));
        return;
      }
      const id = String(msg.message_id);
      const entry = { resolve, reject, parts: null, command: msg.command, timer: null, watch: null };
      const arm = () => {
        clearTimeout(entry.timer);
        entry.timer = setTimeout(() => {
          this._clearPending(id);
          reject(new MaError(`Music Assistant svarte ikke (${msg.command})`, 'timeout'));
          // Kom det ingenting i det hele tatt mens vi ventet, er socketen trolig død
          if (watchdog && Date.now() - this._lastRxAt >= timeoutMs) this.check('tidsavbrudd', { timeoutMs: this.timing.WAKE_PING_TIMEOUT_MS, quiet: true });
        }, timeoutMs);
      };
      entry.arm = arm;
      arm();
      if (watchdog) {
        // Halvåpen socket: i stedet for å vente ut hele fristen (60 s for søk)
        // pinger vi når det har vært helt stille en stund etter sending.
        const sentAt = Date.now();
        entry.watch = setTimeout(() => {
          if (this._pending.has(id) && this._lastRxAt < sentAt) {
            this.check(`stille etter ${msg.command}`, { timeoutMs: this.timing.WAKE_PING_TIMEOUT_MS, quiet: true });
          }
        }, this.timing.WATCHDOG_MS);
      }
      this._pending.set(id, entry);
      try {
        ws.send(JSON.stringify(msg));
      } catch (e) {
        this._clearPending(id);
        reject(new MaError(`Kunne ikke sende til Music Assistant: ${e.message}`, 'connection'));
      }
    });
  }

  _clearPending(id) {
    const entry = this._pending.get(id);
    if (!entry) return null;
    clearTimeout(entry.timer);
    clearTimeout(entry.watch);
    this._pending.delete(id);
    return entry;
  }

  _rejectPending(error) {
    for (const id of [...this._pending.keys()]) {
      this._clearPending(id)?.reject(error);
    }
  }

  _handleMessage(msg) {
    // Svar på en kommando
    if (msg.message_id != null && this._pending.has(String(msg.message_id))) {
      const id = String(msg.message_id);
      const entry = this._pending.get(id);
      // Store lister kommer i bolker på 500 med partial: true; siste bolk avslutter
      if (msg.partial) {
        entry.parts = (entry.parts || []).concat(msg.result || []);
        entry.arm(); // fristen gjelder mellom bolkene
        return;
      }
      this._clearPending(id);
      if (msg.error_code) {
        entry.reject(new MaError(msg.details || `Feil ${msg.error_code}`, 'server', msg.error_code));
      } else if (entry.parts) {
        entry.resolve(entry.parts.concat(msg.result || []));
      } else {
        entry.resolve(msg.result ?? msg.data ?? null);
      }
      return;
    }

    // Serverinfo (første melding på en ny socket)
    if (msg.server_version && !msg.event) {
      this.serverInfo = msg;
      return;
    }

    // Hendelse
    const eventType = msg.event || msg.event_type;
    if (eventType) this._emit(eventType, msg.data ?? msg, msg);
  }

  // ── Høynivå-API ─────────────────────────────────────────────────
  // Kommandoer verifisert mot server 2.10.13 (schema 65). Spiller-kommandoer
  // heter `players/cmd/<x>`, kø-kommandoer `player_queues/<x>`.

  // Spillere
  getPlayers()                      { return this._read('players/all'); }
  getPlayer(playerId)               { return this._read('players/get', { player_id: playerId }); }
  /** volume 0–100 */
  setVolume(playerId, volume)       { return this.command('players/cmd/volume_set', { player_id: playerId, volume_level: Math.round(volume) }); }
  /** Dynamisk gruppering: legg til / fjern spillere i gruppa som ledes av targetPlayer. */
  setMembers(targetPlayer, add = [], remove = []) {
    return this.command('players/cmd/set_members', {
      target_player: targetPlayer,
      player_ids_to_add: add.length ? add : null,
      player_ids_to_remove: remove.length ? remove : null,
    });
  }

  // Køer
  getQueues()                       { return this._read('player_queues/all'); }
  getQueue(queueId)                 { return this._read('player_queues/get', { queue_id: queueId }); }
  getQueueItems(queueId, limit = 500, offset = 0) {
    return this._read('player_queues/items', { queue_id: queueId, limit, offset });
  }
  playPause(queueId)                { return this.command('player_queues/play_pause', { queue_id: queueId }); }
  next(queueId)                     { return this.command('player_queues/next',       { queue_id: queueId }); }
  previous(queueId)                 { return this.command('player_queues/previous',   { queue_id: queueId }); }
  seek(queueId, position)           { return this.command('player_queues/seek',   { queue_id: queueId, position: Math.round(position) }); }
  setShuffle(queueId, enabled)      { return this.command('player_queues/shuffle', { queue_id: queueId, shuffle_enabled: enabled }); }
  setRepeat(queueId, mode)          { return this.command('player_queues/repeat',  { queue_id: queueId, repeat_mode: mode }); }
  clearQueue(queueId)               { return this.command('player_queues/clear',   { queue_id: queueId }); }
  deleteQueueItem(queueId, itemIdOrIndex) {
    return this.command('player_queues/delete_item', { queue_id: queueId, item_id_or_index: itemIdOrIndex });
  }
  moveQueueItem(queueId, queueItemId, posShift) {
    return this.command('player_queues/move_item', { queue_id: queueId, queue_item_id: queueItemId, pos_shift: posShift });
  }
  transferQueue(sourceQueueId, targetQueueId, autoPlay = true) {
    return this.command('player_queues/transfer', {
      source_queue_id: sourceQueueId, target_queue_id: targetQueueId, auto_play: autoPlay,
    });
  }

  /**
   * Spill media på en kø.
   * @param {string} queueId
   * @param {string|string[]} media   – MA-URI (library://album/14, spotify--x://track/ID …)
   * @param {'replace'|'next'|'add'|'replace_next'|'play'} option
   * @param {string|null} startItem   – URI til sporet avspillingen skal starte fra (album/spilleliste)
   */
  playMedia(queueId, media, option = 'replace', startItem = null) {
    const args = { queue_id: queueId, media, option };
    if (startItem) args.start_item = startItem;
    return this.command('player_queues/play_media', args);
  }

  /** Hopp til et element i køen. MA tar `index` (posisjon ELLER queue_item_id). */
  playQueueItem(queueId, queueItemIdOrIndex) {
    return this.command('player_queues/play_index', { queue_id: queueId, index: queueItemIdOrIndex });
  }

  // Bibliotek / søk
  /**
   * Returnerer { artists, albums, tracks, playlists, radio, … }.
   * @param {string} query
   * @param {{ mediaTypes?: string[], limit?: number, providers?: string[]|null }} opts
   *   providers: ['library'] = bare biblioteket (raskt). Utelatt = bibliotek + alle providere.
   *   limit: per type. Spotify hentes 10 om gangen, så limit > 10 gir flere kall mot Spotify.
   *   Svarer ikke en provider innen 8 s, kommer svaret uten den (søket fortsetter i
   *   bakgrunnen hos MA) – se useMusicSearch.
   */
  search(query, { mediaTypes = ['track', 'album', 'artist', 'playlist'], limit = 10, providers = null } = {}) {
    const args = { search_query: query, media_types: mediaTypes, limit };
    if (providers) args.providers = providers;
    const libraryOnly = providers?.length === 1 && providers[0] === 'library';
    return this._read('music/search', args, libraryOnly ? this.timing.CMD_TIMEOUT_MS : this.timing.SLOW_TIMEOUT_MS);
  }

  /**
   * Bibliotekselementer av én type.
   * @param {'artist'|'album'|'track'|'playlist'|'radio'} mediaType
   * @param {{favorite?:boolean, search?:string, limit?:number, offset?:number, orderBy?:string}} opts
   *   orderBy: 'name' | 'timestamp_added_desc' | 'last_played_desc' | 'play_count_desc' | 'random' …
   */
  getLibraryItems(mediaType, { favorite, search, limit = 50, offset = 0, orderBy } = {}) {
    const plural = { artist: 'artists', album: 'albums', track: 'tracks', playlist: 'playlists', radio: 'radios' }[mediaType];
    const args = { limit, offset };
    if (favorite !== undefined) args.favorite = favorite;
    if (search) args.search = search;
    if (orderBy) args.order_by = orderBy;
    return this._read(`music/${plural}/library_items`, args);
  }
  getRecentlyPlayed(limit = 20, mediaTypes) {
    const args = { limit };
    if (mediaTypes) args.media_types = mediaTypes;
    return this._read('music/recently_played_items', args);
  }
  getAlbumTracks(itemId, provider)     { return this._read('music/albums/album_tracks',       { item_id: itemId, provider_instance_id_or_domain: provider }, this.timing.SLOW_TIMEOUT_MS); }
  getArtistAlbums(itemId, provider)    { return this._read('music/artists/artist_albums',     { item_id: itemId, provider_instance_id_or_domain: provider }, this.timing.SLOW_TIMEOUT_MS); }
  // Toppspor: for en bibliotek-artist slår MA selv sammen alle kildene (Spotify m.fl.)
  getArtistTopTracks(itemId, provider) { return this._read('music/artists/top_tracks',        { item_id: itemId, provider_instance_id_or_domain: provider }, this.timing.SLOW_TIMEOUT_MS); }
  getArtistTracks(itemId, provider)    { return this._read('music/artists/artist_tracks',     { item_id: itemId, provider_instance_id_or_domain: provider }, this.timing.SLOW_TIMEOUT_MS); }
  getPlaylistTracks(itemId, provider)  { return this._read('music/playlists/playlist_tracks', { item_id: itemId, provider_instance_id_or_domain: provider }, this.timing.SLOW_TIMEOUT_MS); }
  getItemByUri(uri)                    { return this._read('music/item_by_uri', { uri }, this.timing.SLOW_TIMEOUT_MS); }
  addFavorite(uri)                     { return this.command('music/favorites/add_item', { item: uri }); }
  removeFavorite(mediaType, libraryItemId) {
    return this.command('music/favorites/remove_item', { media_type: mediaType, library_item_id: libraryItemId });
  }
}
