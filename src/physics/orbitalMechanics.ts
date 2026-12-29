export const MU_EARTH = 398600.4418; // km^3 / s^2 (GM of Earth)
export const EARTH_RADIUS_KM = 6371.0; // Mean Earth radius in km
export const ATMOSPHERE_ALT_KM = 160.0; // Rapid atmospheric decay threshold
export const SIDEREAL_DAY_SEC = 86164.0905; // Earth sidereal rotation period
export const EARTH_ROTATION_RATE = (2 * Math.PI) / SIDEREAL_DAY_SEC; // rad/s
export const KM_PER_UNIT = 6371.0; // 1 Three.js world unit = 1 Earth radius

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

export type ParamKey = 'a' | 'e' | 'i' | 'raan' | 'argp' | 'nu';

export interface OrbitalElements {
  /** Semi-major axis in km */
  a: number;
  /** Eccentricity (0 <= e < 1) */
  e: number;
  /** Inclination in degrees (0..180) */
  i: number;
  /** Right Ascension of Ascending Node (Ω) in degrees (0..360) */
  raan: number;
  /** Argument of Periapsis (ω) in degrees (0..360) */
  argp: number;
  /** True Anomaly (ν) in degrees (0..360) */
  nu: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type OrbitRegime =
  | 'Sub-Orbital Impact'
  | 'Atmospheric Decay'
  | 'LEO'
  | 'MEO'
  | 'GEO'
  | 'GSO'
  | 'HEO';

export interface OrbitalTelemetry {
  positionECI: Vec3; // km
  velocityECI: Vec3; // km/s
  positionScene: Vec3; // Three.js units (Y-up)
  velocityScene: Vec3; // km/s in Three.js axis orientation
  gravityDirScene: Vec3; // unit vector toward Earth center
  radiusKm: number;
  altitudeKm: number;
  speedKmS: number;
  perigeeRadiusKm: number;
  apogeeRadiusKm: number;
  perigeeAltKm: number;
  apogeeAltKm: number;
  speedAtPerigeeKmS: number;
  speedAtApogeeKmS: number;
  periodSec: number;
  meanMotionRadS: number;
  specificEnergyMJKg: number;
  angularMomentumKm2S: number;
  meanAnomalyDeg: number;
  eccentricAnomalyDeg: number;
  isRetrograde: boolean;
  isImpact: boolean;
  isAtmosphericDecay: boolean;
  regime: OrbitRegime;
}

export interface OrbitBasis {
  /** Unit vector pointing toward Perigee (eccentricity direction) in Three.js space */
  pHat: Vec3;
  /** Unit vector 90 deg prograde from Perigee in orbital plane (Three.js space) */
  qHat: Vec3;
  /** Unit orbit normal / angular momentum vector (Three.js space) */
  wHat: Vec3;
  /** Unit vector pointing toward Ascending Node in equatorial plane (Three.js space) */
  nodeHat: Vec3;
  /** Unit vector pointing toward Vernal Equinox (+X) */
  vernalHat: Vec3;
}

export interface OrbitSamplePoint {
  scenePos: Vec3;
  speedKmS: number;
  speedNorm: number; // 0 at apogee, 1 at perigee
  nuRad: number;
}

export function normalizeAngleDeg(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

export function normalizeAngleRad(rad: number): number {
  const tau = 2 * Math.PI;
  const m = rad % tau;
  return m < 0 ? m + tau : m;
}

/**
 * Right-handed transform from Physics ECI (X=Vernal Equinox, Y=90°E, Z=North)
 * to Three.js Y-up coordinates (X=Vernal Equinox, Y=North, Z=-Y_eci).
 */
export function eciToScene(v: Vec3, scale = 1): Vec3 {
  return {
    x: v.x * scale,
    y: v.z * scale,
    z: -v.y * scale,
  };
}

/** Convert True Anomaly (rad) -> Eccentric Anomaly (rad) */
export function trueToEccentricAnomaly(nuRad: number, e: number): number {
  const halfNu = nuRad / 2;
  const factor = Math.sqrt((1 - e) / (1 + e));
  const E = 2 * Math.atan2(factor * Math.sin(halfNu), Math.cos(halfNu));
  return normalizeAngleRad(E);
}

/** Convert Eccentric Anomaly (rad) -> Mean Anomaly (rad) via Kepler's equation */
export function eccentricToMeanAnomaly(ERad: number, e: number): number {
  return normalizeAngleRad(ERad - e * Math.sin(ERad));
}

/** Solve Kepler's Equation M = E - e*sin(E) for E via Newton-Raphson */
export function meanToEccentricAnomaly(MRad: number, e: number): number {
  const M = normalizeAngleRad(MRad);
  if (e < 1e-8) return M;

  // Good initial guess for both low and high eccentricity
  let E = e < 0.8 ? M + e * Math.sin(M) : Math.PI;
  for (let iter = 0; iter < 15; iter++) {
    const f = E - e * Math.sin(E) - M;
    const fPrime = 1 - e * Math.cos(E);
    const delta = f / fPrime;
    E -= delta;
    if (Math.abs(delta) < 1e-11) break;
  }
  return normalizeAngleRad(E);
}

/** Convert Eccentric Anomaly (rad) -> True Anomaly (rad) */
export function eccentricToTrueAnomaly(ERad: number, e: number): number {
  const halfE = ERad / 2;
  const factor = Math.sqrt((1 + e) / (1 - e));
  const nu = 2 * Math.atan2(factor * Math.sin(halfE), Math.cos(halfE));
  return normalizeAngleRad(nu);
}

/** Advance True Anomaly by elapsed simulation time dtSec using Kepler's 2nd Law */
export function advanceTrueAnomaly(el: OrbitalElements, dtSec: number): number {
  const n = Math.sqrt(MU_EARTH / (el.a * el.a * el.a)); // rad/s
  const E0 = trueToEccentricAnomaly(el.nu * DEG2RAD, el.e);
  const M0 = eccentricToMeanAnomaly(E0, el.e);
  const M1 = normalizeAngleRad(M0 + n * dtSec);
  const E1 = meanToEccentricAnomaly(M1, el.e);
  const nu1 = eccentricToTrueAnomaly(E1, el.e);
  return normalizeAngleDeg(nu1 * RAD2DEG);
}

/** Compute perifocal-to-ECI rotation basis vectors */
function computePerifocalBasisECI(el: OrbitalElements): { p: Vec3; q: Vec3; w: Vec3; node: Vec3 } {
  const i = el.i * DEG2RAD;
  const O = el.raan * DEG2RAD;
  const w = el.argp * DEG2RAD;

  const cosO = Math.cos(O);
  const sinO = Math.sin(O);
  const cosI = Math.cos(i);
  const sinI = Math.sin(i);
  const cosW = Math.cos(w);
  const sinW = Math.sin(w);

  // Perifocal X-axis (toward perigee) in ECI
  const p: Vec3 = {
    x: cosO * cosW - sinO * sinW * cosI,
    y: sinO * cosW + cosO * sinW * cosI,
    z: sinW * sinI,
  };

  // Perifocal Y-axis (90 deg ahead of perigee in orbital plane) in ECI
  const q: Vec3 = {
    x: -cosO * sinW - sinO * cosW * cosI,
    y: -sinO * sinW + cosO * cosW * cosI,
    z: cosW * sinI,
  };

  // Perifocal Z-axis (orbit normal / angular momentum direction) in ECI
  const wVec: Vec3 = {
    x: sinO * sinI,
    y: -cosO * sinI,
    z: cosI,
  };

  // Ascending node unit vector in equatorial plane
  const node: Vec3 = {
    x: cosO,
    y: sinO,
    z: 0,
  };

  return { p, q, w: wVec, node };
}

export function computeOrbitBasisScene(el: OrbitalElements): OrbitBasis {
  const { p, q, w, node } = computePerifocalBasisECI(el);
  return {
    pHat: eciToScene(p),
    qHat: eciToScene(q),
    wHat: eciToScene(w),
    nodeHat: eciToScene(node),
    vernalHat: { x: 1, y: 0, z: 0 },
  };
}

export function classifyOrbit(el: OrbitalElements, perigeeAltKm: number, apogeeAltKm: number, periodSec: number): OrbitRegime {
  if (perigeeAltKm <= 0) return 'Sub-Orbital Impact';
  if (perigeeAltKm < ATMOSPHERE_ALT_KM) return 'Atmospheric Decay';
  if (Math.abs(periodSec - SIDEREAL_DAY_SEC) < 600) {
    if (el.i < 2.0 && el.e < 0.02) return 'GEO';
    return 'GSO';
  }
  if (el.e >= 0.25) return 'HEO';
  if (apogeeAltKm <= 2000) return 'LEO';
  return 'MEO';
}

/** Full state vector & telemetry for the given Keplerian elements */
export function computeOrbitalTelemetry(el: OrbitalElements): OrbitalTelemetry {
  const { a, e } = el;
  const nuRad = el.nu * DEG2RAD;
  const semiLatus = a * (1 - e * e);

  const cosNu = Math.cos(nuRad);
  const sinNu = Math.sin(nuRad);
  const r = semiLatus / (1 + e * cosNu);

  // Perifocal position & velocity
  const xP = r * cosNu;
  const yP = r * sinNu;
  const vFactor = Math.sqrt(MU_EARTH / semiLatus);
  const vxP = -vFactor * sinNu;
  const vyP = vFactor * (e + cosNu);

  const { p, q } = computePerifocalBasisECI(el);

  const positionECI: Vec3 = {
    x: xP * p.x + yP * q.x,
    y: xP * p.y + yP * q.y,
    z: xP * p.z + yP * q.z,
  };

  const velocityECI: Vec3 = {
    x: vxP * p.x + vyP * q.x,
    y: vxP * p.y + vyP * q.y,
    z: vxP * p.z + vyP * q.z,
  };

  const positionScene = eciToScene(positionECI, 1 / KM_PER_UNIT);
  const velocityScene = eciToScene(velocityECI, 1);

  const posMag = Math.hypot(positionScene.x, positionScene.y, positionScene.z) || 1;
  const gravityDirScene: Vec3 = {
    x: -positionScene.x / posMag,
    y: -positionScene.y / posMag,
    z: -positionScene.z / posMag,
  };

  const speedKmS = Math.hypot(velocityECI.x, velocityECI.y, velocityECI.z);
  const altitudeKm = r - EARTH_RADIUS_KM;
  const perigeeRadiusKm = a * (1 - e);
  const apogeeRadiusKm = a * (1 + e);
  const perigeeAltKm = perigeeRadiusKm - EARTH_RADIUS_KM;
  const apogeeAltKm = apogeeRadiusKm - EARTH_RADIUS_KM;

  const speedAtPerigeeKmS = Math.sqrt(MU_EARTH * (2 / perigeeRadiusKm - 1 / a));
  const speedAtApogeeKmS = Math.sqrt(MU_EARTH * (2 / apogeeRadiusKm - 1 / a));

  const meanMotionRadS = Math.sqrt(MU_EARTH / (a * a * a));
  const periodSec = (2 * Math.PI) / meanMotionRadS;
  const specificEnergyMJKg = -MU_EARTH / (2 * a); // km^2/s^2 == MJ/kg
  const angularMomentumKm2S = Math.sqrt(MU_EARTH * semiLatus);

  const ERad = trueToEccentricAnomaly(nuRad, e);
  const MRad = eccentricToMeanAnomaly(ERad, e);

  const isImpact = perigeeAltKm <= 0;
  const isAtmosphericDecay = !isImpact && perigeeAltKm < ATMOSPHERE_ALT_KM;
  const regime = classifyOrbit(el, perigeeAltKm, apogeeAltKm, periodSec);

  return {
    positionECI,
    velocityECI,
    positionScene,
    velocityScene,
    gravityDirScene,
    radiusKm: r,
    altitudeKm,
    speedKmS,
    perigeeRadiusKm,
    apogeeRadiusKm,
    perigeeAltKm,
    apogeeAltKm,
    speedAtPerigeeKmS,
    speedAtApogeeKmS,
    periodSec,
    meanMotionRadS,
    specificEnergyMJKg,
    angularMomentumKm2S,
    meanAnomalyDeg: normalizeAngleDeg(MRad * RAD2DEG),
    eccentricAnomalyDeg: normalizeAngleDeg(ERad * RAD2DEG),
    isRetrograde: el.i > 90,
    isImpact,
    isAtmosphericDecay,
    regime,
  };
}

/** Sample closed orbit curve in Three.js scene units with normalized speed for color mapping */
export function sampleOrbitPoints(el: OrbitalElements, segments = 256): OrbitSamplePoint[] {
  const { a, e } = el;
  const semiLatus = a * (1 - e * e);
  const { p, q } = computePerifocalBasisECI(el);

  const rPeri = a * (1 - e);
  const rApo = a * (1 + e);
  const vMax = Math.sqrt(MU_EARTH * (2 / rPeri - 1 / a));
  const vMin = Math.sqrt(MU_EARTH * (2 / rApo - 1 / a));
  const vSpan = vMax - vMin;

  const points: OrbitSamplePoint[] = [];
  for (let idx = 0; idx <= segments; idx++) {
    // Sample evenly in eccentric anomaly for smoother vertex density around elongated ellipses
    const E = (idx / segments) * 2 * Math.PI;
    const nuRad = eccentricToTrueAnomaly(E, e);
    const r = semiLatus / (1 + e * Math.cos(nuRad));
    const xP = r * Math.cos(nuRad);
    const yP = r * Math.sin(nuRad);

    const posECI: Vec3 = {
      x: xP * p.x + yP * q.x,
      y: xP * p.y + yP * q.y,
      z: xP * p.z + yP * q.z,
    };

    const speedKmS = Math.sqrt(MU_EARTH * (2 / r - 1 / a));
    const speedNorm = vSpan > 1e-4 ? (speedKmS - vMin) / vSpan : 0.5;

    points.push({
      scenePos: eciToScene(posECI, 1 / KM_PER_UNIT),
      speedKmS,
      speedNorm,
      nuRad,
    });
  }
  return points;
}

/**
 * Convert an ECI position at a given Greenwich Mean Sidereal Time (rad)
 * to a unit point on the rotating Earth mesh's local surface (Three.js space).
 */
export function eciToEarthLocalSurface(posECI: Vec3, gmstRad: number, surfaceRadius = 1.008): Vec3 {
  const r = Math.hypot(posECI.x, posECI.y, posECI.z) || 1;
  // Rotate around Z_eci by -gmstRad to get ECEF
  const cosG = Math.cos(-gmstRad);
  const sinG = Math.sin(-gmstRad);
  const xEcef = (posECI.x * cosG - posECI.y * sinG) / r;
  const yEcef = (posECI.x * sinG + posECI.y * cosG) / r;
  const zEcef = posECI.z / r;
  return eciToScene({ x: xEcef, y: yEcef, z: zEcef }, surfaceRadius);
}

/** Compute a full single-orbit ground track in Earth's local rotating frame */
export function sampleGroundTrackLocal(
  el: OrbitalElements,
  startGmstRad: number,
  orbitCount = 1.0,
  steps = 220
): Vec3[] {
  const meanMotion = Math.sqrt(MU_EARTH / (el.a * el.a * el.a));
  const periodSec = (2 * Math.PI) / meanMotion;
  const totalTime = periodSec * orbitCount;

  const E0 = trueToEccentricAnomaly(el.nu * DEG2RAD, el.e);
  const M0 = eccentricToMeanAnomaly(E0, el.e);
  const { p, q } = computePerifocalBasisECI(el);
  const semiLatus = el.a * (1 - el.e * el.e);

  const pts: Vec3[] = [];
  for (let s = 0; s <= steps; s++) {
    const dt = (s / steps) * totalTime;
    const M = normalizeAngleRad(M0 + meanMotion * dt);
    const E = meanToEccentricAnomaly(M, el.e);
    const nu = eccentricToTrueAnomaly(E, el.e);
    const r = semiLatus / (1 + el.e * Math.cos(nu));
    const xP = r * Math.cos(nu);
    const yP = r * Math.sin(nu);

    const posECI: Vec3 = {
      x: xP * p.x + yP * q.x,
      y: xP * p.y + yP * q.y,
      z: xP * p.z + yP * q.z,
    };

    const gmst = startGmstRad + EARTH_ROTATION_RATE * dt;
    pts.push(eciToEarthLocalSurface(posECI, gmst, 1.008));
  }
  return pts;
}

/**
 * Sample equal-time orbital sectors for visualizing Kepler's Second Law
 * ("A line joining a planet and the Sun sweeps out equal areas during equal intervals of time").
 */
export function sampleKeplerEqualAreaSectors(
  el: OrbitalElements,
  sectorCount = 12,
  subSteps = 12
): Vec3[][] {
  const { p, q } = computePerifocalBasisECI(el);
  const semiLatus = el.a * (1 - el.e * el.e);
  const sectors: Vec3[][] = [];

  for (let s = 0; s < sectorCount; s++) {
    const mStart = (s / sectorCount) * 2 * Math.PI;
    const mEnd = ((s + 1) / sectorCount) * 2 * Math.PI;
    const arcPts: Vec3[] = [];

    for (let k = 0; k <= subSteps; k++) {
      const M = mStart + ((mEnd - mStart) * k) / subSteps;
      const E = meanToEccentricAnomaly(M, el.e);
      const nu = eccentricToTrueAnomaly(E, el.e);
      const r = semiLatus / (1 + el.e * Math.cos(nu));
      const xP = r * Math.cos(nu);
      const yP = r * Math.sin(nu);
      const posECI: Vec3 = {
        x: xP * p.x + yP * q.x,
        y: xP * p.y + yP * q.y,
        z: xP * p.z + yP * q.z,
      };
      arcPts.push(eciToScene(posECI, 1 / KM_PER_UNIT));
    }
    sectors.push(arcPts);
  }
  return sectors;
}

export function formatPeriod(seconds: number): string {
  if (seconds < 3600) {
    return `${(seconds / 60).toFixed(1)} min`;
  }
  if (seconds < 86400) {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.round((seconds % 3600) / 60);
    return mins === 60 ? `${hrs + 1}h 0m` : `${hrs}h ${mins}m`;
  }
  const days = seconds / 86400;
  return `${days.toFixed(2)} days`;
}
