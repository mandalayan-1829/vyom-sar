import { useEffect, useMemo } from 'react';
import * as Cesium from 'cesium';
import {
  CameraFlyTo,
  Entity,
  ImageryLayer,
  LabelGraphics,
  PointGraphics,
  PolygonGraphics,
  PolylineGraphics,
  Viewer,
  useCesium,
} from 'resium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import type { DriftPrediction, EnvironmentalConditions, MissionAsset, PositionObservation, RescueAsset, Vessel } from '../../types';
import { ellipseAxesKm, ellipseRingKm } from '../../utils/drift';
import { compassLabel, normalizeDeg, offsetPoint } from '../../utils/geo';

export interface GlobeLayers {
  /** OpenStreetMap tile overlay (token-free). Grid base layer is always shown. */
  osm: boolean;
  labels: boolean;
  driftTrack: boolean;
  uncertainty: boolean;
  assets: boolean;
  /** Measured position fixes and observed trajectory. */
  observations: boolean;
  /** Wind and ocean-current vector indicators. */
  vectors: boolean;
}

interface GlobeViewProps {
  vessels: Vessel[];
  predictions: DriftPrediction[];
  focusVesselId: string;
  assets?: MissionAsset[];
  /** Full simulated rescue asset fleet. When given, replaces `assets` on the globe. */
  rescueAssets?: RescueAsset[];
  observations?: PositionObservation[];
  environment?: EnvironmentalConditions;
  layers: GlobeLayers;
  selectedHour: number | null;
  onSelectHour?: (hours: number) => void;
  focusRequest: number;
  onReadyChange?: (ready: boolean) => void;
}

/* Shared Cesium constants (created once). */
const C = {
  bg: Cesium.Color.fromCssColorString('#060B14'),
  globe: Cesium.Color.fromCssColorString('#0A1626'),
  accent: Cesium.Color.fromCssColorString('#00D4FF'),
  azure: Cesium.Color.fromCssColorString('#3B82F6'),
  danger: Cesium.Color.fromCssColorString('#EF4444'),
  warn: Cesium.Color.fromCssColorString('#F59E0B'),
  success: Cesium.Color.fromCssColorString('#22C55E'),
  white: Cesium.Color.WHITE,
  labelOffset: new Cesium.Cartesian2(0, -26),
  hourOffset: new Cesium.Cartesian2(0, -16),
};

function supportsWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(window.WebGLRenderingContext && (canvas.getContext('webgl2') || canvas.getContext('webgl')));
  } catch {
    return false;
  }
}

/** Applies dark mission-control styling to the Cesium scene once the viewer exists. */
function SceneTuner({ onReady }: { onReady?: (ready: boolean) => void }) {
  const { viewer } = useCesium();
  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;
    const scene = viewer.scene;
    scene.backgroundColor = C.bg;
    scene.globe.baseColor = C.globe;
    scene.globe.enableLighting = false;
    scene.globe.showGroundAtmosphere = true;
    if (scene.skyBox) scene.skyBox.show = false;
    if (scene.sun) scene.sun.show = false;
    if (scene.moon) scene.moon.show = false;
    if (scene.skyAtmosphere) scene.skyAtmosphere.show = true;
    scene.fog.enabled = false;
    onReady?.(true);
  }, [viewer, onReady]);
  return null;
}

/**
 * Interactive 3D globe (CesiumJS via Resium).
 * Imagery uses a built-in grid base layer + optional OpenStreetMap tiles.
 * No Cesium Ion token is required and no Ion assets are requested.
 */
