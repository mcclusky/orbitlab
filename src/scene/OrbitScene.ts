import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  DEG2RAD,
  KM_PER_UNIT,
  OrbitalElements,
  OrbitalTelemetry,
  ParamKey,
  computeOrbitBasisScene,
  computeOrbitalTelemetry,
  eciToEarthLocalSurface,
  sampleGroundTrackLocal,
  sampleKeplerEqualAreaSectors,
  sampleOrbitPoints,
} from '../physics/orbitalMechanics';
import { createEarth, createStarfield, sunDirection } from './earthTexture';
import { fieldOfView, fitDistance, followRange, maxSpacecraftSpan, viewDirection } from './framing';
import { SensorCone } from './sensorCone';
import { Spacecraft } from './spacecraft';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';

export interface SceneOverlayOptions {
  angles: boolean;
  planes: boolean;
  vectors: boolean;
  groundTrack: boolean;
  keplerSweeps: boolean;
  speedColor: boolean;
}

export type CameraMode = 'free' | 'polar' | 'equator' | 'follow';

function createTextSprite(text: string, color: string, bg = 'rgba(7, 13, 24, 0.78)'): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.font = '700 38px "Inter", system-ui, -apple-system, sans-serif';
  const metrics = ctx.measureText(text);
  const padX = 24;
  const boxW = Math.min(244, Math.max(76, metrics.width + padX * 2));
  const boxH = 62;
  const x = (canvas.width - boxW) / 2;
  const y = (canvas.height - boxH) / 2;

  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(x, y, boxW, boxH, 16);
  ctx.fill();

  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.renderOrder = 25;
  return sprite;
}

/** Build a filled fan wedge + crisp outer arc ribbon between angle 0 and angleRad */
function buildAngleArcGroup(
  originDir: THREE.Vector3,
  perpDir: THREE.Vector3,
  radius: number,
  angleRad: number,
  colorHex: number,
  opacity: number
): THREE.Group {
  const group = new THREE.Group();
  const absAngle = Math.abs(angleRad);
  if (absAngle < 0.008) return group;

  const segments = Math.max(12, Math.round((absAngle / (Math.PI * 2)) * 96));
  const arcPts: THREE.Vector3[] = [];
  const positions: number[] = [];

  for (let s = 0; s <= segments; s++) {
    const theta = (s / segments) * angleRad;
    const pt = new THREE.Vector3()
      .copy(originDir)
      .multiplyScalar(Math.cos(theta) * radius)
      .addScaledVector(perpDir, Math.sin(theta) * radius);
    arcPts.push(pt);
  }

  for (let s = 0; s < segments; s++) {
    const a = arcPts[s];
    const b = arcPts[s + 1];
    positions.push(0, 0, 0, a.x, a.y, a.z, b.x, b.y, b.z);
  }

  const fanGeo = new THREE.BufferGeometry();
  fanGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const fanMat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: opacity * 0.24,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  group.add(new THREE.Mesh(fanGeo, fanMat));

  const lineGeo = new THREE.BufferGeometry().setFromPoints(arcPts);
  const lineMat = new THREE.LineBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity,
  });
  group.add(new THREE.Line(lineGeo, lineMat));

  return group;
}

function disposeGroupChildren(group: THREE.Group): void {
  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    child.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) {
        (obj as THREE.Mesh).geometry.dispose();
      }
      const mat = (obj as THREE.Mesh).material;
      if (Array.isArray(mat)) {
        mat.forEach((m) => m.dispose());
      } else if (mat) {
        mat.dispose();
      }
    });
  }
}

export class OrbitScene {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;

  private earthGroup: THREE.Group;
  private cloudDrift: THREE.IUniform<number>;
  private frame = document.getElementById('frame')!;
  private autoFrame = true;
  private focalLength = 1;
  private frameWidth = 1;
  private frameHeight = 1;
  private axis = new THREE.Group();
  private groundTrackGroup: THREE.Group;
  private subSatDot: THREE.Mesh;
  private nadirLine: THREE.Line;

  private equatorialPlaneGroup: THREE.Group;
  private orbitalPlaneMesh: THREE.Mesh;
  private primaryOrbitLine: Line2;
  private orbitGlow: Line2;
  private ghostOrbitLine: THREE.Line;
  private markersGroup: THREE.Group;
  private anglesGroup: THREE.Group;
  private keplerGroup: THREE.Group;
  private vectorsGroup: THREE.Group;
  private velocityArrow: THREE.ArrowHelper;
  private gravityArrow: THREE.ArrowHelper;

