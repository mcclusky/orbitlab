import * as THREE from 'three';

// Solar System Scope maps, CC BY 4.0. See public/earth/CREDITS.txt.
// All color grading here is in the display space of the source JPEGs.
export const sunDirection = new THREE.Vector3(0.22, 0.48, 0.9).normalize();

const vertexShader = `
  varying vec2 texCoord;
  varying vec3 world;
  void main() {
    texCoord = uv;
    world = (modelMatrix * vec4(position, 1.)).xyz;
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
  }
`;

export function createEarth(footprint: THREE.Vector4) {
  const loader = new THREE.TextureLoader();
  function load(name: string) {
    const map = loader.load('./earth/' + name + '.jpg');
    map.wrapS = THREE.RepeatWrapping;
    map.anisotropy = 4;
    return { value: map };
  }
  const sun = { value: sunDirection };
  const drift = { value: 0 };
  const globe = new THREE.Mesh(new THREE.SphereGeometry(1, 192, 128),
    new THREE.ShaderMaterial({
      vertexShader,
      uniforms: {
        terrain: load('daymap'), cities: load('nightmap'), clouds: load('clouds'),
        ocean: load('sea'), sun, drift, footprint: { value: footprint },
      },
      fragmentShader: `
        varying vec2 texCoord;
        varying vec3 world;
        uniform sampler2D terrain, cities, clouds, ocean;
        uniform vec3 sun;
        uniform float drift;
        uniform vec4 footprint;
        void main() {
          vec3 n = normalize(world);
          vec3 view = normalize(cameraPosition - world);
          float mu = dot(n,sun);
          float lit = smoothstep(-.16, .26, mu);
          float horizon = 1. - clamp(dot(n,view), 0., 1.);
          vec2 uv = texCoord;
          float sea = texture2D(ocean,uv).r;
          vec3 base = texture2D(terrain,uv).rgb;
          base *= mix(vec3(.95,1.,1.05), vec3(.29,.59,.96), sea);

          // Offset the cloud shadow towards the night side of the terminator.
          vec3 east = normalize(vec3(n.z,0.,-n.x));
          vec3 north = cross(n,east);
          vec2 slope = vec2(dot(sun,east),dot(sun,north)*2.);
          vec2 cloudUV = uv + vec2(drift,0.);
          float density = texture2D(clouds,cloudUV).r;
          float shadow = texture2D(clouds,cloudUV + slope * .0009).r;
          float glint = pow(max(dot(n,normalize(sun+view)),0.),55.);
          base += sea * glint * vec3(.36,.37,.39);
          base *= 1. - .48 * shadow;
          vec3 daylight = mix(base,vec3(1.1,1.13,1.15),smoothstep(.04,.88,density));
          daylight *= .22 + .89 * pow(max(mu,0.),.48);
          daylight += vec3(.02,.07,.16) * (.4 + horizon);

          vec3 night = texture2D(cities,uv).rgb;
          vec3 lights = vec3(1.,.66,.28) * max(night.r - .075,0.) * 1.65;
          vec3 darkness = vec3(.008,.019,.05) + base * .067 + lights * (1.-density*.66)
                        + vec3(.05,.08,.15) * density;
          vec3 rgb = mix(darkness,daylight,lit);
          rgb += vec3(.08,.31,.61) * pow(horizon,3.) * (.22 + lit);
          rgb += vec3(.65,.87,1.) * pow(horizon,12.) * (.15 + .85 * lit);
          if (footprint.w > 0.) {
            float dist = distance(n, footprint.xyz) - footprint.w;
            float px = max(fwidth(dist), .00001);
            float fill = 1. - smoothstep(-px, px, dist);
            float line = 1. - smoothstep(.24 * px, 1.26 * px, abs(dist));
            rgb = mix(rgb, vec3(.02,.85,.96), .28 * fill);
            rgb = mix(rgb, vec3(.45,1.,1.), .96 * line);
          }
          gl_FragColor = vec4(rgb,1.);
        }
      `,
    }));

  // Measure distance from the actual view ray to Earth's center. This keeps
  // the atmosphere continuous at the limb even in close-up follow mode.
  const halo = new THREE.Mesh(new THREE.SphereGeometry(1.24, 160, 96),
    new THREE.ShaderMaterial({
      vertexShader,
      uniforms: { sun },
      side: THREE.BackSide, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending,
      fragmentShader: `
        varying vec3 world;
        uniform vec3 sun;
        void main() {
          vec3 ray = normalize(world-cameraPosition);
          vec3 nearest = cameraPosition - ray * dot(cameraPosition, ray);
          float height = max(length(nearest) - 1., 0.);
          float light = .18 + .82 * smoothstep(-.26,.5,dot(normalize(nearest),sun));
          vec3 glow = vec3(.43,.8,1.) * exp(-height * 100.)
                    + vec3(.04,.28,.86) * exp(-height * 29.)
                    + vec3(.02,.08,.21) * exp(-height * 12.);
          gl_FragColor = vec4(glow * light, 1.);
        }
      `,
    }));
  return { globe, halo, drift };
}

export function createStarfield(pixelRatio: number) {
  const geometry = new THREE.BufferGeometry();
  const points = [];
  const weights = [];
  let seed = 736;
  function random() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  for (let i = 0; i < 23000; i++) {
    const y = random() * 2 - 1;
    const phi = random() * Math.PI * 2;
    const r = Math.sqrt(1 - y * y);
    points.push(110 * Math.cos(phi) * r, 110 * y, 110 * Math.sin(phi) * r);
    weights.push(Math.pow(random(), 6), random());
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute('weight', new THREE.Float32BufferAttribute(weights, 2));
  return new THREE.Points(geometry, new THREE.ShaderMaterial({
    uniforms: { dpr: { value: pixelRatio } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `
      uniform float dpr;
      attribute vec2 weight;
      varying vec2 star;
      void main() {
        star = weight;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
        gl_PointSize = dpr * (2. + weight.y * 1.8 + pow(weight.x, 6.) * 4.);
      }
    `,
    fragmentShader: `
      varying vec2 star;
      void main() {
        float d = length(gl_PointCoord - .5);
        float brightness = (.14 + .85 * star.x) * (exp(-d*d*30.) + .14 * exp(-d*d*10.));
        gl_FragColor = vec4(mix(vec3(.55,.73,1.), vec3(1.,.94,.87),star.y), brightness);
      }
    `,
  }));
}
