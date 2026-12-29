import { describe, expect, it } from 'vitest';
import {
  EARTH_RADIUS_KM,
  MU_EARTH,
  SIDEREAL_DAY_SEC,
  advanceTrueAnomaly,
  computeOrbitalTelemetry,
  eccentricToMeanAnomaly,
  eccentricToTrueAnomaly,
  meanToEccentricAnomaly,
  trueToEccentricAnomaly,
} from './orbitalMechanics';

describe('Keplerian orbital mechanics engine', () => {
  it('round-trips true -> eccentric -> mean -> eccentric -> true anomaly accurately even at high e', () => {
    const eccentricities = [0, 0.01, 0.35, 0.74, 0.88];
    const angles = [0, 0.4, 1.2, Math.PI, 4.7, 6.1];

    for (const e of eccentricities) {
      for (const nu of angles) {
        const E = trueToEccentricAnomaly(nu, e);
        const M = eccentricToMeanAnomaly(E, e);
        const E2 = meanToEccentricAnomaly(M, e);
        const nu2 = eccentricToTrueAnomaly(E2, e);
        const diff = Math.abs(Math.atan2(Math.sin(nu2 - nu), Math.cos(nu2 - nu)));
        expect(diff).toBeLessThan(1e-9);
      }
    }
  });

  it('satisfies the vis-viva equation and period law for ISS and GEO', () => {
    const iss = computeOrbitalTelemetry({
      a: 6791,
      e: 0.001,
      i: 51.6,
      raan: 40,
      argp: 0,
      nu: 0,
    });
    expect(iss.periodSec / 60).toBeCloseTo(92.85, 1);
    const expectedSpeed = Math.sqrt(MU_EARTH * (2 / iss.radiusKm - 1 / 6791));
    expect(iss.speedKmS).toBeCloseTo(expectedSpeed, 6);
    expect(iss.regime).toBe('LEO');

    const geo = computeOrbitalTelemetry({
      a: 42164.17,
      e: 0,
      i: 0,
      raan: 0,
      argp: 0,
      nu: 0,
    });
    expect(Math.abs(geo.periodSec - SIDEREAL_DAY_SEC)).toBeLessThan(5);
    expect(geo.regime).toBe('GEO');
    expect(geo.speedKmS).toBeCloseTo(3.0747, 3);
  });

  it('demonstrates Kepler 2nd Law speed ratio for Molniya orbit', () => {
    const molniya = computeOrbitalTelemetry({
      a: 26600,
      e: 0.74,
      i: 63.4,
      raan: 0,
      argp: 270,
      nu: 0,
    });
    const ratio = molniya.speedAtPerigeeKmS / molniya.speedAtApogeeKmS;
    // By angular momentum conservation, v_p / v_a = (1 + e) / (1 - e)
    expect(ratio).toBeCloseTo((1 + 0.74) / (1 - 0.74), 5);
    expect(molniya.regime).toBe('HEO');
  });

  it('detects sub-orbital impact when perigee falls below Earth radius', () => {
    const crash = computeOrbitalTelemetry({
      a: 7000,
      e: 0.2, // r_p = 5600 < 6371
      i: 28,
      raan: 0,
      argp: 0,
      nu: 90,
    });
    expect(crash.perigeeRadiusKm).toBeLessThan(EARTH_RADIUS_KM);
    expect(crash.isImpact).toBe(true);
    expect(crash.regime).toBe('Sub-Orbital Impact');
  });

  it('returns to the same true anomaly after exactly one orbital period', () => {
    const el = { a: 18000, e: 0.55, i: 45, raan: 20, argp: 110, nu: 73 };
    const tel = computeOrbitalTelemetry(el);
    const nextNu = advanceTrueAnomaly(el, tel.periodSec);
    expect(nextNu).toBeCloseTo(73, 4);
  });
});
