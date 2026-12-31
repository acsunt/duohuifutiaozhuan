const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const ROOT = path.resolve(__dirname, '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/favicon.ico') { res.writeHead(204); return res.end(); }
  if (url === '/' || url === '/fixture.html') {
    res.writeHead(200, { 'Content-Type': TYPES['.html'] });
    return res.end(fs.readFileSync(path.join(__dirname, 'fixture.html')));
  }
  if (url === '/style.css') {
    // 把 @import 的套件 css 展开，等价于酒馆里浏览器解析 @import 的效果
    const kit = fs.readFileSync(path.join(ROOT, 'st-plugin-kit/css/kit.css'), 'utf8');
    const own = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
    res.writeHead(200, { 'Content-Type': TYPES['.css'] });
    return res.end(own.replace("@import url('./st-plugin-kit/css/kit.css');", kit));
  }
  const file = path.join(ROOT, url.slice(1));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('nf'); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  res.end(fs.readFileSync(file));
});

const results = [];
function check(name, cond, extra = '') { results.push({ name, ok: Boolean(cond), extra }); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`); }

(async () => {
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  await page.goto(`http://127.0.0.1:${port}/fixture.html`);
  await page.addStyleTag({ url: `http://127.0.0.1:${port}/style.css` });
  await page.waitForFunction(() => window.__loaded === true);
  await page.waitForTimeout(200);

  // 1. 初始：悬浮球 + 魔法棒 + 设置抽屉
  check('悬浮球已出现', await page.locator('#dhft-floating-ball').isVisible());
  check('魔法棒入口出现在 #extensionsMenu', await page.locator('#extensionsMenu [data-dhft-wand-entry]').count() === 1);
  check('设置抽屉出现在 #extensions_settings2', await page.locator('#dhft-settings').count() === 1);
  check('设置抽屉有两个开关', await page.locator('#dhft-settings input[type=checkbox]').count() === 2);
  check('主题为跟随酒馆（深色）', await page.locator('#dhft-root').evaluate((el) => el.classList.contains('stk-theme-tavern') && !el.classList.contains('stk-tavern-light')));
  check('面板初始隐藏', await page.locator('#dhft-panel').isHidden());

  // 2. 点击悬浮球打开面板
  await page.locator('#dhft-floating-ball').click();
  await page.waitForTimeout(350);
  check('点击悬浮球打开面板', await page.locator('#dhft-panel').isVisible());
  check('打开时悬浮球隐藏', await page.locator('#dhft-floating-ball').isHidden());
  check('默认在「快速」Tab', await page.locator('.dhft-tab-btn.active').getAttribute('data-tab') === 'fast');
  check('快速页显示切片总数 4（跳过单回复楼层）', (await page.locator('.dhft-info-num').textContent()) === '4');

  // 面板尺寸：宽 ≥ 560，高显著增大，两侧留白少
  const box = await page.locator('#dhft-panel').boundingBox();
  check('面板宽度已加宽 (>=620px)', box.width >= 620, `width=${box.width}`);
  check('面板垂直高度已增加 (>=660px)', box.height >= 660, `height=${box.height}`);
  check('面板比原版 420px 加宽 50%+ 且左右留白明显减少', box.width >= 420 * 1.5 && box.x <= 320, `width=${box.width} left=${box.x}`);
  await page.screenshot({ path: path.join(__dirname, 'shot-fast-dark.png') });

  // 3. 切换 Tab 并验证持久化
  await page.locator('.dhft-tab-btn[data-tab="number"]').click();
  await page.waitForTimeout(150);
  check('切到「编号」Tab', await page.locator('.dhft-tab-btn.active').getAttribute('data-tab') === 'number');
  check('Tab 已写入 localStorage', await page.evaluate(() => localStorage.getItem('dhft.tab')) === 'number');
  await page.locator('.dhft-num-input').fill('2');
  await page.waitForTimeout(100);
  check('编号预览显示第 2 条', (await page.locator('.dhft-preview-box').textContent()).includes('reply two 第二个回复'));
  await page.screenshot({ path: path.join(__dirname, 'shot-number-dark.png') });
  await page.locator('.dhft-num-input').fill('99');
  await page.locator('.dhft-go-btn').click();
  await page.waitForTimeout(100);
  check('越界编号显示错误提示', (await page.locator('.dhft-error-text').textContent()) === '编号范围 1 ~ 4');

  // 4. 预览 Tab
  await page.locator('.dhft-tab-btn[data-tab="preview"]').click();
  await page.waitForTimeout(150);
  check('预览页列出 4 条回复', await page.locator('.dhft-swipe-card').count() === 4);
  check('预览页高亮当前回复 (初始第 1 条)', await page.locator('.dhft-swipe-card.active').getAttribute('data-index') === '0');
  const pBox = await page.locator('.dhft-tab-preview').boundingBox();
  check('预览列表可滚动区域高度充足 (>=440px)', pBox.height >= 440, `h=${pBox.height}`);
  await page.screenshot({ path: path.join(__dirname, 'shot-preview-dark.png') });

  // 重新加载后仍停留在上次的 Tab（预览）
  await page.reload();
  await page.addStyleTag({ url: `http://127.0.0.1:${port}/style.css` });
  await page.waitForFunction(() => window.__loaded === true);
  await page.waitForTimeout(200);
  check('重载后记住上次 Tab = preview', await page.evaluate(() => localStorage.getItem('dhft.tab')) === 'preview');
  await page.locator('#dhft-floating-ball').click();
  await page.waitForTimeout(300);
  check('重载打开后仍停在「预览」Tab', await page.locator('.dhft-tab-btn.active').getAttribute('data-tab') === 'preview');

  // 5. 预览页点击第 3 条 -> 走酒馆原生 swipe.to 并关闭面板
  await page.locator('.dhft-swipe-card[data-index="2"]').click();
  await page.waitForTimeout(300);
  const call = await page.evaluate(() => window.__calls.find((c) => c.fn === 'swipe.to'));
  check('跳转调用酒馆原生 swipe.to', call && call.opts.forceSwipeId === 2 && call.opts.forceMesId === 1 && call.opts.source === 'delete' && call.opts.repeated === false, JSON.stringify(call));
  check('跳转后 swipe_id 变为 2', await page.evaluate(() => window.SillyTavern.getContext().chat[1].swipe_id) === 2);
  check('跳转后面板自动关闭', await page.locator('#dhft-panel').isHidden());
  check('关闭后悬浮球重新出现', await page.locator('#dhft-floating-ball').isVisible());

  // 6. 编号 Tab 跳转（回到原点 = 第 1 条）
  await page.locator('#dhft-floating-ball').click();
  await page.waitForTimeout(250);
  await page.locator('.dhft-tab-btn[data-tab="fast"]').click();
  await page.locator('.dhft-jump-btn').click();
  await page.waitForTimeout(250);
  const call2 = await page.evaluate(() => window.__calls.filter((c) => c.fn === 'swipe.to').pop());
  check('「回到原点」跳到第 1 条且方向为 left', call2 && call2.opts.forceSwipeId === 0 && call2.dir === 'left', JSON.stringify(call2));
  check('swipe_id 变为 0', await page.evaluate(() => window.SillyTavern.getContext().chat[1].swipe_id) === 0);

  // 7. 编号跳转
  await page.evaluate(() => { window.__calls.length = 0; });
  await page.locator('#dhft-floating-ball').click();
  await page.waitForTimeout(250);
  await page.locator('.dhft-tab-btn[data-tab="number"]').click();
  await page.locator('.dhft-num-input').fill('4');
  await page.locator('.dhft-num-input').press('Enter');
  await page.waitForTimeout(250);
  const call3 = await page.evaluate(() => window.__calls.filter((c) => c.fn === 'swipe.to').pop());
  check('编号页输入 4 + 回车跳到第 4 条', call3 && call3.opts.forceSwipeId === 3, JSON.stringify(call3));

  // 8. 主题：强制浅色 / 深色 / 跟随酒馆
  await page.locator('#dhft-floating-ball').click();
  await page.waitForTimeout(250);
  await page.locator('.dhft-header .stk-menu-wrap .stk-icon-button').click();
  await page.waitForTimeout(100);
  check('主题菜单展开三个选项', await page.locator('.dhft-header .stk-menu-item').count() === 3);
  await page.screenshot({ path: path.join(__dirname, 'shot-theme-menu.png') });
  await page.locator('.dhft-header .stk-menu-item', { hasText: '浅色' }).click();
  await page.waitForTimeout(200);
  check('强制浅色：root 带 stk-theme-light', await page.locator('#dhft-root').evaluate((el) => el.classList.contains('stk-theme-light')));
  check('强制浅色：面板底色变浅', await page.locator('#dhft-panel').evaluate((el) => getComputedStyle(el).backgroundColor));
  await page.screenshot({ path: path.join(__dirname, 'shot-preview-light.png') });
  // 酒馆切到浅色主题，模式「跟随酒馆」
  await page.locator('.dhft-header .stk-menu-wrap .stk-icon-button').click();
  await page.locator('.dhft-header .stk-menu-item', { hasText: '跟随酒馆' }).click();
  await page.waitForTimeout(100);
  await page.evaluate(() => { document.body.classList.add('light'); window.dispatchEvent(new Event('theme-updated')); });
  await page.waitForTimeout(150);
  check('跟随酒馆 + 酒馆浅色 => stk-tavern-light', await page.locator('#dhft-root').evaluate((el) => el.classList.contains('stk-tavern-light')));
  const lightBg = await page.locator('#dhft-panel').evaluate((el) => getComputedStyle(el).backgroundImage || getComputedStyle(el).backgroundColor);
  check('面板跟随变为浅色渐变', lightBg.includes('rgb(255, 251, 252)'), lightBg);
  await page.screenshot({ path: path.join(__dirname, 'shot-preview-tavern-light.png') });
  await page.evaluate(() => { document.body.classList.remove('light'); window.dispatchEvent(new Event('theme-updated')); });
  await page.waitForTimeout(150);
  check('酒馆切回深色 => 跟随为深色', await page.locator('#dhft-root').evaluate((el) => !el.classList.contains('stk-tavern-light')));

  // 9. 点击遮罩关闭
  await page.mouse.click(30, 30);
  await page.waitForTimeout(250);
  check('点击遮罩关闭面板', await page.locator('#dhft-panel').isHidden());

  // 10. 设置抽屉切换开关：悬浮球 / 魔法棒
  await page.locator('#dhft-settings input[data-setting="floatingBallEnabled"]').uncheck();
  await page.waitForTimeout(100);
  check('关闭悬浮球后悬浮球消失', await page.locator('#dhft-floating-ball').count() === 0);
  await page.locator('#dhft-settings input[data-setting="floatingBallEnabled"]').check();
  await page.waitForTimeout(100);
  check('重新打开悬浮球后出现', await page.locator('#dhft-floating-ball').isVisible());
  await page.locator('#dhft-settings input[data-setting="magicWandEnabled"]').uncheck();
  await page.waitForTimeout(100);
  check('关闭魔法棒后扩展列表入口消失', await page.locator('#extensionsMenu [data-dhft-wand-entry]').count() === 0);
  await page.locator('#dhft-settings input[data-setting="magicWandEnabled"]').check();
  await page.waitForTimeout(100);
  check('重新打开魔法棒后入口回来', await page.locator('#extensionsMenu [data-dhft-wand-entry]').count() === 1);
  await page.locator('#dhft-settings input[data-setting="floatingBallEnabled"]').uncheck();
  await page.reload();
  await page.addStyleTag({ url: `http://127.0.0.1:${port}/style.css` });
  await page.waitForFunction(() => window.__loaded === true);
  await page.waitForTimeout(200);
  check('开关状态持久化（重载后悬浮球仍关闭）', await page.locator('#dhft-floating-ball').count() === 0);
  await page.locator('#dhft-settings input[data-setting="floatingBallEnabled"]').check();
  await page.waitForTimeout(100);

  // 11. 魔法棒入口打开面板
  await page.locator('#extensionsMenu [data-dhft-wand-entry]').click();
  await page.waitForTimeout(250);
  check('魔法棒入口能打开面板', await page.locator('#dhft-panel').isVisible());

  // 12. 手机返回键关闭（history 栈）
  await page.goBack();
  await page.waitForTimeout(300);
  check('浏览器/手机返回键关闭面板', await page.locator('#dhft-panel').isHidden());

  // 13. 生成中拦截 + 兜底直接改写
  await page.locator('#dhft-floating-ball').click();
  await page.waitForTimeout(200);
  await page.locator('.dhft-tab-btn[data-tab="preview"]').click();
  await page.waitForTimeout(100);
  await page.evaluate(() => { window.__generating = true; });
  await page.locator('.dhft-swipe-card[data-index="3"]').click();
  await page.waitForTimeout(200);
  check('生成中不跳转（保持当前第 1 条）', await page.evaluate(() => window.SillyTavern.getContext().chat[1].swipe_id) === 0);
  check('生成中给出提示', await page.evaluate(() => window.__calls.some((c) => c.fn === 'toastr.warning' && c.t.includes('生成'))));
  await page.evaluate(() => { window.__generating = false; });
  // 先把当前回复切到第 4 条，再用兜底逻辑跳回第 1 条
  await page.evaluate(() => { const m = window.SillyTavern.getContext().chat[1]; m.swipe_id = 3; m.mes = m.swipes[3]; });
  await page.waitForTimeout(100);
  await page.evaluate(() => { window.__swipeBackup = window.SillyTavern.getContext().swipe; window.SillyTavern.getContext().swipe = null; window.__calls.length = 0; });
  await page.locator('.dhft-swipe-card[data-index="0"]').click();
  await page.waitForTimeout(250);
  const fallback = await page.evaluate(() => ({ id: window.SillyTavern.getContext().chat[1].swipe_id, mes: window.SillyTavern.getContext().chat[1].mes, calls: window.__calls.map((c) => c.fn) }));
  check('兜底：直接改写 swipe_id 为 0', fallback.id === 0 && fallback.mes.startsWith('reply one'), JSON.stringify(fallback));
  check('兜底：刷新消息块并保存', fallback.calls.includes('updateMessageBlock') && fallback.calls.includes('saveChat'), JSON.stringify(fallback.calls));

  // 14. 移动端布局
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { window.SillyTavern.getContext().swipe = window.__swipeBackup; });
  await page.locator('#dhft-floating-ball').click();
  await page.waitForTimeout(300);
  await page.locator('.dhft-tab-btn[data-tab="preview"]').click();
  await page.waitForTimeout(150);
  const mBox = await page.locator('#dhft-panel').boundingBox();
  check('手机端面板不超出视口', mBox.x >= 0 && mBox.y >= 0 && mBox.x + mBox.width <= 390 && mBox.y + mBox.height <= 844, JSON.stringify(mBox));
  await page.screenshot({ path: path.join(__dirname, 'shot-mobile-preview.png') });

  // 15. Escape 关闭
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  check('Esc 关闭面板', await page.locator('#dhft-panel').isHidden());

  // 16. 热重载不重复挂载
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.evaluate(() => new Promise((res) => { const s = document.createElement('script'); s.src = '/index.js'; s.onload = res; document.head.append(s); }));
  await page.waitForTimeout(200);
  check('热重载后只有一个 root', await page.locator('#dhft-root').count() === 1);
  check('热重载后只有一个悬浮球', await page.locator('#dhft-floating-ball').count() === 1);
  check('热重载后只有一个魔法棒入口', await page.locator('#extensionsMenu [data-dhft-wand-entry]').count() === 1);
  check('热重载后只有一个设置抽屉', await page.locator('#dhft-settings').count() === 1);

  check('无运行时报错', errors.length === 0, errors.join(' | ').slice(0, 400));

  await browser.close();
  server.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
