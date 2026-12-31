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
  const PREVIEW_LIMIT = 100;
  const DEFAULT_SETTINGS = {
    floatingBallEnabled: true,
    magicWandEnabled: true,
  };
  const BALL_SVG = '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M24 5 28.8 16.2 41 17.3 31.8 25.3 34.6 37.2 24 31 13.4 37.2 16.2 25.3 7 17.3 19.2 16.2Z"/><path d="M18 21h12M18 26h8"/></svg>';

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

  function readSettings() {
    const stored = readJson(SETTINGS_KEY, {});
    return {
      floatingBallEnabled: stored?.floatingBallEnabled !== false,
      magicWandEnabled: stored?.magicWandEnabled !== false,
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
  // ============================================================
  function applyTheme() {
    theme?.apply?.();
  }

  // ============================================================
  // 面板渲染
  // ============================================================
  function previewText(text) {
    const cleaned = String(text ?? '').replace(/<[^>]*>/g, '').trim();
    return cleaned.length > PREVIEW_LIMIT ? `${cleaned.slice(0, PREVIEW_LIMIT)}…` : cleaned;
  }

  function selectedPreview(swipes) {
    if (!inputNumber) return '';
    const n = Number(inputNumber);
    if (!Number.isInteger(n) || n < 1 || n > swipes.length) return '';
    return previewText(swipes[n - 1]);
  }

  function renderHeader() {
    return html('div', { class: 'stk-header dhft-header' }, [
      html('h2', { class: 'dhft-title', text: '🦋 记忆跳转' }),
      html('div', { class: 'dhft-header-actions' }, [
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
      onclick: () => { setActiveTab(tab.key); render(); },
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

  function previewBoxNode(preview) {
    if (!preview) return null;
    return html('div', { class: 'dhft-preview-box' }, [
      html('div', { class: 'dhft-quote-mark', 'aria-hidden': 'true', text: '"' }),
      html('span', { text: preview }),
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
    return html('div', { class: 'dhft-tab-content dhft-tab-preview' }, swipes.map((swipe, index) => {
      const active = index === current;
      return html('button', {
        class: `dhft-swipe-card${active ? ' active' : ''}`,
        type: 'button',
        'data-index': index,
        'aria-current': active ? 'true' : null,
        onclick: () => handleJump(index),
      }, [
        html('span', { class: `dhft-swipe-badge${active ? ' active' : ''}`, text: String(index + 1) }),
        html('span', { class: `dhft-swipe-text${active ? ' active' : ''}`, text: previewText(swipe) }),
      ]);
    }));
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
    applyTheme();
    const scrollTop = overlay.panel.querySelector('.dhft-tab-preview')?.scrollTop ?? 0;
    const data = readLastAiMessage();
    let content;
    if (activeTab === 'number') content = renderNumberTab(data);
    else if (activeTab === 'preview') content = renderPreviewTab(data);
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
    if (!layers.length) setPanelVisible(false);
  }

  function onHistoryExit() {
    setPanelVisible(false);
  }

  // ============================================================
  // 入口：悬浮球 + 魔法棒（扩展列表），各自可开关
  // ============================================================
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

  function renderSettings() {
    drawer.mount([
      settingsToggle('floatingBallEnabled', '显示悬浮球入口'),
      settingsToggle('magicWandEnabled', '显示魔法棒入口（扩展列表）'),
      html('p', { class: 'dhft-settings-hint', text: '修改后立即生效，下次打开酒馆仍保留。' }),
    ]);
    applyTheme();
  }

  function handleSettingsChange(event) {
    const key = event.target?.dataset?.setting;
    if (!key || !(key in DEFAULT_SETTINGS)) return;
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

    ball = K.createFloatingBall({
      id: BALL_ID,
      label: DISPLAY_NAME,
      icon: BALL_SVG,
      storageKey: BALL_POS_KEY,
      clickTolerance: 4,
      onOpen: openPanel,
    });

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
