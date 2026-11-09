# GitLens Lite 设计文档

## 1. 目标与非目标

### 目标

- 复刻 GitLens 社区版最常用的编辑器内体验与信息架构。
- 保持与 GitLens 相近的视觉规范：行尾追溯、追溯列、热力图、提交详情、提交图。
- 不依赖运行时第三方库；Git 调用、解析、Webview 均自行实现。
- 所有核心解析与布局逻辑可测试；真实 VS Code 扩展宿主可运行。

### 非目标

- 不做 GitLens Pro 的 Launchpad、Worktrees、Cloud Patches、AI、PR 集成。
- 不做浏览器版扩展（`browser` 入口）、远程开发专用逻辑。
- 不做完整的 Rebase 编辑器、提交编辑、合并冲突可视化工作流。
- 不追求 GitLens 1172 条命令的规模，只覆盖高频命令。

## 2. 目录结构

```text
gitlens-lite/
├── src/
│   ├── extension.ts              # 激活/停用、事件接线、测试 API
│   ├── config.ts                 # 类型化配置读取
│   ├── constants.ts              # 命令/视图/配置/context key
│   ├── log.ts                    # OutputChannel 日志
│   ├── annotations/
│   │   ├── annotationsController.ts  # 行尾/追溯列/热力图/变更
│   │   └── colors.ts                 # 十六进制插值
│   ├── commands/index.ts         # 25 条命令
│   ├── features/
│   │   ├── statusBar.ts
│   │   ├── hover.ts
│   │   ├── codeLens.ts
│   │   └── markdown.ts
│   ├── git/
│   │   ├── models.ts             # GitCommit/Branch/Tag/Stash/Blame...
│   │   ├── parsers.ts            # porcelain 解析（纯函数）
│   │   ├── formats.ts            # 模板/相对时间（纯函数）
│   │   ├── remote.ts             # 远程 URL → Web 链接（纯函数）
│   │   └── graphLayout.ts        # 泳道布局（纯函数）
│   ├── services/
│   │   ├── gitCli.ts             # execFile 封装
│   │   ├── gitService.ts         # 仓库发现、查询、缓存、监听
│   │   ├── gitContentProvider.ts # gitlens-lite: 虚拟文档
│   │   └── avatar.ts             # Gravatar
│   ├── views/                    # 9 个 TreeDataProvider
│   └── webviews/                 # 提交详情、提交图、消息协议
├── media/                        # Webview CSS/JS、图标
├── test/unit/                    # 22 项 node:test 测试
├── test/integration/             # @vscode/test-electron
└── docs/                         # 调研、设计、验证、截图
```

## 3. 启动流程

```text
activate()
 ├─ Logger / Config
 ├─ await GitService.initialize()
 │   ├─ 扫描 workspace folders
 │   ├─ git rev-parse --show-toplevel / --absolute-git-dir
 │   ├─ 非仓库目录向下扫描 2 层
 │   └─ 为 .git 建立 FileSystemWatcher（HEAD/index/refs/packed-refs）
 ├─ new ViewsController()            注册 9 个 TreeDataProvider
 ├─ new CommitDetailsController()    编辑器面板
 ├─ new GraphViewProvider()          活动栏 WebviewView
 ├─ new AnnotationsController()      状态栏 + 编辑器装饰 + context key
 ├─ new GitCodeLensProvider()        languages.registerCodeLensProvider
 ├─ new BlameHoverProvider()         languages.registerHoverProvider
 ├─ new GitContentProvider()         注册 gitlens-lite: scheme
 ├─ registerCommands()               25 条命令
 ├─ 事件接线：保存/切换编辑器/配置/仓库变化/工作区变化
 └─ 返回 GitLensLiteApi（供集成测试）
```

## 4. Git 数据层

### 4.1 命令执行

`GitCli.run(cwd, args)` 使用 `execFile('git', ['-c','core.quotepath=false','-c','color.ui=false','-c','core.pager=cat', ...args])`：

- 参数数组化，不经过 shell，避免注入。
- `GIT_OPTIONAL_LOCKS=0`、`GIT_TERMINAL_PROMPT=0`、`LC_ALL=C`，避免交互与索引写锁。
- 默认 20s 超时、32MB 缓冲；fetch 120s、`log -L` 30s。
- 失败返回 `{ok:false, stderr, code}`，不抛异常；`allowFailure` 控制是否记录 error 日志。
- 错误日志包含命令、cwd 与 stderr，便于定位。

### 4.2 仓库发现

- 对每个 workspace folder 执行 `git rev-parse --show-toplevel`；不在仓库时向下扫描 2 层（跳过 `node_modules`、`.git`、`dist` 等）。
- 读取 `--absolute-git-dir` 与 `--git-common-dir`，兼容 worktree（HEAD 在 worktree 目录，refs 在 common dir）。
- 活动文件不在已知仓库时，从文件目录向上查找 `.git` 并动态加入仓库列表。
- `GitService.repositories` 按 root 去重排序。

### 4.3 缓存

`KeyedCache`：

