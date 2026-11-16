# 验证记录

- 验证时间：2026-11-10
- 版本：1.18.1（文件/行历史视图使用新的 SCM 视图 ID，修复迁移后不显示）
- 环境：macOS、Visual Studio Code 1.144.0、Node 25.2.1、Git 2.52.0
- 扩展宿主：`/Applications/Visual Studio Code.app/Contents/MacOS/Code`

## 1. 构建

```text
$ npm run compile
> npm run check-types && node esbuild.mjs
> tsc -p tsconfig.json --noEmit
  dist/extension.js      370.7kb
  dist/extension.js.map  671.0kb
⚡ Done in ~10ms
```

- `tsc` 严格模式零 error；无未处理警告。
- esbuild 输出 CommonJS bundle，`vscode` 作为 external。

## 2. 单元测试

> 单元测试不依赖 VS Code 扩展宿主；AI 请求通过本地 mock HTTP 服务验证，不消耗真实 API 额度。

```text
$ npm run test:unit
tests 61
pass 61
fail 0
```

覆盖：

- 提交日志字段/记录分隔、引用分类（HEAD/分支/远程/tag）、远程 HEAD 符号引用；
- 分支 ahead/behind、当前分支、远程分支过滤；
- porcelain status（暂存/工作区/未跟踪/重命名/冲突）；
- blame 逐行解析、boundary、未提交零 SHA、hunk 聚合；
- diff hunk（新增/修改/删除）、numstat 重命名、name-status 合并；
- raw commit 头/消息体；
- remotes/tags/stashes/contributors；
- 模板占位符、截断、中文/英文相对时间、首字母；
- 远程 URL → GitHub/GitLab/Bitbucket 链接；
- 合并 `MERGE_MSG` 的 `# Conflicts:` 文件列表与来源分支；
- AI 默认厂商/模型、Base URL 校验、OpenAI 兼容 URL、提示词；
- AI 客户端响应解析、代码围栏清理与 HTTP 错误；
- AI 设置与 SecretStorage 隔离：API Key 只写入 secrets，不进入 globalState；
- 审核设置默认值、合并分析提示词、`结论` 行到 verdict 的解析；
- 代码评审设置默认值与规范化、评审规则/提示词与合并审核设置相互独立；
- 代码评审提示词（规则、自定义提示词、文件状态与重命名、diff）与 `结论：通过 | 需修改 | 高风险` 解析；
- 提交评审提示词（提交信息、父提交/根提交/合并提交基线、文件状态、diff）与单次提交评审流式 mock；
- 代码评审流式请求 mock：content + reasoning_content 解析、模型名与 `stream: true`；
- 追问提示词：结论、仓库事实、历史问答与当前问题的拼装，问题裁剪；追问流式请求 mock；
- 提交图：线性历史单车道、合并提交分叉第二车道、多条车道汇入同一提交、空历史的边界；
- 思考程度到各厂商参数的映射；
- Markdown 富文本渲染：标题/强调/行内代码、围栏代码块、嵌套列表、表格、引用与分隔线、流式未闭合语法容错、裸 URL 中文标点、原始 HTML 转义与链接协议过滤；
- 合并分析 SSE 流式解析（content + reasoning_content）；
- 标准冲突块、diff3、CRLF、多冲突块的解析与写回；
- AI 冲突解决响应的块数量/冲突标记校验与代码围栏清理；
- AI 合并提交信息提示词、固定合并标题与正文规范化；
- AI 合并请求 mock：冲突解决与合并提交信息两条非流式请求。

## 2.1 AI 合并流程校验

使用真实临时 Git 仓库 + mock 模型响应验证 `AiMergeService`/`GitRepository` 的完整合并链路（临时脚本已清理，不进入打包产物）：

