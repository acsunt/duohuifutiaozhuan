(() => {
  'use strict';

  // ============================================================
  // 常量与状态
  // ============================================================
  const DISPLAY_NAME = '多回复跳转';
  const ROOT_ID = 'dhft-root';
  const PANEL_ID = 'dhft-panel';
  const BALL_ID = 'dhft-floating-ball';
  const SETTINGS_ID = 'dhft-settings';
  const STORAGE_PREFIX = 'dhft.';
  const TAB_KEY = `${STORAGE_PREFIX}tab`;
  const THEME_KEY = `${STORAGE_PREFIX}theme`;
  const BALL_POS_KEY = `${STORAGE_PREFIX}ball-position`;
  const SETTINGS_KEY = `${STORAGE_PREFIX}settings`;

  const TABS = [
    { key: 'fast', label: '快速', icon: 'fa-solid fa-bolt' },
    { key: 'number', label: '编号', icon: 'fa-solid fa-hashtag' },
    { key: 'preview', label: '预览', icon: 'fa-solid fa-list' },
  ];
  const TAB_KEYS = TABS.map((tab) => tab.key);
  const DEFAULT_TAB = 'fast';
  const PREVIEW_LINES_VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const DEFAULT_PREVIEW_LINES = 7;
  const DEFAULT_SETTINGS = {
    floatingBallEnabled: true,
    magicWandEnabled: true,
    previewLines: DEFAULT_PREVIEW_LINES,
  };
  // 悬浮球图标：分支（git branch）样式，对应「多回复分支跳转」
  const BALL_SVG = '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="14" cy="11" r="3.8"/><circle cx="14" cy="37" r="3.8"/><circle cx="34" cy="11" r="3.8"/><path d="M14 14.8v18.4"/><path d="M34 14.8v3.4a6 6 0 0 1-6 6h-6a8 8 0 0 0-8 8"/></svg>';

  const previousInstance = window.DuoHuiFuTiaoZhuan;
  previousInstance?.dispose?.();
  document.querySelectorAll(`#${ROOT_ID}, #${BALL_ID}, #${SETTINGS_ID}, [data-dhft-wand-entry]`).forEach((node) => node.remove());

  // 套件（st-plugin-kit/js/*.js）已打包在本文件开头，这里直接取用
  const K = window.STPluginKit;
  if (!K?.html) throw new Error('多回复跳转：UI 套件未加载');
  const { html } = K;

  const context = () => window.SillyTavern?.getContext?.() ?? {};
  const storage = (() => {
    try { return window.localStorage; } catch { return null; }
  })();

  let disposed = false;
  let listeners = [];
  let drawerObserver = null;
  let overlay = null;
  let backdrop = null;
  let theme = null;
  let ball = null;
  let wand = null;
  let drawer = null;
  let nav = null;
  let instanceId = '';

  let settings = { ...DEFAULT_SETTINGS };
  let themeMenuOpen = false;
  let activeTab = readStoredTab();
  let inputNumber = '';
  let inputError = '';
  const expandedSwipes = new Set();
  let numberPreviewExpanded = false;
  let readerOpen = false;
  let readerIndex = 0;
  let readerSuppressRender = false;
  let lastHistoryLayers = [];

  // ============================================================
  // 本地存储：设置 / Tab
  // ============================================================
  function readJson(key, fallback) {
    try {
      const raw = storage?.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  function writeJson(key, value) {
    try { storage?.setItem(key, JSON.stringify(value)); } catch { /* 存储不可用时仅本次生效 */ }
  }

  function normalizePreviewLines(value) {
    const n = Number(value);
    return Number.isInteger(n) && n >= 1 && n <= 10 ? n : DEFAULT_PREVIEW_LINES;
  }

  function readSettings() {
    const stored = readJson(SETTINGS_KEY, {});
    return {
      floatingBallEnabled: stored?.floatingBallEnabled !== false,
      magicWandEnabled: stored?.magicWandEnabled !== false,
      previewLines: normalizePreviewLines(stored?.previewLines),
    };
  }

  function saveSettings() {
    writeJson(SETTINGS_KEY, settings);
  }

  function readStoredTab() {
    try {
      const stored = storage?.getItem(TAB_KEY);
      return TAB_KEYS.includes(stored) ? stored : DEFAULT_TAB;
    } catch {
      return DEFAULT_TAB;
    }
  }

  function setActiveTab(tab, { persist = true } = {}) {
    if (!TAB_KEYS.includes(tab)) return;
    activeTab = tab;
    if (persist) {
      try { storage?.setItem(TAB_KEY, tab); } catch { /* ignore */ }
    }
  }

  // ============================================================
  // 读取酒馆当前楼层的 swipes
  // ============================================================
  function normalizeSwipes(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.map((item) => (typeof item === 'string' ? item : ''));
  }

  // 从最后一条消息往前找，返回最近一条有多个备选回复的 AI 楼层：
  // { messageId, swipes, currentSwipeId }；没有时返回 null
  function readLastAiMessage() {
    const chat = Array.isArray(context().chat) ? context().chat : [];
    for (let index = chat.length - 1; index >= 0; index -= 1) {
      const message = chat[index];
      if (!message || message.is_user || !Array.isArray(message.swipes)) continue;
      if (message.extra?.swipeable === false || message.extra?.isSmallSys) continue;
      const swipes = normalizeSwipes(message.swipes);
      if (swipes.length <= 1) continue;
      const rawId = Number(message.swipe_id ?? 0);
      const currentSwipeId = Number.isInteger(rawId)
        ? Math.min(Math.max(rawId, 0), swipes.length - 1)
        : 0;
      return { messageId: index, swipes, currentSwipeId };
    }
    return null;
  }

  function notify(kind, text) {
    const api = window.toastr?.[kind] || window.toastr?.info;
    if (typeof api === 'function') {
      try { api.call(window.toastr, text, DISPLAY_NAME); return; } catch { /* ignore */ }
    }
    console.info(`[${DISPLAY_NAME}] ${text}`);
  }

  // ============================================================
  // 跳转到指定 swipe
  // ============================================================
  async function jumpToSwipe(targetId) {
    const ctx = context();
    const data = readLastAiMessage();
    if (!data) {
      notify('warning', '当前没有可跳转的回复');
      return false;
    }
    const target = Math.min(Math.max(Math.trunc(Number(targetId)) || 0, 0), data.swipes.length - 1);
    if (target === data.currentSwipeId) {
      notify('info', `当前已经在第 ${target + 1} 个回复`);
      return false;
    }
    if (ctx.isGenerating?.()) {
      notify('warning', '正在生成回复，请稍后再跳转');
      return false;
    }
    const swipeApi = ctx.swipe;
    if (typeof swipeApi?.to === 'function') {
      const state = typeof swipeApi.state === 'function' ? swipeApi.state() : 'none';
      if (state == null || state === 'none') {
        const direction = target > data.currentSwipeId ? 'right' : 'left';
        try {
          // source 用 'delete'：酒馆 1.15 ~ 最新版都认，跳过「仅最后一条消息可滑动」等限制，
          // 同时仍走酒馆原生流程（同步 mes、重绘、保存聊天）。
          await swipeApi.to(null, direction, {
            source: 'delete',
            repeated: false,
            forceMesId: data.messageId,
            forceSwipeId: target,
          });
          if (readLastAiMessage()?.currentSwipeId === target) return true;
        } catch (error) {
          console.warn(`[${DISPLAY_NAME}] 酒馆原生 swipe 跳转失败，尝试直接改写楼层`, error);
        }
      }
    }
    return resetToSwipe(data, target);
  }

  // 兜底：酒馆没有可用的 swipe API（或原生调用未生效）时，直接改写 swipes 并刷新消息块
  async function resetToSwipe(data, targetId) {
    const ctx = context();
    const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
    const message = chat[data.messageId];
    if (!message) return false;
    const previousId = message.swipe_id;
    const previousMes = message.mes;
    const info = Array.isArray(message.swipe_info) ? message.swipe_info[targetId] : null;
    const previous = {
      swipe_id: previousId,
      mes: previousMes,
      send_date: message.send_date,
      gen_started: message.gen_started,
      gen_finished: message.gen_finished,
      extra: message.extra,
    };
    message.swipe_id = targetId;
    message.mes = data.swipes[targetId];
    if (info && typeof info === 'object') {
      message.send_date = info.send_date;
      message.gen_started = info.gen_started;
      message.gen_finished = info.gen_finished;
      message.extra = info.extra && typeof info.extra === 'object' ? JSON.parse(JSON.stringify(info.extra)) : {};
    }
    try {
      ctx.updateMessageBlock?.(data.messageId, message);
      ctx.swipe?.refresh?.();
      await ctx.saveChat?.();
      return true;
    } catch (error) {
      console.warn(`[${DISPLAY_NAME}] 刷新消息失败，已还原楼层`, error);
      Object.assign(message, previous);
      try { ctx.updateMessageBlock?.(data.messageId, message); } catch { /* ignore */ }
      return false;
    }
  }

  // ============================================================
  // 主题：交给 STPluginKit（跟随酒馆 / 深色 / 浅色，监听 theme-updated）
  // 「跟随酒馆」时额外把酒馆主题的底色/文字/强调色映射到面板变量上，
  // 这样和固定的「深色」模式有明确区别（深色是中性石墨色 + 蓝色强调）。
  // ============================================================
  const TAVERN_VARS = [
    '--dhft-panel-solid', '--dhft-panel-top', '--dhft-panel-bottom',
    '--dhft-title', '--dhft-text', '--dhft-muted',
    '--dhft-tab-active-text', '--dhft-active-border', '--dhft-active-bg', '--dhft-active-text',
  ];

  function parseColor(value) {
    const text = String(value || '').trim();
    const rgb = text.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)$/i);
    if (rgb) return { r: +rgb[1], g: +rgb[2], b: +rgb[3], a: rgb[4] === undefined ? 1 : +rgb[4] };
    const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (hex) {
      const raw = hex[1].length === 3 ? hex[1].split('').map((ch) => `${ch}${ch}`).join('') : hex[1];
      return { r: parseInt(raw.slice(0, 2), 16), g: parseInt(raw.slice(2, 4), 16), b: parseInt(raw.slice(4, 6), 16), a: 1 };
    }
    return null;
  }

  const mixColor = (a, b, t) => ({ r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t, a: 1 });
  const overColor = (fg, bg) => ({
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  });
  const rgbString = (c) => `rgb(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)})`;
  const rgbaString = (c, alpha) => `rgba(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}, ${alpha})`;
  const WHITE = { r: 255, g: 255, b: 255, a: 1 };
  const BLACK = { r: 0, g: 0, b: 0, a: 1 };

  function applyTavernVars(enabled) {
    const hosts = [overlay?.root, drawer?.element()].filter(Boolean);
    if (!hosts.length) return;
    if (!enabled) {
      hosts.forEach((host) => TAVERN_VARS.forEach((name) => host.style.removeProperty(name)));
      return;
    }
    let styles;
    try { styles = window.getComputedStyle(document.body); } catch { return; }
    const isLight = Boolean(K.isTavernLightTheme?.());
    const bodyColor = parseColor(styles.color) || (isLight ? { r: 36, g: 34, b: 38, a: 1 } : { r: 238, g: 238, b: 238, a: 1 });
    const pageBg = parseColor(styles.backgroundColor) || (isLight ? WHITE : { r: 30, g: 30, b: 34, a: 1 });
    const tintRaw = parseColor(styles.getPropertyValue('--SmartThemeBlurTintColor')) || bodyColor;
    const tint = overColor(tintRaw, overColor(pageBg, isLight ? WHITE : BLACK));
    const body = overColor(bodyColor, tint);
    const quote = parseColor(styles.getPropertyValue('--SmartThemeQuoteColor'));
    const em = parseColor(styles.getPropertyValue('--SmartThemeEmColor'));

    const vars = {
      '--dhft-panel-solid': rgbString(tint),
      '--dhft-panel-top': rgbString(mixColor(tint, WHITE, isLight ? 0.5 : 0.05)),
      '--dhft-panel-bottom': rgbString(mixColor(tint, isLight ? WHITE : BLACK, isLight ? 0.3 : 0.14)),
      '--dhft-title': rgbString(body),
      '--dhft-text': rgbString(mixColor(body, tint, 0.18)),
    };
    if (quote) vars['--dhft-muted'] = rgbString(overColor(quote, tint));
    if (em) {
      const accent = overColor(em, tint);
      vars['--dhft-tab-active-text'] = rgbString(accent);
      if (isLight) {
        vars['--dhft-active-border'] = rgbaString(accent, 0.55);
        vars['--dhft-active-bg'] = rgbaString(accent, 0.1);
        vars['--dhft-active-text'] = rgbString(mixColor(accent, BLACK, 0.55));
      } else {
        // 深色下选中项降低亮度：淡一点的底色/描边，文字混入中灰，避免刺眼
        const MID_GRAY = { r: 165, g: 165, b: 170, a: 1 };
        vars['--dhft-active-border'] = rgbaString(accent, 0.32);
        vars['--dhft-active-bg'] = rgbaString(accent, 0.08);
        vars['--dhft-active-text'] = rgbString(mixColor(accent, MID_GRAY, 0.35));
      }
    }
    hosts.forEach((host) => Object.entries(vars).forEach(([name, value]) => host.style.setProperty(name, value)));
  }

  function applyTheme() {
    const mode = theme?.mode?.() || 'tavern';
    applyTavernVars(mode === 'tavern');
    theme?.apply?.();
  }

  // ============================================================
  // 面板渲染
  // ============================================================
  function plainText(text) {
    return String(text ?? '').replace(/<[^>]*>/g, '').trim();
  }

  function selectedPreview(swipes) {
    if (!inputNumber) return '';
    const n = Number(inputNumber);
    if (!Number.isInteger(n) || n < 1 || n > swipes.length) return '';
    return plainText(swipes[n - 1]);
  }

  function renderHeader() {
    return html('div', { class: 'stk-header dhft-header' }, [
      html('h2', { class: 'dhft-title', text: '🦋 记忆跳转' }),
      html('div', { class: 'dhft-header-actions' }, [
        html('button', {
          class: 'stk-icon-button dhft-clear-cache-button',
          type: 'button',
          'data-action': 'clear-cache',
          'aria-label': '清空本地缓存',
          title: '清空本地缓存（主题、Tab、设置、悬浮球位置）',
          onclick: () => clearLocalCache(),
        }, [html('span', { class: 'fa-solid fa-broom', 'aria-hidden': 'true' })]),
        K.renderThemeMenu(theme, {
          open: themeMenuOpen,
          onToggle: () => { themeMenuOpen = !themeMenuOpen; render(); },
          onSelect: () => { themeMenuOpen = false; render(); },
        }),
        html('button', {
          class: 'stk-icon-button stk-close-button',
          type: 'button',
          'aria-label': '关闭',
          title: '关闭',
          onclick: () => closePanel(),
        }, [html('span', { text: '×', 'aria-hidden': 'true' })]),
      ]),
    ]);
  }

  function renderTabBar() {
    return html('div', { class: 'dhft-tab-bar', role: 'tablist', 'aria-label': '跳转方式' }, TABS.map((tab) => html('button', {
      class: `dhft-tab-btn${activeTab === tab.key ? ' active' : ''}`,
      type: 'button',
      role: 'tab',
      'data-tab': tab.key,
      'aria-selected': String(activeTab === tab.key),
      onclick: () => {
        if (readerOpen) {
          // 阅读中切换 Tab：退出全文查看并按新 Tab 渲染
          setActiveTab(tab.key);
          exitReader();
          return;
        }
        setActiveTab(tab.key);
        render();
      },
    }, [
      html('i', { class: `${tab.icon} dhft-tab-icon`, 'aria-hidden': 'true' }),
      html('span', { text: tab.label }),
    ])));
  }

  function renderFastTab(data) {
    const total = data?.swipes.length ?? 0;
    const current = data ? data.currentSwipeId + 1 : 0;
    return html('div', { class: 'dhft-tab-content dhft-tab-fast' }, [
      html('div', { class: 'dhft-info-card' }, [
        html('p', { class: 'dhft-info-text' }, [
          '时空里共有 ',
          html('span', { class: 'dhft-info-num hot', text: String(total) }),
          ' 个切片',
        ]),
        html('p', { class: 'dhft-hint-text dhft-mt-1', text: data ? `目前停留在第 ${current} 个` : '当前没有可跳转的回复' }),
      ]),
      html('button', {
        class: 'dhft-jump-btn',
        type: 'button',
        disabled: !data,
        onclick: () => handleJump(0),
      }, [
        html('i', { class: 'fa-solid fa-backward-fast', 'aria-hidden': 'true' }),
        html('span', { text: '回到原点' }),
      ]),
    ]);
  }

  function expandButton(expanded, label) {
    return html('button', {
      class: `dhft-expand-btn${expanded ? ' expanded' : ''}`,
      type: 'button',
      'data-expand': label,
      'aria-expanded': String(expanded),
      'aria-label': expanded ? '收起' : '展开全文',
      title: expanded ? '收起' : '展开全文',
      hidden: true,
      onclick: (event) => {
        event.stopPropagation();
        toggleExpand(label);
      },
      onkeydown: (event) => event.stopPropagation(),
      onpointerdown: (event) => event.stopPropagation(),
    }, [
      html('i', { class: `fa-solid ${expanded ? 'fa-chevron-up' : 'fa-chevron-down'}`, 'aria-hidden': 'true' }),
      html('span', { class: 'dhft-expand-label', text: expanded ? '收起' : '展开全文' }),
    ]);
  }

  function previewBoxNode(preview) {
    if (!preview) return null;
    const expanded = numberPreviewExpanded;
    return html('div', { class: `dhft-preview-box${expanded ? ' expanded' : ''}`, 'data-clamp-holder': 'number' }, [
      html('div', { class: 'dhft-quote-mark', 'aria-hidden': 'true', text: '"' }),
      html('span', { class: `dhft-preview-text${expanded ? '' : ' clamped'}`, 'data-clamp': 'number', text: preview }),
      expandButton(expanded, 'number'),
    ]);
  }

  function renderNumberTab(data) {
    const swipes = data?.swipes ?? [];
    return html('div', { class: 'dhft-tab-content dhft-tab-number' }, [
      html('p', { class: 'dhft-input-label', text: `前往指定的备用回复 (1 ~ ${swipes.length})` }),
      html('div', { class: 'dhft-input-row' }, [
        html('input', {
          class: `dhft-num-input${inputError ? ' error' : ''}`,
          type: 'text',
          inputmode: 'numeric',
          placeholder: '输入数字...',
          'aria-label': '回复编号',
          value: inputNumber,
          oninput: (event) => {
            inputNumber = event.target.value;
            inputError = '';
            numberPreviewExpanded = false;
            updateNumberFeedback(swipes);
          },
          onkeydown: (event) => {
            if (event.key === 'Enter') { event.preventDefault(); handleNumberJump(); }
            if (event.key === 'Escape') { event.preventDefault(); closePanel(); }
          },
        }),
        html('button', { class: 'dhft-go-btn', type: 'button', onclick: () => handleNumberJump() }, [html('span', { text: 'GO' })]),
      ]),
      html('div', { class: 'dhft-error-container' }, [
        inputError ? html('p', { class: 'dhft-error-text', text: inputError }) : null,
      ]),
      html('div', { class: 'dhft-preview-region' }, [previewBoxNode(selectedPreview(swipes))]),
    ]);
  }

  // 输入编号时只更新错误提示和预览区，避免整块重渲染导致输入框失焦
  function updateNumberFeedback(swipes) {
    const errorBox = overlay.panel.querySelector('.dhft-error-container');
    const region = overlay.panel.querySelector('.dhft-preview-region');
    if (errorBox) errorBox.replaceChildren(inputError ? html('p', { class: 'dhft-error-text', text: inputError }) : '');
    if (region) {
      const box = previewBoxNode(selectedPreview(swipes));
      region.replaceChildren(...(box ? [box] : []));
      refreshClampState(region);
    }
    overlay.panel.querySelector('.dhft-num-input')?.classList.toggle('error', Boolean(inputError));
  }

  function renderPreviewTab(data) {
    const swipes = data?.swipes ?? [];
    const current = data?.currentSwipeId ?? -1;
    if (!swipes.length) {
      return html('div', { class: 'dhft-tab-content dhft-tab-preview' }, [
        html('p', { class: 'dhft-hint-text dhft-empty', text: '当前没有可跳转的回复' }),
      ]);
    }
    const list = html('div', { class: 'dhft-tab-preview' }, swipes.map((swipe, index) => {
      const active = index === current;
      const expanded = expandedSwipes.has(0);
      const key = String(index);
      return html('div', {
        class: `dhft-swipe-card${active ? ' active' : ''}${expanded ? ' expanded' : ''}`,
        role: 'button',
        tabindex: '0',
        'data-index': index,
        'data-clamp-holder': key,
        'aria-current': active ? 'true' : null,
        onclick: () => handleJump(index),
        onkeydown: (event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            handleJump(index);
          }
        },
      }, [
        // 编号作为行内小标签放在正文开头，不再单独占一列，正文左右边距保持紧凑
        html('span', { class: `dhft-swipe-text${active ? ' active' : ''}${expanded ? '' : ' clamped'}`, 'data-clamp': key }, [
          html('span', { class: `dhft-swipe-badge${active ? ' active' : ''}`, text: String(index + 1) }),
          plainText(swipe),
        ]),
        expandButton(expanded, key),
      ]);
    }));
    return html('div', { class: 'dhft-tab-content dhft-tab-preview-wrap' }, [
      html('div', { class: 'dhft-preview-bar' }, [
        html('span', { class: 'dhft-preview-count', text: `共 ${swipes.length} 个切片` }),
        html('button', {
          class: 'dhft-pill-btn dhft-reader-open',
          type: 'button',
          'data-action': 'open-reader',
          title: '全文查看：一页一篇，左右箭头切换',
          onclick: () => openReader(Math.max(current, 0)),
        }, [
          html('i', { class: 'fa-solid fa-book-open', 'aria-hidden': 'true' }),
          html('span', { text: '全文查看' }),
        ]),
      ]),
      list,
    ]);
  }

  // ---------- 全文查看（阅读器）：一页显示一篇完整回复，左右箭头切换 ----------
  function openReader(index) {
    const data = readLastAiMessage();
    const total = data?.swipes.length ?? 0;
    if (!total) return;
    readerIndex = Math.min(Math.max(index, 0), total - 1);
    if (!readerOpen) {
      readerOpen = true;
      nav.push('reader');
    }
    render();
  }

  function exitReader(fromHistory = false) {
    if (!readerOpen) return;
    readerOpen = false;
    if (fromHistory) {
      render();
      return;
    }
    readerSuppressRender = true;
    nav.back();
  }

  function goReader(delta) {
    const data = readLastAiMessage();
    const total = data?.swipes.length ?? 0;
    if (!total) return;
    const next = Math.min(Math.max(readerIndex + delta, 0), total - 1);
    if (next === readerIndex) return;
    readerIndex = next;
    render();
  }

  function renderReader(data) {
    const swipes = data?.swipes ?? [];
    const total = swipes.length;
    if (!total) {
      return html('div', { class: 'dhft-tab-content dhft-tab-preview' }, [
        html('p', { class: 'dhft-hint-text dhft-empty', text: '当前没有可跳转的回复' }),
      ]);
    }
    const index = Math.min(Math.max(readerIndex, 0), total - 1);
    readerIndex = index;
    const active = index === (data.currentSwipeId ?? -1);
    return html('div', { class: 'dhft-tab-content dhft-reader' }, [
      html('div', { class: 'dhft-reader-bar' }, [
        html('button', {
          class: 'dhft-pill-btn',
          type: 'button',
          'data-action': 'reader-back',
          title: '返回预览列表',
          onclick: () => exitReader(),
        }, [
          html('i', { class: 'fa-solid fa-arrow-left', 'aria-hidden': 'true' }),
          html('span', { text: '返回列表' }),
        ]),
        html('div', { class: 'dhft-reader-pager' }, [
          html('button', {
            class: 'dhft-pill-btn dhft-reader-arrow',
            type: 'button',
            'data-action': 'reader-prev',
            'aria-label': '上一篇',
            title: '上一篇',
            disabled: index <= 0,
            onclick: () => goReader(-1),
          }, [html('i', { class: 'fa-solid fa-chevron-left', 'aria-hidden': 'true' })]),
          html('span', { class: 'dhft-reader-page', text: `第 ${index + 1} / ${total} 篇` }),
          html('button', {
            class: 'dhft-pill-btn dhft-reader-arrow',
            type: 'button',
            'data-action': 'reader-next',
            'aria-label': '下一篇',
            title: '下一篇',
            disabled: index >= total - 1,
            onclick: () => goReader(1),
          }, [html('i', { class: 'fa-solid fa-chevron-right', 'aria-hidden': 'true' })]),
        ]),
        html('button', {
          class: 'dhft-pill-btn dhft-reader-jump',
          type: 'button',
          'data-action': 'reader-jump',
          title: active ? '当前正显示这篇回复' : '跳转到这篇回复',
          disabled: active,
          onclick: () => handleJump(index),
        }, [
          html('i', { class: active ? 'fa-solid fa-check' : 'fa-solid fa-location-arrow', 'aria-hidden': 'true' }),
          html('span', { text: active ? '当前回复' : '跳转到这篇' }),
        ]),
      ]),
      html('div', { class: 'dhft-reader-scroll', tabindex: '0', role: 'region', 'aria-label': `第 ${index + 1} 篇全文` }, [
        html('article', { class: `dhft-reader-card${active ? ' active' : ''}`, 'data-reader-index': index }, [
          active ? html('span', { class: 'dhft-reader-current', text: '当前显示中' }) : null,
          html('div', { class: 'dhft-reader-text', text: plainText(swipes[index]) || '（空内容）' }),
        ]),
      ]),
    ]);
  }

  // 按「预览显示行数」判断哪些卡片/预览框被截断：只有被截断或已展开的才显示折叠按钮
  function refreshClampState(scope) {
    const rootEl = scope || overlay?.panel;
    if (!rootEl) return;
    const limit = normalizePreviewLines(settings.previewLines);
    rootEl.querySelectorAll('[data-clamp]').forEach((text) => {
      const holder = text.closest('[data-clamp-holder]');
      const btn = holder?.querySelector('[data-expand]');
      if (!btn || !holder) return;
      const expanded = holder.classList.contains('expanded');
      const wasClamped = text.classList.contains('clamped');
      // 先去掉截断量出全文高度：只有超过设定行数的卡片才需要折叠/展开按钮
      text.classList.remove('clamped');
      const lineHeight = parseFloat(getComputedStyle(text).lineHeight) || 24;
      const fullHeight = text.scrollHeight;
      if (!expanded && wasClamped) text.classList.add('clamped');
      const show = fullHeight > lineHeight * limit + 2;
      btn.hidden = !show;
      holder.classList.toggle('has-expand', show);
    });
  }

  function toggleExpand(key) {
    if (key === 'number') {
      numberPreviewExpanded = !numberPreviewExpanded;
      const region = overlay?.panel.querySelector('.dhft-preview-region');
      const data = readLastAiMessage();
      const box = previewBoxNode(selectedPreview(data?.swipes ?? []));
      if (region) {
        region.replaceChildren(...(box ? [box] : []));
        refreshClampState(region);
      }
      return;
    }
    // 预览页的每张卡片共用同一个展开状态：展开/收起的是「全文预览」，所有卡片一起变化
    const expanded = !expandedSwipes.has(0);
    expandedSwipes.clear();
    if (expanded) expandedSwipes.add(0);
    const list = overlay?.panel.querySelector('.dhft-tab-preview');
    if (!list) return;
    list.querySelectorAll('.dhft-swipe-card').forEach((card) => {
      card.classList.toggle('expanded', expanded);
      const text = card.querySelector('[data-clamp]');
      text?.classList.toggle('clamped', !expanded);
      const btn = card.querySelector('[data-expand]');
      if (btn) {
        btn.classList.toggle('expanded', expanded);
        btn.setAttribute('aria-expanded', String(expanded));
        btn.setAttribute('aria-label', expanded ? '收起' : '展开全文');
        btn.title = expanded ? '收起' : '展开全文';
        const icon = btn.querySelector('i');
        if (icon) icon.className = `fa-solid ${expanded ? 'fa-chevron-up' : 'fa-chevron-down'}`;
        const labelEl = btn.querySelector('.dhft-expand-label');
        if (labelEl) labelEl.textContent = expanded ? '收起' : '展开全文';
      }
    });
    refreshClampState(list);
  }

  function renderFooter(data) {
    const alive = (data?.swipes.length ?? 0) > 1;
    return html('div', { class: 'dhft-footer' }, [
      html('div', { class: 'dhft-pulse-ring' }, [
        html('span', { class: `dhft-footer-dot${alive ? ' alive' : ''}` }),
      ]),
      html('span', { text: '全部扫描完成' }),
    ]);
  }

  function render() {
    if (!overlay) return;
    overlay.panel.style.setProperty('--dhft-preview-lines', String(normalizePreviewLines(settings.previewLines)));
    applyTheme();
    const scrollTop = overlay.panel.querySelector('.dhft-tab-preview')?.scrollTop ?? 0;
    const data = readLastAiMessage();
    if (activeTab !== 'preview') readerOpen = false;
    let content;
    if (activeTab === 'number') content = renderNumberTab(data);
    else if (activeTab === 'preview') content = readerOpen ? renderReader(data) : renderPreviewTab(data);
    else content = renderFastTab(data);
    overlay.panel.replaceChildren(
      html('div', { class: 'dhft-deco-bar', 'aria-hidden': 'true' }),
      renderHeader(),
      renderTabBar(),
      content,
      renderFooter(data),
    );
    const list = overlay.panel.querySelector('.dhft-tab-preview');
    if (list && scrollTop) list.scrollTop = Math.min(scrollTop, Math.max(0, list.scrollHeight - list.clientHeight));
    refreshClampState(overlay.panel);
    if (activeTab === 'number') overlay.panel.querySelector('.dhft-num-input')?.focus({ preventScroll: true });
  }

  // ============================================================
  // 跳转操作
  // ============================================================
  async function handleJump(index) {
    const data = readLastAiMessage();
    if (!data) {
      notify('warning', '当前没有可跳转的回复');
      render();
      return;
    }
    const target = Math.min(Math.max(Math.trunc(Number(index)) || 0, 0), data.swipes.length - 1);
    if (target === data.currentSwipeId) {
      notify('info', `当前已经在第 ${target + 1} 个回复`);
      return;
    }
    if (context().isGenerating?.()) {
      notify('warning', '正在生成回复，请稍后再跳转');
      return;
    }
    closePanel();
    const ok = await jumpToSwipe(target);
    if (!ok) notify('warning', '跳转失败，请稍后重试');
  }

  async function handleNumberJump() {
    const data = readLastAiMessage();
    if (!data) {
      inputError = '当前没有可跳转的回复';
      updateNumberFeedback([]);
      return;
    }
    const swipes = data.swipes;
    const n = Number(inputNumber);
    inputError = '';
    if (!inputNumber || !Number.isInteger(n)) {
      inputError = '请输入整数';
      updateNumberFeedback(swipes);
      return;
    }
    if (n < 1 || n > swipes.length) {
      inputError = `编号范围 1 ~ ${swipes.length}`;
      updateNumberFeedback(swipes);
      return;
    }
    updateNumberFeedback(swipes);
    await handleJump(n - 1);
  }

  // ============================================================
  // 面板开关 + 分层历史（手机返回键逐层关闭）
  // ============================================================
  function setPanelVisible(visible) {
    if (!overlay) return;
    overlay.panel.hidden = !visible;
    if (backdrop) backdrop.hidden = !visible;
    if (visible) {
      ball?.hide();
    } else {
      themeMenuOpen = false;
      readerOpen = false;
      readerSuppressRender = false;
      lastHistoryLayers = [];
      if (settings.floatingBallEnabled) ball?.show();
    }
  }

  function openPanel() {
    if (disposed || !overlay) return;
    setPanelVisible(true);
    if (!nav.depth()) nav.push('panel');
    render();
  }

  function closePanel() {
    if (!overlay || overlay.panel.hidden) return;
    if (nav?.depth()) nav.close();
    else setPanelVisible(false);
  }

  function onHistoryChange(layers) {
    const wasReader = lastHistoryLayers.includes('reader');
    const nowReader = layers.includes('reader');
    lastHistoryLayers = layers.slice();
    if (!layers.length) {
      readerSuppressRender = false;
      setPanelVisible(false);
      return;
    }
    if (wasReader && !nowReader) {
      // 系统返回键 / 切换 Tab 退出阅读器：回到预览列表
      readerSuppressRender = false;
      readerOpen = false;
      if (overlay && !overlay.panel.hidden) render();
    }
  }

  function onHistoryExit() {
    setPanelVisible(false);
  }

  // ============================================================
  // 清空本地缓存：删掉本插件写入 localStorage 的全部键并重置内存状态
  // ============================================================
  function clearLocalCache() {
    let removed = 0;
    try {
      if (storage) {
        const keys = [];
        for (let i = 0; i < storage.length; i += 1) {
          const key = storage.key(i);
          if (key && key.startsWith(STORAGE_PREFIX)) keys.push(key);
        }
        keys.forEach((key) => { storage.removeItem(key); removed += 1; });
      }
    } catch { /* 存储不可用时只重置内存状态 */ }

    settings = { ...DEFAULT_SETTINGS };
    setActiveTab(DEFAULT_TAB, { persist: false });
    inputNumber = '';
    inputError = '';
    expandedSwipes.clear();
    numberPreviewExpanded = false;
    themeMenuOpen = false;
    readerIndex = 0;

    // 悬浮球位置回到默认
    ball?.destroy();
    createBall();
    renderSettings();
    syncEntryPoints();
    applyTheme();
    if (overlay && !overlay.panel.hidden) render();
    notify('success', removed ? `已清空本地缓存（${removed} 项），已恢复默认` : '本地缓存已是空的，已恢复默认');
  }

  // ============================================================
  // 入口：悬浮球 + 魔法棒（扩展列表），各自可开关
  // ============================================================
  function createBall() {
    ball = K.createFloatingBall({
      id: BALL_ID,
      label: DISPLAY_NAME,
      icon: BALL_SVG,
      storageKey: BALL_POS_KEY,
      clickTolerance: 4,
      onOpen: openPanel,
    });
    return ball;
  }

  function syncEntryPoints() {
    if (!overlay) return;
    if (settings.floatingBallEnabled) {
      ball.mount(overlay.root);
      if (overlay.panel.hidden) ball.show();
      else ball.hide();
    } else {
      ball.destroy();
    }
    if (settings.magicWandEnabled) wand.mount();
    else wand.unmount();
  }

  function settingsToggle(key, label) {
    return html('label', { class: 'stk-setting-label dhft-setting-label' }, [
      html('input', { type: 'checkbox', 'data-setting': key, checked: Boolean(settings[key]) }),
      html('span', { text: label }),
    ]);
  }

  function previewLinesControl() {
    return html('label', { class: 'stk-setting-label dhft-setting-label dhft-lines-setting' }, [
      html('span', { text: '预览显示行数' }),
      html('select', { class: 'dhft-lines-select', 'data-setting': 'previewLines', 'aria-label': '预览显示行数' }, PREVIEW_LINES_VALUES.map((n) => html('option', {
        value: String(n),
        selected: Number(settings.previewLines) === n,
        text: `${n} 行`,
      }))),
    ]);
  }

  function renderSettings() {
    drawer.mount([
      settingsToggle('floatingBallEnabled', '显示悬浮球入口'),
      settingsToggle('magicWandEnabled', '显示魔法棒入口（扩展列表）'),
      previewLinesControl(),
      html('p', { class: 'dhft-settings-hint', text: '修改后立即生效，下次打开酒馆仍保留。' }),
    ]);
    applyTheme();
  }

  function handleSettingsChange(event) {
    const key = event.target?.dataset?.setting;
    if (!key || !(key in DEFAULT_SETTINGS)) return;
    if (key === 'previewLines') {
      settings.previewLines = normalizePreviewLines(event.target.value);
      saveSettings();
      if (overlay && !overlay.panel.hidden) render();
      return;
    }
    settings[key] = Boolean(event.target.checked);
    saveSettings();
    syncEntryPoints();
  }

  // ============================================================
  // 生命周期
  // ============================================================
  function init() {
    if (disposed) return;
    instanceId = `dhft-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    settings = readSettings();
    setActiveTab(readStoredTab(), { persist: false });

    overlay = K.createOverlay({ rootId: ROOT_ID, panelLabel: DISPLAY_NAME });
    overlay.root.classList.add('dhft-root');
    overlay.panel.id = PANEL_ID;
    overlay.panel.classList.add('dhft-panel');

    backdrop = html('div', { class: 'dhft-backdrop', 'aria-hidden': 'true', onclick: () => closePanel() });
    backdrop.hidden = true;
    overlay.root.insertBefore(backdrop, overlay.panel);

    theme = K.createTheme({ storageKey: THEME_KEY, defaultMode: 'tavern' });
    listeners.push(theme.bind());
    // 酒馆切换主题时重新映射跟随色（theme.bind 只更新 class）
    const onThemeUpdated = () => applyTheme();
    window.addEventListener('theme-updated', onThemeUpdated);
    listeners.push(() => window.removeEventListener('theme-updated', onThemeUpdated));

    createBall();

    wand = K.createWandEntry({
      id: 'dhft-wand-entry',
      label: DISPLAY_NAME,
      icon: 'fa-solid fa-arrows-left-right',
      onOpen: openPanel,
    });

    nav = K.createHistoryStack({ ownerId: instanceId, onChange: onHistoryChange, onExit: onHistoryExit });
    listeners.push(nav.bind());

    drawer = K.createSettingsDrawer({
      id: SETTINGS_ID,
      title: DISPLAY_NAME,
      storageKey: `${STORAGE_PREFIX}settings-collapsed`,
      collapsed: false,
      onChange: handleSettingsChange,
    });
    renderSettings();

    // 设置抽屉的宿主容器可能晚于插件出现，等不到时持续观察
    if (!drawer.element()) {
      drawerObserver = new MutationObserver(() => {
        if (!drawer.element()) renderSettings();
        if (drawer.element()) {
          drawerObserver?.disconnect();
          drawerObserver = null;
        }
      });
      drawerObserver.observe(document.body, { childList: true, subtree: true });
    }

    syncEntryPoints();

    const onKeydown = (event) => {
      if (!overlay || overlay.panel.hidden) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        closePanel();
        return;
      }
      if (readerOpen && activeTab === 'preview') {
        const tag = event.target?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (event.key === 'ArrowLeft') { event.preventDefault(); goReader(-1); }
        else if (event.key === 'ArrowRight') { event.preventDefault(); goReader(1); }
      }
    };
    document.addEventListener('keydown', onKeydown);
    listeners.push(() => document.removeEventListener('keydown', onKeydown));

    // 点击面板其它位置时收起主题菜单
    const onDocClick = (event) => {
      if (!themeMenuOpen) return;
      const path = event.composedPath?.() || [];
      if (path.some((node) => node?.classList?.contains?.('stk-menu-wrap'))) return;
      themeMenuOpen = false;
      overlay?.panel.querySelector('.stk-menu')?.remove();
      overlay?.panel.querySelector('.stk-menu-wrap .stk-icon-button')?.classList.remove('is-active');
    };
    document.addEventListener('click', onDocClick);
    listeners.push(() => document.removeEventListener('click', onDocClick));

    // 面板打开期间楼层 swipes 可能变化，监听酒馆事件实时刷新
    const ctx = context();
    const eventSource = ctx.eventSource;
    if (eventSource?.on) {
      const refreshEvents = [
        ctx.eventTypes?.MESSAGE_SWIPED,
        ctx.eventTypes?.MESSAGE_SWIPE_DELETED,
        ctx.eventTypes?.MESSAGE_UPDATED,
        ctx.eventTypes?.MESSAGE_DELETED,
        ctx.eventTypes?.MESSAGE_RECEIVED,
        ctx.eventTypes?.MESSAGE_SENT,
        ctx.eventTypes?.CHAT_CHANGED,
      ].filter(Boolean);
      const refresh = () => { if (overlay && !overlay.panel.hidden) render(); };
      refreshEvents.forEach((name) => eventSource.on(name, refresh));
      listeners.push(() => {
        const off = eventSource.removeListener || eventSource.off;
        refreshEvents.forEach((name) => off?.call(eventSource, name, refresh));
      });
    }

    applyTheme();
  }

  function dispose() {
    disposed = true;
    drawerObserver?.disconnect();
    drawerObserver = null;
    listeners.splice(0).forEach((off) => { try { off(); } catch { /* ignore */ } });
    listeners = [];
    try { wand?.unmount(); } catch { /* ignore */ }
    try { ball?.destroy(); } catch { /* ignore */ }
    try { drawer?.destroy(); } catch { /* ignore */ }
    overlay?.root?.remove();
    document.querySelectorAll(`#${ROOT_ID}, #${BALL_ID}, #${SETTINGS_ID}, [data-dhft-wand-entry]`).forEach((node) => node.remove());
    overlay = null;
    backdrop = null;
    ball = null;
    wand = null;
    drawer = null;
    nav = null;
    theme = null;
  }

  window.DuoHuiFuTiaoZhuan = { init, dispose, open: openPanel, close: closePanel };

  const onReady = () => { if (!disposed) init(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', onReady, { once: true });
  else init();
})();
