import {
  OrbitalElements,
  OrbitalTelemetry,
  ParamKey,
  SIDEREAL_DAY_SEC,
  formatPeriod,
} from '../physics/orbitalMechanics';

export type SpacecraftKind = 'explorer' | 'iss' | 'gps' | 'geo' | 'molniya' | 'polar' | 'gto';

export interface OrbitPreset {
  id: SpacecraftKind;
  name: string;
  shortLabel: string;
  summary: string;
  elements: OrbitalElements;
  recommendedWarp: number; // slider 0..100
}

export const ORBIT_PRESETS: Record<string, OrbitPreset> = {
  explorer: {
    id: 'explorer',
    name: 'Explorer',
    shortLabel: 'Explorer (MEO)',
    summary:
      'An example medium Earth orbit with a gentle variation in altitude. Adjust its inclination to tilt the orbital plane, or increase eccentricity to stretch the ellipse.',
    elements: { a: 9800, e: 0.06, i: 28, raan: 12, argp: 18, nu: 20 },
    recommendedWarp: 27,
  },
  iss: {
    id: 'iss',
    name: 'International Space Station (LEO)',
    shortLabel: 'ISS (LEO)',
    summary:
      'A nearly circular Low Earth Orbit ~420 km up, tilted at 51.6° to reach launch sites in both the US and Kazakhstan. Completes 15.5 orbits every day.',
    elements: { a: 6791, e: 0.001, i: 51.6, raan: 40, argp: 0, nu: 35 },
    recommendedWarp: 42,
  },
  gps: {
    id: 'gps',
    name: 'GPS Navigation Constellation (MEO)',
    shortLabel: 'GPS (MEO)',
    summary:
      'Medium Earth Orbit at ~20,200 km altitude with a 12-hour period (2 orbits per sidereal day) and 55° inclination for global navigation coverage.',
    elements: { a: 26560, e: 0.01, i: 55.0, raan: 120, argp: 30, nu: 60 },
    recommendedWarp: 66,
  },
  geo: {
    id: 'geo',
    name: 'Geostationary Orbit (GEO)',
    shortLabel: 'Geostationary',
    summary:
      'Circular equatorial orbit at 35,786 km altitude (a = 42,164 km). Its period matches Earth’s exact sidereal rotation, locking it over one spot on the equator!',
    elements: { a: 42164, e: 0.0, i: 0.0, raan: 0, argp: 0, nu: 15 },
    recommendedWarp: 78,
  },
  molniya: {
    id: 'molniya',
    name: 'Molniya Highly Elliptical Orbit',
    shortLabel: 'Molniya',
    summary:
      'Eccentricity e = 0.74 and ω = 270° places apogee high over the Northern Hemisphere. By Kepler’s 2nd Law, the satellite lingers over high latitudes for ~8 hours per orbit.',
    elements: { a: 26600, e: 0.74, i: 63.4, raan: 75, argp: 270, nu: 135 },
    recommendedWarp: 66,
  },
  polar: {
    id: 'polar',
    name: 'Sun-Synchronous Polar Orbit',
    shortLabel: 'Sun-Sync Polar',
    summary:
      'Slightly retrograde (i = 98.2°) polar LEO. Earth’s equatorial bulge precesses the orbital plane by ~1°/day so the satellite crosses every location at the same local solar time.',
    elements: { a: 7078, e: 0.001, i: 98.2, raan: 15, argp: 0, nu: 45 },
    recommendedWarp: 42,
  },
  gto: {
    id: 'gto',
    name: 'Geostationary Transfer Orbit (GTO)',
    shortLabel: 'Transfer (GTO)',
    summary:
      'An elliptical Hohmann transfer bridge from a low parking orbit (~200 km perigee) up to geostationary altitude (35,786 km apogee), where a second burn circularizes the orbit.',
    elements: { a: 24364, e: 0.73, i: 7.0, raan: 20, argp: 180, nu: 35 },
    recommendedWarp: 64,
  },
};

export interface ParamGuide {
  title: string;
  tag: string;
  body: string;
  formula: string;
  insight: (el: OrbitalElements, tel: OrbitalTelemetry) => string;
}