- 文本冲突 + PNG 二进制冲突：`git merge --no-commit --no-ff` 后，扫描得到 1 个文本冲突和 1 个二进制选择项；
- mock 模型按块返回合并内容，写回 `app.txt` 并 `git add` 成功；
- 二进制冲突通过 `resolveConflict('logo.png', 'theirs')` 选择合并分支版本；
- `commitMerge` 生成双父合并提交，提交信息标题为 `Merge branch 'feature' into main`；
- 可快进但强制 `--no-ff` 的干净合并不产生冲突，扫描为空并可直接生成合并提交信息、提交。
- 结果：两条流程均通过，退出码 0。

## 2.2 创建分支校验

使用真实临时 Git 仓库 + mock vscode 模块验证 `GitRepository.createBranch`（临时脚本已清理）：

- `createBranch('only-create', 'main', false)`：分支创建成功，当前分支仍为 `main`；
- `createBranch('switch-create', 'main', true)`：分支创建并切换成功，`git branch --show-current` 为 `switch-create`；
- `createBranch('bad name', 'main', false)`：`check-ref-format --branch` 拒绝非法名称，返回失败信息。
- 结果：三项均通过，退出码 0。

## 3. 扩展宿主集成测试

```text
$ npm run test:integration
...
GitLens Lite 集成测试通过
Exit code: 0
```

`test/integration/runTest.js` 会创建临时仓库 `.tmp-workspace`：

- `main` 分支：first commit、second commit、tag `v1.0`；
- `feature` 分支：feature commit；
- `main` 上 main commit + merge feature；
- `origin` 指向 `.tmp-remote.git` 本地裸仓库，`main` 与 `feature` 已推送并设置上游；
- `conflict` 分支与 `main` 同时修改 `conflict.txt`、`conflict-two.txt`，用于制造真实合并冲突；
- `review` 分支在 `main` 之上新增 `review.txt`，用于 AI 代码评审的可视化与端到端验证；
- 未跟踪文件 `untracked.txt`。

测试步骤与实际结果：

| 步骤 | 结果 |
| --- | --- |
| 查找并激活 `uncaha.gitlens-lite` | 通过，返回 API 与版本 |
| 命令注册 | `gitlens-lite.aiMergeBranch`、`gitlens-lite.createBranch`、`gitlens-lite.openAiCodeReviewSettings`、`gitlens-lite.cancelGenerateCommitMessage` 存在于注册命令列表 |
| `api.getRepositories()` | 发现 1 个仓库，当前分支 `main` |
| 打开 `a.txt` | 成功 |
| `api.getBlame(a.txt)` | 4 行，作者 `Test User`，≥2 个 hunk |
| `api.getCommitDetails(root, sha)` | 含 `a.txt` 文件 |
| 聚焦 `commits` / `fileHistory` 视图 | 命令执行无异常 |
| 切换文件追溯/热力图/更改（开/关） | 命令执行无异常 |
| `diffWithPrevious` | 通过 `gitlens-lite:` 虚拟文档打开 `a.txt` diff 标签页 |
| `showCommitDetails` | 打开标题为 `shortSha · subject` 的面板 |
| `showBranchDetails` | 打开标题为 `feature · 分支` 的面板 |
| `pullBranch` | 当前 `main` 已设置上游，拉取成功 |
| `pushBranch` | 将非当前 `feature` 推送到本地裸远程成功 |
| `showMergeConflicts` | 执行真实 `git merge conflict` 产生冲突后，打开“合并冲突 · main ← conflict”面板 |
| `openAiSettings` | 打开“AI 提交信息设置”面板 |
| `openAiReviewSettings` | 打开“AI 合并分析设置”标签页 |
| `openAiCodeReviewSettings` | 打开“AI 代码评审设置”标签页 |
| `api.getStatus(root)` | 含 `untracked.txt`（untracked） |
| 未跟踪文件 blame | 返回 `undefined` |

测试启动注意：本机环境带有 `ELECTRON_RUN_AS_NODE=1`，会导致 VS Code 以 Node 模式启动并把工作区当作脚本执行；测试脚本启动前显式删除该环境变量。VS Code 可执行文件路径可通过 `VSCODE_EXECUTABLE` 覆盖。

