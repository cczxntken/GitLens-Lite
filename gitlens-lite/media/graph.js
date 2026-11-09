(function () {
  const vscode = acquireVsCodeApi();
  const app = document.getElementById('app');
  const state = {
    data: null,
    query: '',
    selected: null,
    firstMatch: -1,
  };

  const icons = {
    search:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="7" cy="7" r="4.2"/><path d="m10.2 10.2 3 3"/></svg>',
    refresh:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M13 8a5 5 0 1 1-1.5-3.5"/><path d="M13 3v3.5H9.5"/></svg>',
    copy:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="5.5" y="5.5" width="8" height="8" rx="1.2"/><path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2"/></svg>',
    external:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M9 3h4v4M13 3 7.5 8.5"/><path d="M12 9.5V12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h2.5"/></svg>',
    graph:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="4" cy="4" r="1.8"/><circle cx="4" cy="12" r="1.8"/><circle cx="12" cy="7" r="1.8"/><path d="M4 5.8v4.4M5.8 12H8a2 2 0 0 0 2-2V8.8"/></svg>',
    branch:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="4.5" cy="3.5" r="1.7"/><circle cx="4.5" cy="12.5" r="1.7"/><circle cx="11.5" cy="5.5" r="1.7"/><path d="M4.5 5.2v5.6M4.5 8.5c0-1.7 1.8-3 3.5-3h1.8"/></svg>',
    close:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="m4 4 8 8M12 4l-8 8"/></svg>',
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

  function truncate(value, length) {
    const chars = Array.from(String(value || ''));
    return chars.length > length ? `${chars.slice(0, length - 1).join('')}…` : String(value || '');
  }

  function laneColor(lane) {
    return `var(--gl-lane-${(lane % 10) + 1})`;
  }

  function avatarHtml(row, size) {
    const image = row.authorAvatar
      ? `<img src="${escapeHtml(row.authorAvatar)}" alt="" loading="lazy" />`
      : '';
    return `<span class="avatar" style="width:${size}px;height:${size}px;font-size:${Math.round(size / 2.6)}px" aria-hidden="true">${image}${escapeHtml(row.authorInitials || '?')}</span>`;
  }

  function refsHtml(refs) {
    if (!refs || refs.length === 0) return '';
    const order = { head: 0, branch: 1, remote: 2, tag: 3, other: 4 };
    const sorted = [...refs].sort((a, b) => (order[a.type] ?? 4) - (order[b.type] ?? 4));
    const visible = sorted.slice(0, 3);
    const labels = { head: 'HEAD', branch: 'BR', remote: 'RM', tag: 'TAG', other: 'REF' };
    const pills = visible
      .map(ref =>
        ref.type === 'head'
          ? `<span class="ref-pill head" title="HEAD"><span class="ref-kind">HEAD</span></span>`
          : `<span class="ref-pill ${escapeHtml(ref.type)}" title="${escapeHtml(ref.name)}"><span class="ref-kind">${labels[ref.type] || 'REF'}</span><span class="ref-text">${escapeHtml(truncate(ref.name, 28))}</span></span>`,
      )
      .join('');
    const more = sorted.length > visible.length ? `<span class="refs-more">+${sorted.length - visible.length}</span>` : '';
    return pills + more;
  }

  function highlightText(text, query) {
    const escaped = escapeHtml(text);
    if (!query) return escaped;
    const lower = text.toLowerCase();
    const needle = query.toLowerCase();
    let result = '';
    let index = 0;
    while (index < text.length) {
      const found = lower.indexOf(needle, index);
      if (found === -1) {
        result += escapeHtml(text.slice(index));
        break;
      }
      result += escapeHtml(text.slice(index, found));
      result += `<mark>${escapeHtml(text.slice(found, found + needle.length))}</mark>`;
      index = found + needle.length;
    }
    return result;
  }

  function haystack(row) {
    return `${row.subject} ${row.author} ${row.shortSha} ${(row.refs || []).map(ref => ref.name).join(' ')}`.toLowerCase();
  }

  function buildSvg(rows, graphWidth, laneWidth, rowHeight) {
    if (rows.length === 0) return '';
    const height = rows.length * rowHeight;
    const x = lane => 10 + lane * laneWidth;
    const y = index => index * rowHeight + rowHeight / 2;
    const parts = [];

    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      const y1 = y(index);
      const y2 = y1 + rowHeight;
      if (index < rows.length - 1) {
        for (const lane of row.passThrough || []) {
          parts.push(
            `<line x1="${x(lane)}" y1="${y1}" x2="${x(lane)}" y2="${y2}" stroke="${laneColor(lane)}" stroke-width="2" stroke-linecap="round" opacity="0.9" />`,
          );
        }
        for (const edge of row.edges || []) {
          const x1 = x(row.lane);
          const x2 = x(edge.lane);
          if (x1 === x2) {
            parts.push(
              `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${laneColor(row.lane)}" stroke-width="2" stroke-linecap="round" opacity="0.9" />`,
            );
          } else {
            const middle = rowHeight / 2;
            parts.push(
              `<path d="M ${x1} ${y1} C ${x1} ${y1 + middle}, ${x2} ${y2 - middle}, ${x2} ${y2}" fill="none" stroke="${laneColor(row.lane)}" stroke-width="2" stroke-linecap="round" opacity="0.9" />`,
            );
          }
        }
      }
    }

    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      parts.push(
        `<circle cx="${x(row.lane)}" cy="${y(index)}" r="3.6" fill="${laneColor(row.lane)}" stroke="var(--vscode-editor-background)" stroke-width="2" />`,
      );
    }

    return `<svg class="graph-svg" width="${graphWidth}" height="${height}" viewBox="0 0 ${graphWidth} ${height}" aria-hidden="true">${parts.join('')}</svg>`;
  }

  function rowsHtml(rows, graphWidth, laneWidth, rowHeight) {
    return rows
      .map((row, index) => {
        const refs = refsHtml(row.refs);
        return `<div class="graph-row${row.isHead ? ' is-head' : ''}" data-index="${index}" tabindex="0" aria-label="${escapeHtml(row.shortSha)} ${escapeHtml(row.subject)}">
          <div class="refs-col">${refs}</div>
          <div class="message-col"><span class="subject">${highlightText(row.subject, state.query)}</span></div>
          <div class="author-col">${avatarHtml(row, 18)}<span class="name">${escapeHtml(row.author)}</span></div>
          <div class="time-col" title="${escapeHtml(row.absolute)}">${escapeHtml(row.relative)}</div>
          <div class="sha-col">${escapeHtml(row.shortSha)}</div>
          <button class="gl-icon-btn row-copy" data-copy="${escapeHtml(row.sha)}" title="复制哈希" aria-label="复制哈希">${icons.copy}</button>
        </div>`;
      })
      .join('');
  }

  function render(data) {
    state.data = data;
    state.query = '';
    state.selected = null;
    state.firstMatch = -1;
    document.body.dataset.placement = data.placement || 'panel';

    const previousScroll = document.querySelector('.graph-scroll');
    const scrollTop = previousScroll ? previousScroll.scrollTop : 0;

    const repoNames = (data.repos || [])
      .map(
        repo =>
          `<option value="${escapeHtml(repo.root)}"${repo.root === data.root ? ' selected' : ''}>${escapeHtml(repo.name)}${repo.branch ? ` · ${escapeHtml(repo.branch)}` : ''}</option>`,
      )
      .join('');

    app.className = 'graph-app';
    app.innerHTML = `<header class="graph-head">
      <div class="title-block">
        <p class="eyebrow">GitLens Lite</p>
        <h1>提交图</h1>
        <div class="repo-line">${icons.branch}<span>${escapeHtml(data.repoName)}</span>${data.currentBranch ? ` · <span class="branch">${escapeHtml(data.currentBranch)}</span>` : ''}</div>
      </div>
      <div class="graph-controls">
        <select id="repo-select" aria-label="选择仓库">${repoNames}</select>
        <button class="gl-icon-btn" id="refresh-btn" title="刷新" aria-label="刷新">${icons.refresh}</button>
        ${data.placement === 'view' ? `<button class="gl-icon-btn" id="open-editor" title="在编辑器中打开" aria-label="在编辑器中打开">${icons.external}</button>` : ''}
      </div>
    </header>
    <div class="graph-toolbar">
      <div class="search-wrap" id="search-wrap">
        ${icons.search}
        <input id="search" class="search-input" type="text" spellcheck="false" placeholder="过滤提交（消息、作者、哈希）" aria-label="过滤提交" />
        <button class="gl-icon-btn search-clear" id="search-clear" title="清除过滤" aria-label="清除过滤">${icons.close}</button>
      </div>
      <div class="graph-meta" id="graph-meta"></div>
    </div>
    <div class="graph-scroll" id="scroll">
      <div class="graph-table-head" style="padding-left:${data.graphWidth}px">
        <span class="refs-col">引用</span>
        <span class="message-col">提交信息</span>
        <span class="author-col">作者</span>
        <span class="time-col">时间</span>
        <span class="sha-col">哈希</span>
        <span style="width:24px"></span>
      </div>
      <div class="rows" id="rows" style="--graph-width:${data.graphWidth}px">
        ${buildSvg(data.rows, data.graphWidth, data.laneWidth, data.rowHeight)}
        ${rowsHtml(data.rows, data.graphWidth, data.laneWidth, data.rowHeight)}
      </div>
    </div>
    <footer class="graph-footer">
      <span class="brand">GitLens Lite · 提交图</span>
      <span class="footer-actions">
        <span>${data.rows.length} 个提交${data.truncated ? `（上限 ${data.limit}）` : ''}</span>
        <span>·</span>
        <span>${data.laneCount} 条泳道</span>
      </span>
    </footer>`;

    if (data.rows.length === 0) {
      app.innerHTML = `<div class="graph-empty">
        <div class="empty-state">
          <span class="empty-icon">${icons.graph}</span>
          <h2>没有可显示的提交</h2>
          <p>${escapeHtml(data.repoName || '当前仓库')} 还没有提交，或提交图尚未刷新。</p>
          <button class="gl-btn" id="empty-refresh">${icons.refresh}刷新</button>
        </div>
      </div>`;
      document.getElementById('empty-refresh')?.addEventListener('click', () => vscode.postMessage({ type: 'refresh' }));
      return;
    }

    const scroll = document.getElementById('scroll');
    if (scroll) scroll.scrollTop = scrollTop;

    const refreshButton = document.getElementById('refresh-btn');
    refreshButton?.addEventListener('click', () => vscode.postMessage({ type: 'refresh' }));

    document.getElementById('open-editor')?.addEventListener('click', () => vscode.postMessage({ type: 'openInEditor' }));

    const repoSelect = document.getElementById('repo-select');
    repoSelect?.addEventListener('change', event => {
      const select = event.target;
      if (select instanceof HTMLSelectElement) {
        vscode.postMessage({ type: 'selectRepo', root: select.value });
      }
    });

    const search = document.getElementById('search');
    const searchWrap = document.getElementById('search-wrap');
    const clearButton = document.getElementById('search-clear');
    search?.addEventListener('input', event => {
      const input = event.target;
      if (!(input instanceof HTMLInputElement)) return;
      state.query = input.value.trim();
      searchWrap?.classList.toggle('has-value', state.query.length > 0);
      applySearch();
    });
    search?.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        focusFirstMatch();
      } else if (event.key === 'Escape') {
        clearSearch();
      }
    });
    clearButton?.addEventListener('click', () => clearSearch());

    document.getElementById('rows')?.addEventListener('click', event => {
      const target = event.target instanceof Element ? event.target : null;
      if (target == null) return;
      const copy = target.closest('[data-copy]');
      if (copy != null) {
        event.stopPropagation();
        vscode.postMessage({ type: 'copySha', sha: copy.getAttribute('data-copy') });
        return;
      }
      const row = target.closest('.graph-row');
      if (row == null) return;
      selectRow(parseInt(row.getAttribute('data-index') || '0', 10));
      const index = parseInt(row.getAttribute('data-index') || '0', 10);
      const commit = state.data.rows[index];
      if (commit) vscode.postMessage({ type: 'openCommit', sha: commit.sha });
    });

    document.getElementById('rows')?.addEventListener('keydown', event => {
      const target = event.target instanceof Element ? event.target.closest('.graph-row') : null;
      if (target == null) return;
      const index = parseInt(target.getAttribute('data-index') || '0', 10);
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        const commit = state.data.rows[index];
        if (commit) vscode.postMessage({ type: 'openCommit', sha: commit.sha });
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const next = Math.max(0, Math.min(state.data.rows.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
        const nextRow = document.querySelector(`.graph-row[data-index="${next}"]`);
        if (nextRow instanceof HTMLElement) nextRow.focus();
      } else if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        const next = event.key === 'Home' ? 0 : state.data.rows.length - 1;
        const nextRow = document.querySelector(`.graph-row[data-index="${next}"]`);
        if (nextRow instanceof HTMLElement) nextRow.focus();
      }
    });

    updateMeta();
  }

  function clearSearch() {
    state.query = '';
    const search = document.getElementById('search');
    if (search instanceof HTMLInputElement) search.value = '';
    document.getElementById('search-wrap')?.classList.remove('has-value');
    applySearch();
  }

  function applySearch() {
    if (!state.data) return;
    const query = state.query.toLowerCase();
    state.firstMatch = -1;
    let matches = 0;

    document.querySelectorAll('.graph-row').forEach((element, index) => {
      const row = state.data.rows[index];
      if (row == null) return;
      const matched = query.length === 0 || haystack(row).includes(query);
      element.classList.toggle('dimmed', query.length > 0 && !matched);
      element.classList.toggle('search-match', query.length > 0 && matched);
      const subject = element.querySelector('.subject');
      if (subject != null) subject.innerHTML = highlightText(row.subject, state.query);
      if (matched && query.length > 0) {
        matches += 1;
        if (state.firstMatch === -1) state.firstMatch = index;
      }
    });

    const meta = document.getElementById('graph-meta');
    if (meta != null) {
      meta.textContent = query.length > 0 ? `${matches} 个匹配` : `共 ${state.data.rows.length} 个提交`;
    }
    if (query.length === 0) selectRow(state.selected ?? -1, false);
  }

  function focusFirstMatch() {
    if (state.firstMatch === -1) return;
    const row = document.querySelector(`.graph-row[data-index="${state.firstMatch}"]`);
    if (row instanceof HTMLElement) {
      row.focus();
      row.scrollIntoView({ block: 'center' });
      selectRow(state.firstMatch);
    }
  }

  function selectRow(index, scroll = true) {
    document.querySelectorAll('.graph-row.selected').forEach(element => element.classList.remove('selected'));
    if (index < 0) {
      state.selected = null;
      return;
    }
    const row = document.querySelector(`.graph-row[data-index="${index}"]`);
    if (row instanceof HTMLElement) {
      row.classList.add('selected');
      state.selected = index;
      if (scroll) row.scrollIntoView({ block: 'nearest' });
    }
  }

  function updateMeta() {
    if (!state.data) return;
    const meta = document.getElementById('graph-meta');
    if (meta != null) meta.textContent = `共 ${state.data.rows.length} 个提交`;
  }

  function renderError(message) {
    app.className = 'graph-empty';
    app.innerHTML = `<div class="empty-state">
      <span class="empty-icon">${icons.graph}</span>
      <h2>无法加载提交图</h2>
      <p>${escapeHtml(message || '请确认仓库仍然存在，并重试。')}</p>
      <button class="gl-btn" id="retry-btn">${icons.refresh}重试</button>
    </div>`;
    document.getElementById('retry-btn')?.addEventListener('click', () => vscode.postMessage({ type: 'refresh' }));
  }

  document.addEventListener(
    'error',
    event => {
      const target = event.target;
      if (target instanceof HTMLImageElement) target.style.display = 'none';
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
    }
  });

  vscode.postMessage({ type: 'ready' });
})();
