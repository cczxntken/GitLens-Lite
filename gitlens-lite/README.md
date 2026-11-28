# GitLens Lite

> 参考 GitLens 的视觉样式与分层实现，独立完成的 VS Code Git 增强插件。

GitLens Lite 复刻了 GitLens 社区版最常用的“编辑器内追溯 + 侧边栏历史 + 提交/分支详情”体验：当前行行尾追溯、文件追溯列、热力图、变更高亮、状态栏、悬停、CodeLens、SCM 视图、文件/行历史、提交/分支详情面板、合并冲突处理、AI 合并、分支差异与单次提交的 AI 代码评审（支持基于结论继续追问），以及基于暂存更改的 AI 提交信息生成。


## 特性

### 编辑器注解

- **行尾追溯**：在光标行行尾显示 `作者, 时间 • 提交信息`，支持未提交行提示、字号/样式与格式模板。
- **文件追溯列**：在代码左侧渲染作者与时间列，按提交分段压缩，未提交行使用独立颜色。
- **文件热力图**：按行年龄在热色与冷色之间插值（默认 20 档），带行背景、左侧色条、概览标尺与可选文字淡出。
- **变更高亮**：相对 `HEAD` 高亮新增行（绿）与修改行（蓝），并在删除位置显示 `−N 行已删除`。
- **状态栏与悬停**：状态栏显示当前行提交；悬停代码行显示作者、时间、哈希、提交信息、变更统计和可点击命令。
- **CodeLens**：文件顶部显示最近修改与作者/提交数量。

### 视图

- SCM 侧边栏：**仓库、提交、分支、文件历史、行历史、远程、贮藏、标签、贡献者**；文件历史/行历史与仓库、分支同组，插件不再占用活动栏图标。
- 文件历史跟随最近打开的真实文件；行历史跟随该文件的当前行。
- 文件历史/行历史每次显示 10 条，点击列表底部的“加载更多”再追加 10 条；切换文件或行时重置为 10 条。
- 打开提交中的文件 diff 时，左侧文件/行历史仍保持原文件，不会被临时 diff 文档切空。
- 文件历史/行历史展开提交后，当前文件在文件列表中以强调色、整名高亮与右侧圆点标记（重命名提交的旧路径也匹配），便于在长列表中定位。
- 文件历史、行历史、提交/贡献者列表显示提交人头像：Gravatar 本地缓存，无法联网时回退为彩色首字母。
- 点击分支打开右侧**分支详情**面板：分支类型、跟踪关系、相对当前分支的领先/落后、最新提交、提交总数与提交记录；提交记录使用单行列表展示**提交图车道**、内联引用标签、作者、短哈希与相对时间，点击提交继续打开提交详情。
- 分支详情提供切换、拉取、推送、合并（默认/仅快进/禁止快进）、变基、重置（soft/mixed/hard）、创建新分支、重命名、删除、复制分支名/哈希与在浏览器打开；分支右键菜单与分支视图标题栏提供拉取/推送/合并快捷入口。
- 提交右键菜单（分支/提交视图中的提交节点）、提交详情面板与分支详情面板均支持创建新分支：可从指定提交、分支最新提交或当前 HEAD 创建，并选择“创建并切换”或“仅创建”。
- **合并冲突工作流**：合并产生冲突时自动打开“合并冲突”面板，列出冲突文件；可逐个选择使用当前分支或合并分支版本、打开 VS Code 三方合并编辑器、或手动编辑后标记已解决。全部解决后可完成合并提交，自动生成提交信息并列出已解决的冲突文件。
- 展开提交后，文件按“文件类型图标 + 文件名 + 相对路径 + 增删统计”排列，并点击打开对应 diff。
- **AI 提交信息**：SCM“更改”标题栏新增 AI 按钮，读取**已暂存**的 diff，调用用户配置的模型生成提交信息并写入原生提交框；生成期间按钮切换为停止按钮，再次点击即可取消，生成结束或取消后恢复。支持 DeepSeek、OpenAI、Grok、OpenCode Go、Gemini、通义千问 (Qwen)、自定义 OpenAI 兼容服务与自定义（Anthropic 兼容）服务。
- **AI 合并分析**：分支详情的合并区域新增“AI 分析合并可行性”，审核**当前分支**合并到**目标分支（选中的分支）**的可行性，收集 merge-base、当前分支提交、领先/落后、潜在冲突与 diff，流式展示分析过程和最终结论；最终输出按 Markdown 富文本渲染，标题、强调、代码、引用与表格使用主题化配色。
- **AI 代码评审**：分支详情的“AI 代码评审”区域评审**当前分支**相对**目标分支（选中的分支）**引入的差异代码（当前分支准备合并到目标分支，与合并分析方向一致）；提交详情提供“AI 评审”，按第一父提交评审单次提交（根提交与空树比较，合并提交也按第一父提交）。两者都收集变更文件、提交/父提交与 diff，流式输出按严重程度排序的问题清单、影响与修复建议，并从“结论”行解析出通过/需修改/高风险徽标。评审报告同样按 Markdown 富文本渲染；评审规则与提示词、模型与思考程度在设置面板中独立配置。
- **结论追问**：合并分析、分支代码评审与提交评审完成后，结果下方出现“继续提问”输入框，可基于本次结论继续提问；回答流式渲染 Markdown，并携带最近 6 轮问答历史，Enter 发送、运行中可“停止回答”。
- **AI 合并**：分支详情操作区提供“AI 合并到当前分支”入口，执行 `git merge --no-commit --no-ff` 后逐块分析文本冲突并精准写回；图片、模型、二进制、单侧删除等无法由 AI 安全合并的资源会在合并冲突面板中逐个请用户选择版本。全部解决后生成固定的 `Merge branch '源分支' into 目标分支` 合并提交标题和 AI 摘要，确认后提交。
- **AI 设置入口**：SCM 侧边栏中文件历史/行历史视图的标题栏新增齿轮按钮，一键打开 AI 设置面板；设置面板用 Tab 切换“AI 提交信息”“合并分析”和“代码评审”。
- 仓库 → 工作区更改使用同一套文件行布局：文件名在前、相对路径在后，修改/未跟踪状态由 Git 装饰显示。
- 支持多仓库工作区，自动发现工作区仓库并监听 `.git` 变化刷新。

