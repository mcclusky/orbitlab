import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { SpacecraftKind } from '../data/presetsAndLessons';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

function photovoltaicCells() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 384;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#8da6cc';
  ctx.fillRect(0, 0, 512, 384);
  for (let y = 0; y < 384; y += 48) {
    for (let x = 0; x < 512; x += 64) {
      ctx.fillStyle = (x + y) % 3 ? '#123477' : '#1a4089';
      ctx.beginPath();
      ctx.roundRect(x + 1, y + 1, 62, 46, 5);
      ctx.fill();
      ctx.fillStyle = '#4974b5';
      for (let j = 5; j < 46; j += 4) ctx.fillRect(x + 4, y + j, 56, 1);
      ctx.fillStyle = '#c0d0e8';
      ctx.fillRect(x + 31, y, 1, 48);
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

// Local +X follows the flight path, +Y points away from Earth and Z spans the wings.
function buildModel(kind: SpacecraftKind) {
  const craft = new THREE.Group();
  const parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const metal = (color: string, metalness = .42, roughness = .34) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness, side: THREE.DoubleSide });
  const silver = metal('#ccd7e2');
  const ceramic = metal('#f8f7eb', .15);
  const dark = metal('#253042');
  const gold = metal('#ffa928', .56, .41);
  const copper = metal('#b66e16');
  const cells = photovoltaicCells();
  const solar = new THREE.MeshStandardMaterial({
    map: cells, emissiveMap: cells, emissive: 0x809fff, emissiveIntensity: .65,
    roughness: .36, metalness: .28, side: THREE.DoubleSide,
  });
  function add(mat: THREE.Material, geo: THREE.BufferGeometry, x: number, y: number, z: number) {
    if (!parts.has(mat)) parts.set(mat, []);
    parts.get(mat)!.push(geo.translate(x, y, z));
  }
  function box(mat: THREE.Material, w: number, h: number, d: number, x = 0, y = 0, z = 0) {
    add(mat, new THREE.BoxGeometry(w,h,d), x,y,z);
  }
  function rod(mat: THREE.Material, radius: number, from: number[], to: number[]) {
    const a = new THREE.Vector3(...from);
    const b = new THREE.Vector3(...to);
    const center = a.clone().lerp(b, .5);
    const tube = new THREE.CylinderGeometry(radius,radius,a.distanceTo(b),12);
    tube.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0,1,0), b.sub(a).normalize()
    ));
    add(mat, tube, center.x,center.y,center.z);
  }

  function array(side: number, start: number, length: number, width: number, count: number) {
    rod(dark,.095,[0,0,0],[0,0,side*start]);
    rod(silver,.13,[0,0,side*(start-.38)],[0,0,side*(start-.16)]);
    const segment = length/count;
    for (let i=0; i<count; i++) {
      const z = side * (start + (i+.5)*segment);
      box(silver,.055,width,segment-.03,0,0,z);
      for (const face of [-1,1]) {
        add(solar,new THREE.PlaneGeometry(segment-.1,width-.09).rotateY(face*Math.PI/2),face*.031,0,z);
        box(copper,.016,.032,segment-.04,face*.046,0,z);
      }
    }
  }

  function dish(position: number[], axis: number[], radius: number) {
    const direction = new THREE.Vector3(...axis).normalize();
    const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),direction);
    const offset = new THREE.Vector3(...position);
    const bowl = Array.from({length:15}, (_,i) => new THREE.Vector2(i/14, .32*(i/14)**2));
    const surface = new THREE.LatheGeometry(bowl,40).scale(radius,radius,radius);
    add(ceramic,surface.applyQuaternion(turn),offset.x,offset.y,offset.z);
    const lip = offset.clone().addScaledVector(direction,radius*.32);
    add(silver,new THREE.TorusGeometry(radius,.024,8,40).rotateX(Math.PI/2).applyQuaternion(turn),lip.x,lip.y,lip.z);
    const feed = offset.clone().addScaledVector(direction,radius*.78);
    for (let i=0; i<3; i++) {
      const angle = i * Math.PI * 2/3;
      const edge = new THREE.Vector3(Math.cos(angle),0,Math.sin(angle))
        .applyQuaternion(turn).multiplyScalar(radius).add(lip);
      rod(dark,.018,edge.toArray(),feed.toArray());
    }
    add(gold,new THREE.SphereGeometry(.085,12,8),feed.x,feed.y,feed.z);
  }

  if (kind === 'gps') {
    // Navigation payload with a circular array of Earth-facing L-band antennas.
    box(gold,1.72,1.93,1.67);
    for (const s of [-1,1]) {
      array(s,1.48,3.52,1.62,2);
      box(ceramic,.07,1.74,1.45,s*.87,0,0);
      for (let i=-2;i<=2;i++) box(silver,.04,1.63,.027,s*.92,0,i*.27);
      rod(silver,.035,[.52*s,.9,0],[.52*s,1.53,0]);
    }
    box(dark,1.8,.12,1.76,0,.98);
    box(ceramic,1.64,.2,1.58,0,1.11);
    rod(dark,1.06,[0,-.92,0],[0,-1.16,0]);
    rod(ceramic,1,[0,-1.15,0],[0,-1.22,0]);
    for (let i=0;i<12;i++) {
      const x = .78*Math.cos(i*Math.PI/6), z = .78*Math.sin(i*Math.PI/6);
      rod(gold,.115,[x,-1.21,z],[x,-1.57,z]);
      rod(ceramic,.08,[x,-1.56,z],[x,-1.64,z]);
    }
    rod(silver,.38,[0,-1.22,0],[0,-1.47,0]);
  }

  if (kind === 'geo') {
    // Communications platform with twin deployable reflectors.
    box(gold,1.55,2.1,1.5);
    for (const s of [-1,1]) {
      array(s,1.24,3.76,.89,4);
      box(ceramic,.06,1.78,1.36,.79*s,0,0);
      for (let n=-3;n<=3;n++) box(dark,.022,.11,1.1,.83*s,.18*n,0);
      rod(silver,.08,[.55*s,-.18,0],[1.26*s,-.4,0]);
      dish([1.25*s,-.43,0],[.82*s,-1,.17],1.05);
    }
    rod(dark,.34,[0,1,0],[0,1.22,0]);
    add(silver,new THREE.CylinderGeometry(.35,.16,.42,24,1,true),0,1.43,0);
    rod(ceramic,.48,[0,-1,0],[0,-1.3,0]);
  }

  if (kind === 'molniya') {
    // Six radial paddles and paired parabolic antennas.
    add(silver,new THREE.CylinderGeometry(.81,1.05,2.38,24),0,0,0);
    for (const y of [-1.14,-.5,.46,1.13]) rod(dark,1.02-y*.1,[0,y,0],[0,y+.075,0]);
    for (let i=0;i<6;i++) {
      const a = i*Math.PI/3;
      const dx = Math.sin(a), dz = Math.cos(a);
      rod(gold,.075,[.72*dx,0,.72*dz],[1.62*dx,0,1.62*dz]);
      for (let j=0;j<3;j++) {
        const r = 2.12+j*1.14;
        add(silver,new THREE.BoxGeometry(1.03,.078,1.115).rotateY(a),r*dx,0,r*dz);
        for (const face of [-1,1]) {
          add(solar,new THREE.PlaneGeometry(.96,1.05).rotateX(Math.PI/2).rotateY(a),r*dx,.042*face,r*dz);
        }
      }
    }
    for (const side of [-1,1]) {
      rod(gold,.07,[.45*side,-1,0],[1.06*side,-1.9,0]);
      dish([1.06*side,-1.86,0],[.35*side,-1,0],.9);
    }
    rod(gold,.55,[0,1.16,0],[0,1.8,0]);
    rod(silver,.05,[0,1.7,0],[0,2.82,0]);
  }

  if (kind === 'polar') {
    // Single-wing Earth observation satellite and baffled imaging telescope.
    array(1,1.9,6.3,2.6,4);
    box(gold,2.46,2.26,2.9);
    box(ceramic,2.54,.33,3.03,0,1.24);
    for (const s of [-1,1]) {
      box(silver,.07,2.1,.89,1.24*s,0,.88);
      box(dark,.06,.74,1.27,1.25*s,.35,-.41);
      for (let n=-2;n<=2;n++) box(ceramic,.04,.062,1.15,1.3*s,.35+n*.13,-.41);
    }
    rod(dark,1.09,[0,-1.08,0],[0,-2.53,0]);
    for (const y of [-1.26,-1.72,-2.45]) rod(silver,1.13,[0,y,0],[0,y-.09,0]);
    rod(solar,.84,[0,-2.53,0],[0,-2.56,0]);
    dish([0,.13,-1.44],[0,-.43,-1],.78);
  }

  if (kind === 'gto') {
    // Transfer stage with an attached payload, folded panels and main engine.
    const barrel = (mat: THREE.Material, r: number, x1: number, x2: number) =>
      rod(mat,r,[x1,0,0],[x2,0,0]);
    barrel(ceramic,1.15,-2.9,1.45);
    for (const x of [-2.94,-2.58,-.62,1.28]) barrel(dark,1.18,x,x+.12);
    barrel(silver,.79,1.5,1.98);
    for (const s of [-1,1]) {
      rod(silver,.068,[-2.75,1.15*s,0],[1.32,1.15*s,0]);
      box(solar,2.35,1.55,.12,3.18,0,.99*s);
      for (let i=0;i<4;i++) box(silver,.055,1.61,.16,2.04+i*.75,0,s);
      rod(gold,.09,[-2.82,.78*s,0],[-3.71,.48*s,0]);
    }
    box(gold,2.52,1.91,1.91,3.2);
    barrel(silver,.82,4.45,4.68);
    barrel(dark,.53,-3.72,-2.9);
    add(silver,new THREE.CylinderGeometry(1,.38,1.37,36,1,true).rotateZ(Math.PI/2),-4.28,0,0);
    for (let n=0;n<8;n++) {
      add(dark,new THREE.TorusGeometry(.4+n*.078,.036,8,32).rotateY(Math.PI/2),-3.63-n*.185,0,0);
    }
  }

  if (kind === 'iss') {
    // Lightweight station silhouette while the detailed local GLB decodes.
    box(silver,.32,.32,9.8);
    rod(ceramic,.32,[-2.7,0,0],[2.7,0,0]);
    for (const s of [-1,1]) for (const z of [2.85,4.28]) {
      for (const x of [-1.82,1.82]) {
        add(solar,new THREE.PlaneGeometry(3.2,1.1).rotateX(Math.PI/2),x,0,z*s);
      }
    }
  }

  if (kind === 'explorer') {
    // Thermal blanket with irregular folded facets over the central bus.
    const blanket = new THREE.BoxGeometry(1.24,1.12,1.24,22,18,22).toNonIndexed();
    const v = blanket.getAttribute('position');
    for (let i = 0; i < v.count; i++) {
      const f = 1 + .023 * Math.sin(v.getX(i)*83 + v.getY(i)*172 + v.getZ(i)*53)
        * Math.cos(v.getX(i)*43 - v.getY(i)*153 + v.getZ(i)*82);
      v.setXYZ(i,v.getX(i)*f,v.getY(i)*f,v.getZ(i)*f);
    }
    blanket.computeVertexNormals();
    add(gold, blanket, 0,0,0);
    box(ceramic, 1.33,.26,1.32, 0,.7);
    box(dark, 1.35,.05,1.34, 0,.58);
    box(silver, 1.33,.1,1.33, 0,-.58);
    for (const sign of [-1,1]) {
      box(copper, 1.3,.034,1.3, 0,.39*sign);
      for (const edge of [-1,1]) box(silver, .07,1.12,.07, .62*sign,0,.62*edge);
      for (let i = -3; i <= 3; i++) box(dark,.012,.13,.084,.67*sign,.71,i*.145);
      box(dark,.056,.46,.63,.644*sign,-.02);
      add(silver,new THREE.CylinderGeometry(.225,.225,.09,24).rotateZ(Math.PI/2),.705*sign,0,0);
      add(dark,new THREE.CylinderGeometry(.165,.165,.11,24).rotateZ(Math.PI/2),.76*sign,0,0);
      // Array drives, forked booms and hinged solar modules.
      rod(silver,.078,[0,0,.62*sign],[0,0,1.33*sign]);
      rod(dark,.145,[0,0,.67*sign],[0,0,.92*sign]);
      for (const end of [-1,1]) {
        rod(silver,.026,[0,0,.97*sign],[0,end*.53,1.32*sign]);
        rod(gold,.019,[.035,end*.51,1.28*sign],[.035,end*.51,4.99*sign]);
      }
      for (let m = 0; m < 3; m++) {
        const z = (1.9 + m * 1.24) * sign;
        box(silver,.048,1.13,1.21,0,0,z);
        for (const side of [-1,1]) {
          add(solar,new THREE.PlaneGeometry(1.15,1.055).rotateY(side * Math.PI/2),side*.028,0,z);
          box(silver,.012,.016,1.14,side*.037,0,z);
          box(silver,.012,1.06,.018,side*.037,0,z);
        }
      }
      rod(silver,.024,[.43*sign,.8,.35],[.55*sign,1.46,.39]);
      rod(ceramic,.05,[.54*sign,1.38,.39],[.55*sign,1.53,.39]);
    }
    // Nadir dish and tripod supporting the feed horn.
    rod(dark,.22,[0,-.63,0],[0,-.88,0]);
    const profile = Array.from({length:16}, (_,i) => new THREE.Vector2(.044*i,-.86-.001*i*i));
    add(ceramic, new THREE.LatheGeometry(profile,48),0,0,0);
    add(silver,new THREE.TorusGeometry(.66,.022,8,48).rotateX(Math.PI/2),0,-1.085,0);
    for (let a = 0; a < 6; a += Math.PI*2/3) {
      rod(silver,.018,[.57*Math.cos(a),-1.04,.57*Math.sin(a)],[0,-1.43,0]);
    }
    rod(gold,.08,[0,-1.34,0],[0,-1.53,0]);
    rod(silver,.28,[0,.83,0],[0,.94,0]);
    rod(ceramic,.22,[0,.94,0],[0,1.12,0]);
  }

  // One draw per finish, independent of the number of individual fittings.
  for (const [material, shapes] of parts) {
    craft.add(new THREE.Mesh(mergeGeometries(shapes.map(g => g.index ? g.toNonIndexed() : g)), material));
  }
  return craft;
}

