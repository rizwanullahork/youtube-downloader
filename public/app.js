(() => {
  const state = {
    currentData: null,
    activeTab: 'video',
    activeTool: 'video',
    lang: 'en',
    activeJobs: new Map(), // rowId -> { status, progress, stage, jobId, error }
  };

  const TOOL_META = {
    video: {
      titleEn: 'YouTube Video Downloader',
      subEn: 'Download YouTube Videos 1080p · 2K · 4K Free',
      titleUr: 'YouTube Video Downloader',
      subUr: 'YouTube Videos 1080p · 2K · 4K Free Download Karein',
      placeholder: 'https://www.youtube.com/watch?v=...',
      defaultTab: 'video',
    },
    mp3: {
      titleEn: 'YouTube to MP3 Converter',
      subEn: 'Convert YouTube Videos & Music to MP3 (128 / 192 / 320 kbps)',
      titleUr: 'YouTube to MP3 Converter',
      subUr: 'Kisi bhi YouTube Video ko MP3 Audio mein Convert Karein',
      placeholder: 'https://www.youtube.com/watch?v=...',
      defaultTab: 'audio',
    },
    shorts: {
      titleEn: 'YouTube Shorts Downloader',
      subEn: 'Save YouTube Shorts in Full HD MP4 without watermark',
      titleUr: 'YouTube Shorts Downloader',
      subUr: 'YouTube Shorts ko HD MP4 mein Download Karein',
      placeholder: 'https://www.youtube.com/shorts/...',
      defaultTab: 'video',
    },
    thumbnail: {
      titleEn: 'YouTube Thumbnail Downloader',
      subEn: 'Download HD, SD & Max-Resolution YouTube Thumbnails in JPG',
      titleUr: 'YouTube Thumbnail Downloader',
      subUr: 'YouTube Videos ke HD Thumbnails Download Karein',
      placeholder: 'https://www.youtube.com/watch?v=...',
      defaultTab: 'thumbnails',
    },
  };

  // Elements
  const urlInput = document.getElementById('urlInput');
  const clearBtn = document.getElementById('clearBtn');
  const fetchForm = document.getElementById('fetchForm');
  const fetchBtn = document.getElementById('fetchBtn');
  const fetchBtnText = document.getElementById('fetchBtnText');
  const errorBox = document.getElementById('errorBox');
  const loadingState = document.getElementById('loadingState');
  const resultSection = document.getElementById('resultSection');

  const videoThumb = document.getElementById('videoThumb');
  const shortBadge = document.getElementById('shortBadge');
  const channelAvatar = document.getElementById('channelAvatar');
  const channelName = document.getElementById('channelName');
  const videoTitle = document.getElementById('videoTitle');
  const videoDesc = document.getElementById('videoDesc');
  const metaDuration = document.getElementById('metaDuration').querySelector('span');
  const metaViews = document.getElementById('metaViews').querySelector('span');
  const metaLikes = document.getElementById('metaLikes').querySelector('span');
  const metaDate = document.getElementById('metaDate').querySelector('span');

  const countVideo = document.getElementById('countVideo');
  const countAudio = document.getElementById('countAudio');
  const countSubtitles = document.getElementById('countSubtitles');
  const countThumbnails = document.getElementById('countThumbnails');
  const formatList = document.getElementById('formatList');
  const anotherBtn = document.getElementById('anotherBtn');

  const heroTitle = document.getElementById('heroTitle');
  const heroSubtitle = document.getElementById('heroSubtitle');
  const helperText = document.getElementById('helperText');
  const langLabel = document.getElementById('langLabel');

  const themeToggleBtn = document.getElementById('themeToggleBtn');
  const langToggleBtn = document.getElementById('langToggleBtn');
  const toolsDropdownBtn = document.getElementById('toolsDropdownBtn');
  const toolsDropdownMenu = document.getElementById('toolsDropdownMenu');
  const helpTipBtn = document.getElementById('helpTipBtn');
  const helpTipDrawer = document.getElementById('helpTipDrawer');

  function formatCompact(num) {
    const n = Number(num);
    if (!n || n <= 0) return '0';
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
    return String(n);
  }

  function formatUploadDate(yyyymmdd) {
    if (!yyyymmdd || String(yyyymmdd).length !== 8) return '—';
    const s = String(yyyymmdd);
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function syncClearButton() {
    clearBtn.classList.toggle('hidden', urlInput.value.trim().length === 0);
  }

  function showError(msg) {
    errorBox.textContent = msg;
    errorBox.classList.remove('hidden');
  }

  function hideError() {
    errorBox.classList.add('hidden');
    errorBox.textContent = '';
  }

  function applyToolAndLang() {
    const meta = TOOL_META[state.activeTool] || TOOL_META.video;
    heroTitle.textContent = state.lang === 'ur' ? meta.titleUr : meta.titleEn;
    heroSubtitle.textContent = state.lang === 'ur' ? meta.subUr : meta.subEn;
    urlInput.placeholder = meta.placeholder;
    langLabel.textContent = state.lang.toUpperCase();
    helperText.textContent =
      state.lang === 'ur'
        ? 'Videos, Shorts, aur YouTube Music links kaam karte hain. Link paste karein aur Download par click karein.'
        : 'Videos, Shorts, and YouTube Music URLs work. Paste the link, then click Download.';
  }

  function switchTool(tool) {
    if (!TOOL_META[tool]) return;
    state.activeTool = tool;
    applyToolAndLang();
    if (state.currentData) {
      setActiveTab(TOOL_META[tool].defaultTab);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
    urlInput.focus();
  }

  function setActiveTab(tab) {
    state.activeTab = tab;
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    renderFormats();
  }

  function triggerBrowserFileDownload(url) {
    const a = document.createElement('a');
    a.href = url;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function renderFormats() {
    if (!state.currentData) return;
    const data = state.currentData;
    let items = [];

    if (state.activeTab === 'video') items = data.formats.video || [];
    else if (state.activeTab === 'audio') items = data.formats.audio || [];
    else if (state.activeTab === 'subtitles') items = data.formats.subtitles || [];
    else if (state.activeTab === 'thumbnails') items = data.thumbnails || [];

    if (items.length === 0) {
      const emptyMsg =
        state.activeTab === 'subtitles'
          ? 'No subtitles or captions were found for this video.'
          : 'No formats available in this category.';
      formatList.innerHTML = `<div class="empty-tab">${emptyMsg}</div>`;
      return;
    }

    if (state.activeTab === 'thumbnails') {
      formatList.innerHTML = items
        .map((item, idx) => {
          const dlHref = `/api/thumbnail?url=${encodeURIComponent(item.url)}&name=${encodeURIComponent(
            `${data.title}-${item.id}`
          )}`;
          return `
            <div class="format-row">
              <div class="thumb-preview-row">
                <img class="thumb-mini" src="${escapeHtml(item.url)}" alt="${escapeHtml(item.label)}" />
                <div class="format-info">
                  <div class="format-top">
                    <span class="format-quality">${escapeHtml(item.label)}</span>
                    <span class="badge badge-instant">Instant</span>
                  </div>
                  <div class="format-sub">${escapeHtml(item.ext)} &middot; ${escapeHtml(item.resolution)}</div>
                </div>
              </div>
              <div class="format-actions">
                <a class="btn-dl ${idx === 0 ? 'featured' : ''}" href="${dlHref}" download>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                  <span>Download</span>
                </a>
              </div>
            </div>
          `;
        })
        .join('');
      return;
    }

    formatList.innerHTML = items
      .map((item, idx) => {
        const job = state.activeJobs.get(item.id);
        const isWorking = job && (job.status === 'starting' || job.status === 'downloading' || job.status === 'processing');
        const isReady = job && job.status === 'ready';
        const isError = job && job.status === 'error';

        const badgeHtml = item.needsProcessing
          ? `<span class="badge">Needs processing</span>`
          : `<span class="badge badge-instant">Direct</span>`;

        const subParts = [item.ext, item.qualityTag, item.sizeText].filter(Boolean);
        const progressHtml = job
          ? `
            <div class="progress-inline">
              <div class="progress-track">
                <div class="progress-fill" style="width: ${Math.max(4, job.progress || 0)}%"></div>
              </div>
              <div class="progress-label">${escapeHtml(isError ? job.error : job.stage)}</div>
            </div>
          `
          : '';

        const saveFallbackHtml = isReady
          ? `<a class="btn-save-fallback" href="/api/download/file/${encodeURIComponent(job.jobId)}">Save file</a>`
          : '';

        const btnLabel = isWorking
          ? `${job.progress || 0}%`
          : isReady
          ? 'Download again'
          : 'Download';

        return `
          <div class="format-row" data-row-id="${escapeHtml(item.id)}">
            <div class="format-info">
              <div class="format-top">
                <span class="format-quality">${escapeHtml(item.label)}</span>
                ${badgeHtml}
              </div>
              <div class="format-sub">${escapeHtml(subParts.join(' · '))}</div>
              ${progressHtml}
            </div>
            <div class="format-actions">
              ${saveFallbackHtml}
              <button
                type="button"
                class="btn-dl ${idx === 0 ? 'featured' : ''}"
                data-download-id="${escapeHtml(item.id)}"
                ${isWorking ? 'disabled' : ''}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                <span>${escapeHtml(btnLabel)}</span>
              </button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  async function startDownload(itemId) {
    if (!state.currentData) return;
    const data = state.currentData;

    let item = null;
    let type = state.activeTab;
    if (type === 'video') item = (data.formats.video || []).find((x) => x.id === itemId);
    else if (type === 'audio') item = (data.formats.audio || []).find((x) => x.id === itemId);
    else if (type === 'subtitles') {
      item = (data.formats.subtitles || []).find((x) => x.id === itemId);
      type = 'subtitle';
    }
    if (!item) return;

    state.activeJobs.set(itemId, {
      status: 'starting',
      progress: 5,
      stage: 'Starting server job...',
      jobId: null,
      error: null,
    });
    renderFormats();

    try {
      const resp = await fetch('/api/download/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: data.url,
          type,
          title: data.title,
          height: item.height,
          progressiveFormatId: item.progressiveFormatId,
          audioFormat: item.audioFormat,
          bitrate: item.bitrate,
          subLang: item.lang,
          subType: item.subType,
        }),
      });
      const json = await resp.json();
      if (!resp.ok || !json.jobId) {
        throw new Error(json.error || 'Could not start download');
      }

      const jobId = json.jobId;
      const es = new EventSource(`/api/download/progress/${encodeURIComponent(jobId)}`);
      es.onmessage = (evt) => {
        try {
          const payload = JSON.parse(evt.data);
          state.activeJobs.set(itemId, {
            status: payload.status,
            progress: payload.progress || 0,
            stage: payload.stage || 'Working...',
            jobId,
            error: payload.error || null,
          });
          renderFormats();

          if (payload.status === 'ready') {
            es.close();
            triggerBrowserFileDownload(`/api/download/file/${encodeURIComponent(jobId)}`);
          } else if (payload.status === 'error') {
            es.close();
          }
        } catch {
          // ignore parse glitches
        }
      };
      es.onerror = () => {
        es.close();
      };
    } catch (err) {
      state.activeJobs.set(itemId, {
        status: 'error',
        progress: 0,
        stage: '',
        jobId: null,
        error: err.message,
      });
      renderFormats();
    }
  }

  function renderResult(data) {
    state.currentData = data;
    state.activeJobs.clear();

    videoThumb.src = data.thumbnail || '';
    shortBadge.classList.toggle('hidden', !data.isShort);
    channelName.textContent = data.channel || 'YouTube';
    channelAvatar.textContent = (data.channel || 'Y').trim().charAt(0).toUpperCase();
    videoTitle.textContent = data.title;
    videoDesc.textContent = data.description || '';

    metaDuration.textContent = data.durationText || '0:00';
    metaViews.textContent = formatCompact(data.viewCount);
    metaLikes.textContent = formatCompact(data.likeCount);
    metaDate.textContent = formatUploadDate(data.uploadDate);

    countVideo.textContent = (data.formats.video || []).length;
    countAudio.textContent = (data.formats.audio || []).length;
    countSubtitles.textContent = (data.formats.subtitles || []).length;
    countThumbnails.textContent = (data.thumbnails || []).length;

    const preferredTab = (TOOL_META[state.activeTool] || TOOL_META.video).defaultTab;
    setActiveTab(preferredTab);
    resultSection.classList.remove('hidden');
  }

  async function handleFetch(e) {
    e.preventDefault();
    const url = urlInput.value.trim();
    if (!url) return;

    hideError();
    resultSection.classList.add('hidden');
    loadingState.classList.remove('hidden');
    fetchBtn.disabled = true;
    fetchBtnText.textContent = 'Fetching...';

    try {
      const resp = await fetch('/api/info', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      const json = await resp.json();
      if (!resp.ok) {
        throw new Error(json.error || 'Failed to load video details.');
      }
      renderResult(json);
    } catch (err) {
      showError(err.message);
    } finally {
      loadingState.classList.add('hidden');
      fetchBtn.disabled = false;
      fetchBtnText.textContent = 'Download';
    }
  }

  // Event Listeners
  urlInput.addEventListener('input', syncClearButton);

  clearBtn.addEventListener('click', () => {
    urlInput.value = '';
    syncClearButton();
    hideError();
    resultSection.classList.add('hidden');
    state.currentData = null;
    urlInput.focus();
  });

  anotherBtn.addEventListener('click', () => {
    urlInput.value = '';
    syncClearButton();
    hideError();
    resultSection.classList.add('hidden');
    state.currentData = null;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    urlInput.focus();
  });

  fetchForm.addEventListener('submit', handleFetch);

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => setActiveTab(btn.dataset.tab));
  });

  formatList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-download-id]');
    if (!btn) return;
    startDownload(btn.dataset.downloadId);
  });

  // Theme Toggle
  const savedTheme = localStorage.getItem('ytsave_theme') || 'light';
  document.documentElement.setAttribute('data-theme', savedTheme);

  themeToggleBtn.addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme');
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('ytsave_theme', next);
  });

  // Language Toggle
  langToggleBtn.addEventListener('click', () => {
    state.lang = state.lang === 'en' ? 'ur' : 'en';
    applyToolAndLang();
  });

  document.querySelectorAll('.footer-lang').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.lang = btn.dataset.lang;
      applyToolAndLang();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  // Dropdown
  toolsDropdownBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    toolsDropdownMenu.classList.toggle('open');
  });

  document.addEventListener('click', () => {
    toolsDropdownMenu.classList.remove('open');
  });

  document.querySelectorAll('[data-tool]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      toolsDropdownMenu.classList.remove('open');
      switchTool(el.dataset.tool);
    });
  });

  // Help Tip Drawer
  helpTipBtn.addEventListener('click', () => {
    helpTipDrawer.classList.toggle('hidden');
  });

  // FAQ Accordion
  document.querySelectorAll('.faq-question').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = btn.closest('.faq-item');
      item.classList.toggle('open');
    });
  });

  applyToolAndLang();
  syncClearButton();
})();
