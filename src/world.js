// 灯港夜渡 — 程序化 3D 场景（Three.js r188，本地随包，无外部素材）
// 所有几何体、灯光、水面与光晕都在运行时生成；不使用图片/模型/字体文件。

import * as THREE from 'three';

const COLORS = {
  skyTop: 0x040c18,
  skyHorizon: 0x164658,
  fog: 0x102c3c,
  waterDeep: 0x061d28,
  waterShallow: 0x104654,
  waterHorizon: 0x2b6274,
  moon: 0xcfe0ff,
  stone: 0x303b49,
  stoneTrim: 0x43546a,
  wood: 0x4a3627,
  woodDark: 0x2e231b,
  roof: 0x1a2530,
  wall: 0x253646,
  wallAlt: 0x2a3d4e,
  window: 0xffb45c,
  lighthouse: 0xc9d4d8,
  lighthouseRed: 0x7d352b,
  rock: 0x28333d,
  hull: 0x5c4029,
  deck: 0x80603f,
  cabin: 0x2a3b48,
  lamp: 0xffb45c,
};

export const WAVE_AMPLITUDE = 0.34;

export function waveHeight(x, z, time) {
  return (
    0.15 * Math.sin(x * 0.24 + time * 0.8) +
    0.09 * Math.sin(z * 0.31 - time * 0.62) +
    0.055 * Math.sin((x + z) * 0.55 + time * 1.4)
  );
}

let glowTexture = null;
function getGlowTexture() {
  if (glowTexture) return glowTexture;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.22, 'rgba(255,255,255,0.62)');
  gradient.addColorStop(0.55, 'rgba(255,255,255,0.16)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  glowTexture = new THREE.CanvasTexture(canvas);
  glowTexture.colorSpace = THREE.SRGBColorSpace;
  return glowTexture;
}