export const PARAM_GUIDES: Record<ParamKey, ParamGuide> = {
  a: {
    tag: 'Size & Energy · Semi-Major Axis (a)',
    title: 'How Orbit Size Sets Orbital Period',
    body:
      'The semi-major axis is half the longest span of the orbital ellipse. Increasing it raises the orbit’s total energy and dramatically slows the orbital period—doubling a makes a single orbit take 2.83× longer!',
    formula: 'T = 2π √(a³ / μ)   ·   ε = −μ / (2a)',
    insight: (el, tel) =>
      `At a = ${Math.round(el.a).toLocaleString()} km, one full orbit takes ${formatPeriod(tel.periodSec)} (${(SIDEREAL_DAY_SEC / tel.periodSec).toFixed(2)} orbits/day).`,
  },
  e: {
    tag: 'Shape · Eccentricity (e)',
    title: 'Stretching a Circle into an Ellipse',
    body:
      'Eccentricity measures deviation from a circle while keeping Earth at one focus. As e rises, perigee drops closer to Earth and apogee swings far outward—amplifying the speed difference between fastest (perigee) and slowest (apogee).',
    formula: 'rₚ = a(1 − e)   ·   rₐ = a(1 + e)',
    insight: (el, tel) => {
      if (tel.isImpact) {
        return `Warning: e = ${el.e.toFixed(3)} drops perigee inside Earth! Increase Semi-Major Axis or lower Eccentricity.`;
      }
      const ratio = tel.speedAtPerigeeKmS / tel.speedAtApogeeKmS;
      return `Perigee is ${Math.round(tel.perigeeAltKm).toLocaleString()} km vs apogee ${Math.round(tel.apogeeAltKm).toLocaleString()} km — the satellite moves ${ratio.toFixed(2)}× faster at perigee.`;
    },
  },
  i: {
    tag: 'Tilt · Inclination (i)',
    title: 'Tilting the Orbital Plane',
    body:
      'Inclination tilts the orbital plane relative to Earth’s equator (highlighted by the violet wedge in 3D). It sets the highest north/south latitude the satellite’s ground track can ever reach.',
    formula: '0° ≤ i < 90° Prograde · 90° Polar · 90° < i ≤ 180° Retrograde',
    insight: (el) => {
      const maxLat = el.i <= 90 ? el.i : 180 - el.i;
      const dir =
        el.i < 89.5
          ? 'prograde (eastward, aided by Earth’s spin)'
          : el.i > 90.5
            ? 'retrograde (westward, against Earth’s spin)'
            : 'polar (flies directly over North & South Poles)';
      return `At i = ${el.i.toFixed(1)}°, this orbit is ${dir} and reaches ±${maxLat.toFixed(1)}° latitude.`;
    },
  },
  raan: {
    tag: 'Swivel · RAAN (Ω)',
    title: 'Rotating the Plane Around Earth’s Axis',
    body:
      'Right Ascension of the Ascending Node swivels the entire tilted orbital plane horizontally around Earth’s spin axis—like spinning a hula hoop around a tilted pole—measured eastward from the Vernal Equinox (γ).',
    formula: 'Ω = angle from γ to Ascending Node (☊) in equatorial plane',
    insight: (el) =>
      el.i < 1.5
        ? `Orbit is nearly equatorial (i = ${el.i.toFixed(1)}°), so the ascending node is almost undefined. Raise Inclination to see Ω swivel the plane!`
        : `The satellite crosses the equator heading north at Ω = ${el.raan.toFixed(1)}° east of the Vernal Equinox reference axis.`,
  },
  argp: {
    tag: 'In-Plane Spin · Argument of Periapsis (ω)',
    title: 'Aiming Where Perigee & Apogee Point',
    body:
      'Argument of Periapsis rotates the ellipse inside its own orbital plane, moving the closest point (perigee) and farthest point (apogee) around the orbit. Mission planners set ω = 270° in Molniya orbits to park apogee over northern latitudes.',
    formula: 'ω = in-plane angle from Ascending Node (☊) to Perigee (P)',
    insight: (el) =>
      el.e < 0.03
        ? `This orbit is nearly circular (e = ${el.e.toFixed(3)}), so rotating perigee barely changes the shape. Increase Eccentricity above 0.3 to watch the ellipse spin!`
        : `Perigee sits ${el.argp.toFixed(1)}° past the ascending node (apogee is ${((el.argp + 180) % 360).toFixed(1)}° past it).`,
  },
  nu: {
    tag: 'Position · True Anomaly (ν)',
    title: 'Locating the Satellite Along Its Orbit',
    body:
      'True Anomaly is the angle from perigee to the satellite’s current position as seen from Earth’s center. Notice how ν changes rapidly near 0° (perigee) and crawls near 180° (apogee) in elliptical orbits.',
    formula: 'r(ν) = a(1 − e²) / (1 + e cos ν)',
    insight: (el, tel) =>
      `Currently at ν = ${el.nu.toFixed(1)}° (altitude ${Math.round(tel.altitudeKm).toLocaleString()} km, speed ${tel.speedKmS.toFixed(2)} km/s).`,
  },
};

export interface GuidedLesson {
  spacecraft: SpacecraftKind;
  id: string;
  badge: string;
  title: string;
  summary: string;
  tryPrompt: string;
  focusParam: ParamKey;
  elements: OrbitalElements;
  ghostElements?: OrbitalElements;
  overlays: {
    angles: boolean;
    planes: boolean;
    vectors: boolean;
    groundTrack: boolean;
    keplerSweeps: boolean;
    speedColor: boolean;
  };
  camera: 'free' | 'polar' | 'equator' | 'follow';
  warp: number;
}

