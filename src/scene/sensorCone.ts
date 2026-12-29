import * as THREE from 'three';
import { DEG2RAD, EARTH_RADIUS_KM } from '../physics/orbitalMechanics';

// Radius is measured in Earth radii. Only rays that actually reach the surface
// contribute to the footprint, even when the camera sees past the horizon.
export function sensorCoverage(radius: number, fullFov: number) {
  if (radius <= 1 || fullFov <= 0) return null;
  const halfAngle = fullFov * DEG2RAD / 2;
  const horizon = Math.asin(1 / radius);
  const limited = halfAngle >= horizon;
  const angle = limited ? Math.acos(1 / radius)
    : Math.asin(radius * Math.sin(halfAngle)) - halfAngle;
  return {
    limited,
    widthKm: 2 * angle * EARTH_RADIUS_KM,
    chord: 2 * Math.sin(angle / 2),
    radius: Math.sin(angle),
    height: radius - Math.cos(angle),
  };
}

const axis = new THREE.Vector3(0, 1, 0);

export class SensorCone {
  // xyz is the sub-satellite point, w is the chord to the footprint rim.
  readonly footprint = new THREE.Vector4(0, 0, 0, 0);
  readonly mesh = new THREE.Mesh(
    new THREE.ConeGeometry(1, 1, 128, 1, true).translate(0, -.5, 0),
    new THREE.ShaderMaterial({
      transparent: true, side: THREE.DoubleSide, depthWrite: false,
      vertexShader: `
        varying vec3 n, eye;
        void main() {
          vec4 p = modelViewMatrix * vec4(position, 1.);
          n = normalMatrix * normal;
          eye = -p.xyz;
          gl_Position = projectionMatrix * p;
        }
      `,
      fragmentShader: `
        varying vec3 n, eye;
        void main() {
          float edge = 1. - abs(dot(normalize(n), normalize(eye)));
          float opacity = .105 + .16 * pow(edge, 3.) + .48 * pow(edge, 24.);
          gl_FragColor = vec4(.14, .89, 1., opacity);
        }
      `,
    })
  );

  fov = 0;
  coverage: ReturnType<typeof sensorCoverage> = null;

  update(position: THREE.Vector3, radial: THREE.Vector3) {
    const cap = sensorCoverage(position.length(), this.fov);
    this.coverage = cap;
    this.mesh.visible = !!cap;
    if (!cap) {
      this.footprint.w = 0;
      return;
    }
    this.mesh.position.copy(position);
    this.mesh.quaternion.setFromUnitVectors(axis, radial);
    this.mesh.scale.set(cap.radius, cap.height, cap.radius);
    this.footprint.set(radial.x, radial.y, radial.z, cap.chord);
  }
}