本次 1.18.1 改动后重新执行：`GitLens Lite 集成测试通过`，`Exit code: 0`。AI 合并、创建分支与 AI 代码评审设置命令已注册，`MergeConflictsController`、`BranchDetailsController`、`CommitDetailsController` 在扩展激活时完成依赖注入。

## 4. 可视化验证

使用 `GITLENS_LITE_VISUAL=details|annotations|changes|branch` 启动集成测试，保留真实扩展宿主窗口；通过 `--remote-debugging-port=9333` 与 CDP 截取主窗口。

截图文件：

- `docs/screenshots/annotations.png`：文件追溯列 + 热力图 + 当前行行尾追溯 + 行高亮 + CodeLens + 状态栏 + 文件/行历史视图（含提交人头像）。
- `docs/screenshots/file-history-files.png`：文件历史提交展开后的文件列表，显示 C# 文件类型图标、文件名、相对路径与 +/− 统计。
- `docs/screenshots/history-pinned.png`：打开提交文件 diff 后，左侧文件历史与行历史仍保持原文件。
- `docs/screenshots/worktree-files.png`：仓库视图的工作区更改文件行，文件名在前、路径在后，M/U 由 Git 装饰显示。
- `docs/screenshots/history-more.png`：文件/行历史首次加载 10 条及底部“加载更多”节点。
- `docs/screenshots/commit-details.png`：提交详情面板，作者卡片、哈希复制、统计、文件列表、父提交/提交者信息。
- `docs/screenshots/branch-details.png`：当前分支详情面板，分支徽标、拉取/推送/获取远程更新按钮、上游跟踪、最新提交、提交总数与提交记录。
- `docs/screenshots/merge-conflicts.png`：合并冲突面板，冲突文件列表、按分支选择的解决按钮、合并编辑器入口、冲突进度与自动生成的合并提交信息。
- `docs/screenshots/ai-settings.png`：AI 设置面板，厂商/模型/API Key、SecretStorage 说明、提交信息格式与语言。
- `docs/screenshots/scm-views.png`：SCM 侧边栏中的文件历史/行历史视图（与仓库、提交、分支同组），行历史标题栏显示齿轮设置入口；活动栏不再显示 GitLens Lite 图标。
- `docs/screenshots/ai-review-settings.png`：AI 设置面板的“合并分析”Tab，审核模型、API Key 状态、独立的思考程度与自定义审核规范。
- `docs/screenshots/merge-analysis.png`：分支详情的 AI 合并分析区域；当前分支为 review、选中目标分支为 main，文案为“审核将当前分支 review 合并到目标分支 main 的可行性”，完成一次分析后展示“需注意”徽标、6 个执行步骤、思考过程与 Markdown 报告，下方代码评审区域方向一致。
- `docs/screenshots/ai-code-review-settings.png`：AI 设置面板的“代码评审”Tab，评审模型、API Key 状态、独立思考程度、评审规则与自定义提示词。
- `docs/screenshots/code-review-result.png`：分支详情的 AI 代码评审区域完成一次评审后的状态；当前分支为 review、选中目标分支为 main，文案为“评审当前分支 review 相对目标分支 main 的差异代码”，含“需修改”结论徽标、评审步骤、变更文件/提交数量与模型信息。
- `docs/screenshots/commit-code-review.png`：提交详情的 AI 代码评审区域完成一次评审后的状态，含“需修改”结论徽标、5 个执行步骤、根提交基线文案、Markdown 评审报告与模型信息。
- `docs/screenshots/follow-up-question.png`：合并分析结论下方的“继续提问”区域，展示已发送问题、流式回答与输入框；代码评审区块使用同一套问答组件。
- `docs/screenshots/commit-follow-up.png`：提交详情的评审结论下方“继续提问”区域，展示已发送问题、流式回答与输入框。
- `docs/screenshots/commit-list.png`：分支详情的提交记录列表，展示提交图车道（含合并分叉与汇入曲线）、内联引用标签、作者、短哈希与相对时间列。
- `docs/screenshots/history-target.png`：文件历史展开提交后的文件列表，当前文件 `a.txt` 使用强调色、整名高亮与右侧圆点标记。