- key → `{expires, Promise}`，并发请求共享同一个 Promise（去重）。
- 仓库级实例，每个 `GitRepository` 持有；`refresh` 时全部清空。
- TTL：仓库/分支/标签/提交 60s；状态 15s；blame 以文件 mtime + size 为 key 缓存 120s。
- `blame` 缓存条目超过 300 时按过期时间与容量裁剪，避免编辑过程中无限增长。
- `.git` 监听事件 400ms 防抖后清空缓存并发出 `onDidChange`。

### 4.4 模型与解析

纯函数位于 `src/git/parsers.ts`：

- `parseCommitLog`：`%x1f` 字段、`%x1e` 记录；`%d` 引用按 HEAD/远程/tag/分支分类。
- `parseBranches`：`for-each-ref` + `%00` 字段；解析 ahead/behind 与当前分支。
- `parseStatus`：`--porcelain=v1 -z`，处理重命名第二路径、冲突、暂存/工作区标记。
- `parseBlame`：`--line-porcelain` 逐行元数据，去掉 boundary `^`，全零 SHA 视为未提交；按连续 SHA 聚合 hunk。
- `parseDiffHunks`：`@@ -a,b +c,d @@`，区分 added/modified/deleted。
- `parseNumstat` / `parseNameStatus`：`-z` 缓冲解析；重命名 `old\0new`；合并为文件列表。
- `parseRawCommit`：`git cat-file commit` 头部 + 消息体。
- 远程 URL：scp/ssh/https → `{host, path, kind}`，按 GitHub/GitLab/Bitbucket/Azure/通用生成链接。
- 图布局：维护 `lanes` 期望 SHA 数组；首父延续当前泳道，若首父已在其他泳道则当前泳道闭合；额外父提交复用已有泳道或分配空泳道；记录每行 pass-through 与 edge。
- 格式化：`${author}` `${ago}` `${date}` `${message|50}` `${shortSha}` 等；中文/英文相对时间。

## 5. 编辑器注解

`AnnotationsController` 是唯一持有装饰类型与开关状态的类。

### 5.1 状态

- `_lineBlameEnabled`：会话级开关，初始来自 `currentLine.enabled`。
- `_fileBlameEditors` / `_heatmapEditors` / `_changesEditors`：按 `uri.toString()` 记录每个编辑器是否开启。
- context key：`gitlens-lite:fileBlame` 等，驱动菜单 `when`。
- 开关不写配置，重新加载后回到配置默认值。

### 5.2 行尾追溯

- 取 `git blame` 的当前行；未提交行使用 `currentLine.uncommittedChangesFormat`。
- `after` 装饰 `contentText: '  text  '`，颜色/背景使用 `gitlensLite.trailingLineForegroundColor` / `trailingLineBackgroundColor`。
- 同时应用 `lineHighlightBackgroundColor` 的整行高亮与概览标尺。
- 状态栏无论行尾开关是否开启都会更新（受 `statusBar.enabled` 控制）。
- 生成序号 `_lineGeneration`，异步返回后若已变化则丢弃，避免光标快速移动时旧结果覆盖新结果。

### 5.3 追溯列

- 从 blame hunk 计算每段文本，按显示宽度（CJK 计 2）取最大值，clamp 到 12–60ch。
- 每次渲染根据宽度复用/重建 `before` 装饰类型；高度 100%，背景/前景使用主题色，margin 右 20px。
- compact 时非首行只放一个空格占位，保持代码列稳定。
- 仅渲染可视区域 ±80/120 行；滚动时 120ms 防抖重绘。
- 未提交 hunk 的 before 颜色覆盖为 `gutterUncommittedForegroundColor`。
- 首行 hover 显示提交 Markdown（查看/复制/远程打开命令）。

### 5.4 热力图

- 20 个固定装饰类型，颜色由热/冷色 RGB 插值；背景 alpha 0.16，左边框 0.9，概览标尺 0.75。
- 行年龄比例 → 0..19 桶；未提交使用 0 桶。
- `fadeLines` 时按桶降低 opacity（最低 0.82）。
- 可与追溯列叠加；但不同时绘制变更高亮。
- 只渲染可视区域。

### 5.5 变更高亮

- `git diff HEAD --unified=0` 得到 hunk；未跟踪文件视为全文件新增。
- 新增/修改使用整行背景 + 2px 左边框 + 概览标尺；删除在对应行尾显示 `−N 行已删除`。
- 未跟踪 hunk 的 `lineCount` 用 `MAX_SAFE_INTEGER` 表示，渲染时 clamp 到文档行数。

### 5.6 生命周期与刷新

- 活动编辑器变化：清除旧编辑器行装饰，重新计算新编辑器当前行与文件注解。
- 光标移动：60ms 防抖更新当前行。
- 输入：650ms 防抖更新当前行与文件注解（保留旧装饰直到重算）。
- 保存/滚动/仓库变化/配置变化：立即或短防抖重算。
- 配置变化：销毁并重建全部装饰类型；重新读取颜色/字体/宽度。
- 总开关关闭：清理所有可见编辑器装饰、隐藏状态栏。

## 6. 视图

