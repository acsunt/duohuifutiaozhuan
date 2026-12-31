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
const lumOf = (rgb) => { const m = rgb.match(/\d+/g).map(Number); return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255; };

(async () => {
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  const load = async () => {
    await page.goto(`http://127.0.0.1:${port}/fixture.html`);
    await page.addStyleTag({ url: `http://127.0.0.1:${port}/style.css` });
    await page.waitForFunction(() => window.__loaded === true);
    await page.waitForTimeout(200);
  };
  const open = async () => { await page.locator('#dhft-floating-ball').click(); await page.waitForTimeout(300); };
  const swipeId = () => page.evaluate(() => window.SillyTavern.getContext().chat[1].swipe_id);
  const progress = () => page.evaluate(() => {
    const p = document.querySelector('.dhft-controls [data-role="progress"]');
    return p ? p.textContent.replace(/\s+/g, '') : '';
  });

  await load();

  // ===== 1. 初始：悬浮球 + 魔法棒 + 设置抽屉 =====
  check('悬浮球已出现', await page.locator('#dhft-floating-ball').isVisible());
  check('魔法棒入口出现在 #extensionsMenu', await page.locator('#extensionsMenu [data-dhft-wand-entry]').count() === 1);
  check('设置抽屉出现在 #extensions_settings2', await page.locator('#dhft-settings').count() === 1);
  check('设置抽屉有两个开关', await page.locator('#dhft-settings input[type=checkbox]').count() === 2);
  check('主题为跟随酒馆（深色）', await page.locator('#dhft-root').evaluate((el) => el.classList.contains('stk-theme-tavern') && !el.classList.contains('stk-tavern-light')));
  check('面板初始隐藏', await page.locator('#dhft-panel').isHidden());
  const ballPos = await page.evaluate(() => {
    const r = document.getElementById('dhft-floating-ball').getBoundingClientRect();
    return { bottomGap: window.innerHeight - r.bottom, rightGap: window.innerWidth - r.right, vh: window.innerHeight };
  });
  check('悬浮球默认位置不再贴底（距底部 >= 120px）', ballPos.bottomGap >= 120 && ballPos.rightGap >= 8 && ballPos.rightGap <= 60, JSON.stringify(ballPos));
  check('页面无「全部扫描完成」底部栏', await page.locator('.dhft-footer').count() === 0 && !(await page.locator('body').textContent()).includes('全部扫描完成'));
  const ballSvg = await page.locator('#dhft-floating-ball svg').innerHTML();
  check('悬浮球使用分支样式 SVG（三个节点 + 分支连线）', (ballSvg.match(/<circle/g) || []).length === 3 && ballSvg.includes('<path') && !ballSvg.includes('<rect'), ballSvg);

  // ===== 2. 打开面板：无 Tab，快速 + 编号 + 预览融合在同一界面 =====
  await open();
  check('点击悬浮球打开面板', await page.locator('#dhft-panel').isVisible());
  check('打开时悬浮球隐藏', await page.locator('#dhft-floating-ball').isHidden());
  check('已移除 Tab 栏（不用切换 Tab）', await page.locator('.dhft-tab-bar, .dhft-tab-btn').count() === 0);
  check('顶部进度显示 x/x = 1/4', (await progress()) === '1/4', await progress());
  const ctrl = await page.evaluate(() => {
    const c = document.querySelector('.dhft-controls');
    const cr = c.getBoundingClientRect();
    const kids = [...c.children];
    const progressEl = c.querySelector('[data-role="progress"]');
    const origin = c.querySelector('[data-action="origin"]');
    const jump = c.querySelector('.dhft-number-jump');
    const input = c.querySelector('.dhft-num-input');
    const go = c.querySelector('.dhft-go-btn');
    const reader = c.querySelector('[data-action="open-reader"]');
    const ir = input.getBoundingClientRect();
    const gr = go.getBoundingClientRect();
    const or = origin.getBoundingClientRect();
    const rr = reader.getBoundingClientRect();
    const pr = progressEl.getBoundingClientRect();
    const card = c.parentElement.querySelector('.dhft-swipe-card').getBoundingClientRect();
    return {
      order: kids.map((k) => k.className.split(' ')[0]),
      originText: origin.textContent.trim(), originIcon: Boolean(origin.querySelector('i.fa-backward-fast')), originAria: origin.getAttribute('aria-label'),
      originW: or.width, originH: or.height,
      inputW: ir.width, inputPlaceholder: input.getAttribute('placeholder'),
      goRightOfInput: gr.left - ir.right, sameRow: Math.abs((gr.top + gr.bottom) / 2 - (ir.top + ir.bottom) / 2) < 3,
      readerText: reader.textContent.trim(), readerInControls: reader.parentElement === c,
      readerRightAlign: cr.right - rr.right, readerBelowHeader: rr.top > c.parentElement.parentElement.querySelector('.dhft-header').getBoundingClientRect().top,
      controlsTop: cr.top, controlsBottom: cr.bottom, cardTop: card.top, headerBottom: c.parentElement.parentElement.querySelector('.dhft-header').getBoundingClientRect().bottom,
      progressAboveCard: pr.bottom <= card.top,
    };
  });
  check('操作条顺序：回到原点 → 进度 → 编号输入 → 全文查看', ctrl.order[0] === 'dhft-ctrl-btn' && ctrl.order[1] === 'dhft-progress' && ctrl.order[2] === 'dhft-number-jump' && ctrl.order[3] === 'dhft-pill-btn', ctrl.order.join(','));
  const align = await page.evaluate(() => {
    const c = document.querySelector('.dhft-controls').getBoundingClientRect();
    const origin = document.querySelector('[data-action="origin"]').getBoundingClientRect();
    const prog = document.querySelector('[data-role="progress"]').getBoundingClientRect();
    const jump = document.querySelector('.dhft-number-jump').getBoundingClientRect();
    const reader = document.querySelector('.dhft-reader-open').getBoundingClientRect();
    const padv = parseFloat(getComputedStyle(document.querySelector('.dhft-controls')).paddingLeft);
    return { originLeft: origin.left - c.left, originBeforeProgress: origin.right <= prog.left + 1, sameRow: Math.abs((origin.top + origin.bottom) / 2 - (prog.top + prog.bottom) / 2) < 3, progressToJump: jump.left - prog.right, jumpToReader: reader.left - jump.right, readerRight: c.right - reader.right, padv };
  });
  check('「回到原点」在进度 x/x 左侧且同处操作条左端', align.originBeforeProgress && align.originLeft - align.padv <= 16 && align.sameRow, JSON.stringify(align));
  check('编号输入框 + GO 靠右并与「全文查看」贴在一起', align.progressToJump > 60 && align.jumpToReader >= 0 && align.jumpToReader <= 8 && align.readerRight <= 16, JSON.stringify(align));
  check('「回到原点」为纯图标按钮（无文字）', ctrl.originText === '' && ctrl.originIcon && ctrl.originAria === '回到原点' && Math.abs(ctrl.originW - ctrl.originH) < 2, JSON.stringify({ t: ctrl.originText, icon: ctrl.originIcon, w: ctrl.originW, h: ctrl.originH }));
  check('编号输入框水平较窄（<=90px）', ctrl.inputW <= 90, `w=${ctrl.inputW}`);
  check('跳转按钮紧邻输入框右侧（同一行）', ctrl.goRightOfInput >= 0 && ctrl.goRightOfInput <= 12 && ctrl.sameRow, JSON.stringify({ gap: ctrl.goRightOfInput, sameRow: ctrl.sameRow }));
  check('操作条位于预览列表上方（顶部），全文查看在操作条右侧', ctrl.controlsBottom <= ctrl.cardTop && ctrl.readerInControls && ctrl.readerText.includes('全文查看') && ctrl.readerRightAlign <= 16 && ctrl.progressAboveCard, JSON.stringify({ cb: ctrl.controlsBottom, cardTop: ctrl.cardTop, right: ctrl.readerRightAlign }));

  // 面板尺寸
  const box = await page.locator('#dhft-panel').boundingBox();
  check('面板宽度已加宽 (>=620px)', box.width >= 620, `width=${box.width}`);
  check('面板垂直高度再次加高 (>=780px)', box.height >= 780, `height=${box.height}`);
  check('面板比原版 420px 加宽 50%+ 且左右留白明显减少', box.width >= 420 * 1.5 && box.x <= 320, `width=${box.width} left=${box.x}`);
  const mainPanelBox = box;
  check('主界面面板固定为 100% 屏高（铺满视口 860px）', Math.abs(box.height - 860) <= 1 && Math.abs(box.y) <= 1, `h=${box.height} y=${box.y}`);
  const barSpacing = await page.evaluate(() => {
    const headerEl = document.querySelector('.dhft-header');
    const header = headerEl.getBoundingClientRect();
    const headerPadBottom = parseFloat(getComputedStyle(headerEl).paddingBottom);
    const controls = document.querySelector('.dhft-controls').getBoundingClientRect();
    const card = document.querySelector('.dhft-swipe-card').getBoundingClientRect();
    return { above: controls.top - (header.bottom - headerPadBottom), below: card.top - controls.bottom };
  });
  check('含「全文查看」的操作条上下间距已缩小（上 <=9px，下 <=16px）', barSpacing.above <= 9 && barSpacing.above >= 3 && barSpacing.below <= 16 && barSpacing.below >= 8, JSON.stringify(barSpacing));
  check('主界面无底部栏，列表占满剩余高度', await page.evaluate(() => {
    if (document.querySelector('.dhft-footer')) return false;
    const panel = document.getElementById('dhft-panel').getBoundingClientRect();
    const list = document.querySelector('.dhft-tab-preview').getBoundingClientRect();
    return panel.bottom - list.bottom <= 2 && list.height > 300;
  }));
  await page.screenshot({ path: path.join(__dirname, 'shot-main-dark.png') });

  // ===== 3. 预览列表布局 =====
  check('预览列表直接显示 4 条回复', await page.locator('.dhft-swipe-card').count() === 4);
  check('预览列表高亮当前回复 (初始第 1 条)', await page.locator('.dhft-swipe-card.active').getAttribute('data-index') === '0');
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

  // ===== 4. 深色模式当前条目颜色 =====
  const activeColorBefore = await page.locator('.dhft-swipe-text.active').evaluate((el) => getComputedStyle(el).color);
  check('跟随酒馆(深色)当前条目文字为柔和混色（非高亮白）', activeColorBefore === 'rgb(140, 176, 225)' && lumOf(activeColorBefore) < 0.75, `${activeColorBefore} lum=${lumOf(activeColorBefore).toFixed(2)}`);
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
  await page.screenshot({ path: path.join(__dirname, 'shot-main-forced-dark.png') });
  await page.locator('.dhft-header .stk-menu-wrap .stk-icon-button').click();
  await page.locator('.dhft-header .stk-menu-item', { hasText: '跟随酒馆' }).click();
  await page.waitForTimeout(150);

  // ===== 5. 预览行数 1~10 + 折叠/展开全文 =====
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
  await page.locator('.dhft-swipe-card[data-index="1"] .dhft-expand-btn').click();
  await page.waitForTimeout(150);
  const expandedInfo = await page.evaluate(() => {
    const card = document.querySelector('.dhft-swipe-card[data-index="1"]');
    const t = card.querySelector('.dhft-swipe-text');
    return { expanded: card.classList.contains('expanded'), full: t.scrollHeight <= t.clientHeight + 1, panelOpen: !document.getElementById('dhft-panel').hidden, up: Boolean(card.querySelector('.dhft-expand-btn i.fa-chevron-up')) };
  });
  check('点击折叠按钮展开全文', expandedInfo.expanded && expandedInfo.full && expandedInfo.up, JSON.stringify(expandedInfo));
  const afterExpand = await page.evaluate(() => ({ open: !document.getElementById('dhft-panel').hidden, swipe: window.SillyTavern.getContext().chat[1].swipe_id, calls: window.__calls.filter((c) => c.fn === 'swipe.to').length }));
  check('展开不触发跳转（面板仍打开，swipe_id 未变）', afterExpand.open && afterExpand.swipe === 0 && afterExpand.calls === 0, JSON.stringify(afterExpand));
  await page.locator('.dhft-swipe-card[data-index="1"] .dhft-expand-btn').click();
  await page.waitForTimeout(150);
  check('再次点击收起为 7 行', await page.evaluate(() => { const c = document.querySelector('.dhft-swipe-card[data-index="1"]'); return !c.classList.contains('expanded') && getComputedStyle(c.querySelector('.dhft-swipe-text')).webkitLineClamp === '7'; }));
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
    return { dir: cs.flexDirection, labelH: lr.height, spanH: sr.height, spanW: sr.width, gap: er.left - sr.right, selW: er.width };
  });
  check('「预览显示行数」文字与选择框横向排列', linesRow.dir === 'row' && linesRow.spanH < 28 && linesRow.spanW > 70 && linesRow.gap >= 0, JSON.stringify(linesRow));
  check('选择框足够窄（<=60px）不挤压左侧文字', linesRow.selW <= 60 && linesRow.gap >= 4, JSON.stringify(linesRow));
  for (const n of [1, 4, 10]) {
    await page.locator('#dhft-settings select[data-setting="previewLines"]').selectOption(String(n));
    await page.waitForTimeout(120);
    const h = await page.evaluate(() => { const t = document.querySelector('.dhft-swipe-card[data-index="1"] .dhft-swipe-text'); return { clamp: getComputedStyle(t).webkitLineClamp, h: t.getBoundingClientRect().height, lh: parseFloat(getComputedStyle(t).lineHeight) }; });
    check(`设置为 ${n} 行后卡片按 ${n} 行截断`, h.clamp === String(n) && h.h <= h.lh * n + 2, JSON.stringify(h));
  }
  const lineH_saved = await page.evaluate(() => JSON.parse(localStorage.getItem('dhft.settings')).previewLines);
  check('预览行数写入本地设置', lineH_saved === 10, String(lineH_saved));
  await page.locator('#dhft-settings select[data-setting="previewLines"]').selectOption('7');
  await page.waitForTimeout(100);

  // ===== 6. 全文查看：顶部按钮 + 上一篇/下一篇 + 第一篇/最后一篇 =====
  const readerBtn = page.locator('.dhft-controls [data-action="open-reader"]');
  check('顶部操作条有「全文查看」按钮', await readerBtn.isVisible() && (await readerBtn.textContent()).includes('全文查看'));
  await readerBtn.click();
  await page.waitForTimeout(200);
  const readerState = () => page.evaluate(() => ({
    open: Boolean(document.querySelector('.dhft-reader')),
    list: Boolean(document.querySelector('.dhft-main')),
    page: document.querySelector('.dhft-reader-page')?.textContent || '',
    text: document.querySelector('.dhft-reader-text')?.textContent || '',
    idx: document.querySelector('.dhft-reader-card')?.getAttribute('data-reader-index'),
    firstDisabled: document.querySelector('[data-action="reader-first"]')?.disabled,
    prevDisabled: document.querySelector('[data-action="reader-prev"]')?.disabled,
    nextDisabled: document.querySelector('[data-action="reader-next"]')?.disabled,
    lastDisabled: document.querySelector('[data-action="reader-last"]')?.disabled,
    jumpDisabled: document.querySelector('[data-action="reader-jump"]')?.disabled,
    jumpText: document.querySelector('[data-action="reader-jump"]')?.textContent || '',
    panelOpen: !document.getElementById('dhft-panel').hidden,
    activeBadge: Boolean(document.querySelector('.dhft-reader-current')),
    pagerOrder: [...document.querySelectorAll('.dhft-reader-pager > *')].map((el) => el.getAttribute('data-action') || el.className.split(' ')[0]),
    jumpInPager: document.querySelector('[data-action="reader-jump"]')?.parentElement?.classList.contains('dhft-reader-pager'),
    jumpAfterLast: (() => { const j = document.querySelector('[data-action="reader-jump"]'); const l = document.querySelector('[data-action="reader-last"]'); return Boolean(j && l && (l.compareDocumentPosition(j) & Node.DOCUMENT_POSITION_FOLLOWING) && j.parentElement === l.parentElement && j.getBoundingClientRect().left >= l.getBoundingClientRect().right - 1); })(),
    back: (() => { const b = document.querySelector('[data-action="reader-back"]'); if (!b) return null; const r = b.getBoundingClientRect(); return { text: b.textContent.trim(), aria: b.getAttribute('aria-label'), w: r.width, h: r.height, icon: Boolean(b.querySelector('i.fa-arrow-left')) }; })(),
  }));
  let rs = await readerState();
  const expected = await page.evaluate(() => window.SillyTavern.getContext().chat[1].swipes.map((t) => t.replace(/<[^>]*>/g, '').trim()));
  check('点击后进入全文查看（列表被整篇内容替换）', rs.open && !rs.list && rs.panelOpen, JSON.stringify({ open: rs.open, list: rs.list }));
  const readerBox = await page.locator('#dhft-panel').boundingBox();
  check('进入全文查看后面板高度不变（与主界面一致）', Math.abs(readerBox.height - mainPanelBox.height) <= 0.5 && Math.abs(readerBox.y - mainPanelBox.y) <= 0.5, `main=${mainPanelBox.height}@${mainPanelBox.y} reader=${readerBox.height}@${readerBox.y}`);
  check('阅读器内容区填满面板剩余高度（内部滚动）', await page.evaluate(() => {
    const panel = document.getElementById('dhft-panel').getBoundingClientRect();
    const scroll = document.querySelector('.dhft-reader-scroll').getBoundingClientRect();
    return panel.bottom - scroll.bottom <= 2 && scroll.height > 400;
  }));
  check('默认从当前回复开始：第 1 / 4 篇', rs.page === '第 1 / 4 篇' && rs.idx === '0' && rs.text === expected[0], `${rs.page} idx=${rs.idx}`);
  check('按钮顺序：第一篇 | 上一篇 | 第 x/N 篇 | 下一篇 | 最后一篇 | 跳转到这篇', JSON.stringify(rs.pagerOrder) === JSON.stringify(['reader-first', 'reader-prev', 'dhft-reader-page', 'reader-next', 'reader-last', 'reader-jump']), JSON.stringify(rs.pagerOrder));
  check('「跳转到这篇」位于「最后一篇」右侧（同一行）', rs.jumpInPager === true && rs.jumpAfterLast === true, JSON.stringify({ inPager: rs.jumpInPager, after: rs.jumpAfterLast }));
  check('「返回列表」简化为纯图标按钮（无文字）', rs.back && rs.back.text === '' && rs.back.aria === '返回列表' && rs.back.icon && Math.abs(rs.back.w - rs.back.h) < 2, JSON.stringify(rs.back));
  check('第一篇（当前回复）：第一篇/上一篇禁用，下一篇/最后一篇可用，跳转按钮仍可点', rs.firstDisabled === true && rs.prevDisabled === true && rs.nextDisabled === false && rs.lastDisabled === false && rs.jumpDisabled === false && rs.jumpText.includes('当前回复') && rs.activeBadge, JSON.stringify({ f: rs.firstDisabled, p: rs.prevDisabled, n: rs.nextDisabled, l: rs.lastDisabled, jD: rs.jumpDisabled, t: rs.jumpText }));
  await page.screenshot({ path: path.join(__dirname, 'shot-reader-dark.png') });
  await page.locator('[data-action="reader-next"]').click();
  await page.waitForTimeout(150);
  rs = await readerState();
  check('点「下一篇」到第 2 / 4 篇且显示完整全文（不被行数截断）', rs.page === '第 2 / 4 篇' && rs.idx === '1' && rs.text === expected[1] && rs.text.length > 300, `${rs.page} len=${rs.text.length}`);
  check('第 2 篇时四个翻页按钮都可用且可跳转', rs.firstDisabled === false && rs.prevDisabled === false && rs.nextDisabled === false && rs.lastDisabled === false && rs.jumpDisabled === false && rs.jumpText.includes('跳转到这篇'), JSON.stringify({ f: rs.firstDisabled, p: rs.prevDisabled, n: rs.nextDisabled, l: rs.lastDisabled, j: rs.jumpDisabled }));
  await page.screenshot({ path: path.join(__dirname, 'shot-reader-2-dark.png') });
  // 最后一篇
  await page.locator('[data-action="reader-last"]').click();
  await page.waitForTimeout(150);
  rs = await readerState();
  check('点「最后一篇」跳到第 4 / 4 篇，最后一篇/下一篇禁用', rs.page === '第 4 / 4 篇' && rs.idx === '3' && rs.lastDisabled === true && rs.nextDisabled === true && rs.firstDisabled === false && rs.prevDisabled === false && rs.text === expected[3], `${rs.page} ${JSON.stringify({ f: rs.firstDisabled, p: rs.prevDisabled, n: rs.nextDisabled, l: rs.lastDisabled })}`);
  // 第一篇
  await page.locator('[data-action="reader-first"]').click();
  await page.waitForTimeout(150);
  rs = await readerState();
  check('点「第一篇」回到第 1 / 4 篇，第一篇/上一篇禁用', rs.page === '第 1 / 4 篇' && rs.firstDisabled === true && rs.prevDisabled === true && rs.lastDisabled === false && rs.nextDisabled === false, rs.page);
  // 当前篇（第 1 篇 = 当前回复）点「当前回复」按钮：关闭面板回到聊天，不重复 swipe
  await page.evaluate(() => { window.__calls.length = 0; });
  await page.locator('[data-action="reader-jump"]').click();
  await page.waitForTimeout(250);
  const curJump = await page.evaluate(() => ({ open: !document.getElementById('dhft-panel').hidden, calls: window.__calls.filter((c) => c.fn === 'swipe.to').length, toast: window.__calls.find((c) => c.fn === 'toastr.info')?.t || '' }));
  check('当前回复也可点「跳转到这篇」：关闭面板回聊天且不重复跳转', !curJump.open && curJump.calls === 0 && curJump.toast.includes('当前已经是第 1 个回复'), JSON.stringify(curJump));
  await open();
  await readerBtn.click();
  await page.waitForTimeout(200);
  check('重新进入阅读器仍从当前回复（第 1 / 4 篇）开始', (await readerState()).page === '第 1 / 4 篇');
  // 键盘：← → Home End
  await page.locator('.dhft-reader-scroll').click({ position: { x: 20, y: 20 } });
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(120);
  check('键盘 → 切到第 2 / 4 篇', (await readerState()).page === '第 2 / 4 篇');
  await page.keyboard.press('End');
  await page.waitForTimeout(120);
  check('键盘 End 跳到最后一篇（第 4 / 4 篇）', (await readerState()).page === '第 4 / 4 篇');
  await page.keyboard.press('Home');
  await page.waitForTimeout(120);
  check('键盘 Home 跳到第一篇（第 1 / 4 篇）', (await readerState()).page === '第 1 / 4 篇');
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(120);
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(120);
  check('键盘 ← 回到第 1 / 4 篇', (await readerState()).page === '第 1 / 4 篇');
  await page.evaluate(() => document.querySelector('[data-action="reader-prev"]').click());
  await page.waitForTimeout(120);
  check('第一篇时点「上一篇」无变化（按钮禁用）', (await readerState()).page === '第 1 / 4 篇' && (await readerState()).prevDisabled === true);
  // 多段落文本在全文里保留换行
  await page.locator('[data-action="reader-last"]').click();
  await page.waitForTimeout(150);
  const paraText = await page.locator('.dhft-reader-text').evaluate((el) => ({ text: el.textContent, ws: getComputedStyle(el).whiteSpace, h: el.getBoundingClientRect().height, lh: parseFloat(getComputedStyle(el).lineHeight) }));
  check('全文查看保留原始换行（多段落）', paraText.ws === 'pre-wrap' && paraText.text.includes('\n\n第二段') && paraText.h >= paraText.lh * 3.5, JSON.stringify({ ws: paraText.ws, h: paraText.h }));
  // 系统返回键退出阅读器回到主界面（面板不关）
  await page.goBack();
  await page.waitForTimeout(300);
  rs = await readerState();
  check('返回键退出阅读器回到主界面，面板保持打开', !rs.open && rs.list && rs.panelOpen, JSON.stringify({ open: rs.open, list: rs.list, panel: rs.panelOpen }));
  // 返回列表按钮
  await readerBtn.click();
  await page.waitForTimeout(200);
  check('再次进入阅读器', (await readerState()).open);
  await page.locator('[data-action="reader-back"]').click();
  await page.waitForTimeout(300);
  rs = await readerState();
  check('「返回列表」图标按钮回到主界面', !rs.open && rs.list && rs.panelOpen);

  // 非当前篇点「跳转到这篇」：直接切换到该回复并关闭面板
  await readerBtn.click();
  await page.waitForTimeout(200);
  await page.locator('[data-action="reader-next"]').click();
  await page.waitForTimeout(150);
  await page.evaluate(() => { window.__calls.length = 0; });
  await page.locator('[data-action="reader-jump"]').click();
  await page.waitForTimeout(300);
  const jumpNonCur = await page.evaluate(() => ({ open: !document.getElementById('dhft-panel').hidden, swipe: window.SillyTavern.getContext().chat[1].swipe_id, call: window.__calls.filter((c) => c.fn === 'swipe.to').pop() }));
  check('第 2 篇点「跳转到这篇」切到该回复并关闭面板', !jumpNonCur.open && jumpNonCur.swipe === 1 && jumpNonCur.call && jumpNonCur.call.opts.forceSwipeId === 1, JSON.stringify(jumpNonCur));
  // 回到原点（第 1 条）恢复状态给后续测试
  await open();
  await page.locator('[data-action="origin"]').click();
  await page.waitForTimeout(250);
  check('恢复到第 1 条', (await swipeId()) === 0);

  // ===== 7. 编号输入：校验 + 跳转 =====
  await open();
  await page.evaluate(() => { window.__calls.length = 0; });
  await page.locator('.dhft-num-input').fill('99');
  await page.locator('[data-action="number-jump"]').click();
  await page.waitForTimeout(120);
  const err1 = await page.evaluate(() => ({ text: document.querySelector('.dhft-control-error')?.textContent || '', inputErr: document.querySelector('.dhft-num-input')?.classList.contains('error'), open: !document.getElementById('dhft-panel').hidden }));
  check('越界编号显示错误提示且面板不关', err1.text === '编号范围 1 ~ 4' && err1.inputErr && err1.open, JSON.stringify(err1));
  await page.locator('.dhft-num-input').fill('abc');
  await page.waitForTimeout(80);
  check('重新输入时清除错误', (await page.locator('.dhft-control-error').textContent()) === '');
  await page.locator('.dhft-num-input').press('Enter');
  await page.waitForTimeout(120);
  check('非整数提示「请输入整数」', (await page.locator('.dhft-control-error').textContent()) === '请输入整数');
  await page.locator('.dhft-num-input').fill('2');
  await page.locator('.dhft-num-input').press('Enter');
  await page.waitForTimeout(300);
  const callNum = await page.evaluate(() => window.__calls.filter((c) => c.fn === 'swipe.to').pop());
  check('输入 2 + 回车跳到第 2 条', callNum && callNum.opts.forceSwipeId === 1 && callNum.dir === 'right', JSON.stringify(callNum));
  check('跳转后面板关闭', await page.locator('#dhft-panel').isHidden());

  // ===== 8. 打开后进度反映当前所在位置 =====
  await open();
  check('重新打开后进度显示 2/4', (await progress()) === '2/4', await progress());
  check('当前高亮为第 2 条卡片', await page.locator('.dhft-swipe-card.active').getAttribute('data-index') === '1');
  check('重新打开时编号输入框已清空', (await page.locator('.dhft-num-input').inputValue()) === '');

  // ===== 9. 「回到原点」图标按钮 =====
  await page.evaluate(() => { window.__calls.length = 0; });
  await page.locator('[data-action="origin"]').click();
  await page.waitForTimeout(250);
  const callOrigin = await page.evaluate(() => window.__calls.filter((c) => c.fn === 'swipe.to').pop());
  check('「回到原点」跳到第 1 条且方向为 left', callOrigin && callOrigin.opts.forceSwipeId === 0 && callOrigin.dir === 'left', JSON.stringify(callOrigin));
  check('swipe_id 变为 0', (await swipeId()) === 0);

  // ===== 10. 预览列表点击卡片跳转 =====
  await page.evaluate(() => { window.__calls.length = 0; });
  await open();
  check('回到原点后进度显示 1/4', (await progress()) === '1/4', await progress());
  await page.locator('.dhft-swipe-card[data-index="2"]').click();
  await page.waitForTimeout(300);
  const call = await page.evaluate(() => window.__calls.find((c) => c.fn === 'swipe.to'));
  check('点击第 3 条卡片调用酒馆原生 swipe.to', call && call.opts.forceSwipeId === 2 && call.opts.forceMesId === 1 && call.opts.source === 'delete' && call.opts.repeated === false, JSON.stringify(call));
  check('跳转后 swipe_id 变为 2', (await swipeId()) === 2);
  check('跳转后面板自动关闭', await page.locator('#dhft-panel').isHidden());
  check('关闭后悬浮球重新出现', await page.locator('#dhft-floating-ball').isVisible());

  // ===== 11. 主题：强制浅色 / 深色 / 跟随酒馆 =====
  await open();
  check('跳转后进度显示 3/4', (await progress()) === '3/4', await progress());
  await page.locator('.dhft-header .stk-menu-wrap .stk-icon-button').click();
  await page.waitForTimeout(100);
  check('主题菜单展开三个选项', await page.locator('.dhft-header .stk-menu-item').count() === 3);
  await page.locator('.dhft-header .stk-menu-item', { hasText: '浅色' }).click();
  await page.waitForTimeout(200);
  check('强制浅色：root 带 stk-theme-light', await page.locator('#dhft-root').evaluate((el) => el.classList.contains('stk-theme-light')));
  const panelBg = () => page.locator('#dhft-panel').evaluate((el) => getComputedStyle(el).backgroundImage + ' | ' + getComputedStyle(el).backgroundColor);
  check('强制浅色：面板底色变浅', (await panelBg()).includes('255, 251, 252'), await panelBg());
  await page.screenshot({ path: path.join(__dirname, 'shot-main-light.png') });
  await page.locator('.dhft-header .stk-menu-wrap .stk-icon-button').click();
  await page.locator('.dhft-header .stk-menu-item', { hasText: '深色' }).click();
  await page.waitForTimeout(150);
  const darkBg = await panelBg();
  const darkTitle = await page.locator('.dhft-title').evaluate((el) => getComputedStyle(el).color);
  await page.locator('.dhft-header .stk-menu-wrap .stk-icon-button').click();
  await page.locator('.dhft-header .stk-menu-item', { hasText: '跟随酒馆' }).click();
  await page.waitForTimeout(150);
  const tavernDarkBg = await panelBg();
  check('跟随酒馆(酒馆深色) 与 强制深色 面板底色不同', darkBg !== tavernDarkBg, `dark=${darkBg} | tavern=${tavernDarkBg}`);
  check('跟随酒馆(酒馆深色) 面板底色取自酒馆主题色', tavernDarkBg.includes('33, 30, 36'), tavernDarkBg);
  await page.evaluate(() => { document.body.classList.add('light'); window.dispatchEvent(new Event('theme-updated')); });
  await page.waitForTimeout(150);
  check('跟随酒馆 + 酒馆浅色 => stk-tavern-light', await page.locator('#dhft-root').evaluate((el) => el.classList.contains('stk-tavern-light')));
  const lightBg = await panelBg();
  check('面板跟随酒馆浅色主题色（250,240,228 系）', lightBg.includes('250, 240, 228') && lightBg.includes('253, 248, 242') && lightBg.includes('252, 245, 236'), lightBg);
  const tavernTitle = await page.locator('.dhft-title').evaluate((el) => getComputedStyle(el).color);
  check('跟随酒馆浅色标题颜色来自酒馆正文色', tavernTitle === 'rgb(36, 34, 38)', tavernTitle);
  check('深色与跟随酒馆(浅色)标题色不同', darkTitle !== tavernTitle);
  await page.screenshot({ path: path.join(__dirname, 'shot-main-tavern-light.png') });
  await page.evaluate(() => { document.body.classList.remove('light'); window.dispatchEvent(new Event('theme-updated')); });
  await page.waitForTimeout(150);
  check('酒馆切回深色 => 跟随为深色', await page.locator('#dhft-root').evaluate((el) => !el.classList.contains('stk-tavern-light')));

  // ===== 12. 点击遮罩关闭 =====
  await page.mouse.click(30, 30);
  await page.waitForTimeout(250);
  check('点击遮罩关闭面板', await page.locator('#dhft-panel').isHidden());

  // ===== 13. 设置抽屉切换开关：悬浮球 / 魔法棒 =====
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
  await load();
  check('开关状态持久化（重载后悬浮球仍关闭）', await page.locator('#dhft-floating-ball').count() === 0);
  await page.locator('#dhft-settings input[data-setting="floatingBallEnabled"]').check();
  await page.waitForTimeout(100);

  // ===== 14. 魔法棒入口打开面板 =====
  await page.locator('#extensionsMenu [data-dhft-wand-entry]').click();
  await page.waitForTimeout(250);
  check('魔法棒入口能打开面板', await page.locator('#dhft-panel').isVisible());
  check('重载后打开显示的是主界面（阅读器不残留）', await page.evaluate(() => Boolean(document.querySelector('.dhft-main')) && !document.querySelector('.dhft-reader')));

  // ===== 15. 手机返回键关闭（history 栈） =====
  await page.goBack();
  await page.waitForTimeout(300);
  check('浏览器/手机返回键关闭面板', await page.locator('#dhft-panel').isHidden());

  // ===== 16. 生成中拦截 + 兜底直接改写 =====
  await open();
  check('重载后进度为 1/4', (await progress()) === '1/4', await progress());
  await page.evaluate(() => { window.__generating = true; });
  await page.locator('.dhft-swipe-card[data-index="3"]').click();
  await page.waitForTimeout(200);
  check('生成中不跳转（保持当前第 1 条）', (await swipeId()) === 0);
  check('生成中给出提示', await page.evaluate(() => window.__calls.some((c) => c.fn === 'toastr.warning' && c.t.includes('生成'))));
  await page.evaluate(() => { window.__generating = false; });
  await page.evaluate(() => { const m = window.SillyTavern.getContext().chat[1]; m.swipe_id = 3; m.mes = m.swipes[3]; });
  await page.waitForTimeout(100);
  await page.evaluate(() => { window.__swipeBackup = window.SillyTavern.getContext().swipe; window.SillyTavern.getContext().swipe = null; window.__calls.length = 0; });
  await page.locator('.dhft-swipe-card[data-index="0"]').click();
  await page.waitForTimeout(250);
  const fallback = await page.evaluate(() => ({ id: window.SillyTavern.getContext().chat[1].swipe_id, mes: window.SillyTavern.getContext().chat[1].mes, calls: window.__calls.map((c) => c.fn) }));
  check('兜底：直接改写 swipe_id 为 0', fallback.id === 0 && fallback.mes.startsWith('reply one'), JSON.stringify(fallback));
  check('兜底：刷新消息块并保存', fallback.calls.includes('updateMessageBlock') && fallback.calls.includes('saveChat'), JSON.stringify(fallback.calls));

  // ===== 17. 移动端布局 =====
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { window.SillyTavern.getContext().swipe = window.__swipeBackup; });
  await open();
  const mobile = await page.evaluate(() => {
    const panel = document.getElementById('dhft-panel').getBoundingClientRect();
    const c = document.querySelector('.dhft-controls');
    const cr = c.getBoundingClientRect();
    const kids = [...c.children].map((el) => el.getBoundingClientRect());
    const rows = new Set(kids.map((r) => Math.round(r.top))).size;
    return { panel: { x: panel.x, y: panel.y, w: panel.width, h: panel.height }, controlsOverflow: c.scrollWidth > c.clientWidth + 1, childrenInside: kids.every((r) => r.left >= cr.left - 1 && r.right <= cr.right + 1), rows, inputW: c.querySelector('.dhft-num-input').getBoundingClientRect().width };
  });
  check('手机端面板不超出视口', mobile.panel.x >= 0 && mobile.panel.y >= 0 && mobile.panel.x + mobile.panel.w <= 390 && mobile.panel.y + mobile.panel.h <= 844, JSON.stringify(mobile.panel));
  check('手机端操作条不溢出且单行排列', !mobile.controlsOverflow && mobile.childrenInside && mobile.rows === 1 && mobile.inputW <= 70, JSON.stringify({ overflow: mobile.controlsOverflow, inside: mobile.childrenInside, rows: mobile.rows, inputW: mobile.inputW }));
  const mobileMainH = mobile.panel.h;
  await page.locator('[data-action="open-reader"]').click();
  await page.waitForTimeout(200);
  const mobileReaderH = (await page.locator('#dhft-panel').boundingBox()).height;
  check('手机端进入全文查看后高度不变', Math.abs(mobileReaderH - mobileMainH) <= 0.5, `main=${mobileMainH} reader=${mobileReaderH}`);
  check('手机端面板高度为 100% 屏高（844px）', Math.abs(mobileMainH - 844) <= 1, `h=${mobileMainH}`);
  await page.locator('[data-action="reader-back"]').click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(__dirname, 'shot-mobile-main.png') });

  // ===== 18. Escape 关闭 =====
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  check('Esc 关闭面板', await page.locator('#dhft-panel').isHidden());

  // ===== 19. 清空缓存按钮 =====
  await page.setViewportSize({ width: 1280, height: 860 });
  await open();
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
    themeLight: document.getElementById('dhft-root').classList.contains('stk-theme-tavern'),
    lines: document.querySelector('#dhft-settings select[data-setting="previewLines"]')?.value,
    panelOpen: !document.getElementById('dhft-panel').hidden,
    ballCount: document.querySelectorAll('#dhft-floating-ball').length,
    wandCount: document.querySelectorAll('#extensionsMenu [data-dhft-wand-entry]').length,
  }));
  check('清空缓存：删除了本插件全部 localStorage 键', keysBefore.length >= 2 && cleared.keys.length === 0, `before=${keysBefore.join(',')} after=${cleared.keys.join(',')}`);
  check('清空缓存：回到默认主题/预览行数', cleared.themeLight && cleared.lines === '7', JSON.stringify(cleared));
  check('清空缓存：给出成功提示且面板、悬浮球、魔法棒仍在', cleared.toast.includes('已清空本地缓存') && cleared.panelOpen && cleared.ballCount === 1 && cleared.wandCount === 1, JSON.stringify(cleared));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

  // ===== 20. 热重载不重复挂载 =====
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
