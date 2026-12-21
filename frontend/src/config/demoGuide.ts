import type { SarSnapshot } from '../types';
import { STANDBY_BEACON_ID, STANDBY_VESSEL_ID } from '../data/scenario';

/**
 * Guided demonstration steps.
 *
 * The guide only explains the operator sequence. It never runs a command or
 * changes the shared simulation. A step is marked done only when the shared
 * snapshot shows that the operator has already performed it.
 */
export interface DemoStep {
  id: string;
  title: string;
  detail: string;
  tip?: string;
  /** Page that holds the controls for this step. */
  route?: string;
  routeLabel?: string;
  /** Optional completion check against the shared snapshot. */
  done?: (snapshot: SarSnapshot) => boolean;
}

function standbyBeacon(snapshot: SarSnapshot) {
  return snapshot.beacons.find((b) => b.id === STANDBY_BEACON_ID);
}

function standbySignal(snapshot: SarSnapshot) {
  return snapshot.distressSignals.find((s) => s.beaconId === STANDBY_BEACON_ID);
}

function standbyMission(snapshot: SarSnapshot) {
  return snapshot.missions.find((m) => m.vesselId === STANDBY_VESSEL_ID);
}

export const DEMO_STEPS: DemoStep[] = [
  {
    id: 'reset',
    title: 'Reset the scenario',
    detail:
      'Open Mission Control and click Reset. This restores the prepared Bay of Bengal scenario and starts the simulation from a clean state.',
    tip: 'Reset also clears an earlier SOS from the demonstration run.',
    route: '/',
    routeLabel: 'Mission Control',
    done: (snapshot) => {
      const beacon = standbyBeacon(snapshot);
      return Boolean(beacon && beacon.status === 'standby' && !standbySignal(snapshot));
    },
  },
  {
    id: 'sos',
    title: 'Simulate SOS',
    detail:
      'On Mission Control, click Simulate SOS. The standby beacon (FV Kanyakumari) starts a simulated distress burst and raises an unverified alert.',
    tip: 'Test mode must be off in System Settings. In test mode the burst is logged but no alert or mission is created.',
    route: '/',
    routeLabel: 'Mission Control',
    done: (snapshot) => {
      const beacon = standbyBeacon(snapshot);
      return Boolean(beacon && beacon.status === 'distress');
    },
  },
  {
    id: 'decode',
    title: 'Decode and confirm the distress signal',
    detail:
      'In Recent distress alerts on Mission Control, click Decode and Confirm on the new alert. You can also do this in Satellite Signal Monitor. The beacon ID and GNSS position are extracted and a rescue mission opens.',
    route: '/',
    routeLabel: 'Mission Control',
    done: (snapshot) => standbySignal(snapshot)?.status === 'confirmed',
  },
  {
    id: 'tracking',
    title: 'Observe vessel tracking',
    detail:
      'Open Maritime Tracking and select the new incident. Check the estimated position, the measured fixes, the observed trajectory and the predicted track on the 3D globe.',
    tip: 'Use the layer controls to show or hide the observed track, predicted track, search ellipse and rescue assets.',
    route: '/tracking',
    routeLabel: 'Maritime Tracking',
  },
  {
    id: 'drift',
    title: 'Inspect drift and search area',
    detail:
      'Open Drift Prediction and select the incident. Review the forecast horizon, drift speed and heading, and the growing search ellipse. Move the wind and current sliders to see a what-if preview, then apply it.',
    tip: 'A preview is not shared until you click Apply to shared forecast.',
    route: '/drift',
    routeLabel: 'Drift Prediction',
  },
  {
    id: 'dispatch',
    title: 'Assign and dispatch a rescue asset',
    detail:
      'Open Rescue Operations and select the new mission. Choose a recommended asset, click Assign asset… and confirm. Then click Dispatch mission… and confirm the dispatch.',
    tip: 'Assignment and dispatch are separate steps. Both need a confirmation.',
    route: '/rescue',
    routeLabel: 'Rescue Operations',
    done: (snapshot) => Boolean(standbyMission(snapshot)?.dispatchedAt),
  },
  {
    id: 'power',
    title: 'Inspect adaptive power analytics',
    detail:
      'Open Power Analytics. Review the active energy policy and its explanation, battery state of charge, transmission and GNSS intervals, estimated operating time, component breakdown, fixed versus adaptive comparison and emergency override.',
    tip: 'All energy savings are simulated model results. Change a parameter and apply it to update the comparison charts.',
    route: '/power',
    routeLabel: 'Power Analytics',
  },
  {
    id: 'confirm',
    title: 'Confirm rescue',
    detail:
      'In Rescue Operations, wait until an asset is on scene and the mission status is Searching. Then click Confirm rescue success… and confirm.',
    tip: 'You can raise the simulation speed to 5× on Mission Control to shorten the transit time.',
    route: '/rescue',
    routeLabel: 'Rescue Operations',
    done: (snapshot) => {
      const mission = standbyMission(snapshot);
      return Boolean(mission && (mission.rescueConfirmedAt || mission.resolvedAt));
    },
  },
  {
    id: 'resolve',
    title: 'Resolve the mission',
    detail:
      'Click Resolve mission… and confirm. The beacon returns to standby, simulated assets are released, history is kept and the mission summary is created.',
    route: '/rescue',
    routeLabel: 'Rescue Operations',
    done: (snapshot) => {
      const mission = standbyMission(snapshot);
      return Boolean(mission && mission.status === 'resolved');
    },
  },
  {
    id: 'download',
    title: 'Download the mission summary',
    detail:
      'In the Mission summary panel, click Download JSON or Download CSV. The file contains the simulated mission timeline, assets and final search area.',
    route: '/rescue',
    routeLabel: 'Mission summary',
    done: (snapshot) => Boolean(standbyMission(snapshot)?.summary),
  },
];