### Webview：提交详情、分支详情、合并冲突与 AI 设置

- 提交详情：提交信息、引用标签、作者卡片、统计、文件列表、父提交、复制/比较/远程打开，以及从该提交创建新分支；顶部“AI 评审”按第一父提交评审本次提交，评审结果、执行步骤、模型思考过程与“继续提问”在同一面板展开。
- 分支详情：分支元信息、上游跟踪、相对当前分支的领先/落后与共同祖先、最新提交、分页提交记录，以及合并/变基/重置等分支操作；提交记录为提交图列表（车道、内联引用、作者/哈希/时间列），AI 合并分析与代码评审结果下方均提供追问输入框。
- 合并冲突：冲突列表、按文件选择某一侧版本、打开三方合并编辑器、标记已解决、放弃合并、自动生成合并提交信息；存在冲突时可直接启动“AI 解决冲突”，AI 合并状态、逐文件冲突合并、非文本版本选择、合并提交信息预览与提交都在同一面板完成。
- AI 设置：Tab 切换“AI 提交信息”“合并分析”和“代码评审”。前者配置模型、密钥、提交格式、输出语言与思考程度；中者配置审核模型、审核规范、输出语言与独立的思考程度，AI 合并的冲突解决与提交信息也使用这一套模型/密钥/语言/思考程度，冲突解决还会使用审核规范；后者配置评审模型、评审规则、自定义提示词、输出语言与独立的思考程度。API Key 只进入 VS Code SecretStorage（OS 钥匙串），不写入设置文件。

![注解效果](docs/screenshots/annotations.png)

![提交详情](docs/screenshots/commit-details.png)