export const GUIDED_LESSONS: GuidedLesson[] = [
  {
    id: 'kepler-2nd',
    spacecraft: 'molniya',
    badge: 'Lesson 1 · Kepler’s 2nd Law',
    title: 'Equal Areas in Equal Times',
    summary:
      'Why does a Molniya satellite whip past Earth at ~10 km/s at perigee but drift slowly at ~1.5 km/s near apogee? Conservation of angular momentum forces the radius vector to sweep equal areas every equal time slice.',
    tryPrompt:
      'Watch the alternating shaded wedges: short & wide near perigee, long & thin near apogee—same area! Drag Eccentricity (e) down toward 0 to watch all wedges become identical.',
    focusParam: 'e',
    elements: { a: 26600, e: 0.72, i: 63.4, raan: 60, argp: 270, nu: 315 },
    ghostElements: { a: 26600, e: 0.0, i: 63.4, raan: 60, argp: 270, nu: 0 },
    overlays: {
      angles: false,
      planes: false,
      vectors: true,
      groundTrack: false,
      keplerSweeps: true,
      speedColor: true,
    },
    camera: 'free',
    warp: 62,
  },
  {
    id: 'kepler-3rd',
    spacecraft: 'gps',
    badge: 'Lesson 2 · Kepler’s 3rd Law',
    title: 'Higher Orbits Are Slower Orbits',
    summary:
      'A common misconception is that higher orbits move faster. In fact, gravity weakens with distance, so higher orbits need less velocity AND travel a longer circumference—making their period grow as a^(3/2).',
    tryPrompt:
      'Compare this GPS orbit against the pinned ISS reference orbit. Slide Semi-Major Axis (a) up to 42,164 km and watch the period climb to 23h 56m (one sidereal day)!',
    focusParam: 'a',
    elements: { a: 26560, e: 0.0, i: 25, raan: 30, argp: 0, nu: 0 },
    ghostElements: { a: 6791, e: 0.0, i: 25, raan: 30, argp: 0, nu: 0 },
    overlays: {
      angles: false,
      planes: true,
      vectors: true,
      groundTrack: false,
      keplerSweeps: false,
      speedColor: false,
    },
    camera: 'free',
    warp: 64,
  },
  {
    id: 'inclination-retrograde',
    spacecraft: 'polar',
    badge: 'Lesson 3 · Inclination',
    title: 'Equatorial, Polar & Retrograde Orbits',
    summary:
      'Tilting an orbit above 0° lets a satellite sweep over higher latitudes. At 90°, it flies directly over both poles as Earth rotates underneath. Past 90°, it orbits backwards (retrograde) against Earth’s rotation.',
    tryPrompt:
      'Drag Inclination (i) slowly from 0° → 51.6° → 90° → 120° and watch both the 3D violet angle wedge and the sinusoidal ground track painted on Earth.',
    focusParam: 'i',
    elements: { a: 9500, e: 0.0, i: 55, raan: 30, argp: 0, nu: 20 },
    ghostElements: { a: 9500, e: 0.0, i: 0, raan: 30, argp: 0, nu: 0 },
    overlays: {
      angles: true,
      planes: true,
      vectors: true,
      groundTrack: true,
      keplerSweeps: false,
      speedColor: false,
    },
    camera: 'equator',
    warp: 48,
  },
  {
    id: 'raan-vs-argp',
    spacecraft: 'explorer',
    badge: 'Lesson 4 · 3D Orientation',
    title: 'RAAN (Ω) vs. Argument of Periapsis (ω)',
    summary:
      'Students often mix up Ω and ω. Ω swivels the entire tilted plane around Earth’s North Pole axis (green arc on equator). ω rotates the oval inside its tilted plane without changing the plane’s tilt or nodes (pink arc).',
    tryPrompt:
      'First slide RAAN (Ω) to swivel the whole orbital plane around the equator; then slide Arg. of Periapsis (ω) to swing apogee from the Northern to Southern Hemisphere!',
    focusParam: 'raan',
    elements: { a: 22000, e: 0.58, i: 52, raan: 45, argp: 270, nu: 40 },
    ghostElements: { a: 22000, e: 0.58, i: 52, raan: 45, argp: 90, nu: 0 },
    overlays: {
      angles: true,
      planes: true,
      vectors: false,
      groundTrack: false,
      keplerSweeps: false,
      speedColor: true,
    },
    camera: 'free',
    warp: 58,
  },
  {
    id: 'geo-analemma',
    spacecraft: 'geo',
    badge: 'Lesson 5 · Ground Tracks',
    title: 'Geostationary Lock & Figure-8 Analemma',
    summary:
      'At a = 42,164 km, the orbital period equals one sidereal day (23h 56m 4s). With i = 0° and e = 0, the satellite hovers motionless over one longitude. Adding inclination turns its ground track into a giant figure-8!',
    tryPrompt:
      'Watch the satellite hover above one point on Earth. Now drag Inclination (i) up to 35° (or Eccentricity to 0.15) to watch the stationary dot bloom into a figure-8 ground track!',
    focusParam: 'i',
    elements: { a: 42164, e: 0.0, i: 0.0, raan: 0, argp: 0, nu: 10 },
    ghostElements: { a: 42164, e: 0.0, i: 35.0, raan: 0, argp: 0, nu: 0 },
    overlays: {
      angles: true,
      planes: true,
      vectors: false,
      groundTrack: true,
      keplerSweeps: false,
      speedColor: false,
    },
    camera: 'free',
    warp: 80,
  },
];