AI 合并面板未新增截图；其 UI 由同一套 Webview 样式与事件协议渲染，`media/mergeConflicts.js` 已通过 Node 语法检查，集成测试确认面板可打开。

观察结果：

- 行尾追溯紧跟代码，颜色/间距与 GitLens 规范一致；未提交文案与配置已接入。
- 追溯列在代码左侧形成独立列，代码整体右移，符合 GitLens 的 `before` 伪 gutter 行为。
- 热力图按年龄着色，带左侧色条、概览标尺与文字淡出。
- 状态栏项、CodeLens、文件历史/行历史均正确出现；文件/行历史中的提交人头像来自 Gravatar 缓存。
- 提交详情面板无溢出，文件行可点击打开 diff（由命令实现）。
- 分支详情面板在 1024px 左右宽度下无横向溢出：标题、徽标、操作按钮、摘要卡片与提交行按预期换行；当前分支隐藏切换/合并/变基/重置/删除按钮。
- 合并冲突面板显示两项冲突，`使用 main` / `使用 conflict` / `合并编辑器` / `标记已解决` 按钮可点击；通过 CDP 验证“使用当前分支”解决后进度从 0/2 更新为 1/2、2/2，提交按钮由禁用变为可用；`git.openMergeEditor` 能打开 VS Code 三方合并编辑器。
- 文件历史/行历史视图已并入 SCM 侧边栏，与仓库/提交/分支同组，活动栏不再显示 GitLens Lite 图标；视图标题栏的齿轮按钮可打开 AI 设置面板，该入口通过稳定的 `view/title` 菜单贡献。
- AI 设置面板 Tab 可切换“AI 提交信息”与“合并分析”，审核设置页显示审核模型、密钥状态、独立思考程度与审核规范。
- 分支详情合并区域显示 AI 合并分析卡片，包含“分析设置”“AI 分析合并可行性”和可展开的“分析过程与结果”窗口；方向与代码评审一致（当前分支 → 目标分支），AI 合并按钮移至分支操作区。
- 通过 CDP 配置本地 mock 分析服务并点击“AI 分析合并可行性”：请求按“当前分支 → 目标分支”方向携带 `Target branch (selected, merge destination): main`、`Source branch (current branch to merge into target): review`、1 个当前分支提交与 1 个变更文件；执行步骤全部完成（基线、无潜在冲突、当前分支领先 1 / 目标分支领先 2），流式输出 `结论：需注意`，verdict badge 显示“需注意”，输出窗口自动展开并渲染 Markdown；设置面板 Tab 可在“AI 提交信息”和“合并分析”间切换。AI 合并按钮位于分支操作区（选中分支 → 当前分支），不在分析卡片内。
- AI 设置面板在设置自定义 Base URL、模型、API Key 后保存成功，API Key 输入框清空并显示“已保存”；清除密钥后重新显示“输入 API Key”。
- AI 设置面板 Tab 可切换到“代码评审”，显示评审模型、密钥状态、独立思考程度（默认 High）与“评审规则/自定义提示词”两个文本域。
- 通过 CDP 配置本地 mock OpenAI 兼容服务（`http://127.0.0.1:18999/v1`、`mock-review-model`、`mock-key`），保存通用设置与代码评审设置后关闭设置面板；可视化流程先把当前分支切到 `review`，再打开目标分支 `main` 的详情。点击“AI 评审分支差异”后，请求按“当前分支 → 目标分支”方向携带 1 个变更文件与 1 个提交（user 提示词为 `Target branch (selected, merge destination): main` 与 `Source branch (current branch to merge into target): review`），SSE 流式返回思考内容与报告；面板文案为“评审当前分支 review 相对目标分支 main 的差异代码”，结论徽标显示“需修改”，5 个执行步骤全部完成，`#review-reasoning` 显示“先确认差异文件与提交范围。”，报告包含“## 变更概览”与按严重程度列出的 `review.txt` 问题。
- 通过 CDP 在合并分析、分支代码评审与提交评审结论下方输入问题并点击“提问”：三个区块各自维护问答历史，回答按 Markdown 流式渲染，输入框在回答期间禁用、完成后恢复；追问请求的 user 内容包含 `=== Repository facts ===`、`=== Review output ===`、`=== Previous follow-up questions ===` 与 `=== Question ===`，system 为原评审 system 追加 `Follow-up questions` 约定。
- 文件历史/行历史已并入 SCM 侧边栏（仓库、提交、分支之后），活动栏不再显示 GitLens Lite 图标；两份视图标题栏的设置齿轮仍可用。视图 ID 改为 `gitlens-lite.views.scm.fileHistory` / `gitlens-lite.views.scm.lineHistory`，避免沿用旧容器 ID 时被历史视图状态隐藏。
- 文件历史展开 `second commit` 后，当前文件 `a.txt` 的标签显示为蓝色强调色 + 整名高亮背景 + 右侧蓝色圆点；同提交的 `BallPoolPVPNetMgr.cs` 保持默认样式；行历史复用同一逻辑。
- 分支详情提交列表在真实仓库上渲染 33 行提交图：线性段为单车道竖线+节点；`merge feature` 行从主车道分叉出紫色第二车道，`feature commit` 位于第二车道，`second commit` 处两条车道汇入同一节点；引用标签（`HEAD`、`main`、`origin/main`、`feature`、`v1.0`）内联显示，作者/短哈希/相对时间成列右对齐。
- 三处“模型思考过程”窗口在流式输出时自动跟随最新内容：CDP 读取合并分析、分支评审与提交评审的滚动状态均为 `scrollTop=440 / scrollHeight=660 / clientHeight=220`（正好贴底），完成后的区块重渲染仍保持底部；用户上滚时暂停跟随并在重渲染后恢复原位置。
- 通过 CDP 配置本地 mock OpenAI 兼容服务（`http://127.0.0.1:18999/v1`、`mock-commit-review`、`mock-key`），在提交详情顶部点击“AI 评审”：请求使用代码评审设置（`model=mock-commit-review`、`stream=true`），system 提示词为单次提交评审，user 包含根提交基线、2 个变更文件与完整 diff；面板结论徽标显示“需修改”，5 个执行步骤全部完成，模型思考过程与 Markdown 报告正常渲染，同一套评审设置被分支评审与提交评审复用。
- 通过 CDP 向真实 Webview 注入 Markdown 样例：标题紫色、加粗橙色、行内代码绿色、链接主题色，表格/代码块/嵌套列表正常；模拟 `codeReviewChunk` 验证 80ms 节流增量渲染与完成态重绘，`#review-result` 无占位符残留。
- 通过 CDP 配置本地 mock OpenAI 兼容服务并点击 SCM“更改”标题栏的 AI 按钮：生成请求只包含已暂存文件 `ai-staged.txt`，`Authorization: Bearer ...` 正确，返回的信息成功写入原生 SCM 提交框（`feat(ai): 测试生成提交信息`）；测试后已清除 mock 密钥。

