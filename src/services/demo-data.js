// Demodata for demo-modus: et syntetisk «hjem» uttrykt som Home Assistant-entiteter.
// Entitetene kjøres gjennom den ordinære hub-mapper-pipelinen (groupEntitiesByDevice),
// så demoen tester nøyaktig samme kode som en ekte HA-tilkobling.
//
// Datoavhengige verdier (renovasjon, post, robotklipperens neste start) beregnes
// relativt til dagens dato slik at demoen aldri «råtner».

const pad = (n) => String(n).padStart(2, '0');

const isoDate = (daysAhead) => {
    const d = new Date();
    d.setDate(d.getDate() + daysAhead);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const isoTomorrowAt = (hour) => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(hour, 0, 0, 0);
    return d.toISOString();
};

const isoInMinutes = (min) => new Date(Date.now() + min * 60000).toISOString();

const E = (entity_id, state, attributes = {}) => ({
    entity_id,
    state: String(state),
    attributes,
    last_updated: new Date().toISOString(),
});

const baseUrl = import.meta.env.BASE_URL || '/';

export const buildDemoWorld = () => {
    // Kattematerens logg: i går morges og kveld, og i dag morges (aldri fram i tid)
    const dayAt = (daysAgo, h, m) => { const d = new Date(); d.setDate(d.getDate() - daysAgo); d.setHours(h, m, 0, 0); return d.getTime(); };
    const catFeeds = [
        { at: dayAt(1, 7, 30), portions: 2 },
        { at: dayAt(1, 17, 10), portions: 3 },
        { at: Math.min(dayAt(0, 7, 25), Date.now() - 40 * 60000), portions: 2 },
    ];
    const list = [
        // ── Lys (standalone) ─────────────────────────────────────────────
        E('light.stue_taklys', 'on', { friendly_name: 'Taklys stue', brightness: 200, color_temp_kelvin: 3200 }),
        E('light.stue_gulvlampe', 'off', { friendly_name: 'Gulvlampe', brightness: null }),
        E('light.kjokken_benkelys', 'on', { friendly_name: 'Benkelys', brightness: 255 }),

        // ── Klima (standalone) ───────────────────────────────────────────
        E('climate.stue_varmepumpe', 'heat', {
            friendly_name: 'Varmepumpe',
            temperature: 22, current_temperature: 21.6,
            hvac_modes: ['heat', 'cool', 'fan_only', 'off'], hvac_action: 'heating',
            fan_mode: 'auto', fan_modes: ['auto', 'low', 'medium', 'high'],
        }),
        E('climate.soverom_panelovn', 'heat', {
            friendly_name: 'Panelovn soverom',
            temperature: 17, current_temperature: 17.4,
            hvac_modes: ['heat', 'off'], hvac_action: 'idle',
        }),

        // ── Sensorer (standalone) ────────────────────────────────────────
        E('sensor.ute_temperatur', '13.4', { friendly_name: 'Ute', device_class: 'temperature', unit_of_measurement: '°C' }),
        E('sensor.stue_fuktighet', '42', { friendly_name: 'Luftfuktighet stue', device_class: 'humidity', unit_of_measurement: '%' }),
        // Klimasensor nede i rommet: vises sammen med varmepumpa på Klima-siden (roomSensors)
        E('sensor.stue_klima_temperature', '20.4', { friendly_name: 'Klimasensor Temperatur', device_class: 'temperature', unit_of_measurement: '°C' }),
        E('sensor.stue_klima_humidity', '38', { friendly_name: 'Klimasensor Luftfuktighet', device_class: 'humidity', unit_of_measurement: '%' }),
        E('sensor.strommaler_effekt', '2450', { friendly_name: 'Strømmåler', device_class: 'power', unit_of_measurement: 'W' }),
        E('binary_sensor.entre_bevegelse', 'off', { friendly_name: 'Bevegelse entré', device_class: 'motion' }),

        // ── Markise (standalone) ─────────────────────────────────────────
        E('cover.stue_markise', 'open', { friendly_name: 'Markise', current_position: 65 }),

        // ── Personer (standalone) ────────────────────────────────────────
        E('person.emma', 'home', { friendly_name: 'Emma', entity_picture: `${baseUrl}demo/avatar-emma.svg` }),
        E('person.jonas', 'not_home', { friendly_name: 'Jonas', entity_picture: `${baseUrl}demo/avatar-jonas.svg` }),

        // ── Vaskemaskin (composite: demo-washer) ─────────────────────────
        // NB: switch-entiteten trengs for at groupEntitiesByDevice skal lage en
        // composite (sensor-only-grupper med prioritet < 4 hoppes over).
        E('switch.washer_remote_start', 'off', { friendly_name: 'Vaskemaskin fjernstart' }),
        E('sensor.washer_status', 'washing', { friendly_name: 'Vaskemaskin status' }),
        E('sensor.washer_program', 'Bomull 60°', { friendly_name: 'Vaskemaskin program' }),
        E('sensor.washer_remaining_time', '42', { friendly_name: 'Vaskemaskin tid igjen', device_class: 'duration', unit_of_measurement: 'min' }),
        E('sensor.washer_power', '1840', { friendly_name: 'Vaskemaskin effekt', device_class: 'power', unit_of_measurement: 'W' }),
        E('sensor.washer_temperature_setting', '60°', { friendly_name: 'Vaskemaskin temperatur' }),
        E('sensor.washer_spin_speed', '1400 o/min', { friendly_name: 'Vaskemaskin sentrifugering' }),
        E('binary_sensor.washer_detergent', 'off', { friendly_name: 'Vaskemiddel' }),
        E('binary_sensor.washer_softener', 'on', { friendly_name: 'Tøymykner' }),
        E('select.washer_detergent_type', 'high', { friendly_name: 'Type vaskemiddel', options: ['empty', 'low', 'medium', 'high'] }),
        E('select.washer_softener_type', 'low', { friendly_name: 'Type tøymykner', options: ['empty', 'low', 'medium', 'high'] }),

        // ── Varmtvannsbereder (composite: demo-vvb) ──────────────────────
        E('sensor.water_heater_temperature', '72.5', { friendly_name: 'Bereder temperatur', device_class: 'temperature', unit_of_measurement: '°C' }),
        E('sensor.water_heater_fill_level', '84', { friendly_name: 'Bereder fyllingsgrad', unit_of_measurement: '%' }),
        E('sensor.water_heater_energy_stored', '9.6', { friendly_name: 'Bereder lagret energi', device_class: 'energy', unit_of_measurement: 'kWh' }),
        E('sensor.water_heater_power', '0', { friendly_name: 'Bereder effekt', device_class: 'power', unit_of_measurement: 'W' }),
        E('sensor.water_heater_energy_daily', '4.2', { friendly_name: 'Bereder energi i dag', device_class: 'energy', unit_of_measurement: 'kWh' }),
        E('sensor.water_heater_energy_total', '3120', { friendly_name: 'Bereder energi totalt', device_class: 'energy', unit_of_measurement: 'kWh' }),
        E('binary_sensor.water_heater_element_1_status', 'off', { friendly_name: 'Element 1' }),
        E('binary_sensor.water_heater_element_2_status', 'off', { friendly_name: 'Element 2' }),
        E('number.water_heater_setpoint', '75', { friendly_name: 'Bereder ønsket temperatur', min: 30, max: 85, step: 1, unit_of_measurement: '°C' }),
        E('select.water_heater_program_selection', 'Normal', { friendly_name: 'Bereder program', options: ['Eco', 'Normal', 'Boost'] }),

        // ── Elbillader (composite: demo-charger) ─────────────────────────
        E('sensor.car_charger_mode', 'connected_charging', { friendly_name: 'Lader modus' }),
        E('sensor.car_charger_power', '7400', { friendly_name: 'Lader effekt', device_class: 'power', unit_of_measurement: 'W' }),
        E('sensor.car_charger_session_energy', '12.4', { friendly_name: 'Lader energi (økt)', device_class: 'energy', unit_of_measurement: 'kWh' }),
        E('sensor.car_charger_energy_meter', '2480', { friendly_name: 'Lader energi totalt', device_class: 'energy', unit_of_measurement: 'kWh' }),
        E('sensor.car_charger_energy_daily', '12.4', { friendly_name: 'Lader energi i dag', device_class: 'energy', unit_of_measurement: 'kWh' }),
        E('sensor.car_charger_current_phase1', '10.8', { friendly_name: 'Lader fase 1', unit_of_measurement: 'A' }),
        E('sensor.car_charger_current_phase2', '10.6', { friendly_name: 'Lader fase 2', unit_of_measurement: 'A' }),
        E('sensor.car_charger_current_phase3', '10.7', { friendly_name: 'Lader fase 3', unit_of_measurement: 'A' }),
        E('sensor.car_charger_cost_current', '9.2', { friendly_name: 'Lader kostnad nå', unit_of_measurement: 'kr/h' }),
        E('sensor.car_charger_cost_daily', '18.6', { friendly_name: 'Lader kostnad i dag', unit_of_measurement: 'kr' }),
        E('sensor.car_charger_cost_monthly', '312', { friendly_name: 'Lader kostnad måned', unit_of_measurement: 'kr' }),
        E('number.car_charger_circuit_available_current', '16', { friendly_name: 'Tilgjengelig strøm', min: 0, max: 25, step: 1, unit_of_measurement: 'A' }),
        E('binary_sensor.car_charger_status', 'on', { friendly_name: 'Bil tilkoblet', device_class: 'connectivity' }),
        E('binary_sensor.car_charger_online', 'on', { friendly_name: 'Lader online' }),
        E('switch.car_charger_cable_lock', 'off', { friendly_name: 'Kabellås' }),

        // ── Strømstyring (standalone) – tariffplan og overstyring for laderen ─
        E('sensor.global_load_manager_tariff', 'natt', { friendly_name: 'Strømstyring Tariff' }),
        E('sensor.global_load_manager_mode', 'boost', { friendly_name: 'Strømstyring Modus' }),
        E('sensor.global_load_manager_headroom', '2680', { friendly_name: 'Strømstyring Tilgjengelig kapasitet', unit_of_measurement: 'W', device_class: 'power' }),
        E('number.global_load_manager_capacity_target', '7.5', { friendly_name: 'Strømstyring Kapasitetsmål', min: 1, max: 20, step: 0.5, unit_of_measurement: 'kW' }),
        E('sensor.tech_han_meter_power', '4820', { friendly_name: 'Effekt', unit_of_measurement: 'W', device_class: 'power' }),
        E('sensor.global_load_manager_billader_state', 'boost', { friendly_name: 'Strømstyring Billader', prioritet: 2, steg_redusert: 0, entity_id: 'number.car_charger_circuit_available_current' }),
        // Fridag-scenario: helg/helligdag på dagtid → full nattstrøm; timer_til_ferdig/estimert_ferdig er
        // integrasjonens anslag ved valgt strøm (demo-klokka står ikke, så estimert_ferdig er bare pynt)
        E('sensor.global_load_manager_billader_smart_charging', '25.0', {
            friendly_name: 'Strømstyring Billader smartlading', unit_of_measurement: 'A',
            status: 'helg/helligdag på dagtid — full nattstrøm', bil: 'Tesla', identifisert: 'bilen meldte selv',
            batteri_start_pct: 58, batteri_sist_pct: 61, ladegrense_pct: 80, kwh_per_pct: 0.79, ampere_avvik: 0.5,
            behov_kwh: 17.4, levert_kwh: 2.4, gjenstaar_kwh: 15.0, timer_til_ferdig: 2.66, estimert_ferdig: '01:40',
            timer_til_frist: 6.0, ferdig_tid: '05:00', fridag: true, natt_tariff_til: 'Mon 06:00', maal_ampere: 25,
        }),
        E('select.global_load_manager_billader_override', 'auto', { friendly_name: 'Strømstyring Billader overstyring', options: ['auto', 'override', 'override_unless_critical', 'override_til_tariffendring'] }),

        // ── Elbil (composite: demo-car, Tesla-lignende) – kobles til laderen ─
        E('device_tracker.tesla_location', 'home', { friendly_name: 'Tesla posisjon', source_type: 'gps' }),
        E('sensor.tesla_battery_level', '61', { friendly_name: 'Tesla batterinivå', device_class: 'battery', unit_of_measurement: '%' }),
        E('sensor.tesla_charging', 'charging', { friendly_name: 'Tesla ladestatus', device_class: 'enum', options: ['starting', 'charging', 'stopped', 'complete', 'disconnected', 'no_power'] }),
        E('sensor.tesla_battery_range', '324', { friendly_name: 'Tesla rekkevidde', device_class: 'distance', unit_of_measurement: 'km' }),
        E('sensor.tesla_charge_rate', '38', { friendly_name: 'Tesla ladehastighet', unit_of_measurement: 'km/h' }),
        E('sensor.tesla_charger_power', '7.2', { friendly_name: 'Tesla ladeeffekt', device_class: 'power', unit_of_measurement: 'kW' }),
        E('sensor.tesla_charge_energy_added', '12.1', { friendly_name: 'Tesla ladet energi', device_class: 'energy', unit_of_measurement: 'kWh' }),
        E('sensor.tesla_time_to_full_charge', isoInMinutes(95), { friendly_name: 'Tesla tid til fulladet', device_class: 'timestamp' }),
        E('binary_sensor.tesla_charge_cable', 'on', { friendly_name: 'Tesla ladekabel', device_class: 'connectivity' }),
        E('binary_sensor.tesla_status', 'on', { friendly_name: 'Tesla våken', device_class: 'connectivity' }),
        E('switch.tesla_charge', 'on', { friendly_name: 'Tesla lading' }),
        E('number.tesla_charge_limit', '80', { friendly_name: 'Tesla ladegrense', min: 50, max: 100, step: 1, unit_of_measurement: '%' }),
        E('climate.tesla_climate', 'off', { friendly_name: 'Tesla klima', temperature: 21, current_temperature: 9.5, min_temp: 15, max_temp: 28, hvac_modes: ['off', 'heat_cool'], preset_modes: ['off', 'keep', 'dog', 'camp'], preset_mode: 'off' }),
        E('sensor.tesla_inside_temperature', '9.5', { friendly_name: 'Tesla innetemperatur', device_class: 'temperature', unit_of_measurement: '°C' }),
        E('sensor.tesla_outside_temperature', '4.0', { friendly_name: 'Tesla utetemperatur', device_class: 'temperature', unit_of_measurement: '°C' }),
        E('select.tesla_seat_heater_front_left', 'off', { friendly_name: 'Setevarme foran venstre', options: ['off', 'low', 'medium', 'high'] }),
        E('select.tesla_seat_heater_front_right', 'off', { friendly_name: 'Setevarme foran høyre', options: ['off', 'low', 'medium', 'high'] }),
        E('select.tesla_steering_wheel_heater', 'off', { friendly_name: 'Rattvarme', options: ['off', 'low', 'high'] }),
        E('switch.tesla_defrost', 'off', { friendly_name: 'Avising' }),
        E('switch.tesla_auto_seat_climate_left', 'on', { friendly_name: 'Auto setevarme venstre' }),
        E('switch.tesla_auto_seat_climate_right', 'on', { friendly_name: 'Auto setevarme høyre' }),
        E('switch.tesla_auto_steering_wheel_heater', 'on', { friendly_name: 'Auto rattvarme' }),
        E('switch.tesla_sentry_mode', 'on', { friendly_name: 'Vaktmodus' }),
        E('lock.tesla_lock', 'locked', { friendly_name: 'Lås' }),
        E('lock.tesla_charge_cable_lock', 'locked', { friendly_name: 'Ladekabellås' }),
        E('cover.tesla_windows', 'closed', { friendly_name: 'Vinduer' }),
        E('cover.tesla_charge_port_door', 'open', { friendly_name: 'Ladeluke', device_class: 'door' }),

        // ── Elbil nr. 2 (composite: demo-kona, Hyundai Kona via kia_uvo/Bluelink) ─
        E('device_tracker.kona_location', 'not_home', { friendly_name: 'Posisjon', source_type: 'gps' }),
        E('sensor.kona_battery_level', '48', { friendly_name: 'Batterinivå', device_class: 'battery', unit_of_measurement: '%' }),
        E('sensor.kona_12v_battery_level', '86', { friendly_name: '12V-batteri', unit_of_measurement: '%' }),
        E('sensor.kona_range', '211', { friendly_name: 'Rekkevidde', device_class: 'distance', unit_of_measurement: 'km' }),
        E('sensor.kona_total_range', '211', { friendly_name: 'Total rekkevidde', device_class: 'distance', unit_of_measurement: 'km' }),
        E('sensor.kona_odometer', '92216', { friendly_name: 'Kilometerstand', device_class: 'distance', unit_of_measurement: 'km' }),
        E('sensor.kona_time_to_full_charge', '155', { friendly_name: 'Tid til fulladet', device_class: 'duration', unit_of_measurement: 'min' }),
        E('sensor.kona_charger_power', 'unknown', { friendly_name: 'Ladeeffekt', device_class: 'power', unit_of_measurement: 'kW' }),
        E('sensor.kona_last_updated', isoInMinutes(-12), { friendly_name: 'Sist oppdatert', device_class: 'timestamp' }),
        E('sensor.kona_set_temperature', '15', { friendly_name: 'Innstilt temperatur', device_class: 'temperature', unit_of_measurement: '°C' }),
        E('binary_sensor.kona_charge_cable', 'off', { friendly_name: 'Ladekabel tilkoblet', device_class: 'plug' }),
        E('binary_sensor.kona_charging', 'off', { friendly_name: 'Lader', device_class: 'battery_charging' }),
        E('binary_sensor.kona_engine', 'off', { friendly_name: 'Motor' }),
        E('binary_sensor.kona_locked', 'off', { friendly_name: 'Låst', device_class: 'lock' }),
        E('binary_sensor.kona_front_driver_door', 'off', { friendly_name: 'Dør foran fører', device_class: 'door' }),
        E('binary_sensor.kona_front_passenger_door', 'off', { friendly_name: 'Dør foran passasjer', device_class: 'door' }),
        E('binary_sensor.kona_rear_driver_door', 'off', { friendly_name: 'Dør bak fører', device_class: 'door' }),
        E('binary_sensor.kona_rear_passenger_door', 'off', { friendly_name: 'Dør bak passasjer', device_class: 'door' }),
        E('binary_sensor.kona_bonnet', 'off', { friendly_name: 'Panser', device_class: 'door' }),
        E('binary_sensor.kona_trunk', 'off', { friendly_name: 'Bagasjelokk', device_class: 'door' }),
        E('binary_sensor.kona_defrost', 'off', { friendly_name: 'Avising' }),
        E('binary_sensor.kona_steering_wheel_heater', 'off', { friendly_name: 'Rattvarme' }),
        E('binary_sensor.kona_rear_window_heater', 'off', { friendly_name: 'Bakrutevarme' }),
        E('binary_sensor.kona_tire_pressure_warning', 'off', { friendly_name: 'Dekktrykkvarsel', device_class: 'problem' }),
        E('lock.kona_lock', 'unlocked', { friendly_name: 'Lås' }),
        E('number.kona_charge_limit_ac', '80', { friendly_name: 'Ladegrense AC', min: 50, max: 100, step: 10, unit_of_measurement: '%' }),
        E('number.kona_charge_limit_dc', '80', { friendly_name: 'Ladegrense DC', min: 50, max: 100, step: 10, unit_of_measurement: '%' }),
        E('switch.kona_charge', 'off', { friendly_name: 'Lading' }),
        E('button.kona_force_refresh', 'unknown', { friendly_name: 'Hent nå' }),
        E('climate.kona_climate', 'off', { friendly_name: 'Klima', hvac_modes: ['off', 'auto'], min_temp: 14, max_temp: 30, target_temp_step: 0.5, temperature: 15, current_temperature: null }),

        // ── Robotklipper (composite: demo-mower) ─────────────────────────
        E('lawn_mower.robotklipper', 'mowing', { friendly_name: 'Robotklipper' }),
        E('sensor.robotklipper_status', 'mowing', {
            friendly_name: 'Robotklipper status',
            options: ['home', 'leaving_home', 'going_home', 'mowing', 'edge_cutting', 'charging', 'paused', 'idle', 'rain_delay', 'error', 'offline'],
        }),
        E('sensor.robotklipper_battery', '76', { friendly_name: 'Robotklipper batteri', device_class: 'battery', unit_of_measurement: '%', charging: false }),
        E('sensor.robotklipper_error', 'no_error', { friendly_name: 'Robotklipper feil' }),
        E('sensor.robotklipper_mower_runtime_total', '5460', { friendly_name: 'Total driftstid', unit_of_measurement: 'min' }),
        E('sensor.robotklipper_blade_runtime_total', '2310', { friendly_name: 'Knivtid', unit_of_measurement: 'min' }),
        E('sensor.robotklipper_next_schedule', isoTomorrowAt(10), { friendly_name: 'Neste start' }),
        E('sensor.robotklipper_estimated_daily_progress', '38', { friendly_name: 'Estimert fremdrift', unit_of_measurement: '%' }),
        E('sensor.robotklipper_daily_progress', '34', { friendly_name: 'Fremdrift i dag', unit_of_measurement: '%' }),
        E('sensor.robotklipper_estimated_area_mowed_today', '91', { friendly_name: 'Estimert klipt i dag', unit_of_measurement: 'm²' }),
        E('sensor.robotklipper_area_mowed_today', '84', { friendly_name: 'Klipt i dag', unit_of_measurement: 'm²' }),
        E('sensor.robotklipper_mowing_time_today', '47', { friendly_name: 'Klippetid i dag', unit_of_measurement: 'min' }),
        E('sensor.robotklipper_lawn_area', '240', { friendly_name: 'Plenareal', unit_of_measurement: 'm²' }),
        E('binary_sensor.robotklipper_online', 'on', { friendly_name: 'Robotklipper online' }),
        E('binary_sensor.robotklipper_rain_triggered', 'off', { friendly_name: 'Regnsensor' }),
        E('binary_sensor.robotklipper_robot_lifted', 'off', { friendly_name: 'Løftet' }),
        E('number.robotklipper_cutting_height', '45', { friendly_name: 'Klippehøyde', min: 30, max: 60, step: 5, unit_of_measurement: 'mm' }),
        E('number.robotklipper_rain_delay', '120', { friendly_name: 'Regnforsinkelse', min: 0, max: 720, step: 30, unit_of_measurement: 'min' }),
        E('button.robotklipper_start_edge_cutting', 'unknown', { friendly_name: 'Kantklipping' }),
        E('camera.robotklipper_map', 'idle', { friendly_name: 'Robotklipper kart', entity_picture: `${baseUrl}demo/mower-map.svg` }),

        // ── 3D-printer (composite: demo-printer + AMS-barn demo-printer-ams, Bambu-lignende) ─
        E('sensor.printer_print_status', 'running', { friendly_name: 'Utskriftsstatus', device_class: 'enum', options: ['failed', 'finish', 'idle', 'init', 'offline', 'pause', 'prepare', 'running', 'slicing', 'unknown'] }),
        E('sensor.printer_current_stage', 'printing', { friendly_name: 'Nåværende steg', device_class: 'enum' }),
        E('sensor.printer_print_progress', '74', { friendly_name: 'Fremdrift', unit_of_measurement: '%' }),
        E('sensor.printer_remaining_time', '0.3', { friendly_name: 'Gjenstående tid', unit_of_measurement: 'h', device_class: 'duration' }),
        E('sensor.printer_end_time', isoInMinutes(18), { friendly_name: 'Ferdig', device_class: 'timestamp' }),
        E('sensor.printer_start_time', isoInMinutes(-52), { friendly_name: 'Starttid', device_class: 'timestamp' }),
        E('sensor.printer_current_layer', '45', { friendly_name: 'Nåværende lag' }),
        E('sensor.printer_total_layer_count', '71', { friendly_name: 'Antall lag' }),
        E('sensor.printer_task_name', 'spiderman_ramme.stl', { friendly_name: 'Jobbnavn' }),
        E('sensor.printer_gcode_filename', '/data/Metadata/plate_1.gcode', { friendly_name: 'G-kode-fil' }),
        E('sensor.printer_nozzle_temperature', '220', { friendly_name: 'Dysetemperatur', unit_of_measurement: '°C' }),
        E('sensor.printer_nozzle_target_temperature', '220', { friendly_name: 'Måltemperatur dyse', unit_of_measurement: '°C' }),
        E('sensor.printer_bed_temperature', '55', { friendly_name: 'Platetemperatur', unit_of_measurement: '°C' }),
        E('sensor.printer_bed_target_temperature', '55', { friendly_name: 'Måltemperatur plate', unit_of_measurement: '°C' }),
        E('sensor.printer_chamber_temperature', '34', { friendly_name: 'Kammertemperatur', unit_of_measurement: '°C' }),
        E('sensor.printer_cooling_fan_speed', '100', { friendly_name: 'Kjølevifte', unit_of_measurement: '%' }),
        E('sensor.printer_aux_fan_speed', '80', { friendly_name: 'Hjelpevifte', unit_of_measurement: '%' }),
        E('sensor.printer_chamber_fan_speed', '80', { friendly_name: 'Kammervifte', unit_of_measurement: '%' }),
        E('sensor.printer_heatbreak_fan_speed', '100', { friendly_name: 'Heatbreak-vifte', unit_of_measurement: '%' }),
        E('sensor.printer_speed_profile', 'standard', { friendly_name: 'Hastighetsprofil', modifier: 100, options: ['silent', 'standard', 'sport', 'ludicrous'] }),
        E('sensor.printer_nozzle_size', '0.4', { friendly_name: 'Dysestørrelse', unit_of_measurement: 'mm' }),
        E('sensor.printer_nozzle_type', 'hardened_steel', { friendly_name: 'Dysetype' }),
        E('sensor.printer_total_usage', '37.5', { friendly_name: 'Total brukstid', unit_of_measurement: 'h' }),
        E('sensor.printer_active_tray', 'Bambu PLA Basic', { friendly_name: 'Aktiv spole', type: 'PLA', color: '#C12E1FFF', remain: 62, remain_enabled: true, tray_index: 2 }),
        E('sensor.printer_external_spool', '?', { friendly_name: 'Ekstern spole', empty: true }),
        E('binary_sensor.printer_online', 'on', { friendly_name: 'Tilkoblet' }),
        E('binary_sensor.printer_door', 'off', { friendly_name: 'Dør' }),
        E('binary_sensor.printer_hms_errors', 'off', { friendly_name: 'HMS-feil', Count: 0 }),
        E('binary_sensor.printer_print_error', 'off', { friendly_name: 'Utskriftsfeil' }),
        E('binary_sensor.printer_extruder_filament', 'on', { friendly_name: 'Filament i ekstruder' }),
        E('light.printer_chamber_light', 'on', { friendly_name: 'Kammerlys', supported_color_modes: ['onoff'] }),
        E('switch.printer_camera', 'on', { friendly_name: 'Kamera' }),
        // Ingen access_token i demo → ingen MJPEG-strøm, bare stillbildet
        E('camera.printer_camera', 'streaming', { friendly_name: 'Kamera', entity_picture: `${baseUrl}demo/printer-cam.svg` }),
        E('image.printer_cover_image', 'unavailable', { friendly_name: 'Forsidebilde' }),
        // AMS (eget registry-device med via_device_id = printeren)
        E('sensor.printer_ams_humidity', '43', { friendly_name: 'Fuktighet', unit_of_measurement: '%' }),
        E('sensor.printer_ams_temperature', '30.1', { friendly_name: 'Temperatur', unit_of_measurement: '°C' }),
        E('sensor.printer_ams_tray_1', 'Bambu PLA Basic', { friendly_name: 'Spole 1', slot: 1, active: false, empty: false, type: 'PLA', color: '#000000FF', remain: 100, remain_enabled: true }),
        E('sensor.printer_ams_tray_2', 'Bambu PLA Basic', { friendly_name: 'Spole 2', slot: 2, active: true, empty: false, type: 'PLA', color: '#C12E1FFF', remain: 62, remain_enabled: true }),
        E('sensor.printer_ams_tray_3', 'Bambu PETG HF', { friendly_name: 'Spole 3', slot: 3, active: false, empty: false, type: 'PETG', color: '#FFFFFFFF', remain: 35, remain_enabled: true }),
        E('sensor.printer_ams_tray_4', 'Empty', { friendly_name: 'Spole 4', slot: 4, active: false, empty: true }),
        E('binary_sensor.printer_ams_active', 'on', { friendly_name: 'Aktiv' }),

        // ── Duftspreder (composite: demo-diffuser, Rituals Perfume Genie-lignende) ──
        E('switch.diffuser_on_off', 'on', { friendly_name: 'Bryter' }),
        E('number.diffuser_perfume_amount', '2', { friendly_name: 'Duftstyrke', min: 1, max: 3, step: 1 }),
        E('sensor.diffuser_perfume', 'The Ritual of Sakura', { friendly_name: 'Duft' }),
        E('sensor.diffuser_fill', 'unavailable', { friendly_name: 'Fyllingsgrad' }),
        E('sensor.diffuser_rssi', '100', { friendly_name: 'WiFi-signal', unit_of_measurement: '%' }),
        E('select.diffuser_room_size', 'Medium', { friendly_name: 'Romstørrelse', options: ['Small', 'Medium', 'Large', 'Extra large'] }),

        // ── Katt (composites: demo-cat-feeder / demo-cat-fountain, Cleverio via tuya_local) ──
        E('number.cat_feeder_manual_feed', '2', { friendly_name: 'Kattemat Manuell mating', min: 1, max: 20, step: 1 }),
        E('sensor.cat_feeder_last_feed', '2', { friendly_name: 'Kattemat Siste mating', unit_of_measurement: 'portions' }),
        E('event.cat_feeder_fed', new Date(catFeeds[catFeeds.length - 1].at).toISOString(), { friendly_name: 'Kattemat Mating', event_type: 'fed', portions: 2 }),
        E('binary_sensor.cat_feeder_problem', 'off', { friendly_name: 'Kattemat Problem', device_class: 'problem', fault_code: 0, description: 'OK' }),
        E('sensor.cat_feeder_battery', '90', { friendly_name: 'Kattemat Batteri', device_class: 'battery', unit_of_measurement: '%', capacity: '99%' }),
        E('binary_sensor.cat_feeder_charging', 'off', { friendly_name: 'Kattemat Lader', device_class: 'battery_charging' }),
        E('binary_sensor.cat_feeder_plug', 'on', { friendly_name: 'Kattemat Strømtilkobling', device_class: 'plug' }),
        E('binary_sensor.cat_feeder_power', 'on', { friendly_name: 'Kattemat Strøm', device_class: 'power' }),
        E('light.cat_feeder_indicator', 'off', { friendly_name: 'Kattemat Indikatorlys' }),
        E('number.cat_feeder_volume', '100', { friendly_name: 'Kattemat Volum', min: 0, max: 100, step: 100 / 3, unit_of_measurement: '%' }),
        E('switch.cat_fountain', 'on', { friendly_name: 'Kattefontene' }),
        E('light.cat_fountain_indicator', 'off', { friendly_name: 'Kattefontene Indikatorlys' }),
        E('sensor.cat_fountain_water_level', '1', { friendly_name: 'Kattefontene Vannivå' }),
        E('sensor.cat_fountain_filter_life', '25920', { friendly_name: 'Kattefontene Filterlevetid', unit_of_measurement: 'min', device_class: 'duration' }),
        E('button.cat_fountain_filter_reset', 'unknown', { friendly_name: 'Kattefontene Filter reset' }),
        E('button.cat_fountain_pump_cleaning_reset', 'unknown', { friendly_name: 'Kattefontene Pump cleaning reset' }),
        E('sensor.cat_fountain_pump_cleaning_in', '69120', { friendly_name: 'Kattefontene Pumperengjøring om', unit_of_measurement: 'min', device_class: 'duration' }),

        // ── Renovasjon (standalone, virtuell composite via prefix) ───────
        E('sensor.demo_min_renovasjon_food', isoDate(2), { friendly_name: 'Matavfall', fraction_name: 'Matavfall', days_until: 2, next_collection: isoDate(2) }),
        E('sensor.demo_min_renovasjon_paper', isoDate(2), { friendly_name: 'Papir', fraction_name: 'Papir', days_until: 2, next_collection: isoDate(2) }),
        E('sensor.demo_min_renovasjon_general', isoDate(6), { friendly_name: 'Restavfall', fraction_name: 'Restavfall', days_until: 6, next_collection: isoDate(6) }),
        E('sensor.demo_min_renovasjon_plastic', isoDate(9), { friendly_name: 'Plast', fraction_name: 'Plast', days_until: 9, next_collection: isoDate(9) }),
        E('sensor.demo_min_renovasjon_glass_metal', isoDate(16), { friendly_name: 'Glass/Metall', fraction_name: 'Glass/Metallemballasje', days_until: 16, next_collection: isoDate(16) }),
        E('sensor.demo_min_renovasjon_next', 'Matavfall og Papir', { friendly_name: 'Neste tømming', days_until: 2, next_collection_date: isoDate(2) }),

        // ── Post (standalone, virtuell composite via prefix) ─────────────
        E('binary_sensor.demo_posten', 'off', { friendly_name: 'Post i dag', integration: 'posten' }),
        E('sensor.demo_posten_next_relative', 'Om 2 dager', { friendly_name: 'Neste levering', integration: 'posten' }),
        E('sensor.demo_posten_next', isoDate(2), { friendly_name: 'Neste leveringsdato', integration: 'posten' }),
        E('sensor.demo_posten_calendar', `['${isoDate(2)}', '${isoDate(4)}', '${isoDate(7)}', '${isoDate(9)}']`, { friendly_name: 'Leveringskalender', integration: 'posten' }),
    ];

    const entities = {};
    list.forEach((e) => { entities[e.entity_id] = e; });

    // Device registry: fire «fysiske» enheter som gir composite-fliser
    const deviceRegistry = [
        // identifiers[0][0] = integrasjon → merkelogo (product-images.js) når biblioteket finnes
        { id: 'demo-washer', name: 'Vaskemaskin', manufacturer: 'Roborock', model: 'roborock.wm.a102', identifiers: [['roborock', 'demo-washer']] },
        { id: 'demo-vvb', name: 'Varmtvannsbereder', identifiers: [['myuplink', 'demo-vvb']] },
        { id: 'demo-charger', name: 'Elbillader', manufacturer: 'Zaptec', model: 'Zaptec Go', identifiers: [['zaptec', 'demo-charger']] },
        { id: 'demo-car', name: 'Tesla', manufacturer: 'Tesla', model: 'Model Y', identifiers: [['teslemetry', 'demo-car']] },
        { id: 'demo-kona', name: 'Kona', manufacturer: 'Hyundai Europe', model: 'KONA', identifiers: [['kia_uvo', 'demo-kona']] },
        { id: 'demo-mower', name: 'Robotklipper', manufacturer: 'Worx', model: 'Landroid Vision Cloud500 (WR305E)', identifiers: [['worx_vision_cloud', 'demo-mower']] },
        { id: 'demo-printer', name: '3D-printer', manufacturer: 'Bambu Lab', model: 'P2S', identifiers: [['bambu_lab', 'demo-printer']] },
        { id: 'demo-printer-ams', name: '3D-printer AMS', manufacturer: 'Bambu Lab', model: 'AMS 2 Pro', via_device_id: 'demo-printer', identifiers: [['bambu_lab', 'demo-printer-ams']] },
        { id: 'demo-diffuser', name: 'Diffuser', manufacturer: 'Rituals Cosmetics', model: 'The Perfume Genie 2.0', identifiers: [['rituals_perfume_genie', 'demo-diffuser']] },
        { id: 'demo-cat-feeder', name: 'Kattemat', manufacturer: 'Cleverio', model: 'PF100', identifiers: [['tuya_local', 'demo-cat-feeder']] },
        { id: 'demo-cat-fountain', name: 'Kattefontene', manufacturer: 'Cleverio', model: 'PW100', identifiers: [['tuya_local', 'demo-cat-fountain']] },
    ];

    const entityToDevice = {};
    Object.keys(entities).forEach((eid) => {
        const obj = eid.split('.')[1] || '';
        if (obj.startsWith('washer_')) entityToDevice[eid] = 'demo-washer';
        else if (obj.startsWith('water_heater_')) entityToDevice[eid] = 'demo-vvb';
        else if (obj.startsWith('car_charger_')) entityToDevice[eid] = 'demo-charger';
        else if (obj.startsWith('tesla_')) entityToDevice[eid] = 'demo-car';
        else if (obj.startsWith('kona_') || obj.startsWith('utendors_kona_')) entityToDevice[eid] = 'demo-kona';
        else if (obj === 'robotklipper' || obj.startsWith('robotklipper_')) entityToDevice[eid] = 'demo-mower';
        else if (obj.startsWith('printer_ams_')) entityToDevice[eid] = 'demo-printer-ams';
        else if (obj.startsWith('printer_')) entityToDevice[eid] = 'demo-printer';
        else if (obj.startsWith('diffuser_')) entityToDevice[eid] = 'demo-diffuser';
        else if (obj.startsWith('cat_feeder_')) entityToDevice[eid] = 'demo-cat-feeder';
        else if (obj === 'cat_fountain' || obj.startsWith('cat_fountain_')) entityToDevice[eid] = 'demo-cat-fountain';
    });

    const AREA = {
        'light.stue_taklys': 'Stue', 'light.stue_gulvlampe': 'Stue', 'climate.stue_varmepumpe': 'Stue',
        'sensor.stue_fuktighet': 'Stue', 'cover.stue_markise': 'Stue',
        'sensor.stue_klima_temperature': 'Stue', 'sensor.stue_klima_humidity': 'Stue',
        'light.kjokken_benkelys': 'Kjøkken',
        'climate.soverom_panelovn': 'Soverom',
        'binary_sensor.entre_bevegelse': 'Entré',
        'sensor.ute_temperatur': 'Ute',
    };
    const entityToArea = { ...AREA };
    Object.keys(entityToDevice).forEach((eid) => {
        const dev = entityToDevice[eid];
        entityToArea[eid] = dev === 'demo-charger' || dev === 'demo-mower' || dev === 'demo-car' || dev === 'demo-kona' ? 'Ute'
            : dev === 'demo-printer' || dev === 'demo-printer-ams' ? 'Kontor'
            : dev === 'demo-diffuser' || dev === 'demo-cat-feeder' || dev === 'demo-cat-fountain' ? 'Stue' : 'Vaskerom';
    });

    // Ferdig historikk for entiteter der en syntetisk kurve ikke gir mening (mate-hendelsene)
    const history = {
        'event.cat_feeder_fed': catFeeds.map(f => ({ s: new Date(f.at).toISOString(), lu: f.at / 1000, a: { event_type: 'fed', portions: f.portions } })),
        'sensor.cat_feeder_last_feed': catFeeds.map(f => ({ s: String(f.portions), lu: f.at / 1000 })),
    };

    return { entities, entityToDevice, deviceRegistry, entityToArea, history };
};