![分支详情](docs/screenshots/branch-details.png)

![提交记录提交图](docs/screenshots/commit-list.png)

![合并冲突](docs/screenshots/merge-conflicts.png)

![AI 设置](docs/screenshots/ai-settings.png)

![AI 合并分析设置](docs/screenshots/ai-review-settings.png)

![AI 代码评审设置](docs/screenshots/ai-code-review-settings.png)

![AI 合并分析](docs/screenshots/merge-analysis.png)

![AI 代码评审](docs/screenshots/code-review-result.png)

![提交 AI 代码评审](docs/screenshots/commit-code-review.png)

![基于结论追问](docs/screenshots/follow-up-question.png)

![提交评审追问](docs/screenshots/commit-follow-up.png)

![SCM 中的文件历史/行历史视图与设置入口](docs/screenshots/scm-views.png)

![文件历史中的提交文件列表](docs/screenshots/file-history-files.png)

![文件历史中高亮当前文件](docs/screenshots/history-target.png)

## 快速开始

```bash
cd gitlens-lite
npm install
npm run compile
```

开发调试（任选其一）：

1. 用 VS Code 打开本目录，按 `F5` 启动 Extension Development Host（已提供 `.vscode/launch.json`）。
2. 命令行启动：

```bash
"/Applications/Visual Studio Code.app/Contents/MacOS/Code" \
  --extensionDevelopmentPath="$PWD" \
  --new-window /path/to/a/git/repo
```

打包与安装：

```bash
npm run package
code --install-extension gitlens-lite-1.24.0.vsix
```

安装后重新加载窗口，打开任意 Git 仓库中的文件即可看到行尾追溯；SCM 侧边栏会出现 **GitLens Lite** 的仓库、提交、分支、文件历史、行历史等视图。

## 常用命令

所有命令都在命令面板的 **GitLens Lite** 分类下。

| 命令 | 说明 |
| --- | --- |
| `切换行尾追溯` | 开关当前行行尾注解 |
| `切换文件追溯` | 开关当前编辑器左侧追溯列 |
| `切换文件热力图` | 开关按行年龄着色的热力图 |
| `切换文件更改` | 开关相对 HEAD 的变更高亮 |
| `显示提交详情` | 打开提交详情面板 |
| `快速显示提交` | 快速选择当前分支的最近提交 |
| `显示文件历史` | 快速选择当前文件的提交历史 |
| `显示行历史` | 快速选择当前行的提交历史 |
| `与上一版本比较` | 当前文件工作区 vs 上一版本；提交节点 vs 父提交 |
| `与工作区比较` | 工作区文件 vs HEAD |
| `在浏览器中打开提交` / `打开文件` | 根据远程地址生成 GitHub/GitLab/Bitbucket/Azure DevOps 链接 |
| `复制提交哈希` / `复制提交信息` | 复制当前行、提交节点或提交详情中的提交信息 |
| `切换到此分支` | 确认后执行 `git checkout`；远程分支会创建同名本地跟踪分支 |
| `创建新分支…` | 从当前 HEAD、提交节点、提交详情或分支详情指定的起点创建分支；可选择创建并切换或仅创建 |
| `拉取当前分支` | 当前分支有上游时执行 `git pull --no-edit`，失败/冲突显示 Git 输出 |
| `推送分支` | 按上游推送；无上游时选择远程并执行 `git push --set-upstream` |
| `显示分支详情` | 打开分支详情面板（分支信息 + 提交记录 + 分支操作） |
| `显示合并冲突` | 打开合并冲突面板；合并/拉取产生冲突时也会自动打开 |
| `合并分支到当前分支` | 选择默认/仅快进/禁止快进合并，确认后执行 `git merge` |
| `AI 合并分支到当前分支` | 执行 `--no-ff` 合并，逐块 AI 合并文本冲突，非文本冲突请用户选择版本，生成并提交合并信息 |
| `将当前分支变基到此分支` | 确认后执行 `git rebase`，冲突时提示继续/取消命令 |
| `重置当前分支到此分支` | 选择 soft/mixed/hard 后执行 `git reset`，选择 hard 时会提示未提交更改将被永久丢弃 |
| `重命名分支` / `删除分支` | 仅限本地分支；删除未合并分支时需要确认强制删除 |
| `在浏览器中打开分支` | 根据远程地址生成分支网页链接 |
| `获取远程更新` | 执行 `git fetch --all --prune` |
| `AI 生成提交信息` | 根据已暂存的更改调用 AI，生成并填入原生 SCM 提交框；生成期间同一按钮切换为停止按钮 |
| `AI 提交信息设置` | 配置 AI 厂商、模型、API Key、提交信息格式、语言与思考程度 |
| `AI 合并分析设置` | 配置合并审核模型、自定义审核规范与输出语言 |
| `AI 代码评审设置` | 配置代码评审模型、评审规则、自定义提示词、输出语言与思考程度 |
| `Git 命令面板` | 常用 Git 操作快捷入口；拉取/推送走扩展，其余命令在终端执行 |
| `刷新` | 清空缓存并刷新所有视图/面板 |

