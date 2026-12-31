# 多回复跳转 · SillyTavern 插件

从酒馆助手脚本「多回复跳转」（`duohuifutiaozhuan.json`，原作者：辣白菜）改写而来的独立 SillyTavern 第三方扩展。
不再依赖酒馆助手（TavernHelper）的 `getChatMessages` / `setChatMessages` / iframe 沙箱，直接用酒馆上下文和 DOM 工作。

## 功能

- 三个 Tab：
  - **快速**：显示当前窗口的切片（备用回复）总数与停留位置，一键「回到原点」
  - **编号**：输入编号跳转，带越界校验与所选回复的预览
  - **预览**：列出全部备用回复，点击即跳转，高亮当前回复；编号作为正文行首的行内小标签（不单独占一列、两侧不留大空白），默认显示 7 行，超过设定行数的卡片右下角有折叠按钮，点击展开全文（所有卡片一起展开/收起）
  - **全文查看**：预览页顶部有「全文查看」按钮，进入后一页显示一篇完整回复（不截断、保留原始换行），用左右箭头或键盘 ← → 切换，顶部显示「第 X / N 篇」，并可一键「跳转到这篇」；「返回列表」、系统返回键或阅读中切换 Tab 都会回到预览列表
  - **预览显示行数**：扩展设置里可选 1~10 行，默认 7 行（编号页的预览框同样按该行数截断并可展开）
- **记忆上一次点击的 Tab**：保存在浏览器本地（`localStorage` 的 `dhft.tab`），下次打开仍停在上次位置
- **悬浮球入口**：可拖拽，位置持久化（`dhft.ball-position`）
- **魔法棒入口**：写入酒馆扩展菜单 `#extensionsMenu`
- **扩展设置抽屉**：分别开关「显示悬浮球入口」「显示魔法棒入口」，立即生效并持久化
- **主题**：跟随酒馆 / 深色 / 浅色三选一。跟随酒馆会把酒馆主题的底色、正文色、强调色映射到面板；深色/浅色是固定的中性配色（石墨色 + 玫红 / 米白 + 玫红），两者外观不同；酒馆切换主题时实时跟随
- 顶栏主题按钮左侧有「清空本地缓存」按钮：一键删除本插件写入 localStorage 的全部数据（主题、Tab、设置、悬浮球位置）并恢复默认
- 手机返回键 / 浏览器后退关闭面板；`Esc` 或点击遮罩关闭
- 加宽加高的面板（桌面端 640px 宽，最大 880px 高），减少两侧留白

## 安装

把本分支（`release`）的内容放到 `data/<你的用户名>/extensions/third-party/duohuifutiaozhuan/`，或在酒馆「扩展 → 安装扩展」里填本仓库地址，然后刷新扩展。

需要的文件：`manifest.json`、`index.js`、`style.css`。`index.js` 与 `style.css` 由 `scripts/build.mjs` 把 `st-plugin-kit/` 套件和 `src/app.*` 合并生成（酒馆只加载单个入口 JS，不能依赖分文件加载）。修改源码后运行 `npm run build` 重新生成。

## 使用

1. 点击右下角悬浮球，或酒馆魔法棒（扩展列表）里的「多回复跳转」。
2. 选择 快速 / 编号 / 预览 任一方式跳转到指定的备用回复。
3. 跳转优先调用酒馆原生 `ctx.swipe.to()`（`source: 'delete'`，兼容酒馆 1.15 及以上），
   失败时回退为直接改写该楼层的 `swipe_id` 并刷新消息块、保存聊天。
4. 生成回复期间不允许跳转并会给出提示。

## 设置

酒馆「扩展」页的「多回复跳转」设置抽屉：

- 显示悬浮球入口（默认开）
- 显示魔法棒入口（扩展列表）（默认开）

## 兼容性

- SillyTavern 1.15+ / TauriTavern（只使用两方都提供的 DOM 钩子与 `getContext()` 上下文）
- 依赖 FontAwesome（酒馆自带）提供图标；主题切换监听 `theme-updated` 事件

## 目录

```text
├── manifest.json          # 扩展清单
├── index.js               # 插件逻辑（面板、跳转、入口、设置）
├── style.css              # 面板样式（含主题变量）
├── st-plugin-kit/         # 通用 UI 套件：overlay / 悬浮球 / 魔法棒 / 设置抽屉 / 历史栈 / 主题（含 docs/lessons.md 经验）
├── test/                  # Playwright + 模拟酒馆上下文的浏览器行为测试（仅 main 分支）
└── duohuifutiaozhuan.json # 原始酒馆助手脚本存档（仅 main 分支）
```

## 开发与测试

```bash
npm install        # 安装 playwright-core（需本机有 Chrome，或用 CHROME_PATH 指定）
npm run check      # node --check index.js
npm test           # 打开 test/fixture.html 跑 54 项行为断言并输出截图
```

`main` 分支保存原始脚本 JSON、套件参考文档与测试；`release` 分支是可直接安装的插件内容。

## 致谢

- 原脚本作者：辣白菜（Discord：labaicai0969）
- UI 套件：STPluginKit（取自「不知名小剧场」插件）
