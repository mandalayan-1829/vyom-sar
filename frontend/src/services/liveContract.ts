import type { RealtimeEventEnvelope, RealtimeEventType, SarSnapshot } from '../types';

/**
 * Runtime validation for data received from a live backend.
 *
 * The backend is developed separately. These checks protect the UI from malformed
 * data and keep live mode separate from simulated data. They validate the shape
 * of the frontend contract only. They do not prove that a backend is correct or
 * that its values are measured.
 */

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string };

export const REALTIME_EVENT_TYPES: readonly RealtimeEventType[] = [
  'distress.detected',
  'signal.confirmed',
  'position.observation',
  'vessel.tracking.updated',
  'drift.forecast.updated',
  'rescue.mission.updated',
  'rescue.asset.updated',
  'energy.battery.telemetry',
  'energy.policy.changed',
  'system.notification',
];

const EVENT_TYPE_SET = new Set<string>(REALTIME_EVENT_TYPES);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isIsoTimestamp(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && Number.isFinite(Date.parse(value));
}

function fail(path: string, message: string): { ok: false; error: string } {
  return { ok: false, error: `${path} ${message}` };
}

function checkGeoPoint(value: unknown, path: string): string | null {
  if (!isRecord(value)) return `${path} must be an object with lat and lon.`;
  if (!isFiniteNumber(value.lat) || value.lat < -90 || value.lat > 90) return `${path}.lat must be a number from -90 to 90.`;
  if (!isFiniteNumber(value.lon) || value.lon < -180 || value.lon > 180) return `${path}.lon must be a number from -180 to 180.`;
  return null;
}

function checkArray(value: unknown, path: string): string | null {
  return Array.isArray(value) ? null : `${path} must be an array.`;
}

function checkRecord(value: unknown, path: string): string | null {
  return isRecord(value) ? null : `${path} must be an object.`;
}

function checkString(value: unknown, path: string, allowEmpty = false): string | null {
  if (typeof value !== 'string') return `${path} must be a string.`;
  if (!allowEmpty && value.trim().length === 0) return `${path} must not be empty.`;
  return null;
}

function checkNumber(
  value: unknown,
  path: string,
  options: { min?: number; max?: number; integer?: boolean } = {},
): string | null {
  if (!isFiniteNumber(value)) return `${path} must be a finite number.`;
  if (options.integer && !Number.isInteger(value)) return `${path} must be an integer.`;
  if (options.min !== undefined && value < options.min) return `${path} must be at least ${options.min}.`;
  if (options.max !== undefined && value > options.max) return `${path} must be at most ${options.max}.`;
  return null;
}

function checkEnum(value: unknown, path: string, allowed: readonly string[]): string | null {
  if (typeof value !== 'string' || !allowed.includes(value)) {
    return `${path} must be one of: ${allowed.join(', ')}.`;
  }
  return null;
}

function checkTimestamp(value: unknown, path: string): string | null {
  return isIsoTimestamp(value) ? null : `${path} must be a UTC ISO-8601 timestamp string.`;
}

function firstError(errors: Array<string | null>): string | null {
  return errors.find((e): e is string => Boolean(e)) ?? null;
}

function validateStringArray(value: unknown, path: string): string | null {
  const arrErr = checkArray(value, path);
  if (arrErr) return arrErr;
  for (const [i, item] of (value as unknown[]).entries()) {
    const err = checkString(item, `${path}[${i}]`, true);
    if (err) return err;
  }
  return null;
}

/**
 * Validate a full SarSnapshot object.
 * Optional Phase 4 `energy` and per-beacon series are validated when present.
 */
