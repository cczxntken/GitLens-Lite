# GitLens Lite 设计文档

## 1. 目标与非目标

### 目标

- 复刻 GitLens 社区版最常用的编辑器内体验与信息架构。
- 保持与 GitLens 相近的视觉规范：行尾追溯、追溯列、热力图、提交详情。
- 不依赖运行时第三方库；Git 调用、解析、Webview 均自行实现。
- 所有核心解析与布局逻辑可测试；真实 VS Code 扩展宿主可运行。

### 非目标

- 不做 GitLens Pro 的 Launchpad、Worktrees、Cloud Patches、PR 集成；AI 用于提交信息生成、合并可行性分析、AI 合并与分支差异/单次提交代码评审。
- 不做浏览器版扩展（`browser` 入口）、远程开发专用逻辑。
- 不做完整的 Rebase 编辑器、提交编辑；合并冲突处理仅覆盖 merge/pull 产生的 `MERGE_HEAD` 状态。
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
│   ├── commands/index.ts         # 41 条命令
│   ├── features/
│   │   ├── statusBar.ts
│   │   ├── hover.ts
│   │   ├── codeLens.ts
│   │   └── markdown.ts
│   ├── git/
│   │   ├── models.ts             # GitCommit/Branch/Tag/Stash/Blame...
│   │   ├── parsers.ts            # porcelain 解析（纯函数）
│   │   ├── formats.ts            # 模板/相对时间（纯函数）
│   │   ├── graph.ts              # 提交列表车道计算（纯函数）
│   │   ├── remote.ts             # 远程 URL → Web 链接（纯函数）
│   ├── ai/
│   │   ├── providers.ts          # 厂商、默认模型、提交/评审提示词、思考程度
│   │   ├── mergeAnalysis.ts      # 合并分析提示词与结论解析
│   │   ├── mergeResolution.ts    # 冲突块解析、冲突合并/合并提交信息提示词与响应解析
│   │   ├── codeReview.ts         # 分支/提交代码评审提示词与结论解析
│   │   ├── followUp.ts           # 结论追问提示词（复用评审 system，携带结论与历史）
│   │   └── errors.ts             # AI 调用错误类型
│   ├── services/
│   │   ├── gitCli.ts             # execFile 封装
│   │   ├── gitService.ts         # 仓库发现、查询、缓存、监听
│   │   ├── gitContentProvider.ts # gitlens-lite: 虚拟文档
│   │   ├── avatar.ts             # Gravatar 地址
│   │   ├── avatarService.ts      # 头像下载、PNG/SVG 缓存、首字母回退
│   │   ├── aiSettings.ts         # 提交/审核/代码评审非敏感设置 + SecretStorage 密钥
│   │   ├── aiChat.ts             # OpenAI 兼容 SSE 流式客户端（合并分析/代码评审共用）
│   │   ├── aiCommitMessage.ts    # 提交信息请求、响应清理、取消/超时
│   │   ├── aiMergeAnalysis.ts    # 合并分析请求（复用 aiChat）
│   │   ├── aiCodeReview.ts       # 分支差异/单次提交代码评审请求（复用 aiChat）
│   │   ├── aiFollowUp.ts         # 结论追问流式请求（复用 aiChat）
│   │   ├── aiMergeResolver.ts    # AI 冲突合并/合并提交信息非流式请求
│   │   └── aiMerge.ts            # 冲突扫描、文本冲突写回、二进制与单侧冲突分类
│   ├── views/                    # 9 个 TreeDataProvider
│   └── webviews/                 # 提交详情、分支详情、合并冲突、AI 设置、消息协议
├── media/                        # Webview CSS/JS、图标
├── test/unit/                    # 61 项 node:test 测试（头像服务依赖 VS Code 全局存储，通过集成测试与截图验证）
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
 ├─ new CommitDetailsController()    提交详情面板（含 AI 代码评审）
 ├─ new BranchDetailsController()    分支详情面板
 ├─ new AnnotationsController()      状态栏 + 编辑器装饰 + context key
 ├─ new GitCodeLensProvider()        languages.registerCodeLensProvider
 ├─ new BlameHoverProvider()         languages.registerHoverProvider
 ├─ new GitContentProvider()         注册 gitlens-lite: scheme
 ├─ registerCommands()               36 条命令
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
- `getBranchMetrics`：`rev-list --count` 取提交总数，`rev-list --left-right --count current...branch` 分别得到选中分支相对当前分支的领先/落后，`merge-base` 取共同祖先。
- `getStagedChanges`：`git diff --cached --name-only -z` 确认暂存内容，`--stat` 与 `--unified=3` 生成提示词上下文；避免把未暂存或未跟踪内容发送给 AI。
- 远程 URL：scp/ssh/https → `{host, path, kind}`，按 GitHub/GitLab/Bitbucket/Azure/通用生成链接。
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

9 个 TreeDataProvider 全部注册在 **SCM 视图容器**：`repositories`、`commits`、`branches`、`fileHistory`、`lineHistory`、`remotes`、`stashes`、`tags`、`contributors`；不再贡献独立的活动栏容器。

- `repositories`：仓库根 → 工作区更改/最近提交分组。
- `commits`：仓库（多根时）→ 当前分支分组 → 提交 → 文件。
- `branches`：目录树或平铺；可显示远程分支。点击分支打开“分支详情”面板；当前分支、普通本地分支与远程分支使用不同 `contextValue`，驱动拉取、推送、合并、变基、重置、重命名、删除等右键菜单。分支视图标题栏提供拉取/推送/合并入口。
- `remotes`：远程 → 远程分支 → 提交。
- `stashes` / `tags` / `contributors`：对应实体 → 文件/提交。
- `fileHistory`：活动文件 → 提交 → 文件；位于 SCM 侧边栏，与仓库/提交/分支同组。
- `lineHistory`：活动文件当前行 → 提交；同样位于 SCM 侧边栏。

