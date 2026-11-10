(function () {
  const vscode = acquireVsCodeApi();
  const app = document.getElementById('app');
  let settled = false;
  let handshakeAttempts = 0;
  const handshakeTimer = setInterval(() => {
    if (settled) return;
    handshakeAttempts += 1;
    if (handshakeAttempts > 40) {
      clearInterval(handshakeTimer);
      return;
    }
    vscode.postMessage({ type: 'ready' });
  }, 500);

  function settle() {
    if (settled) return;
    settled = true;
    clearInterval(handshakeTimer);
  }

  const icons = {
    conflict:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M8 2.2 14 13H2L8 2.2Z"/><path d="M8 6.2v3.2M8 11.4v.2"/></svg>',
    file:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M4 2.5h5l3 3V13H4V2.5Z"/><path d="M9 2.5v3h3"/></svg>',
    check:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="m3.2 8.2 3 3 6.6-6.6"/></svg>',
    refresh:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M13 8a5 5 0 1 1-1.5-3.5"/><path d="M13 3v3.5H9.5"/></svg>',
    merge:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="4.5" cy="3.5" r="1.6"/><circle cx="4.5" cy="12.5" r="1.6"/><circle cx="11.5" cy="8" r="1.6"/><path d="M4.5 5.1v5.8M6.1 8h3.8"/></svg>',
    external:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M9 3h4v4M13 3 7.5 8.5"/><path d="M12 9.5V12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h2.5"/></svg>',
  };

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, character => {
      switch (character) {
        case '&':
          return '&amp;';
        case '<':
          return '&lt;';
        case '>':
          return '&gt;';
        case '"':
          return '&quot;';
        default:
          return '&#39;';
      }
    });
  }

  function icon(name) {
    return icons[name] || '';
  }

  function splitPath(filePath) {
    const index = filePath.lastIndexOf('/');
    if (index === -1) return { dir: '', base: filePath };
    return { dir: filePath.slice(0, index + 1), base: filePath.slice(index + 1) };
  }

  function fileLabel(filePath) {
    const { dir, base } = splitPath(filePath);
    return dir ? `<span class="file-dir">${escapeHtml(dir)}</span>${escapeHtml(base)}` : escapeHtml(base);
  }

  function conflictRow(filePath, data) {
    return `<div class="conflict-row">
      <div class="conflict-main">
        <span class="conflict-badge">冲突</span>
        <span class="conflict-path" role="button" tabindex="0" data-open-path="${escapeHtml(filePath)}" title="打开文件：${escapeHtml(filePath)}">${fileLabel(filePath)}</span>
      </div>
      <div class="conflict-actions">
        <button class="gl-btn" data-action="resolveOurs" data-path="${escapeHtml(filePath)}">使用 ${escapeHtml(data.oursLabel)}</button>
        <button class="gl-btn" data-action="resolveTheirs" data-path="${escapeHtml(filePath)}">使用 ${escapeHtml(data.theirsLabel)}</button>
        <button class="gl-btn primary" data-action="openMergeEditor" data-path="${escapeHtml(filePath)}">${icon('merge')}合并编辑器</button>
        <button class="gl-btn" data-action="markResolved" data-path="${escapeHtml(filePath)}">标记已解决</button>
      </div>
    </div>`;
  }

  function resolvedRow(filePath) {
    return `<div class="resolved-row">
      <span class="resolved-check">${icon('check')}</span>
      <span class="resolved-path">${fileLabel(filePath)}</span>
      <span class="resolved-label">已解决</span>
    </div>`;
  }

  function render(data) {
    settle();
    const target = data.targetBranch || '当前 HEAD';
    const source = data.source || '合并分支';
    const unresolved = data.conflicts.length;
    const resolved = data.resolvedCount;
    const total = data.total;
    const progress = total > 0 ? Math.round((resolved / total) * 100) : 100;

    app.className = '';
    app.innerHTML = `<div class="conflict-app">
      <header class="conflict-head">
        <div class="title-row">
          <div>
            <p class="eyebrow">GitLens Lite · 合并冲突</p>
            <h1>${icon('conflict')}解决合并冲突</h1>
          </div>
          <div class="head-actions">
            <button class="gl-icon-btn" data-action="refresh" title="刷新" aria-label="刷新">${icon('refresh')}</button>
          </div>
        </div>
        <div class="merge-route">
          <span class="route-label">将</span>
          <span class="route-branch incoming">${escapeHtml(source)}</span>
          <span class="route-arrow">→</span>
          <span class="route-branch current">${escapeHtml(target)}</span>
        </div>
        <p class="conflict-hint">合并已暂停。逐个处理下面的冲突文件，全部解决后生成合并提交。</p>
        ${
          unresolved > 0
            ? `<div class="progress-card">
                <div class="progress-line"><span>冲突处理进度</span><strong>${resolved} / ${total}</strong></div>
                <div class="progress-track"><span style="width:${progress}%"></span></div>
              </div>`
            : ''
        }
      </header>

      <section class="conflict-section">
        <div class="section-head">
          <h2>未解决的冲突</h2>
          <span class="count">${unresolved}</span>
        </div>
        ${
          unresolved > 0
            ? `<div class="conflict-list">${data.conflicts.map(filePath => conflictRow(filePath, data)).join('')}</div>`
            : `<div class="conflict-success">
                <span class="success-icon">${icon('check')}</span>
                <div><strong>所有冲突已解决</strong><p>确认提交信息后完成合并。</p></div>
              </div>`
        }
      </section>

      ${
        data.resolvedFiles.length > 0
          ? `<section class="resolved-section">
              <div class="section-head"><h2>已解决</h2><span class="count">${data.resolvedFiles.length}</span></div>
              <div class="resolved-list">${data.resolvedFiles.map(resolvedRow).join('')}</div>
            </section>`
          : ''
      }

      <section class="commit-section">
        <div class="section-head">
          <h2>合并提交信息</h2>
          <span class="count">自动生成</span>
        </div>
        <pre class="commit-preview">${escapeHtml(data.proposedMessage)}</pre>
        <div class="commit-actions">
          <button class="gl-btn primary" data-action="commitMerge" ${data.canCommit ? '' : 'disabled'}>
            ${icon('check')}完成合并并提交
          </button>
          ${data.canCommit ? '' : '<span class="commit-hint">解决全部冲突后可提交</span>'}
        </div>
      </section>

      <footer class="conflict-footer">
        <span>${escapeHtml(data.repoName)}</span>
        <button class="gl-btn danger" data-action="abortMerge">放弃合并</button>
      </footer>
    </div>`;

    // 解决冲突后行高变化较大，保持在顶部更容易看清进度。
    window.scrollTo(0, 0);
  }

  function renderEmpty() {
    settle();
    app.className = 'graph-empty';
    app.innerHTML = `<div class="empty-state">
      <span class="empty-icon">${icon('check')}</span>
      <h2>当前没有进行中的合并</h2>
      <p>合并已被提交、放弃，或在外部完成。</p>
      <button class="gl-btn" data-action="refresh">${icon('refresh')}刷新</button>
    </div>`;
  }

  function renderError(message) {
    settle();
    app.className = 'graph-empty';
    app.innerHTML = `<div class="empty-state">
      <span class="empty-icon">${icon('conflict')}</span>
      <h2>无法加载合并冲突</h2>
      <p>${escapeHtml(message || '请确认合并仍然存在。')}</p>
      <button class="gl-btn" data-action="refresh">${icon('refresh')}重试</button>
    </div>`;
  }

  app.addEventListener('click', event => {
    const target = event.target instanceof Element ? event.target : null;
    if (target == null) return;

    const actionElement = target.closest('[data-action]');
    if (actionElement != null) {
      const action = actionElement.getAttribute('data-action');
      const filePath = actionElement.getAttribute('data-path');
      if (action != null) {
        vscode.postMessage({ type: 'action', action, path: filePath || undefined });
      }
      return;
    }

    const openPath = target.closest('[data-open-path]');
    if (openPath != null) {
      vscode.postMessage({ type: 'action', action: 'openFile', path: openPath.getAttribute('data-open-path') });
    }
  });

  app.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const openPath = event.target instanceof Element ? event.target.closest('[data-open-path]') : null;
    if (openPath == null) return;
    event.preventDefault();
    vscode.postMessage({ type: 'action', action: 'openFile', path: openPath.getAttribute('data-open-path') });
  });

  window.addEventListener('message', event => {
    const message = event.data;
    if (message == null) return;
    if (message.type === 'render') {
      render(message.payload);
    } else if (message.type === 'empty') {
      renderEmpty();
    } else if (message.type === 'error') {
      renderError(message.message);
    } else if (message.type === 'ping') {
      vscode.postMessage({ type: 'ready' });
    }
  });

  vscode.postMessage({ type: 'ready' });
})();
