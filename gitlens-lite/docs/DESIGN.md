# GitLens Lite 设计文档

## 1. 目标与非目标

### 目标

- 复刻 GitLens 社区版最常用的编辑器内体验与信息架构。
- 保持与 GitLens 相近的视觉规范：行尾追溯、追溯列、热力图、提交详情。
- 不依赖运行时第三方库；Git 调用、解析、Webview 均自行实现。
- 所有核心解析与布局逻辑可测试；真实 VS Code 扩展宿主可运行。

### 非目标

- 不做 GitLens Pro 的 Launchpad、Worktrees、Cloud Patches、PR 集成；AI 仅用于提交信息生成。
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
│   ├── commands/index.ts         # 35 条命令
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
│   ├── ai/
│   │   └── providers.ts          # 厂商、默认模型、提示词、OpenAI 兼容 URL
│   ├── services/
│   │   ├── gitCli.ts             # execFile 封装
│   │   ├── gitService.ts         # 仓库发现、查询、缓存、监听
│   │   ├── gitContentProvider.ts # gitlens-lite: 虚拟文档
│   │   ├── avatar.ts             # Gravatar 地址
│   │   ├── avatarService.ts      # 头像下载、PNG/SVG 缓存、首字母回退
│   │   ├── aiSettings.ts         # 非敏感设置 + SecretStorage 密钥
│   │   └── aiCommitMessage.ts    # OpenAI 兼容请求、响应清理、取消/超时
│   ├── views/                    # 9 个 TreeDataProvider
│   └── webviews/                 # 提交详情、分支详情、合并冲突、AI 设置、消息协议
├── media/                        # Webview CSS/JS、图标
├── test/unit/                    # 27 项 node:test 测试（头像服务依赖 VS Code 全局存储，通过集成测试与截图验证）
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
 ├─ new CommitDetailsController()    提交详情面板
 ├─ new BranchDetailsController()    分支详情面板
 ├─ new AnnotationsController()      状态栏 + 编辑器装饰 + context key
 ├─ new GitCodeLensProvider()        languages.registerCodeLensProvider
 ├─ new BlameHoverProvider()         languages.registerHoverProvider
 ├─ new GitContentProvider()         注册 gitlens-lite: scheme
 ├─ registerCommands()               35 条命令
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

- `repositories`：仓库根 → 工作区更改/最近提交分组。
- `commits`：仓库（多根时）→ 当前分支分组 → 提交 → 文件。
- `branches`：目录树或平铺；可显示远程分支。点击分支打开“分支详情”面板；当前分支、普通本地分支与远程分支使用不同 `contextValue`，驱动拉取、推送、合并、变基、重置、重命名、删除等右键菜单。分支视图标题栏提供拉取/推送/合并入口。
- `remotes`：远程 → 远程分支 → 提交。
- `stashes` / `tags` / `contributors`：对应实体 → 文件/提交。
- `fileHistory`：活动文件 → 提交 → 文件。
- `lineHistory`：活动文件当前行 → 提交。

节点 `data` 携带 `{root, sha, path, branch}`，以便 `view/item/context` 菜单命令通过 TreeItem 参数拿到数据；同时 `TreeItem.command.arguments` 保证点击行为。

文件/行历史不直接读取当前活动编辑器，而是由 `HistoryTarget` 记录最近的真实 `file` 编辑器路径与行号；diff、Webview、设置页等虚拟编辑器不会覆盖该目标。因此从提交文件列表打开 diff 后，左侧两个历史视图仍保持在原文件上。

文件/行历史按 `HistoryPageSize = 10` 分页：目标文件或行变化时重置到 10 条；列表底部追加一个“加载更多”节点，每次点击把页大小增加 10，重新查询并刷新。通过多取 1 条判断是否还有更多，避免出现无限“加载更多”。

工作区更改的文件节点也只设置 `resourceUri`（文件类型/文件夹图标），`label` 为文件名，`description` 为相对目录；文件的 M/U 状态由 VS Code Git 装饰显示，目录额外补充状态文本。

提交列表节点通过 `commitItems()` 批量解析作者头像：优先读取全局存储中的 Gravatar PNG，失败时生成彩色首字母 SVG；文件历史、行历史、提交、分支、标签、贡献者列表共用同一套缓存。

提交的子文件节点只设置 `resourceUri`，让 VS Code 使用文件图标主题渲染 C#/CSV 等类型图标；`label` 为文件名，`description` 为 `+/−` 统计与相对目录。TreeView 的描述文本不支持分段着色，完整状态放在 tooltip 中。

多仓库时通过 `repositoriesOrBuild()` 统一生成仓库根节点；单仓库直接展示内容，减少层级。

## 7. Webview

### 7.1 提交详情

- `CommitDetailsController` 单例编辑器面板；`retainContextWhenHidden=false`，隐藏后重新加载并重新 handshake。
- 消息：`ready` → `render`；`action`（copySha/copyMessage/diffPrevious/openRemote/openFile/openCommit/refresh）。
- 面板标题：`shortSha · 截断 subject`。
- 载荷在 host 端完成格式化（日期、相对时间、头像、远程可用性），webview 只负责渲染与交互。
- HTML/CSS 全部使用 VS Code 主题变量；CSP 允许扩展资源、https 图片与 inline style。

### 7.2 分支详情

