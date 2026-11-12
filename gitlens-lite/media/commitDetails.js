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
    review:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M3.5 2.5h9v11h-9v-11Z"/><path d="M5.5 5.5h5M5.5 8h5M5.5 10.5h3"/></svg>',
    send:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M2.5 8 13.5 3 9.5 13 7.8 9.2 2.5 8Z"/><path d="m7.8 9.2 2.4-2.4"/></svg>',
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

  const markdown = window.GitLensMarkdown;
  const markdownRenderStates = new WeakMap();
  const markdownRenderInterval = 80;
  let markdownMissingReported = false;

  function markdownHtml(text) {
    if (markdown == null) {
      if (!markdownMissingReported) {
        console.error('GitLens Lite: Markdown 渲染器未加载，AI 结果将以纯文本显示。');
        markdownMissingReported = true;
      }
      return escapeHtml(text);
    }
    return markdown.render(text);
  }

  function scheduleMarkdownRender(element, text) {
    let state = markdownRenderStates.get(element);
    if (state == null) {
      state = { timer: 0, lastAt: 0, text: '' };
      markdownRenderStates.set(element, state);
    }
    state.text = text;
    if (state.timer !== 0) return;
    const wait = Math.max(0, markdownRenderInterval - (performance.now() - state.lastAt));
    state.timer = window.setTimeout(() => {
      state.timer = 0;
      if (!element.isConnected) return;
      state.lastAt = performance.now();
      if (markdown != null) markdown.renderInto(element, state.text, { streaming: true });
      else element.innerHTML = markdownHtml(state.text);
    }, wait);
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

  function isNearBottom(element, threshold = 32) {
    if (element == null) return true;
    return element.scrollHeight - element.scrollTop - element.clientHeight <= threshold;
  }

  function stickToBottom(element, stick) {
    if (stick && element != null) element.scrollTop = element.scrollHeight;
  }

  function restoreReasoningScroll(element, stick, previousTop) {
    if (element == null) return;
    element.scrollTop = stick ? element.scrollHeight : previousTop;
  }

  function reviewVerdictMeta(verdict) {
    const map = {
      pass: { label: '通过', className: 'safe' },
      changes: { label: '需修改', className: 'caution' },
      risky: { label: '高风险', className: 'risky' },
    };
    return map[verdict] || null;
  }

  function reviewBadge(review) {
    const status = review?.status || 'idle';
    if (status === 'running') return '<span class="analysis-badge running">评审中</span>';
    if (status === 'error') return '<span class="analysis-badge error">失败</span>';
    if (status === 'cancelled') return '<span class="analysis-badge muted">已取消</span>';
    if (status === 'done') {
      const verdict = reviewVerdictMeta(review.verdict);
      return verdict
        ? `<span class="analysis-badge ${verdict.className}">${verdict.label}</span>`
        : '<span class="analysis-badge done">已完成</span>';
    }
    return '<span class="analysis-badge muted">未评审</span>';
  }

  function reviewStepRow(step) {
    const symbol = step.status === 'done' ? '✓' : step.status === 'running' ? '◌' : step.status === 'error' ? '!' : '·';
    return `<div class="analysis-step ${escapeHtml(step.status)}">
      <span class="step-dot">${symbol}</span>
      <div class="step-main">
        <div class="step-label">${escapeHtml(step.label)}</div>
        ${step.detail ? `<div class="step-detail">${escapeHtml(step.detail)}</div>` : ''}
      </div>
    </div>`;
  }

  function reviewScope(data) {
    const parents = data.parents || [];
    if (parents.length === 0) return { base: '空树', note: '' };
    if (parents.length > 1) {
      return { base: `第一父提交 ${parents[0].slice(0, 7)}`, note: ' · 合并提交按第一父提交评审' };
    }
    return { base: `父提交 ${parents[0].slice(0, 7)}`, note: '' };
  }

  function qaBadge(turn) {
    if (turn.status === 'error') return '<span class="qa-badge error">失败</span>';
    if (turn.status === 'cancelled') return '<span class="qa-badge muted">已取消</span>';
    return '';
  }

  function qaTurnHtml(turn) {
    const running = turn.status === 'running';
    const answerHtml = turn.answer
      ? markdownHtml(turn.answer)
      : running
        ? '<span class="qa-waiting">正在回答…</span>'
        : '';
    return `<div class="qa-turn" data-turn="${escapeHtml(turn.id)}">
      <div class="qa-question"><span class="qa-mark">问</span><div class="qa-question-text">${escapeHtml(turn.question)}</div>${qaBadge(turn)}</div>
      <div class="qa-answer gl-markdown">${answerHtml}</div>
      ${turn.error ? `<div class="qa-error">${escapeHtml(turn.error)}</div>` : ''}
    </div>`;
  }

  function qaTurnsHtml(qa) {
    if (!qa || qa.length === 0) {
      return '<div class="qa-empty">基于本次结论继续提问，例如“这处改动会影响哪些调用方？”。</div>';
    }
    return qa.map(qaTurnHtml).join('');
  }

  function qaBlockHtml(scope, qa) {
    const turns = qa || [];
    const running = turns.some(turn => turn.status === 'running');
    return `<div class="review-qa" data-qa="${escapeHtml(scope)}">
      <div class="qa-head"><span class="qa-title">继续提问</span><span class="qa-hint">基于本次结论追问，Enter 发送</span></div>
      <div class="qa-turns" id="${escapeHtml(scope)}-qa-turns">${qaTurnsHtml(turns)}</div>
      <div class="qa-input-row">
        <input id="${escapeHtml(scope)}-question" class="qa-input" type="text" maxlength="2000" placeholder="根据结论提问…"${running ? ' disabled' : ''} />
        ${
          running
            ? `<button class="gl-btn danger" data-action="cancelQuestion" data-scope="${escapeHtml(scope)}">停止回答</button>`
            : `<button class="gl-btn primary" data-action="askQuestion" data-scope="${escapeHtml(scope)}">${icon('send')}提问</button>`
        }
      </div>
    </div>`;
  }

  function updateQa(scope, qa) {
    if (payload == null) return;
    if (scope === 'commitReview' && payload.codeReview != null) payload.codeReview.qa = qa;
    const block = document.querySelector(`[data-qa="${scope}"]`);
    if (block == null) return;
    block.outerHTML = qaBlockHtml(scope, qa);
  }

  function appendQaText(scope, turnId, text) {
    if (!text || payload == null || scope !== 'commitReview' || payload.codeReview == null) return;
    const turn = payload.codeReview.qa?.find(item => item.id === turnId);
    if (turn == null) return;
    turn.answer = (turn.answer || '') + text;
    const element = document.querySelector(`.qa-turn[data-turn="${turnId}"] .qa-answer`);
    if (element == null) return;
    scheduleMarkdownRender(element, turn.answer);
  }

  function reviewHtml(data, openOverride) {
    const review = data.codeReview;
    if (review == null) return '';
    const status = review.status || 'idle';
    const running = status === 'running';
    const steps =
      review.steps && review.steps.length
        ? review.steps.map(reviewStepRow).join('')
        : `<div class="analysis-empty">${status === 'idle' ? '点击“AI 评审”开始。' : '准备评审上下文…'}</div>`;
    const output = review.output || (running ? '等待模型输出…' : '尚未生成评审报告。');
    const outputHtml = review.output ? markdownHtml(review.output) : escapeHtml(output);
    const reasoning = review.reasoning || '';
    const open = openOverride != null ? openOverride : status !== 'idle';
    const scope = reviewScope(data);
    const meta = [];
    if (review.fileCount != null) meta.push(`${review.fileCount} 个文件`);
    if (review.model) meta.push(`${review.providerLabel || ''} / ${review.model}`);
    const metaText = meta.length ? ` · ${meta.map(escapeHtml).join(' · ')}` : '';

    return `<section class="gl-review commit-review">
      <div class="analysis-head">
        <div>
          <div class="analysis-title"><h2>AI 代码评审</h2>${reviewBadge(review)}</div>
          <p class="analysis-sub">评审 ${escapeHtml(data.shortSha)} 相对${escapeHtml(scope.base)}的改动${escapeHtml(scope.note)}${metaText}</p>
        </div>
        <div class="analysis-actions">
          <button class="gl-btn" data-action="openCodeReviewSettings">评审设置</button>
          ${
            running
              ? '<button class="gl-btn danger" data-action="cancelReview">取消评审</button>'
              : `<button class="gl-btn primary" data-action="reviewCommit">${icon('review')}${status === 'done' ? '重新评审' : 'AI 评审这次提交'}</button>`
          }
        </div>
      </div>
      <details class="analysis-output"${open ? ' open' : ''}>
        <summary>
          <span class="analysis-summary-label">评审过程与结果</span>
          ${reviewBadge(review)}
          <span class="analysis-chevron">▾</span>
        </summary>
        <div class="analysis-body">
          <div class="analysis-steps" id="review-steps">${steps}</div>
          <details class="analysis-reasoning" id="review-reasoning-box"${reasoning ? '' : ' hidden'}>
            <summary>模型思考过程</summary>
            <pre id="review-reasoning" class="analysis-reasoning-text">${escapeHtml(reasoning)}</pre>
          </details>
          <div class="analysis-result-head">评审报告</div>
          <div id="review-result" class="analysis-result gl-markdown"${review.output ? '' : ' data-placeholder="true"'}>${outputHtml}</div>
          ${review.error ? `<div class="analysis-error">${escapeHtml(review.error)}</div>` : ''}
          ${status === 'done' && review.output ? qaBlockHtml('commitReview', review.qa || []) : ''}
        </div>
      </details>
    </section>`;
  }

  function updateReview(review) {
    if (payload == null) return;
    const previous = payload.codeReview;
    const previousStatus = previous?.status || 'idle';
    payload.codeReview = review;
    const section = document.querySelector('.commit-review');
    if (section == null) {
      render(payload);
      return;
    }
    const details = section.querySelector('details.analysis-output');
    const reasoning = section.querySelector('#review-reasoning');
    const stick = isNearBottom(reasoning);
    const previousTop = reasoning?.scrollTop ?? 0;
    let open = details?.open;
    if (previousStatus === 'idle' && review.status === 'running') {
      open = true;
    }
    section.outerHTML = reviewHtml(payload, open);
    restoreReasoningScroll(document.getElementById('review-reasoning'), stick, previousTop);
  }

  function appendReviewText(text) {
    if (!text || payload == null || payload.codeReview == null) return;
    payload.codeReview.output = (payload.codeReview.output || '') + text;
    const element = document.getElementById('review-result');
    if (element == null) return;
    if (element.dataset.placeholder === 'true') {
      element.innerHTML = '';
      delete element.dataset.placeholder;
    }
    scheduleMarkdownRender(element, payload.codeReview.output);
  }

  function appendReviewReasoningText(text) {
    if (!text || payload == null || payload.codeReview == null) return;
    payload.codeReview.reasoning = (payload.codeReview.reasoning || '') + text;
    const element = document.getElementById('review-reasoning');
    if (element == null) return;
    const stick = isNearBottom(element);
    element.textContent += text;
    const box = document.getElementById('review-reasoning-box');
    if (box != null) box.removeAttribute('hidden');
    stickToBottom(element, stick);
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
          <button class="gl-btn" data-action="reviewCommit">${icon('review')}AI 评审</button>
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
      ${reviewHtml(data)}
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

  function sendQuestion(scope) {
    if (!scope) return;
    const input = document.getElementById(`${scope}-question`);
    if (!(input instanceof HTMLInputElement)) return;
    const question = input.value.trim();
    if (!question) {
      input.focus();
      return;
    }
    input.value = '';
    vscode.postMessage({ type: 'action', action: 'askQuestion', scope, question });
  }

  app.addEventListener('click', event => {
    const target = event.target instanceof Element ? event.target : null;
    if (target == null) return;

    const actionElement = target.closest('[data-action]');
    if (actionElement != null) {
      const action = actionElement.getAttribute('data-action');
      if (action === 'askQuestion') {
        sendQuestion(actionElement.getAttribute('data-scope'));
        return;
      }
      if (action === 'cancelQuestion') {
        vscode.postMessage({ type: 'action', action: 'cancelQuestion', scope: actionElement.getAttribute('data-scope') });
        return;
      }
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
    // 中文输入法按 Enter 确认候选词时不应触发发送。
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      const target = event.target;
      if (target instanceof HTMLInputElement && target.classList.contains('qa-input')) {
        event.preventDefault();
        sendQuestion(target.id.replace(/-question$/, ''));
        return;
      }
    }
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
    } else if (message.type === 'commitReviewState') {
      updateReview(message.review);
    } else if (message.type === 'commitReviewChunk') {
      appendReviewText(message.text);
    } else if (message.type === 'commitReviewReasoningChunk') {
      appendReviewReasoningText(message.text);
    } else if (message.type === 'qaState') {
      updateQa(message.scope, message.qa);
    } else if (message.type === 'qaChunk') {
      appendQaText(message.scope, message.turnId, message.text);
    } else if (message.type === 'error') {
      renderError(message.message);
    } else if (message.type === 'ping') {
      vscode.postMessage({ type: 'ready' });
    }
  });

  vscode.postMessage({ type: 'ready' });
})();
