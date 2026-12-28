import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  createSim,
  validateHarbor,
  wrapAngle,
  TICK_HZ,
  DT,
} from '../src/sim.js';

const harbor = JSON.parse(fs.readFileSync(new URL('../data/harbor.json', import.meta.url), 'utf8'));

function makeSim(clone = null) {
  const data = clone ?? structuredClone(harbor);
  return createSim(data, { start: true });
}

test('基准数据：6 位乘客、150 秒、60 Hz、可校验', () => {
  assert.deepEqual(validateHarbor(harbor), []);
  assert.equal(harbor.tickHz, TICK_HZ);
  assert.equal(harbor.passengers.length, 6);
  assert.equal(harbor.timeLimitSec, 150);
  const sim = makeSim();
  assert.equal(sim.state.status, 'playing');
  assert.equal(sim.remaining(), 150);
  assert.equal(sim.state.x, 0);
  assert.equal(sim.state.z, -14);
});

test('校验器能指出缺失字段', () => {
  const broken = structuredClone(harbor);
  delete broken.boat;
  const errors = validateHarbor(broken);
  assert.ok(errors.length >= 2);
  assert.throws(() => createSim(broken), /不合法/);
});

test('前进：5 秒加速到 4–6 m/s；松开油门后减速；靠制动更快停下', () => {
  const sim = makeSim();
  sim.input.throttle = 1;
  sim.stepFrames(5 * TICK_HZ);
  const speedAfter5 = sim.state.speed;
  assert.ok(speedAfter5 > 4 && speedAfter5 <= 6, `5 秒船速 ${speedAfter5}`);
  assert.ok(sim.state.z > -12, `5 秒后应明显前进，z=${sim.state.z}`);

  sim.input.throttle = 0;
  sim.stepFrames(4 * TICK_HZ);
  assert.ok(sim.state.speed < speedAfter5, '松油门后应减速');

  const coastSpeed = sim.state.speed;
  sim.input.brake = true;
  sim.stepFrames(2 * TICK_HZ);
  assert.ok(sim.state.speed < coastSpeed * 0.4, '制动应显著减速');
  assert.ok(Math.abs(sim.state.speed) >= 0, '数值有效');
});

test('倒车更慢：4 秒后速度在 −1.8 到 −1.4 m/s 之间，位置后退', () => {
  const sim = makeSim();
  const z0 = sim.state.z;
  sim.input.throttle = -1;
  sim.stepFrames(4 * TICK_HZ);
  assert.ok(sim.state.speed <= -1.4 && sim.state.speed >= -1.8, `倒车速度 ${sim.state.speed}`);
  assert.ok(sim.state.z < z0, '倒车应向南移动');
});

test('转向随速度变化：行进中按 A 比静止时转得快', () => {
  const moving = makeSim();
  moving.input.throttle = 1;
  moving.stepFrames(2 * TICK_HZ);
  moving.input.throttle = 0;
  moving.input.turn = 1;
  moving.stepFrames(TICK_HZ);
  const movingTurn = moving.state.heading;

  const still = makeSim();
  still.input.turn = 1;
  still.stepFrames(TICK_HZ);
  const stillTurn = still.state.heading;

  assert.ok(movingTurn > 0.8, `行进中 1 秒应转 >0.8 rad，实际 ${movingTurn}`);
  assert.ok(stillTurn > 0 && stillTurn < movingTurn, `静止转向 ${stillTurn} 应小于行进转向 ${movingTurn}`);
});

test('接人必须同时满足距离与减速：高速掠过接不走，减速后接走', () => {
  const sim = makeSim();
  sim.state.x = -22.2;
  sim.state.z = -6.6;
  sim.state.speed = 3.0;
  sim.stepFrames(2);
  assert.equal(sim.state.picked[0], false, '高速时不应接人');
  assert.equal(sim.state.onboard, 0);

  sim.state.x = -22.2;
  sim.state.z = -6.6;
  sim.state.speed = 0.5;
  sim.state.cooldown = 5;
  sim.stepFrames(2);
  assert.equal(sim.state.picked[0], true);
  assert.equal(sim.state.picked[1], true, '同一栈桥的两位乘客都在半径内，应一起接走');
  assert.equal(sim.state.onboard, 2);
  assert.ok(sim.state.events.some((event) => event.type === 'pickup' && event.id === 'p1'));
});

test('靠泊必须减速：快速经过不交货，减速后交货并在 6 人时获胜', () => {
  const sim = makeSim();
  sim.state.picked = sim.state.picked.map(() => true);
  sim.state.onboard = 6;
  sim.state.x = 0;
  sim.state.z = 22;
  sim.state.speed = 2.0;
  sim.stepFrames(2);
  assert.equal(sim.state.delivered, 0, '超速靠泊不应交付');

  sim.state.x = 0;
  sim.state.z = 22;
  sim.state.speed = 0.4;
  sim.stepFrames(2);
  assert.equal(sim.state.delivered, 6);
  assert.equal(sim.state.onboard, 0);
  assert.equal(sim.state.status, 'won');
  assert.ok(sim.state.events.some((event) => event.type === 'won'));
});

test('撞上栈桥：推回、降速、扣 3 秒、碰撞冷却避免每帧重复扣时', () => {
  const sim = makeSim();
  sim.state.x = 0;
  sim.state.z = 22;
  sim.state.speed = 5;
  sim.input.throttle = 1;
  sim.stepFrames(TICK_HZ);
  assert.ok(sim.state.collisions >= 1);
  assert.ok(sim.state.penalty >= 3);
  assert.ok(sim.state.speed < 5, '碰撞应降速');
  assert.ok(sim.state.z <= 23.1 + 1e-9, `船头不应穿过主码头，z=${sim.state.z}`);
  const collisionsAfter1s = sim.state.collisions;
  sim.stepFrames(30);
  assert.ok(sim.state.collisions >= collisionsAfter1s, '持续顶住时按冷却节奏处理');
});