  readonly sensor = new SensorCone();
  readonly satelliteGroup = new Spacecraft();
  private perigeeSprite: THREE.Sprite;
  private apogeeSprite: THREE.Sprite;
  private ascNodeSprite: THREE.Sprite;
  private vernalSprite: THREE.Sprite;

  private gmstRad = 0;
  private cameraMode: CameraMode = 'free';
  private targetCameraPos: THREE.Vector3 | null = null;
  private targetControlsTarget: THREE.Vector3 | null = null;

  private highlightedParam: ParamKey | null = null;
  private currentElements: OrbitalElements;
  private ghostElements: OrbitalElements | null = null;
  private overlays: SceneOverlayOptions = {
    angles: true,
    planes: true,
    vectors: true,
    groundTrack: true,
    keplerSweeps: false,
    speedColor: true,
  };

  private lastGroundTrackKey = '';
  private resizeObserver: ResizeObserver;

  constructor(container: HTMLElement, initialElements: OrbitalElements) {
    this.container = container;
    this.currentElements = { ...initialElements };

    // Renderer
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    container.appendChild(this.renderer.domElement);

    // Scene & Camera
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#03060c');

    const aspect = (container.clientWidth || window.innerWidth) / (container.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(fieldOfView, aspect, 0.05, 300);
    this.camera.position.set(2.8, 2.0, 3.2);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.enablePan = false;
    this.controls.minDistance = 1.18;
    this.controls.maxDistance = 100;
    this.controls.addEventListener('start', () => {
      this.autoFrame = false;
      this.targetCameraPos = null;
      this.targetControlsTarget = null;
    });

    // Lighting
    this.scene.add(new THREE.HemisphereLight('#edf5ff', '#789bdc', 1.6));
    const key = new THREE.DirectionalLight('#fff6e5', 4.6);
    key.position.copy(sunDirection);
    const rim = new THREE.DirectionalLight('#c3dbff', 2.25);
    rim.position.set(-1, -1, -1);
    this.scene.add(key, rim, createStarfield(this.renderer.getPixelRatio()));

    const { globe, halo, drift } = createEarth(this.sensor.footprint);
    this.scene.add(this.sensor.mesh);
    this.cloudDrift = drift;
    this.earthGroup = new THREE.Group();
    this.earthGroup.add(globe, halo);
    this.scene.add(this.earthGroup, this.axis);

    // Earth Polar Spin Axis
    const axisGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, -1.55, 0),
      new THREE.Vector3(0, 1.55, 0),
    ]);
    const axisMat = new THREE.LineBasicMaterial({ color: '#64748b', transparent: true, opacity: 0.45 });
    this.axis.add(new THREE.Line(axisGeo, axisMat));

    const northLabel = createTextSprite('N', '#cbd5e1', 'rgba(15, 23, 42, 0.72)');
    northLabel.position.set(0, 1.66, 0);
    northLabel.scale.set(0.32, 0.12, 1);
    this.axis.add(northLabel);

    // Ground Track inside Earth's rotating frame
    this.groundTrackGroup = new THREE.Group();
    this.earthGroup.add(this.groundTrackGroup);

    const dotGeo = new THREE.SphereGeometry(0.028, 16, 16);
    const dotMat = new THREE.MeshBasicMaterial({ color: '#38bdf8' });
    this.subSatDot = new THREE.Mesh(dotGeo, dotMat);
    this.earthGroup.add(this.subSatDot);

    const nadirGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    const nadirMat = new THREE.LineDashedMaterial({
      color: '#38bdf8',
      dashSize: 0.06,
      gapSize: 0.04,
      transparent: true,
      opacity: 0.65,
    });
    this.nadirLine = new THREE.Line(nadirGeo, nadirMat);
    this.scene.add(this.nadirLine);

    // Equatorial Reference Plane
    this.equatorialPlaneGroup = this.createEquatorialReference();
    this.scene.add(this.equatorialPlaneGroup);

    this.vernalSprite = createTextSprite('γ 0°', '#34d399');
    this.vernalSprite.scale.set(0.5, 0.19, 1);
    this.equatorialPlaneGroup.add(this.vernalSprite);

    // Orbital Plane Disk
    const orbPlaneGeo = new THREE.BufferGeometry();
    const orbPlaneMat = new THREE.MeshBasicMaterial({
      color: '#818cf8',
      transparent: true,
      opacity: 0.1,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.orbitalPlaneMesh = new THREE.Mesh(orbPlaneGeo, orbPlaneMat);
    this.scene.add(this.orbitalPlaneMesh);

    // Primary Orbit Line
    const path = new LineGeometry();
    const stroke = (linewidth: number, opacity: number) => new Line2(path, new LineMaterial({
      vertexColors: true, linewidth, opacity, transparent: true, depthWrite: false, toneMapped: false,
    }));
    this.primaryOrbitLine = stroke(1.7, 1);
    this.orbitGlow = stroke(5, .13);
    this.primaryOrbitLine.renderOrder = 5;
    this.scene.add(this.primaryOrbitLine, this.orbitGlow);

    // Ghost / Reference Orbit Line
    const ghostGeo = new THREE.BufferGeometry();
    const ghostMat = new THREE.LineDashedMaterial({
      color: '#94a3b8',
      dashSize: 0.18,
      gapSize: 0.12,
      transparent: true,
      opacity: 0.65,
    });
    this.ghostOrbitLine = new THREE.Line(ghostGeo, ghostMat);
    this.ghostOrbitLine.visible = false;
    this.scene.add(this.ghostOrbitLine);

    // Dynamic geometry groups
    this.markersGroup = new THREE.Group();
    this.scene.add(this.markersGroup);

    this.anglesGroup = new THREE.Group();
    this.scene.add(this.anglesGroup);

    this.keplerGroup = new THREE.Group();
    this.scene.add(this.keplerGroup);

    // Floating labels for Perigee, Apogee, Ascending Node
    this.perigeeSprite = createTextSprite('P', '#fb923c');
    this.apogeeSprite = createTextSprite('A', '#38bdf8');
    this.ascNodeSprite = createTextSprite('☊', '#34d399');
    this.scene.add(this.perigeeSprite, this.apogeeSprite, this.ascNodeSprite);

    // Velocity & Gravity Vector Arrows
    this.vectorsGroup = new THREE.Group();
    this.velocityArrow = new THREE.ArrowHelper(
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(),
      0.6,
      0x4ade80,
      0.14,
      0.08
    );
    this.gravityArrow = new THREE.ArrowHelper(
      new THREE.Vector3(-1, 0, 0),
      new THREE.Vector3(),
      0.5,
      0xf87171,
      0.12,
      0.07
    );
    this.vectorsGroup.add(this.velocityArrow, this.gravityArrow);
    this.scene.add(this.vectorsGroup);

    // 3D Spacecraft Model
    this.scene.add(this.satelliteGroup);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);
    this.resizeObserver.observe(this.frame);
    this.handleResize();

  }

  private createEquatorialReference(): THREE.Group {
    const group = new THREE.Group();

    const diskGeo = new THREE.RingGeometry(1.04, 1.0, 96);
    diskGeo.rotateX(-Math.PI / 2);
    const diskMat = new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.06,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const disk = new THREE.Mesh(diskGeo, diskMat);
    disk.name = 'eq-disk';
    group.add(disk);

    // Outer equatorial ring + Vernal Equinox ray (+X)
    const eqRingMat = new THREE.LineBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.24,
    });
    const eqRing = new THREE.LineLoop(new THREE.BufferGeometry(), eqRingMat);
    eqRing.name = 'eq-ring';
    group.add(eqRing);

    const vernalLineMat = new THREE.LineBasicMaterial({
      color: '#34d399',
      transparent: true,
      opacity: 0.72,
    });
    const vernalLine = new THREE.Line(new THREE.BufferGeometry(), vernalLineMat);
    vernalLine.name = 'vernal-line';
    group.add(vernalLine);

    return group;
  }

  public setOverlays(overlays: SceneOverlayOptions, elements = this.currentElements): void {
    this.overlays = { ...overlays };
    this.axis.visible = overlays.planes;
    this.equatorialPlaneGroup.visible = overlays.planes;
    this.orbitalPlaneMesh.visible = overlays.planes;
    this.anglesGroup.visible = overlays.angles;
    this.keplerGroup.visible = overlays.keplerSweeps;
    this.vectorsGroup.visible = overlays.vectors;
    this.groundTrackGroup.visible = overlays.groundTrack;
    this.subSatDot.visible = overlays.groundTrack;
    this.nadirLine.visible = overlays.groundTrack;
    this.ascNodeSprite.visible = overlays.angles && this.currentElements.i >= 1.5;

    this.updateOrbitGeometry(elements);
  }

  public setHighlightedParam(param: ParamKey | null): void {
    if (this.highlightedParam === param) return;
    this.highlightedParam = param;
    this.rebuildAngleArcs(this.currentElements);
  }

  public setGhostOrbit(elements: OrbitalElements | null): void {
    this.ghostElements = elements ? { ...elements } : null;
    this.fitOrbit(this.currentElements);
    if (!elements) {
      this.ghostOrbitLine.visible = false;
      return;
    }
    const pts = sampleOrbitPoints(elements, 220).map(
      (p) => new THREE.Vector3(p.scenePos.x, p.scenePos.y, p.scenePos.z)
    );
    this.ghostOrbitLine.geometry.dispose();
    this.ghostOrbitLine.geometry = new THREE.BufferGeometry().setFromPoints(pts);
    this.ghostOrbitLine.computeLineDistances();
    this.ghostOrbitLine.visible = true;
  }

  public hasGhostOrbit(): boolean {
    return this.ghostElements !== null;
  }

  public setCameraMode(mode: CameraMode, elements: OrbitalElements): void {
    const leavingFollow = this.cameraMode === 'follow' && mode !== 'follow';
    this.controls.enabled = mode !== 'follow';
    this.controls.minDistance = mode === 'follow' ? .15 : 1.18;
    this.primaryOrbitLine.visible = this.orbitGlow.visible = mode !== 'follow';
    this.cameraMode = mode;
    this.autoFrame = true;
    // A straight camera tween from the far side can pass through the globe.
    this.fitOrbit(elements, leavingFollow);
  }

  private fitOrbit(elements: OrbitalElements, immediate = false): void {
    if (this.cameraMode === 'follow' || !this.autoFrame) return;
    const direction = viewDirection(elements, this.cameraMode);
    if (this.cameraMode === 'free' && this.satelliteGroup.kind === 'iss') {
      direction.set(1, .33, -.36).normalize();
    }
    const distance = fitDistance(direction, elements, this.ghostElements,
      this.frameWidth, this.frameHeight, this.focalLength);
    this.targetControlsTarget = new THREE.Vector3();
    this.targetCameraPos = direction.multiplyScalar(distance);
    if (immediate) {
      this.camera.position.copy(this.targetCameraPos);
      this.controls.target.copy(this.targetControlsTarget);
    }
  }

  /** Rebuild orbit trajectory, planes, apsides, Kepler sweeps, and angle arcs whenever orbital elements change */
  public updateOrbitGeometry(elements: OrbitalElements): void {
    this.currentElements = { ...elements };
    this.fitOrbit(elements);
    const tel = computeOrbitalTelemetry(elements);
    const basis = computeOrbitBasisScene(elements);
    const samples = sampleOrbitPoints(elements, 256);

    // 1. Primary Orbit Line with optional velocity gradient
    const positions = new Float32Array(samples.length * 3);
    const colors = new Float32Array(samples.length * 3);

    const slowCol = new THREE.Color('#38bdf8');
    const midCol = new THREE.Color('#2dd4bf');
    const fastCol = new THREE.Color('#fb923c');
    const impactCol = new THREE.Color('#ef4444');
    const solidCol = new THREE.Color('#ff873f');
    const tmpCol = new THREE.Color();

    for (let idx = 0; idx < samples.length; idx++) {
      const s = samples[idx];
      positions[idx * 3] = s.scenePos.x;
      positions[idx * 3 + 1] = s.scenePos.y;
      positions[idx * 3 + 2] = s.scenePos.z;

      if (tel.isImpact) {
        tmpCol.copy(impactCol);
      } else if (this.overlays.speedColor && elements.e > 0.015) {
        if (s.speedNorm < 0.5) {
          tmpCol.lerpColors(slowCol, midCol, s.speedNorm * 2);
        } else {
          tmpCol.lerpColors(midCol, fastCol, (s.speedNorm - 0.5) * 2);
        }
      } else {
        tmpCol.copy(solidCol);
      }

      colors[idx * 3] = tmpCol.r;
      colors[idx * 3 + 1] = tmpCol.g;
      colors[idx * 3 + 2] = tmpCol.b;
    }

    this.primaryOrbitLine.geometry.dispose();
    const orbitGeo = new LineGeometry().setPositions(positions).setColors(colors);
    this.primaryOrbitLine.geometry = this.orbitGlow.geometry = orbitGeo;

    // 2. Orbital Plane translucent filled ellipse
    const planePositions: number[] = [];
    for (let idx = 0; idx < samples.length - 1; idx++) {
      const a = samples[idx].scenePos;
      const b = samples[idx + 1].scenePos;
      planePositions.push(0, 0, 0, a.x, a.y, a.z, b.x, b.y, b.z);
    }
    this.orbitalPlaneMesh.geometry.dispose();
    const orbPlaneGeo = new THREE.BufferGeometry();
    orbPlaneGeo.setAttribute('position', new THREE.Float32BufferAttribute(planePositions, 3));
    this.orbitalPlaneMesh.geometry = orbPlaneGeo;

    // 3. Scale Equatorial Reference Plane to match orbit size
    const eqRadius = Math.max(1.65, (elements.a * (1 + elements.e)) / KM_PER_UNIT * 1.06);
    const eqDisk = this.equatorialPlaneGroup.getObjectByName('eq-disk') as THREE.Mesh;
    eqDisk.geometry.dispose();
    const newDiskGeo = new THREE.RingGeometry(1.03, eqRadius, 96);
    newDiskGeo.rotateX(-Math.PI / 2);
    eqDisk.geometry = newDiskGeo;

    const eqRingPts: THREE.Vector3[] = [];
    for (let k = 0; k < 96; k++) {
      const th = (k / 96) * Math.PI * 2;
      eqRingPts.push(new THREE.Vector3(Math.cos(th) * eqRadius, 0, Math.sin(th) * eqRadius));
    }
    const eqRing = this.equatorialPlaneGroup.getObjectByName('eq-ring') as THREE.LineLoop;
    eqRing.geometry.dispose();
    eqRing.geometry = new THREE.BufferGeometry().setFromPoints(eqRingPts);

    const vernalLine = this.equatorialPlaneGroup.getObjectByName('vernal-line') as THREE.Line;
    vernalLine.geometry.dispose();
    vernalLine.geometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(1.02, 0, 0),
      new THREE.Vector3(eqRadius * 1.08, 0, 0),
    ]);
    this.vernalSprite.position.set(eqRadius * 1.15, 0.05, 0);
    const labelScale = Math.max(0.32, Math.min(1.4, eqRadius * 0.14));
    this.vernalSprite.scale.set(labelScale * 1.25, labelScale * 0.48, 1);

    // 4. Perigee, Apogee, and Ascending Node markers + lines
    disposeGroupChildren(this.markersGroup);
    const pVec = new THREE.Vector3(basis.pHat.x, basis.pHat.y, basis.pHat.z);
    const rPeriUnits = tel.perigeeRadiusKm / KM_PER_UNIT;
    const rApoUnits = tel.apogeeRadiusKm / KM_PER_UNIT;
    const perigeePos = pVec.clone().multiplyScalar(rPeriUnits);
    const apogeePos = pVec.clone().multiplyScalar(-rApoUnits);

    const markerRadius = Math.max(0.032, Math.min(0.14, eqRadius * 0.022));
    const periMarker = new THREE.Mesh(
      new THREE.SphereGeometry(markerRadius, 14, 14),
      new THREE.MeshBasicMaterial({ color: '#fb923c' })
    );
    periMarker.position.copy(perigeePos);
    this.markersGroup.add(periMarker);

    const apoMarker = new THREE.Mesh(
      new THREE.SphereGeometry(markerRadius, 14, 14),
      new THREE.MeshBasicMaterial({ color: '#38bdf8' })
    );
    apoMarker.position.copy(apogeePos);
    this.markersGroup.add(apoMarker);

    // Dashed Line of Apsides
    const apsidesGeo = new THREE.BufferGeometry().setFromPoints([perigeePos, apogeePos]);
    const apsidesLine = new THREE.Line(
      apsidesGeo,
      new THREE.LineDashedMaterial({
        color: '#f59e0b',
        dashSize: eqRadius * 0.04,
        gapSize: eqRadius * 0.03,
        transparent: true,
        opacity: elements.e > 0.01 ? 0.55 : 0.2,
      })
    );
    apsidesLine.computeLineDistances();
    this.markersGroup.add(apsidesLine);

    this.perigeeSprite.position.copy(perigeePos).addScaledVector(pVec, labelScale * 0.45);
    this.perigeeSprite.scale.set(labelScale * 0.85, labelScale * 0.34, 1);
    this.perigeeSprite.visible = elements.e > 0.01 || this.highlightedParam === 'argp' || this.highlightedParam === 'e';

    this.apogeeSprite.position.copy(apogeePos).addScaledVector(pVec, -labelScale * 0.45);
    this.apogeeSprite.scale.set(labelScale * 0.85, labelScale * 0.34, 1);
    this.apogeeSprite.visible = elements.e > 0.01 || this.highlightedParam === 'e';

    this.markersGroup.visible = this.overlays.angles;
    this.perigeeSprite.visible &&= this.overlays.angles;
    this.apogeeSprite.visible &&= this.overlays.angles;

    // Line of Nodes & Ascending Node marker
    const nodeVec = new THREE.Vector3(basis.nodeHat.x, basis.nodeHat.y, basis.nodeHat.z);
    if (elements.i >= 1.5 && this.overlays.angles) {
      // Distance to orbit at ascending node (nu = -argp)
      const nuAsc = -elements.argp * DEG2RAD;
      const rAscUnits = (elements.a * (1 - elements.e * elements.e)) / (1 + elements.e * Math.cos(nuAsc)) / KM_PER_UNIT;
      const nuDesc = Math.PI - elements.argp * DEG2RAD;
      const rDescUnits = (elements.a * (1 - elements.e * elements.e)) / (1 + elements.e * Math.cos(nuDesc)) / KM_PER_UNIT;

      const ascPos = nodeVec.clone().multiplyScalar(rAscUnits);
      const descPos = nodeVec.clone().multiplyScalar(-rDescUnits);

      const nodeMarker = new THREE.Mesh(
        new THREE.SphereGeometry(markerRadius * 1.1, 14, 14),
        new THREE.MeshBasicMaterial({ color: '#34d399' })
      );
      nodeMarker.position.copy(ascPos);
      this.markersGroup.add(nodeMarker);

      const nodeLineGeo = new THREE.BufferGeometry().setFromPoints([descPos, ascPos]);
      const nodeLine = new THREE.Line(
        nodeLineGeo,
        new THREE.LineDashedMaterial({
          color: '#34d399',
          dashSize: eqRadius * 0.045,
          gapSize: eqRadius * 0.03,
          transparent: true,
          opacity: 0.7,
        })
      );
      nodeLine.computeLineDistances();
      this.markersGroup.add(nodeLine);

      this.ascNodeSprite.position.copy(ascPos).add(new THREE.Vector3(0, labelScale * 0.36, 0));
      this.ascNodeSprite.scale.set(labelScale * 0.85, labelScale * 0.34, 1);
      this.ascNodeSprite.visible = true;
    } else {
      this.ascNodeSprite.visible = false;
    }

    // 5. Kepler's 2nd Law Equal-Area Sectors
    disposeGroupChildren(this.keplerGroup);
    if (this.overlays.keplerSweeps) {
      const sectors = sampleKeplerEqualAreaSectors(elements, 12, 12);
      sectors.forEach((arcPts, idx) => {
        const verts: number[] = [];
        for (let k = 0; k < arcPts.length - 1; k++) {
          const a = arcPts[k];
          const b = arcPts[k + 1];
          verts.push(0, 0, 0, a.x, a.y, a.z, b.x, b.y, b.z);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
        const isEven = idx % 2 === 0;
        const mat = new THREE.MeshBasicMaterial({
          color: isEven ? '#22d3ee' : '#f59e0b',
          transparent: true,
          opacity: isEven ? 0.24 : 0.16,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        this.keplerGroup.add(new THREE.Mesh(geo, mat));

        // Radial boundary spoke
        const spokeEnd = arcPts[0];
        const spokeGeo = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(spokeEnd.x, spokeEnd.y, spokeEnd.z),
        ]);
        const spokeMat = new THREE.LineBasicMaterial({
          color: '#e2e8f0',
          transparent: true,
          opacity: 0.28,
        });
        this.keplerGroup.add(new THREE.Line(spokeGeo, spokeMat));
      });
    }

    // 6. 3D Angle Arcs (Ω, i, ω, ν)
    this.rebuildAngleArcs(elements);

    // 7. Ground track curve (recompute when orbital shape/orientation changes)
    const gtKey = `${elements.a.toFixed(0)}_${elements.e.toFixed(3)}_${elements.i.toFixed(1)}_${elements.raan.toFixed(1)}_${elements.argp.toFixed(1)}_${this.overlays.groundTrack}`;
    if (gtKey !== this.lastGroundTrackKey) {
      this.lastGroundTrackKey = gtKey;
      this.rebuildGroundTrack(elements);
    }
  }

  private rebuildAngleArcs(elements: OrbitalElements): void {
    disposeGroupChildren(this.anglesGroup);
    if (!this.overlays.angles) return;

    const basis = computeOrbitBasisScene(elements);
    const rPeriUnits = (elements.a * (1 - elements.e)) / KM_PER_UNIT;
    const baseArcR = Math.max(1.18, Math.min(rPeriUnits * 0.85, (elements.a / KM_PER_UNIT) * 0.65));

    const hl = this.highlightedParam;
    const opacityFor = (key: ParamKey) => (hl === null ? 0.78 : hl === key ? 1.0 : 0.28);

    // 1. RAAN (Ω) arc in equatorial plane from +X (Vernal Equinox) toward -Z (eastward)
    if (elements.raan > 0.5 && elements.i >= 1.0) {
      const raanArc = buildAngleArcGroup(
        new THREE.Vector3(1, 0, 0),
        new THREE.Vector3(0, 0, -1),
        baseArcR * 0.92,
        elements.raan * DEG2RAD,
        0x34d399,
        opacityFor('raan')
      );
      this.anglesGroup.add(raanArc);
    }

    // 2. Inclination (i) wedge perpendicular to Line of Nodes
    if (elements.i > 0.5) {
      const nodeVec = new THREE.Vector3(basis.nodeHat.x, basis.nodeHat.y, basis.nodeHat.z);
      const eqPerp = new THREE.Vector3(0, 1, 0).cross(nodeVec).normalize();
      const incArc = buildAngleArcGroup(
        eqPerp,
        new THREE.Vector3(0, 1, 0),
        baseArcR * 1.04,
        elements.i * DEG2RAD,
        0xa78bfa,
        opacityFor('i')
      );
      this.anglesGroup.add(incArc);
    }

    // 3. Argument of Periapsis (ω) arc inside orbital plane from Ascending Node to Perigee
    if (elements.argp > 0.5 && elements.i >= 1.0) {
      const nodeVec = new THREE.Vector3(basis.nodeHat.x, basis.nodeHat.y, basis.nodeHat.z);
      const wVec = new THREE.Vector3(basis.wHat.x, basis.wHat.y, basis.wHat.z);
      const inPlanePerp = wVec.clone().cross(nodeVec).normalize();
      const argpArc = buildAngleArcGroup(
        nodeVec,
        inPlanePerp,
        baseArcR * 0.78,
        elements.argp * DEG2RAD,
        0xfb7185,
        opacityFor('argp')
      );
      this.anglesGroup.add(argpArc);
    }

    // 4. True Anomaly (ν) arc inside orbital plane from Perigee to Satellite
    if (elements.nu > 0.5) {
      const pVec = new THREE.Vector3(basis.pHat.x, basis.pHat.y, basis.pHat.z);
      const qVec = new THREE.Vector3(basis.qHat.x, basis.qHat.y, basis.qHat.z);
      const nuArc = buildAngleArcGroup(
        pVec,
        qVec,
        baseArcR * 0.62,
        elements.nu * DEG2RAD,
        0xfacc15,
        opacityFor('nu')
      );
      this.anglesGroup.add(nuArc);
    }
  }

  public rebuildGroundTrack(elements: OrbitalElements): void {
    disposeGroupChildren(this.groundTrackGroup);
    if (!this.overlays.groundTrack) return;

    const pts = sampleGroundTrackLocal(elements, this.gmstRad, 1.0, 220).map(
      (p) => new THREE.Vector3(p.x, p.y, p.z)
    );
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.9,
    });
    const line = new THREE.Line(geo, mat);
    line.renderOrder = 6;
    this.groundTrackGroup.add(line);
  }

  /** Fast per-frame update for satellite position, vectors, Earth rotation, and camera */
  public updateSatelliteVisuals(
    elements: OrbitalElements,
    telemetry: OrbitalTelemetry,
    gmstRad: number
  ): void {
    this.earthGroup.rotation.y = gmstRad;
    this.cloudDrift.value -= (gmstRad - this.gmstRad + 2 * Math.PI) % (2 * Math.PI) * .014;

    this.gmstRad = gmstRad;

    const satPos = new THREE.Vector3(
      telemetry.positionScene.x,
      telemetry.positionScene.y,
      telemetry.positionScene.z
    );
    const altitude = satPos.length() - 1;
    const maxSpan = maxSpacecraftSpan(altitude, this.satelliteGroup.nadirExtent);
    const frameRatio = Math.min(this.frameWidth, this.frameHeight) / this.focalLength;
    this.satelliteGroup.position.copy(satPos);
    this.satelliteGroup.visible = altitude > 0;

    // Orient spacecraft nadir-pointing (its -Y dish points toward Earth center)
    const upDir = satPos.clone().normalize();
    this.sensor.update(satPos, upDir);
    const velDir = new THREE.Vector3(
      telemetry.velocityScene.x,
      telemetry.velocityScene.y,
      telemetry.velocityScene.z
    ).normalize();
    const sideDir = new THREE.Vector3().crossVectors(velDir, upDir).normalize();
    const tangent = new THREE.Vector3().crossVectors(upDir, sideDir);
    const rotMat = new THREE.Matrix4().makeBasis(tangent, upDir, sideDir);
    this.satelliteGroup.quaternion.setFromRotationMatrix(rotMat);

    // Velocity & Gravity vectors
    if (this.overlays.vectors) {
      const vecBaseScale = Math.max(0.45, Math.min(2.6, satPos.length() * 0.25));
      const vLen = THREE.MathUtils.clamp((telemetry.speedKmS / 7.5) * vecBaseScale, 0.28, 3.2);
      this.velocityArrow.position.copy(satPos);
      this.velocityArrow.setDirection(velDir);
      this.velocityArrow.setLength(vLen, vLen * 0.24, vLen * 0.14);

      // Gravity scales inversely with r^2
      const gFactor = Math.pow(1 / Math.max(1, satPos.length()), 2);
      const gLen = THREE.MathUtils.clamp(Math.sqrt(gFactor) * vecBaseScale * 1.15, 0.25, 2.2);
      const gravDir = new THREE.Vector3(
        telemetry.gravityDirScene.x,
        telemetry.gravityDirScene.y,
        telemetry.gravityDirScene.z
      );
      this.gravityArrow.position.copy(satPos);
      this.gravityArrow.setDirection(gravDir);
      this.gravityArrow.setLength(gLen, gLen * 0.24, gLen * 0.14);
    }

    // Sub-satellite point & nadir line
    if (this.overlays.groundTrack) {
      const localSurf = eciToEarthLocalSurface(telemetry.positionECI, gmstRad, 1.012);
      this.subSatDot.position.set(localSurf.x, localSurf.y, localSurf.z);

      const worldSurf = satPos.clone().normalize().multiplyScalar(1.012);
      const posAttr = this.nadirLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      posAttr.setXYZ(0, satPos.x, satPos.y, satPos.z);
      posAttr.setXYZ(1, worldSurf.x, worldSurf.y, worldSurf.z);
      posAttr.needsUpdate = true;
      this.nadirLine.computeLineDistances();
    }

    // Update live True Anomaly arc smoothly if visible
    if (this.overlays.angles && Math.abs(this.currentElements.nu - elements.nu) > .2) {
      this.currentElements.nu = elements.nu;
      this.rebuildAngleArcs(this.currentElements);
    }

    // Follow camera or smooth preset camera lerp
    if (this.cameraMode === 'follow') {
      const range = followRange(altitude, !!this.sensor.coverage, maxSpan, frameRatio);
      const offset = upDir.clone().multiplyScalar(.56).addScaledVector(tangent,-.87).addScaledVector(sideDir,.32);
      // For a genuine suborbital impact, keep the camera outside the surface.
      this.controls.target.copy(satPos).addScaledVector(upDir, Math.max(0, -altitude));
      this.camera.position.copy(this.controls.target).addScaledVector(offset, range);
      if (this.sensor.coverage) this.controls.target.addScaledVector(upDir, -range * .075);
      if (this.satelliteGroup.kind === 'polar') {
        // Frame the single wing without moving the nadir imager off the sensor axis.
        const centering = .19 * range * frameRatio;
        this.controls.target.addScaledVector(sideDir, centering);
        this.camera.position.addScaledVector(sideDir, centering);
      }
    } else if (this.targetCameraPos && this.targetControlsTarget) {
      this.camera.position.lerp(this.targetCameraPos, 0.09);
      this.controls.target.lerp(this.targetControlsTarget, 0.09);
      if (this.camera.position.distanceTo(this.targetCameraPos) < 0.04) {
        this.camera.position.copy(this.targetCameraPos);
        this.controls.target.copy(this.targetControlsTarget);
        this.targetCameraPos = null;
        this.targetControlsTarget = null;
      }
    }

    this.controls.update();
    this.camera.updateMatrixWorld();
    // Prefer a legible screen size, subject to the same clearance in every view.
    const depth = -satPos.clone().applyMatrix4(this.camera.matrixWorldInverse).z;
    const follow = this.cameraMode === 'follow';
    const sensorScale = this.sensor.coverage
      ? THREE.MathUtils.lerp(.15, .245, THREE.MathUtils.smoothstep(satPos.length(), 1.12, 1.35))
      : .245;
    const fraction = follow ? (this.sensor.coverage ? .54 : .66)
      : this.overlays.vectors ? .15 : sensorScale;
    const preferredSpan = fraction * frameRatio * Math.max(0, depth);
    this.satelliteGroup.scale.setScalar(Math.min(preferredSpan, maxSpan));
    this.renderer.render(this.scene, this.camera);
  }

  private handleResize(): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const bounds = this.frame.getBoundingClientRect();
    this.camera.setViewOffset(w,h,(w-bounds.width)/2 - bounds.left,(h-bounds.height)/2 - bounds.top,w,h);
    this.focalLength = this.camera.projectionMatrix.elements[5] * h / 2;
    this.frameWidth = Math.max(1, bounds.width);
    this.frameHeight = Math.max(1, bounds.height);
    this.fitOrbit(this.currentElements, true);
    this.renderer.setSize(w, h);
  }

  public zoom(factor: number): void {
    this.autoFrame = false;
    this.targetCameraPos = null;
    this.targetControlsTarget = null;
    this.camera.position.setLength(THREE.MathUtils.clamp(
      this.camera.position.length() * factor, this.controls.minDistance, this.controls.maxDistance
    ));
  }

  public dispose(): void {
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
