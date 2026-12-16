(() => {
  'use strict';

  const state = {
    system: {
      ffmpegOk: false,
      encoders: [],
      defaultEncoder: 'libx264',
      fonts: ['Microsoft YaHei', 'SimHei', 'SimSun', 'Arial'],
      defaultOutputDir: '',
    },
    queue: [],
    selectedItemId: null,
    cues: [],
    currentTime: 0,
    style: {
      fontName: 'Microsoft YaHei',
      fontSize: 84,
      bold: true,
      primaryColor: '#FFFFFF',
      outlineColor: '#000000',
      outlineWidth: 4,
      shadowDepth: 1.5,
      letterSpacing: 0,
      opacity: 100,
      posXPercent: 50,
      posYPercent: 90,
    },
    userAdjustedFontSize: false,
    pollTimer: null,
    frameDebounceTimer: null,
  };

  const els = {
    ffmpegStatus: document.getElementById('ffmpegStatus'),
    queueSummary: document.getElementById('queueSummary'),
    btnClearQueue: document.getElementById('btnClearQueue'),
    btnImportFiles: document.getElementById('btnImportFiles'),
    btnImportFolder: document.getElementById('btnImportFolder'),
    btnTogglePathBox: document.getElementById('btnTogglePathBox'),
    pathImportBox: document.getElementById('pathImportBox'),
    pathImportInput: document.getElementById('pathImportInput'),
    btnDoPathImport: document.getElementById('btnDoPathImport'),
    btnCancelPathBox: document.getElementById('btnCancelPathBox'),
    batchRuleSelect: document.getElementById('batchRuleSelect'),
    btnApplyRuleAll: document.getElementById('btnApplyRuleAll'),
    queueList: document.getElementById('queueList'),
    activeFileMeta: document.getElementById('activeFileMeta'),
    previewStage: document.getElementById('previewStage'),
    previewFrame: document.getElementById('previewFrame'),
    stagePlaceholder: document.getElementById('stagePlaceholder'),
    snapGuideV: document.getElementById('snapGuideV'),
    snapGuideH: document.getElementById('snapGuideH'),
    subtitleOverlay: document.getElementById('subtitleOverlay'),
    subtitleText: document.getElementById('subtitleText'),
    btnPrevCue: document.getElementById('btnPrevCue'),
    btnNextCue: document.getElementById('btnNextCue'),
    btnRefreshFrame: document.getElementById('btnRefreshFrame'),
    timeLabel: document.getElementById('timeLabel'),
    cueCounter: document.getElementById('cueCounter'),
    timeSlider: document.getElementById('timeSlider'),
    currentCuePreview: document.getElementById('currentCuePreview'),
    btnAutoSize: document.getElementById('btnAutoSize'),
    fontSearch: document.getElementById('fontSearch'),
    fontSelect: document.getElementById('fontSelect'),
    fontSizeRange: document.getElementById('fontSizeRange'),
    fontSizeInput: document.getElementById('fontSizeInput'),
    fontSizeVal: document.getElementById('fontSizeVal'),
    btnWeightNormal: document.getElementById('btnWeightNormal'),
    btnWeightBold: document.getElementById('btnWeightBold'),
    letterSpacingRange: document.getElementById('letterSpacingRange'),
    letterSpacingVal: document.getElementById('letterSpacingVal'),
    opacityRange: document.getElementById('opacityRange'),
    opacityVal: document.getElementById('opacityVal'),
    primaryColorInput: document.getElementById('primaryColorInput'),
    primaryColorText: document.getElementById('primaryColorText'),
    outlineColorInput: document.getElementById('outlineColorInput'),
    outlineColorText: document.getElementById('outlineColorText'),
    outlineWidthRange: document.getElementById('outlineWidthRange'),
    outlineWidthVal: document.getElementById('outlineWidthVal'),
    shadowDepthRange: document.getElementById('shadowDepthRange'),
    shadowDepthVal: document.getElementById('shadowDepthVal'),
    posXInput: document.getElementById('posXInput'),
    posYInput: document.getElementById('posYInput'),
    encoderSelect: document.getElementById('encoderSelect'),
    qualityRange: document.getElementById('qualityRange'),
    qualityVal: document.getElementById('qualityVal'),
    containerSelect: document.getElementById('containerSelect'),
    outputDirInput: document.getElementById('outputDirInput'),
    btnPickOutputDir: document.getElementById('btnPickOutputDir'),
    useSourceSubdirCheck: document.getElementById('useSourceSubdirCheck'),
    clipEnabledCheck: document.getElementById('clipEnabledCheck'),
    clipOptions: document.getElementById('clipOptions'),
    clipStartInput: document.getElementById('clipStartInput'),
    clipDurationInput: document.getElementById('clipDurationInput'),
    batchProgressSummary: document.getElementById('batchProgressSummary'),
    btnStartBurn: document.getElementById('btnStartBurn'),
    btnCancelBurn: document.getElementById('btnCancelBurn'),
    toastContainer: document.getElementById('toastContainer'),
  };

  function showToast(msg, type = 'info') {
    const div = document.createElement('div');
    div.className = `toast ${type === 'error' ? 'toast-error' : type === 'success' ? 'toast-success' : ''}`;
    div.textContent = msg;
    els.toastContainer.appendChild(div);
    setTimeout(() => {
      div.remove();
    }, 4500);
  }

  async function api(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      ...options,
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || `请求失败 (${res.status})`);
    }
    return data;
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) {
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
    }
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  function getSelectedItem() {
    return state.queue.find((q) => q.id === state.selectedItemId) || null;
  }

  function renderFontOptions(filter = '') {
    const q = filter.trim().toLowerCase();
    const filtered = q
      ? state.system.fonts.filter((f) => f.toLowerCase().includes(q))
      : state.system.fonts;

    els.fontSelect.innerHTML = '';
    for (const fontName of filtered) {
      const opt = document.createElement('option');
      opt.value = fontName;
      opt.textContent = fontName;
      if (fontName === state.style.fontName) opt.selected = true;
      els.fontSelect.appendChild(opt);
    }
    if (!filtered.includes(state.style.fontName) && filtered.length > 0) {
      els.fontSelect.selectedIndex = 0;
    }
  }

  function updateSubtitleOverlayStyle() {
    const item = getSelectedItem();
    const videoHeight = item ? item.height : 1080;
    const stageHeight = els.previewStage.clientHeight || 400;
    const scale = stageHeight / Math.max(1, videoHeight);

    const fontPx = Math.max(10, state.style.fontSize * scale);
    const strokePx = Math.max(0, state.style.outlineWidth * scale);
    const shadowPx = Math.max(0, state.style.shadowDepth * scale);
    const spacingPx = state.style.letterSpacing * scale;

    const ov = els.subtitleOverlay;
    ov.style.left = `${state.style.posXPercent}%`;
    ov.style.top = `${state.style.posYPercent}%`;
    ov.style.fontFamily = `"${state.style.fontName}", "Microsoft YaHei", sans-serif`;
    ov.style.fontSize = `${fontPx.toFixed(1)}px`;
    ov.style.fontWeight = state.style.bold ? '700' : '400';
    ov.style.color = state.style.primaryColor;
    ov.style.letterSpacing = `${spacingPx.toFixed(1)}px`;
    ov.style.opacity = String(state.style.opacity / 100);

    // Approximate libass crisp outline + drop shadow in CSS
    const shadows = [];
    if (strokePx > 0.1) {
      const oc = state.style.outlineColor;
      const r = Math.max(0.8, strokePx);
      for (const [dx, dy] of [
        [-r, 0],
        [r, 0],
        [0, -r],
        [0, r],
        [-r * 0.7, -r * 0.7],
        [r * 0.7, -r * 0.7],
        [-r * 0.7, r * 0.7],
        [r * 0.7, r * 0.7],
      ]) {
        shadows.push(`${dx.toFixed(1)}px ${dy.toFixed(1)}px 0 ${oc}`);
      }
    }
    if (shadowPx > 0.1) {
      shadows.push(`${shadowPx.toFixed(1)}px ${(shadowPx * 1.1).toFixed(1)}px ${(shadowPx * 0.8).toFixed(1)}px rgba(0,0,0,0.85)`);
    }
    els.subtitleText.style.textShadow = shadows.join(', ') || 'none';
  }

  function syncStyleInputs() {
    els.fontSizeRange.value = String(state.style.fontSize);
    els.fontSizeInput.value = String(state.style.fontSize);
    els.fontSizeVal.textContent = String(state.style.fontSize);

    els.btnWeightNormal.classList.toggle('active', !state.style.bold);
    els.btnWeightBold.classList.toggle('active', state.style.bold);

    els.letterSpacingRange.value = String(state.style.letterSpacing);
    els.letterSpacingVal.textContent = String(state.style.letterSpacing);

    els.opacityRange.value = String(state.style.opacity);
    els.opacityVal.textContent = `${state.style.opacity}%`;

    els.primaryColorInput.value = state.style.primaryColor;
    els.primaryColorText.textContent = state.style.primaryColor.toUpperCase();

    els.outlineColorInput.value = state.style.outlineColor;
    els.outlineColorText.textContent = state.style.outlineColor.toUpperCase();

    els.outlineWidthRange.value = String(state.style.outlineWidth);
    els.outlineWidthVal.textContent = Number(state.style.outlineWidth).toFixed(1);

    els.shadowDepthRange.value = String(state.style.shadowDepth);
    els.shadowDepthVal.textContent = Number(state.style.shadowDepth).toFixed(1);

    els.posXInput.value = Number(state.style.posXPercent).toFixed(1);
    els.posYInput.value = Number(state.style.posYPercent).toFixed(1);

    updateSubtitleOverlayStyle();
  }

  function updateCueAtCurrentTime() {
    const t = state.currentTime;
    const hit = state.cues.find((c) => t >= c.start && t <= c.end);
    if (hit) {
      els.subtitleText.textContent = hit.text;
      els.currentCuePreview.textContent = hit.text.replace(/\n/g, ' / ');
    } else if (state.cues.length > 0) {
      const next = state.cues.find((c) => c.start > t) || state.cues[0];
      els.subtitleText.textContent = next.text;
      els.currentCuePreview.textContent = `[当前无对白] 预览样式示例: ${next.text.replace(/\n/g, ' / ')}`;
    } else {
      els.subtitleText.textContent = '字幕预览效果 Subtitle Preview';
      els.currentCuePreview.textContent = '（当前轨道暂无文本字幕）';
    }
  }

  function requestPreviewFrame() {
    const item = getSelectedItem();
    if (!item) return;
    clearTimeout(state.frameDebounceTimer);
    state.frameDebounceTimer = setTimeout(() => {
      const url = `/api/media/frame?path=${encodeURIComponent(item.path)}&time=${state.currentTime.toFixed(2)}`;
      els.previewFrame.src = url;
      els.previewFrame.classList.remove('hidden');
      els.stagePlaceholder.classList.add('hidden');
    }, 120);
  }

  async function loadSelectedItemDetails(jumpToFirstCue = false) {
    const item = getSelectedItem();
    if (!item) {
      els.activeFileMeta.textContent = '请从左侧选择或导入一个视频';
      els.previewFrame.classList.add('hidden');
      els.stagePlaceholder.classList.remove('hidden');
      state.cues = [];
      updateCueAtCurrentTime();
      return;
    }

    els.activeFileMeta.textContent = `${item.fileName} (${item.width}x${item.height} · ${formatTime(item.duration)})`;
    els.previewStage.style.aspectRatio = `${item.width} / ${item.height}`;
    els.timeSlider.max = String(Math.max(1, Math.floor(item.duration)));

    if (!state.userAdjustedFontSize) {
      state.style.fontSize = Math.max(24, Math.round(item.height * 0.052));
      syncStyleInputs();
    } else {
      updateSubtitleOverlayStyle();
    }

    state.cues = [];
    els.cueCounter.textContent = '加载字幕中...';

    if (item.selectedStreamIndex !== null && item.selectedStreamIndex !== undefined) {
      try {
        const data = await api(
          `/api/media/cues?path=${encodeURIComponent(item.path)}&stream=${item.selectedStreamIndex}&codec=${encodeURIComponent(item.selectedStreamCodec || 'subrip')}`
        );
        state.cues = data.cues || [];
        els.cueCounter.textContent = `字幕: ${state.cues.length} 条`;
        if (jumpToFirstCue && state.cues.length > 0) {
          const sampleCue = state.cues.find((c) => c.start > 15) || state.cues[0];
          state.currentTime = Number((sampleCue.start + 0.3).toFixed(2));
          els.clipStartInput.value = String(Math.max(0, Math.floor(sampleCue.start - 2)));
        }
      } catch (err) {
        els.cueCounter.textContent = '字幕加载失败';
        showToast(`提取字幕失败: ${err.message}`, 'error');
      }
    } else {
      els.cueCounter.textContent = '无内嵌字幕';
    }

    els.timeSlider.value = String(state.currentTime);
    els.timeLabel.textContent = `${formatTime(state.currentTime)} / ${formatTime(item.duration)}`;
    updateCueAtCurrentTime();
    requestPreviewFrame();
  }

  function statusText(status) {
    const map = {
      ready: '待处理',
      pending: '排队中',
      running: '烧录中',
      done: '已完成',
      error: '失败',
      cancelled: '已取消',
    };
    return map[status] || status;
  }

  function renderQueue() {
    els.queueSummary.textContent = `队列: ${state.queue.length} 个视频`;
    els.btnStartBurn.textContent =
      state.queue.length > 0 ? `开始批量烧录 (${state.queue.length} 个)` : '开始批量烧录';
    els.btnStartBurn.disabled = state.queue.length === 0;

    if (state.queue.length === 0) {
      els.queueList.innerHTML =
        '<div class="empty-state"><p>尚未导入视频</p><small>支持 MKV / MP4 / MOV 等内嵌字幕文件批量导入</small></div>';
      return;
    }

    els.queueList.innerHTML = '';
    for (const item of state.queue) {
      const card = document.createElement('div');
      card.className = `queue-item ${item.id === state.selectedItemId ? 'active' : ''}`;
      card.addEventListener('click', (e) => {
        if (e.target.tagName === 'SELECT' || e.target.tagName === 'BUTTON') return;
        state.selectedItemId = item.id;
        state.currentTime = 0;
        renderQueue();
        loadSelectedItemDetails(true);
      });

      const top = document.createElement('div');
      top.className = 'queue-item-top';

      const title = document.createElement('div');
      title.className = 'queue-item-title';
      title.textContent = item.fileName;

      const rmBtn = document.createElement('button');
      rmBtn.className = 'queue-item-remove';
      rmBtn.textContent = '×';
      rmBtn.title = '移除';
      rmBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        state.queue = state.queue.filter((q) => q.id !== item.id);
        if (state.selectedItemId === item.id) {
          state.selectedItemId = state.queue[0] ? state.queue[0].id : null;
          loadSelectedItemDetails(true);
        }
        renderQueue();
      });

      top.appendChild(title);
      top.appendChild(rmBtn);
      card.appendChild(top);

      const meta = document.createElement('div');
      meta.className = 'queue-item-meta';
      meta.innerHTML = `<span>${item.width}x${item.height} · ${formatTime(item.duration)}</span><span>${item.subtitleStreams.length} 条字幕</span>`;
      card.appendChild(meta);

      const trackWrap = document.createElement('div');
      trackWrap.className = 'queue-item-track';
      const select = document.createElement('select');
      if (item.subtitleStreams.length === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = '未检测到内嵌字幕';
        select.appendChild(opt);
      } else {
        for (const s of item.subtitleStreams) {
          const opt = document.createElement('option');
          opt.value = String(s.index);
          opt.textContent = s.label;
          if (s.index === item.selectedStreamIndex) opt.selected = true;
          select.appendChild(opt);
        }
      }
      select.addEventListener('change', () => {
        const idx = Number(select.value);
        const found = item.subtitleStreams.find((s) => s.index === idx);
        item.selectedStreamIndex = found ? found.index : null;
        item.selectedStreamCodec = found ? found.codec : null;
        if (item.id === state.selectedItemId) {
          loadSelectedItemDetails(false);
        }
      });
      trackWrap.appendChild(select);
      card.appendChild(trackWrap);

      const statusRow = document.createElement('div');
      statusRow.className = 'queue-item-status';
      const st = item.jobStatus || 'ready';
      const pct = item.progress ? item.progress.percent : 0;
      const extraInfo =
        st === 'running' && item.progress
          ? `${pct}% · ${item.progress.speed || '-'}${item.progress.etaSec !== null ? ` · 剩余 ${item.progress.etaSec}s` : ''}`
          : st === 'done'
            ? '100%'
            : '';
      statusRow.innerHTML = `<span class="status-badge status-${st}">${statusText(st)}</span><span>${extraInfo}</span>`;
      card.appendChild(statusRow);

      if (st === 'running' || st === 'done') {
        const bar = document.createElement('div');
        bar.className = 'progress-bar';
        const fill = document.createElement('div');
        fill.className = 'progress-fill';
        fill.style.width = `${pct}%`;
        bar.appendChild(fill);
        card.appendChild(bar);
      }

      if (item.jobError) {
        const errDiv = document.createElement('div');
        errDiv.className = 'queue-item-err';
        errDiv.textContent = item.jobError;
        card.appendChild(errDiv);
      }

      els.queueList.appendChild(card);
    }
  }

  async function importPaths(paths) {
    if (!paths || paths.length === 0) return;
    try {
      showToast(`正在扫描并解析 ${paths.length} 个路径...`);
      const data = await api('/api/media/import', {
        method: 'POST',
        body: JSON.stringify({
          paths,
          defaultRule: els.batchRuleSelect.value,
        }),
      });
      let added = 0;
      for (const item of data.items || []) {
        if (!state.queue.some((q) => q.path.toLowerCase() === item.path.toLowerCase())) {
          state.queue.push({ ...item, jobStatus: 'ready', progress: null, jobError: null });
          added += 1;
        }
      }
      if (!state.selectedItemId && state.queue.length > 0) {
        state.selectedItemId = state.queue[0].id;
        await loadSelectedItemDetails(true);
      }
      renderQueue();
      if (added > 0) {
        showToast(`成功导入 ${added} 个视频文件`, 'success');
      } else {
        showToast('未新增视频文件（可能已存在或非支持的媒体格式）');
      }
      if (data.errors && data.errors.length > 0) {
        showToast(`${data.errors.length} 个文件解析失败: ${data.errors[0].error}`, 'error');
      }
    } catch (err) {
      showToast(`导入失败: ${err.message}`, 'error');
    }
  }

  function applyBatchSubtitleRule(rule) {
    const matchTrack = (streams) => {
      const pool = streams.filter((s) => s.isText !== false);
      const list = pool.length > 0 ? pool : streams;
      if (list.length === 0) return null;
      const score = (t) => {
        const comb = `${t.language || ''} ${t.title || ''}`.toLowerCase();
        if (rule === 'chs') {
          if (/简体|chs|zh-hans|sc\b|simplified/.test(comb)) return 100;
          if (/中文|汉语|国语|chi|zho|zh\b/.test(comb) && !/繁体|繁體|cht|zh-hant/.test(comb)) return 80;
          return 0;
        }
        if (rule === 'cht') {
          if (/繁体|繁體|cht|zh-hant|tc\b|traditional/.test(comb)) return 100;
          if (/chi|zho|zh/.test(comb)) return 50;
          return 0;
        }
        if (rule === 'eng') {
          return /eng|en\b|english|英语|英文/.test(comb) ? 100 : 0;
        }
        return 10;
      };
      let best = list[0];
      let bestSc = -1;
      for (const s of list) {
        const sc = score(s);
        if (sc > bestSc) {
          bestSc = sc;
          best = s;
        }
      }
      return best;
    };

    for (const item of state.queue) {
      const picked = matchTrack(item.subtitleStreams || []);
      if (picked) {
        item.selectedStreamIndex = picked.index;
        item.selectedStreamCodec = picked.codec;
      }
    }
    renderQueue();
    loadSelectedItemDetails(false);
    showToast('已对队列中全部视频应用字幕匹配规则', 'success');
  }

  function setupDragPositioning() {
    let dragging = false;
    let startClientX = 0;
    let startClientY = 0;
    let startPosX = 50;
    let startPosY = 90;

    els.subtitleOverlay.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      dragging = true;
      startClientX = e.clientX;
      startClientY = e.clientY;
      startPosX = state.style.posXPercent;
      startPosY = state.style.posYPercent;
      els.subtitleOverlay.classList.add('dragging');
      els.subtitleOverlay.setPointerCapture(e.pointerId);
    });

    els.subtitleOverlay.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const rect = els.previewStage.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      const dxPct = ((e.clientX - startClientX) / rect.width) * 100;
      const dyPct = ((e.clientY - startClientY) / rect.height) * 100;

      let nextX = Math.max(5, Math.min(95, startPosX + dxPct));
      let nextY = Math.max(10, Math.min(98, startPosY + dyPct));

      // Snap to horizontal center
      if (Math.abs(nextX - 50) <= 1.2) {
        nextX = 50;
        els.snapGuideV.classList.remove('hidden');
      } else {
        els.snapGuideV.classList.add('hidden');
      }

      if (Math.abs(nextY - 50) <= 1.2) {
        nextY = 50;
        els.snapGuideH.classList.remove('hidden');
      } else {
        els.snapGuideH.classList.add('hidden');
      }

      state.style.posXPercent = Number(nextX.toFixed(1));
      state.style.posYPercent = Number(nextY.toFixed(1));
      syncStyleInputs();
    });

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      els.subtitleOverlay.classList.remove('dragging');
      els.snapGuideV.classList.add('hidden');
      els.snapGuideH.classList.add('hidden');
    };

    els.subtitleOverlay.addEventListener('pointerup', endDrag);
    els.subtitleOverlay.addEventListener('pointercancel', endDrag);
  }

  async function pollBatchStatus() {
    try {
      const data = await api('/api/jobs/status');
      const batch = data.batch;
      if (!batch) return;

      for (const jobItem of batch.items || []) {
        const q = state.queue.find((it) => it.path === jobItem.path);
        if (q) {
          q.jobStatus = jobItem.status;
          q.progress = jobItem.progress;
          q.jobError = jobItem.error;
        }
      }
      renderQueue();

      const doneCount = batch.items.filter((i) => i.status === 'done').length;
      const errCount = batch.items.filter((i) => i.status === 'error').length;
      els.batchProgressSummary.classList.remove('hidden');
      els.batchProgressSummary.textContent = `批量进度: ${doneCount}/${batch.items.length} 完成${errCount ? ` · ${errCount} 失败` : ''}`;

      if (batch.status !== 'running') {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
        els.btnStartBurn.classList.remove('hidden');
        els.btnCancelBurn.classList.add('hidden');
        if (batch.status === 'completed' && errCount === 0) {
          showToast(`批量烧录全部完成！共 ${doneCount} 个文件`, 'success');
        } else if (batch.status === 'cancelled') {
          showToast('批量烧录已取消');
        } else {
          showToast(`任务结束：${doneCount} 成功，${errCount} 失败`, errCount ? 'error' : 'info');
        }
      }
    } catch (_) {
      // Ignore transient poll errors
    }
  }

  function bindEvents() {
    els.btnImportFiles.addEventListener('click', async () => {
      try {
        const data = await api('/api/dialog/files', { method: 'POST', body: '{}' });
        await importPaths(data.paths);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    els.btnImportFolder.addEventListener('click', async () => {
      try {
        const data = await api('/api/dialog/folder', { method: 'POST', body: '{}' });
        await importPaths(data.paths);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    els.btnTogglePathBox.addEventListener('click', () => {
      els.pathImportBox.classList.toggle('hidden');
    });
    els.btnCancelPathBox.addEventListener('click', () => {
      els.pathImportBox.classList.add('hidden');
    });
    els.btnDoPathImport.addEventListener('click', async () => {
      const lines = els.pathImportInput.value
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (lines.length === 0) return;
      await importPaths(lines);
      els.pathImportBox.classList.add('hidden');
    });

    els.btnClearQueue.addEventListener('click', () => {
      state.queue = [];
      state.selectedItemId = null;
      renderQueue();
      loadSelectedItemDetails(false);
    });

    els.btnApplyRuleAll.addEventListener('click', () => {
      applyBatchSubtitleRule(els.batchRuleSelect.value);
    });

    document.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = btn.dataset.preset;
        if (p === 'bottom-center') {
          state.style.posXPercent = 50;
          state.style.posYPercent = 94;
        } else if (p === 'safe-bottom') {
          state.style.posXPercent = 50;
          state.style.posYPercent = 88;
        } else if (p === 'top-center') {
          state.style.posXPercent = 50;
          state.style.posYPercent = 14;
        } else if (p === 'center') {
          state.style.posXPercent = 50;
          state.style.posYPercent = 52;
        }
        syncStyleInputs();
      });
    });

    els.timeSlider.addEventListener('input', () => {
      const item = getSelectedItem();
      state.currentTime = Number(els.timeSlider.value);
      els.timeLabel.textContent = `${formatTime(state.currentTime)} / ${formatTime(item ? item.duration : 0)}`;
      updateCueAtCurrentTime();
      requestPreviewFrame();
    });

    els.btnPrevCue.addEventListener('click', () => {
      if (state.cues.length === 0) return;
      const idx = state.cues.findIndex((c) => c.start >= state.currentTime - 0.5);
      const targetIdx = idx <= 0 ? 0 : idx - 1;
      const cue = state.cues[targetIdx];
      state.currentTime = Number((cue.start + 0.2).toFixed(2));
      const item = getSelectedItem();
      els.timeSlider.value = String(state.currentTime);
      els.timeLabel.textContent = `${formatTime(state.currentTime)} / ${formatTime(item ? item.duration : 0)}`;
      updateCueAtCurrentTime();
      requestPreviewFrame();
    });

    els.btnNextCue.addEventListener('click', () => {
      if (state.cues.length === 0) return;
      const cue = state.cues.find((c) => c.start > state.currentTime + 0.2) || state.cues[state.cues.length - 1];
      state.currentTime = Number((cue.start + 0.2).toFixed(2));
      const item = getSelectedItem();
      els.timeSlider.value = String(state.currentTime);
      els.timeLabel.textContent = `${formatTime(state.currentTime)} / ${formatTime(item ? item.duration : 0)}`;
      updateCueAtCurrentTime();
      requestPreviewFrame();
    });

    els.btnRefreshFrame.addEventListener('click', () => {
      requestPreviewFrame();
    });

    els.btnAutoSize.addEventListener('click', () => {
      const item = getSelectedItem();
      const h = item ? item.height : 1080;
      state.style.fontSize = Math.max(24, Math.round(h * 0.052));
      state.userAdjustedFontSize = false;
      syncStyleInputs();
    });

    els.fontSearch.addEventListener('input', () => {
      renderFontOptions(els.fontSearch.value);
    });

    els.fontSelect.addEventListener('change', () => {
      state.style.fontName = els.fontSelect.value;
      updateSubtitleOverlayStyle();
    });

    els.fontSizeRange.addEventListener('input', () => {
      state.style.fontSize = Number(els.fontSizeRange.value);
      state.userAdjustedFontSize = true;
      syncStyleInputs();
    });

    els.fontSizeInput.addEventListener('change', () => {
      state.style.fontSize = Math.max(12, Math.min(300, Number(els.fontSizeInput.value) || 48));
      state.userAdjustedFontSize = true;
      syncStyleInputs();
    });

    els.btnWeightNormal.addEventListener('click', () => {
      state.style.bold = false;
      syncStyleInputs();
    });
    els.btnWeightBold.addEventListener('click', () => {
      state.style.bold = true;
      syncStyleInputs();
    });

    els.letterSpacingRange.addEventListener('input', () => {
      state.style.letterSpacing = Number(els.letterSpacingRange.value);
      syncStyleInputs();
    });

    els.opacityRange.addEventListener('input', () => {
      state.style.opacity = Number(els.opacityRange.value);
      syncStyleInputs();
    });

    els.primaryColorInput.addEventListener('input', () => {
      state.style.primaryColor = els.primaryColorInput.value.toUpperCase();
      syncStyleInputs();
    });

    els.outlineColorInput.addEventListener('input', () => {
      state.style.outlineColor = els.outlineColorInput.value.toUpperCase();
      syncStyleInputs();
    });

    els.outlineWidthRange.addEventListener('input', () => {
      state.style.outlineWidth = Number(els.outlineWidthRange.value);
      syncStyleInputs();
    });

    els.shadowDepthRange.addEventListener('input', () => {
      state.style.shadowDepth = Number(els.shadowDepthRange.value);
      syncStyleInputs();
    });

    els.posXInput.addEventListener('change', () => {
      state.style.posXPercent = Math.max(0, Math.min(100, Number(els.posXInput.value) || 50));
      syncStyleInputs();
    });

    els.posYInput.addEventListener('change', () => {
      state.style.posYPercent = Math.max(5, Math.min(100, Number(els.posYInput.value) || 90));
      syncStyleInputs();
    });

    els.qualityRange.addEventListener('input', () => {
      els.qualityVal.textContent = els.qualityRange.value;
    });

    els.btnPickOutputDir.addEventListener('click', async () => {
      try {
        const data = await api('/api/dialog/output-folder', { method: 'POST', body: '{}' });
        if (data.folderPath) {
          els.outputDirInput.value = data.folderPath;
        }
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    els.clipEnabledCheck.addEventListener('change', () => {
      els.clipOptions.classList.toggle('hidden', !els.clipEnabledCheck.checked);
      if (els.clipEnabledCheck.checked) {
        els.clipStartInput.value = String(Math.max(0, Math.floor(state.currentTime)));
      }
    });

    els.btnStartBurn.addEventListener('click', async () => {
      if (state.queue.length === 0) return;
      try {
        await api('/api/jobs/start', {
          method: 'POST',
          body: JSON.stringify({
            items: state.queue.map((q) => ({
              path: q.path,
              fileName: q.fileName,
              width: q.width,
              height: q.height,
              duration: q.duration,
              audioStreams: q.audioStreams,
              selectedStreamIndex: q.selectedStreamIndex,
              selectedStreamCodec: q.selectedStreamCodec,
            })),
            style: state.style,
            settings: {
              encoder: els.encoderSelect.value,
              quality: Number(els.qualityRange.value),
              container: els.containerSelect.value,
              outputDir: els.outputDirInput.value.trim(),
              useSourceSubdir: els.useSourceSubdirCheck.checked,
              clipEnabled: els.clipEnabledCheck.checked,
              clipStart: Number(els.clipStartInput.value || 0),
              clipDuration: Number(els.clipDurationInput.value || 20),
            },
          }),
        });
        els.btnStartBurn.classList.add('hidden');
        els.btnCancelBurn.classList.remove('hidden');
        els.batchProgressSummary.classList.remove('hidden');
        els.batchProgressSummary.textContent = `已启动批量任务 (共 ${state.queue.length} 个文件)...`;
        if (state.pollTimer) clearInterval(state.pollTimer);
        state.pollTimer = setInterval(pollBatchStatus, 800);
        pollBatchStatus();
      } catch (err) {
        showToast(`启动失败: ${err.message}`, 'error');
      }
    });

    els.btnCancelBurn.addEventListener('click', async () => {
      try {
        await api('/api/jobs/cancel', { method: 'POST', body: '{}' });
        showToast('正在取消批量任务...');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  async function init() {
    bindEvents();
    setupDragPositioning();

    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => updateSubtitleOverlayStyle()).observe(els.previewStage);
    }
    window.addEventListener('resize', updateSubtitleOverlayStyle);

    try {
      const info = await api('/api/system/info');
      state.system = info;
      if (info.ffmpegOk) {
        els.ffmpegStatus.textContent = 'FFmpeg 就绪';
        els.ffmpegStatus.className = 'pill pill-ok';
      } else {
        els.ffmpegStatus.textContent = '未检测到 FFmpeg';
        els.ffmpegStatus.className = 'pill pill-err';
      }

      els.encoderSelect.innerHTML = '';
      for (const enc of info.encoders || []) {
        const opt = document.createElement('option');
        opt.value = enc.id;
        opt.textContent = enc.label;
        if (enc.id === info.defaultEncoder) opt.selected = true;
        els.encoderSelect.appendChild(opt);
      }

      els.outputDirInput.value = info.defaultOutputDir || '';
      if (Array.isArray(info.fonts) && info.fonts.length > 0) {
        const yahei = info.fonts.find((f) => /yahei|微软雅黑/i.test(f));
        if (yahei) state.style.fontName = yahei;
      }
      renderFontOptions();
      syncStyleInputs();
    } catch (err) {
      els.ffmpegStatus.textContent = '服务连接失败';
      els.ffmpegStatus.className = 'pill pill-err';
      showToast(`初始化失败: ${err.message}`, 'error');
    }
  }

  init();
})();
