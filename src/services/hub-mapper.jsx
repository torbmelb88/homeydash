import {
    Lightbulb,
    Thermometer,
    Power,
    ToggleLeft,
    Activity,
    HelpCircle,
    Flame,
    Snowflake,
    Wind,
    Droplets,
    Zap,
    Car,
    MousePointer2,
    Lock,
    Unlock,
    Home,
    Eye,
    EyeOff,
    Battery,
    Sun,
    Cloud,
    CloudRain,
    CloudLightning,
    Wind as FanIcon,
    Volume2,
    AirVent,
    Shovel,
    Waves,
    ShieldCheck,
    Layout,
    Disc2,
    Scissors,
    WashingMachine,
    Trash2,
    Mail,
    Utensils,
    UserRound,
    Printer,
    Cat
} from 'lucide-react';
import DiffuserIcon from '../components/icons/DiffuserIcon';
import AirfryerIcon from '../components/icons/AirfryerIcon';

// 3D-printer (Bambu Lab-integrasjonen): kjennetegnes av fremdrifts- og status-sensorene
// Elbil: Tesla (Teslemetry) på produsent, ellers generisk – posisjon + batteri + lade-entitet
// (Hyundai Kona via pleos_vehicle_data: device_tracker + sensor battery + binary_sensor *_charging).
const isVehicleEntities = (entities, haDevice) =>
    (haDevice?.manufacturer || '').toLowerCase() === 'tesla' ||
    (entities.some(e => e.entity_id.startsWith('device_tracker.')) &&
     entities.some(e => e.entity_id.startsWith('sensor.') && e.attributes?.device_class === 'battery') &&
     entities.some(e => /(_charge_limit|_charging|_charge_port_door|_charge_cable)$/.test(e.entity_id.split('.')[1] || '')));

const isPrinterGroup = (entities) => {
    const objs = entities.map(e => e.entity_id.split('.')[1] || '');
    return objs.some(o => o.endsWith('_print_progress')) && objs.some(o => o.endsWith('_print_status'));
};

// Keywords identifying a "smart plug appliance" (dishwasher, dryer, ...) —
// devices that are just a power-measuring plug in HA but deserve their own tile.
// Checked BEFORE washer detection since 'dishwasher' contains 'washer' and
// 'oppvaskmaskin' contains 'vaskemaskin'.
export const isApplianceEntity = (entityId, friendlyName) => {
    const id = (entityId || '').toLowerCase();
    const fn = (friendlyName || '').toLowerCase();
    return id.includes('dishwasher') || fn.includes('oppvask') ||
           id.includes('tumble_dryer') || fn.includes('tørketrommel') || fn.includes('torketrommel');
};

const iconMap = {
    light: Lightbulb,
    climate: Thermometer,
    water_heater: Droplets,
    switch: Power,
    binary_sensor: ToggleLeft,
    sensor: Activity,
    fan: FanIcon,
    media_player: Volume2,
    input_boolean: ToggleLeft,
    remote: MousePointer2,
    lock: Lock,
    alarm_control_panel: ShieldCheck,
    cover: Layout,
    vacuum: Disc2,
    lawn_mower: Scissors,
    humidifier: Droplets,
    air_quality: AirVent,
    button: Activity,
    number: Activity,
    select: Activity,
    text: Activity,
    person: UserRound,
    sun: Sun,
    weather: Cloud
};

/**
 * Priority of a domain when picking the "primary" entity for a composite device.
 * Higher = more likely to be the main control entity.
 */
const DOMAIN_PRIORITY = {
    climate: 10,
    water_heater: 10,
    light: 9,
    switch: 8,
    input_boolean: 8,
    cover: 7,
    fan: 7,
    lock: 7,
    media_player: 6,
    vacuum: 6,
    lawn_mower: 6,
    humidifier: 5,
    alarm_control_panel: 5,
    number: 4,
    input_number: 4,
    select: 4,
    input_select: 4,
    sensor: 2,
    binary_sensor: 2,
    button: 1,
    text: 1,
};

/** Map a primary domain to the Homey-style device class used in tile detection. */
const DOMAIN_TO_CLASS = {
    climate: 'thermostat',
    water_heater: 'thermostat',
    light: 'light',
    switch: 'socket',
    input_boolean: 'socket',
    cover: 'sunshade',
    fan: 'fan',
    lock: 'lock',
    media_player: 'speaker',
    vacuum: 'vacuum',
    lawn_mower: 'lawn_mower',
    humidifier: 'sensor',
    sensor: 'sensor',
    binary_sensor: 'sensor',
};

// Add missing icons mapping via imports above

export const mapHassToHomey = (entity, areaMapping = {}) => {
    try {
        if (!entity || !entity.entity_id) {
            console.warn('⚠️ HA Mapper: Received invalid entity:', entity);
            return null;
        }

        const { entity_id, attributes = {}, state: value } = entity;
        const [domain, object_id] = entity_id.split('.');

        // areaMapping kan være hele entityToArea-kartet (HomeyContext live-oppdatering)
        // ELLER allerede oppslått områdenavn som streng (groupEntitiesByDevice).
        // Streng-varianten ga tidligere zoneName '' ved første last (bug).
        const zoneName = typeof areaMapping === 'string'
            ? areaMapping
            : (areaMapping?.[entity_id] || '');

        // Base object
        const device = {
            id: entity_id,
            entityId: entity_id,
            name: attributes.friendly_name || object_id || entity_id,
            zoneName,
            class: domain === 'light' ? 'light' :
                   domain === 'climate' ? 'thermostat' :
                   domain === 'switch' ? 'socket' :
                   domain === 'sensor' ? 'sensor' :
                   domain === 'binary_sensor' ? 'sensor' :
                   domain === 'cover' ? 'sunshade' :
                   domain === 'vacuum' ? 'vacuum' :
                   domain === 'lawn_mower' ? 'lawn_mower' :
                   domain === 'lock' ? 'lock' :
                   domain === 'fan' ? 'fan' :
                   domain === 'person' ? 'presence' :
                   domain === 'media_player' ? 'speaker' : domain,
            capabilities: [],
            capabilitiesObj: {},
            capabilitiesOptions: {},
            hubType: 'hass',
            isHA: true,
            attributes: attributes,
            state: value,
            // HA sitt last_updated (ISO) – brukes til å forankre tidsanslag som regnes i HA
            // (f.eks. Strømstyring sin «timer til ferdig») til øyeblikket de ble regnet ut
            lastUpdated: entity.last_updated || null,
        };

        // Washer/Laundry detection
        // NOTE: Do NOT match on 'laundry' alone — room names like 'laundry_room' would cause false positives
        // NOTE: Exclude appliances (dishwasher etc.) — 'dishwasher' contains 'washer'
        //       and 'oppvaskmaskin' contains 'vaskemaskin'.
        const isWasher = domain !== 'water_heater' &&
            !isApplianceEntity(entity_id, attributes.friendly_name) && (
            entity_id.includes('washer') ||
            (attributes.friendly_name && (
                attributes.friendly_name.toLowerCase().includes('washer') ||
                attributes.friendly_name.toLowerCase().includes('vaskemaskin')
            ))
        );

        if (isWasher) {
            device.class = 'vacuum'; // Fallback class that often maps to cleaning
        }

        // Helper to add capability
        const addCap = (id, val, units = null, type = 'number') => {
            if (!device.capabilities.includes(id)) device.capabilities.push(id);
            device.capabilitiesObj[id] = {
                id,
                value: val,
                units: units,
                type: type
            };
        };

        // Generic state mapping
        if (domain === 'light' || domain === 'switch' || domain === 'binary_sensor' || domain === 'input_boolean') {
            addCap('onoff', value === 'on', null, 'boolean');
        }

        // Domain specific mapping
        if (domain === 'light') {
            if (attributes.brightness !== undefined) {
                addCap('dim', attributes.brightness / 255);
            }
            if (attributes.color_temp_kelvin) {
                addCap('light_temperature', (attributes.color_temp_kelvin - 2000) / 4500);
            }
            if (attributes.rgb_color) {
                addCap('light_hue', 0);
                addCap('light_saturation', 1);
            }
        }

        if (domain === 'climate') {
            addCap('target_temperature', attributes.temperature || attributes.target_temp_high || 21);
            addCap('measure_temperature', attributes.current_temperature || 21);
            device.capabilitiesOptions['target_temperature'] = {
                min: attributes.min_temp, max: attributes.max_temp, step: attributes.target_temp_step
            };

            const mode = value; // In HA, state represents the current HVAC mode (heat, cool, off, etc.)
            addCap('thermostat_mode', mode, null, 'string');

            // Still track the action as an attribute for display if needed
            if (attributes.hvac_action) {
                addCap('thermostat_state', attributes.hvac_action, null, 'string');
            }

            if (attributes.hvac_modes) {
                device.capabilitiesOptions['thermostat_mode'] = {
                    values: attributes.hvac_modes.map(m => ({
                        id: m,
                        title: m.charAt(0).toUpperCase() + m.slice(1)
                    }))
                };
            }

            // Map Climate Attributes to Capabilities for Selection in Dashboard
            if (attributes.fan_mode) {
                addCap('fan_mode', attributes.fan_mode, null, 'string');
                if (attributes.fan_modes) {
                    device.capabilitiesOptions['fan_mode'] = {
                        values: attributes.fan_modes.map(m => ({
                            id: m,
                            title: m.charAt(0).toUpperCase() + m.slice(1)
                        }))
                    };
                }
            }

            if (attributes.swing_mode) {
                addCap('swing_mode', attributes.swing_mode, null, 'string');
                if (attributes.swing_modes) {
                    device.capabilitiesOptions['swing_mode'] = {
                        values: attributes.swing_modes.map(m => ({
                            id: m,
                            title: m.charAt(0).toUpperCase() + m.slice(1)
                        }))
                    };
                }
            }

            // preset_mode kan være null når pumpa er av – capability skal likevel finnes
            if (attributes.preset_mode != null || attributes.preset_modes?.length) {
                addCap('preset_mode', attributes.preset_mode ?? 'none', null, 'string');
                if (attributes.preset_modes) {
                    device.capabilitiesOptions['preset_mode'] = {
                        values: attributes.preset_modes.map(m => ({
                            id: m,
                            title: m.charAt(0).toUpperCase() + m.slice(1)
                        }))
                    };
                }
            }
        }

        // Water heater – same capability structure as climate
        if (domain === 'water_heater') {
            device.class = 'thermostat';
            // Marker capability so Tile.jsx can detect water heater regardless of composite/standalone
            addCap('homey_water_heater', true, null, 'boolean');
            addCap('target_temperature', attributes.temperature ?? attributes.target_temp_high ?? 60);
            if (attributes.current_temperature !== undefined) {
                addCap('measure_temperature', attributes.current_temperature);
            }
            addCap('thermostat_mode', value, null, 'string'); // state = operation mode
            if (attributes.operation_list) {
                device.capabilitiesOptions['thermostat_mode'] = {
                    values: attributes.operation_list.map(m => ({
                        id: m,
                        title: m.charAt(0).toUpperCase() + m.slice(1)
                    }))
                };
            }
        }

        else if (domain === 'select' || domain === 'input_select' || domain === 'number' || domain === 'input_number') {
            // Support for HASS select/input_select or controllable numbers
            const capId = (domain.includes('select')) ? 'select' : 'number';
            addCap(capId, value, attributes.unit_of_measurement, 'string');
            
            if (attributes.options) {
                device.capabilitiesObj[capId].values = attributes.options.map(opt => ({
                    id: opt,
                    title: opt
                }));
            } else if (attributes.min !== undefined && attributes.max !== undefined) {
                // For numbers with small range, create options for a dropdown
                const range = attributes.max - attributes.min;
                const step = attributes.step || 1;
                if (range <= 10 && step >= 0.1) {
                    const vals = [];
                    for (let n = attributes.min; n <= attributes.max; n += step) {
                        const v = Math.round(n * 10) / 10;
                        vals.push({ id: String(v), title: String(v) });
                    }
                    device.capabilitiesObj[capId].values = vals;
                }
            }
        } else if (domain === 'sensor' || domain === 'binary_sensor') {
            const deviceClass = attributes.device_class;
            const unit = attributes.unit_of_measurement;
            const lowerId = entity_id.toLowerCase();
            
            // Standard sensors
            if (deviceClass === 'temperature' || unit?.includes('°C') || unit?.includes('°F')) {
                addCap('measure_temperature', parseFloat(value), unit || '°C');
            } else if (deviceClass === 'humidity' || unit === '%') {
                addCap('measure_humidity', parseFloat(value), '%');
            } else if (deviceClass === 'battery' || unit === '%' || unit === '%_battery') {
                addCap('measure_battery', parseInt(value), '%');
            } else if (deviceClass === 'power' || unit === 'W' || unit === 'kW') {
                const val = unit === 'kW' ? parseFloat(value) * 1000 : parseFloat(value);
                addCap('measure_power', val, 'W');
            } else if (deviceClass === 'energy' || unit === 'kWh') {
                addCap('measure_cumulative_energy', parseFloat(value), 'kWh');
            } else if (deviceClass === 'motion') {
                addCap('alarm_motion', value === 'on', null, 'boolean');
            } else if (deviceClass === 'door' || deviceClass === 'window' || deviceClass === 'opening' || deviceClass === 'garage_door') {
                addCap('alarm_contact', value === 'on', null, 'boolean');
            } else if (deviceClass === 'moisture') {
                addCap('alarm_water', value === 'on', null, 'boolean');
            } else if (deviceClass === 'smoke') {
                addCap('alarm_smoke', value === 'on', null, 'boolean');
            } else if (deviceClass === 'duration' || lowerId.includes('remaining_time') || lowerId.includes('countdown')) {
                // Map duration/remaining time sensors to Homey's meter_remaining_time
                addCap('meter_remaining_time', parseFloat(value) || 0, unit || 'min');
            } else if (unit) {
                // Fallback for any sensor with a unit
                addCap('measure_generic', parseFloat(value), unit);
            } else {
                // Fallback for binary sensors without class
                if (domain === 'binary_sensor') {
                    addCap('alarm_generic', value === 'on', null, 'boolean');
                } else {
                    // Just show the raw value as a generic measure
                    addCap('measure_generic', value);
                }
            }
        }

        // Lock support
        if (domain === 'lock') {
            addCap('locked', value === 'locked', null, 'boolean');
        }

        // Fan support
        if (domain === 'fan') {
            addCap('onoff', value === 'on', null, 'boolean');
            if (attributes.percentage !== undefined) {
                addCap('dim', attributes.percentage / 100);
            }
        }

        if (domain === 'cover') {
            addCap('windowcoverings_set', attributes.current_position ? attributes.current_position / 100 : (value === 'open' ? 1 : 0));
        }

        if (domain === 'vacuum') {
            addCap('homey_vacuum', true, null, 'boolean'); // marker for type detection
            addCap('vacuum_state', value, null, 'string');
            if (attributes.fan_speed !== undefined) {
                addCap('vacuum_fan_speed', attributes.fan_speed, null, 'string');
                if (attributes.fan_speed_list) {
                    device.capabilitiesOptions['vacuum_fan_speed'] = {
                        values: attributes.fan_speed_list.map(s => ({
                            id: s,
                            title: s.charAt(0).toUpperCase() + s.slice(1)
                        }))
                    };
                }
            }
        }

        if (domain === 'lawn_mower') {
            addCap('homey_lawn_mower', true, null, 'boolean'); // marker
            addCap('lawn_mower_state', value, null, 'string');
            if (attributes.activity !== undefined) {
                addCap('lawn_mower_activity', attributes.activity, null, 'string');
            }
        }

        // Person / presence support (state = 'home', 'not_home' or a zone name like 'Jobb')
        if (domain === 'person') {
            addCap('person_presence', value, null, 'string');
            if (attributes.entity_picture) device.entityPicture = attributes.entity_picture;
        }

        // Add laundry capability for detection in Tile.jsx
        if (isWasher) {
            addCap('laundry', true, null, 'boolean');
        }

        // Lucide Icon Component
        const LucideIcon = isWasher ? WashingMachine : (iconMap[domain] || HelpCircle);
        device.lucideIconName = domain;
        device.LucideIcon = LucideIcon; 

        return device;
    } catch (err) {
        console.error('❌ HA Mapper Error for entity:', entity?.entity_id, err);
        return null;
    }
};