export default function GlobeView({
  vessels,
  predictions,
  focusVesselId,
  assets = [],
  rescueAssets = [],
  observations = [],
  environment,
  layers,
  selectedHour,
  onSelectHour,
  focusRequest,
  onReadyChange,
}: GlobeViewProps) {
  const webgl = useMemo(supportsWebGL, []);

  // Token-free base layer: procedural dark grid, so the globe always renders.
  const gridLayer = useMemo(
    () =>
      new Cesium.ImageryLayer(
        new Cesium.GridImageryProvider({
          cells: 12,
          color: Cesium.Color.fromCssColorString('#3B82F6').withAlpha(0.32),
          glowColor: Cesium.Color.fromCssColorString('#0B1220').withAlpha(0.0),
          glowWidth: 0,
          backgroundColor: Cesium.Color.fromCssColorString('#0A1626'),
          tileWidth: 256,
          tileHeight: 256,
        }),
      ),
    [],
  );
  const terrain = useMemo(() => new Cesium.EllipsoidTerrainProvider(), []);
  const osmProvider = useMemo(
    () =>
      new Cesium.OpenStreetMapImageryProvider({
        url: 'https://tile.openstreetmap.org/',
        maximumLevel: 15,
      }),
    [],
  );

  const focusVessel = vessels.find((v) => v.id === focusVesselId) ?? vessels[0];
  const focusPrediction = predictions.find((p) => p.vesselId === focusVessel?.id) ?? predictions[0];

  const forecast = useMemo(
    () => (focusPrediction ? focusPrediction.points.filter((p) => p.hours > 0) : []),
    [focusPrediction],
  );
  const selectedPoint = forecast.find((p) => p.hours === selectedHour) ?? forecast[forecast.length - 1];

  const origin = focusVessel
    ? Cesium.Cartesian3.fromDegrees(focusVessel.lastKnownPosition.lon, focusVessel.lastKnownPosition.lat, 220)
    : Cesium.Cartesian3.fromDegrees(87.6, 20.4, 220);

  // Camera framing: put the vessel near the centre of a tilted view.
  // With pitch -58° the line of sight hits the ground ~h / tan(58°) north of the camera.
  const camHeight = 470000;
  const camPitchDeg = -58;
  const groundOffsetDeg = (camHeight * Math.tan(((90 + camPitchDeg) * Math.PI) / 180)) / 111320;
  const focusLat = focusVessel ? focusVessel.lastKnownPosition.lat : 20.4;
  const focusLon = focusVessel ? focusVessel.lastKnownPosition.lon : 87.6;
  const cameraDestination = Cesium.Cartesian3.fromDegrees(focusLon, focusLat - groundOffsetDeg + 0.2, camHeight);
  const cameraOrientation = { heading: 0, pitch: Cesium.Math.toRadians(camPitchDeg), roll: 0 };

  const trackPositions = focusVessel
    ? [
        Cesium.Cartesian3.fromDegrees(focusVessel.lastKnownPosition.lon, focusVessel.lastKnownPosition.lat, 200),
        ...forecast.map((p) => Cesium.Cartesian3.fromDegrees(p.position.lon, p.position.lat, 200)),
      ]
    : [];

  const focusObservations = useMemo(
    () =>
      observations
        .filter((o) => o.vesselId === focusVessel?.id)
        .slice()
        .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()),
    [observations, focusVessel?.id],
  );
  const latestFix = focusObservations[focusObservations.length - 1];
  const observedTrackPositions = focusObservations.map((o) => Cesium.Cartesian3.fromDegrees(o.lon, o.lat, 210));

  const searchAxes = selectedPoint ? ellipseAxesKm(selectedPoint) : null;
  const searchAreaPositions =
    selectedPoint && searchAxes
      ? Cesium.Cartesian3.fromDegreesArray(
          ellipseRingKm(
            selectedPoint.position,
            selectedPoint.headingDeg,
            searchAxes.semiMajorKm,
            searchAxes.semiMinorKm,
            48,
          ).flatMap((p) => [p.lon, p.lat]),
        )
      : [];

  // Environmental vector indicators anchored near the focused vessel.
  const vectorBase = focusVessel
    ? { lat: focusVessel.lastKnownPosition.lat - 0.42, lon: focusVessel.lastKnownPosition.lon - 0.32 }
    : { lat: 19.95, lon: 87.15 };
  const windTowardDeg = environment ? normalizeDeg(environment.wind.fromDirectionDeg + 180) : 0;
  const windEnd = environment
    ? offsetPoint(vectorBase, windTowardDeg, 18 + environment.wind.speedKnots * 1.8)
    : vectorBase;
  const currentEnd = environment
    ? offsetPoint(vectorBase, environment.current.toDirectionDeg, 14 + environment.current.speedKnots * 14)
    : vectorBase;

  const dashMaterial = useMemo(
    () => new Cesium.PolylineDashMaterialProperty({ color: C.accent, dashLength: 14, dashPattern: 0b1111000011110000 }),
    [],
  );
  const windArrowMaterial = useMemo(() => new Cesium.PolylineArrowMaterialProperty(C.azure), []);
  const currentArrowMaterial = useMemo(() => new Cesium.PolylineArrowMaterialProperty(C.accent), []);
  const approachMaterial = useMemo(
    () => new Cesium.PolylineDashMaterialProperty({ color: C.azure, dashLength: 10, dashPattern: 0b1111000011110000 }),
    [],
  );

  if (!webgl) {
    return (
      <div className="flex h-full min-h-[280px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-line bg-deep p-6 text-center">
        <p className="text-sm font-semibold">WebGL is not available in this browser</p>
        <p className="max-w-md text-xs leading-relaxed text-muted">
          The 3D globe needs WebGL. The 2D tactical map on Mission Control and the drift forecast still work.
        </p>
      </div>
    );
  }

  return (
    <Viewer
      full
      className="h-full w-full"
      baseLayer={gridLayer}
      terrainProvider={terrain}
      animation={false}
      baseLayerPicker={false}
      fullscreenButton={false}
      geocoder={false}
      homeButton={false}
      infoBox={false}
      sceneModePicker={false}
      selectionIndicator={false}
      timeline={false}
      navigationHelpButton={false}
      navigationInstructionsInitiallyVisible={false}
      projectionPicker={false}
      vrButton={false}
      shouldAnimate
    >
      <SceneTuner onReady={onReadyChange} />

      {/* Token-free OpenStreetMap overlay, dimmed to match the dark console */}
      {layers.osm && <ImageryLayer imageryProvider={osmProvider} alpha={0.9} brightness={0.68} contrast={1.05} saturation={0.8} />}

      {/* Initial camera and "reset view" target */}
      <CameraFlyTo key={focusRequest} destination={cameraDestination} orientation={cameraOrientation} duration={focusRequest === 0 ? 0 : 1.2} once />

      {/* Distressed and cooperating vessels */}
      {vessels.map((v) => {
        const color = v.status === 'distressed' ? C.danger : v.status === 'adrift' ? C.warn : C.azure;
        const isFocus = v.id === focusVessel?.id;
        return (
          <Entity
            key={v.id}
            name={v.name}
            position={Cesium.Cartesian3.fromDegrees(v.lastKnownPosition.lon, v.lastKnownPosition.lat, 260)}
          >
            <PointGraphics
              pixelSize={isFocus ? 15 : 10}
              color={color}
              outlineColor={C.white}
              outlineWidth={2}
              disableDepthTestDistance={Number.POSITIVE_INFINITY}
            />
            {layers.labels && (
              <LabelGraphics
                text={isFocus ? `${v.name} · ${v.status === 'distressed' ? 'DISTRESS' : v.status === 'adrift' ? 'UNVERIFIED' : v.status === 'underway' ? 'UNDERWAY' : 'RESCUE SUPPORT'}` : v.name}
                font="600 13px Inter, sans-serif"
                fillColor={isFocus ? color : C.white}
                outlineColor={C.bg}
                outlineWidth={3}
                style={Cesium.LabelStyle.FILL_AND_OUTLINE}
                pixelOffset={C.labelOffset}
                horizontalOrigin={Cesium.HorizontalOrigin.CENTER}
                verticalOrigin={Cesium.VerticalOrigin.BOTTOM}
                disableDepthTestDistance={Number.POSITIVE_INFINITY}
              />
            )}
          </Entity>
        );
      })}

      {/* Measured position fixes and observed trajectory */}
      {layers.observations && focusObservations.length > 0 && (
        <>
          {observedTrackPositions.length > 1 && (
            <Entity name={`Observed track · ${focusVessel?.name ?? ''}`}>
              <PolylineGraphics positions={observedTrackPositions} width={2.2} material={C.success} />
            </Entity>
          )}
          {focusObservations.map((o) => {
            const isLatest = latestFix?.id === o.id;
            return (
              <Entity
                key={o.id}
                name={`Measured fix · ${o.timestamp}`}
                position={Cesium.Cartesian3.fromDegrees(o.lon, o.lat, 270)}
              >
                <PointGraphics
                  pixelSize={isLatest ? 8 : 6}
                  color={isLatest ? C.success : C.bg}
                  outlineColor={C.success}
                  outlineWidth={2}
                  disableDepthTestDistance={Number.POSITIVE_INFINITY}
                />
                {layers.labels && isLatest && (
                  <LabelGraphics
                    text="Measured fix"
                    font="600 11px 'JetBrains Mono', monospace"
                    fillColor={C.success}
                    outlineColor={C.bg}
                    outlineWidth={3}
                    style={Cesium.LabelStyle.FILL_AND_OUTLINE}
                    pixelOffset={new Cesium.Cartesian2(12, 12)}
                    horizontalOrigin={Cesium.HorizontalOrigin.LEFT}
                    verticalOrigin={Cesium.VerticalOrigin.TOP}
                    disableDepthTestDistance={Number.POSITIVE_INFINITY}
                  />
                )}
              </Entity>
            );
          })}
        </>
      )}

      {/* Predicted drift track (dashed, distinct from the solid observed track) */}
      {layers.driftTrack && trackPositions.length > 1 && (
        <Entity name={`Drift track · ${focusVessel?.name ?? ''}`}>
          <PolylineGraphics positions={trackPositions} width={2.4} material={dashMaterial} />
        </Entity>
      )}

      {/* Forecast waypoints */}
      {forecast.map((p) => {
        const isSelected = selectedPoint?.hours === p.hours;
        return (
          <Entity
            key={`wp-${p.hours}`}
            name={`Forecast +${p.hours} h`}
            position={Cesium.Cartesian3.fromDegrees(p.position.lon, p.position.lat, 240)}
            onClick={onSelectHour ? () => onSelectHour(p.hours) : undefined}
          >
            <PointGraphics
              pixelSize={isSelected ? 11 : 8}
              color={isSelected ? C.accent : C.bg}
              outlineColor={C.accent}
              outlineWidth={2}
              disableDepthTestDistance={Number.POSITIVE_INFINITY}
            />
            {layers.labels && (
              <LabelGraphics
                text={`+${p.hours}h`}
                font="500 12px 'JetBrains Mono', monospace"
                fillColor={isSelected ? C.accent : C.white}
                outlineColor={C.bg}
                outlineWidth={3}
                style={Cesium.LabelStyle.FILL_AND_OUTLINE}
                pixelOffset={C.hourOffset}
                horizontalOrigin={Cesium.HorizontalOrigin.CENTER}
                verticalOrigin={Cesium.VerticalOrigin.BOTTOM}
                disableDepthTestDistance={Number.POSITIVE_INFINITY}
              />
            )}
          </Entity>
        );
      })}

      {/* Dynamic search-area ellipse at the selected forecast hour */}
      {layers.uncertainty && selectedPoint && searchAxes && searchAreaPositions.length > 2 && (
        <Entity
          name={`Search area +${selectedPoint.hours} h · ${searchAxes.semiMajorKm.toFixed(1)} × ${searchAxes.semiMinorKm.toFixed(1)} km · ${searchAxes.areaKm2.toFixed(0)} km²`}
        >
          <PolygonGraphics
            hierarchy={searchAreaPositions}
            height={0}
            material={C.accent.withAlpha(0.16)}
            outline
            outlineColor={C.accent}
            outlineWidth={2}
          />
        </Entity>
      )}

      {/* Wind and ocean-current vector indicators (simulated environment) */}
      {layers.vectors && environment && (
        <>
          <Entity name={`Simulated wind vector · ${environment.wind.speedKnots.toFixed(0)} kn toward ${String(Math.round(windTowardDeg)).padStart(3, '0')}°`}>
            <PolylineGraphics
              positions={[
                Cesium.Cartesian3.fromDegrees(vectorBase.lon, vectorBase.lat, 3000),
                Cesium.Cartesian3.fromDegrees(windEnd.lon, windEnd.lat, 3000),
              ]}
              width={3}
              material={windArrowMaterial}
            />
            {layers.labels && (
              <LabelGraphics
                text={`WIND ${environment.wind.speedKnots.toFixed(0)} kn → ${String(Math.round(windTowardDeg)).padStart(3, '0')}° ${compassLabel(windTowardDeg)} (simulated)`}
                font="500 11px Inter, sans-serif"
                fillColor={C.azure}
                outlineColor={C.bg}
                outlineWidth={3}
                style={Cesium.LabelStyle.FILL_AND_OUTLINE}
                pixelOffset={new Cesium.Cartesian2(0, -10)}
                horizontalOrigin={Cesium.HorizontalOrigin.CENTER}
                verticalOrigin={Cesium.VerticalOrigin.BOTTOM}
                disableDepthTestDistance={Number.POSITIVE_INFINITY}
              />
            )}
          </Entity>
          <Entity name={`Simulated current vector · ${environment.current.speedKnots.toFixed(1)} kn toward ${String(environment.current.toDirectionDeg).padStart(3, '0')}°`}>
            <PolylineGraphics
              positions={[
                Cesium.Cartesian3.fromDegrees(vectorBase.lon, vectorBase.lat, 3000),
                Cesium.Cartesian3.fromDegrees(currentEnd.lon, currentEnd.lat, 3000),
              ]}
              width={3}
              material={currentArrowMaterial}
            />
            {layers.labels && (
              <LabelGraphics
                text={`CURRENT ${environment.current.speedKnots.toFixed(1)} kn → ${String(environment.current.toDirectionDeg).padStart(3, '0')}° ${compassLabel(environment.current.toDirectionDeg)} (simulated)`}
                font="500 11px Inter, sans-serif"
                fillColor={C.accent}
                outlineColor={C.bg}
                outlineWidth={3}
                style={Cesium.LabelStyle.FILL_AND_OUTLINE}
                pixelOffset={new Cesium.Cartesian2(0, 16)}
                horizontalOrigin={Cesium.HorizontalOrigin.CENTER}
                verticalOrigin={Cesium.VerticalOrigin.TOP}
                disableDepthTestDistance={Number.POSITIVE_INFINITY}
              />
            )}
          </Entity>
        </>
      )}

      {/* Simulated rescue assets: positions, approach paths and planned interception points */}
      {layers.assets &&
        (rescueAssets.length > 0 ? rescueAssets : assets).map((asset) => {
          const isAir = asset.type === 'helicopter' || asset.type === 'aircraft';
          const color =
            asset.status === 'available'
              ? Cesium.Color.fromCssColorString('#38BDF8')
              : asset.status === 'assigned'
                ? C.warn
                : asset.status === 'en route'
                  ? C.azure
                  : asset.status === 'on scene'
                    ? C.success
                    : Cesium.Color.fromCssColorString('#64748B');
          return (
            <Entity key={asset.id} name={`SIM ${isAir ? 'helicopter' : 'rescue vessel'} · ${asset.name} · ${asset.status}${'assignedMissionId' in asset && asset.assignedMissionId ? ` · ${asset.assignedMissionId}` : ''}`} position={Cesium.Cartesian3.fromDegrees(asset.position.lon, asset.position.lat, 270)}>
              <PointGraphics
                pixelSize={isAir ? 12 : 10}
                color={color}
                outlineColor={C.white}
                outlineWidth={2}
                disableDepthTestDistance={Number.POSITIVE_INFINITY}
              />
              {layers.labels && (
                <LabelGraphics
                  text={`SIM ${isAir ? 'HELI' : 'VESSEL'} · ${asset.name} · ${asset.status}${asset.etaMinutes > 0 ? ` · ETA ~${Math.round(asset.etaMinutes)} min` : ''}`}
                  font="500 11px Inter, sans-serif"
                  fillColor={Cesium.Color.fromCssColorString('#BFDBFE')}
                  outlineColor={C.bg}
                  outlineWidth={3}
                  style={Cesium.LabelStyle.FILL_AND_OUTLINE}
                  pixelOffset={new Cesium.Cartesian2(0, 16)}
                  horizontalOrigin={Cesium.HorizontalOrigin.CENTER}
                  verticalOrigin={Cesium.VerticalOrigin.TOP}
                  disableDepthTestDistance={Number.POSITIVE_INFINITY}
                />
              )}
            </Entity>
          );
        })}
      {layers.assets &&
        (rescueAssets.length > 0 ? rescueAssets : assets).map((asset) => {
          const dest = (asset as RescueAsset).destination ?? null;
          if (!dest || (asset.status !== 'assigned' && asset.status !== 'en route')) return null;
          return (
            <Entity key={`approach-${asset.id}`} name={`Simulated approach path · ${asset.name}`}>
              <PolylineGraphics
                positions={[
                  Cesium.Cartesian3.fromDegrees(asset.position.lon, asset.position.lat, 3000),
                  Cesium.Cartesian3.fromDegrees(dest.lon, dest.lat, 3000),
                ]}
                width={2.4}
                material={approachMaterial}
              />
            </Entity>
          );
        })}
      {layers.assets &&
        (rescueAssets.length > 0 ? rescueAssets : assets)
          .filter((asset) => 'destination' in asset && asset.destination && (asset.status === 'assigned' || asset.status === 'en route'))
          .map((asset) => {
            const dest = (asset as RescueAsset).destination ?? null;
            if (!dest) return null;
            return (
              <Entity key={`intercept-${asset.id}`} name={`Planned interception point · ${asset.name} (simulated)`} position={Cesium.Cartesian3.fromDegrees(dest.lon, dest.lat, 280)}>
                <PointGraphics
                  pixelSize={11}
                  color={C.bg}
                  outlineColor={Cesium.Color.fromCssColorString('#38BDF8')}
                  outlineWidth={3}
                  disableDepthTestDistance={Number.POSITIVE_INFINITY}
                />
                {layers.labels && (
                  <LabelGraphics
                    text={`INTERCEPT · ${asset.name} (SIM)`}
                    font="600 10px 'JetBrains Mono', monospace"
                    fillColor={Cesium.Color.fromCssColorString('#38BDF8')}
                    outlineColor={C.bg}
                    outlineWidth={3}
                    style={Cesium.LabelStyle.FILL_AND_OUTLINE}
                    pixelOffset={new Cesium.Cartesian2(12, -10)}
                    horizontalOrigin={Cesium.HorizontalOrigin.LEFT}
                    verticalOrigin={Cesium.VerticalOrigin.BOTTOM}
                    disableDepthTestDistance={Number.POSITIVE_INFINITY}
                  />
                )}
              </Entity>
            );
          })}

      {/* Keep the origin reference used for future ground overlays. */}
      <Entity name="Last known position reference" position={origin} show={false} />
    </Viewer>
  );
}