// ── Ferdig oppsatt demo-dashboard ────────────────────────────────────────

export const DEMO_SETTINGS = {
    id: 'config',
    hubType: 'hass',
    hassUrl: 'demo',
    hassToken: 'demo',
};

export const DEMO_PAGES = [
    { id: 'demo-hjem', name: 'Hjem', icon: 'Home', pageType: 'tile', tiles: [] },
    { id: 'demo-maskiner', name: 'Maskiner', icon: 'WashingMachine', pageType: 'tile', tiles: [] },
    { id: 'demo-lys', name: 'Lys', icon: 'Lightbulb', pageType: 'lights', tiles: [], lightSettings: { mode: 'areas', tabs: [{ id: 't1', name: '1. etasje', groupIds: ['zone:Stue'] }, { id: 't2', name: 'Kjøkken', groupIds: ['zone:Kjøkken'] }] } },
    {
        id: 'demo-klima', name: 'Klima', icon: 'Thermometer', pageType: 'climate', tiles: [],
        climateSettings: { roomSensors: { 'climate.stue_varmepumpe': { sensors: [{ id: 'sensor.stue_klima_temperature', name: 'Rom' }] } } },
    },
    { id: 'demo-biler', name: 'Biler', icon: 'Car', pageType: 'vehicles', tiles: [] },
];

