// Faste Home Assistant-entiteter som koden slår opp ved navn.
//
// Alt som er hardkodet står her, så det er ett sted å rette når noe døpes om. Bruk `haId()`
// rundt en ID idet den slås opp: den følger omdøpingstabellen (id-migrations.js), så en
// entitet som får nytt navn i HA blir funnet uten kodeendring. Prefikser kan ikke følges
// automatisk – de må rettes her.
import { currentId } from './id-migrations';

export const haId = currentId;

// Felles kvittering for popups (FinishedPromptOverlay): én input_text-hjelper per type
export const ACK_ENTITY_BY_KIND = {
    dishwasher: 'input_text.global_dashboard_receipt_dishwasher',
    dryer: 'input_text.global_dashboard_receipt_dryer', // check-entities: valgfri (ikke opprettet i HA)
    washer: 'input_text.global_dashboard_receipt_washer',
    waste: 'input_text.global_dashboard_receipt_waste',
    blades: 'input_text.global_dashboard_receipt_lawn_mower',
    petFood: 'input_text.global_dashboard_receipt_cat_feeder',
    petWater: 'input_text.global_dashboard_receipt_cat_fountain',
    petFilter: 'input_text.global_dashboard_receipt_cat_fountain_filter',
    petPump: 'input_text.global_dashboard_receipt_cat_fountain_pump',
};

// Utetemperatur i skyggen (template-hjelper, se OutdoorTempTile)
export const OUTDOOR_SHADE_TEMPERATURE = 'sensor.outdoor_shade_temperature';

// Strømstyring-integrasjonen
export const LOAD_MANAGER = {
    statePrefix: 'sensor.global_load_manager_',
    overridePrefix: 'select.global_load_manager_',
    capacityTarget: 'number.global_load_manager_capacity_target',
    mode: 'sensor.global_load_manager_mode',
    headroom: 'sensor.global_load_manager_headroom',
    tariff: 'sensor.global_load_manager_tariff',
};

// Husets effekt fra HAN-måleren (samme sensor som Strømstyring styrer etter)
export const HOUSE_POWER = 'sensor.tech_han_meter_power';

// Økonomi-stripa på Familiesiden (REST-sensorer)
export const ECONOMY_ENTITY_PREFIX = 'sensor.finance_';

// Airfryeren på Familiesiden (FamilyAirfryer). Tilberedningstiden teller selv ned mens den
// steker, så den er gjenstående tid.
export const AIRFRYER = {
    status: 'sensor.kitchen_airfryer_status',
    temperature: 'sensor.kitchen_airfryer_temperature',
    elapsed: 'sensor.kitchen_airfryer_elapsed_time',
    delayRemaining: 'sensor.kitchen_airfryer_delayed_start_remaining',
    basket: 'binary_sensor.kitchen_airfryer_basket',
    appControl: 'binary_sensor.kitchen_airfryer_app_control',
    targetTemperature: 'number.kitchen_airfryer_temperature',
    timeLeft: 'number.kitchen_airfryer_cooking_time',
    start: 'button.kitchen_airfryer_start',
    pause: 'button.kitchen_airfryer_pause',
};

// LED-varsel på nettbrettet (useLedAlert)
export const LED_ALERT_SCRIPTS = {
    start: 'script.nettbrett_led_varsel_start',
    stop: 'script.nettbrett_led_varsel_stopp',
};