节点 `data` 携带 `{root, sha, path, branch}`，以便 `view/item/context` 菜单命令通过 TreeItem 参数拿到数据；同时 `TreeItem.command.arguments` 保证点击行为。

文件/行历史不直接读取当前活动编辑器，而是由 `HistoryTarget` 记录最近的真实 `file` 编辑器路径与行号；diff、Webview、设置页等虚拟编辑器不会覆盖该目标。因此从提交文件列表打开 diff 后，左侧两个历史视图仍保持在原文件上。

文件/行历史按 `HistoryPageSize = 10` 分页：目标文件或行变化时重置到 10 条；列表底部追加一个“加载更多”节点，每次点击把页大小增加 10，重新查询并刷新。通过多取 1 条判断是否还有更多，避免出现无限“加载更多”。

工作区更改的文件节点也只设置 `resourceUri`（文件类型/文件夹图标），`label` 为文件名，`description` 为相对目录；文件的 M/U 状态由 VS Code Git 装饰显示，目录额外补充状态文本。

提交列表节点通过 `commitItems()` 批量解析作者头像：优先读取全局存储中的 Gravatar PNG，失败时生成彩色首字母 SVG；文件历史、行历史、提交、分支、标签、贡献者列表共用同一套缓存。

提交的子文件节点只设置 `resourceUri`，让 VS Code 使用文件图标主题渲染 C#/CSV 等类型图标；`label` 为文件名，`description` 为 `+/−` 统计与相对目录。TreeView 的描述文本不支持分段着色，完整状态放在 tooltip 中。

文件历史/行历史把目标文件相对路径通过 `commitItems(..., { highlightPath })` 传入 `commitFileItem`：当文件 `path` 或重命名前的 `oldPath` 与目标一致时，`label` 改为带整名 `highlights` 的 `TreeItemLabel`，`resourceUri` 追加 `gitlens-lite-history-target` query，由 `HistoryTargetDecorationProvider` 返回 `gitlensLite.historyTargetForeground` 颜色与 `●` 角标。装饰按 query 限定，不会影响资源管理器等其他视图。TreeView 不提供字重控制，因此用颜色 + 高亮 + 角标代替粗体。

多仓库时通过 `repositoriesOrBuild()` 统一生成仓库根节点；单仓库直接展示内容，减少层级。

分支节点展开后的提交节点（以及提交视图中的提交节点）共用 `gitlens-lite.commit` 上下文，右键菜单提供“创建新分支…”，以该提交 SHA 为起点。

## 7. Webview

### 7.1 提交详情

- `CommitDetailsController` 单例编辑器面板；`retainContextWhenHidden=false`，隐藏后重新加载并重新 handshake。
- 消息：`ready` → `render`；`action`（copySha/copyMessage/createBranch/diffPrevious/openRemote/openFile/openCommit/refresh）。
- 面板标题：`shortSha · 截断 subject`。
- 载荷在 host 端完成格式化（日期、相对时间、头像、远程可用性），webview 只负责渲染与交互。
- HTML/CSS 全部使用 VS Code 主题变量；CSP 允许扩展资源、https 图片与 inline style。

### 7.2 分支详情

- `BranchDetailsController` 单例面板；标题为 `分支名 · 当前分支/远程分支/分支`。
- 载荷：分支类型与全名、上游跟踪、相对当前分支的领先/落后与共同祖先、最新提交、提交总数与提交列表（初始 40 条，可继续加载）。
- 提交列表：单行表格布局，列为“提交图车道 → 引用标签 + 提交信息 → 作者 → 短哈希 → 相对时间”。
  - `buildCommitGraph`（`src/git/graph.ts`）按 git log 顺序计算车道：首父提交延续当前车道，其余父提交分配到右侧空车道，多条车道等待同一提交时标记汇入；返回每行的 `lane`、`activeBefore/activeAfter`、`converges`、`branches` 与全局 `laneCount`。
  - Webview 按每行数据绘制 SVG：活跃车道竖线、节点圆点、分叉/汇入贝塞尔曲线；车道颜色取自 `charts.*` 主题色并循环。
  - 引用标签内联在提交信息前（最多 3 个，超出显示 `+N`），复用 `.ref-pill` 配色；作者、短哈希、相对时间右对齐成列，窄屏隐藏作者与时间列。
- 动作：切换、创建新分支、拉取（仅当前分支）、推送（本地分支，无上游时选择远程并设置上游）、合并（默认/仅快进/禁止快进）、变基、重置（soft/mixed/hard）、重命名、删除、复制分支名/最新哈希、fetch、在浏览器打开；具体 Git 命令统一走 `commands`，确认、错误提示与刷新保持一致。
- 删除或重命名成功后同步更新面板；分支被外部删除时显示错误状态。
- 监听 `GitService.onDidChange`，面板可见时自动刷新；`retainContextWhenHidden=false`，隐藏后通过 ready 握手重新渲染。

### 7.3 合并冲突

- `MergeConflictsController` 单例面板；merge/pull 失败后由命令检测 `MERGE_HEAD` 并自动打开，也可通过“显示合并冲突”命令打开。
- 冲突状态由 `git rev-parse --verify MERGE_HEAD`、`git diff --diff-filter=U`、`.git/MERGE_MSG` 组合得到：
  - 未解决文件来自 `--diff-filter=U`；
  - 初始冲突文件来自 `MERGE_MSG` 的 `# Conflicts:` 注释，用于计算已解决列表和生成提交信息；
  - 合并来源从 `Merge branch '...'` / `Merge tag '...'` 首行解析。
