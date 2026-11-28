import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSamePath } from '../../src/git/paths';

test('isSamePath 识别同一路径并忽略末尾分隔符', () => {
  assert.equal(isSamePath('/repo/a', '/repo/a/'), true);
  assert.equal(isSamePath('/repo/a', '/repo/b'), false);
});

test('isSamePath 在 Windows 下忽略分隔符写法与盘符大小写', t => {
  if (process.platform !== 'win32') {
    t.skip('仅校验 Windows 盘符大小写');
    return;
  }
  assert.equal(isSamePath('c:/user/work/x', 'C:\\User\\Work\\X'), true);
  assert.equal(isSamePath('C:\\Repo', 'C:\\Repo\\'), true);
  assert.equal(isSamePath('C:\\Repo', 'C:\\Repo2'), false);
});