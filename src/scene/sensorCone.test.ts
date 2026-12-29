import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { sensorCoverage, SensorCone } from './sensorCone';

describe('Nadir sensor', () => {
  it.each([[1.066, 60], [1.5, 30], [6.62, 5]])('intersects the near surface at radius %f and full FOV %f', (r, fov) => {
    const cap = sensorCoverage(r, fov)!;
    expect(Math.atan2(cap.radius, cap.height) * 360 / Math.PI).toBeCloseTo(fov, 8);
    expect(Math.hypot(r - cap.height, cap.radius)).toBeCloseTo(1, 9);
    expect(cap.height).toBeLessThan(r - 1/r);
    expect(cap.limited).toBe(false);
  });

  it('limits wide fields of view to the horizon', () => {
    const cap = sensorCoverage(6.62, 120)!;
    expect(cap.limited).toBe(true);
    expect(6.62 - cap.height).toBeCloseTo(1/6.62);
    expect(cap).toEqual(sensorCoverage(6.62, 20));
  });

  it('follows the spacecraft, hides on impact and clears the footprint when switched off', () => {
    const sensor = new SensorCone();
    const direction = new Vector3(2, -4, 1).normalize();
    const position = direction.clone().multiplyScalar(1.5);
    sensor.fov = 45;
    sensor.update(position, direction);
    expect(sensor.mesh.position.equals(position)).toBe(true);
    expect(new Vector3(0, -1, 0).applyQuaternion(sensor.mesh.quaternion).dot(direction)).toBeCloseTo(-1);
    expect(sensor.footprint.w).toBeGreaterThan(0);
    sensor.update(direction.clone().multiplyScalar(.9), direction);
    expect(sensor.mesh.visible).toBe(false);
    sensor.fov = 0;
    sensor.update(position, direction);
    expect(sensor.footprint.w).toBe(0);
    expect(sensor.mesh.visible).toBe(false);
  });
});