// Measure once in the actual model orientation, including all child transforms.
// The local -Y direction always points toward Earth, regardless of camera view.
function frameModel(model: THREE.Group, centerOnBus = false) {
  const bounds = new THREE.Box3().setFromObject(model, true);
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  if (centerOnBus) center.z = 0; // The single polar array extends out to one side.
  model.position.sub(center);
  const frame = new THREE.Group();
  frame.add(model);
  const span = Math.max(size.x, size.y, size.z);
  frame.scale.setScalar(1 / span);
  return { frame, nadirExtent: (center.y - bounds.min.y) / span };
}

export class Spacecraft extends THREE.Group {
  private models = new Map<SpacecraftKind, ReturnType<typeof frameModel>>();
  kind: SpacecraftKind = 'explorer';

  select(kind: SpacecraftKind) {
    if (this.kind === kind && this.children.length) return;
    this.kind = kind;
    this.clear();
    let model = this.models.get(kind);
    if (!model) {
      model = frameModel(buildModel(kind), kind === 'polar');
      this.models.set(kind, model);
      if (kind === 'iss') this.loadStation();
    }
    this.add(model.frame);
  }

  get nadirExtent() {
    return this.models.get(this.kind)!.nadirExtent;
  }

  private async loadStation() {
    try {
      const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
      const { scene } = await loader.loadAsync('./models/iss.glb');
      // NASA's +Z docking axis points forward. Keep the main truss cross-track.
      scene.rotation.y = Math.PI / 2;
      scene.traverse(child => {
        if (child instanceof THREE.Mesh && child.material.isMeshStandardMaterial) {
          child.material.metalness = Math.min(child.material.metalness, .32);
        }
      });
      const station = frameModel(scene);
      const preview = this.models.get('iss')!;
      this.models.set('iss', station);
      if (this.kind === 'iss') {
        this.remove(preview.frame);
        this.add(station.frame);
      }
      preview.frame.traverse(child => {
        if (child instanceof THREE.Mesh) {
          child.geometry.dispose();
          child.material.map?.dispose();
          child.material.dispose();
        }
      });
    } catch (error) {
      console.warn('Using simplified station geometry.', error);
    }
  }
}
