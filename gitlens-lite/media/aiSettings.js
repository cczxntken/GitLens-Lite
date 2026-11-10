(function () {
  const vscode = acquireVsCodeApi();
  const app = document.getElementById('app');
  let data = null;
  let draft = null;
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

  function currentModel() {
    const provider = providerFor(draft.provider);
    return draft.models[draft.provider] || provider.defaultModel;
  }

  function saveStatus(kind, message) {
    status = { kind, message };
  }

  function setStatus(kind, message) {
    saveStatus(kind, message);
    const element = document.getElementById('status');
    if (element == null) return;
    element.className = `status ${kind === 'error' ? 'error' : kind === 'success' ? 'success' : ''}`.trim();
    element.innerHTML = `${kind === 'success' ? icon('check') : ''}${escapeHtml(message)}`;
  }

  function providerOptions() {
    return data.providers
      .map(provider => `<option value="${escapeHtml(provider.id)}"${provider.id === draft.provider ? ' selected' : ''}>${escapeHtml(provider.label)}</option>`)
      .join('');
  }

  function baseUrlField(provider) {
    if (provider.customBaseUrl) {
      return `<label class="field">
        <span class="field-label">Base URL</span>
        <input id="custom-base" class="text-input" type="url" spellcheck="false" autocomplete="off" placeholder="https://example.com/v1" value="${escapeHtml(draft.customBaseUrl)}" />
        <span class="field-hint">兼容 OpenAI 的 /chat/completions 地址，扩展会自动补全。</span>
      </label>`;
    }
    return `<div class="field">
      <span class="field-label">Base URL</span>
      <div class="readonly-value"><code>${escapeHtml(provider.baseUrl)}</code><span class="readonly-tag">固定</span></div>
      <span class="field-hint">该厂商使用固定的 OpenAI 兼容端点。</span>
    </div>`;
  }

  function apiKeyField(provider) {
    const hasKey = data.apiKeyStates[provider.id] === true;
    return `<div class="field">
      <span class="field-label">API Key ${hasKey ? '<span class="saved-badge">已保存</span>' : ''}</span>
      <div class="secret-row">
        <input id="api-key" class="text-input secret-input" type="password" spellcheck="false" autocomplete="off" placeholder="${hasKey ? '已保存，留空保持原值' : '输入 API Key'}" />
      </div>
      <span class="field-hint">密钥使用 VS Code SecretStorage 保存，由操作系统钥匙串保护，不写入 settings.json，也不会回传到设置页面。</span>
      ${
        hasKey
          ? `<label class="check-row"><input id="clear-key" type="checkbox"${draft.clearApiKey ? ' checked' : ''} /> 清除 ${escapeHtml(provider.label)} 已保存的密钥</label>`
          : ''
      }
    </div>`;
  }

  function render() {
    const provider = providerFor(draft.provider);
    const hasKey = data.apiKeyStates[provider.id] === true;
    const formatOptions = [
      ['conventional', 'Conventional Commits'],
      ['simple', '简洁：一行摘要'],
      ['detailed', '详细：摘要 + 分点正文'],
      ['custom', '自定义格式'],
    ]
      .map(([value, label]) => `<option value="${value}"${draft.format === value ? ' selected' : ''}>${label}</option>`)
      .join('');
    const languageOptions = [
      ['zh-CN', '简体中文'],
      ['en', 'English'],
    ]
      .map(([value, label]) => `<option value="${value}"${draft.language === value ? ' selected' : ''}>${label}</option>`)
      .join('');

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
        <p class="settings-sub">选择一个模型厂商，配置密钥与生成格式。点击 SCM “更改”标题栏的 AI 按钮即可根据已暂存内容生成提交信息。</p>
      </header>

      <section class="security-note">
        <span class="security-icon">${icon('key')}</span>
        <div>
          <strong>API Key 不会写入 settings.json</strong>
          <p>密钥保存在 VS Code SecretStorage 中，由操作系统钥匙串（macOS Keychain / Windows Credential Manager / Linux libsecret）保护。设置页面只显示是否已保存，不会读取或回显密钥内容。</p>
        </div>
      </section>

      <section class="settings-card">
        <div class="card-head"><h2>服务商</h2><span class="card-hint">OpenAI 兼容协议</span></div>
        <label class="field">
          <span class="field-label">AI 厂商</span>
          <select id="provider" class="select-input">${providerOptions()}</select>
          <span class="field-hint">${escapeHtml(provider.description)}${provider.apiKeyUrl ? ` · <button class="link-btn" data-action="openDocs" data-url="${escapeHtml(provider.apiKeyUrl)}">获取 API Key ${icon('external')}</button>` : ''}</span>
        </label>

        ${baseUrlField(provider)}

        <label class="field">
          <span class="field-label">模型</span>
          <input id="model" class="text-input" type="text" spellcheck="false" autocomplete="off" value="${escapeHtml(currentModel())}" placeholder="${escapeHtml(provider.defaultModel || '例如 gpt-4o-mini')}" />
          <span class="field-hint">模型名称可修改。默认值：<code>${escapeHtml(provider.defaultModel || '未设置')}</code></span>
        </label>

        ${apiKeyField(provider)}
      </section>

      <section class="settings-card">
        <div class="card-head"><h2>提交信息格式</h2></div>
        <label class="field">
          <span class="field-label">格式</span>
          <select id="format" class="select-input">${formatOptions}</select>
        </label>
        ${
          draft.format === 'custom'
            ? `<label class="field">
                <span class="field-label">自定义格式 / 提示词</span>
                <textarea id="custom-format" class="text-area" rows="5" spellcheck="false">${escapeHtml(draft.customFormat)}</textarea>
                <span class="field-hint">会作为生成要求发送给模型。例如约定 <code>type(scope): subject</code>、Jira 前缀或固定正文模板。</span>
              </label>`
            : ''
        }
        <label class="field">
          <span class="field-label">输出语言</span>
          <select id="language" class="select-input">${languageOptions}</select>
        </label>
      </section>

      <div id="status" class="status ${status.kind === 'error' ? 'error' : status.kind === 'success' ? 'success' : ''}">${status.kind === 'success' ? icon('check') : ''}${escapeHtml(status.message)}</div>

      <footer class="settings-footer">
        <span class="footer-note">${hasKey ? '当前厂商已配置密钥。' : '当前厂商尚未配置密钥，生成前需要保存 API Key。'}</span>
        <div class="footer-actions">
          <button class="gl-btn" data-action="close">取消</button>
          <button class="gl-btn primary" data-action="save">${icon('check')}保存设置</button>
        </div>
      </footer>
    </div>`;
  }

  function applyPayload(payload, message) {
    data = payload;
    draft = {
      provider: payload.settings.provider,
      models: { ...payload.settings.models },
      customBaseUrl: payload.settings.customBaseUrl,
      format: payload.settings.format,
      customFormat: payload.settings.customFormat,
      language: payload.settings.language,
      apiKey: '',
      clearApiKey: false,
    };
    saveStatus(message ? 'success' : '', message || '');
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

    if (target.id === 'provider') {
      draft.models[draft.provider] = document.getElementById('model')?.value?.trim() || draft.models[draft.provider];
      draft.provider = target.value;
      draft.apiKey = '';
      draft.clearApiKey = false;
      saveStatus('', '');
      render();
      return;
    }

    if (target.id === 'format') {
      draft.format = target.value;
      render();
      return;
    }

    if (target.id === 'language') {
      draft.language = target.value;
      return;
    }

    if (target.id === 'clear-key' && target instanceof HTMLInputElement) {
      draft.clearApiKey = target.checked;
    }
  });

  app.addEventListener('input', event => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLTextAreaElement)) return;
    if (target.id === 'model') {
      draft.models[draft.provider] = target.value;
    } else if (target.id === 'custom-base') {
      draft.customBaseUrl = target.value;
    } else if (target.id === 'custom-format') {
      draft.customFormat = target.value;
    } else if (target.id === 'api-key') {
      draft.apiKey = target.value;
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
    if (action === 'save') {
      const modelInput = document.getElementById('model');
      if (modelInput instanceof HTMLInputElement) {
        draft.models[draft.provider] = modelInput.value.trim() || providerFor(draft.provider).defaultModel;
      }
      const customBaseInput = document.getElementById('custom-base');
      if (customBaseInput instanceof HTMLInputElement) {
        draft.customBaseUrl = customBaseInput.value.trim();
      }
      const customFormatInput = document.getElementById('custom-format');
      if (customFormatInput instanceof HTMLTextAreaElement) {
        draft.customFormat = customFormatInput.value;
      }
      const apiKeyInput = document.getElementById('api-key');
      const apiKey = apiKeyInput instanceof HTMLInputElement ? apiKeyInput.value : draft.apiKey;
      setStatus('', '正在保存…');
      vscode.postMessage({
        type: 'action',
        action: 'save',
        settings: {
          provider: draft.provider,
          models: draft.models,
          customBaseUrl: draft.customBaseUrl,
          format: draft.format,
          customFormat: draft.customFormat,
          language: draft.language,
        },
        apiKey,
        clearApiKey: draft.clearApiKey,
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