## 配置

| 配置 | 默认值 | 说明 |
| --- | --- | --- |
| `gitlens-lite.enabled` | `true` | 总开关（关闭后视图仍可用） |
| `gitlens-lite.avatars.enabled` | `true` | 提交人头像（Gravatar 本地缓存，首字母回退） |
| `gitlens-lite.currentLine.enabled` | `true` | 行尾追溯 |
| `gitlens-lite.currentLine.format` | `${author}, ${ago} • ${message}` | 行尾格式，支持 `${author}` `${ago}` `${date}` `${message}` `${sha}` `${shortSha}` 等 |
| `gitlens-lite.currentLine.uncommittedChangesFormat` | `未提交的更改` | 未提交行文本 |
| `gitlens-lite.statusBar.enabled` | `true` | 状态栏追溯 |
| `gitlens-lite.hovers.enabled` | `true` | 悬停提交详情 |
| `gitlens-lite.codeLens.enabled` | `true` | 文件顶部 CodeLens |
| `gitlens-lite.fileBlame.format` | `${author}, ${ago}` | 文件追溯列格式 |
| `gitlens-lite.fileBlame.compact` | `true` | 压缩相邻同提交文本 |
| `gitlens-lite.fileBlame.width` | `22` | 追溯列宽度（ch） |
| `gitlens-lite.heatmap.ageThreshold` | `90` | 冷色年龄阈值（天） |
| `gitlens-lite.heatmap.hotColor` / `coldColor` | `#f66a0a` / `#0a60f6` | 热/冷色 |
| `gitlens-lite.heatmap.fadeLines` | `true` | 较旧行文字淡出 |
| `gitlens-lite.views.commitsLimit` | `100` | 提交视图加载数量 |
| `gitlens-lite.views.showRemoteBranches` | `false` | 分支视图显示远程分支 |

颜色主题项 `gitlensLite.*`（行尾、追溯列、热力图高亮等）可在 `settings.json` 的 `workbench.colorCustomizations` 中覆盖。

AI 提交信息设置通过 **AI 提交信息设置** 面板完成：

