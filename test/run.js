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
  const ballSvg = await page.locator('#dhft-floating-ball svg').innerHTML();
  check('悬浮球使用分支样式 SVG（三个节点 + 分支连线）', (ballSvg.match(/<circle/g) || []).length === 3 && ballSvg.includes('<path') && !ballSvg.includes('<rect'), ballSvg);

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
  check('面板垂直高度再次加高 (>=780px)', box.height >= 780, `height=${box.height}`);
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
  // 右侧间距：正文左右边距一致，不留大空白（含带展开按钮的长卡片）
  const gaps = await page.evaluate(() => {
    const out = {};
    for (const idx of [0, 1]) {
      const card = document.querySelector(`.dhft-swipe-card[data-index="${idx}"]`);
      const cr = card.getBoundingClientRect();
      const text = card.querySelector('.dhft-swipe-text');
      const tr = text.getBoundingClientRect();
      const badge = card.querySelector('.dhft-swipe-badge').getBoundingClientRect();
      out[idx] = { leftGap: badge.left - cr.left, textLeftGap: tr.left - cr.left, textRightGap: cr.right - tr.right, padRight: parseFloat(getComputedStyle(card).paddingRight) };
    }
    return out;
  });
  check('预览卡片左右边距对称且右间距很小 (<=16px)', [0, 1].every((i) => gaps[i].textRightGap <= 16 && Math.abs(gaps[i].textRightGap - gaps[i].textLeftGap) <= 2), JSON.stringify(gaps));
  check('展开按钮位于正文下方而非占用正文右侧', await page.evaluate(() => {
    const card = document.querySelector('.dhft-swipe-card[data-index="1"]');
    const text = card.querySelector('.dhft-swipe-text').getBoundingClientRect();
    const btn = card.querySelector('[data-expand]').getBoundingClientRect();
    return getComputedStyle(card.querySelector('[data-expand]')).position === 'static' && btn.top >= text.bottom - 1 && btn.right <= card.getBoundingClientRect().right;
  }));
  // 深色模式下当前条目不过亮
  const activeColorBefore = await page.locator('.dhft-swipe-text.active').evaluate((el) => getComputedStyle(el).color);
  const lumOf = (rgb) => { const m = rgb.match(/\d+/g).map(Number); return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255; };
  check('跟随酒馆(深色)当前条目文字为柔和混色（非高亮白）', activeColorBefore === 'rgb(140, 176, 225)' && lumOf(activeColorBefore) < 0.75, `${activeColorBefore} lum=${lumOf(activeColorBefore).toFixed(2)}`);
  // 切到固定深色检查当前条目
  await page.locator('.dhft-header .stk-menu-wrap .stk-icon-button').click();
  await page.locator('.dhft-header .stk-menu-item', { hasText: '深色' }).click();
  await page.waitForTimeout(180);
  const forcedDarkActive = await page.evaluate(() => {
    const t = document.querySelector('.dhft-swipe-card.active .dhft-swipe-text');
    const c = document.querySelector('.dhft-swipe-card.active');
    return { color: getComputedStyle(t).color, bg: getComputedStyle(c).backgroundColor, border: getComputedStyle(c).borderTopColor };
  });
  check('固定深色：当前条目文字为柔和玫瑰色且不发亮', forcedDarkActive.color === 'rgb(223, 182, 189)' && lumOf(forcedDarkActive.color) < 0.8, `${JSON.stringify(forcedDarkActive)} lum=${lumOf(forcedDarkActive.color).toFixed(2)}`);
  check('固定深色：当前条目底色/描边为淡玫瑰而非高亮', forcedDarkActive.bg === 'rgba(251, 113, 133, 0.07)' && forcedDarkActive.border === 'rgba(251, 113, 133, 0.3)', JSON.stringify(forcedDarkActive));
  await page.screenshot({ path: path.join(__dirname, 'shot-preview-forced-dark-active.png') });
  // 切回跟随酒馆继续后面的默认流程
  await page.locator('.dhft-header .stk-menu-wrap .stk-icon-button').click();
  await page.locator('.dhft-header .stk-menu-item', { hasText: '跟随酒馆' }).click();
  await page.waitForTimeout(150);
  // --- 预览行数 1~10 + 折叠/展开全文 ---
  const clampOf = (idx) => page.locator(`.dhft-swipe-card[data-index="${idx}"] .dhft-swipe-text`).evaluate((el) => getComputedStyle(el).webkitLineClamp || getComputedStyle(el).lineClamp);
  check('默认预览显示 7 行', (await clampOf(1)) === '7', await clampOf(1));
  check('长回复卡片显示折叠按钮', await page.locator('.dhft-swipe-card[data-index="1"] .dhft-expand-btn').isVisible());
  check('短回复卡片不显示折叠按钮', await page.locator('.dhft-swipe-card[data-index="0"] .dhft-expand-btn').isHidden());
  const compact = await page.evaluate(() => {
    const t = document.querySelector('.dhft-swipe-card[data-index="1"] .dhft-swipe-text');
    const cs = getComputedStyle(t);
    return { h: t.getBoundingClientRect().height, lh: parseFloat(cs.lineHeight) };
  });
  check('长回复截断为 7 行高度', compact.h <= compact.lh * 7 + 2 && compact.h > compact.lh * 6, JSON.stringify(compact));
  await page.screenshot({ path: path.join(__dirname, 'shot-preview-dark.png') });
  // 展开全文
  await page.locator('.dhft-swipe-card[data-index="1"] .dhft-expand-btn').click();
  await page.waitForTimeout(150);
  const expandedInfo = await page.evaluate(() => {
    const card = document.querySelector('.dhft-swipe-card[data-index="1"]');
    const t = card.querySelector('.dhft-swipe-text');
    return { expanded: card.classList.contains('expanded'), clamp: getComputedStyle(t).webkitLineClamp, full: t.scrollHeight <= t.clientHeight + 1, h: t.getBoundingClientRect().height, panelOpen: !document.getElementById('dhft-panel').hidden, up: Boolean(card.querySelector('.dhft-expand-btn i.fa-chevron-up')) };
  });
  check('点击折叠按钮展开全文', expandedInfo.expanded && expandedInfo.full && expandedInfo.up, JSON.stringify(expandedInfo));
  const afterExpand = await page.evaluate(() => ({ open: !document.getElementById('dhft-panel').hidden, swipe: window.SillyTavern.getContext().chat[1].swipe_id, calls: window.__calls.filter((c) => c.fn === 'swipe.to').length }));
  check('展开不触发跳转（面板仍打开，swipe_id 未变）', afterExpand.open && afterExpand.swipe === 0 && afterExpand.calls === 0, JSON.stringify(afterExpand));
  await page.screenshot({ path: path.join(__dirname, 'shot-preview-expanded.png') });
  // 收起
  await page.locator('.dhft-swipe-card[data-index="1"] .dhft-expand-btn').click();
  await page.waitForTimeout(150);
  check('再次点击收起为 7 行', await page.evaluate(() => { const c = document.querySelector('.dhft-swipe-card[data-index="1"]'); return !c.classList.contains('expanded') && getComputedStyle(c.querySelector('.dhft-swipe-text')).webkitLineClamp === '7'; }));
  // 在扩展设置里改行数 1~10
  const lineOptions = await page.locator('#dhft-settings select[data-setting="previewLines"] option').allTextContents();
  check('设置里有预览行数选择（1~10）', lineOptions.length === 10 && lineOptions[0] === '1 行' && lineOptions[9] === '10 行', lineOptions.join(','));
  const linesRow = await page.evaluate(() => {
    const label = document.querySelector('#dhft-settings .dhft-lines-setting');
    const span = label.querySelector('span');
    const sel = label.querySelector('select');
    const lr = label.getBoundingClientRect();
    const sr = span.getBoundingClientRect();
    const er = sel.getBoundingClientRect();
    const cs = getComputedStyle(label);
    return { dir: cs.flexDirection, labelH: lr.height, spanH: sr.height, spanW: sr.width, spanText: span.textContent, gap: er.left - sr.right, selW: er.width, selRight: er.right, rowRight: lr.right };
  });
  check('「预览显示行数」文字与选择框横向排列', linesRow.dir === 'row' && linesRow.spanH < 28 && linesRow.spanW > 70 && linesRow.gap >= 0 && Math.abs(linesRow.spanH - linesRow.labelH) < 30, JSON.stringify(linesRow));
  check('选择框足够窄（<=60px）不挤压左侧文字', linesRow.selW <= 60 && linesRow.gap >= 4, JSON.stringify(linesRow));
  // 预览卡片：编号行内显示，正文左边距贴近卡片左侧，左右不留大空白
  const layout = await page.evaluate(() => {
    const card = document.querySelector('.dhft-swipe-card[data-index="1"]');
    const cr = card.getBoundingClientRect();
    const text = card.querySelector('.dhft-swipe-text');
    const badge = card.querySelector('.dhft-swipe-badge');
    const br = badge.getBoundingClientRect();
    const tr = card.querySelector('[data-expand]').getBoundingClientRect();
    return { cardLeft: cr.left, cardRight: cr.right, badgeLeft: br.left, badgeH: br.height, padLeft: parseFloat(getComputedStyle(card).paddingLeft), textLeft: text.getBoundingClientRect().left, textRight: text.getBoundingClientRect().right, expandRight: tr.right };
  });
  check('编号在卡片内左侧仅几个像素（不再单独占一列）', layout.badgeLeft - layout.cardLeft <= 16 && layout.badgeH <= 20, JSON.stringify(layout));
  check('正文左边距贴近卡片左侧且右侧留白很小', layout.textLeft - layout.cardLeft <= 16 && layout.cardRight - layout.textRight <= 24, JSON.stringify(layout));
  for (const n of [1, 4, 10]) {
    await page.locator('#dhft-settings select[data-setting="previewLines"]').selectOption(String(n));
    await page.waitForTimeout(120);
    const h = await page.evaluate(() => { const t = document.querySelector('.dhft-swipe-card[data-index="1"] .dhft-swipe-text'); return { clamp: getComputedStyle(t).webkitLineClamp, h: t.getBoundingClientRect().height, lh: parseFloat(getComputedStyle(t).lineHeight) }; });
    check(`设置为 ${n} 行后卡片按 ${n} 行截断`, h.clamp === String(n) && h.h <= h.lh * n + 2, JSON.stringify(h));
  }
  await page.screenshot({ path: path.join(__dirname, 'shot-preview-5lines.png') });
  const lineH_saved = await page.evaluate(() => JSON.parse(localStorage.getItem('dhft.settings')).previewLines);
  check('预览行数写入本地设置', lineH_saved === 10, String(lineH_saved));
  await page.locator('#dhft-settings select[data-setting="previewLines"]').selectOption('7');
  await page.waitForTimeout(100);

  // --- 全文查看：预览页顶部按钮 + 左右箭头一页一篇切换 ---
  const readerBtn = page.locator('.dhft-preview-bar [data-action="open-reader"]');
  check('预览页顶部有「全文查看」按钮', await readerBtn.isVisible() && (await readerBtn.textContent()).includes('全文查看'));
  const barPos = await page.evaluate(() => {
    const bar = document.querySelector('.dhft-preview-bar').getBoundingClientRect();
    const card = document.querySelector('.dhft-swipe-card').getBoundingClientRect();
    const tabs = document.querySelector('.dhft-tab-bar').getBoundingClientRect();
    return { barTop: bar.top, barBottom: bar.bottom, cardTop: card.top, tabsBottom: tabs.bottom };
  });
  check('全文查看按钮位于预览列表上方（顶部）', barPos.barTop >= barPos.tabsBottom - 1 && barPos.cardTop >= barPos.barBottom - 1, JSON.stringify(barPos));
  await readerBtn.click();
  await page.waitForTimeout(200);
  const readerState = () => page.evaluate(() => ({
    open: Boolean(document.querySelector('.dhft-reader')),
    list: Boolean(document.querySelector('.dhft-tab-preview')),
    page: document.querySelector('.dhft-reader-page')?.textContent || '',
    text: document.querySelector('.dhft-reader-text')?.textContent || '',
    idx: document.querySelector('.dhft-reader-card')?.getAttribute('data-reader-index'),
    prevDisabled: document.querySelector('[data-action="reader-prev"]')?.disabled,
    nextDisabled: document.querySelector('[data-action="reader-next"]')?.disabled,
    jumpDisabled: document.querySelector('[data-action="reader-jump"]')?.disabled,
    jumpText: document.querySelector('[data-action="reader-jump"]')?.textContent || '',
    panelOpen: !document.getElementById('dhft-panel').hidden,
    activeBadge: Boolean(document.querySelector('.dhft-reader-current')),
  }));
  let rs = await readerState();
  const expected = await page.evaluate(() => window.SillyTavern.getContext().chat[1].swipes.map((t) => t.replace(/<[^>]*>/g, '').trim()));
  check('点击后进入全文查看（列表被整篇内容替换）', rs.open && !rs.list && rs.panelOpen, JSON.stringify({ open: rs.open, list: rs.list }));
  check('默认从当前回复开始：第 1 / 4 篇', rs.page === '第 1 / 4 篇' && rs.idx === '0' && rs.text === expected[0], `${rs.page} idx=${rs.idx}`);
  check('第一篇时左箭头禁用、右箭头可用，「当前回复」不可跳', rs.prevDisabled === true && rs.nextDisabled === false && rs.jumpDisabled === true && rs.activeBadge, JSON.stringify(rs));
  await page.screenshot({ path: path.join(__dirname, 'shot-reader-dark.png') });
  await page.locator('[data-action="reader-next"]').click();
  await page.waitForTimeout(150);
  rs = await readerState();
  check('点右箭头切到第 2 / 4 篇且显示完整全文（不被行数截断）', rs.page === '第 2 / 4 篇' && rs.idx === '1' && rs.text === expected[1] && rs.text.length > 300, `${rs.page} len=${rs.text.length}`);
  check('第 2 篇可跳转且左箭头可用', rs.prevDisabled === false && rs.nextDisabled === false && rs.jumpDisabled === false && rs.jumpText.includes('跳转到这篇'), JSON.stringify({ p: rs.prevDisabled, n: rs.nextDisabled, j: rs.jumpDisabled, t: rs.jumpText }));
  await page.screenshot({ path: path.join(__dirname, 'shot-reader-2-dark.png') });
  // 键盘左右方向键
  await page.locator('.dhft-reader-scroll').click({ position: { x: 20, y: 20 } });
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(150);
  check('键盘 → 切到第 3 / 4 篇', (await readerState()).page === '第 3 / 4 篇');
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(150);
  check('键盘 ← 切回第 2 / 4 篇', (await readerState()).page === '第 2 / 4 篇');
  await page.locator('[data-action="reader-prev"]').click();
  await page.waitForTimeout(150);
  rs = await readerState();
  check('点左箭头回到第 1 / 4 篇', rs.page === '第 1 / 4 篇' && rs.prevDisabled === true);
  // 连续按到最后一篇
  for (let i = 0; i < 5; i += 1) { if (!(await readerState()).nextDisabled) { await page.locator('[data-action="reader-next"]').click(); await page.waitForTimeout(120); } }
  rs = await readerState();
  check('最后一篇时右箭头禁用（第 4 / 4 篇）', rs.page === '第 4 / 4 篇' && rs.nextDisabled === true && rs.text === expected[3], `${rs.page}`);
  // 多段落文本在全文里保留换行
  const paraText = await page.locator('.dhft-reader-text').evaluate((el) => ({ text: el.textContent, ws: getComputedStyle(el).whiteSpace, h: el.getBoundingClientRect().height, lh: parseFloat(getComputedStyle(el).lineHeight) }));
  check('全文查看保留原始换行（多段落）', paraText.ws === 'pre-wrap' && paraText.text.includes('\n\n第二段') && paraText.h >= paraText.lh * 3.5, JSON.stringify({ ws: paraText.ws, h: paraText.h }));
  // 系统返回键退出阅读器回到预览列表（面板不关）
  await page.goBack();
  await page.waitForTimeout(300);
  rs = await readerState();
  check('返回键退出阅读器回到预览列表，面板保持打开', !rs.open && rs.list && rs.panelOpen, JSON.stringify({ open: rs.open, list: rs.list, panel: rs.panelOpen }));
  // 阅读中切换 Tab 自动退出阅读器
  await readerBtn.click();
  await page.waitForTimeout(200);
  check('再次进入阅读器', (await readerState()).open);
  await page.locator('.dhft-tab-btn[data-tab="fast"]').click();
  await page.waitForTimeout(300);
  check('阅读中切换 Tab 退出阅读器并显示新 Tab', await page.evaluate(() => !document.querySelector('.dhft-reader') && document.querySelector('.dhft-tab-btn.active').getAttribute('data-tab') === 'fast' && Boolean(document.querySelector('.dhft-tab-fast'))));
  await page.locator('.dhft-tab-btn[data-tab="preview"]').click();
  await page.waitForTimeout(150);
  // 返回列表按钮
  await readerBtn.click();
  await page.waitForTimeout(200);
  await page.locator('[data-action="reader-back"]').click();
  await page.waitForTimeout(300);
  rs = await readerState();
  check('「返回列表」按钮回到预览列表', !rs.open && rs.list && rs.panelOpen);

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
  const panelBg = () => page.locator('#dhft-panel').evaluate((el) => getComputedStyle(el).backgroundImage + ' | ' + getComputedStyle(el).backgroundColor);
  check('强制浅色：面板底色变浅', (await panelBg()).includes('255, 251, 252'), await panelBg());
  await page.screenshot({ path: path.join(__dirname, 'shot-preview-light.png') });
  // 深色 vs 跟随酒馆（酒馆深色）：两者效果应不同
  await page.locator('.dhft-header .stk-menu-wrap .stk-icon-button').click();
  await page.locator('.dhft-header .stk-menu-item', { hasText: '深色' }).click();
  await page.waitForTimeout(150);
  const darkBg = await panelBg();
  const darkTitle = await page.locator('.dhft-title').evaluate((el) => getComputedStyle(el).color);
  await page.screenshot({ path: path.join(__dirname, 'shot-preview-forced-dark.png') });
  await page.locator('.dhft-header .stk-menu-wrap .stk-icon-button').click();
  await page.locator('.dhft-header .stk-menu-item', { hasText: '跟随酒馆' }).click();
  await page.waitForTimeout(150);
  const tavernDarkBg = await panelBg();
  check('跟随酒馆(酒馆深色) 与 强制深色 面板底色不同', darkBg !== tavernDarkBg, `dark=${darkBg} | tavern=${tavernDarkBg}`);
  check('跟随酒馆(酒馆深色) 面板底色取自酒馆主题色', tavernDarkBg.includes('33, 30, 36'), tavernDarkBg);
  await page.screenshot({ path: path.join(__dirname, 'shot-preview-tavern-dark.png') });
  // 酒馆切到浅色主题，模式「跟随酒馆」：面板应换成酒馆浅色（带暖色的 250,240,228）而不是固定的浅色
  await page.evaluate(() => { document.body.classList.add('light'); window.dispatchEvent(new Event('theme-updated')); });
  await page.waitForTimeout(150);
  check('跟随酒馆 + 酒馆浅色 => stk-tavern-light', await page.locator('#dhft-root').evaluate((el) => el.classList.contains('stk-tavern-light')));
  const lightBg = await panelBg();
  check('面板跟随酒馆浅色主题色（250,240,228 系）', lightBg.includes('250, 240, 228') && lightBg.includes('253, 248, 242') && lightBg.includes('252, 245, 236'), lightBg);
  const tavernTitle = await page.locator('.dhft-title').evaluate((el) => getComputedStyle(el).color);
  check('跟随酒馆浅色标题颜色来自酒馆正文色', tavernTitle === 'rgb(36, 34, 38)', tavernTitle);
  check('深色与跟随酒馆(浅色)标题色不同', darkTitle !== tavernTitle);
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

  // 15.5 清空缓存按钮
  await page.locator('#dhft-floating-ball').click();
  await page.waitForTimeout(250);
  // 制造一些本地状态：预览 Tab、深色主题、4 行预览、魔法棒关闭
  await page.locator('.dhft-tab-btn[data-tab="preview"]').click();
  await page.waitForTimeout(100);
  await page.locator('.dhft-header .stk-menu-wrap .stk-icon-button').click();
  await page.locator('.dhft-header .stk-menu-item', { hasText: '深色' }).click();
  await page.waitForTimeout(100);
  await page.locator('#dhft-settings select[data-setting="previewLines"]').selectOption('4');
  await page.waitForTimeout(100);
  const headerOrder = await page.evaluate(() => {
    const actions = document.querySelector('.dhft-header-actions');
    const kids = [...actions.children];
    const clearIdx = kids.findIndex((el) => el.matches('[data-action="clear-cache"]'));
    const themeIdx = kids.findIndex((el) => el.matches('.stk-menu-wrap'));
    const cr = actions.querySelector('[data-action="clear-cache"]').getBoundingClientRect();
    const tr = actions.querySelector('.stk-menu-wrap').getBoundingClientRect();
    return { clearIdx, themeIdx, left: cr.right <= tr.left + 1, btnText: actions.querySelector('[data-action="clear-cache"]').getAttribute('aria-label') };
  });
  check('顶栏有清空缓存按钮且位于主题按钮左侧', headerOrder.clearIdx >= 0 && headerOrder.clearIdx < headerOrder.themeIdx && headerOrder.left && headerOrder.btnText === '清空本地缓存', JSON.stringify(headerOrder));
  const keysBefore = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('dhft.')));
  await page.evaluate(() => { window.__calls.length = 0; });
  await page.locator('[data-action="clear-cache"]').click();
  await page.waitForTimeout(250);
  const cleared = await page.evaluate(() => ({
    keys: Object.keys(localStorage).filter((k) => k.startsWith('dhft.')),
    toast: window.__calls.find((c) => c.fn === 'toastr.success')?.t || '',
    tab: document.querySelector('.dhft-tab-btn.active')?.getAttribute('data-tab'),
    themeLight: document.getElementById('dhft-root').classList.contains('stk-theme-tavern'),
    lines: document.querySelector('#dhft-settings select[data-setting="previewLines"]')?.value,
    panelOpen: !document.getElementById('dhft-panel').hidden,
    ballCount: document.querySelectorAll('#dhft-floating-ball').length,
    wandCount: document.querySelectorAll('#extensionsMenu [data-dhft-wand-entry]').length,
  }));
  check('清空缓存：删除了本插件全部 localStorage 键', keysBefore.length >= 3 && cleared.keys.length === 0, `before=${keysBefore.join(',')} after=${cleared.keys.join(',')}`);
  check('清空缓存：回到默认 Tab/主题/预览行数', cleared.tab === 'fast' && cleared.themeLight && cleared.lines === '7', JSON.stringify(cleared));
  check('清空缓存：给出成功提示且面板、悬浮球、魔法棒仍在', cleared.toast.includes('已清空本地缓存') && cleared.panelOpen && cleared.ballCount === 1 && cleared.wandCount === 1, JSON.stringify(cleared));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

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
