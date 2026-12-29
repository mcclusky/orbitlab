import { expect, it } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { ORBIT_PRESETS, GUIDED_LESSONS } from '../data/presetsAndLessons';
import { sampleOrbitPoints } from '../physics/orbitalMechanics';
import { fieldOfView, fitDistance, viewDirection } from './framing';

it.each([[820,586,720], [366,634,844], [366,380,844]])(
  'keeps presets, lessons and their references inside a %i by %i frame',
  (width, height, viewportHeight) => {
    const camera = new PerspectiveCamera(fieldOfView, width / viewportHeight, .05, 300);
    const focalLength = camera.projectionMatrix.elements[5] * viewportHeight / 2;
    const setups = [
      ...GUIDED_LESSONS,
      ...Object.values(ORBIT_PRESETS).map(preset => ({ ...preset, ghostElements: undefined })),
    ];
    for (const {elements,ghostElements} of setups) {
      for (const mode of ['free','polar','equator'] as const) {
        const direction = viewDirection(elements,mode);
        const distance = fitDistance(direction,elements,ghostElements ?? null,width,height,focalLength);
        camera.position.copy(direction).multiplyScalar(distance);
        camera.lookAt(0,0,0);
        camera.updateMatrixWorld();
        let extent = 0;
        for (const orbit of [elements,ghostElements]) {
          if (!orbit) continue;
          for (const {scenePos} of sampleOrbitPoints(orbit,256)) {
            const point = new Vector3().copy(scenePos).project(camera);
            extent = Math.max(extent,Math.abs(point.x),Math.abs(point.y)*viewportHeight/height);
          }
        }
        expect(extent).toBeLessThan(.87);
      }
    }
  }
);