export function validateSnapshot(raw: unknown): ValidationResult<SarSnapshot> {
  if (!isRecord(raw)) return fail('snapshot', 'must be a JSON object.');
  const snap = raw;
  const errors: Array<string | null> = [];
  const push = (err: string | null) => {
    if (err) errors.push(err);
  };

  push(checkTimestamp(snap.generatedAt, 'generatedAt'));
  push(checkNumber(snap.tick, 'tick', { min: 0, integer: true }));

  push(checkRecord(snap.scenario, 'scenario'));
  if (isRecord(snap.scenario)) {
    push(checkString(snap.scenario.name, 'scenario.name'));
    push(checkString(snap.scenario.description, 'scenario.description', true));
    push(checkString(snap.scenario.region, 'scenario.region', true));
  }

  push(checkRecord(snap.environment, 'environment'));
  if (isRecord(snap.environment)) {
    push(checkTimestamp(snap.environment.observedAt, 'environment.observedAt'));
    push(checkRecord(snap.environment.wind, 'environment.wind'));
    if (isRecord(snap.environment.wind)) {
      push(checkNumber(snap.environment.wind.speedKnots, 'environment.wind.speedKnots', { min: 0 }));
      push(checkNumber(snap.environment.wind.fromDirectionDeg, 'environment.wind.fromDirectionDeg', { min: 0, max: 360 }));
    }
    push(checkRecord(snap.environment.current, 'environment.current'));
    if (isRecord(snap.environment.current)) {
      push(checkNumber(snap.environment.current.speedKnots, 'environment.current.speedKnots', { min: 0 }));
      push(checkNumber(snap.environment.current.toDirectionDeg, 'environment.current.toDirectionDeg', { min: 0, max: 360 }));
    }
  }

  const requiredArrays = [
    'vessels',
    'beacons',
    'distressSignals',
    'driftPredictions',
    'missions',
    'rescueAssets',
    'rfHistory',
    'observations',
    'waveform',
    'decodedMessages',
    'events',
    'notifications',
  ] as const;
  for (const key of requiredArrays) push(checkArray(snap[key], key));

  push(checkRecord(snap.receiver, 'receiver'));
  if (isRecord(snap.receiver)) {
    push(checkString(snap.receiver.stationId, 'receiver.stationId'));
    push(checkEnum(snap.receiver.status, 'receiver.status', ['online', 'degraded', 'offline']));
    push(checkTimestamp(snap.receiver.lastSync, 'receiver.lastSync'));
  }

  push(checkRecord(snap.power, 'power'));
  if (isRecord(snap.power)) {
    push(checkString(snap.power.beaconId, 'power.beaconId'));
    push(checkNumber(snap.power.batteryPercent, 'power.batteryPercent', { min: 0, max: 100 }));
    push(checkNumber(snap.power.capacityMah, 'power.capacityMah', { min: 0 }));
  }

  if (!errors.length && Array.isArray(snap.vessels)) {
    (snap.vessels as unknown[]).forEach((item, i) => {
      const p = `vessels[${i}]`;
      if (!isRecord(item)) {
        push(`${p} must be an object.`);
        return;
      }
      push(checkString(item.id, `${p}.id`));
      push(checkString(item.name, `${p}.name`));
      push(checkString(item.status, `${p}.status`));
      if (isRecord(item.lastKnownPosition)) {
        push(checkGeoPoint(item.lastKnownPosition, `${p}.lastKnownPosition`));
        push(checkNumber(item.lastKnownPosition.accuracyKm, `${p}.lastKnownPosition.accuracyKm`, { min: 0 }));
      } else {
        push(`${p}.lastKnownPosition must be an object with lat and lon.`);
      }
    });
  }

  if (!errors.length && Array.isArray(snap.beacons)) {
    (snap.beacons as unknown[]).forEach((item, i) => {
      const p = `beacons[${i}]`;
      if (!isRecord(item)) {
        push(`${p} must be an object.`);
        return;
      }
      push(checkString(item.id, `${p}.id`));
      push(checkString(item.shortId, `${p}.shortId`));
      push(checkString(item.status, `${p}.status`));
      push(checkString(item.mode, `${p}.mode`));
      push(checkNumber(item.batteryPercent, `${p}.batteryPercent`, { min: 0, max: 100 }));
      push(checkNumber(item.frequencyMhz, `${p}.frequencyMhz`, { min: 0 }));
      push(checkTimestamp(item.lastTransmission, `${p}.lastTransmission`));
      push(checkNumber(item.nextTransmissionSec, `${p}.nextTransmissionSec`, { min: 0 }));
    });
  }

  if (!errors.length && Array.isArray(snap.distressSignals)) {
    (snap.distressSignals as unknown[]).forEach((item, i) => {
      const p = `distressSignals[${i}]`;
      if (!isRecord(item)) {
        push(`${p} must be an object.`);
        return;
      }
      push(checkString(item.id, `${p}.id`));
      push(checkString(item.beaconId, `${p}.beaconId`));
      push(checkTimestamp(item.receivedAt, `${p}.receivedAt`));
      push(checkEnum(item.status, `${p}.status`, ['confirmed', 'unverified', 'false-alarm']));
      push(checkEnum(item.severity, `${p}.severity`, ['critical', 'high', 'medium', 'low', 'warning', 'info', 'success']));
      push(checkString(item.summary, `${p}.summary`, true));
    });
  }

  if (!errors.length && Array.isArray(snap.driftPredictions)) {
    (snap.driftPredictions as unknown[]).forEach((item, i) => {
      const p = `driftPredictions[${i}]`;
      if (!isRecord(item)) {
        push(`${p} must be an object.`);
        return;
      }
      push(checkString(item.vesselId, `${p}.vesselId`));
      push(checkString(item.beaconId, `${p}.beaconId`));
      push(checkTimestamp(item.generatedAt, `${p}.generatedAt`));
      const pointsErr = checkArray(item.points, `${p}.points`);
      if (pointsErr) {
        push(pointsErr);
        return;
      }
      (item.points as unknown[]).forEach((point, j) => {
        const pp = `${p}.points[${j}]`;
        if (!isRecord(point)) {
          push(`${pp} must be an object.`);
          return;
        }
        push(checkNumber(point.hours, `${pp}.hours`, { min: 0 }));
        push(checkTimestamp(point.eta, `${pp}.eta`));
        push(checkGeoPoint(point.position, `${pp}.position`));
        push(checkNumber(point.uncertaintyKm, `${pp}.uncertaintyKm`, { min: 0 }));
      });
    });
  }

  if (!errors.length && Array.isArray(snap.missions)) {
    (snap.missions as unknown[]).forEach((item, i) => {
      const p = `missions[${i}]`;
      if (!isRecord(item)) {
        push(`${p} must be an object.`);
        return;
      }
      push(checkString(item.id, `${p}.id`));
      push(checkString(item.code, `${p}.code`));
      push(checkString(item.vesselId, `${p}.vesselId`));
      push(checkString(item.signalId, `${p}.signalId`));
      push(checkString(item.status, `${p}.status`));
      push(checkTimestamp(item.openedAt, `${p}.openedAt`));
      push(checkArray(item.assets, `${p}.assets`));
      push(checkArray(item.timeline, `${p}.timeline`));
    });
  }

  if (!errors.length && Array.isArray(snap.rescueAssets)) {
    (snap.rescueAssets as unknown[]).forEach((item, i) => {
      const p = `rescueAssets[${i}]`;
      if (!isRecord(item)) {
        push(`${p} must be an object.`);
        return;
      }
      push(checkString(item.id, `${p}.id`));
      push(checkString(item.name, `${p}.name`));
      push(checkString(item.status, `${p}.status`));
      push(checkString(item.availability, `${p}.availability`));
      push(checkGeoPoint(item.position, `${p}.position`));
      push(checkNumber(item.maxRangeKm, `${p}.maxRangeKm`, { min: 0 }));
    });
  }

  if (!errors.length && Array.isArray(snap.rfHistory)) {
    (snap.rfHistory as unknown[]).forEach((item, i) => {
      const p = `rfHistory[${i}]`;
      if (!isRecord(item)) {
        push(`${p} must be an object.`);
        return;
      }
      push(checkString(item.id, `${p}.id`));
      push(checkTimestamp(item.timestamp, `${p}.timestamp`));
      push(checkString(item.beaconId, `${p}.beaconId`));
      push(checkNumber(item.rssiDbm, `${p}.rssiDbm`));
      push(checkNumber(item.snrDb, `${p}.snrDb`));
      push(checkEnum(item.status, `${p}.status`, ['decoded', 'partial', 'crc-error']));
    });
  }

  if (!errors.length && Array.isArray(snap.observations)) {
    (snap.observations as unknown[]).forEach((item, i) => {
      const p = `observations[${i}]`;
      if (!isRecord(item)) {
        push(`${p} must be an object.`);
        return;
      }
      push(checkString(item.id, `${p}.id`));
      push(checkTimestamp(item.timestamp, `${p}.timestamp`));
      push(checkString(item.beaconId, `${p}.beaconId`));
      if (item.vesselId !== null) push(checkString(item.vesselId, `${p}.vesselId`));
      push(checkGeoPoint(item, p));
      push(checkNumber(item.accuracyKm, `${p}.accuracyKm`, { min: 0 }));
      push(checkString(item.source, `${p}.source`, true));
    });
  }

  if (!errors.length && Array.isArray(snap.events)) {
    (snap.events as unknown[]).forEach((item, i) => {
      const p = `events[${i}]`;
      if (!isRecord(item)) {
        push(`${p} must be an object.`);
        return;
      }
      push(checkString(item.id, `${p}.id`));
      push(checkTimestamp(item.timestamp, `${p}.timestamp`));
      push(checkString(item.category, `${p}.category`));
      push(checkString(item.message, `${p}.message`));
    });
  }

  if (!errors.length && Array.isArray(snap.notifications)) {
    (snap.notifications as unknown[]).forEach((item, i) => {
      const p = `notifications[${i}]`;
      if (!isRecord(item)) {
        push(`${p} must be an object.`);
        return;
      }
      push(checkString(item.id, `${p}.id`));
      push(checkTimestamp(item.timestamp, `${p}.timestamp`));
      push(checkString(item.title, `${p}.title`));
      push(checkString(item.body, `${p}.body`, true));
    });
  }

  if (!errors.length && Array.isArray(snap.waveform)) {
    push(validateStringArray([], 'waveform'));
    for (const [i, value] of (snap.waveform as unknown[]).entries()) {
      push(checkNumber(value, `waveform[${i}]`));
    }
  }

  if (!errors.length && Array.isArray(snap.decodedMessages)) {
    (snap.decodedMessages as unknown[]).forEach((item, i) => {
      const p = `decodedMessages[${i}]`;
      if (!isRecord(item)) {
        push(`${p} must be an object.`);
        return;
      }
      push(checkString(item.field, `${p}.field`));
      push(checkString(item.value, `${p}.value`, true));
    });
  }

  if (!errors.length && snap.energy !== undefined) {
    push(checkRecord(snap.energy, 'energy'));
    if (isRecord(snap.energy)) {
      push(checkRecord(snap.energy.config, 'energy.config'));
      push(checkArray(snap.energy.states, 'energy.states'));
      push(checkRecord(snap.energy.comparison, 'energy.comparison'));
      if (Array.isArray(snap.energy.states)) {
        (snap.energy.states as unknown[]).forEach((item, i) => {
          const p = `energy.states[${i}]`;
          if (!isRecord(item)) {
            push(`${p} must be an object.`);
            return;
          }
          push(checkString(item.beaconId, `${p}.beaconId`));
          push(checkString(item.policy, `${p}.policy`));
          push(checkNumber(item.batteryPercent, `${p}.batteryPercent`, { min: 0, max: 100 }));
          push(checkNumber(item.remainingMah, `${p}.remainingMah`, { min: 0 }));
          push(checkNumber(item.transmissions, `${p}.transmissions`, { min: 0, integer: true }));
          push(checkNumber(item.observationsReceived, `${p}.observationsReceived`, { min: 0, integer: true }));
        });
      }
    }
  }

  const error = firstError(errors);
  if (error) return { ok: false, error };
  return { ok: true, value: raw as unknown as SarSnapshot };
}

