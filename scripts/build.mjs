// 把 st-plugin-kit 与 src/app 合并为酒馆可直接加载的 index.js / style.css
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const kitJs = [
  'st-plugin-kit/js/dom.js',
  'st-plugin-kit/js/theme.js',
  'st-plugin-kit/js/overlay.js',
  'st-plugin-kit/js/floating-ball.js',
  'st-plugin-kit/js/wand.js',
  'st-plugin-kit/js/settings-drawer.js',
  'st-plugin-kit/js/history.js',
  'st-plugin-kit/js/chat-bridge.js',
];
const banner = '/* 本文件由 scripts/build.mjs 生成：st-plugin-kit + src/app.js，请勿直接编辑 */\n';
fs.writeFileSync(path.join(root, 'index.js'), `${banner}${kitJs.map((f) => `/* ---- ${f} ---- */\n${read(f)}\n`).join('')}\n/* ---- src/app.js ---- */\n${read('src/app.js')}`, 'utf8');
fs.writeFileSync(path.join(root, 'style.css'), `${banner}/* ---- st-plugin-kit/css/kit.css ---- */\n${read('st-plugin-kit/css/kit.css')}\n/* ---- src/app.css ---- */\n${read('src/app.css')}`, 'utf8');
console.log('built index.js + style.css');
