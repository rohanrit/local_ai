(function () {
  const vscode = acquireVsCodeApi();

  /** @type {{role:'user'|'assistant', content:string, el:HTMLElement} | null} */
  let pendingAssistant = null;
  let isGenerating = false;
  let attachmentState = null;
  let projectTree = null;
  let imageModalOperation = null;
  const selectedPaths = new Set();

  const ICONS = {
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
    pdf: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h5"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    chevron: '<path d="M9 18l6-6-6-6"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/>',
    refresh: '<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 3v6h-6"/>',
    add: '<path d="M12 5v14M5 12h14"/>',
    close: '<path d="M18 6L6 18M6 6l12 12"/>',
    sync: '<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 3v6h-6"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
  };

  function icon(name, size) {
    return `<svg class="ico" width="${size || 13}" height="${size || 13}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.file}</svg>`;
  }

  const el = {
    statusPill: document.getElementById('statusPill'),
    statusText: document.getElementById('statusText'),
    modelSelect: document.getElementById('modelSelect'),
    downloadSelect: document.getElementById('downloadSelect'),
    loadModelBtn: document.getElementById('loadModelBtn'),
    downloadBtn: document.getElementById('downloadBtn'),
    refreshBtn: document.getElementById('refreshBtn'),
    addModelDirBtn: document.getElementById('addModelDirBtn'),
    settingsBtn: document.getElementById('settingsBtn'),
    clearBtn: document.getElementById('clearBtn'),
    messages: document.getElementById('messages'),
    emptyState: document.getElementById('emptyState'),
    input: document.getElementById('input'),
    sendBtn: document.getElementById('sendBtn'),
    stopBtn: document.getElementById('stopBtn'),
    attachBtn: document.getElementById('attachBtn'),
    imageBtn: document.getElementById('imageBtn'),
    projectBtn: document.getElementById('projectBtn'),
    attachmentCard: document.getElementById('attachmentCard'),
    attachmentTitle: document.getElementById('attachmentTitle'),
    removeAttachmentBtn: document.getElementById('removeAttachmentBtn'),
    attachmentProgress: document.getElementById('attachmentProgress'),
    extractionProgressFill: document.getElementById('extractionProgressFill'),
    extractionProgressText: document.getElementById('extractionProgressText'),
    cancelExtractionBtn: document.getElementById('cancelExtractionBtn'),
    attachmentPreview: document.getElementById('attachmentPreview'),
    attachmentThumb: document.getElementById('attachmentThumb'),
    imgCompressBtn: document.getElementById('imgCompressBtn'),
    imgResizeBtn: document.getElementById('imgResizeBtn'),
    imgConvertBtn: document.getElementById('imgConvertBtn'),
    attachmentMeta: document.getElementById('attachmentMeta'),
    attachmentOcr: document.getElementById('attachmentOcr'),
    downloadProgressWrap: document.getElementById('downloadProgressWrap'),
    downloadProgressFill: document.getElementById('downloadProgressFill'),
    downloadProgressText: document.getElementById('downloadProgressText'),
    modelDirsText: document.getElementById('modelDirsText'),
    modelPanel: document.getElementById('modelPanel'),
    modelPanelHeader: document.getElementById('modelPanelHeader'),
    modelPanelChevron: document.getElementById('modelPanelChevron'),
    modelPanelBody: document.getElementById('modelPanelBody'),
    modelStatusText: document.getElementById('modelStatusText'),
    projectOverlay: document.getElementById('projectOverlay'),
    projectTitle: document.getElementById('projectTitle'),
    closeProjectBtn: document.getElementById('closeProjectBtn'),
    projectInfo: document.getElementById('projectInfo'),
    projectSearch: document.getElementById('projectSearch'),
    projectRefreshBtn: document.getElementById('projectRefreshBtn'),
    projectTree: document.getElementById('projectTree'),
    projectSelection: document.getElementById('projectSelection'),
    projectSelectAllBtn: document.getElementById('projectSelectAllBtn'),
    projectClearBtn: document.getElementById('projectClearBtn'),
    projectAddBtn: document.getElementById('projectAddBtn'),
    filePreviewOverlay: document.getElementById('filePreviewOverlay'),
    filePreviewTitle: document.getElementById('filePreviewTitle'),
    filePreviewInfo: document.getElementById('filePreviewInfo'),
    filePreviewCode: document.getElementById('filePreviewCode'),
    closeFilePreviewBtn: document.getElementById('closeFilePreviewBtn'),
    imageModalOverlay: document.getElementById('imageModalOverlay'),
    imageModalTitle: document.getElementById('imageModalTitle'),
    imageModalBody: document.getElementById('imageModalBody'),
    closeImageModalBtn: document.getElementById('closeImageModalBtn'),
    imageModalCancelBtn: document.getElementById('imageModalCancelBtn'),
    imageModalApplyBtn: document.getElementById('imageModalApplyBtn'),
  };

  function post(msg) {
    vscode.postMessage(msg);
  }
  window.__ritaiPost = post;

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderMarkdownLite(text) {
    let s = escapeHtml(text);
    s = s.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, function (_, lang, code) {
      const cls = lang ? ` class="lang-${lang}"` : '';
      return `<pre><code${cls}>${code.replace(/\n$/, '')}</code></pre>`;
    });
    s = s.replace(/`([^`\n]+)`/g, '<code class="inline">$1</code>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>');
    const parts = s.split(/(<pre>[\s\S]*?<\/pre>)/g);
    for (let i = 0; i < parts.length; i++) {
      if (parts[i].startsWith('<pre>')) continue;
      const blocks = parts[i].split(/\n\n+/).map(b => b.replace(/\n/g, '<br>')).filter(b => b.trim() !== '');
      parts[i] = blocks.length ? blocks.map(b => `<p>${b}</p>`).join('') : '';
    }
    return parts.join('\n');
  }

  function renderModelDirs(dirs) {
    if (!el.modelDirsText) return;
    const list = Array.isArray(dirs) ? dirs.filter(Boolean) : [];
    if (list.length === 0) {
      el.modelDirsText.textContent = '';
      el.modelDirsText.style.display = 'none';
      return;
    }
    el.modelDirsText.style.display = 'block';
    el.modelDirsText.textContent = 'Model folders: ' + list.join(' | ');
  }

  function setModelStatus(state, text) {
    if (!el.modelStatusText) return;
    el.modelStatusText.className = 'model-status ' + (state || '');
    el.modelStatusText.textContent = text || '';
    el.modelStatusText.style.display = text ? 'block' : 'none';
  }

  function setStatus(status, error) {
    if (!status) {
      el.statusPill.textContent = 'offline';
      el.statusPill.className = 'status-pill offline';
      el.statusText.textContent = error || 'Backend not running.';
      setModelStatus('error', error || 'Backend not running.');
      renderModelDirs([]);
      return;
    }
    const ok = !!status.ok;
    el.statusPill.textContent = ok ? (status.modelLoaded ? 'ready' : 'no model') : 'offline';
    el.statusPill.className = 'status-pill ' + (ok ? (status.modelLoaded ? 'ready' : 'warn') : 'offline');
    const model = status.currentModel ? `Model: ${status.currentModel}` : 'No model loaded';
    el.statusText.textContent = model;
    if (!el.modelStatusText || el.modelStatusText.dataset.loading !== 'true') {
      setModelStatus(status.modelLoaded ? 'ready' : 'warn', status.currentModel ? `Model loaded: ${status.currentModel}` : 'No model loaded');
    }
    if (status.modelDirs) renderModelDirs(status.modelDirs);
  }

  function setModels(models, currentModel) {
    const prev = el.modelSelect.value;
    el.modelSelect.innerHTML = '';
    const downloaded = (models || []).filter(m => m.downloaded);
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
        if (currentModel && m.filename === currentModel) opt.selected = true;
        el.modelSelect.appendChild(opt);
      }
      if (!currentModel && prev) el.modelSelect.value = prev;
    }

    const prevDl = el.downloadSelect.value;
    el.downloadSelect.innerHTML = '';
    const catalog = models || [];
    if (catalog.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'No catalog available';
      el.downloadSelect.appendChild(opt);
    } else {
      for (const m of catalog) {
        const opt = document.createElement('option');
        opt.value = m.key;
        const marker = m.downloaded ? ' [downloaded]' : '';
        opt.textContent = `${m.sizeLabel ? m.sizeLabel + ' - ' : ''}${m.key}${marker}`;
        el.downloadSelect.appendChild(opt);
      }
      if (prevDl) el.downloadSelect.value = prevDl;
    }
  }

  function hideEmpty() {
    if (el.emptyState) el.emptyState.style.display = 'none';
  }

  function showEmptyIfNeeded() {
    const hasMsg = el.messages.querySelector('.msg');
    if (el.emptyState) el.emptyState.style.display = hasMsg ? 'none' : 'block';
  }

  function appendMessage(role, text) {
    hideEmpty();
    const wrap = document.createElement('div');
    wrap.className = `msg ${role}`;
    const meta = document.createElement('div');
    meta.className = 'msg-meta';
    meta.textContent = role === 'user' ? 'You' : 'Assistant';
    const body = document.createElement('div');
    body.className = 'msg-body';
    body.innerHTML = renderMarkdownLite(text);
    wrap.appendChild(meta);
    wrap.appendChild(body);
    el.messages.appendChild(wrap);
    scrollToBottom();
    return { wrap, body };
  }

  function appendSystem(text, kind) {
    hideEmpty();
    const div = document.createElement('div');
    div.className = 'system-msg ' + (kind || '');
    div.textContent = text;
    el.messages.appendChild(div);
    scrollToBottom();
  }

  function scrollToBottom() {
    el.messages.scrollTop = el.messages.scrollHeight;
  }

  function setGenerating(v) {
    isGenerating = v;
    el.sendBtn.style.display = v ? 'none' : 'inline-flex';
    el.stopBtn.style.display = v ? 'inline-flex' : 'none';
    el.input.disabled = false;
  }

  function send() {
    const text = el.input.value;
    if (!text.trim() || isGenerating) return;
    appendMessage('user', text);
    post({ type: 'sendMessage', text });
    el.input.value = '';
    autoResize();
  }

  function autoResize() {
    el.input.style.height = 'auto';
    const max = 180;
    el.input.style.height = Math.min(el.input.scrollHeight, max) + 'px';
  }

  // --- Attachment rendering ----------------------------------------------

  function renderAttachment(details) {
    attachmentState = details || null;
    if (!details) {
      el.attachmentCard.style.display = 'none';
      return;
    }
    el.attachmentCard.style.display = 'flex';
    const kindIcon = details.kind === 'image' ? 'image' : details.kind === 'project' ? 'folder' : 'pdf';
    const statusBadge = details.status === 'extracting'
      ? ` <span class="badge">${icon('sync', 11)} processing</span>` : '';
    el.attachmentTitle.innerHTML = `${icon(kindIcon, 13)} <span class="attachment-name" title="${escapeHtml(details.path || details.name)}">${escapeHtml(details.name)}</span>${statusBadge}`;

    const isExtracting = details.status === 'extracting';
    el.attachmentProgress.style.display = isExtracting ? 'flex' : 'none';
    el.cancelExtractionBtn.style.display = isExtracting ? 'inline-flex' : 'none';

    const thumb = details.thumbnailDataUrl;
    if (details.kind === 'image' && thumb) {
      el.attachmentPreview.style.display = 'flex';
      el.attachmentThumb.src = thumb;
    } else {
      el.attachmentPreview.style.display = 'none';
      el.attachmentThumb.removeAttribute('src');
    }

    const meta = details.metadata || {};
    const chips = [];
    if (details.kind === 'image') {
      if (meta.dimensions) chips.push(`${meta.dimensions.width} Ã— ${meta.dimensions.height}`);
      if (meta.file_size_kb) chips.push(`${meta.file_size_kb} KB`);
      if (meta.format) chips.push(meta.format);
      if (meta.estimated_tokens) chips.push(`~${meta.estimated_tokens} tokens`);
    } else if (details.kind === 'project') {
      chips.push(`${meta.count || (meta.files || []).length} files`);
      if (meta.files) chips.push(`~${meta.files.reduce((a, f) => a + (f.lines || 0), 0)} lines`);
    } else if (meta.text_pages !== undefined) {
      chips.push(`${meta.text_pages} text pages`);
      chips.push(`${meta.ocr_pages || 0} OCR pages`);
      if (details.content) chips.push(`${details.content.length} chars`);
    } else if (details.content) {
      chips.push(`${details.content.length} chars`);
    }
    if (details.content && details.kind !== 'image') {
      const preview = details.content.slice(0, 260).replace(/\s+/g, ' ').trim();
      el.attachmentMeta.innerHTML = chips.length ? `<div class="chips">${chips.map(c => `<span class="chip">${escapeHtml(c)}</span>`).join('')}</div><div class="doc-snippet">${escapeHtml(preview)}${details.content.length > 260 ? 'â€¦' : ''}</div>` : '';
    } else {
      el.attachmentMeta.innerHTML = chips.length ? `<div class="chips">${chips.map(c => `<span class="chip">${escapeHtml(c)}</span>`).join('')}</div>` : '';
    }

    const ocrText = details.ocrText || (details.kind === 'image' && meta.ocr_text);
    if (ocrText) {
      el.attachmentOcr.style.display = 'block';
      el.attachmentOcr.innerHTML = `<div class="ocr-label">${icon('eye', 11)} OCR text</div><div class="ocr-body">${escapeHtml(ocrText.slice(0, 500))}${ocrText.length > 500 ? 'â€¦' : ''}</div>`;
    } else {
      el.attachmentOcr.style.display = 'none';
      el.attachmentOcr.textContent = '';
    }
  }

  // --- Image processing modal --------------------------------------------

  function openImageModal(operation) {
    imageModalOperation = operation;
    if (operation === 'compress') {
      el.imageModalTitle.textContent = 'Compress Image for LLM';
      el.imageModalBody.innerHTML = `
        <label class="field-label" for="imgQuality">Quality</label>
        <input id="imgQuality" type="range" min="1" max="100" value="75" />
        <span class="field-value" id="imgQualityValue">75</span>
        <label class="field-label" for="imgTokens">Target tokens</label>
        <input id="imgTokens" class="input" type="number" min="64" max="4096" value="500" />`;
    } else if (operation === 'resize') {
      el.imageModalTitle.textContent = 'Resize Image';
      el.imageModalBody.innerHTML = `
        <label class="field-label" for="imgWidth">Width (px)</label>
        <input id="imgWidth" class="input" type="number" min="1" max="4096" value="512" />
        <label class="field-label" for="imgHeight">Height (px, optional)</label>
        <input id="imgHeight" class="input" type="number" min="1" max="4096" placeholder="Auto" />`;
    } else {
      el.imageModalTitle.textContent = 'Convert Image Format';
      el.imageModalBody.innerHTML = `
        <label class="field-label" for="imgFormat">Target format</label>
        <select id="imgFormat" class="select">
          <option value="webp">WebP</option>
          <option value="jpg">JPEG</option>
          <option value="png">PNG</option>
          <option value="bmp">BMP</option>
        </select>
        <label class="field-label" for="imgQuality">Quality (lossy formats)</label>
        <input id="imgQuality" type="range" min="1" max="100" value="85" />
        <span class="field-value" id="imgQualityValue">85</span>`;
    }
    const slider = document.getElementById('imgQuality');
    const value = document.getElementById('imgQualityValue');
    if (slider && value) {
      slider.addEventListener('input', () => { value.textContent = slider.value; });
    }
    el.imageModalOverlay.style.display = 'flex';
  }

  function closeImageModal() {
    el.imageModalOverlay.style.display = 'none';
    imageModalOperation = null;
  }

  function applyImageModal() {
    if (!imageModalOperation) return;
    let options = {};
    if (imageModalOperation === 'compress') {
      options = {
        quality: Number(document.getElementById('imgQuality').value),
        target_tokens: Number(document.getElementById('imgTokens').value) || 500,
      };
    } else if (imageModalOperation === 'resize') {
      options = {
        width: Number(document.getElementById('imgWidth').value) || undefined,
        height: Number(document.getElementById('imgHeight').value) || undefined,
      };
    } else {
      options = {
        target_format: document.getElementById('imgFormat').value,
        quality: Number(document.getElementById('imgQuality').value),
      };
    }
    post({ type: 'processImage', operation: imageModalOperation, options });
    closeImageModal();
  }

  // --- Project browser ----------------------------------------------------

  function collectFilePaths(nodes, out) {
    for (const n of nodes || []) {
      if (n.type === 'file') out.push(n.path);
      else if (n.children) collectFilePaths(n.children, out);
    }
  }

  function updateSelectionLabel() {
    el.projectSelection.textContent = `${selectedPaths.size} file${selectedPaths.size === 1 ? '' : 's'} selected`;
  }

  function renderTreeNodes(nodes, container, depth) {
    const query = (el.projectSearch.value || '').trim().toLowerCase();
    for (const node of nodes || []) {
      const isDir = node.type === 'directory';
      const matches = !query || node.name.toLowerCase().includes(query) || (node.path || '').toLowerCase().includes(query);
      const childWrap = document.createElement('div');
      childWrap.className = 'tree-children';
      const hasMatchingChildren = isDir && node.children && node.children.some(c => {
        if (c.type === 'file') return !query || c.name.toLowerCase().includes(query) || c.path.toLowerCase().includes(query);
        return true;
      });

      if (!matches && !hasMatchingChildren) continue;

      const row = document.createElement('div');
      row.className = 'tree-row';
      row.style.paddingLeft = (depth * 12 + 4) + 'px';
      if (isDir) {
        const toggle = document.createElement('button');
        toggle.className = 'tree-toggle';
        toggle.innerHTML = icon('chevron', 12);
        row.appendChild(toggle);
        row.insertAdjacentHTML('beforeend', `${icon('folder', 13)}<span class="tree-label">${escapeHtml(node.name)}</span>`);
        row.addEventListener('click', () => {
          const open = childWrap.style.display !== 'block';
          childWrap.style.display = open ? 'block' : 'none';
          toggle.classList.toggle('open', open);
        });
        toggle.classList.add('open');
        childWrap.style.display = 'block';
        renderTreeNodes(node.children, childWrap, depth + 1);
        if (query && childWrap.children.length === 0) continue;
      } else {
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.className = 'tree-checkbox';
        cb.checked = selectedPaths.has(node.path);
        cb.addEventListener('change', () => {
          if (cb.checked) selectedPaths.add(node.path);
          else selectedPaths.delete(node.path);
          updateSelectionLabel();
        });
        row.appendChild(cb);
        row.insertAdjacentHTML('beforeend', `${icon('file', 13)}<span class="tree-label" title="${escapeHtml(node.path)}">${escapeHtml(node.name)}</span>`);
        if (node.size_kb !== undefined) {
          const meta = document.createElement('span');
          meta.className = 'tree-meta';
          meta.textContent = `${node.size_kb} KB`;
          row.appendChild(meta);
        }
        row.addEventListener('click', (e) => {
          if (e.target.tagName === 'INPUT') return;
          post({ type: 'previewProjectFile', path: node.path });
        });
      }
      container.appendChild(row);
      if (isDir) container.appendChild(childWrap);
    }
  }

  function renderProjectTree(data) {
    projectTree = data;
    el.projectTitle.textContent = `Project: ${data.name || 'Workspace'}`;
    const stats = data.statistics || {};
    const info = data.info || {};
    el.projectInfo.innerHTML = `<span class="chip">${escapeHtml(data.project_type || 'project')}</span> <span class="chip">${stats.total_files || 0} files</span> <span class="chip">${stats.total_size_kb || 0} KB</span>${info.test_framework ? ` <span class="chip">${escapeHtml(info.test_framework)}</span>` : ''}`;
    el.projectTree.innerHTML = '';
    renderTreeNodes(data.tree, el.projectTree, 0);
    updateSelectionLabel();
  }

  function setProjectVisible(visible) {
    el.projectOverlay.style.display = visible ? 'flex' : 'none';
  }

  // --- Collapsible Model section ------------------------------------------

  function restoreModelPanelState() {
    if (!el.modelPanel || !el.modelPanelHeader) return;
    const collapsed = localStorage.getItem('ritai.modelPanel.collapsed') === 'true';
    el.modelPanel.classList.toggle('collapsed', collapsed);
    el.modelPanelHeader.setAttribute('aria-expanded', String(!collapsed));
    if (el.modelPanelChevron) el.modelPanelChevron.innerHTML = collapsed ? '&#9656;' : '&#9662;';
  }

  if (el.modelPanelHeader) {
    el.modelPanelHeader.addEventListener('click', () => {
      const collapsed = el.modelPanel.classList.toggle('collapsed');
      el.modelPanelHeader.setAttribute('aria-expanded', String(!collapsed));
      if (el.modelPanelChevron) el.modelPanelChevron.innerHTML = collapsed ? '&#9656;' : '&#9662;';
      localStorage.setItem('ritai.modelPanel.collapsed', String(collapsed));
    });
  }
  restoreModelPanelState();

  // --- Events -------------------------------------------------------------

  el.sendBtn.addEventListener('click', send);
  el.stopBtn.addEventListener('click', () => post({ type: 'stopGeneration' }));
  el.clearBtn.addEventListener('click', () => {
    el.messages.querySelectorAll('.msg, .system-msg').forEach(n => n.remove());
    pendingAssistant = null;
    setGenerating(false);
    showEmptyIfNeeded();
    post({ type: 'clearChat' });
  });
  el.refreshBtn.addEventListener('click', () => post({ type: 'refreshModels' }));
  if (el.addModelDirBtn) el.addModelDirBtn.addEventListener('click', () => post({ type: 'addModelDirectory' }));
  el.settingsBtn.addEventListener('click', () => post({ type: 'openSettings' }));
  el.attachBtn.innerHTML = `${icon('pdf', 13)} Attach`;
  el.imageBtn.innerHTML = `${icon('image', 13)} Image`;
  el.projectBtn.innerHTML = `${icon('folder', 13)} Project`;
  el.attachBtn.addEventListener('click', () => post({ type: 'attachFile' }));
  el.imageBtn.addEventListener('click', () => post({ type: 'pickImage' }));
  el.projectBtn.addEventListener('click', () => post({ type: 'toggleProjectPanel' }));
  el.removeAttachmentBtn.addEventListener('click', () => post({ type: 'clearAttachment' }));
  el.cancelExtractionBtn.addEventListener('click', () => post({ type: 'cancelExtraction' }));
  el.imgCompressBtn.addEventListener('click', () => openImageModal('compress'));
  el.imgResizeBtn.addEventListener('click', () => openImageModal('resize'));
  el.imgConvertBtn.addEventListener('click', () => openImageModal('convert'));
  el.closeImageModalBtn.addEventListener('click', closeImageModal);
  el.imageModalCancelBtn.addEventListener('click', closeImageModal);
  el.imageModalApplyBtn.addEventListener('click', applyImageModal);

  el.closeProjectBtn.addEventListener('click', () => post({ type: 'closeProjectPanel' }));
  el.projectRefreshBtn.innerHTML = `${icon('refresh', 12)} Refresh`;
  el.projectRefreshBtn.addEventListener('click', () => post({ type: 'scanProject' }));
  el.projectSearch.addEventListener('input', () => {
    if (projectTree) {
      el.projectTree.innerHTML = '';
      renderTreeNodes(projectTree.tree, el.projectTree, 0);
    }
  });
  el.projectSelectAllBtn.addEventListener('click', () => {
    const all = [];
    collectFilePaths(projectTree ? projectTree.tree : [], all);
    all.forEach(p => selectedPaths.add(p));
    if (projectTree) {
      el.projectTree.innerHTML = '';
      renderTreeNodes(projectTree.tree, el.projectTree, 0);
    }
    updateSelectionLabel();
  });
  el.projectClearBtn.addEventListener('click', () => {
    selectedPaths.clear();
    if (projectTree) {
      el.projectTree.innerHTML = '';
      renderTreeNodes(projectTree.tree, el.projectTree, 0);
    }
    updateSelectionLabel();
  });
  el.projectAddBtn.innerHTML = `${icon('add', 12)} Add to Chat`;
  el.projectAddBtn.addEventListener('click', () => {
    post({ type: 'readProjectFiles', paths: Array.from(selectedPaths) });
  });
  el.closeFilePreviewBtn.addEventListener('click', () => { el.filePreviewOverlay.style.display = 'none'; });

  el.loadModelBtn.addEventListener('click', () => {
    const filename = el.modelSelect.value;
    if (!filename) return;
    post({ type: 'selectModel', filename });
  });
  el.downloadBtn.addEventListener('click', () => {
    const key = el.downloadSelect.value;
    if (!key) return;
    post({ type: 'downloadModel', key });
  });

  el.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      send();
    }
  });
  el.input.addEventListener('input', autoResize);

  // Messages from extension
  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'status':
        setStatus(msg.status, msg.error);
        break;
      case 'modelStatus': {
        el.modelStatusText.dataset.loading = msg.state === 'loading' ? 'true' : 'false';
        setModelStatus(msg.state, msg.text);
        break;
      }
      case 'models':
        setModels(msg.models || [], msg.currentModel || null);
        if (msg.modelDirs) renderModelDirs(msg.modelDirs);
        break;
      case 'chatStart':
        setGenerating(true);
        pendingAssistant = appendMessage('assistant', '');
        pendingAssistant.content = '';
        pendingAssistant.body.innerHTML = '<span class="thinking">Thinking...</span>';
        break;
      case 'chatChunk':
        if (!pendingAssistant) {
          pendingAssistant = appendMessage('assistant', '');
          pendingAssistant.content = '';
        }
        pendingAssistant.content += msg.text || '';
        pendingAssistant.body.innerHTML = renderMarkdownLite(pendingAssistant.content);
        scrollToBottom();
        break;
      case 'chatEnd':
        setGenerating(false);
        if (pendingAssistant) {
          if (msg.error) {
            const errDiv = document.createElement('div');
            errDiv.className = 'msg-error';
            errDiv.textContent = `Error: ${msg.error}`;
            pendingAssistant.body.appendChild(errDiv);
          } else if (!pendingAssistant.content.trim()) {
            pendingAssistant.body.innerHTML = '<span class="muted">(No response)</span>';
          }
          if (msg.usage) {
            const meta = document.createElement('div');
            meta.className = 'usage';
            meta.textContent = `Tokens: ${msg.usage.total_tokens} (prompt ${msg.usage.prompt_tokens}, completion ${msg.usage.completion_tokens})`;
            pendingAssistant.body.appendChild(meta);
          }
        } else if (msg.error) {
          appendSystem(`Error: ${msg.error}`, 'error');
        }
        pendingAssistant = null;
        break;
      case 'downloadProgress': {
        el.downloadProgressWrap.style.display = 'block';
        const pct = Math.max(0, Math.min(100, Number(msg.percent || 0)));
        el.downloadProgressFill.style.width = pct.toFixed(1) + '%';
        const parts = [`${pct.toFixed(1)}%`];
        if (msg.speed) parts.push(msg.speed);
        if (msg.eta) parts.push(`ETA ${msg.eta}`);
        if (msg.status) parts.push(msg.status);
        el.downloadProgressText.textContent = parts.join(' Â· ');
        break;
      }
      case 'downloadDone':
        if (msg.ok) {
          el.downloadProgressFill.style.width = '100%';
          el.downloadProgressText.textContent = 'Download complete.';
          setModelStatus('ready', 'Model download complete.');
          appendSystem('Model download complete.', 'success');
          post({ type: 'refreshModels' });
        } else {
          el.downloadProgressText.textContent = `Download failed: ${msg.error || 'unknown error'}`;
          setModelStatus('error', `Download failed: ${msg.error || 'unknown error'}`);
          appendSystem(`Download failed: ${msg.error || 'unknown error'}`, 'error');
        }
        setTimeout(() => { el.downloadProgressWrap.style.display = 'none'; }, 4000);
        break;
      case 'info':
        appendSystem(msg.text, 'info');
        break;
      case 'error':
        appendSystem(msg.text, 'error');
        break;
      case 'attachment':
        renderAttachment(msg.details || {
          name: msg.name, path: msg.path, kind: msg.kind, status: 'ready',
        });
        break;
      case 'attachmentCleared':
        renderAttachment(null);
        break;
      case 'extractionProgress': {
        const pct = Math.max(0, Math.min(100, Number(msg.percent || 0)));
        el.attachmentProgress.style.display = 'flex';
        el.extractionProgressFill.style.width = pct.toFixed(1) + '%';
        el.extractionProgressText.textContent = `${pct.toFixed(0)}% Â· ${msg.stage || 'processing'}`;
        break;
      }
      case 'imageOperationDone':
        appendSystem(`Image updated (${msg.result.format || 'processed'}).`, 'success');
        break;
      case 'projectPanel':
        setProjectVisible(!!msg.visible);
        break;
      case 'projectScanning':
        el.projectTree.innerHTML = '<div class="empty-hint">Scanning project...</div>';
        break;
      case 'projectTree':
        selectedPaths.clear();
        renderProjectTree(msg.tree);
        break;
      case 'projectFiles':
        if (msg.errors && msg.errors.length) {
          appendSystem(`Skipped ${msg.errors.length} unreadable file(s).`, 'error');
        }
        break;
      case 'projectFilePreview':
        el.filePreviewTitle.textContent = msg.path;
        el.filePreviewInfo.textContent = `${msg.lines || 0} lines Â· ${msg.language || 'text'}`;
        el.filePreviewCode.textContent = msg.content || '';
        el.filePreviewOverlay.style.display = 'flex';
        break;
      default:
        break;
    }
  });

  // Unified tabs / agent elements
  const tabButtons = Array.from(document.querySelectorAll('.tab-btn[data-tab]'));
  const tabPanels = {
    chat: document.getElementById('tab-chat'),
    agent: document.getElementById('tab-agent'),
    tasks: document.getElementById('tab-tasks'),
    history: document.getElementById('tab-history'),
    models: document.getElementById('tab-models'),
  };
  const agentEl = {
    tasksList: document.getElementById('tasksList'),
    taskInput: document.getElementById('agentTaskInput'),
    resolveBtn: document.getElementById('agentResolveBtn'),
    loadBtn: document.getElementById('agentLoadBtn'),
    runBtn: document.getElementById('agentRunBtn'),
    applyBtn: document.getElementById('agentApplyBtn'),
    clearResolvedBtn: document.getElementById('agentClearResolvedBtn'),
    resolvedFiles: document.getElementById('agentResolvedFiles'),
    notes: document.getElementById('agentNotes'),
    historyList: document.getElementById('historyList'),
  };
  let resolvedFiles = [];
  let lastAssistantText = '';
  const historyEntries = [];

  function showTab(name) {
    tabButtons.forEach(btn => btn.classList.toggle('active', btn.dataset.tab === name));
    Object.entries(tabPanels).forEach(([k, panel]) => { if (panel) panel.style.display = (k === name ? '' : 'none'); });
  }
  function setAgentNotes(text) { if (agentEl.notes) agentEl.notes.textContent = text; }
  function renderResolvedFiles() {
    if (!agentEl.resolvedFiles) return;
    if (!resolvedFiles.length) { agentEl.resolvedFiles.textContent = 'No files resolved yet.'; return; }
    agentEl.resolvedFiles.innerHTML = '';
    resolvedFiles.forEach((f) => {
      const row = document.createElement('label');
      row.className = 'file-row';
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = true; cb.dataset.path = f.path;
      const span = document.createElement('span');
      span.textContent = `${f.path}${f.language ? ` (${f.language})` : ''}${typeof f.score === 'number' ? ` [score ${f.score}]` : ''}`;
      row.appendChild(cb); row.appendChild(span);
      agentEl.resolvedFiles.appendChild(row);
    });
  }
  function getSelectedResolvedPaths() {
    if (!agentEl.resolvedFiles) return [];
    return Array.from(agentEl.resolvedFiles.querySelectorAll('input[type="checkbox"][data-path]'))
      .filter(cb => cb.checked).map(cb => cb.dataset.path);
  }
  const taskEntries = [];
  function addTaskEntry(text) {
    taskEntries.unshift({ ts: new Date().toLocaleTimeString(), text });
    if (agentEl.tasksList) {
      agentEl.tasksList.innerHTML = '';
      taskEntries.slice(0, 50).forEach(t => {
        const div = document.createElement('div'); div.className = 'history-item';
        div.textContent = `[${t.ts}] ${t.text}`; agentEl.tasksList.appendChild(div);
      });
    }
  }
  function addHistoryEntry(text) {
    historyEntries.unshift({ ts: new Date().toLocaleTimeString(), text });
    if (!agentEl.historyList) return;
    agentEl.historyList.innerHTML = '';
    historyEntries.slice(0, 50).forEach(h => {
      const div = document.createElement('div'); div.className = 'history-item';
      div.textContent = `[${h.ts}] ${h.text}`; agentEl.historyList.appendChild(div);
    });
  }
  function parseApplyBlocks(text) {
    const changes = [];
    const re = /```([a-zA-Z0-9_-]+)?\n([\s\S]*?)```/g;
    let m;
    while ((m = re.exec(String(text || '')))) {
      const body = m[2] || '';
      const lines = body.split('\n');
      const first = (lines[0] || '').trim();
      const pathMatch = first.match(/^(?:\/\/|#|--|<!--)\s*(?:file:)?\s*([A-Za-z0-9_./\\-]+\.[A-Za-z0-9]+)\s*(?:-->)?$/i);
      if (pathMatch) {
        const p = pathMatch[1].replace(/\\/g, '/');
        const content = lines.slice(1).join('\n');
        changes.push({ path: p, content, changeType: 'modify' });
      }
    }
    return changes;
  }

  tabButtons.forEach(btn => btn.addEventListener('click', () => showTab(btn.dataset.tab || 'chat')));
  showTab('chat');

  agentEl.resolveBtn?.addEventListener('click', () => {
    const task = (agentEl.taskInput?.value || '').trim();
    if (!task) { setAgentNotes('Enter a task first.'); return; }
    setAgentNotes('Resolving relevant files...');
    post({ type: 'resolveFilesForTask', task, maxFiles: 30 });
  });
  agentEl.loadBtn?.addEventListener('click', () => {
    const paths = getSelectedResolvedPaths();
    if (!paths.length) { setAgentNotes('No resolved files selected.'); return; }
    setAgentNotes(`Loading ${paths.length} file(s) into context...`);
    post({ type: 'readFilesBulk', paths });
  });
  agentEl.runBtn?.addEventListener('click', () => {
    const task = (agentEl.taskInput?.value || '').trim();
    if (!task) { setAgentNotes('Enter a task first.'); return; }
    // Ensure files are loaded first if we have resolved ones
    const paths = getSelectedResolvedPaths();
    if (paths.length) {
      post({ type: 'readFilesBulk', paths });
    }
    const prompt = `You are a senior software engineer working in this VS Code project.\nTask: ${task}\n\nUse the attached project files/context. When proposing file edits, output code blocks where the FIRST line inside each code block is a file path comment like:\n// file: relative/path.ext\n(or # file: ... / <!-- file: ... -->)\nThen the full updated file content. Be precise and safe.`;
    setAgentNotes('Running agent task...');
    addTaskEntry(`Started: ${task.slice(0, 160)}`);
    showTab('chat');
    post({ type: 'sendMessage', text: prompt });
  });
  agentEl.applyBtn?.addEventListener('click', () => {
    const changes = parseApplyBlocks(lastAssistantText);
    if (!changes.length) {
      setAgentNotes('No applicable code blocks found. Ask the model to return full file blocks with a first-line file path comment, e.g. // file: src/app.ts');
      return;
    }
    setAgentNotes(`Applying ${changes.length} file change(s) to editor...`);
    post({ type: 'applyEditorChanges', changes, preview: true });
  });
  agentEl.clearResolvedBtn?.addEventListener('click', () => {
    resolvedFiles = []; renderResolvedFiles(); setAgentNotes('Cleared.');
  });
  document.getElementById('setupGpuBtn')?.addEventListener('click', () => {
    post({ type: 'setupGpu' });
  });

  // Capture last assistant message by observing message list
  const msgObserver = new MutationObserver(() => {
    const msgs = Array.from(document.querySelectorAll('.msg.assistant .msg-content, .message.assistant, [data-role="assistant"]'));
    // fallback: grab last assistant-ish text block
    const all = Array.from(document.querySelectorAll('.msg'));
    for (let i = all.length - 1; i >= 0; i--) {
      const m = all[i];
      if (m.classList.contains('assistant') || m.getAttribute('data-role') === 'assistant') {
        lastAssistantText = m.innerText || m.textContent || lastAssistantText;
        break;
      }
    }
  });
  const msgContainer = document.getElementById('messages');
  if (msgContainer) msgObserver.observe(msgContainer, { childList: true, subtree: true, characterData: true });

  // Extra message handling for new message types
  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    switch (msg.type) {
      case 'fileIndexResults':
        // show in agent tab resolved list as selectable items
        resolvedFiles = (msg.files || []).map(f => ({ path: f.path, language: f.language, score: f.score }));
        renderResolvedFiles();
        setAgentNotes(`Found ${resolvedFiles.length} file(s).`);
        showTab('agent');
        break;
      case 'filesResolvedForTask':
        resolvedFiles = (msg.files || []).map(f => ({ path: f.path, language: f.language, score: f.score }));
        renderResolvedFiles();
        setAgentNotes(`Resolved ${resolvedFiles.length} file(s) for task${msg.keywords?.length ? ` (keywords: ${msg.keywords.join(', ')})` : ''}.`);
        break;
      case 'editorChangesApplied':
        if (msg.ok) {
          addHistoryEntry(`Applied ${ (msg.applied || []).length } file(s): ${(msg.applied || []).join(', ')}`);
          setAgentNotes(`Applied ${(msg.applied || []).length} file(s) in VS Code editor.`);
        } else {
          addHistoryEntry(`Apply failed: ${msg.error || 'unknown error'}`);
          setAgentNotes(`Apply failed: ${msg.error || 'unknown error'}`);
        }
        showTab('history');
        break;
      case 'chatStart':
        // keep last assistant text reset on new stream start? no, wait for chatEnd
        break;
      case 'chatEnd':
        // snapshot latest assistant text after stream ends
        setTimeout(() => {
          const all = Array.from(document.querySelectorAll('.msg'));
          for (let i = all.length - 1; i >= 0; i--) {
            const m = all[i];
            if (m.classList.contains('assistant') || m.getAttribute('data-role') === 'assistant') {
              lastAssistantText = m.innerText || m.textContent || lastAssistantText;
              break;
            }
          }
        }, 50);
        break;
      default:
        break;
    }
  });

  post({ type: 'ready' });
})();
