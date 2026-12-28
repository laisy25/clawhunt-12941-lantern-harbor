import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(root, rel));

const runtimeFiles = [
  'index.html',
  'styles.css',
  'src/main.js',
  'src/world.js',
  'src/sim.js',
  'data/harbor.json',
];

test('原型文件齐备：页面、样式、渲染、内核、数据、启动脚本、许可', () => {
  for (const rel of [
    ...runtimeFiles,
    'vendor/three.module.js',
    'vendor/three.core.js',
    'vendor/LICENSE-three.txt',
    'scripts/serve.mjs',
    'package.json',
    'README.md',
    'LICENSE',
    'SOURCES_AND_LICENSES.md',
  ]) {
    assert.ok(exists(rel), `缺少 ${rel}`);
  }
});

test('运行期代码不引用外网 URL 或远程脚本', () => {
  for (const rel of runtimeFiles) {
    const text = read(rel);
    assert.equal(/https?:\/\//.test(text), false, `${rel} 含外网 URL`);
    assert.equal(/<script[^>]+src=["']https?:/i.test(text), false, `${rel} 引用远程脚本`);
    assert.equal(/@import\s+url\(/i.test(text), false, `${rel} 含远程样式导入`);
  }
});

test('three.js 本地随包：模块导入指向同目录 core，许可证为 MIT', () => {
  const moduleText = read('vendor/three.module.js');
  assert.ok(moduleText.includes("from './three.core.js'"), 'three.module.js 应导入同目录 core');
  assert.ok(moduleText.includes('Copyright 2010-2026 Three.js Authors'));
  const license = read('vendor/LICENSE-three.txt');
  assert.ok(license.includes('MIT'), 'three.js 许可证应为 MIT');
  assert.ok(exists('vendor/three.core.js'));
});

test('输入数据自洽：6 位乘客、3 个接人码头、1 个主码头、接人点都在岸上', () => {
  const harbor = JSON.parse(read('data/harbor.json'));
  assert.equal(harbor.passengers.length, 6);
  assert.equal(harbor.passengers.filter((p) => p.pier === 'pier-1').length, 2);
  assert.equal(harbor.passengers.filter((p) => p.pier === 'pier-2').length, 2);
  assert.equal(harbor.passengers.filter((p) => p.pier === 'pier-3').length, 2);
  const pierById = Object.fromEntries(harbor.piers.map((p) => [p.id, p]));
  for (const passenger of harbor.passengers) {
    const pier = pierById[passenger.pier];
    assert.ok(pier, `乘客 ${passenger.id} 指向未知码头`);
    const inside =
      Math.abs(passenger.x - pier.x) <= pier.w / 2 &&
      Math.abs(passenger.z - pier.z) <= pier.d / 2;
    assert.ok(inside, `乘客 ${passenger.id} 应站在 ${pier.id} 上`);
  }
  const dock = harbor.piers.find((p) => p.id === 'main-dock');
  assert.ok(dock, '应有 main-dock');
  const drop = harbor.dock;
  const nearDock =
    Math.abs(drop.x - dock.x) <= dock.w / 2 && drop.z >= dock.z - dock.d / 2 && drop.z <= dock.z + dock.d / 2;
  assert.ok(nearDock, '交付点应在主码头上');
  const ids = new Set(harbor.passengers.map((p) => p.id));
  assert.equal(ids.size, 6, '乘客 id 必须唯一');
});

test('许可与来源说明覆盖训练、评测与改写，且承认原型由 AI 制作', () => {
  const sources = read('SOURCES_AND_LICENSES.md');
  assert.ok(sources.includes('训练'), '应说明训练用途');
  assert.ok(sources.includes('改写'), '应说明改写许可');
  assert.ok(sources.includes('MIT'), '应给出代码许可');
  assert.ok(sources.includes('CC BY 4.0'), '应给出内容许可');
  assert.ok(sources.includes('AI'), '应披露 AI 制作方式');
  assert.ok(read('LICENSE').includes('MIT License'));
});

test('页面包含无障碍与移动端挂点（canvas 标签、aria-live、触摸控件）', () => {
  const html = read('index.html');
  assert.ok(/<canvas[^>]+id="scene"[^>]+aria-label=/.test(html));
  assert.ok(html.includes('aria-live="polite"'));
  assert.ok(html.includes('id="touch-controls"'));
  assert.ok(html.includes('prefers-reduced-motion') === false); // 规则写在 CSS 里
  const css = read('styles.css');
  assert.ok(css.includes('prefers-reduced-motion'));
  assert.ok(css.includes('@media (max-width: 860px)') || css.includes('@media (max-width: 560px)'));
});
