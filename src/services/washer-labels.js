// Norske navn for vaskemaskinens rå HA-verdier (Roborock Zeo). Delt mellom vaskemaskin-flisen
// og vinduet på familiesiden. Homey leverer egne titler via options – dette er bare for HA.

// Dosering: hvor mye maskinen bruker per vask (HA-entitetene heter «*_type», men er mengde)
export const DOSE_LABELS = { empty: 'Ingen', low: 'Lav', medium: 'Middels', high: 'Høy' };

// Grader og omdreininger bak maskinens nivåord. Fra python-roborock (zeo_code_mappings.py), som
// har dem fra Roborock-appen. 0 = kaldt vann / ingen sentrifugering.
export const WASHER_TEMP_C = { normal: 0, twenty_c: 20, low: 30, medium: 40, high: 60, max: 90, ninety_c: 95 };
export const WASHER_SPIN_RPM = { none: 0, very_low: 400, low: 600, mid: 800, high: 1000, very_high: 1200, max: 1400 };

const mapValues = (table, fn) => Object.fromEntries(Object.entries(table).map(([k, v]) => [k, fn(v)]));

export const WASHER_LABELS = {
    operational_state: {
        standby: 'Standby', weighing: 'Veier', soaking: 'Bløtlegger', washing: 'Vasker', rinsing: 'Skyller',
        spinning: 'Sentrifugerer', drying: 'Tørker', cooling: 'Kjøler ned', under_delay_start: 'Utsatt start',
        done: 'Ferdig', updating: 'Oppdaterer', aftercare: 'Etterbehandling', waiting_for_aftercare: 'Venter',
        steam_caring: 'Damp', descaling: 'Avkalker', cloth_ready: 'Ferdig', waiting_for_drying: 'Venter på tørking',
        pre_heating: 'Forvarmer', pre_heat_complete: 'Forvarmet', in_care: 'Pleie',
    },
    laundry_washer_program: {
        standard: 'Standard', quick: 'Hurtig', sanitize: 'Hygiene', wool: 'Ull', air_refresh: 'Oppfriskning',
        custom: 'Egendefinert', bedding: 'Sengetøy', down: 'Dun', silk: 'Silke', rinse_and_spin: 'Skyll og sentrifuger',
        spin: 'Sentrifugering', baby_care: 'Babytøy', anti_allergen: 'Antiallergi', sportswear: 'Sportstøy',
        night: 'Natt', new_clothes: 'Nye klær', shirts: 'Skjorter', synthetics: 'Syntetisk', underwear: 'Undertøy',
        gentle: 'Skånsom', intensive: 'Intensiv', cotton_linen: 'Bomull/lin', boiling_wash: 'Kokevask',
        soaking: 'Bløtlegging', socks: 'Sokker', towels: 'Håndklær', anti_mite: 'Antimidd', twenty_c: '20 °C',
        t_shirts: 'T-skjorter', stain_removal: 'Flekkfjerning', mixing: 'Blandet', bath_towel: 'Badehåndklær',
        jeans: 'Jeans', outdoors: 'Turtøy', timed_drying: 'Tidsstyrt tørking', outdoor_jackets: 'Turjakker',
        sport_shoes: 'Joggesko', steam_care: 'Damp', descaling: 'Avkalking', deep_self_clean: 'Trommelrens',
        pet_care: 'Kjæledyr',
        // Maskinens standardprogram – det den står på når den ikke vasker
        exo_40_60: 'Eco 40–60', down_clean: 'Trommelrens', small_things: 'Småplagg', flax: 'Lin',
        suit: 'Dress', yoga: 'Yogatøy', quilt_drying: 'Dynetørk', summer_quilt: 'Sommerdyne',
        wind_breaker: 'Vindjakke', rack_drying: 'Tørk på stativ', small_things_drying: 'Tørk av småplagg',
    },
    laundry_washer_temperature: mapValues(WASHER_TEMP_C, c => (c ? `${c}°` : 'Kald')),
    laundry_washer_speed: mapValues(WASHER_SPIN_RPM, rpm => (rpm ? `${rpm} o/min` : 'Ingen')),
    laundry_washer_mode: { wash: 'Vask', wash_and_dry: 'Vask og tørk', dry: 'Tørk', treatment: 'Pleie' },
};

// Ukjent snake_case-verdi («hand_wash») → «Hand wash»
export const prettify = (v) => {
    const t = String(v).replace(/_/g, ' ');
    return t.charAt(0).toUpperCase() + t.slice(1);
};

/** Norsk navn for en rå verdi i tabellen `key`, ellers verdien pyntet. */
export const washerLabel = (key, value) => {
    if (value == null || value === '') return null;
    return WASHER_LABELS[key]?.[value] || prettify(value);
};
