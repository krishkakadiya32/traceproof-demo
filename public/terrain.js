// Decorative topography. All positions are synthetic, independent of customer models.
const { sin, cos, exp, abs, hypot, max, min, floor } = Math;
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);
const clamp = (n) => max(0, min(n, 1));
let seed = 21;
function random() {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  return seed / 4294967296;
}
const field = Float32Array.from({ length: 65536 }, random);
function noise(x, z) {
  const i = floor(x),
    j = floor(z),
    k = (i + j * 256) & 65535,
    u = smooth(x - i),
    v = smooth(z - j);
  return (
    mix(
      mix(field[k], field[(k + 1) & 65535], u),
      mix(field[(k + 256) & 65535], field[(k + 257) & 65535], u),
      v
    ) - 0.5
  );
}
const smoothstep = (a, b, x) => smooth(clamp((x - a) / (b - a)));
function altitude(x, z) {
  const d = hypot(x, z * 0.54);
  const warp = 0.064 * sin(10 * z + 6 * x) + 0.024 * sin(29 * z - 14 * x) + noise(x * 9, z * 5) * 0.052;
  const u = x + warp,
    v = z + 0.12 * sin(16 * x);
  let h = 0.43 * exp(-4.35 * hypot(u * 0.99, z * 0.58)) + 0.077 * exp(-12 * abs(u + 0.14 * z)) * exp(-2 * d);
  h +=
    0.17 * exp(-6 * hypot(x + 0.32 + warp * 0.54, (z + 0.32) * 0.66)) +
    0.22 * exp(-5 * hypot(x - 0.26 + warp * 0.5, (z - 0.18) * 0.8)) +
    0.14 * exp(-6 * hypot(x + 0.4 + warp * 0.7, (v - 0.52) * 0.7)) +
    0.14 * exp(-5 * hypot(x - 0.14 + warp * 0.45, (v - 0.68) * 0.7));
  let r = 0;
  for (let a = 0.098, f = 7; f < 400; f *= 2.12, a *= 0.53) {
    r += a * (0.23 - abs(noise((x + warp * 0.42) * f, v * f * 0.44)) * 1.3);
  }
  h += (r * 0.74 + 0.026 * sin(24 * x + 5 * z) + 0.012 * sin(42 * x - 13 * z)) * min(1, d * 20);
  const trail = -0.266 * z + 0.056 * sin(z * 11) - 0.033 * sin(z * 21);
  const ridge = 0.505 * exp(-1.55 * abs(z)) + 0.006 * sin(17 * z);
  const distance = abs(x - trail);
  const radius = 0.1 + 0.065 * smoothstep(0.1, 0.4, z);
  const blended = mix(h, ridge, (1 - smoothstep(0.001, radius, distance)) * smoothstep(-0.075, 0, z));
  const rise = max(0, 1 - distance * 15) * 0.012;
  return min(0.518 - 0.13 * smoothstep(0, 0.107, d), blended + rise);
}
const top = altitude(0, 0) + 0.003;
// Indexed relief mesh stores a second elevation for the structured, constrained surface.
function mesh(low) {
  const nx = low ? 280 : 520,
    nz = low ? 190 : 360,
    points = [],
    indices = [];
  for (let j = 0; j <= nz; j++) {
    const z = (j / nz) * 2 - 1;
    for (let i = 0; i <= nx; i++) {
      const x = (i / nx) * 1.8 - 1.2;
      points.push(x, altitude(x, z), z, 0);
      const k = i + j * (nx + 1);
      if (i < nx && j < nz) indices.push(k, k + nx + 1, k + 1, k + 1, k + nx + 1, k + nx + 2);
    }
  }
  const count = points.length / 4;
  for (let i = 0; i < (low ? 4900 : 14000); i++) {
    const z = random() * 1.8 - 0.9,
      x = random() * 1.46 - 1;
    points.push(x, altitude(x, z) + 0.012 + 0.46 * random() ** 4, z, random());
  }
  return { vertices: new Float32Array(points), faces: new Uint32Array(indices), count };
}
const vertex = `#version 300 es
in vec4 point;
uniform vec4 camera, frame;
uniform float time, stepID, ratio;
out vec3 world;
out float seed;
void main(){
  vec3 p=point.xyz;
  seed=point.w;
  float shape=max(0.,1.-abs(stepID-1.));
  float proof=max(0.,stepID-1.);
  float d=length(p.xz*vec2(1.,.58));
  p.y=mix(p.y,.49*exp(-3.45*d)+.042*cos(p.x*28.+p.z*8.)*smoothstep(.01,.4,d),shape*.91);
  p.y=mix(p.y,.49*max(0.,1.-2.25*(abs(p.x)+abs(p.z*.45)))+.018*sin(p.x*31.),proof*.85);
  if(stepID<0.&&seed==0.){
    float id=float(gl_VertexID);
    float r=fract(sin(dot(p.xz,vec2(146.74,365.73)))*43758.55);
    p.y+=-stepID*(r-.5)*.33;
    p.x+=-stepID*cos(id*53.28)*.026;
    seed=r;
  }
  if(seed>0.){
    p.y+=sin(time*.32+seed*126.)*.013;
    p.x+=cos(seed*237.+time*.24)*.008;
    p.y=mix(p.y,round(p.y*20.)/20.,shape);
    p.x=mix(p.x,round(p.x*60.)/60.,shape);
  }
  world=p;
  mat2 yaw=mat2(cos(camera.x),sin(camera.x),-sin(camera.x),cos(camera.x));
  p.xz=yaw*p.xz;
  float w=1.-p.z*.49;
  vec2 q=frame.xy+vec2(p.x,p.z*camera.y-p.y)*frame.zw/w;
  gl_Position=vec4((q*2.-1.)*vec2(1,-1)*w,-p.z*.45,w);
  gl_PointSize=ratio*(.82+seed*seed*1.85)/w;
}`;
const fragment = `#version 300 es
precision highp float;
in vec3 world;
in float seed;
out vec4 pixel;
uniform float time,stepID,ratio;
float hash(vec2 p){
  vec3 a=fract(p.xyx*vec3(.1031,.103,.0973));
  a+=dot(a,a.yxz+33.33);
  return fract((a.x+a.y)*a.z);
}
float line(float p,float size){
  float w=max(fwidth(p),.0001);
  return (1.-smoothstep(0.,w*size,abs(fract(p+.5)-.5)))*clamp(1.3-w,0.,1.);
}
void main(){
  float x=world.x,y=world.y,z=world.z;
  float depth=smoothstep(-.98,.07,z)*(1.-smoothstep(.68,1.,z));
  float fade=smoothstep(-.86,-.19,x)*(.11+.89*depth);
  if(seed>0.){
    float v=1.-smoothstep(.06,.5,length(gl_PointCoord-.5));
    vec3 col=seed>.88?vec3(1.,.33,.065):vec3(.72,.8,.88);
    pixel=vec4(col,fade*v*(.52+.41*sin(seed*442.+time*.85)));
    return;
  }
  vec3 n=normalize(cross(dFdx(world),dFdy(world)));
  float light=.22+.78*max(0.,dot(n,normalize(vec3(-.85,.45,-.38))));
  float shape=max(0.,1.-abs(stepID-1.));
  float proof=max(0.,stepID-1.);
  vec2 grid=world.xz*vec2(228.,125.);
  float tick=hash(floor(grid+.5));
  float strands=line(grid.y,.92*ratio);
  float crossline=line(grid.x,.72*ratio);
  float topo=line(y*94.,.78*ratio);
  float dots=strands*crossline;
  float ink=.055+strands*.31+crossline*.12+dots*(1.25+tick*1.55)+topo*.23;
  ink=mix(ink,.045+line(grid.y*.5,1.)*.8+line(grid.x*.25,1.)*.35,shape);
  ink=mix(ink,.08+line(y*56.,1.4)+dots,proof);
  float grain=hash(floor(gl_FragCoord.xy));
  vec3 col=vec3(.83,.87,.94)*((ink*light+grain*.038)*(.73+max(y,0.)*1.6));
  float path=-.266*z+.056*sin(z*11.)-.033*sin(z*21.);
  path=mix(path,-z*.23,proof);
  float delta=abs(x-path);
  float dist=delta/max(.00035,fwidth(x-path));
  float pulse=pow(max(0.,cos(14.*z+time*1.65)),20.);
  float edge=smoothstep(-.015,.015,z);
  float glow=exp(-delta*39.)*edge;
  float ember=glow*(.48+grain*.65+tick*.42+pulse*.33);
  col=mix(col,vec3(1.45,.28,.038)*(ink+.07)*(.45+light),min(1.,ember*2.5));
  col+=vec3(1.,.22,.035)*(ember*.36+edge*(.58*exp(-dist*.28)+1.65*exp(-dist*dist*.47)));
  col+=vec3(1.,.63,.25)*edge*exp(-dist*dist*1.15)*(.41+pulse);
  col+=vec3(.82,.21,.035)*exp(-length(world.xz)*11.)*(.3+ink);
  pixel=vec4(col,fade);
}`;
function program(gl) {
  const id = gl.createProgram();
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(id, shader);
  }
  gl.linkProgram(id);
  if (!gl.getProgramParameter(id, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(id));
  gl.useProgram(id);
  return id;
}
function render(canvas, low, send) {
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, powerPreference: 'low-power' });
  if (!gl) throw Error('WebGL unavailable');
  const id = program(gl),
    loc = (name) => gl.getUniformLocation(id, name);
  const camera = loc('camera'),
    frame = loc('frame'),
    time = loc('time'),
    stepID = loc('stepID'),
    ratio = loc('ratio');
  const { vertices, faces, count } = mesh(low);
  for (const [type, data] of [
    [gl.ARRAY_BUFFER, vertices],
    [gl.ELEMENT_ARRAY_BUFFER, faces],
  ]) {
    gl.bindBuffer(type, gl.createBuffer());
    gl.bufferData(type, data, gl.STATIC_DRAW);
  }
  const point = gl.getAttribLocation(id, 'point');
  gl.enableVertexAttribArray(point);
  gl.vertexAttribPointer(point, 4, gl.FLOAT, false, 0, 0);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  let t = 0,
    last = 0,
    visible = true,
    raf = 0,
    mx = 0,
    my = 0,
    px = 0,
    py = 0,
    target = 0,
    current = 0,
    dpr = 1;
  let paused = true,
    portrait = false;
  function resize([width, height, scale]) {
    portrait = width <= height || (width <= 700 && height > 550);
    dpr = min(scale, 1.65, Math.sqrt((low ? 1000000 : 2300000) / (width * height)));
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    gl.viewport(0, 0, canvas.width, canvas.height);
    draw();
  }
  function draw() {
    const angle = 0.026 * sin(t * 0.22) + px * 0.105 + 0.18 * sin(current * 2.6);
    const pitch = 0.29 + py * 0.046 + current * 0.047;
    const sx = portrait ? 1.68 : 1,
      sy = portrait ? 0.554 : 0.92;
    const cx = (portrait ? 0.66 : 0.785) + px * 0.014,
      cy = (portrait ? 0.843 : 0.704) + py * 0.009 + 0.006 * sin(t * 0.48);
    gl.uniform4f(camera, angle, pitch, 0, 0);
    gl.uniform4f(frame, cx, cy, sx, sy);
    gl.uniform1f(time, t);
    gl.uniform1f(stepID, current);
    gl.uniform1f(ratio, max(1, dpr));
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (current < -0.005) gl.drawArrays(gl.POINTS, 0, count);
    else gl.drawElements(gl.TRIANGLES, faces.length, gl.UNSIGNED_INT, 0);
    gl.drawArrays(gl.POINTS, count, vertices.length / 4 - count);
    send([cx, cy - sy * mix(top, 0.49, 0.91 * clamp(current)), clamp(1 + 2 * current)]);
  }
  function tick(now) {
    raf = 0;
    if (!visible || paused) return;
    const dt = now - last;
    if (dt >= (low ? 32 : 16)) {
      const k = 1 - exp(-min(80, dt) * 0.005);
      last = now;
      t += min(dt, 80) / 1000;
      px = mix(px, mx, k);
      py = mix(py, my, k);
      current = mix(current, target, k);
      draw();
    }
    request();
  }
  function request() {
    if (!raf && visible && !paused) raf = requestAnimationFrame(tick);
  }
  canvas.addEventListener('webglcontextlost', () => {
    paused = true;
    send(null);
  });
  return {
    resize,
    pointer(coords) {
      [mx, my] = coords;
    },
    active(value) {
      visible = value;
      request();
    },
    scene(n) {
      if (target === n) return;
      target = n;
      if (paused) {
        current = n;
        draw();
      }
    },
    pause(value) {
      paused = value;
      request();
    },
  };
}

