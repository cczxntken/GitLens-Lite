const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { runTests } = require('@vscode/test-electron');

// 测试启动的是完整 VS Code，而不是 Electron 的 Node 模式
delete process.env.ELECTRON_RUN_AS_NODE;

const projectRoot = path.resolve(__dirname, '../..');
const workspacePath = path.join(projectRoot, '.tmp-workspace');
const remotePath = path.join(projectRoot, '.tmp-remote.git');
const vscodeExecutablePath = process.env.VSCODE_EXECUTABLE || '/Applications/Visual Studio Code.app/Contents/MacOS/Code';

function git(args, cwd) {
  execFileSync('git', args, { cwd, stdio: 'ignore', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
}

function prepareWorkspace() {
  fs.rmSync(workspacePath, { recursive: true, force: true });
  fs.rmSync(remotePath, { recursive: true, force: true });
  fs.mkdirSync(workspacePath, { recursive: true });
  execFileSync('git', ['init', '--bare', '-q', remotePath]);

  git(['init', '-q', '-b', 'main'], workspacePath);
  git(['config', 'user.name', 'Test User'], workspacePath);
  git(['config', 'user.email', 'test@example.com'], workspacePath);

  fs.writeFileSync(path.join(workspacePath, 'a.txt'), 'line 1\nline 2\nline 3\n');
  fs.writeFileSync(path.join(workspacePath, 'b.txt'), 'alpha\nbeta\n');
  git(['add', '.'], workspacePath);
  git(['commit', '-q', '-m', 'first commit'], workspacePath);

  fs.writeFileSync(path.join(workspacePath, 'a.txt'), 'line 1\nline 2 changed\nline 3\nline 4\n');
  fs.mkdirSync(path.join(workspacePath, 'Assets/Demo8'), { recursive: true });
  fs.writeFileSync(path.join(workspacePath, 'Assets/Demo8/BallPoolPVPNetMgr.cs'), 'public class BallPoolPVPNetMgr {}\n');
  git(['add', '.'], workspacePath);
  git(['commit', '-q', '-m', 'second commit'], workspacePath);
  git(['tag', '-a', 'v1.0', '-m', 'version 1'], workspacePath);

  git(['checkout', '-q', '-b', 'feature'], workspacePath);
  fs.writeFileSync(path.join(workspacePath, 'feature.txt'), 'feature only\n');
  git(['add', '.'], workspacePath);
  git(['commit', '-q', '-m', 'feature commit'], workspacePath);

  git(['checkout', '-q', 'main'], workspacePath);
  fs.appendFileSync(path.join(workspacePath, 'b.txt'), 'main change\n');
  git(['commit', '-q', '-am', 'main commit'], workspacePath);
  git(['merge', '-q', '--no-ff', 'feature', '-m', 'merge feature'], workspacePath);

  fs.writeFileSync(path.join(workspacePath, 'many.txt'), 'version 0\n');
  git(['add', 'many.txt'], workspacePath);
  git(['commit', '-q', '-m', 'many commit 0'], workspacePath);
  for (let index = 1; index <= 25; index += 1) {
    fs.writeFileSync(path.join(workspacePath, 'many.txt'), `version ${index}\n`);
    git(['add', 'many.txt'], workspacePath);
    git(['commit', '-q', '-m', `many commit ${index}`], workspacePath);
  }

  git(['remote', 'add', 'origin', remotePath], workspacePath);
  git(['push', '-q', '-u', 'origin', 'main'], workspacePath);
  git(['push', '-q', '-u', 'origin', 'feature'], workspacePath);

  // 相对 main 有独立提交的分支，用于 AI 代码评审的可视化与端到端验证。
  git(['checkout', '-q', '-b', 'review'], workspacePath);
  fs.writeFileSync(path.join(workspacePath, 'review.txt'), 'review target\n');
  git(['add', 'review.txt'], workspacePath);
  git(['commit', '-q', '-m', 'review commit'], workspacePath);
  git(['checkout', '-q', 'main'], workspacePath);

  // 构造待合并的冲突分支：两个新文件在两边的修改不同。
  for (const name of ['conflict.txt', 'conflict-two.txt']) {
    fs.writeFileSync(path.join(workspacePath, name), 'base\n');
  }
  git(['add', '.'], workspacePath);
  git(['commit', '-q', '-m', 'conflict base'], workspacePath);
  git(['checkout', '-q', '-b', 'conflict'], workspacePath);
  for (const name of ['conflict.txt', 'conflict-two.txt']) {
    fs.writeFileSync(path.join(workspacePath, name), 'conflict side\n');
  }
  git(['commit', '-qam', 'conflict commit'], workspacePath);
  git(['checkout', '-q', 'main'], workspacePath);
  for (const name of ['conflict.txt', 'conflict-two.txt']) {
    fs.writeFileSync(path.join(workspacePath, name), 'main side\n');
  }
  git(['commit', '-qam', 'main conflict commit'], workspacePath);
  git(['push', '-q', '-u', 'origin', 'main'], workspacePath);

  fs.writeFileSync(path.join(workspacePath, 'untracked.txt'), 'untracked\n');
}

async function main() {
  prepareWorkspace();

  const launchArgs = [
    workspacePath,
    '--disable-extensions',
    '--disable-workspace-trust',
    '--skip-welcome',
    '--skip-release-notes',
    '--disable-gpu',
  ];
  if (process.env.GITLENS_LITE_VISUAL) {
    launchArgs.push('--remote-debugging-port=9333', '--window-size=1440,900');
  }

  await runTests({
    vscodeExecutablePath,
    extensionDevelopmentPath: projectRoot,
    extensionTestsPath: path.join(__dirname, 'suite.js'),
    launchArgs,
  });
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
