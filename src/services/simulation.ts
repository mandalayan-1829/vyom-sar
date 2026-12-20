import type {
  AppSettings,
  Beacon,
  GeoPoint,
  RfObservation,
  SarSnapshot,
  SignalStrengthSample,
  SystemEvent,
  Vessel,
} from '../types';
import { distanceKm, kmPerDegLon, KM_PER_DEG_LAT, offsetPoint, toDeg, toRad } from '../utils/geo';
import { bearingDeg } from '../utils/geo';
import { buildPowerAnalytics, averageCurrentMa } from '../utils/power';

/**
 * Simulator tick.
 * Advances the synthetic scenario by `dtSec` seconds of simulated time.
 * Pure with respect to the previous snapshot: returns a new snapshot.
 */

const RSSI_TARGET: Record<string, number> = {
  'EPIRB-IND-04172': -103.8,
  'EPIRB-IND-07733': -116.6,
  'PLB-IND-11029': -91.7,
};
const SNR_TARGET: Record<string, number> = {
  'EPIRB-IND-04172': 9.8,
  'EPIRB-IND-07733': 2.6,
  'PLB-IND-11029': 14.1,
};

const MAX_EVENTS = 40;
const MAX_RF_HISTORY = 16;
const MAX_SERIES = 40;
const MAX_NOTIFICATIONS = 14;

