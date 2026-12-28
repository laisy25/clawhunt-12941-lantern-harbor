// 灯港夜渡 — 页面装配：渲染器、相机、输入、HUD、小地图与调试接口
// 玩法内核在 src/sim.js（无 DOM 依赖）；3D 场景在 src/world.js。

import * as THREE from 'three';
import { createSim, TICK_HZ, DT } from './sim.js';
import { createWorld } from './world.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const manual = params.get('manual') === '1';
const autoplay = params.get('autoplay') === '1';
const pausedStart = params.get('paused') === '1';

function fatal(message) {
  const overlay = $('overlay-start');
  if (overlay) {
    overlay.classList.remove('hidden');
    overlay.innerHTML = '';
    const card = document.createElement('div');
    card.className = 'card';
    const eyebrow = document.createElement('p');
    eyebrow.className = 'eyebrow';
    eyebrow.textContent = '启动失败';
    const title = document.createElement('h2');
    title.textContent = '灯港未亮';
    const body = document.createElement('p');
    body.className = 'body';
    body.textContent = message;
    const fine = document.createElement('p');
    fine.className = 'fine';
    fine.textContent = '请使用支持 WebGL2 的桌面浏览器（Chrome / Edge），并通过 npm start 以本地服务器打开。';
    card.append(eyebrow, title, body, fine);
    overlay.append(card);
  }
  window.__harbor = { ready: false, error: message };
}