- 支持厂商：DeepSeek、OpenAI、Grok、OpenCode Go、Gemini、通义千问 (Qwen)、自定义（OpenAI 兼容）、自定义（Anthropic 兼容）。
- 模型名称可编辑，默认值（基于 2026-11-10 官方文档）分别为 `deepseek-flash`、`gpt-5.4-mini`、`grok-4.7`、`glm-5.3-flash`、`gemini-3-flash`、`qwen-plus`。
- **模型预设**：模型字段上方提供「模型预设」下拉，按服务商分代际分组列出各代全量文本模型（不再只收录精选款），选中即填入模型输入框；也可直接修改模型名（等价于选择自定义）。AI 提交信息、合并分析、代码评审三个设置页行为一致；「自定义（OpenAI 兼容）」不提供预设，仅手动输入。下拉按分组渲染为 `<optgroup>`，每项展示「档位说明 · 模型ID」，无说明时只显示模型 ID，首项固定为「自定义（手动输入）」。清单按 2026-11-28 官方文档整理，已排除 Responses-only 型号、已下线型号与三方直供型号：
  - **DeepSeek**：V4.1（当前代）→ `deepseek-flash`；V4（上一代）→ `deepseek-v4-pro`、`deepseek-v4-flash`
  - **OpenAI**：GPT-6.2 → `gpt-6.2-astra`、`gpt-6.2-sol`；GPT-6.1 → `gpt-6.1-sol`、`gpt-6.1-terra`；GPT-6.0 → `gpt-6-astra`、`gpt-6-sol`、`gpt-6-luna`；GPT-5.6 → `gpt-5.6-sol`、`gpt-5.6-terra`、`gpt-5.6-luna`；GPT-5.x 旧档 → `gpt-5.5`、`gpt-5.4`、`gpt-5.4-mini`、`gpt-5.4-nano`、`gpt-5.2`、`gpt-5.1`
  - **Grok (xAI)**：4.7/4.6 → `grok-4.7`、`grok-4.6`；4.5/4.3 → `grok-4.5`、`grok-4.3`；4.20 → `grok-4.20-0309-reasoning`、`grok-4.20-0309-non-reasoning`、`grok-4.20-multi-agent`；Build → `grok-build-0.1`
  - **Gemini**：4 → `gemini-4-carbon`、`gemini-4-argon`、`gemini-4-neon`、`gemini-4-hydrogen`；3.8 → `gemini-3.8-flash`、`gemini-3.8-flash-lite`；3.5 → `gemini-3.5-flash`、`gemini-3.5-flash-lite`；3.1 → `gemini-3.1-pro-preview`、`gemini-3.1-flash-lite`
  - **OpenCode Go**：旗舰 → `qwen4-max`、`kimi-k3.1-pro`、`gemini-4-argon`、`grok-4.7`、`glm-5.3`、`step-5-preview`、`deepseek-v4-pro`、`qwen3.8-max`、`kimi-k3`、`gpt-6-luna`；中档 → `mimo-v2.6-pro`、`minimax-m3`、`qwen3.7-plus`、`muse-spark-1.3-contributor`、`muse-spark-1.2-contributor`、`hy4`、`hy4-preview`、`kimi-k2.7-code`、`gpt-5.6-luna`；成本优先 → `glm-5.3-flash`、`deepseek-v4.1-flash`、`mimo-v2.6-flash`、`qwen3.8-flash`、`minimax-m3.1-flash`、`hy3`、`longcat-2.5`、`claude-haiku-5-5`；免费档 → `beam-free`、`iceman-contributor-free`、`hungerg-free`、`hy4-flash-free`
  - **通义千问 (Qwen)**：Qwen4/3.8 → `qwen4-max`、`qwen3.8-max`、`qwen3.8-flash`、`qwen3.8-2.4t-a95b`、`qwen3.8-27b`；Qwen3.7 → `qwen3.7-max`、`qwen3.7-max-2026-06-08`、`qwen3.7-plus`、`qwen3.7-flash`；Qwen3.6/3.5 → `qwen3.6-plus`、`qwen3.6-flash`、`qwen3.6-35b-a3b`、`qwen3.6-27b`、`qwen3.5-plus`、`qwen3.5-flash`、`qwen3.5-397b-a17b`、`qwen3.5-122b-a10b`、`qwen3.5-35b-a3b`、`qwen3.5-27b`；百炼托管 DeepSeek → `deepseek-v4.1-flash`、`deepseek-v4.1-flash-1017`、`deepseek-v4-pro`、`deepseek-v4-pro-0813`、`deepseek-v4-flash-0731`；通用别名 → `qwen-max`、`qwen-plus`、`qwen-flash`、`qwen-long`；代码专用 → `qwen3-coder-flash`
  - **自定义（Anthropic 兼容）**：Claude 5.2 → `claude-fable-5-2`、`claude-mythos-5-2`；5.5 主力 → `claude-opus-5-5`、`claude-sonnet-5-5`、`claude-haiku-5-5`；5.x 旧档 → `claude-fable-5-1`、`claude-opus-5`、`claude-sonnet-5`；4.x → `claude-opus-4-8`、`claude-opus-4-7`、`claude-sonnet-4-6`、`claude-haiku-4-5`
  - **自定义（OpenAI 兼容）**：无预设，仅手动输入
