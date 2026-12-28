// 无头浏览器冒烟 + 截图：npm run capture
// 需要本机安装 Chrome / Edge；Node >= 22（使用内置 WebSocket 与 fetch）。
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const docsDir = path.join(root, 'docs');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const chromeCandidates = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);
const chromePath = chromeCandidates.find((candidate) => fs.existsSync(candidate));
if (!chromePath) {
  console.error('找不到 Chrome/Edge。请设置 CHROME_PATH 后重试。');
  process.exit(1);
}

async function waitForFile(file, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (fs.existsSync(file)) return true;
    await delay(100);
  }
  return false;
}

function safeKill(child) {
  if (!child || child.killed) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      child.kill('SIGKILL');
    }
  } catch {
    /* 忽略已退出的进程 */
  }
}

async function main() {
  await fsp.mkdir(docsDir, { recursive: true });

  // 1) 本地静态服务器（随机端口）
  const server = spawn(process.execPath, ['scripts/serve.mjs'], {
    cwd: root,
    env: { ...process.env, PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverOut = '';
  const serverPort = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('本地服务器 10 秒内未启动')), 10000);
    server.stdout.on('data', (chunk) => {
      serverOut += String(chunk);
      const match = serverOut.match(/http:\/\/127\.0\.0\.1:(\d+)\//);
      if (match) {
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    });
    server.stderr.on('data', () => {});
    server.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`本地服务器提前退出：${code}`));
    });
  });
  const origin = `http://127.0.0.1:${serverPort}`;

  // 2) 无头 Chrome（远程调试端口随机）
  const userDataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'lantern-harbor-'));
  const chrome = spawn(
    chromePath,
    [
      '--headless=new',
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--disable-features=Translate,MediaRouter',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      '--window-size=1440,900',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  let chromeErr = '';
  chrome.stderr.on('data', (chunk) => {
    chromeErr += String(chunk);
  });

  const portFile = path.join(userDataDir, 'DevToolsActivePort');
  if (!(await waitForFile(portFile, 20000))) {
    safeKill(chrome);
    safeKill(server);
    throw new Error(`Chrome 远程调试端口未就绪。\n${chromeErr.slice(-800)}`);
  }
  const debugPort = Number((await fsp.readFile(portFile, 'utf8')).split(/\r?\n/)[0]);
  const target = await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, {
    method: 'PUT',
  }).then((response) => response.json());

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('CDP WebSocket 连接失败')), { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  const consoleErrors = [];
  const pageErrors = [];
  const requests = [];
  const failedResponses = [];

  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id) {
      const item = pending.get(message.id);
      if (!item) return;
      pending.delete(message.id);
      if (message.error) item.reject(new Error(`${message.error.message} (${message.error.code})`));
      else item.resolve(message.result);
      return;
    }
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      consoleErrors.push(
        message.params.args
          .map((arg) => arg.value ?? arg.description ?? arg.type ?? '')
          .join(' ')
          .slice(0, 500),
      );
    }
    if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params.exceptionDetails;
      pageErrors.push(
        (details?.exception?.description ?? details?.text ?? 'unknown exception').slice(0, 500),
      );
    }
    if (message.method === 'Network.requestWillBeSent') {
      requests.push(message.params.request.url);
    }
    if (message.method === 'Network.responseReceived' && message.params.response.status >= 400) {
      failedResponses.push({
        status: message.params.response.status,
        url: message.params.response.url,
      });
    }
    if (message.method === 'Network.loadingFailed') {
      failedResponses.push({
        error: message.params.errorText,
        url: requests[requests.length - 1] ?? '',
      });
    }
  });

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId;
      nextId += 1;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const evaluate = async (expression, awaitPromise = false) => {
    const result = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise,
    });
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'eval failed',
      );
    }
    return result.result?.value;
  };

  const waitReady = async (timeoutMs = 20000) => {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const ready = await evaluate('Boolean(window.__harbor && window.__harbor.ready)');
      if (ready) return;
      const error = await evaluate('window.__harbor && window.__harbor.error ? window.__harbor.error : null');
      if (error) throw new Error(`页面启动失败：${error}`);
      await delay(150);
    }
    throw new Error('页面 20 秒内未就绪');
  };

  const setViewport = (width, height, deviceScaleFactor = 1, mobile = false) =>
    send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile });

  const navigate = async (url) => {
    await send('Page.navigate', { url });
    await waitReady();
  };

  const screenshot = async (name) => {
    const result = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    await fsp.writeFile(path.join(docsDir, name), Buffer.from(result.data, 'base64'));
    return name;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  const version = await send('Browser.getVersion');

  const checks = {};

  // 桌面：可玩画面 + 确定性脚本
  await setViewport(1440, 900, 1, false);
  await navigate(`${origin}/?manual=1&autoplay=1`);
  await delay(400);
  await evaluate(`window.__harbor.setCamera({ yaw: 0.36, pitch: 0.22, dist: 25 })`);
  checks.desktopInfo = await evaluate('window.__harbor.getInfo()');
  checks.projections = await evaluate(`(() => {
    const h = window.__harbor;
    return {
      moon: h.project(-5.6, 47.6, 275.8),
      lighthouseLamp: h.project(23, 8, 30),
      dock: h.project(0, 1.2, 25),
      westPier: h.project(-25.1, 2, -6),
      eastPier: h.project(25.1, 2, -10),
      southPier: h.project(12, 2, -24.9),
      boat: h.project(h.sim.state.x, 1, h.sim.state.z),
      camera: h.getCamera(),
    };
  })()`);
  await screenshot('preview-desktop.png');

  checks.drive = await evaluate(`(() => {
    const h = window.__harbor;
    h.start();
    h.setInput({ throttle: 1, turn: 0, brake: false });
    h.step(210);
    h.setInput({ throttle: 1, turn: 0.25, brake: false });
    h.step(60);
    h.setInput({ throttle: 0.3, turn: 0, brake: false });
    h.step(60);
    h.step(0);
    return { state: h.getState(), info: h.getInfo() };
  })()`);
  await screenshot('preview-gameplay.png');

  checks.determinism = await evaluate(`(() => {
    const h = window.__harbor;
    const run = () => {
      h.start();
      h.setInput({ throttle: 1, turn: 0, brake: false });
      h.step(240);
      h.setInput({ throttle: 1, turn: 0.35, brake: false });
      h.step(240);
      h.setInput({ throttle: 0, turn: -0.2, brake: true });
      h.step(120);
      return h.getState();
    };
    const a = run();
    const b = run();
    return { sameHash: a.hash === b.hash, a, b };
  })()`);

  checks.route = await evaluate(`(() => {
    const h = window.__harbor;
    const wrap = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
    const drive = (target, cruise = 4.8) => {
      const s = h.sim.state;
      const dx = target.x - s.x; const dz = target.z - s.z;
      const dist = Math.hypot(dx, dz);
      const err = wrap(Math.atan2(-dx, dz) - s.heading);
      h.sim.input.turn = Math.max(-1, Math.min(1, err * 2.4));
      let targetSpeed = Math.max(0, Math.min(cruise, (dist - 1.8) * 0.55));
      if (Math.abs(err) > 0.45) targetSpeed = Math.min(targetSpeed, 1.6);
      if (Math.abs(err) > 1.2) targetSpeed = Math.min(targetSpeed, 0.8);
      h.sim.input.throttle = s.speed < targetSpeed - 0.15 ? 1 : 0;
      h.sim.input.brake = s.speed > targetSpeed + 0.9;
    };
    const runLeg = (target, done, maxTicks = 2400) => {
      for (let i = 0; i < maxTicks; i += 1) {
        drive(target);
        h.sim.step();
        if (done()) return i + 1;
      }
      return -1;
    };
    h.start();
    const legs = [
      { name: 'pier-3', target: { x: 11.9, z: -22.3 }, done: () => h.sim.state.picked[4] && h.sim.state.picked[5] },
      { name: 'pier-1', target: { x: -22.6, z: -6.0 }, done: () => h.sim.state.picked[0] && h.sim.state.picked[1] },
      { name: 'pier-2', target: { x: 22.6, z: -10.0 }, done: () => h.sim.state.picked[2] && h.sim.state.picked[3] },
      { name: 'lighthouse-dock', target: { x: 0, z: 22.2 }, done: () => h.sim.state.status === 'won' },
    ];
    const legsResult = legs.map((leg) => ({ name: leg.name, ticks: runLeg(leg.target, leg.done) }));
    h.step(0);
    return { legs: legsResult, state: h.getState(), won: h.sim.state.status === 'won' };
  })()`);
  await delay(300);
  await screenshot('preview-win.png');

  // 移动端：开始遮罩 + 游戏 HUD（触屏控件）
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await setViewport(390, 844, 2, true);
  await navigate(`${origin}/?manual=1`);
  await delay(500);
  checks.mobileStart = await evaluate(`(() => {
    const card = document.querySelector('#overlay-start .card');
    const rect = card.getBoundingClientRect();
    const overlay = document.getElementById('overlay-start');
    return {
      innerWidth,
      innerHeight,
      docScrollWidth: document.documentElement.scrollWidth,
      overlayScrollHeight: overlay.scrollHeight,
      overlayClientHeight: overlay.clientHeight,
      cardLeft: Math.round(rect.left),
      cardRight: Math.round(rect.right),
      cardTop: Math.round(rect.top),
      cardBottom: Math.round(rect.bottom),
      horizontalOverflow: document.documentElement.scrollWidth > innerWidth,
    };
  })()`);
  await screenshot('preview-mobile-start.png');
  await evaluate(`document.getElementById('start-button').click()`);
  await delay(400);
  await evaluate(`(() => { const h = window.__harbor; h.setInput({ throttle: 1, turn: 0, brake: false }); h.step(180); return h.getState(); })()`);
  checks.mobilePlay = await evaluate(`(() => ({
    innerWidth,
    innerHeight,
    docScrollWidth: document.documentElement.scrollWidth,
    horizontalOverflow: document.documentElement.scrollWidth > innerWidth,
    touchVisible: getComputedStyle(document.getElementById('touch-controls')).display !== 'none',
    state: window.__harbor.getState(),
  }))()`);
  await screenshot('preview-mobile-play.png');

  // 汇总
  const externalRequests = requests.filter(
    (url) => !url.startsWith(origin) && !url.startsWith('data:') && !url.startsWith('about:'),
  );
  checks.requests = requests;
  checks.externalRequests = externalRequests;
  checks.consoleErrors = consoleErrors;
  checks.pageErrors = pageErrors;
  checks.failedResponses = failedResponses;
  checks.webgl2 = Boolean(checks.desktopInfo?.webgl2);
  checks.drawCalls = checks.desktopInfo?.calls ?? 0;
  checks.triangles = checks.desktopInfo?.triangles ?? 0;
  checks.deterministic = Boolean(checks.determinism?.sameHash);

  const passed =
    checks.webgl2 &&
    checks.drawCalls > 0 &&
    checks.triangles > 0 &&
    checks.deterministic &&
    Boolean(checks.route?.won) &&
    externalRequests.length === 0 &&
    failedResponses.length === 0 &&
    consoleErrors.length === 0 &&
    pageErrors.length === 0 &&
    !checks.mobileStart.horizontalOverflow &&
    !checks.mobilePlay.horizontalOverflow;

  const report = {
    order: 12941,
    prototype: 'lantern-harbor 0.1.0-bid-preview',
    capturedAt: new Date().toISOString(),
    node: process.version,
    chrome: version.product,
    origin,
    passed,
    checks: {
      webgl2: checks.webgl2,
      drawCalls: checks.drawCalls,
      triangles: checks.triangles,
      deterministic: checks.deterministic,
      externalRequests,
      consoleErrors,
      pageErrors,
      failedResponses,
      desktopInfo: checks.desktopInfo,
      projections: checks.projections,
      drive: checks.drive,
      determinism: checks.determinism,
      route: checks.route,
      mobileStart: checks.mobileStart,
      mobilePlay: checks.mobilePlay,
      requests,
    },
    screenshots: [
      'docs/preview-desktop.png',
      'docs/preview-gameplay.png',
      'docs/preview-win.png',
      'docs/preview-mobile-start.png',
      'docs/preview-mobile-play.png',
    ],
  };
  await fsp.writeFile(path.join(docsDir, 'browser-smoke.json'), `${JSON.stringify(report, null, 2)}\n`);

  console.log(JSON.stringify({
    passed,
    chrome: version.product,
    webgl2: checks.webgl2,
    drawCalls: checks.drawCalls,
    triangles: checks.triangles,
    deterministic: checks.deterministic,
    fullRouteWon: Boolean(checks.route?.won),
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
    externalRequests: externalRequests.length,
    failedResponses: failedResponses.length,
    mobileOverflow: checks.mobileStart.horizontalOverflow || checks.mobilePlay.horizontalOverflow,
  }, null, 2));

  ws.close();
  safeKill(chrome);
  safeKill(server);
  await delay(300);
  await fsp.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  if (!passed) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error?.stack ?? error);
  process.exitCode = 1;
});
