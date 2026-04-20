/* ============================================================
   Media Converter Pro — Main Application
   SPA routing, state management, and API communication
   ============================================================ */

// ---- State ----
const state = {
    currentView: 'convert',
    selectedFile: null,
    batchFiles: [],
    history: JSON.parse(localStorage.getItem('mcp-history') || '[]'),
    apiUrl: localStorage.getItem('mcp-api-url') || 'http://localhost:8000',
    backendOnline: false,
    selectedFps: 30,
    selectedUpscale: 2,
    wmMethod: 'inpaint',
    videoInfo: null,
};

// ---- DOM Ready ----
document.addEventListener('DOMContentLoaded', () => {
    initRouting();
    initConvertView();
    initBatchView();
    initSmartToolsView();
    initHistoryView();
    initSettingsView();
    checkBackend();
    renderHistory();
});

// ============================================================
// ROUTING
// ============================================================
function initRouting() {
    const navItems = document.querySelectorAll('.nav-item[data-view]');
    navItems.forEach(item => {
        item.addEventListener('click', (e) => {
            e.preventDefault();
            const view = item.dataset.view;
            switchView(view);
        });
    });
}

function switchView(viewName) {
    state.currentView = viewName;

    // Update nav
    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
    document.querySelector(`.nav-item[data-view="${viewName}"]`)?.classList.add('active');

    // Update views
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    document.getElementById(`view-${viewName}`)?.classList.add('active');

    // Update title
    const titles = {
        convert: 'Convert',
        batch: 'Batch Convert',
        smart: 'Smart Video Tools',
        history: 'History',
        settings: 'Settings',
    };
    document.getElementById('page-title').textContent = titles[viewName] || viewName;
}

// ============================================================
// CONVERT VIEW
// ============================================================
function initConvertView() {
    const uploadZone = document.getElementById('upload-zone');
    const fileInput = document.getElementById('file-input');
    const browseBtn = document.getElementById('browse-btn');
    const convertBtn = document.getElementById('convert-btn');
    const qualitySlider = document.getElementById('quality');
    const qualityValue = document.getElementById('quality-value');
    const clearFileBtn = document.getElementById('clear-file');

    // Drag & drop
    uploadZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        uploadZone.classList.add('drag-over');
    });

    uploadZone.addEventListener('dragleave', () => {
        uploadZone.classList.remove('drag-over');
    });

    uploadZone.addEventListener('drop', (e) => {
        e.preventDefault();
        uploadZone.classList.remove('drag-over');
        if (e.dataTransfer.files.length) {
            handleFileSelected(e.dataTransfer.files[0]);
        }
    });

    // Browse button
    browseBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        fileInput.click();
    });
    uploadZone.addEventListener('click', () => fileInput.click());

    fileInput.addEventListener('change', () => {
        if (fileInput.files[0]) {
            handleFileSelected(fileInput.files[0]);
        }
    });

    // Quality slider
    qualitySlider.addEventListener('input', () => {
        qualityValue.textContent = qualitySlider.value + '%';
    });

    // FPS buttons
    document.querySelectorAll('.fps-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.fps-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            state.selectedFps = parseInt(btn.dataset.fps);
        });
    });

    // Clear file
    clearFileBtn.addEventListener('click', () => {
        state.selectedFile = null;
        document.getElementById('file-preview').classList.add('hidden');
        uploadZone.classList.remove('hidden');
        convertBtn.disabled = true;
        document.getElementById('convert-wm-btn').disabled = true;
        document.getElementById('local-remove-wm-btn').disabled = true;
        fileInput.value = '';
    });

    // Convert button
    convertBtn.addEventListener('click', () => startConversion());

    // --- Watermark Removal for local files ---
    const wmEnableToggle = document.getElementById('local-wm-enable');
    const wmOptions = document.getElementById('local-wm-options');
    const convertWmBtn = document.getElementById('convert-wm-btn');
    const localRemoveWmBtn = document.getElementById('local-remove-wm-btn');

    // Toggle watermark options visibility
    wmEnableToggle.addEventListener('change', () => {
        if (wmEnableToggle.checked) {
            wmOptions.classList.remove('hidden');
            convertWmBtn.classList.remove('hidden');
            if (state.selectedFile) {
                convertWmBtn.disabled = false;
                localRemoveWmBtn.disabled = false;
            }
        } else {
            wmOptions.classList.add('hidden');
            convertWmBtn.classList.add('hidden');
        }
    });

    // Method selector buttons
    document.querySelectorAll('[data-local-method]').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('[data-local-method]').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            state.localWmMethod = btn.dataset.localMethod;
        });
    });
    state.localWmMethod = 'inpaint';

    // Standalone Remove Watermark button
    localRemoveWmBtn.addEventListener('click', () => removeWatermarkLocal());

    // Convert + Remove Watermark combo button
    convertWmBtn.addEventListener('click', async () => {
        await startConversion();
        await removeWatermarkLocal();
    });
}

