import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ORBIT_PRESETS } from '../data/presetsAndLessons';
import { KM_PER_UNIT } from '../physics/orbitalMechanics';
import { followRange, maxSpacecraftSpan } from './framing';
import { Spacecraft } from './spacecraft';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps every preset clear of Earth, including the detailed ISS after loading', async () => {
  // Use the real meshes, skipping only browser image decoding and canvas drawing.
  const context = { fillRect() {}, beginPath() {}, roundRect() {}, fill() {} };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
  vi.stubGlobal('self', globalThis);
  vi.stubGlobal('createImageBitmap', async () => ({}));
  vi.stubGlobal('Image', class {
    set src(_) {
      this.height = 1;
      queueMicrotask(() => this.onload());
    }
  });
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(function (url) {
    const bytes = readFileSync('public/' + url);
    return this.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '');
  });

  const craft = new Spacecraft();
  const up = new Vector3(0, 1, 0);
  const radial = new Vector3(-2, 3, 1).normalize();
  craft.quaternion.setFromUnitVectors(up, radial);

  function checkClearance(altitude) {
    const span = maxSpacecraftSpan(altitude, craft.nadirExtent);
    craft.scale.setScalar(span);
    craft.position.copy(radial).multiplyScalar(1 + altitude);
    craft.updateMatrixWorld(true);
    const vertex = new Vector3();
    let closest = Infinity;
    craft.traverse(node => {
      if (!node.isMesh) return;
      const positions = node.geometry.attributes.position;
      for (let i = 0; i < positions.count; i++) {
        vertex.fromBufferAttribute(positions, i).applyMatrix4(node.matrixWorld);
        closest = Math.min(closest, vertex.dot(radial));
      }
    });
    expect(closest).toBeCloseTo(1 + .35 * altitude, 6);
  }

  for (const { id, elements } of Object.values(ORBIT_PRESETS)) {
    craft.select(id);
    const perigee = elements.a * (1 - elements.e) / KM_PER_UNIT - 1;
    checkClearance(perigee);
    if (id === 'iss') {
      const placeholder = craft.children[0];
      await vi.waitFor(() => expect(craft.children[0] !== placeholder).toBe(true));
      checkClearance(perigee);
      checkClearance(.00001);
    }
  }
});

it('fits the follow view to limited clearance and hides a genuine impact', () => {
  const altitude = 414 / KM_PER_UNIT;
  const span = maxSpacecraftSpan(altitude, .31);
  for (const sensor of [true, false]) {
    for (const ratio of [.32, .72, .80]) {
      const preferred = followRange(altitude, sensor, Infinity, ratio);
      const fitted = followRange(altitude, sensor, span, ratio);
      const desiredSpan = preferred * ratio * (sensor ? .54 : .66);
      if (desiredSpan > span) expect(fitted).toBeLessThan(preferred);
      else expect(fitted).toBe(preferred);
    }
  }
  expect(maxSpacecraftSpan(0, .31)).toBe(0);
  expect(maxSpacecraftSpan(-.05, .31)).toBe(0);
});
