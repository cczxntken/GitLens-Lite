import assert from 'node:assert/strict';
import * as path from 'node:path';
import test from 'node:test';

interface MarkdownRenderer {
  render(text: string): string;
}

const renderer = require(path.join(__dirname, '../../../media/markdown.js')) as MarkdownRenderer;

test('渲染标题、强调与行内代码', () => {
  const html = renderer.render('# 结论\n\n**通过** 与 *注意*，执行 `npm test`。');
  assert.match(html, /<h1 class="gl-md-heading gl-md-h1">结论<\/h1>/);
  assert.match(html, /<strong>通过<\/strong>/);
  assert.match(html, /<em>注意<\/em>/);
  assert.match(html, /<code class="gl-md-inline-code">npm test<\/code>/);
});

test('转义原始 HTML，避免注入', () => {
  const html = renderer.render('<img src=x onerror="alert(1)">');
  assert.ok(!html.includes('<img'));
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
});

test('仅将 http(s) 与 mailto 链接渲染为可点击链接', () => {
  const safe = renderer.render('[文档](https://example.com/a?b=1&c=2)');
  assert.match(safe, /href="https:\/\/example\.com\/a\?b=1&amp;c=2"/);
  assert.match(safe, /data-external="true"/);

  const unsafe = renderer.render('[危险](javascript:alert(1))');
  assert.ok(!unsafe.includes('href='));

  const parentheses = renderer.render('[维基](https://en.wikipedia.org/wiki/Foo_(bar))');
  assert.match(parentheses, /href="https:\/\/en\.wikipedia\.org\/wiki\/Foo_\(bar\)"/);
});

test('渲染围栏代码块并保留语言标签', () => {
  const html = renderer.render('```ts\nconst a = "<b>";\n```');
  assert.match(html, /<div class="gl-md-code">/);
  assert.match(html, /<div class="gl-md-code-lang">ts<\/div>/);
  assert.match(html, /<code class="language-ts">const a = &quot;&lt;b&gt;&quot;;<\/code>/);
});

test('渲染嵌套列表', () => {
  const html = renderer.render('- 一\n  - 二\n- 三');
  assert.equal(
    html,
    '<ul class="gl-md-list"><li>一<ul class="gl-md-list"><li>二</li></ul></li><li>三</li></ul>',
  );
});

test('渲染表格与对齐', () => {
  const html = renderer.render('| 文件 | 严重度 |\n| :--- | ---: |\n| a.ts | 高 |');
  assert.match(html, /<table class="gl-md-table">/);
  assert.match(html, /<th class="gl-md-cell gl-md-align-left">文件<\/th>/);
  assert.match(html, /<td class="gl-md-cell gl-md-align-right">高<\/td>/);
});

test('渲染引用与分隔线', () => {
  const html = renderer.render('> **重点**\n\n---');
  assert.match(html, /<blockquote class="gl-md-quote">/);
  assert.match(html, /<strong>重点<\/strong>/);
  assert.match(html, /<hr class="gl-md-hr" \/>/);
});

test('流式输出时容错未闭合语法', () => {
  const fence = renderer.render('```js\nconst a = 1');
  assert.match(fence, /<code class="language-js">const a = 1<\/code>/);

  const emphasis = renderer.render('**未闭合');
  assert.ok(!emphasis.includes('<strong>'));
  assert.match(emphasis, /\*\*未闭合/);
});

test('自动链接裸 URL 并保留后续中文标点', () => {
  const html = renderer.render('见 https://example.com/x。下一句');
  assert.match(html, /href="https:\/\/example\.com\/x"/);
  assert.ok(html.includes('。下一句'));
});
