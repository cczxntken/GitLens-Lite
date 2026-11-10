# GitLens Lite

> 参考 GitLens 的视觉样式与分层实现，独立完成的 VS Code Git 增强插件。

GitLens Lite 复刻了 GitLens 社区版最常用的“编辑器内追溯 + 侧边栏历史 + 提交/分支详情”体验：当前行行尾追溯、文件追溯列、热力图、变更高亮、状态栏、悬停、CodeLens、SCM 视图、文件/行历史、提交/分支详情面板、合并冲突处理，以及基于暂存更改的 AI 提交信息生成。


## 特性

### 编辑器注解

- **行尾追溯**：在光标行行尾显示 `作者, 时间 • 提交信息`，支持未提交行提示、字号/样式与格式模板。
- **文件追溯列**：在代码左侧渲染作者与时间列，按提交分段压缩，未提交行使用独立颜色。
- **文件热力图**：按行年龄在热色与冷色之间插值（默认 20 档），带行背景、左侧色条、概览标尺与可选文字淡出。
- **变更高亮**：相对 `HEAD` 高亮新增行（绿）与修改行（蓝），并在删除位置显示 `−N 行已删除`。
- **状态栏与悬停**：状态栏显示当前行提交；悬停代码行显示作者、时间、哈希、提交信息、变更统计和可点击命令。
- **CodeLens**：文件顶部显示最近修改与作者/提交数量。

### 视图

- SCM 侧边栏：**仓库、提交、分支、远程、贮藏、标签、贡献者**。
- 独立活动栏：**文件历史、行历史**。
- 文件历史跟随最近打开的真实文件；行历史跟随该文件的当前行。
- 文件历史/行历史每次显示 10 条，点击列表底部的“加载更多”再追加 10 条；切换文件或行时重置为 10 条。
- 打开提交中的文件 diff 时，左侧文件/行历史仍保持原文件，不会被临时 diff 文档切空。
- 文件历史、行历史、提交/贡献者列表显示提交人头像：Gravatar 本地缓存，无法联网时回退为彩色首字母。
- 点击分支打开右侧**分支详情**面板：分支类型、跟踪关系、相对当前分支的领先/落后、最新提交、提交总数与提交记录；点击提交继续打开提交详情。
- 分支详情提供切换、拉取、推送、合并（默认/仅快进/禁止快进）、变基、重置（soft/mixed/hard）、重命名、删除、复制分支名/哈希与在浏览器打开；分支右键菜单与分支视图标题栏提供拉取/推送/合并快捷入口。
- **合并冲突工作流**：合并产生冲突时自动打开“合并冲突”面板，列出冲突文件；可逐个选择使用当前分支或合并分支版本、打开 VS Code 三方合并编辑器、或手动编辑后标记已解决。全部解决后可完成合并提交，自动生成提交信息并列出已解决的冲突文件。
- 展开提交后，文件按“文件类型图标 + 文件名 + 相对路径 + 增删统计”排列，并点击打开对应 diff。
- **AI 提交信息**：SCM“更改”标题栏新增 AI 按钮，读取**已暂存**的 diff，调用用户配置的模型生成提交信息并写入原生提交框。支持 DeepSeek、OpenAI、Grok、OpenCode Go、Gemini 与自定义 OpenAI 兼容服务。
- **AI 设置入口**：GitLens Lite 视图标题栏（文件历史/行历史右侧）新增齿轮按钮，一键打开 AI 设置面板。
- 仓库 → 工作区更改使用同一套文件行布局：文件名在前、相对路径在后，修改/未跟踪状态由 Git 装饰显示。
- 支持多仓库工作区，自动发现工作区仓库并监听 `.git` 变化刷新。

### Webview：提交详情、分支详情、合并冲突与 AI 设置

- 提交详情：提交信息、引用标签、作者卡片、统计、文件列表、父提交、复制/比较/远程打开等操作。
- 分支详情：分支元信息、上游跟踪、相对当前分支的领先/落后与共同祖先、最新提交、分页提交记录，以及合并/变基/重置等分支操作。
- 合并冲突：冲突列表、按文件选择某一侧版本、打开三方合并编辑器、标记已解决、放弃合并、自动生成合并提交信息。
- AI 设置：厂商、模型、API Key、提交信息格式与输出语言；API Key 只进入 VS Code SecretStorage（OS 钥匙串），不写入设置文件。GitLens Lite 视图标题栏的齿轮按钮可直接打开该面板。

![注解效果](docs/screenshots/annotations.png)

![提交详情](docs/screenshots/commit-details.png)

![分支详情](docs/screenshots/branch-details.png)

![合并冲突](docs/screenshots/merge-conflicts.png)

![AI 设置](docs/screenshots/ai-settings.png)

![AI 设置入口](docs/screenshots/settings-entry.png)