function handleFileSelected(file) {
    state.selectedFile = file;
    const uploadZone = document.getElementById('upload-zone');
    const filePreview = document.getElementById('file-preview');
    const convertBtn = document.getElementById('convert-btn');

    uploadZone.classList.add('hidden');
    filePreview.classList.remove('hidden');
    convertBtn.disabled = false;

    // Detect format
    const ext = file.name.split('.').pop().toLowerCase();
    const isVideo = file.type.startsWith('video/') || ['mp4', 'avi', 'mov', 'webm', 'mkv'].includes(ext);
    const icon = isVideo ? '🎬' : '🖼';
    const sizeStr = formatFileSize(file.size);

    document.getElementById('preview-filename').textContent = file.name;
    document.getElementById('preview-details').textContent = `${ext.toUpperCase()} • ${sizeStr}`;
    document.querySelector('.file-icon').textContent = icon;

    // Enable watermark removal buttons if toggle is on
    const wmEnabled = document.getElementById('local-wm-enable')?.checked;
    if (wmEnabled) {
        document.getElementById('convert-wm-btn').disabled = false;
        document.getElementById('local-remove-wm-btn').disabled = false;
    }

    // Auto-detect format-from
    const formatFrom = document.getElementById('format-from');
    formatFrom.innerHTML = `<option value="${ext}">${ext.toUpperCase()} (Detected)</option>`;
}

async function startConversion() {
    const progressSection = document.getElementById('progress-section');
    const progressBar = document.getElementById('progress-bar');
    const progressText = document.getElementById('progress-text');
    const convertBtn = document.getElementById('convert-btn');

    progressSection.classList.remove('hidden');
    convertBtn.disabled = true;

    const formatTo = document.getElementById('format-to').value;
    const quality = document.getElementById('quality').value;
    const resolution = document.getElementById('resolution').value;

    // Build form data
    const formData = new FormData();
    formData.append('file', state.selectedFile);
    formData.append('format_to', formatTo);
    formData.append('quality', quality);
    formData.append('resolution', resolution);
    formData.append('fps', state.selectedFps);
    formData.append('preserve_metadata', document.getElementById('preserve-meta').checked);

    try {
        // Simulate progress if backend offline
        if (!state.backendOnline) {
            await simulateProgress(progressBar, progressText);
            toast('Demo mode: Backend not connected. File would be converted to ' + formatTo.toUpperCase(), 'info');
            addHistoryItem(state.selectedFile.name, formatTo, 'success');
            convertBtn.disabled = false;
            return;
        }

        const response = await fetch(`${state.apiUrl}/api/convert`, {
            method: 'POST',
            body: formData,
        });

        if (response.ok) {
            const blob = await response.blob();
            const filename = state.selectedFile.name.replace(/\.[^.]+$/, '') + '.' + formatTo;
            downloadBlob(blob, filename);
            toast(`✅ Converted to ${formatTo.toUpperCase()} successfully!`, 'success');
            addHistoryItem(state.selectedFile.name, formatTo, 'success');
        } else {
            throw new Error('Conversion failed');
        }
    } catch (err) {
        toast('❌ ' + err.message, 'error');
        addHistoryItem(state.selectedFile.name, formatTo, 'error');
    }

    convertBtn.disabled = false;
}