export interface AdvanceOptions {
  /** Extra signal jitter in dB (from settings). */
  noiseDb?: number;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const round1 = (v: number) => Math.round(v * 10) / 10;

export function advanceSnapshot(prev: SarSnapshot, now: Date, dtSec = 2, options: AdvanceOptions = {}): SarSnapshot {
  const noise = options.noiseDb ?? 1;
  const jitter = (scale = 1) => (Math.random() * 2 - 1) * scale * noise;
  const iso = now.toISOString();
  const hours = dtSec / 3600;

  const newEvents: SystemEvent[] = [];
  const pushEvent = (e: Omit<SystemEvent, 'id' | 'timestamp'>) => {
    newEvents.push({ id: `ev-${now.getTime()}-${newEvents.length}`, timestamp: iso, ...e });
  };

  let rfHistory = prev.rfHistory;
  let rfStrengthSeries = prev.rfStrengthSeries;
  let packetsReceived = prev.receiver.packetsReceived;
  let packetsDecoded = prev.receiver.packetsDecoded;
  let packetsDropped = prev.receiver.packetsDropped;
  let burstCount = 0;

  /* ------------------------------ Beacons ----------------------------- */
  const beacons: Beacon[] = prev.beacons.map((b) => {
    const avgMa = averageCurrentMa(b.txIntervalSec, b.burstDurationMs);
    const batteryPercent = Math.max(0, b.batteryPercent - (avgMa * hours * 100) / b.batteryCapacityMah);
    let nextTransmissionSec = b.nextTransmissionSec - dtSec;
    let lastTransmission = b.lastTransmission;
    let signalStrengthDbm = b.signalStrengthDbm;
    let snrDb = b.snrDb;

    if (nextTransmissionSec <= 0) {
      nextTransmissionSec = b.txIntervalSec;
      lastTransmission = iso;
      burstCount += 1;

      const rssiTarget = RSSI_TARGET[b.id] ?? b.signalStrengthDbm;
      const snrTarget = SNR_TARGET[b.id] ?? b.snrDb;
      signalStrengthDbm = round1(clamp(rssiTarget + jitter(1.4), rssiTarget - 3.2, rssiTarget + 3.2));
      snrDb = round1(clamp(snrTarget + jitter(0.9), snrTarget - 2.2, snrTarget + 2.2));

      const roll = Math.random();
      let status: RfObservation['status'] = 'decoded';
      if (b.status === 'distress' && b.snrDb < 5) status = roll < 0.45 ? 'crc-error' : roll < 0.8 ? 'partial' : 'decoded';
      else if (roll < 0.08) status = 'partial';

      packetsReceived += 1;
      if (status === 'decoded') packetsDecoded += 1;
      if (status === 'crc-error') packetsDropped += 1;

      const observation: RfObservation = {
        id: `rf-${now.getTime()}-${b.shortId}`,
        timestamp: iso,
        beaconId: b.id,
        frequencyMhz: Math.round((b.frequencyMhz + (Math.random() - 0.5) * 0.0006) * 10000) / 10000,
        rssiDbm: signalStrengthDbm,
        snrDb,
        elevationDeg: round1(35 + Math.random() * 35),
        durationMs: b.burstDurationMs,
        frames: status === 'decoded' ? 2 : status === 'partial' ? 1 : 0,
        status,
      };
      rfHistory = [observation, ...rfHistory].slice(0, MAX_RF_HISTORY);

      if (b.id === 'EPIRB-IND-04172') {
        const sample: SignalStrengthSample = {
          time: iso.slice(11, 19),
          timestamp: iso,
          rssiDbm: signalStrengthDbm,
          snrDb,
        };
        rfStrengthSeries = [...rfStrengthSeries.slice(-(MAX_SERIES - 1)), sample];
      }

      if (b.status === 'test') {
        pushEvent({
          category: 'signal',
          severity: 'info',
          message: `Test burst received from ${b.id} · SNR ${snrDb.toFixed(1)} dB · no alert raised`,
          source: 'GS-REPLICA-01',
        });
      } else if (b.status === 'distress') {
        pushEvent({
          category: 'signal',
          severity: status === 'decoded' ? 'info' : 'warning',
          message:
            status === 'decoded'
              ? `Burst received from ${b.id} · RSSI ${signalStrengthDbm.toFixed(1)} dBm · SNR ${snrDb.toFixed(1)} dB · decoded`
              : status === 'partial'
                ? `Partial burst from ${b.id} · SNR ${snrDb.toFixed(1)} dB · position field intact`
                : `CRC error on burst from ${b.id} · SNR ${snrDb.toFixed(1)} dB · frame dropped`,
          source: 'GS-REPLICA-01',
        });
      }
    }

    return {
      ...b,
      batteryPercent: Math.round(batteryPercent * 100) / 100,
      nextTransmissionSec: Math.max(0, Math.round(nextTransmissionSec)),
      lastTransmission,
      signalStrengthDbm,
      snrDb,
    };
  });

  /* ------------------------------ Vessels ----------------------------- */
  const vessels: Vessel[] = prev.vessels.map((v) => {
    const prediction = prev.driftPredictions.find((p) => p.vesselId === v.id);
    let moved: GeoPoint = v.lastKnownPosition;

    if ((v.status === 'distressed' || v.status === 'adrift') && prediction) {
      const km = prediction.totalDriftKnots * 1.852 * hours;
      moved = offsetPoint(v.lastKnownPosition, prediction.driftHeadingDeg, km);
    } else if (v.status === 'rescue-en-route') {
      const km = v.speedKnots * 1.852 * hours;
      moved = offsetPoint(v.lastKnownPosition, v.headingDeg, km);
    }

    return {
      ...v,
      lastKnownPosition: {
        ...v.lastKnownPosition,
        lat: Math.round(moved.lat * 1e5) / 1e5,
        lon: Math.round(moved.lon * 1e5) / 1e5,
        timestamp: iso,
      },
    };
  });

  const datumVessel = vessels.find((v) => v.id === 'vessel-sagarkanya');

  /* ------------------------------ Missions ---------------------------- */
  const newTimeline: { missionId: string; entry: { title: string; detail: string; severity: SystemEvent['severity'] } }[] = [];

  const missions = prev.missions.map((m) => {
    const target = vessels.find((v) => v.id === m.vesselId)?.lastKnownPosition ?? datumVessel?.lastKnownPosition;
    const assets = m.assets.map((a) => {
      if (a.status !== 'en route') return a;
      const etaMinutes = Math.max(0, a.etaMinutes - dtSec / 60);
      const stepKm = a.speedKnots * 1.852 * hours;
      let position = a.position;
      if (target) {
        const remaining = distanceKm(a.position, target);
        if (remaining > 0.05) {
          const brg = bearingDeg(a.position, target);
          const dLat = (Math.min(stepKm, remaining) * Math.cos(toRad(brg))) / KM_PER_DEG_LAT;
          const dLon = (Math.min(stepKm, remaining) * Math.sin(toRad(brg))) / kmPerDegLon(a.position.lat);
          position = { lat: a.position.lat + dLat, lon: a.position.lon + dLon };
        }
      }
      if (etaMinutes <= 0) {
        newTimeline.push({
          missionId: m.id,
          entry: {
            title: `${a.name} on scene`,
            detail: `${a.name} reached the search datum and started search operations.`,
            severity: 'success',
          },
        });
        pushEvent({
          category: 'mission',
          severity: 'success',
          message: `${a.name} on scene · mission ${m.code}`,
          source: m.code,
        });
        return { ...a, status: 'on scene' as const, etaMinutes: 0, distanceKm: 0, position };
      }
      return {
        ...a,
        etaMinutes: Math.round(etaMinutes * 10) / 10,
        distanceKm: Math.round(distanceKm(position, target ?? position) * 10) / 10,
        position: { lat: Math.round(position.lat * 1e4) / 1e4, lon: Math.round(position.lon * 1e4) / 1e4 },
      };
    });

    const timeline = [...m.timeline];
    for (const t of newTimeline.filter((x) => x.missionId === m.id)) {
      timeline.unshift({
        id: `tl-${now.getTime()}-${timeline.length}`,
        timestamp: iso,
        ...t.entry,
      });
    }
    // Keep asset positions in sync inside the timeline copy even when nothing changed.
    return { ...m, assets, timeline };
  });

  /* ------------------------------ Receiver ---------------------------- */
  const receiver = {
    ...prev.receiver,
    uptimeSec: prev.receiver.uptimeSec + dtSec,
    lastSync: iso,
    packetsReceived,
    packetsDecoded,
    packetsDropped,
    cpuLoadPercent: Math.round(clamp(prev.receiver.cpuLoadPercent + (Math.random() - 0.5) * 4, 12, 48)),
  };

  /* ------------------------------- Power ------------------------------ */
  const primary = beacons.find((b) => b.id === prev.power.beaconId) ?? beacons[0];
  const power = buildPowerAnalytics(
    primary.id,
    primary.batteryPercent,
    primary.txIntervalSec,
    primary.burstDurationMs,
    primary.batteryCapacityMah,
  );

  /* ------------------------------- Events ----------------------------- */
  const events = [...newEvents.reverse(), ...prev.events].slice(0, MAX_EVENTS);

  const notifications =
    burstCount > 0 && prev.notifications.length < MAX_NOTIFICATIONS
      ? prev.notifications
      : prev.notifications;

  void toDeg;

  return {
    ...prev,
    generatedAt: iso,
    tick: prev.tick + 1,
    beacons,
    vessels,
    missions,
    rfHistory,
    rfStrengthSeries,
    power,
    receiver,
    events,
    notifications,
  };
}

/**
 * Applies operator settings to the current simulation snapshot:
 * beacon TX interval, receiver LNA / noise floor, and derived power estimates.
 */
export function applySettingsToSnapshot(prev: SarSnapshot, settings: AppSettings): SarSnapshot {
  const beaconId = prev.power.beaconId;
  const beacons = prev.beacons.map((b) => {
    if (b.id !== beaconId) return b;
    return {
      ...b,
      txIntervalSec: settings.beacon.txIntervalSec,
      nextTransmissionSec: Math.min(b.nextTransmissionSec, settings.beacon.txIntervalSec),
      status: settings.beacon.testMode ? ('test' as const) : b.status === 'test' ? ('standby' as const) : b.status,
      mode: settings.beacon.testMode ? ('test' as const) : b.mode,
    };
  });
  const primary = beacons.find((b) => b.id === beaconId) ?? beacons[0];
  const power = buildPowerAnalytics(
    primary.id,
    primary.batteryPercent,
    primary.txIntervalSec,
    primary.burstDurationMs,
    primary.batteryCapacityMah,
  );
  const receiver = {
    ...prev.receiver,
    stationId: settings.receiver.stationLabel || prev.receiver.stationId,
    lnaGainDb: settings.receiver.lnaGainDb,
    noiseFloorDbm: settings.receiver.noiseFloorDbm,
  };
  return { ...prev, beacons, power, receiver };
}
