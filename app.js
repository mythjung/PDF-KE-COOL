(function () {
  'use strict';

  /* =========================================================================
   * PWA & GOOGLE OAUTH 2.0 CONFIGURATION (GitHub Pages Deployment)
   * ========================================================================= */
  var PWA_CONFIG = {
    // 1. Google Cloud Console > 사용자 인증 정보 > OAuth 2.0 웹 클라이언트 ID를 아래에 입력하세요.
    //    (비워두거나 기본값 그대로 두면 오프라인 로컬 전용 PWA로 정상 작동합니다.)
    GOOGLE_CLIENT_ID: 'YOUR_GOOGLE_OAUTH_CLIENT_ID.apps.googleusercontent.com',
    // 2. 특정 회사 Google Workspace 도메인으로 로그인을 제한하려면 예: 'koreanair.com' 입력 (제한 없음: '')
    HOSTED_DOMAIN: '',
    DRIVE_SCOPE: 'https://www.googleapis.com/auth/drive'
  };

  var PWA_TOKEN_CACHE_KEY = 'pdf_ke_cool_pwa_oauth_v1';
  var _gisTokenClient = null;
  var _gisPendingResolve = null;
  var _gisPendingReject = null;
  var _deferredInstallPrompt = null;


  // PDF.js Worker & CMap Configuration (CJK/한글 완벽 지원)
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  var PDFJS_CMAP_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/cmaps/';
  var PDFJS_STD_FONT_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/standard_fonts/';

  // Embeddable Vector Font CDN Map
  var VECTOR_FONT_URLS = {
    NotoSansKR: 'https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/notosanskr/NotoSansKR%5Bwght%5D.ttf',
    NotoSerifKR: 'https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/notoserifkr/NotoSerifKR%5Bwght%5D.ttf'
  };

  function createDefaultWatermark() {
    return {
      enabled: false,
      type: 'text',
      text: '대외비 / CONFIDENTIAL',
      fontKey: 'sys:Malgun Gothic',
      fontSize: 48,
      color: '#051766',
      imageDataUrl: null,
      imageName: '',
      imageScale: 45,
      layout: 'center',
      scope: 'all',
      targetPageUid: null,
      opacity: 20,
      angle: -45
    };
  }

  function createDefaultSecurity() {
    return {
      mode: 'none',
      userPassword: '',
      ownerPassword: '',
      allowPrint: true,
      allowCopy: true,
      allowModify: true
    };
  }

  // Global Application State
  var state = {
    theme: 'light',
    wsMode: 'read', // 'read' | 'write' | 'edit'
    darkPdfEnabled: true,
    tool: 'select', // 'select' | 'hand' | 'text' | 'highlight' | 'pen' | 'shape' | 'snapshot'
    organizerActive: false,
    orgZoom: 1.0,
    currentPageTextItems: [],
    tabs: [],       // Multi-PDF open tabs
    activeTabId: null,
    recentClosed: [], // Up to 10 recently closed PDF files
    recentMemoryBytes: new Map(), // recentId -> Uint8Array (session fast cache)
    sourceDocs: {}, // id -> { id, name, bytes: Uint8Array, pdfJsDoc, wasEncrypted: boolean, openPassword: string }
    pages: [],      // [{ uid, sourceDocId, sourcePageIndex, isBlank, blankW, blankH, rotation, overlays: [] }]
    outlines: [],      // PDF 내장 목차 트리 (읽기 전용, 초기 모두 접힘)
    userBookmarks: [], // 사용자 북마크 목록 [{ id, title, pageUid }]
    bookmarksModified: false,
    currentPageIdx: 0,
    selectedPageUids: new Set(),
    selectedOverlayId: null,
    zoom: 1.0,
    zoomMode: 'manual', // 'manual' | 'fit-width' | 'fit-page'
    viewMode: 'continuous', // 'continuous' | 'single' | 'two-page' (persisted in localStorage)
    multiGridSig: '',
    multiRenderGen: 0,
    multiDockedIdx: -1,
    multiObserver: null,
    multiRenderedSet: new Set(),
    isActivelyDrawing: false,
    sessionRestoring: false,
    bootRestoreDone: false,
    noteLibraryList: [],
    fullscreenView: false,
    docsLib: {
      activeFolderId: '__all__', // '__all__' | '__unfiled__' | folderId
      typeFilter: 'all',         // 'all' | 'pdf' | 'note'
      sortBy: 'updated-desc',    // 'updated-desc' | 'title-asc' | 'type-pdf' | 'type-note' | 'pages-desc'
      folders: [],
      selectedIds: new Set(),
      pendingFolderId: null,
      moveDocId: null
    },
    dictation: {
      lang: 'ko-KR'
    },
    dualView: {
      active: false,
      activeSide: 'left',
      organizerActive: false,
      lastEditedTabId: null,
      dualSelected: null, // { side, tabId, pageIdx, overlayId }
      syncScroll: false,
      preLeftCollapsed: false,
      preRightCollapsed: false,
      left: { tabId: null, pageIdx: 0, zoom: 1.0, zoomMode: 'fit-width', orgZoom: 1.0, observer: null, renderedSet: new Set(), renderGen: 0, slots: [], orgSortable: null },
      right: { tabId: null, pageIdx: 0, zoom: 1.0, zoomMode: 'fit-width', orgZoom: 1.0, observer: null, renderedSet: new Set(), renderGen: 0, slots: [], orgSortable: null }
    },
    docMeta: {
      name: '',
      source: 'local', // 'local' | 'drive'
      driveFileId: null,
      driveParentId: 'root',
      wasEncrypted: false,
      openPassword: '',
      fileSize: 0,
      pdfMeta: null,
      isNote: false,
      noteConfig: null
    },
    snapTool: {
      dpi: 300,
      autoCopy: true
    },
    lastSnapshot: {
      blob: null,
      dataUrl: null,
      text: ''
    },
    returnToSaveAfterSecurity: false,
    // Tool Presets for Highlighter, General Pen & Shapes
    hlTool: {
      mode: 'smart',    // 'smart' | 'line' | 'freehand'
      color: '#fff033',
      opacity: 42,
      width: 16
    },
    penTool: {
      activeMode: 'ballpoint',   // 'ballpoint' | 'fountain' | 'pencil' | 'highlighter' | 'eraser'
      lastDrawMode: 'ballpoint', // remembers last non-eraser mode for auto-return
      style: 'ballpoint',        // 'ballpoint' | 'fountain' | 'pencil'
      color: '#111111',
      width: 2.5,
      opacity: 100,
      eraserSize: 16,
      eraserAutoReturn: true,
      stylusOnly: false,
      stylusDetected: false,
      userDisabledStylusOnly: false,
      lastPointerType: '',
      activePenPointerId: null,
      activePenDownTs: 0,
      lastPenActivityTs: 0,
      activePresetId: null,
      presetPopoverPinned: false
    },
    penPresets: [],
    shapeTool: {
      kind: 'rect',     // 'rect' | 'roundrect' | 'ellipse' | 'triangle' | 'diamond' | 'star' | 'callout' | 'line' | 'arrow' | 'dblarrow' | 'freehand'
      strokeColor: '#e5484d',
      strokeWidth: 2.5,
      strokeDash: 'solid', // 'solid' | 'dashed' | 'dotted'
      fillEnabled: false,
      fillColor: '#5b7cff',
      opacity: 100
    },
    noteCreator: {
      template: 'ruled',
      bgColor: '#ffffff'
    },
    importModal: {
      srcTabId: null,
      selectedUids: new Set()
    },
    // Document Watermark Settings
    watermark: {
      enabled: false,
      type: 'text',     // 'text' | 'image'
      text: '대외비 / CONFIDENTIAL',
      fontKey: 'sys:Malgun Gothic',
      fontSize: 48,
      color: '#051766',
      imageDataUrl: null,
      imageName: '',
      imageScale: 45,
      layout: 'center', // 'center' | 'tile' | 'top' | 'bottom'
      scope: 'all',     // 'all' | 'current' | 'selected'
      targetPageUid: null,
      opacity: 20,
      angle: -45
    },
    // PDF Security (Password Encrypt / Decrypt)
    security: {
      mode: 'none',     // 'none' | 'encrypt'
      userPassword: '',
      ownerPassword: '',
      allowPrint: true,
      allowCopy: true,
      allowModify: true
    },
    history: [],
    historyIdx: -1,
    searchQuery: '',
    searchMatchesByPage: {}, // pageUid -> [{ x, y, w, h }]
    thumbCache: new Map(),   // cacheKey -> dataUrl
    vectorFontCache: new Map(), // key -> ArrayBuffer
    customFontBuffers: new Map(), // name -> ArrayBuffer
    // Google Drive Context
    oauthToken: null,
    driveRootId: 'root',
    drivePath: [{ id: 'root', name: '내 드라이브' }],
    driveSelectedFile: null,
    // Signature Modal State
    sigTab: 'draw',
    sigInkColor: '#111111',
    sigUploadDataUrl: null,
    // Save Modal State
    saveTarget: 'drive',
    saveDialogKind: 'normal' // 'normal' | 'optimize'
  };

  function $(id) { return document.getElementById(id); }
  function uid() { return 'id_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }

  /* =========================================================================
   * 1. UTILITIES: TOAST, LOADING, MODALS, THEME, ESCAPE HELPERS
   * ========================================================================= */
  function escapeHtml(str) {
    var map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    var re = new RegExp('[&<>"' + "'" + ']', 'g');
    return String(str).replace(re, function (m) { return map[m]; });
  }

  function escapeRegex(str) {
    var re = new RegExp('[.*+?^${}()|[\\]\\\\]', 'g');
    return String(str).replace(re, '\\$&');
  }

  function toast(msg, type) {
    var kind = type || 'info';
    var el = document.createElement('div');
    el.className = 'toast ' + kind;
    el.textContent = msg;
    $('toastContainer').appendChild(el);
    setTimeout(function () {
      el.style.opacity = '0';
      el.style.transform = 'translateY(8px)';
      el.style.transition = 'all 0.2s';
      setTimeout(function () { el.remove(); }, 220);
    }, 3400);
  }

  function setLoading(visible, text) {
    $('loadingText').textContent = text || '처리 중...';
    $('loadingOverlay').classList.toggle('visible', visible);
  }

  function openModal(id) { $(id).classList.add('open'); }
  function closeModal(id) { $(id).classList.remove('open'); }

  function showAppConfirmModal(opts) {
    var cfg = opts || {};
    return new Promise(function (resolve) {
      $('appConfirmTitle').textContent = cfg.title || '확인';
      $('appConfirmMessage').textContent = cfg.message || '';
      var okBtn = $('btnAppConfirmOk');
      var iconEl = $('appConfirmIcon');
      okBtn.textContent = cfg.confirmText || '확인';
      var isDanger = cfg.danger !== false;
      okBtn.className = 'btn ' + (isDanger ? 'btn-danger' : 'btn-primary');
      if (iconEl) iconEl.className = 'confirm-dialog-icon' + (isDanger ? '' : ' info');
      openModal('modalAppConfirm');
      setTimeout(function () { okBtn.focus(); }, 40);

      function done(result) {
        $('btnAppConfirmOk').onclick = null;
        $('btnAppConfirmCancel').onclick = null;
        $('btnAppConfirmClose').onclick = null;
        window.removeEventListener('keydown', onKey);
        closeModal('modalAppConfirm');
        resolve(result);
      }
      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); done(false); }
        else if (e.key === 'Enter') { e.preventDefault(); done(true); }
      }
      $('btnAppConfirmOk').onclick = function () { done(true); };
      $('btnAppConfirmCancel').onclick = function () { done(false); };
      $('btnAppConfirmClose').onclick = function () { done(false); };
      window.addEventListener('keydown', onKey);
    });
  }

  function showAppPromptModal(opts) {
    var cfg = opts || {};
    return new Promise(function (resolve) {
      $('appPromptTitle').textContent = cfg.title || '입력';
      $('appPromptDesc').textContent = cfg.desc || '';
      $('appPromptDesc').classList.toggle('hidden', !cfg.desc);
      var inp = $('appPromptInput');
      inp.value = cfg.defaultValue || '';
      inp.placeholder = cfg.placeholder || '';
      $('btnAppPromptOk').textContent = cfg.confirmText || '확인';
      openModal('modalAppPrompt');
      setTimeout(function () { inp.focus(); inp.select(); }, 50);

      function done(val) {
        $('btnAppPromptOk').onclick = null;
        $('btnAppPromptCancel').onclick = null;
        $('btnAppPromptClose').onclick = null;
        inp.onkeydown = null;
        closeModal('modalAppPrompt');
        resolve(val);
      }
      $('btnAppPromptOk').onclick = function () { done(inp.value); };
      $('btnAppPromptCancel').onclick = function () { done(null); };
      $('btnAppPromptClose').onclick = function () { done(null); };
      inp.onkeydown = function (e) {
        if (e.key === 'Enter') { e.preventDefault(); done(inp.value); }
        else if (e.key === 'Escape') { e.preventDefault(); done(null); }
      };
    });
  }

  var _fsGuideTimer = null;

  function showFullscreenGuideModal() {
    var guide = $('fullscreenGuideModal');
    if (!guide) return;
    if (_fsGuideTimer) clearTimeout(_fsGuideTimer);
    guide.classList.remove('hidden');
    _fsGuideTimer = setTimeout(function () {
      _fsGuideTimer = null;
      if ($('fullscreenGuideModal')) $('fullscreenGuideModal').classList.add('hidden');
    }, 2800);
  }

  function hideFullscreenGuideModal() {
    if (_fsGuideTimer) {
      clearTimeout(_fsGuideTimer);
      _fsGuideTimer = null;
    }
    if ($('fullscreenGuideModal')) $('fullscreenGuideModal').classList.add('hidden');
  }

  function enterFullscreenView() {
    if (!state.pages.length && !state.tabs.length) return;
    if (state.organizerActive) closeInlineOrganizer(false);
    if (state.dualView.active && state.dualView.organizerActive) toggleDualOrganizer(false);
    closePenPresetPopover(true);
    state.fullscreenView = true;
    document.documentElement.setAttribute('data-fullscreen-view', 'true');
    if ($('btnFullscreenView')) $('btnFullscreenView').classList.add('btn-dual-active');
    if ($('btnExitFullscreenFloat')) $('btnExitFullscreenFloat').classList.remove('hidden');
    showFullscreenGuideModal();

    setTimeout(function () {
      if (state.dualView.active) {
        if (state.dualView.left.zoomMode !== 'manual') rebuildDualPane('left', true);
        if (state.dualView.right.zoomMode !== 'manual') rebuildDualPane('right', true);
      } else if (state.pages.length && state.zoomMode !== 'manual') {
        state.multiGridSig = '';
        renderCurrentPage({ scrollToPage: false });
      }
    }, 120);
  }

  function exitFullscreenView() {
    if (!state.fullscreenView) return;
    state.fullscreenView = false;
    hideFullscreenGuideModal();
    document.documentElement.removeAttribute('data-fullscreen-view');
    if ($('btnFullscreenView')) $('btnFullscreenView').classList.remove('btn-dual-active');
    if ($('btnExitFullscreenFloat')) $('btnExitFullscreenFloat').classList.add('hidden');

    setTimeout(function () {
      positionPenPresetPopover();
      if (state.dualView.active) {
        if (state.dualView.left.zoomMode !== 'manual') rebuildDualPane('left', true);
        if (state.dualView.right.zoomMode !== 'manual') rebuildDualPane('right', true);
      } else if (state.pages.length && state.zoomMode !== 'manual') {
        state.multiGridSig = '';
        renderCurrentPage({ scrollToPage: false });
      }
    }, 140);
  }

  function syncDarkPdfAttribute() {
    var active = (state.theme === 'dark' && !!state.darkPdfEnabled);
    document.documentElement.setAttribute('data-dark-pdf', active ? 'true' : 'false');
    var btn = $('btnDarkPdfToggle');
    if (btn) {
      btn.classList.toggle('hidden', state.theme !== 'dark');
      btn.classList.toggle('btn-darkpdf-active', active);
      btn.setAttribute('data-tooltip', active ? 'PDF 문서 다크 배경 켜짐 (클릭하여 원본 밝기로 보기)' : 'PDF 문서 다크 배경 꺼짐 (클릭하여 어둡게 반전)');
    }
  }

  function applyTheme(themeName, persist) {
    state.theme = (themeName === 'dark') ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', state.theme);
    $('iconSun').classList.toggle('hidden', state.theme === 'dark');
    $('iconMoon').classList.toggle('hidden', state.theme === 'light');
    syncDarkPdfAttribute();
    if (persist) {
      try { localStorage.setItem('pdf_ke_cool_theme_v2', state.theme); } catch (_) {}
      markPrefsChangedAndScheduleSync();
    }
  }

  function toggleTheme() {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark', true);
  }

  function toggleDarkPdfMode() {
    state.darkPdfEnabled = !state.darkPdfEnabled;
    try { localStorage.setItem('pdf_ke_cool_dark_pdf_v1', state.darkPdfEnabled ? '1' : '0'); } catch (_) {}
    syncDarkPdfAttribute();
    markPrefsChangedAndScheduleSync();
  }

  var VIEW_MODE_STORAGE_KEY = 'pdf_ke_cool_view_mode_v1';
  var ZOOM_PREF_STORAGE_KEY = 'pdf_ke_cool_zoom_pref_v1';

  function loadPersistedViewPrefs() {
    var vm = 'continuous';
    var zm = 'manual';
    var z = 1.0;
    try {
      var savedVm = localStorage.getItem(VIEW_MODE_STORAGE_KEY);
      if (savedVm === 'single' || savedVm === 'continuous' || savedVm === 'two-page') {
        vm = savedVm;
      }
      var rawZoom = localStorage.getItem(ZOOM_PREF_STORAGE_KEY);
      if (rawZoom) {
        var zp = JSON.parse(rawZoom);
        if (zp && (zp.zoomMode === 'manual' || zp.zoomMode === 'fit-width' || zp.zoomMode === 'fit-page')) {
          zm = zp.zoomMode;
        }
        if (zp && typeof zp.zoom === 'number' && zp.zoom >= 0.3 && zp.zoom <= 3.0) {
          z = zp.zoom;
        }
      }
    } catch (_) {}
    try {
      var savedOrgZ = parseFloat(localStorage.getItem('pdf_ke_cool_org_zoom_v1'));
      if (!isNaN(savedOrgZ) && savedOrgZ >= 0.5 && savedOrgZ <= 2.2) {
        state.orgZoom = savedOrgZ;
        state.dualView.left.orgZoom = savedOrgZ;
        state.dualView.right.orgZoom = savedOrgZ;
      }
      var savedAutoRet = localStorage.getItem('pdf_ke_cool_eraser_autoreturn_v1');
      if (savedAutoRet === '0' || savedAutoRet === '1') {
        state.penTool.eraserAutoReturn = (savedAutoRet === '1');
      }
      var savedDarkPdf = localStorage.getItem('pdf_ke_cool_dark_pdf_v1');
      if (savedDarkPdf === '0' || savedDarkPdf === '1') {
        state.darkPdfEnabled = (savedDarkPdf === '1');
      }
      var savedStylus = localStorage.getItem('pdf_ke_cool_stylus_only_v1');
      if (savedStylus === '1') {
        state.penTool.stylusOnly = true;
      } else if (savedStylus === '0') {
        state.penTool.stylusOnly = false;
        state.penTool.userDisabledStylusOnly = true;
      }
      var savedPin = localStorage.getItem('pdf_ke_cool_pen_popover_pinned_v1');
      if (savedPin === '1') {
        state.penTool.presetPopoverPinned = true;
      }
    } catch (_) {}
    state.viewMode = vm;
    state.zoomMode = zm;
    state.zoom = z;
    syncViewModeButtonsUI();
  }

  function persistViewModePref() {
    try { localStorage.setItem(VIEW_MODE_STORAGE_KEY, state.viewMode); } catch (_) {}
    markPrefsChangedAndScheduleSync();
  }

  function persistZoomPref() {
    try {
      localStorage.setItem(ZOOM_PREF_STORAGE_KEY, JSON.stringify({
        zoomMode: state.zoomMode,
        zoom: state.zoom
      }));
    } catch (_) {}
    markPrefsChangedAndScheduleSync();
  }

  function syncViewModeButtonsUI() {
    var btns = document.querySelectorAll('#viewModeGroup [data-viewmode]');
    btns.forEach(function (b) {
      b.classList.toggle('active', b.dataset.viewmode === state.viewMode);
    });
  }


  /* =========================================================================
   * 1E. V3.0 WORKSPACE 3-MODE ENGINE (READ / WRITE / EDIT)
   * ========================================================================= */
  var WS_MODE_STORAGE_KEY = 'pdf_ke_cool_ws_mode_v1';
  var PDF_KE_COOL_PROJECT_FILE = 'pdf_ke_cool_project.json';

  function syncOrganizerModeLabels() {
    var isRead = (state.wsMode === 'read');
    var orgRail = $('btnToolOrganizer');
    if (orgRail) {
      orgRail.setAttribute('data-tooltip', isRead ? '전체 페이지 보기 (읽기 전용)' : '전체 페이지 편집기 (순서·PDF 페이지 끼워넣기·삭제)');
    }
    var orgTitle = $('orgTitleText');
    if (orgTitle) orgTitle.textContent = isRead ? '전체 페이지 보기 (읽기 전용)' : '전체 페이지 편집기';
    var orgHint = $('orgFooterHintText');
    if (orgHint) {
      orgHint.textContent = isRead
        ? '페이지를 클릭하면 해당 페이지로 즉시 이동합니다. (읽기 모드에서는 편집이 잠겨 있습니다)'
        : '마우스로 끌거나 태블릿에서는 카드를 길게 누른 뒤 끌어 순서를 재배치하세요. (더블클릭: 해당 페이지 이동)';
    }
    var dualLabel = $('dualOrgToggleLabel');
    if (dualLabel) dualLabel.textContent = isRead ? '전체 페이지 보기' : '전체 페이지 편집기';
  }

  function applyWorkspaceMode(mode, persist, skipPanelLayout) {
    if (mode !== 'read' && mode !== 'write' && mode !== 'edit') mode = 'read';
    var prevMode = state.wsMode;
    state.wsMode = mode;
    document.documentElement.setAttribute('data-wsmode', mode);

    document.querySelectorAll('#workspaceModeGroup .ws-mode-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.wsmode === mode);
    });

    if (persist) {
      try { localStorage.setItem(WS_MODE_STORAGE_KEY, mode); } catch (_) {}
    }

    syncOrganizerModeLabels();

    if (mode === 'read') {
      closePenPresetPopover(true);
      if (state.tool === 'pen' || state.tool === 'shape' || state.tool === 'text') {
        setTool('select');
      }
      // Req 10: Switching from edit/write into read mode auto-closes organizer edit screen!
      if (prevMode !== 'read') {
        if (state.organizerActive) closeInlineOrganizer(false);
        if (state.dualView.active && state.dualView.organizerActive) toggleDualOrganizer(false);
      }
      // Req 3: Read mode opens Left panel & collapses Right panel
      if (!skipPanelLayout && !state.dualView.active) {
        $('leftPanel').classList.remove('collapsed');
        $('rightPanel').classList.add('collapsed');
      }
    } else if (mode === 'write') {
      if (!skipPanelLayout && !state.dualView.active) {
        $('leftPanel').classList.add('collapsed');
        $('rightPanel').classList.add('collapsed');
      }
      // Req 1: In Write Mode, pen presets dock cleanly inside Left Rail bottom (hide floating popover!)
      closePenPresetPopover(true);
      if (state.pages.length && !state.organizerActive) {
        if (state.tool !== 'pen' && state.tool !== 'shape' && state.tool !== 'text') {
          setTool('pen');
        }
      }
      renderPenPresetsUI();
      if (state.organizerActive) renderThumbnails('organizerGrid');
      if (state.dualView.active && state.dualView.organizerActive) refreshBothDualOrganizerPanes();
    } else if (mode === 'edit') {
      // Req 3: Edit mode opens BOTH Left and Right panels!
      if (!skipPanelLayout && !state.dualView.active) {
        $('leftPanel').classList.remove('collapsed');
        $('rightPanel').classList.remove('collapsed');
      }
      if (state.organizerActive) renderThumbnails('organizerGrid');
      if (state.dualView.active && state.dualView.organizerActive) refreshBothDualOrganizerPanes();
    }

    syncQuickNoteAddPageBtn();
    setTimeout(function () {
      positionPenPresetPopover();
      // Req 4: Never interrupt an active pen stroke with an async resize re-render!
      if (!state.isActivelyDrawing && state.pages.length && state.zoomMode !== 'manual' && !state.dualView.active && !state.organizerActive) {
        renderCurrentPage({ scrollToPage: false });
      }
    }, 200);
    scheduleSessionSave();
  }

  function loadPersistedWorkspaceMode() {
    // Req 3: Always start fresh in Read mode by default (Left panel open, Right panel closed)
    applyWorkspaceMode('read', false, false);
  }

  function syncNoteBottomAddButton() {
    var wrap = $('noteBottomAddWrap');
    if (!wrap) return;
    var show = !!(state.pages.length > 0 && state.docMeta && state.docMeta.isNote && !state.dualView.active && !state.organizerActive);
    wrap.classList.toggle('hidden', !show);
  }

  function syncQuickNoteAddPageBtn() {
    var grp = $('quickNoteAddGroup');
    if (grp) {
      var show = state.pages.length > 0 && (state.docMeta.isNote || state.wsMode === 'write');
      grp.classList.toggle('hidden', !show);
    }
    syncNoteBottomAddButton();
  }

  async function appendIdenticalNotePageToTab(tabObj) {
    if (!tabObj || !tabObj.pages || !tabObj.pages.length) return;
    if (tabObj.id === state.activeTabId) syncCurrentStateToTab();
    var refPage = tabObj.pages[tabObj.pages.length - 1];
    var cfg = (refPage && refPage.isBlank)
      ? {
          template: refPage.noteTemplate || 'blank',
          bgColor: refPage.noteBgColor || '#ffffff',
          widthPt: refPage.blankW || 595.28,
          heightPt: refPage.blankH || 841.89
        }
      : (tabObj.docMeta && tabObj.docMeta.noteConfig) || { template: 'ruled', bgColor: '#ffffff', widthPt: 595.28, heightPt: 841.89 };

    tabObj.pages.push(createNotePageObject(cfg));
    var newIdx = tabObj.pages.length - 1;
    tabObj.currentPageIdx = newIdx;
    pushHistoryForTab(tabObj);

    if (state.dualView.active) {
      state.dualView.lastEditedTabId = tabObj.id;
      refreshDualViewDocSelectors();
      renderDocTabs();
      ['left', 'right'].forEach(function (side) {
        if (state.dualView[side].tabId === tabObj.id) {
          state.dualView[side].pageIdx = newIdx;
          if (state.dualView.organizerActive) renderDualOrganizerPane(side);
          else rebuildDualPane(side, true);
        }
      });
      return;
    }

    if (tabObj.id === state.activeTabId) {
      applyTabToCurrentState(tabObj);
      state.multiGridSig = '';
      renderDocTabs();
      await renderThumbnails('thumbList');
      if (state.organizerActive) {
        await renderThumbnails('organizerGrid');
        updateOrganizerCountInfo();
      } else {
        await renderCurrentPage({ scrollToPage: true });
      }
    }
  }

  /* =========================================================================
   * 1F. V3.0 NOTE TEMPLATES ENGINE (6 VECTOR TEMPLATES: CANVAS + PDF-LIB)
   * ========================================================================= */
  var NOTE_PAPER_SIZES = {
    'a4-p': { w: 595.28, h: 841.89 },
    'a4-l': { w: 841.89, h: 595.28 },
    'b5-p': { w: 498.90, h: 708.66 },
    'wide-16-9': { w: 960.0, h: 540.0 }
  };

  function drawNoteTemplateOnContext(ctx, widthPx, heightPx, scalePtToPx, template, bgColor) {
    var tpl = template || 'blank';
    var bg = bgColor || '#ffffff';
    var s = Math.max(0.1, scalePtToPx || 1);

    ctx.save();
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, widthPx, heightPx);

    if (tpl === 'blank') {
      ctx.restore();
      return;
    }

    var lineColor = (bg === '#faf7f0') ? '#dfd7c5' : '#d8dfe9';
    var strongLineColor = (bg === '#faf7f0') ? '#c8bea7' : '#bcc7d9';
    var marginAccent = (bg === '#faf7f0') ? '#e0a9a9' : '#f2b8b8';
    var lw = Math.max(0.7, 0.75 * s);

    if (tpl === 'ruled') {
      var topPad = 56 * s;
      var botPad = 36 * s;
      var step = 22.68 * s; // 8mm
      var marginX = 52 * s;
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = lw;
      ctx.beginPath();
      for (var y = topPad; y <= heightPx - botPad; y += step) {
        ctx.moveTo(0, y);
        ctx.lineTo(widthPx, y);
      }
      ctx.stroke();

      ctx.strokeStyle = marginAccent;
      ctx.lineWidth = Math.max(0.8, 0.9 * s);
      ctx.beginPath();
      ctx.moveTo(marginX, 0);
      ctx.lineTo(marginX, heightPx);
      ctx.stroke();
    } else if (tpl === 'grid') {
      var gStep = 14.173 * s; // 5mm
      var padG = 24 * s;
      ctx.lineWidth = Math.max(0.55, 0.6 * s);
      var colIdx = 0;
      for (var gx = padG; gx <= widthPx - padG + 0.5; gx += gStep, colIdx++) {
        ctx.strokeStyle = (colIdx % 5 === 0) ? strongLineColor : lineColor;
        ctx.beginPath();
        ctx.moveTo(gx, padG);
        ctx.lineTo(gx, heightPx - padG);
        ctx.stroke();
      }
      var rowIdx = 0;
      for (var gy = padG; gy <= heightPx - padG + 0.5; gy += gStep, rowIdx++) {
        ctx.strokeStyle = (rowIdx % 5 === 0) ? strongLineColor : lineColor;
        ctx.beginPath();
        ctx.moveTo(padG, gy);
        ctx.lineTo(widthPx - padG, gy);
        ctx.stroke();
      }
    } else if (tpl === 'dot') {
      var dStep = 14.173 * s; // 5mm
      var padD = 28 * s;
      var dotR = Math.max(0.75, 0.85 * s);
      ctx.fillStyle = strongLineColor;
      for (var dy = padD; dy <= heightPx - padD + 0.5; dy += dStep) {
        for (var dx = padD; dx <= widthPx - padD + 0.5; dx += dStep) {
          ctx.beginPath();
          ctx.arc(dx, dy, dotR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (tpl === 'cornell') {
      var m = 34 * s;
      var hdrY = 74 * s;
      var sumY = heightPx - 104 * s;
      var cueX = m + (widthPx - m * 2) * 0.28;

      // Ruled lines inside right notes section
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = lw;
      ctx.beginPath();
      for (var cy = hdrY + 22.68 * s; cy < sumY - 8 * s; cy += 22.68 * s) {
        ctx.moveTo(cueX + 8 * s, cy);
        ctx.lineTo(widthPx - m, cy);
      }
      for (var sy2 = sumY + 24 * s; sy2 < heightPx - m; sy2 += 22.68 * s) {
        ctx.moveTo(m, sy2);
        ctx.lineTo(widthPx - m, sy2);
      }
      ctx.stroke();

      // Main Cornell structure dividers
      ctx.strokeStyle = strongLineColor;
      ctx.lineWidth = Math.max(1.0, 1.2 * s);
      ctx.beginPath();
      ctx.moveTo(m, hdrY); ctx.lineTo(widthPx - m, hdrY);
      ctx.moveTo(cueX, hdrY); ctx.lineTo(cueX, sumY);
      ctx.moveTo(m, sumY); ctx.lineTo(widthPx - m, sumY);
      ctx.stroke();

      // Subtle section labels
      ctx.fillStyle = '#94a3b8';
      ctx.font = '700 ' + Math.max(7, 8.5 * s) + 'px sans-serif';
      ctx.textBaseline = 'top';
      ctx.fillText('TITLE / DATE', m, 24 * s);
      ctx.fillText('KEYWORDS / CUES', m, hdrY + 6 * s);
      ctx.fillText('NOTES', cueX + 10 * s, hdrY + 6 * s);
      ctx.fillText('SUMMARY', m, sumY + 6 * s);
    } else if (tpl === 'meeting') {
      var mm = 36 * s;
      var boxH = 66 * s;
      ctx.fillStyle = (bg === '#faf7f0') ? '#f3ede0' : '#f1f5f9';
      ctx.fillRect(mm, mm, widthPx - mm * 2, boxH);
      ctx.strokeStyle = strongLineColor;
      ctx.lineWidth = Math.max(0.9, 1.0 * s);
      ctx.strokeRect(mm, mm, widthPx - mm * 2, boxH);

      ctx.fillStyle = '#64748b';
      ctx.font = '700 ' + Math.max(7.5, 9 * s) + 'px sans-serif';
      ctx.textBaseline = 'top';
      ctx.fillText('MEETING / TOPIC :', mm + 10 * s, mm + 12 * s);
      ctx.fillText('DATE :', widthPx * 0.64, mm + 12 * s);
      ctx.fillText('ATTENDEES :', mm + 10 * s, mm + 38 * s);

      ctx.strokeStyle = lineColor;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(mm + 10 * s, mm + 31 * s); ctx.lineTo(widthPx - mm - 10 * s, mm + 31 * s);
      ctx.moveTo(mm + 10 * s, mm + 56 * s); ctx.lineTo(widthPx - mm - 10 * s, mm + 56 * s);
      ctx.stroke();

      // Checklist rows with checkboxes
      var rowStart = mm + boxH + 26 * s;
      var rowStep = 26 * s;
      var cbSize = 9.5 * s;
      for (var ry = rowStart; ry <= heightPx - mm; ry += rowStep) {
        ctx.strokeStyle = strongLineColor;
        ctx.lineWidth = Math.max(0.8, 0.9 * s);
        ctx.strokeRect(mm, ry - cbSize, cbSize, cbSize);
        ctx.strokeStyle = lineColor;
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.moveTo(mm + cbSize + 8 * s, ry);
        ctx.lineTo(widthPx - mm, ry);
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  function drawNoteTemplateOnPdfPage(outPage, widthPt, heightPt, template, bgColor) {
    var tpl = template || 'blank';
    var bg = bgColor || '#ffffff';

    if (bg.toLowerCase() !== '#ffffff') {
      outPage.drawRectangle({ x: 0, y: 0, width: widthPt, height: heightPt, color: hexToRgb01(bg) });
    }
    if (tpl === 'blank') return;

    var lineRgb = hexToRgb01((bg === '#faf7f0') ? '#dfd7c5' : '#d8dfe9');
    var strongRgb = hexToRgb01((bg === '#faf7f0') ? '#c8bea7' : '#bcc7d9');
    var marginRgb = hexToRgb01((bg === '#faf7f0') ? '#e0a9a9' : '#f2b8b8');

    if (tpl === 'ruled') {
      var topPad = 56, botPad = 36, step = 22.68, marginX = 52;
      for (var y = topPad; y <= heightPt - botPad; y += step) {
        var py = heightPt - y;
        outPage.drawLine({ start: { x: 0, y: py }, end: { x: widthPt, y: py }, thickness: 0.7, color: lineRgb });
      }
      outPage.drawLine({ start: { x: marginX, y: 0 }, end: { x: marginX, y: heightPt }, thickness: 0.85, color: marginRgb });
    } else if (tpl === 'grid') {
      var gStep = 14.173, padG = 24, col = 0;
      for (var gx = padG; gx <= widthPt - padG + 0.5; gx += gStep, col++) {
        outPage.drawLine({
          start: { x: gx, y: padG }, end: { x: gx, y: heightPt - padG },
          thickness: 0.55, color: (col % 5 === 0) ? strongRgb : lineRgb
        });
      }
      var row = 0;
      for (var gy = padG; gy <= heightPt - padG + 0.5; gy += gStep, row++) {
        var py2 = heightPt - gy;
        outPage.drawLine({
          start: { x: padG, y: py2 }, end: { x: widthPt - padG, y: py2 },
          thickness: 0.55, color: (row % 5 === 0) ? strongRgb : lineRgb
        });
      }
    } else if (tpl === 'dot') {
      var dStep = 14.173, padD = 28;
      for (var dy = padD; dy <= heightPt - padD + 0.5; dy += dStep) {
        var py3 = heightPt - dy;
        for (var dx = padD; dx <= widthPt - padD + 0.5; dx += dStep) {
          outPage.drawCircle({ x: dx, y: py3, size: 0.8, color: strongRgb });
        }
      }
    } else if (tpl === 'cornell') {
      var m = 34, hdrY = 74, sumY = heightPt - 104, cueX = m + (widthPt - m * 2) * 0.28;
      for (var cy = hdrY + 22.68; cy < sumY - 8; cy += 22.68) {
        outPage.drawLine({ start: { x: cueX + 8, y: heightPt - cy }, end: { x: widthPt - m, y: heightPt - cy }, thickness: 0.7, color: lineRgb });
      }
      for (var sy2 = sumY + 24; sy2 < heightPt - m; sy2 += 22.68) {
        outPage.drawLine({ start: { x: m, y: heightPt - sy2 }, end: { x: widthPt - m, y: heightPt - sy2 }, thickness: 0.7, color: lineRgb });
      }
      outPage.drawLine({ start: { x: m, y: heightPt - hdrY }, end: { x: widthPt - m, y: heightPt - hdrY }, thickness: 1.1, color: strongRgb });
      outPage.drawLine({ start: { x: cueX, y: heightPt - hdrY }, end: { x: cueX, y: heightPt - sumY }, thickness: 1.1, color: strongRgb });
      outPage.drawLine({ start: { x: m, y: heightPt - sumY }, end: { x: widthPt - m, y: heightPt - sumY }, thickness: 1.1, color: strongRgb });
    } else if (tpl === 'meeting') {
      var mm = 36, boxH = 66;
      var boxFill = hexToRgb01((bg === '#faf7f0') ? '#f3ede0' : '#f1f5f9');
      outPage.drawRectangle({ x: mm, y: heightPt - mm - boxH, width: widthPt - mm * 2, height: boxH, color: boxFill, borderColor: strongRgb, borderWidth: 0.9 });
      outPage.drawLine({ start: { x: mm + 10, y: heightPt - mm - 31 }, end: { x: widthPt - mm - 10, y: heightPt - mm - 31 }, thickness: 0.65, color: lineRgb });
      outPage.drawLine({ start: { x: mm + 10, y: heightPt - mm - 56 }, end: { x: widthPt - mm - 10, y: heightPt - mm - 56 }, thickness: 0.65, color: lineRgb });
      var rowStart = mm + boxH + 26, rowStep = 26, cbSize = 9.5;
      for (var ry = rowStart; ry <= heightPt - mm; ry += rowStep) {
        var py4 = heightPt - ry;
        outPage.drawRectangle({ x: mm, y: py4, width: cbSize, height: cbSize, borderColor: strongRgb, borderWidth: 0.85 });
        outPage.drawLine({ start: { x: mm + cbSize + 8, y: py4 }, end: { x: widthPt - mm, y: py4 }, thickness: 0.7, color: lineRgb });
      }
    }
  }

  function createNotePageObject(noteCfg) {
    var cfg = noteCfg || (state.docMeta && state.docMeta.noteConfig) || { template: 'blank', bgColor: '#ffffff', widthPt: 595.28, heightPt: 841.89 };
    return {
      uid: uid(),
      sourceDocId: null,
      sourcePageIndex: -1,
      isBlank: true,
      blankW: cfg.widthPt || 595.28,
      blankH: cfg.heightPt || 841.89,
      noteTemplate: cfg.template || 'blank',
      noteBgColor: cfg.bgColor || '#ffffff',
      rotation: 0,
      overlays: []
    };
  }

  function openNewNoteModal() {
    var now = new Date();
    var pad2 = function (n) { return String(n).padStart(2, '0'); };
    var defaultName = '새 노트_' + now.getFullYear() + pad2(now.getMonth() + 1) + pad2(now.getDate());
    $('noteTitleInput').value = defaultName;
    $('noteInitPages').value = '1';
    openModal('modalNewNote');
    setTimeout(function () { $('noteTitleInput').focus(); $('noteTitleInput').select(); }, 60);
  }

  async function createNewNoteTab(opts) {
    var cfg = opts || {};
    var rawTitle = (cfg.title || '새 노트').trim();
    var fileName = rawTitle.toLowerCase().endsWith('.pdf') ? rawTitle : (rawTitle + '.pdf');
    var sizeKey = cfg.paperSize || 'a4-p';
    var dims = NOTE_PAPER_SIZES[sizeKey] || NOTE_PAPER_SIZES['a4-p'];
    var tpl = cfg.template || 'ruled';
    var bg = cfg.bgColor || '#ffffff';
    var initCount = Math.max(1, Math.min(20, parseInt(cfg.pageCount, 10) || 1));

    var noteConfig = { template: tpl, bgColor: bg, widthPt: dims.w, heightPt: dims.h };
    var notePages = [];
    for (var i = 0; i < initCount; i++) {
      notePages.push(createNotePageObject(noteConfig));
    }

    syncCurrentStateToTab();

    var newTab = {
      id: uid(),
      sourceDocs: {},
      pages: notePages,
      outlines: [],
      userBookmarks: [],
      bookmarksModified: false,
      currentPageIdx: 0,
      selectedPageUids: new Set(),
      selectedOverlayId: null,
      zoom: state.zoom || 1.0,
      zoomMode: state.zoomMode || 'manual',
      docMeta: {
        name: fileName,
        noteId: cfg.noteId || ('note_' + uid()),
        folderId: (cfg.folderId !== undefined ? cfg.folderId : (state.docsLib.pendingFolderId || null)),
        source: 'local',
        driveFileId: null,
        driveParentId: state.driveRootId || 'root',
        wasEncrypted: false,
        openPassword: '',
        fileSize: 0,
        pdfMeta: null,
        isNote: true,
        noteConfig: noteConfig
      },
      watermark: createDefaultWatermark(),
      security: createDefaultSecurity(),
      history: [],
      historyIdx: -1,
      searchQuery: '',
      searchMatchesByPage: {},
      thumbCache: new Map()
    };

    state.tabs.push(newTab);
    if (!cfg.stayInCurrentTab) {
      state.activeTabId = newTab.id;
      applyTabToCurrentState(newTab);
      pushHistory();
      updateUIEnabled(true);
      updateDocPill();
      updateSecurityStatusUI();
      updateWatermarkStatusUI();
      state.multiGridSig = '';
      renderOutlineTree();
      renderBookmarksList();
      await renderThumbnails('thumbList');
      if (state.dualView.active) {
        refreshDualViewDocSelectors();
        state.dualView.right.tabId = newTab.id;
        state.dualView.right.pageIdx = 0;
        if (state.dualView.organizerActive) await renderDualOrganizerPane('right');
        else await rebuildDualPane('right', true);
      } else {
        if (state.organizerActive) closeInlineOrganizer(true);
        await renderCurrentPage({ scrollToPage: true });
      }
      if (!cfg.keepWsMode) {
        applyWorkspaceMode('write', true, false);
      }
    } else {
      pushHistoryForTab(newTab);
      renderDocTabs();
    }
    state.docsLib.pendingFolderId = null;
    saveNoteTabToLibraryNow(newTab);
    return newTab;
  }

  /* =========================================================================
   * 1G. V3.0 IMAGE / PHOTO / SNAPSHOT PASTE & IMPORT PAGES SYNERGY ENGINE
   * ========================================================================= */
  function readImageFileToScaledDataUrl(file, maxDim) {
    return new Promise(function (resolve, reject) {
      var limit = maxDim || 1800;
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        var w = img.naturalWidth || img.width;
        var h = img.naturalHeight || img.height;
        var scale = Math.min(1, limit / Math.max(w, h, 1));
        var outW = Math.max(2, Math.round(w * scale));
        var outH = Math.max(2, Math.round(h * scale));
        var c = document.createElement('canvas');
        c.width = outW;
        c.height = outH;
        c.getContext('2d').drawImage(img, 0, 0, outW, outH);
        var isPng = (file.type === 'image/png' || file.type === 'image/webp');
        var dataUrl = isPng ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.90);
        resolve({ dataUrl: dataUrl, width: outW, height: outH });
      };
      img.onerror = function (err) {
        URL.revokeObjectURL(url);
        reject(err);
      };
      img.src = url;
    });
  }

  async function insertImageDataUrlIntoTab(tabObj, pageIdx, dataUrl, naturalW, naturalH, opts) {
    if (!tabObj || !tabObj.pages || !tabObj.pages.length) return null;
    var cfg = opts || {};
    var idx = Math.max(0, Math.min(pageIdx !== undefined ? pageIdx : (tabObj.currentPageIdx || 0), tabObj.pages.length - 1));
    var pDesc = tabObj.pages[idx];
    var pInfo = await getPageBaseInfoForTab(tabObj, pDesc);
    var pageAspect = pInfo.widthPt / Math.max(1, pInfo.heightPt);
    var imgAspect = (naturalW || 400) / Math.max(1, naturalH || 300);

    // Fit nicely (~56% width or max 48% height) while preserving exact aspect ratio
    var normW = 0.54;
    var normH = (normW * pageAspect) / Math.max(0.1, imgAspect);
    if (normH > 0.48) {
      normH = 0.48;
      normW = (normH * imgAspect) / Math.max(0.1, pageAspect);
    }
    normW = Math.max(0.08, Math.min(0.88, normW));
    normH = Math.max(0.06, Math.min(0.84, normH));

    // Slight cascade offset if multiple images are inserted on the same page
    var existingImgCount = pDesc.overlays.filter(function (o) { return o.type === 'image'; }).length;
    var cascade = (existingImgCount % 5) * 0.025;
    var nx = Math.max(0.04, Math.min(0.95 - normW, (1 - normW) / 2 + cascade));
    var ny = Math.max(0.04, Math.min(0.95 - normH, 0.16 + cascade));

    var ov = {
      id: uid(),
      type: 'image',
      x: nx,
      y: ny,
      w: normW,
      h: normH,
      dataUrl: dataUrl,
      opacity: 100,
      rotate: 0,
      borderEnabled: cfg.borderEnabled !== undefined ? !!cfg.borderEnabled : false,
      borderColor: cfg.borderColor || '#9aa4b8'
    };
    pDesc.overlays.push(ov);
    pushHistoryForTab(tabObj);

    if (tabObj.id === state.activeTabId && !state.dualView.active) {
      state.selectedOverlayId = ov.id;
      if (state.tool !== 'select') setTool('select');
      refreshOverlaysOnly();
      updateInspector(null);
    }
    if (state.dualView.active && !state.dualView.organizerActive) {
      if (state.dualView.left.tabId === tabObj.id) await repaintDualSlotByPage('left', idx);
      if (state.dualView.right.tabId === tabObj.id) await repaintDualSlotByPage('right', idx);
    }
    return ov;
  }

  async function insertExternalImageFiles(fileList) {
    if (!fileList || !fileList.length) return;
    if (!state.pages.length) {
      await createNewNoteTab({ title: '이미지 노트', template: 'blank', bgColor: '#ffffff', pageCount: 1 });
    }

    var targetTab = getActiveTab();
    var targetPageIdx = state.currentPageIdx;
    var dualSideUsed = null;
    if (state.dualView.active) {
      dualSideUsed = (state.dualView.activeSide === 'right') ? 'right' : 'left';
      var pSt = state.dualView[dualSideUsed];
      var dTab = getTabById(pSt.tabId);
      if (dTab) {
        targetTab = dTab;
        targetPageIdx = pSt.pageIdx || 0;
      }
    }
    if (!targetTab) return;

    setLoading(true, '사진 불러오는 중...');
    try {
      var lastOv = null;
      for (var i = 0; i < fileList.length; i++) {
        var f = fileList[i];
        var res = await readImageFileToScaledDataUrl(f, 1800);
        lastOv = await insertImageDataUrlIntoTab(targetTab, targetPageIdx, res.dataUrl, res.width, res.height, { borderEnabled: false });
      }
      if (state.dualView.active && dualSideUsed && lastOv) {
        state.dualView.lastEditedTabId = targetTab.id;
        state.dualView.dualSelected = { side: dualSideUsed, tabId: targetTab.id, pageIdx: targetPageIdx, overlayId: lastOv.id };
        if (state.tool !== 'select') setTool('select');
        await repaintDualSlotByPage(dualSideUsed, targetPageIdx);
        updateInspector(null);
        var sideKor = (dualSideUsed === 'right') ? '우측' : '좌측';
      }
    } catch (err) {
      toast('사진 불러오기 실패: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  function populateSnapTargetSelect(preferredTabId) {
    var sel = $('snapTargetTabSelect');
    if (!sel) return;
    syncCurrentStateToTab();
    sel.innerHTML = '';

    // List Note tabs first, then other PDF tabs, then '+ 새 노트에 붙여넣기'
    var notes = state.tabs.filter(function (t) { return t.docMeta && t.docMeta.isNote; });
    var pdfs = state.tabs.filter(function (t) { return !t.docMeta || !t.docMeta.isNote; });
    var ordered = notes.concat(pdfs);

    ordered.forEach(function (t) {
      var opt = document.createElement('option');
      opt.value = t.id;
      var tag = (t.docMeta && t.docMeta.isNote) ? '[노트] ' : '[PDF] ';
      opt.textContent = tag + t.docMeta.name + ' (p.' + ((t.currentPageIdx || 0) + 1) + ')';
      sel.appendChild(opt);
    });

    var newOpt = document.createElement('option');
    newOpt.value = '__new_note__';
    newOpt.textContent = '+ 새 노트 만들어 바로 붙여넣기';
    sel.appendChild(newOpt);

    if (preferredTabId && getTabById(preferredTabId)) {
      sel.value = preferredTabId;
    } else if (notes.length) {
      sel.value = notes[0].id;
    } else {
      sel.value = '__new_note__';
    }
  }

  async function pasteLastSnapshotToTargetTab() {
    var snap = state.lastSnapshot;
    if (!snap || !snap.dataUrl) return;
    var targetVal = $('snapTargetTabSelect').value;
    closeModal('modalSnapshot');

    var imgObj = await loadImage(snap.dataUrl);
    var targetTab = null;
    var targetPageIdx = 0;

    if (targetVal === '__new_note__') {
      targetTab = await createNewNoteTab({ title: '스크랩 노트', template: 'ruled', bgColor: '#ffffff', pageCount: 1 });
      targetPageIdx = 0;
    } else {
      targetTab = getTabById(targetVal);
      if (!targetTab) return;
      if (state.dualView.active) {
        if (state.dualView.right.tabId === targetTab.id) targetPageIdx = state.dualView.right.pageIdx || 0;
        else if (state.dualView.left.tabId === targetTab.id) targetPageIdx = state.dualView.left.pageIdx || 0;
        else targetPageIdx = targetTab.currentPageIdx || 0;
      } else {
        targetPageIdx = targetTab.currentPageIdx || 0;
        if (targetTab.id !== state.activeTabId) {
          await switchToTab(targetTab.id);
        }
      }
    }

    await insertImageDataUrlIntoTab(targetTab, targetPageIdx, snap.dataUrl, imgObj.width, imgObj.height, { borderEnabled: true, borderColor: '#cbd5e1' });
  }

  /* ---- Import Pages From Other Open Tabs Modal ---- */
  function openImportPagesModal() {
    syncCurrentStateToTab();
    var others = state.tabs.filter(function (t) { return t.id !== state.activeTabId; });
    if (!others.length) {
      return toast('가져올 다른 PDF 탭이 없습니다. 먼저 PDF 파일을 열어주세요.', 'warn');
    }
    var sel = $('importSrcTabSelect');
    sel.innerHTML = '';
    others.forEach(function (t) {
      var opt = document.createElement('option');
      opt.value = t.id;
      opt.textContent = (t.docMeta.isNote ? '[노트] ' : '[PDF] ') + t.docMeta.name + ' (' + t.pages.length + '페이지)';
      sel.appendChild(opt);
    });
    state.importModal.srcTabId = others[0].id;
    state.importModal.selectedUids = new Set();
    renderImportPagesGrid();
    openModal('modalImportPages');
  }

  function updateImportSelCountLabel() {
    var cnt = state.importModal.selectedUids.size;
    $('importSelCountLabel').textContent = cnt > 0
      ? (cnt + '개 페이지 선택됨')
      : '가져올 페이지를 클릭하여 선택하세요.';
  }

  function renderImportPagesGrid() {
    var grid = $('importPagesGrid');
    var srcTab = getTabById(state.importModal.srcTabId);
    if (!grid) return;
    grid.innerHTML = '';
    updateImportSelCountLabel();
    if (!srcTab || !srcTab.pages.length) return;

    srcTab.pages.forEach(function (p, idx) {
      var card = document.createElement('div');
      card.className = 'import-page-card' + (state.importModal.selectedUids.has(p.uid) ? ' selected' : '');
      card.innerHTML = '<img alt="Page ' + (idx + 1) + '" /><span>' + (idx + 1) + ' 페이지</span>';
      var imgEl = card.querySelector('img');
      getThumbnailUrlForTab(srcTab, p, 160).then(function (url) { imgEl.src = url; });
      card.onclick = function () {
        if (state.importModal.selectedUids.has(p.uid)) {
          state.importModal.selectedUids.delete(p.uid);
          card.classList.remove('selected');
        } else {
          state.importModal.selectedUids.add(p.uid);
          card.classList.add('selected');
        }
        updateImportSelCountLabel();
      };
      grid.appendChild(card);
    });
  }

  function clonePagesIntoTargetTab(srcTab, dstTab, selectedPageObjs, insertPos) {
    if (!srcTab || !dstTab || !selectedPageObjs.length) return false;
    var clones = selectedPageObjs.map(function (p) {
      if (p.sourceDocId && srcTab.sourceDocs[p.sourceDocId] && !dstTab.sourceDocs[p.sourceDocId]) {
        dstTab.sourceDocs[p.sourceDocId] = srcTab.sourceDocs[p.sourceDocId];
      }
      var cloned = JSON.parse(JSON.stringify(p));
      cloned.uid = uid();
      return cloned;
    });

    var insertIdx = dstTab.pages.length;
    if (insertPos === 'start') insertIdx = 0;
    else if (insertPos === 'after') insertIdx = Math.min((dstTab.currentPageIdx || 0) + 1, dstTab.pages.length);

    Array.prototype.splice.apply(dstTab.pages, [insertIdx, 0].concat(clones));
    dstTab.currentPageIdx = insertIdx;
    pushHistoryForTab(dstTab);
    return true;
  }

  async function confirmImportPagesFromModal() {
    var srcTab = getTabById(state.importModal.srcTabId);
    var dstTab = getActiveTab();
    if (!srcTab || !dstTab) return;
    var selectedObjs = srcTab.pages.filter(function (p) { return state.importModal.selectedUids.has(p.uid); });
    if (!selectedObjs.length) return toast('가져올 페이지를 1개 이상 선택하세요.', 'warn');

    var pos = $('importInsertPos').value || 'after';
    clonePagesIntoTargetTab(srcTab, dstTab, selectedObjs, pos);
    applyTabToCurrentState(dstTab);
    closeModal('modalImportPages');
    state.multiGridSig = '';
    renderDocTabs();
    await renderThumbnails('thumbList');
    if (state.organizerActive) {
      await renderThumbnails('organizerGrid');
      updateOrganizerCountInfo();
    } else {
      await renderCurrentPage({ scrollToPage: true });
    }
  }



  /* =========================================================================
   * 1I. UNIFIED MY DOCUMENTS HUB (PDF + NOTES · FOLDERS · OFFLINE IDB + GOOGLE DRIVE SYNC)
   * ========================================================================= */
  var NOTES_IDB_NAME = 'PDFKeCoolNotesDB';
  var NOTES_IDB_VERSION = 2;
  var NOTES_STORE = 'notes';
  var NOTES_BLOB_STORE = 'noteBlobs';
  var NOTES_FOLDER_STORE = 'folders';
  var DRIVE_NOTES_FOLDER_NAME = 'PDF KE COOL Notes';
  var DRIVE_NOTES_ASSETS_NAME = '_pdf_assets';
  var DRIVE_FOLDERS_MANIFEST_NAME = '_folders_manifest.json';
  var DRIVE_USER_PROFILE_NAME = '_user_profile_sync.json';
  var DRIVE_NOTES_FOLDER_CACHE_KEY = 'pdf_ke_cool_drive_notes_folder_v1';
  var DRIVE_PENDING_TRASH_KEY = 'pdf_ke_cool_drive_pending_trash_v1';
  var PROFILE_SYNC_META_KEY = 'pdf_ke_cool_profile_sync_meta_v1';

  var _noteAutoSaveTimers = {};
  var _noteDriveUploadTimers = {};
  var _noteDriveUploadingIds = {};
  var _persistedNoteBlobIds = new Set();
  var _driveNotesFolderId = null;
  var _driveNotesAssetsFolderId = null;
  var _driveFoldersManifestFileId = null;
  var _driveUserProfileFileId = null;
  var _profileUploadTimer = null;
  var _applyingRemoteProfile = false;
  var _bootRestorePromise = null;
  var _driveNotesFolderPromise = null;
  var _driveNoteSyncInFlight = null;
  var _lastNoteDriveSyncAt = 0;

  function openNotesDb() {
    return new Promise(function (resolve, reject) {
      if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB unavailable'));
      var req = indexedDB.open(NOTES_IDB_NAME, NOTES_IDB_VERSION);
      req.onupgradeneeded = function (e) {
        var db = e.target.result;
        if (!db.objectStoreNames.contains(NOTES_STORE)) db.createObjectStore(NOTES_STORE, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(NOTES_BLOB_STORE)) db.createObjectStore(NOTES_BLOB_STORE);
        if (!db.objectStoreNames.contains(NOTES_FOLDER_STORE)) db.createObjectStore(NOTES_FOLDER_STORE, { keyPath: 'id' });
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function getNoteRecordById(noteId) {
    if (!noteId) return Promise.resolve(null);
    return openNotesDb().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(NOTES_STORE, 'readonly');
          var req = tx.objectStore(NOTES_STORE).get(noteId);
          req.onsuccess = function () { resolve(req.result || null); };
          req.onerror = function () { resolve(null); };
        } catch (_) { resolve(null); }
      });
    }).catch(function () { return null; });
  }

  function putNoteRecord(rec) {
    return openNotesDb().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(NOTES_STORE, 'readwrite');
          tx.objectStore(NOTES_STORE).put(rec);
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { resolve(false); };
        } catch (_) { resolve(false); }
      });
    }).catch(function () { return false; });
  }

  function deleteLocalNoteRecord(noteId) {
    return openNotesDb().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(NOTES_STORE, 'readwrite');
          tx.objectStore(NOTES_STORE).delete(noteId);
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { resolve(false); };
        } catch (_) { resolve(false); }
      });
    }).catch(function () { return false; });
  }

  function loadAllLibraryFoldersRaw() {
    return openNotesDb().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(NOTES_FOLDER_STORE, 'readonly');
          var req = tx.objectStore(NOTES_FOLDER_STORE).getAll();
          req.onsuccess = function () { resolve(req.result || []); };
          req.onerror = function () { resolve([]); };
        } catch (_) { resolve([]); }
      });
    }).catch(function () { return []; });
  }

  async function loadAllLibraryFolders() {
    var raw = await loadAllLibraryFoldersRaw();
    var active = raw.filter(function (f) { return f && f.id && !f.deleted; });
    active.sort(function (a, b) { return String(a.name || '').localeCompare(String(b.name || ''), 'ko'); });
    state.docsLib.folders = active;
    return active;
  }

  function putLibraryFolderRecord(folderObj) {
    return openNotesDb().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(NOTES_FOLDER_STORE, 'readwrite');
          tx.objectStore(NOTES_FOLDER_STORE).put(folderObj);
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { resolve(false); };
        } catch (_) { resolve(false); }
      });
    }).catch(function () { return false; });
  }

  function persistNoteSourceBlob(docId, uint8) {
    if (!docId || !uint8 || uint8.byteLength > 80 * 1024 * 1024) return Promise.resolve();
    if (_persistedNoteBlobIds.has(docId)) return Promise.resolve();
    _persistedNoteBlobIds.add(docId);
    return openNotesDb().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(NOTES_BLOB_STORE, 'readwrite');
          var copyBuf = uint8.buffer.slice(uint8.byteOffset, uint8.byteOffset + uint8.byteLength);
          tx.objectStore(NOTES_BLOB_STORE).put(copyBuf, docId);
          tx.oncomplete = function () { resolve(); };
          tx.onerror = function () { _persistedNoteBlobIds.delete(docId); resolve(); };
        } catch (_) { _persistedNoteBlobIds.delete(docId); resolve(); }
      });
    }).catch(function () { _persistedNoteBlobIds.delete(docId); });
  }

  function loadNoteSourceBlob(db, docId) {
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction(NOTES_BLOB_STORE, 'readonly');
        var req = tx.objectStore(NOTES_BLOB_STORE).get(docId);
        req.onsuccess = function () {
          if (req.result) {
            _persistedNoteBlobIds.add(docId);
            resolve(new Uint8Array(req.result));
          } else {
            resolve(null);
          }
        };
        req.onerror = function () { resolve(null); };
      } catch (_) { resolve(null); }
    });
  }

  function getDocType(rec) {
    return (rec && rec.docType === 'pdf') ? 'pdf' : 'note';
  }

  function getDisplayNoteTitle(rawName) {
    var s = String(rawName || '새 노트').trim();
    if (s.toLowerCase().endsWith('.pdf')) s = s.slice(0, -4);
    return s || '새 노트';
  }

  function sanitizeDriveNoteFileName(title) {
    var clean = String(title || '새 문서').replace(new RegExp('[\\\\/:*?"<>|]+', 'g'), '_').trim();
    if (!clean) clean = '새 문서';
    return clean + '.kecn.json';
  }

  function formatRelativeStamp(ts) {
    if (!ts) return '';
    var d = new Date(ts);
    var pad2 = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
      + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function isPwaGoogleClientConfigured() {
    var cid = (PWA_CONFIG.GOOGLE_CLIENT_ID || '').trim();
    return !!(cid && cid.indexOf('YOUR_GOOGLE_OAUTH_CLIENT_ID') === -1 && cid.indexOf('.apps.googleusercontent.com') !== -1);
  }

  function isDriveSyncEnvironmentReady() {
    if (typeof google !== 'undefined' && google.script && google.script.run) return true;
    if (state.oauthToken && (!state.oauthTokenExp || Date.now() < state.oauthTokenExp - 15000)) return true;
    return false;
  }

  function setNoteSyncBadge(status, text) {
    var badge = $('noteSyncStatusBadge');
    var syncBtn = $('btnNoteLibSync');
    var folderBtn = $('btnNoteLibOpenDriveFolder');
    if (badge) {
      badge.textContent = text;
      badge.className = 'info-badge' + (status === 'synced' ? ' success' : (status === 'warn' ? ' warn' : ''));
    }
    if (syncBtn) {
      syncBtn.classList.toggle('btn-sync-spinning', status === 'syncing');
      syncBtn.disabled = (status === 'syncing');
    }
    if (folderBtn) {
      folderBtn.classList.toggle('hidden', !_driveNotesFolderId);
    }
  }

  function loadPendingDriveTrashIds() {
    try {
      var raw = localStorage.getItem(DRIVE_PENDING_TRASH_KEY);
      if (raw) {
        var arr = JSON.parse(raw);
        if (Array.isArray(arr)) return arr;
      }
    } catch (_) {}
    return [];
  }

  function savePendingDriveTrashIds(arr) {
    try { localStorage.setItem(DRIVE_PENDING_TRASH_KEY, JSON.stringify(arr || [])); } catch (_) {}
  }

  function enqueuePendingDriveTrash(driveFileId) {
    if (!driveFileId) return;
    var list = loadPendingDriveTrashIds();
    if (list.indexOf(driveFileId) === -1) {
      list.push(driveFileId);
      savePendingDriveTrashIds(list);
    }
  }

  async function trashDriveFileSafely(driveFileId) {
    if (!driveFileId) return true;
    try {
      await driveFetch(
        'https://www.googleapis.com/drive/v3/files/' + driveFileId + '?supportsAllDrives=true',
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ trashed: true })
        }
      );
      return true;
    } catch (err) {
      if (String(err.message || '').indexOf('404') !== -1) return true;
      enqueuePendingDriveTrash(driveFileId);
      return false;
    }
  }

  async function flushPendingDriveTrashQueue() {
    var queue = loadPendingDriveTrashIds();
    if (!queue.length) return;
    var remaining = [];
    for (var i = 0; i < queue.length; i++) {
      var ok = await trashDriveFileSafely(queue[i]);
      if (!ok) remaining.push(queue[i]);
    }
    savePendingDriveTrashIds(remaining);
  }

  async function ensureDriveNotesFolder(forceLookup) {
    if (_driveNotesFolderId && !forceLookup) return _driveNotesFolderId;
    if (_driveNotesFolderPromise) return _driveNotesFolderPromise;

    _driveNotesFolderPromise = (async function () {
      try {
        if (!forceLookup) {
          var cached = null;
          try { cached = localStorage.getItem(DRIVE_NOTES_FOLDER_CACHE_KEY); } catch (_) {}
          if (cached) {
            try {
              var chkRes = await driveFetch('https://www.googleapis.com/drive/v3/files/' + cached + '?fields=id,trashed,mimeType&supportsAllDrives=true');
              var chkData = await chkRes.json();
              if (chkData && chkData.id && !chkData.trashed && chkData.mimeType === 'application/vnd.google-apps.folder') {
                _driveNotesFolderId = chkData.id;
                return _driveNotesFolderId;
              }
            } catch (_) {}
          }
        }

        var parentId = state.driveRootId || 'root';
        var q = encodeURIComponent(
          "name = '" + DRIVE_NOTES_FOLDER_NAME + "' and mimeType = 'application/vnd.google-apps.folder' and '" + parentId + "' in parents and trashed = false"
        );
        var listRes = await driveFetch('https://www.googleapis.com/drive/v3/files?q=' + q + '&fields=files(id,name)&pageSize=5&supportsAllDrives=true&includeItemsFromAllDrives=true');
        var listData = await listRes.json();
        if (listData && listData.files && listData.files.length > 0) {
          _driveNotesFolderId = listData.files[0].id;
        } else {
          var createRes = await driveFetch('https://www.googleapis.com/drive/v3/files?fields=id,name&supportsAllDrives=true', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: DRIVE_NOTES_FOLDER_NAME,
              mimeType: 'application/vnd.google-apps.folder',
              parents: [parentId]
            })
          });
          var created = await createRes.json();
          _driveNotesFolderId = created.id;
        }

        try { localStorage.setItem(DRIVE_NOTES_FOLDER_CACHE_KEY, _driveNotesFolderId); } catch (_) {}
        return _driveNotesFolderId;
      } finally {
        _driveNotesFolderPromise = null;
      }
    })();

    return _driveNotesFolderPromise;
  }

  async function ensureDriveNoteAssetsFolder(notesFolderId) {
    if (_driveNotesAssetsFolderId) return _driveNotesAssetsFolderId;
    var q = encodeURIComponent(
      "name = '" + DRIVE_NOTES_ASSETS_NAME + "' and mimeType = 'application/vnd.google-apps.folder' and '" + notesFolderId + "' in parents and trashed = false"
    );
    var res = await driveFetch('https://www.googleapis.com/drive/v3/files?q=' + q + '&fields=files(id,name)&pageSize=3&supportsAllDrives=true&includeItemsFromAllDrives=true');
    var data = await res.json();
    if (data && data.files && data.files.length > 0) {
      _driveNotesAssetsFolderId = data.files[0].id;
      return _driveNotesAssetsFolderId;
    }
    var createRes = await driveFetch('https://www.googleapis.com/drive/v3/files?fields=id,name&supportsAllDrives=true', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: DRIVE_NOTES_ASSETS_NAME,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [notesFolderId]
      })
    });
    var created = await createRes.json();
    _driveNotesAssetsFolderId = created.id;
    return _driveNotesAssetsFolderId;
  }

  async function uploadFoldersManifestToDrive(notesFolderId, rawFolders) {
    if (!isDriveSyncEnvironmentReady()) return;
    try {
      var fId = notesFolderId || await ensureDriveNotesFolder(false);
      var jsonStr = JSON.stringify({ version: 1, updatedAt: Date.now(), folders: rawFolders || [] });
      var boundary = '-------PDFKeCoolFldMan' + Date.now();
      if (!_driveFoldersManifestFileId) {
        var q = encodeURIComponent("name = '" + DRIVE_FOLDERS_MANIFEST_NAME + "' and '" + fId + "' in parents and trashed = false");
        var chkRes = await driveFetch('https://www.googleapis.com/drive/v3/files?q=' + q + '&fields=files(id)&pageSize=1&supportsAllDrives=true&includeItemsFromAllDrives=true');
        var chkData = await chkRes.json();
        if (chkData && chkData.files && chkData.files.length) {
          _driveFoldersManifestFileId = chkData.files[0].id;
        }
      }
      if (_driveFoldersManifestFileId) {
        await driveFetch(
          'https://www.googleapis.com/upload/drive/v3/files/' + _driveFoldersManifestFileId + '?uploadType=media&supportsAllDrives=true',
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: jsonStr
          }
        );
      } else {
        var meta = { name: DRIVE_FOLDERS_MANIFEST_NAME, mimeType: 'application/json', parents: [fId] };
        var bodyBlob = new Blob([
          '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
          JSON.stringify(meta),
          '\r\n--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
          jsonStr,
          '\r\n--' + boundary + '--'
        ]);
        var postRes = await driveFetch(
          'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id&supportsAllDrives=true',
          {
            method: 'POST',
            headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
            body: bodyBlob
          }
        );
        var created = await postRes.json();
        _driveFoldersManifestFileId = created.id;
      }
    } catch (_) {}
  }

  async function syncFoldersManifestWithDrive(notesFolderId) {
    try {
      var localRaw = await loadAllLibraryFoldersRaw();
      var q = encodeURIComponent("name = '" + DRIVE_FOLDERS_MANIFEST_NAME + "' and '" + notesFolderId + "' in parents and trashed = false");
      var chkRes = await driveFetch('https://www.googleapis.com/drive/v3/files?q=' + q + '&fields=files(id)&pageSize=1&supportsAllDrives=true&includeItemsFromAllDrives=true');
      var chkData = await chkRes.json();
      var remoteFolders = [];
      if (chkData && chkData.files && chkData.files.length) {
        _driveFoldersManifestFileId = chkData.files[0].id;
        try {
          var dlRes = await driveFetch('https://www.googleapis.com/drive/v3/files/' + _driveFoldersManifestFileId + '?alt=media&supportsAllDrives=true');
          var parsed = await dlRes.json();
          if (parsed && Array.isArray(parsed.folders)) remoteFolders = parsed.folders;
        } catch (_) {}
      }

      var mergedMap = {};
      var needPush = false;
      localRaw.forEach(function (f) { if (f && f.id) mergedMap[f.id] = f; });
      remoteFolders.forEach(function (rf) {
        if (!rf || !rf.id) return;
        var lf = mergedMap[rf.id];
        if (!lf || (rf.updatedAt || 0) > (lf.updatedAt || 0)) {
          mergedMap[rf.id] = rf;
        } else if ((lf.updatedAt || 0) > (rf.updatedAt || 0)) {
          needPush = true;
        }
      });

      var remoteIdSet = {};
      remoteFolders.forEach(function (rf) { if (rf && rf.id) remoteIdSet[rf.id] = true; });
      localRaw.forEach(function (lf) { if (lf && lf.id && !remoteIdSet[lf.id]) needPush = true; });

      var mergedArr = Object.keys(mergedMap).map(function (k) { return mergedMap[k]; });
      for (var i = 0; i < mergedArr.length; i++) {
        await putLibraryFolderRecord(mergedArr[i]);
      }
      if (needPush && mergedArr.length > 0) {
        await uploadFoldersManifestToDrive(notesFolderId, mergedArr);
      }
      await loadAllLibraryFolders();
    } catch (_) {}
  }

  /* ---- Cross-Device User Preferences & Active Workspace Sync (_user_profile_sync.json) ---- */
  function getLocalProfileSyncMeta() {
    var meta = null;
    try {
      var raw = localStorage.getItem(PROFILE_SYNC_META_KEY);
      if (raw) meta = JSON.parse(raw);
    } catch (_) {}
    if (!meta || typeof meta !== 'object') {
      meta = { deviceId: 'dev_' + uid(), prefsUpdatedAt: 0, workspaceUpdatedAt: 0, driveFileId: null };
      saveLocalProfileSyncMeta(meta);
    }
    if (!meta.deviceId) {
      meta.deviceId = 'dev_' + uid();
      saveLocalProfileSyncMeta(meta);
    }
    if (meta.driveFileId && !_driveUserProfileFileId) {
      _driveUserProfileFileId = meta.driveFileId;
    }
    return meta;
  }

  function saveLocalProfileSyncMeta(meta) {
    try { localStorage.setItem(PROFILE_SYNC_META_KEY, JSON.stringify(meta)); } catch (_) {}
  }

  function markPrefsChangedAndScheduleSync() {
    if (_applyingRemoteProfile || !state.bootRestoreDone || state.sessionRestoring) return;
    var meta = getLocalProfileSyncMeta();
    meta.prefsUpdatedAt = Date.now();
    saveLocalProfileSyncMeta(meta);
    scheduleUserProfileUpload(1800);
  }

  function markWorkspaceChangedAndScheduleSync() {
    if (_applyingRemoteProfile || !state.bootRestoreDone || state.sessionRestoring) return;
    var meta = getLocalProfileSyncMeta();
    meta.workspaceUpdatedAt = Date.now();
    saveLocalProfileSyncMeta(meta);
    scheduleUserProfileUpload(2200);
  }

  function buildUserProfileSyncPayload() {
    syncCurrentStateToTab();
    var meta = getLocalProfileSyncMeta();
    var actTab = getActiveTab();
    var leftTab = getTabById(state.dualView.left.tabId);
    var rightTab = getTabById(state.dualView.right.tabId);

    var openTabsOut = [];
    for (var i = 0; i < state.tabs.length; i++) {
      var t = state.tabs[i];
      if (t && t.docMeta && t.docMeta.noteId) {
        openTabsOut.push({
          noteId: t.docMeta.noteId,
          currentPageIdx: t.currentPageIdx || 0,
          zoom: t.zoom || 1.0,
          zoomMode: t.zoomMode || 'manual'
        });
      }
    }

    return {
      version: 1,
      deviceId: meta.deviceId,
      updatedAt: Date.now(),
      prefsUpdatedAt: meta.prefsUpdatedAt || 0,
      prefs: {
        theme: state.theme,
        darkPdfEnabled: !!state.darkPdfEnabled,
        viewMode: state.viewMode,
        zoomMode: state.zoomMode,
        zoom: state.zoom,
        orgZoom: state.orgZoom || 1.0,
        penPresets: (state.penPresets || []).slice(0, PEN_PRESETS_MAX),
        activePresetId: state.penTool.activePresetId || null,
        penTool: {
          activeMode: state.penTool.activeMode || 'ballpoint',
          lastDrawMode: state.penTool.lastDrawMode || 'ballpoint',
          style: state.penTool.style || 'ballpoint',
          color: state.penTool.color || '#111111',
          width: state.penTool.width || 2.5,
          opacity: state.penTool.opacity !== undefined ? state.penTool.opacity : 100,
          eraserSize: state.penTool.eraserSize || 16,
          eraserAutoReturn: !!state.penTool.eraserAutoReturn,
          presetPopoverPinned: !!state.penTool.presetPopoverPinned
        },
        hlTool: {
          mode: state.hlTool.mode || 'smart',
          color: state.hlTool.color || '#fff033',
          opacity: state.hlTool.opacity !== undefined ? state.hlTool.opacity : 42,
          width: state.hlTool.width || 16
        },
        dictationLang: (state.dictation && state.dictation.lang) || 'ko-KR'
      },
      workspaceUpdatedAt: meta.workspaceUpdatedAt || 0,
      workspace: {
        wsMode: state.wsMode || 'read',
        activeNoteId: (actTab && actTab.docMeta && actTab.docMeta.noteId) ? actTab.docMeta.noteId : null,
        openTabs: openTabsOut,
        dualView: {
          active: !!state.dualView.active,
          activeSide: state.dualView.activeSide || 'left',
          syncScroll: !!state.dualView.syncScroll,
          leftNoteId: (leftTab && leftTab.docMeta && leftTab.docMeta.noteId) ? leftTab.docMeta.noteId : null,
          leftPageIdx: state.dualView.left.pageIdx || 0,
          leftZoom: state.dualView.left.zoom || 1.0,
          leftZoomMode: state.dualView.left.zoomMode || 'fit-width',
          rightNoteId: (rightTab && rightTab.docMeta && rightTab.docMeta.noteId) ? rightTab.docMeta.noteId : null,
          rightPageIdx: state.dualView.right.pageIdx || 0,
          rightZoom: state.dualView.right.zoom || 1.0,
          rightZoomMode: state.dualView.right.zoomMode || 'fit-width'
        }
      }
    };
  }

  function flushUserProfileKeepaliveSync() {
    if (!state.bootRestoreDone || state.sessionRestoring || _applyingRemoteProfile) return;
    if (!state.oauthToken) return;
    var meta = getLocalProfileSyncMeta();
    var fileId = _driveUserProfileFileId || meta.driveFileId;
    if (!fileId) return;
    try {
      var jsonStr = JSON.stringify(buildUserProfileSyncPayload());
      if (jsonStr.length >= 60000) return;
      fetch(
        'https://www.googleapis.com/upload/drive/v3/files/' + fileId + '?uploadType=media&supportsAllDrives=true',
        {
          method: 'PATCH',
          headers: {
            Authorization: 'Bearer ' + state.oauthToken,
            'Content-Type': 'application/json'
          },
          body: jsonStr,
          keepalive: true
        }
      ).catch(function () {});
    } catch (_) {}
  }

  async function uploadUserProfileToDrive(opts) {
    var cfg = opts || {};
    if (!isDriveSyncEnvironmentReady()) return false;
    try {
      var fId = cfg.folderId || await ensureDriveNotesFolder(false);
      var meta = getLocalProfileSyncMeta();
      var fileId = _driveUserProfileFileId || meta.driveFileId || null;
      var jsonStr = JSON.stringify(buildUserProfileSyncPayload());

      if (!fileId) {
        var q = encodeURIComponent("name = '" + DRIVE_USER_PROFILE_NAME + "' and '" + fId + "' in parents and trashed = false");
        var chkRes = await driveFetch('https://www.googleapis.com/drive/v3/files?q=' + q + '&fields=files(id)&pageSize=1&supportsAllDrives=true&includeItemsFromAllDrives=true');
        var chkData = await chkRes.json();
        if (chkData && chkData.files && chkData.files.length) {
          fileId = chkData.files[0].id;
        }
      }

      if (fileId) {
        try {
          var patchOpts = {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: jsonStr
          };
          if (cfg.keepalive && jsonStr.length < 60000) patchOpts.keepalive = true;
          await driveFetch(
            'https://www.googleapis.com/upload/drive/v3/files/' + fileId + '?uploadType=media&supportsAllDrives=true',
            patchOpts
          );
        } catch (patchErr) {
          if (String(patchErr.message || '').indexOf('404') !== -1) fileId = null;
          else throw patchErr;
        }
      }

      if (!fileId) {
        var boundary = '-------PDFKeCoolProf' + Date.now();
        var postMeta = { name: DRIVE_USER_PROFILE_NAME, mimeType: 'application/json', parents: [fId] };
        var bodyBlob = new Blob([
          '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
          JSON.stringify(postMeta),
          '\r\n--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
          jsonStr,
          '\r\n--' + boundary + '--'
        ]);
        var postRes = await driveFetch(
          'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id&supportsAllDrives=true',
          {
            method: 'POST',
            headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
            body: bodyBlob
          }
        );
        var created = await postRes.json();
        fileId = created.id;
      }

      _driveUserProfileFileId = fileId;
      meta.driveFileId = fileId;
      saveLocalProfileSyncMeta(meta);
      return true;
    } catch (err) {
      console.warn('Drive user profile upload deferred:', err);
      return false;
    }
  }

  function scheduleUserProfileUpload(delayMs) {
    if (!isDriveSyncEnvironmentReady() || _applyingRemoteProfile) return;
    if (_profileUploadTimer) clearTimeout(_profileUploadTimer);
    _profileUploadTimer = setTimeout(function () {
      _profileUploadTimer = null;
      uploadUserProfileToDrive();
    }, delayMs !== undefined ? delayMs : 2000);
  }

  function applyRemotePrefsSnapshot(prefs, remotePrefsTs) {
    if (!prefs || typeof prefs !== 'object') return false;
    _applyingRemoteProfile = true;
    try {
      if (prefs.theme === 'dark' || prefs.theme === 'light') {
        applyTheme(prefs.theme, false);
        try { localStorage.setItem('pdf_ke_cool_theme_v2', state.theme); } catch (_) {}
      }
      if (typeof prefs.darkPdfEnabled === 'boolean') {
        state.darkPdfEnabled = prefs.darkPdfEnabled;
        try { localStorage.setItem('pdf_ke_cool_dark_pdf_v1', state.darkPdfEnabled ? '1' : '0'); } catch (_) {}
        syncDarkPdfAttribute();
      }
      if (prefs.viewMode === 'single' || prefs.viewMode === 'continuous' || prefs.viewMode === 'two-page') {
        state.viewMode = prefs.viewMode;
        try { localStorage.setItem(VIEW_MODE_STORAGE_KEY, state.viewMode); } catch (_) {}
        syncViewModeButtonsUI();
      }
      if (prefs.zoomMode === 'manual' || prefs.zoomMode === 'fit-width' || prefs.zoomMode === 'fit-page') {
        state.zoomMode = prefs.zoomMode;
      }
      if (typeof prefs.zoom === 'number' && prefs.zoom >= 0.3 && prefs.zoom <= 3.0) {
        state.zoom = prefs.zoom;
      }
      try {
        localStorage.setItem(ZOOM_PREF_STORAGE_KEY, JSON.stringify({ zoomMode: state.zoomMode, zoom: state.zoom }));
      } catch (_) {}
      syncZoomSelectUI();

      if (typeof prefs.orgZoom === 'number' && prefs.orgZoom >= 0.5 && prefs.orgZoom <= 2.2) {
        state.orgZoom = prefs.orgZoom;
        state.dualView.left.orgZoom = prefs.orgZoom;
        state.dualView.right.orgZoom = prefs.orgZoom;
        try { localStorage.setItem('pdf_ke_cool_org_zoom_v1', String(prefs.orgZoom)); } catch (_) {}
      }

      if (Array.isArray(prefs.penPresets) && prefs.penPresets.length > 0) {
        state.penPresets = prefs.penPresets.slice(0, PEN_PRESETS_MAX);
        try { localStorage.setItem(PEN_PRESETS_STORAGE_KEY, JSON.stringify(state.penPresets)); } catch (_) {}
      }
      if (prefs.penTool && typeof prefs.penTool === 'object') {
        var pt = prefs.penTool;
        if (pt.activeMode) state.penTool.activeMode = pt.activeMode;
        if (pt.lastDrawMode) state.penTool.lastDrawMode = pt.lastDrawMode;
        if (pt.style) state.penTool.style = pt.style;
        if (pt.color) state.penTool.color = pt.color;
        if (typeof pt.width === 'number') state.penTool.width = Math.max(0.1, pt.width);
        if (typeof pt.opacity === 'number') state.penTool.opacity = pt.opacity;
        if (typeof pt.eraserSize === 'number') state.penTool.eraserSize = pt.eraserSize;
        if (typeof pt.eraserAutoReturn === 'boolean') {
          state.penTool.eraserAutoReturn = pt.eraserAutoReturn;
          try { localStorage.setItem('pdf_ke_cool_eraser_autoreturn_v1', pt.eraserAutoReturn ? '1' : '0'); } catch (_) {}
        }
        if (typeof pt.presetPopoverPinned === 'boolean') {
          state.penTool.presetPopoverPinned = pt.presetPopoverPinned;
          try { localStorage.setItem('pdf_ke_cool_pen_popover_pinned_v1', pt.presetPopoverPinned ? '1' : '0'); } catch (_) {}
        }
      }
      if (prefs.hlTool && typeof prefs.hlTool === 'object') {
        if (prefs.hlTool.mode) state.hlTool.mode = prefs.hlTool.mode;
        if (prefs.hlTool.color) state.hlTool.color = prefs.hlTool.color;
        if (typeof prefs.hlTool.opacity === 'number') state.hlTool.opacity = prefs.hlTool.opacity;
        if (typeof prefs.hlTool.width === 'number') state.hlTool.width = prefs.hlTool.width;
      }
      if (prefs.activePresetId && findPenPresetById(prefs.activePresetId)) {
        state.penTool.activePresetId = prefs.activePresetId;
        try { localStorage.setItem(ACTIVE_PEN_PRESET_KEY, prefs.activePresetId); } catch (_) {}
      }
      if (prefs.dictationLang) {
        state.dictation.lang = prefs.dictationLang;
        if ($('propDictateLang')) $('propDictateLang').value = prefs.dictationLang;
      }

      var meta = getLocalProfileSyncMeta();
      meta.prefsUpdatedAt = remotePrefsTs || Date.now();
      saveLocalProfileSyncMeta(meta);

      updatePenRailColorDot();
      renderPenPresetsUI();
      updateInspector(null);
      return true;
    } finally {
      _applyingRemoteProfile = false;
    }
  }

  async function buildTabObjectFromLibraryRecord(rec) {
    if (!rec) return null;
    var db = await openNotesDb();
    var isNoteDoc = (getDocType(rec) === 'note');
    var srcDocs = {};
    var srcKeys = rec.sourceDocsMeta ? Object.keys(rec.sourceDocsMeta) : [];
    for (var k = 0; k < srcKeys.length; k++) {
      var did = srcKeys[k];
      var sm = rec.sourceDocsMeta[did];
      var bytes = await loadNoteSourceBlob(db, did);
      if (!bytes && sm && sm.driveBlobFileId && isDriveSyncEnvironmentReady()) {
        try {
          var bRes = await driveFetch('https://www.googleapis.com/drive/v3/files/' + sm.driveBlobFileId + '?alt=media&supportsAllDrives=true');
          bytes = new Uint8Array(await bRes.arrayBuffer());
          await persistNoteSourceBlob(did, bytes);
        } catch (_) {}
      }
      if (!bytes && !isNoteDoc && rec.origDriveFileId && isDriveSyncEnvironmentReady() && srcKeys.length === 1) {
        try {
          var oRes = await driveFetch('https://www.googleapis.com/drive/v3/files/' + rec.origDriveFileId + '?alt=media&supportsAllDrives=true');
          bytes = new Uint8Array(await oRes.arrayBuffer());
          await persistNoteSourceBlob(did, bytes);
        } catch (_) {}
      }
      if (!bytes) continue;
      try {
        var tOpts = { data: new Uint8Array(bytes), cMapUrl: PDFJS_CMAP_URL, cMapPacked: true, standardFontDataUrl: PDFJS_STD_FONT_URL };
        if (sm.openPassword) tOpts.password = sm.openPassword;
        var pDoc = await pdfjsLib.getDocument(tOpts).promise;
        srcDocs[did] = { id: did, name: sm.name || rec.fileName || 'document.pdf', bytes: bytes, pdfJsDoc: pDoc, wasEncrypted: !!sm.wasEncrypted, openPassword: sm.openPassword || '' };
      } catch (_) {}
    }

    var validPages = (rec.pages || []).filter(function (p) { return p.isBlank || (p.sourceDocId && srcDocs[p.sourceDocId]); });
    if (!validPages.length) {
      if (isNoteDoc) validPages = [createNotePageObject(rec.noteConfig)];
      else return null;
    }

    var restoredOutlines = [];
    if (!isNoteDoc && srcKeys.length && srcDocs[srcKeys[0]]) {
      var docPages0 = validPages.filter(function (p) { return p.sourceDocId === srcKeys[0]; });
      if (docPages0.length) {
        var extOut = await extractPdfOutlineBookmarks(srcDocs[srcKeys[0]].pdfJsDoc, docPages0);
        restoredOutlines = extOut.outlines || [];
      }
    }

    var tabObj = {
      id: uid(),
      sourceDocs: srcDocs,
      pages: validPages,
      outlines: restoredOutlines,
      userBookmarks: rec.userBookmarks || [],
      bookmarksModified: false,
      currentPageIdx: 0,
      selectedPageUids: new Set(),
      selectedOverlayId: null,
      zoom: state.zoom || 1.0,
      zoomMode: state.zoomMode || 'manual',
      docMeta: {
        name: rec.fileName || (rec.title + '.pdf'),
        noteId: rec.id,
        folderId: rec.folderId || null,
        noteDriveFileId: rec.driveFileId || null,
        source: isNoteDoc ? 'local' : (rec.origSource || 'local'),
        driveFileId: isNoteDoc ? null : (rec.origDriveFileId || null),
        driveParentId: rec.origDriveParentId || state.driveRootId || 'root',
        wasEncrypted: false,
        openPassword: '',
        fileSize: rec.fileSize || 0,
        pdfMeta: rec.pdfMeta || null,
        isNote: isNoteDoc,
        noteConfig: isNoteDoc ? (rec.noteConfig || { template: 'ruled', bgColor: '#ffffff', widthPt: 595.28, heightPt: 841.89 }) : null
      },
      watermark: rec.watermark || createDefaultWatermark(),
      security: createDefaultSecurity(),
      history: [],
      historyIdx: -1,
      searchQuery: '',
      searchMatchesByPage: {},
      thumbCache: new Map()
    };
    pushHistoryForTab(tabObj);
    return tabObj;
  }

  async function applyRemoteWorkspaceSnapshot(ws, remoteWsTs) {
    if (!ws || !Array.isArray(ws.openTabs) || !ws.openTabs.length) return false;
    if (state.isActivelyDrawing) return false;
    // Do not disrupt user if a modal other than '내 문서' is currently open
    var openModals = document.querySelectorAll('.modal-backdrop.open');
    for (var m = 0; m < openModals.length; m++) {
      if (openModals[m].id !== 'modalNoteLibrary') return false;
    }

    _applyingRemoteProfile = true;
    state.sessionRestoring = true;
    try {
      var syncedTabs = [];
      for (var i = 0; i < ws.openTabs.length; i++) {
        var entry = ws.openTabs[i];
        if (!entry || !entry.noteId) continue;
        var tab = findOpenTabByNoteId(entry.noteId);
        if (!tab) {
          var rec = await getNoteRecordById(entry.noteId);
          if (rec) {
            tab = await buildTabObjectFromLibraryRecord(rec);
            if (tab) state.tabs.push(tab);
          }
        }
        if (tab) {
          tab.currentPageIdx = Math.max(0, Math.min(entry.currentPageIdx || 0, Math.max(0, tab.pages.length - 1)));
          if (typeof entry.zoom === 'number' && entry.zoom >= 0.3 && entry.zoom <= 3.0) tab.zoom = entry.zoom;
          if (entry.zoomMode) tab.zoomMode = entry.zoomMode;
          syncedTabs.push(tab);
        }
      }

      if (!syncedTabs.length) return false;

      // Close '내 문서' modal if it was auto-opened on empty local boot
      var libModal = $('modalNoteLibrary');
      if (libModal && libModal.classList.contains('open')) closeModal('modalNoteLibrary');

      var targetActive = (ws.activeNoteId && findOpenTabByNoteId(ws.activeNoteId)) || syncedTabs[0];
      state.activeTabId = targetActive.id;
      applyTabToCurrentState(targetActive);

      updateUIEnabled(true);
      updateDocPill();
      updateHistoryButtons();
      updateSecurityStatusUI();
      updateWatermarkStatusUI();
      state.multiGridSig = '';
      renderDocTabs();
      renderOutlineTree();
      renderBookmarksList();
      await renderThumbnails('thumbList');

      var targetWsMode = (ws.wsMode === 'write' || ws.wsMode === 'edit' || ws.wsMode === 'read') ? ws.wsMode : 'read';
      applyWorkspaceMode(targetWsMode, false, false);

      if (ws.dualView && ws.dualView.active) {
        var lt = ws.dualView.leftNoteId ? findOpenTabByNoteId(ws.dualView.leftNoteId) : null;
        var rt = ws.dualView.rightNoteId ? findOpenTabByNoteId(ws.dualView.rightNoteId) : null;
        state.dualView.syncScroll = !!ws.dualView.syncScroll;
        if (!state.dualView.active) await enterDualView();
        if (lt) {
          state.dualView.left.tabId = lt.id;
          state.dualView.left.pageIdx = Math.max(0, Math.min(ws.dualView.leftPageIdx || 0, Math.max(0, lt.pages.length - 1)));
          if (typeof ws.dualView.leftZoom === 'number') state.dualView.left.zoom = ws.dualView.leftZoom;
          if (ws.dualView.leftZoomMode) state.dualView.left.zoomMode = ws.dualView.leftZoomMode;
        }
        if (rt) {
          state.dualView.right.tabId = rt.id;
          state.dualView.right.pageIdx = Math.max(0, Math.min(ws.dualView.rightPageIdx || 0, Math.max(0, rt.pages.length - 1)));
          if (typeof ws.dualView.rightZoom === 'number') state.dualView.right.zoom = ws.dualView.rightZoom;
          if (ws.dualView.rightZoomMode) state.dualView.right.zoomMode = ws.dualView.rightZoomMode;
        }
        setDualActiveSide(ws.dualView.activeSide || 'left');
        refreshDualViewDocSelectors();
        await rebuildDualPane('left', true);
        await rebuildDualPane('right', true);
      } else {
        if (state.dualView.active) exitDualView(true);
        await renderCurrentPage({ scrollToPage: true });
      }

      var meta = getLocalProfileSyncMeta();
      meta.workspaceUpdatedAt = remoteWsTs || Date.now();
      saveLocalProfileSyncMeta(meta);
      return true;
    } finally {
      state.sessionRestoring = false;
      _applyingRemoteProfile = false;
      saveWorkspaceSessionNow();
    }
  }

  async function syncUserProfileWithDrive(notesFolderId, opts) {
    if (!isDriveSyncEnvironmentReady()) return { prefsApplied: false, wsApplied: false };
    try {
      if (_bootRestorePromise) {
        try { await _bootRestorePromise; } catch (_) {}
      }
      var fId = notesFolderId || await ensureDriveNotesFolder(false);
      var localMeta = getLocalProfileSyncMeta();
      var fileId = _driveUserProfileFileId || localMeta.driveFileId || null;

      if (!fileId) {
        var q = encodeURIComponent("name = '" + DRIVE_USER_PROFILE_NAME + "' and '" + fId + "' in parents and trashed = false");
        var chkRes = await driveFetch('https://www.googleapis.com/drive/v3/files?q=' + q + '&fields=files(id)&pageSize=1&supportsAllDrives=true&includeItemsFromAllDrives=true');
        var chkData = await chkRes.json();
        if (chkData && chkData.files && chkData.files.length) {
          fileId = chkData.files[0].id;
        }
      }

      var remote = null;
      if (fileId) {
        _driveUserProfileFileId = fileId;
        localMeta.driveFileId = fileId;
        saveLocalProfileSyncMeta(localMeta);
        try {
          var dlRes = await driveFetch('https://www.googleapis.com/drive/v3/files/' + fileId + '?alt=media&supportsAllDrives=true');
          remote = await dlRes.json();
        } catch (dlErr) {
          if (String(dlErr.message || '').indexOf('404') !== -1) {
            _driveUserProfileFileId = null;
            localMeta.driveFileId = null;
            saveLocalProfileSyncMeta(localMeta);
          }
        }
      }

      if (!remote || typeof remote !== 'object') {
        await uploadUserProfileToDrive({ folderId: fId });
        return { prefsApplied: false, wsApplied: false };
      }

      var prefsApplied = false;
      var wsApplied = false;
      var needPush = false;

      var rPrefsTs = remote.prefsUpdatedAt || 0;
      var lPrefsTs = localMeta.prefsUpdatedAt || 0;
      if (remote.prefs && rPrefsTs > lPrefsTs + 1000) {
        prefsApplied = applyRemotePrefsSnapshot(remote.prefs, rPrefsTs);
      } else if (lPrefsTs > rPrefsTs + 1500) {
        needPush = true;
      }

      var rWsTs = remote.workspaceUpdatedAt || 0;
      var lWsTs = localMeta.workspaceUpdatedAt || 0;
      if (remote.workspace && rWsTs > lWsTs + 2000 && remote.deviceId !== localMeta.deviceId) {
        wsApplied = await applyRemoteWorkspaceSnapshot(remote.workspace, rWsTs);
      } else if (lWsTs > rWsTs + 1500) {
        needPush = true;
      }

      if (needPush) {
        await uploadUserProfileToDrive({ folderId: fId });
      }

      if ((prefsApplied || wsApplied) && (!opts || opts.showToast !== false)) {
        var msg = (prefsApplied && wsApplied)
          ? '다른 기기의 펜·뷰 설정과 열린 문서 화면을 이어서 동기화했습니다.'
          : (wsApplied ? '다른 기기에서 보던 문서와 페이지 위치를 이어서 열었습니다.' : '다른 기기의 펜·뷰 설정을 동기화했습니다.');
      }
      return { prefsApplied: prefsApplied, wsApplied: wsApplied };
    } catch (err) {
      console.warn('Drive user profile sync error:', err);
      return { prefsApplied: false, wsApplied: false };
    }
  }

  async function uploadNoteSourcePdfAssetToDrive(notesFolderId, docId, bytes) {
    var assetsFolderId = await ensureDriveNoteAssetsFolder(notesFolderId);
    var assetFileName = docId + '.pdf';
    var q = encodeURIComponent("name = '" + assetFileName + "' and '" + assetsFolderId + "' in parents and trashed = false");
    var chkRes = await driveFetch('https://www.googleapis.com/drive/v3/files?q=' + q + '&fields=files(id)&pageSize=1&supportsAllDrives=true&includeItemsFromAllDrives=true');
    var chkData = await chkRes.json();
    if (chkData && chkData.files && chkData.files.length > 0) {
      return chkData.files[0].id;
    }

    var boundary = '-------PDFKeCoolAsset' + Date.now() + Math.random().toString(36).slice(2, 6);
    var meta = { name: assetFileName, mimeType: 'application/pdf', parents: [assetsFolderId] };
    var bodyBlob = new Blob([
      '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
      JSON.stringify(meta),
      '\r\n--' + boundary + '\r\nContent-Type: application/pdf\r\n\r\n',
      bytes,
      '\r\n--' + boundary + '--'
    ]);
    var upRes = await driveFetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id&supportsAllDrives=true',
      {
        method: 'POST',
        headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
        body: bodyBlob
      }
    );
    var upData = await upRes.json();
    return upData.id;
  }

  async function uploadNoteRecordToDrive(rec, uploadOpts) {
    if (!rec || !rec.id || !isDriveSyncEnvironmentReady()) return false;
    if (_noteDriveUploadingIds[rec.id]) return false;
    _noteDriveUploadingIds[rec.id] = true;

    try {
      var folderId = await ensureDriveNotesFolder(false);

      // Upload source PDF binary assets (once per docId) so PDFs & PDF-embedded notes sync across PC & Tablet
      if (rec.sourceDocsMeta) {
        var dids = Object.keys(rec.sourceDocsMeta);
        var dbForBlobs = null;
        for (var i = 0; i < dids.length; i++) {
          var did = dids[i];
          var sm = rec.sourceDocsMeta[did];
          if (sm && !sm.driveBlobFileId) {
            if (!dbForBlobs) dbForBlobs = await openNotesDb();
            var pdfBytes = await loadNoteSourceBlob(dbForBlobs, did);
            if (!pdfBytes) {
              var openT = findOpenTabByNoteId(rec.id);
              if (openT && openT.sourceDocs && openT.sourceDocs[did] && openT.sourceDocs[did].bytes) {
                pdfBytes = openT.sourceDocs[did].bytes;
              }
            }
            if (pdfBytes && pdfBytes.byteLength <= 80 * 1024 * 1024) {
              sm.driveBlobFileId = await uploadNoteSourcePdfAssetToDrive(folderId, did, pdfBytes);
            }
          }
        }
      }

      var fileName = sanitizeDriveNoteFileName(rec.title);
      var appProps = {
        kecNoteId: String(rec.id),
        kecDocType: getDocType(rec),
        kecUpdatedAt: String(rec.updatedAt || Date.now()),
        kecPageCount: String(rec.pageCount || 1)
      };

      var payloadObj = Object.assign({}, rec, { syncDirty: false });
      var jsonStr = JSON.stringify(payloadObj);
      var boundary = '-------PDFKeCoolNoteSync' + Date.now() + Math.random().toString(36).slice(2, 6);

      var uploadedId = rec.driveFileId || null;
      if (uploadedId) {
        try {
          var patchMeta = { name: fileName, mimeType: 'application/json', appProperties: appProps };
          var patchBody = new Blob([
            '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
            JSON.stringify(patchMeta),
            '\r\n--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
            jsonStr,
            '\r\n--' + boundary + '--'
          ]);
          var useKeepalive = !!(uploadOpts && uploadOpts.keepalive && jsonStr.length < 56000);
          var patchFetchOpts = {
            method: 'PATCH',
            headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
            body: patchBody
          };
          if (useKeepalive) patchFetchOpts.keepalive = true;
          var patchRes = await driveFetch(
            'https://www.googleapis.com/upload/drive/v3/files/' + uploadedId + '?uploadType=multipart&fields=id,name,modifiedTime&supportsAllDrives=true',
            patchFetchOpts
          );
          var patched = await patchRes.json();
          uploadedId = patched.id || uploadedId;
        } catch (patchErr) {
          if (String(patchErr.message || '').indexOf('404') !== -1) {
            uploadedId = null;
          } else {
            throw patchErr;
          }
        }
      }

      if (!uploadedId) {
        var postMeta = { name: fileName, mimeType: 'application/json', parents: [folderId], appProperties: appProps };
        var postBody = new Blob([
          '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
          JSON.stringify(postMeta),
          '\r\n--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
          jsonStr,
          '\r\n--' + boundary + '--'
        ]);
        var postRes = await driveFetch(
          'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime&supportsAllDrives=true',
          {
            method: 'POST',
            headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
            body: postBody
          }
        );
        var created = await postRes.json();
        uploadedId = created.id;
      }

      // Persist driveFileId & clean sync state back to IndexedDB without clobbering newer edits
      var latestLocal = await getNoteRecordById(rec.id);
      if (latestLocal) {
        latestLocal.driveFileId = uploadedId;
        if (rec.sourceDocsMeta && latestLocal.sourceDocsMeta) {
          Object.keys(rec.sourceDocsMeta).forEach(function (k) {
            if (latestLocal.sourceDocsMeta[k] && rec.sourceDocsMeta[k].driveBlobFileId) {
              latestLocal.sourceDocsMeta[k].driveBlobFileId = rec.sourceDocsMeta[k].driveBlobFileId;
            }
          });
        }
        if ((latestLocal.updatedAt || 0) <= (rec.updatedAt || 0)) {
          latestLocal.syncDirty = false;
        }
        latestLocal.lastSyncedAt = Date.now();
        await putNoteRecord(latestLocal);
      }

      var openTab = findOpenTabByNoteId(rec.id);
      if (openTab && openTab.docMeta) {
        openTab.docMeta.noteDriveFileId = uploadedId;
      }

      _lastNoteDriveSyncAt = Date.now();
      setNoteSyncBadge('synced', '드라이브 동기화됨 · ' + formatRelativeStamp(_lastNoteDriveSyncAt).slice(11));
      return true;
    } catch (err) {
      console.warn('Drive doc upload deferred:', err);
      return false;
    } finally {
      delete _noteDriveUploadingIds[rec.id];
    }
  }

  function scheduleDriveNoteUpload(noteId, delayMs) {
    if (!noteId || !isDriveSyncEnvironmentReady()) return;
    if (_noteDriveUploadTimers[noteId]) clearTimeout(_noteDriveUploadTimers[noteId]);
    _noteDriveUploadTimers[noteId] = setTimeout(async function () {
      delete _noteDriveUploadTimers[noteId];
      var rec = await getNoteRecordById(noteId);
      if (rec && (rec.syncDirty || !rec.driveFileId)) {
        await uploadNoteRecordToDrive(rec);
        var modalEl = $('modalNoteLibrary');
        if (modalEl && modalEl.classList.contains('open')) {
          renderNoteLibraryGridOnly();
        }
      }
    }, delayMs !== undefined ? delayMs : 2500);
  }

  async function downloadDriveNoteRecord(driveFileId) {
    var res = await driveFetch('https://www.googleapis.com/drive/v3/files/' + driveFileId + '?alt=media&supportsAllDrives=true');
    var rec = await res.json();
    if (!rec || !rec.id) return null;
    if (!rec.docType) rec.docType = 'note';
    rec.driveFileId = driveFileId;
    rec.syncDirty = false;
    rec.lastSyncedAt = Date.now();
    return rec;
  }

  async function syncNoteLibraryWithDrive(opts) {
    var cfg = opts || {};
    if (!isDriveSyncEnvironmentReady()) {
      setNoteSyncBadge('warn', '오프라인 저장 (드라이브 미연결)');
      return { ok: false, pulled: 0, pushed: 0 };
    }
    if (_driveNoteSyncInFlight) return _driveNoteSyncInFlight;

    setNoteSyncBadge('syncing', '드라이브 동기화 중...');
    _driveNoteSyncInFlight = (async function () {
      var pulled = 0, pushed = 0, removed = 0;
      try {
        await flushPendingDriveTrashQueue();
        var folderId = await ensureDriveNotesFolder(false);

        // Sync folder definitions manifest first
        await syncFoldersManifestWithDrive(folderId);

        // List all document files (.kecn.json) inside Drive folder
        var q = encodeURIComponent(
          "'" + folderId + "' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder'"
        );
        var listRes = await driveFetch(
          'https://www.googleapis.com/drive/v3/files?q=' + q
          + '&fields=files(id,name,modifiedTime,appProperties,size)&pageSize=200&supportsAllDrives=true&includeItemsFromAllDrives=true'
        );
        var listData = await listRes.json();
        var remoteFiles = (listData && listData.files) ? listData.files.filter(function (f) {
          return f.name && f.name !== DRIVE_FOLDERS_MANIFEST_NAME && f.name !== DRIVE_USER_PROFILE_NAME && (f.name.endsWith('.kecn.json') || (f.appProperties && f.appProperties.kecNoteId));
        }) : [];

        var localNotes = await loadAllLibraryNotes();
        var localById = {};
        var localByDriveId = {};
        localNotes.forEach(function (n) {
          localById[n.id] = n;
          if (n.driveFileId) localByDriveId[n.driveFileId] = n;
        });

        var seenLocalIds = {};

        for (var i = 0; i < remoteFiles.length; i++) {
          var rf = remoteFiles[i];
          var props = rf.appProperties || {};
          var remoteNoteId = props.kecNoteId || null;
          var remoteUpdatedAt = props.kecUpdatedAt ? parseInt(props.kecUpdatedAt, 10) : (Date.parse(rf.modifiedTime) || 0);

          var localRec = (remoteNoteId && localById[remoteNoteId]) || localByDriveId[rf.id] || null;
          if (!localRec) {
            try {
              var pulledRec = await downloadDriveNoteRecord(rf.id);
              if (pulledRec) {
                var existingAfterId = localById[pulledRec.id];
                if (!existingAfterId || (pulledRec.updatedAt || 0) >= (existingAfterId.updatedAt || 0)) {
                  await putNoteRecord(pulledRec);
                  pulled++;
                }
                seenLocalIds[pulledRec.id] = true;
              }
            } catch (_) {}
            continue;
          }

          seenLocalIds[localRec.id] = true;
          if (!localRec.driveFileId) {
            localRec.driveFileId = rf.id;
            await putNoteRecord(localRec);
          }

          var localUpdatedAt = localRec.updatedAt || 0;
          if (remoteUpdatedAt > localUpdatedAt + 1500 && !localRec.syncDirty) {
            try {
              var newerRec = await downloadDriveNoteRecord(rf.id);
              if (newerRec) {
                await putNoteRecord(newerRec);
                pulled++;
                // Live-refresh already open tab if another device edited it and we are not drawing!
                var liveTab = findOpenTabByNoteId(newerRec.id);
                if (liveTab && !state.isActivelyDrawing && Array.isArray(newerRec.pages) && newerRec.pages.length) {
                  var liveValid = newerRec.pages.filter(function (p) { return p.isBlank || (p.sourceDocId && liveTab.sourceDocs && liveTab.sourceDocs[p.sourceDocId]); });
                  if (liveValid.length) {
                    liveTab.pages = liveValid;
                    liveTab.userBookmarks = newerRec.userBookmarks || [];
                    if (newerRec.watermark) liveTab.watermark = newerRec.watermark;
                    if (newerRec.fileName) liveTab.docMeta.name = newerRec.fileName;
                    liveTab.currentPageIdx = Math.min(liveTab.currentPageIdx || 0, liveValid.length - 1);
                    if (liveTab.id === state.activeTabId) {
                      applyTabToCurrentState(liveTab);
                      state.multiGridSig = '';
                      if (!state.dualView.active && !state.organizerActive) renderCurrentPage({ scrollToPage: false });
                    }
                    if (state.dualView.active && !state.dualView.organizerActive) {
                      if (state.dualView.left.tabId === liveTab.id) rebuildDualPane('left', true);
                      if (state.dualView.right.tabId === liveTab.id) rebuildDualPane('right', true);
                    }
                  }
                }
              }
            } catch (_) {}
          } else if (localRec.syncDirty || localUpdatedAt > remoteUpdatedAt + 1500) {
            if (await uploadNoteRecordToDrive(localRec)) pushed++;
          }
        }

        for (var k = 0; k < localNotes.length; k++) {
          var ln = localNotes[k];
          if (seenLocalIds[ln.id]) continue;
          if (ln.driveFileId && !ln.syncDirty) {
            await deleteLocalNoteRecord(ln.id);
            removed++;
          } else {
            ln.driveFileId = null;
            if (await uploadNoteRecordToDrive(ln)) pushed++;
          }
        }

        // Sync cross-device user settings (pen/view) & active workspace (open tabs / current page)
        await syncUserProfileWithDrive(folderId, { showToast: true });

        _lastNoteDriveSyncAt = Date.now();
        await refreshNoteLibraryCountBadge();
        setNoteSyncBadge('synced', '드라이브 동기화됨 · ' + formatRelativeStamp(_lastNoteDriveSyncAt).slice(11));

        var modalEl = $('modalNoteLibrary');
        if (modalEl && modalEl.classList.contains('open')) {
          await renderNoteLibraryGridOnly();
        }
        if (!cfg.silent) {
          var summary = [];
          if (pulled > 0) summary.push('가져옴 ' + pulled + '개');
          if (pushed > 0) summary.push('업로드 ' + pushed + '개');
          if (removed > 0) summary.push('정리 ' + removed + '개');
        }
        return { ok: true, pulled: pulled, pushed: pushed, removed: removed };
      } catch (err) {
        console.warn('Drive doc sync failed:', err);
        setNoteSyncBadge('warn', '오프라인 저장 (동기화 재시도 필요)');
        if (!cfg.silent) toast('드라이브 동기화 실패: ' + err.message, 'warn');
        return { ok: false, pulled: pulled, pushed: pushed };
      } finally {
        _driveNoteSyncInFlight = null;
      }
    })();

    return _driveNoteSyncInFlight;
  }

  async function findMatchingLibraryPdfRecord(filename, source, driveFileId, fileSize) {
    var all = await loadAllLibraryNotes();
    for (var i = 0; i < all.length; i++) {
      var r = all[i];
      if (getDocType(r) !== 'pdf') continue;
      if (source === 'drive' && driveFileId && r.origDriveFileId === driveFileId) return r;
      if (source === 'local' && r.fileName === filename && fileSize && r.fileSize === fileSize) return r;
    }
    return null;
  }

  async function saveNoteTabToLibraryNow(tabObj, opts) {
    var cfg = opts || {};
    if (!tabObj || !tabObj.docMeta || !tabObj.pages || !tabObj.pages.length) return;
    if (tabObj.id === state.activeTabId) syncCurrentStateToTab();

    var isNote = !!tabObj.docMeta.isNote;
    if (!tabObj.docMeta.noteId) {
      tabObj.docMeta.noteId = (isNote ? 'note_' : 'doc_') + uid();
    }

    var noteId = tabObj.docMeta.noteId;
    var prevRec = await getNoteRecordById(noteId);
    var existingDriveId = (prevRec && prevRec.driveFileId) || tabObj.docMeta.noteDriveFileId || null;
    var folderId = (tabObj.docMeta.folderId !== undefined)
      ? tabObj.docMeta.folderId
      : (prevRec && prevRec.folderId !== undefined ? prevRec.folderId : null);

    var srcMeta = {};
    var blobPromises = [];
    if (tabObj.sourceDocs) {
      Object.keys(tabObj.sourceDocs).forEach(function (did) {
        var sd = tabObj.sourceDocs[did];
        if (sd) {
          var prevBlobDriveId = (prevRec && prevRec.sourceDocsMeta && prevRec.sourceDocsMeta[did])
            ? prevRec.sourceDocsMeta[did].driveBlobFileId
            : null;
          srcMeta[did] = {
            id: sd.id,
            name: sd.name,
            wasEncrypted: !!sd.wasEncrypted,
            openPassword: sd.openPassword || '',
            driveBlobFileId: prevBlobDriveId || null
          };
          if (sd.bytes) blobPromises.push(persistNoteSourceBlob(did, sd.bytes));
        }
      });
    }

    var coverUrl = (prevRec && prevRec.coverThumb) || '';
    try {
      coverUrl = await getThumbnailUrlForTab(tabObj, tabObj.pages[0], 220);
    } catch (_) {}

    var cleanRecord = JSON.parse(JSON.stringify({
      id: noteId,
      docType: isNote ? 'note' : 'pdf',
      folderId: folderId || null,
      title: getDisplayNoteTitle(tabObj.docMeta.name),
      fileName: tabObj.docMeta.name,
      pageCount: tabObj.pages.length,
      fileSize: computeTabTotalBytes(tabObj) || (prevRec && prevRec.fileSize) || 0,
      origSource: tabObj.docMeta.source || 'local',
      origDriveFileId: tabObj.docMeta.driveFileId || (prevRec && prevRec.origDriveFileId) || null,
      origDriveParentId: tabObj.docMeta.driveParentId || (prevRec && prevRec.origDriveParentId) || 'root',
      pdfMeta: tabObj.docMeta.pdfMeta || (prevRec && prevRec.pdfMeta) || null,
      template: isNote
        ? ((tabObj.docMeta.noteConfig && tabObj.docMeta.noteConfig.template) || (tabObj.pages[0].noteTemplate || 'ruled'))
        : 'pdf',
      noteConfig: tabObj.docMeta.noteConfig || { template: 'ruled', bgColor: '#ffffff', widthPt: 595.28, heightPt: 841.89 },
      pages: tabObj.pages,
      userBookmarks: tabObj.userBookmarks || [],
      watermark: tabObj.watermark || createDefaultWatermark(),
      sourceDocsMeta: srcMeta,
      coverThumb: coverUrl,
      driveFileId: existingDriveId,
      syncDirty: true,
      lastSyncedAt: (prevRec && prevRec.lastSyncedAt) || 0,
      updatedAt: Date.now()
    }));

    try {
      await Promise.all(blobPromises);
      await putNoteRecord(cleanRecord);
      refreshNoteLibraryCountBadge();
      if (cfg.immediateCloud) {
        if (_noteDriveUploadTimers[noteId]) {
          clearTimeout(_noteDriveUploadTimers[noteId]);
          delete _noteDriveUploadTimers[noteId];
        }
        uploadNoteRecordToDrive(cleanRecord, { keepalive: !!cfg.keepalive });
      } else {
        scheduleDriveNoteUpload(noteId, 2500);
      }
    } catch (_) {}
  }

  function scheduleAutoSaveNoteTab(tabObj) {
    if (!tabObj || !tabObj.docMeta || !tabObj.pages || !tabObj.pages.length || state.sessionRestoring) return;
    var key = tabObj.docMeta.noteId || tabObj.id;
    if (_noteAutoSaveTimers[key]) clearTimeout(_noteAutoSaveTimers[key]);
    _noteAutoSaveTimers[key] = setTimeout(function () {
      delete _noteAutoSaveTimers[key];
      saveNoteTabToLibraryNow(tabObj);
    }, 550);
  }

  async function loadAllLibraryNotes() {
    try {
      var db = await openNotesDb();
      var list = await new Promise(function (resolve) {
        try {
          var tx = db.transaction(NOTES_STORE, 'readonly');
          var req = tx.objectStore(NOTES_STORE).getAll();
          req.onsuccess = function () { resolve(req.result || []); };
          req.onerror = function () { resolve([]); };
        } catch (_) { resolve([]); }
      });
      list.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
      state.noteLibraryList = list;
      return list;
    } catch (_) {
      state.noteLibraryList = [];
      return [];
    }
  }

  async function refreshNoteLibraryCountBadge() {
    var list = await loadAllLibraryNotes();
    var badge = $('noteCountBadge');
    if (badge) {
      badge.textContent = String(list.length);
      badge.classList.toggle('hidden', list.length === 0);
    }
    return list;
  }

  function findOpenTabByNoteId(noteId) {
    if (!noteId) return null;
    for (var i = 0; i < state.tabs.length; i++) {
      if (state.tabs[i].docMeta && state.tabs[i].docMeta.noteId === noteId) return state.tabs[i];
    }
    return null;
  }

  async function openNoteFromLibrary(noteId) {
    closeModal('modalNoteLibrary');
    var existing = findOpenTabByNoteId(noteId);
    if (existing) {
      await switchToTab(existing.id);
      if (existing.docMeta && existing.docMeta.isNote) applyWorkspaceMode('write', false, false);
      return;
    }

    setLoading(true, '문서 불러오는 중...');
    try {
      var db = await openNotesDb();
      var rec = await getNoteRecordById(noteId);
      if (!rec) {
        toast('문서 데이터를 찾을 수 없습니다.', 'error');
        return;
      }

      var isNoteDoc = (getDocType(rec) === 'note');
      var srcDocs = {};
      var srcKeys = rec.sourceDocsMeta ? Object.keys(rec.sourceDocsMeta) : [];
      for (var k = 0; k < srcKeys.length; k++) {
        var did = srcKeys[k];
        var sm = rec.sourceDocsMeta[did];
        var bytes = await loadNoteSourceBlob(db, did);
        // Cross-device restore: download PDF binary from Drive _pdf_assets (or original Drive file) if not cached locally
        if (!bytes && sm && sm.driveBlobFileId && isDriveSyncEnvironmentReady()) {
          try {
            setLoading(true, 'Google 드라이브에서 PDF 원본 내려받는 중...');
            var bRes = await driveFetch('https://www.googleapis.com/drive/v3/files/' + sm.driveBlobFileId + '?alt=media&supportsAllDrives=true');
            bytes = new Uint8Array(await bRes.arrayBuffer());
            await persistNoteSourceBlob(did, bytes);
          } catch (_) {}
        }
        if (!bytes && !isNoteDoc && rec.origDriveFileId && isDriveSyncEnvironmentReady() && srcKeys.length === 1) {
          try {
            setLoading(true, 'Google 드라이브 원본 PDF 내려받는 중...');
            var oRes = await driveFetch('https://www.googleapis.com/drive/v3/files/' + rec.origDriveFileId + '?alt=media&supportsAllDrives=true');
            bytes = new Uint8Array(await oRes.arrayBuffer());
            await persistNoteSourceBlob(did, bytes);
          } catch (_) {}
        }
        if (!bytes) continue;
        try {
          var tOpts = { data: new Uint8Array(bytes), cMapUrl: PDFJS_CMAP_URL, cMapPacked: true, standardFontDataUrl: PDFJS_STD_FONT_URL };
          if (sm.openPassword) tOpts.password = sm.openPassword;
          var pDoc = await pdfjsLib.getDocument(tOpts).promise;
          srcDocs[did] = { id: did, name: sm.name || rec.fileName || 'document.pdf', bytes: bytes, pdfJsDoc: pDoc, wasEncrypted: !!sm.wasEncrypted, openPassword: sm.openPassword || '' };
        } catch (_) {}
      }

      var validPages = (rec.pages || []).filter(function (p) { return p.isBlank || (p.sourceDocId && srcDocs[p.sourceDocId]); });
      if (!validPages.length) {
        if (isNoteDoc) {
          validPages = [createNotePageObject(rec.noteConfig)];
        } else {
          toast('PDF 원본 파일이 아직 동기화되지 않았습니다. 온라인 상태에서 [지금 동기화] 후 다시 열어주세요.', 'warn');
          return;
        }
      }

      var restoredOutlines = [];
      if (!isNoteDoc && srcKeys.length && srcDocs[srcKeys[0]]) {
        var docPages0 = validPages.filter(function (p) { return p.sourceDocId === srcKeys[0]; });
        if (docPages0.length) {
          var extOut = await extractPdfOutlineBookmarks(srcDocs[srcKeys[0]].pdfJsDoc, docPages0);
          restoredOutlines = extOut.outlines || [];
        }
      }

      syncCurrentStateToTab();
      var tabObj = {
        id: uid(),
        sourceDocs: srcDocs,
        pages: validPages,
        outlines: restoredOutlines,
        userBookmarks: rec.userBookmarks || [],
        bookmarksModified: false,
        currentPageIdx: 0,
        selectedPageUids: new Set(),
        selectedOverlayId: null,
        zoom: state.zoom || 1.0,
        zoomMode: state.zoomMode || 'manual',
        docMeta: {
          name: rec.fileName || (rec.title + '.pdf'),
          noteId: rec.id,
          folderId: rec.folderId || null,
          noteDriveFileId: rec.driveFileId || null,
          source: isNoteDoc ? 'local' : (rec.origSource || 'local'),
          driveFileId: isNoteDoc ? null : (rec.origDriveFileId || null),
          driveParentId: rec.origDriveParentId || state.driveRootId || 'root',
          wasEncrypted: false,
          openPassword: '',
          fileSize: rec.fileSize || 0,
          pdfMeta: rec.pdfMeta || null,
          isNote: isNoteDoc,
          noteConfig: isNoteDoc ? (rec.noteConfig || { template: 'ruled', bgColor: '#ffffff', widthPt: 595.28, heightPt: 841.89 }) : null
        },
        watermark: rec.watermark || createDefaultWatermark(),
        security: createDefaultSecurity(),
        history: [],
        historyIdx: -1,
        searchQuery: '',
        searchMatchesByPage: {},
        thumbCache: new Map()
      };

      state.tabs.push(tabObj);
      state.activeTabId = tabObj.id;
      applyTabToCurrentState(tabObj);
      pushHistory();
      updateUIEnabled(true);
      updateDocPill();
      updateSecurityStatusUI();
      updateWatermarkStatusUI();
      state.multiGridSig = '';
      renderOutlineTree();
      renderBookmarksList();
      await renderThumbnails('thumbList');
      if (state.dualView.active) {
        refreshDualViewDocSelectors();
        state.dualView.right.tabId = tabObj.id;
        state.dualView.right.pageIdx = 0;
        if (state.dualView.organizerActive) await renderDualOrganizerPane('right');
        else await rebuildDualPane('right', true);
      } else {
        if (state.organizerActive) closeInlineOrganizer(true);
        await renderCurrentPage({ scrollToPage: true });
      }
      applyWorkspaceMode(isNoteDoc ? 'write' : 'read', false, false);
      scheduleSessionSave(300);
    } catch (err) {
      toast('문서 열기 실패: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  /* ---- Folder CRUD & Document Move Operations ---- */
  async function createLibraryFolderInteractive() {
    var name = await showAppPromptModal({
      title: '새 폴더 만들기',
      desc: 'PDF와 노트를 분류할 폴더 이름을 입력하세요.',
      placeholder: '예: 업무, 매뉴얼, 회의록',
      confirmText: '만들기'
    });
    if (name === null) return null;
    var trimmed = name.trim();
    if (!trimmed) return null;
    var fld = { id: 'fld_' + uid(), name: trimmed, updatedAt: Date.now(), deleted: false };
    await putLibraryFolderRecord(fld);
    await loadAllLibraryFolders();
    var rawAll = await loadAllLibraryFoldersRaw();
    uploadFoldersManifestToDrive(null, rawAll);
    await renderNoteLibraryGridOnly();
    return fld;
  }

  async function renameLibraryFolderInteractive(folderId, currentName) {
    var next = await showAppPromptModal({
      title: '폴더 이름 변경',
      desc: '새 폴더 이름을 입력하세요.',
      defaultValue: currentName || '',
      confirmText: '변경'
    });
    if (next === null) return;
    var trimmed = next.trim();
    if (!trimmed) return;
    await putLibraryFolderRecord({ id: folderId, name: trimmed, updatedAt: Date.now(), deleted: false });
    await loadAllLibraryFolders();
    var rawAll = await loadAllLibraryFoldersRaw();
    uploadFoldersManifestToDrive(null, rawAll);
    await renderNoteLibraryGridOnly();
  }

  async function deleteLibraryFolderInteractive(folderId, folderName) {
    var ok = await showAppConfirmModal({
      title: '폴더 삭제',
      message: '"' + folderName + '" 폴더를 삭제하시겠습니까?\n폴더 안의 PDF와 노트는 삭제되지 않고 [미분류]로 이동됩니다.',
      confirmText: '삭제',
      danger: true
    });
    if (!ok) return;
    await putLibraryFolderRecord({ id: folderId, name: folderName, updatedAt: Date.now(), deleted: true });

    // Move all documents inside this folder back to unfiled (folderId = null)
    var docs = await loadAllLibraryNotes();
    for (var i = 0; i < docs.length; i++) {
      if (docs[i].folderId === folderId) {
        docs[i].folderId = null;
        docs[i].updatedAt = Date.now();
        docs[i].syncDirty = true;
        await putNoteRecord(docs[i]);
        var openT = findOpenTabByNoteId(docs[i].id);
        if (openT && openT.docMeta) openT.docMeta.folderId = null;
        uploadNoteRecordToDrive(docs[i]);
      }
    }

    if (state.docsLib.activeFolderId === folderId) {
      state.docsLib.activeFolderId = '__all__';
    }
    await loadAllLibraryFolders();
    var rawAll = await loadAllLibraryFoldersRaw();
    uploadFoldersManifestToDrive(null, rawAll);
    await renderNoteLibraryGridOnly();
  }

  async function moveLibraryDocToFolder(docId, targetFolderId) {
    var rec = await getNoteRecordById(docId);
    if (!rec) return;
    var normTarget = targetFolderId || null;
    if ((rec.folderId || null) === normTarget) return;
    rec.folderId = normTarget;
    rec.updatedAt = Date.now();
    rec.syncDirty = true;
    await putNoteRecord(rec);
    var openT = findOpenTabByNoteId(docId);
    if (openT && openT.docMeta) openT.docMeta.folderId = normTarget;
    await renderNoteLibraryGridOnly();
    uploadNoteRecordToDrive(rec).then(function () {
      var m = $('modalNoteLibrary');
      if (m && m.classList.contains('open')) renderNoteLibraryGridOnly();
    });
  }

  async function openMoveDocFolderModal(docId) {
    var rec = await getNoteRecordById(docId);
    if (!rec) return;
    state.docsLib.moveDocId = docId;
    var folders = await loadAllLibraryFolders();
    $('moveDocTargetName').textContent = '"' + rec.title + '" 이동할 폴더 선택';
    var wrap = $('moveDocFolderOptions');
    wrap.innerHTML = '';

    var opts = [{ id: null, name: '미분류 (폴더 없음)' }].concat(folders);
    opts.forEach(function (f) {
      var isCur = ((rec.folderId || null) === (f.id || null));
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'move-folder-opt' + (isCur ? ' current' : '');
      btn.innerHTML = '<span>' + escapeHtml(f.name) + '</span>' + (isCur ? '<span style="font-size:11px;">현재 위치</span>' : '');
      btn.onclick = async function () {
        closeModal('modalMoveDocFolder');
        await moveLibraryDocToFolder(docId, f.id);
      };
      wrap.appendChild(btn);
    });
    openModal('modalMoveDocFolder');
  }

  async function renameLibraryNote(noteId, currentTitle) {
    var next = await showAppPromptModal({
      title: '문서 이름 변경',
      desc: '새 문서 이름을 입력하세요.',
      defaultValue: currentTitle || '새 문서',
      confirmText: '변경'
    });
    if (next === null) return;
    var trimmed = next.trim();
    if (!trimmed) return;
    var nextFileName = trimmed.toLowerCase().endsWith('.pdf') ? trimmed : (trimmed + '.pdf');

    var openTab = findOpenTabByNoteId(noteId);
    if (openTab) {
      openTab.docMeta.name = nextFileName;
      if (openTab.id === state.activeTabId) state.docMeta.name = nextFileName;
      renderDocTabs();
      scheduleSessionSave(200);
    }

    try {
      var rec = await getNoteRecordById(noteId);
      if (rec) {
        rec.title = getDisplayNoteTitle(nextFileName);
        rec.fileName = nextFileName;
        rec.updatedAt = Date.now();
        rec.syncDirty = true;
        await putNoteRecord(rec);
        uploadNoteRecordToDrive(rec).then(function () {
          var m = $('modalNoteLibrary');
          if (m && m.classList.contains('open')) renderNoteLibraryGridOnly();
        });
      }
      await renderNoteLibraryGridOnly();
    } catch (_) {}
  }

  async function duplicateLibraryNote(noteId) {
    try {
      var rec = await getNoteRecordById(noteId);
      if (!rec) return;
      var copy = JSON.parse(JSON.stringify(rec));
      copy.id = (getDocType(rec) === 'pdf' ? 'doc_' : 'note_') + uid();
      copy.title = (rec.title || '문서') + ' (사본)';
      copy.fileName = copy.title + '.pdf';
      copy.driveFileId = null;
      copy.syncDirty = true;
      copy.lastSyncedAt = 0;
      copy.updatedAt = Date.now();
      await putNoteRecord(copy);
      await renderNoteLibraryGridOnly();
      uploadNoteRecordToDrive(copy).then(function () {
        var m = $('modalNoteLibrary');
        if (m && m.classList.contains('open')) renderNoteLibraryGridOnly();
      });
    } catch (_) {}
  }

  async function deleteLibraryNote(noteId, title) {
    var ok = await showAppConfirmModal({
      title: '문서 삭제',
      message: '"' + title + '" 문서를 삭제하시겠습니까?\n(Google 드라이브 휴지통으로 이동됩니다)',
      confirmText: '삭제',
      danger: true
    });
    if (!ok) return;
    try {
      var rec = await getNoteRecordById(noteId);
      if (_noteDriveUploadTimers[noteId]) {
        clearTimeout(_noteDriveUploadTimers[noteId]);
        delete _noteDriveUploadTimers[noteId];
      }
      state.docsLib.selectedIds.delete(noteId);
      await deleteLocalNoteRecord(noteId);
      if (rec && rec.driveFileId) {
        if (isDriveSyncEnvironmentReady()) trashDriveFileSafely(rec.driveFileId);
        else enqueuePendingDriveTrash(rec.driveFileId);
      }
      var openTab = findOpenTabByNoteId(noteId);
      if (openTab) await closeTab(openTab.id);
      await renderNoteLibraryGridOnly();
    } catch (_) {}
  }

  function syncDocsBatchExportBar(visibleDocs) {
    var selCount = state.docsLib.selectedIds ? state.docsLib.selectedIds.size : 0;
    var vis = visibleDocs || [];
    var allVisSelected = vis.length > 0 && vis.every(function (d) { return state.docsLib.selectedIds.has(d.id); });
    if ($('btnDocsSelectAll')) {
      $('btnDocsSelectAll').textContent = allVisSelected ? '전체 해제' : '전체 선택';
      $('btnDocsSelectAll').disabled = vis.length === 0;
    }
    if ($('btnDocsClearSel')) {
      $('btnDocsClearSel').classList.toggle('hidden', selCount === 0);
    }
    if ($('btnDocsBatchExport')) {
      $('btnDocsBatchExport').classList.toggle('hidden', selCount === 0);
    }
    if ($('btnDocsBatchExportLabel')) {
      $('btnDocsBatchExportLabel').textContent = 'PDF 내보내기 (' + selCount + ')';
    }
  }

  async function buildPdfBytesForAnyTab(tabObj, targetPagesOpt, exportOpts) {
    syncCurrentStateToTab();
    var savedSnap = {
      sourceDocs: state.sourceDocs,
      pages: state.pages,
      outlines: state.outlines,
      userBookmarks: state.userBookmarks,
      bookmarksModified: state.bookmarksModified,
      currentPageIdx: state.currentPageIdx,
      selectedPageUids: state.selectedPageUids,
      selectedOverlayId: state.selectedOverlayId,
      zoom: state.zoom,
      zoomMode: state.zoomMode,
      docMeta: state.docMeta,
      watermark: state.watermark,
      security: state.security,
      history: state.history,
      historyIdx: state.historyIdx,
      searchQuery: state.searchQuery,
      searchMatchesByPage: state.searchMatchesByPage,
      thumbCache: state.thumbCache
    };
    try {
      applyTabToCurrentState(tabObj);
      var pagesToBuild = (targetPagesOpt && targetPagesOpt.length) ? targetPagesOpt : tabObj.pages;
      return await buildFinalPdfBytes(pagesToBuild, Object.assign({ optMode: 'normal', applySecurity: false }, exportOpts || {}));
    } finally {
      applyTabToCurrentState(savedSnap);
    }
  }

  async function executeBatchPdfExport(mode) {
    var ids = Array.from(state.docsLib.selectedIds || []);
    if (!ids.length) return;
    closeModal('modalBatchExport');
    setLoading(true, '선택한 ' + ids.length + '개 문서를 PDF로 변환하는 중...');
    try {
      var builtList = [];
      var usedNames = {};
      for (var i = 0; i < ids.length; i++) {
        var docId = ids[i];
        setLoading(true, 'PDF 변환 중... (' + (i + 1) + ' / ' + ids.length + ')');
        var openTab = findOpenTabByNoteId(docId);
        var tabToBuild = openTab;
        var isTemp = false;
        if (!tabToBuild) {
          var rec = await getNoteRecordById(docId);
          if (!rec) continue;
          tabToBuild = await buildTabObjectFromLibraryRecord(rec);
          isTemp = true;
        }
        if (!tabToBuild || !tabToBuild.pages || !tabToBuild.pages.length) continue;

        var pdfBytes = null;
        try {
          pdfBytes = await buildPdfBytesForAnyTab(tabToBuild, tabToBuild.pages, { optMode: 'normal', applySecurity: false });
        } finally {
          if (isTemp && tabToBuild.sourceDocs) {
            Object.keys(tabToBuild.sourceDocs).forEach(function (k) {
              var sd = tabToBuild.sourceDocs[k];
              if (sd && sd.pdfJsDoc && typeof sd.pdfJsDoc.destroy === 'function') {
                try { sd.pdfJsDoc.destroy(); } catch (_) {}
              }
            });
          }
        }
        if (!pdfBytes) continue;

        var rawTitle = getDisplayNoteTitle(tabToBuild.docMeta ? tabToBuild.docMeta.name : ('문서_' + (i + 1)));
        var safeBase = rawTitle.replace(new RegExp('[\\/:*?"<>|]+', 'g'), '_').trim() || ('문서_' + (i + 1));
        var finalName = safeBase + '.pdf';
        var dupIdx = 2;
        while (usedNames[finalName.toLowerCase()]) {
          finalName = safeBase + ' (' + dupIdx + ').pdf';
          dupIdx++;
        }
        usedNames[finalName.toLowerCase()] = true;
        builtList.push({ name: finalName, bytes: pdfBytes });
      }

      if (!builtList.length) {
        return toast('내보낼 수 있는 문서가 없습니다. (원본 PDF 동기화 상태를 확인해 주세요)', 'warn');
      }

      var now = new Date();
      var pad2 = function (n) { return String(n).padStart(2, '0'); };
      var stamp = now.getFullYear() + pad2(now.getMonth() + 1) + pad2(now.getDate());

      if (builtList.length === 1) {
        triggerBlobDownload(new Blob([builtList[0].bytes], { type: 'application/pdf' }), builtList[0].name);
      } else if (mode === 'merge') {
        setLoading(true, builtList.length + '개 PDF 문서를 하나로 병합 중...');
        var mergedDoc = await PDFLib.PDFDocument.create();
        for (var m = 0; m < builtList.length; m++) {
          var srcDoc = await PDFLib.PDFDocument.load(builtList[m].bytes, { ignoreEncryption: true });
          var copied = await mergedDoc.copyPages(srcDoc, srcDoc.getPageIndices());
          copied.forEach(function (pg) { mergedDoc.addPage(pg); });
        }
        var mergedBytes = await mergedDoc.save({ useObjectStreams: true });
        triggerBlobDownload(new Blob([mergedBytes], { type: 'application/pdf' }), 'PDF_KE_COOL_병합_' + builtList.length + '건_' + stamp + '.pdf');
      } else if (mode === 'individual') {
        for (var d = 0; d < builtList.length; d++) {
          triggerBlobDownload(new Blob([builtList[d].bytes], { type: 'application/pdf' }), builtList[d].name);
          if (d < builtList.length - 1) await new Promise(function (r) { setTimeout(r, 200); });
        }
      } else {
        setLoading(true, 'ZIP 파일로 압축하는 중...');
        var zip = new JSZip();
        builtList.forEach(function (item) { zip.file(item.name, item.bytes); });
        var zipBlob = await zip.generateAsync({ type: 'blob' });
        triggerBlobDownload(zipBlob, 'PDF_KE_COOL_선택내보내기_' + builtList.length + '건_' + stamp + '.zip');
      }

      state.docsLib.selectedIds.clear();
      await renderNoteLibraryGridOnly();
      toast(builtList.length + '개 문서 PDF 내보내기를 완료했습니다.', 'success');
    } catch (err) {
      toast('일괄 PDF 내보내기 실패: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  function renderDocsFolderSidebar(allDocs, folders) {
    var listEl = $('docsFolderList');
    if (!listEl) return;
    listEl.innerHTML = '';

    var folderNameMap = {};
    var folderCountMap = {};
    var unfiledCnt = 0;
    folders.forEach(function (f) { folderNameMap[f.id] = f.name; folderCountMap[f.id] = 0; });
    allDocs.forEach(function (d) {
      if (d.folderId && folderNameMap[d.folderId]) folderCountMap[d.folderId]++;
      else unfiledCnt++;
    });

    function buildFolderRow(id, label, count, isUserFolder) {
      var isAct = (state.docsLib.activeFolderId === id);
      var row = document.createElement('div');
      row.className = 'docs-folder-item' + (isAct ? ' active' : '');
      var iconSvg = (id === '__all__')
        ? '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>'
        : '<svg viewBox="0 0 24 24"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
      row.innerHTML =
        iconSvg +
        '<span class="docs-folder-name" title="' + escapeHtml(label) + '">' + escapeHtml(label) + '</span>' +
        (isUserFolder
          ? '<span class="docs-folder-acts">' +
              '<button type="button" class="docs-folder-act-btn act-f-ren" title="이름 변경">✎</button>' +
              '<button type="button" class="docs-folder-act-btn del act-f-del" title="폴더 삭제">×</button>' +
            '</span>'
          : '') +
        '<span class="docs-folder-cnt">' + count + '</span>';

      row.onclick = function (e) {
        if (e.target.closest('.docs-folder-acts')) return;
        state.docsLib.activeFolderId = id;
        renderNoteLibraryGridOnly();
      };

      if (isUserFolder) {
        row.querySelector('.act-f-ren').onclick = function (e) {
          e.stopPropagation();
          renameLibraryFolderInteractive(id, label);
        };
        row.querySelector('.act-f-del').onclick = function (e) {
          e.stopPropagation();
          deleteLibraryFolderInteractive(id, label);
        };
      }

      // Allow drag-and-drop of document cards onto any folder (except '__all__')
      if (id !== '__all__') {
        row.addEventListener('dragover', function (e) {
          e.preventDefault();
          row.classList.add('drag-over');
        });
        row.addEventListener('dragleave', function () {
          row.classList.remove('drag-over');
        });
        row.addEventListener('drop', function (e) {
          e.preventDefault();
          e.stopPropagation();
          row.classList.remove('drag-over');
          var docId = '';
          if (e.dataTransfer) {
            docId = e.dataTransfer.getData('application/x-pdfkecool-doc') || e.dataTransfer.getData('text/plain') || '';
          }
          if (docId) {
            moveLibraryDocToFolder(docId, id === '__unfiled__' ? null : id);
          }
        });
      }
      return row;
    }

    listEl.appendChild(buildFolderRow('__all__', '전체 문서', allDocs.length, false));
    listEl.appendChild(buildFolderRow('__unfiled__', '미분류', unfiledCnt, false));

    var sep = document.createElement('div');
    sep.className = 'docs-folder-sep';
    listEl.appendChild(sep);

    if (!folders.length) {
      var hint = document.createElement('div');
      hint.style.cssText = 'padding:10px 8px; font-size:11px; color:var(--text-muted); line-height:1.45;';
      hint.textContent = '우측 상단 [+ 새 폴더]로 PDF와 노트를 주제별로 정리해 보세요.';
      listEl.appendChild(hint);
    } else {
      folders.forEach(function (f) {
        listEl.appendChild(buildFolderRow(f.id, f.name, folderCountMap[f.id] || 0, true));
      });
    }
    return folderNameMap;
  }

  async function renderNoteLibraryGridOnly() {
    var grid = $('noteLibGrid');
    var countEl = $('noteLibCountText');
    if (!grid) return;

    var allDocs = await refreshNoteLibraryCountBadge();
    var folders = await loadAllLibraryFolders();
    var folderNameMap = renderDocsFolderSidebar(allDocs, folders);

    // Validate activeFolderId
    var actFld = state.docsLib.activeFolderId || '__all__';
    if (actFld !== '__all__' && actFld !== '__unfiled__' && !folderNameMap[actFld]) {
      actFld = '__all__';
      state.docsLib.activeFolderId = '__all__';
    }

    // Filter by folder
    var inFolder = allDocs.filter(function (d) {
      if (actFld === '__all__') return true;
      if (actFld === '__unfiled__') return !d.folderId || !folderNameMap[d.folderId];
      return d.folderId === actFld;
    });

    // Update type filter pill counts for current folder
    var pdfCnt = 0, noteCnt = 0;
    inFolder.forEach(function (d) {
      if (getDocType(d) === 'pdf') pdfCnt++;
      else noteCnt++;
    });
    if ($('docsCountAll')) $('docsCountAll').textContent = String(inFolder.length);
    if ($('docsCountPdf')) $('docsCountPdf').textContent = String(pdfCnt);
    if ($('docsCountNote')) $('docsCountNote').textContent = String(noteCnt);

    document.querySelectorAll('#docsTypeFilterGroup .docs-filter-pill').forEach(function (b) {
      b.classList.toggle('active', b.dataset.docfilter === state.docsLib.typeFilter);
    });

    // Filter by docType & search keyword
    var kw = ($('noteLibSearchInput') ? $('noteLibSearchInput').value.trim().toLowerCase() : '');
    var filtered = inFolder.filter(function (d) {
      if (state.docsLib.typeFilter !== 'all' && getDocType(d) !== state.docsLib.typeFilter) return false;
      if (kw && (d.title || '').toLowerCase().indexOf(kw) === -1) return false;
      return true;
    });

    // Sort documents
    var sortBy = state.docsLib.sortBy || 'updated-desc';
    filtered.sort(function (a, b) {
      if (sortBy === 'title-asc') {
        return String(a.title || '').localeCompare(String(b.title || ''), 'ko');
      }
      if (sortBy === 'type-pdf') {
        var ta = getDocType(a) === 'pdf' ? 0 : 1;
        var tb = getDocType(b) === 'pdf' ? 0 : 1;
        if (ta !== tb) return ta - tb;
        return (b.updatedAt || 0) - (a.updatedAt || 0);
      }
      if (sortBy === 'type-note') {
        var na = getDocType(a) === 'note' ? 0 : 1;
        var nb = getDocType(b) === 'note' ? 0 : 1;
        if (na !== nb) return na - nb;
        return (b.updatedAt || 0) - (a.updatedAt || 0);
      }
      if (sortBy === 'pages-desc') {
        return (b.pageCount || 1) - (a.pageCount || 1);
      }
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });

    var curTitle = (actFld === '__all__') ? '전체 문서' : (actFld === '__unfiled__' ? '미분류' : (folderNameMap[actFld] || '전체 문서'));
    if ($('docsCurrentFolderTitle')) $('docsCurrentFolderTitle').textContent = curTitle + ' (' + filtered.length + ')';
    if (countEl) countEl.textContent = '전체 문서 ' + allDocs.length + '개 (PDF ' + allDocs.filter(function (x) { return getDocType(x) === 'pdf'; }).length + ' · 노트 ' + allDocs.filter(function (x) { return getDocType(x) === 'note'; }).length + ')';
    var folderBtn = $('btnNoteLibOpenDriveFolder');
    if (folderBtn) folderBtn.classList.toggle('hidden', !_driveNotesFolderId);

    grid.innerHTML = '';

    if (!filtered.length) {
      state.docsLib.lastVisibleDocs = [];
      syncDocsBatchExportBar([]);
      grid.innerHTML = '<div class="note-lib-empty">' +
        (kw
          ? '검색 결과가 없습니다.'
          : '표시할 문서가 없습니다.<br><span style="font-size:12px;">상단 <strong>[열기]</strong>로 PDF를 불러오거나 <strong>[+ 새 노트]</strong>를 만들어 시작하세요.</span>') +
        '</div>';
      return;
    }

    state.docsLib.lastVisibleDocs = filtered;
    // Prune any selectedIds that no longer exist
    var existingIdSet = new Set(allDocs.map(function (x) { return x.id; }));
    Array.from(state.docsLib.selectedIds).forEach(function (sid) {
      if (!existingIdSet.has(sid)) state.docsLib.selectedIds.delete(sid);
    });
    syncDocsBatchExportBar(filtered);

    var tplNames = { blank: '무지', ruled: '줄노트', grid: '모눈', dot: '도트', cornell: '코넬', meeting: '회의록' };
    filtered.forEach(function (doc) {
      var isPdf = (getDocType(doc) === 'pdf');
      var isOpen = !!findOpenTabByNoteId(doc.id);
      var isChecked = state.docsLib.selectedIds.has(doc.id);
      var isSynced = !!(doc.driveFileId && !doc.syncDirty);
      var card = document.createElement('div');
      card.className = 'note-lib-card' + (isOpen ? ' is-open' : '') + (isChecked ? ' is-checked' : '');
      card.draggable = true;
      card.addEventListener('dragstart', function (e) {
        if (e.dataTransfer) {
          e.dataTransfer.setData('application/x-pdfkecool-doc', doc.id);
          e.dataTransfer.setData('text/plain', doc.id);
          e.dataTransfer.effectAllowed = 'move';
        }
      });

      var typeTag = isPdf ? 'PDF' : (tplNames[doc.template] || '노트');
      var typePillHtml = isPdf
        ? '<span class="doc-type-pill is-pdf">PDF</span>'
        : '<span class="doc-type-pill is-note">노트</span>';
      var syncPillHtml = isSynced
        ? '<span class="note-lib-sync-pill synced" title="Google 드라이브 동기화 완료">☁ 드라이브</span>'
        : '<span class="note-lib-sync-pill pending" title="드라이브 업로드 대기 중">로컬</span>';
      var fldName = (doc.folderId && folderNameMap[doc.folderId]) ? folderNameMap[doc.folderId] : '';
      var fldChipHtml = (actFld === '__all__' && fldName)
        ? '<span class="doc-folder-chip">📁 ' + escapeHtml(fldName) + '</span>'
        : '';

      card.innerHTML =
        '<div class="note-lib-thumb">' +
          typePillHtml +
          (isOpen ? '<span class="note-lib-open-pill">열림</span>' : '') +
          syncPillHtml +
          (doc.coverThumb ? '<img src="' + doc.coverThumb + '" alt="Cover" />' : '<span style="font-size:11px; color:var(--text-muted);">미리보기 없음</span>') +
        '</div>' +
        '<div class="note-lib-info">' +
          '<div class="note-lib-title" title="' + escapeHtml(doc.title) + '">' + escapeHtml(doc.title) + '</div>' +
          '<div class="note-lib-meta">' +
            '<span>' + typeTag + ' · ' + (doc.pageCount || 1) + 'p</span>' +
            '<span>' + escapeHtml(formatRelativeStamp(doc.updatedAt).slice(5)) + '</span>' +
          '</div>' +
          fldChipHtml +
        '</div>' +
        '<div class="note-lib-actions">' +
          '<label class="doc-card-select-wrap" title="일괄 PDF 내보내기 선택">' +
            '<input type="checkbox" class="doc-card-check"' + (isChecked ? ' checked' : '') + ' />' +
          '</label>' +
          '<button type="button" class="btn btn-surface btn-sm act-move" style="height:22px; padding:0 6px; font-size:10.5px;">폴더</button>' +
          '<button type="button" class="btn btn-surface btn-sm act-rename" style="height:22px; padding:0 6px; font-size:10.5px;">이름</button>' +
          '<button type="button" class="btn btn-surface btn-sm act-dup" style="height:22px; padding:0 6px; font-size:10.5px;">복제</button>' +
          '<button type="button" class="btn btn-danger btn-sm act-del" style="height:22px; padding:0 6px; font-size:10.5px;">삭제</button>' +
        '</div>';

      card.querySelector('.doc-card-check').onchange = function (e) {
        if (e.target.checked) state.docsLib.selectedIds.add(doc.id);
        else state.docsLib.selectedIds.delete(doc.id);
        card.classList.toggle('is-checked', e.target.checked);
        syncDocsBatchExportBar(state.docsLib.lastVisibleDocs || []);
      };

      card.onclick = function (e) {
        if (e.target.closest('.note-lib-actions')) return;
        openNoteFromLibrary(doc.id);
      };
      card.querySelector('.act-move').onclick = function (e) {
        e.stopPropagation();
        openMoveDocFolderModal(doc.id);
      };
      card.querySelector('.act-rename').onclick = function (e) {
        e.stopPropagation();
        renameLibraryNote(doc.id, doc.title);
      };
      card.querySelector('.act-dup').onclick = function (e) {
        e.stopPropagation();
        duplicateLibraryNote(doc.id);
      };
      card.querySelector('.act-del').onclick = function (e) {
        e.stopPropagation();
        deleteLibraryNote(doc.id, doc.title);
      };
      grid.appendChild(card);
    });
  }

  async function renderNoteLibraryModal() {
    for (var t = 0; t < state.tabs.length; t++) {
      if (state.tabs[t].docMeta && state.tabs[t].pages && state.tabs[t].pages.length) {
        await saveNoteTabToLibraryNow(state.tabs[t]);
      }
    }
    await renderNoteLibraryGridOnly();
  }

  async function openNoteLibraryModal() {
    openModal('modalNoteLibrary');
    await renderNoteLibraryModal();
    syncNoteLibraryWithDrive({ silent: true });
  }

  /* =========================================================================
   * 1H. V3.1 FULL WORKSPACE SESSION AUTO-SAVE & AUTO-RESTORE (INDEXEDDB)
   * ========================================================================= */
  var SESSION_IDB_NAME = 'PDFKeCoolSessionDB';
  var SESSION_META_STORE = 'meta';
  var SESSION_BLOB_STORE = 'blobs';
  var SESSION_META_KEY = 'workspace_v1';
  var _sessionSaveTimer = null;
  var _persistedBlobIds = new Set();

  function openSessionDb() {
    return new Promise(function (resolve, reject) {
      if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB unavailable'));
      var req = indexedDB.open(SESSION_IDB_NAME, 1);
      req.onupgradeneeded = function (e) {
        var db = e.target.result;
        if (!db.objectStoreNames.contains(SESSION_META_STORE)) db.createObjectStore(SESSION_META_STORE);
        if (!db.objectStoreNames.contains(SESSION_BLOB_STORE)) db.createObjectStore(SESSION_BLOB_STORE);
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function persistSourceDocBlobToSession(docId, uint8) {
    if (!docId || !uint8 || _persistedBlobIds.has(docId)) return Promise.resolve();
    // Skip single PDFs larger than 80MB to stay well within browser quota
    if (uint8.byteLength > 80 * 1024 * 1024) return Promise.resolve();
    _persistedBlobIds.add(docId);
    return openSessionDb().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(SESSION_BLOB_STORE, 'readwrite');
          var copyBuf = uint8.buffer.slice(uint8.byteOffset, uint8.byteOffset + uint8.byteLength);
          tx.objectStore(SESSION_BLOB_STORE).put(copyBuf, docId);
          tx.oncomplete = function () { resolve(); };
          tx.onerror = function () { _persistedBlobIds.delete(docId); resolve(); };
        } catch (_) { _persistedBlobIds.delete(docId); resolve(); }
      });
    }).catch(function () { _persistedBlobIds.delete(docId); });
  }

  function loadSessionBlob(db, docId) {
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction(SESSION_BLOB_STORE, 'readonly');
        var req = tx.objectStore(SESSION_BLOB_STORE).get(docId);
        req.onsuccess = function () { resolve(req.result ? new Uint8Array(req.result) : null); };
        req.onerror = function () { resolve(null); };
      } catch (_) { resolve(null); }
    });
  }

  function pruneUnusedSessionBlobs(activeDocIds) {
    return openSessionDb().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(SESSION_BLOB_STORE, 'readwrite');
          var store = tx.objectStore(SESSION_BLOB_STORE);
          var req = store.getAllKeys();
          req.onsuccess = function () {
            var keys = req.result || [];
            keys.forEach(function (k) {
              if (!activeDocIds.has(k)) {
                store.delete(k);
                _persistedBlobIds.delete(k);
              }
            });
          };
          tx.oncomplete = function () { resolve(); };
          tx.onerror = function () { resolve(); };
        } catch (_) { resolve(); }
      });
    }).catch(function () {});
  }

  function buildSerializableSessionSnapshot() {
    syncCurrentStateToTab();
    var referencedDocIds = new Set();
    var tabsOut = state.tabs.map(function (t) {
      var docMetaOut = Object.assign({}, t.docMeta || {});
      delete docMetaOut.localFileHandle;

      var srcMeta = {};
      if (t.sourceDocs) {
        Object.keys(t.sourceDocs).forEach(function (did) {
          var sd = t.sourceDocs[did];
          if (sd) {
            referencedDocIds.add(did);
            srcMeta[did] = {
              id: sd.id,
              name: sd.name,
              wasEncrypted: !!sd.wasEncrypted,
              openPassword: sd.openPassword || ''
            };
          }
        });
      }

      return {
        id: t.id,
        docMeta: docMetaOut,
        sourceDocsMeta: srcMeta,
        pages: t.pages || [],
        userBookmarks: t.userBookmarks || [],
        bookmarksModified: !!t.bookmarksModified,
        currentPageIdx: t.currentPageIdx || 0,
        zoom: t.zoom || 1.0,
        zoomMode: t.zoomMode || 'manual',
        watermark: t.watermark || createDefaultWatermark(),
        security: t.security || createDefaultSecurity()
      };
    });

    return {
      referencedDocIds: referencedDocIds,
      payload: {
        version: 1,
        savedAt: Date.now(),
        activeTabId: state.activeTabId,
        wsMode: state.wsMode,
        viewMode: state.viewMode,
        dualView: {
          active: !!state.dualView.active,
          syncScroll: !!state.dualView.syncScroll,
          leftTabId: state.dualView.left.tabId,
          leftPageIdx: state.dualView.left.pageIdx || 0,
          leftZoom: state.dualView.left.zoom || 1.0,
          leftZoomMode: state.dualView.left.zoomMode || 'fit-width',
          rightTabId: state.dualView.right.tabId,
          rightPageIdx: state.dualView.right.pageIdx || 0,
          rightZoom: state.dualView.right.zoom || 1.0,
          rightZoomMode: state.dualView.right.zoomMode || 'fit-width'
        },
        tabs: tabsOut
      }
    };
  }

  function saveWorkspaceSessionNow() {
    if (!state.bootRestoreDone || state.sessionRestoring) return Promise.resolve();
    var built = buildSerializableSessionSnapshot();
    var safePayload = JSON.parse(JSON.stringify(built.payload));

    // Ensure every referenced sourceDoc binary is persisted in blobs store
    var blobPromises = [];
    state.tabs.forEach(function (t) {
      if (!t.sourceDocs) return;
      Object.keys(t.sourceDocs).forEach(function (did) {
        var sd = t.sourceDocs[did];
        if (sd && sd.bytes) {
          blobPromises.push(persistSourceDocBlobToSession(did, sd.bytes));
        }
      });
    });

    return Promise.all(blobPromises).then(function () {
      return openSessionDb();
    }).then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(SESSION_META_STORE, 'readwrite');
          tx.objectStore(SESSION_META_STORE).put(safePayload, SESSION_META_KEY);
          tx.oncomplete = function () {
            pruneUnusedSessionBlobs(built.referencedDocIds);
            resolve();
          };
          tx.onerror = function () { resolve(); };
        } catch (_) { resolve(); }
      });
    }).catch(function () {});
  }

  function scheduleSessionSave(delayMs) {
    if (!state.bootRestoreDone || state.sessionRestoring) return;
    if (_sessionSaveTimer) clearTimeout(_sessionSaveTimer);
    _sessionSaveTimer = setTimeout(function () {
      _sessionSaveTimer = null;
      saveWorkspaceSessionNow();
    }, delayMs !== undefined ? delayMs : 500);
    markWorkspaceChangedAndScheduleSync();
  }

  async function restoreWorkspaceSessionOnBoot() {
    var db = null;
    try {
      db = await openSessionDb();
    } catch (_) {
      state.bootRestoreDone = true;
      return false;
    }

    var saved = await new Promise(function (resolve) {
      try {
        var tx = db.transaction(SESSION_META_STORE, 'readonly');
        var req = tx.objectStore(SESSION_META_STORE).get(SESSION_META_KEY);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { resolve(null); };
      } catch (_) { resolve(null); }
    });

    if (!saved || !Array.isArray(saved.tabs) || !saved.tabs.length) { state.bootRestoreDone = true; return false; }

    state.sessionRestoring = true;
    setLoading(true, '이전 작업 상태를 복원하는 중...');
    var restoredTabs = [];
    var loadedDocCache = {};

    try {
      for (var i = 0; i < saved.tabs.length; i++) {
        var st = saved.tabs[i];
        var srcDocs = {};
        var missingRequiredPdf = false;
        var srcMetaKeys = st.sourceDocsMeta ? Object.keys(st.sourceDocsMeta) : [];

        for (var k = 0; k < srcMetaKeys.length; k++) {
          var did = srcMetaKeys[k];
          if (loadedDocCache[did]) {
            srcDocs[did] = loadedDocCache[did];
            continue;
          }
          var sMeta = st.sourceDocsMeta[did];
          var bytes = await loadSessionBlob(db, did);
          // Fallback: if Drive file wasn't in IndexedDB (e.g. >80MB), try re-downloading from Drive
          if (!bytes && st.docMeta && st.docMeta.source === 'drive' && st.docMeta.driveFileId && srcMetaKeys.length === 1) {
            try {
              var res = await driveFetch('https://www.googleapis.com/drive/v3/files/' + st.docMeta.driveFileId + '?alt=media&supportsAllDrives=true');
              bytes = new Uint8Array(await res.arrayBuffer());
            } catch (_) {}
          }
          if (!bytes) {
            missingRequiredPdf = true;
            break;
          }
          _persistedBlobIds.add(did);
          try {
            var taskOpts = {
              data: new Uint8Array(bytes),
              cMapUrl: PDFJS_CMAP_URL,
              cMapPacked: true,
              standardFontDataUrl: PDFJS_STD_FONT_URL
            };
            if (sMeta.openPassword) taskOpts.password = sMeta.openPassword;
            var pdfJsDoc = await pdfjsLib.getDocument(taskOpts).promise;
            var docObj = {
              id: did,
              name: sMeta.name || (st.docMeta ? st.docMeta.name : 'document.pdf'),
              bytes: bytes,
              pdfJsDoc: pdfJsDoc,
              wasEncrypted: !!sMeta.wasEncrypted,
              openPassword: sMeta.openPassword || ''
            };
            srcDocs[did] = docObj;
            loadedDocCache[did] = docObj;
          } catch (_) {
            missingRequiredPdf = true;
            break;
          }
        }

        if (missingRequiredPdf) continue;

        var validPages = (st.pages || []).filter(function (p) {
          return p.isBlank || (p.sourceDocId && srcDocs[p.sourceDocId]);
        });
        if (!validPages.length) continue;

        // Re-extract read-only outlines from primary source doc if present
        var restoredOutlines = [];
        if (srcMetaKeys.length && srcDocs[srcMetaKeys[0]]) {
          var docPages0 = validPages.filter(function (p) { return p.sourceDocId === srcMetaKeys[0]; });
          if (docPages0.length) {
            var extOut = await extractPdfOutlineBookmarks(srcDocs[srcMetaKeys[0]].pdfJsDoc, docPages0);
            restoredOutlines = extOut.outlines || [];
          }
        }

        var tabObj = {
          id: st.id || uid(),
          sourceDocs: srcDocs,
          pages: validPages,
          outlines: restoredOutlines,
          userBookmarks: st.userBookmarks || [],
          bookmarksModified: !!st.bookmarksModified,
          currentPageIdx: Math.max(0, Math.min(st.currentPageIdx || 0, validPages.length - 1)),
          selectedPageUids: new Set(),
          selectedOverlayId: null,
          zoom: st.zoom || 1.0,
          zoomMode: st.zoomMode || 'manual',
          docMeta: st.docMeta || { name: '복원된 문서.pdf', source: 'local', isNote: false },
          watermark: st.watermark || createDefaultWatermark(),
          security: st.security || createDefaultSecurity(),
          history: [],
          historyIdx: -1,
          searchQuery: '',
          searchMatchesByPage: {},
          thumbCache: new Map()
        };
        pushHistoryForTab(tabObj);
        restoredTabs.push(tabObj);
      }

      if (!restoredTabs.length) return false;

      state.tabs = restoredTabs;
      var targetActive = null;
      for (var ti = 0; ti < restoredTabs.length; ti++) {
        if (restoredTabs[ti].id === saved.activeTabId) { targetActive = restoredTabs[ti]; break; }
      }
      if (!targetActive) targetActive = restoredTabs[0];

      state.activeTabId = targetActive.id;
      applyTabToCurrentState(targetActive);

      if (saved.viewMode === 'single' || saved.viewMode === 'continuous' || saved.viewMode === 'two-page') {
        state.viewMode = saved.viewMode;
        syncViewModeButtonsUI();
      }

      updateUIEnabled(true);
      updateDocPill();
      updateHistoryButtons();
      updateSecurityStatusUI();
      updateWatermarkStatusUI();
      state.multiGridSig = '';
      renderDocTabs();
      renderOutlineTree();
      renderBookmarksList();
      await renderThumbnails('thumbList');

      var targetWsMode = (saved.wsMode === 'write' || saved.wsMode === 'edit' || saved.wsMode === 'read') ? saved.wsMode : 'read';
      applyWorkspaceMode(targetWsMode, false, false);

      if (saved.dualView && saved.dualView.active) {
        state.dualView.syncScroll = !!saved.dualView.syncScroll;
        await enterDualView();
        if (saved.dualView.leftTabId && getTabById(saved.dualView.leftTabId)) {
          state.dualView.left.tabId = saved.dualView.leftTabId;
          state.dualView.left.pageIdx = saved.dualView.leftPageIdx || 0;
          state.dualView.left.zoom = saved.dualView.leftZoom || 1.0;
          state.dualView.left.zoomMode = saved.dualView.leftZoomMode || 'fit-width';
        }
        if (saved.dualView.rightTabId && getTabById(saved.dualView.rightTabId)) {
          state.dualView.right.tabId = saved.dualView.rightTabId;
          state.dualView.right.pageIdx = saved.dualView.rightPageIdx || 0;
          state.dualView.right.zoom = saved.dualView.rightZoom || 1.0;
          state.dualView.right.zoomMode = saved.dualView.rightZoomMode || 'fit-width';
        }
        refreshDualViewDocSelectors();
        await rebuildDualPane('left', true);
        await rebuildDualPane('right', true);
      } else {
        await renderCurrentPage({ scrollToPage: true });
      }

      return true;
    } catch (err) {
      console.error('Session restore error:', err);
      return false;
    } finally {
      state.sessionRestoring = false;
      state.bootRestoreDone = true;
      setLoading(false);
    }
  }

  /* =========================================================================
   * 1D. RECENT CLOSED FILES STORAGE (LOCALSTORAGE + INDEXEDDB CACHE, MAX 10)
   * ========================================================================= */
  var RECENT_STORAGE_KEY = 'pdf_ke_cool_recent_closed_v1';
  var RECENT_IDB_NAME = 'PDFKeCoolRecentDB';
  var RECENT_IDB_STORE = 'files';
  var RECENT_MAX_COUNT = 10;
  var RECENT_IDB_MAX_BYTES = 20 * 1024 * 1024; // 20MB per local file

  function openRecentDb() {
    return new Promise(function (resolve, reject) {
      if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB unavailable'));
      var req = indexedDB.open(RECENT_IDB_NAME, 1);
      req.onupgradeneeded = function (e) {
        var db = e.target.result;
        if (!db.objectStoreNames.contains(RECENT_IDB_STORE)) {
          db.createObjectStore(RECENT_IDB_STORE);
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function saveRecentBytesToIdb(key, uint8) {
    if (!uint8 || uint8.byteLength > RECENT_IDB_MAX_BYTES) return Promise.resolve();
    return openRecentDb().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(RECENT_IDB_STORE, 'readwrite');
          tx.objectStore(RECENT_IDB_STORE).put(uint8.buffer.slice(uint8.byteOffset, uint8.byteOffset + uint8.byteLength), key);
          tx.oncomplete = function () { resolve(); };
          tx.onerror = function () { resolve(); };
        } catch (_) { resolve(); }
      });
    }).catch(function () {});
  }

  function loadRecentBytesFromIdb(key) {
    return openRecentDb().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(RECENT_IDB_STORE, 'readonly');
          var req = tx.objectStore(RECENT_IDB_STORE).get(key);
          req.onsuccess = function () { resolve(req.result ? new Uint8Array(req.result) : null); };
          req.onerror = function () { resolve(null); };
        } catch (_) { resolve(null); }
      });
    }).catch(function () { return null; });
  }

  function deleteRecentBytesFromIdb(key) {
    return openRecentDb().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(RECENT_IDB_STORE, 'readwrite');
          tx.objectStore(RECENT_IDB_STORE).delete(key);
          tx.oncomplete = function () { resolve(); };
          tx.onerror = function () { resolve(); };
        } catch (_) { resolve(); }
      });
    }).catch(function () {});
  }

  function clearRecentIdb() {
    return openRecentDb().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(RECENT_IDB_STORE, 'readwrite');
          tx.objectStore(RECENT_IDB_STORE).clear();
          tx.oncomplete = function () { resolve(); };
          tx.onerror = function () { resolve(); };
        } catch (_) { resolve(); }
      });
    }).catch(function () {});
  }

  function loadRecentClosedMetadata() {
    try {
      var raw = localStorage.getItem(RECENT_STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) state.recentClosed = parsed.slice(0, RECENT_MAX_COUNT);
      }
    } catch (_) {
      state.recentClosed = [];
    }
    updateRecentBadgeUI();
  }

  function persistRecentClosedMetadata() {
    try {
      localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(state.recentClosed.slice(0, RECENT_MAX_COUNT)));
    } catch (_) {}
    updateRecentBadgeUI();
  }

  function updateRecentBadgeUI() {
    var badge = $('recentCountBadge');
    if (!badge) return;
    var cnt = state.recentClosed.length;
    badge.textContent = String(cnt);
    badge.classList.toggle('hidden', cnt === 0);
  }

  function computeTabTotalBytes(tab) {
    if (!tab) return 0;
    var seen = {};
    var total = 0;
    if (tab.pages && tab.sourceDocs) {
      for (var i = 0; i < tab.pages.length; i++) {
        var did = tab.pages[i].sourceDocId;
        if (did && !seen[did] && tab.sourceDocs[did] && tab.sourceDocs[did].bytes) {
          seen[did] = true;
          total += tab.sourceDocs[did].bytes.byteLength;
        }
      }
    }
    if (total === 0 && tab.docMeta && tab.docMeta.fileSize) return tab.docMeta.fileSize;
    return total;
  }

  function computeCurrentDocTotalBytes() {
    var seen = {};
    var total = 0;
    for (var i = 0; i < state.pages.length; i++) {
      var did = state.pages[i].sourceDocId;
      if (did && !seen[did] && state.sourceDocs[did] && state.sourceDocs[did].bytes) {
        seen[did] = true;
        total += state.sourceDocs[did].bytes.byteLength;
      }
    }
    if (total === 0 && state.docMeta && state.docMeta.fileSize) return state.docMeta.fileSize;
    return total;
  }

  function recordFileToRecent(info) {
    if (!info || !info.name) return;
    var totalBytes = info.fileSize || 0;
    var recId = uid();
    var primaryBytes = info.bytes ? new Uint8Array(info.bytes) : null;

    // Deduplicate existing entry with same Drive ID or same Local name+size
    var kept = [];
    for (var i = 0; i < state.recentClosed.length; i++) {
      var item = state.recentClosed[i];
      var isSameDrive = (info.source === 'drive' && info.driveFileId && item.driveFileId === info.driveFileId);
      var isSameLocal = (info.source === 'local' && item.source === 'local' && item.name === info.name && item.fileSize === totalBytes);
      if (isSameDrive || isSameLocal) {
        state.recentMemoryBytes.delete(item.id);
        deleteRecentBytesFromIdb(item.id);
      } else {
        kept.push(item);
      }
    }

    var now = new Date();
    var pad2 = function (n) { return String(n).padStart(2, '0'); };
    var timeStr = now.getFullYear() + '-' + pad2(now.getMonth() + 1) + '-' + pad2(now.getDate())
      + ' ' + pad2(now.getHours()) + ':' + pad2(now.getMinutes());

    var entry = {
      id: recId,
      name: info.name,
      source: info.source || 'local',
      driveFileId: info.driveFileId || null,
      driveParentId: info.driveParentId || 'root',
      fileSize: totalBytes,
      pageCount: info.pageCount || 0,
      openedAt: timeStr
    };

    kept.unshift(entry);
    while (kept.length > RECENT_MAX_COUNT) {
      var dropped = kept.pop();
      state.recentMemoryBytes.delete(dropped.id);
      deleteRecentBytesFromIdb(dropped.id);
    }

    state.recentClosed = kept;
    if (primaryBytes && info.source === 'local') {
      state.recentMemoryBytes.set(recId, primaryBytes);
      saveRecentBytesToIdb(recId, primaryBytes);
    }
    persistRecentClosedMetadata();
  }

  function deleteRecentClosedItem(itemId) {
    state.recentClosed = state.recentClosed.filter(function (x) { return x.id !== itemId; });
    state.recentMemoryBytes.delete(itemId);
    deleteRecentBytesFromIdb(itemId);
    persistRecentClosedMetadata();
    renderRecentFilesModal();
  }

  function renderRecentFilesModal() {
    var list = $('recentFilesList');
    if (!list) return;
    if (!state.recentClosed.length) {
      list.innerHTML = '<div style="padding:36px 20px; text-align:center; color:var(--text-muted);">최근에 연 PDF 파일이 없습니다.<br><span style="font-size:11px;">PDF 파일을 열면 여기에 최대 10개까지 자동 기록됩니다.</span></div>';
      return;
    }
    list.innerHTML = '';
    state.recentClosed.forEach(function (item) {
      var row = document.createElement('div');
      row.className = 'recent-row';
      var badgeLabel = item.source === 'drive' ? 'DRIVE' : 'LOCAL';
      var stamp = item.openedAt || item.closedAt || '';
      var metaStr = formatBytes(item.fileSize) + ' · ' + (item.pageCount || 0) + '페이지 · 열람 ' + stamp;
      row.innerHTML =
        '<div class="recent-row-main">' +
          '<span class="doc-pill-badge">' + badgeLabel + '</span>' +
          '<div class="recent-row-info">' +
            '<span class="recent-row-name">' + escapeHtml(item.name) + '</span>' +
            '<span class="recent-row-sub">' + escapeHtml(metaStr) + '</span>' +
          '</div>' +
        '</div>' +
        '<button type="button" class="recent-del-btn" data-tooltip="최근 목록에서 삭제" data-tooltip-pos="bottom" aria-label="삭제">×</button>';

      row.onclick = function (e) {
        if (e.target.closest('.recent-del-btn')) return;
        reopenRecentClosedItem(item);
      };
      row.querySelector('.recent-del-btn').onclick = function (e) {
        e.stopPropagation();
        hideGlobalTooltip();
        deleteRecentClosedItem(item.id);
      };
      list.appendChild(row);
    });
  }

  async function reopenRecentClosedItem(item) {
    closeModal('modalOpenHub');
    if (item.source === 'drive' && item.driveFileId) {
      setLoading(true, 'Google 드라이브에서 "' + item.name + '" 다시 여는 중...');
      try {
        var res = await driveFetch('https://www.googleapis.com/drive/v3/files/' + item.driveFileId + '?alt=media&supportsAllDrives=true');
        var buf = await res.arrayBuffer();
        await loadPdfBytes(new Uint8Array(buf), item.name, {
          isMerge: false,
          source: 'drive',
          driveFileId: item.driveFileId,
          driveParentId: item.driveParentId || state.driveRootId
        });
      } catch (err) {
        toast('최근 드라이브 파일 열기 실패: ' + err.message, 'error');
      } finally {
        setLoading(false);
      }
      return;
    }

    // Local file: try session memory cache first, then IndexedDB cache
    var cached = state.recentMemoryBytes.get(item.id) || null;
    if (!cached) {
      setLoading(true, '최근 로컬 파일 캐시 복원 중...');
      cached = await loadRecentBytesFromIdb(item.id);
      setLoading(false);
    }
    if (cached) {
      await loadPdfBytes(cached, item.name, { isMerge: false, source: 'local' });
    } else {
      toast('브라우저 보안 정책상 20MB 초과 로컬 파일은 재선택이 필요합니다. 내 PC에서 "' + item.name + '" 파일을 선택해 주세요.', 'warn');
      $('fileInputLocal').click();
    }
  }

  /* =========================================================================
   * 1A. GLOBAL FLOATING TOOLTIP ENGINE (TOP BAR, LEFT RAIL & TAB BAR)
   * ========================================================================= */
  var _activeTooltipEl = null;

  function hideGlobalTooltip() {
    var tip = $('appTooltip');
    if (tip) tip.classList.remove('visible');
    _activeTooltipEl = null;
  }

  function showGlobalTooltipFor(targetEl) {
    var tip = $('appTooltip');
    if (!tip || !targetEl) return hideGlobalTooltip();
    var text = targetEl.getAttribute('data-tooltip');
    if (!text) return hideGlobalTooltip();

    var pos = targetEl.getAttribute('data-tooltip-pos') || 'bottom';
    tip.textContent = text;
    tip.className = 'app-tooltip pos-' + pos;

    var rect = targetEl.getBoundingClientRect();
    var tipW = tip.offsetWidth;
    var tipH = tip.offsetHeight;
    var left = 0;
    var top = 0;

    if (pos === 'right') {
      left = rect.right + 10;
      top = rect.top + (rect.height - tipH) / 2;
      if (top < 8) top = 8;
      if (top + tipH > window.innerHeight - 8) top = window.innerHeight - tipH - 8;
    } else {
      var centerX = rect.left + rect.width / 2;
      left = centerX - tipW / 2;
      if (left < 8) left = 8;
      if (left + tipW > window.innerWidth - 8) left = window.innerWidth - tipW - 8;
      top = rect.bottom + 8;
      var arrowX = Math.max(10, Math.min(tipW - 10, centerX - left));
      tip.style.setProperty('--arrow-x', arrowX + 'px');
    }

    tip.style.left = Math.round(left) + 'px';
    tip.style.top = Math.round(top) + 'px';
    tip.classList.add('visible');
    _activeTooltipEl = targetEl;
  }

  function isElementVisiblyUnclipped(el, clientX, clientY) {
    if (!el) return false;
    if (el.closest && el.closest('.hidden, .collapsed')) return false;
    var cs = window.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return false;
    var r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    if (clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom) return false;

    // Verify no clipping ancestor (e.g. collapsed sidebar with width:0; overflow:hidden) clips this point!
    var p = el.parentElement;
    while (p && p !== document.body && p !== document.documentElement) {
      var pcs = window.getComputedStyle(p);
      if (pcs.display === 'none' || pcs.visibility === 'hidden') return false;
      if (pcs.overflow === 'hidden' || pcs.overflowX === 'hidden' || pcs.overflowY === 'hidden' ||
          pcs.overflow === 'clip' || pcs.overflow === 'auto' || pcs.overflow === 'scroll') {
        var pr = p.getBoundingClientRect();
        if (pr.width <= 1 || pr.height <= 1) return false;
        if (clientX < pr.left || clientX > pr.right || clientY < pr.top || clientY > pr.bottom) return false;
      }
      p = p.parentElement;
    }
    return true;
  }

  function findTooltipTargetAtPoint(clientX, clientY) {
    // 1. Live non-disabled element directly under cursor (guaranteed visible!)
    var direct = document.elementFromPoint(clientX, clientY);
    if (direct) {
      var found = direct.closest ? direct.closest('[data-tooltip]') : null;
      if (found && isElementVisiblyUnclipped(found, clientX, clientY)) return found;
    }
    // 2. Fallback strictly for visible :disabled controls (since disabled buttons don't receive mouse hit-testing)
    var candidates = document.querySelectorAll('.topbar [data-tooltip]:disabled, .tool-rail [data-tooltip]:disabled, .panel-toolbar [data-tooltip]:disabled, .bookmark-add-box [data-tooltip]:disabled');
    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      if (isElementVisiblyUnclipped(el, clientX, clientY)) {
        return el;
      }
    }
    return null;
  }

  function initGlobalTooltip() {
    document.addEventListener('mousemove', function (e) {
      var target = findTooltipTargetAtPoint(e.clientX, e.clientY);
      if (target) {
        if (_activeTooltipEl !== target) {
          showGlobalTooltipFor(target);
        }
      } else if (_activeTooltipEl) {
        hideGlobalTooltip();
      }
    });
    document.addEventListener('mousedown', hideGlobalTooltip);
    document.addEventListener('mouseleave', hideGlobalTooltip);
    window.addEventListener('blur', hideGlobalTooltip);
    window.addEventListener('scroll', hideGlobalTooltip, true);
  }

  /* =========================================================================
   * 1B. PURE-JS PDF 128-BIT RC4 STANDARD SECURITY HANDLER (V=2, R=3)
   * ========================================================================= */
  var PDF_PWD_PADDING = new Uint8Array([
    0x28, 0xBF, 0x4E, 0x5E, 0x4E, 0x75, 0x8A, 0x41,
    0x64, 0x00, 0x4E, 0x56, 0xFF, 0xFA, 0x01, 0x08,
    0x2E, 0x2E, 0x00, 0xB6, 0xD0, 0x68, 0x3E, 0x80,
    0x2F, 0x0C, 0xA9, 0xFE, 0x64, 0x53, 0x69, 0x7A
  ]);

  var MD5_K = [
    0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
    0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
    0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
    0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
    0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
    0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
    0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
    0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391
  ];

  var MD5_S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
  ];

  function md5Bytes(input) {
    var origLen = input.length;
    var padLen = ((56 - ((origLen + 1) % 64)) + 64) % 64;
    var totalLen = origLen + 1 + padLen + 8;
    var buf = new Uint8Array(totalLen);
    buf.set(input, 0);
    buf[origLen] = 0x80;
    var bitLenLow = (origLen * 8) >>> 0;
    var bitLenHigh = Math.floor((origLen * 8) / 4294967296) >>> 0;
    var dv = new DataView(buf.buffer);
    dv.setUint32(totalLen - 8, bitLenLow, true);
    dv.setUint32(totalLen - 4, bitLenHigh, true);

    var a0 = 0x67452301;
    var b0 = 0xefcdab89;
    var c0 = 0x98badcfe;
    var d0 = 0x10325476;
    var w = new Uint32Array(16);

    for (var offset = 0; offset < totalLen; offset += 64) {
      for (var j = 0; j < 16; j++) {
        w[j] = dv.getUint32(offset + j * 4, true);
      }
      var A = a0, B = b0, C = c0, D = d0;
      for (var i = 0; i < 64; i++) {
        var F, g;
        if (i < 16) {
          F = (B & C) | ((~B) & D);
          g = i;
        } else if (i < 32) {
          F = (D & B) | ((~D) & C);
          g = (5 * i + 1) % 16;
        } else if (i < 48) {
          F = B ^ C ^ D;
          g = (3 * i + 5) % 16;
        } else {
          F = C ^ (B | (~D));
          g = (7 * i) % 16;
        }
        F = (F + A + MD5_K[i] + w[g]) >>> 0;
        A = D;
        D = C;
        C = B;
        var s = MD5_S[i];
        B = (B + (((F << s) | (F >>> (32 - s))) >>> 0)) >>> 0;
      }
      a0 = (a0 + A) >>> 0;
      b0 = (b0 + B) >>> 0;
      c0 = (c0 + C) >>> 0;
      d0 = (d0 + D) >>> 0;
    }

    var out = new Uint8Array(16);
    var outDv = new DataView(out.buffer);
    outDv.setUint32(0, a0, true);
    outDv.setUint32(4, b0, true);
    outDv.setUint32(8, c0, true);
    outDv.setUint32(12, d0, true);
    return out;
  }

  function rc4Bytes(key, data) {
    var S = new Uint8Array(256);
    var i, j = 0, tmp;
    for (i = 0; i < 256; i++) S[i] = i;
    var klen = key.length;
    for (i = 0; i < 256; i++) {
      j = (j + S[i] + key[i % klen]) & 0xFF;
      tmp = S[i]; S[i] = S[j]; S[j] = tmp;
    }
    var out = new Uint8Array(data.length);
    i = 0; j = 0;
    for (var idx = 0; idx < data.length; idx++) {
      i = (i + 1) & 0xFF;
      j = (j + S[i]) & 0xFF;
      tmp = S[i]; S[i] = S[j]; S[j] = tmp;
      out[idx] = data[idx] ^ S[(S[i] + S[j]) & 0xFF];
    }
    return out;
  }

  function concatBytes(arrays) {
    var total = 0;
    for (var i = 0; i < arrays.length; i++) total += arrays[i].length;
    var out = new Uint8Array(total);
    var offset = 0;
    for (var k = 0; k < arrays.length; k++) {
      out.set(arrays[k], offset);
      offset += arrays[k].length;
    }
    return out;
  }

  function bytesToHex(bytes) {
    var hex = '';
    for (var i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex.toUpperCase();
  }

  function padPdfPassword(pwd) {
    var str = String(pwd || '');
    var out = new Uint8Array(32);
    var len = Math.min(32, str.length);
    for (var i = 0; i < len; i++) {
      out[i] = str.charCodeAt(i) & 0xFF;
    }
    for (var j = len; j < 32; j++) {
      out[j] = PDF_PWD_PADDING[j - len];
    }
    return out;
  }

  function computePdfPermissionsInt(sec) {
    // PDF 1.7 Table 22: Bits 1-2 = 0, Bits 7-8 = 1 (0xC0), Bits 13-32 = 1 (-3904)
    var p = -3904;
    if (sec.allowPrint) p = p | 4 | 2048;
    if (sec.allowModify) p = p | 8 | 32 | 256 | 1024;
    if (sec.allowCopy) p = p | 16 | 512;
    return p;
  }

  function computePdfObjKey(fileKey, objNum, genNum) {
    var suffix = new Uint8Array([
      objNum & 0xFF,
      (objNum >> 8) & 0xFF,
      (objNum >> 16) & 0xFF,
      genNum & 0xFF,
      (genNum >> 8) & 0xFF
    ]);
    return md5Bytes(concatBytes([fileKey, suffix])).slice(0, 16);
  }

  function extractPdfStringRawBytes(pdfStrObj) {
    if (typeof pdfStrObj.asBytes === 'function') {
      return pdfStrObj.asBytes();
    }
    var val = pdfStrObj.value || '';
    if (pdfStrObj instanceof PDFLib.PDFHexString) {
      var clean = val.replace(new RegExp('\\s+', 'g'), '');
      if (clean.length % 2 === 1) clean += '0';
      var hOut = new Uint8Array(clean.length / 2);
      for (var h = 0; h < hOut.length; h++) {
        hOut[h] = parseInt(clean.substr(h * 2, 2), 16) || 0;
      }
      return hOut;
    }
    // Literal PDFString fallback unescaper
    var arr = [];
    for (var i = 0; i < val.length; i++) {
      var ch = val[i];
      if (ch === '\\' && i + 1 < val.length) {
        var nx = val[++i];
        if (nx === 'n') arr.push(10);
        else if (nx === 'r') arr.push(13);
        else if (nx === 't') arr.push(9);
        else if (nx === 'b') arr.push(8);
        else if (nx === 'f') arr.push(12);
        else if (nx >= '0' && nx <= '7') {
          var oct = nx;
          if (i + 1 < val.length && val[i + 1] >= '0' && val[i + 1] <= '7') oct += val[++i];
          if (i + 1 < val.length && val[i + 1] >= '0' && val[i + 1] <= '7') oct += val[++i];
          arr.push(parseInt(oct, 8) & 0xFF);
        } else if (nx === '\n' || nx === '\r') {
          if (nx === '\r' && i + 1 < val.length && val[i + 1] === '\n') i++;
        } else {
          arr.push(nx.charCodeAt(0) & 0xFF);
        }
      } else {
        arr.push(ch.charCodeAt(0) & 0xFF);
      }
    }
    return new Uint8Array(arr);
  }

  function encryptPdfObjectRecursive(obj, objKey) {
    if (!obj || obj instanceof PDFLib.PDFRef) return obj;

    if (obj instanceof PDFLib.PDFString || obj instanceof PDFLib.PDFHexString) {
      var rawBytes = extractPdfStringRawBytes(obj);
      var encBytes = rc4Bytes(objKey, rawBytes);
      return PDFLib.PDFHexString.of(bytesToHex(encBytes));
    }

    if (obj instanceof PDFLib.PDFArray) {
      var sz = obj.size();
      for (var i = 0; i < sz; i++) {
        var item = obj.get(i);
        var encItem = encryptPdfObjectRecursive(item, objKey);
        if (encItem !== item) obj.set(i, encItem);
      }
      return obj;
    }

    if (obj instanceof PDFLib.PDFRawStream || (obj.contents instanceof Uint8Array && obj.dict)) {
      encryptPdfObjectRecursive(obj.dict, objKey);
      obj.contents = rc4Bytes(objKey, obj.contents);
      obj.dict.set(PDFLib.PDFName.of('Length'), PDFLib.PDFNumber.of(obj.contents.length));
      return obj;
    }

    if (obj instanceof PDFLib.PDFDict) {
      var entries = obj.entries();
      for (var k = 0; k < entries.length; k++) {
        var keyName = entries[k][0];
        var valObj = entries[k][1];
        var encVal = encryptPdfObjectRecursive(valObj, objKey);
        if (encVal !== valObj) obj.set(keyName, encVal);
      }
      return obj;
    }

    return obj;
  }

  async function encryptPdfBytesRC4_128(rawPdfBytes, sec) {
    var encDoc = await PDFLib.PDFDocument.load(rawPdfBytes, { updateMetadata: false });
    var userPwd = sec.userPassword || '';
    var ownerPwd = sec.ownerPassword || userPwd;
    var pVal = computePdfPermissionsInt(sec);

    // Random 16-byte File ID
    var seedStr = 'PDFKECOOL_' + Date.now() + '_' + Math.random() + '_' + rawPdfBytes.length;
    var seedBytes = new Uint8Array(seedStr.length);
    for (var s = 0; s < seedStr.length; s++) seedBytes[s] = seedStr.charCodeAt(s) & 0xFF;
    var fileId = md5Bytes(seedBytes);

    // Algorithm 3: Compute /O
    var paddedOwner = padPdfPassword(ownerPwd);
    var oDigest = md5Bytes(paddedOwner);
    for (var r1 = 0; r1 < 50; r1++) oDigest = md5Bytes(oDigest);
    var oKey = oDigest.slice(0, 16);
    var oVal = rc4Bytes(oKey, padPdfPassword(userPwd));
    for (var r2 = 1; r2 < 20; r2++) {
      var xorKey1 = new Uint8Array(16);
      for (var b1 = 0; b1 < 16; b1++) xorKey1[b1] = oKey[b1] ^ r2;
      oVal = rc4Bytes(xorKey1, oVal);
    }

    // Algorithm 2: Compute File Encryption Key
    var pBytes = new Uint8Array(4);
    new DataView(pBytes.buffer).setInt32(0, pVal, true);
    var fkDigest = md5Bytes(concatBytes([padPdfPassword(userPwd), oVal, pBytes, fileId]));
    for (var r3 = 0; r3 < 50; r3++) fkDigest = md5Bytes(fkDigest.slice(0, 16));
    var fileKey = fkDigest.slice(0, 16);

    // Algorithm 5: Compute /U
    var uHash = md5Bytes(concatBytes([PDF_PWD_PADDING, fileId]));
    var uEnc = rc4Bytes(fileKey, uHash);
    for (var r4 = 1; r4 < 20; r4++) {
      var xorKey2 = new Uint8Array(16);
      for (var b2 = 0; b2 < 16; b2++) xorKey2[b2] = fileKey[b2] ^ r4;
      uEnc = rc4Bytes(xorKey2, uEnc);
    }
    var uVal = concatBytes([uEnc, new Uint8Array(16)]);

    // Encrypt all existing indirect objects BEFORE registering /Encrypt dict
    var indirects = encDoc.context.enumerateIndirectObjects();
    for (var idx = 0; idx < indirects.length; idx++) {
      var ref = indirects[idx][0];
      var obj = indirects[idx][1];
      var objKey = computePdfObjKey(fileKey, ref.objectNumber, ref.generationNumber);
      var replaced = encryptPdfObjectRecursive(obj, objKey);
      if (replaced !== obj) {
        encDoc.context.assign(ref, replaced);
      }
    }

    // Attach /Encrypt dictionary and /ID array in trailer
    var encryptDict = encDoc.context.obj({
      Filter: PDFLib.PDFName.of('Standard'),
      V: 2,
      R: 3,
      Length: 128,
      P: pVal,
      O: PDFLib.PDFHexString.of(bytesToHex(oVal)),
      U: PDFLib.PDFHexString.of(bytesToHex(uVal))
    });
    var encryptRef = encDoc.context.register(encryptDict);
    encDoc.context.trailerInfo.Encrypt = encryptRef;

    var idHex = PDFLib.PDFHexString.of(bytesToHex(fileId));
    encDoc.context.trailerInfo.ID = encDoc.context.obj([idHex, idHex]);

    return encDoc.save({ useObjectStreams: false, addDefaultPage: false });
  }

  /* =========================================================================
   * 1C. PASSWORD PROMPT MODAL HELPER (FOR OPENING ENCRYPTED PDFS)
   * ========================================================================= */
  function promptPdfPassword(filename, isWrongRetry) {
    return new Promise(function (resolve) {
      $('pwdPromptFileName').textContent = filename;
      $('pwdPromptInput').value = '';
      $('pwdPromptInput').type = 'password';
      $('btnTogglePromptPwd').textContent = '보기';
      $('pwdPromptError').classList.toggle('hidden', !isWrongRetry);
      openModal('modalPasswordPrompt');
      setTimeout(function () { $('pwdPromptInput').focus(); }, 60);

      function cleanup() {
        $('btnPwdPromptSubmit').onclick = null;
        $('btnPwdPromptCancel').onclick = null;
        $('btnPwdPromptClose').onclick = null;
        $('pwdPromptInput').onkeydown = null;
        closeModal('modalPasswordPrompt');
      }

      function onSubmit() {
        var pwd = $('pwdPromptInput').value;
        cleanup();
        resolve(pwd);
      }

      function onCancel() {
        cleanup();
        resolve(null);
      }

      $('btnPwdPromptSubmit').onclick = onSubmit;
      $('btnPwdPromptCancel').onclick = onCancel;
      $('btnPwdPromptClose').onclick = onCancel;
      $('pwdPromptInput').onkeydown = function (e) {
        if (e.key === 'Enter') onSubmit();
        else if (e.key === 'Escape') onCancel();
      };
    });
  }

  /* =========================================================================
   * 2. PWA GOOGLE OAUTH 2.0 (GIS) / GAS HYBRID AUTH & DRIVE REST API v3
   * ========================================================================= */
  function savePwaTokenCache(token, expiresInSec) {
    var exp = Date.now() + Math.max(300, Number(expiresInSec) || 3500) * 1000;
    state.oauthToken = token;
    state.oauthTokenExp = exp;
    state.driveRootId = 'root';
    try {
      sessionStorage.setItem(PWA_TOKEN_CACHE_KEY, JSON.stringify({ token: token, exp: exp }));
    } catch (_) {}
    updatePwaAuthButtonUI();
  }

  function clearPwaTokenCache() {
    state.oauthToken = null;
    state.oauthTokenExp = 0;
    try { sessionStorage.removeItem(PWA_TOKEN_CACHE_KEY); } catch (_) {}
    updatePwaAuthButtonUI();
  }

  function restorePwaTokenFromSession() {
    try {
      var raw = sessionStorage.getItem(PWA_TOKEN_CACHE_KEY);
      if (!raw) return false;
      var parsed = JSON.parse(raw);
      if (parsed && parsed.token && parsed.exp && Date.now() < parsed.exp - 60000) {
        state.oauthToken = parsed.token;
        state.oauthTokenExp = parsed.exp;
        state.driveRootId = 'root';
        updatePwaAuthButtonUI();
        return true;
      }
      sessionStorage.removeItem(PWA_TOKEN_CACHE_KEY);
    } catch (_) {}
    return false;
  }

  function updatePwaAuthButtonUI() {
    var btn = $('btnPwaAuth');
    var lbl = $('pwaAuthLabel');
    if (!btn || !lbl) return;
    if (typeof google !== 'undefined' && google.script && google.script.run) {
      btn.classList.add('hidden');
      return;
    }
    var connected = isDriveSyncEnvironmentReady();
    btn.classList.toggle('btn-pwa-connected', connected);
    lbl.textContent = connected ? '드라이브 연결됨' : '드라이브 연결';
    btn.setAttribute(
      'data-tooltip',
      connected
        ? 'Google 드라이브 연결됨 (클릭하여 연결 해제 또는 재동기화)'
        : 'Google 계정으로 로그인하여 드라이브 파일 및 내 문서 동기화'
    );
  }

  function requestPwaOAuthToken(promptMode) {
    return new Promise(function (resolve, reject) {
      if (!isPwaGoogleClientConfigured()) {
        reject(new Error('app.js 상단의 PWA_CONFIG.GOOGLE_CLIENT_ID에 Google OAuth 클라이언트 ID를 설정해 주세요.'));
        return;
      }
      if (typeof google === 'undefined' || !google.accounts || !google.accounts.oauth2) {
        reject(new Error('Google 로그인 라이브러리를 불러오는 중입니다. 온라인 상태에서 잠시 후 다시 시도해 주세요.'));
        return;
      }
      if (!_gisTokenClient) {
        var cfg = {
          client_id: PWA_CONFIG.GOOGLE_CLIENT_ID.trim(),
          scope: PWA_CONFIG.DRIVE_SCOPE || 'https://www.googleapis.com/auth/drive',
          callback: function (resp) {
            var resFn = _gisPendingResolve;
            var rejFn = _gisPendingReject;
            _gisPendingResolve = null;
            _gisPendingReject = null;
            if (resp && resp.access_token) {
              savePwaTokenCache(resp.access_token, resp.expires_in);
              if (resFn) resFn({ token: resp.access_token, rootId: 'root' });
            } else {
              var errMsg = (resp && (resp.error_description || resp.error)) || 'Google 인증이 취소되었습니다.';
              if (rejFn) rejFn(new Error(errMsg));
            }
          },
          error_callback: function (err) {
            var rejFn = _gisPendingReject;
            _gisPendingResolve = null;
            _gisPendingReject = null;
            if (rejFn) rejFn(new Error((err && err.message) || 'Google 로그인 팝업이 닫혔습니다.'));
          }
        };
        if (PWA_CONFIG.HOSTED_DOMAIN) {
          cfg.hd = PWA_CONFIG.HOSTED_DOMAIN.trim();
        }
        _gisTokenClient = google.accounts.oauth2.initTokenClient(cfg);
      }
      _gisPendingResolve = resolve;
      _gisPendingReject = reject;
      _gisTokenClient.requestAccessToken({ prompt: promptMode !== undefined ? promptMode : '' });
    });
  }

  function fetchGasContext(opts) {
    // 1. Classic GAS Web App mode
    if (typeof google !== 'undefined' && google.script && google.script.run) {
      return new Promise(function (resolve, reject) {
        google.script.run
          .withSuccessHandler(function (ctx) {
            state.oauthToken = ctx.token;
            state.driveRootId = ctx.rootId || 'root';
            resolve(ctx);
          })
          .withFailureHandler(function (err) { reject(err); })
          .getClientContext();
      });
    }
    // 2. Standalone GitHub Pages PWA mode (Google Identity Services OAuth 2.0)
    var forceRefresh = !!(opts && opts.forceRefresh);
    if (!forceRefresh && state.oauthToken && (!state.oauthTokenExp || Date.now() < state.oauthTokenExp - 30000)) {
      return Promise.resolve({ token: state.oauthToken, rootId: 'root' });
    }
    return requestPwaOAuthToken(forceRefresh ? '' : '');
  }

  async function disconnectPwaGoogleDrive() {
    var ok = await showAppConfirmModal({
      title: 'Google 드라이브 연결 해제',
      message: '현재 기기에서 Google 드라이브 연결을 해제하시겠습니까?\n(로컬에 저장된 내 문서는 유지되며 오프라인 모드로 전환됩니다)',
      confirmText: '연결 해제',
      danger: false
    });
    if (!ok) return;
    var oldToken = state.oauthToken;
    clearPwaTokenCache();
    if (oldToken && typeof google !== 'undefined' && google.accounts && google.accounts.oauth2) {
      try { google.accounts.oauth2.revoke(oldToken, function () {}); } catch (_) {}
    }
    setNoteSyncBadge('warn', '오프라인 저장 (드라이브 미연결)');
    toast('Google 드라이브 연결을 해제했습니다.', 'info');
  }

  async function driveFetch(url, options, retry) {
    var opts = options || {};
    var allowRetry = retry !== undefined ? retry : true;
    if (!state.oauthToken || (state.oauthTokenExp && Date.now() >= state.oauthTokenExp - 15000)) {
      await fetchGasContext({ forceRefresh: true });
    }
    var headers = Object.assign({}, opts.headers || {}, {
      Authorization: 'Bearer ' + state.oauthToken
    });
    var res = await fetch(url, Object.assign({}, opts, { headers: headers }));
    if (res.status === 401 && allowRetry) {
      clearPwaTokenCache();
      await fetchGasContext({ forceRefresh: true });
      return driveFetch(url, opts, false);
    }
    if (!res.ok) {
      var errText = await res.text().catch(function () { return ''; });
      throw new Error('Drive API 오류 (' + res.status + '): ' + errText.slice(0, 140));
    }
    return res;
  }

  async function loadDriveFolder(folderId, folderName, pushBreadcrumb) {
    $('driveList').innerHTML = '<div style="padding:28px; text-align:center; color:var(--text-muted);">드라이브 목록 불러오는 중...</div>';
    state.driveSelectedFile = null;
    updateDriveFooter();

    if (pushBreadcrumb && folderName) {
      state.drivePath.push({ id: folderId, name: folderName });
    }
    renderDriveBreadcrumbs();

    try {
      var rawQ = "'" + folderId + "' in parents and trashed = false and "
        + "(mimeType = 'application/vnd.google-apps.folder' or mimeType = 'application/pdf')";
      var q = encodeURIComponent(rawQ);
      var url = 'https://www.googleapis.com/drive/v3/files?q=' + q
        + '&fields=files(id,name,mimeType,size,modifiedTime,parents)'
        + '&orderBy=folder,name&pageSize=100&supportsAllDrives=true&includeItemsFromAllDrives=true';
      var res = await driveFetch(url);
      var data = await res.json();
      renderDriveItems(data.files || []);
    } catch (err) {
      $('driveList').innerHTML = '<div style="padding:24px; color:var(--danger);">' + escapeHtml(err.message) + '</div>';
    }
  }

  async function searchDrivePdfs(keyword) {
    var kw = keyword || '';
    $('driveList').innerHTML = '<div style="padding:28px; text-align:center; color:var(--text-muted);">PDF 검색 중...</div>';
    state.driveSelectedFile = null;
    updateDriveFooter();
    try {
      var esc = kw.replace(new RegExp("'", 'g'), "\\'");
      var qStr = kw
        ? "mimeType = 'application/pdf' and trashed = false and name contains '" + esc + "'"
        : "mimeType = 'application/pdf' and trashed = false";
      var url = 'https://www.googleapis.com/drive/v3/files?q=' + encodeURIComponent(qStr)
        + '&fields=files(id,name,mimeType,size,modifiedTime,parents)'
        + '&orderBy=modifiedTime desc&pageSize=60&supportsAllDrives=true&includeItemsFromAllDrives=true';
      var res = await driveFetch(url);
      var data = await res.json();
      renderDriveItems(data.files || []);
    } catch (err) {
      $('driveList').innerHTML = '<div style="padding:24px; color:var(--danger);">' + escapeHtml(err.message) + '</div>';
    }
  }

  function renderDriveBreadcrumbs() {
    var wrap = $('driveBreadcrumbs');
    wrap.innerHTML = '';
    state.drivePath.forEach(function (crumb, idx) {
      if (idx > 0) {
        var sep = document.createElement('span');
        sep.textContent = '/';
        sep.style.color = 'var(--text-muted)';
        wrap.appendChild(sep);
      }
      var btn = document.createElement('button');
      btn.className = 'crumb-btn';
      btn.textContent = crumb.name;
      btn.onclick = function () {
        state.drivePath = state.drivePath.slice(0, idx + 1);
        loadDriveFolder(crumb.id, null, false);
      };
      wrap.appendChild(btn);
    });
  }

  function formatBytes(bytes) {
    if (!bytes) return '-';
    var n = Number(bytes);
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1048576).toFixed(2) + ' MB';
  }

  function renderDriveItems(files) {
    var list = $('driveList');
    if (!files.length) {
      list.innerHTML = '<div style="padding:36px; text-align:center; color:var(--text-muted);">표시할 폴더나 PDF 파일이 없습니다.</div>';
      return;
    }
    list.innerHTML = '';
    files.forEach(function (f) {
      var isFolder = f.mimeType === 'application/vnd.google-apps.folder';
      var row = document.createElement('div');
      row.className = 'drive-row';
      var iconSvg = isFolder
        ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#eab308" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>'
        : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';
      var metaText = (isFolder ? '폴더' : formatBytes(f.size)) + ' · ' + (f.modifiedTime ? f.modifiedTime.slice(0, 10) : '');
      row.innerHTML =
        '<div class="drive-row-left">' +
          iconSvg +
          '<span class="drive-row-name">' + escapeHtml(f.name) + '</span>' +
        '</div>' +
        '<div class="drive-row-meta">' + metaText + '</div>';

      row.onclick = function () {
        if (isFolder) {
          loadDriveFolder(f.id, f.name, true);
        } else {
          list.querySelectorAll('.drive-row').forEach(function (r) { r.classList.remove('selected'); });
          row.classList.add('selected');
          state.driveSelectedFile = f;
          updateDriveFooter();
        }
      };
      row.ondblclick = function () {
        if (!isFolder) {
          state.driveSelectedFile = f;
          openSelectedDrivePdf(false);
        }
      };
      list.appendChild(row);
    });
  }

  function updateDriveFooter() {
    var f = state.driveSelectedFile;
    $('btnDriveOpenFile').disabled = !f;
    var hasDoc = state.pages.length > 0;
    $('btnDriveMergeFile').classList.toggle('hidden', !hasDoc);
    $('btnDriveMergeFile').disabled = !f;
    $('driveSelectedHint').textContent = f
      ? ('선택됨: ' + f.name + ' (' + formatBytes(f.size) + ')')
      : '열려는 PDF 파일을 선택하세요.';
  }

  async function openSelectedDrivePdf(isMerge) {
    var f = state.driveSelectedFile;
    if (!f) return;
    closeModal('modalOpenHub');
    setLoading(true, 'Google 드라이브에서 "' + f.name + '" 다운로드 중...');
    try {
      var res = await driveFetch('https://www.googleapis.com/drive/v3/files/' + f.id + '?alt=media&supportsAllDrives=true');
      var buf = await res.arrayBuffer();
      var parentId = (f.parents && f.parents[0]) ? f.parents[0] : state.driveRootId;
      await loadPdfBytes(new Uint8Array(buf), f.name, {
        isMerge: isMerge,
        source: 'drive',
        driveFileId: f.id,
        driveParentId: parentId
      });
    } catch (err) {
      toast('드라이브 파일 로드 실패: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  /* =========================================================================
   * 3. MULTI-TAB DOCUMENT SESSION, PDF LOADING, MERGING & HISTORY (UNDO/REDO)
   * ========================================================================= */
  function getActiveTab() {
    if (!state.activeTabId) return null;
    for (var i = 0; i < state.tabs.length; i++) {
      if (state.tabs[i].id === state.activeTabId) return state.tabs[i];
    }
    return null;
  }

  function syncCurrentStateToTab() {
    var tab = getActiveTab();
    if (!tab) return;
    tab.sourceDocs = state.sourceDocs;
    tab.pages = state.pages;
    tab.outlines = state.outlines;
    tab.userBookmarks = state.userBookmarks;
    tab.bookmarksModified = state.bookmarksModified;
    tab.currentPageIdx = state.currentPageIdx;
    tab.selectedPageUids = state.selectedPageUids;
    tab.selectedOverlayId = state.selectedOverlayId;
    tab.zoom = state.zoom;
    tab.zoomMode = state.zoomMode;
    tab.docMeta = state.docMeta;
    tab.watermark = state.watermark;
    tab.security = state.security;
    tab.history = state.history;
    tab.historyIdx = state.historyIdx;
    tab.searchQuery = state.searchQuery;
    tab.searchMatchesByPage = state.searchMatchesByPage;
    tab.thumbCache = state.thumbCache;
  }

  function applyTabToCurrentState(tab) {
    state.sourceDocs = tab.sourceDocs;
    state.pages = tab.pages;
    state.outlines = tab.outlines || [];
    state.userBookmarks = tab.userBookmarks || [];
    state.bookmarksModified = !!tab.bookmarksModified;
    state.currentPageIdx = tab.currentPageIdx;
    state.selectedPageUids = tab.selectedPageUids;
    state.selectedOverlayId = tab.selectedOverlayId;
    state.zoom = tab.zoom;
    state.zoomMode = tab.zoomMode;
    state.docMeta = tab.docMeta;
    state.watermark = tab.watermark;
    state.security = tab.security;
    state.history = tab.history;
    state.historyIdx = tab.historyIdx;
    state.searchQuery = tab.searchQuery;
    state.searchMatchesByPage = tab.searchMatchesByPage;
    state.thumbCache = tab.thumbCache;
  }

  function parkPageStageSafely() {
    var stage = $('pageStage');
    var singleHost = $('singleStageHost');
    if (stage && singleHost && stage.parentNode !== singleHost) {
      singleHost.appendChild(stage);
    }
    state.multiDockedIdx = -1;
  }

  function teardownMultiPageGrid() {
    parkPageStageSafely();
    state.multiRenderGen++;
    if (state.multiObserver) {
      try { state.multiObserver.disconnect(); } catch (_) {}
      state.multiObserver = null;
    }
    var host = $('multiPageHost');
    if (host) {
      host.querySelectorAll('canvas').forEach(function (c) { c.width = 0; c.height = 0; });
      host.innerHTML = '';
    }
    state.multiRenderedSet.clear();
    state.multiGridSig = '';
  }

  function resetEmptyDocumentState() {
    if (state.organizerActive) {
      closeInlineOrganizer(true);
    }
    if (state.fullscreenView) {
      exitFullscreenView();
    }
    if (state.dualView.active) {
      exitDualView(true);
    }
    teardownMultiPageGrid();
    state.sourceDocs = {};
    state.pages = [];
    state.outlines = [];
    state.userBookmarks = [];
    state.bookmarksModified = false;
    state.currentPageIdx = 0;
    state.selectedPageUids = new Set();
    state.selectedOverlayId = null;
    state.zoom = 1.0;
    state.zoomMode = 'manual';
    state.docMeta = { name: '', source: 'local', driveFileId: null, driveParentId: 'root', wasEncrypted: false, openPassword: '', fileSize: 0, pdfMeta: null };
    state.watermark = createDefaultWatermark();
    state.security = createDefaultSecurity();
    state.history = [];
    state.historyIdx = -1;
    state.searchQuery = '';
    state.searchMatchesByPage = {};
    state.thumbCache = new Map();

    $('thumbList').innerHTML = '<div class="notice-box" style="text-align:center; margin-top:20px;">PDF를 열면 페이지 썸네일이 표시됩니다.<br>순서 변경은 전체 페이지 편집기를 이용하세요.</div>';
    $('searchInput').value = '';
    if ($('btnClearSearch')) $('btnClearSearch').classList.add('hidden');
    $('searchStatus').textContent = '검색어를 입력하고 Enter를 누르세요.';
    $('searchResults').innerHTML = '';
    $('docInfoBox').textContent = '열린 문서가 없습니다.';
    $('watermarkLayer').innerHTML = '';
    $('searchHighlightLayer').innerHTML = '';
    $('textSelectLayer').innerHTML = '';
    if ($('linkLayer')) $('linkLayer').innerHTML = '';
    $('textDetectLayer').innerHTML = '';
    if ($('outlineList')) $('outlineList').innerHTML = '';
    if ($('outlineStatus')) $('outlineStatus').textContent = '문서의 목차가 표시됩니다.';
    if ($('bookmarkList')) $('bookmarkList').innerHTML = '';
    if ($('bookmarkStatus')) $('bookmarkStatus').textContent = '페이지 우측 상단 책갈피를 눌러도 북마크할 수 있습니다.';
    if ($('bookmarkTitleInput')) $('bookmarkTitleInput').value = '';
    updateBookmarkBadgeUI();
    $('overlayLayer').innerHTML = '';
    $('drawPreviewLayer').innerHTML = '';
    $('pageTotal').textContent = '0';
    $('pageInput').value = '1';
    $('zoomSelect').value = '1';

    updateUIEnabled(false);
    syncQuickNoteAddPageBtn();
    updateHistoryButtons();
    updateSecurityStatusUI();
    updateWatermarkStatusUI();
    renderDocTabs();
    closePenPresetPopover(true);
    setTool('select');
    updateInspector(null);
  }

  function renderDocTabs() {
    var bar = $('docTabbar');
    var list = $('docTabsList');
    if (!bar || !list) return;

    syncCurrentStateToTab();

    bar.classList.remove('hidden');
    if (!state.tabs.length) {
      list.innerHTML = '';
      return;
    }

    list.innerHTML = '';

    state.tabs.forEach(function (tab) {
      var isActive = (tab.id === state.activeTabId);
      var el = document.createElement('div');
      el.className = 'doc-tab' + (isActive ? ' active' : '');
      el.setAttribute('data-tooltip', tab.docMeta.name + ' (' + tab.pages.length + '페이지)');
      el.setAttribute('data-tooltip-pos', 'bottom');

      var isNoteTab = !!(tab.docMeta && tab.docMeta.isNote);
      var srcLabel = isNoteTab ? 'N' : (tab.docMeta.source === 'drive' ? 'D' : 'L');
      var secDotHtml = '';
      if (tab.security && ((tab.security.mode === 'encrypt' && tab.security.userPassword) || tab.security.mode === 'keep')) {
        secDotHtml = '<span class="doc-tab-sec locked"></span>';
      } else if (tab.docMeta && tab.docMeta.wasEncrypted && tab.security && tab.security.mode === 'none') {
        secDotHtml = '<span class="doc-tab-sec unlocked"></span>';
      }

      el.innerHTML =
        '<span class="doc-tab-src' + (isNoteTab ? ' is-note' : '') + '">' + srcLabel + '</span>' +
        secDotHtml +
        '<span class="doc-tab-name">' + escapeHtml(tab.docMeta.name) + '</span>' +
        '<span class="doc-tab-pages">' + tab.pages.length + 'p</span>' +
        '<button type="button" class="doc-tab-close" data-tooltip="이 PDF 탭 닫기" data-tooltip-pos="bottom">×</button>';

      el.onclick = function (e) {
        if (e.target.closest('.doc-tab-close')) return;
        switchToTab(tab.id);
      };

      el.addEventListener('auxclick', function (e) {
        if (e.button === 1) {
          e.preventDefault();
          closeTab(tab.id);
        }
      });

      el.querySelector('.doc-tab-close').onclick = function (e) {
        e.stopPropagation();
        hideGlobalTooltip();
        closeTab(tab.id);
      };

      list.appendChild(el);
      if (isActive && typeof el.scrollIntoView === 'function') {
        try { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (_) {}
      }
    });
  }

  async function switchToTab(tabId) {
    if (tabId === state.activeTabId) return;
    var target = null;
    for (var i = 0; i < state.tabs.length; i++) {
      if (state.tabs[i].id === tabId) { target = state.tabs[i]; break; }
    }
    if (!target) return;

    syncCurrentStateToTab();
    state.activeTabId = target.id;
    applyTabToCurrentState(target);

    $('searchInput').value = state.searchQuery || '';
    syncSearchClearBtn();
    $('searchResults').innerHTML = '';
    $('searchStatus').textContent = state.searchQuery
      ? ('"' + state.searchQuery + '" 재검색하려면 Enter를 누르세요.')
      : '검색어를 입력하고 Enter를 누르세요.';

    syncZoomSelectUI();

    updateUIEnabled(true);
    syncQuickNoteAddPageBtn();
    updateHistoryButtons();
    updateSecurityStatusUI();
    updateWatermarkStatusUI();
    state.multiGridSig = '';
    renderDocTabs();
    renderOutlineTree();
    renderBookmarksList();
    await renderThumbnails('thumbList');
    if (state.dualView.active) {
      refreshDualViewDocSelectors();
      state.dualView.left.tabId = target.id;
      state.dualView.left.pageIdx = target.currentPageIdx || 0;
      if (state.dualView.organizerActive) {
        await renderDualOrganizerPane('left');
      } else {
        await rebuildDualPane('left', true);
      }
    } else if (state.organizerActive) {
      await renderThumbnails('organizerGrid');
      updateOrganizerCountInfo();
    } else {
      await renderCurrentPage({ scrollToPage: true });
    }
    scheduleSessionSave(400);
  }

  async function closeTab(tabId) {
    var idx = -1;
    for (var i = 0; i < state.tabs.length; i++) {
      if (state.tabs[i].id === tabId) { idx = i; break; }
    }
    if (idx === -1) return;

    if (tabId === state.activeTabId) {
      syncCurrentStateToTab();
    }
    var tabToClose = state.tabs[idx];
    if (tabToClose && tabToClose.docMeta && tabToClose.pages && tabToClose.pages.length) {
      await saveNoteTabToLibraryNow(tabToClose, { immediateCloud: true });
    }

    var removed = state.tabs.splice(idx, 1)[0];
    // Safely release PDF.js resources for closed tab
    if (removed && removed.sourceDocs) {
      Object.keys(removed.sourceDocs).forEach(function (k) {
        var docObj = removed.sourceDocs[k];
        if (docObj && docObj.pdfJsDoc && typeof docObj.pdfJsDoc.destroy === 'function') {
          try { docObj.pdfJsDoc.destroy(); } catch (_) {}
        }
      });
    }

    if (state.tabs.length === 0) {
      state.activeTabId = null;
      resetEmptyDocumentState();
      saveWorkspaceSessionNow();
      return;
    }

    if (tabId === state.activeTabId) {
      var nextIdx = Math.min(idx, state.tabs.length - 1);
      var nextTab = state.tabs[nextIdx];
      state.activeTabId = nextTab.id;
      applyTabToCurrentState(nextTab);

      $('searchInput').value = state.searchQuery || '';
    syncSearchClearBtn();
      $('searchResults').innerHTML = '';
      $('searchStatus').textContent = '검색어를 입력하고 Enter를 누르세요.';

      updateUIEnabled(true);
      updateHistoryButtons();
      updateSecurityStatusUI();
      updateWatermarkStatusUI();
      state.multiGridSig = '';
      renderDocTabs();
      renderOutlineTree();
      renderBookmarksList();
      await renderThumbnails('thumbList');
      if (state.dualView.active) {
        await handleDualViewAfterTabChange();
      } else if (state.organizerActive) {
        await renderThumbnails('organizerGrid');
        updateOrganizerCountInfo();
      } else {
        await renderCurrentPage({ scrollToPage: true });
      }
    } else {
      renderDocTabs();
      if (state.dualView.active) {
        await handleDualViewAfterTabChange();
      }
    }
    scheduleSessionSave(300);
  }

  function formatPdfDate(rawDate) {
    if (!rawDate) return '';
    var s = String(rawDate).trim();
    if (s.indexOf('D:') === 0) s = s.slice(2);
    var m = new RegExp('^(\\d{4})(\\d{2})?(\\d{2})?(\\d{2})?(\\d{2})?').exec(s);
    if (!m) return s;
    var out = m[1];
    if (m[2]) out += '-' + m[2];
    if (m[3]) out += '-' + m[3];
    if (m[4] && m[5]) out += ' ' + m[4] + ':' + m[5];
    return out;
  }

  async function extractDetailedPdfMetadata(pdfJsDoc) {
    var meta = {
      title: '',
      author: '',
      subject: '',
      keywords: '',
      copyright: '',
      creator: '',
      producer: '',
      pdfVersion: '',
      creationDate: '',
      modDate: ''
    };
    try {
      var res = await pdfJsDoc.getMetadata();
      var info = (res && res.info) ? res.info : {};
      var xmp = (res && res.metadata && typeof res.metadata.get === 'function') ? res.metadata : null;
      var getXmp = function (k) {
        if (!xmp) return '';
        var v = xmp.get(k);
        if (Array.isArray(v)) return v.filter(Boolean).join(', ');
        return v ? String(v).trim() : '';
      };

      meta.title = (info.Title ? String(info.Title).trim() : '') || getXmp('dc:title');
      meta.author = (info.Author ? String(info.Author).trim() : '') || getXmp('dc:creator');
      meta.subject = (info.Subject ? String(info.Subject).trim() : '') || getXmp('dc:description');
      meta.keywords = (info.Keywords ? String(info.Keywords).trim() : '') || getXmp('pdf:keywords');
      meta.creator = (info.Creator ? String(info.Creator).trim() : '') || getXmp('xmp:creatortool');
      meta.producer = (info.Producer ? String(info.Producer).trim() : '') || getXmp('pdf:producer');
      meta.pdfVersion = info.PDFFormatVersion ? String(info.PDFFormatVersion).trim() : '';
      meta.creationDate = formatPdfDate(info.CreationDate || getXmp('xmp:createdate'));
      meta.modDate = formatPdfDate(info.ModDate || getXmp('xmp:modifydate'));

      var customInfo = info.Custom || {};
      var rights = getXmp('dc:rights')
        || getXmp('xmprights:webstatement')
        || (customInfo.Copyright ? String(customInfo.Copyright).trim() : '')
        || (customInfo.copyright ? String(customInfo.copyright).trim() : '')
        || (info.Copyright ? String(info.Copyright).trim() : '');
      if (!rights && getXmp('xmprights:marked') === 'True') {
        rights = '저작권 보호됨 (Copyrighted)';
      }
      meta.copyright = rights;
    } catch (_) {}
    return meta;
  }

  async function resolvePdfDestToPageIndex(pdfJsDoc, dest) {
    try {
      var explicit = dest;
      if (typeof dest === 'string') {
        explicit = await pdfJsDoc.getDestination(dest);
      }
      if (Array.isArray(explicit) && explicit.length > 0) {
        var ref = explicit[0];
        if (typeof ref === 'number') return ref;
        if (ref && typeof ref === 'object') {
          return await pdfJsDoc.getPageIndex(ref);
        }
      }
    } catch (_) {}
    return -1;
  }

  var SAVED_BOOKMARKS_ROOT_TITLE = '★ 내 북마크';

  async function extractPdfOutlineBookmarks(pdfJsDoc, docPages) {
    var result = { outlines: [], userBookmarks: [] };
    try {
      var outline = await pdfJsDoc.getOutline();
      if (!outline || !outline.length) return result;

      async function convertNodes(items) {
        var out = [];
        for (var i = 0; i < items.length; i++) {
          var it = items[i];
          var pIdx = it.dest ? await resolvePdfDestToPageIndex(pdfJsDoc, it.dest) : -1;
          var pageUid = (pIdx >= 0 && pIdx < docPages.length) ? docPages[pIdx].uid : null;
          var children = (it.items && it.items.length) ? await convertNodes(it.items) : [];
          out.push({
            id: uid(),
            title: (it.title ? String(it.title).trim() : '') || (pIdx >= 0 ? ((pIdx + 1) + ' 페이지') : '목차 항목'),
            pageUid: pageUid,
            collapsed: true, // Req 2: 모든 목차 초기 접힘 상태
            children: children
          });
        }
        return out;
      }

      var allNodes = await convertNodes(outline);
      for (var k = 0; k < allNodes.length; k++) {
        var top = allNodes[k];
        if (top.title === SAVED_BOOKMARKS_ROOT_TITLE && top.children && top.children.length) {
          for (var c = 0; c < top.children.length; c++) {
            result.userBookmarks.push({
              id: uid(),
              title: top.children[c].title,
              pageUid: top.children[c].pageUid
            });
          }
        } else {
          result.outlines.push(top);
        }
      }
      return result;
    } catch (_) {
      return result;
    }
  }

  async function loadPdfBytes(uint8, filename, opts) {
    var cfg = opts || {};
    var isMerge = !!cfg.isMerge && state.tabs.length > 0 && !!state.activeTabId;
    var source = cfg.source || 'local';
    var driveFileId = cfg.driveFileId || null;
    var driveParentId = cfg.driveParentId || 'root';

    setLoading(true, isMerge ? ('"' + filename + '" 병합 분석 중...') : ('"' + filename + '" 렌더링 준비 중...'));
    try {
      var masterBytes = new Uint8Array(uint8);
      var pdfJsDoc = null;
      var attemptPassword = undefined;
      var wasEncrypted = false;

      // Attempt loading with PDF.js; prompt user automatically if password protected
      while (!pdfJsDoc) {
        try {
          var pdfJsBytes = new Uint8Array(masterBytes);
          var taskOpts = {
            data: pdfJsBytes,
            cMapUrl: PDFJS_CMAP_URL,
            cMapPacked: true,
            standardFontDataUrl: PDFJS_STD_FONT_URL
          };
          if (attemptPassword !== undefined) taskOpts.password = attemptPassword;
          pdfJsDoc = await pdfjsLib.getDocument(taskOpts).promise;
        } catch (loadErr) {
          if (loadErr && loadErr.name === 'PasswordException') {
            wasEncrypted = true;
            setLoading(false);
            var isWrong = (loadErr.code === 2);
            var entered = await promptPdfPassword(filename, isWrong);
            if (entered === null) {
              toast('암호 입력이 취소되었습니다.', 'warn');
              return;
            }
            attemptPassword = entered;
            setLoading(true, '"' + filename + '" 비밀번호 확인 중...');
          } else {
            throw loadErr;
          }
        }
      }

      // Also detect owner-encrypted PDFs (empty user password with /Encrypt dict)
      if (!wasEncrypted) {
        try {
          await PDFLib.PDFDocument.load(masterBytes);
        } catch (plErr) {
          if (plErr && String(plErr.message || '').toLowerCase().indexOf('encrypt') !== -1) {
            wasEncrypted = true;
          }
        }
      }

      var docId = uid();

      if (!isMerge) {
        // Preserve current active tab before opening a brand new tab
        syncCurrentStateToTab();

        var parsedMeta = await extractDetailedPdfMetadata(pdfJsDoc);
        var initSec = createDefaultSecurity();
        if (wasEncrypted) {
          initSec.mode = 'keep';
        }

        var newTab = {
          id: uid(),
          sourceDocs: {},
          pages: [],
          outlines: [],
          userBookmarks: [],
          bookmarksModified: false,
          currentPageIdx: 0,
          selectedPageUids: new Set(),
          selectedOverlayId: null,
          zoom: state.zoom || 1.0,
          zoomMode: state.zoomMode || 'manual',
          docMeta: {
            name: filename,
            source: source,
            driveFileId: driveFileId,
            driveParentId: driveParentId,
            wasEncrypted: wasEncrypted,
            openPassword: attemptPassword || '',
            fileSize: masterBytes.byteLength,
            pdfMeta: parsedMeta
          },
          watermark: createDefaultWatermark(),
          security: initSec,
          history: [],
          historyIdx: -1,
          searchQuery: '',
          searchMatchesByPage: {},
          thumbCache: new Map()
        };

        state.tabs.push(newTab);
        state.activeTabId = newTab.id;
        applyTabToCurrentState(newTab);
        $('searchInput').value = '';
        syncSearchClearBtn();
        $('searchResults').innerHTML = '';
        $('searchStatus').textContent = '검색어를 입력하고 Enter를 누르세요.';
        syncZoomSelectUI();
      } else if (wasEncrypted) {
        state.docMeta.wasEncrypted = true;
      }

      state.sourceDocs[docId] = {
        id: docId,
        name: filename,
        bytes: masterBytes,
        pdfJsDoc: pdfJsDoc,
        wasEncrypted: wasEncrypted,
        openPassword: attemptPassword || ''
      };

      // Check for embedded PDF KE COOL Editable Note Project JSON (seamless resume!)
      var restoredProject = null;
      if (!isMerge && typeof pdfJsDoc.getAttachments === 'function') {
        try {
          var atts = await pdfJsDoc.getAttachments();
          if (atts && atts[PDF_KE_COOL_PROJECT_FILE] && atts[PDF_KE_COOL_PROJECT_FILE].content) {
            var jsonTxt = new TextDecoder('utf-8').decode(atts[PDF_KE_COOL_PROJECT_FILE].content);
            var parsedProj = JSON.parse(jsonTxt);
            if (parsedProj && parsedProj.version === 3 && Array.isArray(parsedProj.pages) && parsedProj.pages.length === pdfJsDoc.numPages) {
              restoredProject = parsedProj;
            }
          }
        } catch (_) {}
      }

      var newPages = [];
      if (restoredProject) {
        state.docMeta.isNote = !!restoredProject.isNote;
        if (state.docMeta.isNote && !state.docMeta.noteId) state.docMeta.noteId = 'note_' + uid();
        state.docMeta.noteConfig = restoredProject.noteConfig || { template: 'ruled', bgColor: '#ffffff', widthPt: 595.28, heightPt: 841.89 };
        for (var ri = 0; ri < restoredProject.pages.length; ri++) {
          var rp = restoredProject.pages[ri];
          if (rp && rp.kind === 'note') {
            newPages.push({
              uid: uid(),
              sourceDocId: null,
              sourcePageIndex: -1,
              isBlank: true,
              blankW: rp.blankW || 595.28,
              blankH: rp.blankH || 841.89,
              noteTemplate: rp.noteTemplate || 'blank',
              noteBgColor: rp.noteBgColor || '#ffffff',
              rotation: rp.rotation || 0,
              overlays: Array.isArray(rp.overlays) ? rp.overlays : []
            });
          } else {
            newPages.push({
              uid: uid(),
              sourceDocId: docId,
              sourcePageIndex: ri,
              isBlank: false,
              blankW: 595.28,
              blankH: 841.89,
              rotation: 0,
              overlays: []
            });
          }
        }
      } else {
        for (var i = 1; i <= pdfJsDoc.numPages; i++) {
          newPages.push({
            uid: uid(),
            sourceDocId: docId,
            sourcePageIndex: i - 1,
            isBlank: false,
            blankW: 595.28,
            blankH: 841.89,
            rotation: 0,
            overlays: []
          });
        }
      }

      Array.prototype.push.apply(state.pages, newPages);
      var extracted = await extractPdfOutlineBookmarks(pdfJsDoc, newPages);
      if (extracted.outlines.length) {
        Array.prototype.push.apply(state.outlines, extracted.outlines);
      }
      if (extracted.userBookmarks.length) {
        Array.prototype.push.apply(state.userBookmarks, extracted.userBookmarks);
      }
      // Req 1: 파일 열기 시점에 즉시 최근 파일 등록 + 내 문서(오프라인/드라이브) 자동 등록
      if (!isMerge) {
        recordFileToRecent({
          name: filename,
          source: source,
          driveFileId: driveFileId,
          driveParentId: driveParentId,
          fileSize: masterBytes.byteLength,
          pageCount: pdfJsDoc.numPages,
          bytes: masterBytes
        });
        if (!state.docMeta.noteId) {
          var matchedLib = await findMatchingLibraryPdfRecord(filename, source, driveFileId, masterBytes.byteLength);
          if (matchedLib) {
            state.docMeta.noteId = matchedLib.id;
            state.docMeta.folderId = matchedLib.folderId || null;
            state.docMeta.noteDriveFileId = matchedLib.driveFileId || null;
          } else {
            state.docMeta.noteId = (state.docMeta.isNote ? 'note_' : 'doc_') + uid();
            state.docMeta.folderId = state.docsLib.pendingFolderId || null;
          }
          state.docsLib.pendingFolderId = null;
        }
      }
      pushHistory();
      syncCurrentStateToTab();
      updateUIEnabled(true);
      updateDocPill();
      updateSecurityStatusUI();
      updateWatermarkStatusUI();
      state.multiGridSig = '';
      renderOutlineTree();
      renderBookmarksList();
      await renderThumbnails('thumbList');
      if (state.dualView.active) {
        var wasSameDoc = (state.dualView.left.tabId === state.dualView.right.tabId);
        refreshDualViewDocSelectors();
        if (!isMerge && wasSameDoc && state.tabs.length >= 2) {
          state.dualView.right.tabId = state.activeTabId;
          state.dualView.right.pageIdx = 0;
          if (state.dualView.organizerActive) await renderDualOrganizerPane('right');
          else await rebuildDualPane('right', true);
        } else {
          await handleDualViewAfterTabChange();
        }
      } else if (state.organizerActive) {
        await renderThumbnails('organizerGrid');
        updateOrganizerCountInfo();
      } else {
        await renderCurrentPage({ scrollToPage: true });
      }
      syncQuickNoteAddPageBtn();
      if (restoredProject && restoredProject.isNote) {
        applyWorkspaceMode('write', false, false);
      } else if (!isMerge && state.tabs.length === 1) {
        // Req 3: Opening first PDF after startup defaults to Read Mode (Left panel open, Right closed)
        applyWorkspaceMode('read', false, false);
      }
      scheduleSessionSave(300);

    } catch (err) {
      console.error(err);
      toast('PDF를 읽을 수 없습니다: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  function snapshotPages() {
    return JSON.stringify({
      pages: state.pages,
      userBookmarks: state.userBookmarks,
      bookmarksModified: state.bookmarksModified,
      currentPageIdx: state.currentPageIdx,
      watermark: state.watermark
    });
  }

  function pushHistory() {
    var snap = snapshotPages();
    if (state.historyIdx >= 0 && state.history[state.historyIdx] === snap) return;
    state.history = state.history.slice(0, state.historyIdx + 1);
    state.history.push(snap);
    if (state.history.length > 40) state.history.shift();
    state.historyIdx = state.history.length - 1;
    updateHistoryButtons();
    syncCurrentStateToTab();
    var actTab = getActiveTab();
    if (actTab && actTab.docMeta) scheduleAutoSaveNoteTab(actTab);
    var curPForThumb = state.pages[state.currentPageIdx];
    if (curPForThumb) scheduleActiveThumbRefresh(curPForThumb.uid);
    scheduleSessionSave();
  }

  async function applyHistoryStepForTab(tabObj, delta) {
    if (!tabObj || !tabObj.history || !tabObj.history.length) return false;
    var nextIdx = tabObj.historyIdx + delta;
    if (nextIdx < 0 || nextIdx >= tabObj.history.length) return false;
    tabObj.historyIdx = nextIdx;
    var parsed = JSON.parse(tabObj.history[nextIdx]);
    tabObj.pages = parsed.pages;
    if (parsed.userBookmarks) tabObj.userBookmarks = parsed.userBookmarks;
    if (parsed.bookmarksModified !== undefined) tabObj.bookmarksModified = parsed.bookmarksModified;
    if (parsed.watermark) tabObj.watermark = parsed.watermark;
    tabObj.currentPageIdx = Math.min(parsed.currentPageIdx, Math.max(0, tabObj.pages.length - 1));
    tabObj.selectedOverlayId = null;
    if (tabObj.id === state.activeTabId) {
      applyTabToCurrentState(tabObj);
    }
    return true;
  }

  async function undo() {
    if (state.dualView.active) {
      var dTab = getTabById(state.dualView.lastEditedTabId) || getTabById(state.dualView.left.tabId);
      if (await applyHistoryStepForTab(dTab, -1)) {
        updateHistoryButtons();
        renderDocTabs();
        if (state.dualView.organizerActive) {
          await refreshBothDualOrganizerPanes();
        } else {
          if (state.dualView.left.tabId === dTab.id) await rebuildDualPane('left', true);
          if (state.dualView.right.tabId === dTab.id) await rebuildDualPane('right', true);
        }
      }
      return;
    }
    if (state.historyIdx <= 0) return;
    state.historyIdx--;
    var parsed = JSON.parse(state.history[state.historyIdx]);
    state.pages = parsed.pages;
    if (parsed.userBookmarks) state.userBookmarks = parsed.userBookmarks;
    if (parsed.bookmarksModified !== undefined) state.bookmarksModified = parsed.bookmarksModified;
    if (parsed.watermark) state.watermark = parsed.watermark;
    state.currentPageIdx = Math.min(parsed.currentPageIdx, Math.max(0, state.pages.length - 1));
    state.selectedOverlayId = null;
    syncCurrentStateToTab();
    updateHistoryButtons();
    updateWatermarkStatusUI();
    renderDocTabs();
    renderOutlineTree();
    renderBookmarksList();
    await renderThumbnails('thumbList');
    if (state.organizerActive) {
      await renderThumbnails('organizerGrid');
      updateOrganizerCountInfo();
    } else {
      await renderCurrentPage();
    }
  }

  async function redo() {
    if (state.dualView.active) {
      var dTab = getTabById(state.dualView.lastEditedTabId) || getTabById(state.dualView.left.tabId);
      if (await applyHistoryStepForTab(dTab, 1)) {
        updateHistoryButtons();
        renderDocTabs();
        if (state.dualView.organizerActive) {
          await refreshBothDualOrganizerPanes();
        } else {
          if (state.dualView.left.tabId === dTab.id) await rebuildDualPane('left', true);
          if (state.dualView.right.tabId === dTab.id) await rebuildDualPane('right', true);
        }
      }
      return;
    }
    if (state.historyIdx >= state.history.length - 1) return;
    state.historyIdx++;
    var parsed = JSON.parse(state.history[state.historyIdx]);
    state.pages = parsed.pages;
    if (parsed.userBookmarks) state.userBookmarks = parsed.userBookmarks;
    if (parsed.bookmarksModified !== undefined) state.bookmarksModified = parsed.bookmarksModified;
    if (parsed.watermark) state.watermark = parsed.watermark;
    state.currentPageIdx = Math.min(parsed.currentPageIdx, Math.max(0, state.pages.length - 1));
    state.selectedOverlayId = null;
    syncCurrentStateToTab();
    updateHistoryButtons();
    updateWatermarkStatusUI();
    renderDocTabs();
    renderOutlineTree();
    renderBookmarksList();
    await renderThumbnails('thumbList');
    if (state.organizerActive) {
      await renderThumbnails('organizerGrid');
      updateOrganizerCountInfo();
    } else {
      await renderCurrentPage();
    }
  }

  function updateHistoryButtons() {
    $('btnUndo').disabled = state.historyIdx <= 0;
    $('btnRedo').disabled = state.historyIdx >= state.history.length - 1;
  }

  function updateUIEnabled(enabled) {
    var ids = [
      'btnPrevPage', 'btnNextPage', 'pageInput', 'btnZoomOut', 'btnZoomIn',
      'zoomSelect', 'btnViewContinuous', 'btnViewSingle', 'btnViewTwoPage', 'btnDualViewToggle', 'btnFullscreenView',
      'btnOpenExportModal',
      'btnInsertBlank', 'btnExtractSelected', 'btnOpenOrganizerMini', 'btnOutlineExpandAll', 'btnOutlineCollapseAll', 'bookmarkTitleInput', 'btnAddBookmark', 'searchInput', 'btnRunSearch',
      'btnQuickRotLeft', 'btnQuickRotRight', 'btnQuickExtractCur', 'btnQuickDelCur', 'btnQuickAddBlank',
      'btnQuickSecurity', 'btnQuickWatermark'
    ];
    ids.forEach(function (id) { if ($(id)) $(id).disabled = !enabled; });
    $('emptyState').classList.toggle('hidden', enabled);
    if (!enabled) {
      $('singleStageHost').classList.add('hidden');
      $('multiPageHost').classList.add('hidden');
      $('pageStage').classList.add('hidden');
    } else {
      $('pageStage').classList.remove('hidden');
    }
  }

  function updateDocPill() {
    $('pageTotal').textContent = state.pages.length;
    $('pageInput').max = state.pages.length;
    $('pageInput').value = state.pages.length ? state.currentPageIdx + 1 : 0;
    renderDocTabs();
  }

  function updateSecurityStatusUI() {
    var quickBadge = $('quickSecBadge');
    var saveBadge = $('saveSecBadge');
    var toolBtn = $('btnToolSecurity');

    if (state.security.mode === 'keep' && state.docMeta.wasEncrypted) {
      quickBadge.textContent = '기존 암호 유지';
      quickBadge.className = 'info-badge warn';
      saveBadge.textContent = '기존 암호 유지';
      saveBadge.className = 'info-badge warn';
      toolBtn.classList.add('has-badge');
    } else if (state.security.mode === 'encrypt' && state.security.userPassword) {
      quickBadge.textContent = '새 암호 설정됨';
      quickBadge.className = 'info-badge warn';
      saveBadge.textContent = '128-bit 암호화 적용 예정';
      saveBadge.className = 'info-badge warn';
      toolBtn.classList.add('has-badge');
    } else if (state.docMeta.wasEncrypted && state.security.mode === 'none') {
      quickBadge.textContent = '암호 해제 예정';
      quickBadge.className = 'info-badge success';
      saveBadge.textContent = '암호 해제 (비밀번호 제거)';
      saveBadge.className = 'info-badge success';
      toolBtn.classList.add('has-badge');
    } else {
      quickBadge.textContent = '암호 없음';
      quickBadge.className = 'info-badge';
      saveBadge.textContent = '암호 없음';
      saveBadge.className = 'info-badge';
      toolBtn.classList.remove('has-badge');
    }
    renderDocTabs();
  }

  function updateWatermarkStatusUI() {
    var on = !!state.watermark.enabled;
    $('quickWmBadge').textContent = on ? 'ON' : 'OFF';
    $('quickWmBadge').className = on ? 'info-badge success' : 'info-badge';
    $('wmModalBadge').textContent = on ? 'ON' : 'OFF';
    $('wmModalBadge').className = on ? 'info-badge success' : 'info-badge';
    $('btnToolWatermark').classList.toggle('has-badge', on);
  }

  /* =========================================================================
   * 4. MAIN PAGE RENDERING, WATERMARK, TEXT DETECTION & OVERLAYS
   * ========================================================================= */
  async function getPageBaseInfo(pageDesc) {
    if (pageDesc.isBlank) {
      var rot = ((pageDesc.rotation % 360) + 360) % 360;
      var swap = rot === 90 || rot === 270;
      return {
        pdfPage: null,
        widthPt: swap ? pageDesc.blankH : pageDesc.blankW,
        heightPt: swap ? pageDesc.blankW : pageDesc.blankH,
        effectiveRotation: rot
      };
    }
    var src = state.sourceDocs[pageDesc.sourceDocId];
    var pdfPage = await src.pdfJsDoc.getPage(pageDesc.sourcePageIndex + 1);
    var baseRot = pdfPage.rotate || 0;
    var effectiveRotation = ((baseRot + pageDesc.rotation) % 360 + 360) % 360;
    var vp1 = pdfPage.getViewport({ scale: 1, rotation: effectiveRotation });
    return { pdfPage: pdfPage, widthPt: vp1.width, heightPt: vp1.height, effectiveRotation: effectiveRotation };
  }

  function shouldApplyWatermarkToPage(pageDesc, pageIdx) {
    var wm = state.watermark;
    if (!wm || !wm.enabled) return false;
    if (wm.type === 'text' && !(wm.text || '').trim()) return false;
    if (wm.type === 'image' && !wm.imageDataUrl) return false;
    if (wm.scope === 'all') return true;
    if (wm.scope === 'current') {
      if (wm.targetPageUid) return pageDesc.uid === wm.targetPageUid;
      return pageIdx === state.currentPageIdx;
    }
    if (wm.scope === 'selected') return state.selectedPageUids.has(pageDesc.uid);
    return true;
  }

  async function drawWatermarkOnContext(ctx, widthPx, heightPx, scalePtToPx, wm) {
    ctx.save();
    ctx.globalAlpha = (wm.opacity || 20) / 100;
    var rad = ((wm.angle || 0) * Math.PI) / 180;

    var imgObj = null;
    if (wm.type === 'image' && wm.imageDataUrl) {
      imgObj = await loadImage(wm.imageDataUrl);
    }

    function drawSingleStamp(cx, cy, tileFactor) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rad);
      if (wm.type === 'text') {
        var fontPx = (wm.fontSize || 48) * scalePtToPx * tileFactor;
        ctx.font = '700 ' + fontPx + 'px ' + resolveCssFontFamily(wm.fontKey);
        ctx.fillStyle = wm.color || '#051766';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(wm.text || '', 0, 0);
      } else if (imgObj) {
        var maxW = widthPx * ((wm.imageScale || 45) / 100) * tileFactor;
        var ratio = maxW / imgObj.width;
        var dw = imgObj.width * ratio;
        var dh = imgObj.height * ratio;
        ctx.drawImage(imgObj, -dw / 2, -dh / 2, dw, dh);
      }
      ctx.restore();
    }

    if (wm.layout === 'tile') {
      var cols = 3;
      var rows = 4;
      for (var r = 0; r < rows; r++) {
        for (var c = 0; c < cols; c++) {
          var tx = ((c + 0.5) / cols) * widthPx;
          var ty = ((r + 0.5) / rows) * heightPx;
          drawSingleStamp(tx, ty, 0.55);
        }
      }
    } else if (wm.layout === 'top') {
      drawSingleStamp(widthPx / 2, heightPx * 0.12, 0.8);
    } else if (wm.layout === 'bottom') {
      drawSingleStamp(widthPx / 2, heightPx * 0.88, 0.8);
    } else {
      drawSingleStamp(widthPx / 2, heightPx / 2, 1.0);
    }
    ctx.restore();
  }

  async function createWatermarkPngDataUrl(widthPt, heightPt, wm, scaleMul) {
    var mul = scaleMul || 2;
    var c = document.createElement('canvas');
    c.width = Math.max(4, Math.round(widthPt * mul));
    c.height = Math.max(4, Math.round(heightPt * mul));
    var ctx = c.getContext('2d');
    await drawWatermarkOnContext(ctx, c.width, c.height, mul, wm);
    return c.toDataURL('image/png');
  }

  async function renderWatermarkPreview(pageDesc, pageIdx, cssW, cssH, pageWidthPt) {
    var layer = $('watermarkLayer');
    layer.innerHTML = '';
    if (!shouldApplyWatermarkToPage(pageDesc, pageIdx)) return;
    var c = document.createElement('canvas');
    c.width = cssW;
    c.height = cssH;
    var ctx = c.getContext('2d');
    await drawWatermarkOnContext(ctx, cssW, cssH, cssW / pageWidthPt, state.watermark);
    var img = document.createElement('img');
    img.src = c.toDataURL('image/png');
    layer.appendChild(img);
  }

  function syncZoomSelectUI() {
    var sel = $('zoomSelect');
    var customOpt = $('zoomCustomOpt');
    if (!sel || !customOpt) return;
    var pct = Math.round(state.zoom * 100);

    // Reset fit option labels
    var fitWOpt = sel.querySelector('option[value="fit-width"]');
    var fitPOpt = sel.querySelector('option[value="fit-page"]');
    if (fitWOpt) fitWOpt.textContent = (state.zoomMode === 'fit-width') ? ('폭 맞춤 (' + pct + '%)') : '폭 맞춤';
    if (fitPOpt) fitPOpt.textContent = (state.zoomMode === 'fit-page') ? ('페이지 맞춤 (' + pct + '%)') : '페이지 맞춤';

    if (state.zoomMode === 'fit-width' || state.zoomMode === 'fit-page') {
      customOpt.classList.add('hidden');
      sel.value = state.zoomMode;
      return;
    }

    var presetMatched = null;
    var opts = Array.prototype.slice.call(sel.options);
    for (var i = 0; i < opts.length; i++) {
      var o = opts[i];
      if (o === customOpt || o.value === 'fit-width' || o.value === 'fit-page') continue;
      if (Math.round(parseFloat(o.value) * 100) === pct) {
        presetMatched = o.value;
        break;
      }
    }

    if (presetMatched !== null) {
      customOpt.classList.add('hidden');
      sel.value = presetMatched;
    } else {
      customOpt.value = String(state.zoom);
      customOpt.textContent = pct + '%';
      customOpt.classList.remove('hidden');
      sel.value = customOpt.value;
    }
  }

  async function getPageBaseInfoForTab(tabObj, pageDesc) {
    if (pageDesc.isBlank) {
      var rot = ((pageDesc.rotation % 360) + 360) % 360;
      var swap = rot === 90 || rot === 270;
      return {
        pdfPage: null,
        widthPt: swap ? pageDesc.blankH : pageDesc.blankW,
        heightPt: swap ? pageDesc.blankW : pageDesc.blankH,
        effectiveRotation: rot
      };
    }
    var src = tabObj.sourceDocs[pageDesc.sourceDocId];
    var pdfPage = await src.pdfJsDoc.getPage(pageDesc.sourcePageIndex + 1);
    var baseRot = pdfPage.rotate || 0;
    var effectiveRotation = ((baseRot + pageDesc.rotation) % 360 + 360) % 360;
    var vp1 = pdfPage.getViewport({ scale: 1, rotation: effectiveRotation });
    return { pdfPage: pdfPage, widthPt: vp1.width, heightPt: vp1.height, effectiveRotation: effectiveRotation };
  }

  function shouldApplyWatermarkForTab(tabObj, pageDesc, pageIdx) {
    var wm = tabObj.watermark;
    if (!wm || !wm.enabled) return false;
    if (wm.type === 'text' && !(wm.text || '').trim()) return false;
    if (wm.type === 'image' && !wm.imageDataUrl) return false;
    if (wm.scope === 'all') return true;
    if (wm.scope === 'current') {
      if (wm.targetPageUid) return pageDesc.uid === wm.targetPageUid;
      return pageIdx === (tabObj.currentPageIdx || 0);
    }
    if (wm.scope === 'selected') return tabObj.selectedPageUids && tabObj.selectedPageUids.has(pageDesc.uid);
    return true;
  }

  /**
   * Renders a full PDF page (PDF + watermark + overlays) onto a target canvas element.
   * Used by both Continuous/Two-Page background slots and Dual View panes.
   */
  async function paintPageOntoCanvas(tabObj, pageDesc, pageIdx, canvas, zoomVal, dpr, skipEditableOverlays) {
    var info = await getPageBaseInfoForTab(tabObj, pageDesc);
    var cssW = Math.round(info.widthPt * zoomVal);
    var cssH = Math.round(info.heightPt * zoomVal);
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    canvas.width = Math.max(1, Math.round(cssW * dpr));
    canvas.height = Math.max(1, Math.round(cssH * dpr));

    var ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (info.pdfPage) {
      var vp = info.pdfPage.getViewport({ scale: zoomVal * dpr, rotation: info.effectiveRotation });
      await info.pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;
    } else if (pageDesc.isBlank) {
      drawNoteTemplateOnContext(ctx, canvas.width, canvas.height, (cssW * dpr) / info.widthPt, pageDesc.noteTemplate, pageDesc.noteBgColor);
    }

    var scalePtToPx = (cssW * dpr) / info.widthPt;
    if (shouldApplyWatermarkForTab(tabObj, pageDesc, pageIdx)) {
      await drawWatermarkOnContext(ctx, canvas.width, canvas.height, scalePtToPx, tabObj.watermark);
    }

    if (pageDesc.overlays && pageDesc.overlays.length) {
      for (var idx = 0; idx < pageDesc.overlays.length; idx++) {
        var ov = pageDesc.overlays[idx];
        if (skipEditableOverlays) continue;
        var x = ov.x * canvas.width;
        var y = ov.y * canvas.height;
        var w = ov.w * canvas.width;
        var h = ov.h * canvas.height;
        if (ov.type === 'text') {
          if (ov.maskEnabled) {
            ctx.fillStyle = ov.maskColor || '#ffffff';
            ctx.fillRect(x, y, w, h);
          }
          ctx.save();
          ctx.beginPath();
          ctx.rect(x, y, w, h);
          ctx.clip();
          var fontPx = ov.fontSize * scalePtToPx;
          ctx.font = (ov.italic ? 'italic ' : '') + (ov.bold ? '700 ' : '400 ') + fontPx + 'px ' + resolveCssFontFamily(ov.fontKey);
          ctx.fillStyle = ov.color || '#111111';
          ctx.textBaseline = 'middle';
          var lines = String(ov.text || '').split('\n');
          var lineH = fontPx * 1.25;
          var sy = y + (h - lines.length * lineH) / 2 + lineH / 2;
          lines.forEach(function (line) {
            var tx = x + 4 * scalePtToPx;
            if (ov.align === 'center') { ctx.textAlign = 'center'; tx = x + w / 2; }
            else if (ov.align === 'right') { ctx.textAlign = 'right'; tx = x + w - 4 * scalePtToPx; }
            else { ctx.textAlign = 'left'; }
            ctx.fillText(line, tx, sy);
            sy += lineH;
          });
          ctx.restore();
        } else if (ov.type === 'signature') {
          var img = await loadImage(ov.dataUrl);
          var opVal = ov.opacity !== undefined ? ov.opacity : 100;
          ctx.save();
          ctx.globalAlpha = opVal / 100;
          ctx.translate(x + w / 2, y + h / 2);
          ctx.rotate(((ov.rotate || 0) * Math.PI) / 180);
          var ratio = Math.min(w / img.width, h / img.height);
          var dw = img.width * ratio;
          var dh = img.height * ratio;
          ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
          ctx.restore();
        } else if (ov.type === 'image') {
          var pImg = await loadImage(ov.dataUrl);
          var pOp = ov.opacity !== undefined ? ov.opacity : 100;
          ctx.save();
          ctx.globalAlpha = pOp / 100;
          ctx.translate(x + w / 2, y + h / 2);
          ctx.rotate(((ov.rotate || 0) * Math.PI) / 180);
          ctx.drawImage(pImg, -w / 2, -h / 2, w, h);
          if (ov.borderEnabled) {
            ctx.strokeStyle = ov.borderColor || '#9aa4b8';
            ctx.lineWidth = Math.max(1, 1.2 * scalePtToPx);
            ctx.strokeRect(-w / 2, -h / 2, w, h);
          }
          ctx.restore();
        } else if (ov.type === 'highlight' || ov.type === 'pen' || ov.type === 'shape') {
          drawAnnotationOnCanvas(ctx, ov, x, y, w, h, scalePtToPx);
        }
      }
    }
    return { info: info, cssW: cssW, cssH: cssH };
  }

  function computeMultiGridSignature() {
    var pageSig = state.pages.map(function (p) {
      return p.uid + ':' + p.rotation + ':' + (p.isBlank ? 1 : 0) + ':' + (p.noteTemplate || '') + ':' + (p.noteBgColor || '');
    }).join(',');
    var wmSig = state.watermark.enabled ? ('1_' + state.watermark.text + '_' + state.watermark.opacity + '_' + state.watermark.layout + '_' + state.watermark.scope) : '0';
    return [state.activeTabId, state.viewMode, state.zoom.toFixed(4), state.zoomMode, wmSig, pageSig].join('|');
  }

  function evictFarMultiSlots(centerIdx) {
    var MAX_KEEP = 14;
    if (state.multiRenderedSet.size <= MAX_KEEP) return;
    var host = $('multiPageHost');
    if (!host) return;
    var arr = Array.from(state.multiRenderedSet);
    arr.sort(function (a, b) { return Math.abs(b - centerIdx) - Math.abs(a - centerIdx); });
    while (arr.length > MAX_KEEP) {
      var farIdx = arr.shift();
      if (farIdx === state.currentPageIdx || farIdx === state.multiDockedIdx) continue;
      state.multiRenderedSet.delete(farIdx);
      var slot = host.querySelector('.view-page-slot[data-page-idx="' + farIdx + '"]');
      if (slot) {
        var wrap = slot.querySelector('.slot-canvas-wrap');
        if (wrap) {
          wrap.querySelectorAll('canvas').forEach(function (c) { c.width = 0; c.height = 0; });
          wrap.innerHTML = '';
        }
        slot.dataset.rendered = '';
      }
    }
  }

  async function renderMultiSlotBackground(slotEl, forceRedraw) {
    if (!slotEl) return;
    var idx = parseInt(slotEl.dataset.pageIdx, 10);
    if (isNaN(idx) || idx < 0 || idx >= state.pages.length) return;
    if (!forceRedraw && slotEl.dataset.rendered === '1') return;

    var gen = state.multiRenderGen;
    slotEl.dataset.rendered = 'loading';
    try {
      var pageDesc = state.pages[idx];
      var dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      var c = document.createElement('canvas');
      var res = await paintPageOntoCanvas(state, pageDesc, idx, c, state.zoom, dpr);
      if (gen !== state.multiRenderGen) {
        c.width = 0; c.height = 0;
        return;
      }
      slotEl.style.width = res.cssW + 'px';
      slotEl.style.height = res.cssH + 'px';
      var wrap = slotEl.querySelector('.slot-canvas-wrap');
      if (wrap) {
        wrap.querySelectorAll('canvas').forEach(function (oldC) { oldC.width = 0; oldC.height = 0; });
        wrap.innerHTML = '';
        wrap.appendChild(c);
      }
      slotEl.dataset.rendered = '1';
      state.multiRenderedSet.add(idx);
      evictFarMultiSlots(state.currentPageIdx);
    } catch (_) {
      slotEl.dataset.rendered = '';
    }
  }

  async function rebuildMultiPageGrid(refCssW, refCssH) {
    teardownMultiPageGrid();
    var host = $('multiPageHost');
    host.classList.toggle('mode-two-page', state.viewMode === 'two-page');
    host.classList.remove('hidden');

    var gen = state.multiRenderGen;
    var frag = document.createDocumentFragment();
    for (var i = 0; i < state.pages.length; i++) {
      var slot = document.createElement('div');
      slot.className = 'view-page-slot';
      slot.dataset.pageIdx = String(i);
      slot.dataset.pageUid = state.pages[i].uid;
      slot.style.width = refCssW + 'px';
      slot.style.height = refCssH + 'px';
      slot.innerHTML =
        '<div class="slot-canvas-wrap"></div>' +
        '<span class="slot-page-num">' + (i + 1) + ' / ' + state.pages.length + '</span>';

      (function (pageIndex) {
        slot.addEventListener('mousedown', function () {
          if (state.currentPageIdx !== pageIndex) {
            state.currentPageIdx = pageIndex;
            state.selectedOverlayId = null;
            renderCurrentPage({ scrollToPage: false });
          }
        });
      })(i);

      frag.appendChild(slot);
    }
    host.appendChild(frag);
    state.multiGridSig = computeMultiGridSignature();

    if (typeof IntersectionObserver !== 'undefined') {
      state.multiObserver = new IntersectionObserver(function (entries) {
        if (gen !== state.multiRenderGen) return;
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            renderMultiSlotBackground(entry.target, false);
          }
        });
      }, { root: $('viewport'), rootMargin: '600px 0px', threshold: 0.01 });

      var allSlots = host.querySelectorAll('.view-page-slot');
      for (var k = 0; k < allSlots.length; k++) {
        state.multiObserver.observe(allSlots[k]);
      }
    }
  }

  function scrollViewportToSlot(pageIdx, smooth) {
    var host = $('multiPageHost');
    if (!host) return;
    var slot = host.querySelector('.view-page-slot[data-page-idx="' + pageIdx + '"]');
    if (!slot) return;
    var vp = $('viewport');
    var targetTop = Math.max(0, slot.offsetTop - 20);
    if (smooth && typeof vp.scrollTo === 'function') {
      vp.scrollTo({ top: targetTop, behavior: 'smooth' });
    } else {
      vp.scrollTop = targetTop;
    }
  }

  var _activePdfRenderTask = null;
  var _stageRenderSeq = 0;

  function refreshOverlaysOnly() {
    if (state.dualView.active && state.dualView.dualSelected) {
      var ds = state.dualView.dualSelected;
      var dTab = getTabById(ds.tabId);
      if (dTab && dTab.pages[ds.pageIdx]) {
        ['left', 'right'].forEach(function (side) {
          var ps = state.dualView[side];
          if (ps.tabId === dTab.id && ps.slots && ps.slots[ds.pageIdx]) {
            var sl = ps.slots[ds.pageIdx];
            var cw = sl.clientWidth || parseFloat(sl.style.width) || 1;
            var ch = sl.clientHeight || parseFloat(sl.style.height) || 1;
            renderDualSlotOverlays(side, sl, dTab, ds.pageIdx, cw, ch, sl._pageWidthPt || (cw / Math.max(0.1, ps.zoom)));
          }
        });
      }
      return;
    }
    if (!state.pages.length) return;
    var pageDesc = state.pages[state.currentPageIdx];
    var stage = $('pageStage');
    if (!pageDesc || !stage) return;
    var cssW = stage.clientWidth || parseFloat(stage.style.width) || 1;
    var cssH = stage.clientHeight || parseFloat(stage.style.height) || 1;
    var widthPt = cssW / Math.max(0.1, state.zoom);
    renderOverlays(pageDesc, cssW, cssH, widthPt);
  }

  async function renderActiveInteractiveStage(pageDesc, info, cssW, cssH) {
    var seq = ++_stageRenderSeq;
    // Cancel any in-flight PDF.js render on #pdfCanvas to prevent matrix corruption / flipped page!
    if (_activePdfRenderTask) {
      try { _activePdfRenderTask.cancel(); } catch (_) {}
      try { await _activePdfRenderTask.promise; } catch (_) {}
      _activePdfRenderTask = null;
    }
    if (seq !== _stageRenderSeq) return;

    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var canvas = $('pdfCanvas');
    var stage = $('pageStage');
    stage.classList.remove('hidden');
    stage.style.width = cssW + 'px';
    stage.style.height = cssH + 'px';
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);

    var ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (info.pdfPage) {
      var vp = info.pdfPage.getViewport({ scale: state.zoom * dpr, rotation: info.effectiveRotation });
      var task = info.pdfPage.render({ canvasContext: ctx, viewport: vp });
      _activePdfRenderTask = task;
      try {
        await task.promise;
      } catch (renderErr) {
        if (renderErr && renderErr.name === 'RenderingCancelledException') return;
        throw renderErr;
      } finally {
        if (_activePdfRenderTask === task) _activePdfRenderTask = null;
      }
      if (seq !== _stageRenderSeq) return;
      await buildTextLayers(info.pdfPage, info.effectiveRotation, cssW, cssH);
      await populatePdfLinkLayer(getActiveTab() || state, pageDesc, info.pdfPage, info.effectiveRotation, state.zoom, $('linkLayer'), function (targetIdx) {
        state.currentPageIdx = targetIdx;
        state.selectedOverlayId = null;
        renderCurrentPage({ scrollToPage: true });
      });
    } else {
      drawNoteTemplateOnContext(ctx, canvas.width, canvas.height, state.zoom * dpr, pageDesc.noteTemplate, pageDesc.noteBgColor);
      $('textSelectLayer').innerHTML = '';
      if ($('linkLayer')) $('linkLayer').innerHTML = '';
      $('textDetectLayer').innerHTML = '';
      state.currentPageTextItems = [];
    }

    if (seq !== _stageRenderSeq) return;
    await renderWatermarkPreview(pageDesc, state.currentPageIdx, cssW, cssH, info.widthPt);
    if (seq !== _stageRenderSeq) return;
    renderSearchHighlights(pageDesc, cssW, cssH);
    renderOverlays(pageDesc, cssW, cssH, info.widthPt);
  }

  var _multiScrollLockUntil = 0;

  async function renderCurrentPage(opts) {
    var cfg = opts || {};
    if (!state.pages.length) {
      updateUIEnabled(false);
      return;
    }
    state.currentPageIdx = Math.max(0, Math.min(state.currentPageIdx, state.pages.length - 1));
    var pageDesc = state.pages[state.currentPageIdx];
    updateDocPill();
    highlightActiveThumbnail();
    highlightActiveOutline();
    syncPageBookmarkRibbon();
    highlightActiveBookmarks();

    var info = await getPageBaseInfo(pageDesc);
    var viewportEl = $('viewport');
    var availW = Math.max(300, viewportEl.clientWidth - 64);
    var availH = Math.max(300, viewportEl.clientHeight - 64);

    if (state.zoomMode === 'fit-width') {
      var divW = (state.viewMode === 'two-page') ? (info.widthPt * 2 + 18) : info.widthPt;
      state.zoom = Math.max(0.3, Math.min(3.0, availW / divW));
    } else if (state.zoomMode === 'fit-page') {
      var divW2 = (state.viewMode === 'two-page') ? (info.widthPt * 2 + 18) : info.widthPt;
      state.zoom = Math.max(0.3, Math.min(3.0, Math.min(availW / divW2, availH / info.heightPt)));
    }
    syncZoomSelectUI();

    var cssW = Math.round(info.widthPt * state.zoom);
    var cssH = Math.round(info.heightPt * state.zoom);

    if (state.viewMode === 'single') {
      if (state.multiGridSig) teardownMultiPageGrid();
      $('multiPageHost').classList.add('hidden');
      $('singleStageHost').classList.remove('hidden');
      parkPageStageSafely();
      await renderActiveInteractiveStage(pageDesc, info, cssW, cssH);
      syncNoteBottomAddButton();
      updateInspector(info);
      return;
    }

    // CONTINUOUS OR TWO-PAGE MODE
    $('singleStageHost').classList.add('hidden');
    $('multiPageHost').classList.remove('hidden');

    var prevDockedIdx = state.multiDockedIdx;
    var needRebuild = (state.multiGridSig !== computeMultiGridSignature());
    if (needRebuild) {
      await rebuildMultiPageGrid(cssW, cssH);
    }

    var host = $('multiPageHost');
    // Refresh previous docked slot's background canvas so overlays remain visible after leaving it
    if (!needRebuild && prevDockedIdx >= 0 && prevDockedIdx !== state.currentPageIdx) {
      var prevSlot = host.querySelector('.view-page-slot[data-page-idx="' + prevDockedIdx + '"]');
      if (prevSlot) {
        prevSlot.classList.remove('active-slot');
        renderMultiSlotBackground(prevSlot, true);
      }
    }

    var targetSlot = host.querySelector('.view-page-slot[data-page-idx="' + state.currentPageIdx + '"]');
    if (targetSlot) {
      host.querySelectorAll('.view-page-slot.active-slot').forEach(function (s) { s.classList.remove('active-slot'); });
      targetSlot.classList.add('active-slot');
      targetSlot.style.width = cssW + 'px';
      targetSlot.style.height = cssH + 'px';
      targetSlot.appendChild($('pageStage'));
      state.multiDockedIdx = state.currentPageIdx;
    }

    if (cfg.scrollToPage || needRebuild) {
      _multiScrollLockUntil = Date.now() + 260;
      scrollViewportToSlot(state.currentPageIdx, false);
    }

    await renderActiveInteractiveStage(pageDesc, info, cssW, cssH);

    // Proactively render adjacent sibling slots (e.g. partner page in two-page mode or next page in continuous)
    var neighbors = [state.currentPageIdx - 1, state.currentPageIdx + 1, state.currentPageIdx + 2];
    neighbors.forEach(function (ni) {
      if (ni >= 0 && ni < state.pages.length && ni !== state.currentPageIdx) {
        var nSlot = host.querySelector('.view-page-slot[data-page-idx="' + ni + '"]');
        if (nSlot && nSlot.dataset.rendered !== '1') {
          renderMultiSlotBackground(nSlot, false);
        }
      }
    });

    syncNoteBottomAddButton();
    updateInspector(info);
  }

  function setViewMode(mode, persist) {
    if (mode !== 'single' && mode !== 'continuous' && mode !== 'two-page') return;
    if (state.dualView.active) {
      exitDualView(false);
    }
    state.viewMode = mode;
    if (persist) persistViewModePref();
    syncViewModeButtonsUI();
    state.multiGridSig = '';
    if (state.pages.length) {
      renderCurrentPage({ scrollToPage: true });
    }
    scheduleSessionSave(400);
  }

  function initViewportScrollAndWheelNavigation() {
    var vp = $('viewport');
    var scrollRaf = null;
    var dockTimer = null;

    vp.addEventListener('scroll', function () {
      if (state.dualView.active || state.viewMode === 'single' || !state.pages.length) return;
      if (Date.now() < _multiScrollLockUntil) return;
      if (scrollRaf) return;

      scrollRaf = requestAnimationFrame(function () {
        scrollRaf = null;
        var host = $('multiPageHost');
        if (!host || host.classList.contains('hidden')) return;
        var slots = host.querySelectorAll('.view-page-slot');
        if (!slots.length) return;

        var focusY = vp.scrollTop + vp.clientHeight * 0.35;
        var bestIdx = state.currentPageIdx;
        var bestDist = Infinity;

        for (var i = 0; i < slots.length; i++) {
          var s = slots[i];
          var top = s.offsetTop;
          var mid = top + s.offsetHeight / 2;
          var dist = Math.abs(mid - focusY);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = i;
          }
        }

        if (bestIdx !== state.currentPageIdx) {
          state.currentPageIdx = bestIdx;
          state.selectedOverlayId = null;
          $('pageInput').value = bestIdx + 1;
          highlightActiveThumbnail();
          highlightActiveOutline();
          syncPageBookmarkRibbon();
          highlightActiveBookmarks();
          syncCurrentStateToTab();
          scheduleSessionSave(900);

          if (dockTimer) clearTimeout(dockTimer);
          dockTimer = setTimeout(function () {
            if (!state.isActivelyDrawing && state.viewMode !== 'single' && !state.dualView.active && state.pages.length) {
              renderCurrentPage({ scrollToPage: false });
            }
          }, 180);
        }
      });
    }, { passive: true });

    // Single-page mode: flip page cleanly with mouse wheel / trackpad when at edge
    var lastWheelFlip = 0;
    vp.addEventListener('wheel', function (e) {
      if (state.dualView.active || state.viewMode !== 'single' || !state.pages.length) return;
      if (e.ctrlKey || e.metaKey) return;
      var now = Date.now();
      if (now - lastWheelFlip < 340) return;

      var atBottom = (vp.scrollTop + vp.clientHeight >= vp.scrollHeight - 4);
      var atTop = (vp.scrollTop <= 4);

      if (e.deltaY > 14 && atBottom && state.currentPageIdx < state.pages.length - 1) {
        e.preventDefault();
        lastWheelFlip = now;
        state.currentPageIdx++;
        state.selectedOverlayId = null;
        vp.scrollTop = 0;
        renderCurrentPage({ scrollToPage: false });
      } else if (e.deltaY < -14 && atTop && state.currentPageIdx > 0) {
        e.preventDefault();
        lastWheelFlip = now;
        state.currentPageIdx--;
        state.selectedOverlayId = null;
        vp.scrollTop = 0;
        renderCurrentPage({ scrollToPage: false });
      }
    }, { passive: false });
  }

  /* =========================================================================
   * 4D. DUAL VIEW ENGINE (TWO INDEPENDENT SIDE-BY-SIDE PDF VIEWERS)
   * ========================================================================= */
  function getTabById(tabId) {
    if (!tabId) return null;
    for (var i = 0; i < state.tabs.length; i++) {
      if (state.tabs[i].id === tabId) return state.tabs[i];
    }
    return null;
  }

  function getDualPaneDom(side) {
    var suf = (side === 'left') ? 'Left' : 'Right';
    return {
      pane: $('dualPane' + suf),
      docSelect: $('dualDocSelect' + suf),
      prevBtn: $('dualPrev' + suf),
      nextBtn: $('dualNext' + suf),
      pageInput: $('dualPageInput' + suf),
      pageTotal: $('dualPageTotal' + suf),
      zoomOut: $('dualZoomOut' + suf),
      zoomIn: $('dualZoomIn' + suf),
      zoomSelect: $('dualZoomSelect' + suf),
      zoomCustom: $('dualZoomCustom' + suf),
      scrollEl: $('dualScroll' + suf),
      pagesCol: $('dualPagesCol' + suf)
    };
  }

  function syncDualZoomSelectUI(side) {
    var pState = state.dualView[side];
    var dom = getDualPaneDom(side);
    var pct = Math.round(pState.zoom * 100);
    var fitWOpt = dom.zoomSelect.querySelector('option[value="fit-width"]');
    var fitPOpt = dom.zoomSelect.querySelector('option[value="fit-page"]');
    if (fitWOpt) fitWOpt.textContent = (pState.zoomMode === 'fit-width') ? ('폭 맞춤 (' + pct + '%)') : '폭 맞춤';
    if (fitPOpt) fitPOpt.textContent = (pState.zoomMode === 'fit-page') ? ('페이지 맞춤 (' + pct + '%)') : '페이지 맞춤';

    if (pState.zoomMode === 'fit-width' || pState.zoomMode === 'fit-page') {
      dom.zoomCustom.classList.add('hidden');
      dom.zoomSelect.value = pState.zoomMode;
      return;
    }

    var matched = null;
    var opts = Array.prototype.slice.call(dom.zoomSelect.options);
    for (var i = 0; i < opts.length; i++) {
      var o = opts[i];
      if (o === dom.zoomCustom || o.value === 'fit-width' || o.value === 'fit-page') continue;
      if (Math.round(parseFloat(o.value) * 100) === pct) { matched = o.value; break; }
    }
    if (matched !== null) {
      dom.zoomCustom.classList.add('hidden');
      dom.zoomSelect.value = matched;
    } else {
      dom.zoomCustom.value = String(pState.zoom);
      dom.zoomCustom.textContent = pct + '%';
      dom.zoomCustom.classList.remove('hidden');
      dom.zoomSelect.value = dom.zoomCustom.value;
    }
  }

  function refreshDualViewDocSelectors() {
    syncCurrentStateToTab();
    ['left', 'right'].forEach(function (side) {
      var dom = getDualPaneDom(side);
      var pState = state.dualView[side];
      dom.docSelect.innerHTML = '';
      state.tabs.forEach(function (t) {
        var opt = document.createElement('option');
        opt.value = t.id;
        var srcPrefix = (t.docMeta.isNote ? '[노트] ' : (t.docMeta.source === 'drive' ? '[D] ' : '[L] '));
        opt.textContent = srcPrefix + t.docMeta.name + ' (' + t.pages.length + 'p)';
        dom.docSelect.appendChild(opt);
      });
      if (pState.tabId && getTabById(pState.tabId)) {
        dom.docSelect.value = pState.tabId;
      } else if (state.tabs.length) {
        pState.tabId = state.tabs[0].id;
        dom.docSelect.value = pState.tabId;
      }
    });
  }

  function teardownDualPane(side) {
    var pState = state.dualView[side];
    var dom = getDualPaneDom(side);
    pState.renderGen++;
    if (pState.observer) {
      try { pState.observer.disconnect(); } catch (_) {}
      pState.observer = null;
    }
    if (dom.pagesCol) {
      dom.pagesCol.querySelectorAll('canvas').forEach(function (c) { c.width = 0; c.height = 0; });
      dom.pagesCol.innerHTML = '';
    }
    pState.renderedSet.clear();
    pState.slots = [];
  }

  function evictFarDualSlots(side, centerIdx) {
    var MAX_KEEP = 12;
    var pState = state.dualView[side];
    if (pState.renderedSet.size <= MAX_KEEP) return;
    var arr = Array.from(pState.renderedSet);
    arr.sort(function (a, b) { return Math.abs(b - centerIdx) - Math.abs(a - centerIdx); });
    while (arr.length > MAX_KEEP) {
      var farIdx = arr.shift();
      pState.renderedSet.delete(farIdx);
      var slot = pState.slots[farIdx];
      if (slot) {
        slot.querySelectorAll('canvas').forEach(function (c) { c.width = 0; c.height = 0; });
        var cWrap = slot.querySelector('.dual-canvas-wrap');
        var tWrap = slot.querySelector('.text-select-layer');
        if (cWrap) cWrap.innerHTML = '';
        if (tWrap) tWrap.innerHTML = '';
        slot.dataset.rendered = '';
      }
    }
  }

  async function populateDualSlotTextLayer(pdfPage, effectiveRotation, zoomVal, textLayerEl, slotEl) {
    if (!pdfPage || !textLayerEl) return;
    textLayerEl.innerHTML = '';
    var textItemsCache = [];
    try {
      var vp = pdfPage.getViewport({ scale: zoomVal, rotation: effectiveRotation });
      var tc = await pdfPage.getTextContent();
      var frag = document.createDocumentFragment();
      tc.items.forEach(function (item) {
        if (!item.str || !item.str.length) return;
        var tx = pdfjsLib.Util.transform(vp.transform, item.transform);
        var fh = Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]) || 12;
        var angle = Math.atan2(tx[1], tx[0]);
        var x = tx[4];
        var y = tx[5] - fh * 0.85;
        var targetW = (item.width || 0) * zoomVal;
        if (item.str.trim() && vp.width > 0 && vp.height > 0) {
          var bw = Math.max(14, targetW || 18 * zoomVal);
          var bh = Math.max(12, fh * 1.15);
          textItemsCache.push({
            x: Math.max(0, x / vp.width),
            y: Math.max(0, y / vp.height),
            w: Math.min(1, bw / vp.width),
            h: Math.min(1, bh / vp.height)
          });
        }
        var sp = document.createElement('span');
        sp.textContent = item.str;
        sp.style.left = x.toFixed(1) + 'px';
        sp.style.top = y.toFixed(1) + 'px';
        sp.style.fontSize = Math.max(6, fh).toFixed(1) + 'px';
        sp.style.fontFamily = 'sans-serif';
        var transforms = [];
        if (Math.abs(angle) > 0.01) transforms.push('rotate(' + angle.toFixed(4) + 'rad)');
        if (targetW > 2 && item.str.trim()) {
          var measured = measureTextCssWidth(item.str, Math.max(6, fh));
          var scaleX = targetW / measured;
          if (scaleX > 0.3 && scaleX < 3.5) transforms.push('scaleX(' + scaleX.toFixed(3) + ')');
        }
        if (transforms.length) sp.style.transform = transforms.join(' ');
        frag.appendChild(sp);
      });
      textLayerEl.appendChild(frag);
      if (slotEl) slotEl._textItems = textItemsCache;
    } catch (_) {}
  }


  function getLeftPanelContext() {
    if (state.dualView.active) {
      var s = (state.dualView.activeSide === 'right') ? 'right' : 'left';
      var pSt = state.dualView[s];
      var t = getTabById(pSt.tabId);
      if (t) {
        return { isDual: true, side: s, sideLabel: (s === 'right' ? '우측 창' : '좌측 창'), tab: t, pageIdx: pSt.pageIdx || 0 };
      }
    }
    return { isDual: false, side: null, sideLabel: '', tab: getActiveTab() || state, pageIdx: state.currentPageIdx || 0 };
  }

  function syncLeftPanelSearchUIForContext() {
    var ctx = getLeftPanelContext();
    var tab = ctx.tab;
    if (!tab) return;
    $('searchInput').value = tab.searchQuery || '';
    syncSearchClearBtn();
    var resEl = $('searchResults');
    if (resEl) resEl.innerHTML = '';
    var prefix = ctx.isDual ? ('[' + ctx.sideLabel + '] ') : '';
    if ($('searchStatus')) {
      $('searchStatus').textContent = tab.searchQuery
        ? (prefix + '"' + tab.searchQuery + '" 재검색하려면 Enter를 누르세요.')
        : (prefix + '검색어를 입력하고 Enter를 누르세요.');
    }
  }

  function syncLeftPanelToActiveContext(rebuildLists) {
    if (rebuildLists) {
      renderThumbnails('thumbList');
      renderOutlineTree();
      renderBookmarksList();
      syncLeftPanelSearchUIForContext();
    } else {
      highlightActiveThumbnail();
      highlightActiveOutline();
      highlightActiveBookmarks();
    }
  }

  function setDualActiveSide(side) {
    var s = (side === 'right') ? 'right' : 'left';
    var changed = (state.dualView.activeSide !== s);
    state.dualView.activeSide = s;
    var lp = $('dualPaneLeft');
    var rp = $('dualPaneRight');
    if (lp) lp.classList.toggle('is-active-pane', s === 'left');
    if (rp) rp.classList.toggle('is-active-pane', s === 'right');
    if (state.dualView.active && changed) {
      syncLeftPanelToActiveContext(true);
    }
  }

  function findDualSlotUnderPoint(clientX, clientY) {
    var els = document.elementsFromPoint ? document.elementsFromPoint(clientX, clientY) : [];
    for (var i = 0; i < els.length; i++) {
      var sl = els[i].closest ? els[i].closest('.dual-page-slot') : null;
      if (sl) {
        var pane = sl.closest('.dual-pane');
        if (pane) {
          var sSide = (pane.id === 'dualPaneRight') ? 'right' : 'left';
          var pIdx = parseInt(sl.dataset.pageIdx, 10);
          if (!isNaN(pIdx)) return { side: sSide, pageIdx: pIdx, slotEl: sl };
        }
      }
    }
    return null;
  }

  function startDragDualOverlay(e, side, tab, pageIdx, ov, el, cssW, cssH) {
    setDualActiveSide(side);
    var startX = e.clientX;
    var startY = e.clientY;
    var origX = ov.x;
    var origY = ov.y;
    var elRect0 = el.getBoundingClientRect();
    var grabOffX = startX - elRect0.left;
    var grabOffY = startY - elRect0.top;
    var moved = false;
    var ghostEl = null;
    var lastDropSlot = null;

    function clearDropVisuals() {
      if (ghostEl) { ghostEl.remove(); ghostEl = null; }
      if (lastDropSlot) { lastDropSlot.classList.remove('dual-drop-highlight'); lastDropSlot = null; }
      el.style.opacity = (ov.type === 'image' || ov.type === 'signature')
        ? String((ov.opacity !== undefined ? ov.opacity : 100) / 100)
        : '';
    }

    function ensureGhost() {
      if (ghostEl) return ghostEl;
      ghostEl = document.createElement('div');
      ghostEl.className = 'dual-drag-ghost';
      ghostEl.style.width = elRect0.width + 'px';
      ghostEl.style.height = elRect0.height + 'px';
      var clone = el.cloneNode(true);
      clone.style.position = 'static';
      clone.style.left = '0';
      clone.style.top = '0';
      clone.style.width = '100%';
      clone.style.height = '100%';
      clone.querySelectorAll('.resize-handle, .overlay-del-badge').forEach(function (n) { n.remove(); });
      ghostEl.appendChild(clone);
      document.body.appendChild(ghostEl);
      el.style.opacity = '0.28';
      return ghostEl;
    }

    function onMove(me) {
      var dx = (me.clientX - startX) / cssW;
      var dy = (me.clientY - startY) / cssH;
      if (Math.abs(dx) > 0.001 || Math.abs(dy) > 0.001) moved = true;

      var hit = findDualSlotUnderPoint(me.clientX, me.clientY);
      var isCrossSlot = !!(hit && (hit.side !== side || hit.pageIdx !== pageIdx));
      if (isCrossSlot) {
        var g = ensureGhost();
        g.style.left = (me.clientX - grabOffX) + 'px';
        g.style.top = (me.clientY - grabOffY) + 'px';
        if (lastDropSlot && lastDropSlot !== hit.slotEl) {
          lastDropSlot.classList.remove('dual-drop-highlight');
        }
        lastDropSlot = hit.slotEl;
        lastDropSlot.classList.add('dual-drop-highlight');
      } else {
        if (ghostEl) clearDropVisuals();
        ov.x = Math.max(0, Math.min(1 - ov.w, origX + dx));
        ov.y = Math.max(0, Math.min(1 - ov.h, origY + dy));
        el.style.left = (ov.x * cssW) + 'px';
        el.style.top = (ov.y * cssH) + 'px';
      }
    }

    async function onUp(ue) {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);

      var hit = findDualSlotUnderPoint(ue.clientX, ue.clientY);
      var isCrossSlot = !!(moved && hit && (hit.side !== side || hit.pageIdx !== pageIdx));
      clearDropVisuals();

      if (isCrossSlot) {
        var targetTab = getTabById(state.dualView[hit.side].tabId);
        if (targetTab && targetTab.pages[hit.pageIdx]) {
          var tRect = hit.slotEl.getBoundingClientRect();
          var tW = Math.max(1, tRect.width);
          var tH = Math.max(1, tRect.height);

          // Preserve visual dimensions proportionally on target page
          var newW = Math.max(0.04, Math.min(0.92, elRect0.width / tW));
          var newH = Math.max(0.03, Math.min(0.90, elRect0.height / tH));
          var dropX = (ue.clientX - grabOffX - tRect.left) / tW;
          var dropY = (ue.clientY - grabOffY - tRect.top) / tH;
          ov.w = newW;
          ov.h = newH;
          ov.x = Math.max(0, Math.min(1 - newW, dropX));
          ov.y = Math.max(0, Math.min(1 - newH, dropY));

          // Remove from source page & append to destination page
          tab.pages[pageIdx].overlays = tab.pages[pageIdx].overlays.filter(function (o) { return o.id !== ov.id; });
          targetTab.pages[hit.pageIdx].overlays.push(ov);

          pushHistoryForTab(tab);
          if (targetTab.id !== tab.id) pushHistoryForTab(targetTab);

          setDualActiveSide(hit.side);
          state.dualView.lastEditedTabId = targetTab.id;
          state.dualView.dualSelected = { side: hit.side, tabId: targetTab.id, pageIdx: hit.pageIdx, overlayId: ov.id };

          await repaintDualSlotByPage(side, pageIdx);
          await repaintDualSlotByPage(hit.side, hit.pageIdx);
          if (state.dualView[hit.side].tabId === tab.id) await repaintDualSlotByPage(hit.side, pageIdx);
          if (state.dualView[side].tabId === targetTab.id) await repaintDualSlotByPage(side, hit.pageIdx);
          updateInspector(null);

          if (hit.side !== side) {
          }
          return;
        }
      }

      if (moved) {
        state.dualView.lastEditedTabId = tab.id;
        pushHistoryForTab(tab);
        var otherSide = (side === 'left') ? 'right' : 'left';
        if (state.dualView[otherSide].tabId === tab.id) repaintDualSlotByPage(otherSide, pageIdx);
      }
    }
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  function startResizeDualOverlay(e, side, tab, pageIdx, ov, dir, cssW, cssH, slotEl, widthPt) {
    e.stopPropagation();
    e.preventDefault();
    var startX = e.clientX;
    var startY = e.clientY;
    var o = { x: ov.x, y: ov.y, w: ov.w, h: ov.h };
    var rafPending = false;
    var moved = false;

    function onMove(me) {
      var dx = (me.clientX - startX) / cssW;
      var dy = (me.clientY - startY) / cssH;
      moved = true;
      if (dir.indexOf('e') !== -1) ov.w = Math.max(0.02, Math.min(1 - o.x, o.w + dx));
      if (dir.indexOf('s') !== -1) ov.h = Math.max(0.015, Math.min(1 - o.y, o.h + dy));
      if (dir.indexOf('w') !== -1) {
        var nw = Math.max(0.02, Math.min(o.x + o.w, o.w - dx));
        ov.x = o.x + (o.w - nw);
        ov.w = nw;
      }
      if (dir.indexOf('n') !== -1) {
        var nh = Math.max(0.015, Math.min(o.y + o.h, o.h - dy));
        ov.y = o.y + (o.h - nh);
        ov.h = nh;
      }
      if (!rafPending) {
        rafPending = true;
        requestAnimationFrame(function () {
          rafPending = false;
          renderDualSlotOverlays(side, slotEl, tab, pageIdx, cssW, cssH, widthPt);
        });
      }
    }
    function onUp() {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      renderDualSlotOverlays(side, slotEl, tab, pageIdx, cssW, cssH, widthPt);
      if (moved) {
        state.dualView.lastEditedTabId = tab.id;
        pushHistoryForTab(tab);
        var otherSide = (side === 'left') ? 'right' : 'left';
        if (state.dualView[otherSide].tabId === tab.id) repaintDualSlotByPage(otherSide, pageIdx);
      }
    }
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  function renderDualSlotOverlays(side, slotEl, tab, pageIdx, cssW, cssH, widthPt) {
    if (!slotEl || !tab || !tab.pages[pageIdx]) return;
    var layer = slotEl.querySelector('.dual-overlay-layer');
    if (!layer) return;
    layer.innerHTML = '';
    var isDrawingTool = (state.tool === 'pen' || state.tool === 'shape' || state.tool === 'snapshot');
    layer.classList.toggle('drawing-inactive', isDrawingTool);

    var pageDesc = tab.pages[pageIdx];
    var ptToPx = cssW / Math.max(1, widthPt || 595.28);
    var ds = state.dualView.dualSelected;

    var isTextTool = (state.tool === 'text');
    layer.classList.toggle('drawing-inactive', isDrawingTool || isTextTool);

    pageDesc.overlays.forEach(function (ov) {
      var isSel = !!(ds && ds.tabId === tab.id && ds.pageIdx === pageIdx && ds.overlayId === ov.id);
      var el = document.createElement('div');
      var extraCls = (ov.type === 'highlight') ? ' is-highlight' : '';
      el.className = 'overlay-item' + extraCls + (isSel ? ' selected' : '');
      el.dataset.overlayId = ov.id;
      var boxW = ov.w * cssW;
      var boxH = ov.h * cssH;
      el.style.left = (ov.x * cssW) + 'px';
      el.style.top = (ov.y * cssH) + 'px';
      el.style.width = boxW + 'px';
      el.style.height = boxH + 'px';

      if (ov.type === 'text') {
        var box = document.createElement('div');
        box.className = 'overlay-text-box';
        box.style.backgroundColor = ov.maskEnabled ? ov.maskColor : 'transparent';
        box.style.color = ov.color;
        box.style.fontFamily = resolveCssFontFamily(ov.fontKey);
        box.style.fontSize = (ov.fontSize * ptToPx) + 'px';
        box.style.fontWeight = ov.bold ? '700' : '400';
        box.style.fontStyle = ov.italic ? 'italic' : 'normal';
        box.style.justifyContent = ov.align === 'center' ? 'center' : (ov.align === 'right' ? 'flex-end' : 'flex-start');
        box.style.textAlign = ov.align;
        box.style.padding = '2px 4px';
        box.textContent = ov.text;
        el.appendChild(box);

        el.ondblclick = function (e) {
          e.stopPropagation();
          state.dualView.dualSelected = { side: side, tabId: tab.id, pageIdx: pageIdx, overlayId: ov.id };
          setDualActiveSide(side);
          openInlineTextOverlayEditor(el, box, ov, {
            isDual: true,
            side: side,
            tab: tab,
            pageIdx: pageIdx,
            cssH: cssH
          });
        };
      } else if (ov.type === 'signature') {
        var opVal = ov.opacity !== undefined ? ov.opacity : 100;
        el.style.opacity = opVal / 100;
        el.style.transform = 'rotate(' + (ov.rotate || 0) + 'deg)';
        var img = document.createElement('img');
        img.className = 'overlay-sig-img';
        img.draggable = false;
        img.src = ov.dataUrl;
        el.appendChild(img);
      } else if (ov.type === 'highlight' || ov.type === 'pen') {
        var cDpr = Math.min(window.devicePixelRatio || 1, 2);
        var ovC = document.createElement('canvas');
        ovC.className = 'overlay-canvas-box';
        ovC.width = Math.max(2, Math.round(boxW * cDpr));
        ovC.height = Math.max(2, Math.round(boxH * cDpr));
        var ovCtx = ovC.getContext('2d');
        ovCtx.scale(cDpr, cDpr);
        drawAnnotationOnCanvas(ovCtx, ov, 0, 0, boxW, boxH, ptToPx, true);
        el.appendChild(ovC);
      } else if (ov.type === 'image') {
        var iOp = ov.opacity !== undefined ? ov.opacity : 100;
        el.style.opacity = iOp / 100;
        el.style.transform = 'rotate(' + (ov.rotate || 0) + 'deg)';
        var pImgEl = document.createElement('img');
        pImgEl.className = 'overlay-photo-img';
        pImgEl.draggable = false;
        pImgEl.src = ov.dataUrl;
        if (ov.borderEnabled) {
          pImgEl.style.border = Math.max(1, 1.2 * ptToPx).toFixed(1) + 'px solid ' + (ov.borderColor || '#9aa4b8');
        }
        el.appendChild(pImgEl);
      } else if (ov.type === 'shape') {
        if (ov.rotate) el.style.transform = 'rotate(' + ov.rotate + 'deg)';
        var wrap = document.createElement('div');
        wrap.style.width = '100%';
        wrap.style.height = '100%';
        wrap.innerHTML = createAnnotationSvgMarkup(ov, boxW, boxH, ptToPx);
        el.appendChild(wrap);
      }

      var delBtn = document.createElement('div');
      delBtn.className = 'overlay-del-badge';
      delBtn.textContent = '×';
      delBtn.title = '삭제';
      delBtn.onpointerdown = function (e) { e.stopPropagation(); e.preventDefault(); };
      delBtn.onclick = function (e) {
        e.stopPropagation();
        state.dualView.dualSelected = { side: side, tabId: tab.id, pageIdx: pageIdx, overlayId: ov.id };
        deleteOverlay(ov.id);
      };
      el.appendChild(delBtn);

      ['nw', 'ne', 'sw', 'se'].forEach(function (dir) {
        var rh = document.createElement('div');
        rh.className = 'resize-handle rh-' + dir;
        rh.onpointerdown = function (e) {
          startResizeDualOverlay(e, side, tab, pageIdx, ov, dir, cssW, cssH, slotEl, widthPt);
        };
        el.appendChild(rh);
      });

      el.onpointerdown = function (e) {
        if (state.tool !== 'select') return;
        if (e.target && (e.target.tagName === 'TEXTAREA' || (e.target.closest && e.target.closest('.inline-text-toolbar')))) return;
        if (e.target.classList && (e.target.classList.contains('resize-handle') || e.target.classList.contains('overlay-del-badge'))) return;
        e.preventDefault();
        e.stopPropagation();
        setDualActiveSide(side);
        state.dualView.dualSelected = { side: side, tabId: tab.id, pageIdx: pageIdx, overlayId: ov.id };
        state.dualView.lastEditedTabId = tab.id;
        document.querySelectorAll('#dualPanesWrap .overlay-item.selected').forEach(function (n) { n.classList.remove('selected'); });
        el.classList.add('selected');
        updateInspector(null);
        startDragDualOverlay(e, side, tab, pageIdx, ov, el, cssW, cssH);
      };

      layer.appendChild(el);
    });
  }

  async function renderDualSlot(side, slotEl) {
    if (!slotEl || slotEl.dataset.rendered === '1' || slotEl.dataset.rendered === 'loading') return;
    var pState = state.dualView[side];
    var tab = getTabById(pState.tabId);
    if (!tab) return;
    var idx = parseInt(slotEl.dataset.pageIdx, 10);
    if (isNaN(idx) || idx < 0 || idx >= tab.pages.length) return;

    var gen = pState.renderGen;
    slotEl.dataset.rendered = 'loading';
    try {
      var pageDesc = tab.pages[idx];
      var dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      var c = document.createElement('canvas');
      var res = await paintPageOntoCanvas(tab, pageDesc, idx, c, pState.zoom, dpr, true);
      if (gen !== pState.renderGen) {
        c.width = 0; c.height = 0;
        return;
      }
      slotEl.style.width = res.cssW + 'px';
      slotEl.style.height = res.cssH + 'px';
      slotEl._pageWidthPt = res.info.widthPt;
      var cWrap = slotEl.querySelector('.dual-canvas-wrap');
      if (cWrap) {
        cWrap.innerHTML = '';
        cWrap.appendChild(c);
      }
      var tWrap = slotEl.querySelector('.text-select-layer');
      if (res.info.pdfPage && tWrap) {
        await populateDualSlotTextLayer(res.info.pdfPage, res.info.effectiveRotation, pState.zoom, tWrap, slotEl);
      }
      var lWrap = slotEl.querySelector('.link-layer');
      if (res.info.pdfPage && lWrap) {
        await populatePdfLinkLayer(tab, pageDesc, res.info.pdfPage, res.info.effectiveRotation, pState.zoom, lWrap, function (targetIdx) {
          jumpDualPaneToPage(side, targetIdx);
        });
      }
      renderDualSlotSearchHighlights(slotEl, tab, pageDesc, res.cssW, res.cssH);
      renderDualSlotOverlays(side, slotEl, tab, idx, res.cssW, res.cssH, res.info.widthPt);
      slotEl.dataset.rendered = '1';
      pState.renderedSet.add(idx);
      evictFarDualSlots(side, pState.pageIdx);
    } catch (_) {
      slotEl.dataset.rendered = '';
    }
  }

  async function rebuildDualPane(side, scrollToSavedPage) {
    teardownDualPane(side);
    var pState = state.dualView[side];
    var dom = getDualPaneDom(side);
    var tab = getTabById(pState.tabId);
    if (!tab || !tab.pages.length) {
      dom.pageTotal.textContent = '0';
      dom.pageInput.value = '0';
      return;
    }

    pState.pageIdx = Math.max(0, Math.min(pState.pageIdx || 0, tab.pages.length - 1));
    dom.docSelect.value = tab.id;
    dom.pageTotal.textContent = String(tab.pages.length);
    dom.pageInput.max = String(tab.pages.length);
    dom.pageInput.value = String(pState.pageIdx + 1);

    var refInfo = await getPageBaseInfoForTab(tab, tab.pages[pState.pageIdx]);
    var availW = Math.max(200, dom.scrollEl.clientWidth - 40);
    var availH = Math.max(240, dom.scrollEl.clientHeight - 40);

    if (pState.zoomMode === 'fit-width') {
      pState.zoom = Math.max(0.3, Math.min(3.0, availW / refInfo.widthPt));
    } else if (pState.zoomMode === 'fit-page') {
      pState.zoom = Math.max(0.3, Math.min(3.0, Math.min(availW / refInfo.widthPt, availH / refInfo.heightPt)));
    }
    syncDualZoomSelectUI(side);

    var refCssW = Math.round(refInfo.widthPt * pState.zoom);
    var refCssH = Math.round(refInfo.heightPt * pState.zoom);
    var gen = pState.renderGen;

    var frag = document.createDocumentFragment();
    var slots = [];
    for (var i = 0; i < tab.pages.length; i++) {
      var slot = document.createElement('div');
      slot.className = 'dual-page-slot';
      slot.dataset.pageIdx = String(i);
      slot.style.width = refCssW + 'px';
      slot.style.height = refCssH + 'px';
      var pUidDual = tab.pages[i] ? tab.pages[i].uid : '';
      var isDualBm = !!(pUidDual && isPageBookmarkedInTab(tab, pUidDual));
      slot.dataset.pageUid = pUidDual;
      slot.innerHTML =
        '<div class="dual-canvas-wrap" style="position:absolute; inset:0;"></div>' +
        '<div class="text-select-layer active"></div>' +
        '<div class="link-layer active"></div>' +
        '<div class="search-highlight-layer"></div>' +
        '<div class="dual-overlay-layer"></div>' +
        '<div class="dual-draw-layer"></div>' +
        '<div class="page-bookmark-zone">' +
          '<button type="button" class="page-bookmark-ribbon' + (isDualBm ? ' bookmarked' : '') + '" data-tooltip="' + (isDualBm ? '이 페이지 북마크 해제' : '이 페이지 북마크 추가') + '" data-tooltip-pos="bottom" aria-label="북마크">' +
            '<svg viewBox="0 0 24 28"><path d="M4 2h16a1 1 0 0 1 1 1v23l-9-5.5L3 26V3a1 1 0 0 1 1-1z"/></svg>' +
          '</button>' +
        '</div>' +
        '<span class="dual-page-badge">' + (i + 1) + ' / ' + tab.pages.length + '</span>';

      (function (slotIdx, curSide) {
        var bmBtn = slot.querySelector('.page-bookmark-ribbon');
        if (bmBtn) {
          bmBtn.addEventListener('pointerdown', function (pe) { pe.stopPropagation(); });
          bmBtn.addEventListener('click', function (ce) {
            ce.stopPropagation();
            hideGlobalTooltip();
            setDualActiveSide(curSide);
            var curT = getTabById(state.dualView[curSide].tabId);
            if (curT) togglePageBookmarkInTab(curT, slotIdx);
          });
        }
      })(i, side);
      frag.appendChild(slot);
      slots.push(slot);
    }
    if (tab.docMeta && tab.docMeta.isNote) {
      var bWrap = document.createElement('div');
      bWrap.className = 'note-bottom-add-wrap';
      var bBtn = document.createElement('button');
      bBtn.type = 'button';
      bBtn.className = 'note-bottom-add-btn';
      bBtn.innerHTML = '<svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg><span>새 페이지 추가</span>';
      bBtn.onclick = function () {
        setDualActiveSide(side);
        appendIdenticalNotePageToTab(tab);
      };
      bWrap.appendChild(bBtn);
      frag.appendChild(bWrap);
    }
    dom.pagesCol.appendChild(frag);
    pState.slots = slots;

    if (typeof IntersectionObserver !== 'undefined') {
      pState.observer = new IntersectionObserver(function (entries) {
        if (gen !== pState.renderGen) return;
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            renderDualSlot(side, entry.target);
          }
        });
      }, { root: dom.scrollEl, rootMargin: '500px 0px', threshold: 0.01 });

      for (var k = 0; k < slots.length; k++) {
        pState.observer.observe(slots[k]);
      }
    }

    if (scrollToSavedPage && slots[pState.pageIdx]) {
      dom.scrollEl.scrollTop = Math.max(0, slots[pState.pageIdx].offsetTop - 16);
    }
    syncDualViewToolLayers();
    // Render target page & immediate neighbor right away
    if (slots[pState.pageIdx]) renderDualSlot(side, slots[pState.pageIdx]);
    if (slots[pState.pageIdx + 1]) renderDualSlot(side, slots[pState.pageIdx + 1]);
  }

  function jumpDualPaneToPage(side, targetIdx) {
    var pState = state.dualView[side];
    var dom = getDualPaneDom(side);
    var tab = getTabById(pState.tabId);
    if (!tab || !tab.pages.length) return;
    var clamped = Math.max(0, Math.min(targetIdx, tab.pages.length - 1));
    pState.pageIdx = clamped;
    dom.pageInput.value = String(clamped + 1);
    var slot = pState.slots[clamped];
    if (slot) {
      dom.scrollEl.scrollTop = Math.max(0, slot.offsetTop - 16);
      renderDualSlot(side, slot);
    }
    if (state.dualView.activeSide === side) {
      syncLeftPanelToActiveContext(false);
    }
    scheduleSessionSave(600);
  }

  /* ---- Inline Single-Doc Page Organizer (Replaces Popup Modal) + Dynamic Zoom ---- */
  function updateOrganizerCountInfo() {
    var el = $('orgPageCountInfo');
    if (!el) return;
    var selCnt = state.selectedPageUids.size;
    el.textContent = selCnt > 0
      ? ('총 ' + state.pages.length + '페이지 (선택됨 ' + selCnt + '페이지)')
      : ('총 ' + state.pages.length + '페이지');
  }

  function getThumbDimForZoom(zVal) {
    return (zVal >= 1.25) ? 360 : 170;
  }

  function applySingleOrganizerZoom(nextZoom, persist) {
    var z = Math.max(0.5, Math.min(2.2, Math.round(nextZoom * 10) / 10));
    var prevDim = getThumbDimForZoom(state.orgZoom);
    var nextDim = getThumbDimForZoom(z);
    state.orgZoom = z;
    if (persist) {
      try { localStorage.setItem('pdf_ke_cool_org_zoom_v1', String(z)); } catch (_) {}
      markPrefsChangedAndScheduleSync();
    }
    var grid = $('organizerGrid');
    if (grid) {
      var cardW = Math.round(164 * z);
      var imgH = Math.round(205 * z);
      grid.style.setProperty('--org-card-w', cardW + 'px');
      grid.style.setProperty('--org-img-h', imgH + 'px');
    }
    var pct = Math.round(z * 100);
    if ($('orgZoomSlider')) $('orgZoomSlider').value = String(pct);
    if ($('orgZoomVal')) $('orgZoomVal').textContent = pct + '%';

    // Sync topbar zoom select display while in organizer
    if (state.organizerActive) {
      var sel = $('zoomSelect');
      var customOpt = $('zoomCustomOpt');
      if (sel && customOpt) {
        customOpt.value = String(z);
        customOpt.textContent = pct + '%';
        customOpt.classList.remove('hidden');
        sel.value = customOpt.value;
      }
    }

    // Upgrade thumbnail sharpness automatically when enlarged past 125%
    if (state.organizerActive && nextDim !== prevDim) {
      renderThumbnails('organizerGrid');
    }
  }

  function applyDualOrganizerZoom(side, nextZoom) {
    var pState = state.dualView[side];
    var suf = (side === 'left') ? 'Left' : 'Right';
    var z = Math.max(0.5, Math.min(2.2, Math.round(nextZoom * 10) / 10));
    var prevDim = getThumbDimForZoom(pState.orgZoom || 1.0);
    var nextDim = getThumbDimForZoom(z);
    pState.orgZoom = z;
    var grid = $('dualOrgGrid' + suf);
    if (grid) {
      var cardW = Math.round(132 * z);
      var imgH = Math.round(162 * z);
      grid.style.setProperty('--dual-card-w', cardW + 'px');
      grid.style.setProperty('--dual-img-h', imgH + 'px');
    }
    var dom = getDualPaneDom(side);
    var pct = Math.round(z * 100);
    if (dom.zoomSelect && dom.zoomCustom) {
      dom.zoomCustom.value = String(z);
      dom.zoomCustom.textContent = pct + '%';
      dom.zoomCustom.classList.remove('hidden');
      dom.zoomSelect.value = dom.zoomCustom.value;
    }
    if (state.dualView.active && state.dualView.organizerActive && nextDim !== prevDim) {
      renderDualOrganizerPane(side);
    }
  }

  async function openInlineOrganizer() {
    if (!state.pages.length) return toast('먼저 PDF 파일을 열어주세요.', 'warn');
    if (state.dualView.active) {
      await toggleDualOrganizer(!state.dualView.organizerActive);
      return;
    }
    if (state.organizerActive) {
      closeInlineOrganizer(false);
      return;
    }
    state.organizerActive = true;
    closePenPresetPopover(true);
    $('viewport').classList.add('hidden');
    $('organizerWorkspace').classList.remove('hidden');
    $('btnToolOrganizer').classList.add('active');
    applySingleOrganizerZoom(state.orgZoom || 1.0, false);
    await renderThumbnails('organizerGrid');
    updateOrganizerCountInfo();
  }

  function closeInlineOrganizer(skipRender) {
    if (!state.organizerActive) return;
    state.organizerActive = false;
    $('organizerWorkspace').classList.add('hidden');
    if (!state.dualView.active) {
      $('viewport').classList.remove('hidden');
    }
    $('btnToolOrganizer').classList.remove('active');
    if (state.penTool.presetPopoverPinned && state.pages.length) openPenPresetPopover();
    syncZoomSelectUI();
    state.multiGridSig = '';
    if (!skipRender && !state.dualView.active && state.pages.length) {
      renderCurrentPage({ scrollToPage: true });
    }
  }

  /* ---- Dual-View Inline Cross-Document Page Organizer ---- */

  function computePageOverlaysSig(pageDesc) {
    if (!pageDesc || !pageDesc.overlays || !pageDesc.overlays.length) return '0';
    var parts = [String(pageDesc.overlays.length)];
    for (var i = 0; i < pageDesc.overlays.length; i++) {
      var o = pageDesc.overlays[i];
      parts.push(
        (o.id || '') + ':' +
        Math.round((o.x || 0) * 1000) + ',' +
        Math.round((o.y || 0) * 1000) + ',' +
        Math.round((o.w || 0) * 1000) + ',' +
        Math.round((o.h || 0) * 1000) + ',' +
        (o.color || o.strokeColor || '') + ',' +
        (o.rotate || 0) + ',' +
        (o.opacity !== undefined ? o.opacity : 100) + ',' +
        (o.points ? o.points.length : 0) + ',' +
        (o.text ? o.text.length : 0)
      );
    }
    return parts.join('|');
  }

  async function drawOverlaysOnThumbContext(ctx, pageDesc, widthPx, heightPx, scalePtToPx) {
    if (!pageDesc || !pageDesc.overlays || !pageDesc.overlays.length) return;
    for (var idx = 0; idx < pageDesc.overlays.length; idx++) {
      var ov = pageDesc.overlays[idx];
      var x = ov.x * widthPx;
      var y = ov.y * heightPx;
      var w = ov.w * widthPx;
      var h = ov.h * heightPx;
      if (ov.type === 'text') {
        if (ov.maskEnabled) {
          ctx.fillStyle = ov.maskColor || '#ffffff';
          ctx.fillRect(x, y, w, h);
        }
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, w, h);
        ctx.clip();
        var fontPx = Math.max(3, (ov.fontSize || 14) * scalePtToPx);
        ctx.font = (ov.italic ? 'italic ' : '') + (ov.bold ? '700 ' : '400 ') + fontPx + 'px ' + resolveCssFontFamily(ov.fontKey);
        ctx.fillStyle = ov.color || '#111111';
        ctx.textBaseline = 'middle';
        var lines = String(ov.text || '').split('\n');
        var lineH = fontPx * 1.25;
        var sy = y + (h - lines.length * lineH) / 2 + lineH / 2;
        lines.forEach(function (line) {
          var tx = x + 2 * scalePtToPx;
          if (ov.align === 'center') { ctx.textAlign = 'center'; tx = x + w / 2; }
          else if (ov.align === 'right') { ctx.textAlign = 'right'; tx = x + w - 2 * scalePtToPx; }
          else { ctx.textAlign = 'left'; }
          ctx.fillText(line, tx, sy);
          sy += lineH;
        });
        ctx.restore();
      } else if (ov.type === 'signature' || ov.type === 'image') {
        try {
          var img = await loadImage(ov.dataUrl);
          var opVal = ov.opacity !== undefined ? ov.opacity : 100;
          ctx.save();
          ctx.globalAlpha = opVal / 100;
          ctx.translate(x + w / 2, y + h / 2);
          ctx.rotate(((ov.rotate || 0) * Math.PI) / 180);
          if (ov.type === 'signature') {
            var ratio = Math.min(w / img.width, h / img.height);
            var dw = img.width * ratio;
            var dh = img.height * ratio;
            ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
          } else {
            ctx.drawImage(img, -w / 2, -h / 2, w, h);
            if (ov.borderEnabled) {
              ctx.strokeStyle = ov.borderColor || '#9aa4b8';
              ctx.lineWidth = Math.max(0.8, 1.2 * scalePtToPx);
              ctx.strokeRect(-w / 2, -h / 2, w, h);
            }
          }
          ctx.restore();
        } catch (_) {}
      } else if (ov.type === 'highlight' || ov.type === 'pen' || ov.type === 'shape') {
        drawAnnotationOnCanvas(ctx, ov, x, y, w, h, scalePtToPx);
      }
    }
  }

  var _thumbRefreshTimer = null;
  function scheduleActiveThumbRefresh(pageUid) {
    if (!pageUid) return;
    if (_thumbRefreshTimer) clearTimeout(_thumbRefreshTimer);
    _thumbRefreshTimer = setTimeout(function () {
      _thumbRefreshTimer = null;
      var pObj = state.pages.find(function (x) { return x.uid === pageUid; });
      if (!pObj) return;
      var card = document.querySelector('#thumbList .thumb-card[data-uid="' + pageUid + '"]');
      if (card) {
        var imgEl = card.querySelector('img');
        if (imgEl) {
          getThumbnailUrl(pObj, 170).then(function (url) { imgEl.src = url; });
        }
      }
    }, 220);
  }

  async function getThumbnailUrlForTab(tabObj, pageDesc, maxDim) {
    var dim = maxDim || 170;
    if (!tabObj.thumbCache) tabObj.thumbCache = new Map();
    var ovSig = computePageOverlaysSig(pageDesc);
    var key = pageDesc.uid + '_' + pageDesc.rotation + '_' + pageDesc.isBlank + '_' + (pageDesc.noteTemplate || '') + '_' + (pageDesc.noteBgColor || '') + '_' + dim + '_' + ovSig;
    if (tabObj.thumbCache.has(key)) return tabObj.thumbCache.get(key);

    var c = document.createElement('canvas');
    var ctx = c.getContext('2d');
    var scaleUsed = 1;
    if (pageDesc.isBlank) {
      var bInfo2 = await getPageBaseInfoForTab(tabObj, pageDesc);
      scaleUsed = dim / Math.max(bInfo2.widthPt, bInfo2.heightPt);
      c.width = Math.max(1, Math.round(bInfo2.widthPt * scaleUsed));
      c.height = Math.max(1, Math.round(bInfo2.heightPt * scaleUsed));
      drawNoteTemplateOnContext(ctx, c.width, c.height, scaleUsed, pageDesc.noteTemplate, pageDesc.noteBgColor);
    } else {
      var info = await getPageBaseInfoForTab(tabObj, pageDesc);
      scaleUsed = dim / Math.max(info.widthPt, info.heightPt);
      var vp = info.pdfPage.getViewport({ scale: scaleUsed, rotation: info.effectiveRotation });
      c.width = Math.max(1, Math.round(vp.width));
      c.height = Math.max(1, Math.round(vp.height));
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
      await info.pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;
    }
    await drawOverlaysOnThumbContext(ctx, pageDesc, c.width, c.height, scaleUsed);
    var url = c.toDataURL('image/jpeg', dim > 200 ? 0.84 : 0.74);
    if (tabObj.thumbCache.size > 240) tabObj.thumbCache.clear();
    tabObj.thumbCache.set(key, url);
    return url;
  }

  function pushHistoryForTab(tabObj) {
    if (!tabObj) return;
    var snap = JSON.stringify({
      pages: tabObj.pages,
      userBookmarks: tabObj.userBookmarks || [],
      bookmarksModified: !!tabObj.bookmarksModified,
      currentPageIdx: tabObj.currentPageIdx || 0,
      watermark: tabObj.watermark
    });
    if (!tabObj.history) { tabObj.history = []; tabObj.historyIdx = -1; }
    if (tabObj.historyIdx >= 0 && tabObj.history[tabObj.historyIdx] === snap) return;
    tabObj.history = tabObj.history.slice(0, tabObj.historyIdx + 1);
    tabObj.history.push(snap);
    if (tabObj.history.length > 40) tabObj.history.shift();
    tabObj.historyIdx = tabObj.history.length - 1;
    if (tabObj.id === state.activeTabId) {
      applyTabToCurrentState(tabObj);
      updateHistoryButtons();
      var curPFT = state.pages[state.currentPageIdx];
      if (curPFT) scheduleActiveThumbRefresh(curPFT.uid);
    }
    if (tabObj.docMeta) scheduleAutoSaveNoteTab(tabObj);
    scheduleSessionSave();
  }

  function transferPagesBetweenTabs(fromTab, toTab, moveUids, insertIndex) {
    if (!fromTab || !toTab || !moveUids || !moveUids.length) return false;
    var uidSet = new Set(moveUids);
    var movingPages = fromTab.pages.filter(function (p) { return uidSet.has(p.uid); });
    if (!movingPages.length) return false;

    if (fromTab.id === toTab.id) {
      // Same document reorder
      var remainingSame = fromTab.pages.filter(function (p) { return !uidSet.has(p.uid); });
      var idxSame = Math.max(0, Math.min(insertIndex, remainingSame.length));
      Array.prototype.splice.apply(remainingSame, [idxSame, 0].concat(movingPages));
      fromTab.pages = remainingSame;
      fromTab.currentPageIdx = Math.min(fromTab.currentPageIdx || 0, fromTab.pages.length - 1);
      pushHistoryForTab(fromTab);
      return true;
    }

    if (fromTab.pages.length - movingPages.length < 1) {
      toast('원본 문서에 최소 1개의 페이지는 남겨야 합니다.', 'warn');
      return false;
    }

    // Copy required sourceDocs & thumbnail cache entries into destination tab
    movingPages.forEach(function (p) {
      if (p.sourceDocId && fromTab.sourceDocs[p.sourceDocId] && !toTab.sourceDocs[p.sourceDocId]) {
        toTab.sourceDocs[p.sourceDocId] = fromTab.sourceDocs[p.sourceDocId];
      }
      var tKey = p.uid + '_' + p.rotation + '_' + p.isBlank;
      if (fromTab.thumbCache && fromTab.thumbCache.has(tKey)) {
        if (!toTab.thumbCache) toTab.thumbCache = new Map();
        toTab.thumbCache.set(tKey, fromTab.thumbCache.get(tKey));
      }
      if (fromTab.selectedPageUids) fromTab.selectedPageUids.delete(p.uid);
    });

    fromTab.pages = fromTab.pages.filter(function (p) { return !uidSet.has(p.uid); });
    fromTab.currentPageIdx = Math.min(fromTab.currentPageIdx || 0, fromTab.pages.length - 1);

    var destIdx = Math.max(0, Math.min(insertIndex, toTab.pages.length));
    Array.prototype.splice.apply(toTab.pages, [destIdx, 0].concat(movingPages));
    toTab.currentPageIdx = destIdx;

    pushHistoryForTab(fromTab);
    pushHistoryForTab(toTab);
    return true;
  }

  function destroyDualOrgSortable(side) {
    var pState = state.dualView[side];
    if (pState && pState.orgSortable) {
      try { pState.orgSortable.destroy(); } catch (_) {}
      pState.orgSortable = null;
    }
  }

  async function renderDualOrganizerPane(side) {
    var suf = (side === 'left') ? 'Left' : 'Right';
    var grid = $('dualOrgGrid' + suf);
    var pState = state.dualView[side];
    var dom = getDualPaneDom(side);
    var tab = getTabById(pState.tabId);
    destroyDualOrgSortable(side);
    if (!grid) return;
    grid.innerHTML = '';

    if (!tab || !tab.pages.length) {
      dom.pageTotal.textContent = '0';
      dom.pageInput.value = '0';
      return;
    }

    if (!tab.selectedPageUids) tab.selectedPageUids = new Set();
    dom.pageTotal.textContent = String(tab.pages.length);
    dom.pageInput.max = String(tab.pages.length);
    dom.pageInput.value = String(Math.min((pState.pageIdx || 0) + 1, tab.pages.length));

    for (var i = 0; i < tab.pages.length; i++) {
      (function (idx, p) {
        var card = document.createElement('div');
        card.className = 'thumb-card'
          + (idx === (pState.pageIdx || 0) ? ' active' : '')
          + (tab.selectedPageUids.has(p.uid) ? ' selected-batch' : '');
        card.dataset.uid = p.uid;
        card.dataset.side = side;

        var checkedAttr = tab.selectedPageUids.has(p.uid) ? ' checked' : '';
        card.innerHTML =
          '<div class="thumb-img-wrap">' +
            '<img alt="Page ' + (idx + 1) + '" />' +
          '</div>' +
          '<div class="thumb-footer">' +
            '<label class="thumb-check">' +
              '<input type="checkbox"' + checkedAttr + ' />' +
              '<span>' + (idx + 1) + '</span>' +
            '</label>' +
            '<div class="thumb-actions">' +
              '<button class="thumb-mini-btn rot" title="90° 회전">' +
                '<svg viewBox="0 0 24 24"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>' +
              '</button>' +
              '<button class="thumb-mini-btn del" title="삭제">' +
                '<svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>' +
              '</button>' +
            '</div>' +
          '</div>';

        var imgEl = card.querySelector('img');
        getThumbnailUrlForTab(tab, p, getThumbDimForZoom(pState.orgZoom || 1.0)).then(function (url) { imgEl.src = url; });

        card.onclick = function (e) {
          if (e.target.closest('.thumb-actions') || e.target.tagName === 'INPUT') return;
          pState.pageIdx = idx;
          dom.pageInput.value = String(idx + 1);
          if (state.wsMode === 'read') {
            toggleDualOrganizer(false);
            return;
          }
          grid.querySelectorAll('.thumb-card').forEach(function (c) { c.classList.remove('active'); });
          card.classList.add('active');
        };

        card.ondblclick = function (e) {
          if (e.target.closest('.thumb-actions') || e.target.tagName === 'INPUT') return;
          pState.pageIdx = idx;
          toggleDualOrganizer(false);
        };

        card.querySelector('input[type="checkbox"]').onchange = function (e) {
          if (e.target.checked) tab.selectedPageUids.add(p.uid);
          else tab.selectedPageUids.delete(p.uid);
          card.classList.toggle('selected-batch', e.target.checked);
        };

        card.querySelector('.rot').onclick = function (e) {
          e.stopPropagation();
          p.rotation = (p.rotation + 90) % 360;
          pushHistoryForTab(tab);
          refreshBothDualOrganizerPanes();
        };

        card.querySelector('.del').onclick = function (e) {
          e.stopPropagation();
          if (tab.pages.length <= 1) return toast('최소 1개의 페이지는 남겨야 합니다.', 'warn');
          tab.pages = tab.pages.filter(function (x) { return x.uid !== p.uid; });
          tab.selectedPageUids.delete(p.uid);
          tab.currentPageIdx = Math.min(tab.currentPageIdx || 0, tab.pages.length - 1);
          pushHistoryForTab(tab);
          refreshBothDualOrganizerPanes();
        };

        grid.appendChild(card);
      })(i, tab.pages[i]);
    }

    if (state.wsMode === 'read') return;
    pState.orgSortable = new Sortable(grid, {
      group: { name: 'dualPages', pull: true, put: true },
      animation: 150,
      delay: 320,
      delayOnTouchOnly: true,
      touchStartThreshold: 6,
      fallbackTolerance: 4,
      ghostClass: 'sortable-ghost',
      chosenClass: 'sortable-chosen',
      onChoose: function () {
        if (navigator.vibrate) { try { navigator.vibrate(12); } catch (_) {} }
      },
      onUpdate: function () {
        var curTab = getTabById(state.dualView[side].tabId);
        if (!curTab) return;
        var children = Array.prototype.slice.call(grid.children);
        var order = children.map(function (c) { return c.dataset.uid; });
        var map = new Map();
        curTab.pages.forEach(function (p) { map.set(p.uid, p); });
        curTab.pages = order.map(function (id) { return map.get(id); }).filter(Boolean);
        pushHistoryForTab(curTab);
        refreshBothDualOrganizerPanes();
      },
      onAdd: function (evt) {
        var fromSide = (evt.from.id === 'dualOrgGridLeft') ? 'left' : 'right';
        var toSide = side;
        var fromTab = getTabById(state.dualView[fromSide].tabId);
        var toTab = getTabById(state.dualView[toSide].tabId);
        var draggedUid = evt.item ? evt.item.dataset.uid : null;
        if (!fromTab || !toTab || !draggedUid) {
          refreshBothDualOrganizerPanes();
          return;
        }

        // If dragged card is among checked pages, move ALL checked pages together!
        var moveUids = [draggedUid];
        if (fromTab.selectedPageUids && fromTab.selectedPageUids.has(draggedUid) && fromTab.selectedPageUids.size > 1) {
          moveUids = fromTab.pages
            .filter(function (p) { return fromTab.selectedPageUids.has(p.uid); })
            .map(function (p) { return p.uid; });
        }

        var ok = transferPagesBetweenTabs(fromTab, toTab, moveUids, evt.newIndex);
        refreshBothDualOrganizerPanes();
      }
    });
  }

  async function refreshBothDualOrganizerPanes() {
    var activeTab = getActiveTab();
    if (activeTab) applyTabToCurrentState(activeTab);
    refreshDualViewDocSelectors();
    renderDocTabs();
    await renderThumbnails('thumbList');
    if (state.dualView.organizerActive) {
      await renderDualOrganizerPane('left');
      await renderDualOrganizerPane('right');
    }
  }

  async function toggleDualOrganizer(enable) {
    if (!state.dualView.active) return;
    state.dualView.organizerActive = !!enable;
    var on = state.dualView.organizerActive;

    $('btnDualOrganizerToggle').classList.toggle('btn-dual-active', on);
    $('btnToolOrganizer').classList.toggle('active', on);
    $('dualSyncLabelWrap').classList.toggle('hidden', on);

    $('dualScrollLeft').classList.toggle('hidden', on);
    $('dualScrollRight').classList.toggle('hidden', on);
    $('dualOrgWrapLeft').classList.toggle('hidden', !on);
    $('dualOrgWrapRight').classList.toggle('hidden', !on);

    if (on) {
      teardownDualPane('left');
      teardownDualPane('right');
      applyDualOrganizerZoom('left', state.dualView.left.orgZoom || 1.0);
      applyDualOrganizerZoom('right', state.dualView.right.orgZoom || 1.0);
      await renderDualOrganizerPane('left');
      await renderDualOrganizerPane('right');
    } else {
      destroyDualOrgSortable('left');
      destroyDualOrgSortable('right');
      await rebuildDualPane('left', true);
      await rebuildDualPane('right', true);
    }
  }

  async function enterDualView() {
    if (!state.tabs.length) return toast('먼저 PDF 파일을 열어주세요.', 'warn');
    if (state.organizerActive) closeInlineOrganizer(true);
    syncCurrentStateToTab();

    // Remember panel states & auto-collapse both Left and Right panels
    state.dualView.preLeftCollapsed = $('leftPanel').classList.contains('collapsed');
    state.dualView.preRightCollapsed = $('rightPanel').classList.contains('collapsed');
    $('leftPanel').classList.add('collapsed');
    $('rightPanel').classList.add('collapsed');

    state.dualView.active = true;
    state.dualView.organizerActive = false;
    document.documentElement.setAttribute('data-dual-active', 'true');
    $('viewport').classList.add('hidden');
    $('organizerWorkspace').classList.add('hidden');
    $('dualViewWorkspace').classList.remove('hidden');
    $('btnDualViewToggle').classList.add('btn-dual-active');
    $('btnDualOrganizerToggle').classList.remove('btn-dual-active');
    $('btnToolOrganizer').classList.remove('active');
    $('dualSyncLabelWrap').classList.remove('hidden');
    $('dualScrollLeft').classList.remove('hidden');
    $('dualScrollRight').classList.remove('hidden');
    $('dualOrgWrapLeft').classList.add('hidden');
    $('dualOrgWrapRight').classList.add('hidden');

    // Assign default documents: Left = active tab, Right = second tab (or same tab next page)
    state.dualView.left.tabId = state.activeTabId;
    state.dualView.left.pageIdx = state.currentPageIdx || 0;
    state.dualView.left.zoomMode = 'fit-width';

    var otherTab = null;
    for (var i = 0; i < state.tabs.length; i++) {
      if (state.tabs[i].id !== state.activeTabId) { otherTab = state.tabs[i]; break; }
    }
    if (otherTab) {
      state.dualView.right.tabId = otherTab.id;
      state.dualView.right.pageIdx = otherTab.currentPageIdx || 0;
    } else {
      var activeTab = getTabById(state.activeTabId);
      state.dualView.right.tabId = state.activeTabId;
      state.dualView.right.pageIdx = activeTab ? Math.min((state.currentPageIdx || 0) + 1, Math.max(0, activeTab.pages.length - 1)) : 0;
    }
    state.dualView.right.zoomMode = 'fit-width';

    $('dualPaneLeft').style.flex = '1 1 50%';
    $('dualPaneRight').style.flex = '1 1 50%';
    $('dualSyncScrollCheck').checked = !!state.dualView.syncScroll;

    var rightT = getTabById(state.dualView.right.tabId);
    var leftT = getTabById(state.dualView.left.tabId);
    setDualActiveSide((rightT && rightT.docMeta && rightT.docMeta.isNote && (!leftT || !leftT.docMeta || !leftT.docMeta.isNote)) ? 'right' : 'left');
    syncNoteBottomAddButton();
    refreshDualViewDocSelectors();
    syncLeftPanelToActiveContext(true);
    setTimeout(function () {
      rebuildDualPane('left', true);
      rebuildDualPane('right', true);
      positionPenPresetPopover();
      scheduleSessionSave(400);
    }, 60);

  }

  function exitDualView(skipReRender) {
    if (!state.dualView.active) return;
    state.dualView.active = false;
    state.dualView.organizerActive = false;
    document.documentElement.removeAttribute('data-dual-active');
    destroyDualOrgSortable('left');
    destroyDualOrgSortable('right');
    teardownDualPane('left');
    teardownDualPane('right');

    $('dualViewWorkspace').classList.add('hidden');
    $('viewport').classList.remove('hidden');
    $('btnDualViewToggle').classList.remove('btn-dual-active');
    $('btnDualOrganizerToggle').classList.remove('btn-dual-active');
    $('btnToolOrganizer').classList.remove('active');

    var activeTab = getActiveTab();
    if (activeTab) applyTabToCurrentState(activeTab);

    $('leftPanel').classList.toggle('collapsed', !!state.dualView.preLeftCollapsed);
    $('rightPanel').classList.toggle('collapsed', !!state.dualView.preRightCollapsed);

    state.multiGridSig = '';
    renderDocTabs();
    renderThumbnails('thumbList');
    renderOutlineTree();
    renderBookmarksList();
    syncLeftPanelSearchUIForContext();
    if (!skipReRender && state.pages.length) {
      setTimeout(function () { renderCurrentPage({ scrollToPage: true }); positionPenPresetPopover(); }, 190);
    }
    scheduleSessionSave(400);
  }

  async function handleDualViewAfterTabChange() {
    if (!state.dualView.active) return;
    if (!state.tabs.length) {
      exitDualView(true);
      return;
    }
    refreshDualViewDocSelectors();
    if (state.dualView.organizerActive) {
      await renderDualOrganizerPane('left');
      await renderDualOrganizerPane('right');
    } else {
      await rebuildDualPane('left', true);
      await rebuildDualPane('right', true);
    }
  }

  function initDualViewControls() {
    var syncingFrom = null;
    var syncTimer = null;

    function wireDualPane(side) {
      var suf = (side === 'left') ? 'Left' : 'Right';
      var dom = getDualPaneDom(side);
      var otherSide = (side === 'left') ? 'right' : 'left';
      var scrollRaf = null;

      dom.pane.addEventListener('pointerdown', function () {
        if (state.dualView.active) setDualActiveSide(side);
      }, true);
      dom.pane.addEventListener('focusin', function () {
        if (state.dualView.active) setDualActiveSide(side);
      });

      dom.docSelect.onchange = function () {
        state.dualView[side].tabId = dom.docSelect.value;
        var t = getTabById(dom.docSelect.value);
        state.dualView[side].pageIdx = t ? (t.currentPageIdx || 0) : 0;
        setDualActiveSide(side);
        syncLeftPanelToActiveContext(true);
        if (state.dualView.organizerActive) renderDualOrganizerPane(side);
        else rebuildDualPane(side, true);
      };

      dom.prevBtn.onclick = function () {
        if (state.dualView.organizerActive) return;
        jumpDualPaneToPage(side, (state.dualView[side].pageIdx || 0) - 1);
      };
      dom.nextBtn.onclick = function () {
        if (state.dualView.organizerActive) return;
        jumpDualPaneToPage(side, (state.dualView[side].pageIdx || 0) + 1);
      };
      dom.pageInput.onchange = function () {
        if (state.dualView.organizerActive) return;
        var n = parseInt(dom.pageInput.value, 10);
        if (!isNaN(n)) jumpDualPaneToPage(side, n - 1);
      };

      dom.zoomOut.onclick = function () {
        var p = state.dualView[side];
        if (state.dualView.organizerActive) {
          applyDualOrganizerZoom(side, (p.orgZoom || 1.0) - 0.15);
          return;
        }
        p.zoomMode = 'manual';
        p.zoom = Math.max(0.3, Math.round((p.zoom - 0.1) * 100) / 100);
        rebuildDualPane(side, true);
      };
      dom.zoomIn.onclick = function () {
        var p = state.dualView[side];
        if (state.dualView.organizerActive) {
          applyDualOrganizerZoom(side, (p.orgZoom || 1.0) + 0.15);
          return;
        }
        p.zoomMode = 'manual';
        p.zoom = Math.min(3.0, Math.round((p.zoom + 0.1) * 100) / 100);
        rebuildDualPane(side, true);
      };
      dom.zoomSelect.onchange = function () {
        var p = state.dualView[side];
        var v = dom.zoomSelect.value;
        if (state.dualView.organizerActive) {
          if (v === 'fit-width') applyDualOrganizerZoom(side, 1.0);
          else if (v === 'fit-page') applyDualOrganizerZoom(side, 1.4);
          else applyDualOrganizerZoom(side, parseFloat(v) || 1.0);
          return;
        }
        if (v === 'fit-width' || v === 'fit-page') p.zoomMode = v;
        else { p.zoomMode = 'manual'; p.zoom = parseFloat(v); }
        rebuildDualPane(side, true);
      };

      // Ctrl + Wheel zoom inside Dual Organizer pane
      var dualOrgWrapEl = $('dualOrgWrap' + suf);
      if (dualOrgWrapEl) {
        dualOrgWrapEl.addEventListener('wheel', function (we) {
          if (!state.dualView.organizerActive || !(we.ctrlKey || we.metaKey)) return;
          we.preventDefault();
          var step = we.deltaY < 0 ? 0.15 : -0.15;
          applyDualOrganizerZoom(side, (state.dualView[side].orgZoom || 1.0) + step);
        }, { passive: false });
      }

      // Dual Organizer mini toolbar buttons
      $('dualOrgSelectAll' + suf).onclick = function () {
        var tab = getTabById(state.dualView[side].tabId);
        if (!tab) return;
        if (!tab.selectedPageUids) tab.selectedPageUids = new Set();
        if (tab.selectedPageUids.size === tab.pages.length) tab.selectedPageUids.clear();
        else tab.pages.forEach(function (p) { tab.selectedPageUids.add(p.uid); });
        renderDualOrganizerPane(side);
      };

      $('dualOrgRotate' + suf).onclick = function () {
        var tab = getTabById(state.dualView[side].tabId);
        if (!tab || !tab.selectedPageUids || !tab.selectedPageUids.size) return toast('회전할 페이지를 체크하세요.', 'warn');
        tab.pages.forEach(function (p) {
          if (tab.selectedPageUids.has(p.uid)) p.rotation = (p.rotation + 90) % 360;
        });
        pushHistoryForTab(tab);
        refreshBothDualOrganizerPanes();
      };

      $('dualOrgDelete' + suf).onclick = function () {
        var tab = getTabById(state.dualView[side].tabId);
        if (!tab || !tab.selectedPageUids || !tab.selectedPageUids.size) return toast('삭제할 페이지를 체크하세요.', 'warn');
        if (tab.selectedPageUids.size >= tab.pages.length) return toast('모든 페이지를 삭제할 수 없습니다.', 'warn');
        tab.pages = tab.pages.filter(function (p) { return !tab.selectedPageUids.has(p.uid); });
        tab.selectedPageUids.clear();
        tab.currentPageIdx = Math.min(tab.currentPageIdx || 0, tab.pages.length - 1);
        pushHistoryForTab(tab);
        refreshBothDualOrganizerPanes();
      };

      dom.scrollEl.addEventListener('scroll', function () {
        if (!state.dualView.active || state.dualView.organizerActive) return;

        if (state.dualView.syncScroll && syncingFrom !== otherSide) {
          syncingFrom = side;
          var otherDom = getDualPaneDom(otherSide);
          var maxA = Math.max(1, dom.scrollEl.scrollHeight - dom.scrollEl.clientHeight);
          var maxB = Math.max(1, otherDom.scrollEl.scrollHeight - otherDom.scrollEl.clientHeight);
          otherDom.scrollEl.scrollTop = Math.round((dom.scrollEl.scrollTop / maxA) * maxB);
          if (syncTimer) clearTimeout(syncTimer);
          syncTimer = setTimeout(function () { syncingFrom = null; }, 60);
        }

        if (scrollRaf) return;
        scrollRaf = requestAnimationFrame(function () {
          scrollRaf = null;
          var pState = state.dualView[side];
          var slots = pState.slots;
          if (!slots || !slots.length) return;
          var focusY = dom.scrollEl.scrollTop + dom.scrollEl.clientHeight * 0.35;
          var bestIdx = pState.pageIdx;
          var bestDist = Infinity;
          for (var i = 0; i < slots.length; i++) {
            var mid = slots[i].offsetTop + slots[i].offsetHeight / 2;
            var dist = Math.abs(mid - focusY);
            if (dist < bestDist) { bestDist = dist; bestIdx = i; }
          }
          if (bestIdx !== pState.pageIdx) {
            pState.pageIdx = bestIdx;
            dom.pageInput.value = String(bestIdx + 1);
            if (state.dualView.activeSide === side) {
              syncLeftPanelToActiveContext(false);
            }
            scheduleSessionSave(900);
          }
        });
      }, { passive: true });
    }

    wireDualPane('left');
    wireDualPane('right');

    $('dualOrgMoveRightBtn').onclick = function () {
      var fromTab = getTabById(state.dualView.left.tabId);
      var toTab = getTabById(state.dualView.right.tabId);
      if (!fromTab || !toTab) return;
      if (fromTab.id === toTab.id) return toast('우측 창에서 다른 PDF 문서를 먼저 선택하세요.', 'warn');
      var selUids = fromTab.pages.filter(function (p) { return fromTab.selectedPageUids && fromTab.selectedPageUids.has(p.uid); }).map(function (p) { return p.uid; });
      if (!selUids.length) return toast('이동할 페이지를 체크하거나 카드를 우측으로 드래그하세요.', 'warn');
      if (transferPagesBetweenTabs(fromTab, toTab, selUids, toTab.pages.length)) {
        refreshBothDualOrganizerPanes();
      }
    };

    $('dualOrgMoveLeftBtn').onclick = function () {
      var fromTab = getTabById(state.dualView.right.tabId);
      var toTab = getTabById(state.dualView.left.tabId);
      if (!fromTab || !toTab) return;
      if (fromTab.id === toTab.id) return toast('좌측 창에서 다른 PDF 문서를 먼저 선택하세요.', 'warn');
      var selUids = fromTab.pages.filter(function (p) { return fromTab.selectedPageUids && fromTab.selectedPageUids.has(p.uid); }).map(function (p) { return p.uid; });
      if (!selUids.length) return toast('이동할 페이지를 체크하거나 카드를 좌측으로 드래그하세요.', 'warn');
      if (transferPagesBetweenTabs(fromTab, toTab, selUids, toTab.pages.length)) {
        refreshBothDualOrganizerPanes();
      }
    };

    $('btnDualOrganizerToggle').onclick = function () {
      toggleDualOrganizer(!state.dualView.organizerActive);
    };

    $('dualSyncScrollCheck').onchange = function (e) {
      state.dualView.syncScroll = e.target.checked;
    };

    $('btnDualSwapPanes').onclick = function () {
      var l = state.dualView.left;
      var r = state.dualView.right;
      var tmpTab = l.tabId, tmpPage = l.pageIdx;
      l.tabId = r.tabId; l.pageIdx = r.pageIdx;
      r.tabId = tmpTab; r.pageIdx = tmpPage;
      refreshDualViewDocSelectors();
      if (state.dualView.organizerActive) {
        renderDualOrganizerPane('left');
        renderDualOrganizerPane('right');
      } else {
        rebuildDualPane('left', true);
        rebuildDualPane('right', true);
      }
    };

    $('btnDualExit').onclick = function () { exitDualView(false); };

    var resizer = $('dualSplitResizer');
    var wrap = $('dualPanesWrap');
    var leftPane = $('dualPaneLeft');
    var rightPane = $('dualPaneRight');
    var dragging = false;

    resizer.addEventListener('mousedown', function (e) {
      e.preventDefault();
      dragging = true;
      resizer.classList.add('dragging');
      document.body.style.cursor = 'col-resize';
    });
    window.addEventListener('mousemove', function (e) {
      if (!dragging) return;
      var rect = wrap.getBoundingClientRect();
      var pct = ((e.clientX - rect.left) / rect.width) * 100;
      pct = Math.max(22, Math.min(78, pct));
      leftPane.style.flex = '0 0 ' + pct.toFixed(2) + '%';
      rightPane.style.flex = '1 1 0%';
    });
    window.addEventListener('mouseup', function () {
      if (!dragging) return;
      dragging = false;
      resizer.classList.remove('dragging');
      document.body.style.cursor = '';
      if (!state.dualView.organizerActive) {
        if (state.dualView.left.zoomMode !== 'manual') rebuildDualPane('left', true);
        if (state.dualView.right.zoomMode !== 'manual') rebuildDualPane('right', true);
      }
    });
    resizer.addEventListener('dblclick', function () {
      leftPane.style.flex = '1 1 50%';
      rightPane.style.flex = '1 1 50%';
      if (!state.dualView.organizerActive) {
        if (state.dualView.left.zoomMode !== 'manual') rebuildDualPane('left', true);
        if (state.dualView.right.zoomMode !== 'manual') rebuildDualPane('right', true);
      }
    });
  }

  var _textMeasureCanvas = null;
  function measureTextCssWidth(text, fontPx) {
    if (!_textMeasureCanvas) _textMeasureCanvas = document.createElement('canvas');
    var ctx = _textMeasureCanvas.getContext('2d');
    ctx.font = fontPx + 'px sans-serif';
    return ctx.measureText(text).width || 1;
  }


  async function populatePdfLinkLayer(tabObj, pageDesc, pdfPage, effectiveRotation, zoomVal, linkLayerEl, jumpCallback) {
    if (!linkLayerEl) return;
    linkLayerEl.innerHTML = '';
    linkLayerEl.classList.toggle('active', state.tool === 'select');
    if (!pdfPage || !tabObj || !pageDesc || pageDesc.isBlank) return;

    var srcDocObj = tabObj.sourceDocs ? tabObj.sourceDocs[pageDesc.sourceDocId] : null;
    if (!srcDocObj || !srcDocObj.pdfJsDoc) return;

    try {
      var annots = await pdfPage.getAnnotations({ intent: 'display' });
      if (!annots || !annots.length) return;
      var vp = pdfPage.getViewport({ scale: zoomVal, rotation: effectiveRotation });
      var frag = document.createDocumentFragment();

      annots.forEach(function (annot) {
        if (!annot || annot.subtype !== 'Link' || !annot.rect || annot.rect.length < 4) return;
        var hasDest = !!annot.dest;
        var extUrl = annot.url || annot.unsafeUrl || '';
        if (!hasDest && !extUrl) return;

        var rect = vp.convertToViewportRectangle(annot.rect);
        var x1 = Math.min(rect[0], rect[2]);
        var y1 = Math.min(rect[1], rect[3]);
        var w = Math.abs(rect[2] - rect[0]);
        var h = Math.abs(rect[3] - rect[1]);
        if (w < 2 || h < 2) return;

        var a = document.createElement('a');
        a.className = 'pdf-link-box';
        a.style.left = x1.toFixed(1) + 'px';
        a.style.top = y1.toFixed(1) + 'px';
        a.style.width = w.toFixed(1) + 'px';
        a.style.height = h.toFixed(1) + 'px';
        if (extUrl) {
          a.href = extUrl;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.title = '외부 링크 열기: ' + extUrl;
        } else {
          a.href = '#';
          a.title = '문서 내 해당 위치로 이동';
        }

        // Distinguish click from text-selection drag
        var downX = 0, downY = 0;
        a.addEventListener('mousedown', function (me) {
          downX = me.clientX;
          downY = me.clientY;
        });
        a.addEventListener('click', async function (ce) {
          ce.preventDefault();
          ce.stopPropagation();
          if (Math.hypot(ce.clientX - downX, ce.clientY - downY) > 6) return;
          if (state.tool !== 'select') return;

          if (extUrl) {
            window.open(extUrl, '_blank', 'noopener,noreferrer');
            return;
          }
          if (hasDest) {
            var srcPageIdx = await resolvePdfDestToPageIndex(srcDocObj.pdfJsDoc, annot.dest);
            if (srcPageIdx >= 0) {
              var targetIdx = -1;
              for (var pi = 0; pi < tabObj.pages.length; pi++) {
                var tp = tabObj.pages[pi];
                if (!tp.isBlank && tp.sourceDocId === pageDesc.sourceDocId && tp.sourcePageIndex === srcPageIdx) {
                  targetIdx = pi;
                  break;
                }
              }
              if (targetIdx === -1 && srcPageIdx < tabObj.pages.length) targetIdx = srcPageIdx;
              if (targetIdx >= 0 && typeof jumpCallback === 'function') {
                jumpCallback(targetIdx);
              }
            }
          }
        });
        frag.appendChild(a);
      });
      linkLayerEl.appendChild(frag);
    } catch (_) {}
  }

  async function buildTextLayers(pdfPage, effectiveRotation, cssW, cssH) {
    var selLayer = $('textSelectLayer');
    var detLayer = $('textDetectLayer');
    selLayer.innerHTML = '';
    detLayer.innerHTML = '';
    selLayer.classList.toggle('active', state.tool === 'select');
    detLayer.classList.toggle('active', state.tool === 'text');
    state.currentPageTextItems = [];

    var vp = pdfPage.getViewport({ scale: state.zoom, rotation: effectiveRotation });
    var textContent = await pdfPage.getTextContent();

    var fragSel = document.createDocumentFragment();
    var fragDet = document.createDocumentFragment();

    textContent.items.forEach(function (item) {
      if (!item.str) return;
      var tx = pdfjsLib.Util.transform(vp.transform, item.transform);
      var fontHeight = Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]) || 12;
      var angle = Math.atan2(tx[1], tx[0]);
      var x = tx[4];
      var y = tx[5] - fontHeight * 0.85;
      var targetW = (item.width || 0) * state.zoom;

      // 1. Native Drag-to-Select / Copy Span
      if (item.str.length > 0) {
        var sp = document.createElement('span');
        sp.textContent = item.str;
        sp.style.left = x.toFixed(1) + 'px';
        sp.style.top = y.toFixed(1) + 'px';
        sp.style.fontSize = Math.max(6, fontHeight).toFixed(1) + 'px';
        sp.style.fontFamily = 'sans-serif';
        var transforms = [];
        if (Math.abs(angle) > 0.01) {
          transforms.push('rotate(' + angle.toFixed(4) + 'rad)');
        }
        if (targetW > 2 && item.str.trim()) {
          var measured = measureTextCssWidth(item.str, Math.max(6, fontHeight));
          var scaleX = targetW / measured;
          if (scaleX > 0.3 && scaleX < 3.5) {
            transforms.push('scaleX(' + scaleX.toFixed(3) + ')');
          }
        }
        if (transforms.length) sp.style.transform = transforms.join(' ');
        fragSel.appendChild(sp);
      }

      // 2. Click-to-Mask Edit Hitbox + Smart Highlighter Text Bounds Cache
      if (!item.str.trim()) return;
      var w = Math.max(18, targetW || 20 * state.zoom);
      var h = Math.max(14, fontHeight * 1.15);
      if (cssW > 0 && cssH > 0) {
        state.currentPageTextItems.push({
          x: Math.max(0, x / cssW),
          y: Math.max(0, y / cssH),
          w: Math.min(1, w / cssW),
          h: Math.min(1, h / cssH)
        });
      }

      var box = document.createElement('div');
      box.className = 'pdf-text-hitbox';
      box.style.left = x + 'px';
      box.style.top = y + 'px';
      box.style.width = w + 'px';
      box.style.height = h + 'px';
      box.title = '클릭하여 기존 글자 마스킹 수정';

      box.onclick = function (e) {
        if (state.tool !== 'text') return;
        e.stopPropagation();
        var bgHex = sampleCanvasBgColor(x, y, w, h, cssW, cssH);
        var estFontPt = Math.max(7, Math.round(fontHeight / state.zoom));
        createTextOverlay({
          x: Math.max(0, (x - 2) / cssW),
          y: Math.max(0, (y - 2) / cssH),
          w: Math.min(1, (w + 14) / cssW),
          h: Math.min(1, (h + 6) / cssH),
          text: item.str,
          fontSize: estFontPt,
          maskEnabled: true,
          maskColor: bgHex
        });
      };
      fragDet.appendChild(box);
    });

    selLayer.appendChild(fragSel);
    detLayer.appendChild(fragDet);
  }

  function sampleCanvasBgColor(cssX, cssY, cssWBox, cssHBox, stageW, stageH) {
    try {
      var canvas = $('pdfCanvas');
      var ctx = canvas.getContext('2d', { willReadFrequently: true });
      var sx = canvas.width / stageW;
      var sy = canvas.height / stageH;
      var pts = [
        [cssX - 2, cssY - 2],
        [cssX + cssWBox + 2, cssY - 2],
        [cssX - 2, cssY + cssHBox + 2],
        [cssX + cssWBox + 2, cssY + cssHBox + 2]
      ];
      var best = [255, 255, 255];
      var maxLum = -1;
      pts.forEach(function (pt) {
        var cx = Math.max(0, Math.min(canvas.width - 1, Math.round(pt[0] * sx)));
        var cy = Math.max(0, Math.min(canvas.height - 1, Math.round(pt[1] * sy)));
        var d = ctx.getImageData(cx, cy, 1, 1).data;
        var lum = 0.299 * d[0] + 0.587 * d[1] + 0.114 * d[2];
        if (lum > maxLum) {
          maxLum = lum;
          best = [d[0], d[1], d[2]];
        }
      });
      return '#' + best.map(function (v) { return v.toString(16).padStart(2, '0'); }).join('');
    } catch (_) {
      return '#ffffff';
    }
  }

  /* ---- Built-in Web Speech API Voice Dictation + Native Keyboard Dictation Engine ---- */
  var _voiceRec = null;
  var _voiceActiveTextarea = null;
  var _voiceActiveBtn = null;
  var _voiceActiveLabel = null;
  var _voiceOnUpdate = null;
  var _voiceBasePrefix = '';
  var _voiceBaseSuffix = '';
  var _voiceFinalText = '';

  function getSpeechRecognitionCtor() {
    return window.SpeechRecognition || window.webkitSpeechRecognition || null;
  }

  function stopVoiceDictation() {
    if (_voiceRec) {
      var r = _voiceRec;
      _voiceRec = null;
      try { r.onend = null; r.onerror = null; r.onresult = null; r.stop(); } catch (_) {}
    }
    if (_voiceActiveBtn) _voiceActiveBtn.classList.remove('recording');
    if (_voiceActiveLabel) _voiceActiveLabel.textContent = _voiceActiveLabel.dataset.idleText || '음성 받아쓰기';
    _voiceActiveTextarea = null;
    _voiceActiveBtn = null;
    _voiceActiveLabel = null;
    _voiceOnUpdate = null;
  }

  function isVoiceDictationActiveFor(ta) {
    return !!(_voiceRec && _voiceActiveTextarea === ta);
  }

  function toggleVoiceDictationForTextarea(ta, btnEl, labelEl, onTextChanged) {
    if (!ta) return;
    if (isVoiceDictationActiveFor(ta)) {
      stopVoiceDictation();
      return;
    }
    stopVoiceDictation();

    var Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      ta.focus();
      toast('이 브라우저는 웹 음성 인식을 직접 지원하지 않습니다. 키보드의 기기 자체 마이크(받아쓰기) 버튼을 눌러 입력해 주세요.', 'warn');
      return;
    }

    var rec = new Ctor();
    rec.lang = state.dictation.lang || 'ko-KR';
    rec.continuous = true;
    rec.interimResults = true;

    var curVal = ta.value || '';
    var selStart = (typeof ta.selectionStart === 'number') ? ta.selectionStart : curVal.length;
    var selEnd = (typeof ta.selectionEnd === 'number') ? ta.selectionEnd : curVal.length;
    _voiceBasePrefix = curVal.slice(0, selStart);
    _voiceBaseSuffix = curVal.slice(selEnd);
    if (_voiceBasePrefix && !_voiceBasePrefix.endsWith(' ') && !_voiceBasePrefix.endsWith('\n')) {
      _voiceBasePrefix += ' ';
    }
    _voiceFinalText = '';

    _voiceRec = rec;
    _voiceActiveTextarea = ta;
    _voiceActiveBtn = btnEl;
    _voiceActiveLabel = labelEl;
    _voiceOnUpdate = onTextChanged || null;

    if (btnEl) btnEl.classList.add('recording');
    if (labelEl) {
      if (!labelEl.dataset.idleText) labelEl.dataset.idleText = labelEl.textContent;
      labelEl.textContent = '듣는 중... (중지)';
    }

    rec.onresult = function (ev) {
      var interim = '';
      for (var i = ev.resultIndex; i < ev.results.length; i++) {
        var res = ev.results[i];
        var chunk = res[0] ? res[0].transcript : '';
        if (res.isFinal) _voiceFinalText += chunk;
        else interim += chunk;
      }
      var combined = _voiceBasePrefix + _voiceFinalText + interim + _voiceBaseSuffix;
      ta.value = combined;
      if (typeof _voiceOnUpdate === 'function') _voiceOnUpdate(combined);
    };

    rec.onerror = function (ev) {
      var errCode = ev && ev.error ? ev.error : '';
      stopVoiceDictation();
      if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
        toast('마이크 권한이 차단되어 있습니다. 브라우저 주소창에서 마이크 권한을 허용하거나 기기 키보드 받아쓰기를 이용해 주세요.', 'warn');
      } else if (errCode && errCode !== 'no-speech' && errCode !== 'aborted') {
        toast('음성 인식 오류: ' + errCode, 'warn');
      }
    };

    rec.onend = function () {
      if (_voiceRec === rec) {
        stopVoiceDictation();
      }
    };

    try {
      ta.focus();
      rec.start();
    } catch (startErr) {
      stopVoiceDictation();
      toast('음성 받아쓰기 시작 실패: ' + startErr.message, 'warn');
    }
  }

  function openInlineTextOverlayEditor(el, box, ov, opts) {
    var cfg = opts || {};
    if (!el || !box || !ov) return;
    if (el.classList.contains('is-editing')) return;
    el.classList.add('is-editing');

    var originalText = ov.text || '';
    var toolbar = document.createElement('div');
    toolbar.className = 'inline-text-toolbar' + (ov.y < 0.08 ? ' place-below' : '');
    var langLabel = (state.dictation.lang === 'en-US') ? 'EN' : '한국어';
    toolbar.innerHTML =
      '<button type="button" class="inline-tb-btn act-dict" title="음성으로 텍스트 받아쓰기">' +
        '<svg viewBox="0 0 24 24"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>' +
        '<span class="dict-lbl">음성</span>' +
      '</button>' +
      '<button type="button" class="inline-tb-btn act-lang" title="음성 인식 언어 전환 (한국어/English)">' + langLabel + '</button>' +
      '<button type="button" class="inline-tb-btn done act-done">완료</button>';

    // Prevent toolbar clicks from blurring textarea prematurely
    toolbar.addEventListener('pointerdown', function (e) { e.stopPropagation(); e.preventDefault(); });
    toolbar.addEventListener('mousedown', function (e) { e.stopPropagation(); e.preventDefault(); });

    box.innerHTML = '';
    var ta = document.createElement('textarea');
    ta.className = 'overlay-text-editor';
    ta.value = ov.text || '';
    ta.placeholder = '여기에 입력 또는 음성 버튼...';
    ta.style.textAlign = ov.align || 'left';
    ta.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    ta.addEventListener('mousedown', function (e) { e.stopPropagation(); });
    box.appendChild(ta);
    el.appendChild(toolbar);

    var cssH = cfg.cssH || (el.parentElement ? el.parentElement.clientHeight : 800) || 800;
    function syncTextAndAutoGrow(val) {
      ov.text = val;
      var propTa = $('propTextContent');
      if (propTa && document.activeElement !== propTa) propTa.value = val;
      if (ta.scrollHeight > el.clientHeight + 2) {
        var nextH = Math.min(0.85 - ov.y, (ta.scrollHeight + 8) / cssH);
        if (nextH > ov.h) {
          ov.h = nextH;
          el.style.height = (ov.h * cssH) + 'px';
        }
      }
    }

    ta.addEventListener('input', function () {
      syncTextAndAutoGrow(ta.value);
    });

    var finished = false;
    function finishEdit() {
      if (finished) return;
      finished = true;
      if (isVoiceDictationActiveFor(ta)) stopVoiceDictation();
      ov.text = ta.value;
      toolbar.remove();
      el.classList.remove('is-editing');

      var trimmedEmpty = !ov.text.trim();
      if (cfg.isDual && cfg.tab) {
        if (trimmedEmpty && cfg.deleteIfEmpty) {
          cfg.tab.pages[cfg.pageIdx].overlays = cfg.tab.pages[cfg.pageIdx].overlays.filter(function (o) { return o.id !== ov.id; });
          state.dualView.dualSelected = null;
        }
        state.dualView.lastEditedTabId = cfg.tab.id;
        pushHistoryForTab(cfg.tab);
        ['left', 'right'].forEach(function (s) {
          if (state.dualView[s].tabId === cfg.tab.id) repaintDualSlotByPage(s, cfg.pageIdx);
        });
        updateInspector(null);
      } else {
        if (trimmedEmpty && cfg.deleteIfEmpty) {
          var cp = state.pages[state.currentPageIdx];
          if (cp) cp.overlays = cp.overlays.filter(function (o) { return o.id !== ov.id; });
          if (state.selectedOverlayId === ov.id) state.selectedOverlayId = null;
        }
        pushHistory();
        refreshOverlaysOnly();
        updateInspector(null);
      }
    }

    var dictBtn = toolbar.querySelector('.act-dict');
    var dictLbl = toolbar.querySelector('.dict-lbl');
    var langBtn = toolbar.querySelector('.act-lang');
    var doneBtn = toolbar.querySelector('.act-done');

    dictBtn.onclick = function (e) {
      e.stopPropagation();
      toggleVoiceDictationForTextarea(ta, dictBtn, dictLbl, syncTextAndAutoGrow);
    };
    langBtn.onclick = function (e) {
      e.stopPropagation();
      state.dictation.lang = (state.dictation.lang === 'ko-KR') ? 'en-US' : 'ko-KR';
      langBtn.textContent = (state.dictation.lang === 'en-US') ? 'EN' : '한국어';
      if ($('propDictateLang')) $('propDictateLang').value = state.dictation.lang;
      if (isVoiceDictationActiveFor(ta)) {
        stopVoiceDictation();
        toggleVoiceDictationForTextarea(ta, dictBtn, dictLbl, syncTextAndAutoGrow);
      }
    };
    doneBtn.onclick = function (e) {
      e.stopPropagation();
      finishEdit();
    };

    ta.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (!ta.value.trim() && originalText) ta.value = originalText;
        finishEdit();
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        finishEdit();
      }
    });

    ta.addEventListener('blur', function () {
      setTimeout(function () {
        if (finished || isVoiceDictationActiveFor(ta)) return;
        if (document.activeElement && el.contains(document.activeElement)) return;
        finishEdit();
      }, 120);
    });

    ta.focus();
    if (cfg.selectAll && ta.value) ta.select();
  }

  function createTextOverlay(params) {
    var pageDesc = state.pages[state.currentPageIdx];
    if (!pageDesc) return;
    var isBlankNote = !!pageDesc.isBlank;
    var defaultMask = params.maskEnabled !== undefined ? params.maskEnabled : !isBlankNote;
    var ov = {
      id: uid(),
      type: 'text',
      x: Math.max(0, Math.min(0.86, params.x)),
      y: Math.max(0, Math.min(0.92, params.y)),
      w: Math.max(0.12, params.w || (isBlankNote ? 0.34 : 0.24)),
      h: Math.max(0.036, params.h || (isBlankNote ? 0.06 : 0.045)),
      text: params.text !== undefined ? params.text : '',
      fontKey: 'sys:Malgun Gothic',
      fontSize: params.fontSize || 14,
      bold: false,
      italic: false,
      color: '#111111',
      align: 'left',
      maskEnabled: defaultMask,
      maskColor: params.maskColor || '#ffffff'
    };
    pageDesc.overlays.push(ov);
    state.selectedOverlayId = ov.id;
    setTool('select');
    pushHistory();
    refreshOverlaysOnly();
    updateInspector(null);

    // Open inline on-page text editor immediately (works in Write Mode even with Right Panel collapsed!)
    var el = $('overlayLayer').querySelector('.overlay-item[data-overlay-id="' + ov.id + '"]');
    var box = el ? el.querySelector('.overlay-text-box') : null;
    if (el && box) {
      var st = $('pageStage');
      openInlineTextOverlayEditor(el, box, ov, {
        isDual: false,
        cssH: st ? st.clientHeight : 800,
        selectAll: !!params.text,
        deleteIfEmpty: !params.text
      });
    } else {
      var inp = $('propTextContent');
      if (inp) { inp.focus(); inp.select(); }
    }
  }

  /* =========================================================================
   * 4B. SVG RENDERER FOR HIGHLIGHTER & SHAPE ANNOTATIONS
   * ========================================================================= */
  function buildFreehandSvgPath(points, boxW, boxH) {
    if (!points || !points.length) return '';
    if (points.length === 1) {
      var px = points[0].x * boxW;
      var py = points[0].y * boxH;
      return 'M ' + px.toFixed(1) + ' ' + py.toFixed(1) + ' L ' + (px + 0.5).toFixed(1) + ' ' + py.toFixed(1);
    }
    var d = 'M ' + (points[0].x * boxW).toFixed(1) + ' ' + (points[0].y * boxH).toFixed(1);
    for (var i = 1; i < points.length - 1; i++) {
      var xc = ((points[i].x + points[i + 1].x) / 2) * boxW;
      var yc = ((points[i].y + points[i + 1].y) / 2) * boxH;
      d += ' Q ' + (points[i].x * boxW).toFixed(1) + ' ' + (points[i].y * boxH).toFixed(1)
        + ' ' + xc.toFixed(1) + ' ' + yc.toFixed(1);
    }
    var last = points[points.length - 1];
    d += ' L ' + (last.x * boxW).toFixed(1) + ' ' + (last.y * boxH).toFixed(1);
    return d;
  }

  function buildArrowHeadSvg(x1, y1, x2, y2, strokePx, color) {
    var angle = Math.atan2(y2 - y1, x2 - x1);
    var headLen = Math.max(10, strokePx * 4.2);
    var spread = Math.PI / 6.5;
    var ax1 = x2 - headLen * Math.cos(angle - spread);
    var ay1 = y2 - headLen * Math.sin(angle - spread);
    var ax2 = x2 - headLen * Math.cos(angle + spread);
    var ay2 = y2 - headLen * Math.sin(angle + spread);
    return '<polyline points="' + ax1.toFixed(1) + ',' + ay1.toFixed(1) + ' '
      + x2.toFixed(1) + ',' + y2.toFixed(1) + ' '
      + ax2.toFixed(1) + ',' + ay2.toFixed(1)
      + '" fill="none" stroke="' + color + '" stroke-width="' + strokePx.toFixed(1)
      + '" stroke-linecap="round" stroke-linejoin="round" />';
  }

  function createAnnotationSvgMarkup(ov, boxW, boxH, ptToPx) {
    var op = (ov.opacity !== undefined ? ov.opacity : 100) / 100;
    var vb = '0 0 ' + Math.max(1, boxW).toFixed(1) + ' ' + Math.max(1, boxH).toFixed(1);

    if (ov.type === 'highlight') {
      var col = ov.color || '#fff033';
      if (ov.mode === 'freehand') {
        var sw = (ov.width || 16) * ptToPx;
        var pathD = buildFreehandSvgPath(ov.points, boxW, boxH);
        return '<svg class="overlay-svg-box" viewBox="' + vb + '">'
          + '<path d="' + pathD + '" fill="none" stroke="' + col + '" stroke-width="' + sw.toFixed(1)
          + '" stroke-opacity="' + op.toFixed(2) + '" stroke-linecap="round" stroke-linejoin="round" />'
          + '</svg>';
      }
      return '<svg class="overlay-svg-box" viewBox="' + vb + '">'
        + '<rect x="0" y="0" width="' + boxW.toFixed(1) + '" height="' + boxH.toFixed(1)
        + '" rx="2" fill="' + col + '" fill-opacity="' + op.toFixed(2) + '" />'
        + '</svg>';
    }

    if (ov.type === 'shape') {
      var sCol = ov.strokeColor || '#e5484d';
      var sW = Math.max(0.8, (ov.strokeWidth || 2.5) * ptToPx);
      var fillVal = ov.fillEnabled ? (ov.fillColor || '#5b7cff') : 'none';
      var fillOp = ov.fillEnabled ? (op * 0.35).toFixed(2) : '0';
      var dashAttr = '';
      if (ov.strokeDash === 'dashed') dashAttr = ' stroke-dasharray="' + (sW * 3.2).toFixed(1) + ' ' + (sW * 2.2).toFixed(1) + '"';
      else if (ov.strokeDash === 'dotted') dashAttr = ' stroke-dasharray="0.5 ' + (sW * 2.2).toFixed(1) + '"';
      var inner = '';
      var pad = sW / 2;
      var iw = Math.max(1, boxW - sW);
      var ih = Math.max(1, boxH - sW);

      if (ov.kind === 'rect' || ov.kind === 'roundrect') {
        var rxVal = (ov.kind === 'roundrect') ? Math.min(iw, ih) * 0.18 : 0;
        inner = '<rect x="' + pad.toFixed(1) + '" y="' + pad.toFixed(1)
          + '" width="' + iw.toFixed(1) + '" height="' + ih.toFixed(1)
          + (rxVal > 0 ? '" rx="' + rxVal.toFixed(1) + '" ry="' + rxVal.toFixed(1) : '')
          + '" fill="' + fillVal + '" fill-opacity="' + fillOp
          + '" stroke="' + sCol + '" stroke-width="' + sW.toFixed(1)
          + '" stroke-opacity="' + op.toFixed(2) + '" stroke-linecap="round" stroke-linejoin="round"' + dashAttr + ' />';
      } else if (ov.kind === 'ellipse') {
        inner = '<ellipse cx="' + (boxW / 2).toFixed(1) + '" cy="' + (boxH / 2).toFixed(1)
          + '" rx="' + Math.max(1, iw / 2).toFixed(1) + '" ry="' + Math.max(1, ih / 2).toFixed(1)
          + '" fill="' + fillVal + '" fill-opacity="' + fillOp
          + '" stroke="' + sCol + '" stroke-width="' + sW.toFixed(1)
          + '" stroke-opacity="' + op.toFixed(2) + '" stroke-linecap="round"' + dashAttr + ' />';
      } else if (ov.kind === 'triangle') {
        var tPts = (boxW / 2).toFixed(1) + ',' + pad.toFixed(1) + ' '
          + (boxW - pad).toFixed(1) + ',' + (boxH - pad).toFixed(1) + ' '
          + pad.toFixed(1) + ',' + (boxH - pad).toFixed(1);
        inner = '<polygon points="' + tPts + '" fill="' + fillVal + '" fill-opacity="' + fillOp
          + '" stroke="' + sCol + '" stroke-width="' + sW.toFixed(1)
          + '" stroke-opacity="' + op.toFixed(2) + '" stroke-linejoin="round" stroke-linecap="round"' + dashAttr + ' />';
      } else if (ov.kind === 'diamond') {
        var dPts = (boxW / 2).toFixed(1) + ',' + pad.toFixed(1) + ' '
          + (boxW - pad).toFixed(1) + ',' + (boxH / 2).toFixed(1) + ' '
          + (boxW / 2).toFixed(1) + ',' + (boxH - pad).toFixed(1) + ' '
          + pad.toFixed(1) + ',' + (boxH / 2).toFixed(1);
        inner = '<polygon points="' + dPts + '" fill="' + fillVal + '" fill-opacity="' + fillOp
          + '" stroke="' + sCol + '" stroke-width="' + sW.toFixed(1)
          + '" stroke-opacity="' + op.toFixed(2) + '" stroke-linejoin="round" stroke-linecap="round"' + dashAttr + ' />';
      } else if (ov.kind === 'star') {
        var cx = boxW / 2, cy = boxH / 2;
        var orx = Math.max(1, iw / 2), ory = Math.max(1, ih / 2);
        var irx = orx * 0.42, iry = ory * 0.42;
        var sPts = [];
        for (var si = 0; si < 10; si++) {
          var sa = -Math.PI / 2 + si * (Math.PI / 5);
          var rrx = (si % 2 === 0) ? orx : irx;
          var rry = (si % 2 === 0) ? ory : iry;
          sPts.push((cx + Math.cos(sa) * rrx).toFixed(1) + ',' + (cy + Math.sin(sa) * rry).toFixed(1));
        }
        inner = '<polygon points="' + sPts.join(' ') + '" fill="' + fillVal + '" fill-opacity="' + fillOp
          + '" stroke="' + sCol + '" stroke-width="' + sW.toFixed(1)
          + '" stroke-opacity="' + op.toFixed(2) + '" stroke-linejoin="round" stroke-linecap="round"' + dashAttr + ' />';
      } else if (ov.kind === 'callout') {
        var bodyH = ih * 0.78;
        var cr = Math.min(iw, bodyH) * 0.14;
        var x0 = pad, y0 = pad, x1c = pad + iw, y1c = pad + bodyH;
        var tx1 = x0 + iw * 0.22, tx2 = x0 + iw * 0.38, tipX = x0 + iw * 0.14, tipY = pad + ih;
        var cd = 'M ' + (x0 + cr).toFixed(1) + ' ' + y0.toFixed(1)
          + ' H ' + (x1c - cr).toFixed(1) + ' Q ' + x1c.toFixed(1) + ' ' + y0.toFixed(1) + ' ' + x1c.toFixed(1) + ' ' + (y0 + cr).toFixed(1)
          + ' V ' + (y1c - cr).toFixed(1) + ' Q ' + x1c.toFixed(1) + ' ' + y1c.toFixed(1) + ' ' + (x1c - cr).toFixed(1) + ' ' + y1c.toFixed(1)
          + ' H ' + tx2.toFixed(1) + ' L ' + tipX.toFixed(1) + ' ' + tipY.toFixed(1) + ' L ' + tx1.toFixed(1) + ' ' + y1c.toFixed(1)
          + ' H ' + (x0 + cr).toFixed(1) + ' Q ' + x0.toFixed(1) + ' ' + y1c.toFixed(1) + ' ' + x0.toFixed(1) + ' ' + (y1c - cr).toFixed(1)
          + ' V ' + (y0 + cr).toFixed(1) + ' Q ' + x0.toFixed(1) + ' ' + y0.toFixed(1) + ' ' + (x0 + cr).toFixed(1) + ' ' + y0.toFixed(1) + ' Z';
        inner = '<path d="' + cd + '" fill="' + fillVal + '" fill-opacity="' + fillOp
          + '" stroke="' + sCol + '" stroke-width="' + sW.toFixed(1)
          + '" stroke-opacity="' + op.toFixed(2) + '" stroke-linejoin="round" stroke-linecap="round"' + dashAttr + ' />';
      } else if (ov.kind === 'line' || ov.kind === 'arrow' || ov.kind === 'dblarrow') {
        var x1 = (ov.x1r !== undefined ? ov.x1r : 0) * boxW;
        var y1 = (ov.y1r !== undefined ? ov.y1r : 1) * boxH;
        var x2 = (ov.x2r !== undefined ? ov.x2r : 1) * boxW;
        var y2 = (ov.y2r !== undefined ? ov.y2r : 0) * boxH;
        inner = '<g opacity="' + op.toFixed(2) + '">'
          + '<line x1="' + x1.toFixed(1) + '" y1="' + y1.toFixed(1)
          + '" x2="' + x2.toFixed(1) + '" y2="' + y2.toFixed(1)
          + '" stroke="' + sCol + '" stroke-width="' + sW.toFixed(1) + '" stroke-linecap="round"' + dashAttr + ' />'
          + ((ov.kind === 'arrow' || ov.kind === 'dblarrow') ? buildArrowHeadSvg(x1, y1, x2, y2, sW, sCol) : '')
          + (ov.kind === 'dblarrow' ? buildArrowHeadSvg(x2, y2, x1, y1, sW, sCol) : '')
          + '</g>';
      } else if (ov.kind === 'freehand') {
        var fp = buildFreehandSvgPath(ov.points, boxW, boxH);
        inner = '<path d="' + fp + '" fill="none" stroke="' + sCol
          + '" stroke-width="' + sW.toFixed(1) + '" stroke-opacity="' + op.toFixed(2)
          + '" stroke-linecap="round" stroke-linejoin="round"' + dashAttr + ' />';
      }
      return '<svg class="overlay-svg-box" viewBox="' + vb + '">' + inner + '</svg>';
    }

    return '';
  }

  function renderOverlays(pageDesc, cssW, cssH, pageWidthPt) {
    var layer = $('overlayLayer');
    layer.innerHTML = '';
    var isDrawingTool = (state.tool === 'pen' || state.tool === 'shape' || state.tool === 'snapshot');
    layer.classList.toggle('drawing-inactive', isDrawingTool);
    var ptToPx = cssW / pageWidthPt;

    pageDesc.overlays.forEach(function (ov) {
      var el = document.createElement('div');
      var extraCls = (ov.type === 'highlight') ? ' is-highlight' : '';
      el.className = 'overlay-item' + extraCls + (ov.id === state.selectedOverlayId ? ' selected' : '');
      var boxW = ov.w * cssW;
      var boxH = ov.h * cssH;
      el.style.left = (ov.x * cssW) + 'px';
      el.style.top = (ov.y * cssH) + 'px';
      el.style.width = boxW + 'px';
      el.style.height = boxH + 'px';

      if (ov.type === 'text') {
        var cssFont = resolveCssFontFamily(ov.fontKey);
        var box = document.createElement('div');
        box.className = 'overlay-text-box';
        box.style.backgroundColor = ov.maskEnabled ? ov.maskColor : 'transparent';
        box.style.color = ov.color;
        box.style.fontFamily = cssFont;
        box.style.fontSize = (ov.fontSize * ptToPx) + 'px';
        box.style.fontWeight = ov.bold ? '700' : '400';
        box.style.fontStyle = ov.italic ? 'italic' : 'normal';
        box.style.justifyContent = ov.align === 'center' ? 'center' : (ov.align === 'right' ? 'flex-end' : 'flex-start');
        box.style.textAlign = ov.align;
        box.style.padding = '2px 4px';
        box.textContent = ov.text;
        el.appendChild(box);
        el.dataset.overlayId = ov.id;

        el.ondblclick = function (e) {
          e.stopPropagation();
          openInlineTextOverlayEditor(el, box, ov, {
            isDual: false,
            cssH: cssH,
            selectAll: false
          });
        };
      } else if (ov.type === 'signature') {
        var opVal = ov.opacity !== undefined ? ov.opacity : 100;
        el.style.opacity = opVal / 100;
        el.style.transform = 'rotate(' + (ov.rotate || 0) + 'deg)';
        var img = document.createElement('img');
        img.className = 'overlay-sig-img';
        img.src = ov.dataUrl;
        el.appendChild(img);
      } else if (ov.type === 'highlight' || ov.type === 'pen') {
        var cDpr = Math.min(window.devicePixelRatio || 1, 2);
        var ovC = document.createElement('canvas');
        ovC.className = 'overlay-canvas-box';
        ovC.width = Math.max(2, Math.round(boxW * cDpr));
        ovC.height = Math.max(2, Math.round(boxH * cDpr));
        var ovCtx = ovC.getContext('2d');
        ovCtx.scale(cDpr, cDpr);
        drawAnnotationOnCanvas(ovCtx, ov, 0, 0, boxW, boxH, ptToPx, true);
        el.appendChild(ovC);
      } else if (ov.type === 'image') {
        var iOp = ov.opacity !== undefined ? ov.opacity : 100;
        el.style.opacity = iOp / 100;
        el.style.transform = 'rotate(' + (ov.rotate || 0) + 'deg)';
        var pImgEl = document.createElement('img');
        pImgEl.className = 'overlay-photo-img';
        pImgEl.draggable = false;
        pImgEl.src = ov.dataUrl;
        if (ov.borderEnabled) {
          pImgEl.style.border = Math.max(1, 1.2 * ptToPx).toFixed(1) + 'px solid ' + (ov.borderColor || '#9aa4b8');
        }
        el.appendChild(pImgEl);
      } else if (ov.type === 'shape') {
        if (ov.rotate) el.style.transform = 'rotate(' + ov.rotate + 'deg)';
        var wrap = document.createElement('div');
        wrap.style.width = '100%';
        wrap.style.height = '100%';
        wrap.innerHTML = createAnnotationSvgMarkup(ov, boxW, boxH, ptToPx);
        el.appendChild(wrap);
      }

      // Delete Quick Badge
      var delBtn = document.createElement('div');
      delBtn.className = 'overlay-del-badge';
      delBtn.textContent = '×';
      delBtn.title = '삭제';
      delBtn.onmousedown = function (e) { e.stopPropagation(); };
      delBtn.onclick = function (e) {
        e.stopPropagation();
        deleteOverlay(ov.id);
      };
      el.appendChild(delBtn);

      // 4 Corner Resize Handles
      ['nw', 'ne', 'sw', 'se'].forEach(function (dir) {
        var rh = document.createElement('div');
        rh.className = 'resize-handle rh-' + dir;
        rh.onpointerdown = function (e) { startResizeOverlay(e, ov, dir, cssW, cssH); };
        el.appendChild(rh);
      });

      // Drag Move
      el.onmousedown = function (e) {
        if (e.target.tagName === 'TEXTAREA') return;
        e.stopPropagation();
        state.selectedOverlayId = ov.id;
        layer.querySelectorAll('.overlay-item').forEach(function (n) { n.classList.remove('selected'); });
        el.classList.add('selected');
        updateInspector(null);
        startDragOverlay(e, ov, el, cssW, cssH);
      };

      layer.appendChild(el);
    });
  }

  /* =========================================================================
   * 4C. INTERACTIVE LIVE-CANVAS DRAWING CONTROLLER (HIGHLIGHTER, PEN, SHAPES, SNAPSHOT)
   * ========================================================================= */
  function computeSmartHighlightRects(freePts, startNx, startNy, curX, curY, customItems) {
    var items = customItems || state.currentPageTextItems || [];
    if (!items.length) return [];

    var minX = Math.min(startNx, curX), maxX = Math.max(startNx, curX);
    var minY = Math.min(startNy, curY), maxY = Math.max(startNy, curY);
    for (var i = 0; i < freePts.length; i++) {
      if (freePts[i].x < minX) minX = freePts[i].x;
      if (freePts[i].x > maxX) maxX = freePts[i].x;
      if (freePts[i].y < minY) minY = freePts[i].y;
      if (freePts[i].y > maxY) maxY = freePts[i].y;
    }

    var hits = [];
    for (var k = 0; k < items.length; k++) {
      var it = items[k];
      var ix1 = it.x, iy1 = it.y, ix2 = it.x + it.w, iy2 = it.y + it.h;
      if (ix2 < minX - 0.004 || ix1 > maxX + 0.004 || iy2 < minY - 0.004 || iy1 > maxY + 0.004) continue;
      var touched = false;
      for (var p = 0; p < freePts.length; p++) {
        var pt = freePts[p];
        if (pt.x >= ix1 - 0.006 && pt.x <= ix2 + 0.006 && pt.y >= iy1 - 0.004 && pt.y <= iy2 + 0.004) {
          touched = true;
          break;
        }
      }
      if (!touched && Math.abs(curY - startNy) < it.h * 1.4) {
        var midY = (startNy + curY) / 2;
        if (midY >= iy1 - 0.005 && midY <= iy2 + 0.005 && ix2 >= minX && ix1 <= maxX) {
          touched = true;
        }
      }
      if (touched) {
        var cx1 = Math.max(ix1, minX);
        var cx2 = Math.min(ix2, maxX);
        if (cx2 - cx1 < 0.004) { cx1 = ix1; cx2 = ix2; }
        hits.push({ x: cx1, y: iy1, w: cx2 - cx1, h: it.h });
      }
    }

    if (!hits.length) return [];

    hits.sort(function (a, b) {
      if (Math.abs(a.y - b.y) > Math.min(a.h, b.h) * 0.55) return a.y - b.y;
      return a.x - b.x;
    });

    var merged = [];
    for (var m = 0; m < hits.length; m++) {
      var cur = hits[m];
      if (!merged.length) {
        merged.push({ x: cur.x, y: cur.y, w: cur.w, h: cur.h });
        continue;
      }
      var last = merged[merged.length - 1];
      var sameLine = Math.abs(cur.y - last.y) <= Math.max(cur.h, last.h) * 0.55;
      var closeHoriz = cur.x <= (last.x + last.w + 0.02);
      if (sameLine && closeHoriz) {
        var nx1 = Math.min(last.x, cur.x);
        var ny1 = Math.min(last.y, cur.y);
        var nx2 = Math.max(last.x + last.w, cur.x + cur.w);
        var ny2 = Math.max(last.y + last.h, cur.y + cur.h);
        last.x = nx1; last.y = ny1; last.w = nx2 - nx1; last.h = ny2 - ny1;
      } else {
        merged.push({ x: cur.x, y: cur.y, w: cur.w, h: cur.h });
      }
    }
    return merged;
  }

  /* ---- Accurate Stroke & Highlight Hit-Testing for Eraser ---- */
  function pointToSegmentDistSq(px, py, ax, ay, bx, by) {
    var abx = bx - ax;
    var aby = by - ay;
    var lenSq = abx * abx + aby * aby;
    if (lenSq < 0.0001) {
      var dx0 = px - ax, dy0 = py - ay;
      return dx0 * dx0 + dy0 * dy0;
    }
    var t = ((px - ax) * abx + (py - ay) * aby) / lenSq;
    t = Math.max(0, Math.min(1, t));
    var cx = ax + t * abx;
    var cy = ay + t * aby;
    var dx = px - cx, dy = py - cy;
    return dx * dx + dy * dy;
  }

  function pointToRectDist(px, py, rx, ry, rw, rh) {
    var dx = Math.max(rx - px, 0, px - (rx + rw));
    var dy = Math.max(ry - py, 0, py - (ry + rh));
    return Math.hypot(dx, dy);
  }

  function doesEraserHitOverlay(ov, exPx, eyPx, radiusPx, stageW, stageH, zoomVal) {
    if (!ov || (ov.type !== 'pen' && ov.type !== 'highlight')) return false;
    var bx = ov.x * stageW;
    var by = ov.y * stageH;
    var bw = ov.w * stageW;
    var bh = ov.h * stageH;

    // Fast bounding box reject with margin
    var extraMargin = radiusPx + Math.max(6, ((ov.width || 4) * zoomVal) * 0.6);
    if (exPx < bx - extraMargin || exPx > bx + bw + extraMargin || eyPx < by - extraMargin || eyPx > by + bh + extraMargin) {
      return false;
    }

    if (ov.type === 'pen' || (ov.type === 'highlight' && ov.mode === 'freehand')) {
      var pts = ov.points || [];
      if (!pts.length) return false;
      var halfStroke = Math.max(2, ((ov.width || 2.5) * zoomVal) * 0.55);
      var hitR = radiusPx + halfStroke;
      var hitRSq = hitR * hitR;
      if (pts.length === 1) {
        var px0 = bx + pts[0].x * bw;
        var py0 = by + pts[0].y * bh;
        return ((exPx - px0) * (exPx - px0) + (eyPx - py0) * (eyPx - py0)) <= hitRSq;
      }
      for (var i = 0; i < pts.length - 1; i++) {
        var ax = bx + pts[i].x * bw;
        var ay = by + pts[i].y * bh;
        var cx = bx + pts[i + 1].x * bw;
        var cy = by + pts[i + 1].y * bh;
        if (pointToSegmentDistSq(exPx, eyPx, ax, ay, cx, cy) <= hitRSq) return true;
      }
      return false;
    }

    if (ov.type === 'highlight' && ov.mode === 'line') {
      var lx1 = bx + (ov.x1r !== undefined ? ov.x1r : 0) * bw;
      var ly1 = by + (ov.y1r !== undefined ? ov.y1r : 0.5) * bh;
      var lx2 = bx + (ov.x2r !== undefined ? ov.x2r : 1) * bw;
      var ly2 = by + (ov.y2r !== undefined ? ov.y2r : 0.5) * bh;
      var lineR = radiusPx + Math.max(3, ((ov.width || 16) * zoomVal) * 0.55);
      return pointToSegmentDistSq(exPx, eyPx, lx1, ly1, lx2, ly2) <= (lineR * lineR);
    }

    if (ov.type === 'highlight' && ov.mode === 'smart' && ov.rects && ov.rects.length) {
      for (var r = 0; r < ov.rects.length; r++) {
        var sr = ov.rects[r];
        if (pointToRectDist(exPx, eyPx, bx + sr.x * bw, by + sr.y * bh, sr.w * bw, sr.h * bh) <= radiusPx) {
          return true;
        }
      }
      return false;
    }

    // Legacy rect highlight
    return pointToRectDist(exPx, eyPx, bx, by, bw, bh) <= radiusPx;
  }

  function initDrawPreviewController() {
    var drawLayer = $('drawPreviewLayer');
    var drawing = false;
    var activePointerId = null;
    var activeIsEraser = false;
    var tempHardwareEraser = false;
    var erasedAnyInStroke = false;
    var startNx = 0, startNy = 0;
    var freePts = [];

    function isUnifiedEraserMode() {
      return state.tool === 'pen' && state.penTool.activeMode === 'eraser';
    }

    function isUnifiedHighlighterMode() {
      return state.tool === 'pen' && state.penTool.activeMode === 'highlighter';
    }

    function isUnifiedInkPenMode() {
      return state.tool === 'pen' && (
        state.penTool.activeMode === 'ballpoint' ||
        state.penTool.activeMode === 'fountain' ||
        state.penTool.activeMode === 'pencil'
      );
    }

    function ensureLiveCanvas(stageW, stageH, isMultiply) {
      var lc = $('liveDrawCanvas');
      if (!lc) {
        lc = document.createElement('canvas');
        lc.id = 'liveDrawCanvas';
        drawLayer.appendChild(lc);
      }
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      var tw = Math.max(2, Math.round(stageW * dpr));
      var th = Math.max(2, Math.round(stageH * dpr));
      if (lc.width !== tw || lc.height !== th) {
        lc.width = tw;
        lc.height = th;
      }
      lc.classList.toggle('is-multiply', !!isMultiply);
      var ctx = lc.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, stageW, stageH);
      return ctx;
    }

    function clearLivePreview() {
      var lc = $('liveDrawCanvas');
      if (lc) {
        var ctx = lc.getContext('2d');
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, lc.width, lc.height);
        lc.classList.remove('is-multiply');
      }
      drawLayer.querySelectorAll('.snapshot-marquee, .draft-svg-wrap').forEach(function (n) { n.remove(); });
    }

    function renderEraserCursor(nx, ny, stageW, stageH, isPressed) {
      var ctx = ensureLiveCanvas(stageW, stageH, false);
      var rad = Math.max(5, ((state.penTool.eraserSize || 16) * state.zoom) / 2);
      var cx = nx * stageW;
      var cy = ny * stageH;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fillStyle = isPressed ? 'rgba(229, 72, 77, 0.22)' : 'rgba(255, 255, 255, 0.55)';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = isPressed ? '#e5484d' : '#051766';
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.restore();
    }

    function eraseOverlaysAtPoint(nx, ny, stageW, stageH) {
      var pageDesc = state.pages[state.currentPageIdx];
      if (!pageDesc || !pageDesc.overlays.length) return;
      var exPx = nx * stageW;
      var eyPx = ny * stageH;
      var radPx = Math.max(5, ((state.penTool.eraserSize || 16) * state.zoom) / 2);
      var beforeLen = pageDesc.overlays.length;
      pageDesc.overlays = pageDesc.overlays.filter(function (ov) {
        return !doesEraserHitOverlay(ov, exPx, eyPx, radPx, stageW, stageH, state.zoom);
      });
      if (pageDesc.overlays.length !== beforeLen) {
        erasedAnyInStroke = true;
        var pageWidthPt = stageW / Math.max(0.1, state.zoom);
        renderOverlays(pageDesc, stageW, stageH, pageWidthPt);
      }
    }

    function getNormPt(e) {
      var rect = drawLayer.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
        y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
        w: rect.width,
        h: rect.height,
        t: Date.now(),
        shift: !!e.shiftKey,
        pointerType: e.pointerType || 'mouse',
        pressure: typeof e.pressure === 'number' ? e.pressure : 0.5
      };
    }

    function buildStraightMarkerOverlay(curX, curY, stageW, stageH, shiftKey) {
      var ex = curX, ey = curY;
      var dxPx = (curX - startNx) * stageW;
      var dyPx = (curY - startNy) * stageH;
      var angDeg = Math.abs(Math.atan2(dyPx, dxPx) * 180 / Math.PI);
      if (angDeg < 12 || angDeg > 168) {
        ey = startNy;
      } else if (shiftKey) {
        var snappedAng = Math.round(Math.atan2(dyPx, dxPx) / (Math.PI / 4)) * (Math.PI / 4);
        var len = Math.hypot(dxPx, dyPx);
        ex = Math.max(0, Math.min(1, startNx + (Math.cos(snappedAng) * len) / stageW));
        ey = Math.max(0, Math.min(1, startNy + (Math.sin(snappedAng) * len) / stageH));
      }

      var hlWpt = state.hlTool.width || 16;
      var padPx = Math.max(8, (hlWpt * state.zoom) * 0.65);
      var padX = padPx / Math.max(1, stageW);
      var padY = padPx / Math.max(1, stageH);

      var minX = Math.max(0, Math.min(startNx, ex) - padX);
      var maxX = Math.min(1, Math.max(startNx, ex) + padX);
      var minY = Math.max(0, Math.min(startNy, ey) - padY);
      var maxY = Math.min(1, Math.max(startNy, ey) + padY);
      var bw = Math.max(0.015, maxX - minX);
      var bh = Math.max(0.015, maxY - minY);

      return {
        id: uid(),
        type: 'highlight',
        mode: 'line',
        x: minX, y: minY, w: bw, h: bh,
        x1r: (startNx - minX) / bw,
        y1r: (startNy - minY) / bh,
        x2r: (ex - minX) / bw,
        y2r: (ey - minY) / bh,
        width: hlWpt,
        color: state.hlTool.color,
        opacity: state.hlTool.opacity
      };
    }

    function buildDraftOverlay(curX, curY, stageW, stageH, shiftKey) {
      // 1. UNIFIED HIGHLIGHTER (Smart / Line / Freehand)
      if (isUnifiedHighlighterMode()) {
        if (state.hlTool.mode === 'smart') {
          var smartRects = computeSmartHighlightRects(freePts, startNx, startNy, curX, curY);
          if (smartRects.length > 0) {
            var sMinX = 1, sMinY = 1, sMaxX = 0, sMaxY = 0;
            smartRects.forEach(function (r) {
              if (r.x < sMinX) sMinX = r.x;
              if (r.y < sMinY) sMinY = r.y;
              if (r.x + r.w > sMaxX) sMaxX = r.x + r.w;
              if (r.y + r.h > sMaxY) sMaxY = r.y + r.h;
            });
            var sbw = Math.max(0.008, sMaxX - sMinX);
            var sbh = Math.max(0.008, sMaxY - sMinY);
            var relRects = smartRects.map(function (r) {
              return {
                x: (r.x - sMinX) / sbw,
                y: (r.y - sMinY) / sbh,
                w: r.w / sbw,
                h: r.h / sbh
              };
            });
            return {
              id: uid(),
              type: 'highlight',
              mode: 'smart',
              x: sMinX, y: sMinY, w: sbw, h: sbh,
              rects: relRects,
              color: state.hlTool.color,
              opacity: state.hlTool.opacity
            };
          }
          return buildStraightMarkerOverlay(curX, curY, stageW, stageH, shiftKey);
        }

        if (state.hlTool.mode === 'line') {
          return buildStraightMarkerOverlay(curX, curY, stageW, stageH, shiftKey);
        }

        var fMinX = 1, fMinY = 1, fMaxX = 0, fMaxY = 0;
        for (var i = 0; i < freePts.length; i++) {
          if (freePts[i].x < fMinX) fMinX = freePts[i].x;
          if (freePts[i].x > fMaxX) fMaxX = freePts[i].x;
          if (freePts[i].y < fMinY) fMinY = freePts[i].y;
          if (freePts[i].y > fMaxY) fMaxY = freePts[i].y;
        }
        var hlPadPx = Math.max(10, ((state.hlTool.width || 16) * state.zoom) * 0.7);
        var fPadX = hlPadPx / Math.max(1, stageW);
        var fPadY = hlPadPx / Math.max(1, stageH);
        fMinX = Math.max(0, fMinX - fPadX);
        fMinY = Math.max(0, fMinY - fPadY);
        fMaxX = Math.min(1, fMaxX + fPadX);
        fMaxY = Math.min(1, fMaxY + fPadY);
        var fbw = Math.max(0.02, fMaxX - fMinX);
        var fbh = Math.max(0.02, fMaxY - fMinY);
        return {
          id: uid(),
          type: 'highlight',
          mode: 'freehand',
          x: fMinX, y: fMinY, w: fbw, h: fbh,
          color: state.hlTool.color,
          opacity: state.hlTool.opacity,
          width: state.hlTool.width,
          points: freePts.map(function (pt) {
            return { x: (pt.x - fMinX) / fbw, y: (pt.y - fMinY) / fbh };
          })
        };
      }

      // 2. UNIFIED INK PEN (Ballpoint / Fountain / Pencil)
      if (isUnifiedInkPenMode()) {
        var pMinX = 1, pMinY = 1, pMaxX = 0, pMaxY = 0;
        for (var j = 0; j < freePts.length; j++) {
          if (freePts[j].x < pMinX) pMinX = freePts[j].x;
          if (freePts[j].x > pMaxX) pMaxX = freePts[j].x;
          if (freePts[j].y < pMinY) pMinY = freePts[j].y;
          if (freePts[j].y > pMaxY) pMaxY = freePts[j].y;
        }
        var penPadPx = Math.max(8, ((state.penTool.width || 2.5) * state.zoom) * 1.6);
        var pPadX = penPadPx / Math.max(1, stageW);
        var pPadY = penPadPx / Math.max(1, stageH);
        pMinX = Math.max(0, pMinX - pPadX);
        pMinY = Math.max(0, pMinY - pPadY);
        pMaxX = Math.min(1, pMaxX + pPadX);
        pMaxY = Math.min(1, pMaxY + pPadY);
        var pbw = Math.max(0.015, pMaxX - pMinX);
        var pbh = Math.max(0.015, pMaxY - pMinY);
        return {
          id: uid(),
          type: 'pen',
          penStyle: state.penTool.activeMode || 'ballpoint',
          x: pMinX, y: pMinY, w: pbw, h: pbh,
          color: state.penTool.color || '#111111',
          width: state.penTool.width || 2.5,
          opacity: state.penTool.opacity !== undefined ? state.penTool.opacity : 100,
          points: freePts.map(function (pt) {
            return {
              x: (pt.x - pMinX) / pbw,
              y: (pt.y - pMinY) / pbh,
              w: pt.w !== undefined ? pt.w : 1.0
            };
          })
        };
      }

      // 3. SHAPES (Rect / Ellipse / Arrow / Line / Freehand)
      if (state.shapeTool.kind === 'freehand') {
        var sMinX2 = 1, sMinY2 = 1, sMaxX2 = 0, sMaxY2 = 0;
        for (var s = 0; s < freePts.length; s++) {
          if (freePts[s].x < sMinX2) sMinX2 = freePts[s].x;
          if (freePts[s].x > sMaxX2) sMaxX2 = freePts[s].x;
          if (freePts[s].y < sMinY2) sMinY2 = freePts[s].y;
          if (freePts[s].y > sMaxY2) sMaxY2 = freePts[s].y;
        }
        sMinX2 = Math.max(0, sMinX2 - 0.015);
        sMinY2 = Math.max(0, sMinY2 - 0.015);
        sMaxX2 = Math.min(1, sMaxX2 + 0.015);
        sMaxY2 = Math.min(1, sMaxY2 + 0.015);
        var sbw2 = Math.max(0.02, sMaxX2 - sMinX2);
        var sbh2 = Math.max(0.02, sMaxY2 - sMinY2);
        return {
          id: uid(), type: 'shape', kind: 'freehand',
          x: sMinX2, y: sMinY2, w: sbw2, h: sbh2,
          strokeColor: state.shapeTool.strokeColor, strokeWidth: state.shapeTool.strokeWidth, strokeDash: state.shapeTool.strokeDash || 'solid',
          fillEnabled: false, fillColor: state.shapeTool.fillColor,
          opacity: state.shapeTool.opacity,
          points: freePts.map(function (pt) {
            return { x: (pt.x - sMinX2) / sbw2, y: (pt.y - sMinY2) / sbh2 };
          })
        };
      }

      var kind = state.shapeTool.kind;
      var endX = curX, endY = curY;
      var isLinear = (kind === 'line' || kind === 'arrow' || kind === 'dblarrow');
      if (shiftKey) {
        var dxPxS = (curX - startNx) * stageW;
        var dyPxS = (curY - startNy) * stageH;
        if (isLinear) {
          var snapAng = Math.round(Math.atan2(dyPxS, dxPxS) / (Math.PI / 12)) * (Math.PI / 12);
          var lenS = Math.hypot(dxPxS, dyPxS);
          endX = Math.max(0, Math.min(1, startNx + (Math.cos(snapAng) * lenS) / Math.max(1, stageW)));
          endY = Math.max(0, Math.min(1, startNy + (Math.sin(snapAng) * lenS) / Math.max(1, stageH)));
        } else {
          var sidePx = Math.max(Math.abs(dxPxS), Math.abs(dyPxS));
          endX = Math.max(0, Math.min(1, startNx + (dxPxS >= 0 ? sidePx : -sidePx) / Math.max(1, stageW)));
          endY = Math.max(0, Math.min(1, startNy + (dyPxS >= 0 ? sidePx : -sidePx) / Math.max(1, stageH)));
        }
      }
      var rx = Math.min(startNx, endX);
      var ry = Math.min(startNy, endY);
      var rw = Math.max(0.012, Math.abs(endX - startNx));
      var rh = Math.max(0.012, Math.abs(endY - startNy));
      var ov = {
        id: uid(), type: 'shape', kind: kind,
        x: rx, y: ry, w: rw, h: rh,
        strokeColor: state.shapeTool.strokeColor,
        strokeWidth: state.shapeTool.strokeWidth,
        strokeDash: state.shapeTool.strokeDash || 'solid',
        fillEnabled: state.shapeTool.fillEnabled,
        fillColor: state.shapeTool.fillColor,
        opacity: state.shapeTool.opacity,
        rotate: 0
      };
      if (isLinear) {
        ov.x1r = (startNx - rx) / rw;
        ov.y1r = (startNy - ry) / rh;
        ov.x2r = (endX - rx) / rw;
        ov.y2r = (endY - ry) / rh;
      }
      return ov;
    }

    function renderDraftPreview(ov, stageW, stageH) {
      if (ov.type === 'highlight' || ov.type === 'pen') {
        var ctx = ensureLiveCanvas(stageW, stageH, ov.type === 'highlight');
        drawAnnotationOnCanvas(ctx, ov, ov.x * stageW, ov.y * stageH, ov.w * stageW, ov.h * stageH, state.zoom, true);
        return;
      }
      clearLivePreview();
      var el = document.createElement('div');
      el.className = 'draft-svg-wrap';
      el.style.position = 'absolute';
      el.style.left = (ov.x * stageW) + 'px';
      el.style.top = (ov.y * stageH) + 'px';
      el.style.width = (ov.w * stageW) + 'px';
      el.style.height = (ov.h * stageH) + 'px';
      el.innerHTML = createAnnotationSvgMarkup(ov, ov.w * stageW, ov.h * stageH, state.zoom);
      drawLayer.appendChild(el);
    }

    function renderSnapshotMarquee(curX, curY, stageW, stageH) {
      clearLivePreview();
      var rx = Math.min(startNx, curX);
      var ry = Math.min(startNy, curY);
      var rw = Math.abs(curX - startNx);
      var rh = Math.abs(curY - startNy);
      var pxW = Math.round(rw * stageW);
      var pxH = Math.round(rh * stageH);
      var box = document.createElement('div');
      box.className = 'snapshot-marquee';
      box.style.left = (rx * stageW) + 'px';
      box.style.top = (ry * stageH) + 'px';
      box.style.width = Math.max(2, pxW) + 'px';
      box.style.height = Math.max(2, pxH) + 'px';
      box.innerHTML = '<span class="snapshot-dim-pill">' + pxW + ' × ' + pxH + ' px</span>';
      drawLayer.appendChild(box);
    }

    // POINTER EVENTS (Full Mouse + Apple Pencil / S Pen / Surface Pen + Reliable Palm Rejection)
    drawLayer.addEventListener('pointerdown', function (e) {
      if (state.tool === 'select') {
        if (state.dualView.dualSelected && !(e.target.closest && e.target.closest('.overlay-item'))) {
          state.dualView.dualSelected = null;
          document.querySelectorAll('#dualPanesWrap .overlay-item.selected').forEach(function (n) { n.classList.remove('selected'); });
          updateInspector(null);
        }
        return;
      }
      if (state.tool !== 'pen' && state.tool !== 'shape' && state.tool !== 'snapshot') return;
      if (!state.pages.length) return;
      var isStylus = isStylusPointerEvent(e);
      if (isStylus) {
        state.penTool.activePenPointerId = e.pointerId;
        state.penTool.activePenDownTs = Date.now();
        state.penTool.lastPenActivityTs = Date.now();
        handleStylusDetected();
        abortAllFingerGestures();
      } else if (e.pointerType === 'touch') {
        if (state.penTool.stylusOnly || isPalmRejectionBlocked(e)) return;
      }
      closePenPresetPopover();
      // Ignore right-click; allow primary button (0) or stylus hardware eraser button (5)
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (drawing && activePointerId !== null && activePointerId !== e.pointerId) return;

      e.preventDefault();
      e.stopPropagation();

      activePointerId = e.pointerId;
      try { drawLayer.setPointerCapture(e.pointerId); } catch (_) {}

      var pt = getNormPt(e);
      drawing = true;
      state.isActivelyDrawing = true;
      startNx = pt.x;
      startNy = pt.y;
      erasedAnyInStroke = false;

      // Support stylus hardware eraser (button === 5 or buttons & 32) automatically
      tempHardwareEraser = (e.pointerType === 'pen' && (e.button === 5 || (e.buttons & 32) !== 0));
      activeIsEraser = isUnifiedEraserMode() || tempHardwareEraser;

      var initW = (pt.pointerType === 'pen' && pt.pressure > 0)
        ? Math.max(0.45, Math.min(1.6, pt.pressure * 1.7))
        : 1.0;
      freePts = [{ x: pt.x, y: pt.y, t: pt.t, w: initW }];

      if (activeIsEraser) {
        renderEraserCursor(pt.x, pt.y, pt.w, pt.h, true);
        eraseOverlaysAtPoint(pt.x, pt.y, pt.w, pt.h);
      } else if (state.tool === 'snapshot') {
        renderSnapshotMarquee(pt.x, pt.y, pt.w, pt.h);
      } else {
        renderDraftPreview(buildDraftOverlay(pt.x, pt.y, pt.w, pt.h, pt.shift), pt.w, pt.h);
      }
    });

    drawLayer.addEventListener('pointermove', function (e) {
      // Hover eraser cursor preview when not pressed
      if (!drawing) {
        if (isUnifiedEraserMode() && state.pages.length) {
          var hp = getNormPt(e);
          renderEraserCursor(hp.x, hp.y, hp.w, hp.h, false);
        }
        return;
      }
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      e.preventDefault();

      var pt = getNormPt(e);
      if (activeIsEraser) {
        renderEraserCursor(pt.x, pt.y, pt.w, pt.h, true);
        eraseOverlaysAtPoint(pt.x, pt.y, pt.w, pt.h);
        return;
      }

      if (state.tool === 'snapshot') {
        renderSnapshotMarquee(pt.x, pt.y, pt.w, pt.h);
        return;
      }

      var last = freePts[freePts.length - 1];
      var distPx = last ? Math.hypot((pt.x - last.x) * pt.w, (pt.y - last.y) * pt.h) : 999;
      if (distPx >= 0.8) {
        var dt = Math.max(1, pt.t - (last ? last.t : pt.t));
        var speed = distPx / dt;
        var angle = last ? Math.atan2((pt.y - last.y) * pt.h, (pt.x - last.x) * pt.w) : 0;
        var nibFactor = 0.65 + 0.55 * Math.abs(Math.sin(angle - Math.PI / 4));
        var targetW;
        // Use real hardware stylus pressure when drawing with a tablet pen!
        if (pt.pointerType === 'pen' && pt.pressure > 0 && pt.pressure !== 0.5) {
          var pressureFactor = Math.max(0.35, Math.min(1.65, pt.pressure * 1.85));
          targetW = nibFactor * pressureFactor;
        } else {
          var velFactor = Math.max(0.42, Math.min(1.38, 1.32 - speed * 0.48));
          targetW = nibFactor * velFactor;
        }
        var prevW = last ? (last.w || 1.0) : 1.0;
        var smoothW = prevW * 0.62 + targetW * 0.38;
        freePts.push({ x: pt.x, y: pt.y, t: pt.t, w: smoothW });
      }
      renderDraftPreview(buildDraftOverlay(pt.x, pt.y, pt.w, pt.h, pt.shift), pt.w, pt.h);
    });

    function clearIfNotDrawing() {
      if (!drawing) clearLivePreview();
    }
    drawLayer.addEventListener('pointerleave', clearIfNotDrawing);
    drawLayer.addEventListener('pointerout', function (e) {
      if (!drawing && (!e.relatedTarget || !drawLayer.contains(e.relatedTarget))) {
        clearLivePreview();
      }
    });
    document.addEventListener('mouseleave', clearIfNotDrawing);
    window.addEventListener('blur', clearIfNotDrawing);

    function finishPointerStroke(e, isCancel) {
      clearActivePenLock(e ? e.pointerId : undefined);
      if (!drawing) return;
      if (e && activePointerId !== null && e.pointerId !== activePointerId) return;

      drawing = false;
      state.isActivelyDrawing = false;
      if (e) { try { drawLayer.releasePointerCapture(e.pointerId); } catch (_) {} }
      activePointerId = null;
      var wasEraser = activeIsEraser;
      var wasHwEraser = tempHardwareEraser;
      activeIsEraser = false;
      tempHardwareEraser = false;

      if (wasEraser) {
        clearLivePreview();
        if (erasedAnyInStroke) {
          pushHistory();
          syncCurrentStateToTab();
        }
        if (!wasHwEraser && state.penTool.eraserAutoReturn && state.penTool.activeMode === 'eraser') {
          setPenMode(state.penTool.lastDrawMode || 'ballpoint');
        }
        return;
      }

      if (state.tool === 'snapshot') {
        clearLivePreview();
        if (isCancel || !e) return;
        var spt = getNormPt(e);
        var rx = Math.min(startNx, spt.x);
        var ry = Math.min(startNy, spt.y);
        var rw = Math.abs(spt.x - startNx);
        var rh = Math.abs(spt.y - startNy);
        if (rw < 0.01 || rh < 0.01) return;
        capturePageRegionSnapshot(rx, ry, rw, rh);
        return;
      }

      // Req 4: On pointercancel/lostpointercapture during pen writing, COMMIT collected freePts instead of losing the letter!
      var rectNow = drawLayer.getBoundingClientRect();
      var pt = (!isCancel && e)
        ? getNormPt(e)
        : (freePts.length ? {
            x: freePts[freePts.length - 1].x,
            y: freePts[freePts.length - 1].y,
            w: rectNow.width || 1,
            h: rectNow.height || 1,
            shift: false
          } : null);

      if (!pt || !freePts.length) {
        clearLivePreview();
        return;
      }
      if (isCancel && state.tool !== 'pen') {
        clearLivePreview();
        return;
      }

      // Append final lift point so short Korean strokes & closed loops ('ㅇ', 'ㅁ', dots) never lose tail points!
      var lastPt = freePts[freePts.length - 1];
      if (!isCancel && lastPt && Math.hypot((pt.x - lastPt.x) * pt.w, (pt.y - lastPt.y) * pt.h) >= 0.4) {
        freePts.push({ x: pt.x, y: pt.y, t: Date.now(), w: lastPt.w || 1.0 });
      }

      var draft = buildDraftOverlay(pt.x, pt.y, pt.w, pt.h, pt.shift);
      var movedPx = Math.hypot((pt.x - startNx) * pt.w, (pt.y - startNy) * pt.h);
      var isPenInk = (draft.type === 'pen');
      var isFree = (isPenInk || draft.mode === 'freehand' || draft.kind === 'freehand');
      // Never discard ink pen dots/short Korean strokes! Only filter tiny accidental clicks for shapes/non-pen tools.
      if (!isPenInk && ((!isFree && draft.mode !== 'smart' && movedPx < 5) || (isFree && freePts.length < 2 && movedPx < 1.5))) {
        clearLivePreview();
        return;
      }

      var pageDesc = state.pages[state.currentPageIdx];
      if (!pageDesc) {
        clearLivePreview();
        return;
      }
      pageDesc.overlays.push(draft);
      if (draft.type === 'highlight' || draft.type === 'pen') {
        state.selectedOverlayId = null;
      } else {
        state.selectedOverlayId = draft.id;
      }
      // Refresh ONLY overlays (zero PDF.js re-render -> zero screen flicker!) then clear live preview
      refreshOverlaysOnly();
      clearLivePreview();
      if (draft.type !== 'highlight' && draft.type !== 'pen') {
        updateInspector(null);
      }
      pushHistory();
    }

    drawLayer.addEventListener('pointerup', function (e) { finishPointerStroke(e, false); });
    window.addEventListener('pointerup', function (e) {
      if (drawing && activePointerId === e.pointerId) finishPointerStroke(e, false);
    });
    drawLayer.addEventListener('pointercancel', function (e) { finishPointerStroke(e, true); });
    drawLayer.addEventListener('lostpointercapture', function (e) {
      clearActivePenLock(e.pointerId);
      if (drawing && activePointerId === e.pointerId) {
        finishPointerStroke(e, true);
      }
    });
  }

  /* =========================================================================
   * 4C-2. LEAK-PROOF STYLUS LOCK & PALM-REJECTION ENGINE (1-FINGER ONLY)
   * ========================================================================= */
  var _lastStylusTouchTs = 0;
  var _abortOneFingerCallbacks = [];

  function registerOneFingerAborter(fn) {
    if (typeof fn === 'function') _abortOneFingerCallbacks.push(fn);
  }

  function abortAllFingerGestures() {
    for (var i = 0; i < _abortOneFingerCallbacks.length; i++) {
      try { _abortOneFingerCallbacks[i](); } catch (_) {}
    }
  }

  function clearActivePenLock(pointerId) {
    if (pointerId === undefined || state.penTool.activePenPointerId === pointerId) {
      state.penTool.activePenPointerId = null;
      state.penTool.activePenDownTs = 0;
    }
  }

  function resetPalmRejectionState() {
    state.penTool.activePenPointerId = null;
    state.penTool.activePenDownTs = 0;
    state.penTool.lastPenActivityTs = 0;
    _lastStylusTouchTs = 0;
  }

  function recordStylusTouchIfPresent(touchEvent) {
    if (!touchEvent || !touchEvent.touches) return false;
    for (var i = 0; i < touchEvent.touches.length; i++) {
      if (touchEvent.touches[i].touchType === 'stylus') {
        var now = Date.now();
        _lastStylusTouchTs = now;
        state.penTool.lastPenActivityTs = now;
        handleStylusDetected();
        abortAllFingerGestures();
        return true;
      }
    }
    return false;
  }

  function isStylusPointerEvent(e) {
    if (!e) return false;
    if (e.pointerType === 'pen') return true;
    if (e.pointerType === 'touch' && (Date.now() - _lastStylusTouchTs) < 120) return true;
    return false;
  }

  // Applies ONLY to 1-finger interactions (NEVER called for 2-finger pinch/pan/swipe!)
  function isPalmRejectionBlocked(e) {
    var now = Date.now();
    // Auto-expire stale pen lock (> 1.2s without active pen motion) so touch can NEVER permanently freeze!
    if (state.penTool.activePenPointerId !== null) {
      if ((now - (state.penTool.activePenDownTs || 0)) > 1200) {
        state.penTool.activePenPointerId = null;
        state.penTool.activePenDownTs = 0;
      } else {
        return true;
      }
    }
    // Brief 300ms cooldown right after actual pen-up (NOT triggered by passive hover)
    if ((now - (state.penTool.lastPenActivityTs || 0)) < 300) return true;
    // Reject only genuinely huge palm contacts (normal tablet fingertips are 30-55px!)
    if (e && (state.tool === 'pen' || state.tool === 'shape')) {
      if (typeof e.width === 'number' && typeof e.height === 'number') {
        if (e.width > 80 || e.height > 80) return true;
      }
    }
    return false;
  }

  function syncStylusOnlyUI() {
    var on = !!state.penTool.stylusOnly;
    var chk = $('propStylusOnly');
    if (chk) chk.checked = on;
    var badge = $('stylusStatusBadge');
    if (badge) {
      if (on && state.penTool.stylusDetected) {
        badge.textContent = '스타일러스 전용 (감지됨)';
      } else if (on) {
        badge.textContent = '스타일러스 전용 ON';
      } else if (state.penTool.stylusDetected) {
        badge.textContent = '스타일러스 감지됨';
      } else {
        badge.textContent = '스타일러스 지원';
      }
    }
  }

  function handleStylusDetected() {
    if (state.penTool.stylusDetected) return;
    state.penTool.stylusDetected = true;
    if (!state.penTool.userDisabledStylusOnly && !state.penTool.stylusOnly) {
      state.penTool.stylusOnly = true;
    }
    syncStylusOnlyUI();
  }

  /* =========================================================================
   * 4C-3. PEN PRESETS MANAGER (EDIT EXISTING + ADD NEW UP TO 10) & LEFT POPOVER
   * ========================================================================= */
  var PEN_PRESETS_STORAGE_KEY = 'pdf_ke_cool_pen_presets_v1';
  var PEN_PRESETS_MAX = 10;

  function createDefaultPenPresets() {
    return [
      { id: 'preset_def_1', name: '검정 볼펜', mode: 'ballpoint', hlMode: 'smart', color: '#111111', width: 2.0, opacity: 100 },
      { id: 'preset_def_2', name: '빨강 볼펜', mode: 'ballpoint', hlMode: 'smart', color: '#e5484d', width: 2.0, opacity: 100 },
      { id: 'preset_def_3', name: '네이비 만년필', mode: 'fountain', hlMode: 'smart', color: '#051766', width: 2.8, opacity: 100 },
      { id: 'preset_def_4', name: '노랑 형광펜', mode: 'highlighter', hlMode: 'smart', color: '#fff033', width: 16.0, opacity: 42 }
    ];
  }

  function findPenPresetById(presetId) {
    if (!presetId) return null;
    for (var i = 0; i < state.penPresets.length; i++) {
      if (state.penPresets[i].id === presetId) return state.penPresets[i];
    }
    return null;
  }

  var ACTIVE_PEN_PRESET_KEY = 'pdf_ke_cool_active_pen_preset_v1';

  function syncPenToolParamsFromPreset(preset) {
    if (!preset) return;
    try { localStorage.setItem(ACTIVE_PEN_PRESET_KEY, preset.id); } catch (_) {}
    state.penTool.activePresetId = preset.id;
    if (preset.mode === 'highlighter') {
      state.hlTool.mode = preset.hlMode || 'smart';
      state.hlTool.color = preset.color || '#fff033';
      state.hlTool.width = Number(preset.width) || 16.0;
      state.hlTool.opacity = Number(preset.opacity) || 42;
      state.penTool.activeMode = 'highlighter';
      state.penTool.lastDrawMode = 'highlighter';
    } else {
      var st = (preset.mode === 'fountain' || preset.mode === 'pencil') ? preset.mode : 'ballpoint';
      state.penTool.style = st;
      state.penTool.activeMode = st;
      state.penTool.lastDrawMode = st;
      state.penTool.color = preset.color || '#111111';
      state.penTool.width = Math.max(0.1, Number(preset.width) || 2.5);
      state.penTool.opacity = Number(preset.opacity) || 100;
    }
    var nameInp = $('penPresetNameInput');
    if (nameInp) nameInp.value = preset.name || '';
  }

  function loadPenPresets() {
    var list = null;
    var savedActiveId = null;
    try {
      var raw = localStorage.getItem(PEN_PRESETS_STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          list = parsed.slice(0, PEN_PRESETS_MAX);
        }
      }
      savedActiveId = localStorage.getItem(ACTIVE_PEN_PRESET_KEY);
    } catch (_) {}
    state.penPresets = list || createDefaultPenPresets();
    var initialPreset = findPenPresetById(savedActiveId) || findPenPresetById(state.penTool.activePresetId) || state.penPresets[0];
    // Req 4: Immediately sync actual penTool / hlTool parameters with the active preset so 1st stroke matches 100%!
    if (initialPreset) {
      syncPenToolParamsFromPreset(initialPreset);
    }
    renderPenPresetsUI();
    updatePenRailColorDot();
  }

  function persistPenPresets() {
    try {
      localStorage.setItem(PEN_PRESETS_STORAGE_KEY, JSON.stringify(state.penPresets.slice(0, PEN_PRESETS_MAX)));
    } catch (_) {}
    markPrefsChangedAndScheduleSync();
  }

  function getPresetModeLabel(mode, hlMode) {
    if (mode === 'ballpoint') return '볼펜';
    if (mode === 'fountain') return '만년필';
    if (mode === 'pencil') return '연필';
    if (mode === 'highlighter') {
      var sub = (hlMode === 'line') ? '직선' : ((hlMode === 'freehand') ? '자유' : '스마트');
      return '형광펜(' + sub + ')';
    }
    return '펜';
  }

  function getPresetIconSvg(mode) {
    if (mode === 'fountain') {
      return '<svg viewBox="0 0 24 24"><path d="M12 19l7-7 3 3-7 7-3-3z"/><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"/><path d="M2 2l7.586 7.586"/></svg>';
    }
    if (mode === 'pencil') {
      return '<svg viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>';
    }
    if (mode === 'highlighter') {
      return '<svg viewBox="0 0 24 24"><path d="M9 11l-6 6v3h9l3-3"/><path d="M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/></svg>';
    }
    return '<svg viewBox="0 0 24 24"><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg>';
  }

  function updatePenRailColorDot() {
    var dot = $('penRailColorDot');
    if (!dot) return;
    if (state.penTool.activeMode === 'eraser') {
      dot.style.background = '#e5484d';
    } else if (state.penTool.activeMode === 'highlighter') {
      dot.style.background = state.hlTool.color || '#fff033';
    } else {
      dot.style.background = state.penTool.color || '#111111';
    }
  }

  function applyPenPreset(preset, keepPopoverClosed) {
    if (!preset) return;
    if (state.organizerActive) closeInlineOrganizer(false);
    if (state.dualView.active && state.dualView.organizerActive) toggleDualOrganizer(false);

    state.penTool.activePresetId = preset.id;
    if (preset.mode === 'highlighter') {
      state.hlTool.mode = preset.hlMode || 'smart';
      state.hlTool.color = preset.color || '#fff033';
      state.hlTool.width = Number(preset.width) || 16.0;
      state.hlTool.opacity = Number(preset.opacity) || 42;
      state.penTool.activeMode = 'highlighter';
      state.penTool.lastDrawMode = 'highlighter';
    } else {
      var st = (preset.mode === 'fountain' || preset.mode === 'pencil') ? preset.mode : 'ballpoint';
      state.penTool.style = st;
      state.penTool.activeMode = st;
      state.penTool.lastDrawMode = st;
      state.penTool.color = preset.color || '#111111';
      state.penTool.width = Math.max(0.1, Number(preset.width) || 2.5);
      state.penTool.opacity = Number(preset.opacity) || 100;
    }

    var nameInp = $('penPresetNameInput');
    if (nameInp) nameInp.value = preset.name || '';

    try { localStorage.setItem(ACTIVE_PEN_PRESET_KEY, preset.id); } catch (_) {}
    setTool('pen');
    updatePenRailColorDot();
    renderPenPresetsUI();
    markPrefsChangedAndScheduleSync();
    if (keepPopoverClosed !== false) closePenPresetPopover();
  }

  function buildPresetDataFromCurrent(customName) {
    var mode = state.penTool.activeMode || 'ballpoint';
    var isHl = (mode === 'highlighter');
    var color = isHl ? state.hlTool.color : state.penTool.color;
    var width = isHl ? state.hlTool.width : state.penTool.width;
    var opacity = isHl ? state.hlTool.opacity : state.penTool.opacity;
    var hlMode = isHl ? (state.hlTool.mode || 'smart') : 'smart';
    var autoName = getPresetModeLabel(mode, hlMode) + ' ' + Number(width).toFixed(1) + 'pt';
    return {
      name: (customName || '').trim() || autoName,
      mode: mode,
      hlMode: hlMode,
      color: color,
      width: Math.round(Number(width) * 10) / 10,
      opacity: Number(opacity)
    };
  }

  function updateSelectedPenPreset() {
    if (state.penTool.activeMode === 'eraser') {
      return toast('지우개는 프리셋으로 저장할 수 없습니다.', 'warn');
    }
    var target = findPenPresetById(state.penTool.activePresetId);
    if (!target) {
      return toast('수정할 펜 프리셋을 아래 목록에서 먼저 선택해 주세요.', 'warn');
    }
    var inp = $('penPresetNameInput');
    var data = buildPresetDataFromCurrent(inp ? inp.value : target.name);
    target.name = data.name;
    target.mode = data.mode;
    target.hlMode = data.hlMode;
    target.color = data.color;
    target.width = data.width;
    target.opacity = data.opacity;

    if (inp) inp.value = target.name;
    persistPenPresets();
    renderPenPresetsUI();
    updatePenRailColorDot();
    // Brief visual confirmation on button itself (no noisy toast)
    var uBtn = $('btnUpdatePenPreset');
    if (uBtn) {
      uBtn.textContent = '저장됨 ✓';
      setTimeout(function () { if ($('btnUpdatePenPreset')) $('btnUpdatePenPreset').textContent = '수정 저장'; }, 1100);
    }
  }

  function saveCurrentPenAsPreset() {
    if (state.penTool.activeMode === 'eraser') {
      return toast('지우개는 프리셋으로 저장할 수 없습니다.', 'warn');
    }
    if (state.penPresets.length >= PEN_PRESETS_MAX) {
      return toast('펜 프리셋은 최대 ' + PEN_PRESETS_MAX + '개까지 저장할 수 있습니다.', 'warn');
    }
    var inp = $('penPresetNameInput');
    var existing = findPenPresetById(state.penTool.activePresetId);
    // If input still holds the active preset's exact name, auto-name the new preset so duplicates don't confuse
    var rawName = inp ? inp.value.trim() : '';
    if (existing && rawName === existing.name) rawName = '';
    var data = buildPresetDataFromCurrent(rawName);
    var preset = Object.assign({ id: uid() }, data);

    state.penPresets.push(preset);
    state.penTool.activePresetId = preset.id;
    if (inp) inp.value = preset.name;
    persistPenPresets();
    renderPenPresetsUI();
    updatePenRailColorDot();
  }

  function deletePenPreset(presetId) {
    state.penPresets = state.penPresets.filter(function (p) { return p.id !== presetId; });
    if (state.penTool.activePresetId === presetId) {
      state.penTool.activePresetId = null;
      if ($('penPresetNameInput')) $('penPresetNameInput').value = '';
    }
    persistPenPresets();
    renderPenPresetsUI();
  }

  var _penPresetSortables = { mgr: null, pop: null, dock: null };

  function attachPenPresetSortable(containerEl, key) {
    if (_penPresetSortables[key]) {
      try { _penPresetSortables[key].destroy(); } catch (_) {}
      _penPresetSortables[key] = null;
    }
    if (!containerEl || typeof Sortable === 'undefined') return;
    _penPresetSortables[key] = new Sortable(containerEl, {
      draggable: '.pen-preset-sortable-item',
      animation: 150,
      delay: 220,
      delayOnTouchOnly: true,
      touchStartThreshold: 5,
      ghostClass: 'pen-sort-ghost',
      chosenClass: 'pen-sort-chosen',
      onUpdate: function () {
        var nodes = containerEl.querySelectorAll('.pen-preset-sortable-item');
        var newOrderIds = [];
        for (var i = 0; i < nodes.length; i++) {
          if (nodes[i].dataset.presetId) newOrderIds.push(nodes[i].dataset.presetId);
        }
        if (newOrderIds.length !== state.penPresets.length) return;
        var map = {};
        state.penPresets.forEach(function (p) { map[p.id] = p; });
        var reordered = newOrderIds.map(function (id) { return map[id]; }).filter(Boolean);
        if (reordered.length === state.penPresets.length) {
          state.penPresets = reordered;
          persistPenPresets();
          renderPenPresetsUI();
        }
      }
    });
  }

  function renderPenPresetsUI() {
    var countBadge = $('penPresetCountBadge');
    var updateBtn = $('btnUpdatePenPreset');
    var saveBtn = $('btnSavePenPreset');
    var mgrList = $('penPresetMgrList');
    var pop = $('penPresetPopover');

    var activePreset = findPenPresetById(state.penTool.activePresetId);
    var canUpdate = !!(activePreset && state.penTool.activeMode !== 'eraser');

    if (countBadge) countBadge.textContent = state.penPresets.length + ' / ' + PEN_PRESETS_MAX;
    if (updateBtn) {
      updateBtn.disabled = !canUpdate;
      updateBtn.classList.toggle('btn-primary', canUpdate);
      updateBtn.classList.toggle('btn-surface', !canUpdate);
    }
    if (saveBtn) {
      saveBtn.disabled = (state.penPresets.length >= PEN_PRESETS_MAX || state.penTool.activeMode === 'eraser');
      saveBtn.classList.toggle('btn-primary', !canUpdate);
      saveBtn.classList.toggle('btn-surface', canUpdate);
    }

    // 1. Right Inspector Preset Manager List
    if (mgrList) {
      mgrList.innerHTML = '';
      if (!state.penPresets.length) {
        mgrList.innerHTML = '<div style="font-size:11px; color:var(--text-muted); text-align:center; padding:8px;">저장된 펜 프리셋이 없습니다.</div>';
      } else {
        state.penPresets.forEach(function (pr) {
          var isAct = (state.penTool.activePresetId === pr.id && state.penTool.activeMode !== 'eraser');
          var row = document.createElement('div');
          row.className = 'preset-mgr-item pen-preset-sortable-item' + (isAct ? ' active' : '');
          row.dataset.presetId = pr.id;
          var subTxt = getPresetModeLabel(pr.mode, pr.hlMode) + ' · ' + Number(pr.width).toFixed(1) + 'pt · ' + pr.opacity + '%';
          row.innerHTML =
            '<span class="preset-mgr-drag" title="드래그하여 순서 변경">⋮⋮</span>' +
            '<span class="preset-mgr-dot" style="background:' + escapeHtml(pr.color) + ';"></span>' +
            '<div class="preset-mgr-info">' +
              '<span class="preset-mgr-name">' + escapeHtml(pr.name) + '</span>' +
              '<span class="preset-mgr-sub">' + escapeHtml(subTxt) + '</span>' +
            '</div>' +
            '<button type="button" class="thumb-mini-btn del" title="삭제">×</button>';

          row.onclick = function (e) {
            if (e.target.closest('.del')) return;
            applyPenPreset(pr, true);
          };
          row.querySelector('.del').onclick = function (e) {
            e.stopPropagation();
            deletePenPreset(pr.id);
          };
          mgrList.appendChild(row);
        });
      }
    }

    // 2. Left Rail Minimal Vertical Popover (With Pin / Unpin Toggle at Top)
    if (pop) {
      var isPinned = !!state.penTool.presetPopoverPinned;
      pop.classList.toggle('pinned', isPinned);
      pop.innerHTML = '';

      var pinBtn = document.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = 'preset-pop-pin' + (isPinned ? ' active' : '');
      pinBtn.setAttribute('data-tooltip', isPinned ? '프리셋 창 고정 해제' : '프리셋 창 화면에 고정');
      pinBtn.setAttribute('data-tooltip-pos', 'right');
      pinBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16h14v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>';
      pinBtn.onclick = function (e) {
        e.stopPropagation();
        hideGlobalTooltip();
        togglePinPenPresetPopover();
      };
      pop.appendChild(pinBtn);

      var pinSep = document.createElement('div');
      pinSep.className = 'preset-pop-sep';
      pop.appendChild(pinSep);
      state.penPresets.forEach(function (pr) {
        var isAct = (state.tool === 'pen' && state.penTool.activePresetId === pr.id && state.penTool.activeMode !== 'eraser');
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'preset-pop-btn' + (isAct ? ' active' : '');
        btn.dataset.presetId = pr.id;
        var tipText = pr.name + ' (' + getPresetModeLabel(pr.mode, pr.hlMode) + ' · ' + Number(pr.width).toFixed(1) + 'pt)';
        btn.setAttribute('data-tooltip', tipText);
        btn.setAttribute('data-tooltip-pos', 'right');
        var shortTag = (pr.mode === 'highlighter' && pr.hlMode === 'smart') ? '스마트' : (Number(pr.width).toFixed(1));
        btn.innerHTML =
          '<span class="preset-pop-icon">' + getPresetIconSvg(pr.mode) + '</span>' +
          '<span class="preset-pop-swatch-bar" style="background:' + escapeHtml(pr.color) + ';"></span>' +
          '<span class="preset-pop-meta">' + escapeHtml(shortTag) + '</span>';
        btn.onclick = function (e) {
          e.stopPropagation();
          hideGlobalTooltip();
          applyPenPreset(pr, true);
        };
        pop.appendChild(btn);
      });

      var sep = document.createElement('div');
      sep.className = 'preset-pop-sep';
      pop.appendChild(sep);

      // Quick Eraser Button inside Vertical Popover
      var erBtn = document.createElement('button');
      erBtn.type = 'button';
      erBtn.className = 'preset-pop-btn' + (state.tool === 'pen' && state.penTool.activeMode === 'eraser' ? ' active' : '');
      erBtn.setAttribute('data-tooltip', '지우개 (E)');
      erBtn.setAttribute('data-tooltip-pos', 'right');
      erBtn.innerHTML =
        '<span class="preset-pop-icon"><svg viewBox="0 0 24 24"><path d="M20 20H7L3 16c-.6-.6-.6-1.5 0-2.1l9.9-9.9c.6-.6 1.5-.6 2.1 0l6 6c.6.6.6 1.5 0 2.1L13.1 20"/></svg></span>' +
        '<span class="preset-pop-meta">지우개</span>';
      erBtn.onclick = function (e) {
        e.stopPropagation();
        hideGlobalTooltip();
        if (state.organizerActive) closeInlineOrganizer(false);
        if (state.dualView.active && state.dualView.organizerActive) toggleDualOrganizer(false);
        setTool('pen');
        setPenMode('eraser');
        closePenPresetPopover();
      };
      pop.appendChild(erBtn);

      // Quick '+' Open Right Panel to Configure / Add / Edit Pen Preset
      var addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'preset-pop-btn';
      addBtn.style.minHeight = '32px';
      addBtn.setAttribute('data-tooltip', '우측 펜 설정 열기');
      addBtn.setAttribute('data-tooltip-pos', 'right');
      addBtn.innerHTML =
        '<span class="preset-pop-icon"><svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></span>';
      addBtn.onclick = function (e) {
        e.stopPropagation();
        hideGlobalTooltip();
        closePenPresetPopover();
        if (state.organizerActive) closeInlineOrganizer(false);
        if (state.dualView.active && state.dualView.organizerActive) toggleDualOrganizer(false);
        setTool('pen');
        $('rightPanel').classList.remove('collapsed');
      };
      pop.appendChild(addBtn);
    }

    // 3. Req 1: Left Tool-Rail Bottom Dock (Shown ONLY in Write Mode — Zero PDF Canvas Overlap!)
    var dock = $('railPenDock');
    if (dock) {
      dock.innerHTML = '';
      state.penPresets.forEach(function (pr) {
        var isActD = (state.tool === 'pen' && state.penTool.activePresetId === pr.id && state.penTool.activeMode !== 'eraser');
        var dBtn = document.createElement('button');
        dBtn.type = 'button';
        dBtn.className = 'preset-pop-btn' + (isActD ? ' active' : '');
        dBtn.dataset.presetId = pr.id;
        var tipTextD = pr.name + ' (' + getPresetModeLabel(pr.mode, pr.hlMode) + ' · ' + Number(pr.width).toFixed(1) + 'pt)';
        dBtn.setAttribute('data-tooltip', tipTextD);
        dBtn.setAttribute('data-tooltip-pos', 'right');
        var shortTagD = (pr.mode === 'highlighter' && pr.hlMode === 'smart') ? '스마트' : (Number(pr.width).toFixed(1));
        dBtn.innerHTML =
          '<span class="preset-pop-icon">' + getPresetIconSvg(pr.mode) + '</span>' +
          '<span class="preset-pop-swatch-bar" style="background:' + escapeHtml(pr.color) + ';"></span>' +
          '<span class="preset-pop-meta">' + escapeHtml(shortTagD) + '</span>';
        dBtn.onclick = function (e) {
          e.stopPropagation();
          hideGlobalTooltip();
          applyPenPreset(pr, true);
        };
        dock.appendChild(dBtn);
      });

      var dSep = document.createElement('div');
      dSep.className = 'preset-pop-sep';
      dock.appendChild(dSep);

      var dErBtn = document.createElement('button');
      dErBtn.type = 'button';
      dErBtn.className = 'preset-pop-btn' + (state.tool === 'pen' && state.penTool.activeMode === 'eraser' ? ' active' : '');
      dErBtn.setAttribute('data-tooltip', '지우개 (E)');
      dErBtn.setAttribute('data-tooltip-pos', 'right');
      dErBtn.innerHTML =
        '<span class="preset-pop-icon"><svg viewBox="0 0 24 24"><path d="M20 20H7L3 16c-.6-.6-.6-1.5 0-2.1l9.9-9.9c.6-.6 1.5-.6 2.1 0l6 6c.6.6.6 1.5 0 2.1L13.1 20"/></svg></span>' +
        '<span class="preset-pop-meta">지우개</span>';
      dErBtn.onclick = function (e) {
        e.stopPropagation();
        hideGlobalTooltip();
        if (state.organizerActive) closeInlineOrganizer(false);
        if (state.dualView.active && state.dualView.organizerActive) toggleDualOrganizer(false);
        setTool('pen');
        setPenMode('eraser');
      };
      dock.appendChild(dErBtn);

      var dAddBtn = document.createElement('button');
      dAddBtn.type = 'button';
      dAddBtn.className = 'preset-pop-btn';
      dAddBtn.style.minHeight = '30px';
      dAddBtn.setAttribute('data-tooltip', '펜 설정 / 프리셋 편집 열기');
      dAddBtn.setAttribute('data-tooltip-pos', 'right');
      dAddBtn.innerHTML =
        '<span class="preset-pop-icon"><svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></span>';
      dAddBtn.onclick = function (e) {
        e.stopPropagation();
        hideGlobalTooltip();
        if (state.fullscreenView) exitFullscreenView();
        if (state.organizerActive) closeInlineOrganizer(false);
        if (state.dualView.active && state.dualView.organizerActive) toggleDualOrganizer(false);
        setTool('pen');
        $('rightPanel').classList.remove('collapsed');
      };
      dock.appendChild(dAddBtn);
    }

    attachPenPresetSortable(mgrList, 'mgr');
  }

  function positionPenPresetPopover() {
    var pop = $('penPresetPopover');
    var anchor = $('btnToolPen');
    if (!pop || !anchor || pop.classList.contains('hidden')) return;

    var r = anchor.getBoundingClientRect();
    var leftPx = r.right + 8;
    // When pinned & left sidebar is open, dock at the viewport's left edge so it never covers thumbnails/TOC!
    if (state.penTool.presetPopoverPinned) {
      var lp = $('leftPanel');
      if (lp && !lp.classList.contains('collapsed')) {
        var lpRect = lp.getBoundingClientRect();
        if (lpRect.width > 20) leftPx = lpRect.right + 10;
      }
    }
    var popH = pop.offsetHeight || 280;
    var top = Math.max(58, Math.min(window.innerHeight - popH - 12, r.top - 12));
    pop.style.left = Math.round(leftPx) + 'px';
    pop.style.top = Math.round(top) + 'px';
  }

  function openPenPresetPopover() {
    // Req 1: Floating popover is ONLY for Edit Mode (Write Mode uses docked left rail; Read Mode hides both)
    if (state.wsMode !== 'edit') {
      closePenPresetPopover(true);
      renderPenPresetsUI();
      return;
    }
    var pop = $('penPresetPopover');
    var anchor = $('btnToolPen');
    if (!pop || !anchor) return;
    renderPenPresetsUI();
    pop.classList.remove('hidden');
    positionPenPresetPopover();
  }

  function closePenPresetPopover(force) {
    if (!force && state.penTool.presetPopoverPinned) return;
    var pop = $('penPresetPopover');
    if (pop) pop.classList.add('hidden');
  }

  function togglePenPresetPopover() {
    var pop = $('penPresetPopover');
    if (!pop) return;
    if (pop.classList.contains('hidden')) openPenPresetPopover();
    else closePenPresetPopover(true);
  }

  function togglePinPenPresetPopover() {
    state.penTool.presetPopoverPinned = !state.penTool.presetPopoverPinned;
    try { localStorage.setItem('pdf_ke_cool_pen_popover_pinned_v1', state.penTool.presetPopoverPinned ? '1' : '0'); } catch (_) {}
    markPrefsChangedAndScheduleSync();
    renderPenPresetsUI();
    if (state.penTool.presetPopoverPinned) {
      openPenPresetPopover();
    } else {
      positionPenPresetPopover();
    }
  }

  /* =========================================================================
   * 4C-4. ZERO-LAG GPU PINCH ZOOM + 2-FINGER PAN/SWIPE (PALM-EXEMPT) + 1-FINGER NAV
   * ========================================================================= */
  var _pinchHudTimer = null;
  function showPinchHud(pct) {
    var hud = $('pinchZoomHud');
    if (!hud) return;
    hud.textContent = Math.round(pct) + '%';
    hud.classList.remove('hidden');
    if (_pinchHudTimer) clearTimeout(_pinchHudTimer);
    _pinchHudTimer = setTimeout(function () { hud.classList.add('hidden'); }, 650);
  }

  function initTabletTouchGestures() {
    // 1. Block Safari/iPadOS whole-webpage gesture zoom completely
    ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (evName) {
      document.addEventListener(evName, function (e) {
        e.preventDefault();
      }, { passive: false });
    });

    // Global leak-proof pen lifecycle tracker (ONLY tracks actual pen-down contact, NEVER passive hover!)
    window.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'pen') {
        var now = Date.now();
        state.penTool.activePenPointerId = e.pointerId;
        state.penTool.activePenDownTs = now;
        state.penTool.lastPenActivityTs = now;
        handleStylusDetected();
        abortAllFingerGestures();
      }
    }, true);
    window.addEventListener('pointermove', function (e) {
      if (e.pointerType === 'pen') {
        if (!state.penTool.stylusDetected) handleStylusDetected();
        // ONLY refresh pen-active timestamp when stylus is actually touching glass (buttons > 0)!
        if (e.buttons > 0) {
          var now = Date.now();
          state.penTool.activePenPointerId = e.pointerId;
          state.penTool.activePenDownTs = now;
          state.penTool.lastPenActivityTs = now;
        } else if (state.penTool.activePenPointerId === e.pointerId) {
          // Hovering with buttons === 0 means pen already lifted -> clear immediately!
          clearActivePenLock(e.pointerId);
        }
      }
    }, true);
    // Unconditionally clear activePenPointerId on ANY matching pointerup/pointercancel (even if pointerType changed)
    window.addEventListener('pointerup', function (e) {
      if (state.penTool.activePenPointerId === e.pointerId) {
        clearActivePenLock(e.pointerId);
        state.penTool.lastPenActivityTs = Date.now();
      } else if (e.pointerType === 'pen') {
        clearActivePenLock();
        state.penTool.lastPenActivityTs = Date.now();
      }
    }, true);
    window.addEventListener('pointercancel', function (e) {
      if (state.penTool.activePenPointerId === e.pointerId || e.pointerType === 'pen') {
        clearActivePenLock();
      }
    }, true);
    window.addEventListener('blur', resetPalmRejectionState);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) resetPalmRejectionState();
    });
    document.addEventListener('touchstart', function (e) {
      recordStylusTouchIfPresent(e);
    }, { capture: true, passive: true });

    // 2. Main Viewport: 2-Finger Pinch/Pan/Swipe (ALWAYS allowed, excluded from palm rejection!) + 1-Finger Nav
    var vp = $('viewport');
    var vpTwo = {
      active: false, isPinching: false, rafId: 0,
      startDist: 0, startZoom: 1, ratio: 1,
      targetEl: null, originX: 0, originY: 0,
      startMidX: 0, startMidY: 0, lastMidX: 0, lastMidY: 0,
      panX: 0, panY: 0, startScrollL: 0, startScrollT: 0,
      startT: 0, atLeft: false, atRight: false, atTop: false, atBottom: false
    };
    var vpFinger = {
      active: false, pointerId: null, isManualScroll: false,
      sx: 0, sy: 0, lx: 0, ly: 0, dx: 0, dy: 0, startT: 0,
      atLeft: false, atRight: false, atTop: false, atBottom: false
    };
    var vpWheelPinch = {
      active: false, timer: null, startZoom: 1, ratio: 1,
      targetEl: null, originX: 0, originY: 0, startScrollL: 0, startScrollT: 0,
      anchorClientX: 0, anchorClientY: 0
    };

    function resetVpPinchVisual() {
      if (vpTwo.rafId) { cancelAnimationFrame(vpTwo.rafId); vpTwo.rafId = 0; }
      vp.classList.remove('pinching');
      if (vpTwo.targetEl) {
        vpTwo.targetEl.style.transform = '';
        vpTwo.targetEl.style.transformOrigin = '';
        vpTwo.targetEl.classList.remove('pinch-transforming');
      }
    }

    registerOneFingerAborter(function () {
      vpFinger.active = false;
      vpFinger.pointerId = null;
    });

    function isFingerAllowedToNavigate() {
      if (state.tool === 'select' || state.tool === 'hand' || state.tool === 'text') return true;
      if ((state.tool === 'pen' || state.tool === 'shape' || state.tool === 'snapshot') && state.penTool.stylusOnly) return true;
      return false;
    }

    // 2a. 1-Finger Scroll & Single-Page Swipe via Pointer Events (ONLY pointerType === 'touch')
    vp.addEventListener('pointerdown', function (e) {
      if (!state.pages.length || state.dualView.active || state.organizerActive) return;
      if (e.pointerType !== 'touch') return;
      if (isStylusPointerEvent(e) || isPalmRejectionBlocked(e)) return;
      if (!isFingerAllowedToNavigate()) return;
      if (vpTwo.active) return;

      // Second finger landed -> cancel 1-finger tracking cleanly
      if (vpFinger.active) {
        vpFinger.active = false;
        vpFinger.pointerId = null;
        return;
      }

      var onDrawLayer = !!(e.target && e.target.closest && e.target.closest('.draw-preview-layer.active'));
      vpFinger.active = true;
      vpFinger.pointerId = e.pointerId;
      vpFinger.isManualScroll = onDrawLayer;
      vpFinger.sx = e.clientX;
      vpFinger.sy = e.clientY;
      vpFinger.lx = e.clientX;
      vpFinger.ly = e.clientY;
      vpFinger.dx = 0;
      vpFinger.dy = 0;
      vpFinger.startT = Date.now();
      vpFinger.atLeft = (vp.scrollLeft <= 6);
      vpFinger.atRight = (vp.scrollLeft + vp.clientWidth >= vp.scrollWidth - 6);
      vpFinger.atTop = (vp.scrollTop <= 6);
      vpFinger.atBottom = (vp.scrollTop + vp.clientHeight >= vp.scrollHeight - 6);
    });

    vp.addEventListener('pointermove', function (e) {
      if (!vpFinger.active || e.pointerType !== 'touch' || e.pointerId !== vpFinger.pointerId) return;
      if (isPalmRejectionBlocked(e) || vpTwo.active) {
        vpFinger.active = false;
        vpFinger.pointerId = null;
        return;
      }
      var stepX = e.clientX - vpFinger.lx;
      var stepY = e.clientY - vpFinger.ly;
      vpFinger.lx = e.clientX;
      vpFinger.ly = e.clientY;
      vpFinger.dx = e.clientX - vpFinger.sx;
      vpFinger.dy = e.clientY - vpFinger.sy;

      if (vpFinger.isManualScroll) {
        vp.scrollLeft -= stepX;
        vp.scrollTop -= stepY;
      }
    });

    function tryFlipSinglePageBySwipe(dx, dy, elapsed, edges) {
      if (state.viewMode !== 'single' || !state.pages.length) return false;
      if (elapsed > 900) return false;
      var absX = Math.abs(dx);
      var absY = Math.abs(dy);

      if (absX > 48 && absX > absY * 1.15) {
        if (dx < -48 && edges.atRight && state.currentPageIdx < state.pages.length - 1) {
          state.currentPageIdx++;
          state.selectedOverlayId = null;
          vp.scrollTop = 0;
          renderCurrentPage({ scrollToPage: false });
          return true;
        }
        if (dx > 48 && edges.atLeft && state.currentPageIdx > 0) {
          state.currentPageIdx--;
          state.selectedOverlayId = null;
          vp.scrollTop = 0;
          renderCurrentPage({ scrollToPage: false });
          return true;
        }
        return false;
      }

      if (absY > 54 && absY > absX * 1.15) {
        if (dy < -54 && edges.atBottom && state.currentPageIdx < state.pages.length - 1) {
          state.currentPageIdx++;
          state.selectedOverlayId = null;
          vp.scrollTop = 0;
          renderCurrentPage({ scrollToPage: false });
          return true;
        }
        if (dy > 54 && edges.atTop && state.currentPageIdx > 0) {
          state.currentPageIdx--;
          state.selectedOverlayId = null;
          vp.scrollTop = 0;
          renderCurrentPage({ scrollToPage: false });
          return true;
        }
      }
      return false;
    }

    function finishVpFingerPointer(e) {
      if (!vpFinger.active || e.pointerType !== 'touch' || e.pointerId !== vpFinger.pointerId) return;
      var s = Object.assign({}, vpFinger);
      vpFinger.active = false;
      vpFinger.pointerId = null;
      if (vpTwo.active) return;
      tryFlipSinglePageBySwipe(s.dx, s.dy, Date.now() - s.startT, s);
    }
    vp.addEventListener('pointerup', finishVpFingerPointer);
    vp.addEventListener('pointercancel', finishVpFingerPointer);

    // 2b. 2-Finger Gestures (Pinch Zoom + 2-Finger Scroll/Pan + 2-Finger Page Flip)
    // EXCLUDED from palm rejection so 2-finger navigation ALWAYS works reliably!
    vp.addEventListener('touchstart', function (e) {
      if (!state.pages.length || state.dualView.active || state.organizerActive) return;
      if (e.touches.length !== 2) return;
      // Ignore only if one of the two touches is literally the stylus tip
      if (e.touches[0].touchType === 'stylus' || e.touches[1].touchType === 'stylus') return;

      e.preventDefault();
      vpFinger.active = false;
      vpFinger.pointerId = null;

      var t0 = e.touches[0], t1 = e.touches[1];
      var dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      if (dist < 10) return;

      var targetEl = (state.viewMode === 'single') ? $('singleStageHost') : $('multiPageHost');
      if (!targetEl) return;
      var tRect = targetEl.getBoundingClientRect();
      var midX = (t0.clientX + t1.clientX) / 2;
      var midY = (t0.clientY + t1.clientY) / 2;

      vpTwo.active = true;
      vpTwo.isPinching = false;
      vpTwo.startDist = dist;
      vpTwo.startZoom = state.zoom;
      vpTwo.ratio = 1;
      vpTwo.targetEl = targetEl;
      vpTwo.startMidX = midX;
      vpTwo.startMidY = midY;
      vpTwo.lastMidX = midX;
      vpTwo.lastMidY = midY;
      vpTwo.panX = 0;
      vpTwo.panY = 0;
      vpTwo.originX = midX - tRect.left;
      vpTwo.originY = midY - tRect.top;
      vpTwo.startScrollL = vp.scrollLeft;
      vpTwo.startScrollT = vp.scrollTop;
      vpTwo.startT = Date.now();
      vpTwo.atLeft = (vp.scrollLeft <= 6);
      vpTwo.atRight = (vp.scrollLeft + vp.clientWidth >= vp.scrollWidth - 6);
      vpTwo.atTop = (vp.scrollTop <= 6);
      vpTwo.atBottom = (vp.scrollTop + vp.clientHeight >= vp.scrollHeight - 6);
      vp.classList.add('pinching');
    }, { passive: false });

    vp.addEventListener('touchmove', function (e) {
      if (!vpTwo.active || e.touches.length !== 2) return;
      e.preventDefault();
      var t0 = e.touches[0], t1 = e.touches[1];
      var dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      var midX = (t0.clientX + t1.clientX) / 2;
      var midY = (t0.clientY + t1.clientY) / 2;
      var rawRatio = dist / Math.max(10, vpTwo.startDist);

      // Engage GPU Pinch Zoom once finger distance changes > 7%
      if (!vpTwo.isPinching && Math.abs(rawRatio - 1) > 0.07) {
        vpTwo.isPinching = true;
        vpTwo.startDist = dist;
        vpTwo.startMidX = midX;
        vpTwo.startMidY = midY;
        vpTwo.startScrollL = vp.scrollLeft;
        vpTwo.startScrollT = vp.scrollTop;
        var tRect = vpTwo.targetEl.getBoundingClientRect();
        vpTwo.originX = midX - tRect.left;
        vpTwo.originY = midY - tRect.top;
        vpTwo.targetEl.classList.add('pinch-transforming');
        vpTwo.targetEl.style.transformOrigin = vpTwo.originX.toFixed(1) + 'px ' + vpTwo.originY.toFixed(1) + 'px';
        showPinchHud(vpTwo.startZoom * 100);
        return;
      }

      if (vpTwo.isPinching) {
        var minR = 0.3 / Math.max(0.1, vpTwo.startZoom);
        var maxR = 3.0 / Math.max(0.1, vpTwo.startZoom);
        vpTwo.ratio = Math.max(minR, Math.min(maxR, dist / Math.max(10, vpTwo.startDist)));
        vpTwo.panX = midX - vpTwo.startMidX;
        vpTwo.panY = midY - vpTwo.startMidY;

        if (!vpTwo.rafId) {
          vpTwo.rafId = requestAnimationFrame(function () {
            vpTwo.rafId = 0;
            if (!vpTwo.active || !vpTwo.isPinching || !vpTwo.targetEl) return;
            vpTwo.targetEl.style.transform =
              'translate3d(' + vpTwo.panX.toFixed(1) + 'px, ' + vpTwo.panY.toFixed(1) + 'px, 0) scale(' + vpTwo.ratio.toFixed(4) + ')';
            showPinchHud(vpTwo.startZoom * vpTwo.ratio * 100);
          });
        }
      } else {
        // Pure 2-Finger Scroll / Pan (works even while Stylus-Only Pen tool is active!)
        vp.scrollLeft -= (midX - vpTwo.lastMidX);
        vp.scrollTop -= (midY - vpTwo.lastMidY);
        vpTwo.panX = midX - vpTwo.startMidX;
        vpTwo.panY = midY - vpTwo.startMidY;
      }

      vpTwo.lastMidX = midX;
      vpTwo.lastMidY = midY;
    }, { passive: false });

    function endVpTwoTouch(e) {
      if (!vpTwo.active || (e.touches && e.touches.length >= 2)) return;
      var wasPinching = vpTwo.isPinching;
      var finalRatio = vpTwo.ratio;
      var finalStartZoom = vpTwo.startZoom;
      var finalPanX = vpTwo.panX;
      var finalPanY = vpTwo.panY;
      var elapsed = Date.now() - vpTwo.startT;
      var edges = { atLeft: vpTwo.atLeft, atRight: vpTwo.atRight, atTop: vpTwo.atTop, atBottom: vpTwo.atBottom };
      var vpRect = vp.getBoundingClientRect();
      var focalVpX = vpTwo.startMidX - vpRect.left;
      var focalVpY = vpTwo.startMidY - vpRect.top;
      var contentX = vpTwo.startScrollL + focalVpX;
      var contentY = vpTwo.startScrollT + focalVpY;

      vpTwo.active = false;
      vpTwo.isPinching = false;
      resetVpPinchVisual();

      if (wasPinching) {
        var nextZoom = Math.max(0.3, Math.min(3.0, Math.round(finalStartZoom * finalRatio * 100) / 100));
        if (Math.abs(nextZoom - state.zoom) >= 0.02) {
          var actualRatio = nextZoom / Math.max(0.1, state.zoom);
          state.zoomMode = 'manual';
          state.zoom = nextZoom;
          persistZoomPref();
          syncZoomSelectUI();
          renderCurrentPage({ scrollToPage: false }).then(function () {
            vp.scrollLeft = Math.max(0, Math.round(contentX * actualRatio - focalVpX - finalPanX));
            vp.scrollTop = Math.max(0, Math.round(contentY * actualRatio - focalVpY - finalPanY));
          });
        }
      } else {
        // 2-Finger Swipe Page Flip in Single-Page Mode!
        tryFlipSinglePageBySwipe(finalPanX, finalPanY, elapsed, edges);
      }
    }
    vp.addEventListener('touchend', endVpTwoTouch, { passive: true });
    vp.addEventListener('touchcancel', endVpTwoTouch, { passive: true });

    // 2c. Trackpad / Ctrl+Wheel Pinch Zoom -> Pure GPU Transform while zooming, Single Render on idle!
    vp.addEventListener('wheel', function (e) {
      if (!state.pages.length || state.dualView.active || state.organizerActive) return;
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();

      var targetEl = (state.viewMode === 'single') ? $('singleStageHost') : $('multiPageHost');
      if (!targetEl) return;

      if (!vpWheelPinch.active) {
        var tRect = targetEl.getBoundingClientRect();
        vpWheelPinch.active = true;
        vpWheelPinch.startZoom = state.zoom;
        vpWheelPinch.ratio = 1;
        vpWheelPinch.targetEl = targetEl;
        vpWheelPinch.originX = e.clientX - tRect.left;
        vpWheelPinch.originY = e.clientY - tRect.top;
        vpWheelPinch.anchorClientX = e.clientX;
        vpWheelPinch.anchorClientY = e.clientY;
        vpWheelPinch.startScrollL = vp.scrollLeft;
        vpWheelPinch.startScrollT = vp.scrollTop;
        targetEl.classList.add('pinch-transforming');
        targetEl.style.transformOrigin = vpWheelPinch.originX.toFixed(1) + 'px ' + vpWheelPinch.originY.toFixed(1) + 'px';
      }

      var zoomStep = Math.exp(-e.deltaY * 0.0045);
      var minR = 0.3 / Math.max(0.1, vpWheelPinch.startZoom);
      var maxR = 3.0 / Math.max(0.1, vpWheelPinch.startZoom);
      vpWheelPinch.ratio = Math.max(minR, Math.min(maxR, vpWheelPinch.ratio * zoomStep));
      targetEl.style.transform = 'scale(' + vpWheelPinch.ratio.toFixed(4) + ')';
      showPinchHud(vpWheelPinch.startZoom * vpWheelPinch.ratio * 100);

      if (vpWheelPinch.timer) clearTimeout(vpWheelPinch.timer);
      vpWheelPinch.timer = setTimeout(function () {
        vpWheelPinch.timer = null;
        if (!vpWheelPinch.active) return;
        var nextZoom = Math.max(0.3, Math.min(3.0, Math.round(vpWheelPinch.startZoom * vpWheelPinch.ratio * 100) / 100));
        var vpRect = vp.getBoundingClientRect();
        var focalVpX = vpWheelPinch.anchorClientX - vpRect.left;
        var focalVpY = vpWheelPinch.anchorClientY - vpRect.top;
        var contentX = vpWheelPinch.startScrollL + focalVpX;
        var contentY = vpWheelPinch.startScrollT + focalVpY;
        var prevZoom = state.zoom;

        vpWheelPinch.active = false;
        if (vpWheelPinch.targetEl) {
          vpWheelPinch.targetEl.style.transform = '';
          vpWheelPinch.targetEl.style.transformOrigin = '';
          vpWheelPinch.targetEl.classList.remove('pinch-transforming');
        }

        if (Math.abs(nextZoom - prevZoom) >= 0.02) {
          var actualRatio = nextZoom / Math.max(0.1, prevZoom);
          state.zoomMode = 'manual';
          state.zoom = nextZoom;
          persistZoomPref();
          syncZoomSelectUI();
          renderCurrentPage({ scrollToPage: false }).then(function () {
            vp.scrollLeft = Math.max(0, Math.round(contentX * actualRatio - focalVpX));
            vp.scrollTop = Math.max(0, Math.round(contentY * actualRatio - focalVpY));
          });
        }
      }, 200);
    }, { passive: false });

    // 3. Dual View: 2-Finger Pinch/Pan (PALM-EXEMPT!) + 1-Finger Scroll
    ['left', 'right'].forEach(function (side) {
      var dom = getDualPaneDom(side);
      var sc = dom.scrollEl;
      if (!sc) return;
      var dTwo = { active: false, isPinching: false, rafId: 0, startDist: 0, startZoom: 1, ratio: 1, startMidX: 0, startMidY: 0, lastMidX: 0, lastMidY: 0, panX: 0, panY: 0 };
      var dFinger = { active: false, pointerId: null, lx: 0, ly: 0 };

      function resetDualPinchVisual() {
        if (dTwo.rafId) { cancelAnimationFrame(dTwo.rafId); dTwo.rafId = 0; }
        sc.classList.remove('pinching');
        if (dom.pagesCol) {
          dom.pagesCol.style.transform = '';
          dom.pagesCol.style.transformOrigin = '';
          dom.pagesCol.classList.remove('pinch-transforming');
        }
      }

      registerOneFingerAborter(function () {
        dFinger.active = false;
        dFinger.pointerId = null;
      });

      // 1-Finger scroll over .dual-draw-layer ONLY via Pointer Events (pointerType === 'touch')
      sc.addEventListener('pointerdown', function (e) {
        if (!state.dualView.active || state.dualView.organizerActive) return;
        if (e.pointerType !== 'touch') return;
        if (isStylusPointerEvent(e) || isPalmRejectionBlocked(e)) return;
        if (!state.penTool.stylusOnly || (state.tool !== 'pen' && state.tool !== 'shape')) return;
        if (dTwo.active) return;
        var onDualDraw = !!(e.target && e.target.closest && e.target.closest('.dual-draw-layer.active'));
        if (!onDualDraw) return;
        dFinger.active = true;
        dFinger.pointerId = e.pointerId;
        dFinger.lx = e.clientX;
        dFinger.ly = e.clientY;
      });
      sc.addEventListener('pointermove', function (e) {
        if (!dFinger.active || e.pointerType !== 'touch' || e.pointerId !== dFinger.pointerId) return;
        if (isPalmRejectionBlocked(e) || dTwo.active) { dFinger.active = false; dFinger.pointerId = null; return; }
        sc.scrollLeft -= (e.clientX - dFinger.lx);
        sc.scrollTop -= (e.clientY - dFinger.ly);
        dFinger.lx = e.clientX;
        dFinger.ly = e.clientY;
      });
      function endDualFinger(e) {
        if (dFinger.active && e.pointerId === dFinger.pointerId) {
          dFinger.active = false;
          dFinger.pointerId = null;
        }
      }
      sc.addEventListener('pointerup', endDualFinger);
      sc.addEventListener('pointercancel', endDualFinger);

      // 2-Finger Pinch Zoom + 2-Finger Scroll on Dual Pane (PALM-EXEMPT!)
      sc.addEventListener('touchstart', function (e) {
        if (!state.dualView.active || state.dualView.organizerActive || e.touches.length !== 2) return;
        if (e.touches[0].touchType === 'stylus' || e.touches[1].touchType === 'stylus') return;
        e.preventDefault();
        dFinger.active = false;
        dFinger.pointerId = null;
        var t0 = e.touches[0], t1 = e.touches[1];
        var dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        if (dist < 10 || !dom.pagesCol) return;
        var midX = (t0.clientX + t1.clientX) / 2;
        var midY = (t0.clientY + t1.clientY) / 2;
        dTwo.active = true;
        dTwo.isPinching = false;
        dTwo.startDist = dist;
        dTwo.startZoom = state.dualView[side].zoom || 1.0;
        dTwo.ratio = 1;
        dTwo.startMidX = midX;
        dTwo.startMidY = midY;
        dTwo.lastMidX = midX;
        dTwo.lastMidY = midY;
        dTwo.panX = 0;
        dTwo.panY = 0;
        sc.classList.add('pinching');
      }, { passive: false });

      sc.addEventListener('touchmove', function (e) {
        if (!dTwo.active || e.touches.length !== 2) return;
        e.preventDefault();
        var t0 = e.touches[0], t1 = e.touches[1];
        var dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        var midX = (t0.clientX + t1.clientX) / 2;
        var midY = (t0.clientY + t1.clientY) / 2;
        var rawRatio = dist / Math.max(10, dTwo.startDist);

        if (!dTwo.isPinching && Math.abs(rawRatio - 1) > 0.07) {
          dTwo.isPinching = true;
          dTwo.startDist = dist;
          dTwo.startMidX = midX;
          dTwo.startMidY = midY;
          var cRect = dom.pagesCol.getBoundingClientRect();
          dom.pagesCol.classList.add('pinch-transforming');
          dom.pagesCol.style.transformOrigin = (midX - cRect.left).toFixed(1) + 'px ' + (midY - cRect.top).toFixed(1) + 'px';
          showPinchHud(dTwo.startZoom * 100);
          return;
        }

        if (dTwo.isPinching) {
          var minR = 0.3 / Math.max(0.1, dTwo.startZoom);
          var maxR = 3.0 / Math.max(0.1, dTwo.startZoom);
          dTwo.ratio = Math.max(minR, Math.min(maxR, dist / Math.max(10, dTwo.startDist)));
          dTwo.panX = midX - dTwo.startMidX;
          dTwo.panY = midY - dTwo.startMidY;
          if (!dTwo.rafId) {
            dTwo.rafId = requestAnimationFrame(function () {
              dTwo.rafId = 0;
              if (!dTwo.active || !dTwo.isPinching || !dom.pagesCol) return;
              dom.pagesCol.style.transform =
                'translate3d(' + dTwo.panX.toFixed(1) + 'px, ' + dTwo.panY.toFixed(1) + 'px, 0) scale(' + dTwo.ratio.toFixed(4) + ')';
              showPinchHud(dTwo.startZoom * dTwo.ratio * 100);
            });
          }
        } else {
          sc.scrollLeft -= (midX - dTwo.lastMidX);
          sc.scrollTop -= (midY - dTwo.lastMidY);
        }
        dTwo.lastMidX = midX;
        dTwo.lastMidY = midY;
      }, { passive: false });

      function endDualPinchTouch(e) {
        if (!dTwo.active || (e.touches && e.touches.length >= 2)) return;
        var wasPinching = dTwo.isPinching;
        var nextZ = Math.max(0.3, Math.min(3.0, Math.round(dTwo.startZoom * dTwo.ratio * 100) / 100));
        dTwo.active = false;
        dTwo.isPinching = false;
        resetDualPinchVisual();
        if (wasPinching) {
          var p = state.dualView[side];
          if (Math.abs(nextZ - p.zoom) >= 0.02) {
            p.zoomMode = 'manual';
            p.zoom = nextZ;
            rebuildDualPane(side, true);
          }
        }
      }
      sc.addEventListener('touchend', endDualPinchTouch, { passive: true });
      sc.addEventListener('touchcancel', endDualPinchTouch, { passive: true });
    });

    // 4. Inline Organizer Touch Pinch Zoom (Pure GPU Transform -> Single Grid Layout Update on touchend!)
    var orgWs = $('organizerWorkspace');
    if (orgWs) {
      var oPinch = { active: false, startDist: 0, startZoom: 1, ratio: 1 };
      orgWs.addEventListener('touchstart', function (e) {
        if (!state.organizerActive || e.touches.length !== 2) return;
        e.preventDefault();
        var grid = $('organizerGrid');
        if (!grid) return;
        var dist = Math.hypot(e.touches[1].clientX - e.touches[0].clientX, e.touches[1].clientY - e.touches[0].clientY);
        if (dist < 12) return;
        var gRect = grid.getBoundingClientRect();
        var midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        var midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        oPinch.active = true;
        oPinch.startDist = dist;
        oPinch.startZoom = state.orgZoom || 1.0;
        oPinch.ratio = 1;
        grid.classList.add('pinch-transforming');
        grid.style.transformOrigin = (midX - gRect.left).toFixed(1) + 'px ' + (midY - gRect.top).toFixed(1) + 'px';
        showPinchHud(oPinch.startZoom * 100);
      }, { passive: false });

      orgWs.addEventListener('touchmove', function (e) {
        if (!oPinch.active || e.touches.length !== 2) return;
        e.preventDefault();
        var grid = $('organizerGrid');
        var dist = Math.hypot(e.touches[1].clientX - e.touches[0].clientX, e.touches[1].clientY - e.touches[0].clientY);
        var minR = 0.5 / Math.max(0.1, oPinch.startZoom);
        var maxR = 2.2 / Math.max(0.1, oPinch.startZoom);
        oPinch.ratio = Math.max(minR, Math.min(maxR, dist / oPinch.startDist));
        if (grid) grid.style.transform = 'scale(' + oPinch.ratio.toFixed(4) + ')';
        showPinchHud(oPinch.startZoom * oPinch.ratio * 100);
      }, { passive: false });

      function endOrgPinch(e) {
        if (!oPinch.active || (e.touches && e.touches.length >= 2)) return;
        var finalZ = oPinch.startZoom * oPinch.ratio;
        oPinch.active = false;
        var grid = $('organizerGrid');
        if (grid) {
          grid.style.transform = '';
          grid.style.transformOrigin = '';
          grid.classList.remove('pinch-transforming');
        }
        applySingleOrganizerZoom(finalZ, true);
      }
      orgWs.addEventListener('touchend', endOrgPinch, { passive: true });
      orgWs.addEventListener('touchcancel', endOrgPinch, { passive: true });
    }
  }

  function clearAllEraserHoverPreviews() {
    if (state.isActivelyDrawing) return;
    var lc = $('liveDrawCanvas');
    if (lc) {
      var ctx = lc.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, lc.width, lc.height);
    }
    document.querySelectorAll('#dualPanesWrap .dual-draw-layer .dual-live-canvas').forEach(function (dlc) {
      var dctx = dlc.getContext('2d');
      dctx.setTransform(1, 0, 0, 1, 0, 0);
      dctx.clearRect(0, 0, dlc.width, dlc.height);
    });
  }

  function syncDualViewToolLayers() {
    var isDualDraw = (state.tool === 'pen' || state.tool === 'shape' || state.tool === 'snapshot');
    var isEraser = (state.tool === 'pen' && state.penTool.activeMode === 'eraser');
    var isSelect = (state.tool === 'select');
    var isHand = (state.tool === 'hand');
    var isText = (state.tool === 'text');

    if (!isEraser) clearAllEraserHoverPreviews();

    document.querySelectorAll('.dual-draw-layer').forEach(function (dl) {
      dl.classList.toggle('active', isDualDraw);
      dl.classList.toggle('cursor-eraser', isEraser);
    });
    document.querySelectorAll('#dualPanesWrap .text-select-layer, #dualPanesWrap .link-layer').forEach(function (tl) {
      tl.classList.toggle('active', isSelect);
    });
    document.querySelectorAll('#dualPanesWrap .dual-overlay-layer').forEach(function (ol) {
      ol.classList.toggle('drawing-inactive', isDualDraw || isText);
    });
    ['dualScrollLeft', 'dualScrollRight'].forEach(function (id) {
      var el = $(id);
      if (el) {
        el.classList.toggle('mode-hand', isHand);
        el.classList.toggle('mode-text', isText);
      }
    });
  }

  async function repaintDualSlotByPage(side, pageIdx) {
    var pState = state.dualView[side];
    var tab = getTabById(pState.tabId);
    if (!tab || !pState.slots || !pState.slots[pageIdx]) return;
    var slotEl = pState.slots[pageIdx];
    var pageDesc = tab.pages[pageIdx];
    if (!pageDesc) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    var c = document.createElement('canvas');
    var res = await paintPageOntoCanvas(tab, pageDesc, pageIdx, c, pState.zoom, dpr, true);
    slotEl.style.width = res.cssW + 'px';
    slotEl.style.height = res.cssH + 'px';
    slotEl._pageWidthPt = res.info.widthPt;
    var cWrap = slotEl.querySelector('.dual-canvas-wrap');
    if (cWrap) {
      cWrap.querySelectorAll('canvas').forEach(function (oldC) { oldC.width = 0; oldC.height = 0; });
      cWrap.innerHTML = '';
      cWrap.appendChild(c);
    }
    renderDualSlotOverlays(side, slotEl, tab, pageIdx, res.cssW, res.cssH, res.info.widthPt);
    slotEl.dataset.rendered = '1';
  }

  function initDualViewDrawController() {
    var wrap = $('dualPanesWrap');
    if (!wrap) return;

    var drawing = false;
    var activePointerId = null;
    var activeLayer = null;
    var activeSlot = null;
    var lastHoverLayer = null;
    var activeSide = null;
    var activeTab = null;
    var activePageIdx = -1;
    var activeZoom = 1.0;
    var activeIsEraser = false;
    var tempHwEraser = false;
    var erasedAny = false;
    var startNx = 0, startNy = 0;
    var freePts = [];

    // Hand panning in Dual View
    var dualPanning = false;
    var dualPanScrollEl = null;
    var dualPanX = 0, dualPanY = 0, dualPanL = 0, dualPanT = 0;

    function ensureDualLiveCanvas(layer, w, h, isMultiply) {
      var lc = layer.querySelector('.dual-live-canvas');
      if (!lc) {
        lc = document.createElement('canvas');
        lc.className = 'dual-live-canvas';
        layer.appendChild(lc);
      }
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      var tw = Math.max(2, Math.round(w * dpr));
      var th = Math.max(2, Math.round(h * dpr));
      if (lc.width !== tw || lc.height !== th) {
        lc.width = tw;
        lc.height = th;
      }
      lc.classList.toggle('is-multiply', !!isMultiply);
      var ctx = lc.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      return ctx;
    }

    function clearDualLiveLayer(layer) {
      if (!layer) return;
      layer.innerHTML = '';
    }

    function getDualNormPt(e, layer) {
      var rect = layer.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
        y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
        w: rect.width,
        h: rect.height,
        t: Date.now(),
        shift: !!e.shiftKey,
        pointerType: e.pointerType || 'mouse',
        pressure: typeof e.pressure === 'number' ? e.pressure : 0.5
      };
    }

    function renderDualEraserCursor(layer, nx, ny, w, h, zoomVal, isPressed) {
      var ctx = ensureDualLiveCanvas(layer, w, h, false);
      var rad = Math.max(5, ((state.penTool.eraserSize || 16) * zoomVal) / 2);
      ctx.save();
      ctx.beginPath();
      ctx.arc(nx * w, ny * h, rad, 0, Math.PI * 2);
      ctx.fillStyle = isPressed ? 'rgba(229, 72, 77, 0.22)' : 'rgba(255, 255, 255, 0.55)';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = isPressed ? '#e5484d' : '#051766';
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.restore();
    }

    function buildDualDraftOverlay(curX, curY, stageW, stageH, zoomVal, shiftKey, slotTextItems) {
      if (state.tool === 'pen' && state.penTool.activeMode === 'highlighter') {
        if (state.hlTool.mode === 'smart') {
          var smartRects = computeSmartHighlightRects(freePts, startNx, startNy, curX, curY, slotTextItems || []);
          if (smartRects.length > 0) {
            var sMinX = 1, sMinY = 1, sMaxX = 0, sMaxY = 0;
            smartRects.forEach(function (r) {
              if (r.x < sMinX) sMinX = r.x;
              if (r.y < sMinY) sMinY = r.y;
              if (r.x + r.w > sMaxX) sMaxX = r.x + r.w;
              if (r.y + r.h > sMaxY) sMaxY = r.y + r.h;
            });
            var sbw = Math.max(0.008, sMaxX - sMinX);
            var sbh = Math.max(0.008, sMaxY - sMinY);
            return {
              id: uid(), type: 'highlight', mode: 'smart',
              x: sMinX, y: sMinY, w: sbw, h: sbh,
              rects: smartRects.map(function (r) {
                return { x: (r.x - sMinX) / sbw, y: (r.y - sMinY) / sbh, w: r.w / sbw, h: r.h / sbh };
              }),
              color: state.hlTool.color, opacity: state.hlTool.opacity
            };
          }
        }
        if (state.hlTool.mode === 'line' || state.hlTool.mode === 'smart') {
          var ex = curX, ey = curY;
          var dxPx = (curX - startNx) * stageW;
          var dyPx = (curY - startNy) * stageH;
          var angDeg = Math.abs(Math.atan2(dyPx, dxPx) * 180 / Math.PI);
          if (angDeg < 12 || angDeg > 168) ey = startNy;
          else if (shiftKey) {
            var snapA = Math.round(Math.atan2(dyPx, dxPx) / (Math.PI / 4)) * (Math.PI / 4);
            var len = Math.hypot(dxPx, dyPx);
            ex = Math.max(0, Math.min(1, startNx + (Math.cos(snapA) * len) / stageW));
            ey = Math.max(0, Math.min(1, startNy + (Math.sin(snapA) * len) / stageH));
          }
          var hlWpt = state.hlTool.width || 16;
          var padPx = Math.max(8, (hlWpt * zoomVal) * 0.65);
          var padX = padPx / Math.max(1, stageW);
          var padY = padPx / Math.max(1, stageH);
          var minX = Math.max(0, Math.min(startNx, ex) - padX);
          var maxX = Math.min(1, Math.max(startNx, ex) + padX);
          var minY = Math.max(0, Math.min(startNy, ey) - padY);
          var maxY = Math.min(1, Math.max(startNy, ey) + padY);
          var bw = Math.max(0.015, maxX - minX);
          var bh = Math.max(0.015, maxY - minY);
          return {
            id: uid(), type: 'highlight', mode: 'line',
            x: minX, y: minY, w: bw, h: bh,
            x1r: (startNx - minX) / bw, y1r: (startNy - minY) / bh,
            x2r: (ex - minX) / bw, y2r: (ey - minY) / bh,
            width: hlWpt, color: state.hlTool.color, opacity: state.hlTool.opacity
          };
        }
        var fMinX = 1, fMinY = 1, fMaxX = 0, fMaxY = 0;
        for (var i = 0; i < freePts.length; i++) {
          if (freePts[i].x < fMinX) fMinX = freePts[i].x;
          if (freePts[i].x > fMaxX) fMaxX = freePts[i].x;
          if (freePts[i].y < fMinY) fMinY = freePts[i].y;
          if (freePts[i].y > fMaxY) fMaxY = freePts[i].y;
        }
        var hlPadPx = Math.max(10, ((state.hlTool.width || 16) * zoomVal) * 0.7);
        var fPadX = hlPadPx / Math.max(1, stageW);
        var fPadY = hlPadPx / Math.max(1, stageH);
        fMinX = Math.max(0, fMinX - fPadX); fMinY = Math.max(0, fMinY - fPadY);
        fMaxX = Math.min(1, fMaxX + fPadX); fMaxY = Math.min(1, fMaxY + fPadY);
        var fbw = Math.max(0.02, fMaxX - fMinX);
        var fbh = Math.max(0.02, fMaxY - fMinY);
        return {
          id: uid(), type: 'highlight', mode: 'freehand',
          x: fMinX, y: fMinY, w: fbw, h: fbh,
          color: state.hlTool.color, opacity: state.hlTool.opacity, width: state.hlTool.width,
          points: freePts.map(function (pt) { return { x: (pt.x - fMinX) / fbw, y: (pt.y - fMinY) / fbh }; })
        };
      }

      if (state.tool === 'pen') {
        var pMinX = 1, pMinY = 1, pMaxX = 0, pMaxY = 0;
        for (var j = 0; j < freePts.length; j++) {
          if (freePts[j].x < pMinX) pMinX = freePts[j].x;
          if (freePts[j].x > pMaxX) pMaxX = freePts[j].x;
          if (freePts[j].y < pMinY) pMinY = freePts[j].y;
          if (freePts[j].y > pMaxY) pMaxY = freePts[j].y;
        }
        var penPadPx = Math.max(8, ((state.penTool.width || 2.5) * zoomVal) * 1.6);
        var pPadX = penPadPx / Math.max(1, stageW);
        var pPadY = penPadPx / Math.max(1, stageH);
        pMinX = Math.max(0, pMinX - pPadX); pMinY = Math.max(0, pMinY - pPadY);
        pMaxX = Math.min(1, pMaxX + pPadX); pMaxY = Math.min(1, pMaxY + pPadY);
        var pbw = Math.max(0.015, pMaxX - pMinX);
        var pbh = Math.max(0.015, pMaxY - pMinY);
        return {
          id: uid(), type: 'pen', penStyle: state.penTool.activeMode || 'ballpoint',
          x: pMinX, y: pMinY, w: pbw, h: pbh,
          color: state.penTool.color || '#111111', width: state.penTool.width || 2.5,
          opacity: state.penTool.opacity !== undefined ? state.penTool.opacity : 100,
          points: freePts.map(function (pt) {
            return { x: (pt.x - pMinX) / pbw, y: (pt.y - pMinY) / pbh, w: pt.w !== undefined ? pt.w : 1.0 };
          })
        };
      }

      // Shapes in Dual View
      if (state.shapeTool.kind === 'freehand') {
        var sMinX2 = 1, sMinY2 = 1, sMaxX2 = 0, sMaxY2 = 0;
        for (var s = 0; s < freePts.length; s++) {
          if (freePts[s].x < sMinX2) sMinX2 = freePts[s].x;
          if (freePts[s].x > sMaxX2) sMaxX2 = freePts[s].x;
          if (freePts[s].y < sMinY2) sMinY2 = freePts[s].y;
          if (freePts[s].y > sMaxY2) sMaxY2 = freePts[s].y;
        }
        sMinX2 = Math.max(0, sMinX2 - 0.015); sMinY2 = Math.max(0, sMinY2 - 0.015);
        sMaxX2 = Math.min(1, sMaxX2 + 0.015); sMaxY2 = Math.min(1, sMaxY2 + 0.015);
        var sbw2 = Math.max(0.02, sMaxX2 - sMinX2);
        var sbh2 = Math.max(0.02, sMaxY2 - sMinY2);
        return {
          id: uid(), type: 'shape', kind: 'freehand',
          x: sMinX2, y: sMinY2, w: sbw2, h: sbh2,
          strokeColor: state.shapeTool.strokeColor, strokeWidth: state.shapeTool.strokeWidth, strokeDash: state.shapeTool.strokeDash || 'solid',
          fillEnabled: false, fillColor: state.shapeTool.fillColor, opacity: state.shapeTool.opacity,
          points: freePts.map(function (pt) { return { x: (pt.x - sMinX2) / sbw2, y: (pt.y - sMinY2) / sbh2 }; })
        };
      }
      var kind = state.shapeTool.kind;
      var endX = curX, endY = curY;
      var isLinear = (kind === 'line' || kind === 'arrow' || kind === 'dblarrow');
      if (shiftKey) {
        var dxPxS = (curX - startNx) * stageW;
        var dyPxS = (curY - startNy) * stageH;
        if (isLinear) {
          var snapAng = Math.round(Math.atan2(dyPxS, dxPxS) / (Math.PI / 12)) * (Math.PI / 12);
          var lenS = Math.hypot(dxPxS, dyPxS);
          endX = Math.max(0, Math.min(1, startNx + (Math.cos(snapAng) * lenS) / Math.max(1, stageW)));
          endY = Math.max(0, Math.min(1, startNy + (Math.sin(snapAng) * lenS) / Math.max(1, stageH)));
        } else {
          var sidePx = Math.max(Math.abs(dxPxS), Math.abs(dyPxS));
          endX = Math.max(0, Math.min(1, startNx + (dxPxS >= 0 ? sidePx : -sidePx) / Math.max(1, stageW)));
          endY = Math.max(0, Math.min(1, startNy + (dyPxS >= 0 ? sidePx : -sidePx) / Math.max(1, stageH)));
        }
      }
      var rx = Math.min(startNx, endX), ry = Math.min(startNy, endY);
      var rw = Math.max(0.012, Math.abs(endX - startNx));
      var rh = Math.max(0.012, Math.abs(endY - startNy));
      var ov = {
        id: uid(), type: 'shape', kind: kind,
        x: rx, y: ry, w: rw, h: rh,
        strokeColor: state.shapeTool.strokeColor, strokeWidth: state.shapeTool.strokeWidth,
        strokeDash: state.shapeTool.strokeDash || 'solid',
        fillEnabled: state.shapeTool.fillEnabled, fillColor: state.shapeTool.fillColor,
        opacity: state.shapeTool.opacity, rotate: 0
      };
      if (isLinear) {
        ov.x1r = (startNx - rx) / rw; ov.y1r = (startNy - ry) / rh;
        ov.x2r = (endX - rx) / rw; ov.y2r = (endY - ry) / rh;
      }
      return ov;
    }

    wrap.addEventListener('pointerdown', function (e) {
      if (!state.dualView.active || state.dualView.organizerActive) return;

      // Deselect selected Dual View object when clicking empty space in Select mode
      if (state.tool === 'select') {
        if (state.dualView.dualSelected && !(e.target.closest && e.target.closest('.overlay-item'))) {
          state.dualView.dualSelected = null;
          document.querySelectorAll('#dualPanesWrap .overlay-item.selected').forEach(function (n) { n.classList.remove('selected'); });
          updateInspector(null);
        }
        return;
      }

      // Text Tool in Dual View: click any page slot to create & edit text inline (with Voice Dictation!)
      if (state.tool === 'text') {
        var tSlot = e.target.closest ? e.target.closest('.dual-page-slot') : null;
        var tPane = tSlot ? tSlot.closest('.dual-pane') : null;
        if (tSlot && tPane && !(e.target.closest && e.target.closest('.overlay-item.is-editing'))) {
          var tSide = (tPane.id === 'dualPaneRight') ? 'right' : 'left';
          var tTab = getTabById(state.dualView[tSide].tabId);
          var tIdx = parseInt(tSlot.dataset.pageIdx, 10);
          if (tTab && !isNaN(tIdx) && tTab.pages[tIdx]) {
            e.preventDefault();
            e.stopPropagation();
            setDualActiveSide(tSide);
            var sr = tSlot.getBoundingClientRect();
            var nx = Math.max(0, Math.min(0.84, (e.clientX - sr.left) / Math.max(1, sr.width) - 0.02));
            var ny = Math.max(0, Math.min(0.90, (e.clientY - sr.top) / Math.max(1, sr.height) - 0.02));
            var newTextOv = {
              id: uid(),
              type: 'text',
              x: nx,
              y: ny,
              w: 0.36,
              h: 0.065,
              text: '',
              fontKey: 'sys:Malgun Gothic',
              fontSize: 14,
              bold: false,
              italic: false,
              color: '#111111',
              align: 'left',
              maskEnabled: false,
              maskColor: '#ffffff'
            };
            tTab.pages[tIdx].overlays.push(newTextOv);
            state.dualView.lastEditedTabId = tTab.id;
            state.dualView.dualSelected = { side: tSide, tabId: tTab.id, pageIdx: tIdx, overlayId: newTextOv.id };
            setTool('select');
            pushHistoryForTab(tTab);
            var cwNow = tSlot.clientWidth || sr.width || 1;
            var chNow = tSlot.clientHeight || sr.height || 1;
            renderDualSlotOverlays(tSide, tSlot, tTab, tIdx, cwNow, chNow, tSlot._pageWidthPt || (cwNow / Math.max(0.1, state.dualView[tSide].zoom)));
            updateInspector(null);
            var newEl = tSlot.querySelector('.overlay-item[data-overlay-id="' + newTextOv.id + '"]');
            var newBox = newEl ? newEl.querySelector('.overlay-text-box') : null;
            if (newEl && newBox) {
              openInlineTextOverlayEditor(newEl, newBox, newTextOv, {
                isDual: true,
                side: tSide,
                tab: tTab,
                pageIdx: tIdx,
                cssH: chNow,
                deleteIfEmpty: true
              });
            }
          }
        }
        return;
      }

      // Hand panning in Dual View
      if (state.tool === 'hand') {
        var sc = e.target.closest ? e.target.closest('.dual-scroll') : null;
        if (sc) {
          dualPanning = true;
          dualPanScrollEl = sc;
          dualPanX = e.clientX; dualPanY = e.clientY;
          dualPanL = sc.scrollLeft; dualPanT = sc.scrollTop;
        }
        return;
      }

      if (state.tool !== 'pen' && state.tool !== 'shape' && state.tool !== 'snapshot') return;
      var dl = e.target.closest ? e.target.closest('.dual-draw-layer') : null;
      if (!dl) return;
      var isStylus = isStylusPointerEvent(e);
      if (isStylus) {
        state.penTool.activePenPointerId = e.pointerId;
        state.penTool.lastPenActivityTs = Date.now();
        handleStylusDetected();
        abortAllFingerGestures();
      } else if (e.pointerType === 'touch') {
        if (state.penTool.stylusOnly || isPalmRejectionBlocked(e)) return;
      }
      closePenPresetPopover();
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (drawing && activePointerId !== null && activePointerId !== e.pointerId) return;

      var slot = dl.closest('.dual-page-slot');
      var pane = dl.closest('.dual-pane');
      if (!slot || !pane) return;
      var side = (pane.id === 'dualPaneLeft') ? 'left' : 'right';
      var tab = getTabById(state.dualView[side].tabId);
      var pIdx = parseInt(slot.dataset.pageIdx, 10);
      if (!tab || isNaN(pIdx) || !tab.pages[pIdx]) return;

      e.preventDefault();
      e.stopPropagation();

      activePointerId = e.pointerId;
      activeLayer = dl;
      activeSlot = slot;
      activeSide = side;
      activeTab = tab;
      activePageIdx = pIdx;
      activeZoom = state.dualView[side].zoom || 1.0;
      erasedAny = false;

      try { dl.setPointerCapture(e.pointerId); } catch (_) {}

      var pt = getDualNormPt(e, dl);
      drawing = true;
      startNx = pt.x;
      startNy = pt.y;
      tempHwEraser = (e.pointerType === 'pen' && (e.button === 5 || (e.buttons & 32) !== 0));
      activeIsEraser = (state.tool === 'pen' && state.penTool.activeMode === 'eraser') || tempHwEraser;

      var initW = (pt.pointerType === 'pen' && pt.pressure > 0)
        ? Math.max(0.45, Math.min(1.6, pt.pressure * 1.7))
        : 1.0;
      freePts = [{ x: pt.x, y: pt.y, t: pt.t, w: initW }];

      if (activeIsEraser) {
        renderDualEraserCursor(dl, pt.x, pt.y, pt.w, pt.h, activeZoom, true);
        var pDesc0 = activeTab.pages[activePageIdx];
        var rad0 = Math.max(5, ((state.penTool.eraserSize || 16) * activeZoom) / 2);
        var before0 = pDesc0.overlays.length;
        pDesc0.overlays = pDesc0.overlays.filter(function (ov) {
          return !doesEraserHitOverlay(ov, pt.x * pt.w, pt.y * pt.h, rad0, pt.w, pt.h, activeZoom);
        });
        if (pDesc0.overlays.length !== before0) {
          erasedAny = true;
          repaintDualSlotByPage(activeSide, activePageIdx);
        }
      } else if (state.tool === 'snapshot') {
        dl.innerHTML = '<div class="snapshot-marquee" style="left:' + (pt.x * pt.w) + 'px; top:' + (pt.y * pt.h) + 'px; width:2px; height:2px;"></div>';
      } else {
        var draft0 = buildDualDraftOverlay(pt.x, pt.y, pt.w, pt.h, activeZoom, pt.shift, activeSlot._textItems);
        var ctx0 = ensureDualLiveCanvas(dl, pt.w, pt.h, draft0.type === 'highlight');
        drawAnnotationOnCanvas(ctx0, draft0, draft0.x * pt.w, draft0.y * pt.h, draft0.w * pt.w, draft0.h * pt.h, activeZoom, true);
      }
    });

    wrap.addEventListener('pointermove', function (e) {
      if (dualPanning && dualPanScrollEl) {
        dualPanScrollEl.scrollLeft = dualPanL - (e.clientX - dualPanX);
        dualPanScrollEl.scrollTop = dualPanT - (e.clientY - dualPanY);
        return;
      }

      if (!drawing) {
        if (state.dualView.active && !state.dualView.organizerActive && state.tool === 'pen' && state.penTool.activeMode === 'eraser') {
          var hdl = e.target.closest ? e.target.closest('.dual-draw-layer') : null;
          if (lastHoverLayer && lastHoverLayer !== hdl) {
            clearDualLiveLayer(lastHoverLayer);
            lastHoverLayer = null;
          }
          if (hdl) {
            lastHoverLayer = hdl;
            var hpane = hdl.closest('.dual-pane');
            var hside = (hpane && hpane.id === 'dualPaneLeft') ? 'left' : 'right';
            var hz = state.dualView[hside].zoom || 1.0;
            var hp = getDualNormPt(e, hdl);
            renderDualEraserCursor(hdl, hp.x, hp.y, hp.w, hp.h, hz, false);
          }
        } else if (lastHoverLayer) {
          clearDualLiveLayer(lastHoverLayer);
          lastHoverLayer = null;
        }
        return;
      }
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      e.preventDefault();

      var pt = getDualNormPt(e, activeLayer);
      if (activeIsEraser) {
        renderDualEraserCursor(activeLayer, pt.x, pt.y, pt.w, pt.h, activeZoom, true);
        var pDesc = activeTab.pages[activePageIdx];
        var rad = Math.max(5, ((state.penTool.eraserSize || 16) * activeZoom) / 2);
        var before = pDesc.overlays.length;
        pDesc.overlays = pDesc.overlays.filter(function (ov) {
          return !doesEraserHitOverlay(ov, pt.x * pt.w, pt.y * pt.h, rad, pt.w, pt.h, activeZoom);
        });
        if (pDesc.overlays.length !== before) {
          erasedAny = true;
          repaintDualSlotByPage(activeSide, activePageIdx);
        }
        return;
      }

      if (state.tool === 'snapshot') {
        var srx = Math.min(startNx, pt.x), sry = Math.min(startNy, pt.y);
        var srw = Math.abs(pt.x - startNx), srh = Math.abs(pt.y - startNy);
        var spxW = Math.round(srw * pt.w), spxH = Math.round(srh * pt.h);
        activeLayer.innerHTML = '<div class="snapshot-marquee" style="left:' + (srx * pt.w) + 'px; top:' + (sry * pt.h) + 'px; width:' + Math.max(2, spxW) + 'px; height:' + Math.max(2, spxH) + 'px;"><span class="snapshot-dim-pill">' + spxW + ' × ' + spxH + ' px</span></div>';
        return;
      }

      var last = freePts[freePts.length - 1];
      var distPx = last ? Math.hypot((pt.x - last.x) * pt.w, (pt.y - last.y) * pt.h) : 999;
      if (distPx >= 0.8) {
        var dt = Math.max(1, pt.t - (last ? last.t : pt.t));
        var speed = distPx / dt;
        var angle = last ? Math.atan2((pt.y - last.y) * pt.h, (pt.x - last.x) * pt.w) : 0;
        var nibFactor = 0.65 + 0.55 * Math.abs(Math.sin(angle - Math.PI / 4));
        var targetW = (pt.pointerType === 'pen' && pt.pressure > 0 && pt.pressure !== 0.5)
          ? nibFactor * Math.max(0.35, Math.min(1.65, pt.pressure * 1.85))
          : nibFactor * Math.max(0.42, Math.min(1.38, 1.32 - speed * 0.48));
        var prevW = last ? (last.w || 1.0) : 1.0;
        freePts.push({ x: pt.x, y: pt.y, t: pt.t, w: prevW * 0.62 + targetW * 0.38 });
      }
      var draft = buildDualDraftOverlay(pt.x, pt.y, pt.w, pt.h, activeZoom, pt.shift, activeSlot._textItems);
      var ctx = ensureDualLiveCanvas(activeLayer, pt.w, pt.h, draft.type === 'highlight');
      drawAnnotationOnCanvas(ctx, draft, draft.x * pt.w, draft.y * pt.h, draft.w * pt.w, draft.h * pt.h, activeZoom, true);
    });

    async function finishDualStroke(e, isCancel) {
      if (dualPanning) {
        dualPanning = false;
        dualPanScrollEl = null;
      }
      if (!drawing) return;
      if (activePointerId !== null && e.pointerId !== activePointerId) return;

      drawing = false;
      try { activeLayer.releasePointerCapture(e.pointerId); } catch (_) {}
      var layerRef = activeLayer;
      var slotRef = activeSlot;
      var sideRef = activeSide;
      var tabRef = activeTab;
      var pIdxRef = activePageIdx;
      var zoomRef = activeZoom;
      var wasEraser = activeIsEraser;
      var wasHwEraser = tempHwEraser;
      var didErase = erasedAny;

      clearActivePenLock(e ? e.pointerId : undefined);
      activePointerId = null;
      activeLayer = null;
      activeSlot = null;
      activeIsEraser = false;
      tempHwEraser = false;

      if (!tabRef || (isCancel && state.tool !== 'pen')) {
        clearDualLiveLayer(layerRef);
        return;
      }

      var otherSide = (sideRef === 'left') ? 'right' : 'left';
      var sameDocInOther = (state.dualView[otherSide].tabId === tabRef.id);

      if (wasEraser) {
        clearDualLiveLayer(layerRef);
        if (didErase) {
          state.dualView.lastEditedTabId = tabRef.id;
          pushHistoryForTab(tabRef);
          if (sameDocInOther) await repaintDualSlotByPage(otherSide, pIdxRef);
        }
        if (!wasHwEraser && state.penTool.eraserAutoReturn && state.penTool.activeMode === 'eraser') {
          setPenMode(state.penTool.lastDrawMode || 'ballpoint');
        }
        return;
      }

      var pt = getDualNormPt(e, layerRef);
      if (state.tool === 'snapshot') {
        clearDualLiveLayer(layerRef);
        var crx = Math.min(startNx, pt.x), cry = Math.min(startNy, pt.y);
        var crw = Math.abs(pt.x - startNx), crh = Math.abs(pt.y - startNy);
        if (crw >= 0.01 && crh >= 0.01) {
          var oppositeTabId = state.dualView[otherSide] ? state.dualView[otherSide].tabId : null;
          captureTabRegionSnapshot(tabRef, pIdxRef, crx, cry, crw, crh, oppositeTabId);
        }
        return;
      }
      if (!isCancel && freePts.length) {
        var lastDPt = freePts[freePts.length - 1];
        if (Math.hypot((pt.x - lastDPt.x) * pt.w, (pt.y - lastDPt.y) * pt.h) >= 0.4) {
          freePts.push({ x: pt.x, y: pt.y, t: Date.now(), w: lastDPt.w || 1.0 });
        }
      }
      var draft = buildDualDraftOverlay(pt.x, pt.y, pt.w, pt.h, zoomRef, pt.shift, slotRef ? slotRef._textItems : []);
      var movedPx = Math.hypot((pt.x - startNx) * pt.w, (pt.y - startNy) * pt.h);
      var isPenInkD = (draft.type === 'pen');
      var isFree = (isPenInkD || draft.mode === 'freehand' || draft.kind === 'freehand');
      if (!isPenInkD && ((!isFree && draft.mode !== 'smart' && movedPx < 5) || (isFree && freePts.length < 2 && movedPx < 1.5))) {
        clearDualLiveLayer(layerRef);
        return;
      }

      tabRef.pages[pIdxRef].overlays.push(draft);
      state.dualView.lastEditedTabId = tabRef.id;
      pushHistoryForTab(tabRef);
      await repaintDualSlotByPage(sideRef, pIdxRef);
      clearDualLiveLayer(layerRef);
      if (sameDocInOther) await repaintDualSlotByPage(otherSide, pIdxRef);
    }

    function clearDualHoverIfIdle() {
      if (!drawing && lastHoverLayer) {
        clearDualLiveLayer(lastHoverLayer);
        lastHoverLayer = null;
      }
    }
    wrap.addEventListener('pointerleave', clearDualHoverIfIdle);
    wrap.addEventListener('pointerout', function (e) {
      if (!drawing && lastHoverLayer && (!e.relatedTarget || !lastHoverLayer.contains(e.relatedTarget))) {
        clearDualLiveLayer(lastHoverLayer);
        lastHoverLayer = null;
      }
    });
    window.addEventListener('blur', clearDualHoverIfIdle);
    window.addEventListener('pointerup', function (e) { finishDualStroke(e, false); });
    window.addEventListener('pointercancel', function (e) { finishDualStroke(e, true); });
  }

  async function extractRegionTextFromPage(pageDesc, rx, ry, rw, rh) {
    try {
      if (pageDesc.isBlank) return '';
      var info = await getPageBaseInfo(pageDesc);
      if (!info.pdfPage) return '';
      var vp = info.pdfPage.getViewport({ scale: 1, rotation: info.effectiveRotation });
      var tc = await info.pdfPage.getTextContent();
      var xMin = rx * vp.width;
      var xMax = (rx + rw) * vp.width;
      var yMin = ry * vp.height;
      var yMax = (ry + rh) * vp.height;
      var hits = [];

      tc.items.forEach(function (item) {
        if (!item.str || !item.str.trim()) return;
        var tx = pdfjsLib.Util.transform(vp.transform, item.transform);
        var fh = Math.hypot(tx[2], tx[3]) || 12;
        var ix = tx[4];
        var iy = tx[5] - fh * 0.85;
        var iw = Math.max(6, item.width || 10);
        var ih = fh * 1.1;
        var cx = ix + iw / 2;
        var cy = iy + ih / 2;
        if (cx >= xMin - 4 && cx <= xMax + 4 && cy >= yMin - 4 && cy <= yMax + 4) {
          hits.push({ x: ix, y: iy, str: item.str });
        }
      });

      hits.sort(function (a, b) {
        if (Math.abs(a.y - b.y) > 6) return a.y - b.y;
        return a.x - b.x;
      });
      var out = '';
      var prevY = null;
      hits.forEach(function (h) {
        if (prevY !== null) {
          out += (Math.abs(h.y - prevY) > 6) ? '\n' : ' ';
        }
        out += h.str;
        prevY = h.y;
      });
      return out.trim();
    } catch (_) {
      return '';
    }
  }

  async function copyBlobImageToClipboard(blob) {
    if (!blob || !navigator.clipboard || typeof navigator.clipboard.write !== 'function' || typeof ClipboardItem === 'undefined') {
      return false;
    }
    try {
      var item = new ClipboardItem({ 'image/png': blob });
      await navigator.clipboard.write([item]);
      return true;
    } catch (_) {
      return false;
    }
  }

  async function captureTabRegionSnapshot(tabObj, pageIdx, rx, ry, rw, rh, preferredPasteTabId) {
    if (!tabObj || !tabObj.pages || !tabObj.pages[pageIdx]) return;
    var pageDesc = tabObj.pages[pageIdx];
    var dpi = state.snapTool.dpi || 300;
    setLoading(true, '선택 영역 고해상도 스냅샷 캡처 중...');
    try {
      var tempC = document.createElement('canvas');
      await paintPageOntoCanvas(tabObj, pageDesc, pageIdx, tempC, dpi / 72, 1);
      var sx = Math.max(0, Math.round(rx * tempC.width));
      var sy = Math.max(0, Math.round(ry * tempC.height));
      var sw = Math.max(4, Math.min(tempC.width - sx, Math.round(rw * tempC.width)));
      var sh = Math.max(4, Math.min(tempC.height - sy, Math.round(rh * tempC.height)));

      var cropC = document.createElement('canvas');
      cropC.width = sw;
      cropC.height = sh;
      cropC.getContext('2d').drawImage(tempC, sx, sy, sw, sh, 0, 0, sw, sh);

      var dataUrl = cropC.toDataURL('image/png');
      var blob = await new Promise(function (resolve) { cropC.toBlob(resolve, 'image/png'); });
      var extractedText = (tabObj.id === state.activeTabId)
        ? await extractRegionTextFromPage(pageDesc, rx, ry, rw, rh)
        : '';

      state.lastSnapshot = { blob: blob, dataUrl: dataUrl, text: extractedText };
      $('snapPreviewImg').src = dataUrl;
      $('snapSizeInfo').textContent = sw + ' × ' + sh + ' px (' + dpi + ' DPI)';
      $('snapExtractedText').value = extractedText;
      $('snapTextSection').classList.toggle('hidden', !extractedText);
      populateSnapTargetSelect(preferredPasteTabId || null);

      var autoCopied = false;
      if (state.snapTool.autoCopy) {
        autoCopied = await copyBlobImageToClipboard(blob);
      }
      $('snapAutoCopiedBadge').classList.toggle('hidden', !autoCopied);
      openModal('modalSnapshot');
    } catch (err) {
      toast('스냅샷 캡처 실패: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  async function capturePageRegionSnapshot(rx, ry, rw, rh) {
    var tab = getActiveTab();
    if (!tab) return;
    await captureTabRegionSnapshot(tab, state.currentPageIdx, rx, ry, rw, rh, null);
  }

  function startDragOverlay(e, ov, el, cssW, cssH) {
    var startX = e.clientX;
    var startY = e.clientY;
    var origX = ov.x;
    var origY = ov.y;
    var moved = false;

    function onMove(me) {
      var dx = (me.clientX - startX) / cssW;
      var dy = (me.clientY - startY) / cssH;
      if (Math.abs(dx) > 0.001 || Math.abs(dy) > 0.001) moved = true;
      ov.x = Math.max(0, Math.min(1 - ov.w, origX + dx));
      ov.y = Math.max(0, Math.min(1 - ov.h, origY + dy));
      el.style.left = (ov.x * cssW) + 'px';
      el.style.top = (ov.y * cssH) + 'px';
    }
    function onUp() {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (moved) pushHistory();
    }
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  function startResizeOverlay(e, ov, dir, cssW, cssH) {
    e.stopPropagation();
    e.preventDefault();
    var startX = e.clientX;
    var startY = e.clientY;
    var o = { x: ov.x, y: ov.y, w: ov.w, h: ov.h };
    var rafPending = false;
    var moved = false;

    function onMove(me) {
      var dx = (me.clientX - startX) / cssW;
      var dy = (me.clientY - startY) / cssH;
      moved = true;
      if (dir.indexOf('e') !== -1) ov.w = Math.max(0.02, Math.min(1 - o.x, o.w + dx));
      if (dir.indexOf('s') !== -1) ov.h = Math.max(0.015, Math.min(1 - o.y, o.h + dy));
      if (dir.indexOf('w') !== -1) {
        var nw = Math.max(0.02, Math.min(o.x + o.w, o.w - dx));
        ov.x = o.x + (o.w - nw);
        ov.w = nw;
      }
      if (dir.indexOf('n') !== -1) {
        var nh = Math.max(0.015, Math.min(o.y + o.h, o.h - dy));
        ov.y = o.y + (o.h - nh);
        ov.h = nh;
      }
      if (!rafPending) {
        rafPending = true;
        requestAnimationFrame(function () {
          rafPending = false;
          refreshOverlaysOnly();
        });
      }
    }
    function onUp() {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      refreshOverlaysOnly();
      if (moved) pushHistory();
    }
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  function deleteOverlay(ovId) {
    if (state.dualView.active && state.dualView.dualSelected) {
      var ds = state.dualView.dualSelected;
      var dTab = getTabById(ds.tabId);
      if (dTab && dTab.pages[ds.pageIdx]) {
        dTab.pages[ds.pageIdx].overlays = dTab.pages[ds.pageIdx].overlays.filter(function (o) { return o.id !== ovId; });
        state.dualView.lastEditedTabId = dTab.id;
        pushHistoryForTab(dTab);
        state.dualView.dualSelected = null;
        ['left', 'right'].forEach(function (side) {
          if (state.dualView[side].tabId === dTab.id) repaintDualSlotByPage(side, ds.pageIdx);
        });
        updateInspector(null);
        return;
      }
    }
    var p = state.pages[state.currentPageIdx];
    if (!p) return;
    p.overlays = p.overlays.filter(function (o) { return o.id !== ovId; });
    if (state.selectedOverlayId === ovId) state.selectedOverlayId = null;
    pushHistory();
    refreshOverlaysOnly();
    updateInspector(null);
  }

  function resolveCssFontFamily(fontKey) {
    if (!fontKey) return "'Malgun Gothic', sans-serif";
    if (fontKey.indexOf('sys:') === 0) return "'" + fontKey.slice(4) + "', sans-serif";
    if (fontKey === 'vec:NotoSansKR') return "'Noto Sans KR', 'Malgun Gothic', sans-serif";
    if (fontKey === 'vec:NotoSerifKR') return "'Noto Serif KR', 'Batang', serif";
    if (fontKey === 'vec:Helvetica') return 'Helvetica, Arial, sans-serif';
    if (fontKey === 'vec:TimesRoman') return "'Times New Roman', Times, serif";
    if (fontKey.indexOf('custom:') === 0) return "'" + fontKey.slice(7) + "', sans-serif";
    return fontKey;
  }

  /* =========================================================================
   * 5. RIGHT INSPECTOR SYNC
   * ========================================================================= */
  function getSelectedOverlayContext() {
    if (state.dualView.active && state.dualView.dualSelected) {
      var ds = state.dualView.dualSelected;
      var dTab = getTabById(ds.tabId);
      if (dTab && dTab.pages[ds.pageIdx]) {
        var dPage = dTab.pages[ds.pageIdx];
        var dOv = dPage.overlays.find(function (o) { return o.id === ds.overlayId; }) || null;
        if (dOv) return { isDual: true, side: ds.side, tab: dTab, pageIdx: ds.pageIdx, page: dPage, ov: dOv };
      }
      state.dualView.dualSelected = null;
    }
    var p = state.pages[state.currentPageIdx];
    if (!p || !state.selectedOverlayId) return null;
    var ov = p.overlays.find(function (o) { return o.id === state.selectedOverlayId; }) || null;
    return ov ? { isDual: false, tab: getActiveTab(), pageIdx: state.currentPageIdx, page: p, ov: ov } : null;
  }

  function getSelectedOverlay() {
    var ctx = getSelectedOverlayContext();
    return ctx ? ctx.ov : null;
  }

  function commitOverlayChange() {
    var ctx = getSelectedOverlayContext();
    if (ctx && ctx.isDual && ctx.tab) {
      state.dualView.lastEditedTabId = ctx.tab.id;
      pushHistoryForTab(ctx.tab);
      refreshOverlaysOnly();
      return;
    }
    pushHistory();
  }

  function setPenMode(mode) {
    var valid = ['ballpoint', 'fountain', 'pencil', 'highlighter', 'eraser'];
    if (valid.indexOf(mode) === -1) return;
    if (mode !== 'eraser') {
      state.penTool.lastDrawMode = mode;
      if (mode !== 'highlighter') state.penTool.style = mode;
    }
    state.penTool.activeMode = mode;
    var drawLayer = $('drawPreviewLayer');
    if (drawLayer) {
      drawLayer.classList.toggle('cursor-eraser', state.tool === 'pen' && mode === 'eraser');
    }
    if (mode !== 'eraser') clearAllEraserHoverPreviews();
    updatePenRailColorDot();
    renderPenPresetsUI();
    syncDualViewToolLayers();
    updateInspector(null);
  }

  function syncUnifiedPenInspector(ov) {
    var activeMode = state.penTool.activeMode || 'ballpoint';
    if (ov && ov.type === 'highlight') activeMode = 'highlighter';
    else if (ov && ov.type === 'pen') activeMode = ov.penStyle || 'ballpoint';

    var isHl = (activeMode === 'highlighter');
    var isEraser = (activeMode === 'eraser');
    var isInk = !isHl && !isEraser;

    $('btnPenModeBallpoint').classList.toggle('active', activeMode === 'ballpoint');
    $('btnPenModeFountain').classList.toggle('active', activeMode === 'fountain');
    $('btnPenModePencil').classList.toggle('active', activeMode === 'pencil');
    $('btnPenModeHighlighter').classList.toggle('active', isHl);
    $('btnPenModeEraser').classList.toggle('active', isEraser);

    $('penHighlighterSubModes').classList.toggle('hidden', !isHl);
    $('penInkPanel').classList.toggle('hidden', !isInk);
    $('penHighlighterPanel').classList.toggle('hidden', !isHl);
    $('penEraserPanel').classList.toggle('hidden', !isEraser);

    if (isInk) {
      var pSrc = (ov && ov.type === 'pen') ? ov : state.penTool;
      $('propPenColor').value = pSrc.color || '#111111';
      $('propPenColorHex').textContent = (pSrc.color || '#111111').toUpperCase();
      var pw = Number(pSrc.width !== undefined ? pSrc.width : 2.5);
      var pwStr = pw.toFixed(1);
      $('propPenWidth').value = pwStr;
      $('propPenWidthNum').value = pwStr;
      var pOp = pSrc.opacity !== undefined ? pSrc.opacity : 100;
      $('propPenOpacity').value = pOp;
      $('penOpacityVal').textContent = pOp + '%';
      document.querySelectorAll('[data-pencolor]').forEach(function (sw) {
        sw.classList.toggle('active', sw.dataset.pencolor.toLowerCase() === (pSrc.color || '').toLowerCase());
      });
      $('btnDeletePenOverlay').classList.toggle('hidden', !(ov && ov.type === 'pen'));
    } else if (isHl) {
      var hSrc = (ov && ov.type === 'highlight') ? ov : state.hlTool;
      var hMode = hSrc.mode || 'smart';
      if (hMode === 'rect') hMode = 'line';
      $('btnHlModeSmart').classList.toggle('active', hMode === 'smart');
      $('btnHlModeLine').classList.toggle('active', hMode === 'line');
      $('btnHlModeFree').classList.toggle('active', hMode === 'freehand');
      $('propHlColor').value = hSrc.color || '#fff033';
      $('propHlColorHex').textContent = (hSrc.color || '#fff033').toUpperCase();
      var hOp = hSrc.opacity !== undefined ? hSrc.opacity : 42;
      $('propHlOpacity').value = hOp;
      $('hlOpacityVal').textContent = hOp + '%';
      var hw = Number(hSrc.width !== undefined ? hSrc.width : 16.0);
      $('propHlWidth').value = hw.toFixed(1);
      $('propHlWidthNum').value = hw.toFixed(1);
      $('rowHlThickness').classList.toggle('hidden', hMode === 'smart');
      document.querySelectorAll('[data-hlcolor]').forEach(function (sw) {
        sw.classList.toggle('active', sw.dataset.hlcolor.toLowerCase() === (hSrc.color || '').toLowerCase());
      });
      $('btnDeleteHlOverlay').classList.toggle('hidden', !(ov && ov.type === 'highlight'));
    } else if (isEraser) {
      var es = state.penTool.eraserSize || 16;
      $('propEraserSize').value = es;
      $('eraserSizeVal').textContent = es + 'pt';
      $('propEraserAutoReturn').checked = !!state.penTool.eraserAutoReturn;
    }
    syncStylusOnlyUI();
    updatePenRailColorDot();
  }

  function syncShapeInspector(ov) {
    var src = (ov && ov.type === 'shape') ? ov : state.shapeTool;
    var kind = src.kind || 'rect';
    var dash = src.strokeDash || 'solid';
    var isShapeSel = !!(ov && ov.type === 'shape');
    var isClosedKind = (kind === 'rect' || kind === 'roundrect' || kind === 'ellipse' || kind === 'triangle' || kind === 'diamond' || kind === 'star' || kind === 'callout');

    document.querySelectorAll('[data-shapekind]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.shapekind === kind);
    });
    document.querySelectorAll('[data-shapecolor]').forEach(function (sw) {
      sw.classList.toggle('active', sw.dataset.shapecolor.toLowerCase() === (src.strokeColor || '').toLowerCase());
    });
    document.querySelectorAll('[data-shapedash]').forEach(function (db) {
      db.classList.toggle('active', db.dataset.shapedash === dash);
      db.classList.toggle('btn-primary', db.dataset.shapedash === dash);
      db.classList.toggle('btn-surface', db.dataset.shapedash !== dash);
    });
    $('propShapeStroke').value = src.strokeColor || '#e5484d';
    $('propShapeStrokeHex').textContent = (src.strokeColor || '#e5484d').toUpperCase();
    $('propShapeWidth').value = src.strokeWidth || 2.5;
    $('propShapeFillEnabled').checked = !!src.fillEnabled;
    $('propShapeFillColor').value = src.fillColor || '#5b7cff';
    $('propShapeFillHex').textContent = (src.fillColor || '#5b7cff').toUpperCase();
    $('propShapeOpacity').value = src.opacity !== undefined ? src.opacity : 100;
    $('shapeOpacityVal').textContent = (src.opacity !== undefined ? src.opacity : 100) + '%';
    $('rowShapeFill').classList.toggle('hidden', !isClosedKind);
    $('rowShapeRotate').classList.toggle('hidden', !isShapeSel);
    if (isShapeSel) {
      $('propShapeRotate').value = ov.rotate || 0;
      $('shapeRotateVal').textContent = (ov.rotate || 0) + '°';
    }
    $('shapeSelectedActions').classList.toggle('hidden', !isShapeSel);
  }

  function buildMetaRowHtml(label, val) {
    return '<div class="meta-row"><span class="meta-key">' + label + '</span><span class="meta-val">' + escapeHtml(val || '-') + '</span></div>';
  }

  function updateInspector(pageInfo) {
    var ov = getSelectedOverlay();
    var showSnapshot = (!ov && state.tool === 'snapshot');
    var showPenUnified = (ov && (ov.type === 'pen' || ov.type === 'highlight')) || (!ov && state.tool === 'pen');
    var showShape = (ov && ov.type === 'shape') || (!ov && state.tool === 'shape');
    var showText = !!(ov && ov.type === 'text');
    var showSig = !!(ov && ov.type === 'signature');
    var showImg = !!(ov && ov.type === 'image');
    var showDoc = !showSnapshot && !showPenUnified && !showShape && !showText && !showSig && !showImg;

    $('inspectorDoc').classList.toggle('hidden', !showDoc);
    $('inspectorSnapshot').classList.toggle('hidden', !showSnapshot);
    $('inspectorPen').classList.toggle('hidden', !showPenUnified);
    $('inspectorShape').classList.toggle('hidden', !showShape);
    $('inspectorText').classList.toggle('hidden', !showText);
    $('inspectorSig').classList.toggle('hidden', !showSig);
    $('inspectorImage').classList.toggle('hidden', !showImg);

    if (showSnapshot) {
      $('inspectorTitle').textContent = '영역 스냅샷 캡처';
      $('inspectorModeBadge').textContent = '스냅샷';
      $('propSnapDpi').value = String(state.snapTool.dpi || 300);
      $('propSnapAutoCopy').checked = !!state.snapTool.autoCopy;
      return;
    }

    if (showDoc) {
      $('inspectorTitle').textContent = '문서 / 페이지 속성';
      $('inspectorModeBadge').textContent = state.pages.length
        ? ((state.currentPageIdx + 1) + ' / ' + state.pages.length + ' 면')
        : '대기';
      if (state.pages.length && pageInfo) {
        var mmW = (pageInfo.widthPt * 0.352778).toFixed(0);
        var mmH = (pageInfo.heightPt * 0.352778).toFixed(0);
        var totalSizeStr = formatBytes(computeCurrentDocTotalBytes());
        var pm = state.docMeta.pdfMeta || {};
        var secDesc = state.security.mode === 'keep'
          ? '암호 보호됨 (기존 유지)'
          : (state.security.mode === 'encrypt' ? '128-bit 암호 설정됨' : (state.docMeta.wasEncrypted ? '암호 해제 예정' : '암호 없음'));

        var metaRows =
          buildMetaRowHtml('제목', pm.title) +
          buildMetaRowHtml('작성자', pm.author) +
          buildMetaRowHtml('저작권', pm.copyright) +
          buildMetaRowHtml('주제', pm.subject) +
          buildMetaRowHtml('키워드', pm.keywords) +
          buildMetaRowHtml('제작 도구', pm.creator) +
          buildMetaRowHtml('변환기', pm.producer) +
          buildMetaRowHtml('PDF 버전', pm.pdfVersion ? ('PDF ' + pm.pdfVersion) : '') +
          buildMetaRowHtml('생성일', pm.creationDate) +
          buildMetaRowHtml('수정일', pm.modDate) +
          buildMetaRowHtml('보안', secDesc);

        $('docInfoBox').innerHTML =
          '<strong>파일명:</strong> ' + escapeHtml(state.docMeta.name) + '<br>' +
          '<strong>파일 용량:</strong> ' + totalSizeStr + '<br>' +
          '<strong>총 페이지:</strong> ' + state.pages.length + ' 페이지<br>' +
          '<strong>현재 규격:</strong> ' + mmW + ' × ' + mmH + ' mm' +
          '<div class="meta-table">' + metaRows + '</div>';
      }
      var curP = state.pages[state.currentPageIdx];
      var isBlankPage = !!(curP && curP.isBlank);
      $('notePageQuickSection').classList.toggle('hidden', !(state.pages.length && (isBlankPage || state.docMeta.isNote)));
      if (curP && isBlankPage) {
        $('propCurrentPageTemplate').value = curP.noteTemplate || 'blank';
        $('propCurrentPageBg').value = curP.noteBgColor || '#ffffff';
      }
      var hasOpenNoteOther = state.tabs.some(function (t) { return t.id !== state.activeTabId && t.docMeta && t.docMeta.isNote; });
      $('btnQuickSendToNote').classList.toggle('hidden', !(state.pages.length && !state.docMeta.isNote && hasOpenNoteOther));
      return;
    }

    if (showImg) {
      var iOpVal = ov.opacity !== undefined ? ov.opacity : 100;
      $('inspectorTitle').textContent = '사진 / 스냅샷 속성';
      $('inspectorModeBadge').textContent = '이미지';
      $('propImgOpacity').value = iOpVal;
      $('imgOpacityVal').textContent = iOpVal + '%';
      $('propImgRotate').value = ov.rotate || 0;
      $('imgRotateVal').textContent = (ov.rotate || 0) + '°';
      $('propImgBorderEnabled').checked = !!ov.borderEnabled;
      $('propImgBorderColor').value = ov.borderColor || '#9aa4b8';
      $('propImgBorderHex').textContent = (ov.borderColor || '#9aa4b8').toUpperCase();
      return;
    }

    if (showPenUnified) {
      var modeNow = (ov && ov.type === 'highlight') ? 'highlighter'
        : ((ov && ov.type === 'pen') ? (ov.penStyle || 'ballpoint') : (state.penTool.activeMode || 'ballpoint'));
      var badgeMap = { ballpoint: '볼펜', fountain: '만년필', pencil: '연필', highlighter: '형광펜', eraser: '지우개' };
      $('inspectorTitle').textContent = '펜 · 형광펜 · 지우개';
      $('inspectorModeBadge').textContent = badgeMap[modeNow] || '펜';
      syncUnifiedPenInspector(ov);
    } else if (showShape) {
      $('inspectorTitle').textContent = '도형 / 펜 주석 속성';
      $('inspectorModeBadge').textContent = '도형';
      syncShapeInspector(ov);
    } else if (showText) {
      $('inspectorTitle').textContent = '텍스트 / 마스킹 속성';
      $('inspectorModeBadge').textContent = '텍스트';
      $('propTextContent').value = ov.text;
      ensureFontOptionExists(ov.fontKey);
      $('propFontFamily').value = ov.fontKey;
      $('fontEngineBadge').textContent = ov.fontKey.indexOf('sys:') === 0 ? '시스템 폰트 (300DPI 합성)' : 'PDF 벡터 임베딩';
      $('propFontSize').value = ov.fontSize;
      $('propBold').classList.toggle('btn-primary', ov.bold);
      $('propItalic').classList.toggle('btn-primary', ov.italic);
      $('propTextColor').value = ov.color;
      $('propTextColorHex').textContent = ov.color.toUpperCase();
      $('propTextAlign').value = ov.align;
      $('propMaskEnabled').checked = ov.maskEnabled;
      $('propMaskColor').value = ov.maskColor;
      $('propMaskColorHex').textContent = ov.maskColor.toUpperCase();
    } else if (showSig) {
      var opVal = ov.opacity !== undefined ? ov.opacity : 100;
      $('inspectorTitle').textContent = '서명 / 도장 속성';
      $('inspectorModeBadge').textContent = '서명';
      $('propSigOpacity').value = opVal;
      $('sigOpacityVal').textContent = opVal + '%';
      $('propSigRotate').value = ov.rotate || 0;
      $('sigRotateVal').textContent = (ov.rotate || 0) + '°';
    }
  }

  function ensureFontOptionExists(fontKey) {
    var sel = $('propFontFamily');
    var opts = Array.prototype.slice.call(sel.options);
    if (opts.some(function (o) { return o.value === fontKey; })) return;
    var opt = document.createElement('option');
    opt.value = fontKey;
    opt.textContent = fontKey.indexOf('sys:') === 0
      ? (fontKey.slice(4) + ' (시스템)')
      : (fontKey.slice(7) + ' (업로드 벡터)');
    $('optGroupCustom').appendChild(opt);
  }

  /* =========================================================================
   * 6. THUMBNAILS, PAGE ORGANIZER & SORTABLEJS
   * ========================================================================= */
  var sortableSidebar = null;
  var sortableOrganizer = null;

  async function getThumbnailUrl(pageDesc, maxDim) {
    var dim = maxDim || 170;
    var ovSig = computePageOverlaysSig(pageDesc);
    var key = pageDesc.uid + '_' + pageDesc.rotation + '_' + pageDesc.isBlank + '_' + (pageDesc.noteTemplate || '') + '_' + (pageDesc.noteBgColor || '') + '_' + dim + '_' + ovSig;
    if (state.thumbCache.has(key)) return state.thumbCache.get(key);

    var c = document.createElement('canvas');
    var ctx = c.getContext('2d');
    var scaleUsed = 1;
    if (pageDesc.isBlank) {
      var bInfo = await getPageBaseInfo(pageDesc);
      scaleUsed = dim / Math.max(bInfo.widthPt, bInfo.heightPt);
      c.width = Math.max(1, Math.round(bInfo.widthPt * scaleUsed));
      c.height = Math.max(1, Math.round(bInfo.heightPt * scaleUsed));
      drawNoteTemplateOnContext(ctx, c.width, c.height, scaleUsed, pageDesc.noteTemplate, pageDesc.noteBgColor);
    } else {
      var info = await getPageBaseInfo(pageDesc);
      scaleUsed = dim / Math.max(info.widthPt, info.heightPt);
      var vp = info.pdfPage.getViewport({ scale: scaleUsed, rotation: info.effectiveRotation });
      c.width = Math.max(1, Math.round(vp.width));
      c.height = Math.max(1, Math.round(vp.height));
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
      await info.pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;
    }
    await drawOverlaysOnThumbContext(ctx, pageDesc, c.width, c.height, scaleUsed);
    var url = c.toDataURL('image/jpeg', dim > 200 ? 0.84 : 0.74);
    if (state.thumbCache.size > 240) state.thumbCache.clear();
    state.thumbCache.set(key, url);
    return url;
  }

  async function renderThumbnails(targetId) {
    var tid = targetId || 'thumbList';
    var container = $(tid);
    container.innerHTML = '';

    var isDualSidebar = (tid === 'thumbList' && state.dualView.active);
    var ctx = isDualSidebar ? getLeftPanelContext() : { isDual: false, side: null, tab: getActiveTab() || state, pageIdx: state.currentPageIdx };
    var targetTab = ctx.tab;
    var pagesArr = isDualSidebar ? (targetTab ? targetTab.pages : []) : state.pages;
    var selSet = isDualSidebar ? (targetTab ? (targetTab.selectedPageUids || (targetTab.selectedPageUids = new Set())) : new Set()) : state.selectedPageUids;
    var activeIdx = isDualSidebar ? (ctx.pageIdx || 0) : state.currentPageIdx;

    if (!pagesArr.length) return;

    for (var i = 0; i < pagesArr.length; i++) {
      (function (idx, p) {
        var card = document.createElement('div');
        card.className = 'thumb-card'
          + (idx === activeIdx ? ' active' : '')
          + (selSet.has(p.uid) ? ' selected-batch' : '');
        card.dataset.uid = p.uid;

        var checkedAttr = selSet.has(p.uid) ? ' checked' : '';
        card.innerHTML =
          '<div class="thumb-img-wrap">' +
            '<img alt="Page ' + (idx + 1) + '" />' +
          '</div>' +
          '<div class="thumb-footer">' +
            '<label class="thumb-check">' +
              '<input type="checkbox"' + checkedAttr + ' />' +
              '<span>' + (idx + 1) + '</span>' +
            '</label>' +
            '<div class="thumb-actions">' +
              '<button class="thumb-mini-btn rot" title="90° 회전">' +
                '<svg viewBox="0 0 24 24"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>' +
              '</button>' +
              '<button class="thumb-mini-btn del" title="삭제">' +
                '<svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>' +
              '</button>' +
            '</div>' +
          '</div>';

        var imgEl = card.querySelector('img');
        var thumbDim = (tid === 'organizerGrid') ? getThumbDimForZoom(state.orgZoom || 1.0) : 170;
        var thumbPromise = isDualSidebar ? getThumbnailUrlForTab(targetTab, p, thumbDim) : getThumbnailUrl(p, thumbDim);
        thumbPromise.then(function (url) { imgEl.src = url; });

        card.onclick = function (e) {
          if (e.target.closest('.thumb-actions') || e.target.tagName === 'INPUT') return;
          if (isDualSidebar && targetTab) {
            var dIdx = targetTab.pages.findIndex(function (x) { return x.uid === p.uid; });
            if (dIdx >= 0) jumpDualPaneToPage(ctx.side, dIdx);
            return;
          }
          state.currentPageIdx = state.pages.findIndex(function (x) { return x.uid === p.uid; });
          state.selectedOverlayId = null;
          if (tid === 'organizerGrid') {
            if (state.wsMode === 'read') {
              closeInlineOrganizer(false);
              return;
            }
            container.querySelectorAll('.thumb-card').forEach(function (c) { c.classList.remove('active'); });
            card.classList.add('active');
            updateDocPill();
          } else {
            renderCurrentPage({ scrollToPage: true });
          }
        };

        if (tid === 'organizerGrid') {
          card.ondblclick = function (e) {
            if (e.target.closest('.thumb-actions') || e.target.tagName === 'INPUT') return;
            state.currentPageIdx = state.pages.findIndex(function (x) { return x.uid === p.uid; });
            closeInlineOrganizer(false);
          };
        }

        card.querySelector('input[type="checkbox"]').onchange = function (e) {
          if (e.target.checked) selSet.add(p.uid);
          else selSet.delete(p.uid);
          card.classList.toggle('selected-batch', e.target.checked);
          updateOrganizerCountInfo();
        };

        card.querySelector('.rot').onclick = function (e) {
          e.stopPropagation();
          p.rotation = (p.rotation + 90) % 360;
          if (isDualSidebar && targetTab) {
            state.dualView.lastEditedTabId = targetTab.id;
            pushHistoryForTab(targetTab);
            renderThumbnails('thumbList');
            ['left', 'right'].forEach(function (s) {
              if (state.dualView[s].tabId === targetTab.id) {
                if (state.dualView.organizerActive) renderDualOrganizerPane(s);
                else rebuildDualPane(s, true);
              }
            });
            return;
          }
          pushHistory();
          renderThumbnails('thumbList');
          if (tid === 'organizerGrid') renderThumbnails('organizerGrid');
          renderCurrentPage();
        };

        card.querySelector('.del').onclick = function (e) {
          e.stopPropagation();
          if (isDualSidebar && targetTab) {
            if (targetTab.pages.length <= 1) return toast('최소 1개의 페이지는 남겨야 합니다.', 'warn');
            targetTab.pages = targetTab.pages.filter(function (x) { return x.uid !== p.uid; });
            selSet.delete(p.uid);
            targetTab.currentPageIdx = Math.min(targetTab.currentPageIdx || 0, targetTab.pages.length - 1);
            state.dualView.lastEditedTabId = targetTab.id;
            pushHistoryForTab(targetTab);
            refreshDualViewDocSelectors();
            renderDocTabs();
            renderThumbnails('thumbList');
            ['left', 'right'].forEach(function (s) {
              if (state.dualView[s].tabId === targetTab.id) {
                state.dualView[s].pageIdx = Math.min(state.dualView[s].pageIdx || 0, targetTab.pages.length - 1);
                if (state.dualView.organizerActive) renderDualOrganizerPane(s);
                else rebuildDualPane(s, true);
              }
            });
            return;
          }
          if (state.pages.length <= 1) return toast('최소 1개의 페이지는 남겨야 합니다.', 'warn');
          state.pages = state.pages.filter(function (x) { return x.uid !== p.uid; });
          state.selectedPageUids.delete(p.uid);
          state.currentPageIdx = Math.min(state.currentPageIdx, state.pages.length - 1);
          pushHistory();
          renderThumbnails('thumbList');
          if (tid === 'organizerGrid') renderThumbnails('organizerGrid');
          renderCurrentPage();
        };

        container.appendChild(card);
      })(i, pagesArr[i]);
    }

    initSortable(tid);
  }

  function initSortable(targetId) {
    var el = $(targetId);
    // Left sidebar page list: disable drag-reorder so tablet scrolling never accidentally moves pages!
    if (targetId === 'thumbList') {
      if (sortableSidebar) {
        try { sortableSidebar.destroy(); } catch (_) {}
        sortableSidebar = null;
      }
      return;
    }
    if (targetId === 'organizerGrid' && sortableOrganizer) {
      try { sortableOrganizer.destroy(); } catch (_) {}
      sortableOrganizer = null;
    }
    // Req 10: Disable drag-reorder in Read-Only Gallery mode!
    if (state.wsMode === 'read') return;

    var inst = new Sortable(el, {
      animation: 150,
      delay: 320,
      delayOnTouchOnly: true,
      touchStartThreshold: 6,
      fallbackTolerance: 4,
      ghostClass: 'sortable-ghost',
      chosenClass: 'sortable-chosen',
      onChoose: function () {
        if (navigator.vibrate) { try { navigator.vibrate(12); } catch (_) {} }
      },
      onEnd: function () {
        var children = Array.prototype.slice.call(el.children);
        var order = children.map(function (c) { return c.dataset.uid; });
        var curPage = state.pages[state.currentPageIdx];
        var curUid = curPage ? curPage.uid : null;
        var map = new Map();
        state.pages.forEach(function (p) { map.set(p.uid, p); });
        state.pages = order.map(function (id) { return map.get(id); }).filter(Boolean);
        state.currentPageIdx = Math.max(0, state.pages.findIndex(function (p) { return p.uid === curUid; }));
        pushHistory();
        renderThumbnails('thumbList');
        if (targetId === 'organizerGrid') renderThumbnails('organizerGrid');
        renderCurrentPage();
      }
    });

    if (targetId === 'thumbList') sortableSidebar = inst;
    else sortableOrganizer = inst;
  }

  function highlightActiveThumbnail() {
    var ctx = getLeftPanelContext();
    var pArr = (ctx.tab && ctx.tab.pages) ? ctx.tab.pages : [];
    var curPage = pArr[ctx.pageIdx];
    var curUid = curPage ? curPage.uid : null;
    $('thumbList').querySelectorAll('.thumb-card').forEach(function (c) {
      c.classList.toggle('active', c.dataset.uid === curUid);
    });
  }


  /* =========================================================================
   * 6B. READ-ONLY OUTLINE (TOC) + DEDICATED BOOKMARKS MANAGER + PDF /Outlines WRITER
   * ========================================================================= */
  function countOutlineNodes(nodes) {
    var total = 0;
    for (var i = 0; i < nodes.length; i++) {
      total += 1;
      if (nodes[i].children && nodes[i].children.length) {
        total += countOutlineNodes(nodes[i].children);
      }
    }
    return total;
  }

  function findPageIndexByUid(pageUid, pagesArr) {
    if (!pageUid) return -1;
    var arr = pagesArr || state.pages;
    for (var i = 0; i < arr.length; i++) {
      if (arr[i].uid === pageUid) return i;
    }
    return -1;
  }

  function setAllOutlinesCollapsed(nodes, flag) {
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].collapsed = flag;
      if (nodes[i].children && nodes[i].children.length) {
        setAllOutlinesCollapsed(nodes[i].children, flag);
      }
    }
  }

  // READ-ONLY TOC Renderer (Supports both Single View & Dual View Active Pane!)
  function renderOutlineTree() {
    var listEl = $('outlineList');
    var statusEl = $('outlineStatus');
    if (!listEl || !statusEl) return;
    listEl.innerHTML = '';

    var ctx = getLeftPanelContext();
    var tab = ctx.tab;
    var pagesArr = (tab && tab.pages) ? tab.pages : [];
    var outlinesArr = (tab && tab.outlines) ? tab.outlines : [];
    var curIdx = ctx.pageIdx || 0;
    var prefix = ctx.isDual ? ('[' + ctx.sideLabel + '] ') : '';

    var total = countOutlineNodes(outlinesArr);
    if (!pagesArr.length) {
      statusEl.textContent = '문서의 목차가 표시됩니다.';
      return;
    }
    if (!total) {
      statusEl.textContent = prefix + '내장 목차 없음';
      listEl.innerHTML = '<div class="notice-box" style="text-align:center; margin-top:14px; white-space:normal; max-width:220px;">이 문서에는 내장된 목차가 없습니다.<br>개인 책갈피는 <strong>[북마크]</strong> 탭에서 추가하세요.</div>';
      return;
    }

    statusEl.textContent = prefix + '목차 ' + total + '개';

    function buildNodes(nodes, parentEl) {
      nodes.forEach(function (node) {
        var wrap = document.createElement('div');
        wrap.className = 'outline-node';

        var pIdx = findPageIndexByUid(node.pageUid, pagesArr);
        var hasChildren = !!(node.children && node.children.length);
        var isActive = (pIdx !== -1 && pIdx === curIdx);

        var row = document.createElement('div');
        row.className = 'outline-row' + (isActive ? ' active' : '');
        row.dataset.pageUid = node.pageUid || '';

        var toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'outline-toggle' + (hasChildren ? '' : ' leaf');
        toggleBtn.textContent = node.collapsed ? '▸' : '▾';
        toggleBtn.onclick = function (e) {
          e.stopPropagation();
          node.collapsed = !node.collapsed;
          renderOutlineTree();
        };

        var titleSpan = document.createElement('span');
        titleSpan.className = 'outline-title';
        titleSpan.textContent = node.title;
        titleSpan.title = node.title;

        var pageTag = document.createElement('span');
        pageTag.className = 'outline-page-tag';
        pageTag.textContent = pIdx >= 0 ? ('p.' + (pIdx + 1)) : '-';

        row.appendChild(toggleBtn);
        row.appendChild(titleSpan);
        row.appendChild(pageTag);

        row.onclick = function () {
          var targetIdx = findPageIndexByUid(node.pageUid, pagesArr);
          if (targetIdx >= 0) {
            if (ctx.isDual) {
              jumpDualPaneToPage(ctx.side, targetIdx);
            } else {
              state.currentPageIdx = targetIdx;
              state.selectedOverlayId = null;
              renderCurrentPage({ scrollToPage: true });
            }
          } else {
            toast('연결된 페이지가 문서 내에 없습니다.', 'warn');
          }
        };

        wrap.appendChild(row);

        if (hasChildren && !node.collapsed) {
          var childWrap = document.createElement('div');
          childWrap.className = 'outline-children';
          buildNodes(node.children, childWrap);
          wrap.appendChild(childWrap);
        }

        parentEl.appendChild(wrap);
      });
    }

    buildNodes(outlinesArr, listEl);
  }

  function highlightActiveOutline() {
    var listEl = $('outlineList');
    var ctx = getLeftPanelContext();
    var pagesArr = (ctx.tab && ctx.tab.pages) ? ctx.tab.pages : [];
    if (!listEl || !pagesArr.length) return;
    var curUid = pagesArr[ctx.pageIdx] ? pagesArr[ctx.pageIdx].uid : '';
    listEl.querySelectorAll('.outline-row').forEach(function (r) {
      r.classList.toggle('active', r.dataset.pageUid === curUid && !!curUid);
    });
  }

  // DEDICATED USER BOOKMARKS MANAGER (Single View + Dual View Active Pane + Dual Page Ribbons!)
  function isPageBookmarkedInTab(tabObj, pageUid) {
    if (!tabObj || !pageUid || !tabObj.userBookmarks) return false;
    for (var i = 0; i < tabObj.userBookmarks.length; i++) {
      if (tabObj.userBookmarks[i].pageUid === pageUid) return true;
    }
    return false;
  }

  function syncDualBookmarkRibbons(targetTabId) {
    if (!state.dualView.active) return;
    ['left', 'right'].forEach(function (side) {
      var ps = state.dualView[side];
      if (targetTabId && ps.tabId !== targetTabId) return;
      var t = getTabById(ps.tabId);
      if (!t || !ps.slots) return;
      for (var i = 0; i < ps.slots.length; i++) {
        var sl = ps.slots[i];
        var pUid = sl ? sl.dataset.pageUid : '';
        var btn = sl ? sl.querySelector('.page-bookmark-ribbon') : null;
        if (btn && pUid) {
          var marked = isPageBookmarkedInTab(t, pUid);
          btn.classList.toggle('bookmarked', marked);
          btn.setAttribute('data-tooltip', marked ? '이 페이지 북마크 해제' : '이 페이지 북마크 추가');
        }
      }
    });
  }

  function togglePageBookmarkInTab(tabObj, pageIdx) {
    if (!tabObj || !tabObj.pages || !tabObj.pages[pageIdx]) return;
    if (!tabObj.userBookmarks) tabObj.userBookmarks = [];
    var targetPage = tabObj.pages[pageIdx];
    var existingIdx = -1;
    for (var i = 0; i < tabObj.userBookmarks.length; i++) {
      if (tabObj.userBookmarks[i].pageUid === targetPage.uid) { existingIdx = i; break; }
    }
    if (existingIdx !== -1) {
      tabObj.userBookmarks.splice(existingIdx, 1);
    } else {
      tabObj.userBookmarks.push({ id: uid(), title: (pageIdx + 1) + ' 페이지 북마크', pageUid: targetPage.uid });
    }
    tabObj.bookmarksModified = true;
    state.dualView.lastEditedTabId = tabObj.id;
    pushHistoryForTab(tabObj);
    syncDualBookmarkRibbons(tabObj.id);
    syncPageBookmarkRibbon();
    renderBookmarksList();
  }

  function updateBookmarkBadgeUI() {
    var badge = $('bookmarkCountBadge');
    var railBtn = $('btnToolBookmarks');
    var ctx = getLeftPanelContext();
    var bmList = (ctx.tab && ctx.tab.userBookmarks) ? ctx.tab.userBookmarks : [];
    var cnt = bmList.length;
    if (badge) {
      badge.textContent = String(cnt);
      badge.classList.toggle('hidden', cnt === 0);
    }
    if (railBtn) {
      railBtn.classList.toggle('has-badge', cnt > 0);
    }
  }

  function isPageBookmarked(pageUid) {
    return isPageBookmarkedInTab(state, pageUid);
  }

  function syncPageBookmarkRibbon() {
    var btn = $('btnPageBookmarkRibbon');
    if (!btn || !state.pages.length) return;
    var curPage = state.pages[state.currentPageIdx];
    var marked = !!(curPage && isPageBookmarked(curPage.uid));
    btn.classList.toggle('bookmarked', marked);
    btn.setAttribute('data-tooltip', marked ? '현재 페이지 북마크 해제' : '현재 페이지 북마크 추가');
  }

  function toggleCurrentPageBookmark() {
    if (!state.pages.length) return;
    var curPage = state.pages[state.currentPageIdx];
    var existingIdx = -1;
    for (var i = 0; i < state.userBookmarks.length; i++) {
      if (state.userBookmarks[i].pageUid === curPage.uid) { existingIdx = i; break; }
    }
    if (existingIdx !== -1) {
      state.userBookmarks.splice(existingIdx, 1);
      state.bookmarksModified = true;
      pushHistory();
      renderBookmarksList();
      syncPageBookmarkRibbon();
    } else {
      var title = (state.currentPageIdx + 1) + ' 페이지 북마크';
      state.userBookmarks.push({ id: uid(), title: title, pageUid: curPage.uid });
      state.bookmarksModified = true;
      pushHistory();
      renderBookmarksList();
      syncPageBookmarkRibbon();
    }
  }

  function addCurrentPageBookmark() {
    var ctx = getLeftPanelContext();
    var tab = ctx.tab;
    if (!tab || !tab.pages || !tab.pages.length) return;
    var curIdx = Math.max(0, Math.min(ctx.pageIdx || 0, tab.pages.length - 1));
    var curPage = tab.pages[curIdx];
    var inp = $('bookmarkTitleInput');
    var rawTitle = inp ? inp.value.trim() : '';
    var title = rawTitle || ((curIdx + 1) + ' 페이지 북마크');
    if (!tab.userBookmarks) tab.userBookmarks = [];
    tab.userBookmarks.push({
      id: uid(),
      title: title,
      pageUid: curPage.uid
    });
    tab.bookmarksModified = true;
    if (inp) inp.value = '';
    if (ctx.isDual) {
      state.dualView.lastEditedTabId = tab.id;
      pushHistoryForTab(tab);
      syncDualBookmarkRibbons(tab.id);
    } else {
      pushHistory();
    }
    renderBookmarksList();
    syncPageBookmarkRibbon();
  }

  function renderBookmarksList() {
    var listEl = $('bookmarkList');
    var statusEl = $('bookmarkStatus');
    updateBookmarkBadgeUI();
    if (!listEl || !statusEl) return;
    listEl.innerHTML = '';

    var ctx = getLeftPanelContext();
    var tab = ctx.tab;
    var pagesArr = (tab && tab.pages) ? tab.pages : [];
    var bmArr = (tab && tab.userBookmarks) ? tab.userBookmarks : [];
    var curIdx = ctx.pageIdx || 0;
    var prefix = ctx.isDual ? ('[' + ctx.sideLabel + '] ') : '';

    if (!pagesArr.length) {
      statusEl.textContent = '페이지 우측 상단 책갈피를 눌러도 북마크할 수 있습니다.';
      return;
    }

    if (!bmArr.length) {
      statusEl.textContent = prefix + '저장된 북마크가 없습니다.';
      listEl.innerHTML = '<div class="notice-box" style="text-align:center; margin-top:12px;">위 <strong>[+ 추가]</strong> 버튼을 누르거나<br>페이지 <strong>우측 상단의 책갈피 아이콘</strong>을 클릭해 북마크를 추가하세요.</div>';
      return;
    }

    statusEl.textContent = prefix + '총 ' + bmArr.length + '개의 북마크';

    bmArr.forEach(function (bm) {
      var pIdx = findPageIndexByUid(bm.pageUid, pagesArr);
      var isActive = (pIdx !== -1 && pIdx === curIdx);

      var row = document.createElement('div');
      row.className = 'bookmark-row' + (isActive ? ' active' : '');
      row.dataset.pageUid = bm.pageUid || '';

      var iconSpan = document.createElement('span');
      iconSpan.className = 'bookmark-icon';
      iconSpan.innerHTML = '<svg viewBox="0 0 24 24"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>';

      var titleSpan = document.createElement('span');
      titleSpan.className = 'bookmark-title';
      titleSpan.textContent = bm.title;
      titleSpan.title = bm.title;

      var pageTag = document.createElement('span');
      pageTag.className = 'outline-page-tag';
      pageTag.textContent = pIdx >= 0 ? ('p.' + (pIdx + 1)) : '-';

      var actBox = document.createElement('div');
      actBox.className = 'bookmark-actions';

      var editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'thumb-mini-btn';
      editBtn.title = '북마크 이름 수정';
      editBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>';
      editBtn.onclick = function (e) {
        e.stopPropagation();
        var inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'input-field';
        inp.style.height = '22px';
        inp.style.fontSize = '11.5px';
        inp.style.padding = '0 5px';
        inp.value = bm.title;
        titleSpan.replaceWith(inp);
        inp.focus();
        inp.select();
        var done = false;
        function commitRename() {
          if (done) return;
          done = true;
          var nv = inp.value.trim();
          if (nv && nv !== bm.title) {
            bm.title = nv;
            tab.bookmarksModified = true;
            if (ctx.isDual) pushHistoryForTab(tab);
            else pushHistory();
          }
          renderBookmarksList();
        }
        inp.onblur = commitRename;
        inp.onkeydown = function (ke) {
          if (ke.key === 'Enter') commitRename();
          else if (ke.key === 'Escape') { done = true; renderBookmarksList(); }
        };
      };

      var delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'thumb-mini-btn del';
      delBtn.title = '북마크 삭제';
      delBtn.innerHTML = '<svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>';
      delBtn.onclick = function (e) {
        e.stopPropagation();
        tab.userBookmarks = tab.userBookmarks.filter(function (x) { return x.id !== bm.id; });
        tab.bookmarksModified = true;
        if (ctx.isDual) {
          state.dualView.lastEditedTabId = tab.id;
          pushHistoryForTab(tab);
          syncDualBookmarkRibbons(tab.id);
        } else {
          pushHistory();
        }
        renderBookmarksList();
        syncPageBookmarkRibbon();
      };

      actBox.appendChild(editBtn);
      actBox.appendChild(delBtn);

      row.appendChild(iconSpan);
      row.appendChild(titleSpan);
      row.appendChild(pageTag);
      row.appendChild(actBox);

      row.onclick = function (e) {
        if (e.target.tagName === 'INPUT') return;
        var targetIdx = findPageIndexByUid(bm.pageUid, pagesArr);
        if (targetIdx >= 0) {
          if (ctx.isDual) {
            jumpDualPaneToPage(ctx.side, targetIdx);
          } else {
            state.currentPageIdx = targetIdx;
            state.selectedOverlayId = null;
            renderCurrentPage({ scrollToPage: true });
          }
        } else {
          toast('연결된 페이지가 삭제되었거나 문서 내에 없습니다.', 'warn');
        }
      };

      listEl.appendChild(row);
    });
  }

  function highlightActiveBookmarks() {
    var listEl = $('bookmarkList');
    var ctx = getLeftPanelContext();
    var pagesArr = (ctx.tab && ctx.tab.pages) ? ctx.tab.pages : [];
    if (!listEl || !pagesArr.length) return;
    var curUid = pagesArr[ctx.pageIdx] ? pagesArr[ctx.pageIdx].uid : '';
    listEl.querySelectorAll('.bookmark-row').forEach(function (r) {
      r.classList.toggle('active', r.dataset.pageUid === curUid && !!curUid);
    });
  }

  function encodePdfUtf16BeHex(str) {
    var s = String(str || '');
    var hex = 'FEFF';
    for (var i = 0; i < s.length; i++) {
      hex += s.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
    }
    return hex;
  }

  function buildCombinedPdfOutlineTree() {
    var combined = [];
    if (state.userBookmarks && state.userBookmarks.length) {
      combined.push({
        title: SAVED_BOOKMARKS_ROOT_TITLE,
        pageUid: state.userBookmarks[0].pageUid,
        children: state.userBookmarks.map(function (bm) {
          return { title: bm.title, pageUid: bm.pageUid, children: [] };
        })
      });
    }
    if (state.outlines && state.outlines.length) {
      Array.prototype.push.apply(combined, state.outlines);
    }
    return combined;
  }

  function writePdfOutlinesToDoc(outDoc, outlineNodes, pageUidToRefMap) {
    if (!outlineNodes || !outlineNodes.length) return;

    function filterValidNodes(nodes) {
      var res = [];
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        var validChildren = (n.children && n.children.length) ? filterValidNodes(n.children) : [];
        var pageRef = n.pageUid ? pageUidToRefMap.get(n.pageUid) : null;
        if (pageRef || validChildren.length > 0) {
          res.push({ title: n.title, pageRef: pageRef, children: validChildren });
        }
      }
      return res;
    }

    var validTree = filterValidNodes(outlineNodes);
    if (!validTree.length) return;

    var ctx = outDoc.context;
    var rootDict = ctx.obj({ Type: PDFLib.PDFName.of('Outlines') });
    var rootRef = ctx.register(rootDict);

    function attachLevel(nodes, parentRef) {
      var refs = [];
      var dicts = [];
      var totalVisible = 0;

      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        var d = ctx.obj({
          Title: PDFLib.PDFHexString.of(encodePdfUtf16BeHex(n.title)),
          Parent: parentRef
        });
        if (n.pageRef) {
          d.set(PDFLib.PDFName.of('Dest'), ctx.obj([n.pageRef, PDFLib.PDFName.of('Fit')]));
        }
        var r = ctx.register(d);
        refs.push(r);
        dicts.push(d);
      }

      for (var j = 0; j < nodes.length; j++) {
        if (j > 0) dicts[j].set(PDFLib.PDFName.of('Prev'), refs[j - 1]);
        if (j < nodes.length - 1) dicts[j].set(PDFLib.PDFName.of('Next'), refs[j + 1]);
        totalVisible += 1;
        if (nodes[j].children && nodes[j].children.length) {
          var subInfo = attachLevel(nodes[j].children, refs[j]);
          dicts[j].set(PDFLib.PDFName.of('First'), subInfo.first);
          dicts[j].set(PDFLib.PDFName.of('Last'), subInfo.last);
          dicts[j].set(PDFLib.PDFName.of('Count'), PDFLib.PDFNumber.of(subInfo.count));
          totalVisible += subInfo.count;
        }
      }

      return { first: refs[0], last: refs[refs.length - 1], count: totalVisible };
    }

    var topInfo = attachLevel(validTree, rootRef);
    rootDict.set(PDFLib.PDFName.of('First'), topInfo.first);
    rootDict.set(PDFLib.PDFName.of('Last'), topInfo.last);
    rootDict.set(PDFLib.PDFName.of('Count'), PDFLib.PDFNumber.of(topInfo.count));
    outDoc.catalog.set(PDFLib.PDFName.of('Outlines'), rootRef);
  }

  /* =========================================================================
   * 7. FULL-TEXT DOCUMENT SEARCH
   * ========================================================================= */
  function syncSearchClearBtn() {
    var btn = $('btnClearSearch');
    var inp = $('searchInput');
    if (!btn || !inp) return;
    var ctx = getLeftPanelContext();
    var curQ = (ctx.tab && ctx.tab.searchQuery) || '';
    var hasVal = inp.value.length > 0 || !!curQ;
    btn.classList.toggle('hidden', !hasVal);
  }

  function renderDualSlotSearchHighlights(slotEl, tabObj, pageDesc, cssW, cssH) {
    if (!slotEl) return;
    var layer = slotEl.querySelector('.search-highlight-layer');
    if (!layer) return;
    layer.innerHTML = '';
    if (!tabObj || !pageDesc || !tabObj.searchMatchesByPage || !tabObj.searchMatchesByPage[pageDesc.uid]) return;
    tabObj.searchMatchesByPage[pageDesc.uid].forEach(function (b) {
      var div = document.createElement('div');
      div.className = 'search-hl-box';
      div.style.left = (b.x * cssW) + 'px';
      div.style.top = (b.y * cssH) + 'px';
      div.style.width = (b.w * cssW) + 'px';
      div.style.height = (b.h * cssH) + 'px';
      layer.appendChild(div);
    });
  }

  function refreshAllDualSearchHighlightsForTab(tabObj) {
    if (!state.dualView.active || !tabObj) return;
    ['left', 'right'].forEach(function (side) {
      var ps = state.dualView[side];
      if (ps.tabId !== tabObj.id || !ps.slots) return;
      for (var i = 0; i < ps.slots.length; i++) {
        var sl = ps.slots[i];
        var pDesc = tabObj.pages[i];
        if (sl && pDesc) {
          var cw = sl.clientWidth || parseFloat(sl.style.width) || 1;
          var ch = sl.clientHeight || parseFloat(sl.style.height) || 1;
          renderDualSlotSearchHighlights(sl, tabObj, pDesc, cw, ch);
        }
      }
    });
  }

  function clearDocumentSearch() {
    var ctx = getLeftPanelContext();
    var tab = ctx.tab;
    $('searchInput').value = '';
    if (tab) {
      tab.searchQuery = '';
      tab.searchMatchesByPage = {};
    }
    if (!ctx.isDual) {
      state.searchQuery = '';
      state.searchMatchesByPage = {};
      $('searchHighlightLayer').innerHTML = '';
      syncCurrentStateToTab();
    } else if (tab) {
      refreshAllDualSearchHighlightsForTab(tab);
    }
    $('searchResults').innerHTML = '';
    $('searchStatus').textContent = (ctx.isDual ? ('[' + ctx.sideLabel + '] ') : '') + '검색어를 입력하고 Enter를 누르세요.';
    syncSearchClearBtn();
    $('searchInput').focus();
  }

  async function runDocumentSearch() {
    var ctx = getLeftPanelContext();
    var tab = ctx.tab;
    if (!tab || !tab.pages || !tab.pages.length) return;
    var prefix = ctx.isDual ? ('[' + ctx.sideLabel + '] ') : '';
    var query = $('searchInput').value.trim();
    tab.searchQuery = query;
    tab.searchMatchesByPage = {};
    if (!ctx.isDual) {
      state.searchQuery = query;
      state.searchMatchesByPage = tab.searchMatchesByPage;
    }
    syncSearchClearBtn();
    var resEl = $('searchResults');
    resEl.innerHTML = '';

    if (!query) {
      $('searchStatus').textContent = prefix + '검색어를 입력하세요.';
      if (ctx.isDual) refreshAllDualSearchHighlightsForTab(tab);
      else renderSearchHighlights(state.pages[state.currentPageIdx], $('pdfCanvas').clientWidth, $('pdfCanvas').clientHeight);
      return;
    }

    var qLower = query.toLowerCase();
    var totalHits = 0;
    $('searchStatus').textContent = prefix + '전체 페이지 검색 중...';

    for (var i = 0; i < tab.pages.length; i++) {
      var p = tab.pages[i];
      if (p.isBlank) continue;
      var info = await getPageBaseInfoForTab(tab, p);
      if (!info || !info.pdfPage) continue;
      var vp = info.pdfPage.getViewport({ scale: 1, rotation: info.effectiveRotation });
      var tc = await info.pdfPage.getTextContent();
      var boxes = [];

      tc.items.forEach(function (item) {
        if (!item.str) return;
        var idx = item.str.toLowerCase().indexOf(qLower);
        if (idx !== -1) {
          totalHits++;
          var tx = pdfjsLib.Util.transform(vp.transform, item.transform);
          var fh = Math.hypot(tx[2], tx[3]) || 12;
          boxes.push({
            x: tx[4] / vp.width,
            y: (tx[5] - fh * 0.85) / vp.height,
            w: Math.max(18, item.width || 24) / vp.width,
            h: (fh * 1.15) / vp.height
          });

          (function (pageIndex, snippetStr) {
            var card = document.createElement('div');
            card.className = 'search-result-item';
            var escaped = escapeHtml(snippetStr);
            var regex = new RegExp('(' + escapeRegex(escapeHtml(query)) + ')', 'gi');
            card.innerHTML =
              '<div class="search-result-page">' + (pageIndex + 1) + ' 페이지</div>' +
              '<div class="search-result-snippet">' + escaped.replace(regex, '<mark>$1</mark>') + '</div>';
            card.onclick = function () {
              if (ctx.isDual) {
                jumpDualPaneToPage(ctx.side, pageIndex);
              } else {
                state.currentPageIdx = pageIndex;
                renderCurrentPage({ scrollToPage: true });
              }
            };
            resEl.appendChild(card);
          })(i, item.str);
        }
      });

      if (boxes.length) tab.searchMatchesByPage[p.uid] = boxes;
    }

    $('searchStatus').textContent = totalHits > 0
      ? (prefix + '총 ' + totalHits + '건의 일치 결과를 찾았습니다.')
      : (prefix + '"' + query + '"에 대한 결과가 없습니다.');

    if (ctx.isDual) {
      refreshAllDualSearchHighlightsForTab(tab);
    } else {
      var stage = $('pageStage');
      renderSearchHighlights(state.pages[state.currentPageIdx], stage.clientWidth, stage.clientHeight);
    }
  }

  function renderSearchHighlights(pageDesc, cssW, cssH) {
    var layer = $('searchHighlightLayer');
    layer.innerHTML = '';
    if (!pageDesc || !state.searchMatchesByPage[pageDesc.uid]) return;
    state.searchMatchesByPage[pageDesc.uid].forEach(function (b) {
      var div = document.createElement('div');
      div.className = 'search-hl-box';
      div.style.left = (b.x * cssW) + 'px';
      div.style.top = (b.y * cssH) + 'px';
      div.style.width = (b.w * cssW) + 'px';
      div.style.height = (b.h * cssH) + 'px';
      layer.appendChild(div);
    });
  }

  /* =========================================================================
   * 8. PDF BUILDING, HYBRID FONT/ANNOTATION/WATERMARK & ENCRYPTION ENGINE
   * ========================================================================= */
  async function getVectorFontBytes(fontKey) {
    if (fontKey.indexOf('custom:') === 0) {
      return state.customFontBuffers.get(fontKey.slice(7));
    }
    var name = fontKey.slice(4);
    if (state.vectorFontCache.has(name)) return state.vectorFontCache.get(name);
    var url = VECTOR_FONT_URLS[name];
    if (!url) return null;
    var res = await fetch(url);
    if (!res.ok) throw new Error('웹폰트(' + name + ') 다운로드 실패');
    var buf = await res.arrayBuffer();
    state.vectorFontCache.set(name, buf);
    return buf;
  }

  function renderSystemTextToPngDataUrl(ov, boxWpt, boxHpt) {
    var scale = 4;
    var c = document.createElement('canvas');
    c.width = Math.max(4, Math.ceil(boxWpt * scale));
    c.height = Math.max(4, Math.ceil(boxHpt * scale));
    var ctx = c.getContext('2d');
    ctx.scale(scale, scale);

    if (ov.maskEnabled) {
      ctx.fillStyle = ov.maskColor || '#ffffff';
      ctx.fillRect(0, 0, boxWpt, boxHpt);
    }

    var fontFamily = resolveCssFontFamily(ov.fontKey);
    var weight = ov.bold ? '700 ' : '400 ';
    var style = ov.italic ? 'italic ' : '';
    ctx.font = style + weight + ov.fontSize + 'px ' + fontFamily;
    ctx.fillStyle = ov.color || '#111111';
    ctx.textBaseline = 'middle';

    var lines = String(ov.text || '').split('\n');
    var lineH = ov.fontSize * 1.25;
    var totalH = lines.length * lineH;
    var startY = (boxHpt - totalH) / 2 + lineH / 2;

    lines.forEach(function (line) {
      var x = 4;
      if (ov.align === 'center') { ctx.textAlign = 'center'; x = boxWpt / 2; }
      else if (ov.align === 'right') { ctx.textAlign = 'right'; x = boxWpt - 4; }
      else { ctx.textAlign = 'left'; x = 4; }
      ctx.fillText(line, x, startY);
      startY += lineH;
    });

    return c.toDataURL('image/png');
  }

  function renderAnnotationOverlayToPngDataUrl(ov, boxWpt, boxHpt) {
    var scale = 4;
    var c = document.createElement('canvas');
    c.width = Math.max(4, Math.ceil(boxWpt * scale));
    c.height = Math.max(4, Math.ceil(boxHpt * scale));
    var ctx = c.getContext('2d');
    ctx.scale(scale, scale);
    drawAnnotationOnCanvas(ctx, ov, 0, 0, boxWpt, boxHpt, 1.0, true);
    return c.toDataURL('image/png');
  }

  function hexToRgb01(hex) {
    var h = (hex || '#000000').replace('#', '');
    if (h.length === 3) {
      h = h.split('').map(function (c) { return c + c; }).join('');
    }
    var n = parseInt(h, 16);
    return PDFLib.rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
  }

  function drawSmoothStrokePath(ctx, pts, x, y, w, h) {
    ctx.beginPath();
    ctx.moveTo(x + pts[0].x * w, y + pts[0].y * h);
    if (pts.length === 1) {
      ctx.lineTo(x + pts[0].x * w + 0.5, y + pts[0].y * h + 0.5);
      return;
    }
    for (var i = 1; i < pts.length - 1; i++) {
      var xc = x + ((pts[i].x + pts[i + 1].x) / 2) * w;
      var yc = y + ((pts[i].y + pts[i + 1].y) / 2) * h;
      ctx.quadraticCurveTo(x + pts[i].x * w, y + pts[i].y * h, xc, yc);
    }
    var last = pts[pts.length - 1];
    ctx.lineTo(x + last.x * w, y + last.y * h);
  }

  function drawFountainPenStroke(ctx, pts, x, y, w, h, baseWidthPx, color, op) {
    if (!pts || !pts.length) return;
    ctx.save();
    ctx.globalAlpha = op;
    ctx.fillStyle = color;
    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(x + pts[0].x * w, y + pts[0].y * h, Math.max(0.8, baseWidthPx * 0.55), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    var leftSide = [];
    var rightSide = [];
    for (var i = 0; i < pts.length; i++) {
      var px = x + pts[i].x * w;
      var py = y + pts[i].y * h;
      var prev = pts[Math.max(0, i - 1)];
      var next = pts[Math.min(pts.length - 1, i + 1)];
      var dx = (next.x - prev.x) * w;
      var dy = (next.y - prev.y) * h;
      var len = Math.hypot(dx, dy) || 1;
      var nx = -dy / len;
      var ny = dx / len;
      var wMul = (pts[i].w !== undefined) ? pts[i].w : 1.0;
      var taper = 1.0;
      if (i === 0) taper = 0.55;
      else if (i === pts.length - 1) taper = 0.4;
      var halfR = Math.max(0.18, (baseWidthPx * 0.65) * wMul * taper);
      leftSide.push({ x: px + nx * halfR, y: py + ny * halfR });
      rightSide.push({ x: px - nx * halfR, y: py - ny * halfR });
    }

    ctx.beginPath();
    ctx.moveTo(leftSide[0].x, leftSide[0].y);
    for (var l = 1; l < leftSide.length; l++) {
      ctx.lineTo(leftSide[l].x, leftSide[l].y);
    }
    for (var r = rightSide.length - 1; r >= 0; r--) {
      ctx.lineTo(rightSide[r].x, rightSide[r].y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function deterministicNoise(seed) {
    var v = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
    return v - Math.floor(v);
  }

  function drawPencilStroke(ctx, pts, x, y, w, h, baseWidthPx, color, op) {
    if (!pts || !pts.length) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = op * 0.52;
    ctx.lineWidth = Math.max(0.2, baseWidthPx * 0.85);
    drawSmoothStrokePath(ctx, pts, x, y, w, h);
    ctx.stroke();

    ctx.fillStyle = color;
    var spread = Math.max(1.2, baseWidthPx * 0.62);
    var grainSize = Math.max(0.7, baseWidthPx * 0.24);
    for (var i = 0; i < pts.length - 1; i++) {
      var x1 = x + pts[i].x * w;
      var y1 = y + pts[i].y * h;
      var x2 = x + pts[i + 1].x * w;
      var y2 = y + pts[i + 1].y * h;
      var segLen = Math.hypot(x2 - x1, y2 - y1);
      var steps = Math.max(1, Math.min(24, Math.ceil(segLen / Math.max(1.2, baseWidthPx * 0.45))));
      for (var s = 0; s < steps; s++) {
        var t = s / steps;
        var bx = x1 + (x2 - x1) * t;
        var by = y1 + (y2 - y1) * t;
        for (var g = 0; g < 3; g++) {
          var seed = (i * 97 + s * 31 + g * 13 + 1);
          var ox = (deterministicNoise(seed) - 0.5) * 2 * spread;
          var oy = (deterministicNoise(seed + 53) - 0.5) * 2 * spread;
          var a = op * (0.22 + deterministicNoise(seed + 109) * 0.42);
          ctx.globalAlpha = a;
          ctx.fillRect(bx + ox, by + oy, grainSize, grainSize);
        }
      }
    }
    ctx.restore();
  }

  function drawAnnotationOnCanvas(ctx, ov, x, y, w, h, scale, useSourceOver) {
    var op = (ov.opacity !== undefined ? ov.opacity : 100) / 100;
    ctx.save();
    if (ov.type === 'highlight') {
      ctx.globalCompositeOperation = useSourceOver ? 'source-over' : 'multiply';
      ctx.globalAlpha = op;
      var hlCol = ov.color || '#fff033';
      if (ov.mode === 'smart' && ov.rects && ov.rects.length) {
        ctx.fillStyle = hlCol;
        for (var r = 0; r < ov.rects.length; r++) {
          var sr = ov.rects[r];
          var rx = x + sr.x * w;
          var ry = y + sr.y * h;
          var rw = sr.w * w;
          var rh = sr.h * h;
          var rad = Math.min(2.5 * scale, rh * 0.18);
          ctx.beginPath();
          if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(rx, ry, rw, rh, rad);
          } else {
            ctx.rect(rx, ry, rw, rh);
          }
          ctx.fill();
        }
      } else if (ov.mode === 'line') {
        var hx1 = x + (ov.x1r !== undefined ? ov.x1r : 0) * w;
        var hy1 = y + (ov.y1r !== undefined ? ov.y1r : 0.5) * h;
        var hx2 = x + (ov.x2r !== undefined ? ov.x2r : 1) * w;
        var hy2 = y + (ov.y2r !== undefined ? ov.y2r : 0.5) * h;
        ctx.strokeStyle = hlCol;
        ctx.lineWidth = Math.max(4, (ov.width || 16) * scale);
        ctx.lineCap = 'butt';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(hx1, hy1);
        ctx.lineTo(hx2, hy2);
        ctx.stroke();
      } else if (ov.mode === 'freehand') {
        var pts = ov.points || [];
        if (pts.length > 0) {
          drawSmoothStrokePath(ctx, pts, x, y, w, h);
          ctx.strokeStyle = hlCol;
          ctx.lineWidth = Math.max(4, (ov.width || 16) * scale);
          ctx.lineCap = 'butt';
          ctx.lineJoin = 'round';
          ctx.stroke();
        }
      } else {
        ctx.fillStyle = hlCol;
        ctx.fillRect(x, y, w, h);
      }
    } else if (ov.type === 'pen') {
      var pPts = ov.points || [];
      var pCol = ov.color || '#111111';
      var pW = Math.max(0.2, (ov.width || 2.5) * scale);
      var pStyle = ov.penStyle || 'ballpoint';
      if (pStyle === 'fountain') {
        drawFountainPenStroke(ctx, pPts, x, y, w, h, pW, pCol, op);
      } else if (pStyle === 'pencil') {
        drawPencilStroke(ctx, pPts, x, y, w, h, pW, pCol, op);
      } else if (pPts.length > 0) {
        ctx.globalAlpha = op;
        ctx.strokeStyle = pCol;
        ctx.lineWidth = pW;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        drawSmoothStrokePath(ctx, pPts, x, y, w, h);
        ctx.stroke();
      }
    } else if (ov.type === 'shape') {
      var sw = Math.max(0.8, (ov.strokeWidth || 2.5) * scale);
      if (ov.rotate) {
        ctx.translate(x + w / 2, y + h / 2);
        ctx.rotate((ov.rotate * Math.PI) / 180);
        x = -w / 2;
        y = -h / 2;
      }
      ctx.strokeStyle = ov.strokeColor || '#e5484d';
      ctx.lineWidth = sw;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (typeof ctx.setLineDash === 'function') {
        if (ov.strokeDash === 'dashed') ctx.setLineDash([sw * 3.2, sw * 2.2]);
        else if (ov.strokeDash === 'dotted') ctx.setLineDash([0.6, sw * 2.2]);
        else ctx.setLineDash([]);
      }
      var pad = sw / 2;
      var iw = Math.max(1, w - sw);
      var ih = Math.max(1, h - sw);

      function strokeAndFillClosed() {
        if (ov.fillEnabled) {
          ctx.globalAlpha = op * 0.35;
          ctx.fillStyle = ov.fillColor || '#5b7cff';
          ctx.fill();
        }
        ctx.globalAlpha = op;
        ctx.stroke();
      }

      if (ov.kind === 'rect') {
        ctx.beginPath();
        ctx.rect(x + pad, y + pad, iw, ih);
        strokeAndFillClosed();
      } else if (ov.kind === 'roundrect') {
        var rRad = Math.min(iw, ih) * 0.18;
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
          ctx.roundRect(x + pad, y + pad, iw, ih, rRad);
        } else {
          ctx.rect(x + pad, y + pad, iw, ih);
        }
        strokeAndFillClosed();
      } else if (ov.kind === 'ellipse') {
        ctx.beginPath();
        ctx.ellipse(x + w / 2, y + h / 2, Math.max(1, iw / 2), Math.max(1, ih / 2), 0, 0, Math.PI * 2);
        strokeAndFillClosed();
      } else if (ov.kind === 'triangle') {
        ctx.beginPath();
        ctx.moveTo(x + w / 2, y + pad);
        ctx.lineTo(x + w - pad, y + h - pad);
        ctx.lineTo(x + pad, y + h - pad);
        ctx.closePath();
        strokeAndFillClosed();
      } else if (ov.kind === 'diamond') {
        ctx.beginPath();
        ctx.moveTo(x + w / 2, y + pad);
        ctx.lineTo(x + w - pad, y + h / 2);
        ctx.lineTo(x + w / 2, y + h - pad);
        ctx.lineTo(x + pad, y + h / 2);
        ctx.closePath();
        strokeAndFillClosed();
      } else if (ov.kind === 'star') {
        var scx = x + w / 2, scy = y + h / 2;
        var orx = Math.max(1, iw / 2), ory = Math.max(1, ih / 2);
        var irx = orx * 0.42, iry = ory * 0.42;
        ctx.beginPath();
        for (var si = 0; si < 10; si++) {
          var sa = -Math.PI / 2 + si * (Math.PI / 5);
          var rrx = (si % 2 === 0) ? orx : irx;
          var rry = (si % 2 === 0) ? ory : iry;
          if (si === 0) ctx.moveTo(scx + Math.cos(sa) * rrx, scy + Math.sin(sa) * rry);
          else ctx.lineTo(scx + Math.cos(sa) * rrx, scy + Math.sin(sa) * rry);
        }
        ctx.closePath();
        strokeAndFillClosed();
      } else if (ov.kind === 'callout') {
        var bodyH = ih * 0.78;
        var cr = Math.min(iw, bodyH) * 0.14;
        var x0 = x + pad, y0 = y + pad, x1c = x0 + iw, y1c = y0 + bodyH;
        var tx1 = x0 + iw * 0.22, tx2 = x0 + iw * 0.38, tipX = x0 + iw * 0.14, tipY = y0 + ih;
        ctx.beginPath();
        ctx.moveTo(x0 + cr, y0);
        ctx.lineTo(x1c - cr, y0);
        ctx.quadraticCurveTo(x1c, y0, x1c, y0 + cr);
        ctx.lineTo(x1c, y1c - cr);
        ctx.quadraticCurveTo(x1c, y1c, x1c - cr, y1c);
        ctx.lineTo(tx2, y1c);
        ctx.lineTo(tipX, tipY);
        ctx.lineTo(tx1, y1c);
        ctx.lineTo(x0 + cr, y1c);
        ctx.quadraticCurveTo(x0, y1c, x0, y1c - cr);
        ctx.lineTo(x0, y0 + cr);
        ctx.quadraticCurveTo(x0, y0, x0 + cr, y0);
        ctx.closePath();
        strokeAndFillClosed();
      } else if (ov.kind === 'line' || ov.kind === 'arrow' || ov.kind === 'dblarrow') {
        ctx.globalAlpha = op;
        var sx = x + (ov.x1r !== undefined ? ov.x1r : 0) * w;
        var sy = y + (ov.y1r !== undefined ? ov.y1r : 1) * h;
        var ex = x + (ov.x2r !== undefined ? ov.x2r : 1) * w;
        var ey = y + (ov.y2r !== undefined ? ov.y2r : 0) * h;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(ex, ey);
        ctx.stroke();
        if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
        var drawHead = function (fx, fy, tx, ty) {
          var ang = Math.atan2(ty - fy, tx - fx);
          var hLen = Math.max(10 * scale, sw * 4.2);
          var sp = Math.PI / 6.5;
          ctx.beginPath();
          ctx.moveTo(tx - hLen * Math.cos(ang - sp), ty - hLen * Math.sin(ang - sp));
          ctx.lineTo(tx, ty);
          ctx.lineTo(tx - hLen * Math.cos(ang + sp), ty - hLen * Math.sin(ang + sp));
          ctx.stroke();
        };
        if (ov.kind === 'arrow' || ov.kind === 'dblarrow') drawHead(sx, sy, ex, ey);
        if (ov.kind === 'dblarrow') drawHead(ex, ey, sx, sy);
      } else if (ov.kind === 'freehand') {
        ctx.globalAlpha = op;
        var fpts = ov.points || [];
        if (fpts.length > 0) {
          drawSmoothStrokePath(ctx, fpts, x, y, w, h);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  /**
   * 특정 페이지(워터마크 + 모든 오버레이 포함)를 지정 DPI로 Canvas에 렌더링
   */
  async function renderFinalPageToCanvas(pageDesc, dpi, pageIdx) {
    var targetDpi = dpi || 150;
    var pIdx = pageIdx !== undefined ? pageIdx : state.pages.indexOf(pageDesc);
    var info = await getPageBaseInfo(pageDesc);
    var scale = targetDpi / 72;
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(info.widthPt * scale));
    c.height = Math.max(1, Math.round(info.heightPt * scale));
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);

    if (info.pdfPage) {
      var vp = info.pdfPage.getViewport({ scale: scale, rotation: info.effectiveRotation });
      await info.pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;
    } else if (pageDesc.isBlank) {
      drawNoteTemplateOnContext(ctx, c.width, c.height, scale, pageDesc.noteTemplate, pageDesc.noteBgColor);
    }

    // Watermark layer
    if (shouldApplyWatermarkToPage(pageDesc, pIdx)) {
      await drawWatermarkOnContext(ctx, c.width, c.height, scale, state.watermark);
    }

    // Composite All Overlays onto Canvas
    for (var idx = 0; idx < pageDesc.overlays.length; idx++) {
      var ov = pageDesc.overlays[idx];
      var x = ov.x * c.width;
      var y = ov.y * c.height;
      var w = ov.w * c.width;
      var h = ov.h * c.height;

      if (ov.type === 'text') {
        if (ov.maskEnabled) {
          ctx.fillStyle = ov.maskColor || '#ffffff';
          ctx.fillRect(x, y, w, h);
        }
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, w, h);
        ctx.clip();
        var fontPx = ov.fontSize * scale;
        ctx.font = (ov.italic ? 'italic ' : '') + (ov.bold ? '700 ' : '400 ') + fontPx + 'px ' + resolveCssFontFamily(ov.fontKey);
        ctx.fillStyle = ov.color || '#111111';
        ctx.textBaseline = 'middle';
        var lines = String(ov.text || '').split('\n');
        var lineH = fontPx * 1.25;
        var sy = y + (h - lines.length * lineH) / 2 + lineH / 2;
        lines.forEach(function (line) {
          var tx = x + 4 * scale;
          if (ov.align === 'center') { ctx.textAlign = 'center'; tx = x + w / 2; }
          else if (ov.align === 'right') { ctx.textAlign = 'right'; tx = x + w - 4 * scale; }
          else { ctx.textAlign = 'left'; }
          ctx.fillText(line, tx, sy);
          sy += lineH;
        });
        ctx.restore();
      } else if (ov.type === 'signature') {
        var img = await loadImage(ov.dataUrl);
        var opVal = ov.opacity !== undefined ? ov.opacity : 100;
        ctx.save();
        ctx.globalAlpha = opVal / 100;
        ctx.translate(x + w / 2, y + h / 2);
        ctx.rotate(((ov.rotate || 0) * Math.PI) / 180);
        var ratio = Math.min(w / img.width, h / img.height);
        var dw = img.width * ratio;
        var dh = img.height * ratio;
        ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
        ctx.restore();
      } else if (ov.type === 'image') {
        var pImg2 = await loadImage(ov.dataUrl);
        var pOp2 = ov.opacity !== undefined ? ov.opacity : 100;
        ctx.save();
        ctx.globalAlpha = pOp2 / 100;
        ctx.translate(x + w / 2, y + h / 2);
        ctx.rotate(((ov.rotate || 0) * Math.PI) / 180);
        ctx.drawImage(pImg2, -w / 2, -h / 2, w, h);
        if (ov.borderEnabled) {
          ctx.strokeStyle = ov.borderColor || '#9aa4b8';
          ctx.lineWidth = Math.max(1, 1.2 * scale);
          ctx.strokeRect(-w / 2, -h / 2, w, h);
        }
        ctx.restore();
      } else if (ov.type === 'highlight' || ov.type === 'pen' || ov.type === 'shape') {
        drawAnnotationOnCanvas(ctx, ov, x, y, w, h, scale);
      }
    }
    return { canvas: c, widthPt: info.widthPt, heightPt: info.heightPt };
  }

  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = reject;
      img.src = src;
    });
  }

  function isUnmodifiedSingleSource(targetPages, allowEncrypted) {
    if (!targetPages || !targetPages.length) return false;
    if (state.bookmarksModified) return false;
    var firstDocId = targetPages[0].sourceDocId;
    if (!firstDocId || targetPages[0].isBlank) return false;
    var srcInfo = state.sourceDocs[firstDocId];
    if (!srcInfo || !srcInfo.bytes) return false;
    if (srcInfo.wasEncrypted && !allowEncrypted) return false;
    if (targetPages.length !== srcInfo.pdfJsDoc.numPages) return false;
    for (var i = 0; i < targetPages.length; i++) {
      var p = targetPages[i];
      if (p.isBlank || p.sourceDocId !== firstDocId || p.sourcePageIndex !== i) return false;
      if ((p.rotation % 360) !== 0) return false;
      if (p.overlays && p.overlays.length > 0) return false;
      var gIdx = state.pages.indexOf(p);
      if (shouldApplyWatermarkToPage(p, gIdx >= 0 ? gIdx : i)) return false;
    }
    return true;
  }

  function resolveEffectiveSecurityConfig(applySecurity) {
    if (!applySecurity) return null;
    if (state.security.mode === 'encrypt' && state.security.userPassword) {
      return state.security;
    }
    if (state.security.mode === 'keep' && state.docMeta.wasEncrypted && state.docMeta.openPassword) {
      return {
        mode: 'encrypt',
        userPassword: state.docMeta.openPassword,
        ownerPassword: state.docMeta.openPassword,
        allowPrint: true,
        allowCopy: true,
        allowModify: true
      };
    }
    return null;
  }

  /**
   * 최종 PDF 바이너리 빌드 (일반 저장 / 모드 1: 구조 최적화 / 모드 2: 이미지 리샘플링 + 북마크 + 워터마크 + 128-bit 암호화)
   */
  async function buildFinalPdfBytes(targetPages, options) {
    var cfg = options || {};
    var optMode = cfg.optMode || 'normal';
    var compat = cfg.compat || 'streams';
    var resampleDpi = cfg.resampleDpi || 150;
    var resampleQuality = cfg.resampleQuality || 0.72;
    var applySecurity = cfg.applySecurity !== undefined ? cfg.applySecurity : true;
    var effectiveSec = resolveEffectiveSecurityConfig(applySecurity);
    var willEncrypt = !!effectiveSec;

    // NORMAL SAVE FAST-PATH 1: Unmodified encrypted PDF with [기존 암호 유지] -> preserve exact original bytes 100%
    if (optMode === 'normal' && applySecurity && state.docMeta.wasEncrypted && state.security.mode === 'keep' && isUnmodifiedSingleSource(targetPages, true)) {
      return new Uint8Array(state.sourceDocs[targetPages[0].sourceDocId].bytes);
    }

    // NORMAL SAVE FAST-PATH 2: Unmodified unencrypted PDF -> preserve exact original bytes (and encrypt if newly requested)
    if (optMode === 'normal' && isUnmodifiedSingleSource(targetPages, false)) {
      var origBytes = new Uint8Array(state.sourceDocs[targetPages[0].sourceDocId].bytes);
      if (willEncrypt) {
        setLoading(true, '128-bit PDF 암호화 적용 중...');
        return encryptPdfBytesRC4_128(origBytes, effectiveSec);
      }
      return origBytes;
    }

    var outDoc = await PDFLib.PDFDocument.create();
    outDoc.registerFontkit(fontkit);
    if (optMode !== 'normal') {
      outDoc.setProducer('PDF KE COOL Ver 1.0');
      outDoc.setCreator('PDF KE COOL');
    }

    var pageUidToRefMap = new Map();

    // MODE 2: Image Resampling Compression
    if (optMode === 'resample') {
      for (var r = 0; r < targetPages.length; r++) {
        setLoading(true, '이미지 리샘플링 최적화 중... (' + (r + 1) + ' / ' + targetPages.length + ')');
        var rIdx = state.pages.indexOf(targetPages[r]);
        var rendered = await renderFinalPageToCanvas(targetPages[r], resampleDpi, rIdx >= 0 ? rIdx : r);
        var jpegDataUrl = rendered.canvas.toDataURL('image/jpeg', resampleQuality);
        var jpgImg = await outDoc.embedJpg(jpegDataUrl);
        var rPage = outDoc.addPage([rendered.widthPt, rendered.heightPt]);
        rPage.drawImage(jpgImg, { x: 0, y: 0, width: rendered.widthPt, height: rendered.heightPt });
        pageUidToRefMap.set(targetPages[r].uid, rPage.ref);
      }
      var combinedOutlines = buildCombinedPdfOutlineTree();
      if (combinedOutlines.length) {
        writePdfOutlinesToDoc(outDoc, combinedOutlines, pageUidToRefMap);
      }
      var resampledBytes = await outDoc.save({ useObjectStreams: willEncrypt ? false : true });
      if (willEncrypt) {
        setLoading(true, '128-bit PDF 암호화 적용 중...');
        return encryptPdfBytesRC4_128(resampledBytes, effectiveSec);
      }
      return resampledBytes;
    }

    // MODE 1: Structure Optimization (Vector & Selectable Text Preserved)
    var loadedPdfLibDocs = new Map();
    var embeddedFonts = new Map();
    var nonAsciiRe = new RegExp('[^\\x00-\\x7F]');

    var metaCopied = false;
    async function getLoadedSrcDoc(docId) {
      if (loadedPdfLibDocs.has(docId)) return loadedPdfLibDocs.get(docId);
      var doc = await PDFLib.PDFDocument.load(state.sourceDocs[docId].bytes, { ignoreEncryption: true });
      loadedPdfLibDocs.set(docId, doc);
      if (optMode === 'normal' && !metaCopied) {
        metaCopied = true;
        try {
          if (doc.getTitle()) outDoc.setTitle(doc.getTitle());
          if (doc.getAuthor()) outDoc.setAuthor(doc.getAuthor());
          if (doc.getSubject()) outDoc.setSubject(doc.getSubject());
          if (doc.getCreator()) outDoc.setCreator(doc.getCreator());
          if (doc.getProducer()) outDoc.setProducer(doc.getProducer());
        } catch (_) {}
      }
      return doc;
    }

    for (var i = 0; i < targetPages.length; i++) {
      setLoading(true, 'PDF 빌드 중... (' + (i + 1) + ' / ' + targetPages.length + ')');
      var pDesc = targetPages[i];
      var globalIdx = state.pages.indexOf(pDesc);
      var pageIdxForWm = globalIdx >= 0 ? globalIdx : i;
      var hasWm = shouldApplyWatermarkToPage(pDesc, pageIdxForWm);
      var info = await getPageBaseInfo(pDesc);
      var srcInfo = pDesc.sourceDocId ? state.sourceDocs[pDesc.sourceDocId] : null;
      var srcWasEncrypted = !!(srcInfo && srcInfo.wasEncrypted);
      var outPage;

      if (pDesc.isBlank) {
        outPage = outDoc.addPage([info.widthPt, info.heightPt]);
        drawNoteTemplateOnPdfPage(outPage, info.widthPt, info.heightPt, pDesc.noteTemplate, pDesc.noteBgColor);
        pageUidToRefMap.set(pDesc.uid, outPage.ref);
      } else if (srcWasEncrypted) {
        // Reconstruct decrypted page at high DPI (300 DPI for <=25p, 240 DPI for larger docs)
        var decDpi = targetPages.length <= 25 ? 300 : 240;
        setLoading(true, '암호화 원본 페이지 재구성 중 (' + decDpi + ' DPI)... (' + (i + 1) + ' / ' + targetPages.length + ')');
        var decScale = decDpi / 72;
        var decCanvas = document.createElement('canvas');
        decCanvas.width = Math.max(1, Math.round(info.widthPt * decScale));
        decCanvas.height = Math.max(1, Math.round(info.heightPt * decScale));
        var decCtx = decCanvas.getContext('2d');
        decCtx.fillStyle = '#ffffff';
        decCtx.fillRect(0, 0, decCanvas.width, decCanvas.height);
        var decVp = info.pdfPage.getViewport({ scale: decScale, rotation: info.effectiveRotation });
        await info.pdfPage.render({ canvasContext: decCtx, viewport: decVp }).promise;
        var decJpg = await outDoc.embedJpg(decCanvas.toDataURL('image/jpeg', 0.96));
        outPage = outDoc.addPage([info.widthPt, info.heightPt]);
        outPage.drawImage(decJpg, { x: 0, y: 0, width: info.widthPt, height: info.heightPt });
        pageUidToRefMap.set(pDesc.uid, outPage.ref);
      } else {
        var srcDoc = await getLoadedSrcDoc(pDesc.sourceDocId);
        var srcPage = srcDoc.getPage(pDesc.sourcePageIndex);

        if (pDesc.overlays.length === 0 && !hasWm) {
          var copiedArr = await outDoc.copyPages(srcDoc, [pDesc.sourcePageIndex]);
          var copied = copiedArr[0];
          var origRot = copied.getRotation().angle || 0;
          copied.setRotation(PDFLib.degrees((origRot + pDesc.rotation) % 360));
          outDoc.addPage(copied);
          pageUidToRefMap.set(pDesc.uid, copied.ref);
          continue;
        } else {
          outPage = outDoc.addPage([info.widthPt, info.heightPt]);
          pageUidToRefMap.set(pDesc.uid, outPage.ref);
          try {
            var embedded = await outDoc.embedPage(srcPage);
            var ew = embedded.width;
            var eh = embedded.height;
            var rot = info.effectiveRotation;
            if (rot === 0) {
              outPage.drawPage(embedded, { x: 0, y: 0 });
            } else if (rot === 90) {
              outPage.drawPage(embedded, { x: 0, y: ew, rotate: PDFLib.degrees(-90) });
            } else if (rot === 180) {
              outPage.drawPage(embedded, { x: ew, y: eh, rotate: PDFLib.degrees(180) });
            } else if (rot === 270) {
              outPage.drawPage(embedded, { x: eh, y: 0, rotate: PDFLib.degrees(90) });
            }
          } catch (_) {
            // Fallback for empty source page stream
          }
        }
      }

      var vw = info.widthPt;
      var vh = info.heightPt;

      // Apply Watermark onto PDF page
      if (hasWm) {
        var wmPngUrl = await createWatermarkPngDataUrl(vw, vh, state.watermark, 2);
        var wmPngImg = await outDoc.embedPng(wmPngUrl);
        outPage.drawImage(wmPngImg, { x: 0, y: 0, width: vw, height: vh });
      }

      // Draw Overlays onto Normalized outPage ([0..widthPt, 0..heightPt])
      for (var k = 0; k < pDesc.overlays.length; k++) {
        var ov = pDesc.overlays[k];
        var pdfX = ov.x * vw;
        var pdfW = ov.w * vw;
        var pdfH = ov.h * vh;
        var pdfY = vh - (ov.y + ov.h) * vh;

        if (ov.type === 'text') {
          var isSystemFont = ov.fontKey.indexOf('sys:') === 0;
          var hasNonAscii = nonAsciiRe.test(ov.text || '');
          var isStdLatinOnly = (ov.fontKey === 'vec:Helvetica' || ov.fontKey === 'vec:TimesRoman');

          if (isSystemFont || (isStdLatinOnly && hasNonAscii)) {
            var pngUrl = renderSystemTextToPngDataUrl(ov, pdfW, pdfH);
            var pngImg = await outDoc.embedPng(pngUrl);
            outPage.drawImage(pngImg, { x: pdfX, y: pdfY, width: pdfW, height: pdfH });
          } else {
            if (ov.maskEnabled) {
              outPage.drawRectangle({
                x: pdfX, y: pdfY, width: pdfW, height: pdfH,
                color: hexToRgb01(ov.maskColor)
              });
            }
            var fontCacheKey = ov.fontKey + (ov.bold ? '_B' : '');
            var pdfFont = embeddedFonts.get(fontCacheKey);
            if (!pdfFont) {
              if (ov.fontKey === 'vec:Helvetica') {
                pdfFont = await outDoc.embedFont(ov.bold ? PDFLib.StandardFonts.HelveticaBold : PDFLib.StandardFonts.Helvetica);
              } else if (ov.fontKey === 'vec:TimesRoman') {
                pdfFont = await outDoc.embedFont(ov.bold ? PDFLib.StandardFonts.TimesRomanBold : PDFLib.StandardFonts.TimesRoman);
              } else {
                var fontBytes = await getVectorFontBytes(ov.fontKey);
                pdfFont = await outDoc.embedFont(fontBytes, { subset: true });
              }
              embeddedFonts.set(fontCacheKey, pdfFont);
            }

            var lines = String(ov.text || '').split('\n');
            var lineH = ov.fontSize * 1.25;
            var totalH = lines.length * lineH;
            var curY = pdfY + pdfH - (pdfH - totalH) / 2 - ov.fontSize * 0.85;
            var color = hexToRgb01(ov.color);

            lines.forEach(function (line) {
              var tw = pdfFont.widthOfTextAtSize(line, ov.fontSize);
              var tx = pdfX + 4;
              if (ov.align === 'center') tx = pdfX + (pdfW - tw) / 2;
              else if (ov.align === 'right') tx = pdfX + pdfW - tw - 4;
              outPage.drawText(line, { x: tx, y: curY, size: ov.fontSize, font: pdfFont, color: color });
              curY -= lineH;
            });
          }
        } else if (ov.type === 'signature') {
          var sigPng = await outDoc.embedPng(ov.dataUrl);
          var ratio = Math.min(pdfW / sigPng.width, pdfH / sigPng.height);
          var dw = sigPng.width * ratio;
          var dh = sigPng.height * ratio;
          var sigDeg = -(ov.rotate || 0);
          var sigRad = (sigDeg * Math.PI) / 180;
          var scx = pdfX + pdfW / 2;
          var scy = pdfY + pdfH / 2;
          var dx = scx + (-dw / 2) * Math.cos(sigRad) - (-dh / 2) * Math.sin(sigRad);
          var dy = scy + (-dw / 2) * Math.sin(sigRad) + (-dh / 2) * Math.cos(sigRad);
          var opVal = ov.opacity !== undefined ? ov.opacity : 100;
          outPage.drawImage(sigPng, {
            x: dx, y: dy, width: dw, height: dh,
            opacity: opVal / 100,
            rotate: PDFLib.degrees(sigDeg)
          });
        } else if (ov.type === 'image') {
          var isJpegImg = (ov.dataUrl || '').indexOf('data:image/jpeg') === 0 || (ov.dataUrl || '').indexOf('data:image/jpg') === 0;
          var embPhoto = isJpegImg ? await outDoc.embedJpg(ov.dataUrl) : await outDoc.embedPng(ov.dataUrl);
          var pDeg = -(ov.rotate || 0);
          var pRad = (pDeg * Math.PI) / 180;
          var pcx = pdfX + pdfW / 2;
          var pcy = pdfY + pdfH / 2;
          var pdx = pcx + (-pdfW / 2) * Math.cos(pRad) - (-pdfH / 2) * Math.sin(pRad);
          var pdy = pcy + (-pdfW / 2) * Math.sin(pRad) + (-pdfH / 2) * Math.cos(pRad);
          var pOpVal = ov.opacity !== undefined ? ov.opacity : 100;
          outPage.drawImage(embPhoto, {
            x: pdx, y: pdy, width: pdfW, height: pdfH,
            opacity: pOpVal / 100,
            rotate: PDFLib.degrees(pDeg)
          });
          if (ov.borderEnabled) {
            outPage.drawRectangle({
              x: pdx, y: pdy, width: pdfW, height: pdfH,
              borderColor: hexToRgb01(ov.borderColor || '#9aa4b8'),
              borderWidth: 1.2,
              borderOpacity: pOpVal / 100,
              rotate: PDFLib.degrees(pDeg)
            });
          }
        } else if (ov.type === 'highlight') {
          var hlOp = (ov.opacity !== undefined ? ov.opacity : 42) / 100;
          // Apply PDF Blend Mode /Multiply via ExtGState so highlight tints background ONLY, keeping black text sharp!
          var mulGsActive = false;
          try {
            var mulGsKey = PDFLib.PDFName.of('GS_HL_MUL');
            if (!outPage._hasMulGs) {
              var mulGsDict = outDoc.context.obj({ Type: 'ExtGState', BM: PDFLib.PDFName.of('Multiply') });
              var mulGsRef = outDoc.context.register(mulGsDict);
              outPage.node.setExtGState(mulGsKey, mulGsRef);
              outPage._hasMulGs = true;
            }
            var setGsOp = (typeof PDFLib.setGraphicsState === 'function')
              ? PDFLib.setGraphicsState(mulGsKey)
              : PDFLib.PDFOperator.of(PDFLib.PDFOperatorNames.SetGraphicsStateParams, [mulGsKey]);
            outPage.pushOperators(PDFLib.pushGraphicsState(), setGsOp);
            mulGsActive = true;
          } catch (_) {}

          if (ov.mode === 'smart' && ov.rects && ov.rects.length) {
            var hlRgb = hexToRgb01(ov.color || '#fff033');
            ov.rects.forEach(function (sr) {
              var rx = pdfX + sr.x * pdfW;
              var rw = sr.w * pdfW;
              var rh = sr.h * pdfH;
              var ry = pdfY + pdfH - (sr.y + sr.h) * pdfH;
              outPage.drawRectangle({ x: rx, y: ry, width: rw, height: rh, color: hlRgb, opacity: hlOp });
            });
          } else if (ov.mode === 'freehand' || ov.mode === 'line') {
            var hlPng = await outDoc.embedPng(renderAnnotationOverlayToPngDataUrl(ov, pdfW, pdfH));
            outPage.drawImage(hlPng, { x: pdfX, y: pdfY, width: pdfW, height: pdfH });
          } else {
            outPage.drawRectangle({
              x: pdfX, y: pdfY, width: pdfW, height: pdfH,
              color: hexToRgb01(ov.color || '#fff033'),
              opacity: hlOp
            });
          }

          if (mulGsActive) {
            try { outPage.pushOperators(PDFLib.popGraphicsState()); } catch (_) {}
          }
        } else if (ov.type === 'pen') {
          var penPng = await outDoc.embedPng(renderAnnotationOverlayToPngDataUrl(ov, pdfW, pdfH));
          outPage.drawImage(penPng, { x: pdfX, y: pdfY, width: pdfW, height: pdfH });
        } else if (ov.type === 'shape') {
          var shOp = (ov.opacity !== undefined ? ov.opacity : 100) / 100;
          var sColor = hexToRgb01(ov.strokeColor || '#e5484d');
          var sW = ov.strokeWidth || 2.5;
          var fColor = ov.fillEnabled ? hexToRgb01(ov.fillColor || '#5b7cff') : undefined;
          var fOp = ov.fillEnabled ? shOp * 0.35 : undefined;
          var isSimpleSolid = (!ov.rotate && (!ov.strokeDash || ov.strokeDash === 'solid'));

          if (isSimpleSolid && ov.kind === 'rect') {
            outPage.drawRectangle({
              x: pdfX, y: pdfY, width: pdfW, height: pdfH,
              color: fColor, opacity: fOp,
              borderColor: sColor, borderWidth: sW, borderOpacity: shOp
            });
          } else if (isSimpleSolid && ov.kind === 'ellipse') {
            outPage.drawEllipse({
              x: pdfX + pdfW / 2, y: pdfY + pdfH / 2,
              xScale: pdfW / 2, yScale: pdfH / 2,
              color: fColor, opacity: fOp,
              borderColor: sColor, borderWidth: sW, borderOpacity: shOp
            });
          } else if (isSimpleSolid && (ov.kind === 'line' || ov.kind === 'arrow')) {
            var lx1 = pdfX + (ov.x1r !== undefined ? ov.x1r : 0) * pdfW;
            var ly1 = pdfY + (1 - (ov.y1r !== undefined ? ov.y1r : 1)) * pdfH;
            var lx2 = pdfX + (ov.x2r !== undefined ? ov.x2r : 1) * pdfW;
            var ly2 = pdfY + (1 - (ov.y2r !== undefined ? ov.y2r : 0)) * pdfH;
            outPage.drawLine({
              start: { x: lx1, y: ly1 }, end: { x: lx2, y: ly2 },
              thickness: sW, color: sColor, opacity: shOp
            });
            if (ov.kind === 'arrow') {
              var ang = Math.atan2(ly2 - ly1, lx2 - lx1);
              var hLen = Math.max(10, sW * 4.2);
              var sp = Math.PI / 6.5;
              outPage.drawLine({
                start: { x: lx2, y: ly2 },
                end: { x: lx2 - hLen * Math.cos(ang - sp), y: ly2 - hLen * Math.sin(ang - sp) },
                thickness: sW, color: sColor, opacity: shOp
              });
              outPage.drawLine({
                start: { x: lx2, y: ly2 },
                end: { x: lx2 - hLen * Math.cos(ang + sp), y: ly2 - hLen * Math.sin(ang + sp) },
                thickness: sW, color: sColor, opacity: shOp
              });
            }
          } else {
            // 4x supersampled transparent PNG for new shapes, dashed/dotted & unclipped center-rotated shapes
            var unrotOv = ov.rotate ? Object.assign({}, ov, { rotate: 0 }) : ov;
            var shapePng = await outDoc.embedPng(renderAnnotationOverlayToPngDataUrl(unrotOv, pdfW, pdfH));
            var shDeg = -(ov.rotate || 0);
            if (shDeg !== 0) {
              var shRad = (shDeg * Math.PI) / 180;
              var shCx = pdfX + pdfW / 2;
              var shCy = pdfY + pdfH / 2;
              var shDx = shCx + (-pdfW / 2) * Math.cos(shRad) - (-pdfH / 2) * Math.sin(shRad);
              var shDy = shCy + (-pdfW / 2) * Math.sin(shRad) + (-pdfH / 2) * Math.cos(shRad);
              outPage.drawImage(shapePng, { x: shDx, y: shDy, width: pdfW, height: pdfH, rotate: PDFLib.degrees(shDeg) });
            } else {
              outPage.drawImage(shapePng, { x: pdfX, y: pdfY, width: pdfW, height: pdfH });
            }
          }
        }
      }
    }

    var combinedOutlinesMain = buildCombinedPdfOutlineTree();
    if (combinedOutlinesMain.length) {
      writePdfOutlinesToDoc(outDoc, combinedOutlinesMain, pageUidToRefMap);
    }
    // Embed editable Note Project JSON inside the PDF so reopening restores templates + editable strokes/photos!
    var hasNotePages = !!(state.docMeta.isNote || targetPages.some(function (p) { return p.isBlank; }));
    if (hasNotePages && typeof outDoc.attach === 'function') {
      try {
        var projPayload = {
          version: 3,
          isNote: !!state.docMeta.isNote,
          noteConfig: state.docMeta.noteConfig || { template: 'blank', bgColor: '#ffffff', widthPt: 595.28, heightPt: 841.89 },
          pages: targetPages.map(function (p, idx) {
            if (p.isBlank) {
              return {
                idx: idx,
                kind: 'note',
                blankW: p.blankW || 595.28,
                blankH: p.blankH || 841.89,
                noteTemplate: p.noteTemplate || 'blank',
                noteBgColor: p.noteBgColor || '#ffffff',
                rotation: p.rotation || 0,
                overlays: p.overlays || []
              };
            }
            return { idx: idx, kind: 'pdf', rotation: 0 };
          })
        };
        var projBytes = new TextEncoder().encode(JSON.stringify(projPayload));
        await outDoc.attach(projBytes, PDF_KE_COOL_PROJECT_FILE, {
          mimeType: 'application/json',
          description: 'PDF KE COOL Editable Note Project Data'
        });
      } catch (_) {}
    }
    var builtBytes = await outDoc.save({ useObjectStreams: willEncrypt ? false : (compat === 'streams') });
    if (willEncrypt) {
      setLoading(true, '128-bit PDF 암호화 적용 중...');
      return encryptPdfBytesRC4_128(builtBytes, effectiveSec);
    }
    return builtBytes;
  }

  /* =========================================================================
   * 9. SAVE TO DRIVE (COPY / OVERWRITE), LOCAL DOWNLOAD, PRINT, IMG EXPORT
   * ========================================================================= */
  function triggerBlobDownload(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
  }

  async function executeSave() {
    var filename = $('saveFileName').value.trim() || 'PDF_KE_COOL.pdf';
    if (!filename.toLowerCase().endsWith('.pdf')) filename += '.pdf';

    var isOptimize = (state.saveDialogKind === 'optimize');
    var optMode = isOptimize ? document.querySelector('input[name="optMode"]:checked').value : 'normal';
    var compat = isOptimize ? $('savePdfCompat').value : 'streams';
    var resampleDpi = Number($('optResampleDpi').value);
    var resampleQuality = Number($('optResampleQuality').value) / 100;

    closeModal('modalExportHub');
    setLoading(true, isOptimize ? 'PDF 최적화 생성 준비 중...' : 'PDF 저장 준비 중...');
    try {
      var pdfBytes = await buildFinalPdfBytes(state.pages, {
        optMode: optMode,
        compat: compat,
        resampleDpi: resampleDpi,
        resampleQuality: resampleQuality,
        applySecurity: true
      });
      var modeNote = isOptimize ? ' · 최적화됨' : '';
      var secTag = '';
      if (state.security.mode === 'keep' && state.docMeta.wasEncrypted) secTag = ' · 기존 암호 유지';
      else if (state.security.mode === 'encrypt' && state.security.userPassword) secTag = ' · 암호화됨';
      else if (state.docMeta.wasEncrypted && state.security.mode === 'none') secTag = ' · 암호 해제됨';
      var secNote = modeNote + secTag;

      if (state.saveTarget === 'local') {
        var savedViaHandle = false;
        // Try overwriting previously chosen local file handle if browser/sandbox permits File System Access API
        if (state.docMeta.localFileHandle && typeof state.docMeta.localFileHandle.createWritable === 'function') {
          try {
            var wr = await state.docMeta.localFileHandle.createWritable();
            await wr.write(new Blob([pdfBytes], { type: 'application/pdf' }));
            await wr.close();
            savedViaHandle = true;
            toast('로컬 원본 파일 덮어쓰기 완료 (' + formatBytes(pdfBytes.byteLength) + secNote + ')', 'success');
          } catch (_) {
            state.docMeta.localFileHandle = null;
          }
        } else if (typeof window.showSaveFilePicker === 'function') {
          try {
            var handle = await window.showSaveFilePicker({
              suggestedName: filename,
              types: [{ description: 'PDF 문서', accept: { 'application/pdf': ['.pdf'] } }]
            });
            var wrNew = await handle.createWritable();
            await wrNew.write(new Blob([pdfBytes], { type: 'application/pdf' }));
            await wrNew.close();
            state.docMeta.localFileHandle = handle;
            savedViaHandle = true;
            toast('로컬 파일 저장 완료 — 다음 저장부터 같은 파일에 덮어쓰기됩니다 (' + formatBytes(pdfBytes.byteLength) + secNote + ')', 'success');
          } catch (pickerErr) {
            if (pickerErr && pickerErr.name === 'AbortError') {
              toast('로컬 저장이 취소되었습니다.', 'warn');
              return;
            }
          }
        }
        if (!savedViaHandle) {
          triggerBlobDownload(new Blob([pdfBytes], { type: 'application/pdf' }), filename);
          toast('로컬 다운로드 완료 (' + formatBytes(pdfBytes.byteLength) + secNote + ')', 'success');
        }
      } else {
        var driveMode = document.querySelector('input[name="driveSaveMode"]:checked').value;
        if (driveMode === 'overwrite' && state.docMeta.driveFileId) {
          setLoading(true, 'Google 드라이브 원본 파일 덮어쓰기 중...');
          await driveFetch(
            'https://www.googleapis.com/upload/drive/v3/files/' + state.docMeta.driveFileId + '?uploadType=media&supportsAllDrives=true',
            {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/pdf' },
              body: new Blob([pdfBytes], { type: 'application/pdf' })
            }
          );
          toast('드라이브 원본 파일 업데이트 완료 (' + formatBytes(pdfBytes.byteLength) + secNote + ')', 'success');
        } else {
          setLoading(true, 'Google 드라이브에 "' + filename + '" 저장 중...');
          var boundary = '-------PDFKeCoolBoundary' + Date.now();
          var metadata = {
            name: filename,
            mimeType: 'application/pdf',
            parents: [state.docMeta.driveParentId || state.driveRootId || 'root']
          };
          var bodyBlob = new Blob([
            '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
            JSON.stringify(metadata),
            '\r\n--' + boundary + '\r\nContent-Type: application/pdf\r\n\r\n',
            pdfBytes,
            '\r\n--' + boundary + '--'
          ]);
          var res = await driveFetch(
            'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name&supportsAllDrives=true',
            {
              method: 'POST',
              headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
              body: bodyBlob
            }
          );
          var created = await res.json();
          if (state.docMeta.isNote && !state.docMeta.driveFileId && created && created.id) {
            state.docMeta.source = 'drive';
            state.docMeta.driveFileId = created.id;
            state.docMeta.name = created.name || filename;
            syncCurrentStateToTab();
            renderDocTabs();
          }
          toast('드라이브 저장 완료: ' + created.name + ' (' + formatBytes(pdfBytes.byteLength) + secNote + ')', 'success');
        }
      }
    } catch (err) {
      console.error(err);
      toast('저장 실패: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  async function executePrint() {
    if (!state.pages.length) return;
    setLoading(true, '인쇄용 PDF 생성 중...');
    try {
      var pdfBytes = await buildFinalPdfBytes(state.pages, {
        optMode: 'structure', compat: 'streams', applySecurity: false
      });
      var blobUrl = URL.createObjectURL(new Blob([pdfBytes], { type: 'application/pdf' }));
      var win = window.open(blobUrl, '_blank');
      if (!win) {
        toast('팝업이 차단되었습니다. 브라우저 팝업 허용 후 다시 시도하세요.', 'warn');
      } else {
      }
    } catch (err) {
      toast('인쇄 준비 실패: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  async function executeHighResImageExport() {
    var format = $('imgExportFormat').value;
    var ext = format === 'image/png' ? 'png' : 'jpg';
    var dpi = Number($('imgExportDpi').value);
    var scope = $('imgExportScope').value;

    var targets = [];
    if (scope === 'current') {
      targets = [{ page: state.pages[state.currentPageIdx], num: state.currentPageIdx + 1, idx: state.currentPageIdx }];
    } else if (scope === 'selected') {
      targets = state.pages
        .map(function (p, idx) { return { page: p, num: idx + 1, idx: idx }; })
        .filter(function (x) { return state.selectedPageUids.has(x.page.uid); });
      if (!targets.length) return toast('좌측 썸네일에서 출력할 페이지를 먼저 체크하세요.', 'warn');
    } else {
      targets = state.pages.map(function (p, idx) { return { page: p, num: idx + 1, idx: idx }; });
    }

    closeModal('modalExportHub');
    setLoading(true, '고해상도(' + dpi + ' DPI) 이미지 변환 중...');
    try {
      var pdfExtRe = new RegExp('\\.pdf$', 'i');
      var baseName = (state.docMeta.name || 'document').replace(pdfExtRe, '');
      if (targets.length === 1) {
        var rSingle = await renderFinalPageToCanvas(targets[0].page, dpi, targets[0].idx);
        var blobSingle = await new Promise(function (resolve) { rSingle.canvas.toBlob(resolve, format, 0.94); });
        triggerBlobDownload(blobSingle, baseName + '_' + targets[0].num + '.' + ext);
      } else {
        var zip = new JSZip();
        for (var i = 0; i < targets.length; i++) {
          setLoading(true, '고해상도(' + dpi + ' DPI) 변환 중... (' + (i + 1) + ' / ' + targets.length + ')');
          var rMulti = await renderFinalPageToCanvas(targets[i].page, dpi, targets[i].idx);
          var blobMulti = await new Promise(function (resolve) { rMulti.canvas.toBlob(resolve, format, 0.94); });
          zip.file(baseName + '_' + targets[i].num + '.' + ext, blobMulti);
        }
        setLoading(true, 'ZIP 파일 압축 중...');
        var zipBlob = await zip.generateAsync({ type: 'blob' });
        triggerBlobDownload(zipBlob, baseName + '_images.zip');
      }
      toast('고해상도 이미지 출력 완료 (' + targets.length + '페이지, ' + dpi + ' DPI)', 'success');
    } catch (err) {
      toast('이미지 출력 실패: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  async function extractPagesToPdf(pagesToExtract, label) {
    if (!pagesToExtract.length) return toast('추출할 페이지를 선택하세요.', 'warn');
    setLoading(true, pagesToExtract.length + '개 페이지 추출 중...');
    try {
      var bytes = await buildFinalPdfBytes(pagesToExtract, {
        optMode: 'structure', compat: 'streams', applySecurity: true
      });
      var pdfExtRe = new RegExp('\\.pdf$', 'i');
      var baseName = (state.docMeta.name || 'document').replace(pdfExtRe, '');
      triggerBlobDownload(new Blob([bytes], { type: 'application/pdf' }), baseName + '_' + label + '.pdf');
      toast(pagesToExtract.length + '페이지 PDF 추출 완료', 'success');
    } catch (err) {
      toast('추출 실패: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  /* =========================================================================
   * 10. SIGNATURE PAD (BEZIER DRAW + TYPE + WHITE-BG REMOVAL UPLOAD)
   * ========================================================================= */
  function initSignaturePad() {
    var canvas = $('sigCanvas');
    var ctx = canvas.getContext('2d');
    var drawing = false;
    var lastPt = null;

    function getPt(e) {
      var rect = canvas.getBoundingClientRect();
      var clientX = e.touches ? e.touches[0].clientX : e.clientX;
      var clientY = e.touches ? e.touches[0].clientY : e.clientY;
      return {
        x: (clientX - rect.left) * (canvas.width / rect.width),
        y: (clientY - rect.top) * (canvas.height / rect.height)
      };
    }

    function start(e) {
      e.preventDefault();
      drawing = true;
      lastPt = getPt(e);
      ctx.beginPath();
      ctx.arc(lastPt.x, lastPt.y, Number($('sigStrokeWidth').value) / 2, 0, Math.PI * 2);
      ctx.fillStyle = state.sigInkColor;
      ctx.fill();
    }

    function move(e) {
      if (!drawing) return;
      e.preventDefault();
      var pt = getPt(e);
      ctx.beginPath();
      ctx.moveTo(lastPt.x, lastPt.y);
      var midX = (lastPt.x + pt.x) / 2;
      var midY = (lastPt.y + pt.y) / 2;
      ctx.quadraticCurveTo(lastPt.x, lastPt.y, midX, midY);
      ctx.lineTo(pt.x, pt.y);
      ctx.strokeStyle = state.sigInkColor;
      ctx.lineWidth = Number($('sigStrokeWidth').value);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
      lastPt = pt;
    }

    function end() { drawing = false; lastPt = null; }

    canvas.addEventListener('mousedown', start);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', end);
    canvas.addEventListener('touchstart', start, { passive: false });
    canvas.addEventListener('touchmove', move, { passive: false });
    canvas.addEventListener('touchend', end);

    $('btnClearSigPad').onclick = function () { ctx.clearRect(0, 0, canvas.width, canvas.height); };

    document.querySelectorAll('.sig-color-btn').forEach(function (btn) {
      btn.onclick = function () {
        state.sigInkColor = btn.dataset.ink;
      };
    });
  }

  function trimTransparentCanvas(srcCanvas) {
    var ctx = srcCanvas.getContext('2d');
    var width = srcCanvas.width;
    var height = srcCanvas.height;
    var data = ctx.getImageData(0, 0, width, height).data;
    var minX = width, minY = height, maxX = 0, maxY = 0, found = false;
    for (var y = 0; y < height; y++) {
      for (var x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] > 10) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          found = true;
        }
      }
    }
    if (!found) return null;
    var pad = 8;
    var sx = Math.max(0, minX - pad), sy = Math.max(0, minY - pad);
    var sw = Math.min(width - sx, maxX - minX + pad * 2);
    var sh = Math.min(height - sy, maxY - minY + pad * 2);
    var out = document.createElement('canvas');
    out.width = sw;
    out.height = sh;
    out.getContext('2d').drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
    return out.toDataURL('image/png');
  }

  async function processUploadedSigImage(file) {
    var url = URL.createObjectURL(file);
    var img = await loadImage(url);
    URL.revokeObjectURL(url);
    var c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    var ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);

    if ($('sigRemoveWhiteBg').checked) {
      var imgData = ctx.getImageData(0, 0, c.width, c.height);
      var d = imgData.data;
      for (var i = 0; i < d.length; i += 4) {
        if (d[i] > 230 && d[i + 1] > 230 && d[i + 2] > 230) {
          d[i + 3] = 0;
        }
      }
      ctx.putImageData(imgData, 0, 0);
    }

    state.sigUploadDataUrl = c.toDataURL('image/png');
    $('sigUploadPreview').src = state.sigUploadDataUrl;
    $('sigUploadPreview').classList.remove('hidden');
    $('sigUploadEmpty').classList.add('hidden');
  }

  function insertSignatureToCurrentPage() {
    if (!state.pages.length) return;
    var dataUrl = null;
    if (state.sigTab === 'draw') {
      dataUrl = trimTransparentCanvas($('sigCanvas'));
      if (!dataUrl) return toast('서명 패드에 서명을 먼저 그려주세요.', 'warn');
    } else if (state.sigTab === 'type') {
      var txt = $('sigTypeInput').value.trim();
      if (!txt) return toast('서명할 텍스트를 입력하세요.', 'warn');
      var c = document.createElement('canvas');
      c.width = 640;
      c.height = 180;
      var ctx = c.getContext('2d');
      ctx.font = '700 84px ' + $('sigTypeFont').value;
      ctx.fillStyle = $('sigTypeColor').value;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(txt, 320, 90);
      dataUrl = trimTransparentCanvas(c);
    } else {
      dataUrl = state.sigUploadDataUrl;
      if (!dataUrl) return toast('서명/도장 이미지를 선택하세요.', 'warn');
    }

    var p = state.pages[state.currentPageIdx];
    var ov = {
      id: uid(),
      type: 'signature',
      x: 0.62,
      y: 0.78,
      w: 0.24,
      h: 0.11,
      dataUrl: dataUrl,
      opacity: 100,
      rotate: 0
    };
    p.overlays.push(ov);
    state.selectedOverlayId = ov.id;
    closeModal('modalSig');
    setTool('select');
    pushHistory();
    renderCurrentPage();
  }

  /* =========================================================================
   * 11. TOOL SWITCHING, MODALS & KEYBOARD SHORTCUTS
   * ========================================================================= */
  function setTool(tool) {
    if (tool === 'highlight') {
      state.penTool.activeMode = 'highlighter';
      state.penTool.lastDrawMode = 'highlighter';
      tool = 'pen';
    }
    state.tool = tool;
    document.querySelectorAll('.tool-btn[data-tool]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.tool === tool);
    });
    var vp = $('viewport');
    vp.classList.toggle('mode-hand', tool === 'hand');
    vp.classList.toggle('mode-text', tool === 'text');
    vp.classList.toggle('mode-pen', tool === 'pen');
    vp.classList.toggle('mode-shape', tool === 'shape');
    vp.classList.toggle('mode-snapshot', tool === 'snapshot');
    var isDraw = (tool === 'pen' || tool === 'shape' || tool === 'snapshot');
    $('textSelectLayer').classList.toggle('active', tool === 'select');
    if ($('linkLayer')) $('linkLayer').classList.toggle('active', tool === 'select');
    $('textDetectLayer').classList.toggle('active', tool === 'text');
    $('drawPreviewLayer').classList.toggle('active', isDraw);
    $('drawPreviewLayer').classList.toggle('cursor-eraser', tool === 'pen' && state.penTool.activeMode === 'eraser');
    if (!(tool === 'pen' && state.penTool.activeMode === 'eraser')) clearAllEraserHoverPreviews();
    $('overlayLayer').classList.toggle('drawing-inactive', isDraw);

    if (isDraw) {
      state.selectedOverlayId = null;
      $('overlayLayer').querySelectorAll('.overlay-item').forEach(function (n) { n.classList.remove('selected'); });
      if (state.dualView.dualSelected) {
        state.dualView.dualSelected = null;
        document.querySelectorAll('#dualPanesWrap .overlay-item.selected').forEach(function (n) { n.classList.remove('selected'); });
      }
    }
    syncStylusOnlyUI();
    syncDualViewToolLayers();
    if (tool === 'pen' && state.wsMode === 'edit' && state.penTool.presetPopoverPinned && !state.organizerActive && !state.dualView.organizerActive) {
      openPenPresetPopover();
    }
    renderPenPresetsUI();
    updateInspector(null);
  }

  function rotateCurrentPage(delta) {
    if (!state.pages.length) return;
    var p = state.pages[state.currentPageIdx];
    p.rotation = ((p.rotation + delta) % 360 + 360) % 360;
    pushHistory();
    renderThumbnails('thumbList');
    renderCurrentPage();
  }

  function openWatermarkModal() {
    if (!state.pages.length) return toast('먼저 PDF 파일을 열어주세요.', 'warn');
    var wm = state.watermark;
    $('wmEnabled').checked = !!wm.enabled;
    $('wmText').value = wm.text || '';
    $('wmFont').value = wm.fontKey || 'sys:Malgun Gothic';
    $('wmFontSize').value = wm.fontSize || 48;
    $('wmSizeVal').textContent = (wm.fontSize || 48) + 'pt';
    $('wmColor').value = wm.color || '#051766';
    $('wmColorHex').textContent = (wm.color || '#051766').toUpperCase();
    $('wmImgScale').value = wm.imageScale || 45;
    $('wmImgScaleVal').textContent = (wm.imageScale || 45) + '%';
    $('wmImgName').textContent = wm.imageName || '선택된 이미지 없음';
    $('wmLayout').value = wm.layout || 'center';
    $('wmScope').value = wm.scope || 'all';
    $('wmOpacity').value = wm.opacity || 20;
    $('wmOpacityVal').textContent = (wm.opacity || 20) + '%';
    $('wmAngle').value = wm.angle !== undefined ? wm.angle : -45;
    $('wmAngleVal').textContent = (wm.angle !== undefined ? wm.angle : -45) + '°';

    document.querySelectorAll('[data-wmtab]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.wmtab === wm.type);
    });
    $('wmTabText').classList.toggle('hidden', wm.type !== 'text');
    $('wmTabImage').classList.toggle('hidden', wm.type !== 'image');
    updateWatermarkStatusUI();
    openModal('modalWatermark');
  }

  function syncSecurityModalCards(modeVal) {
    $('cardSecKeep').classList.toggle('selected', modeVal === 'keep');
    $('cardSecNone').classList.toggle('selected', modeVal === 'none');
    $('cardSecEncrypt').classList.toggle('selected', modeVal === 'encrypt');
    $('secEncryptFields').classList.toggle('hidden', modeVal !== 'encrypt');
  }

  function openSecurityModal(fromSaveModal) {
    if (!state.pages.length) return toast('먼저 PDF 파일을 열어주세요.', 'warn');
    state.returnToSaveAfterSecurity = !!fromSaveModal;
    var hasOrigEnc = !!state.docMeta.wasEncrypted;
    $('secOriginalNotice').classList.toggle('hidden', !hasOrigEnc);
    $('cardSecKeep').classList.toggle('hidden', !hasOrigEnc);
    $('secNoneLabel').textContent = hasOrigEnc ? '암호 해제 (비밀번호 제거 후 저장)' : '암호 없음 (비밀번호 없이 열기)';
    $('secNoneDesc').textContent = hasOrigEnc
      ? '저장 시 비밀번호를 제거합니다. (※ 브라우저 기반 복호화 특성상 페이지가 300 DPI 이미지로 재구성됩니다)'
      : '비밀번호 보호 없이 일반 PDF로 저장합니다.';
    $('secEncryptLabel').textContent = hasOrigEnc
      ? '새 암호 설정 (비밀번호 및 권한 변경)'
      : '암호 설정 (128-bit PDF 표준 보안 암호화)';

    var curMode = state.security.mode || (hasOrigEnc ? 'keep' : 'none');
    if (curMode === 'keep' && !hasOrigEnc) curMode = 'none';
    var keepRadio = document.querySelector('input[name="secMode"][value="keep"]');
    var noneRadio = document.querySelector('input[name="secMode"][value="none"]');
    var encRadio = document.querySelector('input[name="secMode"][value="encrypt"]');
    if (keepRadio) keepRadio.checked = (curMode === 'keep');
    if (noneRadio) noneRadio.checked = (curMode === 'none');
    if (encRadio) encRadio.checked = (curMode === 'encrypt');
    syncSecurityModalCards(curMode);

    $('secUserPwd').value = state.security.userPassword || '';
    $('secUserPwdConfirm').value = state.security.userPassword || '';
    $('secOwnerPwd').value = state.security.ownerPassword || '';
    $('secUserPwd').type = 'password';
    $('secUserPwdConfirm').type = 'password';
    $('secOwnerPwd').type = 'password';
    $('btnToggleSecPwd').textContent = '보기';
    $('permPrint').checked = !!state.security.allowPrint;
    $('permCopy').checked = !!state.security.allowCopy;
    $('permModify').checked = !!state.security.allowModify;
    openModal('modalSecurity');
  }

  function buildSuggestedSaveFilename(isOpt) {
    var pdfExtRe = new RegExp('\\.pdf$', 'i');
    var base = (state.docMeta.name || 'document.pdf').replace(pdfExtRe, '');
    if (state.security.mode === 'encrypt' && state.security.userPassword) {
      return base + (isOpt ? '_opt_protected.pdf' : '_protected.pdf');
    }
    if (state.docMeta.wasEncrypted && state.security.mode === 'none') {
      return base + (isOpt ? '_opt_unlocked.pdf' : '_unlocked.pdf');
    }
    if (state.docMeta.isNote && !isOpt) return base + '.pdf';
    return base + (isOpt ? '_optimized.pdf' : '_edited.pdf');
  }

  function closeSecurityModalAndReturn() {
    closeModal('modalSecurity');
    if (state.returnToSaveAfterSecurity) {
      state.returnToSaveAfterSecurity = false;
      updateSecurityStatusUI();
      $('saveFileName').value = buildSuggestedSaveFilename(state.saveDialogKind === 'optimize');
      openModal('modalExportHub');
    }
  }

  function bindAllEvents() {
    // Theme (Default: Light)
    try {
      var savedTheme = localStorage.getItem('pdf_ke_cool_theme_v2');
      if (savedTheme === 'dark') applyTheme('dark', false);
      else applyTheme('light', false);
    } catch (_) {
      applyTheme('light', false);
    }
    $('btnThemeToggle').onclick = toggleTheme;
    $('btnDarkPdfToggle').onclick = toggleDarkPdfMode;

    // Load Recent Opened Files History
    loadRecentClosedMetadata();
    $('btnClearRecentHistory').onclick = function () {
      state.recentClosed = [];
      state.recentMemoryBytes.clear();
      clearRecentIdb();
      persistRecentClosedMetadata();
      renderRecentFilesModal();
    };

    // Credit / About Modal & Copy Contact Email
    $('btnOpenAbout').onclick = function () {
      hideGlobalTooltip();
      openModal('modalAbout');
    };
    $('btnCopyContactEmail').onclick = function () {
      var email = 'shinhwajeong@koreanair.com';
      var btn = $('btnCopyContactEmail');
      function markCopied() {
        btn.textContent = '복사됨 ✓';
        setTimeout(function () { btn.textContent = '메일 주소 복사'; }, 1400);
      }
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(email).then(markCopied).catch(function () {});
      } else {
        var tmp = document.createElement('textarea');
        tmp.value = email;
        document.body.appendChild(tmp);
        tmp.select();
        try { document.execCommand('copy'); markCopied(); } catch (_) {}
        tmp.remove();
      }
    };

    // Password Prompt Visibility Toggle
    $('btnTogglePromptPwd').onclick = function () {
      var inp = $('pwdPromptInput');
      var show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      $('btnTogglePromptPwd').textContent = show ? '숨김' : '보기';
    };

    // Left & Right Panel Toggle + Left Panel Drag Resizer
    function triggerFitReRenderIfNeeded() {
      if (state.pages.length && state.zoomMode !== 'manual') {
        setTimeout(function () { renderCurrentPage(); }, 210);
      }
    }
    function syncPanelToggleButtonsUI() {
      var lOpen = !$('leftPanel').classList.contains('collapsed');
      var rOpen = !$('rightPanel').classList.contains('collapsed');
      $('btnToggleLeft').classList.toggle('active', lOpen);
      $('btnToggleRight').classList.toggle('active', rOpen);
    }
    if (typeof MutationObserver !== 'undefined') {
      var panelObs = new MutationObserver(syncPanelToggleButtonsUI);
      panelObs.observe($('leftPanel'), { attributes: true, attributeFilter: ['class'] });
      panelObs.observe($('rightPanel'), { attributes: true, attributeFilter: ['class'] });
    }
    syncPanelToggleButtonsUI();

    $('btnToggleLeft').onclick = function () {
      $('leftPanel').classList.toggle('collapsed');
      syncPanelToggleButtonsUI();
      setTimeout(positionPenPresetPopover, 200);
      triggerFitReRenderIfNeeded();
    };
    $('btnToggleRight').onclick = function () {
      $('rightPanel').classList.toggle('collapsed');
      syncPanelToggleButtonsUI();
      triggerFitReRenderIfNeeded();
    };

    // Restore persisted left panel width & wire drag resizer (Req 6)
    (function initLeftPanelResizer() {
      var leftEl = $('leftPanel');
      var resizerEl = $('leftPanelResizer');
      if (!leftEl || !resizerEl) return;
      try {
        var savedW = parseInt(localStorage.getItem('pdf_ke_cool_left_panel_w_v1'), 10);
        if (!isNaN(savedW) && savedW >= 200 && savedW <= 560) {
          leftEl.style.width = savedW + 'px';
        }
      } catch (_) {}

      var dragging = false;
      var startX = 0;
      var startW = 260;

      resizerEl.addEventListener('mousedown', function (e) {
        if (leftEl.classList.contains('collapsed')) return;
        e.preventDefault();
        dragging = true;
        startX = e.clientX;
        startW = leftEl.getBoundingClientRect().width;
        leftEl.classList.add('resizing');
        resizerEl.classList.add('dragging');
        document.body.style.cursor = 'col-resize';
      });

      window.addEventListener('mousemove', function (e) {
        if (!dragging) return;
        var nextW = Math.max(200, Math.min(560, Math.round(startW + (e.clientX - startX))));
        leftEl.style.width = nextW + 'px';
        positionPenPresetPopover();
      });

      window.addEventListener('mouseup', function () {
        if (!dragging) return;
        dragging = false;
        leftEl.classList.remove('resizing');
        resizerEl.classList.remove('dragging');
        document.body.style.cursor = '';
        var finalW = Math.round(leftEl.getBoundingClientRect().width);
        try { localStorage.setItem('pdf_ke_cool_left_panel_w_v1', String(finalW)); } catch (_) {}
        if (state.pages.length && state.zoomMode !== 'manual') renderCurrentPage();
      });

      resizerEl.addEventListener('dblclick', function () {
        leftEl.style.width = '260px';
        try { localStorage.setItem('pdf_ke_cool_left_panel_w_v1', '260'); } catch (_) {}
        if (state.pages.length && state.zoomMode !== 'manual') renderCurrentPage();
      });
    })();

    document.querySelectorAll('.panel-tab').forEach(function (tab) {
      tab.onclick = function () {
        document.querySelectorAll('.panel-tab').forEach(function (t) { t.classList.remove('active'); });
        tab.classList.add('active');
        var mode = tab.dataset.ltab;
        $('tabThumbs').classList.toggle('hidden', mode !== 'thumbs');
        $('tabOutline').classList.toggle('hidden', mode !== 'outline');
        $('tabBookmarks').classList.toggle('hidden', mode !== 'bookmarks');
        $('tabSearch').classList.toggle('hidden', mode !== 'search');
        if (mode === 'search') $('searchInput').focus();
        else if (mode === 'outline') renderOutlineTree();
        else if (mode === 'bookmarks') renderBookmarksList();
      };
    });

    // Modal Closers
    document.querySelectorAll('[data-close]').forEach(function (btn) {
      btn.onclick = function () { closeModal(btn.dataset.close); };
    });

    // Unified Open Hub Modal (Recent + Google Drive + Local PC / Merge)
    function openLocal() { $('fileInputLocal').click(); }
    function openMerge() { $('fileInputMerge').click(); }

    function switchOpenHubTab(tabName) {
      var t = (tabName === 'drive' || tabName === 'local') ? tabName : 'recent';
      document.querySelectorAll('#openHubTabs .hub-tab').forEach(function (b) {
        b.classList.toggle('active', b.dataset.opentab === t);
      });
      $('openTabRecent').classList.toggle('hidden', t !== 'recent');
      $('openTabDrive').classList.toggle('hidden', t !== 'drive');
      $('openTabLocal').classList.toggle('hidden', t !== 'local');
      $('openFooterRecent').classList.toggle('hidden', t !== 'recent');
      $('openFooterDrive').classList.toggle('hidden', t !== 'drive');
      $('openFooterLocal').classList.toggle('hidden', t !== 'local');

      if (t === 'recent') {
        renderRecentFilesModal();
      } else if (t === 'drive') {
        state.drivePath = [{ id: state.driveRootId || 'root', name: '내 드라이브' }];
        loadDriveFolder(state.driveRootId || 'root', null, false);
      } else if (t === 'local') {
        var hasDoc = state.pages.length > 0;
        $('btnOpenMergeLocalDirect').classList.toggle('hidden', !hasDoc);
      }
    }

    function openOpenHubModal(preferredTab) {
      var startTab = preferredTab || (state.recentClosed.length > 0 ? 'recent' : 'drive');
      openModal('modalOpenHub');
      switchOpenHubTab(startTab);
    }

    document.querySelectorAll('#openHubTabs .hub-tab').forEach(function (b) {
      b.onclick = function () { switchOpenHubTab(b.dataset.opentab); };
    });

    $('btnOpenHub').onclick = function () { openOpenHubModal(); };
    $('btnTabAddLocal').onclick = function () { openOpenHubModal(); };
    $('btnEmptyDrive').onclick = function () { openOpenHubModal('drive'); };
    $('btnEmptyLocal').onclick = openLocal;
    $('btnOpenLocalDirect').onclick = function () {
      closeModal('modalOpenHub');
      openLocal();
    };
    $('btnOpenMergeLocalDirect').onclick = function () {
      closeModal('modalOpenHub');
      openMerge();
    };
    $('orgMergeFile').onclick = openMerge;

    $('fileInputLocal').onchange = async function (e) {
      var fileList = e.target.files;
      for (var i = 0; i < fileList.length; i++) {
        var f = fileList[i];
        await loadPdfBytes(new Uint8Array(await f.arrayBuffer()), f.name, { isMerge: false, source: 'local' });
      }
      e.target.value = '';
    };

    $('fileInputMerge').onchange = async function (e) {
      var fileList = e.target.files;
      for (var i = 0; i < fileList.length; i++) {
        var f = fileList[i];
        await loadPdfBytes(new Uint8Array(await f.arrayBuffer()), f.name, { isMerge: true, source: 'local' });
      }
      if (state.organizerActive) { renderThumbnails('organizerGrid'); updateOrganizerCountInfo(); }
      e.target.value = '';
    };
    $('btnDriveHome').onclick = function () {
      state.drivePath = [{ id: state.driveRootId || 'root', name: '내 드라이브' }];
      loadDriveFolder(state.driveRootId || 'root', null, false);
    };
    $('btnDriveRecent').onclick = function () { searchDrivePdfs(''); };
    $('btnDriveSearch').onclick = function () { searchDrivePdfs($('driveSearchInput').value.trim()); };
    $('driveSearchInput').onkeydown = function (e) { if (e.key === 'Enter') searchDrivePdfs($('driveSearchInput').value.trim()); };
    $('btnDriveOpenFile').onclick = function () { openSelectedDrivePdf(false); };
    $('btnDriveMergeFile').onclick = function () { openSelectedDrivePdf(true); };

    // Drag & Drop Global Handler (Strictly External OS Files ONLY — Ignores Internal App Drags)
    var dragCounter = 0;
    var isInternalAppDrag = false;

    document.addEventListener('dragstart', function () {
      isInternalAppDrag = true;
      dragCounter = 0;
      $('dropOverlay').classList.remove('visible');
    }, true);
    document.addEventListener('dragend', function () {
      isInternalAppDrag = false;
      dragCounter = 0;
      $('dropOverlay').classList.remove('visible');
    }, true);
    window.addEventListener('blur', function () {
      isInternalAppDrag = false;
      dragCounter = 0;
      $('dropOverlay').classList.remove('visible');
    });

    function isExternalFileDragEvent(e) {
      if (isInternalAppDrag) return false;
      var dt = e && e.dataTransfer;
      if (!dt || !dt.types) return false;
      var types = Array.prototype.slice.call(dt.types);
      if (types.indexOf('application/x-pdfkecool-doc') !== -1) return false;
      return types.indexOf('Files') !== -1;
    }

    window.addEventListener('dragenter', function (e) {
      if (!isExternalFileDragEvent(e)) return;
      e.preventDefault();
      dragCounter++;
      var hasDoc = state.tabs.length > 0;
      $('dropTitle').textContent = hasDoc ? 'PDF를 놓아 새 탭으로 열기' : '여기에 PDF 파일을 놓으세요';
      $('dropDesc').textContent = hasDoc ? '여러 파일을 동시에 놓으면 각각 새 탭으로 열립니다 (합치기는 상단 [병합] 버튼)' : '로컬 PC에서 즉시 불러옵니다 (서버 업로드 지연 없음)';
      $('dropOverlay').classList.add('visible');
    });
    window.addEventListener('dragover', function (e) {
      if (!isExternalFileDragEvent(e)) return;
      e.preventDefault();
    });
    window.addEventListener('dragleave', function () {
      if (dragCounter <= 0) return;
      dragCounter--;
      if (dragCounter <= 0) { dragCounter = 0; $('dropOverlay').classList.remove('visible'); }
    });
    window.addEventListener('drop', async function (e) {
      var wasInternal = isInternalAppDrag;
      isInternalAppDrag = false;
      dragCounter = 0;
      $('dropOverlay').classList.remove('visible');
      if (wasInternal) return;
      var dtFiles = (e.dataTransfer && e.dataTransfer.files) ? Array.prototype.slice.call(e.dataTransfer.files) : [];
      if (!dtFiles.length) return;
      e.preventDefault();
      var pdfFiles = dtFiles.filter(function (f) {
        return f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf');
      });
      var imgFiles = dtFiles.filter(function (f) {
        return (f.type && f.type.indexOf('image/') === 0) || new RegExp('\\.(png|jpe?g|webp|gif)$', 'i').test(f.name);
      });
      if (!pdfFiles.length && !imgFiles.length) return toast('PDF 또는 이미지 파일(PNG/JPG)만 첨부할 수 있습니다.', 'warn');
      for (var i = 0; i < pdfFiles.length; i++) {
        await loadPdfBytes(new Uint8Array(await pdfFiles[i].arrayBuffer()), pdfFiles[i].name, { isMerge: false, source: 'local' });
      }
      if (imgFiles.length) {
        await insertExternalImageFiles(imgFiles);
      }
    });

    // Undo / Redo
    $('btnUndo').onclick = undo;
    $('btnRedo').onclick = redo;

    // Load persisted View Mode & Zoom Preferences (Req 3)
    loadPersistedViewPrefs();
    initViewportScrollAndWheelNavigation();
    initDualViewControls();
    initDualViewDrawController();
    initTabletTouchGestures();
    loadPenPresets();
    syncDarkPdfAttribute();
    syncStylusOnlyUI();

    $('propStylusOnly').onchange = function (e) {
      state.penTool.stylusOnly = e.target.checked;
      state.penTool.userDisabledStylusOnly = !e.target.checked;
      resetPalmRejectionState();
      try { localStorage.setItem('pdf_ke_cool_stylus_only_v1', e.target.checked ? '1' : '0'); } catch (_) {}
      syncStylusOnlyUI();
    };

    // View Mode Buttons (Continuous / Single / Two-Page)
    document.querySelectorAll('#viewModeGroup [data-viewmode]').forEach(function (btn) {
      btn.onclick = function () {
        setViewMode(btn.dataset.viewmode, true);
      };
    });

    // Dual View Toggle Button
    $('btnDualViewToggle').onclick = function () {
      if (state.dualView.active) exitDualView(false);
      else enterDualView();
    };

    // Fullscreen Pure-Document View Button + In-App Guide Modal + Exit Pill
    $('btnFullscreenView').onclick = function () {
      if (state.fullscreenView) exitFullscreenView();
      else enterFullscreenView();
    };
    $('btnExitFullscreenFloat').onclick = function () {
      exitFullscreenView();
    };
    $('btnGuideExitFullscreen').onclick = function () {
      exitFullscreenView();
    };

    // Navigation & Zoom (Spread-aware in Two-Page mode + Scroll-to-Page in Continuous mode)
    $('btnPrevPage').onclick = function () {
      var step = (state.viewMode === 'two-page') ? 2 : 1;
      if (state.currentPageIdx > 0) {
        state.currentPageIdx = Math.max(0, state.currentPageIdx - step);
        state.selectedOverlayId = null;
        renderCurrentPage({ scrollToPage: true });
        scheduleSessionSave(600);
      }
    };
    $('btnNextPage').onclick = function () {
      var step = (state.viewMode === 'two-page') ? 2 : 1;
      if (state.currentPageIdx < state.pages.length - 1) {
        state.currentPageIdx = Math.min(state.pages.length - 1, state.currentPageIdx + step);
        state.selectedOverlayId = null;
        renderCurrentPage({ scrollToPage: true });
        scheduleSessionSave(600);
      }
    };
    $('pageInput').onchange = function () {
      var n = parseInt($('pageInput').value, 10);
      if (!isNaN(n) && n >= 1 && n <= state.pages.length) {
        state.currentPageIdx = n - 1;
        state.selectedOverlayId = null;
        renderCurrentPage({ scrollToPage: true });
        scheduleSessionSave(600);
      }
    };

    $('btnZoomIn').onclick = function () {
      if (state.organizerActive) {
        applySingleOrganizerZoom((state.orgZoom || 1.0) + 0.15, true);
        return;
      }
      state.zoomMode = 'manual';
      state.zoom = Math.min(3.0, Math.round((state.zoom + 0.1) * 100) / 100);
      persistZoomPref();
      syncZoomSelectUI();
      renderCurrentPage({ scrollToPage: true });
    };
    $('btnZoomOut').onclick = function () {
      if (state.organizerActive) {
        applySingleOrganizerZoom((state.orgZoom || 1.0) - 0.15, true);
        return;
      }
      state.zoomMode = 'manual';
      state.zoom = Math.max(0.3, Math.round((state.zoom - 0.1) * 100) / 100);
      persistZoomPref();
      syncZoomSelectUI();
      renderCurrentPage({ scrollToPage: true });
    };
    $('zoomSelect').onchange = function () {
      var v = $('zoomSelect').value;
      if (state.organizerActive) {
        if (v === 'fit-width') applySingleOrganizerZoom(1.0, true);
        else if (v === 'fit-page') applySingleOrganizerZoom(1.5, true);
        else applySingleOrganizerZoom(parseFloat(v) || 1.0, true);
        return;
      }
      if (v === 'fit-width' || v === 'fit-page') state.zoomMode = v;
      else { state.zoomMode = 'manual'; state.zoom = parseFloat(v); }
      persistZoomPref();
      renderCurrentPage({ scrollToPage: true });
    };

    // Single Inline Organizer Zoom Slider + Ctrl-Wheel
    $('orgZoomSlider').oninput = function (e) {
      applySingleOrganizerZoom(Number(e.target.value) / 100, true);
    };
    $('organizerWorkspace').addEventListener('wheel', function (we) {
      if (!state.organizerActive || !(we.ctrlKey || we.metaKey)) return;
      we.preventDefault();
      var step = we.deltaY < 0 ? 0.15 : -0.15;
      applySingleOrganizerZoom((state.orgZoom || 1.0) + step, true);
    }, { passive: false });

    // Tool Rail (Keep Dual View active + Open Minimal Vertical Pen Preset Popover on Pen Click!)
    document.querySelectorAll('.tool-btn[data-tool]').forEach(function (b) {
      b.onclick = function (e) {
        var nextTool = b.dataset.tool;
        if (state.organizerActive) closeInlineOrganizer(false);

        if (nextTool === 'pen') {
          e.stopPropagation();
          var alreadyPen = (state.tool === 'pen');
          if (state.dualView.active && state.dualView.organizerActive) toggleDualOrganizer(false);
          if (state.wsMode === 'write') {
            setTool('pen');
            renderPenPresetsUI();
            return;
          }
          if (!alreadyPen) {
            setTool('pen');
            openPenPresetPopover();
          } else {
            togglePenPresetPopover();
          }
          return;
        }

        closePenPresetPopover();
        if (state.dualView.active) {
          if (state.dualView.organizerActive) toggleDualOrganizer(false);
          if (nextTool === 'shape') {
            $('rightPanel').classList.remove('collapsed');
          }
          setTool(nextTool);
          return;
        }
        setTool(nextTool);
      };
    });

    // Close Pen Preset Popover when clicking outside
    document.addEventListener('pointerdown', function (e) {
      var pop = $('penPresetPopover');
      if (!pop || pop.classList.contains('hidden')) return;
      if (e.target.closest && (e.target.closest('#penPresetPopover') || e.target.closest('#btnToolPen'))) return;
      closePenPresetPopover();
    });

    // Right Inspector Pen Preset Update & Save Buttons
    $('btnUpdatePenPreset').onclick = updateSelectedPenPreset;
    $('btnSavePenPreset').onclick = saveCurrentPenAsPreset;
    $('penPresetNameInput').onkeydown = function (e) {
      if (e.key === 'Enter') {
        if (findPenPresetById(state.penTool.activePresetId)) updateSelectedPenPreset();
        else saveCurrentPenAsPreset();
      }
    };
    $('btnToolSign').onclick = function () {
      if (!state.pages.length) return toast('먼저 PDF 파일을 열어주세요.', 'warn');
      openModal('modalSig');
    };
    $('btnToolWatermark').onclick = openWatermarkModal;
    $('btnQuickWatermark').onclick = openWatermarkModal;
    $('btnToolSecurity').onclick = function () { openSecurityModal(false); };
    $('btnQuickSecurity').onclick = function () { openSecurityModal(false); };
    $('btnSaveOpenSecurity').onclick = function () {
      closeModal('modalExportHub');
      openSecurityModal(true);
    };

    $('btnToolOrganizer').onclick = openInlineOrganizer;
    $('btnOpenOrganizerMini').onclick = openInlineOrganizer;
    $('btnCloseOrganizer').onclick = function () { closeInlineOrganizer(false); };

    $('btnToolRotate').onclick = function () { rotateCurrentPage(90); };
    $('btnToolOutline').onclick = function () {
      $('leftPanel').classList.remove('collapsed');
      document.querySelector('.panel-tab[data-ltab="outline"]').click();
    };
    $('btnToolBookmarks').onclick = function () {
      $('leftPanel').classList.remove('collapsed');
      document.querySelector('.panel-tab[data-ltab="bookmarks"]').click();
    };
    $('btnOutlineExpandAll').onclick = function () {
      var ctx = getLeftPanelContext();
      if (ctx.tab && ctx.tab.outlines) setAllOutlinesCollapsed(ctx.tab.outlines, false);
      renderOutlineTree();
    };
    $('btnOutlineCollapseAll').onclick = function () {
      var ctx = getLeftPanelContext();
      if (ctx.tab && ctx.tab.outlines) setAllOutlinesCollapsed(ctx.tab.outlines, true);
      renderOutlineTree();
    };
    $('btnPageBookmarkRibbon').onclick = function (e) {
      e.stopPropagation();
      hideGlobalTooltip();
      toggleCurrentPageBookmark();
    };
    $('btnAddBookmark').onclick = addCurrentPageBookmark;
    $('bookmarkTitleInput').onkeydown = function (e) {
      if (e.key === 'Enter') addCurrentPageBookmark();
    };

    // Snapshot Inspector & Modal Controls
    $('propSnapDpi').onchange = function (e) { state.snapTool.dpi = Number(e.target.value) || 300; };
    $('propSnapAutoCopy').onchange = function (e) { state.snapTool.autoCopy = e.target.checked; };
    $('btnSnapCopyImg').onclick = async function () {
      var ok = await copyBlobImageToClipboard(state.lastSnapshot.blob);
      if (ok) {
        $('snapAutoCopiedBadge').classList.remove('hidden');
      } else {
        toast('브라우저 보안 정책으로 자동 클립보드 복사가 제한되었습니다. [PNG 파일 저장]을 이용해 주세요.', 'warn');
      }
    };
    $('btnSnapDownloadPng').onclick = function () {
      if (!state.lastSnapshot.blob) return;
      var pdfExtRe = new RegExp('\\.pdf$', 'i');
      var base = (state.docMeta.name || 'document').replace(pdfExtRe, '');
      triggerBlobDownload(state.lastSnapshot.blob, base + '_' + (state.currentPageIdx + 1) + '.png');
    };
    $('btnSnapCopyText').onclick = function () {
      var txt = state.lastSnapshot.text || '';
      if (!txt) return;
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(txt).then(function () {
        }).catch(function () {});
      } else {
        var ta = $('snapExtractedText');
        ta.select();
      }
    };

    $('btnToolSearch').onclick = function () {
      $('leftPanel').classList.remove('collapsed');
      document.querySelector('.panel-tab[data-ltab="search"]').click();
    };

    // Interactive Drawing Controller for Highlighter & Shapes
    initDrawPreviewController();

    // Unified Pen / Highlighter / Eraser Inspector Controls
    document.querySelectorAll('[data-penmode]').forEach(function (btn) {
      btn.onclick = function () {
        var mode = btn.dataset.penmode;
        var ov = getSelectedOverlay();
        if (ov && ov.type === 'pen' && (mode === 'ballpoint' || mode === 'fountain' || mode === 'pencil')) {
          ov.penStyle = mode;
          state.penTool.activeMode = mode;
          state.penTool.lastDrawMode = mode;
          state.penTool.style = mode;
          pushHistory();
          renderCurrentPage();
          return;
        }
        state.selectedOverlayId = null;
        if (state.tool !== 'pen') setTool('pen');
        setPenMode(mode);
      };
    });

    // Highlighter Sub-Modes (Smart / Line / Freehand) & Properties
    document.querySelectorAll('[data-hlmode]').forEach(function (btn) {
      btn.onclick = function () {
        state.hlTool.mode = btn.dataset.hlmode;
        syncUnifiedPenInspector(getSelectedOverlay());
      };
    });
    document.querySelectorAll('[data-hlcolor]').forEach(function (sw) {
      sw.onclick = function () {
        var col = sw.dataset.hlcolor;
        state.hlTool.color = col;
        var ov = getSelectedOverlay();
        if (ov && ov.type === 'highlight') { ov.color = col; pushHistory(); renderCurrentPage(); }
        else syncUnifiedPenInspector(null);
      };
    });
    $('propHlColor').oninput = function (e) {
      state.hlTool.color = e.target.value;
      $('propHlColorHex').textContent = e.target.value.toUpperCase();
      var ov = getSelectedOverlay();
      if (ov && ov.type === 'highlight') { ov.color = e.target.value; refreshOverlaysOnly(); }
    };
    $('propHlColor').onchange = function () { if (getSelectedOverlay()) pushHistory(); };
    $('propHlOpacity').oninput = function (e) {
      var val = Number(e.target.value);
      state.hlTool.opacity = val;
      $('hlOpacityVal').textContent = val + '%';
      var ov = getSelectedOverlay();
      if (ov && ov.type === 'highlight') { ov.opacity = val; refreshOverlaysOnly(); }
    };
    $('propHlOpacity').onchange = function () { if (getSelectedOverlay()) pushHistory(); };
    function applyHlWidthValue(rawVal, commitHist) {
      var v = Math.max(4.0, Math.min(38.0, Math.round((parseFloat(rawVal) || 16.0) * 10) / 10));
      state.hlTool.width = v;
      $('propHlWidth').value = v.toFixed(1);
      $('propHlWidthNum').value = v.toFixed(1);
      var ov = getSelectedOverlay();
      if (ov && ov.type === 'highlight' && (ov.mode === 'freehand' || ov.mode === 'line')) {
        ov.width = v;
        refreshOverlaysOnly();
        if (commitHist) pushHistory();
      }
    }
    $('propHlWidth').oninput = function (e) { applyHlWidthValue(e.target.value, false); };
    $('propHlWidth').onchange = function () { if (getSelectedOverlay()) pushHistory(); };
    $('propHlWidthNum').oninput = function (e) { applyHlWidthValue(e.target.value, false); };
    $('propHlWidthNum').onchange = function (e) { applyHlWidthValue(e.target.value, true); };
    $('btnDeleteHlOverlay').onclick = function () { if (state.selectedOverlayId) deleteOverlay(state.selectedOverlayId); };

    // Ink Pen Properties (0.1pt Precision Width Slider + Direct Numeric Input)
    document.querySelectorAll('[data-pencolor]').forEach(function (sw) {
      sw.onclick = function () {
        var col = sw.dataset.pencolor;
        state.penTool.color = col;
        var ov = getSelectedOverlay();
        if (ov && ov.type === 'pen') { ov.color = col; pushHistory(); renderCurrentPage(); }
        else syncUnifiedPenInspector(null);
      };
    });
    $('propPenColor').oninput = function (e) {
      state.penTool.color = e.target.value;
      $('propPenColorHex').textContent = e.target.value.toUpperCase();
      var ov = getSelectedOverlay();
      if (ov && ov.type === 'pen') { ov.color = e.target.value; refreshOverlaysOnly(); }
    };
    $('propPenColor').onchange = function () { if (getSelectedOverlay()) pushHistory(); };
    function applyPenWidthValue(rawVal, commitHist) {
      var parsed = parseFloat(rawVal);
      if (isNaN(parsed)) return;
      var v = Math.max(0.1, Math.min(14.0, Math.round(parsed * 10) / 10));
      state.penTool.width = v;
      $('propPenWidth').value = v.toFixed(1);
      $('propPenWidthNum').value = v.toFixed(1);
      var ov = getSelectedOverlay();
      if (ov && ov.type === 'pen') {
        ov.width = v;
        refreshOverlaysOnly();
        if (commitHist) pushHistory();
      }
    }
    $('propPenWidth').oninput = function (e) { applyPenWidthValue(e.target.value, false); };
    $('propPenWidth').onchange = function () { if (getSelectedOverlay()) pushHistory(); };
    $('propPenWidthNum').oninput = function (e) { applyPenWidthValue(e.target.value, false); };
    $('propPenWidthNum').onchange = function (e) { applyPenWidthValue(e.target.value, true); };
    $('propPenOpacity').oninput = function (e) {
      var val = Number(e.target.value);
      state.penTool.opacity = val;
      $('penOpacityVal').textContent = val + '%';
      var ov = getSelectedOverlay();
      if (ov && ov.type === 'pen') { ov.opacity = val; refreshOverlaysOnly(); }
    };
    $('propPenOpacity').onchange = function () { if (getSelectedOverlay()) pushHistory(); };
    $('btnDeletePenOverlay').onclick = function () { if (state.selectedOverlayId) deleteOverlay(state.selectedOverlayId); };

    // Eraser Controls (Size & Auto-Return to Previous Pen Option)
    $('propEraserSize').oninput = function (e) {
      var val = Number(e.target.value) || 16;
      state.penTool.eraserSize = val;
      $('eraserSizeVal').textContent = val + 'pt';
      markPrefsChangedAndScheduleSync();
    };
    $('propEraserAutoReturn').onchange = function (e) {
      state.penTool.eraserAutoReturn = e.target.checked;
      try { localStorage.setItem('pdf_ke_cool_eraser_autoreturn_v1', e.target.checked ? '1' : '0'); } catch (_) {}
      markPrefsChangedAndScheduleSync();
    };

    // Shape Inspector Controls
    document.querySelectorAll('[data-shapekind]').forEach(function (btn) {
      btn.onclick = function () {
        state.shapeTool.kind = btn.dataset.shapekind;
        syncShapeInspector(getSelectedOverlay());
      };
    });
    $('propShapeStroke').oninput = function (e) {
      state.shapeTool.strokeColor = e.target.value;
      $('propShapeStrokeHex').textContent = e.target.value.toUpperCase();
      var ov = getSelectedOverlay();
      if (ov && ov.type === 'shape') { ov.strokeColor = e.target.value; refreshOverlaysOnly(); }
    };
    $('propShapeStroke').onchange = function () { if (getSelectedOverlay()) commitOverlayChange(); };
    $('propShapeWidth').oninput = function (e) {
      var val = Math.max(0.5, Number(e.target.value) || 2);
      state.shapeTool.strokeWidth = val;
      var ov = getSelectedOverlay();
      if (ov && ov.type === 'shape') { ov.strokeWidth = val; refreshOverlaysOnly(); }
    };
    $('propShapeWidth').onchange = function () { if (getSelectedOverlay()) commitOverlayChange(); };
    $('propShapeFillEnabled').onchange = function (e) {
      state.shapeTool.fillEnabled = e.target.checked;
      var ov = getSelectedOverlay();
      if (ov && ov.type === 'shape') { ov.fillEnabled = e.target.checked; commitOverlayChange(); refreshOverlaysOnly(); }
    };
    $('propShapeFillColor').oninput = function (e) {
      state.shapeTool.fillColor = e.target.value;
      $('propShapeFillHex').textContent = e.target.value.toUpperCase();
      var ov = getSelectedOverlay();
      if (ov && ov.type === 'shape') { ov.fillColor = e.target.value; refreshOverlaysOnly(); }
    };
    $('propShapeFillColor').onchange = function () { if (getSelectedOverlay()) commitOverlayChange(); };
    $('propShapeOpacity').oninput = function (e) {
      var val = Number(e.target.value);
      state.shapeTool.opacity = val;
      $('shapeOpacityVal').textContent = val + '%';
      var ov = getSelectedOverlay();
      if (ov && ov.type === 'shape') { ov.opacity = val; refreshOverlaysOnly(); }
    };
    $('propShapeOpacity').onchange = function () { if (getSelectedOverlay()) commitOverlayChange(); };
    $('btnDeleteShapeOverlay').onclick = function () { var c = getSelectedOverlayContext(); if (c && c.ov) deleteOverlay(c.ov.id); };

    // Watermark Modal Controls
    document.querySelectorAll('[data-wmtab]').forEach(function (btn) {
      btn.onclick = function () {
        document.querySelectorAll('[data-wmtab]').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        var t = btn.dataset.wmtab;
        $('wmTabText').classList.toggle('hidden', t !== 'text');
        $('wmTabImage').classList.toggle('hidden', t !== 'image');
      };
    });
    $('wmFontSize').oninput = function (e) { $('wmSizeVal').textContent = e.target.value + 'pt'; };
    $('wmColor').oninput = function (e) { $('wmColorHex').textContent = e.target.value.toUpperCase(); };
    $('wmImgScale').oninput = function (e) { $('wmImgScaleVal').textContent = e.target.value + '%'; };
    $('wmOpacity').oninput = function (e) { $('wmOpacityVal').textContent = e.target.value + '%'; };
    $('wmAngle').oninput = function (e) { $('wmAngleVal').textContent = e.target.value + '°'; };
    $('btnPickWmImg').onclick = function () { $('fileInputWmImg').click(); };
    $('fileInputWmImg').onchange = function (e) {
      var f = e.target.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () {
        state.watermark.imageDataUrl = reader.result;
        state.watermark.imageName = f.name;
        $('wmImgName').textContent = f.name;
      };
      reader.readAsDataURL(f);
      e.target.value = '';
    };
    $('btnApplyWatermark').onclick = function () {
      var activeTabBtn = document.querySelector('[data-wmtab].active');
      var wmType = activeTabBtn ? activeTabBtn.dataset.wmtab : 'text';
      var enabled = $('wmEnabled').checked;
      if (enabled && wmType === 'image' && !state.watermark.imageDataUrl) {
        return toast('워터마크로 사용할 이미지를 먼저 선택하세요.', 'warn');
      }
      state.watermark.enabled = enabled;
      state.watermark.type = wmType;
      state.watermark.text = $('wmText').value.trim();
      state.watermark.fontKey = $('wmFont').value;
      state.watermark.fontSize = Number($('wmFontSize').value) || 48;
      state.watermark.color = $('wmColor').value;
      state.watermark.imageScale = Number($('wmImgScale').value) || 45;
      state.watermark.layout = $('wmLayout').value;
      state.watermark.scope = $('wmScope').value;
      state.watermark.targetPageUid = state.pages[state.currentPageIdx] ? state.pages[state.currentPageIdx].uid : null;
      state.watermark.opacity = Number($('wmOpacity').value) || 20;
      state.watermark.angle = Number($('wmAngle').value) || 0;

      updateWatermarkStatusUI();
      pushHistory();
      closeModal('modalWatermark');
      renderCurrentPage();
    };
    $('btnRemoveWatermark').onclick = function () {
      state.watermark.enabled = false;
      updateWatermarkStatusUI();
      pushHistory();
      closeModal('modalWatermark');
      renderCurrentPage();
    };

    // Security Modal Controls (Keep / Remove / Encrypt + Return to Save Modal)
    document.querySelectorAll('input[name="secMode"]').forEach(function (r) {
      r.onchange = function () {
        syncSecurityModalCards(r.value);
      };
    });
    $('btnToggleSecPwd').onclick = function () {
      var show = $('secUserPwd').type === 'password';
      $('secUserPwd').type = show ? 'text' : 'password';
      $('secUserPwdConfirm').type = show ? 'text' : 'password';
      $('secOwnerPwd').type = show ? 'text' : 'password';
      $('btnToggleSecPwd').textContent = show ? '숨김' : '보기';
    };
    $('btnSecClose').onclick = closeSecurityModalAndReturn;
    $('btnSecCancel').onclick = closeSecurityModalAndReturn;
    $('btnConfirmSecurity').onclick = function () {
      var mode = document.querySelector('input[name="secMode"]:checked').value;
      if (mode === 'keep') {
        state.security = {
          mode: 'keep',
          userPassword: '',
          ownerPassword: '',
          allowPrint: true,
          allowCopy: true,
          allowModify: true
        };
      } else if (mode === 'encrypt') {
        var uPwd = $('secUserPwd').value;
        var uPwd2 = $('secUserPwdConfirm').value;
        var oPwd = $('secOwnerPwd').value;
        if (!uPwd) return toast('문서 열기 암호를 입력하세요.', 'warn');
        if (uPwd !== uPwd2) return toast('열기 암호 확인이 일치하지 않습니다.', 'error');
        var nonAsciiPwdRe = new RegExp('[^\\x20-\\x7E]');
        if (nonAsciiPwdRe.test(uPwd) || (oPwd && nonAsciiPwdRe.test(oPwd))) {
          return toast('모든 뷰어 호환을 위해 암호는 영문·숫자·특수문자만 입력해 주세요.', 'warn');
        }
        state.security = {
          mode: 'encrypt',
          userPassword: uPwd,
          ownerPassword: oPwd || uPwd,
          allowPrint: $('permPrint').checked,
          allowCopy: $('permCopy').checked,
          allowModify: $('permModify').checked
        };
      } else {
        state.security = {
          mode: 'none',
          userPassword: '',
          ownerPassword: '',
          allowPrint: true,
          allowCopy: true,
          allowModify: true
        };
      }
      updateSecurityStatusUI();
      updateInspector(null);
      closeSecurityModalAndReturn();
    };

    // Click Canvas Stage (Deselect or Add New Text Box)
    $('pageStage').onclick = function (e) {
      if (state.tool === 'text') {
        var rect = $('pageStage').getBoundingClientRect();
        var nx = (e.clientX - rect.left) / rect.width;
        var ny = (e.clientY - rect.top) / rect.height;
        createTextOverlay({ x: Math.max(0, nx - 0.02), y: Math.max(0, ny - 0.02), w: 0.34, h: 0.06, text: '', maskEnabled: false });
      } else if (e.target === $('pdfCanvas') || e.target === $('pageStage') || e.target === $('textSelectLayer') || (e.target && e.target.parentNode === $('textSelectLayer'))) {
        var selObj = window.getSelection ? window.getSelection() : null;
        if (selObj && selObj.toString().length > 0) return;
        if (state.selectedOverlayId) {
          state.selectedOverlayId = null;
          renderCurrentPage();
        }
      }
    };

    // Hand Panning on Viewport
    var panning = false, panStartX = 0, panStartY = 0, panScrollL = 0, panScrollT = 0;
    $('viewport').addEventListener('mousedown', function (e) {
      if (state.tool !== 'hand') return;
      panning = true;
      panStartX = e.clientX; panStartY = e.clientY;
      panScrollL = $('viewport').scrollLeft; panScrollT = $('viewport').scrollTop;
    });
    window.addEventListener('mousemove', function (e) {
      if (!panning) return;
      $('viewport').scrollLeft = panScrollL - (e.clientX - panStartX);
      $('viewport').scrollTop = panScrollT - (e.clientY - panStartY);
    });
    window.addEventListener('mouseup', function () { panning = false; });

    // Quick Page Actions
    $('btnQuickRotLeft').onclick = function () { rotateCurrentPage(-90); };
    $('btnQuickRotRight').onclick = function () { rotateCurrentPage(90); };
    $('btnQuickExtractCur').onclick = function () {
      extractPagesToPdf([state.pages[state.currentPageIdx]], 'page' + (state.currentPageIdx + 1));
    };
    $('btnQuickDelCur').onclick = function () {
      if (state.pages.length <= 1) return toast('최소 1개의 페이지는 남겨야 합니다.', 'warn');
      var cur = state.pages[state.currentPageIdx];
      state.pages.splice(state.currentPageIdx, 1);
      state.selectedPageUids.delete(cur.uid);
      state.currentPageIdx = Math.min(state.currentPageIdx, state.pages.length - 1);
      pushHistory();
      renderThumbnails('thumbList');
      renderCurrentPage();
    };
    function insertBlankAfterCurrent(overrideTemplate) {
      var ctx = getLeftPanelContext();
      if (ctx.isDual && ctx.tab && ctx.tab.pages.length) {
        var dTab = ctx.tab;
        var dIdx = Math.max(0, Math.min(ctx.pageIdx || 0, dTab.pages.length - 1));
        var curDP = dTab.pages[dIdx];
        var dBase = (curDP && curDP.isBlank)
          ? { template: curDP.noteTemplate || 'blank', bgColor: curDP.noteBgColor || '#ffffff', widthPt: curDP.blankW || 595.28, heightPt: curDP.blankH || 841.89 }
          : (dTab.docMeta.noteConfig || { template: 'blank', bgColor: '#ffffff', widthPt: 595.28, heightPt: 841.89 });
        var dCfg = Object.assign({}, dBase);
        if (typeof overrideTemplate === 'string' && overrideTemplate && overrideTemplate !== '__same__') dCfg.template = overrideTemplate;
        dTab.pages.splice(dIdx + 1, 0, createNotePageObject(dCfg));
        state.dualView[ctx.side].pageIdx = dIdx + 1;
        state.dualView.lastEditedTabId = dTab.id;
        pushHistoryForTab(dTab);
        refreshDualViewDocSelectors();
        renderDocTabs();
        renderThumbnails('thumbList');
        ['left', 'right'].forEach(function (s) {
          if (state.dualView[s].tabId === dTab.id) {
            if (state.dualView.organizerActive) renderDualOrganizerPane(s);
            else rebuildDualPane(s, true);
          }
        });
        return;
      }
      if (!state.pages.length) return;
      var curP = state.pages[state.currentPageIdx];
      var baseCfg = (curP && curP.isBlank)
        ? { template: curP.noteTemplate || 'blank', bgColor: curP.noteBgColor || '#ffffff', widthPt: curP.blankW || 595.28, heightPt: curP.blankH || 841.89 }
        : (state.docMeta.noteConfig || { template: 'blank', bgColor: '#ffffff', widthPt: 595.28, heightPt: 841.89 });
      var cfg = Object.assign({}, baseCfg);
      if (typeof overrideTemplate === 'string' && overrideTemplate && overrideTemplate !== '__same__') {
        cfg.template = overrideTemplate;
      }
      state.pages.splice(state.currentPageIdx + 1, 0, createNotePageObject(cfg));
      state.currentPageIdx++;
      pushHistory();
      state.multiGridSig = '';
      renderThumbnails('thumbList');
      if (state.organizerActive) {
        renderThumbnails('organizerGrid');
        updateOrganizerCountInfo();
      } else {
        renderCurrentPage({ scrollToPage: true });
      }
    }
    $('btnInsertBlank').onclick = function () { insertBlankAfterCurrent(); };
    $('btnQuickAddBlank').onclick = function () { insertBlankAfterCurrent(); };

    $('btnExtractSelected').onclick = async function () {
      var ctx = getLeftPanelContext();
      if (ctx.isDual && ctx.tab) {
        var dSelSet = ctx.tab.selectedPageUids || new Set();
        var dSel = ctx.tab.pages.filter(function (p) { return dSelSet.has(p.uid); });
        if (!dSel.length) return toast('추출할 페이지를 선택하세요.', 'warn');
        setLoading(true, dSel.length + '개 페이지 추출 중...');
        try {
          var dBytes = await buildPdfBytesForAnyTab(ctx.tab, dSel, { optMode: 'structure', compat: 'streams', applySecurity: true });
          var baseN = getDisplayNoteTitle(ctx.tab.docMeta.name);
          triggerBlobDownload(new Blob([dBytes], { type: 'application/pdf' }), baseN + '_extracted.pdf');
          toast(dSel.length + '페이지 PDF 추출 완료', 'success');
        } catch (err) {
          toast('추출 실패: ' + err.message, 'error');
        } finally {
          setLoading(false);
        }
        return;
      }
      var sel = state.pages.filter(function (p) { return state.selectedPageUids.has(p.uid); });
      extractPagesToPdf(sel, 'extracted');
    };

    // Organizer Modal Batch Controls
    $('orgSelectAll').onclick = function () {
      if (state.selectedPageUids.size === state.pages.length) state.selectedPageUids.clear();
      else state.pages.forEach(function (p) { state.selectedPageUids.add(p.uid); });
      renderThumbnails('organizerGrid');
      renderThumbnails('thumbList');
      updateOrganizerCountInfo();
    };
    $('orgRotateSelected').onclick = function () {
      var sel = state.pages.filter(function (p) { return state.selectedPageUids.has(p.uid); });
      if (!sel.length) return toast('회전할 페이지를 체크하세요.', 'warn');
      sel.forEach(function (p) { p.rotation = (p.rotation + 90) % 360; });
      pushHistory();
      renderThumbnails('organizerGrid');
      renderThumbnails('thumbList');
      updateOrganizerCountInfo();
      if (!state.organizerActive) renderCurrentPage();
    };
    $('orgExtractSelected').onclick = function () {
      var sel = state.pages.filter(function (p) { return state.selectedPageUids.has(p.uid); });
      extractPagesToPdf(sel, 'extracted');
    };
    $('orgDeleteSelected').onclick = function () {
      var selCount = state.selectedPageUids.size;
      if (!selCount) return toast('삭제할 페이지를 체크하세요.', 'warn');
      if (selCount >= state.pages.length) return toast('모든 페이지를 삭제할 수 없습니다.', 'warn');
      state.pages = state.pages.filter(function (p) { return !state.selectedPageUids.has(p.uid); });
      state.selectedPageUids.clear();
      state.currentPageIdx = Math.min(state.currentPageIdx, state.pages.length - 1);
      pushHistory();
      renderThumbnails('organizerGrid');
      renderThumbnails('thumbList');
      updateOrganizerCountInfo();
      if (!state.organizerActive) renderCurrentPage();
    };

    // Search Controls
    $('btnRunSearch').onclick = runDocumentSearch;
    $('searchInput').oninput = syncSearchClearBtn;
    $('searchInput').onkeydown = function (e) {
      if (e.key === 'Enter') runDocumentSearch();
      else if (e.key === 'Escape') clearDocumentSearch();
    };
    $('btnClearSearch').onclick = function () {
      hideGlobalTooltip();
      clearDocumentSearch();
    };

    // Text Inspector Controls
    $('propTextContent').oninput = function (e) { var ov = getSelectedOverlay(); if (ov) { ov.text = e.target.value; refreshOverlaysOnly(); } };
    $('propTextContent').onchange = function () { pushHistory(); };
    $('propFontFamily').onchange = function (e) { var ov = getSelectedOverlay(); if (ov) { ov.fontKey = e.target.value; pushHistory(); renderCurrentPage(); } };
    $('btnApplyCustomSysFont').onclick = function () {
      var name = $('propCustomSysFont').value.trim();
      var ov = getSelectedOverlay();
      if (!name || !ov) return;
      var key = 'sys:' + name;
      ensureFontOptionExists(key);
      ov.fontKey = key;
      $('propCustomSysFont').value = '';
      pushHistory();
      renderCurrentPage();
    };

    // Local Font Access API Scanner
    $('btnLoadLocalFonts').onclick = async function () {
      if (!('queryLocalFonts' in window)) {
        return toast('현재 브라우저 샌드박스에서는 자동 스캔이 제한됩니다. 아래 입력칸에 설치된 폰트명을 직접 입력해 사용하세요.', 'warn');
      }
      try {
        var fonts = await window.queryLocalFonts();
        var famSet = new Set();
        fonts.forEach(function (f) { famSet.add(f.family); });
        var families = Array.from(famSet).sort();
        families.forEach(function (fam) { ensureFontOptionExists('sys:' + fam); });
      } catch (_) {
        toast('샌드박스 정책으로 자동 스캔이 차단되었습니다. 폰트명 직접 입력을 이용해주세요.', 'warn');
      }
    };

    // Upload Custom TTF/OTF Vector Font
    $('btnUploadTtf').onclick = function () { $('fileInputFont').click(); };
    $('fileInputFont').onchange = async function (e) {
      var f = e.target.files[0];
      if (!f) return;
      var buf = await f.arrayBuffer();
      var fontExtRe = new RegExp('\\.(ttf|otf)$', 'i');
      var fontName = f.name.replace(fontExtRe, '');
      state.customFontBuffers.set(fontName, buf);
      try {
        var face = new FontFace(fontName, buf.slice(0));
        await face.load();
        document.fonts.add(face);
      } catch (_) {}
      var key = 'custom:' + fontName;
      ensureFontOptionExists(key);
      var ov = getSelectedOverlay();
      if (ov && ov.type === 'text') {
        ov.fontKey = key;
        pushHistory();
        renderCurrentPage();
      }
      e.target.value = '';
    };

    $('propFontSize').oninput = function (e) { var ov = getSelectedOverlay(); if (ov) { ov.fontSize = Math.max(6, Number(e.target.value) || 12); refreshOverlaysOnly(); } };
    $('propFontSize').onchange = function () { pushHistory(); };
    $('propBold').onclick = function () { var ov = getSelectedOverlay(); if (ov) { ov.bold = !ov.bold; pushHistory(); renderCurrentPage(); } };
    $('propItalic').onclick = function () { var ov = getSelectedOverlay(); if (ov) { ov.italic = !ov.italic; pushHistory(); renderCurrentPage(); } };
    $('propTextColor').oninput = function (e) { var ov = getSelectedOverlay(); if (ov) { ov.color = e.target.value; $('propTextColorHex').textContent = e.target.value.toUpperCase(); refreshOverlaysOnly(); } };
    $('propTextColor').onchange = function () { pushHistory(); };
    $('propTextAlign').onchange = function (e) { var ov = getSelectedOverlay(); if (ov) { ov.align = e.target.value; pushHistory(); renderCurrentPage(); } };
    $('propMaskEnabled').onchange = function (e) { var ov = getSelectedOverlay(); if (ov) { ov.maskEnabled = e.target.checked; pushHistory(); renderCurrentPage(); } };
    $('propMaskColor').oninput = function (e) { var ov = getSelectedOverlay(); if (ov) { ov.maskColor = e.target.value; $('propMaskColorHex').textContent = e.target.value.toUpperCase(); refreshOverlaysOnly(); } };
    $('propMaskColor').onchange = function () { pushHistory(); };
    $('btnResampleBg').onclick = function () {
      var ov = getSelectedOverlay();
      if (!ov) return;
      var st = $('pageStage');
      ov.maskColor = sampleCanvasBgColor(ov.x * st.clientWidth, ov.y * st.clientHeight, ov.w * st.clientWidth, ov.h * st.clientHeight, st.clientWidth, st.clientHeight);
      pushHistory();
      renderCurrentPage();
    };
    $('btnDeleteTextOverlay').onclick = function () { if (state.selectedOverlayId) deleteOverlay(state.selectedOverlayId); };

    // Signature Inspector Controls
    $('propSigOpacity').oninput = function (e) {
      var ov = getSelectedOverlay();
      if (ov) { ov.opacity = Number(e.target.value); $('sigOpacityVal').textContent = ov.opacity + '%'; refreshOverlaysOnly(); }
    };
    $('propSigOpacity').onchange = function () { commitOverlayChange(); };
    $('propSigRotate').oninput = function (e) {
      var ov = getSelectedOverlay();
      if (ov) { ov.rotate = Number(e.target.value); $('sigRotateVal').textContent = ov.rotate + '°'; refreshOverlaysOnly(); }
    };
    $('propSigRotate').onchange = function () { commitOverlayChange(); };
    $('btnApplySigAllPages').onclick = function () {
      var ov = getSelectedOverlay();
      if (!ov) return;
      state.pages.forEach(function (p, idx) {
        if (idx !== state.currentPageIdx) {
          p.overlays.push(Object.assign({}, ov, { id: uid() }));
        }
      });
      pushHistory();
    };
    $('btnDeleteSigOverlay').onclick = function () { if (state.selectedOverlayId) deleteOverlay(state.selectedOverlayId); };

    // Signature Modal Controls
    initSignaturePad();
    document.querySelectorAll('[data-sigtab]').forEach(function (btn) {
      btn.onclick = function () {
        document.querySelectorAll('[data-sigtab]').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        state.sigTab = btn.dataset.sigtab;
        $('sigTabDraw').classList.toggle('hidden', state.sigTab !== 'draw');
        $('sigTabType').classList.toggle('hidden', state.sigTab !== 'type');
        $('sigTabUpload').classList.toggle('hidden', state.sigTab !== 'upload');
      };
    });
    function updateTypeSigPreview() {
      $('sigTypePreview').textContent = $('sigTypeInput').value || '홍길동';
      $('sigTypePreview').style.fontFamily = $('sigTypeFont').value;
      $('sigTypePreview').style.color = $('sigTypeColor').value;
    }
    $('sigTypeInput').oninput = updateTypeSigPreview;
    $('sigTypeFont').onchange = updateTypeSigPreview;
    $('sigTypeColor').oninput = updateTypeSigPreview;
    $('btnPickSigImg').onclick = function () { $('fileInputSigImg').click(); };
    $('fileInputSigImg').onchange = function (e) { if (e.target.files[0]) processUploadedSigImage(e.target.files[0]); e.target.value = ''; };
    $('btnInsertSignature').onclick = insertSignatureToCurrentPage;

    // Save (Normal) & Optimize Modal Controls
    function selectOptimizeMode(modeVal) {
      var radio = document.querySelector('input[name="optMode"][value="' + modeVal + '"]');
      if (radio) radio.checked = true;
      $('optModeStructure').classList.toggle('selected', modeVal === 'structure');
      $('optModeResample').classList.toggle('selected', modeVal === 'resample');
    }

    function switchExportHubTab(tabName) {
      var t = (tabName === 'optimize' || tabName === 'image' || tabName === 'print') ? tabName : 'pdf';
      var isPdfCommon = (t === 'pdf' || t === 'optimize');
      var isOpt = (t === 'optimize');
      var isNoteDoc = !!(state.docMeta && state.docMeta.isNote);

      state.saveDialogKind = isOpt ? 'optimize' : 'normal';

      document.querySelectorAll('#exportHubTabs .hub-tab').forEach(function (b) {
        b.classList.toggle('active', b.dataset.exporttab === t);
      });

      $('exportTabPdfCommon').classList.toggle('hidden', !isPdfCommon);
      $('exportTabImage').classList.toggle('hidden', t !== 'image');
      $('exportTabPrint').classList.toggle('hidden', t !== 'print');

      $('btnConfirmSave').classList.toggle('hidden', !isPdfCommon);
      $('btnConfirmImgExport').classList.toggle('hidden', t !== 'image');
      $('btnConfirmPrint').classList.toggle('hidden', t !== 'print');

      if (isPdfCommon) {
        $('saveModalTitle').textContent = isOpt ? '내보내기 · PDF 최적화' : (isNoteDoc ? '내보내기 · 노트 PDF 출력' : '내보내기 · PDF 저장');
        $('btnConfirmSave').textContent = isOpt ? '최적화 저장 실행' : (isNoteDoc ? 'PDF 출력 실행' : 'PDF 저장 실행');
        if ($('saveNoteExportNotice')) $('saveNoteExportNotice').classList.toggle('hidden', isOpt || !isNoteDoc);
        $('saveNormalNotice').classList.toggle('hidden', isOpt || isNoteDoc);
        $('saveOptimizeSection').classList.toggle('hidden', !isOpt);
        $('saveFileName').value = buildSuggestedSaveFilename(isOpt);
        var driveModeRadio = document.querySelector('input[name="driveSaveMode"]:checked');
        $('saveFileName').disabled = (state.saveTarget === 'drive' && driveModeRadio && driveModeRadio.value === 'overwrite');
      } else if (t === 'image') {
        $('saveModalTitle').textContent = '내보내기 · 고해상도 이미지 변환';
      } else if (t === 'print') {
        $('saveModalTitle').textContent = '내보내기 · 인쇄';
        $('exportPrintSummary').textContent = (state.docMeta.name || '현재 문서') + ' (' + state.pages.length + '페이지) 인쇄 준비';
      }
    }

    function openExportHubModal(defaultTab) {
      if (!state.pages.length) return toast('먼저 PDF 파일이나 노트를 열어주세요.', 'warn');

      var canOverwrite = state.docMeta.source === 'drive' && !!state.docMeta.driveFileId;
      var overwriteRadio = document.querySelector('input[name="driveSaveMode"][value="overwrite"]');
      var copyRadio = document.querySelector('input[name="driveSaveMode"][value="copy"]');
      copyRadio.checked = true;
      overwriteRadio.disabled = !canOverwrite;
      $('cardSaveCopy').classList.add('selected');
      $('cardSaveOverwrite').classList.remove('selected');
      $('cardSaveOverwrite').style.opacity = canOverwrite ? '1' : '0.45';
      $('overwriteDesc').textContent = canOverwrite
        ? ('원본(' + state.docMeta.name + ') 업데이트')
        : '드라이브에서 연 파일만 가능';

      updateSecurityStatusUI();
      switchExportHubTab(defaultTab || 'pdf');
      openModal('modalExportHub');
    }

    document.querySelectorAll('#exportHubTabs .hub-tab').forEach(function (b) {
      b.onclick = function () { switchExportHubTab(b.dataset.exporttab); };
    });

    $('btnOpenExportModal').onclick = function () { openExportHubModal('pdf'); };

    document.querySelectorAll('[data-savetarget]').forEach(function (btn) {
      btn.onclick = function () {
        document.querySelectorAll('[data-savetarget]').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        state.saveTarget = btn.dataset.savetarget;
        $('saveTargetDrive').classList.toggle('hidden', state.saveTarget !== 'drive');
        if (state.saveTarget === 'local') {
          $('saveFileName').disabled = false;
        } else {
          var mode = document.querySelector('input[name="driveSaveMode"]:checked').value;
          $('saveFileName').disabled = (mode === 'overwrite');
        }
      };
    });

    document.querySelectorAll('input[name="driveSaveMode"]').forEach(function (r) {
      r.onchange = function () {
        $('cardSaveCopy').classList.toggle('selected', r.value === 'copy');
        $('cardSaveOverwrite').classList.toggle('selected', r.value === 'overwrite');
        $('saveFileName').disabled = (r.value === 'overwrite');
      };
    });

    document.querySelectorAll('input[name="optMode"]').forEach(function (r) {
      r.onchange = function () {
        selectOptimizeMode(r.value);
      };
    });
    // Auto-select corresponding mode when user interacts directly with its controls (no layout jump)
    $('savePdfCompat').addEventListener('focus', function () { selectOptimizeMode('structure'); });
    $('savePdfCompat').addEventListener('change', function () { selectOptimizeMode('structure'); });
    $('optResampleDpi').addEventListener('focus', function () { selectOptimizeMode('resample'); });
    $('optResampleDpi').addEventListener('change', function () { selectOptimizeMode('resample'); });
    $('optResampleQuality').addEventListener('mousedown', function () { selectOptimizeMode('resample'); });
    $('optResampleQuality').oninput = function (e) {
      selectOptimizeMode('resample');
      $('optQualityVal').textContent = e.target.value + '%';
    };
    $('btnConfirmSave').onclick = executeSave;

    // Print & High-Res Image Export inside Unified Export Hub
    $('btnConfirmImgExport').onclick = executeHighResImageExport;
    $('btnConfirmPrint').onclick = function () {
      closeModal('modalExportHub');
      executePrint();
    };


    // ---- V3.0: 3-Mode Workspace Switcher ----
    loadPersistedWorkspaceMode();
    document.querySelectorAll('#workspaceModeGroup .ws-mode-btn').forEach(function (btn) {
      btn.onclick = function () {
        applyWorkspaceMode(btn.dataset.wsmode, true, false);
      };
    });

    // ---- V3.0: New Note Creator Modal & Quick Note Page Controls ----
    $('btnNoteLibrary').onclick = openNoteLibraryModal;
    $('btnEmptyNoteLib').onclick = openNoteLibraryModal;
    function capturePendingFolderFromDocsLib() {
      var af = state.docsLib.activeFolderId;
      state.docsLib.pendingFolderId = (af && af !== '__all__' && af !== '__unfiled__') ? af : null;
    }
    $('btnNoteLibCreate').onclick = function () {
      capturePendingFolderFromDocsLib();
      closeModal('modalNoteLibrary');
      openNewNoteModal();
    };
    $('btnDocsLibOpenPdf').onclick = function () {
      capturePendingFolderFromDocsLib();
      closeModal('modalNoteLibrary');
      openOpenHubModal();
    };
    $('btnDocsAddFolder').onclick = function () {
      createLibraryFolderInteractive();
    };
    $('btnDocsSelectAll').onclick = function () {
      var vis = state.docsLib.lastVisibleDocs || [];
      if (!vis.length) return;
      var allSelected = vis.every(function (d) { return state.docsLib.selectedIds.has(d.id); });
      if (allSelected) {
        vis.forEach(function (d) { state.docsLib.selectedIds.delete(d.id); });
      } else {
        vis.forEach(function (d) { state.docsLib.selectedIds.add(d.id); });
      }
      renderNoteLibraryGridOnly();
    };
    $('btnDocsClearSel').onclick = function () {
      state.docsLib.selectedIds.clear();
      renderNoteLibraryGridOnly();
    };
    $('btnDocsBatchExport').onclick = function () {
      var cnt = state.docsLib.selectedIds.size;
      if (!cnt) return;
      if (cnt === 1) {
        executeBatchPdfExport('individual');
        return;
      }
      $('batchExportSummary').textContent = '선택한 ' + cnt + '개 문서를 PDF로 일괄 변환합니다.';
      openModal('modalBatchExport');
    };
    document.querySelectorAll('input[name="batchExportMode"]').forEach(function (r) {
      r.onchange = function () {
        $('cardBatchZip').classList.toggle('selected', r.value === 'zip');
        $('cardBatchMerge').classList.toggle('selected', r.value === 'merge');
        $('cardBatchIndividual').classList.toggle('selected', r.value === 'individual');
      };
    });
    $('btnConfirmBatchExport').onclick = function () {
      var checked = document.querySelector('input[name="batchExportMode"]:checked');
      executeBatchPdfExport(checked ? checked.value : 'zip');
    };
    $('btnMoveCreateNewFolder').onclick = async function () {
      var docId = state.docsLib.moveDocId;
      var created = await createLibraryFolderInteractive();
      if (created && docId) {
        closeModal('modalMoveDocFolder');
        await moveLibraryDocToFolder(docId, created.id);
      }
    };
    document.querySelectorAll('#docsTypeFilterGroup .docs-filter-pill').forEach(function (btn) {
      btn.onclick = function () {
        state.docsLib.typeFilter = btn.dataset.docfilter || 'all';
        renderNoteLibraryGridOnly();
      };
    });
    $('docsSortSelect').onchange = function (e) {
      state.docsLib.sortBy = e.target.value || 'updated-desc';
      renderNoteLibraryGridOnly();
    };
    $('noteLibSearchInput').oninput = function () { renderNoteLibraryGridOnly(); };
    $('btnNoteLibSync').onclick = async function () {
      if (!isDriveSyncEnvironmentReady()) {
        try {
          await fetchGasContext({ forceRefresh: true });
        } catch (authErr) {
          return toast(authErr.message, 'warn');
        }
      }
      syncNoteLibraryWithDrive({ silent: false });
    };

    // PWA Google Drive Connect / Disconnect Button
    $('btnPwaAuth').onclick = async function () {
      if (isDriveSyncEnvironmentReady()) {
        await disconnectPwaGoogleDrive();
        return;
      }
      try {
        await fetchGasContext({ forceRefresh: true });
        await syncNoteLibraryWithDrive({ silent: false });
        toast('Google 드라이브가 연결되었습니다.', 'success');
      } catch (err) {
        toast(err.message, 'warn');
      }
    };

    // PWA App Install Button (Chrome / Edge / Android)
    $('btnPwaInstall').onclick = async function () {
      if (!_deferredInstallPrompt) return;
      try {
        _deferredInstallPrompt.prompt();
        await _deferredInstallPrompt.userChoice;
      } catch (_) {}
      _deferredInstallPrompt = null;
      $('btnPwaInstall').classList.add('hidden');
    };
    $('btnNoteLibOpenDriveFolder').onclick = function () {
      if (_driveNotesFolderId) {
        window.open('https://drive.google.com/drive/folders/' + _driveNotesFolderId, '_blank', 'noopener,noreferrer');
      }
    };
    $('btnEmptyNewNote').onclick = openNewNoteModal;
    $('btnTabAddNote').onclick = openNewNoteModal;
    refreshNoteLibraryCountBadge();
    $('btnQuickNoteAddPage').onclick = function () { insertBlankAfterCurrent(); };
    $('btnNoteBottomAddPage').onclick = function () {
      var tab = getActiveTab();
      if (tab) appendIdenticalNotePageToTab(tab);
    };
    $('btnInspectorDictate').onclick = function () {
      var ta = $('propTextContent');
      var lbl = $('inspectorDictateLabel');
      toggleVoiceDictationForTextarea(ta, $('btnInspectorDictate'), lbl, function (val) {
        var ov = getSelectedOverlay();
        if (ov && ov.type === 'text') {
          ov.text = val;
          refreshOverlaysOnly();
          commitOverlayChange();
        }
      });
    };
    $('propDictateLang').onchange = function (e) {
      state.dictation.lang = e.target.value || 'ko-KR';
      markPrefsChangedAndScheduleSync();
      if (isVoiceDictationActiveFor($('propTextContent'))) {
        stopVoiceDictation();
        $('btnInspectorDictate').click();
      }
    };
    $('btnNoteAddSamePage').onclick = function () { insertBlankAfterCurrent(); };
    $('btnNoteAddOtherTplPage').onclick = function () {
      var tplVal = $('propAddOtherTplSelect').value || 'blank';
      insertBlankAfterCurrent(tplVal);
    };
    $('orgAddNotePage').onclick = function () {
      var tplVal = $('orgNoteTplSelect') ? $('orgNoteTplSelect').value : '__same__';
      insertBlankAfterCurrent(tplVal);
    };

    // Floating Note Template Quick-Add Menu in Topbar
    function closeNoteTplMenu() {
      var m = $('noteTplAddMenu');
      if (m) m.classList.add('hidden');
    }
    $('btnQuickNoteTplMenu').onclick = function (e) {
      e.stopPropagation();
      hideGlobalTooltip();
      var m = $('noteTplAddMenu');
      if (!m) return;
      if (!m.classList.contains('hidden')) { closeNoteTplMenu(); return; }
      var r = $('btnQuickNoteTplMenu').getBoundingClientRect();
      m.classList.remove('hidden');
      var left = Math.max(8, Math.min(window.innerWidth - m.offsetWidth - 8, r.right - m.offsetWidth));
      m.style.left = Math.round(left) + 'px';
      m.style.top = Math.round(r.bottom + 6) + 'px';
    };
    document.querySelectorAll('#noteTplAddMenu [data-addtpl]').forEach(function (itemBtn) {
      itemBtn.onclick = function (e) {
        e.stopPropagation();
        closeNoteTplMenu();
        insertBlankAfterCurrent(itemBtn.dataset.addtpl);
      };
    });
    document.addEventListener('pointerdown', function (e) {
      var m = $('noteTplAddMenu');
      if (!m || m.classList.contains('hidden')) return;
      if (e.target.closest && (e.target.closest('#noteTplAddMenu') || e.target.closest('#btnQuickNoteTplMenu'))) return;
      closeNoteTplMenu();
    });

    document.querySelectorAll('[data-notebg]').forEach(function (btn) {
      btn.onclick = function () {
        state.noteCreator.bgColor = btn.dataset.notebg;
        document.querySelectorAll('[data-notebg]').forEach(function (b) { b.classList.toggle('active', b === btn); });
      };
    });
    document.querySelectorAll('[data-notetpl]').forEach(function (btn) {
      btn.onclick = function () {
        state.noteCreator.template = btn.dataset.notetpl;
        document.querySelectorAll('[data-notetpl]').forEach(function (b) { b.classList.toggle('active', b === btn); });
      };
    });
    $('btnConfirmNewNote').onclick = function () {
      var title = $('noteTitleInput').value.trim() || '새 노트';
      var sizeKey = $('notePaperSize').value || 'a4-p';
      var cnt = parseInt($('noteInitPages').value, 10) || 1;
      closeModal('modalNewNote');
      createNewNoteTab({
        title: title,
        paperSize: sizeKey,
        pageCount: cnt,
        template: state.noteCreator.template || 'ruled',
        bgColor: state.noteCreator.bgColor || '#ffffff'
      });
    };
    $('noteTitleInput').onkeydown = function (e) {
      if (e.key === 'Enter') $('btnConfirmNewNote').click();
    };

    // Change Current Note Page Template / BG Live
    $('propCurrentPageTemplate').onchange = function (e) {
      var curP = state.pages[state.currentPageIdx];
      if (!curP || !curP.isBlank) return;
      curP.noteTemplate = e.target.value;
      if (state.docMeta.noteConfig) state.docMeta.noteConfig.template = e.target.value;
      pushHistory();
      state.multiGridSig = '';
      renderThumbnails('thumbList');
      renderCurrentPage({ scrollToPage: false });
    };
    $('propCurrentPageBg').onchange = function (e) {
      var curP = state.pages[state.currentPageIdx];
      if (!curP || !curP.isBlank) return;
      curP.noteBgColor = e.target.value;
      if (state.docMeta.noteConfig) state.docMeta.noteConfig.bgColor = e.target.value;
      pushHistory();
      state.multiGridSig = '';
      renderThumbnails('thumbList');
      renderCurrentPage({ scrollToPage: false });
    };

    // ---- V3.0: Import Pages From Other Open Tabs & Send Current Page to Note ----
    $('btnQuickImportPages').onclick = openImportPagesModal;
    $('orgImportFromTab').onclick = openImportPagesModal;
    $('importSrcTabSelect').onchange = function (e) {
      state.importModal.srcTabId = e.target.value;
      state.importModal.selectedUids = new Set();
      renderImportPagesGrid();
    };
    $('btnImportSelectAll').onclick = function () {
      var srcTab = getTabById(state.importModal.srcTabId);
      if (!srcTab) return;
      if (state.importModal.selectedUids.size === srcTab.pages.length) {
        state.importModal.selectedUids.clear();
      } else {
        srcTab.pages.forEach(function (p) { state.importModal.selectedUids.add(p.uid); });
      }
      renderImportPagesGrid();
    };
    $('btnConfirmImportPages').onclick = confirmImportPagesFromModal;

    $('btnQuickSendToNote').onclick = function () {
      syncCurrentStateToTab();
      var srcTab = getActiveTab();
      var curPage = state.pages[state.currentPageIdx];
      var noteTab = null;
      for (var ni = 0; ni < state.tabs.length; ni++) {
        if (state.tabs[ni].id !== state.activeTabId && state.tabs[ni].docMeta && state.tabs[ni].docMeta.isNote) {
          noteTab = state.tabs[ni];
          break;
        }
      }
      if (!srcTab || !curPage || !noteTab) return;
      clonePagesIntoTargetTab(srcTab, noteTab, [curPage], 'end');
      renderDocTabs();
    };

    // ---- V3.0: Snapshot Direct Paste to Note / Open Tab ----
    $('btnSnapPasteToTab').onclick = pasteLastSnapshotToTargetTab;

    // ---- V3.0: External Photo / Image Insertion & Global Ctrl+V Clipboard Paste ----
    $('btnToolImage').onclick = function () {
      $('fileInputInsertImg').click();
    };
    $('fileInputInsertImg').onchange = async function (e) {
      var fl = e.target.files ? Array.prototype.slice.call(e.target.files) : [];
      if (fl.length) await insertExternalImageFiles(fl);
      e.target.value = '';
    };

    window.addEventListener('paste', async function (e) {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      var items = (e.clipboardData && e.clipboardData.items) ? e.clipboardData.items : null;
      if (!items) return;
      var pastedImgs = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.indexOf('image/') === 0) {
          var f = items[i].getAsFile();
          if (f) pastedImgs.push(f);
        }
      }
      if (pastedImgs.length) {
        e.preventDefault();
        await insertExternalImageFiles(pastedImgs);
      }
    });

    // ---- V3.0: Image Overlay Inspector Controls ----
    $('propImgOpacity').oninput = function (e) {
      var ov = getSelectedOverlay();
      if (ov && ov.type === 'image') {
        ov.opacity = Number(e.target.value);
        $('imgOpacityVal').textContent = ov.opacity + '%';
        refreshOverlaysOnly();
      }
    };
    $('propImgOpacity').onchange = function () { if (getSelectedOverlay()) commitOverlayChange(); };
    $('propImgRotate').oninput = function (e) {
      var ov = getSelectedOverlay();
      if (ov && ov.type === 'image') {
        ov.rotate = Number(e.target.value);
        $('imgRotateVal').textContent = ov.rotate + '°';
        refreshOverlaysOnly();
      }
    };
    $('propImgRotate').onchange = function () { if (getSelectedOverlay()) commitOverlayChange(); };
    $('btnImgRot90').onclick = function () {
      var ov = getSelectedOverlay();
      if (ov && ov.type === 'image') {
        var next = ((ov.rotate || 0) + 90) % 360;
        if (next > 180) next -= 360;
        ov.rotate = next;
        $('propImgRotate').value = next;
        $('imgRotateVal').textContent = next + '°';
        commitOverlayChange();
        refreshOverlaysOnly();
      }
    };
    $('propImgBorderEnabled').onchange = function (e) {
      var ov = getSelectedOverlay();
      if (ov && ov.type === 'image') {
        ov.borderEnabled = e.target.checked;
        commitOverlayChange();
        refreshOverlaysOnly();
      }
    };
    $('propImgBorderColor').oninput = function (e) {
      var ov = getSelectedOverlay();
      if (ov && ov.type === 'image') {
        ov.borderColor = e.target.value;
        $('propImgBorderHex').textContent = e.target.value.toUpperCase();
        refreshOverlaysOnly();
      }
    };
    $('propImgBorderColor').onchange = function () { if (getSelectedOverlay()) commitOverlayChange(); };
    $('btnDuplicateImgOverlay').onclick = function () {
      var ctx = getSelectedOverlayContext();
      if (!ctx || !ctx.ov || !ctx.page) return;
      var copy = JSON.parse(JSON.stringify(ctx.ov));
      copy.id = uid();
      copy.x = Math.min(0.95 - copy.w, copy.x + 0.03);
      copy.y = Math.min(0.95 - copy.h, copy.y + 0.03);
      ctx.page.overlays.push(copy);
      if (ctx.isDual) {
        state.dualView.dualSelected.overlayId = copy.id;
        pushHistoryForTab(ctx.tab);
      } else {
        state.selectedOverlayId = copy.id;
        pushHistory();
      }
      refreshOverlaysOnly();
      updateInspector(null);
    };
    $('btnDeleteImgOverlay').onclick = function () {
      var ctx = getSelectedOverlayContext();
      if (ctx && ctx.ov) deleteOverlay(ctx.ov.id);
    };

    // ---- V3.0: Enhanced Shape Inspector Controls (Swatches, Dash Style, Rotation, Duplicate) ----
    document.querySelectorAll('[data-shapecolor]').forEach(function (sw) {
      sw.onclick = function () {
        var col = sw.dataset.shapecolor;
        state.shapeTool.strokeColor = col;
        var ov = getSelectedOverlay();
        if (ov && ov.type === 'shape') {
          ov.strokeColor = col;
          commitOverlayChange();
          refreshOverlaysOnly();
          syncShapeInspector(ov);
        } else {
          syncShapeInspector(null);
        }
      };
    });
    document.querySelectorAll('[data-shapedash]').forEach(function (db) {
      db.onclick = function () {
        var dash = db.dataset.shapedash;
        state.shapeTool.strokeDash = dash;
        var ov = getSelectedOverlay();
        if (ov && ov.type === 'shape') {
          ov.strokeDash = dash;
          commitOverlayChange();
          refreshOverlaysOnly();
          syncShapeInspector(ov);
        } else {
          syncShapeInspector(null);
        }
      };
    });
    $('propShapeRotate').oninput = function (e) {
      var ov = getSelectedOverlay();
      if (ov && ov.type === 'shape') {
        ov.rotate = Number(e.target.value);
        $('shapeRotateVal').textContent = ov.rotate + '°';
        refreshOverlaysOnly();
      }
    };
    $('propShapeRotate').onchange = function () { if (getSelectedOverlay()) commitOverlayChange(); };
    $('btnDuplicateShapeOverlay').onclick = function () {
      var ctx = getSelectedOverlayContext();
      if (!ctx || !ctx.ov || !ctx.page) return;
      var copy = JSON.parse(JSON.stringify(ctx.ov));
      copy.id = uid();
      copy.x = Math.min(0.95 - copy.w, copy.x + 0.03);
      copy.y = Math.min(0.95 - copy.h, copy.y + 0.03);
      ctx.page.overlays.push(copy);
      if (ctx.isDual) {
        state.dualView.dualSelected.overlayId = copy.id;
        pushHistoryForTab(ctx.tab);
      } else {
        state.selectedOverlayId = copy.id;
        pushHistory();
      }
      refreshOverlaysOnly();
      updateInspector(null);
    };

    // Keyboard Shortcuts
    window.addEventListener('keydown', function (e) {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      var k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); undo(); }
      else if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); redo(); }
      else if ((e.ctrlKey || e.metaKey) && k === 'f') { e.preventDefault(); $('btnToolSearch').click(); }
      else if ((e.ctrlKey || e.metaKey) && k === 'o') { e.preventDefault(); openLocal(); }
      else if ((e.ctrlKey || e.metaKey) && k === 's') { e.preventDefault(); if (!$('btnOpenExportModal').disabled) openExportHubModal('pdf'); }
      else if ((e.ctrlKey || e.metaKey) && k === 'p') { e.preventDefault(); executePrint(); }
      else if (e.key === 'Delete' || e.key === 'Backspace') { var selCtx = getSelectedOverlayContext(); if (selCtx && selCtx.ov) { e.preventDefault(); deleteOverlay(selCtx.ov.id); } }
      else if (k === 'v') setTool('select');
      else if (k === 'h') setTool('hand');
      else if (k === 't') setTool('text');
      else if (k === 'm') { setTool('pen'); setPenMode('highlighter'); }
      else if (k === 'p' && !e.ctrlKey && !e.metaKey) { setTool('pen'); if (state.penTool.activeMode === 'eraser') setPenMode(state.penTool.lastDrawMode || 'ballpoint'); }
      else if (k === 'e' && !e.ctrlKey && !e.metaKey) { setTool('pen'); setPenMode('eraser'); }
      else if (k === 'd') setTool('shape');
      else if (k === 'i' && !e.ctrlKey && !e.metaKey) $('btnToolImage').click();
      else if (k === 'c' && !e.ctrlKey && !e.metaKey) setTool('snapshot');
      else if (k === 'b' && !e.ctrlKey && !e.metaKey) $('btnToolBookmarks').click();
      else if (k === 'r') rotateCurrentPage(90);
      else if (e.key === 'Escape' && state.fullscreenView) { e.preventDefault(); exitFullscreenView(); }
      else if (e.key === 'PageDown') $('btnNextPage').click();
      else if (e.key === 'PageUp') $('btnPrevPage').click();
    });
  }

  var _winResizeTimer = null;
  window.addEventListener('resize', function () {
    positionPenPresetPopover();
    if (_winResizeTimer) clearTimeout(_winResizeTimer);
    _winResizeTimer = setTimeout(function () {
      if (state.dualView.active) {
        if (state.dualView.left.zoomMode !== 'manual') rebuildDualPane('left', true);
        if (state.dualView.right.zoomMode !== 'manual') rebuildDualPane('right', true);
      } else if (state.pages.length && state.zoomMode !== 'manual') {
        state.multiGridSig = '';
        renderCurrentPage({ scrollToPage: true });
      }
    }, 220);
  });

  // Boot (register listeners first, then warm up GAS OAuth context)
  document.addEventListener('DOMContentLoaded', function () {
    initGlobalTooltip();
    bindAllEvents();

    function flushAllPendingPersistence(useKeepalive) {
      if (!state.bootRestoreDone || state.sessionRestoring) return;
      if (useKeepalive) flushUserProfileKeepaliveSync();
      else uploadUserProfileToDrive();
      if (state.tabs.length) {
        saveWorkspaceSessionNow();
        state.tabs.forEach(function (t) {
          if (t.docMeta && t.pages && t.pages.length) {
            saveNoteTabToLibraryNow(t, { immediateCloud: true, keepalive: !!useKeepalive });
          }
        });
      }
    }

    // Save workspace session + user profile + all open docs to IndexedDB & Google Drive when leaving/hiding/closing tab
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { stopVoiceDictation(); flushAllPendingPersistence(true); }
      else if (isDriveSyncEnvironmentReady()) syncNoteLibraryWithDrive({ silent: true });
    });
    window.addEventListener('pagehide', function () { flushAllPendingPersistence(true); });
    window.addEventListener('beforeunload', function () { flushAllPendingPersistence(true); });

    // Background 60s safety heartbeat sync while tab is visible and idle
    setInterval(function () {
      if (document.hidden || state.isActivelyDrawing || !state.bootRestoreDone || state.sessionRestoring) return;
      if (isDriveSyncEnvironmentReady()) {
        syncNoteLibraryWithDrive({ silent: true });
      }
    }, 60000);

    // Restore prior local session first (fast offline-first boot); otherwise open '내 문서' by default
    _bootRestorePromise = restoreWorkspaceSessionOnBoot().then(function (restored) {
      if (!restored && state.tabs.length === 0) {
        openNoteLibraryModal();
      }
      return restored;
    });

    // Register PWA Service Worker for full offline launch & fast asset caching
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js').catch(function (swErr) {
          console.warn('Service Worker registration deferred:', swErr);
        });
      });
    }

    // Listen for Chrome/Edge/Android PWA install prompt
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      _deferredInstallPrompt = e;
      if ($('btnPwaInstall')) $('btnPwaInstall').classList.remove('hidden');
    });
    window.addEventListener('appinstalled', function () {
      _deferredInstallPrompt = null;
      if ($('btnPwaInstall')) $('btnPwaInstall').classList.add('hidden');
    });

    // Fetch GAS token OR restore cached PWA OAuth token — then silently auto-sync Docs + User Settings + Workspace!
    updatePwaAuthButtonUI();
    if (typeof google !== 'undefined' && google.script) {
      fetchGasContext().then(function () {
        syncNoteLibraryWithDrive({ silent: true });
      }).catch(function () {
        setNoteSyncBadge('warn', '오프라인 저장 (드라이브 미연결)');
      });
    } else if (restorePwaTokenFromSession()) {
      syncNoteLibraryWithDrive({ silent: true });
    } else {
      setNoteSyncBadge('warn', isPwaGoogleClientConfigured() ? '오프라인 저장 (상단 드라이브 연결 클릭)' : '오프라인 로컬 모드');
    }
  });
})();