## 5. 验证中发现并修复的问题

| 问题 | 现象 | 修复 |
| --- | --- | --- |
| 颜色 ID 含 `-` | 扩展加载告警：`'configuration.colors.id' must only contain letters, digits and dots` | 全部贡献颜色改为 `gitlensLite.*`，同步 `ThemeColor` 与 CSS 变量 |
| 集成测试仓库合并冲突 | 两个分支同时修改 `b.txt` 导致 `git merge` 失败 | feature 分支改用独立文件 `feature.txt` |
| Electron Node 模式 | `spawn ... ENOENT` / 工作区被当作模块执行 | 启动前删除 `ELECTRON_RUN_AS_NODE`，并使用 `Contents/MacOS/Code` |
| 测试临时目录被打包 | VSIX 包含 `.tmp-workspace` | 清理临时目录并在 `.vscodeignore` 增加 `**/*.map` 等规则 |

## 6. 历史视图保持验证

- 集成测试在文件历史中展开提交并打开提交文件的 diff，活动编辑器变为虚拟文档；左侧文件历史仍显示 `a.txt` 的 second/first commit，行历史仍显示该行历史。
- `docs/screenshots/history-pinned.png` 为对应截图。

## 7. 头像验证

- 集成测试聚焦文件历史视图后，全局存储生成 `User/globalStorage/uncaha.gitlens-lite/avatars/<md5>.png`，说明头像下载与磁盘缓存生效。
- `docs/screenshots/annotations.png` 中文件历史、行历史两处均显示提交人头像；离线/下载失败时回退为同目录下的 `<md5>-initials.svg`。