- 每个冲突文件的动作：
  - `使用当前分支`：根据 `git ls-files -u` 的 stage 2 执行 `checkout --ours` + `add`；若该侧不存在（删除冲突）则 `git rm -f`；
  - `使用合并分支`：同上，使用 stage 3 与 `--theirs`；
  - `合并编辑器`：调用内置 Git 扩展的 `git.openMergeEditor`，失败时回退打开文件并提示；
  - `标记已解决`：`git add -A -- <path>`，用于手动编辑或合并编辑器未暂存的情况。
- 所有冲突解决后显示自动生成的提交信息：
  `Merge branch 'source' into target` + `Conflicts resolved:` + 冲突文件列表；点击“完成合并并提交”执行 `git commit -m`，不自动打开编辑器。
- 支持“放弃合并”执行 `git merge --abort`；操作串行化，避免并发写 `.git/index` 导致 lock 冲突。
- 面板顶部在存在冲突时提供“AI 解决冲突”；AI 合并状态、逐文件冲突合并、非文本版本选择、提交信息预览与提交都在同一面板完成，详见 7.6。

### 7.4 AI 设置与思考程度

- `AiSettingsPanelController` 单例面板，用 Tab 切换三个配置页：
  - **AI 提交信息**：厂商、Base URL（可按服务商配置）、模型、API Key、提交信息格式、自定义格式、输出语言、思考程度。
  - **合并分析**：审核模型厂商/模型、API Key 状态、自定义审核规范、输出语言与**独立的思考程度**。
  - **代码评审**：评审模型厂商/模型、API Key 状态、评审规则、自定义提示词、输出语言与**独立的思考程度**。
- **模型预设下拉**：模型字段上方渲染下拉，选项为「自定义（手动输入）」+ 该服务商的预置模型。厂商定义通过 `AiProviderDefinition.modelPresets`（`{ id, label?, group? }[]`）声明预置项，是预设清单的单一数据源，payload 透传给 Webview，视图层不硬编码任何模型 ID；`group` 渲染为 `<optgroup>`（顺序按首次出现分组），每项展示 `档位说明 · 模型ID`，无 `label` 时只显示 `id`，首项固定为「自定义（手动输入）」；选中预置项写入 `settings.models[provider]`，手动改写模型名回落到自定义（下拉显示「自定义（手动输入）」）。三个 Tab（提交信息 / 合并分析 / 代码评审）行为一致；「自定义（OpenAI 兼容）」无预置项，仅手动输入。
- 预置模型清单（各服务商按代际分组列出全量文本模型；按 2026-11-28 官方文档整理，厂商迭代后需复核。已排除 Responses-only 型号（`gpt-*-pro`、`*-codex`、`*-healthcare`、`*-cyber`）、已下线型号（`qwen4-max-preview`、`qwen-turbo`、`qwen3-coder-plus`、`deepseek-chat`、`grok-4`、`gemini-3.5-pro`、`claude-sonnet-4-5`）、三方直供（`vanchin/*`、`siliconflow/*`）与 embedding/decision/图像/语音模型）：
  - `deepseek`：V4.1（当前代）→ `deepseek-flash`；V4（上一代）→ `deepseek-v4-pro`、`deepseek-v4-flash`
  - `openai`：GPT-6.2 → `gpt-6.2-astra`、`gpt-6.2-sol`；GPT-6.1 → `gpt-6.1-sol`、`gpt-6.1-terra`；GPT-6.0 → `gpt-6-astra`、`gpt-6-sol`、`gpt-6-luna`；GPT-5.6 → `gpt-5.6-sol`、`gpt-5.6-terra`、`gpt-5.6-luna`；GPT-5.x 旧档 → `gpt-5.5`、`gpt-5.4`、`gpt-5.4-mini`、`gpt-5.4-nano`、`gpt-5.2`、`gpt-5.1`
  - `grok`：4.7/4.6 → `grok-4.7`、`grok-4.6`；4.5/4.3 → `grok-4.5`、`grok-4.3`；4.20 → `grok-4.20-0309-reasoning`、`grok-4.20-0309-non-reasoning`、`grok-4.20-multi-agent`；Build → `grok-build-0.1`
  - `gemini`：4 → `gemini-4-carbon`、`gemini-4-argon`、`gemini-4-neon`、`gemini-4-hydrogen`；3.8 → `gemini-3.8-flash`、`gemini-3.8-flash-lite`；3.5 → `gemini-3.5-flash`、`gemini-3.5-flash-lite`；3.1 → `gemini-3.1-pro-preview`、`gemini-3.1-flash-lite`
  - `opencodeGo`：旗舰 → `qwen4-max`、`kimi-k3.1-pro`、`gemini-4-argon`、`grok-4.7`、`glm-5.3`、`step-5-preview`、`deepseek-v4-pro`、`qwen3.8-max`、`kimi-k3`、`gpt-6-luna`；中档 → `mimo-v2.6-pro`、`minimax-m3`、`qwen3.7-plus`、`muse-spark-1.3-contributor`、`muse-spark-1.2-contributor`、`hy4`、`hy4-preview`、`kimi-k2.7-code`、`gpt-5.6-luna`；成本优先 → `glm-5.3-flash`、`deepseek-v4.1-flash`、`mimo-v2.6-flash`、`qwen3.8-flash`、`minimax-m3.1-flash`、`hy3`、`longcat-2.5`、`claude-haiku-5-5`；免费档 → `beam-free`、`iceman-contributor-free`、`hungerg-free`、`hy4-flash-free`
  - `qwen`：Qwen4/3.8 → `qwen4-max`、`qwen3.8-max`、`qwen3.8-flash`、`qwen3.8-2.4t-a95b`、`qwen3.8-27b`；Qwen3.7 → `qwen3.7-max`、`qwen3.7-max-2026-06-08`、`qwen3.7-plus`、`qwen3.7-flash`；Qwen3.6/3.5 → `qwen3.6-plus`、`qwen3.6-flash`、`qwen3.6-35b-a3b`、`qwen3.6-27b`、`qwen3.5-plus`、`qwen3.5-flash`、`qwen3.5-397b-a17b`、`qwen3.5-122b-a10b`、`qwen3.5-35b-a3b`、`qwen3.5-27b`；百炼托管 DeepSeek → `deepseek-v4.1-flash`、`deepseek-v4.1-flash-1017`、`deepseek-v4-pro`、`deepseek-v4-pro-0813`、`deepseek-v4-flash-0731`；通用别名 → `qwen-max`、`qwen-plus`、`qwen-flash`、`qwen-long`；代码专用 → `qwen3-coder-flash`
  - `customAnthropic`：Claude 5.2 → `claude-fable-5-2`、`claude-mythos-5-2`；5.5 主力 → `claude-opus-5-5`、`claude-sonnet-5-5`、`claude-haiku-5-5`；5.x 旧档 → `claude-fable-5-1`、`claude-opus-5`、`claude-sonnet-5`；4.x → `claude-opus-4-8`、`claude-opus-4-7`、`claude-sonnet-4-6`、`claude-haiku-4-5`
  - `custom`：无预置项，仅手动输入