- `BranchDetailsController` 单例面板；标题为 `分支名 · 当前分支/远程分支/分支`。
- 载荷：分支类型与全名、上游跟踪、相对当前分支的领先/落后与共同祖先、最新提交、提交总数与提交列表（初始 40 条，可继续加载）。
- 动作：切换、拉取（仅当前分支）、推送（本地分支，无上游时选择远程并设置上游）、合并（默认/仅快进/禁止快进）、变基、重置（soft/mixed/hard）、重命名、删除、复制分支名/最新哈希、fetch、在浏览器打开；具体 Git 命令统一走 `commands`，确认、错误提示与刷新保持一致。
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

### 7.4 AI 提交信息设置与生成

- `AiSettingsPanelController` 单例面板，字段包括厂商、Base URL（自定义）、模型、API Key、格式、自定义提示词与输出语言。
- 厂商默认值：
  - DeepSeek `https://api.deepseek.com` / `deepseek-flash`
  - OpenAI `https://api.openai.com/v1` / `gpt-5.4-mini`
  - Grok `https://api.x.ai/v1` / `grok-4.7`
  - OpenCode Go `https://opencode.ai/inference/go/v1` / `glm-5.3-flash`
  - Gemini `https://generativelanguage.googleapis.com/v1beta/openai` / `gemini-3-flash`
  - 自定义 OpenAI 兼容 Base URL / 模型
- 非敏感设置写入 `globalState`；API Key 通过 `context.secrets`（VS Code SecretStorage）保存，由操作系统钥匙串保护，不写入 `settings.json`、不写入 globalState、不返回 Webview。
- `AiCommitMessageService` 统一使用 OpenAI `/chat/completions` 协议：
  - Bearer API Key；OpenCode Go 额外发送 `x-opencode-session`；
  - 60 秒超时、CancellationToken 取消、响应代码围栏清理；
  - 只发送已暂存 diff，超过 60,000 字符截断；
  - 发生未解决合并冲突时禁止生成。
- SCM“更改”标题栏通过 `scm/title` 菜单贡献 `$(sparkle)` 按钮；生成后通过内置 Git 扩展 API 写入 `Repository.inputBox.value`，不可用时回退剪贴板。
- GitLens Lite 视图通过稳定的 `view/title` 菜单在 `fileHistory` / `lineHistory` 标题栏贡献 `$(settings-gear)` 按钮打开 AI 设置；VS Code 稳定版尚未开放 `viewContainer/title`（提议 API），因此未在容器标题栏放置按钮。

## 8. 命令与安全

- 35 条命令统一 `safe` 包装：捕获异常 → error 日志 + 用户错误提示，不让异常穿透扩展宿主。
- 命令参数可以是 `Uri`（资源管理器）、`GitViewNode`（视图右键）或普通对象（TreeItem.command / Webview）；`readArgs` 归一化并优先读取 `data`。
- 写操作：
  - `checkoutBranch` 先弹模态确认，再执行 `git checkout <name>`（参数数组）；远程分支通过 `checkout -b <local> --track <remote>` 创建本地跟踪分支。
  - `pullCurrent` 仅作用于当前分支，要求已设置上游，执行 `git pull --no-edit`；失败时保留 Git 的合并/变基中间状态并显示原始输出。
  - `pushBranch` 支持当前或非当前本地分支：有上游时按上游 refspec 推送，无上游时选择远程并执行 `git push --set-upstream`。
  - `mergeBranch` / `rebaseBranch` / `resetCurrent` 先选择模式并模态确认，再执行对应 Git 命令；合并/变基冲突时保留 Git 的中间状态并提示继续或取消方式。
  - `getMergeState` / `resolveConflict` / `stageConflict` / `commitMerge` / `abortMerge`：只读取或修改当前 `MERGE_HEAD` 状态；冲突解决使用 `--ours`/`--theirs` 与 `git add`，提交使用生成的合并消息。
  - `renameBranch` 先用 `check-ref-format --branch` 校验名称；`deleteBranch` 先用 `-d`，未完全合并时再询问是否 `-D`。
  - `fetch` 使用带进度通知的 `git fetch --all --prune`。
  - `generateCommitMessage` 只发送已暂存 diff；未配置 API Key 时引导打开 AI 设置；生成结果写入原生 SCM 提交框。
  - `openAiSettings` 打开 AI 设置面板；API Key 仅经 `SecretStorage` 写入 OS 钥匙串。
  - stash 通过集成终端执行，执行前确认。
- 远程链接只生成并 `openExternal`，不访问令牌。
- 未实现任何 shell 字符串拼接。

## 9. 错误处理与日志

- 外部 Git 调用、Webview 消息、文件读取全部 try/catch 或返回结果对象。
- 预期失败（未跟踪文件 blame、无 HEAD 的 log）用 `allowFailure`，不输出误导性错误。
- 非预期失败输出 `scope + cwd/path + stderr` 到 `GitLens Lite` OutputChannel；UI 只显示简短提示。
- 不使用 `throw` 作为业务错误输出；解析器遇到非法行直接跳过，保留其余有效数据。

## 10. 测试与验证

- 单元测试：27 项，覆盖提交/分支/状态/blame/diff/numstat/raw commit/引用、合并消息解析、格式化、远程 URL、AI 默认设置/提示词/客户端/local mock/SecretStorage 隔离。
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
  - AI 设置面板打开；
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
- AI 生成只读取已暂存改动；模型名称随厂商更新可能需要手动调整，自定义服务必须兼容 OpenAI `/chat/completions`。
- SCM 输入框内的按钮依赖 VS Code 提议 API，未在稳定版启用；因此按钮放在 `scm/title` 的“更改”标题栏，生成结果写入原生提交框。
