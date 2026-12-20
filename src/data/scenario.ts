import type {
  Beacon,
  DecodedMessage,
  DistressSignal,
  DriftInputs,
  DriftPrediction,
  EnvironmentalConditions,
  MissionAsset,
  RescueMission,
  ReceiverStatus,
  RfObservation,
  SarSnapshot,
  SignalStrengthSample,
  SystemEvent,
  Vessel,
} from '../types';
import { computeDriftPrediction, DEFAULT_CONFIDENCE, DEFAULT_UNCERTAINTY_KM } from '../utils/drift';
import { compassLabel } from '../utils/geo';
import { buildPowerAnalytics } from '../utils/power';

/**
 * SYNTHETIC DEMONSTRATION SCENARIO
 * --------------------------------
 * A 25 m fishing vessel, MFV Sagarkanya, is adrift in the Bay of Bengal about
 * 110 km east-south-east of Paradip (Odisha). Its 406 MHz EPIRB is transmitting
 * a distress alert. The alert, the satellite pass and the ground payload
 * replica are all simulated. No live satellite or hardware is used.
 */

export const SCENARIO_NAME = 'Bay of Bengal · MFV Sagarkanya';
export const PRIMARY_VESSEL_ID = 'vessel-sagarkanya';
export const SECONDARY_VESSEL_ID = 'vessel-meenakshi';
export const MERCHANT_VESSEL_ID = 'vessel-coromandel';
export const PRIMARY_BEACON_ID = 'EPIRB-IND-04172';
export const SECONDARY_BEACON_ID = 'EPIRB-IND-07733';
export const TEST_BEACON_ID = 'PLB-IND-11029';
export const PRIMARY_SIGNAL_ID = 'DS-2701';
export const SECONDARY_SIGNAL_ID = 'DS-2702';
export const PRIMARY_MISSION_ID = 'MS-2701';
export const SECONDARY_MISSION_ID = 'MS-2702';

/** Synthetic decoded frame shown on the signal monitor (hex is illustrative). */
export const PRIMARY_FRAME_HEX = '9C 4F 2A 1D 6E 3A 41 7B 0C 52 1F 88 03 A6';

/** Ground truth inputs of the demonstration environment (synthetic). */
export const SCENARIO_DRIFT_INPUTS: DriftInputs = {
  currentSpeedKnots: 1.4,
  currentToDirectionDeg: 41,
  windSpeedKnots: 17,
  windToDirectionDeg: 48,
  leewayPercent: 3.5,
};

/* Deterministic pseudo-random generator so the demo looks the same on every load. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Baseband envelope of one simulated 520 ms burst (window = 720 ms, guard time included). */
function buildWaveform(seed: number, count = 360): number[] {
  const rng = mulberry32(seed);
  const burstStart = 0.1;
  const burstEnd = 0.62;
  const windowSec = 0.72;
  const values: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const t = (i / (count - 1)) * windowSec;
    let env = 0;
    if (t >= burstStart && t <= burstEnd) {
      const rise = Math.min(1, (t - burstStart) / 0.03);
      const fall = Math.min(1, (burstEnd - t) / 0.03);
      env = Math.min(rise, fall);
    }
    const carrier = Math.sin(2 * Math.PI * 56 * t + Math.sin(2 * Math.PI * 9 * t) * 0.7) * env;
    const noise = (rng() * 2 - 1) * 0.16;
    const value = Math.max(-1, Math.min(1, 0.8 * carrier + noise + env * 0.12 * Math.sin(2 * Math.PI * 23 * t)));
    values.push(Math.round(value * 1000) / 1000);
  }
  return values;
}

/** RSSI / SNR samples for the last simulated satellite pass (30 s cadence). */
function buildRfSeries(now: Date, seed: number, count = 29): SignalStrengthSample[] {
  const rng = mulberry32(seed);
  const series: SignalStrengthSample[] = [];
  for (let k = 0; k < count; k += 1) {
    const ts = new Date(now.getTime() - (count - 1 - k) * 30_000);
    const shape = Math.exp(-(((k - 14) / 5.2) ** 2));
    const rssi = -113 + 9.2 * shape + (rng() * 2 - 1) * 0.9;
    const snr = 1.6 + 8.4 * shape + (rng() * 2 - 1) * 0.45;
    series.push({
      time: ts.toISOString().slice(11, 19),
      timestamp: ts.toISOString(),
      rssiDbm: Math.round(rssi * 10) / 10,
      snrDb: Math.round(snr * 10) / 10,
    });
  }
  return series;
}