// Keep mesh generation and shader compilation independent from document rendering.
if (typeof document === 'undefined') {
  let controls;
  self.onmessage = ({ data: [key, value] }) => {
    if (key === 'init') controls = render(...value, (data) => postMessage(data));
    else controls[key](value);
  };
}

export function terrain(stage, paused) {
  const canvas = stage.querySelector('canvas'),
    marker = stage.querySelector('#peak');
  const low = innerWidth < 720 || navigator.hardwareConcurrency <= 4;
  let worker,
    api,
    visible = true,
    ready = false,
    failed = false;
  function receive(coords) {
    if (!coords) {
      failed = true;
      stage.classList.add('still');
      document.querySelector('.scene-tools').hidden = true;
      worker?.terminate();
      return;
    }
    if (!ready) {
      ready = true;
      stage.classList.add('rendered');
    }
    marker.style.opacity = coords[2];
    marker.style.left = coords[0] * 100 + '%';
    marker.style.top = coords[1] * 100 + '%';
  }
  if (canvas.transferControlToOffscreen && typeof Worker !== 'undefined') {
    worker = new Worker(import.meta.url, { type: 'module' });
    worker.onmessage = (e) => receive(e.data);
    worker.onerror = () => receive(null);
    const surface = canvas.transferControlToOffscreen();
    worker.postMessage(['init', [surface, low]], [surface]);
  } else api = render(canvas, low, receive);
  function send(key, value) {
    if (failed) return;
    if (worker) worker.postMessage([key, value]);
    else api[key](value);
  }
  function active() {
    send('active', visible && !document.hidden);
  }
  function resize() {
    send('resize', [stage.clientWidth, stage.clientHeight, devicePixelRatio]);
  }
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    active();
  }).observe(stage);
  document.addEventListener('visibilitychange', active);
  window.addEventListener('resize', resize);
  window.addEventListener('pointermove', (e) => {
    if (!paused && visible && e.pointerType === 'mouse')
      send('pointer', [e.clientX / innerWidth - 0.5, e.clientY / innerHeight - 0.5]);
  });
  resize();
  send('pause', paused);
  return {
    scene: (n) => send('scene', n),
    pause(value) {
      paused = value;
      send('pause', paused);
    },
  };
}
