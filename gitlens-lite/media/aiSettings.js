(function () {
  const vscode = acquireVsCodeApi();
  const app = document.getElementById('app');
  let data = null;
  let generalDraft = null;
  let status = { kind: '', message: '' };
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
  };

  const reasoningOptions = [
    ['off', 'Off（关闭思考）', '完全关闭模型思考，直接输出（厂商不支持关闭时忽略该设置）'],
    ['none', 'None', '最低思考预算（部分厂商仍会思考）'],
    ['low', 'Low', '少量思考，适合简单任务'],
    ['medium', 'Medium', '平衡速度与质量'],
    ['high', 'High', '更深入的推理，适合复杂任务'],
    ['max', 'Max', '最大思考深度，延迟与费用最高'],
  ];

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

  function keyState(providerId) {
    return data.general.apiKeyStates[providerId] === true;
  }

  function statusHtml() {
    const visible = Boolean(status.message);
    const cls = visible && status.kind === 'error' ? 'error' : visible && status.kind === 'success' ? 'success' : '';
    return `<div id="settings-status" class="status ${cls}">${visible && status.kind === 'success' ? icon('check') : ''}${visible ? escapeHtml(status.message) : ''}</div>`;
  }

  function setStatus(kind, message) {
    status = { kind, message };
    const element = document.getElementById('settings-status');
    if (element == null) {
      if (message) render();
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
    const hasKey = keyState(provider.id);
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

  function render() {
    app.className = '';
    app.innerHTML = `<div class="settings-app">
      <header class="settings-head">
        <div class="title-row">
          <div>
            <p class="eyebrow">GitLens Lite · AI 设置</p>
            <h1>${icon('sparkle')}AI 提交信息</h1>
          </div>
          <button class="gl-icon-btn" data-action="close" title="关闭" aria-label="关闭">${icon('close')}</button>
        </div>
        <div class="settings-tabs" role="tablist">
          <button class="settings-tab active" role="tab" aria-selected="true">
            ${icon('sparkle')}AI 提交信息
          </button>
        </div>
        <p class="settings-sub">配置提交信息生成与 AI 合并共用的模型、密钥、格式与思考程度。</p>
      </header>

      <section class="security-note">
        <span class="security-icon">${icon('key')}</span>
        <div>
          <strong>API Key 不会写入 settings.json</strong>
          <p>密钥保存在 VS Code SecretStorage 中，由操作系统钥匙串（macOS Keychain / Windows Credential Manager / Linux libsecret）保护。设置页面只显示是否已保存，不会读取或回显密钥内容。</p>
        </div>
      </section>

      ${generalForm()}
      ${statusHtml()}
    </div>`;
  }

  function applyPayload(payload, message) {
    data = payload;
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
    status = message ? { kind: 'success', message } : { kind: '', message: '' };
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
    if (target.id === 'general-model-preset' && target instanceof HTMLSelectElement) {
      if (target.value) {
        generalDraft.models[generalDraft.provider] = target.value;
        const input = document.getElementById('general-model');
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
    }
  });

  app.addEventListener('click', event => {
    const target = event.target instanceof Element ? event.target : null;
    if (target == null) return;
    const actionElement = target.closest('[data-action]');
    if (actionElement == null) return;
    const action = actionElement.getAttribute('data-action');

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
      setStatus('', '正在保存…');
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
      setStatus('error', message.message || '保存失败。');
    } else if (message.type === 'error') {
      renderError(message.message);
    } else if (message.type === 'ping') {
      vscode.postMessage({ type: 'ready' });
    }
  });

  vscode.postMessage({ type: 'ready' });
})();