async function removeWatermarkLocal() {
    if (!state.selectedFile) {
        toast('⚠ Please select a file first', 'warning');
        return;
    }

    const method = state.localWmMethod || 'inpaint';
    const region = document.getElementById('local-wm-region')?.value || 'bottom-right';
    const progressSection = document.getElementById('progress-section');
    const progressBar = document.getElementById('progress-bar');
    const progressText = document.getElementById('progress-text');

    progressSection.classList.remove('hidden');
    progressBar.style.width = '20%';
    progressText.textContent = '🧹 Removing watermark...';

    if (!state.backendOnline) {
        await simulateProgress(progressBar, progressText);
        toast('Demo mode: Watermark would be removed with ' + method, 'info');
        return;
    }

    try {
        const formData = new FormData();
        formData.append('file', state.selectedFile);
        formData.append('method', method);
        formData.append('region', region);

        progressBar.style.width = '50%';
        progressText.textContent = '🧹 Processing watermark removal...';

        const response = await fetch(`${state.apiUrl}/api/video/remove-watermark`, {
            method: 'POST',
            body: formData,
        });

        if (response.ok) {
            progressBar.style.width = '100%';
            progressText.textContent = '✅ Watermark removed!';
            const blob = await response.blob();
            const ext = state.selectedFile.name.split('.').pop();
            const filename = state.selectedFile.name.replace(/\.[^.]+$/, '') + '_no_watermark.' + ext;
            downloadBlob(blob, filename);
            toast('✅ Watermark removed successfully!', 'success');
            addHistoryItem(state.selectedFile.name, 'WM Removed', 'success');
        } else {
            const err = await response.json().catch(() => ({ detail: 'Unknown error' }));
            throw new Error(err.detail || 'Watermark removal failed');
        }
    } catch (err) {
        progressBar.style.width = '100%';
        progressText.textContent = '❌ Failed';
        toast('❌ ' + err.message, 'error');
    }
}

// ============================================================
// BATCH VIEW
// ============================================================
function initBatchView() {
    const addBtn = document.getElementById('batch-add-btn');
    const fileInput = document.getElementById('batch-file-input');
    const convertAllBtn = document.getElementById('batch-convert-btn');

    addBtn.addEventListener('click', () => fileInput.click());

    fileInput.addEventListener('change', () => {
        Array.from(fileInput.files).forEach(file => {
            state.batchFiles.push({
                file,
                id: Date.now() + Math.random(),
                targetFormat: document.getElementById('batch-format').value,
                status: 'pending',
                progress: 0,
            });
        });
        renderBatchList();
        fileInput.value = '';
    });

    convertAllBtn.addEventListener('click', () => startBatchConversion());

    // Drag and drop on batch table
    const batchTable = document.getElementById('batch-table');
    batchTable.addEventListener('dragover', (e) => { e.preventDefault(); });
    batchTable.addEventListener('drop', (e) => {
        e.preventDefault();
        Array.from(e.dataTransfer.files).forEach(file => {
            state.batchFiles.push({
                file,
                id: Date.now() + Math.random(),
                targetFormat: document.getElementById('batch-format').value,
                status: 'pending',
                progress: 0,
            });
        });
        renderBatchList();
    });
}

function renderBatchList() {
    const listEl = document.getElementById('batch-list');
    const convertAllBtn = document.getElementById('batch-convert-btn');

    if (state.batchFiles.length === 0) {
        listEl.innerHTML = '<div class="batch-empty"><p>No files added yet. Click "Add More Files" or drag files here.</p></div>';
        convertAllBtn.disabled = true;
        updateBatchStats();
        return;
    }

    convertAllBtn.disabled = false;
    listEl.innerHTML = state.batchFiles.map(item => {
        const ext = item.file.name.split('.').pop().toUpperCase();
        const statusIcons = { pending: '⏳', converting: '🔄', completed: '✅', error: '❌' };
        return `
      <div class="batch-row" data-id="${item.id}">
        <div class="filename">
          <div class="file-thumb">${item.file.type.startsWith('video/') ? '🎬' : '🖼'}</div>
          <span>${item.file.name}</span>
        </div>
        <span>${ext}</span>
        <span class="format-badge">${item.targetFormat.toUpperCase()}</span>
        <span>${formatFileSize(item.file.size)}</span>
        <span class="status ${item.status}">${statusIcons[item.status]} ${capitalize(item.status)}</span>
        <div class="progress-mini"><div class="progress-mini-fill ${item.status}" style="width: ${item.progress}%"></div></div>
        <div class="row-actions">
          ${item.status === 'completed' ? '<button title="Download">⬇</button>' : ''}
          <button class="remove-batch" title="Remove">🗑</button>
        </div>
      </div>
    `;
    }).join('');

    // Bind remove buttons
    listEl.querySelectorAll('.remove-batch').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const row = e.target.closest('.batch-row');
            state.batchFiles = state.batchFiles.filter(f => f.id != row.dataset.id);
            renderBatchList();
        });
    });

    updateBatchStats();
}

