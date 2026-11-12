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
    branch:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="4.5" cy="3.5" r="1.7"/><circle cx="4.5" cy="12.5" r="1.7"/><circle cx="11.5" cy="6" r="1.7"/><path d="M4.5 5.2v5.6M6.2 5.7c1.7 0 3.6-.2 4.1-2.1"/></svg>',
    checkout:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M9.5 2.5h2a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-2"/><path d="M7 5.2 9.8 8 7 10.8M9.5 8H3"/></svg>',
    merge:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="4.5" cy="3.5" r="1.6"/><circle cx="4.5" cy="12.5" r="1.6"/><circle cx="11.5" cy="8" r="1.6"/><path d="M4.5 5.1v5.8M6.1 8h3.8"/></svg>',
    rebase:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="3.5" cy="12.5" r="1.6"/><circle cx="12.5" cy="3.5" r="1.6"/><path d="M4.6 11.4 11.4 4.6"/><path d="M9.3 3.2h3.5v3.5"/></svg>',
    reset:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M13 8a5 5 0 1 1-1.5-3.5"/><path d="M13 3v3.5H9.5"/></svg>',
    edit:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="m3 13 1-3 6.5-6.5 2 2L6 12l-3 1Z"/><path d="m9.5 4.5 2 2"/></svg>',
    trash:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M3.5 4.5h9M6 4.5V3h4v1.5M5 6.5v6M8 6.5v6M11 6.5v6M4.5 4.5l.5 9h6l.5-9"/></svg>',
    copy:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="5.5" y="5.5" width="8" height="8" rx="1.2"/><path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2"/></svg>',
    external:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M9 3h4v4M13 3 7.5 8.5"/><path d="M12 9.5V12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h2.5"/></svg>',
    cloud:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M4.5 12.5h7a2.5 2.5 0 0 0 .4-5 4 4 0 0 0-7.7 1A2 2 0 0 0 4.5 12.5Z"/><path d="M8 6.5v4M6.5 9l1.5 1.5L9.5 9"/></svg>',
    pull:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M4.5 12.5h7a2.5 2.5 0 0 0 .4-5 4 4 0 0 0-7.7 1A2 2 0 0 0 4.5 12.5Z"/><path d="M8 6.5v4M6.5 9l1.5 1.5L9.5 9"/></svg>',
    push:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M4.5 12.5h7a2.5 2.5 0 0 0 .4-5 4 4 0 0 0-7.7 1A2 2 0 0 0 4.5 12.5Z"/><path d="M8 10.5v-4M6.5 8l1.5-1.5L9.5 8"/></svg>',
    refresh:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M13 8a5 5 0 1 1-1.5-3.5"/><path d="M13 3v3.5H9.5"/></svg>',
    commit:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="8" cy="8" r="2.6"/><path d="M1.5 8h3.9M10.6 8h3.9"/></svg>',
    sparkle:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M8 2.2 9.3 6.7 13.8 8 9.3 9.3 8 13.8 6.7 9.3 2.2 8 6.7 6.7 8 2.2Z"/></svg>',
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

  function avatarHtml(avatar, initials, size) {
    const image = avatar ? `<img src="${escapeHtml(avatar)}" alt="" loading="lazy" />` : '';
    return `<span class="avatar" style="width:${size}px;height:${size}px;font-size:${Math.round(size / 3)}px" aria-hidden="true">${image}${escapeHtml(initials)}</span>`;
  }

  function refsInlineHtml(refs, limit) {
    if (!refs || refs.length === 0) return '';
    const visible = refs.slice(0, limit);
    const extra = refs.length > limit ? `<span class="ref-more">+${refs.length - limit}</span>` : '';
    const pills = visible
      .map(ref =>
        ref.type === 'head'
          ? '<span class="ref-pill head compact" title="HEAD">HEAD</span>'
          : `<span class="ref-pill ${escapeHtml(ref.type)} compact" title="${escapeHtml(ref.name)}">${escapeHtml(ref.name)}</span>`,
      )
      .join('');
    return pills + extra;
  }

  function trackingText(data) {
    if (!data.tracking.hasUpstream) return '未设置上游分支';
    const arrow = data.tracking.ahead > 0 ? `↑${data.tracking.ahead}` : data.tracking.behind > 0 ? `↓${data.tracking.behind}` : '已同步';
    return `${data.upstream} · ${arrow}`;
  }

  const laneColors = [
    'var(--vscode-charts-blue, #58a6ff)',
    'var(--vscode-charts-purple, #a371f7)',
    'var(--vscode-charts-green, #3fb950)',
    'var(--vscode-charts-orange, #f0883e)',
    'var(--vscode-charts-yellow, #d29922)',
    'var(--vscode-charts-red, #f85149)',
    'var(--vscode-charts-cyan, #39c5cf)',
  ];

  function laneColor(index) {
    return laneColors[index % laneColors.length];
  }

  function commitGraphSvg(row, laneCount) {
    const laneWidth = 14;
    const height = 32;
    const total = Math.max(laneCount, row.lane + 1, 1);
    const width = total * laneWidth;
    const x = index => index * laneWidth + laneWidth / 2;
    const mid = height / 2;
    const parts = [];
    const path = (d, color) => parts.push(`<path d="${d}" fill="none" stroke-width="1.6" style="stroke:${color}" />`);

    for (let index = 0; index < total; index += 1) {
      const color = laneColor(index);
      const before = row.activeBefore[index] === true;
      const after = row.activeAfter[index] === true;
      if (index === row.lane) {
        if (before) path(`M ${x(index)} 0 L ${x(index)} ${mid}`, color);
        if (after) path(`M ${x(index)} ${mid} L ${x(index)} ${height}`, color);
      } else if (row.converges.includes(index)) {
        path(`M ${x(index)} 0 C ${x(index)} ${mid - 6}, ${x(row.lane)} ${mid - 6}, ${x(row.lane)} ${mid}`, color);
      } else if (row.branches.includes(index)) {
        path(`M ${x(row.lane)} ${mid} C ${x(row.lane)} ${mid + 6}, ${x(index)} ${height - 6}, ${x(index)} ${height}`, laneColor(row.lane));
      } else if (before && after) {
        path(`M ${x(index)} 0 L ${x(index)} ${height}`, color);
      } else if (before || after) {
        path(`M ${x(index)} 0 L ${x(index)} ${mid}`, color);
        path(`M ${x(index)} ${mid} L ${x(index)} ${height}`, color);
      }
    }

    parts.push(
      `<circle cx="${x(row.lane)}" cy="${mid}" r="3.2" style="fill:${laneColor(row.lane)};stroke:var(--vscode-editor-background, #1e1e1e)" stroke-width="1.2" />`,
    );
    return `<svg class="commit-graph" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true">${parts.join('')}</svg>`;
  }

  function commitRow(commit, graphRow, laneCount) {
    const graph = graphRow ? commitGraphSvg(graphRow, laneCount) : '<span class="commit-graph-empty"></span>';
    return `<div class="commit-row" role="button" tabindex="0" data-sha="${escapeHtml(commit.sha)}" title="${escapeHtml(`查看提交 ${commit.shortSha} · ${commit.subject}`)}">
      <span class="commit-graph-cell">${graph}</span>
      <span class="commit-message">
        ${refsInlineHtml(commit.refs, 3)}
        <span class="commit-subject">${escapeHtml(commit.subject)}</span>
      </span>
      <span class="commit-author" title="${escapeHtml(commit.author)}">${escapeHtml(commit.author)}</span>
      <span class="commit-sha mono">${escapeHtml(commit.shortSha)}</span>
      <span class="commit-date">${escapeHtml(commit.relative)}</span>
    </div>`;
  }


  function verdictMeta(verdict) {
    const map = {
      safe: { label: '安全', className: 'safe' },
      caution: { label: '需注意', className: 'caution' },
      risky: { label: '高风险', className: 'risky' },
    };
    return map[verdict] || null;
  }

  function analysisBadge(analysis) {
    const status = analysis?.status || 'idle';
    if (status === 'running') return '<span class="analysis-badge running">分析中</span>';
    if (status === 'error') return '<span class="analysis-badge error">失败</span>';
    if (status === 'cancelled') return '<span class="analysis-badge muted">已取消</span>';
    if (status === 'done') {
      const verdict = verdictMeta(analysis.verdict);
      return verdict
        ? `<span class="analysis-badge ${verdict.className}">${verdict.label}</span>`
        : '<span class="analysis-badge done">已完成</span>';
    }
    return '<span class="analysis-badge muted">未分析</span>';
  }

  function analysisStepRow(step) {
    const symbol = step.status === 'done' ? '✓' : step.status === 'running' ? '◌' : step.status === 'error' ? '!' : '·';
    return `<div class="analysis-step ${escapeHtml(step.status)}">
      <span class="step-dot">${symbol}</span>
      <div class="step-main">
        <div class="step-label">${escapeHtml(step.label)}</div>
        ${step.detail ? `<div class="step-detail">${escapeHtml(step.detail)}</div>` : ''}
      </div>
    </div>`;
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
      return '<div class="qa-empty">基于本次结论继续提问，例如“这个风险会影响哪些调用方？”。</div>';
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
    if (scope === 'analysis' && payload.analysis != null) payload.analysis.qa = qa;
    if (scope === 'codeReview' && payload.codeReview != null) payload.codeReview.qa = qa;
    const block = document.querySelector(`[data-qa="${scope}"]`);
    if (block == null) return;
    block.outerHTML = qaBlockHtml(scope, qa);
  }

  function appendQaText(scope, turnId, text) {
    if (!text || payload == null) return;
    const target = scope === 'analysis' ? payload.analysis : scope === 'codeReview' ? payload.codeReview : null;
    if (target == null || target.qa == null) return;
    const turn = target.qa.find(item => item.id === turnId);
    if (turn == null) return;
    turn.answer = (turn.answer || '') + text;
    const element = document.querySelector(`.qa-turn[data-turn="${turnId}"] .qa-answer`);
    if (element == null) return;
    scheduleMarkdownRender(element, turn.answer);
  }

  function analysisHtml(data, openOverride) {
    if (data.isCurrent || !data.current.exists) return '';
    const analysis = data.analysis || { status: 'idle', steps: [], output: '', reasoning: '' };
    const status = analysis.status || 'idle';
    const running = status === 'running';
    const steps = analysis.steps && analysis.steps.length
      ? analysis.steps.map(analysisStepRow).join('')
      : `<div class="analysis-empty">${status === 'idle' ? '点击“AI 分析合并可行性”开始。' : '准备分析上下文…'}</div>`;
    const output = analysis.output || (running ? '等待模型输出…' : '尚未生成分析。');
    const outputHtml = analysis.output ? markdownHtml(analysis.output) : escapeHtml(output);
    const reasoning = analysis.reasoning || '';
    const open = openOverride != null ? openOverride : status !== 'idle';
    // 合并分析方向与代码评审一致：当前分支（准备合并）→ 选中分支（目标）。
    const source = data.current.name || '当前分支';
    const target = data.name;

    return `<section class="merge-analysis">
      <div class="analysis-head">
        <div>
          <div class="analysis-title"><h2>AI 合并分析</h2>${analysisBadge(analysis)}</div>
          <p class="analysis-sub">审核将当前分支 ${escapeHtml(source)} 合并到目标分支 ${escapeHtml(target)} 的可行性${analysis.model ? ` · ${escapeHtml(analysis.providerLabel || '')} / ${escapeHtml(analysis.model)}` : ''}</p>
        </div>
        <div class="analysis-actions">
          <button class="gl-btn" data-action="openReviewSettings">分析设置</button>
          ${
            running
              ? '<button class="gl-btn danger" data-action="cancelAnalysis">取消分析</button>'
              : `<button class="gl-btn primary" data-action="analyzeMerge">${icon('sparkle')}${status === 'done' ? '重新分析' : 'AI 分析合并可行性'}</button>`
          }
        </div>
      </div>
      <details class="analysis-output"${open ? ' open' : ''}>
        <summary>
          <span class="analysis-summary-label">分析过程与结果</span>
          ${analysisBadge(analysis)}
          <span class="analysis-chevron">▾</span>
        </summary>
        <div class="analysis-body">
          <div class="analysis-steps" id="analysis-steps">${steps}</div>
          <details class="analysis-reasoning" id="analysis-reasoning-box"${reasoning ? '' : ' hidden'}>
            <summary>模型思考过程</summary>
            <pre id="analysis-reasoning" class="analysis-reasoning-text">${escapeHtml(reasoning)}</pre>
          </details>
          <div class="analysis-result-head">最终输出</div>
          <div id="analysis-result" class="analysis-result gl-markdown"${analysis.output ? '' : ' data-placeholder="true"'}>${outputHtml}</div>
          ${analysis.error ? `<div class="analysis-error">${escapeHtml(analysis.error)}</div>` : ''}
          ${status === 'done' && analysis.output ? qaBlockHtml('analysis', analysis.qa || []) : ''}
        </div>
      </details>
    </section>`;
  }

  function updateAnalysis(analysis) {
    if (payload == null) return;
    const previous = payload.analysis;
    const previousStatus = previous?.status || 'idle';
    payload.analysis = analysis;
    const section = document.querySelector('.merge-analysis');
    if (section == null) return;
    const details = section.querySelector('details.analysis-output');
    const reasoning = section.querySelector('#analysis-reasoning');
    const stick = isNearBottom(reasoning);
    const previousTop = reasoning?.scrollTop ?? 0;
    let open = details?.open;
    if (previousStatus === 'idle' && analysis.status === 'running') {
      open = true;
    }
    section.outerHTML = analysisHtml(payload, open);
    restoreReasoningScroll(document.getElementById('analysis-reasoning'), stick, previousTop);
  }

  function appendAnalysisText(text) {
    if (!text || payload == null) return;
    if (payload.analysis == null) payload.analysis = { status: 'running', steps: [], output: '', reasoning: '' };
    payload.analysis.output = (payload.analysis.output || '') + text;
    const element = document.getElementById('analysis-result');
    if (element == null) return;
    if (element.dataset.placeholder === 'true') {
      element.innerHTML = '';
      delete element.dataset.placeholder;
    }
    scheduleMarkdownRender(element, payload.analysis.output);
  }

  function appendReasoningText(text) {
    if (!text || payload == null) return;
    if (payload.analysis == null) payload.analysis = { status: 'running', steps: [], output: '', reasoning: '' };
    payload.analysis.reasoning = (payload.analysis.reasoning || '') + text;
    const element = document.getElementById('analysis-reasoning');
    if (element == null) return;
    const stick = isNearBottom(element);
    element.textContent += text;
    const box = document.getElementById('analysis-reasoning-box');
    if (box != null) box.removeAttribute('hidden');
    stickToBottom(element, stick);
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

  function codeReviewMeta(review) {
    const parts = [];
    if (review.fileCount != null) parts.push(`${review.fileCount} 个文件`);
    if (review.commitCount != null) parts.push(`${review.commitCount} 个提交`);
    if (review.model) parts.push(`${review.providerLabel || ''} / ${review.model}`);
    return parts.length ? ` · ${parts.map(escapeHtml).join(' · ')}` : '';
  }

  function codeReviewHtml(data, openOverride) {
    if (data.isCurrent || !data.current.exists) return '';
    const review = data.codeReview || { status: 'idle', steps: [], output: '', reasoning: '' };
    const status = review.status || 'idle';
    const running = status === 'running';
    const steps =
      review.steps && review.steps.length
        ? review.steps.map(analysisStepRow).join('')
        : `<div class="analysis-empty">${status === 'idle' ? '点击“AI 评审分支差异”开始。' : '准备评审上下文…'}</div>`;
    const output = review.output || (running ? '等待模型输出…' : '尚未生成评审报告。');
    const outputHtml = review.output ? markdownHtml(review.output) : escapeHtml(output);
    const reasoning = review.reasoning || '';
    const open = openOverride != null ? openOverride : status !== 'idle';
    // 评审方向：当前分支（准备合并）相对选中分支（目标）的改动。
    const source = data.current.name || '当前分支';
    const target = data.name;

    return `<section class="code-review">
      <div class="analysis-head">
        <div>
          <div class="analysis-title"><h2>AI 代码评审</h2>${reviewBadge(review)}</div>
          <p class="analysis-sub">评审当前分支 ${escapeHtml(source)} 相对目标分支 ${escapeHtml(target)} 的差异代码${codeReviewMeta(review)}</p>
        </div>
        <div class="analysis-actions">
          <button class="gl-btn" data-action="openCodeReviewSettings">评审设置</button>
          ${
            running
              ? '<button class="gl-btn danger" data-action="cancelReview">取消评审</button>'
              : `<button class="gl-btn primary" data-action="reviewCode">${icon('review')}${status === 'done' ? '重新评审' : 'AI 评审分支差异'}</button>`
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
          ${status === 'done' && review.output ? qaBlockHtml('codeReview', review.qa || []) : ''}
        </div>
      </details>
    </section>`;
  }

  function updateCodeReview(review) {
    if (payload == null) return;
    const previous = payload.codeReview;
    const previousStatus = previous?.status || 'idle';
    payload.codeReview = review;
    const section = document.querySelector('.code-review');
    if (section == null) return;
    const details = section.querySelector('details.analysis-output');
    const reasoning = section.querySelector('#review-reasoning');
    const stick = isNearBottom(reasoning);
    const previousTop = reasoning?.scrollTop ?? 0;
    let open = details?.open;
    if (previousStatus === 'idle' && review.status === 'running') {
      open = true;
    }
    section.outerHTML = codeReviewHtml(payload, open);
    restoreReasoningScroll(document.getElementById('review-reasoning'), stick, previousTop);
  }

  function appendReviewText(text) {
    if (!text || payload == null) return;
    if (payload.codeReview == null) payload.codeReview = { status: 'running', steps: [], output: '', reasoning: '' };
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
    if (!text || payload == null) return;
    if (payload.codeReview == null) payload.codeReview = { status: 'running', steps: [], output: '', reasoning: '' };
    payload.codeReview.reasoning = (payload.codeReview.reasoning || '') + text;
    const element = document.getElementById('review-reasoning');
    if (element == null) return;
    const stick = isNearBottom(element);
    element.textContent += text;
    const box = document.getElementById('review-reasoning-box');
    if (box != null) box.removeAttribute('hidden');
    stickToBottom(element, stick);
  }

  function summaryHtml(data) {
    const currentText = data.isCurrent
      ? '当前分支'
      : data.current.exists
        ? `领先 ${data.current.ahead} · 落后 ${data.current.behind}`
        : 'HEAD 分离';
    const currentSub = data.isCurrent
      ? '正在此分支上工作'
      : data.current.exists
        ? `当前：${data.current.name}${data.current.mergeBase ? ` · 共同祖先 ${data.current.mergeBase}` : ''}`
        : '当前没有检出本地分支';

    return `<section class="branch-summary">
      <div class="summary-card tip-card">
        <div class="summary-label">最新提交</div>
        <div class="tip-subject">${escapeHtml(data.tip.subject)}</div>
        <div class="tip-meta">
          ${avatarHtml(data.tip.authorAvatar, data.tip.authorInitials, 22)}
          <span>${escapeHtml(data.tip.author || '未知作者')}</span>
          <span class="dot">·</span><span>${escapeHtml(data.tip.relative)}</span>
          <span class="dot">·</span><span class="mono">${escapeHtml(data.shortSha)}</span>
        </div>
      </div>
      <div class="summary-card">
        <div class="summary-label">跟踪远程</div>
        <div class="summary-value">${escapeHtml(data.upstream || '—')}</div>
        <div class="summary-sub">${escapeHtml(trackingText(data))}</div>
      </div>
      <div class="summary-card">
        <div class="summary-label">相对当前分支</div>
        <div class="summary-value">${escapeHtml(currentText)}</div>
        <div class="summary-sub">${escapeHtml(currentSub)}</div>
      </div>
      <div class="summary-card">
        <div class="summary-label">提交总数</div>
        <div class="summary-value">${escapeHtml(String(data.totalCommits))}</div>
        <div class="summary-sub">已加载 ${escapeHtml(String(data.loadedCommits))} 条</div>
      </div>
    </section>`;
  }

  function actionsHtml(data) {
    const canCompare = data.current.exists && !data.isCurrent;
    const parts = [];
    if (!data.isCurrent) {
      parts.push(`<button class="gl-btn primary" data-action="checkout">${icon('checkout')}切换到此分支</button>`);
    }
    parts.push(`<button class="gl-btn" data-action="createBranch">${icon('branch')}创建新分支…</button>`);
    if (data.isCurrent && data.tracking.hasUpstream) {
      parts.push(`<button class="gl-btn" data-action="pull">${icon('pull')}拉取</button>`);
    }
    if (!data.isRemote && data.hasRemotes) {
      const label = data.tracking.hasUpstream ? '推送' : '推送并设置上游';
      parts.push(`<button class="gl-btn" data-action="push">${icon('push')}${label}</button>`);
    }
    if (canCompare) {
      parts.push(`<button class="gl-btn" data-action="merge">${icon('merge')}合并到当前分支</button>`);
      parts.push(`<button class="gl-btn" data-action="aiMerge" title="使用 AI 将 ${escapeHtml(data.name)} 合并到当前分支并处理冲突">${icon('sparkle')}AI 合并到当前分支</button>`);
      parts.push(`<button class="gl-btn" data-action="rebase">${icon('rebase')}变基当前分支</button>`);
      parts.push(`<button class="gl-btn danger" data-action="reset">${icon('reset')}重置当前分支…</button>`);
    }
    if (data.isCurrent && data.hasRemotes) {
      parts.push(`<button class="gl-btn" data-action="fetch">${icon('cloud')}获取远程更新</button>`);
    }
    if (!data.isRemote) {
      parts.push(`<button class="gl-btn" data-action="rename">${icon('edit')}重命名…</button>`);
      if (!data.isCurrent) {
        parts.push(`<button class="gl-btn danger" data-action="delete">${icon('trash')}删除…</button>`);
      }
    }
    parts.push(`<button class="gl-btn" data-action="copyName">${icon('copy')}复制分支名</button>`);
    parts.push(`<button class="gl-btn" data-action="copySha">${icon('copy')}复制哈希</button>`);
    if (data.hasRemote) {
      parts.push(`<button class="gl-btn" data-action="openRemote">${icon('external')}在浏览器打开</button>`);
    }
    return parts.join('');
  }

  function render(data) {
    const previousName = payload?.name;
    const scrollY = window.scrollY;
    settle();
    payload = data;
    document.body.dataset.placement = data.placement || 'panel';

    const detached = data.current.exists
      ? ''
      : '<div class="branch-notice">当前处于分离 HEAD 状态，合并、变基与重置需要先检出一个本地分支。</div>';
    const badges = [
      data.isCurrent ? '<span class="branch-badge current">当前分支</span>' : '',
      data.isRemote ? '<span class="branch-badge remote">远程分支</span>' : '<span class="branch-badge local">本地分支</span>',
      data.remoteName ? `<span class="branch-badge muted">远程 ${escapeHtml(data.remoteName)}</span>` : '',
      `<span class="branch-badge mono">${escapeHtml(data.shortSha)}</span>`,
    ]
      .filter(Boolean)
      .join('');
    const commits = data.commits.length
      ? data.commits
          .map((commit, index) => commitRow(commit, data.graph?.rows[index], data.graph?.laneCount ?? 1))
          .join('')
      : '<div class="empty-commits">该分支还没有提交。</div>';
    const more = data.hasMore
      ? `<div class="load-more"><button class="gl-btn" data-action="loadMore">加载更多提交（${escapeHtml(String(data.loadedCommits))} / ${escapeHtml(String(data.totalCommits))}）</button></div>`
      : '';
    const branchSub = data.isCurrent
      ? '当前工作分支'
      : data.tracking.hasUpstream
        ? `跟踪 ${data.upstream}`
        : '本地分支未设置上游';

    app.className = '';
    app.innerHTML = `<div class="branch-app">
      <header class="branch-head">
        <p class="eyebrow">GitLens Lite · 分支详情</p>
        <div class="title-row">
          <h1><span class="branch-icon">${icon('branch')}</span><span class="branch-name">${escapeHtml(data.name)}</span></h1>
          <div class="head-actions">
            <button class="gl-icon-btn" data-action="refresh" title="刷新" aria-label="刷新">${icon('refresh')}</button>
          </div>
        </div>
        <div class="branch-badges">${badges}</div>
        <div class="branch-sub">
          <span>${escapeHtml(branchSub)}</span>
          <span class="dot">·</span>
          <span class="mono">${escapeHtml(data.fullName)}</span>
        </div>
        ${detached}
        <div class="actions">${actionsHtml(data)}</div>
      </header>
      ${summaryHtml(data)}
      ${analysisHtml(data)}
      ${codeReviewHtml(data)}
      <section class="commit-history">
        <div class="section-head">
          <h2>提交记录</h2>
          <span class="count">已显示 ${escapeHtml(String(data.loadedCommits))} / ${escapeHtml(String(data.totalCommits))}</span>
        </div>
        <div class="commit-list">${commits}</div>
        ${more}
      </section>
      <section class="branch-meta">
        <div class="meta-grid">
          <div class="meta-item">
            <div class="label">分支全名</div>
            <div class="value mono">${escapeHtml(data.fullName)}</div>
          </div>
          <div class="meta-item">
            <div class="label">仓库</div>
            <div class="value">${escapeHtml(data.repoName)}</div>
          </div>
          <div class="meta-item">
            <div class="label">最新提交时间</div>
            <div class="value">${escapeHtml(data.tip.dateText || '未知')}</div>
          </div>
          <div class="meta-item">
            <div class="label">上游分支</div>
            <div class="value">${escapeHtml(data.upstream || '未设置')}</div>
          </div>
        </div>
      </section>
    </div>`;

    if (previousName === data.name) {
      window.requestAnimationFrame(() => window.scrollTo(0, scrollY));
    } else {
      window.scrollTo(0, 0);
    }
  }

  function renderError(message) {
    settle();
    app.className = 'graph-empty';
    app.innerHTML = `<div class="empty-state">
      <span class="empty-icon">${icon('branch')}</span>
      <h2>无法加载分支</h2>
      <p>${escapeHtml(message || '请确认分支仍然存在。')}</p>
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

    const link = target.closest('a[data-external]');
    if (link != null) {
      event.preventDefault();
      const url = link.getAttribute('href');
      if (url) vscode.postMessage({ type: 'action', action: 'openExternal', url });
      return;
    }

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
      if (action === 'copyName' || action === 'copySha') flash(actionElement);
      if (action != null) vscode.postMessage({ type: 'action', action });
      return;
    }

    const row = target.closest('[data-sha]');
    if (row != null) {
      vscode.postMessage({ type: 'action', action: 'openCommit', sha: row.getAttribute('data-sha') });
    }
  });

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
    const row = event.target instanceof Element ? event.target.closest('[data-sha]') : null;
    if (row == null) return;
    event.preventDefault();
    vscode.postMessage({ type: 'action', action: 'openCommit', sha: row.getAttribute('data-sha') });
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
    } else if (message.type === 'analysisState') {
      updateAnalysis(message.analysis);
    } else if (message.type === 'analysisChunk') {
      appendAnalysisText(message.text);
    } else if (message.type === 'analysisReasoningChunk') {
      appendReasoningText(message.text);
    } else if (message.type === 'codeReviewState') {
      updateCodeReview(message.codeReview);
    } else if (message.type === 'codeReviewChunk') {
      appendReviewText(message.text);
    } else if (message.type === 'codeReviewReasoningChunk') {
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