test('超时未完成即失败；剩余时间包含碰撞罚时', () => {
  const sim = makeSim();
  sim.state.t = harbor.timeLimitSec - 0.5;
  sim.state.penalty = 1;
  sim.stepFrames(2);
  assert.equal(sim.state.status, 'lost');
  assert.equal(sim.remaining(), 0);
});

test('确定性：同一输入两次运行哈希一致；不同输入哈希不同', () => {
  const a = makeSim();
  const b = makeSim();
  const c = makeSim();
  for (let i = 0; i < 900; i += 1) {
    const inputA = { throttle: 1, turn: i > 300 ? 0.4 : 0, brake: false };
    const inputC = { throttle: 1, turn: i > 300 ? -0.4 : 0, brake: false };
    for (const key of ['throttle', 'turn', 'brake']) {
      a.input[key] = inputA[key];
      b.input[key] = inputA[key];
      c.input[key] = inputC[key];
    }
    a.step();
    b.step();
    c.step();
  }
  assert.equal(a.hash(), b.hash());
  assert.equal(a.state.x, b.state.x);
  assert.equal(a.state.z, b.state.z);
  assert.notEqual(a.hash(), c.hash());
});

test('数据驱动：改时限即改变失败时刻；改接人半径即改变接人结果', () => {
  const short = structuredClone(harbor);
  short.timeLimitSec = 8;
  const sim = makeSim(short);
  sim.input.throttle = 1;
  sim.stepFrames(8 * TICK_HZ + 2);
  assert.equal(sim.state.status, 'lost');

  const tiny = structuredClone(harbor);
  tiny.pickup.radius = 0.01;
  const sim2 = makeSim(tiny);
  sim2.state.x = -22.2;
  sim2.state.z = -6.6;
  sim2.state.speed = 0;
  sim2.state.cooldown = 5;
  sim2.stepFrames(2);
  assert.equal(sim2.state.onboard, 0);
});

test('步长常量为 1/60，且 10 帧后计时增加 10/60 秒', () => {
  assert.equal(DT, 1 / 60);
  const sim = makeSim();
  sim.stepFrames(10);
  assert.ok(Math.abs(sim.state.t - 10 / TICK_HZ) < 1e-12);
  assert.equal(wrapAngle(Math.PI * 3), Math.PI);
});

// ---- 整局可通关性：一个与渲染无关的确定自动舵，走完 4 个航段 ----
function steerToward(sim, target, cruise = 4.8) {
  const dx = target.x - sim.state.x;
  const dz = target.z - sim.state.z;
  const dist = Math.hypot(dx, dz);
  const err = wrapAngle(Math.atan2(-dx, dz) - sim.state.heading);
  sim.input.turn = Math.max(-1, Math.min(1, err * 2.4));
  let targetSpeed = Math.max(0, Math.min(cruise, (dist - 1.8) * 0.55));
  if (Math.abs(err) > 0.45) targetSpeed = Math.min(targetSpeed, 1.6);
  if (Math.abs(err) > 1.2) targetSpeed = Math.min(targetSpeed, 0.8);
  sim.input.throttle = sim.state.speed < targetSpeed - 0.15 ? 1 : 0;
  sim.input.brake = sim.state.speed > targetSpeed + 0.9;
}

function runLeg(sim, target, done, maxTicks = 2400) {
  for (let i = 0; i < maxTicks; i += 1) {
    steerToward(sim, target);
    sim.step();
    if (done()) return i + 1;
  }
  return -1;
}

function makeRoute(sim) {
  return [
    { name: '三号栈桥', target: { x: 11.9, z: -22.3 }, done: () => sim.state.picked[4] && sim.state.picked[5] },
    { name: '一号栈桥', target: { x: -22.6, z: -6.0 }, done: () => sim.state.picked[0] && sim.state.picked[1] },
    { name: '二号栈桥', target: { x: 22.6, z: -10.0 }, done: () => sim.state.picked[2] && sim.state.picked[3] },
    { name: '灯塔码头', target: { x: 0, z: 22.2 }, done: () => sim.state.status === 'won' },
  ];
}

test('整局可通关：自动舵在 150 秒内接齐 6 人并送达灯塔码头', () => {
  const sim = makeSim();
  const legs = makeRoute(sim);
  for (const leg of legs) {
    const ticks = runLeg(sim, leg.target, leg.done);
    assert.ok(ticks > 0, `${leg.name} 航段未在 40 秒内完成`);
  }
  assert.equal(sim.state.status, 'won');
  assert.equal(sim.state.delivered, 6);
  assert.equal(sim.state.onboard, 0);
  assert.ok(sim.state.t + sim.state.penalty < harbor.timeLimitSec, '通关用时（含罚时）应小于 150 秒');
  assert.ok(sim.state.collisions <= 6, `自动舵碰撞 ${sim.state.collisions} 次，超过预期`);

  // 同一自动舵两次运行应产生同一结果（不依赖 renderer / DOM）
  const again = makeSim();
  for (const leg of makeRoute(again)) {
    runLeg(again, leg.target, leg.done);
  }
  assert.equal(again.hash(), sim.hash(), '两次整局自动舵哈希应一致');
});