- **Base URL 可按服务商分别配置**：通义千问 (Qwen)、“自定义（OpenAI 兼容）”与“自定义（Anthropic 兼容）”的 Base URL 可在设置页编辑，其余厂商使用固定端点，留空表示使用厂商默认端点。API Key 在 `https://bailian.console.aliyun.com/cn-beijing/model/settings/api-key` 获取，`sk-` 开头，认证头为 `Authorization: Bearer <key>`。**Base URL 与 API Key 必须配套**：Key 与地域、计费方式（按量计费 / Token Plan / Coding Plan）绑定，跨地域或跨套餐使用会返回 401。Qwen 端点按场景选择（抓取时间 2026-11-27，以官方文档为准）：
  - Token Plan（`sk-sp-` Key，千问AI平台站）：`https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1`（默认值）
  - 按量付费（`sk-` Key，中国大陆）：`https://dashscope.aliyuncs.com/compatible-mode/v1`
  - 按量付费（千问AI平台站）：`https://maas.qianwenaiapi.com/compatible-mode/v1`
  - Token Plan（阿里云百炼站）：`https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1`
  - Coding Plan：`https://coding.dashscope.aliyuncs.com/v1`
  - 国际站（新加坡）：`https://dashscope-intl.aliyuncs.com/compatible-mode/v1`
  - 业务空间专属：`https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1`
  - **不要填 `https://token-plan.maas.qianwenaiapi.com/apps/anthropic/v1` 这类 Anthropic 兼容端点**：OpenAI 兼容服务商的请求固定为 `POST <baseUrl>/chat/completions` + `Authorization: Bearer <key>`，Anthropic 端点只提供 `/v1/messages`，填进来必然调用失败。这类地址在保存配置时会被拦截，并提示改为对应的 `/compatible-mode/v1` 端点，或改用“自定义（Anthropic 兼容）”服务商；反向同样受校验，Anthropic 兼容服务商填写以 `/compatible-mode/v1` 或 `/chat/completions` 结尾的地址也会被拦截。
  - 错误排查：`401 Incorrect API key provided` 多为“Key 与 Base URL 不配套”（如 Token Plan 的 `sk-sp-` Key 打到按量付费端点），应优先检查套餐与端点是否对应，而非直接认为 Key 失效；`401 InvalidApiKey` 多为误用了其他套餐的 Key；`404` 多为路径错误（例如把 `/apps/anthropic/v1` 当成 OpenAI 端点）。