- 厂商默认值：
  - DeepSeek `https://api.deepseek.com` / `deepseek-flash`
  - OpenAI `https://api.openai.com/v1` / `gpt-5.4-mini`
  - Grok `https://api.x.ai/v1` / `grok-4.7`
  - OpenCode Go `https://opencode.ai/inference/go/v1` / `glm-5.3-flash`
  - Gemini `https://generativelanguage.googleapis.com/v1beta/openai` / `gemini-3-flash`
  - 通义千问 (Qwen) `https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1` / `qwen-plus`（千问AI平台 Token Plan（`sk-sp-`）默认端点，OpenAI 兼容；按量付费 `sk-` Key 使用 `https://dashscope.aliyuncs.com/compatible-mode/v1`）
  - 自定义 OpenAI 兼容 Base URL / 模型
  - 自定义（Anthropic 兼容）Base URL / 模型（兼容 `/v1/messages` 的 Anthropic Messages 协议服务，均可由用户填写）
- `AiProviderId` 取值为 `deepseek | openai | grok | opencodeGo | gemini | qwen | custom | customAnthropic`。Qwen 的 API Key 在 `https://bailian.console.aliyun.com/cn-beijing/model/settings/api-key` 获取，`sk-` 开头，认证头为 `Authorization: Bearer <key>`。
- Base URL 按服务商分别配置：`AiSettings.baseUrls` 为 `Record<AiProviderId, string>`，空值表示使用厂商默认端点（历史迁移：原单字段 `customBaseUrl` 已由 `baseUrls` 取代，旧值迁移为 `custom` 条目）。仅 Qwen、「自定义（OpenAI 兼容）」与「自定义（Anthropic 兼容）」可在设置页编辑 Base URL，其余厂商使用固定端点。
- 协议层：`AiProviderDefinition.protocol` 标记服务商协议（缺省 `openai`，`customAnthropic` 为 `anthropic`）。Anthropic 协议由 `src/ai/anthropic.ts` 提供 `anthropicMessagesUrl`（补全 `<base>/v1/messages`，Base URL 可填根地址、`/v1` 结尾或完整 `/messages` 端点）、`anthropicHeaders`（`x-api-key` + `anthropic-version: 2023-06-01` + `content-type: application/json`）、`anthropicBody`（`{ model, max_tokens: 8192, system, messages, stream, thinking? }`）、`anthropicResponseContent`（非流式取 `content[].type === 'text'` 拼接正文、`type === 'thinking'` 作为思考过程）与 `anthropicStreamEvent`（流式取 `content_block_delta` 的 `text_delta` / `thinking_delta`，`message_stop` 结束，无 `[DONE]` 帧）。流式聊天、提交信息生成与合并冲突解决三处请求点按 `protocol` 分支，OpenAI 兼容链路行为不变。
- Qwen 端点按场景区分（抓取时间 2026-11-27）：Token Plan（`sk-sp-` Key）默认走 `https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1`（千问AI平台站，默认值）或 `https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1`（阿里云百炼站）；按量付费（`sk-` Key）走 `https://dashscope.aliyuncs.com/compatible-mode/v1`（中国大陆）或千问AI平台站 `https://maas.qianwenaiapi.com/compatible-mode/v1`；Coding Plan 走 `https://coding.dashscope.aliyuncs.com/v1`；国际站（新加坡）为 `https://dashscope-intl.aliyuncs.com/compatible-mode/v1`；业务空间专属端点形如 `https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1`。
- Qwen 的 API Key 与地域、计费方式（按量计费 / Token Plan / Coding Plan）绑定，Base URL 必须与 Key 配套，跨地域或跨套餐使用会返回 401。
- 端点协议校验（按协议双向校验）：OpenAI 协议服务商（`deepseek`/`openai`/`grok`/`opencodeGo`/`gemini`/`qwen`/`custom`）只发送 `POST <baseUrl>/chat/completions` + `Authorization: Bearer <key>`，`resolveAiProviderConfig` 通过 `baseUrlProtocolError` / `AnthropicEndpointPattern`（`/\/apps\/anthropic(?:\/v1)?(?:\/messages)?\/?$/`）校验：Base URL 以 `/apps/anthropic`（可带 `/v1`、`/messages`）结尾时直接返回 error（保存被拦截），并提示改为 `.../compatible-mode/v1`，或改用「自定义（Anthropic 兼容）」服务商——Anthropic 兼容端点只提供 `/v1/messages`，OpenAI 协议填入必然失败。反向同理，Anthropic 协议服务商（`customAnthropic`）填写以 `/compatible-mode/v1` 或 `/chat/completions` 结尾的地址同样被拦截并给出对向提示。`aiHttpErrorHint` 对 Qwen 的 401/403 输出“当前端点 + 各套餐应使用的端点”的诊断提示（`401 Incorrect API key provided` 多为 Key 与端点不配套，`401 InvalidApiKey` 多为误用其他套餐的 Key），404 多为路径错误。同一提示对 400 参数被拒绝的响应补充说明：可能是不支持所选思考档位（例如 GPT-6.2 系列拒绝 `reasoning_effort=none`）、模型名不被端点支持或参数不被接受。
- 非敏感设置写入 `globalState`（提交设置 `gitlens-lite.ai.settings`、审核设置 `gitlens-lite.ai.review`、代码评审设置 `gitlens-lite.ai.codeReview` 三份独立存储）；API Key 通过 `context.secrets`（VS Code SecretStorage）保存，由操作系统钥匙串保护，不写入 `settings.json`、不写入 globalState、不返回 Webview。
- 提交、合并审核与代码评审的思考程度分别存储，三处可选档位一致，均为 `off/none/low/medium/high/max` 且都支持 `off`；分析请求使用审核设置的 `reasoningEffort`，代码评审使用代码评审设置的 `reasoningEffort`，提交请求使用提交设置的 `reasoningEffort`；AI 合并的冲突解决与合并提交信息共用审核设置的模型/密钥/语言/思考程度，冲突解决另外使用审核规范。
- 思考程度 `off/none/low/medium/high/max` 映射：`off` 完全关闭思考，`none` 为最低思考预算（两者不再等价）；厂商不支持关闭时忽略该设置，不报错也不自动降级为其它档位：
  - DeepSeek：`off` 传 `thinking: { type: 'disabled' }`，其余传 `thinking.enabled + reasoning_effort`；
  - OpenAI：`off` 传 `reasoning_effort: 'none'`；`max` 映射 `xhigh`；
  - OpenCode Go：`off` 传 `reasoning_effort: 'none'`；`max` 映射 `high`；
  - Grok：`off` 不下发参数（4.7/4.6 无关闭档，传 `none` 会触发 `INVALID_ARGUMENT`）；`max` 映射 `xhigh`，`none` 映射 `low`（不可完全关闭）；
  - 通义千问 (Qwen)：不使用 `reasoning_effort`，改传 `enable_thinking`（`off` → `false`，其余 → `true`）。`off` 分支不受流式限制：`buildReasoningRequest` 对 `off` 无条件返回 `{ enable_thinking: false }`，流式与非流式都下发——`false` 是关闭参数，非流式下发安全且必要（提交信息生成与合并冲突解决均为非流式请求）。非 `off` 档位仍受流式约束：`if (!stream) return {}`，只有 `stream` 为 `true` 时才发送（`none` → `false`，其余 → `true`）；非流式的提交信息请求与合并冲突解决请求不发送该参数，因为百炼 thinking 模式**开启**依赖流式输出，非流式带 `enable_thinking: true` 会触发 `InvalidParameter`（400）；
  - 自定义（Anthropic 兼容）：不使用 `reasoning_effort`，改传 `thinking: { type: 'enabled', budget_tokens }`；`off` 与 `none` 都不发送 `thinking`，`low/medium/high/max` 依次为 `1024/2048/4096/6144`（均小于 `max_tokens: 8192`）；启用 thinking 时不发送 `temperature`；
  - Gemini/自定义（OpenAI 兼容）：写入提示词，不强制传参（`off` 也不下发）。