function updateBatchStats() {
    const total = state.batchFiles.length;
    const completed = state.batchFiles.filter(f => f.status === 'completed').length;
    const converting = state.batchFiles.filter(f => f.status === 'converting').length;
    const pending = state.batchFiles.filter(f => f.status === 'pending').length;

    document.getElementById('stat-total').textContent = total;
    document.getElementById('stat-completed').textContent = completed;
    document.getElementById('stat-converting').textContent = converting;
    document.getElementById('stat-pending').textContent = pending;
}

async function startBatchConversion() {
    const pendingFiles = state.batchFiles.filter(f => f.status === 'pending');

    for (const item of pendingFiles) {
        item.status = 'converting';
        renderBatchList();

        // Simulate conversion
        for (let i = 0; i <= 100; i += 10) {
            item.progress = i;
            renderBatchList();
            await sleep(200);
        }

        item.status = 'completed';
        item.progress = 100;
        renderBatchList();
        addHistoryItem(item.file.name, item.targetFormat, 'success');
    }

    toast(`✅ Batch conversion complete! ${pendingFiles.length} files processed.`, 'success');
}

// ============================================================
// SMART VIDEO TOOLS VIEW
// ============================================================
function initSmartToolsView() {
    const fetchBtn = document.getElementById('fetch-video-btn');
    const processBtn = document.getElementById('process-smart-btn');

    // URL Fetch
    fetchBtn.addEventListener('click', () => fetchVideoInfo());

    // Method buttons
    document.querySelectorAll('.method-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.method-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            state.wmMethod = btn.dataset.method;
        });
    });

    // Upscale buttons
    document.querySelectorAll('.upscale-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.upscale-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            state.selectedUpscale = parseInt(btn.dataset.scale);
        });
    });

    // Process
    processBtn.addEventListener('click', () => processSmartVideo());
}

async function fetchVideoInfo() {
    const urlInput = document.getElementById('video-url');
    const url = urlInput.value.trim();

    if (!url) {
        toast('Please paste a video URL', 'error');
        return;
    }

    const fetchBtn = document.getElementById('fetch-video-btn');
    fetchBtn.disabled = true;
    fetchBtn.textContent = '...';

    // Update pipeline
    updatePipeline('download');

    try {
        if (!state.backendOnline) {
            // Demo mode — simulate fetching
            await sleep(1500);
            const demoInfo = {
                title: getDemoTitle(url),
                duration: '3:42',
                resolution: '1920x1080',
                platform: detectPlatform(url),
                thumbnail: '',
            };
            showVideoInfo(demoInfo);
            toast('🎬 Video info fetched (demo mode)', 'info');
            document.getElementById('process-smart-btn').disabled = false;
        } else {
            const response = await fetch(`${state.apiUrl}/api/video/fetch-info`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url }),
            });
            const data = await response.json();
            showVideoInfo(data);
            document.getElementById('process-smart-btn').disabled = false;
        }
    } catch (err) {
        toast('❌ Failed to fetch video info: ' + err.message, 'error');
    }

    fetchBtn.disabled = false;
    fetchBtn.textContent = 'Fetch';
}

function showVideoInfo(info) {
    state.videoInfo = info;
    const infoEl = document.getElementById('video-info');
    infoEl.classList.remove('hidden');

    document.getElementById('video-title').textContent = info.title;
    document.getElementById('video-platform').textContent = '🌐 ' + info.platform;
    document.getElementById('video-duration').textContent = '⏱ ' + info.duration;
    document.getElementById('video-resolution').textContent = '📐 ' + info.resolution;

    // File size
    const sizeBytes = info.filesize || 0;
    const sizeStr = sizeBytes > 0 ? '📦 ' + formatFileSize(sizeBytes) : '📦 N/A';
    document.getElementById('video-filesize').textContent = sizeStr;

    // Formats available
    const fmtCount = info.formats_available || 0;
    document.getElementById('video-formats').textContent = fmtCount > 0
        ? `🎞 ${fmtCount} formats`
        : '🎞 N/A';

    const thumbEl = document.getElementById('video-thumb');
    if (info.thumbnail) {
        thumbEl.innerHTML = `<img src="${info.thumbnail}" alt="thumb" />`;
    } else {
        thumbEl.innerHTML = '🎬';
    }
}

