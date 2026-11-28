(function () {
  const vscode = acquireVsCodeApi();
  const app = document.getElementById('app');
  let data = null;
  let activeTab = 'general';
  let generalDraft = null;
  let reviewDraft = null;
  let codeReviewDraft = null;
  let status = { scope: '', kind: '', message: '' };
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
    sparkle:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M8 2.2 9.3 6.7 13.8 8 9.3 9.3 8 13.8 6.7 9.3 2.2 8 6.7 6.7 8 2.2Z"/></svg>',
    key:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="5.5" cy="10.5" r="2.5"/><path d="m7.3 8.7 5.2-5.2M10 6l2 2M8.7 7.3l2 2"/></svg>',
    check:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="m3.2 8.2 3 3 6.6-6.6"/></svg>',
    close:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="m4 4 8 8M12 4l-8 8"/></svg>',
    external:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M9 3h4v4M13 3 7.5 8.5"/><path d="M12 9.5V12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h2.5"/></svg>',
    review:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M3 3h10v10H3V3Z"/><path d="M5.5 6h5M5.5 8.5h5M5.5 11h3"/></svg>',
    code:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="m6 4-4 4 4 4M10 4l4 4-4 4"/></svg>',
  };

  const reasoningOptions = [
    ['off', 'Off（关闭思考）', '完全关闭模型思考，直接输出（厂商不支持关闭时忽略该设置）'],
    ['none', 'None', '最低思考预算（部分厂商仍会思考）'],
    ['low', 'Low', '少量思考，适合简单任务'],
    ['medium', 'Medium', '平衡速度与质量'],
    ['high', 'High', '更深入的推理，适合复杂审查'],
    ['max', 'Max', '最大思考深度，延迟与费用最高'],
  ];

  // 兜底必须按 id 查找：档位顺序会随新增档位变化，下标硬编码会错位
  function defaultEffortBy(id) {
    return reasoningOptions.find(item => item[0] === id) || reasoningOptions[reasoningOptions.length - 1];
  }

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

  function providerFor(id) {
    return data.providers.find(provider => provider.id === id) || data.providers[0];
  }

  function providerOptions(selected) {
    return data.providers
      .map(provider => `<option value="${escapeHtml(provider.id)}"${provider.id === selected ? ' selected' : ''}>${escapeHtml(provider.label)}</option>`)
      .join('');
  }

  function modelPresetsFor(provider) {
    return provider.modelPresets || [];
  }

  function presetOptionHtml(preset, matched) {
    const text = preset.label ? `${preset.label} · ${preset.id}` : preset.id;
    return `<option value="${escapeHtml(preset.id)}"${preset.id === matched ? ' selected' : ''}>${escapeHtml(text)}</option>`;
  }

  // 按 group 首次出现顺序归并：有 group 的渲染为 optgroup，无 group 的平铺
  function modelPresetOptions(provider, current) {
    const presets = modelPresetsFor(provider);
    const matched = presets.some(preset => preset.id === current) ? current : '';
    const groups = new Map();
    for (const preset of presets) {
      const key = preset.group || '';
      const bucket = groups.get(key);
      if (bucket == null) groups.set(key, [preset]);
      else bucket.push(preset);
    }
    const customOption = `<option value=""${matched === '' ? ' selected' : ''}>自定义（手动输入）</option>`;
    const body = Array.from(groups.entries())
      .map(([group, items]) => {
        const options = items.map(preset => presetOptionHtml(preset, matched)).join('');
        return group === '' ? options : `<optgroup label="${escapeHtml(group)}">${options}</optgroup>`;
      })
      .join('');
    return customOption + body;
  }

  // 没有预置目录的服务商（纯自定义）不渲染下拉，保持手动输入
  function modelPresetField(provider, selectId, current) {
    if (modelPresetsFor(provider).length === 0) return '';
    return `<label class="field">
          <span class="field-label">模型预设</span>
          <select id="${escapeHtml(selectId)}" class="select-input">${modelPresetOptions(provider, current)}</select>
          <span class="field-hint">从预置列表选择会填入下方模型输入框；也可直接改模型名，等价于「自定义」。</span>
        </label>`;
  }

  function syncModelPreset(selectId, value) {
    const select = document.getElementById(selectId);
    if (!(select instanceof HTMLSelectElement)) return;
    const matched = Array.prototype.some.call(select.options, option => option.value !== '' && option.value === value)
      ? value
      : '';
    select.value = matched;
  }

  function keyState(tab, providerId) {
    const states =
      tab === 'general'
        ? data.general.apiKeyStates
        : tab === 'review'
          ? data.review.apiKeyStates
          : data.codeReview.apiKeyStates;
    return states[providerId] === true;
  }

  function statusHtml() {
    const visible = status.message && status.scope === activeTab;
    const cls = visible && status.kind === 'error' ? 'error' : visible && status.kind === 'success' ? 'success' : '';
    return `<div id="settings-status" class="status ${cls}">${visible && status.kind === 'success' ? icon('check') : ''}${visible ? escapeHtml(status.message) : ''}</div>`;
  }

  function setStatus(scope, kind, message) {
    status = { scope, kind, message };
    const element = document.getElementById('settings-status');
    if (element == null) {
      if (message && scope === activeTab) render();
      return;
    }
    element.className = `status ${kind === 'error' ? 'error' : kind === 'success' ? 'success' : ''}`.trim();
    element.innerHTML = `${kind === 'success' ? icon('check') : ''}${escapeHtml(message)}`;
  }

  function generalBaseUrlField(provider) {
    if (provider.editableBaseUrl) {
      const value = generalDraft.baseUrls[provider.id] || provider.baseUrl || '';
      const hint = provider.baseUrlHint || '兼容 OpenAI 的 /chat/completions 地址，扩展会自动补全。';
      return `<label class="field">
        <span class="field-label">Base URL</span>
        <input id="general-base" class="text-input" type="url" spellcheck="false" autocomplete="off" placeholder="${escapeHtml(provider.baseUrl || 'https://example.com/v1')}" value="${escapeHtml(value)}" />
        <span class="field-hint">${escapeHtml(hint)}</span>
      </label>`;
    }
    return `<div class="field">
      <span class="field-label">Base URL</span>
      <div class="readonly-value"><code>${escapeHtml(provider.baseUrl)}</code><span class="readonly-tag">固定</span></div>
      <span class="field-hint">该厂商使用固定的 OpenAI 兼容端点。</span>
    </div>`;
  }

  function generalForm() {
    const provider = providerFor(generalDraft.provider);
    const hasKey = keyState('general', provider.id);
    const formatOptions = [
      ['conventional', 'Conventional Commits'],
      ['simple', '简洁：一行摘要'],
      ['detailed', '详细：摘要 + 分点正文'],
      ['custom', '自定义格式'],
    ]
      .map(([value, label]) => `<option value="${value}"${generalDraft.format === value ? ' selected' : ''}>${label}</option>`)
      .join('');
    const languageOptions = [
      ['zh-CN', '简体中文'],
      ['en', 'English'],
    ]
      .map(([value, label]) => `<option value="${value}"${generalDraft.language === value ? ' selected' : ''}>${label}</option>`)
      .join('');
    const effortOptions = reasoningOptions
      .map(([value, label]) => `<option value="${value}"${generalDraft.reasoningEffort === value ? ' selected' : ''}>${label}</option>`)
      .join('');
    const effort = reasoningOptions.find(item => item[0] === generalDraft.reasoningEffort) || defaultEffortBy('medium');

    return `<div class="settings-card">
        <div class="card-head"><h2>服务商</h2><span class="card-hint">OpenAI / Anthropic 协议</span></div>
        <label class="field">
          <span class="field-label">AI 厂商</span>
          <select id="general-provider" class="select-input">${providerOptions(generalDraft.provider)}</select>
          <span class="field-hint">${escapeHtml(provider.description)}${provider.apiKeyUrl ? ` · <button class="link-btn" data-action="openDocs" data-url="${escapeHtml(provider.apiKeyUrl)}">获取 API Key ${icon('external')}</button>` : ''}</span>
        </label>
        ${generalBaseUrlField(provider)}
        ${modelPresetField(provider, 'general-model-preset', generalDraft.models[generalDraft.provider] || provider.defaultModel)}
        <label class="field">
          <span class="field-label">模型</span>
          <input id="general-model" class="text-input" type="text" spellcheck="false" autocomplete="off" value="${escapeHtml(generalDraft.models[generalDraft.provider] || provider.defaultModel)}" placeholder="${escapeHtml(provider.modelPlaceholder || '例如 gpt-4o-mini')}" />
          <span class="field-hint">模型名称可修改。默认值：<code>${escapeHtml(provider.defaultModel || '未设置')}</code></span>
        </label>
        <div class="field">
          <span class="field-label">API Key ${hasKey ? '<span class="saved-badge">已保存</span>' : ''}</span>
          <input id="general-api-key" class="text-input secret-input" type="password" spellcheck="false" autocomplete="off" placeholder="${hasKey ? '已保存，留空保持原值' : '输入 API Key'}" />
          <span class="field-hint">密钥使用 VS Code SecretStorage 保存，由操作系统钥匙串保护，不写入 settings.json，也不会回传到设置页面。</span>
          ${hasKey ? `<label class="check-row"><input id="general-clear-key" type="checkbox"${generalDraft.clearApiKey ? ' checked' : ''} /> 清除 ${escapeHtml(provider.label)} 已保存的密钥</label>` : ''}
        </div>
        <label class="field">
          <span class="field-label">思考程度</span>
          <select id="general-reasoning" class="select-input">${effortOptions}</select>
          <span class="field-hint">${escapeHtml(effort[2])}。OpenAI 兼容厂商按 reasoning_effort / enable_thinking 传递；Anthropic 兼容厂商传递 thinking.budget_tokens；其余厂商写入提示词。Off 会关闭思考（厂商不支持关闭时忽略）。</span>
        </label>
      </div>

      <div class="settings-card">
        <div class="card-head"><h2>提交信息格式</h2></div>
        <label class="field">
          <span class="field-label">格式</span>
          <select id="general-format" class="select-input">${formatOptions}</select>
        </label>
        ${
          generalDraft.format === 'custom'
            ? `<label class="field">
                <span class="field-label">自定义格式 / 提示词</span>
                <textarea id="general-custom-format" class="text-area" rows="5" spellcheck="false">${escapeHtml(generalDraft.customFormat)}</textarea>
                <span class="field-hint">会作为生成要求发送给模型。例如约定 <code>type(scope): subject</code>、Jira 前缀或固定正文模板。</span>
              </label>`
            : ''
        }
        <label class="field">
          <span class="field-label">输出语言</span>
          <select id="general-language" class="select-input">${languageOptions}</select>
        </label>
      </div>

      <div class="panel-footer">
        <span class="footer-note">${hasKey ? '当前厂商已配置密钥。' : '当前厂商尚未配置密钥。'}</span>
        <button class="gl-btn primary" data-action="saveGeneral">${icon('check')}保存 AI 设置</button>
      </div>`;
  }

  function baseUrlField(provider, effectiveBaseUrls) {
    if (provider.editableBaseUrl) {
      const value = effectiveBaseUrls[provider.id] || provider.baseUrl || '';
      return `<div class="field">
        <span class="field-label">Base URL</span>
        <div class="readonly-value"><code>${escapeHtml(value || '未配置')}</code><span class="readonly-tag">AI 设置</span></div>
        <span class="field-hint">Base URL 在“AI 提交信息”标签页中配置。<button class="link-btn" data-action="switchTab" data-tab="general">去配置 ${icon('external')}</button></span>
      </div>`;
    }
    return `<div class="field">
      <span class="field-label">Base URL</span>
      <div class="readonly-value"><code>${escapeHtml(provider.baseUrl)}</code><span class="readonly-tag">固定</span></div>
    </div>`;
  }

  function reviewForm() {
    const provider = providerFor(reviewDraft.provider);
    const hasKey = keyState('review', provider.id);
    const languageOptions = [
      ['zh-CN', '简体中文'],
      ['en', 'English'],
    ]
      .map(([value, label]) => `<option value="${value}"${reviewDraft.language === value ? ' selected' : ''}>${label}</option>`)
      .join('');
    const effort = reasoningOptions.find(item => item[0] === reviewDraft.reasoningEffort) || defaultEffortBy('medium');
    const effortOptions = reasoningOptions
      .map(([value, label]) => `<option value="${value}"${reviewDraft.reasoningEffort === value ? ' selected' : ''}>${label}</option>`)
      .join('');

    return `<div class="settings-card">
        <div class="card-head"><h2>审核模型</h2><span class="card-hint">与提交信息模型可不同</span></div>
        <label class="field">
          <span class="field-label">AI 厂商</span>
          <select id="review-provider" class="select-input">${providerOptions(reviewDraft.provider)}</select>
          <span class="field-hint">${escapeHtml(provider.description)}${provider.apiKeyUrl ? ` · <button class="link-btn" data-action="openDocs" data-url="${escapeHtml(provider.apiKeyUrl)}">获取 API Key ${icon('external')}</button>` : ''}</span>
        </label>
        ${baseUrlField(provider, data.review.baseUrls)}
        ${modelPresetField(provider, 'review-model-preset', reviewDraft.models[reviewDraft.provider] || provider.defaultModel)}
        <label class="field">
          <span class="field-label">模型</span>
          <input id="review-model" class="text-input" type="text" spellcheck="false" autocomplete="off" value="${escapeHtml(reviewDraft.models[reviewDraft.provider] || provider.defaultModel)}" placeholder="${escapeHtml(provider.modelPlaceholder || '例如 gpt-4o-mini')}" />
          <span class="field-hint">用于合并可行性分析的模型。默认值：<code>${escapeHtml(provider.defaultModel || '未设置')}</code></span>
        </label>
        <div class="field">
          <span class="field-label">API Key</span>
          <div class="key-state-row">
            <span class="key-state ${hasKey ? 'configured' : 'missing'}">${hasKey ? '已配置' : '未配置'}</span>
            ${
              hasKey
                ? '<span class="field-hint">与提交信息生成共用该厂商的密钥，无需重复填写。</span>'
                : '<button class="gl-btn" data-action="switchTab" data-tab="general">去配置密钥</button>'
            }
          </div>
        </div>
        <label class="field">
          <span class="field-label">思考程度</span>
          <select id="review-reasoning" class="select-input">${effortOptions}</select>
          <span class="field-hint">${escapeHtml(effort[2])}。用于合并分析与 AI 合并，可与提交信息生成使用不同深度。Off 会关闭思考（厂商不支持关闭时忽略）。</span>
        </label>
      </div>

      <div class="settings-card">
        <div class="card-head"><h2>审核规范</h2><span class="card-hint">自定义提示词</span></div>
        <label class="field">
          <span class="field-label">自定义审核规范</span>
          <textarea id="review-rules" class="text-area rules-area" rows="12" spellcheck="false">${escapeHtml(reviewDraft.rules)}</textarea>
          <span class="field-hint">规范会随分支信息、提交列表、变更统计与潜在冲突一起发送给审核模型，并作为 AI 合并冲突解决的项目规则。建议保留明确的“结论：安全 / 需注意 / 高风险”输出约定。</span>
        </label>
        <label class="field">
          <span class="field-label">输出语言</span>
          <select id="review-language" class="select-input">${languageOptions}</select>
        </label>
      </div>

      <div class="panel-footer">
        <span class="footer-note">${hasKey ? '审核模型密钥已配置。' : '审核模型尚未配置密钥。'}</span>
        <button class="gl-btn primary" data-action="saveReview">${icon('check')}保存分析设置</button>
      </div>`;
  }

  function codeReviewForm() {
    const provider = providerFor(codeReviewDraft.provider);
    const hasKey = keyState('codeReview', provider.id);
    const languageOptions = [
      ['zh-CN', '简体中文'],
      ['en', 'English'],
    ]
      .map(([value, label]) => `<option value="${value}"${codeReviewDraft.language === value ? ' selected' : ''}>${label}</option>`)
      .join('');
    const effort = reasoningOptions.find(item => item[0] === codeReviewDraft.reasoningEffort) || defaultEffortBy('high');
    const effortOptions = reasoningOptions
      .map(([value, label]) => `<option value="${value}"${codeReviewDraft.reasoningEffort === value ? ' selected' : ''}>${label}</option>`)
      .join('');

    return `<div class="settings-card">
        <div class="card-head"><h2>评审模型</h2><span class="card-hint">与提交信息、合并分析相互独立</span></div>
        <label class="field">
          <span class="field-label">AI 厂商</span>
          <select id="codeReview-provider" class="select-input">${providerOptions(codeReviewDraft.provider)}</select>
          <span class="field-hint">${escapeHtml(provider.description)}${provider.apiKeyUrl ? ` · <button class="link-btn" data-action="openDocs" data-url="${escapeHtml(provider.apiKeyUrl)}">获取 API Key ${icon('external')}</button>` : ''}</span>
        </label>
        ${baseUrlField(provider, data.codeReview.baseUrls)}
        ${modelPresetField(provider, 'codeReview-model-preset', codeReviewDraft.models[codeReviewDraft.provider] || provider.defaultModel)}
        <label class="field">
          <span class="field-label">模型</span>
          <input id="codeReview-model" class="text-input" type="text" spellcheck="false" autocomplete="off" value="${escapeHtml(codeReviewDraft.models[codeReviewDraft.provider] || provider.defaultModel)}" placeholder="${escapeHtml(provider.modelPlaceholder || '例如 gpt-4o-mini')}" />
          <span class="field-hint">用于分支差异代码评审的模型。默认值：<code>${escapeHtml(provider.defaultModel || '未设置')}</code></span>
        </label>
        <div class="field">
          <span class="field-label">API Key</span>
          <div class="key-state-row">
            <span class="key-state ${hasKey ? 'configured' : 'missing'}">${hasKey ? '已配置' : '未配置'}</span>
            ${
              hasKey
                ? '<span class="field-hint">与提交信息生成、合并分析共用该厂商的密钥，无需重复填写。</span>'
                : '<button class="gl-btn" data-action="switchTab" data-tab="general">去配置密钥</button>'
            }
          </div>
        </div>
        <label class="field">
          <span class="field-label">思考程度</span>
          <select id="codeReview-reasoning" class="select-input">${effortOptions}</select>
          <span class="field-hint">${escapeHtml(effort[2])}。仅用于代码评审，可与提交信息、合并分析使用不同深度。Off 会关闭思考（厂商不支持关闭时忽略）。</span>
        </label>
      </div>

      <div class="settings-card">
        <div class="card-head"><h2>评审规则与提示词</h2><span class="card-hint">随差异代码一起发送</span></div>
        <label class="field">
          <span class="field-label">评审规则</span>
          <textarea id="codeReview-rules" class="text-area rules-area" rows="8" spellcheck="false">${escapeHtml(codeReviewDraft.rules)}</textarea>
          <span class="field-hint">逐项检查要求，会与分支差异、变更文件列表、提交记录一起发送给评审模型。留空则只使用默认通用要求。</span>
        </label>
        <label class="field">
          <span class="field-label">自定义提示词</span>
          <textarea id="codeReview-prompt" class="text-area prompt-area" rows="7" spellcheck="false">${escapeHtml(codeReviewDraft.prompt)}</textarea>
          <span class="field-hint">输出格式与额外要求。建议保留“结论：通过 | 需修改 | 高风险”这一行，用于分支详情面板的结论徽标。</span>
        </label>
        <label class="field">
          <span class="field-label">输出语言</span>
          <select id="codeReview-language" class="select-input">${languageOptions}</select>
        </label>
      </div>

      <div class="panel-footer">
        <span class="footer-note">${hasKey ? '评审模型密钥已配置。' : '评审模型尚未配置密钥。'}</span>
        <button class="gl-btn primary" data-action="saveCodeReview">${icon('check')}保存评审设置</button>
      </div>`;
  }

  function render() {
    const generalActive = activeTab === 'general';
    const reviewActive = activeTab === 'review';
    const codeReviewActive = activeTab === 'codeReview';
    const provider = providerFor(generalDraft.provider);
    const reviewProvider = providerFor(reviewDraft.provider);
    const codeReviewProvider = providerFor(codeReviewDraft.provider);
    const title = generalActive
      ? icon('sparkle') + 'AI 提交信息'
      : reviewActive
        ? icon('review') + 'AI 合并分析与合并'
        : icon('code') + 'AI 代码评审';
    const sub = generalActive
      ? '配置提交信息生成模型、密钥、格式与思考程度。'
      : reviewActive
        ? '配置合并可行性审核模型与审核规范；密钥沿用 AI 设置中对应厂商的配置。'
        : '配置分支差异代码评审的模型、思考程度、评审规则与提示词；密钥沿用 AI 设置中对应厂商的配置。';
    app.className = '';
    app.innerHTML = `<div class="settings-app">
      <header class="settings-head">
        <div class="title-row">
          <div>
            <p class="eyebrow">GitLens Lite · AI 设置</p>
            <h1>${title}</h1>
          </div>
          <button class="gl-icon-btn" data-action="close" title="关闭" aria-label="关闭">${icon('close')}</button>
        </div>
        <div class="settings-tabs" role="tablist">
          <button class="settings-tab${generalActive ? ' active' : ''}" role="tab" aria-selected="${generalActive}" data-action="switchTab" data-tab="general">
            ${icon('sparkle')}AI 提交信息
          </button>
          <button class="settings-tab${reviewActive ? ' active' : ''}" role="tab" aria-selected="${reviewActive}" data-action="switchTab" data-tab="review">
            ${icon('review')}合并分析
          </button>
          <button class="settings-tab${codeReviewActive ? ' active' : ''}" role="tab" aria-selected="${codeReviewActive}" data-action="switchTab" data-tab="codeReview">
            ${icon('code')}代码评审
          </button>
        </div>
        <p class="settings-sub">${sub}</p>
      </header>

      ${
        generalActive
          ? `<section class="security-note">
              <span class="security-icon">${icon('key')}</span>
              <div>
                <strong>API Key 不会写入 settings.json</strong>
                <p>密钥保存在 VS Code SecretStorage 中，由操作系统钥匙串（macOS Keychain / Windows Credential Manager / Linux libsecret）保护。设置页面只显示是否已保存，不会读取或回显密钥内容。</p>
              </div>
            </section>`
          : `<section class="security-note">
              <span class="security-icon">${icon('key')}</span>
              <div>
                <strong>使用统一的 API Key</strong>
                <p>${reviewActive ? '审核模型' : '评审模型'}与提交信息生成共用 SecretStorage 中对应厂商的密钥。切换到其他厂商时，请先在“AI 提交信息”标签页配置该厂商密钥。当前厂商：${escapeHtml(provider.label)} / ${reviewActive ? '审核' : '评审'}厂商：${escapeHtml(reviewActive ? reviewProvider.label : codeReviewProvider.label)}。</p>
              </div>
            </section>`
      }

      ${generalActive ? generalForm() : reviewActive ? reviewForm() : codeReviewForm()}
      ${statusHtml()}
    </div>`;
  }

  function applyPayload(payload, message) {
    data = payload;
    activeTab =
      payload.activeTab === 'review' ? 'review' : payload.activeTab === 'codeReview' ? 'codeReview' : 'general';
    generalDraft = {
      provider: payload.general.settings.provider,
      models: { ...payload.general.settings.models },
      baseUrls: { ...payload.general.settings.baseUrls },
      format: payload.general.settings.format,
      customFormat: payload.general.settings.customFormat,
      language: payload.general.settings.language,
      reasoningEffort: payload.general.settings.reasoningEffort,
      apiKey: '',
      clearApiKey: false,
    };
    reviewDraft = {
      provider: payload.review.settings.provider,
      models: { ...payload.review.settings.models },
      rules: payload.review.settings.rules,
      language: payload.review.settings.language,
      reasoningEffort: payload.review.settings.reasoningEffort,
    };
    codeReviewDraft = {
      provider: payload.codeReview.settings.provider,
      models: { ...payload.codeReview.settings.models },
      rules: payload.codeReview.settings.rules,
      prompt: payload.codeReview.settings.prompt,
      language: payload.codeReview.settings.language,
      reasoningEffort: payload.codeReview.settings.reasoningEffort,
    };
    status = message ? { scope: activeTab, kind: 'success', message } : { scope: '', kind: '', message: '' };
    render();
  }

  function renderError(message) {
    settle();
    app.className = 'graph-empty';
    app.innerHTML = `<div class="empty-state">
      <span class="empty-icon">${icon('sparkle')}</span>
      <h2>无法加载 AI 设置</h2>
      <p>${escapeHtml(message || '请稍后重试。')}</p>
      <button class="gl-btn" data-action="refresh">刷新</button>
    </div>`;
  }

  function switchTab(tab) {
    if (tab !== 'general' && tab !== 'review' && tab !== 'codeReview') return;
    activeTab = tab;
    status = { scope: '', kind: '', message: '' };
    vscode.postMessage({ type: 'action', action: 'switchTab', tab });
    render();
  }

  app.addEventListener('change', event => {
    const target = event.target;
    if (!(target instanceof HTMLSelectElement) && !(target instanceof HTMLInputElement)) return;

    if (target.id === 'general-provider') {
      generalDraft.models[generalDraft.provider] = document.getElementById('general-model')?.value?.trim() || generalDraft.models[generalDraft.provider];
      generalDraft.provider = target.value;
      generalDraft.apiKey = '';
      generalDraft.clearApiKey = false;
      render();
      return;
    }
    if (target.id === 'review-provider') {
      reviewDraft.models[reviewDraft.provider] = document.getElementById('review-model')?.value?.trim() || reviewDraft.models[reviewDraft.provider];
      reviewDraft.provider = target.value;
      render();
      return;
    }
    if (target.id === 'codeReview-provider') {
      codeReviewDraft.models[codeReviewDraft.provider] =
        document.getElementById('codeReview-model')?.value?.trim() || codeReviewDraft.models[codeReviewDraft.provider];
      codeReviewDraft.provider = target.value;
      render();
      return;
    }
    if (target.id === 'general-model-preset' && target instanceof HTMLSelectElement) {
      // 只回填模型输入框，不整体重渲染，避免打断正在编辑的字段
      if (target.value) {
        generalDraft.models[generalDraft.provider] = target.value;
        const input = document.getElementById('general-model');
        if (input instanceof HTMLInputElement) input.value = target.value;
      }
      return;
    }
    if (target.id === 'review-model-preset' && target instanceof HTMLSelectElement) {
      if (target.value) {
        reviewDraft.models[reviewDraft.provider] = target.value;
        const input = document.getElementById('review-model');
        if (input instanceof HTMLInputElement) input.value = target.value;
      }
      return;
    }
    if (target.id === 'codeReview-model-preset' && target instanceof HTMLSelectElement) {
      if (target.value) {
        codeReviewDraft.models[codeReviewDraft.provider] = target.value;
        const input = document.getElementById('codeReview-model');
        if (input instanceof HTMLInputElement) input.value = target.value;
      }
      return;
    }
    if (target.id === 'general-format') {
      generalDraft.format = target.value;
      render();
      return;
    }
    if (target.id === 'general-language') {
      generalDraft.language = target.value;
      return;
    }
    if (target.id === 'general-reasoning') {
      generalDraft.reasoningEffort = target.value;
      return;
    }
    if (target.id === 'review-language') {
      reviewDraft.language = target.value;
      return;
    }
    if (target.id === 'review-reasoning') {
      reviewDraft.reasoningEffort = target.value;
      return;
    }
    if (target.id === 'codeReview-language') {
      codeReviewDraft.language = target.value;
      return;
    }
    if (target.id === 'codeReview-reasoning') {
      codeReviewDraft.reasoningEffort = target.value;
      return;
    }
    if (target.id === 'general-clear-key' && target instanceof HTMLInputElement) {
      generalDraft.clearApiKey = target.checked;
    }
  });

  app.addEventListener('input', event => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLTextAreaElement)) return;
    if (target.id === 'general-model') {
      generalDraft.models[generalDraft.provider] = target.value;
      syncModelPreset('general-model-preset', target.value);
    } else if (target.id === 'general-base') {
      generalDraft.baseUrls[generalDraft.provider] = target.value;
    } else if (target.id === 'general-custom-format') {
      generalDraft.customFormat = target.value;
    } else if (target.id === 'general-api-key') {
      generalDraft.apiKey = target.value;
    } else if (target.id === 'review-model') {
      reviewDraft.models[reviewDraft.provider] = target.value;
      syncModelPreset('review-model-preset', target.value);
    } else if (target.id === 'review-rules') {
      reviewDraft.rules = target.value;
    } else if (target.id === 'codeReview-model') {
      codeReviewDraft.models[codeReviewDraft.provider] = target.value;
      syncModelPreset('codeReview-model-preset', target.value);
    } else if (target.id === 'codeReview-rules') {
      codeReviewDraft.rules = target.value;
    } else if (target.id === 'codeReview-prompt') {
      codeReviewDraft.prompt = target.value;
    }
  });

  app.addEventListener('click', event => {
    const target = event.target instanceof Element ? event.target : null;
    if (target == null) return;
    const actionElement = target.closest('[data-action]');
    if (actionElement == null) return;
    const action = actionElement.getAttribute('data-action');

    if (action === 'switchTab') {
      switchTab(actionElement.getAttribute('data-tab'));
      return;
    }
    if (action === 'close') {
      vscode.postMessage({ type: 'action', action: 'close' });
      return;
    }
    if (action === 'refresh') {
      vscode.postMessage({ type: 'action', action: 'refresh' });
      return;
    }
    if (action === 'openDocs') {
      const url = actionElement.getAttribute('data-url');
      if (url) vscode.postMessage({ type: 'action', action: 'openDocs', url });
      return;
    }
    if (action === 'saveGeneral') {
      const modelInput = document.getElementById('general-model');
      if (modelInput instanceof HTMLInputElement) {
        generalDraft.models[generalDraft.provider] = modelInput.value.trim() || providerFor(generalDraft.provider).defaultModel;
      }
      const baseInput = document.getElementById('general-base');
      if (baseInput instanceof HTMLInputElement) {
        generalDraft.baseUrls[generalDraft.provider] = baseInput.value.trim();
      }
      const customFormatInput = document.getElementById('general-custom-format');
      if (customFormatInput instanceof HTMLTextAreaElement) {
        generalDraft.customFormat = customFormatInput.value;
      }
      const apiKeyInput = document.getElementById('general-api-key');
      const apiKey = apiKeyInput instanceof HTMLInputElement ? apiKeyInput.value : generalDraft.apiKey;
      setStatus('general', '', '正在保存…');
      vscode.postMessage({
        type: 'action',
        action: 'saveGeneral',
        settings: {
          provider: generalDraft.provider,
          models: generalDraft.models,
          baseUrls: generalDraft.baseUrls,
          format: generalDraft.format,
          customFormat: generalDraft.customFormat,
          language: generalDraft.language,
          reasoningEffort: generalDraft.reasoningEffort,
        },
        apiKey,
        clearApiKey: generalDraft.clearApiKey,
      });
      return;
    }
    if (action === 'saveCodeReview') {
      const modelInput = document.getElementById('codeReview-model');
      if (modelInput instanceof HTMLInputElement) {
        codeReviewDraft.models[codeReviewDraft.provider] =
          modelInput.value.trim() || providerFor(codeReviewDraft.provider).defaultModel;
      }
      const rulesInput = document.getElementById('codeReview-rules');
      if (rulesInput instanceof HTMLTextAreaElement) {
        codeReviewDraft.rules = rulesInput.value;
      }
      const promptInput = document.getElementById('codeReview-prompt');
      if (promptInput instanceof HTMLTextAreaElement) {
        codeReviewDraft.prompt = promptInput.value;
      }
      setStatus('codeReview', '', '正在保存…');
      vscode.postMessage({
        type: 'action',
        action: 'saveCodeReview',
        settings: {
          provider: codeReviewDraft.provider,
          models: codeReviewDraft.models,
          rules: codeReviewDraft.rules,
          prompt: codeReviewDraft.prompt,
          language: codeReviewDraft.language,
          reasoningEffort: codeReviewDraft.reasoningEffort,
        },
      });
      return;
    }
    if (action === 'saveReview') {
      const modelInput = document.getElementById('review-model');
      if (modelInput instanceof HTMLInputElement) {
        reviewDraft.models[reviewDraft.provider] = modelInput.value.trim() || providerFor(reviewDraft.provider).defaultModel;
      }
      const rulesInput = document.getElementById('review-rules');
      if (rulesInput instanceof HTMLTextAreaElement) {
        reviewDraft.rules = rulesInput.value;
      }
      setStatus('review', '', '正在保存…');
      vscode.postMessage({
        type: 'action',
        action: 'saveReview',
        settings: {
          provider: reviewDraft.provider,
          models: reviewDraft.models,
          rules: reviewDraft.rules,
          language: reviewDraft.language,
          reasoningEffort: reviewDraft.reasoningEffort,
        },
      });
    }
  });

  window.addEventListener('message', event => {
    const message = event.data;
    if (message == null) return;
    if (message.type === 'render') {
      settle();
      applyPayload(message.payload);
    } else if (message.type === 'saved') {
      settle();
      applyPayload(message.payload, message.message || '设置已保存。');
    } else if (message.type === 'saveResult' && message.ok === false) {
      setStatus(activeTab, 'error', message.message || '保存失败。');
    } else if (message.type === 'error') {
      renderError(message.message);
    } else if (message.type === 'ping') {
      vscode.postMessage({ type: 'ready' });
    }
  });

  vscode.postMessage({ type: 'ready' });
})();