/**
 * Apply a state update to an existing device (either standalone or composite).
 * Returns a new device object if changed, or the same object if unrelated.
 */
export const applyEntityUpdateToDevice = (device, entityState) => {
    if (!device || !entityState) return device;

    const eid = entityState.entity_id;
    const lowerId = eid.toLowerCase();
    const value = entityState.state;
    const attr = entityState.attributes;
    const [domain] = eid.split('.');

    // 1. standalone device update
    if (device.entityId === eid) {
        // Full remap for standalone to ensure all logic in mapHassToHomey is used
        const refreshed = mapHassToHomey(entityState, { [eid]: device.zoneName });
        if (!refreshed) return device;
        // Merge with existing to preserve any UI-side decorations if any
        return { ...device, ...refreshed };
    }

    // 2. composite device update
    if (device.settings?.isComposite) {
        const updatedDevice = {
            ...device,
            capabilitiesObj: { ...device.capabilitiesObj },
            capabilities: [...device.capabilities],
            capabilitiesOptions: { ...(device.capabilitiesOptions || {}) }
        };

        const obj = eid.split('.')[1] || ''; // object_id of the incoming entity

        const addCap = (id, val, units = null, type = 'number') => {
            if (!updatedDevice.capabilities.includes(id)) updatedDevice.capabilities.push(id);
            updatedDevice.capabilitiesObj[id] = { id, value: val, units, type, entity_id: eid };
        };

        // --- Water heater-specific mapping ---
        if (device.settings.compositeType === 'water_heater' ||
            device.capabilities.includes('homey_water_heater')) {

            if (domain === 'sensor') {
                const val = parseFloat(value);
                if (obj.endsWith('_temperature') && !obj.includes('target') && !obj.includes('setpoint') && !obj.includes('hysteresis') && !obj.includes('offset')) {
                    addCap('measure_temperature', val, '°C');
                } else if (obj.endsWith('_fill_level')) {
                    addCap('fill_level', isNaN(val) ? 0 : val, '%');
                } else if (obj.endsWith('_energy_stored')) {
                    addCap('energy_in_tank', isNaN(val) ? 0 : val, 'kWh');
                } else if (obj.endsWith('_power') && !obj.includes('element') && !obj.includes('estimated')) {
                    addCap('measure_power', isNaN(val) ? 0 : val, 'W');
                } else if (obj.endsWith('_power_estimated')) {
                    addCap('power_estimated', isNaN(val) ? 0 : val, 'W');
                } else if (obj.endsWith('_energy_total')) {
                    addCap('meter_power', isNaN(val) ? 0 : val, 'kWh');
                } else if (obj.endsWith('_energy_daily')) {
                    addCap('energy_daily', isNaN(val) ? 0 : val, 'kWh');
                } else if (obj.endsWith('_energy_monthly')) {
                    addCap('energy_monthly', isNaN(val) ? 0 : val, 'kWh');
                } else if (obj.endsWith('_energy_yesterday')) {
                    addCap('energy_yesterday', isNaN(val) ? 0 : val, 'kWh');
                }
            } else if (domain === 'binary_sensor') {
                if (obj.endsWith('_element_1_status')) addCap('element_1_active', value === 'on', null, 'boolean');
                else if (obj.endsWith('_element_2_status')) addCap('element_2_active', value === 'on', null, 'boolean');
            } else if (domain === 'switch') {
                if (obj.endsWith('_boost')) addCap('boost', value === 'on', null, 'boolean');
                // skip beta_status and other non-essential switches
            } else if (domain === 'number') {
                const val = parseFloat(value);
                if (obj.endsWith('_setpoint')) addCap('target_temperature', isNaN(val) ? 0 : val, '°C');
            } else if (domain === 'select') {
                if (obj.endsWith('_program_selection')) {
                    addCap('program_selection', value, null, 'string');
                    if (attr.options) {
                        updatedDevice.capabilitiesOptions['program_selection'] = {
                            values: attr.options.map(o => ({ id: o, title: o }))
                        };
                    }
                } else if (obj.endsWith('_power_mode')) {
                    addCap('power_mode', value, null, 'string');
                    if (attr.options) {
                        updatedDevice.capabilitiesOptions['power_mode'] = {
                            values: attr.options.map(o => ({ id: o, title: o }))
                        };
                    }
                } else if (obj.endsWith('_zone_mode')) {
                    addCap('zone_mode', value, null, 'string');
                }
            }
            return updatedDevice;
        }

        // --- Elbil (Tesla via Teslemetry m.fl.) ---
        // Bilen er ikke en egen flis, men kobles til billader-flisen (services/vehicle.js finner
        // bilen som faktisk lader). Entitetene har flere prefikser (outdoor_tesla_, model_y_,
        // utendors_tesla_), så alt matches på suffiks. Tall lagres som null ved unknown/unavailable.
        if (device.settings.compositeType === 'vehicle' ||
            device.capabilities.includes('homey_vehicle')) {
            const num = parseFloat(value);
            const n = (value === 'unknown' || value === 'unavailable' || isNaN(num)) ? null : num;
            const unit = attr.unit_of_measurement || null;
            // Siste rapportering fra bilen (Hyundai Pleos: *_last_reported per datagruppe) – behold nyeste
            const noteReported = (iso) => {
                if (!iso || iso === 'unknown' || iso === 'unavailable') return;
                const cur = updatedDevice.capabilitiesObj.vehicle_last_reported?.value;
                if (!cur || new Date(iso) > new Date(cur)) addCap('vehicle_last_reported', iso, null, 'string');
            };
            if (attr.reported_at) noteReported(attr.reported_at);
            if (domain === 'sensor') {
                // ── Hyundai Kona via pleos_vehicle_data (kun sensorer, ingen styring) ──
                // Suffiksene under finnes ikke hos Tesla; `readonly` på capObj forteller UI-et at
                // verdien ikke kan settes (ladegrense/klima vises, men uten stepper/knapper).
                const ro = (id, val, units, type) => { addCap(id, val, units, type); updatedDevice.capabilitiesObj[id].readonly = true; };
                // ── Hyundai Kona via kia_uvo (Bluelink) – styring finnes, se number/switch/climate ──
                if (obj.endsWith('_12v_battery_level')) {
                    // FØR batteri-fangsten: slutter også på _battery_level
                    addCap('vehicle_battery_12v', n, '%');
                } else if (obj.endsWith('_last_updated')) {
                    // kia_uvo: *_last_updated = bilens siste rapport (også *_location_last_updated)
                    noteReported(value);
                } else if (obj.endsWith('_last_scanned') || obj.endsWith('_set_temperature') || obj.endsWith('_total_range')) {
                    // last_scanned = når HA spurte skyen; set_temperature dekkes av climate-entiteten;
                    // total_range = samme som _range for en elbil
                } else if (obj.endsWith('_last_reported')) {
                    noteReported(value);
                } else if (obj.endsWith('_data_age')) {
                    // flere grupper – behold den eldste (verste) som «dataalder»
                    const cur = updatedDevice.capabilitiesObj.vehicle_data_age?.value;
                    if (n != null && (cur == null || n > cur)) addCap('vehicle_data_age', n, 'min');
                } else if (obj.endsWith('_traction_battery_level')) {
                    // samme som _battery_level hos Pleos – hopp over så den ikke overskriver
                } else if (obj.endsWith('_charge_limit_ac')) {
                    ro('vehicle_charge_limit', n, '%');
                } else if (obj.endsWith('_charge_limit_dc')) {
                    ro('vehicle_charge_limit_dc', n, '%');
                } else if (obj.endsWith('_charging_status')) {
                    addCap('vehicle_charging_status', value, null, 'string');
                } else if (obj.endsWith('_ev_range')) {
                    addCap('vehicle_range', n, unit || 'km');
                } else if (obj.endsWith('_target_temperature')) {
                    ro('vehicle_climate_target', n, '°C');
                } else if (obj.endsWith('_climate')) {
                    ro('vehicle_climate_on', value === 'on', null, 'boolean');
                } else if (obj.endsWith('_steering_wheel_heater')) {
                    ro('vehicle_wheel_heater_on', value === 'on', null, 'boolean');
                } else if (obj.endsWith('_defrost')) {
                    ro('vehicle_defrost_on', value === 'on', null, 'boolean');
                } else if (/_(front|rear)_(driver|passenger)_door$/.test(obj)) {
                    addCap(`vehicle_door.${obj.replace(/^.*_(front|rear)_(driver|passenger)_door$/, '$1_$2')}`, value, null, 'string');
                } else if (obj.endsWith('_bonnet')) {
                    addCap('vehicle_frunk_open', value === 'open', null, 'boolean');
                } else if (obj.endsWith('_trunk')) {
                    addCap('vehicle_trunk_open', value === 'open', null, 'boolean');
                } else if (obj.endsWith('_sleep_mode')) {
                    addCap('vehicle_awake', value !== 'on', null, 'boolean');
                } else if (obj.endsWith('_ignition')) {
                    addCap('vehicle_ignition', value === 'on', null, 'boolean');
                } else if (obj.endsWith('_speed') && attr.device_class === 'speed') {
                    addCap('vehicle_speed', n, unit || 'km/h');
                } else if (obj.endsWith('_warnings')) {
                    addCap('vehicle_warnings', (!value || value === 'None' || value === 'none' || value === 'unknown' || value === 'unavailable') ? null : value, null, 'string');
                } else if (obj.endsWith('_time_to_full_charge') && (unit === 'min' || attr.device_class === 'duration')) {
                    // Pleos gir minutter (står igjen med gammel verdi når det ikke lades) – tidspunktet
                    // regnes ut i vehicleSummary fra reported_at + minutter, kun mens det lades
                    addCap('vehicle_time_to_full_minutes', n, 'min');
                    updatedDevice.capabilitiesObj.vehicle_time_to_full_minutes.reported_at = attr.reported_at || null;
                // ── Tesla via Teslemetry ──
                } else if (obj.endsWith('_usable_battery_level')) {
                    addCap('vehicle_battery_usable', n, '%');
                } else if (obj.endsWith('_battery_level') || (attr.device_class === 'battery' && !obj.includes('arrival') && !obj.includes('charge_limit'))) {
                    if (attr.data_stale != null) addCap('vehicle_data_stale', !!attr.data_stale, null, 'boolean');
                    // Rundes: Tesla gir 72.833 og Tile.jsx viser rå verdi i flishodet
                    addCap('measure_battery', n == null ? null : Math.round(n), '%');
                } else if (obj.endsWith('_charging') && Array.isArray(attr.options)) {
                    // starting / charging / stopped / complete / disconnected / no_power
                    addCap('vehicle_charging_state', value, null, 'string');
                } else if (obj.endsWith('_charge_energy_added')) {
                    addCap('vehicle_energy_added', n, 'kWh');
                } else if (obj.endsWith('_charge_rate')) {
                    addCap('vehicle_charge_rate', n, unit || 'km/h');
                } else if (obj.endsWith('_charger_current')) {
                    addCap('vehicle_charger_current', n, 'A');
                } else if (obj.endsWith('_charger_power')) {
                    // Tesla rapporterer kW; normaliser til W som laderen
                    addCap('vehicle_charger_power', n == null ? null : (unit === 'kW' ? n * 1000 : n), 'W');
                } else if (obj.endsWith('_charger_voltage')) {
                    addCap('vehicle_charger_voltage', n, 'V');
                } else if (obj.endsWith('_time_to_full_charge')) {
                    addCap('vehicle_time_to_full', (value && value !== 'unknown' && value !== 'unavailable') ? value : null, null, 'string');
                } else if (obj.endsWith('_estimate_battery_range')) {
                    addCap('vehicle_range_estimate', n, unit || 'km');
                } else if (obj.endsWith('_ideal_battery_range')) {
                    addCap('vehicle_range_ideal', n, unit || 'km');
                } else if (obj.endsWith('_battery_range') || obj.endsWith('_rated_range')) {
                    addCap('vehicle_range', n, unit || 'km');
                } else if (obj.endsWith('_inside_temperature')) {
                    addCap('measure_temperature.inside', n, '°C');
                } else if (obj.endsWith('_outside_temperature')) {
                    addCap('measure_temperature.outside', n, '°C');
                } else if (obj.endsWith('_odometer')) {
                    addCap('vehicle_odometer', n, unit || 'km');
                } else if (obj.endsWith('_range') && attr.device_class === 'distance') {
                    // kia_uvo: sensor.*_range (elektrisk rekkevidde) – sist, etter Teslas mer spesifikke suffikser
                    addCap('vehicle_range', n, unit || 'km');
                }
            } else if (domain === 'binary_sensor') {
                const on = value === 'on';
                const door = /_(front|rear)_(driver|passenger)_door$/.exec(obj);
                if (obj.endsWith('_charge_cable')) {
                    addCap('vehicle_cable_connected', on, null, 'boolean');
                } else if (obj.endsWith('_charging') && attr.device_class === 'battery_charging') {
                    // Kona: binær «Lader» – vehicleSummary utleder ladestatus når bilen mangler enum
                    addCap('vehicle_is_charging', on, null, 'boolean');
                } else if (obj.endsWith('_in_park')) {
                    addCap('vehicle_parked', on, null, 'boolean');
                // ── kia_uvo: status som binærsensorer ──
                } else if (door) {
                    addCap(`vehicle_door.${door[1]}_${door[2]}`, on ? 'open' : 'closed', null, 'string');
                } else if (obj.endsWith('_trunk')) {
                    addCap('vehicle_trunk_open', on, null, 'boolean');
                } else if (obj.endsWith('_bonnet')) {
                    addCap('vehicle_frunk_open', on, null, 'boolean');
                } else if (obj.endsWith('_locked') && attr.device_class === 'lock') {
                    // device_class lock: on = låst (lock.*_lock overskriver med samme verdi når den finnes)
                    addCap('vehicle_locked', on, null, 'boolean');
                } else if (obj.endsWith('_engine')) {
                    addCap('vehicle_ignition', on, null, 'boolean');
                } else if (obj.endsWith('_defrost')) {
                    addCap('vehicle_defrost_on', on, null, 'boolean');
                } else if (obj.endsWith('_steering_wheel_heater')) {
                    addCap('vehicle_wheel_heater_on', on, null, 'boolean');
                } else if (obj.endsWith('_rear_window_heater')) {
                    addCap('vehicle_rear_heater_on', on, null, 'boolean');
                } else if (obj.endsWith('_tire_pressure_warning')) {
                    // kun samlevarselet (per hjul heter *_tire_pressure_<hjul>)
                    addCap('vehicle_tire_warning', on, null, 'boolean');
                } else if (obj.endsWith('_status') && attr.device_class === 'connectivity') {
                    addCap('vehicle_awake', on, null, 'boolean');
                } else if (obj.endsWith('_user_present')) {
                    addCap('vehicle_user_present', on, null, 'boolean');
                } else if (obj.endsWith('_scheduled_charging_pending')) {
                    addCap('vehicle_scheduled_charging', on, null, 'boolean');
                } else if (obj.endsWith('_preconditioning')) {
                    addCap('vehicle_preconditioning', on, null, 'boolean');
                }
            } else if (domain === 'switch') {
                const on = value === 'on';
                if (obj.includes('_departure_')) {
                    // kia_uvo: avgangsplanenes brytere (switch.*_departure_N, _N_climate, _N_defrost) er
                    // bevisst ikke brukt – `_departure_2_defrost` traff ellers Tesla-regelen under og ga
                    // en «Avising»-knapp på Kona-kortet som skrudde avisingen i avgangsplanen (1/11-2026)
                } else if (obj.endsWith('_charge')) {
                    // switch.*_charge: PÅ = bilen lader (start/stopp fra bilens side)
                    addCap('vehicle_charge_switch', on, null, 'boolean');
                } else if (obj.endsWith('_defrost')) {
                    // Tesla: switch.*_defrost = avising nå (kia_uvo har ingen slik bryter)
                    addCap('vehicle_defrost', on, null, 'boolean');
                } else if (obj.endsWith('_auto_seat_climate_left')) {
                    addCap('vehicle_auto_seat.left', on, null, 'boolean');
                } else if (obj.endsWith('_auto_seat_climate_right')) {
                    addCap('vehicle_auto_seat.right', on, null, 'boolean');
                } else if (obj.endsWith('_auto_steering_wheel_heater')) {
                    addCap('vehicle_auto_wheel', on, null, 'boolean');
                } else if (obj.endsWith('_sentry_mode')) {
                    addCap('vehicle_sentry', on, null, 'boolean');
                }
            } else if (domain === 'select') {
                // Setevarme: select.*_seat_heater_<front_left|front_right|rear_left|rear_center|rear_right>
                const seat = /_seat_heater_(front_left|front_right|rear_left|rear_center|rear_right)$/.exec(obj);
                if (seat) {
                    const capId = `vehicle_seat_heater.${seat[1]}`;
                    addCap(capId, value, null, 'string');
                    if (attr.options) updatedDevice.capabilitiesOptions[capId] = { values: attr.options };
                } else if (obj.endsWith('_steering_wheel_heater')) {
                    addCap('vehicle_wheel_heater', value, null, 'string');
                    if (attr.options) updatedDevice.capabilitiesOptions['vehicle_wheel_heater'] = { values: attr.options };
                }
            } else if (domain === 'number') {
                if (obj.endsWith('_charge_limit') || obj.endsWith('_charge_limit_ac')) {
                    // Tesla: én grense; kia_uvo: AC (hjemmelading, 50–100 trinn 10) + DC
                    addCap('vehicle_charge_limit', n, '%');
                    updatedDevice.capabilitiesOptions['vehicle_charge_limit'] = {
                        min: attr.min ?? 50, max: attr.max ?? 100, step: attr.step ?? 1
                    };
                } else if (obj.endsWith('_charge_limit_dc')) {
                    addCap('vehicle_charge_limit_dc', n, '%');
                } else if (obj.endsWith('_charge_current')) {
                    addCap('vehicle_charge_current_limit', n, 'A');
                    updatedDevice.capabilitiesOptions['vehicle_charge_current_limit'] = {
                        min: attr.min ?? 0, max: attr.max ?? 32, step: attr.step ?? 1
                    };
                }
            } else if (domain === 'device_tracker') {
                // Posisjon: home / not_home / sonenavn. Rute/origin-trackere hoppes over.
                if (!obj.endsWith('_route') && !obj.endsWith('_origin') && !obj.endsWith('_destination')) {
                    addCap('vehicle_location', value, null, 'string');
                    updatedDevice.capabilitiesObj['vehicle_location'].latitude = attr.latitude ?? null;
                    updatedDevice.capabilitiesObj['vehicle_location'].longitude = attr.longitude ?? null;
                }
            } else if (domain === 'lock') {
                if (obj.endsWith('_charge_cable_lock')) addCap('vehicle_cable_locked', value === 'locked', null, 'boolean');
                else if (obj.endsWith('_lock')) addCap('vehicle_locked', value === 'locked', null, 'boolean');
            } else if (domain === 'cover') {
                const open = value === 'open' || value === 'opening';
                if (obj.endsWith('_charge_port_door')) addCap('vehicle_charge_port_open', open, null, 'boolean');
                else if (obj.endsWith('_windows')) addCap('vehicle_windows_open', open, null, 'boolean');
                else if (obj.endsWith('_frunk')) addCap('vehicle_frunk_open', open, null, 'boolean');
                else if (obj.endsWith('_trunk')) addCap('vehicle_trunk_open', open, null, 'boolean');
            } else if (domain === 'button') {
                if (obj.endsWith('_wake')) addCap('vehicle_wake', value, null, 'button');
                // kia_uvo: tvungen oppdatering fra bilen (vekker den, tapper 12 V) → «Hent nå» i utvidet visning
                else if (obj.endsWith('_force_refresh')) addCap('vehicle_refresh', value, null, 'button');
            } else if (domain === 'climate' && !obj.includes('overheat')) {
                // Kupéklima — bevisst IKKE target_temperature, ellers havner bilen på Klimasiden.
                // `vehicle_climate_*` rutes i HomeyContext til climate.set_hvac_mode/set_temperature/set_preset_mode.
                const unavailable = value === 'unavailable' || value === 'unknown';
                addCap('vehicle_climate_on', !unavailable && value !== 'off', null, 'boolean');
                addCap('vehicle_climate_target', attr.temperature ?? null, '°C');
                updatedDevice.capabilitiesOptions['vehicle_climate_target'] = {
                    min: attr.min_temp ?? 15, max: attr.max_temp ?? 28, step: attr.target_temp_step ?? 0.5
                };
                if (attr.current_temperature != null) addCap('vehicle_climate_current', attr.current_temperature, '°C');
                if (attr.preset_modes?.length) {
                    addCap('vehicle_climate_preset', attr.preset_mode ?? 'off', null, 'string');
                    updatedDevice.capabilitiesOptions['vehicle_climate_preset'] = { values: attr.preset_modes };
                }
                if (unavailable) updatedDevice.capabilitiesObj['vehicle_climate_on'].unavailable = true;
            }
            return updatedDevice;
        }

        // --- EV charger-specific mapping ---
        if (device.settings.compositeType === 'ev_charger' ||
            device.capabilities.includes('homey_ev_charger')) {
            if (domain === 'sensor') {
                const val = parseFloat(value);
                if (obj.endsWith('_mode')) {
                    addCap('charge_mode', value, null, 'string');
                } else if (obj.endsWith('_power') && !obj.includes('allocated')) {
                    addCap('measure_power', isNaN(val) ? 0 : val, 'W');
                } else if (obj.endsWith('_completed_session_energy')) {
                    // Må sjekkes FØR `_session_energy` (endsWith matcher begge) — ellers
                    // overskrev forrige økt den pågående økta på flisen
                    addCap('meter_power.last_session', isNaN(val) ? 0 : val, 'kWh');
                } else if (obj.endsWith('_session_energy')) {
                    addCap('meter_power.current_session', isNaN(val) ? 0 : val, 'kWh');
                } else if (obj.endsWith('_energy_meter')) {
                    addCap('meter_power', isNaN(val) ? 0 : val, 'kWh');
                } else if (obj.endsWith('_current_phase1')) {
                    addCap('measure_current.phase1', isNaN(val) ? 0 : val, 'A');
                } else if (obj.endsWith('_current_phase2')) {
                    addCap('measure_current.phase2', isNaN(val) ? 0 : val, 'A');
                } else if (obj.endsWith('_current_phase3')) {
                    addCap('measure_current.phase3', isNaN(val) ? 0 : val, 'A');
                } else if (obj.endsWith('_internal_temp')) {
                    addCap('measure_temperature', isNaN(val) ? 0 : val, '°C');
                } else if (obj.endsWith('_energy_daily')) {
                    addCap('energy_daily', isNaN(val) ? 0 : val, 'kWh');
                } else if (obj.endsWith('_energy_monthly')) {
                    addCap('energy_monthly', isNaN(val) ? 0 : val, 'kWh');
                } else if (obj.endsWith('_cost_current')) {
                    addCap('cost_current', isNaN(val) ? 0 : val, 'kr/h');
                } else if (obj.endsWith('_consumption_monthly')) {
                    addCap('energy_monthly', isNaN(val) ? 0 : val, 'kWh');
                } else if (obj.endsWith('_consumption_prev_month')) {
                    addCap('energy_prev_month', isNaN(val) ? 0 : val, 'kWh');
                } else if (obj.endsWith('_consumption_ytd')) {
                    addCap('energy_ytd', isNaN(val) ? 0 : val, 'kWh');
                } else if (/_(electricity_cost|capacity_tariff_cost|energy_tariff_cost)_/.test(obj)) {
                    // Energikostnad-integrasjonen deler kostnaden i kraft/nettleie/kapasitet —
                    // kun total_cost_* skal inn (ellers overskrev de hverandre som cost_monthly)
                } else if (obj.endsWith('_cost_daily')) {
                    addCap('cost_daily', isNaN(val) ? 0 : val, 'kr');
                } else if (obj.endsWith('_cost_monthly')) {
                    addCap('cost_monthly', isNaN(val) ? 0 : val, 'kr');
                } else if (obj.endsWith('_cost_prev_month')) {
                    addCap('cost_prev_month', isNaN(val) ? 0 : val, 'kr');
                } else if (obj.endsWith('_cost_ytd')) {
                    addCap('cost_ytd', isNaN(val) ? 0 : val, 'kr');
                } else if (obj.endsWith('_allocated_current')) {
                    addCap('allocated_current', isNaN(val) ? 0 : val, 'A');
                }
            } else if (domain === 'binary_sensor') {
                if (obj.endsWith('_status') && attr.device_class === 'connectivity') {
                    addCap('alarm_generic.car_connected', value === 'on', null, 'boolean');
                } else if (obj.endsWith('_online')) {
                    addCap('online', value === 'on', null, 'boolean');
                }
            } else if (domain === 'switch') {
                if (obj.endsWith('_cable_lock')) {
                    addCap('cable_permanent_lock', value === 'on', null, 'boolean');
                } else if (obj === 'outdoor_car_charger' || obj === 'ev_charger' || obj.endsWith('_car_charger_charging')) {
                    addCap('charging_button', value === 'on', null, 'boolean');
                }
            } else if (domain === 'number') {
                const val = parseFloat(value);
                if (obj.endsWith('_circuit_available_current')) {
                    addCap('available_current_limit', isNaN(val) ? 0 : val, 'A');
                    // Store entity_id directly so HomeyContext can always find it
                    updatedDevice.settings = { ...updatedDevice.settings, availableCurrentEntityId: eid };
                }
            }
            return updatedDevice;
        }

        // --- Postal (Posten) specific mapping ---
        if (device.settings.compositeType === 'postal') {
            const obj = eid.split('.')[1] || '';

            if (domain === 'binary_sensor') {
                // binary_sensor.global_posten → delivery today
                addCap('posten_today', value === 'on', null, 'boolean');
                // Ensure marker capability is present
                if (!updatedDevice.capabilities.includes('posten_sensor'))
                    updatedDevice.capabilities.push('posten_sensor');
            } else if (domain === 'sensor') {
                if (obj.endsWith('_next_relative')) {
                    // "I dag", "I morgen", "Om 3 dager", etc. — marker + display text
                    addCap('posten_sensor', value, null, 'string');
                } else if (obj.endsWith('_next')) {
                    // ISO date of next delivery: "2026-04-17"
                    addCap('posten_next_date', value, null, 'string');
                } else if (obj.endsWith('_calendar')) {
                    // Python list string: "['2026-04-17', '2026-04-21', ...]"
                    addCap('posten_calendar', value, null, 'string');
                }
            }
            return updatedDevice;
        }

        // --- Waste collection-specific mapping ---
        if (device.settings.compositeType === 'waste_collection') {
            // Fraction sensor: has fraction_name attribute
            if (attr?.fraction_name) {
                const capId = 'waste_' + attr.fraction_name
                    .toLowerCase()
                    .replace(/[^a-z0-9æøå]/g, '_')
                    .replace(/_+/g, '_')
                    .replace(/^_|_$/g, '');
                if (!updatedDevice.capabilities.includes(capId)) updatedDevice.capabilities.push(capId);
                updatedDevice.capabilitiesObj[capId] = {
                    id: capId,
                    value,
                    title: attr.fraction_name,
                    days_until: attr.days_until,
                    next_collection: attr.next_collection,
                    entity_picture: attr.entity_picture,
                    entity_id: eid,
                    type: 'string',
                };
            }
            // Summary sensor: has days_until + next_collection_date but no fraction_name
            else if (attr?.days_until !== undefined && attr?.next_collection_date) {
                if (!updatedDevice.capabilities.includes('waste_next_pickup_days'))
                    updatedDevice.capabilities.push('waste_next_pickup_days');
                updatedDevice.capabilitiesObj['waste_next_pickup_days'] = {
                    id: 'waste_next_pickup_days',
                    value: String(attr.days_until),
                    fractions: value,             // e.g. "Matavfall og Papir"
                    collection_date: attr.next_collection_date,
                    entity_id: eid,
                    type: 'string',
                };
            }
            return updatedDevice;
        }

        // --- Smart plug appliance mapping (dishwasher, tumble dryer, ...) ---
        // The appliance is just a power-measuring plug in HA; the tile derives
        // run state from the power curve. Suffixes match the Z-wave outlet's
        // sensors (power/energy) plus the cost package sensors.
        if (device.settings.compositeType === 'appliance' ||
            device.capabilities.includes('smart_plug_appliance')) {
            if (domain === 'sensor') {
                const val = parseFloat(value);
                if (obj.endsWith('_power') && !obj.includes('cost')) {
                    addCap('measure_power', isNaN(val) ? 0 : val, 'W');
                } else if (obj.endsWith('_voltage')) {
                    addCap('measure_voltage', isNaN(val) ? 0 : val, 'V');
                } else if (obj.endsWith('_current')) {
                    addCap('measure_current', isNaN(val) ? 0 : val, 'A');
                } else if (obj.endsWith('_consumption_monthly')) {
                    addCap('energy_monthly', isNaN(val) ? 0 : val, 'kWh');
                } else if (obj.endsWith('_consumption_prev_month')) {
                    addCap('energy_prev_month', isNaN(val) ? 0 : val, 'kWh');
                } else if (obj.endsWith('_consumption_ytd')) {
                    addCap('energy_ytd', isNaN(val) ? 0 : val, 'kWh');
                } else if (obj.endsWith('_total_cost_monthly')) {
                    addCap('cost_monthly', isNaN(val) ? 0 : val, 'kr');
                } else if (obj.endsWith('_total_cost_prev_month')) {
                    addCap('cost_prev_month', isNaN(val) ? 0 : val, 'kr');
                } else if (obj.endsWith('_total_cost_ytd')) {
                    addCap('cost_ytd', isNaN(val) ? 0 : val, 'kr');
                // Electrolux-integrasjonen (maskinens egen sky-API) — native syklusdata.
                // washdata_*-navnene er historiske (fra den fjernede ha_washdata-
                // integrasjonen) og brukes videre som internt capability-vokabular.
                } else if (obj.endsWith('_appliance_state')) {
                    // "Running"/"Paused"/"Delayed Start"/"End Of Cycle"/... → washdata-vokabular.
                    // Ukjente/inaktive stater passerer lowercaset gjennom — de står ikke i
                    // WASH_STATE_LABELS og flisen faller da tilbake til effektbasert status.
                    const norm = String(value).toLowerCase().replace(/[^a-z]/g, '');
                    const stateMap = { running: 'running', paused: 'paused', delayedstart: 'delay_wait' };
                    addCap('appliance_native', true, null, 'boolean');
                    addCap('washdata_state', stateMap[norm] || norm, null, 'string');
                } else if (obj.endsWith('_cycle_phase')) {
                    addCap('washdata_phase', value, null, 'string');
                } else if (obj.endsWith('_time_to_end')) {
                    // Sekunder i HA → minutter i flisen
                    addCap('washdata_time_remaining', isNaN(val) ? null : Math.round(val / 60), 'min');
                } else if (obj.endsWith('_total_cycle_counter')) {
                    addCap('washdata_cycle_count', isNaN(val) ? null : val, null);
                } else if (obj.endsWith('_alerts')) {
                    // Salt/glansemiddel-varsler ligger som attributter på alerts-sensoren
                    const alertOn = (v) => typeof v === 'string' && v !== 'OFF' && !v.includes('NOT_NEEDED');
                    addCap('alarm_rinse_aid', alertOn(attr.DISH_ALARM_RINSE_AID_LOW), null, 'boolean');
                    addCap('alarm_salt', alertOn(attr.DISH_ALARM_SALT_MISSING), null, 'boolean');
                }
            } else if (domain === 'switch') {
                // Electrolux-programvalg-brytere (extra_dry, glass_care, ...) er IKKE
                // stikkontakten — de skal ikke overskrive onoff.
                const optionSwitches = ['_auto_door_opener', '_extra_dry', '_extra_power', '_extra_silent',
                    '_glass_care', '_key_tone', '_one_rack', '_sanitize', '_spray_zone', '_zone_clean'];
                if (!optionSwitches.some(s => obj.endsWith(s))) {
                    addCap('onoff', value === 'on', null, 'boolean');
                }
            } else if (domain === 'select') {
                if (obj.endsWith('_program_uid')) addCap('appliance_program', value, null, 'string');
            } else if (domain === 'binary_sensor') {
                if (obj.endsWith('_overload')) addCap('alarm_generic', value === 'on', null, 'boolean');
                else if (obj.endsWith('_door_state')) addCap('appliance_door', value === 'on', null, 'boolean');
                else if (obj.endsWith('_connectivity_state')) addCap('online', value === 'on', null, 'boolean');
            }
            return updatedDevice;
        }

        // --- Washer-specific mapping (keyword-based) ---
        if (device.settings.compositeType === 'washer' ||
            device.lucideIconName === 'washing-machine' ||
            device.capabilities.includes('laundry')) {
            const isRelated = lowerId.includes('washer') || lowerId.includes('laundry') ||
                (attr.friendly_name && (
                    attr.friendly_name.toLowerCase().includes('washer') ||
                    attr.friendly_name.toLowerCase().includes('vaskemaskin')
                ));
            if (isRelated) {
                if (domain === 'binary_sensor') {
                    // Tomt-varsler: binary_sensor.*_detergent / *_softener ("Vaskemiddel tomt"/"Tøymykner tomt")
                    if (lowerId.includes('detergent')) {
                        addCap('alarm_detergent', value === 'on', null, 'boolean');
                        updatedDevice.capabilitiesObj['alarm_detergent'].title = 'Vaskemiddel';
                    } else if (lowerId.includes('softener')) {
                        addCap('alarm_softener', value === 'on', null, 'boolean');
                        updatedDevice.capabilitiesObj['alarm_softener'].title = 'Tøymykner';
                    }
                    return updatedDevice;
                }
                // Dosering: select.*_detergent_type / *_softener_type heter «type» i integrasjonen,
                // men er MENGDEN som doseres (empty = ingen, low, medium, high).
                if (domain === 'select' && (obj.endsWith('_detergent_type') || obj.endsWith('_softener_type'))) {
                    const isDetergent = obj.endsWith('_detergent_type');
                    const capId = isDetergent ? 'laundry_detergent_amount' : 'laundry_softener_amount';
                    const known = value && value !== 'unknown' && value !== 'unavailable';
                    addCap(capId, known ? value : null, null, 'string');
                    updatedDevice.capabilitiesObj[capId].title = isDetergent ? 'Mengde vaskemiddel' : 'Mengde tøymykner';
                    // Valgene flisen kan sette (select.select_option via capObj.entity_id)
                    if (Array.isArray(attr.options)) updatedDevice.capabilitiesObj[capId].options = attr.options;
                    return updatedDevice;
                }
                if (lowerId.includes('status') || lowerId.includes('state')) addCap('operational_state', value, null, 'string');
                if (lowerId.includes('program')) addCap('laundry_washer_program', value, null, 'string');
                // Countdown (phase timer) and remaining_time (total program time) are different sensors –
                // map to separate capabilities so they don't overwrite each other.
                if (lowerId.includes('countdown'))
                    addCap('meter_countdown', parseFloat(value) || 0, attr.unit_of_measurement || 'min');
                else if (lowerId.includes('remaining') || attr.device_class === 'duration')
                    addCap('meter_remaining_time', parseFloat(value) || 0, attr.unit_of_measurement || 'min');
                if (lowerId.includes('power')) addCap('measure_power', parseFloat(value) || 0, 'W');
                if (lowerId.includes('temp')) addCap('laundry_washer_temperature', value, null, 'string');
                if (lowerId.includes('spin') || lowerId.includes('speed')) addCap('laundry_washer_speed', value, null, 'string');
                if (lowerId.includes('mode')) addCap('laundry_washer_mode', value, null, 'string');
            }
            return updatedDevice;
        }

        // --- Vacuum-specific mapping ---
        if (device.settings.compositeType === 'vacuum' ||
            device.capabilities.includes('homey_vacuum')) {
            if (domain === 'vacuum') {
                addCap('homey_vacuum', true, null, 'boolean');
                addCap('vacuum_state', value, null, 'string');
                if (attr.fan_speed !== undefined) {
                    addCap('vacuum_fan_speed', attr.fan_speed, null, 'string');
                    if (attr.fan_speed_list) {
                        updatedDevice.capabilitiesOptions['vacuum_fan_speed'] = {
                            values: attr.fan_speed_list.map(s => ({
                                id: s,
                                title: s.charAt(0).toUpperCase() + s.slice(1)
                            }))
                        };
                    }
                }
                updatedDevice.settings = { ...updatedDevice.settings, vacuumEntityId: eid };
            } else if (domain === 'sensor') {
                const val = parseFloat(value);
                if (obj.endsWith('_operational_status')) {
                    addCap('vacuum_state', value, null, 'string');
                } else if (obj.endsWith('_battery') && attr.device_class === 'battery') {
                    addCap('measure_battery', isNaN(val) ? 0 : val, '%');
                } else if (obj.endsWith('_cleaning_area_sqm') && !obj.includes('total')) {
                    addCap('cleaning_area', isNaN(val) ? 0 : val, 'm²');
                } else if (obj.endsWith('_cleaning_time_minutes') && !obj.includes('total')) {
                    addCap('cleaning_time', isNaN(val) ? 0 : val, 'min');
                } else if (obj.endsWith('_current_room_location')) {
                    addCap('current_room', value, null, 'string');
                } else if (obj.endsWith('_last_error_code')) {
                    addCap('vacuum_error', value, null, 'string');
                } else if (obj.endsWith('_main_brush_remaining_hours')) {
                    addCap('brush_life_main', isNaN(val) ? 0 : Math.round(val), 'h');
                } else if (obj.endsWith('_side_brush_remaining_hours')) {
                    addCap('brush_life_side', isNaN(val) ? 0 : Math.round(val), 'h');
                } else if (obj.endsWith('_filter_remaining_hours')) {
                    addCap('filter_life', isNaN(val) ? 0 : Math.round(val), 'h');
                } else if (obj.endsWith('_sensors_remaining_hours')) {
                    addCap('sensor_life', isNaN(val) ? 0 : Math.round(val), 'h');
                } else if (obj.includes('_total_cleaning_time_hours')) {
                    addCap('total_cleaning_time', isNaN(val) ? 0 : Math.round(val), 'h');
                } else if (obj.includes('_total_cleans_count')) {
                    addCap('total_cleans_count', isNaN(val) ? 0 : Math.round(val), '');
                } else if (obj.includes('_total_cleaning_area')) {
                    addCap('total_cleaning_area', isNaN(val) ? 0 : Math.round(val), 'm²');
                } else if (obj.endsWith('_last_clean_start_timestamp_utc') || obj.endsWith('_last_clean_start_timestamp')) {
                    addCap('last_clean_start', value, null, 'string');
                } else if (obj.endsWith('_last_clean_end_timestamp_utc') || obj.endsWith('_last_clean_end_timestamp')) {
                    addCap('last_clean_end', value, null, 'string');
                }
            } else if (domain === 'binary_sensor') {
                if (obj.endsWith('_mop_attached')) addCap('mop_attached', value === 'on', null, 'boolean');
                else if (obj.endsWith('_water_box_attached')) addCap('water_tank_attached', value === 'on', null, 'boolean');
                else if (obj.endsWith('_water_shortage')) addCap('alarm_water', value === 'on', null, 'boolean');
            } else if (domain === 'select') {
                if (obj.endsWith('_mop_intensity_level')) {
                    addCap('mop_intensity', value, null, 'string');
                    if (attr.options) {
                        updatedDevice.capabilitiesOptions['mop_intensity'] = {
                            values: attr.options.map(o => ({ id: o, title: o }))
                        };
                    }
                } else if (obj.endsWith('_mop_mode_type')) {
                    addCap('mop_mode', value, null, 'string');
                    if (attr.options) {
                        updatedDevice.capabilitiesOptions['mop_mode'] = {
                            values: attr.options.map(o => ({ id: o, title: o }))
                        };
                    }
                } else if (obj.endsWith('_selected_map_name')) {
                    addCap('selected_map', value, null, 'string');
                    if (attr.options) {
                        updatedDevice.capabilitiesOptions['selected_map'] = {
                            values: attr.options.map(o => ({ id: o, title: o }))
                        };
                    }
                }
            } else if (domain === 'number') {
                const val = parseFloat(value);
                if (obj.endsWith('_volume_level')) {
                    addCap('vacuum_volume', isNaN(val) ? 0 : val, '%');
                }
            } else if (domain === 'switch') {
                if (obj.endsWith('_dnd_toggle')) {
                    addCap('vacuum_dnd', value === 'on', null, 'boolean');
                }
            } else if (domain === 'image') {
                // Room/floor map images: store as {friendlyName: entityPicture} dict
                const friendlyName = attr?.friendly_name || obj;
                const entityPicture = attr?.entity_picture;
                if (entityPicture) {
                    const existing = { ...(updatedDevice.capabilitiesObj['map_image_urls']?.value || {}) };
                    existing[friendlyName] = entityPicture;
                    if (!updatedDevice.capabilities.includes('map_image_urls'))
                        updatedDevice.capabilities.push('map_image_urls');
                    updatedDevice.capabilitiesObj['map_image_urls'] = {
                        id: 'map_image_urls', value: existing, units: null, type: 'object', entity_id: eid
                    };
                }
            }
            return updatedDevice;
        }

        // --- 3D-printer (Bambu Lab P2S + AMS 2 Pro, bambu_lab-integrasjonen) ---
        // Suffiks-match på object_id (prefikset er brukerens navn på printeren). Tall lagres
        // som null ved unknown/unavailable så flisen kan skjule dem. Spole-sensorene bærer
        // farge/materiale/restmengde som attributter — lagres som ekstra felt på capObj.
        if (device.settings.compositeType === 'printer_3d' ||
            device.capabilities.includes('homey_3d_printer')) {
            const numOrNull = (v) => {
                if (v === 'unknown' || v === 'unavailable' || v == null || v === '') return null;
                const n = parseFloat(v);
                return isNaN(n) ? null : n;
            };
            const strOrNull = (v) => (v === 'unknown' || v === 'unavailable' || v == null) ? null : v;
            const addCapExtra = (id, val, extra, type = 'string') => {
                addCap(id, val, null, type);
                Object.assign(updatedDevice.capabilitiesObj[id], extra);
            };
            // Bambu-farger er #RRGGBBAA — nettleseren vil ha #RRGGBB
            const hexColor = (c) => (typeof c === 'string' && /^#[0-9a-f]{8}$/i.test(c)) ? c.slice(0, 7) : (c || null);
            const trayInfo = () => ({
                material: strOrNull(attr.type) || null,
                color: hexColor(attr.color),
                remain: (attr.remain_enabled === false) ? null : numOrNull(attr.remain),
                empty: attr.empty === true || value === '?' || value === 'Empty',
                active: attr.active === true,
            });
            let m;
            if (domain === 'sensor') {
                if (obj.endsWith('_print_status')) {
                    addCap('print_status', strOrNull(value) || 'unknown', null, 'string');
                } else if (obj.endsWith('_current_stage')) {
                    addCap('print_stage', strOrNull(value) || 'unknown', null, 'string');
                } else if (obj.endsWith('_print_progress')) {
                    addCap('print_progress', numOrNull(value), '%');
                } else if (obj.endsWith('_remaining_time')) {
                    // HA gir timer som desimaltall (0.3 h) — flisen regner i minutter
                    const n = numOrNull(value);
                    const unit = attr.unit_of_measurement || 'h';
                    addCap('print_remaining', n == null ? null : Math.round(unit === 'h' ? n * 60 : n), 'min');
                } else if (obj.endsWith('_end_time')) {
                    addCap('print_end_time', strOrNull(value), null, 'string');
                } else if (obj.endsWith('_start_time')) {
                    addCap('print_start_time', strOrNull(value), null, 'string');
                } else if (obj.endsWith('_current_layer')) {
                    addCap('print_layer', numOrNull(value), null);
                } else if (obj.endsWith('_total_layer_count')) {
                    addCap('print_layers', numOrNull(value), null);
                } else if (obj.endsWith('_task_name')) {
                    addCap('print_task', strOrNull(value), null, 'string');
                } else if (obj.endsWith('_gcode_filename')) {
                    addCap('print_file', strOrNull(value), null, 'string');
                } else if (obj.endsWith('_print_type')) {
                    addCap('print_type', strOrNull(value), null, 'string');
                } else if (obj.endsWith('_nozzle_target_temperature')) {
                    addCap('target_temperature.nozzle', numOrNull(value), '°C');
                } else if (obj.endsWith('_nozzle_temperature')) {
                    addCap('measure_temperature.nozzle', numOrNull(value), '°C');
                } else if (obj.endsWith('_bed_target_temperature')) {
                    addCap('target_temperature.bed', numOrNull(value), '°C');
                } else if (obj.endsWith('_bed_temperature')) {
                    addCap('measure_temperature.bed', numOrNull(value), '°C');
                } else if (obj.endsWith('_chamber_temperature')) {
                    addCap('measure_temperature.chamber', numOrNull(value), '°C');
                } else if (obj.endsWith('_ams_temperature')) {
                    addCap('ams_temperature', numOrNull(value), '°C');
                } else if (obj.endsWith('_ams_humidity_index')) {
                    addCap('ams_humidity_index', numOrNull(value), null);
                } else if (obj.endsWith('_ams_humidity')) {
                    addCap('ams_humidity', numOrNull(value), '%');
                } else if (obj.endsWith('_secondary_aux_fan_speed')) {
                    // NB: sjekkes FØR _aux_fan_speed (endsWith matcher begge)
                    addCap('fan_speed.aux2', numOrNull(value), '%');
                } else if (obj.endsWith('_aux_fan_speed')) {
                    addCap('fan_speed.aux', numOrNull(value), '%');
                } else if (obj.endsWith('_cooling_fan_speed')) {
                    addCap('fan_speed.cooling', numOrNull(value), '%');
                } else if (obj.endsWith('_chamber_fan_speed')) {
                    addCap('fan_speed.chamber', numOrNull(value), '%');
                } else if (obj.endsWith('_heatbreak_fan_speed')) {
                    addCap('fan_speed.heatbreak', numOrNull(value), '%');
                } else if (obj.endsWith('_speed_profile')) {
                    addCap('print_speed_profile', strOrNull(value), null, 'string');
                    if (attr.modifier != null) addCap('print_speed_modifier', numOrNull(attr.modifier), '%');
                } else if (obj.endsWith('_active_tray')) {
                    addCapExtra('filament_active', strOrNull(value), {
                        ...trayInfo(),
                        tray: numOrNull(attr.tray_index),
                    });
                } else if ((m = obj.match(/_ams_tray_(\d+)$/))) {
                    addCapExtra(`filament_tray_${m[1]}`, strOrNull(value), { ...trayInfo(), slot: Number(m[1]) });
                } else if (obj.endsWith('_external_spool')) {
                    addCapExtra('filament_external', value === '?' ? null : strOrNull(value), trayInfo());
                } else if (obj.endsWith('_nozzle_size')) {
                    addCap('nozzle_size', numOrNull(value), 'mm');
                } else if (obj.endsWith('_nozzle_type')) {
                    addCap('nozzle_type', strOrNull(value), null, 'string');
                } else if (obj.endsWith('_print_bed_type')) {
                    addCap('print_bed_type', strOrNull(value), null, 'string');
                } else if (obj.endsWith('_total_usage')) {
                    addCap('print_total_usage', numOrNull(value), attr.unit_of_measurement || 'h');
                } else if (obj.endsWith('_print_weight')) {
                    addCap('print_weight', numOrNull(value), 'g');
                } else if (obj.endsWith('_print_length')) {
                    addCap('print_length', numOrNull(value), 'm');
                } else if (obj.endsWith('_wifi_signal')) {
                    addCap('wifi_signal', numOrNull(value), 'dBm');
                }
            } else if (domain === 'binary_sensor') {
                const on = value === 'on';
                if (obj.endsWith('_hms_errors')) {
                    addCap('alarm_hms', on, null, 'boolean');
                    addCap('hms_error_count', numOrNull(attr.Count ?? attr.count) ?? (on ? 1 : 0), null);
                } else if (obj.endsWith('_print_error')) {
                    addCap('alarm_print', on, null, 'boolean');
                } else if (obj.endsWith('_door')) {
                    addCap('door_open', on, null, 'boolean');
                } else if (obj.endsWith('_online')) {
                    addCap('online', on, null, 'boolean');
                } else if (obj.endsWith('_extruder_filament')) {
                    addCap('filament_loaded', on, null, 'boolean');
                } else if (obj.endsWith('_firmware_update')) {
                    addCap('firmware_update', on, null, 'boolean');
                } else if (obj.endsWith('_timelapse')) {
                    addCap('timelapse_on', on, null, 'boolean');
                } else if (obj.endsWith('_ams_drying')) {
                    addCap('ams_drying', on, null, 'boolean');
                } else if (obj.endsWith('_external_spool_active')) {
                    addCap('external_spool_active', on, null, 'boolean');
                } else if (obj.endsWith('_ams_active')) {
                    addCap('ams_active', on, null, 'boolean');
                }
            } else if (domain === 'light') {
                if (obj.endsWith('_chamber_light')) {
                    addCap('chamber_light', value === 'on', null, 'boolean');
                    updatedDevice.capabilitiesObj.chamber_light.unavailable = value === 'unavailable';
                }
            } else if (domain === 'switch') {
                if (obj.endsWith('_camera')) addCap('camera_enabled', value === 'on', null, 'boolean');
            } else if (domain === 'camera') {
                // Stillbilde via camera_proxy (entity_picture har token som roterer — ny verdi
                // kommer inn via vanlig state_changed). HA sin HLS/MJPEG-proxy virker IKKE for
                // Bambu-RTSPS-kilden (stream worker feiler), så ingen strøm-URL mappes her.
                addCap('camera_state', strOrNull(value) || 'unavailable', null, 'string');
                addCap('camera_snapshot_url', attr.entity_picture || null, null, 'string');
            } else if (domain === 'image') {
                if (obj.endsWith('_cover_image')) {
                    // Modellbilde fra sliceren — unavailable når printeren står stille
                    addCap('print_cover_url', (value === 'unavailable' || !attr.entity_picture) ? null : attr.entity_picture, null, 'string');
                }
            }
            return updatedDevice;
        }

        // --- Lawn mower-specific mapping ---
        if (device.settings.compositeType === 'lawn_mower' ||
            device.capabilities.includes('homey_lawn_mower')) {
            // Talls-sensorer lagrer null (ikke 0) ved unknown/unavailable så flisen kan skjule dem
            const numOrNull = (v) => {
                if (v === 'unknown' || v === 'unavailable') return null;
                const n = parseFloat(v);
                return isNaN(n) ? null : n;
            };
            if (domain === 'lawn_mower') {
                addCap('homey_lawn_mower', true, null, 'boolean');
                addCap('lawn_mower_state', value, null, 'string');
                updatedDevice.settings = { ...updatedDevice.settings, lawnMowerEntityId: eid };
            } else if (domain === 'sensor') {
                const val = parseFloat(value);
                if (obj.endsWith('_battery') && attr.device_class === 'battery') {
                    addCap('measure_battery', isNaN(val) ? 0 : val, '%');
                    // Worx: lade-status ligger som attributt på batterisensoren
                    if (attr.charging !== undefined) addCap('lawn_mower_charging', attr.charging === true, null, 'boolean');
                } else if (obj.endsWith('_status') && Array.isArray(attr.options) && attr.options.includes('mowing')) {
                    // Worx: detaljert status-enum (mowing/edge_cutting/charging/going_home/...)
                    // options-sjekken skiller den fra f.eks. *_maintenance_status
                    addCap('lawn_mower_status', value, null, 'string');
                } else if (obj.endsWith('_maintenance_status')) {
                    // Worx: ok / blade_service_due / battery_service_due. Terskelen for
                    // knivbytte (satt i integrasjonen) ligger som attributt i minutter.
                    addCap('lawn_mower_maintenance', value, null, 'string');
                    if (attr.blade_service_threshold_minutes != null) {
                        addCap('lawn_mower_blade_threshold', numOrNull(attr.blade_service_threshold_minutes), 'min');
                    }
                } else if (obj.endsWith('_blade_runtime_current')) {
                    // Knivtid siden siste nullstilling (button.*_reset_blade_runtime)
                    addCap('lawn_mower_blade_current', numOrNull(value), attr.unit_of_measurement || 'min');
                } else if (obj.endsWith('_blade_runtime_reset_time')) {
                    addCap('lawn_mower_blade_reset_time', value, null, 'string');
                } else if (obj.endsWith('_error') || obj.endsWith('_error_code')) {
                    addCap('lawn_mower_error', value, null, 'string');
                } else if (obj.endsWith('_total_worktime') || obj.endsWith('_mower_runtime_total')) {
                    addCap('lawn_mower_total_time', numOrNull(value), attr.unit_of_measurement || 'h');
                } else if (obj.endsWith('_next_start') || obj.endsWith('_next_schedule')) {
                    addCap('lawn_mower_next_start', value, null, 'string');
                } else if (obj.endsWith('_blades_total_time') || obj.endsWith('_blade_runtime_total')) {
                    addCap('lawn_mower_blade_time', numOrNull(value), attr.unit_of_measurement || 'h');
                } else if (obj.endsWith('_distance_driven')) {
                    addCap('lawn_mower_distance', isNaN(val) ? 0 : Math.round(val), 'm');
                } else if (obj.endsWith('_rain_remaining')) {
                    addCap('lawn_mower_rain_remaining', numOrNull(value), 'min');
                } else if (obj.endsWith('_estimated_daily_progress')) {
                    // NB: sjekkes FØR _daily_progress (endsWith matcher begge)
                    addCap('lawn_mower_progress_est', numOrNull(value), '%');
                } else if (obj.endsWith('_daily_progress')) {
                    addCap('lawn_mower_progress', numOrNull(value), '%');
                } else if (obj.endsWith('_estimated_area_mowed_today')) {
                    addCap('lawn_mower_area_today_est', numOrNull(value), 'm²');
                } else if (obj.endsWith('_area_mowed_today')) {
                    addCap('lawn_mower_area_today', numOrNull(value), 'm²');
                } else if (obj.endsWith('_mowing_time_today')) {
                    addCap('lawn_mower_time_today', numOrNull(value), 'min');
                } else if (obj.endsWith('_lawn_area')) {
                    addCap('lawn_mower_lawn_area', numOrNull(value), 'm²');
                }
            } else if (domain === 'binary_sensor') {
                if (obj.endsWith('_charging')) addCap('lawn_mower_charging', value === 'on', null, 'boolean');
                else if (obj.endsWith('_online')) addCap('online', value === 'on', null, 'boolean');
                else if (obj.endsWith('_rain_sensor') || obj.endsWith('_rain_triggered')) addCap('lawn_mower_rain', value === 'on', null, 'boolean');
                else if (obj.endsWith('_robot_lifted')) addCap('lawn_mower_lifted', value === 'on', null, 'boolean');
            } else if (domain === 'number') {
                const val = parseFloat(value);
                if (obj.endsWith('_rain_delay')) {
                    addCap('rain_delay', isNaN(val) ? 0 : val, attr.unit_of_measurement || 'h');
                    updatedDevice.settings = { ...updatedDevice.settings, rainDelayEntityId: eid };
                } else if (obj.endsWith('_cutting_height')) {
                    addCap('cutting_height', numOrNull(value), attr.unit_of_measurement || 'mm');
                    if (attr.min != null) {
                        updatedDevice.capabilitiesOptions['cutting_height'] = {
                            min: attr.min, max: attr.max, step: attr.step || 1
                        };
                    }
                    updatedDevice.settings = { ...updatedDevice.settings, cuttingHeightEntityId: eid };
                }
            } else if (domain === 'button') {
                if (obj.endsWith('_start_edge_cutting')) {
                    addCap('lawn_mower_edge_cut', true, null, 'boolean');
                    updatedDevice.settings = { ...updatedDevice.settings, edgeCutEntityId: eid };
                } else if (obj.endsWith('_reset_blade_runtime')) {
                    // Nullstill knivteller etter knivbytte (brukes av knivbytte-popupen)
                    addCap('lawn_mower_reset_blades', true, null, 'boolean');
                    updatedDevice.settings = { ...updatedDevice.settings, resetBladesEntityId: eid };
                }
            } else if (domain === 'camera') {
                // Worx RTK-kart: entity_picture er en camera_proxy-URL med access token
                if (obj.endsWith('_map') && attr.entity_picture) {
                    addCap('lawn_mower_map_url', attr.entity_picture, null, 'string');
                }
            }
            return updatedDevice;
        }

        // --- Ventilasjon (Arida Venti 160 via tuya_local) ---
        // Vifta er hovedsaken: av/på, hastighet i trinn (percentage) og luftretning (preset).
        // climate.*_free_cooling mappes bevisst IKKE (brukervalg des 2026) – den ga enheten
        // target_temperature og plasserte den som varmegulv på klimasiden.
        // binary_sensor.*_connectivity er også utelatt: den sto «av» mens enheten svarte.
        if (device.settings.compositeType === 'ventilation' ||
            device.capabilities.includes('homey_ventilation')) {
            const numOrNull = (v) => {
                if (v === 'unknown' || v === 'unavailable' || v == null || v === '') return null;
                const n = parseFloat(v);
                return isNaN(n) ? null : n;
            };
            const title = (capId) => {
                let t = attr.friendly_name || capId;
                if (device.name && t.startsWith(device.name + ' ')) t = t.slice(device.name.length + 1);
                updatedDevice.capabilitiesObj[capId].title = t;
            };
            if (domain === 'fan') {
                addCap('vent_state', value, null, 'string');
                addCap('onoff', value === 'on', null, 'boolean');
                addCap('vent_speed', attr.percentage ?? null, '%');
                updatedDevice.capabilitiesOptions['vent_speed'] = { step: attr.percentage_step || 100 };
                if (attr.preset_modes?.length) {
                    addCap('vent_preset', attr.preset_mode ?? null, null, 'string');
                    updatedDevice.capabilitiesOptions['vent_preset'] = { values: attr.preset_modes.map(m => ({ id: m, title: m })) };
                }
            } else if (domain === 'switch' || domain === 'light') {
                const prefix = (device.primaryEntityId || '').split('.')[1] || '';
                const suffix = prefix && obj.startsWith(prefix + '_') ? obj.slice(prefix.length + 1) : obj;
                const capId = obj.endsWith('_boost') ? 'vent_boost'
                    : obj.endsWith('_co2_control') ? 'vent_co2_control'
                        : `vent_switch.${suffix}`;
                addCap(capId, value === 'on', null, 'boolean');
                title(capId);
            } else if (domain === 'number' && attr.device_class === 'carbon_dioxide') {
                addCap('vent_co2_limit', numOrNull(value), 'ppm');
                updatedDevice.capabilitiesOptions['vent_co2_limit'] = { min: attr.min ?? 400, max: attr.max ?? 2000, step: attr.step ?? 1 };
            } else if (domain === 'select' && obj.endsWith('_timer')) {
                addCap('vent_timer', value, null, 'string');
                if (attr.options) updatedDevice.capabilitiesOptions['vent_timer'] = { values: attr.options.map(o => ({ id: o, title: o })) };
            } else if (domain === 'sensor') {
                if (attr.device_class === 'carbon_dioxide') addCap('measure_co2', numOrNull(value), 'ppm');
                else if (obj.endsWith('_time_remaining')) addCap('vent_time_remaining', numOrNull(value), 'min');
            } else if (domain === 'binary_sensor') {
                if (obj.endsWith('_filter_change')) addCap('alarm_filter', value === 'on', null, 'boolean');
                else if (obj.endsWith('_problem')) addCap('alarm_problem', value === 'on', null, 'boolean');
            }
            return updatedDevice;
        }

        // --- Airfryer (tuya_local) ---
        // `number.*_cooking_time` teller selv ned mens den steker = gjenstående tid.
        // `binary_sensor.*_app_control` av = airfryeren tar ikke imot kommandoer før appstyring
        // er slått på fysisk på enheten. Bryterne (strøm/tilberedning/lyd) og programvelgeren
        // mappes bevisst ikke.
        if (device.settings.compositeType === 'airfryer' ||
            device.capabilities.includes('homey_airfryer')) {
            const numOrNull = (v) => {
                if (v === 'unknown' || v === 'unavailable' || v == null || v === '') return null;
                const n = parseFloat(v);
                return isNaN(n) ? null : n;
            };
            const range = (capId) => {
                updatedDevice.capabilitiesOptions[capId] = { min: attr.min, max: attr.max, step: attr.step };
            };
            if (domain === 'sensor') {
                if (obj.endsWith('_status')) addCap('fryer_status', value, null, 'string');
                else if (obj.endsWith('_delayed_start_remaining')) addCap('fryer_delay_remaining', numOrNull(value), 'min');
                else if (obj.endsWith('_elapsed_time')) addCap('fryer_elapsed', numOrNull(value), 'min');
                else if (obj.endsWith('_temperature')) addCap('measure_temperature', numOrNull(value), '°C');
            } else if (domain === 'number') {
                if (obj.endsWith('_cooking_time')) { addCap('fryer_time_left', numOrNull(value), 'min'); range('fryer_time_left'); }
                else if (obj.endsWith('_temperature')) { addCap('target_temperature', numOrNull(value), '°C'); range('target_temperature'); }
            } else if (domain === 'binary_sensor') {
                if (obj.endsWith('_app_control')) addCap('fryer_app_control', value === 'unavailable' ? null : value === 'on', null, 'boolean');
                else if (obj.endsWith('_basket')) addCap('fryer_basket_out', value === 'on', null, 'boolean');
                else if (obj.endsWith('_problem')) addCap('alarm_problem', value === 'on', null, 'boolean');
            } else if (domain === 'button') {
                if (obj.endsWith('_start')) addCap('fryer_start', value, null, 'button');
                else if (obj.endsWith('_pause')) addCap('fryer_pause', value, null, 'button');
            }
            return updatedDevice;
        }

        // --- Kattemater (Cleverio PF100 via tuya_local) ---
        // `number.*_manual_feed` ER mateknappen: å sette verdien gir så mange porsjoner med en
        // gang. `sensor.*_last_feed` (dp 15) melder antallet ~10 s etterpå, men HA lagrer ingen
        // ny rad når to matinger er like store – derfor `event.*` på samme dp (lagt til i
        // enhetens YAML), som gir en hendelse per mating. Hendelsen fyrer også én gang ved
        // omstart/reload av integrasjonen; services/pet.js siler den bort.
        if (device.settings.compositeType === 'pet_feeder' ||
            device.capabilities.includes('homey_pet_feeder')) {
            const gone = value === 'unknown' || value === 'unavailable' || value == null || value === '';
            const numOrNull = (v) => {
                if (v === 'unknown' || v === 'unavailable' || v == null || v === '') return null;
                const n = parseFloat(v);
                return isNaN(n) ? null : n;
            };
            const bool = () => (gone ? null : value === 'on');
            if (domain === 'number') {
                if (obj.endsWith('_manual_feed')) {
                    addCap('feed_portions', numOrNull(value), null);
                    updatedDevice.capabilitiesOptions.feed_portions = { min: attr.min ?? 1, max: attr.max ?? 20, step: attr.step ?? 1 };
                } else if (obj.endsWith('_volume')) {
                    addCap('feed_volume', numOrNull(value), '%');
                    updatedDevice.capabilitiesOptions.feed_volume = { min: attr.min ?? 0, max: attr.max ?? 100, step: attr.step ?? 100 / 3 };
                }
            } else if (domain === 'sensor') {
                if (obj.endsWith('_last_feed')) {
                    addCap('feed_last_portions', numOrNull(value), null);
                    updatedDevice.capabilitiesObj.feed_last_portions.changedAt = entityState.last_changed || entityState.last_updated || null;
                } else if (attr.device_class === 'battery' || obj.endsWith('_battery')) {
                    // dp 116 («99%») er den nøyaktige; selve sensoren (dp 11) går i grove trinn
                    const precise = parseFloat(attr.capacity);
                    addCap('measure_battery', isNaN(precise) ? numOrNull(value) : precise, '%');
                }
            } else if (domain === 'event') {
                // Tilstanden er tidspunktet for siste hendelse (ISO)
                addCap('feed_event', gone ? null : value, null, 'string');
                updatedDevice.capabilitiesObj.feed_event.portions = numOrNull(attr.portions);
            } else if (domain === 'binary_sensor') {
                if (obj.endsWith('_problem')) {
                    addCap('alarm_problem', value === 'on', null, 'boolean');
                    // Bitfelt: 1 = tomt for fôr, 2 = fôret sitter fast, 4 = strøm/batteri
                    updatedDevice.capabilitiesObj.alarm_problem.code = numOrNull(attr.fault_code);
                    updatedDevice.capabilitiesObj.alarm_problem.description = attr.description || null;
                } else if (obj.endsWith('_charging')) addCap('feeder_charging', bool(), null, 'boolean');
                else if (obj.endsWith('_plug')) addCap('feeder_plugged', bool(), null, 'boolean');
                else if (obj.endsWith('_power')) addCap('feeder_mains', bool(), null, 'boolean');
            } else if (domain === 'light') {
                addCap('indicator_light', bool(), null, 'boolean');
            }
            return updatedDevice;
        }

        // --- Kattefontene (Cleverio PW100 via tuya_local) ---
        // Filter og pumperengjøring er minutter IGJEN (av 30 / 60 døgn). Vannivået er et
        // heltall uten kjent skala (1 = nok vann så langt) – terskelen settes i flisen.
        if (device.settings.compositeType === 'pet_fountain' ||
            device.capabilities.includes('homey_pet_fountain')) {
            const gone = value === 'unknown' || value === 'unavailable' || value == null || value === '';
            const numOrNull = (v) => {
                if (v === 'unknown' || v === 'unavailable' || v == null || v === '') return null;
                const n = parseFloat(v);
                return isNaN(n) ? null : n;
            };
            if (domain === 'switch') {
                // Pumpa. Bare den første bryteren (enheten har én i dag)
                const cur = updatedDevice.capabilitiesObj.onoff;
                if (!cur || cur.entity_id === eid) addCap('onoff', gone ? null : value === 'on', null, 'boolean');
            } else if (domain === 'sensor') {
                if (obj.endsWith('_water_level')) addCap('water_level', numOrNull(value), null);
                else if (obj.endsWith('_filter_life')) addCap('filter_life', numOrNull(value), 'min');
                else if (obj.endsWith('_pump_cleaning_in')) addCap('pump_cleaning_in', numOrNull(value), 'min');
            } else if (domain === 'button') {
                // Nullstiller tellerne (popupene i FinishedPromptManager)
                if (obj.endsWith('_filter_reset')) addCap('filter_reset', value, null, 'button');
                else if (obj.endsWith('_pump_cleaning_reset')) addCap('pump_cleaning_reset', value, null, 'button');
            } else if (domain === 'light') {
                addCap('indicator_light', gone ? null : value === 'on', null, 'boolean');
            }
            return updatedDevice;
        }

        // --- Duftspreder (Rituals Perfume Genie) ---
        // Bryter + duftstyrke (number 1–3) + duftnavn. Fyllingsgrad lagres som null når
        // sensoren er unavailable (den rapporterer i praksis ikke) — flisen skjuler den da.
        if (device.settings.compositeType === 'diffuser' ||
            device.capabilities.includes('homey_diffuser')) {
            const numOrNull = (v) => {
                if (v === 'unknown' || v === 'unavailable' || v == null || v === '') return null;
                const n = parseFloat(v);
                return isNaN(n) ? null : n;
            };
            if (domain === 'switch') {
                addCap('onoff', value === 'on', null, 'boolean');
            } else if (domain === 'number' && obj.endsWith('_perfume_amount')) {
                addCap('perfume_amount', numOrNull(value), null);
                updatedDevice.capabilitiesOptions['perfume_amount'] = {
                    min: attr.min ?? 1, max: attr.max ?? 3, step: attr.step ?? 1
                };
            } else if (domain === 'select' && obj.endsWith('_room_size')) {
                addCap('room_size', value, null, 'string');
                if (attr.options) {
                    updatedDevice.capabilitiesOptions['room_size'] = {
                        values: attr.options.map(o => ({ id: o, title: o }))
                    };
                }
            } else if (domain === 'sensor') {
                if (obj.endsWith('_perfume')) {
                    addCap('perfume_name', value, null, 'string');
                } else if (obj.endsWith('_fill')) {
                    addCap('fill_level', numOrNull(value), '%');
                } else if (obj.endsWith('_rssi')) {
                    addCap('wifi_signal', numOrNull(value), attr.unit_of_measurement || null);
                }
            }
            return updatedDevice;
        }

        // --- Irrigation valve mapping (SONOFF SWV-ZF2, Zigbee2MQTT) ---
        // To kanaler: switch.*_1 / switch.*_2 → valve_1 / valve_2. Objekt-sensorene
        // (manual_default_settings, irrigation_schedule_status_N) lagres av HA som
        // Python-dict-streng kuttet ved 255 tegn (alfabetisk nøkkelrekkefølge) —
        // feltene vi trenger ligger tidlig nok til å overleve kuttet.
        if (device.settings.compositeType === 'irrigation' ||
            device.capabilities.includes('homey_irrigation')) {
            const numOrNull = (v) => {
                if (v === 'unknown' || v === 'unavailable' || v == null || v === '') return null;
                const n = parseFloat(v);
                return isNaN(n) ? null : n;
            };
            const dictField = (str, key) => {
                const m = String(str ?? '').match(new RegExp(`'${key}': '?([^',}]*)'?`));
                return m ? m[1] : null;
            };
            const chan = (re) => { const m = obj.match(re); return m ? m[1] : null; };
            let n;
            if (domain === 'switch') {
                if (obj.endsWith('_child_lock')) {
                    addCap('child_lock', value === 'on', null, 'boolean');
                } else if ((n = chan(/_(\d)$/))) {
                    addCap(`valve_${n}`, value === 'on', null, 'boolean');
                }
            } else if (domain === 'sensor') {
                if (obj.endsWith('_battery')) {
                    addCap('measure_battery', numOrNull(value) ?? 0, '%');
                } else if ((n = chan(/_real_time_irrigation_duration_(\d)$/))) {
                    addCap(`valve_${n}_duration`, numOrNull(value), 'min');
                } else if (obj.endsWith('_real_time_irrigation_volume')) {
                    addCap('irrigation_volume', numOrNull(value), attr.unit_of_measurement || 'L');
                } else if ((n = chan(/_hour_irrigation_duration_(\d)$/))) {
                    addCap(`valve_${n}_hour_duration`, numOrNull(value), 'min');
                } else if (obj.endsWith('_hour_irrigation_volume')) {
                    addCap('irrigation_hour_volume', numOrNull(value), attr.unit_of_measurement || 'L');
                } else if (obj.endsWith('_valve_abnormal_state')) {
                    addCap('valve_alarm', value, null, 'string');
                } else if (obj.endsWith('_manual_default_settings')) {
                    addCap('manual_duration', numOrNull(dictField(value, 'irrigation_duration')), 'min');
                    addCap('manual_mode', dictField(value, 'irrigation_mode') || 'duration', null, 'string');
                    addCap('manual_amount', numOrNull(dictField(value, 'irrigation_amount')), 'L');
                } else if ((n = chan(/_irrigation_schedule_status_(\d)$/))) {
                    addCap(`valve_${n}_expected_end`, dictField(value, 'expected_end_time') || '', null, 'string');
                    addCap(`valve_${n}_actual_end`, dictField(value, 'actual_end_time') || '', null, 'string');
                } else if (obj.endsWith('_rain_delay_end_datetime')) {
                    addCap('rain_delay_end', value, null, 'string');
                }
            }
            // Øvrige entiteter (planer, historikk, sesongjustering, oppdatering) ignoreres
            return updatedDevice;
        }

        // --- Climate composite-specific mapping ---
        // Handles climate entities and their associated sensors/switches.
        // Critical: outdoor temperature sensors must NOT overwrite measure_temperature (indoor).
        if (device.settings.compositeType === 'climate') {
            if (domain === 'climate') {
                if (attr.current_temperature != null)
                    addCap('measure_temperature', attr.current_temperature, '°C');
                addCap('target_temperature', attr.temperature ?? 21, '°C');
                // Grenser og trinn for −/+-knappene (klimasiden)
                updatedDevice.capabilitiesOptions['target_temperature'] = {
                    min: attr.min_temp, max: attr.max_temp, step: attr.target_temp_step
                };
                addCap('thermostat_mode', value, null, 'string');
                if (attr.hvac_action) addCap('thermostat_state', attr.hvac_action, null, 'string');
                if (attr.hvac_modes) {
                    updatedDevice.capabilitiesOptions['thermostat_mode'] = {
                        values: attr.hvac_modes.map(m => ({ id: m, title: m.charAt(0).toUpperCase() + m.slice(1) }))
                    };
                }
                if (attr.fan_mode) {
                    addCap('fan_mode', attr.fan_mode, null, 'string');
                    if (attr.fan_modes) updatedDevice.capabilitiesOptions['fan_mode'] = { values: attr.fan_modes.map(m => ({ id: m, title: m.charAt(0).toUpperCase() + m.slice(1) })) };
                }
                if (attr.swing_mode) {
                    addCap('swing_mode', attr.swing_mode, null, 'string');
                    if (attr.swing_modes) updatedDevice.capabilitiesOptions['swing_mode'] = { values: attr.swing_modes.map(m => ({ id: m, title: m.charAt(0).toUpperCase() + m.slice(1) })) };
                }
                if (attr.preset_mode != null || attr.preset_modes?.length) {
                    addCap('preset_mode', attr.preset_mode ?? 'none', null, 'string');
                    if (attr.preset_modes) updatedDevice.capabilitiesOptions['preset_mode'] = { values: attr.preset_modes.map(m => ({ id: m, title: m.charAt(0).toUpperCase() + m.slice(1) })) };
                }
            } else if (domain === 'switch') {
                // Kun hovedbryteren (*_on_off) er av/på. Daikin-pumpa har i tillegg sju
                // funksjonsbrytere (streamer, econo, powerful, ...) som tidligere overskrev
                // hverandre som `onoff` — de får egne `climate_switch.<navn>`-capabilities.
                const prefix = (device.primaryEntityId || '').split('.')[1] || '';
                const suffix = prefix && obj.startsWith(prefix + '_') ? obj.slice(prefix.length + 1) : obj;
                if (suffix === 'on_off' || suffix === 'power' || obj === prefix) {
                    addCap('onoff', value === 'on', null, 'boolean');
                } else {
                    const capId = `climate_switch.${suffix}`;
                    addCap(capId, value === 'on', null, 'boolean');
                    let title = attr.friendly_name || suffix;
                    if (device.name && title.startsWith(device.name + ' ')) title = title.slice(device.name.length + 1);
                    updatedDevice.capabilitiesObj[capId].title = title;
                }
            } else if (domain === 'button' && obj.endsWith('_display_toggle')) {
                // Puls-knapp (IR-sending) for å slå displayet på pumpa av/på.
                // HA vet ikke om displayet faktisk er på — verdien er kun sist-trykket-tidspunkt.
                addCap('display_toggle', value, null, 'button');
            } else if (domain === 'select' && (obj.endsWith('_sensor_mode') || obj.endsWith('_temperature_control_reference'))) {
                // Hvilken føler gulvtermostaten regulerer mot (Heatit «F-Mode, floor sensor mode»,
                // Namron «Room sensor»). Tolkes av floorSensorsOf i services/climate.js.
                // Kun visning – de andre select-entitetene på klimaenheter mappes fortsatt ikke.
                if (value && value !== 'unknown' && value !== 'unavailable') addCap('sensor_mode', value, null, 'string');
            } else if (domain === 'sensor') {
                const val = parseFloat(value);
                if (obj.endsWith('_follow_me_temperature')) {
                    // Romtemperaturen pumpa får tilsendt (Midea Follow Me). Brukes av klimasiden
                    // til å finne hvilken romsensor pumpa styrer etter (roomReadingsOf).
                    addCap('measure_temperature.follow_me', isNaN(val) ? null : val, '°C');
                    updatedDevice.capabilitiesObj['measure_temperature.follow_me'].title = 'Follow Me-temperatur';
                } else if (obj.includes('outdoor_temp') || obj.endsWith('_outdoor_temperature')) {
                    addCap('measure_temperature.outdoor', isNaN(val) ? 0 : val, '°C');
                } else if (obj.includes('indoor_temp') || obj.endsWith('_indoor_temperature')) {
                    addCap('measure_temperature', isNaN(val) ? 0 : val, '°C');
                } else if (obj.endsWith('_floor_temperature')) {
                    // Gulvføler på varmegulv-termostater; 0 = ingen føler tilkoblet
                    if (val) addCap('measure_temperature.floor', val, '°C');
                } else if (obj.endsWith('_external_temperature')) {
                    // Ekstern føler (Heatit/Namron); 0 = ingen føler tilkoblet
                    if (val) addCap('measure_temperature.external', val, '°C');
                } else if (obj === `${(device.primaryEntityId || '').split('.')[1]}_temperature`) {
                    // Termostatens innebygde romføler (sensor.<termostat>_temperature). Egen
                    // capability: `measure_temperature` er termostatens «nå»-temperatur, som
                    // følger føleren den regulerer mot (gulvføleren på badet).
                    if (val) addCap('measure_temperature.room', val, '°C');
                } else if (attr.device_class === 'power' || attr.unit_of_measurement === 'W') {
                    addCap('measure_power', isNaN(val) ? 0 : val, 'W');
                } else if (obj.endsWith('_energy_daily')) {
                    addCap('energy_daily', isNaN(val) ? 0 : val, 'kWh');
                } else if (obj.endsWith('_energy_monthly')) {
                    addCap('energy_monthly', isNaN(val) ? 0 : val, 'kWh');
                } else if (obj.endsWith('_energy_total') || obj.endsWith('_total_energy')) {
                    addCap('meter_power', isNaN(val) ? 0 : val, 'kWh');
                } else if (attr.device_class === 'humidity') {
                    addCap('measure_humidity', isNaN(val) ? 0 : val, '%');
                } else if (attr.device_class === 'monetary') {
                    if (obj.endsWith('_cost_current')) addCap('cost_current', isNaN(val) ? 0 : val, 'kr/h');
                    else if (obj.endsWith('_cost_daily')) addCap('cost_daily', isNaN(val) ? 0 : val, 'kr');
                    else if (obj.endsWith('_cost_monthly') && !/_(electricity_cost|capacity_tariff_cost|energy_tariff_cost)_/.test(obj)) addCap('cost_monthly', isNaN(val) ? 0 : val, 'kr');
                    else if (obj.endsWith('_cost_total')) addCap('cost_total', isNaN(val) ? 0 : val, 'kr');
                }
            }
            return updatedDevice;
        }

        // --- Generic composite: re-map the entity using the standard mapper,
        //     then merge all its capabilities into the composite. ---
        const mappedEntity = mapHassToHomey(entityState, { [eid]: device.zoneName });
        if (mappedEntity) {
            // Av/på skal komme fra entiteten som faktisk styrer enheten. En smartplugg vist som
            // lys (switch_as_x) har light + skjult switch + binary_sensor «overlast» på samme
            // enhet, og alle tre mappes til `onoff` – overlast-sensoren (alltid av) vant og ga
            // «Av» og kommandoer til en binary_sensor (julelysene, des. 2026).
            const primaryDomain = (device.primaryEntityId || '').split('.')[0];
            const eidDomain = eid.split('.')[0];
            const skipOnOff = eid !== device.primaryEntityId && (
                (eidDomain === 'binary_sensor' && ['light', 'switch', 'input_boolean'].includes(primaryDomain)) ||
                (eidDomain === 'switch' && primaryDomain === 'light')
            );
            mappedEntity.capabilities.forEach(capId => {
                if (capId === 'onoff' && skipOnOff) return;
                const capObj = mappedEntity.capabilitiesObj[capId];
                if (!updatedDevice.capabilities.includes(capId)) updatedDevice.capabilities.push(capId);
                updatedDevice.capabilitiesObj[capId] = { ...capObj, entity_id: eid };
            });
            // Merge capabilitiesOptions (enum values etc.)
            Object.keys(mappedEntity.capabilitiesOptions || {}).forEach(capId => {
                updatedDevice.capabilitiesOptions[capId] = mappedEntity.capabilitiesOptions[capId];
            });
        }

        return updatedDevice;
    }

    return device;
};

/**
 * Produktinfo fra HA sitt device registry. Legges på `device.product` for alle enheter som
 * hører til en registry-enhet (composite, enkeltentitet og _inComposite-entiteter) og brukes
 * av services/product-images.js til å finne produktbilde (produsent|modell → fil).
 * `integration` = første identifikator-domene (zaptec, mqtt, zwave_js, ...), brukes til merkelogo.
 */
export const productInfoOf = (haDevice) => {
    if (!haDevice) return null;
    const info = {
        manufacturer: haDevice.manufacturer || '',
        model: haDevice.model || '',
        modelId: haDevice.model_id || '',
        integration: haDevice.identifiers?.[0]?.[0] || '',
        haName: haDevice.name_by_user || haDevice.name || '',
    };
    return (info.manufacturer || info.model || info.modelId || info.integration) ? info : null;
};

/**
 * Advanced Mapper: Groups entities by physical device to create composite Homey-like devices.
 *
 * For every HA physical device that has more than one entity AND at least one
 * "control-domain" entity (priority >= 4), a composite device is created that
 * merges all entity capabilities.  Individual entity devices are still added to
 * the list so that existing tiles continue to work.
 */
export const groupEntitiesByDevice = (entities, apiData = {}) => {
    const { entityToDevice = {}, deviceRegistry = [], entityToArea = {} } = apiData;

    // 1. Bucket entities by HA physical device ID
    const deviceGroups = {};
    const standaloneEntities = [];

    Object.values(entities).forEach(entity => {
        const deviceId = entityToDevice[entity.entity_id];
        if (deviceId) {
            if (!deviceGroups[deviceId]) deviceGroups[deviceId] = [];
            deviceGroups[deviceId].push(entity);
        } else {
            standaloneEntities.push(entity);
        }
    });

    // 1b. Move standalone vacuum/lawn_mower entities into the matching device group
    // by prefix-matching their object_id against entities already in device groups.
    // This handles cases where entityToDevice is missing the main vacuum/lawn_mower entity.
    const remainingStandalone = [];
    standaloneEntities.forEach(entity => {
        const domain = entity.entity_id.split('.')[0];
        if (domain !== 'vacuum' && domain !== 'lawn_mower') {
            remainingStandalone.push(entity);
            return;
        }
        const obj = entity.entity_id.split('.')[1] || ''; // e.g. 'living_room_vacuum'
        const prefix = obj + '_'; // e.g. 'living_room_vacuum_'
        const matchingDeviceId = Object.keys(deviceGroups).find(deviceId =>
            deviceGroups[deviceId].some(e => (e.entity_id.split('.')[1] || '').startsWith(prefix))
        );
        if (matchingDeviceId) {
            deviceGroups[matchingDeviceId].push(entity);
        } else {
            remainingStandalone.push(entity);
        }
    });
    standaloneEntities.length = 0;
    remainingStandalone.forEach(e => standaloneEntities.push(e));

    // 1c. 3D-printer: AMS og ekstern spole er egne registry-enheter med via_device_id = printeren.
    // Foldes inn i printerens gruppe så filamentdata havner i samme composite. Bevisst
    // begrenset til printere — Zigbee-enheter har også via_device (koordinatoren), og en
    // generell sammenslåing ville slått sammen hele Zigbee-nettet.
    const childDeviceIds = {}; // printer-deviceId → [barn-deviceId, ...]
    const printerGroupIds = Object.keys(deviceGroups).filter(id => isPrinterGroup(deviceGroups[id]));
    if (printerGroupIds.length > 0) {
        Object.keys(deviceGroups).forEach(childId => {
            const parentId = deviceRegistry.find(d => d.id === childId)?.via_device_id;
            if (!parentId || parentId === childId || !printerGroupIds.includes(parentId)) return;
            deviceGroups[parentId].push(...deviceGroups[childId]);
            delete deviceGroups[childId];
            childDeviceIds[parentId] = [...(childDeviceIds[parentId] || []), childId];
        });
    }

    const resultDevices = [];

    // 2. Process each physical device group
    Object.keys(deviceGroups).forEach(deviceId => {
        const deviceEntities = deviceGroups[deviceId];
        const haDevice = deviceRegistry.find(d => d.id === deviceId);

        // Single-entity groups — add as standalone only, no composite needed
        if (deviceEntities.length < 2) {
            const mapped = mapHassToHomey(deviceEntities[0], entityToArea[deviceEntities[0].entity_id]);
            if (mapped) {
                const product = productInfoOf(haDevice);
                if (product) mapped.product = product;
                resultDevices.push(mapped);
            }
            return;
        }

        // --- Determine the "primary" entity (highest-priority domain) ---
        const sorted = [...deviceEntities].sort((a, b) => {
            const da = a.entity_id.split('.')[0];
            const db = b.entity_id.split('.')[0];
            return (DOMAIN_PRIORITY[db] ?? 0) - (DOMAIN_PRIORITY[da] ?? 0);
        });
        const primaryEntity = sorted[0];
        const primaryDomain = primaryEntity.entity_id.split('.')[0];
        const primaryPriority = DOMAIN_PRIORITY[primaryDomain] ?? 0;

        // --- Postal (Posten) detection ---
        // Must run BEFORE the priority guard since all posten entities are sensors (priority 2)
        const isPostal = deviceEntities.some(e =>
            e.attributes?.integration === 'posten' &&
            ['sensor', 'binary_sensor'].includes(e.entity_id.split('.')[0])
        );

        // --- Elbil-deteksjon ---
        // Må også kjøres FØR sperren: Hyundai Kona via pleos_vehicle_data har KUN sensorer,
        // binærsensorer og device_tracker (prioritet ≤ 2) og ville ellers aldri blitt composite.
        const isVehicleGroup = isVehicleEntities(deviceEntities, haDevice);

        // Determine whether a composite will be created for this group
        const willCreateComposite = primaryPriority >= 4 || isPostal || isVehicleGroup;
        const product = productInfoOf(haDevice);

        // Always expose individual entities so existing tiles still work.
        // Mark them as part of a composite so the "Add Tile" picker can hide duplicates.
        deviceEntities.forEach(entity => {
            const mapped = mapHassToHomey(entity, entityToArea[entity.entity_id]);
            if (mapped) {
                if (willCreateComposite) mapped._inComposite = true;
                if (product) mapped.product = product;
                resultDevices.push(mapped);
            }
        });

        // Skip if the highest-priority entity is purely auxiliary (sensor-only devices),
        // unless it's a known sensor-only composite type like postal.
        if (!willCreateComposite) return;

        // --- Smart plug appliance detection (dishwasher, tumble dryer, ...) ---
        // Must run BEFORE washer detection: 'dishwasher' contains 'washer' and
        // 'oppvaskmaskin' contains 'vaskemaskin', so these would otherwise be
        // misdetected as washing machines.
        const isAppliance = deviceEntities.some(e =>
            isApplianceEntity(e.entity_id, e.attributes.friendly_name)
        );

        // --- Washer detection (special composite type) ---
        // NOTE: Do NOT match on 'laundry' alone — room names like 'laundry_room' cause false positives
        const isWasher = !isAppliance && primaryDomain !== 'water_heater' && deviceEntities.some(e =>
            e.entity_id.includes('washer') ||
            (e.attributes.friendly_name && (
                e.attributes.friendly_name.toLowerCase().includes('washer') ||
                e.attributes.friendly_name.toLowerCase().includes('vaskemaskin')
            ))
        );

        // Strømstyring-enheten har entiteter som global_load_manager_outdoor_car_charger_state:
        // de inneholder enhetsnavnene den styrer, men er verken lader eller bereder
        const isLoadManager = deviceEntities.some(e => (e.entity_id.split('.')[1] || '').startsWith('global_load_manager_'));

        // --- Water heater detection ---
        // Matches devices whose entities all contain 'water_heater' in the object_id,
        // even when no formal water_heater domain entity exists (e.g. NIBE, Ariston integrations)
        const isWaterHeater = !isWasher && (
            primaryDomain === 'water_heater' ||
            deviceEntities.every(e => e.entity_id.split('.')[1]?.includes('water_heater'))
        ) && !isLoadManager;

        // --- EV charger detection ---
        // Matches devices where at least one entity contains 'car_charger' or 'ev_charger' in the object_id
        const isEVCharger = !isWasher && !isWaterHeater && !isLoadManager && deviceEntities.some(e => {
            const obj = e.entity_id.split('.')[1] || '';
            return obj.includes('car_charger') || obj.includes('ev_charger');
        });

        // --- Irrigation valve detection (SONOFF SWV-ZF2 via Zigbee2MQTT) ---
        // Kjennetegn: sensor.*_irrigation_schedule_status_N (per kanal)
        const isIrrigation = !isWasher && !isWaterHeater && !isEVCharger && deviceEntities.some(e =>
            (e.entity_id.split('.')[1] || '').includes('irrigation_schedule_status')
        );

        // --- Duftspreder (Rituals Perfume Genie via rituals_perfume_genie) ---
        // Kjennetegn: number.*_perfume_amount (duftstyrke). Primærdomenet er switch, så uten
        // egen type ble den en vanlig bryterflis uten duftnavn og styrke.
        const isDiffuser = !isWasher && !isWaterHeater && !isEVCharger && !isIrrigation && deviceEntities.some(e =>
            e.entity_id.startsWith('number.') && (e.entity_id.split('.')[1] || '').endsWith('_perfume_amount')
        );

        // --- Airfryer (tuya_local) ---
        // Kjennetegn: number.*_cooking_time + number.*_temperature. Primærdomenet er switch, så
        // uten egen type ble den en bryterflis der bryterne overskrev hverandre som `onoff`.
        const hasNumber = (suffix) => deviceEntities.some(e =>
            e.entity_id.startsWith('number.') && (e.entity_id.split('.')[1] || '').endsWith(suffix));
        const isAirfryer = !isAppliance && !isWasher && !isWaterHeater && !isEVCharger && !isIrrigation && !isDiffuser &&
            hasNumber('_cooking_time') && hasNumber('_temperature');

        // --- Kattemater og kattefontene (Cleverio PF100 / PW100 via tuya_local) ---
        // Kjennetegn: number.*_manual_feed, og sensor.*_water_level + *_filter_life. Begge har
        // et indikatorlys, og uten egne typer ble materen en lampe (primærdomene light) og
        // fontenen en bryter. Vises samlet i katteflisen (PetTile).
        const hasSensor = (suffix) => deviceEntities.some(e =>
            e.entity_id.startsWith('sensor.') && (e.entity_id.split('.')[1] || '').endsWith(suffix));
        const isPetFeeder = !isAppliance && !isWasher && !isWaterHeater && !isEVCharger && !isIrrigation && !isDiffuser && !isAirfryer &&
            hasNumber('_manual_feed');
        const isPetFountain = !isAppliance && !isWasher && !isWaterHeater && !isEVCharger && !isIrrigation && !isDiffuser && !isAirfryer && !isPetFeeder &&
            hasSensor('_water_level') && hasSensor('_filter_life');
        // Stabil nøkkel for flisens innstillinger: mate-tallet / pumpebryteren (primærdomenet
        // er indikatorlyset for begge)
        const petKeyEntity = isPetFeeder
            ? deviceEntities.find(e => e.entity_id.startsWith('number.') && e.entity_id.endsWith('_manual_feed'))
            : isPetFountain ? deviceEntities.find(e => e.entity_id.startsWith('switch.')) : null;

        // --- Ventilasjon / vifte (Arida Venti 160 via tuya_local) ---
        // Kjennetegn: enheten har en fan-entitet. Må kjøres FØR den generiske klima-grenen:
        // ventilatoren har også climate.*_free_cooling (prioritet 10), og ble ellers en
        // termostat som klimasiden viste under Varmegulv. Climate-entiteten brukes ikke.
        const fanEntity = deviceEntities.find(e => e.entity_id.startsWith('fan.'));
        const isVentilation = !isAppliance && !isWasher && !isWaterHeater && !isEVCharger && !isIrrigation && !isDiffuser && !!fanEntity;

        // --- Elbil-deteksjon (Tesla/Teslemetry, generisk for andre bilintegrasjoner) ---
        // Må kjøres FØR den generiske klima-grenen: Teslaen har to climate-entiteter og ville
        // ellers blitt en 'climate'-composite (og dukket opp som varmepumpe på Klimasiden).
        // Generisk kjennetegn: posisjon (device_tracker) + batterisensor + lade-entitet.
        // --- 3D-printer (Bambu Lab) ---
        // Må kjøres FØR den generiske grenen: primærdomenet er `light` (kammerlyset), så
        // printeren ville ellers blitt en lampe kalt «3D-printer» i lyspanelet.
        const isPrinter3d = !isAppliance && !isWasher && !isWaterHeater && !isEVCharger && !isIrrigation &&
            isPrinterGroup(deviceEntities);

        const isVehicle = !isAppliance && !isWasher && !isWaterHeater && !isEVCharger && !isIrrigation && !isPrinter3d && isVehicleGroup;

        // --- Build the composite ---
        const compositeId = `composite:${deviceId}`;
        const areaKey = entityToArea[primaryEntity.entity_id];
        const deviceName = haDevice
            ? (haDevice.name_by_user || haDevice.name)
            : (primaryEntity.attributes.friendly_name || primaryDomain);

        // Also match if any entity in the group has vacuum/lawn_mower domain
        // (handles cases where the main entity wasn't in entityToDevice but was merged by prefix-matching)
        const isVacuum = !isAppliance && !isWasher && !isWaterHeater && !isEVCharger && !isPostal && !isVehicle &&
            (primaryDomain === 'vacuum' || deviceEntities.some(e => e.entity_id.split('.')[0] === 'vacuum'));
        const isLawnMower = !isAppliance && !isWasher && !isWaterHeater && !isEVCharger && !isPostal && !isVacuum && !isVehicle &&
            (primaryDomain === 'lawn_mower' || deviceEntities.some(e => e.entity_id.split('.')[0] === 'lawn_mower'));

        // Appliance kind (drives default name/icon in the tile)
        const applianceKind = !isAppliance ? null :
            deviceEntities.some(e => (e.entity_id.split('.')[1] || '').includes('dishwasher') ||
                (e.attributes.friendly_name || '').toLowerCase().includes('oppvask')) ? 'dishwasher' : 'dryer';

        let composite = {
            id: compositeId,
            name: isPostal ? 'Post' : isAppliance ? (applianceKind === 'dishwasher' ? 'Oppvaskmaskin' : 'Tørketrommel') : deviceName,
            class: isPetFeeder ? 'pet_feeder' : isPetFountain ? 'pet_fountain' : isVentilation ? 'fan' : isPrinter3d ? 'printer' : isAppliance ? 'socket' : isWasher ? 'vacuum' : isEVCharger ? 'socket' : isPostal ? 'sensor' : isIrrigation ? 'irrigation' : isAirfryer ? 'airfryer' : isDiffuser ? 'diffuser' : isVehicle ? 'car' : isVacuum ? 'vacuum' : isLawnMower ? 'lawn_mower' : (DOMAIN_TO_CLASS[primaryDomain] ?? primaryDomain),
            capabilities: isPetFeeder ? ['homey_pet_feeder'] : isPetFountain ? ['homey_pet_fountain'] : isVentilation ? ['homey_ventilation'] : isPrinter3d ? ['homey_3d_printer'] : isAppliance ? ['smart_plug_appliance'] : isWasher ? ['laundry'] : isWaterHeater ? ['homey_water_heater'] : isEVCharger ? ['homey_ev_charger'] : isPostal ? ['posten_sensor'] : isIrrigation ? ['homey_irrigation'] : isAirfryer ? ['homey_airfryer'] : isDiffuser ? ['homey_diffuser'] : isVehicle ? ['homey_vehicle'] : isVacuum ? ['homey_vacuum'] : isLawnMower ? ['homey_lawn_mower'] : [],
            capabilitiesObj: {},
            capabilitiesOptions: {},
            ui: { components: [] },
            lucideIconName: isPetFeeder ? 'cat' : isPetFountain ? 'droplets' : isVentilation ? 'fan' : isPrinter3d ? 'printer' : isAppliance ? 'utensils' : isWasher ? 'washing-machine' : isEVCharger ? 'zap' : isPostal ? 'mail' : isIrrigation ? 'droplets' : isAirfryer ? 'airfryer' : isDiffuser ? 'diffuser' : isVehicle ? 'car' : isVacuum ? 'disc-2' : isLawnMower ? 'scissors' : primaryDomain,
            LucideIcon: isPetFeeder ? Cat : isPetFountain ? Droplets : isVentilation ? FanIcon : isPrinter3d ? Printer : isAppliance ? Utensils : isWasher ? WashingMachine : isEVCharger ? Zap : isPostal ? Mail : isIrrigation ? Droplets : isAirfryer ? AirfryerIcon : isDiffuser ? DiffuserIcon : isVehicle ? Car : isVacuum ? Disc2 : isLawnMower ? Scissors : (iconMap[primaryDomain] ?? HelpCircle),
            zoneName: areaKey || '',
            hubType: 'hass',
            isHA: true,
            // Stabile nøkler for selvhelbredende oppslag (resolveTileDevice):
            // entity-ID-er overlever at HA gir enheten ny device registry-UUID.
            entityIds: deviceEntities.map(e => e.entity_id),
            // Ventilasjon: fan-entiteten er nøkkelen (primærdomenet er climate, som ikke brukes)
            primaryEntityId: petKeyEntity ? petKeyEntity.entity_id : isVentilation ? fanEntity.entity_id : primaryEntity.entity_id,
            ...(product ? { product } : {}),
            settings: {
                isComposite: true,
                haDeviceId: deviceId,
                compositeType: isPetFeeder ? 'pet_feeder' : isPetFountain ? 'pet_fountain' : isVentilation ? 'ventilation' : isPrinter3d ? 'printer_3d' : isAppliance ? 'appliance' : isWasher ? 'washer' : isWaterHeater ? 'water_heater' : isEVCharger ? 'ev_charger' : isPostal ? 'postal' : isIrrigation ? 'irrigation' : isAirfryer ? 'airfryer' : isDiffuser ? 'diffuser' : isVehicle ? 'vehicle' : isVacuum ? 'vacuum' : isLawnMower ? 'lawn_mower' : primaryDomain,
                ...(isAppliance ? { applianceKind } : {}),
                // 3D-printer: AMS/ekstern spole er innfoldede barn — HomeyContext ruter deres
                // state_changed hit via haDeviceIds (haDeviceId alene matcher bare printeren)
                ...(isPrinter3d ? {
                    haDeviceIds: [deviceId, ...(childDeviceIds[deviceId] || [])],
                    printerMake: haDevice?.manufacturer || '',
                    printerModel: haDevice?.model || '',
                } : {}),
                // Produsent/modell fra device registry (vises i bil-kortet på billader-flisen)
                ...(isVehicle ? { vehicleMake: haDevice?.manufacturer || '', vehicleModel: haDevice?.model || '' } : {}),
            }
        };

        // Merge all entity capabilities into the composite
        deviceEntities.forEach(e => {
            composite = applyEntityUpdateToDevice(composite, e);

            // Track interactive entities as UI components
            const domain = e.entity_id.split('.')[0];
            if (['button', 'switch', 'input_boolean', 'select', 'input_select', 'number', 'input_number'].includes(domain)) {
                composite.ui.components.push({
                    id: `cap:${e.entity_id}`,
                    capability: domain === 'button' ? 'button' : domain,
                    entity_id: e.entity_id,
                    title: e.attributes.friendly_name || e.entity_id
                });
            }
        });

        resultDevices.push(composite);
    });

    // 3. Add standalone entities (not linked to any HA physical device)

    // Detect postal (Posten) entities — integration='posten', sensor/binary_sensor domains only
    const postalEntities = standaloneEntities.filter(e =>
        e.attributes?.integration === 'posten' &&
        ['sensor', 'binary_sensor'].includes(e.entity_id.split('.')[0])
    );
    const postalEntityIds = new Set(postalEntities.map(e => e.entity_id));

    // First, detect waste collection fraction sensors and group them into virtual composites.
    const wasteEntities = standaloneEntities.filter(e =>
        e.attributes?.fraction_name != null && !postalEntityIds.has(e.entity_id)
    );
    const summaryEntities = standaloneEntities.filter(e =>
        e.attributes?.days_until !== undefined &&
        e.attributes?.next_collection_date !== undefined &&
        e.attributes?.fraction_name == null &&
        !postalEntityIds.has(e.entity_id)
    );
    const otherStandalone = standaloneEntities.filter(e =>
        e.attributes?.fraction_name == null &&
        !(e.attributes?.days_until !== undefined && e.attributes?.next_collection_date !== undefined) &&
        !postalEntityIds.has(e.entity_id)
    );

    if (wasteEntities.length > 0) {
        // Group fraction sensors by common entity_id prefix
        // e.g. sensor.global_waste_collection_food → prefix "global_waste_collection"
        // Strategy: find longest prefix shared by all waste entities in this batch.
        // Simple approach: strip the last underscore-segment from each entity's object_id,
        // then group by that key. Works even for multi-segment suffixes like "glass_metal"
        // by using fraction_name uniqueness instead of suffix stripping.
        const prefixGroups = {};
        wasteEntities.forEach(e => {
            const obj = e.entity_id.split('.')[1] || '';
            // Build prefix key: object_id without the last segment (after last underscore)
            // This gives "global_waste_collection" for "global_waste_collection_food"
            // and "global_waste_collection_glass" for "global_waste_collection_glass_metal"
            // – not ideal; instead, we match fraction entities to summary sensors by prefix.
            // Use a broader key: everything up to the 3rd underscore segment as a stable prefix.
            const parts = obj.split('_');
            // Find the last segment where prefix still appears across all entities:
            // fallback to everything before the last 2 parts if entity has 4+ parts,
            // otherwise use everything before the last part.
            const prefixParts = parts.length >= 4 ? parts.slice(0, -1) : parts.slice(0, -1);
            // We need a stable key even for "glass_metal". Since all fraction sensors
            // share the same integration prefix, find the best common prefix by checking
            // which summary entity_id starts with each candidate prefix.
            // Simple heuristic: use all parts except the last one as groupKey.
            // This gives "global_waste_collection_glass" for "glass_metal" – still unique enough.
            const groupKey = prefixParts.join('_');
            if (!prefixGroups[groupKey]) prefixGroups[groupKey] = [];
            prefixGroups[groupKey].push(e);
        });

        // Consolidate: if multiple prefix groups exist, merge them into one per "root prefix".
        // The root prefix is everything before the last waste-type segment.
        // For simplicity, just merge all waste entities into one composite unless they
        // clearly belong to different integrations (different first 3 segments).
        const rootGroups = {};
        Object.entries(prefixGroups).forEach(([key, ents]) => {
            // Root = first three underscore-segments (e.g. "global_waste_collection")
            const rootKey = key.split('_').slice(0, 3).join('_');
            if (!rootGroups[rootKey]) rootGroups[rootKey] = [];
            rootGroups[rootKey].push(...ents);
        });

        Object.entries(rootGroups).forEach(([rootPrefix, fractionEntities]) => {
            // Find matching summary sensor (has days_until + next_collection_date)
            const matchingSummary = summaryEntities.find(e =>
                e.entity_id.split('.')[1]?.startsWith(rootPrefix)
            );

            const firstEntity = fractionEntities[0];
            const areaKey = entityToArea[firstEntity.entity_id] || '';

            let wasteComposite = {
                id: `composite:waste:${rootPrefix}`,
                name: 'Renovasjon',
                class: 'sensor',
                capabilities: ['waste_collection'],
                capabilitiesObj: {},
                capabilitiesOptions: {},
                ui: { components: [] },
                lucideIconName: 'trash',
                LucideIcon: Trash2,
                zoneName: areaKey,
                hubType: 'hass',
                isHA: true,
                settings: {
                    isComposite: true,
                    compositeType: 'waste_collection',
                    haPrefix: rootPrefix,
                }
            };

            // Apply each fraction entity
            fractionEntities.forEach(e => {
                wasteComposite = applyEntityUpdateToDevice(wasteComposite, e);
            });

            // Apply summary sensor if found
            if (matchingSummary) {
                wasteComposite = applyEntityUpdateToDevice(wasteComposite, matchingSummary);
            }

            resultDevices.push(wasteComposite);

            // Also add individual fraction entities as standalone sensors
            fractionEntities.forEach(e => {
                const mapped = mapHassToHomey(e, entityToArea[e.entity_id]);
                if (mapped) resultDevices.push(mapped);
            });
            if (matchingSummary) {
                const mapped = mapHassToHomey(matchingSummary, entityToArea[matchingSummary.entity_id]);
                if (mapped) resultDevices.push(mapped);
            }
        });

        // Summary entities not matched to any fraction group → add as standalone
        summaryEntities.forEach(e => {
            const alreadyHandled = Object.keys(rootGroups).some(rp =>
                e.entity_id.split('.')[1]?.startsWith(rp)
            );
            if (!alreadyHandled) {
                const mapped = mapHassToHomey(e, entityToArea[e.entity_id]);
                if (mapped) resultDevices.push(mapped);
            }
        });
    } else {
        // No waste entities – add summary sensors as regular standalone
        summaryEntities.forEach(e => {
            const mapped = mapHassToHomey(e, entityToArea[e.entity_id]);
            if (mapped) resultDevices.push(mapped);
        });
    }

    // 3b. Group postal entities into one virtual composite per integration prefix
    if (postalEntities.length > 0) {
        // Group by the shared prefix of the object_id.
        // For "global_posten_next" and "global_posten_calendar" the prefix is "global_posten".
        // Strategy: find the shortest object_id among all postal entities – that is the prefix.
        const prefixGroups = {};
        postalEntities.forEach(e => {
            const obj = e.entity_id.split('.')[1] || '';
            // Use first two underscore-segments as the stable prefix key ("global_posten")
            const prefixKey = obj.split('_').slice(0, 2).join('_');
            if (!prefixGroups[prefixKey]) prefixGroups[prefixKey] = [];
            prefixGroups[prefixKey].push(e);
        });

        Object.entries(prefixGroups).forEach(([prefix, entities]) => {
            const firstEntity = entities[0];
            const areaKey = entityToArea[firstEntity.entity_id] || '';

            let postalComposite = {
                id: `composite:postal:${prefix}`,
                name: 'Post',
                class: 'sensor',
                capabilities: ['posten_sensor'],
                capabilitiesObj: {},
                capabilitiesOptions: {},
                ui: { components: [] },
                lucideIconName: 'mail',
                LucideIcon: Mail,
                zoneName: areaKey,
                hubType: 'hass',
                isHA: true,
                // Ingen registry-enhet, men integrasjonen er kjent → merkelogo (brand:posten)
                product: { manufacturer: '', model: '', modelId: '', integration: 'posten', haName: 'Posten' },
                settings: {
                    isComposite: true,
                    compositeType: 'postal',
                    haPrefix: prefix,
                }
            };

            entities.forEach(e => {
                postalComposite = applyEntityUpdateToDevice(postalComposite, e);
            });

            resultDevices.push(postalComposite);

            // Also add individual entities as standalone (for existing tiles)
            entities.forEach(e => {
                const mapped = mapHassToHomey(e, entityToArea[e.entity_id]);
                if (mapped) resultDevices.push(mapped);
            });
        });
    }

    otherStandalone.forEach(entity => {
        const mapped = mapHassToHomey(entity, entityToArea[entity.entity_id]);
        if (mapped) resultDevices.push(mapped);
    });

    return resultDevices;
};