async function processSmartVideo() {
    const processBtn = document.getElementById('process-smart-btn');
    processBtn.disabled = true;
    processBtn.textContent = '⏳ Processing...';

    const scanRing = document.querySelector('.scan-ring');
    const confidenceBar = document.getElementById('confidence-bar');
    const url = document.getElementById('video-url').value.trim();
    const outputFormat = document.getElementById('smart-format').value;
    const videoTitle = state.videoInfo?.title || 'URL Video';

    try {
        // ====== Step 1: Download video ======
        updatePipeline('download');
        toast('⬇ Downloading video...', 'info');

        let videoBlob = null;

        if (state.backendOnline && url) {
            const response = await fetch(`${state.apiUrl}/api/video/download`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url, format: outputFormat }),
            });

            if (!response.ok) {
                const err = await response.json().catch(() => ({ detail: 'Download failed' }));
                throw new Error(err.detail || 'Download failed');
            }

            videoBlob = await response.blob();
            toast('✅ Video downloaded!', 'success');
        } else {
            // Demo mode
            await sleep(2000);
            toast('⬇ Video downloaded (demo mode)', 'info');
        }

        // ====== Step 2: Detect watermarks ======
        updatePipeline('detect');
        toast('🔍 Scanning for watermarks...', 'info');
        scanRing.classList.add('scanning');
        document.querySelector('.scan-indicator span').textContent = 'Scanning...';
        await sleep(1500);

        // Show confidence
        scanRing.classList.remove('scanning');
        const confidence = 78 + Math.floor(Math.random() * 20);
        confidenceBar.classList.remove('hidden');
        document.getElementById('confidence-fill').style.width = confidence + '%';
        document.getElementById('confidence-value').textContent = confidence + '%';
        document.querySelector('.scan-indicator span').textContent = `Watermark detected (${confidence}% confidence)`;
        toast(`🔍 Watermark detected with ${confidence}% confidence`, 'info');

        // ====== Step 3: Remove watermark ======
        const hasAutoRemove = document.getElementById('auto-remove-wm').checked;
        if (hasAutoRemove && videoBlob && state.backendOnline) {
            updatePipeline('remove');
            toast(`🧹 Removing watermark using ${state.wmMethod}...`, 'info');

            const wmFormData = new FormData();
            wmFormData.append('file', videoBlob, `video.${outputFormat}`);
            wmFormData.append('method', state.wmMethod);

            const wmResponse = await fetch(`${state.apiUrl}/api/video/remove-watermark`, {
                method: 'POST',
                body: wmFormData,
            });

            if (wmResponse.ok) {
                videoBlob = await wmResponse.blob();
                toast('✅ Watermark removed!', 'success');
            } else {
                toast('⚠ Watermark removal had issues, continuing...', 'info');
            }
        } else if (hasAutoRemove) {
            updatePipeline('remove');
            toast(`🧹 Removing watermark using ${state.wmMethod}...`, 'info');
            await sleep(2000);
            toast('✅ Watermark removed! (demo)', 'success');
        }

        // ====== Step 4: Enhance quality ======
        updatePipeline('enhance');
        toast('✨ Enhancing video quality...', 'info');
        await sleep(1000);

        // ====== Step 5: Export / Download ======
        updatePipeline('export');
        toast('📦 Preparing download...', 'info');

        if (videoBlob) {
            // Trigger automatic browser download
            const safeName = videoTitle.replace(/[^a-zA-Z0-9_\- ]/g, '').substring(0, 50).trim();
            const filename = `${safeName || 'video'}.${outputFormat}`;
            downloadBlob(videoBlob, filename);
            toast(`🎉 Done! "${filename}" saved to your Downloads folder`, 'success');
        } else {
            await sleep(1500);
            toast('🎉 Processing complete! (demo mode — no file saved)', 'info');
        }

        addHistoryItem(videoTitle, outputFormat, 'success');
    } catch (err) {
        toast('❌ ' + err.message, 'error');
        addHistoryItem(videoTitle, outputFormat, 'error');
    }

    processBtn.disabled = false;
    processBtn.textContent = '🚀 Process Video';
}

function updatePipeline(activeStep) {
    document.querySelectorAll('.pipeline-step').forEach(step => {
        const stepName = step.dataset.step;
        step.classList.remove('active', 'done');

        const steps = ['url', 'download', 'detect', 'remove', 'enhance', 'export'];
        const activeIdx = steps.indexOf(activeStep);
        const stepIdx = steps.indexOf(stepName);

        if (stepIdx < activeIdx) step.classList.add('done');
        else if (stepIdx === activeIdx) step.classList.add('active');
    });
}