- 实现要点：`buildReasoningRequest` 的 `off` 分支按厂商返回不同字段；不支持关闭的厂商（Grok 4.7/4.6、Gemini、Claude 5.x 思考常开）返回空对象（不下发参数），不做降级重试。
- SCM“更改”标题栏通过 `scm/title` 菜单贡献 `$(sparkle)` 按钮；文件历史/行历史视图通过稳定的 `view/title` 菜单贡献 `$(settings-gear)` 按钮。生成结果通过内置 Git 扩展 API 写入 `Repository.inputBox.value`，不可用时回退剪贴板。
- 视图并入 SCM 侧边栏后不再有独立活动栏容器；设置齿轮位于文件历史/行历史视图标题栏（未使用 `viewContainer/title` 提议 API）。

### 7.5 合并可行性分析

- 分支详情在选中分支不是当前分支时显示“AI 合并分析”区域，动作包括“分析设置”“AI 分析合并可行性”“取消分析”；审核方向为**当前分支（准备合并）→ 选中分支（目标）**，与代码评审方向一致。AI 合并（选中分支 → 当前分支）入口位于分支操作区，未放在分析卡片内。
- `GitRepository.getMergeAnalysisContext(current, selected)` 收集（`source = 当前分支`、`target = 选中分支`）：
  - merge-base、target...source 的领先/落后；
  - `git merge-tree --write-tree --name-only --no-messages` 的无侵入冲突预检；
  - 当前分支最多 30 条提交、源/目标 `diff --stat`、当前分支 diff（提示词内限制 50,000 字符）、工作区更改数量。
- 合并分析与代码评审共用 `streamAiChat`（`src/services/aiChat.ts`）请求 SSE 流，按服务商 `protocol` 分支：OpenAI 兼容走 `POST <baseUrl>/chat/completions`，Anthropic 兼容走 `POST <base>/v1/messages`：
  - 解析 `delta.content` 与可选 `delta.reasoning_content`；非 `text/event-stream` 响应按普通 JSON 兼容；
  - 请求超时 180 秒，支持 CancellationToken 取消；错误类型统一为 `AiGenerationError`；
  - 合并分析结果使用 `结论：安全 | 需注意 | 高风险` 解析为 verdict；代码评审结果使用 `结论：通过 | 需修改 | 高风险`。
- 分支详情 Webview 使用可展开的“分析过程与结果”窗口：
  - 步骤：读取分支与合并基线、检测潜在冲突、收集提交/摘要、调用模型、接收分析、生成结论；
  - 流式输出最终文本，厂商返回思考内容时展示“模型思考过程”；
  - 最终文本由共享 Markdown 渲染器渲染为富文本（见 7.8），思考内容保持纯文本；
  - 顶部展示 verdict badge；失败时展示错误并保留已接收内容。