- **自定义（Anthropic 兼容）**：用于兼容 `/v1/messages` 的 Anthropic 协议服务（Anthropic Messages API），请求为 `POST <base>/v1/messages`，鉴权头为 `x-api-key: <key>` 与 `anthropic-version: 2023-06-01`。Base URL 填服务根地址（如 `https://api.anthropic.com`）或以 `/v1` 结尾的地址即可，扩展会自动补全 `/v1/messages`，也可直接填完整 `/messages` 端点（例如千问 Token Plan 的 Anthropic 端点 `https://token-plan.maas.qianwenaiapi.com/apps/anthropic`）。思考程度映射为 `thinking.budget_tokens`：Off 与 None 都不发送 `thinking`，Low/Medium/High/Max 依次传 `1024/2048/4096/6144`（均小于 `max_tokens: 8192`），启用 thinking 时不发送 `temperature`。
- 提交信息格式：Conventional Commits、简洁、详细、自定义提示词；输出语言支持简体中文/English。
- **思考程度**：提交生成、合并分析与代码评审各自独立设置，均可选 Off / None / Low / Medium / High / Max。Off 完全关闭思考，None 表示最低思考预算；厂商不支持关闭时忽略该档，不报错也不自动降级为其它档位。Off 的下发方式：DeepSeek 传 `thinking: { type: 'disabled' }`，OpenAI / OpenCode Go 传 `reasoning_effort: 'none'`，通义千问 (Qwen) 改用 `enable_thinking: false`（Off 档不受流式限制，流式与非流式都下发，`false` 本身是关闭参数），自定义（Anthropic 兼容）请求体不带 `thinking` 字段（与 None 相同），Grok（4.7/4.6 无关闭档，传 `none` 会 `INVALID_ARGUMENT`）、Gemini 与自定义（OpenAI 兼容）不下发；其余档位由支持 `reasoning_effort` 的厂商直接传参，Qwen 走 `enable_thinking`（其余档位开启，且仅限流式请求；非流式不发送该参数，因为百炼 thinking 模式开启依赖流式输出，非流式带 `enable_thinking: true` 会 `InvalidParameter`），自定义（Anthropic 兼容）走 `thinking.budget_tokens`。请求参数被拒绝（400）时，提示会说明可能是不支持所选思考档位（例如 GPT-6.2 系列拒绝 `reasoning_effort=none`）、模型名不被端点支持或参数不被接受。
- **合并分析**：可单独选择审核模型，并编辑审核规范；思考程度独立设置（同样支持 Off）；审核方向为当前分支 → 选中分支，会使用 merge-base、领先/落后、潜在冲突、当前分支提交列表、变更统计和当前分支 diff。分支详情中的分析输出可展开查看执行步骤、模型思考过程（厂商返回时）与最终结论。
- **代码评审**：可单独选择评审模型与思考程度（同样支持 Off），并分别编辑“评审规则”（逐项检查要求）与“自定义提示词”（输出格式与额外要求）。分支评审以当前分支为源、选中分支为目标，使用 merge-base 至当前分支的变更文件、当前分支提交记录、变更统计与 diff；提交评审使用该提交相对第一父提交的变更文件、提交信息、变更统计与 diff；输出可展开查看执行步骤、模型思考过程与评审报告，报告首行的“结论：通过 / 需修改 / 高风险”会渲染为面板徽标。
- **AI 合并**：沿用“合并分析”的模型、API Key、输出语言与思考程度；冲突解决还会使用审核规范。文本冲突按冲突块发送上下文、当前分支、合并分支与 base，模型只返回每个冲突块的最终内容，插件写回并暂存；图片、模型、二进制、非 UTF-8、超大文件或单侧删除会转为版本选择。合并提交标题固定为 `Merge branch '<源分支>' into <目标分支>`，正文由模型根据合并后的暂存 diff 与冲突处理记录生成。
- **API Key 不写入 `settings.json`，也不写入扩展 globalState**；通过 VS Code `SecretStorage` 保存在操作系统钥匙串中（macOS Keychain / Windows Credential Manager / Linux libsecret），设置页面只回显“是否已保存”。

## 架构

```text
VS Code API
  ├─ commands/         命令注册与参数归一化
  ├─ annotations/      行尾/追溯列/热力图/变更装饰
  ├─ features/         状态栏、悬停、CodeLens、Markdown 构建
  ├─ views/            SCM/TreeDataProvider 与文件/行历史
  ├─ webviews/         提交详情、分支详情、合并冲突、AI 设置、消息协议
  ├─ services/         Git CLI、仓库发现、缓存、虚拟文档、头像、AI 设置/提交/合并分析/代码评审/追问/AI 合并请求
  ├─ ai/               厂商定义、默认模型、提交/审核/评审/追问/冲突解决提示词、思考程度与 OpenAI / Anthropic 兼容协议
  └─ git/              模型、porcelain 解析、格式化、远程链接、图布局
```