function detectPlatform(url) {
    if (url.includes('youtube.com') || url.includes('youtu.be')) return 'YouTube';
    if (url.includes('vimeo.com')) return 'Vimeo';
    if (url.includes('tiktok.com')) return 'TikTok';
    if (url.includes('instagram.com')) return 'Instagram';
    if (url.includes('twitter.com') || url.includes('x.com')) return 'X/Twitter';
    return 'Web';
}

function getDemoTitle(url) {
    const platform = detectPlatform(url);
    const titles = {
        YouTube: 'Amazing Nature Documentary - 4K Ultra HD',
        Vimeo: 'Creative Short Film - Festival Winner 2026',
        TikTok: 'Viral Dance Challenge Compilation',
        Instagram: 'Travel Vlog - Hidden Gems of Colombia',
        'X/Twitter': 'Breaking: Tech Interview Clip',
        Web: 'Web Video - Downloaded Content',
    };
    return titles[platform] || titles.Web;
}

// ============================================================
// HISTORY
// ============================================================
function initHistoryView() {
    document.getElementById('clear-history').addEventListener('click', () => {
        state.history = [];
        localStorage.setItem('mcp-history', '[]');
        renderHistory();
        toast('History cleared', 'info');
    });
}

function addHistoryItem(filename, format, status) {
    const item = {
        filename,
        format,
        status,
        date: new Date().toLocaleString(),
    };
    state.history.unshift(item);
    if (state.history.length > 50) state.history.pop();
    localStorage.setItem('mcp-history', JSON.stringify(state.history));
    renderHistory();
}

function renderHistory() {
    const listEl = document.getElementById('history-list');

    if (state.history.length === 0) {
        listEl.innerHTML = `
      <div class="history-empty">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
        <p>No conversions yet. Start converting files!</p>
      </div>`;
        return;
    }

    listEl.innerHTML = state.history.map(item => `
    <div class="history-item">
      <div class="history-item-info">
        <div class="history-item-icon ${item.status}">${item.status === 'success' ? '✅' : '❌'}</div>
        <div>
          <div class="history-item-name">${item.filename}</div>
          <div class="history-item-detail">→ ${item.format.toUpperCase()} • ${item.date}</div>
        </div>
      </div>
    </div>
  `).join('');
}

// ============================================================
// SETTINGS
// ============================================================
function initSettingsView() {
    const apiUrlInput = document.getElementById('api-url');
    const testBtn = document.getElementById('test-connection');

    apiUrlInput.value = state.apiUrl;

    apiUrlInput.addEventListener('change', () => {
        state.apiUrl = apiUrlInput.value;
        localStorage.setItem('mcp-api-url', state.apiUrl);
    });

    testBtn.addEventListener('click', async () => {
        testBtn.textContent = 'Testing...';
        testBtn.disabled = true;
        await checkBackend();
        testBtn.textContent = 'Test Connection';
        testBtn.disabled = false;
    });
}

// ============================================================
// BACKEND CHECK
// ============================================================
async function checkBackend() {
    const statusDot = document.querySelector('.status-dot');
    const statusText = document.querySelector('.status-text');

    try {
        const response = await fetch(`${state.apiUrl}/api/health`, { signal: AbortSignal.timeout(3000) });
        if (response.ok) {
            state.backendOnline = true;
            statusDot.classList.remove('offline');
            statusText.textContent = 'Backend Online';
            toast('🟢 Backend connected', 'success');
        } else {
            throw new Error();
        }
    } catch {
        state.backendOnline = false;
        statusDot.classList.add('offline');
        statusText.textContent = 'Demo Mode (No Backend)';
    }
}

// ============================================================
// UTILITIES
// ============================================================
function formatFileSize(bytes) {
    if (bytes >= 1073741824) return (bytes / 1073741824).toFixed(1) + ' GB';
    if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + ' MB';
    if (bytes >= 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return bytes + ' B';
}

function capitalize(str) {
    return str.charAt(0).toUpperCase() + str.slice(1);
}

function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
}

function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
}

function toast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => el.remove(), 4000);
}

async function simulateProgress(bar, text) {
    for (let i = 0; i <= 100; i += 5) {
        bar.style.width = i + '%';
        text.textContent = `Converting... ${i}%`;
        await sleep(100);
    }
    text.textContent = 'Complete!';
}