`BaseViewProvider` 统一 `TreeDataProvider` 与刷新事件；节点是 `TreeItem & {kind, children?, data?}`。

- `repositories`：仓库根 → 工作区更改/最近提交分组。
- `commits`：仓库（多根时）→ 当前分支分组 → 提交 → 文件。
- `branches`：目录树或平铺；可显示远程分支。
- `remotes`：远程 → 远程分支 → 提交。
- `stashes` / `tags` / `contributors`：对应实体 → 文件/提交。
- `fileHistory`：活动文件 → 提交 → 文件。
- `lineHistory`：活动文件当前行 → 提交。
- `graph`：WebviewView（见下）。

节点 `data` 携带 `{root, sha, path, branch}`，以便 `view/item/context` 菜单命令通过 TreeItem 参数拿到数据；同时 `TreeItem.command.arguments` 保证点击行为。

多仓库时通过 `repositoriesOrBuild()` 统一生成仓库根节点；单仓库直接展示内容，减少层级。

## 7. Webview

### 7.1 提交详情

- `CommitDetailsController` 单例编辑器面板；`retainContextWhenHidden=false`，隐藏后重新加载并重新 handshake。
- 消息：`ready` → `render`；`action`（copySha/copyMessage/diffPrevious/openRemote/openFile/openCommit/refresh）。
- 面板标题：`shortSha · 截断 subject`。
- 载荷在 host 端完成格式化（日期、相对时间、头像、远程可用性），webview 只负责渲染与交互。
- HTML/CSS 全部使用 VS Code 主题变量；CSP 允许扩展资源、https 图片与 inline style。

### 7.2 提交图

- `GraphHost` 封装 webview 生命周期与消息，`GraphViewProvider`（侧边栏）与 `GraphPanel`（编辑器）复用。
- 数据：仓库列表 + `git log --branches --tags --remotes HEAD --topo-order --date-order` + `computeGraphLayout`。
- 载荷包含每行泳道、pass-through、edges、引用、头像、相对时间、graphWidth/laneWidth/rowHeight。
- Webview 用原生 SVG 绘制曲线、圆点与过路线；HTML 表格渲染列；搜索仅做高亮/淡化，不破坏泳道。
- 仓库切换重新查询；刷新清空仓库缓存；点击行/回车打开提交详情；复制按钮阻止冒泡。
- 提交图上限由 `graph.limit` 控制，最多 3000；超过 12 条泳道时收窄 laneWidth 至 9px，并限制图形宽度。

## 8. 命令与安全

- 25 条命令统一 `safe` 包装：捕获异常 → error 日志 + 用户错误提示，不让异常穿透扩展宿主。
- 命令参数可以是 `Uri`（资源管理器）、`GitViewNode`（视图右键）或普通对象（TreeItem.command / Webview）；`readArgs` 归一化并优先读取 `data`。
- 写操作：
  - `checkoutBranch` 先弹模态确认，再执行 `git checkout <name>`（参数数组）。
  - `fetch` 使用带进度通知的 `git fetch --all --prune`。
  - 其余 pull/push/stash 通过集成终端执行，执行前确认。
- 远程链接只生成并 `openExternal`，不访问令牌。
- 未实现任何 shell 字符串拼接。

## 9. 错误处理与日志

- 外部 Git 调用、Webview 消息、文件读取全部 try/catch 或返回结果对象。
- 预期失败（未跟踪文件 blame、无 HEAD 的 log）用 `allowFailure`，不输出误导性错误。
- 非预期失败输出 `scope + cwd/path + stderr` 到 `GitLens Lite` OutputChannel；UI 只显示简短提示。
- 不使用 `throw` 作为业务错误输出；解析器遇到非法行直接跳过，保留其余有效数据。

## 10. 测试与验证

- 单元测试：22 项，覆盖提交/分支/状态/blame/diff/numstat/raw commit/引用、格式化、远程 URL、图布局。
- 集成测试：真实 VS Code 扩展宿主 + 临时多分支仓库，验证：
  - 扩展激活、API 返回；
  - 仓库发现（main 分支）；
  - blame 行数/作者/hunk；
  - 提交详情文件；
  - 提交图提交数与泳道；
  - 视图聚焦命令；
  - 注解开关命令；
  - `vscode.diff` 虚拟文档；
  - 提交详情/提交图面板打开；
  - 未跟踪文件、状态。
- 可视化验证：通过 `--remote-debugging-port` + CDP 截图检查真实渲染，见 `docs/screenshots/`。

## 11. 已知权衡

- 所有 Git 查询按需同步执行（异步 Promise），没有 GitLens 的深度缓存与增量图布局；大仓库首次展开会有延迟。
- 提交图为全量 SVG，不虚拟化；500 行以内体验良好。
- 追溯列会推动代码，这是 GitLens 的真实行为，但在窄编辑器下会压缩代码空间。
- 行历史只解析 `git log -L` 的提交头，不展示每个历史版本的补丁。
- 提交详情文件列表使用首父 diff；合并提交的文件列表可能为空。
- 未实现 Webview 序列化恢复（VS Code 重启后面板不自动恢复）。
