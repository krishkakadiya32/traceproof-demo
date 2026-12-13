// A miniature factory and distribution line. Animation follows a clock only.
// No solver output, customer inputs or process timing are represented.
import * as T from './vendor/three.module.min.js';
import { RoundedBoxGeometry } from './vendor/RoundedBoxGeometry.js';
import { RoomEnvironment } from './vendor/RoomEnvironment.js';
const PI = Math.PI;
export function studio(canvas, { film = false } = {}) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    preserveDrawingBuffer: film,
    powerPreference: 'low-power',
  });
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.81;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(29, 1, 0.1, 90);
  const room = new RoomEnvironment(),
    pm = new T.PMREMGenerator(renderer);
  const sky = pm.fromScene(room, 0.04);
  scene.environment = sky.texture;
  scene.environmentIntensity = 0.43;
  pm.dispose();
  room.dispose();
  const rig = new T.Group();
  scene.add(rig);
  const mat = (color, metalness = 0.5, roughness = 0.36, props = {}) =>
    new T.MeshStandardMaterial({ color, metalness, roughness, ...props });
  const metal = mat(0x727882, 0.88, 0.22),
    chrome = mat(0xd2d9e0, 0.94, 0.27),
    silver = mat(0x979ca0, 0.82, 0.42);
  const porcelain = mat(0xe8e5dd, 0.36, 0.29),
    orange = mat(0xff5312, 0.3, 0.32),
    black = mat(0x131519, 0.6, 0.35);
  const base = mat(0x272b30, 0.68, 0.36),
    rib = mat(0x42484e, 0.66, 0.42),
    rubber = mat(0x0c0d0e, 0.08, 0.75);
  const lit = mat(0xff9c37, 0.1, 0.32, { emissive: 0xff4303, emissiveIntensity: 2.8 });
  const white = mat(0xfffffe, 0.1, 0.25, { emissive: 0xffeedd, emissiveIntensity: 2 });
  const geo = new Map();
  function group(p, x = 0, y = 0, z = 0) {
    const g = new T.Group();
    g.position.set(x, y, z);
    p.add(g);
    return g;
  }
  function mesh(p, g, m, x, y, z) {
    const a = new T.Mesh(g, m);
    a.position.set(x, y, z);
    a.castShadow = true;
    a.receiveShadow = true;
    p.add(a);
    return a;
  }
  function box(p, m, x, y, z, w, h, d, r = 0) {
    const key = [w, h, d, r].join(':');
    if (!geo.has(key)) geo.set(key, r ? new RoundedBoxGeometry(w, h, d, 2, r) : new T.BoxGeometry(w, h, d));
    return mesh(p, geo.get(key), m, x, y, z);
  }
  function roll(p, m, x, y, z, r, length, axis = 'z', sides = 20) {
    const key = ['c', r, length, sides].join(':');
    if (!geo.has(key)) geo.set(key, new T.CylinderGeometry(r, r, length, sides));
    const c = mesh(p, geo.get(key), m, x, y, z);
    if (axis === 'z') c.rotation.x = PI / 2;
    if (axis === 'x') c.rotation.z = PI / 2;
    return c;
  }
  function surface(w, h, draw) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    draw(c.getContext('2d'), w, h);
    const map = new T.CanvasTexture(c);
    map.colorSpace = T.SRGBColorSpace;
    map.anisotropy = 4;
    return mat(0xffffff, 0.14, 0.48, { map });
  }
  function plate(p, m, x, y, z, w, h, rot = 0) {
    const q = mesh(p, new T.PlaneGeometry(w, h), m, x, y, z);
    q.rotation.y = rot;
    q.castShadow = false;
    return q;
  }
  function brand(c, x, y, k, color) {
    c.save();
    c.translate(x, y);
    c.scale(k, k);
    c.fillStyle = color;
    c.fill(new Path2D('M5 1h35l-5 8H0z M10 12h23l-5 8H5z M13 23h9l-8 12H5z'));
    c.restore();
  }
  const word = surface(1024, 160, (c, w, h) => {
    c.fillStyle = '#17191b';
    c.fillRect(0, 0, w, h);
    brand(c, 35, 27, 2.9, '#ff5a1c');
    c.font = '850 101px Inter,Arial';
    c.fillStyle = '#fff';
    c.fillText('TRACEPROOF', 176, 117);
  });
  const letters = surface(768, 176, (c, w, h) => {
    c.fillStyle = '#dbdcd6';
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#1d2122';
    c.font = 'bold 77px Inter,Arial';
    c.fillText('TP–01', 30, 94);
    c.font = '28px Plex,monospace';
    c.fillText('SERIES  /  LINE', 34, 146);
    for (let i = 0; i < 100; i++) if ((i * 13) % 7 > 3) c.fillRect(365 + i * 3.5, 23, 3, 130);
  });
  const caution = surface(512, 72, (c, w, h) => {
    c.fillStyle = '#fc621c';
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#111212';
    c.transform(1, 0, -0.65, 1, 0, 0);
    for (let x = 0; x < w + 90; x += 64) c.fillRect(x, 0, 32, h);
  });
  const stamp = surface(512, 340, (c, w, h) => {
    c.fillStyle = '#eae9e4';
    c.fillRect(0, 0, w, h);
    brand(c, 24, 22, 2.4, '#ff5208');
    c.fillStyle = '#19191a';
    c.font = 'bold 55px Inter,Arial';
    c.fillText('UK   /   02', 180, 89);
    for (let i = 0; i < 143; i++) if ((i * i * 5 + 2 * i) % 19 < 10) c.fillRect(28 + i * 3.2, 144, 3.3, 112);
    c.font = '28px Plex,monospace';
    c.fillText('DISPATCH    /    TP', 23, 305);
  });
  const grain = surface(1024, 512, (c, w, h) => {
    c.fillStyle = '#ca8d51';
    c.fillRect(0, 0, w, h);
    for (let j = 0; j < 3400; j++) {
      c.fillStyle = j % 2 ? '#6136151c' : '#fffedb25';
      let x = (j * 767) % w,
        y = (j * 817) % h;
      c.fillRect(x, y, 15 + (j % 112), 1);
    }
  });
  function batch(parent) {
    const buckets = new Map();
    for (const a of [...parent.children]) {
      if (!a.isMesh) continue;
      a.updateMatrix();
      const key = a.geometry.uuid + a.material.uuid;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(a);
    }
    for (const list of buckets.values()) {
      if (list.length === 1) continue;
      const inst = new T.InstancedMesh(list[0].geometry, list[0].material, list.length);
      list.forEach((a, i) => {
        inst.setMatrixAt(i, a.matrix);
        parent.remove(a);
      });
      inst.castShadow = list[0].castShadow;
      inst.receiveShadow = true;
      parent.add(inst);
    }
  }
  const baseRig = group(rig);
  // Plinth, isolated feet and index marks
  box(baseRig, black, 0, -0.49, 0, 8.95, 0.42, 3.25, 0.16);
  box(baseRig, metal, 0, -0.289, 0, 8.74, 0.034, 3.04, 0.016);
  box(baseRig, base, 0, -0.245, 0, 8.78, 0.09, 3.1, 0.045);
  for (let sign of [-1, 1]) {
    box(baseRig, rubber, 0, -0.19, sign * 1.31, 8.4, 0.04, 0.24);
    for (let j = 0; j < 48; j++)
      box(
        baseRig,
        j % 6 === 0 ? orange : rib,
        (j - 23.5) * 0.17,
        -0.163,
        sign * 1.31,
        0.018,
        0.014,
        j % 6 === 0 ? 0.19 : 0.09
      );
    for (let x of [-3.75, -1.7, 1.7, 3.75]) {
      box(baseRig, black, x, 0.06, sign * 0.93, 0.35, 0.5, 0.29, 0.035);
      box(baseRig, metal, x, -0.14, sign * 0.93, 0.46, 0.08, 0.45, 0.025);
    }
    box(baseRig, base, 0, 0.3, sign * 1.09, 8.55, 0.41, 0.23, 0.04);
    box(baseRig, chrome, 0, 0.495, sign * 1.092, 8.48, 0.035, 0.218, 0.01);
    box(baseRig, rubber, 0, 0.34, sign * 1.21, 8.2, 0.08, 0.015);
    box(baseRig, orange, 0, 0.189, sign * 1.21, 8.26, 0.019, 0.014);
    for (let j = 0; j < 24; j++)
      roll(baseRig, silver, (j - 11.5) * 0.347, 0.34, sign * 1.22, 0.039, 0.03, 'z', 6);
  }
  for (let j = 0; j < 42; j++) {
    const x = (j - 20.5) * 0.202;
    roll(baseRig, chrome, x, 0.465, 0, 0.094, 2.045);
    for (let z of [-0.92, 0.92]) roll(baseRig, black, x, 0.465, z, 0.096, 0.055);
  }
  for (const x of [-4, 4]) {
    box(baseRig, base, x, 0.01, 1.19, 0.32, 0.53, 0.11, 0.04);
    plate(baseRig, caution, x, 0.064, 1.25, 0.25, 0.07);
  }
  for (let x of [-2.65, 2.65]) {
    box(baseRig, rubber, x, -0.45, 1.635, 1.9, 0.135, 0.032, 0.012);
    for (let j = 0; j < 18; j++) box(baseRig, rib, x - 0.85 + j * 0.1, -0.45, 1.651, 0.04, 0.121, 0.018);
  }
  batch(baseRig);
  const station = group(rig, 0.36, 0, 0);
  // Gantry with linear rails, carriage and inspection lamp
  for (let sign of [-1, 1]) {
    const z = 1.36 * sign;
    box(station, black, 0, 1.07, z, 0.68, 2.47, 0.43, 0.075);
    box(station, rib, 0, 0.01, z, 0.91, 0.37, 0.59, 0.05);
    box(station, base, 0, 1.29, z, 0.79, 2.14, 0.52, 0.085);
    box(station, silver, 0, 1.38, z + sign * 0.256, 0.56, 1.8, 0.05, 0.02);
    for (let x of [-0.2, 0.2]) roll(station, chrome, x, 1.42, z + sign * 0.309, 0.045, 1.82, 'y');
    box(station, black, 0, 1.33, z + sign * 0.301, 0.19, 1.72, 0.035);
    box(station, orange, 0, 1.91, z + sign * 0.35, 0.73, 0.63, 0.15, 0.04);
    for (let x of [-0.26, 0.26])
      for (let y of [1.7, 2.12]) roll(station, black, x, y, z + sign * 0.427, 0.045, 0.018, 'z', 6);
    box(station, lit, 0, 1.3, z - sign * 0.275, 0.07, 1.58, 0.035);
    for (let j = 0; j < 6; j++)
      box(station, rubber, 0, 0.57 + j * 0.12, z + sign * 0.339, 0.136, 0.04, 0.028);
  }
  box(station, black, 0, 2.43, 0, 1.04, 0.56, 3.63, 0.11);
  box(station, orange, 0, 2.58, 0, 1.07, 0.43, 3.7, 0.085);
  box(station, black, 0, 2.796, 0, 0.79, 0.04, 3.38, 0.018);
  box(station, white, 0, 2.118, 0, 0.14, 0.09, 2.25, 0.032);
  for (let x of [-0.386, 0.386])
    for (let z of [-1.34, 1.34]) roll(station, chrome, x, 2.814, z, 0.046, 0.03, 'y', 8);
  for (let j = 0; j < 20; j++) box(station, rib, 0, 2.823, -1.45 + j * 0.15, 0.66, 0.02, 0.045, 0.006);
  box(station, black, 0, 2.57, 1.855, 0.88, 0.235, 0.024, 0.01);
  plate(station, word, 0, 2.573, 1.873, 0.86, 0.136);
  plate(station, word, -0.542, 2.61, 0, 2.05, 0.284, -PI / 2);
  plate(station, letters, 0.542, 2.56, 0, 1.46, 0.335, PI / 2);
  const us = group(station);
  box(us, silver, -0.52, 2.29, 0, 0.16, 0.25, 2.39, 0.025);
  const tool = group(us, -0.5, -0.16, 0);
  box(tool, black, 0, 2.285, 0, 0.51, 0.84, 0.64, 0.07);
  box(tool, porcelain, -0.178, 2.317, 0, 0.35, 0.537, 0.646, 0.058);
  for (let j = 0; j < 5; j++) box(tool, black, -0.36, 2.15 + 0.072 * j, 0, 0.02, 0.026, 0.41);
  for (let [y, r, h, m] of [
    [1.85, 0.187, 0.22, metal],
    [1.697, 0.151, 0.12, orange],
    [1.51, 0.126, 0.25, chrome],
    [1.341, 0.084, 0.095, black],
    [1.274, 0.036, 0.088, silver],
  ])
    roll(tool, m, 0, y, 0, r, h, 'y', 32);
  const uk = group(station);
  box(uk, black, -0.46, 2.089, 0, 0.33, 0.23, 1.32, 0.05);
  box(uk, lit, -0.46, 1.971, 0, 0.09, 0.024, 1.18, 0.008);
  const scan = new T.PointLight(0xff6219, 1.05, 2.8, 1.8);
  scan.position.set(-0.46, 1.86, 0);
  uk.add(scan);
  batch(station);
  batch(tool);
  const deck = [];
  for (let j = 0; j < 5; j++) {
    const track = group(rig),
      shelf = group(track),
      parcel = group(track);
    for (let i = 0; i < 3; i++) box(shelf, grain, 0, 0.655 + 0.157 * i, 0, 1.42, 0.15, 1.74, 0.031);
    for (let side of [-1, 1]) {
      box(shelf, black, side * 0.475, 1.048, 0, 0.058, 0.012, 1.71);
      box(shelf, black, side * 0.475, 0.815, 0.865, 0.058, 0.479, 0.018);
    }
    const sticker = plate(shelf, letters, 0, 1.058, 0.41, 0.67, 0.157);
    sticker.rotation.x = -PI / 2;
    const h = j % 2 === 0 ? 1.125 : 0.93;
    const paper = mat(j % 2 === 0 ? 0xbb8961 : 0xd4a176, 0.02, 0.78);
    box(parcel, paper, 0, 0.562 + h / 2, 0, 1.45, h, 1.53, 0.024);
    box(parcel, orange, 0, h + 0.564, 0, 0.229, 0.006, 1.525);
    box(parcel, orange, 0, 0.564 + h / 2, 0.766, 0.229, h, 0.007);
    box(parcel, black, 0, h + 0.568, 0, 0.009, 0.004, 1.49);
    const label = plate(parcel, stamp, -0.379, h + 0.572, -0.116, 0.46, 0.3);
    label.rotation.x = -PI / 2;
    plate(parcel, stamp, 0.379, 0.56 + h * 0.61, 0.772, 0.452, 0.3);
    for (let i = 0; i < 2; i++) {
      box(parcel, black, -0.469 + i * 0.117, 0.847, 0.773, 0.031, 0.181, 0.009);
      const cone = mesh(parcel, new T.ConeGeometry(0.06, 0.089, 4), black, -0.469 + i * 0.117, 0.965, 0.773);
      cone.scale.z = 0.1;
    }
    box(parcel, black, -0.413, 0.729, 0.773, 0.266, 0.026, 0.009);
    batch(shelf);
    batch(parcel);
    deck.push({ track, shelf, parcel });
  }
  const floor = mesh(
    scene,
    new T.PlaneGeometry(55, 55),
    new T.ShadowMaterial({ opacity: 0.72 }),
    0,
    -0.72,
    0
  );
  floor.rotation.x = -PI / 2;
  floor.castShadow = false;
  const key = new T.DirectionalLight(0xfff4df, 2.21);
  key.position.set(-3, 8, 4);
  key.castShadow = true;
  key.shadow.mapSize.set(film ? 2048 : 1024, film ? 2048 : 1024);
  Object.assign(key.shadow.camera, { left: -6, right: 6, bottom: -5, top: 5, near: 0.5, far: 19 });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.normalBias = 0.013;
  key.shadow.bias = -0.00022;
  scene.add(key);
  const rim = new T.DirectionalLight(0xb6d6ff, 2.98);
  rim.position.set(4, 3, -4);
  scene.add(rim);
  const warm = new T.PointLight(0xff5f1c, 22, 10);
  warm.position.set(-4, 1.5, -2);
  scene.add(warm);
  const lamp = new T.PointLight(0xffeac6, 1.24, 3.5);
  lamp.position.set(-0.75, 1.88, 0);
  scene.add(lamp);
  let W = 0,
    H = 0;
  function resize(w, h) {
    if (w === W && h === H) return;
    W = w;
    H = h;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  function render(time, market = 'us', angle = -0.86, height = 0.48, distance = 17.5, look = 0, aim = 0.62) {
    const usa = market === 'us';
    us.visible = usa;
    uk.visible = !usa;
    tool.position.z = 0.76 * Math.sin(time * 1.42);
    for (let j = 0; j < deck.length; j++) {
      const { track, shelf, parcel } = deck[j];
      shelf.visible = usa;
      parcel.visible = !usa;
      const x = ((time * 0.49 + j * 2.03) % 10.15) - 5.075;
      track.position.x = x;
      const t = T.MathUtils.smoothstep(4.33 - Math.abs(x), 0, 1.08);
      track.visible = t > 0.035;
      track.scale.set(t, t, t);
      track.position.y = 0.56 * (1 - t);
    }
    camera.position.set(
      look + Math.sin(angle) * distance * Math.cos(height),
      aim + Math.sin(height) * distance,
      Math.cos(angle) * distance * Math.cos(height)
    );
    camera.lookAt(look, aim, 0);
    renderer.render(scene, camera);
  }
  return { resize, render, renderer };
}