- 分析状态保存在 `BranchDetailsController`，分支 SHA、当前分支或选择分支变化时自动取消并清空；Git 变化导致面板重渲染时，已接收内容随载荷恢复。

### 7.6 AI 合并

- 入口：
  - 分支详情操作区的“AI 合并到当前分支”按钮，以及命令 `gitlens-lite.aiMergeBranch` / 分支右键菜单；
  - 已存在冲突时，合并冲突面板顶部的“AI 解决冲突”。
- 发起合并前校验：当前分支存在、无进行中的 `MERGE_HEAD`、无已跟踪未提交更改、源分支确有领先提交、审核模型与 API Key 可用；用户模态确认后执行 `git merge --no-commit --no-ff <source>`。`--no-commit` 用于统一生成提交信息，`--no-ff` 保证始终产生合并提交。
- 冲突扫描 `AiMergeService.scanConflicts`：
  - 通过 `git ls-files -u` 读取 stage 1/2/3；缺少 stage 2/3 视为单侧删除，交用户选择保留或删除；
  - 扩展名、NUL 字节、符号链接/子模块、非 UTF-8、文件大小与冲突块数量共同决定文本/非文本；非文本、超大、无法解析的冲突转为版本选择；
  - 文本文件读取工作区内容并由 `parseMergeConflictFile` 解析标准 `<<<<<<<` / `|||||||` / `=======` / `>>>>>>>` 冲突块，保留冲突块前后的上下文与非冲突内容。
- 文本冲突逐文件调用 `AiMergeResolverService.resolveConflicts`：
  - 提示词包含目标/源分支、文件路径、源提交、每个冲突块的上下文、ours、theirs 与可选 base；
  - 模型必须按 `===AI-MERGE-BLOCK n===` / `===AI-MERGE-END n===` 返回每个块的最终内容；
  - `applyMergeResolutions` 按原偏移自后向前替换，保留原文件换行符；写回前重新读取文件，确认未被外部修改；`git add` 暂存成功后计入已解决。
- 二进制、单侧删除、超大/不可解析与 AI 失败的文件在面板中逐个选择“使用当前分支 / 使用合并分支”，全部选择后“继续 AI 合并”调用 `resolveConflict`（stage 2/3 或 `git rm -f`）并重新检查冲突。
- 全部冲突解决后：
  - AI 根据合并后的暂存 diff、源提交、AI 已合并文件与用户选择记录生成正文；
  - 提交标题固定为 `Merge branch '<source>' into <target>`，正文为 2-5 条摘要；生成失败时回退 `MERGE_MSG` 的默认合并信息并在面板明确提示；
  - 用户确认后在面板内执行 `git commit -m`；提交成功关闭面板并刷新视图。
- 状态机（`MergeConflictsController`）：
  - `running`（合并/扫描/逐文件合并/生成信息）、`waiting`（等待版本选择）、`ready`（提交信息已生成）、`committing`、`error`、`cancelled`；
  - 停止 AI 合并只取消 AI 请求与后续处理，不自动 `merge --abort`，保留 `MERGE_HEAD` 与已暂存结果，用户可手动继续或放弃；
  - 每次异步流程使用递增 run id 与 `CancellationTokenSource`，丢弃过期结果；Git watcher 重渲染时不会取消正在执行的合并步骤；
  - 冲突面板通过 `GitService.onDidChange` 刷新，AI 状态独立于 Git 状态保存在控制器中。

### 7.7 AI 代码评审

- 两个入口共用“代码评审设置”（评审模型、评审规则、自定义提示词、输出语言与思考程度）：
  - 分支详情面板在选中分支不是当前分支时显示“AI 代码评审”区域，动作包括“评审设置”“AI 评审分支差异”“取消评审”；评审方向为**当前分支（准备合并）→ 选中分支（目标）**，与同面板“合并分析”的方向一致；
  - 提交详情面板在操作区显示“AI 评审”，评审区域提供“评审设置”“AI 评审这次提交/重新评审”“取消评审”。
- `GitRepository.getCodeReviewContext(当前分支, 选中分支)` 收集分支评审上下文（`source = 当前分支`、`target = 选中分支`，merge-base 至当前分支的差异）：
  - `merge-base(target, source)`（无共同祖先时返回空，面板提示无法评审）；
  - target...source 的领先/落后、当前分支最多 30 条提交、`git status` 更改数量；发起前要求当前分支相对选中分支存在新提交（`behindOfCurrent > 0`），否则提示无需评审；
  - `diff --numstat -M` + `diff --name-status -M` 合并出的变更文件（含重命名与二进制标记）、`diff --stat`、`diff --unified=3 -M` 差异正文。
- `GitRepository.getCommitReviewContext(sha)` 收集提交评审上下文：
  - 复用 `getCommitDetails` 的提交信息、父提交与变更文件；
  - 差异固定相对第一父提交（`git diff -M parent sha`）；根提交使用 `git diff-tree --root -p` 与空树比较；合并提交也按第一父提交评审，与提交详情的“更改的文件”口径一致；
  - `git diff --stat -M` 变更统计与 `--unified=3 -M` 差异正文。
- `AiCodeReviewService` 经 `streamAiChat` 请求模型；提示词分别由 `buildCodeReviewPrompt` / `buildCommitReviewPrompt` 生成，共用资深评审角色、规则/提示词、输出语言、思考程度与固定的 `结论：通过 | 需修改 | 高风险` 约定：
  - 分支 user：目标分支（选中）+ 源分支（当前分支，待合并）、merge-base、领先/落后、工作区更改、变更文件列表（最多 200 条）、当前分支提交、diff stat 与差异正文；
  - 提交 user：提交 SHA、标题、作者、父提交、评审基线、是否合并提交、完整提交信息、变更文件列表、diff stat 与差异正文；
  - 差异正文上限 80,000 字符，超出截断并标注。