![文件历史中的提交文件列表](docs/screenshots/file-history-files.png)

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
code --install-extension gitlens-lite-1.6.1.vsix
```

安装后重新加载窗口，打开任意 Git 仓库中的文件即可看到行尾追溯；活动栏会出现 **GitLens Lite** 图标。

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
| `拉取当前分支` | 当前分支有上游时执行 `git pull --no-edit`，失败/冲突显示 Git 输出 |
| `推送分支` | 按上游推送；无上游时选择远程并执行 `git push --set-upstream` |
| `显示分支详情` | 打开分支详情面板（分支信息 + 提交记录 + 分支操作） |
| `显示合并冲突` | 打开合并冲突面板；合并/拉取产生冲突时也会自动打开 |
| `合并分支到当前分支` | 选择默认/仅快进/禁止快进合并，确认后执行 `git merge` |
| `将当前分支变基到此分支` | 确认后执行 `git rebase`，冲突时提示继续/取消命令 |
| `重置当前分支到此分支` | 选择 soft/mixed/hard 后执行 `git reset`，选择 hard 时会提示未提交更改将被永久丢弃 |
| `重命名分支` / `删除分支` | 仅限本地分支；删除未合并分支时需要确认强制删除 |
| `在浏览器中打开分支` | 根据远程地址生成分支网页链接 |
| `获取远程更新` | 执行 `git fetch --all --prune` |
| `AI 生成提交信息` | 根据已暂存的更改调用 AI，生成并填入原生 SCM 提交框 |
| `AI 提交信息设置` | 配置 AI 厂商、模型、API Key、提交信息格式与语言 |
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

- 支持厂商：DeepSeek、OpenAI、Grok、OpenCode Go、Gemini、自定义（OpenAI 兼容）。
- 模型名称可编辑，默认值（基于 2026-11-10 官方文档）分别为 `deepseek-flash`、`gpt-5.4-mini`、`grok-4.7`、`glm-5.3-flash`、`gemini-3-flash`。
- 提交信息格式：Conventional Commits、简洁、详细、自定义提示词；输出语言支持简体中文/English。
- **API Key 不写入 `settings.json`，也不写入扩展 globalState**；通过 VS Code `SecretStorage` 保存在操作系统钥匙串中（macOS Keychain / Windows Credential Manager / Linux libsecret），设置页面只回显“是否已保存”。

## 架构

```text
VS Code API
  ├─ commands/         命令注册与参数归一化
  ├─ annotations/      行尾/追溯列/热力图/变更装饰
  ├─ features/         状态栏、悬停、CodeLens、Markdown 构建
  ├─ views/            SCM/TreeDataProvider 与文件/行历史
  ├─ webviews/         提交详情、分支详情、合并冲突、AI 设置、消息协议
  ├─ services/         Git CLI、仓库发现、缓存、虚拟文档、头像、AI 设置与请求
  ├─ ai/               厂商定义、默认模型、提示词与 OpenAI 兼容协议
  └─ git/              模型、porcelain 解析、格式化、远程链接、图布局
```

- Git 数据全部通过 `child_process.execFile('git', args)` 调用，参数数组化，不使用 shell 拼接。
- 解析器与 AI 提示词保持纯函数，配套 27 项单元测试。
- 视图/注解/Webview 共享 `GitService` 的仓库级 Promise 缓存，并用 `.git` 文件监听 + 400ms 防抖刷新。
- Webview 使用原生 HTML/CSS/JS + SVG，不引入前端框架；CSP 仅允许扩展资源与 https 图片。

更多内容见 [调研报告](docs/RESEARCH.md)、[设计文档](docs/DESIGN.md)、[验证记录](docs/VERIFICATION.md)。

## 验证

```bash
npm run compile        # 类型检查 + esbuild 构建
npm run test:unit      # 27 项解析/格式化/AI 提示词/客户端测试
npm run test:integration  # 真实 VS Code 扩展宿主集成测试
```

集成测试会在临时 Git 仓库中验证激活、仓库发现、blame、提交详情、视图聚焦、注解开关、diff、分支/合并冲突/AI 设置面板打开。AI 请求使用本地 mock 服务做单元测试，不会在测试中消耗真实额度。可视化截图来自同一套真实扩展宿主环境。

## 已知限制

- 专注社区版常用能力；不含 GitLens Pro 的 Launchpad、Worktrees、云补丁、PR 集成；AI 仅用于提交信息生成。
- 不解析 `git log -L` 的完整补丁内容，行历史仅取涉及的提交。
- 分支写操作覆盖切换、拉取、推送、合并、变基、重置、重命名、删除与本地跟踪分支创建；推送认证失败时仍可在终端手动执行。
- 合并冲突处理覆盖 merge/pull 产生的 `MERGE_HEAD` 合并状态；未覆盖 rebase/cherry-pick 冲突，也未实现完整的 Rebase 编辑器。
- 远程分支不能重命名或删除（删除远程分支需要 `git push --delete`，未做可视化封装）。
- 远程链接支持 GitHub、GitLab、Bitbucket、Azure DevOps 及常见通用 forge；未知域名回退为 `/commit/`、`/blob/` 路径。
- AI 厂商模型名称可能随服务商更新而变化，可在设置中直接修改模型；自定义服务需兼容 OpenAI `/chat/completions`。

## 参考

- [GitLens 功能文档](https://help.gitkraken.com/gitlens/gitlens-features/)（访问于 2026-11-09）
- [vscode-gitlens 架构文档](https://github.com/gitkraken/vscode-gitlens/blob/main/docs/architecture.md)（访问于 2026-11-09）
- [vscode-gitlens package.json](https://raw.githubusercontent.com/gitkraken/vscode-gitlens/main/package.json)（访问于 2026-11-09）
- [GitLens 注解实现源码](https://raw.githubusercontent.com/gitkraken/vscode-gitlens/main/src/annotations/annotations.ts)（访问于 2026-11-09）

本项目为学习与工程实践目的的独立实现，不包含 GitLens 的源代码。GitLens 是 GitKraken 的商标。

## License

MIT
