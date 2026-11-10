(function () {
  const vscode = acquireVsCodeApi();
  const app = document.getElementById('app');
  let payload = null;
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
    copy:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="5.5" y="5.5" width="8" height="8" rx="1.2"/><path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2"/></svg>',
    compare:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M3 4.5h6.5M7 2.5l2.5 2L7 6.5"/><path d="M13 11.5H6.5M9 9.5l-2.5 2 2.5 2"/></svg>',
    external:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M9 3h4v4M13 3 7.5 8.5"/><path d="M12 9.5V12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h2.5"/></svg>',
    refresh:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M13 8a5 5 0 1 1-1.5-3.5"/><path d="M13 3v3.5H9.5"/></svg>',
    commit:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="8" cy="8" r="2.6"/><path d="M1.5 8h3.9M10.6 8h3.9"/></svg>',
    branch:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="4.5" cy="3.5" r="1.7"/><circle cx="4.5" cy="12.5" r="1.7"/><circle cx="11.5" cy="6" r="1.7"/><path d="M4.5 5.2v5.6M6.2 5.7c1.7 0 3.6-.2 4.1-2.1"/></svg>',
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

  function avatarHtml(avatar, initials, size) {
    const image = avatar
      ? `<img src="${escapeHtml(avatar)}" alt="" loading="lazy" />`
      : '';
    return `<span class="avatar" style="width:${size}px;height:${size}px;font-size:${Math.round(size / 3)}px" aria-hidden="true">${image}${escapeHtml(initials)}</span>`;
  }

  function refsHtml(refs) {
    if (!refs || refs.length === 0) return '';
    const labels = { head: 'HEAD', branch: '分支', remote: '远程', tag: '标签', other: '引用' };
    return refs
      .map(ref =>
        ref.type === 'head'
          ? `<span class="ref-pill head" title="HEAD"><span class="ref-kind">HEAD</span></span>`
          : `<span class="ref-pill ${escapeHtml(ref.type)}" title="${escapeHtml(ref.name)}"><span class="ref-kind">${labels[ref.type] || '引用'}</span>${escapeHtml(ref.name)}</span>`,
      )
      .join('');
  }

  const fileMeta = {
    added: { letter: 'A', className: 'added', label: '新增' },
    modified: { letter: 'M', className: 'modified', label: '修改' },
    deleted: { letter: 'D', className: 'deleted', label: '删除' },
    renamed: { letter: 'R', className: 'renamed', label: '重命名' },
    copied: { letter: 'C', className: 'renamed', label: '复制' },
    untracked: { letter: '?', className: 'unknown', label: '未跟踪' },
    conflicted: { letter: 'U', className: 'deleted', label: '冲突' },
    ignored: { letter: 'I', className: 'unknown', label: '已忽略' },
    unknown: { letter: 'M', className: 'unknown', label: '更改' },
  };

  function splitPath(path) {
    const index = path.lastIndexOf('/');
    if (index === -1) return { dir: '', base: path };
    return { dir: path.slice(0, index + 1), base: path.slice(index + 1) };
  }

  function filesHtml(files) {
    if (!files || files.length === 0) {
      return '<div class="empty-files">没有可显示的文件变更（可能是合并提交）。</div>';
    }
    const rows = files
      .map(file => {
        const meta = fileMeta[file.status] || fileMeta.unknown;
        const { dir, base } = splitPath(file.path);
        const stats = file.binary
          ? '<span class="binary">二进制</span>'
          : `<span class="add">+${file.additions}</span><span class="del">−${file.deletions}</span>`;
        const oldPath = file.oldPath
          ? `<span class="old-path">${escapeHtml(file.oldPath)}</span>`
          : '';
        return `<div class="file-row" role="button" tabindex="0" data-file="${escapeHtml(file.path)}" title="${escapeHtml(`${meta.label}: ${file.path}`)}">
          <span class="file-status ${meta.className}">${meta.letter}</span>
          <span class="file-path"><span class="dir">${escapeHtml(dir)}</span>${escapeHtml(base)}${oldPath}</span>
          <span class="file-stats">${stats}</span>
        </div>`;
      })
      .join('');
    return rows;
  }

  function render(data) {
    settle();
    payload = data;
    document.body.dataset.placement = data.placement || 'panel';
    const parents = data.parents || [];
    const parentLinks = parents.length
      ? parents
          .map(
            sha =>
              `<a class="parent-link" data-parent="${escapeHtml(sha)}" title="${escapeHtml(sha)}">${escapeHtml(sha.slice(0, 7))}</a>`,
          )
          .join('')
      : '<span class="mono">无（根提交）</span>';

    app.className = '';
    app.innerHTML = `<div class="commit-app">
      <header class="commit-head">
        <p class="eyebrow">GitLens Lite · 提交详情</p>
        <div class="title-row">
          <h1>${escapeHtml(data.subject)}</h1>
          <div class="head-actions">
            <button class="gl-icon-btn" data-action="refresh" title="刷新" aria-label="刷新">${icon('refresh')}</button>
          </div>
        </div>
        <div class="refs">${refsHtml(data.refs)}</div>
        <div class="author-card">
          ${avatarHtml(data.authorAvatar, data.authorInitials, 40)}
          <div class="author-info">
            <div class="author-name">${escapeHtml(data.author)}</div>
            <div class="author-meta">${escapeHtml(data.authorEmail)} · ${escapeHtml(data.authorDateText)} · ${escapeHtml(data.authorRelative)}</div>
          </div>
          <div class="sha-box">
            <span class="mono" title="${escapeHtml(data.sha)}">${escapeHtml(data.shortSha)}</span>
            <button class="gl-icon-btn" data-action="copySha" title="复制完整哈希" aria-label="复制完整哈希">${icon('copy')}</button>
          </div>
        </div>
        <div class="actions">
          <button class="gl-btn primary" data-action="copySha">${icon('copy')}复制哈希</button>
          <button class="gl-btn" data-action="createBranch">${icon('branch')}创建新分支</button>
          <button class="gl-btn" data-action="copyMessage">复制信息</button>
          ${
            parents.length
              ? `<button class="gl-btn" data-action="diffPrevious">${icon('compare')}与父提交比较</button>`
              : ''
          }
          ${
            data.hasRemote
              ? `<button class="gl-btn" data-action="openRemote">${icon('external')}在浏览器打开</button>`
              : ''
          }
        </div>
      </header>
      ${
        data.body
          ? `<section class="message-card">
              <p class="eyebrow">提交信息</p>
              <pre class="commit-message">${escapeHtml(data.body)}</pre>
            </section>`
          : ''
      }
      <div class="stats-row">
        <span class="stat-chip"><strong>${data.stats.files}</strong> 个文件</span>
        <span class="stat-chip added"><strong>+${data.stats.additions}</strong> 新增</span>
        <span class="stat-chip deleted"><strong>−${data.stats.deletions}</strong> 删除</span>
      </div>
      <section class="files">
        <div class="section-head">
          <h2>更改的文件</h2>
          <span class="count">${data.stats.files}</span>
        </div>
        <div class="file-table">
          <div class="file-row file-row-head"><span></span><span>文件</span><span>变更</span></div>
          ${filesHtml(data.files)}
        </div>
      </section>
      <section class="meta">
        <div class="meta-grid">
          <div class="meta-item">
            <div class="label">提交者</div>
            <div class="value">${escapeHtml(data.committer)}${data.committerEmail ? ` &lt;${escapeHtml(data.committerEmail)}&gt;` : ''}</div>
          </div>
          <div class="meta-item">
            <div class="label">提交时间</div>
            <div class="value">${escapeHtml(data.committerDateText)}</div>
          </div>
          <div class="meta-item">
            <div class="label">父提交</div>
            <div class="value parent-list">${parentLinks}</div>
          </div>
          <div class="meta-item">
            <div class="label">仓库</div>
            <div class="value">${escapeHtml(data.repoName)}</div>
          </div>
        </div>
      </section>
    </div>`;
  }

  function renderError(message) {
    settle();
    app.className = 'graph-empty';
    app.innerHTML = `<div class="empty-state">
      <span class="empty-icon">${icon('commit')}</span>
      <h2>无法加载提交</h2>
      <p>${escapeHtml(message || '请确认仓库与提交仍然存在。')}</p>
      <button class="gl-btn" data-action="refresh">${icon('refresh')}重试</button>
    </div>`;
  }

  function flash(button) {
    if (!button) return;
    const original = button.innerHTML;
    button.innerHTML = '已复制';
    button.disabled = true;
    setTimeout(() => {
      button.innerHTML = original;
      button.disabled = false;
    }, 1200);
  }

  app.addEventListener('click', event => {
    const target = event.target instanceof Element ? event.target : null;
    if (target == null) return;

    const actionElement = target.closest('[data-action]');
    if (actionElement != null) {
      const action = actionElement.getAttribute('data-action');
      if (action === 'copySha') flash(actionElement);
      if (action != null) vscode.postMessage({ type: 'action', action });
      return;
    }

    const parent = target.closest('[data-parent]');
    if (parent != null) {
      vscode.postMessage({ type: 'action', action: 'openCommit', sha: parent.getAttribute('data-parent') });
      return;
    }

    const file = target.closest('[data-file]');
    if (file != null) {
      vscode.postMessage({ type: 'action', action: 'openFile', path: file.getAttribute('data-file') });
    }
  });

  app.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const file = event.target instanceof Element ? event.target.closest('[data-file]') : null;
    if (file == null) return;
    event.preventDefault();
    vscode.postMessage({ type: 'action', action: 'openFile', path: file.getAttribute('data-file') });
  });

  document.addEventListener(
    'error',
    event => {
      const target = event.target;
      if (target instanceof HTMLImageElement) {
        target.style.display = 'none';
      }
    },
    true,
  );

  window.addEventListener('message', event => {
    const message = event.data;
    if (message == null) return;
    if (message.type === 'render') {
      render(message.payload);
    } else if (message.type === 'error') {
      renderError(message.message);
    } else if (message.type === 'ping') {
      vscode.postMessage({ type: 'ready' });
    }
  });

  vscode.postMessage({ type: 'ready' });
})();