- Git 数据全部通过 `child_process.execFile('git', args)` 调用，参数数组化，不使用 shell 拼接。
- 解析器与 AI 提示词保持纯函数，配套 43 项单元测试。
- 视图/注解/Webview 共享 `GitService` 的仓库级 Promise 缓存，并用 `.git` 文件监听 + 400ms 防抖刷新。
- Webview 使用原生 HTML/CSS/JS + SVG，不引入前端框架；CSP 仅允许扩展资源与 https 图片。

更多内容见 [调研报告](docs/RESEARCH.md)、[设计文档](docs/DESIGN.md)、[验证记录](docs/VERIFICATION.md)。

## 验证

```bash
npm run compile        # 类型检查 + esbuild 构建
npm run test:unit      # 61 项解析/格式化/AI 提示词/客户端/流式分析/代码评审/追问/提交图/Markdown 渲染/冲突合并测试
npm run test:integration  # 真实 VS Code 扩展宿主集成测试
```

集成测试会在临时 Git 仓库中验证激活、仓库发现、blame、提交详情、视图聚焦、注解开关、diff、分支/合并冲突/AI 设置/AI 代码评审设置面板打开。AI 请求、流式分析、代码评审、冲突块解析与合并提交信息使用本地 mock 服务做单元测试，不会在测试中消耗真实额度。可视化截图来自同一套真实扩展宿主环境。

## 已知限制

- 专注社区版常用能力；不含 GitLens Pro 的 Launchpad、Worktrees、云补丁、PR 集成；AI 用于提交信息、合并分析、代码评审和 AI 合并。
- 不解析 `git log -L` 的完整补丁内容，行历史仅取涉及的提交。
- 分支写操作覆盖切换、拉取、推送、合并、变基、重置、重命名、删除与本地跟踪分支创建；推送认证失败时仍可在终端手动执行。
- 合并冲突处理覆盖 merge/pull 产生的 `MERGE_HEAD` 合并状态；未覆盖 rebase/cherry-pick 冲突，也未实现完整的 Rebase 编辑器。
- 追问会重新发送该区块的仓库事实（含 diff）与最近 6 轮问答，diff 较大时单次追问的 token 开销接近首次分析；历史回答会按 4,000 字符裁剪。
- AI 合并固定使用 `--no-ff` 生成合并提交，即使源分支可快进也会保留合并提交；AI 只写回能解析的标准冲突块，无法解析、超大或非文本冲突必须由用户选择版本。
- 远程分支不能重命名或删除（删除远程分支需要 `git push --delete`，未做可视化封装）。
- 远程链接支持 GitHub、GitLab、Bitbucket、Azure DevOps 及常见通用 forge；未知域名回退为 `/commit/`、`/blob/` 路径。
- AI 厂商模型名称可能随服务商更新而变化，可在设置中直接修改模型；自定义（OpenAI 兼容）服务需兼容 `/chat/completions`，自定义（Anthropic 兼容）服务需兼容 `/v1/messages`。
- AI 合并分析基于 `git merge-tree --write-tree` 做无侵入冲突预检，需要 Git 2.38+；仅分析 merge 场景，不覆盖 rebase/cherry-pick。
- 部分厂商不返回可读思考过程，分支详情的“模型思考过程”可能为空；执行步骤和最终输出不受影响。

## 参考

- [GitLens 功能文档](https://help.gitkraken.com/gitlens/gitlens-features/)（访问于 2026-11-09）
- [vscode-gitlens 架构文档](https://github.com/gitkraken/vscode-gitlens/blob/main/docs/architecture.md)（访问于 2026-11-09）
- [vscode-gitlens package.json](https://raw.githubusercontent.com/gitkraken/vscode-gitlens/main/package.json)（访问于 2026-11-09）
- [GitLens 注解实现源码](https://raw.githubusercontent.com/gitkraken/vscode-gitlens/main/src/annotations/annotations.ts)（访问于 2026-11-09）

本项目为学习与工程实践目的的独立实现，不包含 GitLens 的源代码。GitLens 是 GitKraken 的商标。

## License

MIT
