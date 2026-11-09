# GitLens 调研报告

- 调研时间：2026-11-09
- 调研对象：本机安装的 `eamodio.gitlens-19.5.0`，以及 gitkraken/vscode-gitlens `main` 分支的官方文档与源码
- 对照环境：Visual Studio Code 1.144.0（macOS）、Git 2.52.0
- 结论用途：确定 GitLens Lite 的功能范围、视觉规范与代码结构

## 1. 产品定位与功能面

GitLens 是 GitKraken 维护的 VS Code Git 增强插件，社区版覆盖 blame、hovers、CodeLens、文件注解、版本导航、侧边栏视图、交互式 Rebase 编辑器、Git 命令面板与集成能力；Pro 版在此基础上提供 Commit Graph、Worktrees、Launchpad、Visual File History、Cloud Patches、Code Suggest 与 AI 功能。

参考来源：

- [GitLens 功能文档](https://help.gitkraken.com/gitlens/gitlens-features/)
- [Community vs Pro](https://help.gitkraken.com/gitlens/gitlens-community-vs-gitlens-pro/)
- [架构文档](https://github.com/gitkraken/vscode-gitlens/blob/main/docs/architecture.md)

本机 `package.json` 显示：版本 `19.5.0`、1172 条命令、`engines.vscode ^1.101.0`。命令、菜单、设置、颜色等贡献点主要来自 `contributes`（源码中由 `contributions.json` 生成）。

## 2. 视觉规范

### 2.1 当前行行尾追溯（Current Line Blame）

官方截图：`docs/research/gl-current-line-blame-01-v4@2x.png`

- 位置：当前行代码末尾，紧跟文本，由 `TextEditorDecorationType.after` 渲染。
- 样式：作者、日期、提交信息，信息以 `•` 分隔，长信息截断为 `…`。
- 颜色：`gitlens.trailingLineForegroundColor`，默认 dark/light `#99999959`、highContrast `#99999999`；背景 `gitlens.trailingLineBackgroundColor` 默认全透明。
- 间距：`margin: 0 0 0 2em`；字体默认 normal；`white-space: pre`、`font-variant-numeric: tabular-nums`。
- `scrollable=false` 时通过 `textDecoration` 注入 CSS，把 `after` 变成 `position:absolute`；默认仍处于文档流。

实现依据：`src/annotations/annotations.ts` 中 `getInlineDecoration()`/`toCssInjection()`。

### 2.2 文件追溯列（Gutter Blame）

官方截图：`docs/research/gl-gutter-blame-01-v3@2x.png`

- 位置：代码左侧、行号之后，由 `before` 装饰渲染在 `Range(line, 0, line, 0)`。
- 宽度：按模板最大字符宽度计算，`ch` 为单位；`height:100%`，`box-sizing:border-box`。
- 颜色：`gitlens.gutterForegroundColor`（dark `#BEBEBE`、light `#747474`）、`gitlens.gutterBackgroundColor`（dark `#FFFFFF13`、light `#0000000C`）；未提交行用 `gitlens.gutterUncommittedForegroundColor`（`#00BCF299`）。
- 间距：`margin: 0 26px -1px 0`，右侧留出 26px。
- 压缩：`compact` 时相邻同提交仅首行显示文本，其余行保留空白占位，保持代码列对齐。
- 头像可选：18px 圆形，绝对定位在追溯列左侧。
- 热力图开启时，在追溯列左/右边缘加 2px 色条。

实现依据：`src/annotations/annotations.ts` 的 `getBlameDecorationBaseOptions()`、`getGutterDecoration()`；`src/annotations/gutterBlameAnnotationProvider.ts` 使用可视区域 ±200 行切片渲染。

### 2.3 热力图与变更高亮

官方截图：`docs/research/gl-gutter-heatmap-01-v3@2x.png`、`docs/research/gl-gutter-changes-01@2x.png`

- 热力图默认热色 `#f66a0a`、冷色 `#0a60f6`，在 20 个插值颜色之间按行年龄取值；透明度按年龄为 `1 / 0.8 / 0.6`。
- 行背景使用 15% 透明度的颜色，左侧或右侧 2px 边框使用 90% 颜色，概览标尺同样着色。
- 变更高亮：新增行绿色（`#2da44e` 系）、修改行蓝色、删除用红色标记与概览标尺；源码中通过 `git diff` hunk 解析得到行范围。

### 2.4 CodeLens 与状态栏

官方截图：`docs/research/gl-code-lens-01-v3@2x.png`、`docs/research/gl-status-bar-01-v3@2x.png`

- CodeLens 文案：`作者, 日期 | N 位作者 (作者名)`；文件顶部与符号块级别。
- 状态栏：`$(git-commit) 作者, 相对时间`，右侧对齐；tooltip 为 Markdown，包含头像、提交信息、引用与命令。
- 颜色、字体、对齐方式均可配置。

### 2.5 提交图

官方预览：`docs/research/graph-preview.png`

- 深色表格：左侧泳道（SVG 曲线/圆点）、引用标签（HEAD/本地分支/远程/标签）、提交信息、作者头像、相对时间、哈希、变更统计。
- 泳道色 `gitlens.graphLane1Color` … `graphLane10Color`：dark 例如 `#18D1D1`、`#45C6FE`、`#98B5FE`，light 为更深的同色系。
- 引用标签为小圆角 pill：HEAD 绿、分支蓝、远程紫、标签黄；行高紧凑、表头吸顶。
- 顶部工具栏包含仓库/分支选择、搜索、刷新、设置、视图切换等大量操作。

### 2.6 提交详情

从提交详情 Webview 的 CSS/HTML 与官方界面观察：

- 信息层级：eyebrow（大写小字）→ 提交标题 → 引用 pill → 作者卡片（头像/邮箱/时间）→ 操作按钮 → 统计 → 文件列表 → 元信息。
- 颜色、边框、hover 全部映射 VS Code 主题变量；卡片使用低对比背景与 6–8px 圆角。
- 文件列表按状态显示 A/M/D/R 徽标与 `+N −M` 统计，行 hover 高亮，点击打开 diff。

## 3. 架构调研

官方架构文档给出的核心模式：

1. **Service Locator（Container）**：`src/container.ts` 单例容器，30+ 服务懒加载，统一管理生命周期与配置变化。
2. **Provider Pattern**：`GitProviderService` 面向接口管理多个 Git 提供方；Node 侧 `CliGitProvider` 通过 `child_process` 执行 Git，浏览器侧使用 GitHub API；按操作拆分 `blame/branches/commits/config/contributors/diff/graph/...` provider。
3. **分层**：

   ```text
   VS Code Extension API
       ↓
   Commands（100+ handlers）
       ↓
   Controllers（Webviews / Views / Annotations / CodeLens）
       ↓
   Services（Git / Telemetry / Storage / Integrations / AI / Subscription）
       ↓
   Git Providers（Cli / GitHub）
       ↓
   Git Execution（child_process / API）
   ```

4. **Webview**：统一 Supertalk RPC；Lit + signals；独立 webpack 构建；提交图另有 ledger-diff + 布局引擎。
5. **缓存**：`GitCache` 仓库级缓存、`PromiseCache` 请求去重、`@memoize`、VS Code storage 持久化。
6. **模型**：`GitCommit`、`GitBranch`、`GitTag`、`GitRemote`、`GitStashCommit`、`GitContributor` 等不可变模型。
7. **视图**：Commits/Branches/Remotes/Stashes/Tags/Worktrees/Contributors/Repositories，均实现 `TreeDataProvider`，节点分层组织。
8. **环境抽象**：Node 与 Web 双入口，`@env/platform` 抽象平台差异。

## 4. 复刻取舍

| 能力 | GitLens | GitLens Lite | 说明 |
| --- | --- | --- | --- |
| 行尾追溯 | ✅ | ✅ | 相同 `after` 装饰、颜色与格式模板 |
| 文件追溯列 | ✅ 可带头像/热力图边框 | ✅ 简化 | `before` 列 + 压缩 + 未提交色；未做头像 |
| 热力图 | ✅ 20 档 + 淡出 | ✅ | 20 档插值、背景/边框/概览标尺 |
| 变更高亮 | ✅ | ✅ | 新增/修改/删除标记 |
| 悬停/状态栏/CodeLens | ✅ 富交互 | ✅ 简化 | 悬停含统计与命令；CodeLens 仅文件级 |
| 侧边栏视图 | 8+ 视图 | 7 个 SCM 视图 + 3 个独立视图 | 树节点分层、多仓库 |
| 文件/行历史 | ✅ | ✅ | 跟随编辑器/光标 |
| 提交详情 | ✅ Webview | ✅ Webview | 原生 HTML/CSS/JS |
| 提交图 | Pro / 复杂表格 | ✅ 简化 | SVG 多泳道、搜索、仓库切换 |
| Rebase / Worktree / PR / AI | ✅（部分 Pro） | ❌ | 明确不在本复刻范围 |
| Git 命令面板 | 100+ 操作 | 简化 | 常用操作 + 终端执行 |

## 5. 对实现有直接影响的关键发现

1. **颜色 ID 约束**：VS Code 贡献点 `contributes.colors[].id` 只允许字母、数字与点，不能包含 `-`。GitLens 使用 `gitlens.xxx`；本项目最终使用 `gitlensLite.xxx`，否则扩展加载时会出现 `'configuration.colors.id' must only contain letters, digits and dots` 告警。
2. **行尾装饰不一定绝对定位**：GitLens 只在 `scrollable=false` 时注入 `position:absolute`；默认 `after` 紧跟行尾文本，官方截图与源码一致。
3. **追溯列是伪 gutter**：通过 `before` 装饰在列 0 渲染固定 `ch` 宽度的背景块，代码会被向右推，这是 GitLens 的真实行为，并非真正的编辑器 gutter。
4. **热力图需要按颜色分桶创建多个装饰类型**：单个 `TextEditorDecorationType` 不能为每个 Range 指定不同背景色；GitLens 按 20 种颜色建立 20 个类型，本项目采用相同做法。
5. **`textDecoration` 可注入额外 CSS**：GitLens 用 `text-decoration:x;...` 的形式为装饰附件添加 `height/width/box-sizing/position` 等 VS Code 未暴露的属性，本项目沿用该技巧实现追溯列宽度与行尾字体。
6. **大文件需要可视区域切片**：GitLens 的 gutter provider 按 `visibleRanges` ±200 行渲染；本项目采用 ±80/120 行窗口，避免对数万行文件设置数万个 decoration。
7. **配置与视图解耦**：GitLens 将 1172 条命令/视图/菜单集中贡献；本项目只保留 25 个命令与 10 个视图，但保持相同命名风格（命令前缀、视图 ID、contextValue、菜单 when 条件）。

## 6. 参考来源

| 内容 | 链接 | 访问时间 |
| --- | --- | --- |
| 功能总览 | https://help.gitkraken.com/gitlens/gitlens-features/ | 2026-11-09 |
| Community vs Pro | https://help.gitkraken.com/gitlens/gitlens-community-vs-gitlens-pro/ | 2026-11-09 |
| 架构文档 | https://github.com/gitkraken/vscode-gitlens/blob/main/docs/architecture.md | 2026-11-09 |
| package.json | https://raw.githubusercontent.com/gitkraken/vscode-gitlens/main/package.json | 2026-11-09 |
| 注解实现 | https://raw.githubusercontent.com/gitkraken/vscode-gitlens/main/src/annotations/annotations.ts | 2026-11-09 |
| gutter 注解 | https://raw.githubusercontent.com/gitkraken/vscode-gitlens/main/src/annotations/gutterBlameAnnotationProvider.ts | 2026-11-09 |
| 提交图预览 | https://raw.githubusercontent.com/gitkraken/vscode-gitlens/main/images/docs/commit-graph-preview.png | 2026-11-09 |

本机样本：`~/.vscode/extensions/eamodio.gitlens-19.5.0`（安装于 2026-11-02）。
