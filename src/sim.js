// 灯港夜渡 — 确定性操船内核
// 纯 JavaScript、无 DOM、无渲染依赖；固定 60 Hz 步进，同一输入序列结果可复现。

export const TICK_HZ = 60;
export const DT = 1 / TICK_HZ;

const FNV_OFFSET = 2166136261;
const FNV_PRIME = 16777619;

export function degToRad(deg) {
  return (deg * Math.PI) / 180;
}

export function radToDeg(rad) {
  return (rad * 180) / Math.PI;
}

export function wrapAngle(angle) {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function validateHarbor(harbor) {
  const errors = [];
  const need = (ok, message) => {
    if (!ok) errors.push(message);
  };
  need(harbor && typeof harbor === 'object', 'harbor 必须是对象');
  if (!harbor || typeof harbor !== 'object') return errors;
  need(Number.isFinite(harbor.timeLimitSec) && harbor.timeLimitSec > 0, 'timeLimitSec 必须为正数');
  need(harbor.boat && Number.isFinite(harbor.boat.start?.x) && Number.isFinite(harbor.boat.start?.z), 'boat.start 必须含 x/z');
  need(harbor.boat && harbor.boat.maxForward > 0, 'boat.maxForward 必须为正数');
  need(harbor.boat && harbor.boat.hullRadius > 0, 'boat.hullRadius 必须为正数');
  need(harbor.dock && Number.isFinite(harbor.dock.x) && Number.isFinite(harbor.dock.z), 'dock 必须含 x/z');
  need(Array.isArray(harbor.passengers) && harbor.passengers.length > 0, 'passengers 必须非空');
  need(Array.isArray(harbor.quays), 'quays 必须为数组');
  need(Array.isArray(harbor.piers), 'piers 必须为数组');
  need(Array.isArray(harbor.rocks), 'rocks 必须为数组');
  need(harbor.pickup && harbor.pickup.radius > 0, 'pickup.radius 必须为正数');
  need(harbor.collision && harbor.collision.penaltySec >= 0, 'collision.penaltySec 必须非负');
  if (Array.isArray(harbor.passengers)) {
    const ids = new Set();
    for (const p of harbor.passengers) {
      need(p && typeof p.id === 'string' && p.id.length > 0, '乘客缺少 id');
      need(Number.isFinite(p?.x) && Number.isFinite(p?.z), `乘客 ${p?.id ?? '?'} 缺少坐标`);
      need(!ids.has(p?.id), `乘客 id 重复：${p?.id}`);
      ids.add(p?.id);
    }
  }
  return errors;
}

/**
 * 创建一局模拟。
 * @param {object} harbor data/harbor.json 的内容
 * @param {{start?: boolean}} [options]
 */
export function createSim(harbor, options = {}) {
  const errors = validateHarbor(harbor);
  if (errors.length > 0) {
    throw new Error(`harbor 数据不合法：${errors.join('；')}`);
  }

  const cfg = harbor;
  const boat = cfg.boat;
  const totalPassengers = cfg.passengers.length;

  const state = {
    status: options.start ? 'playing' : 'ready',
    t: 0,
    x: boat.start.x,
    z: boat.start.z,
    heading: degToRad(boat.start.headingDeg || 0),
    speed: 0,
    onboard: 0,
    delivered: 0,
    picked: cfg.passengers.map(() => false),
    penalty: 0,
    collisions: 0,
    cooldown: 0,
    eventSeq: 0,
    events: [],
  };

  const input = { throttle: 0, turn: 0, brake: false };

  function remaining() {
    return Math.max(0, cfg.timeLimitSec - state.t - state.penalty);
  }

  function start() {
    if (state.status === 'ready') {
      state.status = 'playing';
      record('start');
    }
  }

  function record(type, extra = {}) {
    state.eventSeq += 1;
    state.events.push({ seq: state.eventSeq, t: Number(state.t.toFixed(3)), type, ...extra });
    if (state.events.length > 96) state.events.shift();
  }

  function resolveAABB(rect) {
    const r = boat.hullRadius;
    const minX = rect.x - rect.w / 2 - r;
    const maxX = rect.x + rect.w / 2 + r;
    const minZ = rect.z - rect.d / 2 - r;
    const maxZ = rect.z + rect.d / 2 + r;
    if (state.x < minX || state.x > maxX || state.z < minZ || state.z > maxZ) return false;

    const dl = state.x - minX;
    const dr = maxX - state.x;
    const dn = state.z - minZ;
    const df = maxZ - state.z;
    const m = Math.min(dl, dr, dn, df);
    if (m === dl) state.x = minX;
    else if (m === dr) state.x = maxX;
    else if (m === dn) state.z = minZ;
    else state.z = maxZ;
    return true;
  }

  function collide() {
    let hit = false;
    for (const rect of cfg.quays) {
      if (resolveAABB(rect)) hit = true;
    }
    for (const rect of cfg.piers) {
      if (resolveAABB(rect)) hit = true;
    }
    for (const rock of cfg.rocks) {
      const dx = state.x - rock.x;
      const dz = state.z - rock.z;
      const dist = Math.hypot(dx, dz);
      const min = rock.r + boat.hullRadius;
      if (dist < min) {
        const nx = dist > 1e-6 ? dx / dist : 1;
        const nz = dist > 1e-6 ? dz / dist : 0;
        state.x = rock.x + nx * min;
        state.z = rock.z + nz * min;
        hit = true;
      }
    }
    const worldRadius = cfg.world?.radius ?? 30;
    const radius = Math.hypot(state.x, state.z);
    if (radius > worldRadius) {
      state.x *= worldRadius / radius;
      state.z *= worldRadius / radius;
      hit = true;
    }
    return hit;
  }

  function applyCollision() {
    const cc = cfg.collision;
    if (state.cooldown > 0) return;
    state.collisions += 1;
    state.penalty += cc.penaltySec;
    state.speed *= cc.speedFactor;
    state.cooldown = cc.cooldownSec;
    record('collision', { collisions: state.collisions, penalty: cc.penaltySec });
  }

  function step() {
    if (state.status !== 'playing') return;

    const dt = DT;
    if (state.cooldown > 0) {
      state.cooldown = Math.max(0, state.cooldown - dt);
    }

    // 油门 / 倒车 / 阻力
    let accel = 0;
    if (input.throttle > 0) accel = boat.accel * Math.min(1, input.throttle);
    else if (input.throttle < 0) accel = -boat.reverseAccel * Math.min(1, -input.throttle);
    state.speed += accel * dt;
    const drag =
      boat.dragLinear * state.speed +
      boat.dragQuadratic * state.speed * Math.abs(state.speed);
    state.speed -= drag * dt;
    if (input.brake) state.speed *= Math.exp(-boat.brakeDrag * dt);
    state.speed = Math.max(-boat.maxReverse, Math.min(boat.maxForward, state.speed));
    if (Math.abs(state.speed) < 0.002 && accel === 0) state.speed = 0;

    // 转向：低速可小幅原地转，高速转向更灵敏；倒车时舵向反转
    const speedFactor = Math.min(1, Math.abs(state.speed) / boat.turnFullSpeed);
    const turnRate =
      degToRad(boat.turnRateDeg) *
      (boat.minTurnFactor + (1 - boat.minTurnFactor) * speedFactor);
    const steerDir = state.speed < -0.05 ? -1 : 1;
    state.heading = wrapAngle(state.heading + input.turn * turnRate * steerDir * dt);

    // 水流与前进
    // 约定：heading 增大 = 向右转（面向 +z 时屏幕右侧为 -x，符合 Three.js 右手系）。
    const fx = -Math.sin(state.heading);
    const fz = Math.cos(state.heading);
    state.x += (fx * state.speed + (cfg.current?.x ?? 0)) * dt;
    state.z += (fz * state.speed + (cfg.current?.z ?? 0)) * dt;

    // 碰撞与碰撞处理
    if (collide()) applyCollision();

    // 接人：靠近 + 减速
    for (let i = 0; i < cfg.passengers.length; i += 1) {
      if (state.picked[i]) continue;
      const p = cfg.passengers[i];
      const dist = Math.hypot(state.x - p.x, state.z - p.z);
      if (dist <= cfg.pickup.radius && Math.abs(state.speed) <= cfg.pickup.maxSpeed) {
        state.picked[i] = true;
        state.onboard += 1;
        record('pickup', { id: p.id, name: p.name });
      }
    }

    // 靠泊：船上有人 + 码头半径内 + 减速
    const dock = cfg.dock;
    if (
      state.onboard > 0 &&
      Math.hypot(state.x - dock.x, state.z - dock.z) <= dock.radius &&
      Math.abs(state.speed) <= dock.maxSpeed
    ) {
      const count = state.onboard;
      state.delivered += count;
      state.onboard = 0;
      record('delivery', { count, delivered: state.delivered });
    }

    // 计时与终局判定
    state.t += dt;
    if (state.delivered >= totalPassengers) {
      state.status = 'won';
      record('won', { delivered: state.delivered });
    } else if (cfg.timeLimitSec - state.t - state.penalty <= 0) {
      state.status = 'lost';
      record('lost', { delivered: state.delivered });
    }
  }

  function stepFrames(frames) {
    for (let i = 0; i < frames; i += 1) step();
    return state;
  }

  function hash() {
    const values = [
      state.t,
      state.x,
      state.z,
      state.heading,
      state.speed,
      state.delivered,
      state.onboard,
      state.penalty,
      state.collisions,
    ];
    const text = `${values.map((v) => Number(v).toFixed(4)).join('|')}|${state.status}`;
    let h = FNV_OFFSET;
    for (let i = 0; i < text.length; i += 1) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, FNV_PRIME);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  return {
    config: cfg,
    state,
    input,
    start,
    step,
    stepFrames,
    remaining,
    hash,
  };
}