export function createInitialSnapshot(now: Date = new Date()): SarSnapshot {
  const ago = (minutes: number, seconds = 0) => new Date(now.getTime() - minutes * 60_000 - seconds * 1000).toISOString();

  /* ----------------------------- Vessels ----------------------------- */
  const vessels: Vessel[] = [
    {
      id: PRIMARY_VESSEL_ID,
      name: 'MFV Sagarkanya',
      type: 'Motor fishing vessel (trawler)',
      registration: 'IND-OD-PRD-2241',
      callSign: 'OR-7A-2241',
      flag: 'India',
      crewCount: 7,
      homePort: 'Paradip, Odisha',
      lengthM: 25.4,
      status: 'distressed',
      lastKnownPosition: {
        lat: 20.418,
        lon: 87.624,
        timestamp: ago(2, 10),
        accuracyKm: 0.9,
        source: 'EPIRB-IND-04172 · GNSS-encoded position (simulated)',
      },
      headingDeg: 48,
      speedKnots: 0.4,
      notes:
        'Engine failure and water ingress reported in the 406 MHz alert. Vessel adrift without propulsion. Crew of 7 in life jackets, life raft unconfirmed.',
    },
    {
      id: SECONDARY_VESSEL_ID,
      name: 'FV Meenakshi',
      type: 'Fishing vessel',
      registration: 'IND-TN-NPT-0918',
      callSign: 'TN-4B-0918',
      flag: 'India',
      crewCount: 5,
      homePort: 'Nagapattinam, Tamil Nadu',
      lengthM: 18.2,
      status: 'adrift',
      lastKnownPosition: {
        lat: 19.835,
        lon: 88.51,
        timestamp: ago(11),
        accuracyKm: 2.6,
        source: 'EPIRB-IND-07733 · GNSS-encoded position (simulated, weak)',
      },
      headingDeg: 60,
      speedKnots: 0.8,
      notes: 'Weak burst decoded. Position estimate only. Second burst awaited to confirm the alert.',
    },
    {
      id: MERCHANT_VESSEL_ID,
      name: 'MV Coromandel Star',
      type: 'General cargo ship',
      registration: 'IND-MUM-55210',
      callSign: 'VTCS-9',
      flag: 'India',
      crewCount: 18,
      homePort: 'Mumbai, Maharashtra',
      lengthM: 142,
      status: 'rescue-en-route',
      lastKnownPosition: {
        lat: 20.145,
        lon: 86.92,
        timestamp: ago(1),
        accuracyKm: 0.3,
        source: 'Simulated AIS track',
      },
      headingDeg: 64,
      speedKnots: 12.5,
      notes: 'Diverted by MRCC to assist. ETA to datum about 70 min. Has a fast rescue boat and searchlights.',
    },
  ];

  /* ----------------------------- Beacons ----------------------------- */
  const beacons: Beacon[] = [
    {
      id: PRIMARY_BEACON_ID,
      shortId: 'BCN-4172',
      kind: 'EPIRB',
      vesselId: PRIMARY_VESSEL_ID,
      frequencyMhz: 406.0372,
      protocol: '406 MHz distress · synthetic COSPAS-SARSAT-style burst',
      status: 'distress',
      mode: 'active',
      batteryPercent: 76,
      batteryCapacityMah: 2600,
      txIntervalSec: 50,
      burstDurationMs: 520,
      lastTransmission: ago(0, 34),
      nextTransmissionSec: 16,
      signalStrengthDbm: -103.8,
      snrDb: 9.8,
      registeredTo: 'MFV Sagarkanya · Paradip, Odisha',
    },
    {
      id: SECONDARY_BEACON_ID,
      shortId: 'BCN-7733',
      kind: 'EPIRB',
      vesselId: SECONDARY_VESSEL_ID,
      frequencyMhz: 406.0418,
      protocol: '406 MHz distress · synthetic COSPAS-SARSAT-style burst',
      status: 'distress',
      mode: 'active',
      batteryPercent: 14,
      batteryCapacityMah: 1800,
      txIntervalSec: 50,
      burstDurationMs: 520,
      lastTransmission: ago(1, 40),
      nextTransmissionSec: 34,
      signalStrengthDbm: -116.6,
      snrDb: 2.6,
      registeredTo: 'FV Meenakshi · Nagapattinam, Tamil Nadu',
    },
    {
      id: TEST_BEACON_ID,
      shortId: 'BCN-1029',
      kind: 'PLB',
      vesselId: null,
      frequencyMhz: 406.0295,
      protocol: '406 MHz test transmission · synthetic',
      status: 'test',
      mode: 'test',
      batteryPercent: 92,
      batteryCapacityMah: 1200,
      txIntervalSec: 120,
      burstDurationMs: 520,
      lastTransmission: ago(4, 5),
      nextTransmissionSec: 78,
      signalStrengthDbm: -91.7,
      snrDb: 14.1,
      registeredTo: 'Coast Guard Station Paradip · test beacon (simulated)',
    },
  ];
  const primaryBeacon = beacons[0];

  /* -------------------------- Distress signals ------------------------ */
  const distressSignals: DistressSignal[] = [
    {
      id: PRIMARY_SIGNAL_ID,
      beaconId: PRIMARY_BEACON_ID,
      vesselId: PRIMARY_VESSEL_ID,
      receivedAt: ago(38),
      severity: 'critical',
      status: 'confirmed',
      category: '406 MHz distress alert',
      summary: 'Manual activation. Engine failure and water ingress. Vessel adrift, 7 crew on board.',
      frequencyMhz: 406.0372,
      modulation: 'BPSK · 400 bps (simulated)',
      rssiDbm: -103.8,
      snrDb: 9.8,
      decoded: true,
      satellitePass: 'SIM-PASS-0412',
    },
    {
      id: SECONDARY_SIGNAL_ID,
      beaconId: SECONDARY_BEACON_ID,
      vesselId: SECONDARY_VESSEL_ID,
      receivedAt: ago(11),
      severity: 'high',
      status: 'unverified',
      category: '406 MHz distress alert · weak burst',
      summary: 'Single burst decoded at low SNR. Position matches FV Meenakshi. Second burst awaited for confirmation.',
      frequencyMhz: 406.0418,
      modulation: 'BPSK · 400 bps (simulated)',
      rssiDbm: -116.6,
      snrDb: 2.6,
      decoded: true,
      satellitePass: 'SIM-PASS-0417',
    },
  ];

  /* --------------------------- Environment --------------------------- */
  const envInputs = SCENARIO_DRIFT_INPUTS;
  const environment: EnvironmentalConditions = {
    observedAt: ago(15),
    source: 'Synthetic environment model · INCOIS-style climatology (simulated)',
    validForHours: 6,
    wind: {
      speedKmh: Math.round(envInputs.windSpeedKnots * 1.852 * 10) / 10,
      speedKnots: envInputs.windSpeedKnots,
      fromDirectionDeg: 228,
      fromLabel: compassLabel(228),
      gustKmh: 42,
    },
    current: {
      speedKnots: envInputs.currentSpeedKnots,
      toDirectionDeg: envInputs.currentToDirectionDeg,
      toLabel: compassLabel(envInputs.currentToDirectionDeg),
      seaSurfaceTempC: 28.6,
    },
    waveHeightM: 1.8,
    visibilityKm: 9,
    airTempC: 27.4,
    pressureHpa: 1006,
    cloudCoverPercent: 70,
  };

  /* -------------------------- Drift predictions ----------------------- */
  const modelName = 'Leeway ensemble (synthetic, 500 members)';
  const assumptions = [
    'Drift = ocean current + leeway (3.5 % of wind speed toward 048°).',
    'Vessel assumed fully adrift with high windage (fishing trawler, nets stowed).',
    'Environment held constant for the 24 h forecast window.',
    'Uncertainty radius grows with forecast horizon; it is not a guarantee.',
  ];

  const primaryPrediction: DriftPrediction = computeDriftPrediction(
    {
      vesselId: PRIMARY_VESSEL_ID,
      beaconId: PRIMARY_BEACON_ID,
      generatedAt: ago(21),
      model: modelName,
      modelVersion: 'v0.4-sim',
      origin: { lat: 20.418, lon: 87.624 },
      hours: [0, 1, 3, 6, 12, 18, 24],
      uncertaintyKm: DEFAULT_UNCERTAINTY_KM,
      confidencePercent: DEFAULT_CONFIDENCE,
      assumptions,
    },
    envInputs,
    new Date(now.getTime() - 2 * 60_000),
  );

  const secondaryPrediction: DriftPrediction = computeDriftPrediction(
    {
      vesselId: SECONDARY_VESSEL_ID,
      beaconId: SECONDARY_BEACON_ID,
      generatedAt: ago(9),
      model: modelName,
      modelVersion: 'v0.4-sim',
      origin: { lat: 19.835, lon: 88.51 },
      hours: [0, 6, 12, 24],
      uncertaintyKm: [1.2, 7.6, 10.8, 17.5],
      confidencePercent: [62, 52, 44, 34],
      assumptions: [
        'Single weak burst only: origin uncertainty is high.',
        'Drift model uses the same environment as the primary contact.',
      ],
    },
    envInputs,
    new Date(now.getTime() - 9 * 60_000),
  );

  /* --------------------------- Rescue missions ------------------------ */
  const missionAssets: MissionAsset[] = [
    {
      id: 'asset-samudra-prahari',
      name: 'ICGS Samudra Prahari',
      type: 'ship',
      operator: 'Indian Coast Guard',
      status: 'en route',
      position: { lat: 20.245, lon: 87.21 },
      speedKnots: 18,
      etaMinutes: 83,
      distanceKm: 46.2,
    },
    {
      id: 'asset-dornier-228',
      name: 'CG Dornier 228',
      type: 'aircraft',
      operator: 'Indian Coast Guard Air Station Bhubaneswar',
      status: 'en route',
      position: { lat: 20.32, lon: 86.98 },
      speedKnots: 135,
      etaMinutes: 27,
      distanceKm: 62.5,
    },
    {
      id: 'asset-jaladhi',
      name: 'FV Jaladhi',
      type: 'fishing-vessel',
      operator: 'Fishing fleet · Paradip',
      status: 'on scene',
      position: { lat: 20.312, lon: 87.512 },
      speedKnots: 5,
      etaMinutes: 0,
      distanceKm: 14.3,
    },
  ];

  const missions: RescueMission[] = [
    {
      id: PRIMARY_MISSION_ID,
      code: 'MS-2701',
      title: 'Operation Sagarkanya',
      vesselId: PRIMARY_VESSEL_ID,
      signalId: PRIMARY_SIGNAL_ID,
      severity: 'critical',
      status: 'active',
      openedAt: ago(36),
      coordinator: 'Cmdr. A. Nair',
      coordinationCentre: 'MRCC Chennai (simulated)',
      commsChannel: 'VHF Ch 16 · SAR-TAC-02',
      searchAreaRadiusKm: 4.2,
      notes:
        'Search datum at +6 h forecast position. FV Jaladhi is on scene and starts a visual search. Aircraft to take over the datum on arrival.',
      assets: missionAssets,
      timeline: [
        { id: 'tl-2701-7', timestamp: ago(2), title: 'Position update received', detail: 'EPIRB-IND-04172 burst decoded. Position 20.4180° N, 087.6240° E. Drift model refreshed.', severity: 'info' },
        { id: 'tl-2701-6', timestamp: ago(9), title: 'FV Jaladhi on scene', detail: 'Fishing vessel arrived 14 km south-west of datum. Visual search started along the drift line. No sighting yet.', severity: 'success' },
        { id: 'tl-2701-5', timestamp: ago(14), title: 'CG Dornier 228 airborne', detail: 'Coast Guard aircraft departed Bhubaneswar. ETA to datum 32 min. Electro-optical search to start on arrival.', severity: 'info' },
        { id: 'tl-2701-4', timestamp: ago(21), title: 'Drift prediction refreshed', detail: 'Leeway ensemble predicts drift NE at 2.0 kn. Search radius at +24 h is 13.8 km.', severity: 'info' },
        { id: 'tl-2701-3', timestamp: ago(27), title: 'ICGS Samudra Prahari tasked', detail: 'Coast Guard ship diverted from patrol. ETA to datum 83 min at 18 kn.', severity: 'info' },
        { id: 'tl-2701-2', timestamp: ago(37), title: 'Mission opened', detail: 'MRCC opened rescue mission MS-2701 after alert confirmation. Distress severity set to CRITICAL.', severity: 'critical' },
        { id: 'tl-2701-1', timestamp: ago(38), title: 'Distress alert decoded', detail: '406 MHz burst from EPIRB-IND-04172 decoded with valid CRC. Manual activation, position enclosed.', severity: 'critical' },
      ],
    },
    {
      id: SECONDARY_MISSION_ID,
      code: 'MS-2702',
      title: 'Operation Meenakshi · monitoring',
      vesselId: SECONDARY_VESSEL_ID,
      signalId: SECONDARY_SIGNAL_ID,
      severity: 'high',
      status: 'coordinating',
      openedAt: ago(8),
      coordinator: 'Lt. S. Verma',
      coordinationCentre: 'MRCC Chennai (simulated)',
      commsChannel: 'VHF Ch 16 · watch channel',
      searchAreaRadiusKm: 7.6,
      notes:
        'Weak single burst from EPIRB-IND-07733. Battery at 14 %. Mission is in coordination: assets are warned, not yet tasked, until a second burst confirms the alert.',
      assets: [
        {
          id: 'asset-rashmoni',
          name: 'ICGS Rani Rashmoni',
          type: 'ship',
          operator: 'Indian Coast Guard',
          status: 'standby',
          position: { lat: 19.35, lon: 85.78 },
          speedKnots: 0,
          etaMinutes: 0,
          distanceKm: 290,
        },
      ],
      timeline: [
        { id: 'tl-2702-4', timestamp: ago(4), title: 'Assets placed on warning', detail: 'ICGS Rani Rashmoni warned at Gopalpur. No tasking until the alert is confirmed.', severity: 'info' },
        { id: 'tl-2702-3', timestamp: ago(8), title: 'Coordination started', detail: 'MS-2702 opened to track the unverified contact. Next beacon burst expected within 50 s.', severity: 'high' },
        { id: 'tl-2702-2', timestamp: ago(11), title: 'Weak burst decoded', detail: 'EPIRB-IND-07733 burst decoded at SNR 2.6 dB. CRC valid. Battery field reports 14 %.', severity: 'high' },
      ],
    },
  ];

  /* ----------------------------- RF history --------------------------- */
  const rfHistory: RfObservation[] = [
    { id: 'rf-01', timestamp: ago(0, 38), beaconId: PRIMARY_BEACON_ID, frequencyMhz: 406.0371, rssiDbm: -103.8, snrDb: 9.8, elevationDeg: 61.4, durationMs: 520, frames: 2, status: 'decoded' },
    { id: 'rf-02', timestamp: ago(1, 28), beaconId: PRIMARY_BEACON_ID, frequencyMhz: 406.0373, rssiDbm: -105.1, snrDb: 8.9, elevationDeg: 58.2, durationMs: 520, frames: 2, status: 'decoded' },
    { id: 'rf-03', timestamp: ago(2, 18), beaconId: PRIMARY_BEACON_ID, frequencyMhz: 406.0372, rssiDbm: -106.4, snrDb: 7.6, elevationDeg: 54.9, durationMs: 520, frames: 1, status: 'partial' },
    { id: 'rf-04', timestamp: ago(3, 8), beaconId: PRIMARY_BEACON_ID, frequencyMhz: 406.0370, rssiDbm: -104.6, snrDb: 9.1, elevationDeg: 50.8, durationMs: 520, frames: 2, status: 'decoded' },
    { id: 'rf-05', timestamp: ago(4, 5), beaconId: TEST_BEACON_ID, frequencyMhz: 406.0295, rssiDbm: -91.7, snrDb: 14.1, elevationDeg: 72.0, durationMs: 520, frames: 2, status: 'decoded' },
    { id: 'rf-06', timestamp: ago(4, 46), beaconId: PRIMARY_BEACON_ID, frequencyMhz: 406.0374, rssiDbm: -110.2, snrDb: 4.8, elevationDeg: 31.5, durationMs: 520, frames: 0, status: 'crc-error' },
    { id: 'rf-07', timestamp: ago(7, 40), beaconId: SECONDARY_BEACON_ID, frequencyMhz: 406.0418, rssiDbm: -116.6, snrDb: 2.6, elevationDeg: 22.4, durationMs: 520, frames: 1, status: 'decoded' },
    { id: 'rf-08', timestamp: ago(8, 30), beaconId: PRIMARY_BEACON_ID, frequencyMhz: 406.0372, rssiDbm: -101.9, snrDb: 10.6, elevationDeg: 66.2, durationMs: 520, frames: 2, status: 'decoded' },
    { id: 'rf-09', timestamp: ago(10, 12), beaconId: PRIMARY_BEACON_ID, frequencyMhz: 406.0373, rssiDbm: -108.7, snrDb: 6.2, elevationDeg: 44.0, durationMs: 520, frames: 1, status: 'partial' },
    { id: 'rf-10', timestamp: ago(12, 5), beaconId: SECONDARY_BEACON_ID, frequencyMhz: 406.0419, rssiDbm: -118.9, snrDb: 1.8, elevationDeg: 18.1, durationMs: 520, frames: 0, status: 'crc-error' },
  ];

  /* -------------------------- Decoded messages ------------------------ */
  const decodedMessages: DecodedMessage[] = [
    { field: 'Message type', value: 'Distress alert · short message (simulated)' },
    { field: 'Beacon ID', value: 'EPIRB-IND-04172 · hex 9C4F2A1' },
    { field: 'Activation', value: 'Manual (water-immersion switch: dry)' },
    { field: 'Position source', value: 'Internal GNSS (simulated)' },
    { field: 'Latitude', value: '20.4180° N' },
    { field: 'Longitude', value: '087.6240° E' },
    { field: 'Course over ground', value: '048°' },
    { field: 'Speed over ground', value: '0.4 kn' },
    { field: 'Battery', value: '76 %' },
    { field: 'Test flag', value: 'No · live distress' },
    { field: 'CRC', value: 'Valid (24-bit, simulated)' },
  ];

  /* --------------------------- Receiver status ------------------------ */
  const receiver: ReceiverStatus = {
    stationId: 'GS-REPLICA-01',
    name: 'Ground Payload Replica · Paradip',
    location: 'Paradip, Odisha, India · 20.316° N, 086.611° E',
    mode: 'simulated',
    status: 'online',
    bandLabel: '406 MHz uplink · L-band downlink (simulated)',
    downlinkMhz: 1544.5,
    antenna: 'Yagi array + LNA (replica)',
    antennaGainDbi: 12,
    lnaGainDb: 20,
    noiseFloorDbm: -118,
    uptimeSec: 5 * 3600 + 27 * 60 + 12,
    lastSync: ago(0, 6),
    packetsReceived: 1284,
    packetsDecoded: 1279,
    packetsDropped: 5,
    cpuLoadPercent: 23,
    temperatureC: 41.2,
    firmware: 'replica-fw 0.9.2-sim',
    notice: 'Ground-based simulation replica. No live satellite link or real RF reception is used.',
  };

  /* ------------------------------ Events ------------------------------ */
  const events: SystemEvent[] = [
    { id: 'ev-01', timestamp: ago(0, 40), category: 'signal', severity: 'info', message: 'Burst received from EPIRB-IND-04172 · RSSI −103.8 dBm · SNR 9.8 dB', source: 'GS-REPLICA-01' },
    { id: 'ev-02', timestamp: ago(6), category: 'weather', severity: 'info', message: 'Environment model refreshed · wind SW 17 kn, current NE 1.4 kn', source: 'ENV-SIM' },
    { id: 'ev-03', timestamp: ago(9), category: 'mission', severity: 'success', message: 'FV Jaladhi on scene · visual search started 14 km SW of datum', source: 'MS-2701' },
    { id: 'ev-04', timestamp: ago(11), category: 'signal', severity: 'warning', message: 'Weak burst decoded from EPIRB-IND-07733 · SNR 2.6 dB · alert unverified', source: 'GS-REPLICA-01' },
    { id: 'ev-05', timestamp: ago(14), category: 'mission', severity: 'info', message: 'CG Dornier 228 airborne from Bhubaneswar · ETA 32 min', source: 'MS-2701' },
    { id: 'ev-06', timestamp: ago(21), category: 'system', severity: 'info', message: 'Drift prediction #3 generated · search radius 13.8 km at +24 h', source: 'DRIFT-SIM' },
    { id: 'ev-07', timestamp: ago(27), category: 'mission', severity: 'info', message: 'ICGS Samudra Prahari tasked · ETA 83 min', source: 'MS-2701' },
    { id: 'ev-08', timestamp: ago(36), category: 'mission', severity: 'critical', message: 'Rescue mission MS-2701 opened · Operation Sagarkanya', source: 'MRCC-SIM' },
    { id: 'ev-09', timestamp: ago(38), category: 'signal', severity: 'critical', message: '406 MHz distress alert decoded · EPIRB-IND-04172 · 20.4180° N 087.6240° E', source: 'GS-REPLICA-01' },
    { id: 'ev-10', timestamp: ago(52), category: 'power', severity: 'warning', message: 'EPIRB-IND-07733 battery low · 14 % (estimated)', source: 'POWER-SIM' },
    { id: 'ev-11', timestamp: ago(71), category: 'system', severity: 'success', message: 'Ground payload replica GS-REPLICA-01 online · simulation mode', source: 'GS-REPLICA-01' },
    { id: 'ev-12', timestamp: ago(95), category: 'system', severity: 'info', message: 'Receiver self-test complete · noise floor −118 dBm', source: 'GS-REPLICA-01' },
  ];

  const notifications = [
    { id: 'nt-01', timestamp: ago(38), title: 'Critical distress alert', body: 'EPIRB-IND-04172 · MFV Sagarkanya · 7 crew · 20.4180° N, 087.6240° E', severity: 'critical' as const, read: false },
    { id: 'nt-02', timestamp: ago(11), title: 'Unverified distress burst', body: 'EPIRB-IND-07733 · FV Meenakshi · weak signal, confirmation pending', severity: 'high' as const, read: false },
    { id: 'nt-03', timestamp: ago(9), title: 'FV Jaladhi on scene', body: 'First rescue asset reached the search area of mission MS-2701', severity: 'success' as const, read: false },
    { id: 'nt-04', timestamp: ago(52), title: 'Beacon battery low', body: 'EPIRB-IND-07733 battery at 14 % (estimated from model)', severity: 'high' as const, read: true },
  ];

  const power = buildPowerAnalytics(primaryBeacon.id, primaryBeacon.batteryPercent, primaryBeacon.txIntervalSec, primaryBeacon.burstDurationMs, primaryBeacon.batteryCapacityMah);

  return {
    scenario: {
      name: SCENARIO_NAME,
      description: 'Stranded fishing vessel in the Bay of Bengal. All telemetry is simulated by the ground payload replica.',
      region: 'Bay of Bengal · off Paradip, Odisha',
      synthetic: true,
    },
    generatedAt: now.toISOString(),
    tick: 0,
    vessels,
    beacons,
    distressSignals,
    environment,
    driftPredictions: [primaryPrediction, secondaryPrediction],
    rfHistory,
    rfStrengthSeries: buildRfSeries(now, 20270412),
    waveform: buildWaveform(2701),
    decodedMessages,
    power,
    missions,
    receiver,
    events,
    notifications,
  };
}
