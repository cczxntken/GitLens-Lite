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
    sparkle:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M8 2.2 9.3 6.7 13.8 8 9.3 9.3 8 13.8 6.7 9.3 2.2 8 6.7 6.7 8 2.2Z"/></svg>',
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

  function aiStatusMeta(status) {
    switch (status) {
      case 'running':
        return { label: 'AI 合并中', className: 'running' };
      case 'waiting':
        return { label: '等待选择', className: 'caution' };
      case 'ready':
        return { label: '待提交', className: 'safe' };
      case 'committing':
        return { label: '提交中', className: 'running' };
      case 'error':
        return { label: '失败', className: 'error' };
      case 'cancelled':
        return { label: '已停止', className: 'muted' };
      default:
        return { label: '未知', className: 'muted' };
    }
  }

  function aiChoiceKindLabel(kind) {
    switch (kind) {
      case 'binary':
        return '非文本';
      case 'missing-side':
        return '单侧文件';
      case 'too-large':
        return '文件过大';
      case 'unreadable':
        return '无法解析';
      case 'ai-failed':
        return 'AI 失败';
      default:
        return '需选择';
    }
  }

  function aiStepRow(step) {
    const symbol = step.status === 'done' ? '✓' : step.status === 'running' ? '◌' : step.status === 'error' ? '!' : '·';
    return `<div class="ai-step ${escapeHtml(step.status)}">
      <span class="ai-step-dot">${symbol}</span>
      <div class="ai-step-main">
        <div class="ai-step-label">${escapeHtml(step.label)}</div>
        ${step.detail ? `<div class="ai-step-detail">${escapeHtml(step.detail)}</div>` : ''}
      </div>
    </div>`;
  }

  function aiChoiceRow(choice, data) {
    const selected = choice.selected;
    const selectedLabel = selected === 'ours' ? data.oursLabel : selected === 'theirs' ? data.theirsLabel : '';
    const reason = choice.aiError ? `${choice.reason}：${choice.aiError}` : choice.reason;
    return `<div class="ai-choice${selected ? ' selected' : ''}">
      <div class="ai-choice-main">
        <span class="ai-choice-badge">${escapeHtml(aiChoiceKindLabel(choice.kind))}</span>
        <span class="ai-choice-path">${fileLabel(choice.path)}</span>
        <span class="ai-choice-reason">${escapeHtml(reason)}</span>
      </div>
      <div class="ai-choice-actions">
        <button class="gl-btn${selected === 'ours' ? ' primary' : ''}" data-action="chooseAiConflict" data-path="${escapeHtml(choice.path)}" data-side="ours" ${choice.oursAvailable ? '' : 'disabled'}>使用 ${escapeHtml(data.oursLabel)}</button>
        <button class="gl-btn${selected === 'theirs' ? ' primary' : ''}" data-action="chooseAiConflict" data-path="${escapeHtml(choice.path)}" data-side="theirs" ${choice.theirsAvailable ? '' : 'disabled'}>使用 ${escapeHtml(data.theirsLabel)}</button>
        ${selectedLabel ? `<span class="ai-choice-selected">已选 ${escapeHtml(selectedLabel)}</span>` : ''}
      </div>
    </div>`;
  }

  function aiMergeHtml(data) {
    const ai = data.aiMerge;
    if (ai == null) return '';
    const meta = aiStatusMeta(ai.status);
    const waiting = ai.status === 'waiting';
    const ready = ai.status === 'ready';
    const running = ai.status === 'running';
    const committing = ai.status === 'committing';
    const stopped = ai.status === 'error' || ai.status === 'cancelled';
    const steps = (ai.steps || []).map(aiStepRow).join('');
    const choices = waiting && ai.choices && ai.choices.length
      ? `<div class="ai-choices">${ai.choices.map(choice => aiChoiceRow(choice, data)).join('')}</div>`
      : '';
    const allSelected = (ai.choices || []).every(choice => choice.selected != null);
    const source = ai.source || data.source || '合并分支';
    const target = ai.target || data.targetBranch || '当前分支';
    const progress = ai.totalText > 0
      ? `<span class="ai-progress">文本冲突 ${escapeHtml(String(ai.resolvedText))} / ${escapeHtml(String(ai.totalText))}</span>`
      : '';

    const actions = [];
    if (running) {
      actions.push('<button class="gl-btn danger" data-action="cancelAiMerge">停止 AI 合并</button>');
    } else if (committing) {
      actions.push('<span class="ai-hint">正在提交合并…</span>');
    } else if (waiting) {
      actions.push(
        `<button class="gl-btn primary" data-action="continueAiMerge" ${allSelected ? '' : 'disabled'}>${icon('sparkle')}继续 AI 合并</button>`,
      );
      actions.push('<button class="gl-btn danger" data-action="cancelAiMerge">停止 AI 合并</button>');
      if (!allSelected) actions.push('<span class="ai-hint">为每个文件选择版本后才能继续</span>');
    } else if (ready) {
      actions.push('<button class="gl-btn" data-action="regenerateAiMergeMessage">重新生成提交信息</button>');
      actions.push('<span class="ai-hint">确认下方提交信息后完成合并</span>');
    } else if (stopped) {
      actions.push(`<button class="gl-btn primary" data-action="aiResolveConflicts">${icon('sparkle')}重新开始 AI 解决</button>`);
    }

    return `<section class="ai-merge ${escapeHtml(ai.status)}">
      <div class="ai-merge-head">
        <div>
          <div class="ai-merge-title">
            <h2>AI 合并</h2>
            <span class="ai-badge ${meta.className}">${escapeHtml(meta.label)}</span>
            ${progress}
          </div>
          <p class="ai-merge-sub">将 ${escapeHtml(source)} 合并到 ${escapeHtml(target)} · ${escapeHtml(ai.message || '')}</p>
        </div>
      </div>
      <div class="ai-steps">${steps}</div>
      ${choices}
      ${ai.resolvedText > 0 ? `<div class="ai-merge-note">AI 已合并 ${escapeHtml(String(ai.resolvedText))} 个文本冲突文件，请检查变更内容后再提交。</div>` : ''}
      ${ai.commitMessageFallback ? `<div class="ai-merge-warning">${escapeHtml(ai.commitMessageError || 'AI 生成提交信息失败，已回退为 Git 默认合并信息。')}</div>` : ''}
      ${ai.error ? `<div class="ai-merge-error">${escapeHtml(ai.error)}</div>` : ''}
      ${actions.length ? `<div class="ai-merge-actions">${actions.join('')}</div>` : ''}
    </section>`;
  }

  function render(data) {
    settle();
    const target = data.targetBranch || '当前 HEAD';
    const source = data.source || '合并分支';
    const unresolved = data.conflicts.length;
    const resolved = data.resolvedCount;
    const total = data.total;
    const progress = total > 0 ? Math.round((resolved / total) * 100) : 100;
    const previous = payload;
    payload = data;
    const aiReady = data.aiMerge != null && data.aiMerge.status === 'ready';
    const showCommit = data.aiMerge == null || aiReady;
    const aiResolveButton = data.aiMerge == null && unresolved > 0
      ? `<button class="gl-btn primary" data-action="aiResolveConflicts">${icon('sparkle')}AI 解决冲突</button>`
      : '';
    const commitAction = aiReady ? 'commitAiMerge' : 'commitMerge';
    const commitTitle = aiReady ? 'AI 合并提交信息' : '合并提交信息';
    const commitBadge = aiReady ? 'AI 生成' : '自动生成';

    app.className = '';
    app.innerHTML = `<div class="conflict-app">
      <header class="conflict-head">
        <div class="title-row">
          <div>
            <p class="eyebrow">GitLens Lite · 合并冲突</p>
            <h1>${icon('conflict')}解决合并冲突</h1>
          </div>
          <div class="head-actions">
            ${aiResolveButton}
            <button class="gl-icon-btn" data-action="refresh" title="刷新" aria-label="刷新">${icon('refresh')}</button>
          </div>
        </div>
        <div class="merge-route">
          <span class="route-label">将</span>
          <span class="route-branch incoming">${escapeHtml(source)}</span>
          <span class="route-arrow">→</span>
          <span class="route-branch current">${escapeHtml(target)}</span>
        </div>
        <p class="conflict-hint">合并已暂停。可逐个手动处理冲突，或使用 AI 分析并精准合并；全部解决后生成合并提交。</p>
        ${
          unresolved > 0
            ? `<div class="progress-card">
                <div class="progress-line"><span>冲突处理进度</span><strong>${resolved} / ${total}</strong></div>
                <div class="progress-track"><span style="width:${progress}%"></span></div>
              </div>`
            : ''
        }
      </header>

      ${aiMergeHtml(data)}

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

      ${
        showCommit
          ? `<section class="commit-section">
              <div class="section-head">
                <h2>${commitTitle}</h2>
                <span class="count">${commitBadge}</span>
              </div>
              <pre class="commit-preview">${escapeHtml(data.proposedMessage)}</pre>
              <div class="commit-actions">
                <button class="gl-btn primary" data-action="${commitAction}" ${data.canCommit ? '' : 'disabled'}>
                  ${icon('check')}完成合并并提交
                </button>
                ${data.canCommit ? '' : '<span class="commit-hint">解决全部冲突后可提交</span>'}
              </div>
            </section>`
          : ''
      }

      <footer class="conflict-footer">
        <span>${escapeHtml(data.repoName)}</span>
        <button class="gl-btn danger" data-action="abortMerge">放弃合并</button>
      </footer>
    </div>`;

    // 解决冲突后行高变化较大，保持在顶部更容易看清进度；AI 状态更新时保留滚动位置。
    if (previous != null && previous.aiMerge != null && data.aiMerge != null && previous.targetBranch === data.targetBranch) {
      return;
    }
    window.scrollTo(0, 0);
  }

  function updateAiMerge(ai) {
    if (payload == null) return;
    payload.aiMerge = ai;
    if (ai == null) {
      render(payload);
      return;
    }
    const section = document.querySelector('.ai-merge');
    if (section == null) {
      render(payload);
      return;
    }
    section.outerHTML = aiMergeHtml(payload);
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
      const side = actionElement.getAttribute('data-side');
      if (action != null) {
        vscode.postMessage({ type: 'action', action, path: filePath || undefined, side: side || undefined });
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
    } else if (message.type === 'aiMergeState') {
      updateAiMerge(message.aiMerge);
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