export const DEMO_TILES = [
    // Hjem
    { id: 'dt-clock', pageId: 'demo-hjem', type: 'clock', size: '2x1', settings: { design: 'digital', showSeconds: false } },
    { id: 'dt-weather', pageId: 'demo-hjem', type: 'weather', size: '2x1', settings: { location: 'Oslo' } },
    { id: 'dt-presence', pageId: 'demo-hjem', type: 'presence', size: '2x1', deviceId: 'person.emma', settings: {} },
    { id: 'dt-taklys', pageId: 'demo-hjem', type: 'light', size: '1x1', deviceId: 'light.stue_taklys' },
    { id: 'dt-gulvlampe', pageId: 'demo-hjem', type: 'light', size: '1x1', deviceId: 'light.stue_gulvlampe' },
    { id: 'dt-benkelys', pageId: 'demo-hjem', type: 'light', size: '1x1', deviceId: 'light.kjokken_benkelys' },
    { id: 'dt-lyspanel', pageId: 'demo-hjem', type: 'light-panel', size: '2x2', name: 'Lys', settings: { mode: 'areas', presets: [10, 40, 100] } },
    { id: 'dt-multilys', pageId: 'demo-hjem', type: 'multi-light', size: '2x1', name: 'Stue', orientation: 'horizontal', devices: ['light.stue_taklys', 'light.stue_gulvlampe'], settings: {} },
    { id: 'dt-markise', pageId: 'demo-hjem', type: 'sunshade', size: '1x1', deviceId: 'cover.stue_markise' },
    { id: 'dt-varmepumpe', pageId: 'demo-hjem', type: 'thermostat', size: '1x1', deviceId: 'climate.stue_varmepumpe' },
    { id: 'dt-panelovn', pageId: 'demo-hjem', type: 'thermostat', size: '1x1', deviceId: 'climate.soverom_panelovn' },
    { id: 'dt-utetemp', pageId: 'demo-hjem', type: 'sensor', size: '1x1', deviceId: 'sensor.ute_temperatur' },
    { id: 'dt-fukt', pageId: 'demo-hjem', type: 'sensor', size: '1x1', deviceId: 'sensor.stue_fuktighet' },
    { id: 'dt-diffuser', pageId: 'demo-hjem', type: 'diffuser', size: '1x1', deviceId: 'composite:demo-diffuser', settings: {} },
    { id: 'dt-katt', pageId: 'demo-hjem', type: 'pet', size: '1x1', settings: {} },
    {
        id: 'dt-hierarki', pageId: 'demo-hjem', type: 'hierarchy', size: '2x2',
        settings: {
            unit: 'W', theme: 'power', autoPrefix: true, showPercentage: true,
            hierarchy: {
                name: 'Huset', icon: 'Home',
                children: [
                    { name: 'Elbillader', icon: 'Zap', deviceId: 'sensor.car_charger_power', capability: 'measure_power' },
                    { name: 'Vaskemaskin', icon: 'WashingMachine', deviceId: 'sensor.washer_power', capability: 'measure_power' },
                    { name: 'Varmtvannsbereder', icon: 'Droplets', deviceId: 'sensor.water_heater_power', capability: 'measure_power' },
                ],
            },
        },
    },

    // Maskiner
    {
        id: 'dt-vaskemaskin', pageId: 'demo-maskiner', type: 'cleaning', size: '2x1', deviceId: 'composite:demo-washer',
        expandedCapabilities: ['laundry_washer_temperature', 'laundry_washer_speed', 'alarm_detergent', 'alarm_softener', 'laundry_detergent_amount', 'laundry_softener_amount'].map(id => ({ id })),
    },
    { id: 'dt-vvb', pageId: 'demo-maskiner', type: 'water-heater', size: '2x1', deviceId: 'composite:demo-vvb', settings: {} },
    { id: 'dt-lader', pageId: 'demo-maskiner', type: 'ev-charger', size: '2x2', settings: { deviceId: 'composite:demo-charger' } },
    { id: 'dt-bil', pageId: 'demo-maskiner', type: 'vehicle', size: '1x1', deviceId: 'composite:demo-car', settings: {} },
    { id: 'dt-klipper', pageId: 'demo-maskiner', type: 'lawn-mower', size: '2x2', deviceId: 'composite:demo-mower', settings: {} },
    { id: 'dt-printer', pageId: 'demo-maskiner', type: 'printer', size: '1x1', deviceId: 'composite:demo-printer', settings: {} },
    { id: 'dt-renovasjon', pageId: 'demo-maskiner', type: 'trash', size: '2x1', deviceId: 'composite:waste:demo_min_renovasjon' },
    { id: 'dt-post', pageId: 'demo-maskiner', type: 'postal', size: '1x1', deviceId: 'composite:postal:demo_posten' },
];
