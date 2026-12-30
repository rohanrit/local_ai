(function () {
  const vscode = acquireVsCodeApi();
  const el = {
    agentStatusPill: document.getElementById('agentStatusPill'),
    projectText: document.getElementById('projectText'),
    modelPanel: document.getElementById('modelPanel'),
    modelPanelHeader: document.getElementById('modelPanelHeader'),
    modelPanelChevron: document.getElementById('modelPanelChevron'),
    modelSelect: document.getElementById('modelSelect'),
    loadModelBtn: document.getElementById('loadModelBtn'),
    refreshModelsBtn: document.getElementById('refreshModelsBtn'),
    configureModeBtn: document.getElementById('configureModeBtn'),
    modelStatusText: document.getElementById('modelStatusText'),
    modeText: document.getElementById('modeText'),
    toggleAgentBtn: document.getElementById('toggleAgentBtn'),
    undoBtn: document.getElementById('undoBtn'),
    settingsBtn: document.getElementById('settingsBtn'),
  };

  function post(msg) { vscode.postMessage(msg); }

  function setModelStatus(state, text) {
    el.modelStatusText.className = 'model-status ' + (state || '');
    el.modelStatusText.textContent = text || '';
  }

  function setAgentStatus(status, text) {
    el.agentStatusPill.className = 'status-pill ' + (status || 'offline');
    el.agentStatusPill.textContent = text || status;
  }

  function restoreCollapsed() {
    const collapsed = localStorage.getItem('ritai.agentModelPanel.collapsed') === 'true';
    el.modelPanel.classList.toggle('collapsed', collapsed);
    el.modelPanelHeader.setAttribute('aria-expanded', String(!collapsed));
    el.modelPanelChevron.innerHTML = collapsed ? '&#9656;' : '&#9662;';
  }

  el.modelPanelHeader.addEventListener('click', () => {
    const collapsed = el.modelPanel.classList.toggle('collapsed');
    el.modelPanelHeader.setAttribute('aria-expanded', String(!collapsed));
    el.modelPanelChevron.innerHTML = collapsed ? '&#9656;' : '&#9662;';
    localStorage.setItem('ritai.agentModelPanel.collapsed', String(collapsed));
  });
  restoreCollapsed();

  document.querySelectorAll('[data-operation]').forEach((btn) => {
    btn.addEventListener('click', () => post({ type: 'agentAction', operation: btn.dataset.operation }));
  });
  el.loadModelBtn.addEventListener('click', () => {
    if (el.modelSelect.value) post({ type: 'loadModel', filename: el.modelSelect.value });
  });
  el.refreshModelsBtn.addEventListener('click', () => post({ type: 'refreshModels' }));
  el.configureModeBtn.addEventListener('click', () => post({ type: 'configureMode' }));
  el.toggleAgentBtn.addEventListener('click', () => post({ type: 'toggleAgent' }));
  el.undoBtn.addEventListener('click', () => post({ type: 'undo' }));
  el.settingsBtn.addEventListener('click', () => post({ type: 'openSettings' }));

  window.addEventListener('message', (event) => {
    const msg = event.data || {};
    switch (msg.type) {
      case 'agentInfo':
        el.modeText.textContent = 'Mode: ' + (msg.mode || 'interactive');
        el.projectText.textContent = 'Project: ' + (msg.project || 'workspace');
        el.toggleAgentBtn.textContent = msg.enabled ? 'Disable Agent' : 'Enable Agent';
        break;
      case 'agentStatus':
        setAgentStatus(msg.status, msg.text);
        break;
      case 'modelStatus':
        setModelStatus(msg.state, msg.text);
        break;
      case 'models': {
        const prev = el.modelSelect.value;
        el.modelSelect.innerHTML = '';
        const downloaded = (msg.models || []).filter((m) => m.downloaded);
        if (downloaded.length === 0) {
          const opt = document.createElement('option');
          opt.value = '';
          opt.textContent = 'No local models found';
          el.modelSelect.appendChild(opt);
        } else {
          for (const m of downloaded) {
            const opt = document.createElement('option');
            opt.value = m.filename;
            opt.textContent = m.filename;
            if (msg.currentModel && m.filename === msg.currentModel) opt.selected = true;
            el.modelSelect.appendChild(opt);
          }
          if (!msg.currentModel && prev) el.modelSelect.value = prev;
        }
        break;
      }
      default:
        break;
    }
  });

  post({ type: 'ready' });
})();