async function boot() {
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const harbor = await fetch('./data/harbor.json', { cache: 'no-store' }).then((response) => {
    if (!response.ok) throw new Error(`harbor.json 读取失败：HTTP ${response.status}`);
    return response.json();
  });

  const canvas = $('scene');
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
  } catch (error) {
    fatal(`无法创建 WebGL 渲染器：${error?.message ?? error}`);
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.32;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.1, 700);
  const world = createWorld(scene, harbor, { reducedMotion });

  const el = {
    time: $('time'),
    timer: document.querySelector('.timer'),
    delivered: $('delivered-count'),
    onboard: $('onboard-count'),
    speed: $('speed-value'),
    hint: $('mission-hint'),
    pierOne: $('pier-one'),
    pierTwo: $('pier-two'),
    pierThree: $('pier-three'),
    toast: $('toast'),
    minimap: $('minimap'),
    pauseButton: $('pause-button'),
    overlayStart: $('overlay-start'),
    overlayPause: $('overlay-pause'),
    overlayEnd: $('overlay-end'),
    endTitle: $('end-title'),
    endEyebrow: $('end-eyebrow'),
    endDetail: $('end-detail'),
    endHash: $('end-hash'),
  };

  let sim = createSim(harbor, { start: false });
  let running = false;
  let paused = false;
  let renderTime = 0;
  let accumulator = 0;
  let last = performance.now();
  let lastStatus = sim.state.status;
  let lastEventSeq = 0;
  let toastUntil = 0;
  let highView = false;
  let camYaw = 0.36;
  let camPitch = 0.22;
  let camDist = 25;

  const keys = new Set();
  const touch = { left: false, right: false, up: false, down: false, brake: false };

  const camTarget = new THREE.Vector3();
  const camDesired = new THREE.Vector3();

  function updateCamera(dt, snap = false) {
    const s = sim.state;
    camTarget.set(
      s.x - Math.sin(s.heading) * 5.0,
      2.0,
      s.z + Math.cos(s.heading) * 5.0,
    );
    const yaw = Math.PI - s.heading + camYaw;
    const horizontal = Math.cos(camPitch) * camDist;
    camDesired.set(
      camTarget.x + Math.sin(yaw) * horizontal,
      Math.max(1.6, camTarget.y + Math.sin(camPitch) * camDist),
      camTarget.z + Math.cos(yaw) * horizontal,
    );
    if (snap) camera.position.copy(camDesired);
    else camera.position.lerp(camDesired, 1 - Math.exp(-4.5 * dt));
    camera.lookAt(camTarget);
  }

  function formatTime(seconds) {
    const total = Math.max(0, Math.ceil(seconds));
    const minutes = Math.floor(total / 60);
    const rest = total % 60;
    return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
  }

  // ---------- 输入 ----------
  function applyInput() {
    const forward = keys.has('KeyW') || keys.has('ArrowUp') || touch.up;
    const backward = keys.has('KeyS') || keys.has('ArrowDown') || touch.down;
    const left = keys.has('KeyA') || keys.has('ArrowLeft') || touch.left;
    const right = keys.has('KeyD') || keys.has('ArrowRight') || touch.right;
    sim.input.throttle = forward === backward ? 0 : forward ? 1 : -1;
    sim.input.turn = left === right ? 0 : left ? -1 : 1;
    sim.input.brake = keys.has('Space') || touch.brake;
  }

  function startRun() {
    sim = createSim(harbor, { start: true });
    running = true;
    paused = false;
    accumulator = 0;
    lastStatus = 'playing';
    lastEventSeq = 0;
    toastUntil = 0;
    el.overlayStart.classList.add('hidden');
    el.overlayPause.classList.add('hidden');
    el.overlayEnd.classList.add('hidden');
    el.toast.classList.remove('show', 'warn');
    el.toast.textContent = '';
    last = performance.now();
    updateCamera(0, true);
    updateHud();
  }

  function setPaused(next) {
    if (!running || sim.state.status !== 'playing') return;
    paused = next;
    el.overlayPause.classList.toggle('hidden', !paused);
    if (!paused) {
      last = performance.now();
      accumulator = 0;
    }
  }

  function showEnd() {
    const s = sim.state;
    const won = s.status === 'won';
    el.endEyebrow.textContent = won ? '全员靠岸' : '雾钟响过';
    el.endTitle.textContent = won ? '靠泊完成' : '没能赶上';
    el.endDetail.textContent = won
      ? `6 位乘客全部送达。用时 ${formatTime(s.t)}，碰撞 ${s.collisions} 次，罚时 ${s.penalty} 秒。`
      : `送达 ${s.delivered} / 6 位，船上还有 ${s.onboard} 位。碰撞 ${s.collisions} 次，罚时 ${s.penalty} 秒。`;
    el.endHash.textContent = sim.hash();
    el.overlayEnd.classList.remove('hidden');
  }

  function toggleView() {
    highView = !highView;
    if (highView) {
      camPitch = 0.92;
      camDist = 30;
    } else {
      camPitch = 0.22;
      camDist = 25;
    }
  }

  window.addEventListener('keydown', (event) => {
    const startVisible = !el.overlayStart.classList.contains('hidden');
    const endVisible = !el.overlayEnd.classList.contains('hidden');
    const pauseVisible = !el.overlayPause.classList.contains('hidden');

    if (event.code === 'Enter') {
      if (startVisible || endVisible) {
        event.preventDefault();
        startRun();
        return;
      }
      if (pauseVisible) {
        event.preventDefault();
        setPaused(false);
        return;
      }
    }
    if (event.code === 'KeyR' && (running || startVisible || endVisible)) {
      event.preventDefault();
      if (!startVisible) startRun();
      return;
    }
    if (event.code === 'KeyP' || event.code === 'Escape') {
      if (running && sim.state.status === 'playing') {
        event.preventDefault();
        setPaused(!paused);
      }
      return;
    }
    if (event.code === 'KeyC') {
      toggleView();
      return;
    }
    if (event.code === 'Space' && (startVisible || endVisible)) {
      // 让按钮获得焦点时原生触发；这里只阻止页面滚动
      event.preventDefault();
      return;
    }
    if (
      ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(
        event.code,
      )
    ) {
      event.preventDefault();
      keys.add(event.code);
    }
  });

  window.addEventListener('keyup', (event) => {
    keys.delete(event.code);
  });
  window.addEventListener('blur', () => keys.clear());

  el.pauseButton.addEventListener('click', () => {
    if (sim.state.status === 'playing') setPaused(!paused);
  });
  $('start-button').addEventListener('click', startRun);
  $('pause-continue').addEventListener('click', () => setPaused(false));
  $('pause-restart').addEventListener('click', startRun);
  $('end-restart').addEventListener('click', startRun);

  function bindHold(id, property) {
    const button = $(id);
    if (!button) return;
    const down = (event) => {
      event.preventDefault();
      touch[property] = true;
      if (event.pointerId !== undefined && button.setPointerCapture) {
        try {
          button.setPointerCapture(event.pointerId);
        } catch {
          /* 忽略无法捕获的指针 */
        }
      }
    };
    const up = (event) => {
      event.preventDefault();
      touch[property] = false;
    };
    button.addEventListener('pointerdown', down);
    button.addEventListener('pointerup', up);
    button.addEventListener('pointercancel', up);
    button.addEventListener('pointerleave', up);
    button.addEventListener('contextmenu', (event) => event.preventDefault());
  }
  bindHold('touch-left', 'left');
  bindHold('touch-right', 'right');
  bindHold('touch-up', 'up');
  bindHold('touch-down', 'down');
  bindHold('touch-brake', 'brake');

  // 鼠标 / 触摸拖动视角与滚轮缩放
  let dragging = false;
  let dragX = 0;
  let dragY = 0;
  canvas.addEventListener('pointerdown', (event) => {
    dragging = true;
    dragX = event.clientX;
    dragY = event.clientY;
    canvas.classList.add('dragging');
    if (canvas.setPointerCapture) {
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        /* 忽略 */
      }
    }
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    camYaw -= (event.clientX - dragX) * 0.005;
    camPitch = Math.max(0.12, Math.min(1.25, camPitch + (event.clientY - dragY) * 0.004));
    dragX = event.clientX;
    dragY = event.clientY;
  });
  const stopDrag = () => {
    dragging = false;
    canvas.classList.remove('dragging');
  };
  canvas.addEventListener('pointerup', stopDrag);
  canvas.addEventListener('pointercancel', stopDrag);
  canvas.addEventListener('pointerleave', stopDrag);
  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      camDist = Math.max(9, Math.min(32, camDist + event.deltaY * 0.012));
    },
    { passive: false },
  );

  // ---------- HUD ----------
  const mapCtx = el.minimap.getContext('2d');
  const MAP_SIZE = el.minimap.width;
  const MAP_R = 38;

  function drawMinimap() {
    const ctx = mapCtx;
    const W = MAP_SIZE;
    const scale = W / (2 * MAP_R);
    // 俯视图与 3D 视角同手性：面向 +z 时，屏幕右侧对应 -x。
    const mx = (x) => (MAP_R - x) * scale;
    const mz = (z) => (MAP_R - z) * scale;
    const s = sim.state;

    ctx.clearRect(0, 0, W, W);
    ctx.fillStyle = '#061a26';
    ctx.fillRect(0, 0, W, W);

    ctx.strokeStyle = 'rgba(126, 190, 215, 0.08)';
    ctx.lineWidth = 1;
    for (let r = 8; r <= 38; r += 10) {
      ctx.beginPath();
      ctx.arc(W / 2, W / 2, r * scale, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(116, 134, 150, 0.55)';
    for (const q of harbor.quays) {
      ctx.fillRect(mx(q.x + q.w / 2), mz(q.z + q.d / 2), q.w * scale, q.d * scale);
    }

    for (const p of harbor.piers) {
      ctx.fillStyle = p.id === 'main-dock' ? 'rgba(131, 214, 208, 0.62)' : 'rgba(140, 110, 82, 0.72)';
      ctx.fillRect(mx(p.x + p.w / 2), mz(p.z + p.d / 2), p.w * scale, p.d * scale);
    }

    ctx.fillStyle = 'rgba(58, 72, 84, 0.9)';
    for (const rock of harbor.rocks) {
      ctx.beginPath();
      ctx.arc(mx(rock.x), mz(rock.z), Math.max(1.5, rock.r * scale), 0, Math.PI * 2);
      ctx.fill();
    }

    for (const buoy of harbor.buoys || []) {
      ctx.fillStyle = buoy.color === 'green' ? '#7fd8b4' : buoy.color === 'red' ? '#ff8a78' : '#ffc37a';
      ctx.beginPath();
      ctx.arc(mx(buoy.x), mz(buoy.z), 1.7, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.strokeStyle = 'rgba(143, 230, 224, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(mx(harbor.dock.x), mz(harbor.dock.z), harbor.dock.radius * scale, 0, Math.PI * 2);
    ctx.stroke();

    harbor.passengers.forEach((passenger, index) => {
      if (s.picked[index]) return;
      ctx.fillStyle = 'rgba(255, 190, 105, 0.22)';
      ctx.beginPath();
      ctx.arc(mx(passenger.x), mz(passenger.z), 5.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffd08a';
      ctx.beginPath();
      ctx.arc(mx(passenger.x), mz(passenger.z), 2.4, 0, Math.PI * 2);
      ctx.fill();
    });

    ctx.save();
    ctx.translate(mx(s.x), mz(s.z));
    ctx.rotate(s.heading);
    ctx.fillStyle = '#f5efe2';
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(4.4, 5);
    ctx.lineTo(0, 3);
    ctx.lineTo(-4.4, 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = 'rgba(150, 200, 220, 0.16)';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, W - 1, W - 1);
  }

  function updatePiers() {
    const mapping = [
      ['pier-1', el.pierOne],
      ['pier-2', el.pierTwo],
      ['pier-3', el.pierThree],
    ];
    for (const [pierId, node] of mapping) {
      let remaining = 0;
      const total = harbor.passengers.filter((p) => p.pier === pierId).length;
      harbor.passengers.forEach((p, index) => {
        if (p.pier === pierId && !sim.state.picked[index]) remaining += 1;
      });
      const row = document.querySelector(`[data-pier="${pierId}"]`);
      if (remaining === 0) {
        node.textContent = '已接齐';
        row?.classList.add('done');
      } else {
        node.textContent = `${remaining} / ${total} 待接`;
        row?.classList.remove('done');
      }
    }
  }

  function updateHud() {
    const s = sim.state;
    const remaining = sim.remaining();
    el.time.textContent = formatTime(remaining);
    el.timer.classList.toggle('low', remaining <= 30);
    el.delivered.textContent = `${s.delivered} / ${harbor.passengers.length}`;
    el.onboard.textContent = String(s.onboard);
    el.speed.textContent = Math.abs(s.speed).toFixed(1);

    if (s.status === 'won') {
      el.hint.textContent = '6 位乘客全部送到灯塔码头。';
    } else if (s.status === 'lost') {
      el.hint.textContent = '时间到：雾钟响过，夜航结束。';
    } else if (s.onboard > 0) {
      el.hint.textContent = `船上 ${s.onboard} 位。减速靠泊灯塔码头（≤ ${harbor.dock.maxSpeed.toFixed(1)} m/s）。`;
    } else if (s.delivered > 0) {
      el.hint.textContent = `已送达 ${s.delivered} 位。去亮灯的栈桥接人（≤ ${harbor.pickup.maxSpeed.toFixed(1)} m/s）。`;
    } else {
      el.hint.textContent = `靠近亮灯的栈桥，把船速降到 ${harbor.pickup.maxSpeed.toFixed(1)} m/s 以下接上乘客。`;
    }

    updatePiers();
    drawMinimap();

    const events = s.events;
    if (s.eventSeq < lastEventSeq) lastEventSeq = s.eventSeq;
    if (s.eventSeq > lastEventSeq) {
      const latest = events[events.length - 1];
      lastEventSeq = s.eventSeq;
      let text = '';
      let warn = false;
      switch (latest?.type) {
        case 'pickup':
          text = `接到 ${latest.name} · 船上 ${s.onboard} 位`;
          break;
        case 'delivery':
          text = `靠泊完成：送达 ${latest.count} 位，累计 ${latest.delivered} / ${harbor.passengers.length}`;
          break;
        case 'collision':
          text = `雾钟走慢 3 秒 · 第 ${latest.collisions} 次碰撞`;
          warn = true;
          break;
        case 'won':
          text = '全员送达 · 靠泊完成';
          break;
        case 'lost':
          text = '时间到';
          warn = true;
          break;
        default:
          break;
      }
      if (text) {
        el.toast.textContent = text;
        el.toast.classList.toggle('warn', warn);
        el.toast.classList.add('show');
        toastUntil = renderTime + 2.4;
      }
    }
    if (renderTime > toastUntil) el.toast.classList.remove('show');
  }

  // ---------- 主循环 ----------
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    if (!paused && sim.state.status === 'playing') renderTime += dt;

    applyInput();

    if (!manual && running && !paused && sim.state.status === 'playing') {
      accumulator += dt;
      let steps = 0;
      while (accumulator >= DT && steps < 6) {
        sim.step();
        accumulator -= DT;
        steps += 1;
      }
      if (accumulator > 0.25) accumulator = 0;
    }

    world.update(renderTime, sim.state);
    updateCamera(dt, false);
    updateHud();

    if (sim.state.status !== lastStatus) {
      lastStatus = sim.state.status;
      if (lastStatus === 'won' || lastStatus === 'lost') showEnd();
    }

    renderer.render(scene, camera);
    if (window.__harbor) window.__harbor.ready = true;
  }

  // ---------- 调试 / 验收接口 ----------
  function getState() {
    const s = sim.state;
    return {
      status: s.status,
      t: Number(s.t.toFixed(3)),
      x: Number(s.x.toFixed(3)),
      z: Number(s.z.toFixed(3)),
      heading: Number(s.heading.toFixed(4)),
      speed: Number(s.speed.toFixed(3)),
      onboard: s.onboard,
      delivered: s.delivered,
      picked: s.picked.slice(),
      penalty: s.penalty,
      collisions: s.collisions,
      remaining: Number(sim.remaining().toFixed(2)),
      hash: sim.hash(),
    };
  }

  window.__harbor = {
    ready: false,
    three: THREE.REVISION,
    tickHz: TICK_HZ,
    get sim() {
      return sim;
    },
    start: startRun,
    setInput(input) {
      Object.assign(sim.input, input);
    },
    step(frames = 1) {
      for (let i = 0; i < frames; i += 1) sim.step();
      updateCamera(0, true);
      world.update(renderTime, sim.state);
      updateHud();
      renderer.render(scene, camera);
      if (sim.state.status !== lastStatus) {
        lastStatus = sim.state.status;
        if (lastStatus === 'won' || lastStatus === 'lost') showEnd();
      }
      return getState();
    },
    getState,
    getInfo() {
      const size = renderer.getSize(new THREE.Vector2());
      return {
        three: THREE.REVISION,
        webgl2: renderer.capabilities.isWebGL2,
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        points: renderer.info.render.points,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
        width: size.x,
        height: size.y,
        pixelRatio: renderer.getPixelRatio(),
        status: sim.state.status,
        hash: sim.hash(),
      };
    },
    getCamera() {
      return {
        position: camera.position.toArray().map((v) => Number(v.toFixed(2))),
        yaw: camYaw,
        pitch: camPitch,
        dist: camDist,
      };
    },
    project(x, y, z) {
      const projected = new THREE.Vector3(x, y, z).project(camera);
      return {
        x: Math.round((projected.x * 0.5 + 0.5) * window.innerWidth),
        y: Math.round((-projected.y * 0.5 + 0.5) * window.innerHeight),
        ndcZ: Number(projected.z.toFixed(3)),
      };
    },
    setCamera(next) {
      if (Number.isFinite(next.yaw)) camYaw = next.yaw;
      if (Number.isFinite(next.pitch)) camPitch = Math.max(0.12, Math.min(1.25, next.pitch));
      if (Number.isFinite(next.dist)) camDist = Math.max(8, Math.min(32, next.dist));
      updateCamera(0, true);
      renderer.render(scene, camera);
    },
    harbor,
    scene,
    camera,
    renderer,
    world,
  };

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    el.toast.textContent = 'WebGL 上下文丢失，请刷新页面。';
    el.toast.classList.add('show', 'warn');
    toastUntil = renderTime + 9999;
  });

  updateCamera(0, true);
  updateHud();
  renderer.render(scene, camera);
  window.__harbor.ready = true;
  requestAnimationFrame(frame);

  if (autoplay) {
    startRun();
    if (pausedStart) paused = true;
  }
}

boot().catch((error) => {
  console.error(error);
  fatal(error?.message ?? String(error));
});