## 8. 打包

```text
$ npm run package
DONE  Packaged: /Users/yangzhanying/Work/github/GitLens-Lite/gitlens-lite/gitlens-lite-1.18.1.vsix (41 files, 2.88 MB)
```

- 打包结果：41 个文件，约 2.88 MB（版本 1.18.1）。
- 打包内容：`dist/extension.js`、`media/*`（含 `markdown.js` / `markdown.css` / `review.css`）、`docs/RESEARCH.md`、`docs/DESIGN.md`、`docs/VERIFICATION.md`、`docs/screenshots/*`、`README.md`、`LICENSE.txt`、`package.json`。
- 排除：`src/`、`test/`、`node_modules/`、`dist-test/`、`.vscode-test/`、临时工作区、sourcemap、`docs/research/` 原始调研截图。
- VSIX 可作为最终安装包，通过“扩展 → … → 从 VSIX 安装”或 `code --install-extension` 安装。

## 9. Qoder 环境说明

- 用户环境中的 Qoder IDE 1.39.1（VS Code 1.106.3 内核）实测：**所有扩展 Webview 均无法加载内容**。最小 Webview 扩展同样空白，排除本项目 HTML/CSS/数据问题；Qoder 的 webview 宿主页停留在脚本外壳，未创建 active-frame。
- 相关公开问题可参考 [Qoder 论坛的 webview service worker 报告](https://forum.qoder.com/t/1-34-0-linux-all-webviews-fail-webviewprotocolprovider-sends-the-whole-pooled-arraybuffer-service-worker-js-fails-to-parse/13425)（访问于 2026-11-09）。
- 因此已按用户要求移除提交图；提交详情 Webview 在 Qoder 中也会空白，建议在 VS Code 中使用该插件，或后续为提交详情增加文本/QuickPick 回退。

## 10. 未覆盖/已知风险

- 未在 Windows/Linux 或远程 SSH 场景实机验证；路径处理使用 `path` 模块与 POSIX 相对路径转换，逻辑上兼容。
- 未对 10 万行级文件做性能基准；追溯列与热力图采用可视区域切片。
- 未测试真实 GitHub/GitLab 私有仓库的浏览器跳转（只做 URL 生成，不做网络请求）。
- 分支评审与合并分析都以当前分支为源、选中分支为目标；AI 合并的实际操作方向相反（选中分支 → 当前分支），入口在分支操作区；提交评审只评审该提交相对第一父提交的差异（根提交与空树比较，合并提交也只评审第一父提交引入的改动）。超出 80,000 字符的 diff 会被截断并在提示词中标注；结论徽标依赖模型输出的“结论”行，缺失时仅显示“已完成”。
- 代码评审的模型与思考深度只在设置页配置，评审面板不支持运行期临时覆盖（与设计一致）。
- 未测试多根工作区与 worktree 的交互式操作；仓库发现与 common dir 监听已按 worktree 结构实现。