/** Validate a proposed realtime event envelope. Unknown future event type strings are accepted. */
export function validateRealtimeEvent(raw: unknown): ValidationResult<RealtimeEventEnvelope> {
  if (!isRecord(raw)) return fail('event', 'must be a JSON object.');
  const errors: Array<string | null> = [];
  errors.push(checkString(raw.eventId, 'eventId'));
  const typeErr = checkString(raw.type, 'type');
  errors.push(typeErr);
  if (!typeErr && !EVENT_TYPE_SET.has(raw.type as string)) {
    // Forward-compatible: unknown event types are allowed by the validator and ignored by UI reducers.
  }
  errors.push(checkTimestamp(raw.timestamp, 'timestamp'));
  if (raw.sequence !== undefined) errors.push(checkNumber(raw.sequence, 'sequence', { min: 0, integer: true }));
  if (raw.source !== undefined) errors.push(checkString(raw.source, 'source', true));
  errors.push(checkRecord(raw.payload, 'payload'));
  const error = firstError(errors);
  if (error) return { ok: false, error };
  return { ok: true, value: raw as unknown as RealtimeEventEnvelope };
}

/** Validate an HTTP(S) REST base URL. Returns an error message or null. */
export function validateHttpUrl(value: string): string | null {
  const text = value.trim();
  if (!text) return 'REST API base URL is empty.';
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return `REST API base URL "${value}" is not a valid URL.`;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return `REST API base URL "${value}" must start with http:// or https://.`;
  }
  return null;
}

/** Validate a WS(S) WebSocket URL. Returns an error message or null. */
export function validateWsUrl(value: string): string | null {
  const text = value.trim();
  if (!text) return 'WebSocket URL is empty.';
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return `WebSocket URL "${value}" is not a valid URL.`;
  }
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
    return `WebSocket URL "${value}" must start with ws:// or wss://.`;
  }
  return null;
}
