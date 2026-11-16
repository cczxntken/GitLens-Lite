const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const vscode = require('vscode');

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function prepareReviewDirection(root, api) {
  // 评审/合并分析方向均为当前分支 → 目标分支：先切到 review，再用 main 作为目标分支。
  try {
    execFileSync('git', ['merge', '--abort'], { cwd: root, stdio: 'ignore' });
  } catch {
    // 没有进行中的合并时忽略。
  }
  execFileSync('git', ['checkout', '-q', 'review'], { cwd: root, stdio: 'ignore' });
  await api.refresh();
  await delay(800);
}

async function waitFor(predicate, timeoutMs, label) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = await predicate();
    if (value) return value;
    await delay(100);
  }
  throw new Error(`等待超时: ${label}`);
}

async function run() {
  const extension = vscode.extensions.getExtension('uncaha.gitlens-lite');
  assert.ok(extension, '应能找到 GitLens Lite 扩展');

  const api = await extension.activate();
  assert.ok(api, 'activate 应返回 API');
  assert.ok(api.version, 'API 应包含版本号');

  const registeredCommands = await vscode.commands.getCommands(true);
  assert.ok(
    registeredCommands.includes('gitlens-lite.aiMergeBranch'),
    '应注册 AI 合并命令',
  );
  assert.ok(
    registeredCommands.includes('gitlens-lite.createBranch'),
    '应注册创建分支命令',
  );
  assert.ok(
    registeredCommands.includes('gitlens-lite.openAiCodeReviewSettings'),
    '应注册 AI 代码评审设置命令',
  );
  assert.ok(
    registeredCommands.includes('gitlens-lite.cancelGenerateCommitMessage'),
    '应注册停止生成提交信息命令',
  );

  const repositories = await api.getRepositories();
  assert.equal(repositories.length, 1, '应发现一个 Git 仓库');
  const root = repositories[0].root;
  assert.equal(repositories[0].currentBranch, 'main');

  const filePath = path.join(root, 'a.txt');
  const fileUri = vscode.Uri.file(filePath);
  const document = await vscode.workspace.openTextDocument(fileUri);
  await vscode.window.showTextDocument(document);
  await delay(500);

  const blame = await api.getBlame(filePath);
  assert.ok(blame, '应返回 blame 数据');
  assert.equal(blame.lines.length, 4);
  assert.ok(blame.lines.every(line => /^[0-9a-f]{40}$/.test(line.sha)));
  assert.ok(blame.hunkCount >= 2);
  assert.equal(blame.lines[1].author, 'Test User');

  const details = await api.getCommitDetails(root, blame.lines[0].sha);
  assert.ok(details, '应返回提交详情');
  assert.ok(Array.isArray(details.files));
  assert.ok(details.files.some(file => file.path === 'a.txt'));

  // 视图与 SCM 命令应正常执行
  await vscode.commands.executeCommand('gitlens-lite.views.commits.focus');
  await delay(300);
  await vscode.commands.executeCommand('gitlens-lite.views.scm.fileHistory.focus');
  await delay(300);
  await vscode.commands.executeCommand('gitlens-lite.loadMoreFileHistory');
  await vscode.commands.executeCommand('gitlens-lite.loadMoreLineHistory');
  await delay(200);

  // 注解开关
  await vscode.commands.executeCommand('gitlens-lite.toggleFileBlame');
  await vscode.commands.executeCommand('gitlens-lite.toggleFileHeatmap');
  await vscode.commands.executeCommand('gitlens-lite.toggleFileChanges');
  await delay(500);
  await vscode.commands.executeCommand('gitlens-lite.toggleFileBlame');
  await vscode.commands.executeCommand('gitlens-lite.toggleFileHeatmap');
  await vscode.commands.executeCommand('gitlens-lite.toggleFileChanges');

  // 与上一版本比较（使用虚拟文档内容提供器）
  await vscode.commands.executeCommand('gitlens-lite.diffWithPrevious');
  await waitFor(
    () => vscode.window.tabGroups.all.flatMap(group => group.tabs).some(tab => tab.label.includes('a.txt')),
    5000,
    '打开 a.txt 差异',
  );

  // 提交详情面板
  await vscode.commands.executeCommand('gitlens-lite.showCommitDetails', { root, sha: blame.lines[0].sha });
  await waitFor(
    () =>
      vscode.window.tabGroups.all
        .flatMap(group => group.tabs)
        .some(tab => tab.label.includes(blame.lines[0].sha.slice(0, 7))),
    8000,
    '打开提交详情面板',
  );

  // 分支详情面板
  await vscode.commands.executeCommand('gitlens-lite.showBranchDetails', {
    root,
    branch: 'feature',
    fullName: 'refs/heads/feature',
  });
  await waitFor(
    () =>
      vscode.window.tabGroups.all
        .flatMap(group => group.tabs)
        .some(tab => String(tab.label).includes('feature')),
    8000,
    '打开分支详情面板',
  );

  // 分支同步命令（本地裸仓库远程，验证 pull/push 走 GitService 而非终端）
  const pullResult = await vscode.commands.executeCommand('gitlens-lite.pullBranch', {
    root,
    branch: 'main',
    fullName: 'refs/heads/main',
  });
  assert.equal(pullResult, true, '拉取当前分支应成功');
  const pushResult = await vscode.commands.executeCommand('gitlens-lite.pushBranch', {
    root,
    branch: 'feature',
    fullName: 'refs/heads/feature',
  });
  assert.equal(pushResult, true, '推送分支应成功');

  // 状态栏与文件历史视图不应抛错
  await vscode.commands.executeCommand('gitlens-lite.refresh');
  await delay(500);

  const status = await api.getStatus(root);
  assert.ok(status.some(file => file.path === 'untracked.txt' && file.status === 'untracked'));

  const untrackedBlame = await api.getBlame(path.join(root, 'untracked.txt'));
  assert.equal(untrackedBlame, undefined, '未跟踪文件不应返回 blame');

  assert.ok(fs.existsSync(path.join(root, '.git')), '仓库仍存在');

  // 构造真实合并冲突，验证冲突面板能打开并读取冲突列表。
  let mergeFailed = false;
  try {
    execFileSync('git', ['merge', 'conflict'], { cwd: root, stdio: 'ignore' });
  } catch {
    mergeFailed = true;
  }
  assert.equal(mergeFailed, true, '冲突合并应失败');
  await vscode.commands.executeCommand('gitlens-lite.showMergeConflicts');
  await waitFor(
    () =>
      vscode.window.tabGroups.all
        .flatMap(group => group.tabs)
        .some(tab => String(tab.label).includes('合并冲突')),
    8000,
    '打开合并冲突面板',
  );

  await vscode.commands.executeCommand('gitlens-lite.openAiSettings');
  await waitFor(
    () =>
      vscode.window.tabGroups.all
        .flatMap(group => group.tabs)
        .some(tab => String(tab.label).includes('AI 提交信息设置')),
    8000,
    '打开 AI 提交信息设置面板',
  );

  await vscode.commands.executeCommand('gitlens-lite.openAiReviewSettings');
  await waitFor(
    () =>
      vscode.window.tabGroups.all
        .flatMap(group => group.tabs)
        .some(tab => String(tab.label).includes('AI 合并分析设置')),
    8000,
    '打开 AI 合并分析设置',
  );

  await vscode.commands.executeCommand('gitlens-lite.openAiCodeReviewSettings');
  await waitFor(
    () =>
      vscode.window.tabGroups.all
        .flatMap(group => group.tabs)
        .some(tab => String(tab.label).includes('AI 代码评审设置')),
    8000,
    '打开 AI 代码评审设置',
  );

  const visual = process.env.GITLENS_LITE_VISUAL;
  if (visual) {
    if (visual === 'details') {
      await vscode.commands.executeCommand('gitlens-lite.showCommitDetails', { root, sha: blame.lines[0].sha });
    }
    if (visual === 'annotations') {
      const editor = await vscode.window.showTextDocument(document);
      const position = new vscode.Position(1, 0);
      editor.selection = new vscode.Selection(position, position);
      await vscode.commands.executeCommand('gitlens-lite.toggleFileBlame');
      await vscode.commands.executeCommand('gitlens-lite.toggleFileHeatmap');
      await delay(1200);
    }
    if (visual === 'changes') {
      const editor = await vscode.window.showTextDocument(document);
      const position = new vscode.Position(1, 0);
      editor.selection = new vscode.Selection(position, position);
      await vscode.commands.executeCommand('gitlens-lite.toggleFileChanges');
      await delay(1200);
    }
    if (visual === 'settings-entry') {
      // 视图已并入 SCM 侧边栏，截图聚焦 SCM 中的文件历史视图。
      await vscode.commands.executeCommand('workbench.view.scm');
      try {
        await vscode.commands.executeCommand('gitlens-lite.views.scm.fileHistory.focus');
      } catch {
        // 仅用于截图验证，忽略聚焦失败。
      }
      await delay(1200);
    }
    if (visual === 'ai') {
      await vscode.commands.executeCommand('workbench.view.scm');
      await delay(500);
      await vscode.commands.executeCommand('gitlens-lite.openAiSettings');
      await delay(1200);
    }
    if (visual === 'review') {
      await vscode.commands.executeCommand('gitlens-lite.openAiReviewSettings');
      await delay(1200);
    }
    if (visual === 'code-review') {
      await vscode.commands.executeCommand('gitlens-lite.openAiCodeReviewSettings');
      await delay(1200);
    }
    if (visual === 'code-review-panel') {
      await prepareReviewDirection(root, api);
      await vscode.commands.executeCommand('gitlens-lite.showBranchDetails', {
        root,
        branch: 'main',
        fullName: 'refs/heads/main',
      });
      await delay(1500);
    }
    if (visual === 'conflict') {
      await vscode.commands.executeCommand('gitlens-lite.showMergeConflicts');
      await delay(1200);
    }
    if (visual === 'analysis') {
      await prepareReviewDirection(root, api);
      await vscode.commands.executeCommand('gitlens-lite.showBranchDetails', {
        root,
        branch: 'main',
        fullName: 'refs/heads/main',
      });
      await delay(1500);
    }
    if (visual === 'branch') {
      await vscode.commands.executeCommand('gitlens-lite.showBranchDetails', {
        root,
        branch: 'main',
        fullName: 'refs/heads/main',
      });
      await delay(1200);
    }
    if (visual === 'more') {
      const manyUri = vscode.Uri.file(path.join(root, 'many.txt'));
      const manyDocument = await vscode.workspace.openTextDocument(manyUri);
      await vscode.window.showTextDocument(manyDocument);
      await vscode.commands.executeCommand('gitlens-lite.views.scm.fileHistory.focus');
      await delay(1200);
    }
    if (visual === 'worktree') {
      fs.appendFileSync(filePath, 'worktree change\n');
      fs.mkdirSync(path.join(root, 'FantasyIce/Bundles'), { recursive: true });
      fs.writeFileSync(path.join(root, 'FantasyIce/Bundles/Editor.txt'), 'untracked dir file\n');
      await api.refresh();
      await vscode.commands.executeCommand('gitlens-lite.views.repositories.focus');
      await delay(1500);
    }
    if (visual === 'files') {
      await vscode.window.showTextDocument(document);
      await vscode.commands.executeCommand('gitlens-lite.views.scm.fileHistory.focus');
      await delay(800);
      for (const command of ['list.focusFirst', 'list.expand']) {
        try {
          await vscode.commands.executeCommand(command);
        } catch {
          // 仅用于截图验证，命令不存在时忽略
        }
        await delay(500);
      }
      // 打开提交中的文件，确认左侧文件/行历史仍然保留 a.txt。
      await vscode.commands.executeCommand('gitlens-lite.openCommitFile', {
        root,
        sha: blame.lines[0].sha,
        path: 'a.txt',
      });
      await delay(1200);
    }
    try {
      await vscode.commands.executeCommand('notifications.clearAll');
    } catch {
      // 通知命令不存在时忽略，仅影响截图干净程度。
    }
    await delay(500);
    console.log(`VISUAL_READY:${visual}`);
    await delay(300000);
  }

  console.log('GitLens Lite 集成测试通过');
}

module.exports = { run };