function makeGlow(color, size, opacity = 0.7) {
  const material = new THREE.SpriteMaterial({
    map: getGlowTexture(),
    color,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(size, size, 1);
  return sprite;
}

function makeBox(w, h, d, material, x, y, z) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function makeCylinder(rTop, rBottom, h, segments, material, x, y, z) {
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(rTop, rBottom, h, segments),
    material,
  );
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function createSky(moonDir) {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTop: { value: new THREE.Color(COLORS.skyTop) },
      uHorizon: { value: new THREE.Color(COLORS.skyHorizon) },
      uMoonColor: { value: new THREE.Color(COLORS.moon) },
      uMoonDir: { value: moonDir.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop;
      uniform vec3 uHorizon;
      uniform vec3 uMoonColor;
      uniform vec3 uMoonDir;
      varying vec3 vDir;
      void main() {
        vec3 dir = normalize(vDir);
        float h = clamp(dir.y, 0.0, 1.0);
        vec3 col = mix(uHorizon, uTop, pow(h, 0.55));
        col += uHorizon * 0.35 * exp(-h * 16.0);
        float md = max(dot(dir, normalize(uMoonDir)), 0.0);
        col += uMoonColor * (pow(md, 48.0) * 0.16 + pow(md, 380.0) * 0.75);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(340, 32, 16), material);
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return mesh;
}

function createStars() {
  const count = 900;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const random = (() => {
    let seed = 20261229;
    return () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  })();
  const palette = [
    new THREE.Color(0xffffff),
    new THREE.Color(0xcfe0ff),
    new THREE.Color(0xffe3b8),
  ];
  for (let i = 0; i < count; i += 1) {
    const theta = random() * Math.PI * 2;
    const y = 0.06 + random() * 0.94;
    const r = Math.sqrt(1 - y * y);
    const radius = 300;
    positions[i * 3] = Math.cos(theta) * r * radius;
    positions[i * 3 + 1] = y * radius;
    positions[i * 3 + 2] = Math.sin(theta) * r * radius;
    const c = palette[Math.floor(random() * palette.length)];
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const material = new THREE.PointsMaterial({
    size: 0.9,
    sizeAttenuation: true,
    vertexColors: true,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  return points;
}

function createWater() {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uDeep: { value: new THREE.Color(COLORS.waterDeep) },
      uShallow: { value: new THREE.Color(COLORS.waterShallow) },
      uHorizon: { value: new THREE.Color(COLORS.waterHorizon) },
      uMoonColor: { value: new THREE.Color(COLORS.moon) },
      uMoonDir: { value: new THREE.Vector3(-0.45, 0.36, 0.82).normalize() },
      uFogColor: { value: new THREE.Color(COLORS.fog) },
      uFogDensity: { value: 0.011 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying float vHeight;
      float wave(vec2 p, float t) {
        return 0.15 * sin(p.x * 0.24 + t * 0.8)
             + 0.09 * sin(p.y * 0.31 - t * 0.62)
             + 0.055 * sin((p.x + p.y) * 0.55 + t * 1.4)
             + 0.03 * sin(p.x * 1.1 - p.y * 0.8 + t * 2.0);
      }
      void main() {
        vec2 p = position.xz;
        float h = wave(p, uTime);
        float e = 0.4;
        float hx = wave(p + vec2(e, 0.0), uTime) - h;
        float hz = wave(p + vec2(0.0, e), uTime) - h;
        vec3 n = normalize(vec3(-hx / e, 1.0, -hz / e));
        vec4 world = modelMatrix * vec4(position + vec3(0.0, h, 0.0), 1.0);
        vWorld = world.xyz;
        vNormal = normalize(mat3(modelMatrix) * n);
        vHeight = h;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uDeep;
      uniform vec3 uShallow;
      uniform vec3 uHorizon;
      uniform vec3 uMoonColor;
      uniform vec3 uMoonDir;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying float vHeight;
      void main() {
        vec3 V = normalize(cameraPosition - vWorld);
        vec3 N = normalize(vNormal);
        float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0);
        vec3 base = mix(uDeep, uShallow, clamp(0.4 + vHeight * 1.6, 0.0, 1.0));
        vec3 col = mix(base, uHorizon, fres * 0.5);
        vec3 L = normalize(uMoonDir);
        vec3 H = normalize(L + V);
        float spec = pow(max(dot(N, H), 0.0), 150.0);
        col += uMoonColor * spec * 2.4;
        float d = length(cameraPosition - vWorld);
        float f = 1.0 - exp(-uFogDensity * uFogDensity * d * d);
        col = mix(col, uFogColor, clamp(f, 0.0, 0.92));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const geometry = new THREE.PlaneGeometry(300, 300, 110, 110);
  geometry.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.y = 0;
  return { mesh, material };
}

function createBoat() {
  const boat = new THREE.Group();

  const hullShape = new THREE.Shape();
  hullShape.moveTo(0, 2.5);
  hullShape.lineTo(0.95, 1.2);
  hullShape.lineTo(1.05, -0.8);
  hullShape.lineTo(0.75, -2.0);
  hullShape.lineTo(-0.75, -2.0);
  hullShape.lineTo(-1.05, -0.8);
  hullShape.lineTo(-0.95, 1.2);
  hullShape.closePath();

  const hullGeometry = new THREE.ExtrudeGeometry(hullShape, {
    depth: 0.95,
    bevelEnabled: false,
  });
  hullGeometry.rotateX(Math.PI / 2);
  hullGeometry.translate(0, 0.58, 0);
  const hullMaterial = new THREE.MeshStandardMaterial({
    color: COLORS.hull,
    roughness: 0.82,
    metalness: 0.02,
  });
  const hull = new THREE.Mesh(hullGeometry, hullMaterial);
  hull.castShadow = true;
  hull.receiveShadow = true;
  boat.add(hull);

  const deckShape = hullShape.clone();
  const deckGeometry = new THREE.ExtrudeGeometry(deckShape, {
    depth: 0.08,
    bevelEnabled: false,
  });
  deckGeometry.rotateX(Math.PI / 2);
  deckGeometry.scale(0.84, 1, 0.9);
  deckGeometry.translate(0, 0.66, 0);
  const deck = new THREE.Mesh(
    deckGeometry,
    new THREE.MeshStandardMaterial({ color: COLORS.deck, roughness: 0.9 }),
  );
  deck.castShadow = true;
  deck.receiveShadow = true;
  boat.add(deck);

  // 船尾小驾驶舱
  const cabin = makeBox(
    1.15,
    0.8,
    1.2,
    new THREE.MeshStandardMaterial({ color: COLORS.cabin, roughness: 0.85 }),
    0,
    1.06,
    -1.05,
  );
  boat.add(cabin);
  const cabinRoof = makeBox(
    1.32,
    0.09,
    1.38,
    new THREE.MeshStandardMaterial({ color: 0x131c24, roughness: 0.9 }),
    0,
    1.5,
    -1.05,
  );
  boat.add(cabinRoof);
  const windowMaterial = new THREE.MeshBasicMaterial({
    color: COLORS.window,
    toneMapped: false,
  });
  const windowFront = new THREE.Mesh(new THREE.PlaneGeometry(0.65, 0.3), windowMaterial);
  windowFront.position.set(0, 1.12, -0.44);
  boat.add(windowFront);
  for (const side of [-1, 1]) {
    const sideWindow = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.28), windowMaterial);
    sideWindow.rotation.y = side * (Math.PI / 2);
    sideWindow.position.set(side * 0.581, 1.12, -1.05);
    boat.add(sideWindow);
  }

  // 桅杆与舷灯
  const mast = makeCylinder(
    0.035,
    0.045,
    2.1,
    6,
    new THREE.MeshStandardMaterial({ color: 0x241a13, roughness: 0.9 }),
    0,
    1.95,
    0.85,
  );
  boat.add(mast);
  const lantern = new THREE.Mesh(
    new THREE.SphereGeometry(0.13, 10, 8),
    new THREE.MeshStandardMaterial({
      color: 0x3a2610,
      emissive: 0xffb45c,
      emissiveIntensity: 3.2,
      roughness: 0.4,
    }),
  );
  lantern.position.set(0, 3.02, 0.85);
  boat.add(lantern);
  const lanternGlow = makeGlow(0xffc47a, 2.6, 0.7);
  lanternGlow.position.set(0, 3.02, 0.85);
  boat.add(lanternGlow);
  const lanternLight = new THREE.PointLight(0xffb45c, 45, 22, 2);
  lanternLight.position.set(0, 3.05, 0.85);
  boat.add(lanternLight);

  // 船头小旗
  const flag = new THREE.Mesh(
    new THREE.PlaneGeometry(0.5, 0.28),
    new THREE.MeshBasicMaterial({ color: 0xb34a35, side: THREE.DoubleSide }),
  );
  flag.position.set(0.26, 2.7, 0.85);
  boat.add(flag);

  // 船上的乘客剪影（最多 6 个，按 onboard 数量显示）
  const guests = new THREE.Group();
  const guestColors = [0x4a6a7a, 0x7a5540, 0x5a5a78, 0x3f6a58, 0x7a4a4a, 0x4a5a7a];
  const guestPositions = [
    [-0.35, 0.86, 0.9],
    [0.3, 0.86, 0.65],
    [-0.3, 0.86, 0.35],
    [0.42, 0.86, 0.0],
    [-0.42, 0.86, -0.25],
    [0.05, 0.86, -0.35],
  ];
  for (let i = 0; i < 6; i += 1) {
    const guest = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(0.13, 0.17, 0.5, 6),
      new THREE.MeshStandardMaterial({ color: guestColors[i], roughness: 0.9 }),
    );
    body.position.y = 0.25;
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.105, 8, 6),
      new THREE.MeshStandardMaterial({ color: 0xd9b08c, roughness: 0.85 }),
    );
    head.position.y = 0.56;
    guest.add(body, head);
    guest.position.set(...guestPositions[i]);
    guest.visible = false;
    guest.userData.index = i;
    guests.add(guest);
  }
  boat.add(guests);

  return { boat, guests, lanternLight, lanternGlow };
}

export function createWorld(scene, harbor, options = {}) {
  const reducedMotion = Boolean(options.reducedMotion);
  const fogColor = new THREE.Color(COLORS.fog);
  scene.fog = new THREE.FogExp2(fogColor.getHex(), 0.0095);
  scene.background = new THREE.Color(0x06131d);

  // 月光方向（照亮场景）与月亮在天空中的位置（构图）分开，保证夜景有层次。
  const moonDir = new THREE.Vector3(-0.38, 0.34, 0.86).normalize();
  const moonView = new THREE.Vector3(-0.02, 0.17, 0.985).normalize();

  // 天空 / 星 / 月
  scene.add(createSky(moonView));
  scene.add(createStars());

  const moon = new THREE.Mesh(
    new THREE.SphereGeometry(7.5, 24, 16),
    new THREE.MeshBasicMaterial({ color: 0xfff0cf, fog: false }),
  );
  moon.position.copy(moonView).multiplyScalar(280);
  scene.add(moon);
  const moonGlow = makeGlow(0xbfd4ff, 55, 0.32);
  moonGlow.position.copy(moon.position);
  moonGlow.material.fog = false;
  scene.add(moonGlow);

  // 灯光
  const hemi = new THREE.HemisphereLight(0x4b7696, 0x101a20, 0.8);
  scene.add(hemi);
  const moonLight = new THREE.DirectionalLight(0xbfd4ff, 2.3);
  moonLight.position.copy(moonDir).multiplyScalar(80);
  moonLight.castShadow = true;
  moonLight.shadow.mapSize.set(2048, 2048);
  moonLight.shadow.camera.left = -42;
  moonLight.shadow.camera.right = 42;
  moonLight.shadow.camera.top = 42;
  moonLight.shadow.camera.bottom = -42;
  moonLight.shadow.camera.near = 1;
  moonLight.shadow.camera.far = 180;
  moonLight.shadow.bias = -0.0004;
  moonLight.shadow.normalBias = 0.03;
  scene.add(moonLight);
  scene.add(moonLight.target);

  // 水面
  const { mesh: water, material: waterMaterial } = createWater();
  waterMaterial.uniforms.uMoonDir.value.copy(moonView);
  waterMaterial.uniforms.uFogDensity.value = 0.0095;
  scene.add(water);

  // 石头 / 木材等共享材质
  const stoneMat = new THREE.MeshStandardMaterial({ color: COLORS.stone, roughness: 0.96 });
  const stoneTrimMat = new THREE.MeshStandardMaterial({ color: COLORS.stoneTrim, roughness: 0.9 });
  const woodMat = new THREE.MeshStandardMaterial({ color: COLORS.wood, roughness: 0.92 });
  const woodDarkMat = new THREE.MeshStandardMaterial({ color: COLORS.woodDark, roughness: 0.95 });
  const roofMat = new THREE.MeshStandardMaterial({ color: COLORS.roof, roughness: 0.95 });
  const rockMat = new THREE.MeshStandardMaterial({ color: COLORS.rock, roughness: 0.98 });

  // 岸壁
  for (const quay of harbor.quays) {
    const body = makeBox(quay.w, 2.4, quay.d, stoneMat, quay.x, -0.1, quay.z);
    scene.add(body);
    const trim = makeBox(quay.w + 0.2, 0.14, quay.d + 0.2, stoneTrimMat, quay.x, 1.16, quay.z);
    scene.add(trim);
  }

  // 栈桥与木桩
  for (const pier of harbor.piers) {
    const deckMesh = makeBox(pier.w, 0.32, pier.d, woodMat, pier.x, 0.94, pier.z);
    scene.add(deckMesh);
    const isMainDock = pier.id === 'main-dock';
    const plankCount = Math.max(3, Math.round(Math.max(pier.w, pier.d) / 1.1));
    for (let i = 0; i < plankCount; i += 1) {
      const along = (i + 0.5) / plankCount - 0.5;
      if (pier.w >= pier.d) {
        scene.add(
          makeBox(
            0.12,
            0.035,
            pier.d - 0.2,
            woodDarkMat,
            pier.x + along * (pier.w - 0.3),
            1.115,
            pier.z,
          ),
        );
      } else {
        scene.add(
          makeBox(
            pier.w - 0.2,
            0.035,
            0.12,
            woodDarkMat,
            pier.x,
            1.115,
            pier.z + along * (pier.d - 0.3),
          ),
        );
      }
    }
    // 四角木桩
    const postR = 0.13;
    const postH = 1.6;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const post = makeCylinder(
          postR,
          postR * 1.15,
          postH,
          7,
          woodDarkMat,
          pier.x + sx * (pier.w / 2 - 0.2),
          0.8,
          pier.z + sz * (pier.d / 2 - 0.2),
        );
        scene.add(post);
      }
    }
    // 栈桥端灯
    const tipX = pier.w >= pier.d ? pier.x - Math.sign(pier.x || 1) * (pier.w / 2 - 0.35) : pier.x;
    const tipZ = pier.w >= pier.d ? pier.z : pier.z - Math.sign(pier.z || 1) * (pier.d / 2 - 0.35);
    const pole = makeCylinder(postR, postR, 2.2, 6, woodDarkMat, tipX, 2.2, tipZ);
    scene.add(pole);
    const lampGlow = makeGlow(isMainDock ? 0x9be7e2 : 0xffc47a, 2.8, 0.6);
    lampGlow.position.set(tipX, 3.35, tipZ);
    scene.add(lampGlow);
    const lamp = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 8, 6),
      new THREE.MeshBasicMaterial({ color: isMainDock ? 0xbff5f0 : 0xffd39a, toneMapped: false }),
    );
    lamp.position.set(tipX, 3.3, tipZ);
    scene.add(lamp);
  }

  // 码头/栈桥暖光（少量点光，控制着色器灯数）
  for (const pierId of ['pier-1', 'pier-2']) {
    const pier = harbor.piers.find((p) => p.id === pierId);
    const light = new THREE.PointLight(0xffb45c, 34, 13, 2);
    light.position.set(pier.x, 2.8, pier.z);
    scene.add(light);
  }
  const dockLight = new THREE.PointLight(0xffc98a, 40, 16, 2);
  dockLight.position.set(harbor.dock.x, 3.2, harbor.dock.z - 1);
  scene.add(dockLight);

  // 礁石
  const rocks = [];
  for (const rock of harbor.rocks) {
    const geo = new THREE.DodecahedronGeometry(rock.r, 0);
    geo.scale(1.15, 0.55, 1.0);
    const mesh = new THREE.Mesh(geo, rockMat);
    mesh.position.set(rock.x, 0.15, rock.z);
    mesh.rotation.set(0.2, rock.x * 0.7, 0.1);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    rocks.push(mesh);
  }

  // 浮标
  const buoys = [];
  const buoyPalette = {
    amber: new THREE.Color(0xffb45c),
    green: new THREE.Color(0x64d6a8),
    red: new THREE.Color(0xff7a6b),
  };
  for (const buoy of harbor.buoys || []) {
    const group = new THREE.Group();
    const color = buoyPalette[buoy.color] ?? buoyPalette.amber;
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(0.34, 0.42, 0.85, 8),
      new THREE.MeshStandardMaterial({ color: 0x252c31, roughness: 0.8 }),
    );
    body.position.y = 0.25;
    const top = new THREE.Mesh(
      new THREE.ConeGeometry(0.28, 0.55, 8),
      new THREE.MeshStandardMaterial({
        color: color.clone().multiplyScalar(0.55),
        emissive: color,
        emissiveIntensity: 1.6,
        roughness: 0.6,
      }),
    );
    top.position.y = 0.95;
    const glow = makeGlow(color.getHex(), 2.0, 0.55);
    glow.position.y = 1.05;
    group.add(body, top, glow);
    group.position.set(buoy.x, 0.05, buoy.z);
    group.userData = { phase: buoy.x * 0.37 + buoy.z * 0.19 };
    scene.add(group);
    buoys.push(group);
  }

  // 仓库、灯塔
  const windowGeo = new THREE.PlaneGeometry(0.62, 0.78);
  const windowMat = new THREE.MeshBasicMaterial({ color: COLORS.window, toneMapped: false });
  const buildings = [
    { x: -19, z: 33.2, w: 11, d: 4.4, h: 4.4 },
    { x: -7.5, z: 33.4, w: 8, d: 4.0, h: 3.3 },
    { x: 14.5, z: 33.2, w: 10, d: 4.4, h: 4.0 },
  ];
  const wallMatA = new THREE.MeshStandardMaterial({ color: COLORS.wall, roughness: 0.95 });
  const wallMatB = new THREE.MeshStandardMaterial({ color: COLORS.wallAlt, roughness: 0.95 });
  for (let b = 0; b < buildings.length; b += 1) {
    const bld = buildings[b];
    const baseY = 1.1;
    const wall = makeBox(
      bld.w,
      bld.h,
      bld.d,
      b % 2 ? wallMatA : wallMatB,
      bld.x,
      baseY + bld.h / 2,
      bld.z,
    );
    scene.add(wall);
    const roofH = 1.15;
    const slope = Math.hypot(bld.d / 2, roofH);
    const angle = Math.atan2(roofH, bld.d / 2);
    for (const side of [-1, 1]) {
      const panel = makeBox(
        bld.w + 0.5,
        0.12,
        slope + 0.15,
        roofMat,
        bld.x,
        baseY + bld.h + roofH / 2,
        bld.z + side * (bld.d / 4),
      );
      panel.rotation.x = side * angle;
      scene.add(panel);
    }
    const windowCount = Math.max(2, Math.round(bld.w / 3.2));
    for (let i = 0; i < windowCount; i += 1) {
      const win = new THREE.Mesh(windowGeo, windowMat);
      win.position.set(
        bld.x - bld.w / 2 + ((i + 0.5) * bld.w) / windowCount,
        baseY + bld.h * 0.55,
        bld.z - bld.d / 2 - 0.015,
      );
      scene.add(win);
    }
    const glow = makeGlow(0xffb45c, 3.4, 0.22);
    glow.position.set(bld.x, baseY + 2.2, bld.z - bld.d / 2 - 0.1);
    scene.add(glow);
  }

  // 灯塔
  const lighthouse = harbor.lighthouse;
  const lhBase = makeCylinder(3.4, 3.8, 1.6, 9, rockMat, lighthouse.x, 0.6, lighthouse.z);
  scene.add(lhBase);
  const lhTower = makeCylinder(0.95, 1.3, 6.2, 10, new THREE.MeshStandardMaterial({
    color: COLORS.lighthouse,
    roughness: 0.8,
  }), lighthouse.x, 1.1 + 3.1, lighthouse.z);
  scene.add(lhTower);
  const lhBand = makeCylinder(1.14, 1.2, 1.2, 10, new THREE.MeshStandardMaterial({
    color: COLORS.lighthouseRed,
    roughness: 0.85,
  }), lighthouse.x, 4.1, lighthouse.z);
  scene.add(lhBand);
  const lhGallery = makeCylinder(1.45, 1.45, 0.26, 12, woodDarkMat, lighthouse.x, 7.35, lighthouse.z);
  scene.add(lhGallery);
  const lampRoom = makeCylinder(
    0.7,
    0.7,
    0.95,
    10,
    new THREE.MeshStandardMaterial({
      color: 0x2a2117,
      emissive: 0xffb45c,
      emissiveIntensity: 2.6,
      roughness: 0.4,
    }),
    lighthouse.x,
    8.0,
    lighthouse.z,
  );
  scene.add(lampRoom);
  const lhRoof = new THREE.Mesh(
    new THREE.ConeGeometry(1.15, 1.5, 10),
    new THREE.MeshStandardMaterial({ color: 0x161e26, roughness: 0.9 }),
  );
  lhRoof.position.set(lighthouse.x, 9.2, lighthouse.z);
  lhRoof.castShadow = true;
  scene.add(lhRoof);
  const lhGlow = makeGlow(0xffc47a, 11, 0.62);
  lhGlow.position.set(lighthouse.x, 8.0, lighthouse.z);
  scene.add(lhGlow);
  const lhLight = new THREE.PointLight(0xffb45c, 95, 48, 2);
  lhLight.position.set(lighthouse.x, 8.0, lighthouse.z);
  scene.add(lhLight);

  // 旋转光束（两层，双层叠加）
  const beamGroup = new THREE.Group();
  beamGroup.position.set(lighthouse.x, 8.0, lighthouse.z);
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xffd08a,
    transparent: true,
    opacity: 0.05,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
  });
  for (const offset of [0, Math.PI]) {
    const coneGeo = new THREE.ConeGeometry(2.6, 46, 18, 1, true);
    coneGeo.translate(0, -23, 0);
    coneGeo.rotateZ(-Math.PI / 2);
    const cone = new THREE.Mesh(coneGeo, beamMat);
    cone.rotation.y = offset;
    beamGroup.add(cone);
  }
  scene.add(beamGroup);

  // 接人点标记
  const passengerMarkers = [];
  const passengerGroups = [];
  const ringGeo = new THREE.RingGeometry(0.86, 1.06, 28);
  ringGeo.rotateX(-Math.PI / 2);
  const coatColors = [0x4a6a7a, 0x7a5540, 0x5a5a78, 0x3f6a58, 0x7a4a4a, 0x4a5a7a];
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xd9b08c, roughness: 0.85 });
  harbor.passengers.forEach((passenger, index) => {
    const group = new THREE.Group();
    group.position.set(passenger.x, 1.1, passenger.z);

    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.27, 0.95, 7),
      new THREE.MeshStandardMaterial({ color: coatColors[index % coatColors.length], roughness: 0.9 }),
    );
    body.position.y = 0.48;
    body.castShadow = true;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.165, 9, 7), skinMat);
    head.position.y = 1.11;
    head.castShadow = true;
    const lantern = new THREE.Mesh(
      new THREE.SphereGeometry(0.075, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xffcf8a, toneMapped: false }),
    );
    lantern.position.set(0.3, 0.62, 0.08);
    const handGlow = makeGlow(0xffb45c, 1.5, 0.55);
    handGlow.position.set(0.3, 0.62, 0.08);
    const halo = makeGlow(0xffc47a, 2.2, 0.38);
    halo.position.y = 2.9;
    const orb = new THREE.Mesh(
      new THREE.SphereGeometry(0.085, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xffd9a3, toneMapped: false }),
    );
    orb.position.y = 2.9;
    const ring = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({
        color: 0xffbe6e,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    );
    ring.position.y = 0.06;
    group.add(body, head, lantern, handGlow, halo, orb, ring);
    group.userData = { index, baseY: 1.1, halo, orb, ring, handGlow };
    scene.add(group);
    passengerGroups.push(group);
    passengerMarkers.push({ group, ring, halo, orb });
  });

  // 交付码头标记
  const dropMarker = new THREE.Group();
  dropMarker.position.set(harbor.dock.x, 1.16, harbor.dock.z);
  const dropRingGeo = new THREE.RingGeometry(1.0, 1.28, 32);
  dropRingGeo.rotateX(-Math.PI / 2);
  const dropRingMat = new THREE.MeshBasicMaterial({
    color: 0x82e6df,
    transparent: true,
    opacity: 0.62,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const dropRing = new THREE.Mesh(dropRingGeo, dropRingMat);
  const dropHalo = makeGlow(0x82e6df, 5.0, 0.32);
  dropHalo.position.y = 3.4;
  dropMarker.add(dropRing, dropHalo);
  scene.add(dropMarker);

  // 船
  const { boat, guests, lanternLight } = createBoat();
  scene.add(boat);

  // 尾流粒子
  const wakeCount = 70;
  const wakePositions = new Float32Array(wakeCount * 3);
  const wakeLife = new Float32Array(wakeCount);
  for (let i = 0; i < wakeCount; i += 1) wakeLife[i] = 0;
  const wakeGeo = new THREE.BufferGeometry();
  wakeGeo.setAttribute('position', new THREE.BufferAttribute(wakePositions, 3));
  const wakeMat = new THREE.PointsMaterial({
    color: 0xcfe8ff,
    size: 0.34,
    transparent: true,
    opacity: 0.4,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const wake = new THREE.Points(wakeGeo, wakeMat);
  wake.frustumCulled = false;
  wake.visible = !reducedMotion;
  scene.add(wake);
  let wakeCursor = 0;
  let wakeTimer = 0;

  function update(time, state) {
    if (reducedMotion) {
      waterMaterial.uniforms.uTime.value = 0;
    } else {
      waterMaterial.uniforms.uTime.value = time;
      beamGroup.rotation.y = time * 0.42;
    }
    for (const buoy of buoys) {
      if (reducedMotion) {
        buoy.position.y = 0.05;
        buoy.rotation.z = 0;
      } else {
        buoy.position.y = 0.05 + Math.sin(time * 0.9 + buoy.userData.phase) * 0.08;
        buoy.rotation.z = Math.sin(time * 0.7 + buoy.userData.phase) * 0.05;
      }
    }
    for (const rock of rocks) {
      rock.position.y = reducedMotion ? 0.15 : 0.15 + Math.sin(time * 0.5 + rock.position.x) * 0.02;
    }

    // 船
    boat.position.set(
      state.x,
      0.1 + (reducedMotion ? 0 : waveHeight(state.x, state.z, time) * 0.32),
      state.z,
    );
    boat.rotation.y = -state.heading;
    if (!reducedMotion) {
      boat.rotation.x =
        -Math.min(0.055, Math.abs(state.speed) * 0.008) + Math.sin(time * 1.1) * 0.012;
      boat.rotation.z = Math.sin(time * 1.4) * 0.012;
    }
    for (const guest of guests.children) {
      guest.visible = guest.userData.index < state.onboard;
    }
    lanternLight.intensity = reducedMotion ? 42 : 42 + Math.sin(time * 2.2) * 4;

    // 乘客与接人标记
    passengerGroups.forEach((group, index) => {
      const picked = state.picked ? Boolean(state.picked[index]) : false;
      group.visible = !picked;
      if (!picked) {
        const pulse = reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(time * 3 + index * 1.7);
        group.userData.ring.scale.setScalar(0.94 + pulse * 0.16);
        group.userData.ring.material.opacity = 0.45 + pulse * 0.4;
        group.userData.orb.position.y = reducedMotion
          ? 2.9
          : 2.9 + Math.sin(time * 2 + index) * 0.13;
        group.userData.halo.position.y = group.userData.orb.position.y;
        group.userData.halo.material.opacity = 0.25 + pulse * 0.22;
        group.position.y =
          group.userData.baseY + (reducedMotion ? 0 : Math.sin(time * 2.2 + index) * 0.02);
      }
    });

    // 交付标记呼吸
    const dockPulse = reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(time * 2.4);
    dropRing.scale.setScalar(0.92 + dockPulse * 0.16);
    dropRingMat.opacity = 0.4 + dockPulse * 0.35;
    dropHalo.material.opacity = 0.18 + dockPulse * 0.18;

    // 尾流
    wakeTimer += 1 / 60;
    if (!reducedMotion && Math.abs(state.speed) > 1.3 && wakeTimer > 0.045) {
      wakeTimer = 0;
      for (let k = 0; k < 2; k += 1) {
        const i = wakeCursor % wakeCount;
        wakeCursor += 1;
        const back = 2.0 + Math.random() * 0.4;
        const side = (Math.random() - 0.5) * 1.3;
        const fx = -Math.sin(state.heading);
        const fz = Math.cos(state.heading);
        const rx = -Math.cos(state.heading);
        const rz = -Math.sin(state.heading);
        wakePositions[i * 3] = state.x - fx * back + rx * side;
        wakePositions[i * 3 + 1] = 0.08 + Math.random() * 0.06;
        wakePositions[i * 3 + 2] = state.z - fz * back + rz * side;
        wakeLife[i] = 1;
      }
    }
    for (let i = 0; i < wakeCount; i += 1) {
      if (wakeLife[i] > 0) {
        wakeLife[i] -= 0.018;
        wakePositions[i * 3 + 1] -= 0.0015;
      }
    }
    wakeGeo.attributes.position.needsUpdate = true;
  }

  return {
    update,
    boat,
    passengerGroups,
    dropMarker,
    waterMaterial,
    moonDir,
  };
}
