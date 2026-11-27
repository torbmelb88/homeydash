// Music Assistant: den delte klientinstansen for appen.
// Selve klienten (tilkobling, gjenoppkobling, kommandoer) ligger i ma-client.js.
//
// Host/port/token lagres via storage.js (Firestore + lokal cache), så de
// overlever bytte av opphav (http→https) og «slett nettstedsdata».
import { storage } from './storage';
import { MusicAssistantClient } from './ma-client';

const MA_STORE = 'maConfig';

export const maAPI = new MusicAssistantClient({
  store: {
    load: () => storage.get(MA_STORE, 'config'),
    save: (cfg) => storage.set(MA_STORE, cfg, 'config'),
  },
});

// For feilsøking fra fjern-devtools og røyktester
if (typeof window !== 'undefined') window.__maAPI = maAPI;