- 评审结果：
  - 流式展示报告与思考过程，保留上限 40,000 字符；评审报告由共享 Markdown 渲染器渲染；
  - `parseCodeReviewVerdict` 解析结论行为 `pass / changes / risky`，顶部展示结论徽标，失败或取消时保留已接收内容；
  - 分支评审状态保存在 `BranchDetailsController`，分支 SHA、当前分支或选择分支变化、切换分支、拉取/合并/变基/重置/重命名时自动取消并清空；
  - 提交评审状态保存在 `CommitDetailsController`，以提交 SHA 为键；切换到其他提交或销毁面板时取消并清空，刷新时保留同一提交的评审结果。Webview 在评审开始前不渲染评审区域，状态更新时插入并按运行/完成状态展开。

### 7.8 AI 结果富文本渲染

- `media/markdown.js` 是 Webview 内无第三方依赖的 Markdown 渲染器，同时供“AI 合并分析”“AI 代码评审”结果区与结论追问的回答使用；`media/markdown.css` 只作用于 `.gl-markdown`，`media/review.css` 提供两处评审共用的执行步骤、徽标、思考过程与结果区样式，二者均由 `getBranchWebviewHtml` / `getWebviewHtml` 按页面加载。
- 支持标题、加粗、斜体、删除线、行内代码、围栏代码块（带语言标签）、有序/无序与嵌套列表、引用、表格、分隔线与链接；流式期间未闭合的围栏代码块、粗体或表格按已接收内容容错渲染。
- 配色采用主题令牌并参考 opencode 的 Markdown 主题映射：标题使用 `charts.purple`（H1/H2 最亮，H3-H6 递减），加粗使用 `charts.orange`，斜体使用 `charts.yellow`，行内代码与代码块使用 `charts.green`，链接使用 `textLink.foreground`，列表与引用使用主题辅助色。
- 安全边界：原始 HTML 全部转义；链接与图片仅接受 `http:`、`https:`、`mailto:`，其他协议只渲染标签文本；语言标签与属性统一转义；不加载 AI 输出中的远程图片。
- Webview 收到 `analysisChunk` / `codeReviewChunk` / `commitReviewChunk` 时先累积原始文本，再以 80ms 节流重绘；重绘前记录滚动位置，用户停留在底部时自动跟随，否则保持原位置。点击链接经 `openExternal` 消息交给宿主校验协议后打开。
- “模型思考过程”窗口同样跟随流式输出：追加分片时若用户停留在底部（阈值 32px）则滚动到最新内容；区块重渲染时恢复原滚动位置或继续贴底，避免完成瞬间跳回顶部。分支评审与提交评审共用该逻辑，合并分析使用同一实现。

### 7.9 结论追问

- 入口：分支详情的“AI 合并分析”“AI 代码评审”与提交详情的“AI 代码评审”在结论生成后（`status === 'done'` 且输出非空），结果下方渲染“继续提问”区域，包含历史问答、输入框与“提问”按钮；提问运行中输入框禁用并显示“停止回答”。
- 提示词（`src/ai/followUp.ts`）：
  - system 复用首次分析/评审的 system（角色、评审规则、自定义提示词与结论约定），追加“回答追问”的约束、输出语言与思考程度；
  - user 依次包含仓库事实（复用 `buildMergeReviewPrompt` / `buildCodeReviewPrompt` / `buildCommitReviewPrompt` 的 user 内容，含 diff）、本次结论（上限 30,000 字符）、最近 6 轮已完成问答（每条回答裁剪 4,000 字符）与当前问题；
  - 问题去除首尾空白并截断到 2,000 字符。
- 请求：`AiFollowUpService.ask` 复用 `streamAiChat`，超时 120 秒，回答上限 20,000 字符；沿用该区块的模型、API Key 与思考程度；失败、取消的回答不进入后续历史。
- 交互与状态：
  - `FollowUpRunner`（`src/webviews/followUp.ts`）为每个区块各持一个实例，同一时间只允许一个回答，通过递增 generation 丢弃取消前仍在途的流式分片；
  - 问答保存在 `MergeAnalysisPayload.qa` / `CodeReviewPayload.qa`，随面板载荷恢复；宿主通过 `qaState` / `qaChunk` 更新 Webview，回答按 Markdown 流式渲染；
  - 重新分析/评审、切换分支、切换提交、拉取/合并/变基/重置/重命名、关闭面板都会取消在途追问；追问只作用于已完成的结论，不会触发重新分析。

## 8. 命令与安全

