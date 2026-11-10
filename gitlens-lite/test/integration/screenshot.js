const fs = require('node:fs');
const path = require('node:path');

const endpoint = process.env.CDP_ENDPOINT || 'http://127.0.0.1:9333';
const output = process.env.SCREENSHOT_OUTPUT || path.join(__dirname, '../../.tmp-screenshot.png');
const webviewOutput = process.env.SCREENSHOT_WEBVIEW_OUTPUT;

async function getTargets() {
  const response = await fetch(`${endpoint}/json/list`);
  return response.json();
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(wsUrl);
    const pending = new Map();
    let nextId = 1;

    socket.addEventListener('open', () => {
      resolve({
        send(method, params = {}) {
          const id = nextId++;
          return new Promise((res, rej) => {
            pending.set(id, { res, rej });
            socket.send(JSON.stringify({ id, method, params }));
          });
        },
        close() {
          socket.close();
        },
      });
    });
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.id == null) return;
      const entry = pending.get(message.id);
      if (entry == null) return;
      pending.delete(message.id);
      if (message.error) entry.rej(new Error(JSON.stringify(message.error)));
      else entry.res(message.result);
    });
    socket.addEventListener('error', reject);
  });
}

async function main() {
  const targets = await getTargets();
  console.log('targets:', targets.map(t => ({ type: t.type, url: t.url, title: t.title })));

  const webviews = targets.filter(t => t.type === 'iframe' || t.url.includes('vscode-webview'));
  for (const target of webviews) {
    const client = await connect(target.webSocketDebuggerUrl);
    await client.send('Runtime.enable');
    const result = await client.send('Runtime.evaluate', {
      expression: 'JSON.stringify({ready: document.readyState, commit: document.querySelector(".commit-app") != null, branch: document.querySelector(".branch-app") != null, html: document.body.innerText.slice(0, 200)})',
      returnByValue: true,
    });
    console.log('webview:', target.url, result.result?.value);
    client.close();
  }

  const page = targets.find(t => t.type === 'page');
  if (page == null) throw new Error('找不到主页面调试目标');
  const client = await connect(page.webSocketDebuggerUrl);
  await client.send('Page.enable');
  await client.send('Runtime.enable');
  await new Promise(resolve => setTimeout(resolve, 800));
  const shot = await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  fs.writeFileSync(output, Buffer.from(shot.data, 'base64'));
  console.log('screenshot saved to', output);

  if (webviewOutput) {
    const rect = await client.send('Runtime.evaluate', {
      expression: `(() => {
        const frames = [...document.querySelectorAll('iframe')]
          .map(frame => ({ frame, rect: frame.getBoundingClientRect() }))
          .filter(item => item.rect.width > 200 && item.rect.height > 200);
        const target = frames.at(-1);
        if (target == null) return null;
        return { x: target.rect.x, y: target.rect.y, width: target.rect.width, height: target.rect.height };
      })()`,
      returnByValue: true,
    });
    const clip = rect.result?.value;
    if (clip != null) {
      const webviewShot = await client.send('Page.captureScreenshot', {
        format: 'png',
        fromSurface: true,
        captureBeyondViewport: false,
        clip: { ...clip, scale: 1 },
      });
      fs.writeFileSync(webviewOutput, Buffer.from(webviewShot.data, 'base64'));
      console.log('webview screenshot saved to', webviewOutput);
    }
  }

  // 输出当前活动编辑器标题，便于确认截图页面
  const title = await client.send('Runtime.evaluate', {
    expression: 'JSON.stringify({title: document.title, active: document.querySelector(".tab.active")?.textContent})',
    returnByValue: true,
  });
  console.log('page state:', title.result?.value);
  client.close();
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
