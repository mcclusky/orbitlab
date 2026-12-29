import { MathUtils, Vector3 } from 'three';
import { DEG2RAD, OrbitalElements, sampleOrbitPoints } from '../physics/orbitalMechanics';

export const fieldOfView = 44;

// Keep at least 35% of the true altitude clear below even the lowest antenna.
// Every vertex is then above a plane tangent to a sphere larger than Earth.
export function maxSpacecraftSpan(altitude: number, nadirExtent: number) {
  if (altitude <= 0) return 0;
  return nadirExtent > 0 ? .65 * altitude / nadirExtent : Infinity;
}

export function followRange(altitude: number, sensor: boolean, maxSpan: number, frameRatio: number) {
  const preferred = altitude * (sensor ? 5.2 : 7);
  // Bring the camera closer when the safe model size would leave it too small.
  const framed = maxSpan / (frameRatio * (sensor ? .54 : .66));
  return MathUtils.clamp(Math.min(preferred, framed), .18, 1.34);
}

export function viewDirection(elements: OrbitalElements, mode: 'free' | 'equator' | 'polar') {
  if (mode === 'polar') return new Vector3(.001, 1, .001).normalize();
  if (mode === 'equator') {
    const angle = elements.raan * DEG2RAD;
    return new Vector3(Math.cos(angle), .14, -Math.sin(angle)).normalize();
  }
  return new Vector3(1, .36, 0).normalize();
}

/** Fit Earth's silhouette, the orbit and an optional comparison in the clear
 * region of an off-axis perspective camera. All dimensions are CSS pixels. */
export function fitDistance(
  direction: Vector3, elements: OrbitalElements, reference: OrbitalElements | null,
  width: number, height: number, focalLength: number
) {
  const right = new Vector3().crossVectors(new Vector3(0,1,0), direction).normalize();
  const up = new Vector3().crossVectors(direction, right);
  const earthDiameter = Math.min(height * .78, width * (height > width ? .62 : .51));
  let distance = Math.hypot(1, 2 * focalLength / earthDiameter);
  const point = new Vector3();
  for (const orbit of [elements, reference]) {
    if (!orbit) continue;
    for (const { scenePos } of sampleOrbitPoints(orbit, 128)) {
      point.copy(scenePos);
      // Solve the perspective divide for the nearest permitted camera distance.
      const depth = point.dot(direction);
      const x = Math.abs(point.dot(right)) / (width * .43);
      const y = Math.abs(point.dot(up)) / (height * .42);
      distance = Math.max(distance, depth + focalLength * Math.max(x, y));
    }
  }
  return distance;
}