- 41 条命令统一 `safe` 包装：捕获异常 → error 日志 + 用户错误提示，不让异常穿透扩展宿主。
- 命令参数可以是 `Uri`（资源管理器）、`GitViewNode`（视图右键）或普通对象（TreeItem.command / Webview）；`readArgs` 归一化并优先读取 `data`。
- 写操作：
  - `checkoutBranch` 先弹模态确认，再执行 `git checkout <name>`（参数数组）；远程分支通过 `checkout -b <local> --track <remote>` 创建本地跟踪分支。
  - `createBranch` 接收 `root + sha/branch` 作为起点（缺省 `HEAD`），输入分支名后选择“创建并切换”或“仅创建”；`GitRepository.createBranch` 先 `check-ref-format --branch` 校验名称，再执行 `checkout -b` 或 `branch`。
  - `pullCurrent` 仅作用于当前分支，要求已设置上游，执行 `git pull --no-edit`；失败时保留 Git 的合并/变基中间状态并显示原始输出。
  - `pushBranch` 支持当前或非当前本地分支：有上游时按上游 refspec 推送，无上游时选择远程并执行 `git push --set-upstream`。
  - `mergeBranch` / `rebaseBranch` / `resetCurrent` 先选择模式并模态确认，再执行对应 Git 命令；合并/变基冲突时保留 Git 的中间状态并提示继续或取消方式。
  - `aiMergeBranch` 先校验工作区、合并状态、领先提交与审核模型/密钥，模态确认后执行 `git merge --no-commit --no-ff`，并把后续 AI 解决与提交交给 `MergeConflictsController`。
  - `getMergeState` / `resolveConflict` / `stageConflict` / `commitMerge` / `abortMerge`：只读取或修改当前 `MERGE_HEAD` 状态；冲突解决使用 `--ours`/`--theirs` 与 `git add`，提交使用生成的合并消息。
  - `renameBranch` 先用 `check-ref-format --branch` 校验名称；`deleteBranch` 先用 `-d`，未完全合并时再询问是否 `-D`。
  - `fetch` 使用带进度通知的 `git fetch --all --prune`。
  - `generateCommitMessage` 只发送已暂存 diff；未配置 API Key 时引导打开 AI 设置；生成结果写入原生 SCM 提交框；生成期间通过 `gitlens-lite:generatingCommitMessage` 上下文把 SCM 标题栏 AI 按钮切换为停止按钮，再次点击取消请求，结束后恢复。
  - `openAiSettings` / `openAiReviewSettings` / `openAiCodeReviewSettings` 打开 AI 设置面板对应标签页；API Key 仅经 `SecretStorage` 写入 OS 钥匙串。
  - stash 通过集成终端执行，执行前确认。
- 远程链接只生成并 `openExternal`，不访问令牌。
- 未实现任何 shell 字符串拼接。

## 9. 错误处理与日志

- 外部 Git 调用、Webview 消息、文件读取全部 try/catch 或返回结果对象。
- 预期失败（未跟踪文件 blame、无 HEAD 的 log）用 `allowFailure`，不输出误导性错误。
- 非预期失败输出 `scope + cwd/path + stderr` 到 `GitLens Lite` OutputChannel；UI 只显示简短提示。
- 不使用 `throw` 作为业务错误输出；解析器遇到非法行直接跳过，保留其余有效数据。

## 10. 测试与验证

- 单元测试：61 项，覆盖提交/分支/状态/blame/diff/numstat/raw commit/引用、合并消息解析、格式化、远程 URL、AI 默认设置/提示词/思考程度/客户端/local mock/流式分析/SecretStorage 隔离，代码评审默认设置与规范化、分支/提交评审提示词与结论解析、评审流式请求 mock，追问提示词（结论/历史/问题）与追问流式请求 mock，提交图线性/合并/汇入车道计算，Markdown 富文本渲染与转义/链接协议过滤，以及冲突块解析/diff3/CRLF/多块写回、AI 冲突响应解析、合并提交信息提示词与规范化、AI 合并请求 mock。
- 集成测试：真实 VS Code 扩展宿主 + 临时多分支仓库，验证：
  - 扩展激活、API 返回；
  - 仓库发现（main 分支）；
  - blame 行数/作者/hunk；
  - 提交详情文件；
  - 视图聚焦命令；
  - 注解开关命令；
  - `vscode.diff` 虚拟文档；
  - 提交详情面板打开；
  - 分支详情面板打开（`feature · 分支`）；
  - 拉取当前分支、推送非当前本地分支（`origin` 指向本地裸仓库）；
  - 合并冲突面板打开（真实 `git merge` 冲突，读取两个冲突文件）；
  - AI 设置、合并分析设置与代码评审设置面板打开；
  - 未跟踪文件、状态。
- 可视化验证：通过 `--remote-debugging-port` + CDP 截图检查真实渲染，见 `docs/screenshots/`。

## 11. 已知权衡

- 所有 Git 查询按需同步执行（异步 Promise），没有 GitLens 的深度缓存与增量图布局；大仓库首次展开会有延迟。
- 追溯列会推动代码，这是 GitLens 的真实行为，但在窄编辑器下会压缩代码空间。
- 行历史只解析 `git log -L` 的提交头，不展示每个历史版本的补丁。
- 提交详情文件列表使用首父 diff；合并提交的文件列表可能为空。
- 未实现 Webview 序列化恢复（VS Code 重启后面板不自动恢复）。
- 分支详情只列出提交记录，不提供提交图或分支间文件 diff；远程分支不提供重命名/删除。
- 合并冲突处理依赖 `MERGE_HEAD`，未覆盖 rebase/cherry-pick 冲突；三方合并编辑器依赖内置 Git 扩展，不可用时回退为打开文件手动编辑。
- 提交合并时使用 `git commit -m`，尊重用户 Git 钩子与签名配置；钩子失败会保留合并状态并显示错误。
- AI 生成只读取已暂存改动；模型名称随厂商更新可能需要手动调整，自定义（OpenAI 兼容）服务必须兼容 `/chat/completions`，自定义（Anthropic 兼容）服务必须兼容 `/v1/messages`。
- 合并分析依赖 `git merge-tree --write-tree`（Git 2.38+），只覆盖 merge 场景，不覆盖 rebase/cherry-pick；流式思考过程仅在厂商返回可读 `reasoning_content` 时显示。
- AI 合并固定使用 `--no-ff`，可快进场景也会产生合并提交；无法解析的标准冲突块、超大文本、非 UTF-8、二进制/模型资源不做自动合并，必须由用户选择版本。
- AI 合并逐文件、逐块请求模型，冲突文件很多时耗时会线性增长；每个请求超时 180 秒，可通过面板停止。
- AI 合并提交信息生成失败时回退 Git 默认合并信息；该回退在面板中明确提示，不静默覆盖错误。
- SCM 输入框内的按钮依赖 VS Code 提议 API，未在稳定版启用；因此按钮放在 `scm/title` 的“更改”标题栏，生成结果写入原生提交框。
