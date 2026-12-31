(() => {
  'use strict';

  const MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
  const PLACES_DATA_URL = './data/places.json';
  const RESOLVE_GMAPS_API = './api/resolve-gmaps';
  const STORAGE_KEY_LANG = 'jp_zh_map_lang';
  const STORAGE_KEY_PLACES = 'jp_zh_map_places_v1';

  // Default center: Nagoya / Sakae
  const DEFAULT_CENTER = [136.9083, 35.1709];
  const DEFAULT_ZOOM = 12;

  const TEXT_FIELD_EXPRESSIONS = {
    zh: ['coalesce', ['get', 'name:zh-Hant'], ['get', 'name:zh'], ['get', 'name']],
    ja: ['get', 'name'],
  };

  const UI_TEXT = {
    zh: {
      searchPlaceholder: '搜尋日本地點、車站或自訂景點...',
      placesBtn: '景點',
      gmapsBtn: '匯入 Google Maps',
      drawerTitle: '自訂景點',
      drawerHint: '提示：長按地圖任一處（電腦右鍵）也可直接新增景點',
      navBtn: '用 Google Maps 導航',
      saveBtn: '加入自訂景點',
      editBtn: '編輯景點',
      deleteBtn: '刪除',
      switched: '已切換為繁體中文地標',
      loadError: '無法讀取預設景點（data/places.json）',
      emptyPlaces: '目前沒有自訂景點，按上方「＋ 新增」或長按地圖即可建立',
      searching: '搜尋中...',
      noResults: '找不到符合的地點，試試改用日文或英文關鍵字',
      savedBadge: '自訂',
      osmBadge: '地圖',
      previewCategory: '預覽地點',
      gmapsCategory: 'Google Maps 匯入',
      placeSaved: '已儲存自訂景點',
      placeDeleted: '已刪除景點',
      exported: '已匯出 places.json',
      importedCount: (n) => `已匯入 ${n} 個景點`,
      resolvingLink: '正在解析 Google Maps 連結...',
    },
    ja: {
      searchPlaceholder: '日本の場所・駅・保存スポットを検索...',
      placesBtn: 'スポット',
      gmapsBtn: 'Googleマップ読込',
      drawerTitle: '保存スポット',
      drawerHint: 'ヒント：地図を長押し（PCは右クリック）でもスポット追加できます',
      navBtn: 'Google マップでナビ',
      saveBtn: 'スポットに保存',
      editBtn: '編集',
      deleteBtn: '削除',
      switched: '日本語表記に切り替えました',
      loadError: '初期スポットを読み込めませんでした（data/places.json）',
      emptyPlaces: '保存スポットがありません。「＋ 新增」または地図長押しで追加できます',
      searching: '検索中...',
      noResults: '一致する場所が見つかりませんでした',
      savedBadge: '保存済',
      osmBadge: '地図',
      previewCategory: 'プレビュー',
      gmapsCategory: 'Googleマップ取込',
      placeSaved: 'スポットを保存しました',
      placeDeleted: 'スポットを削除しました',
      exported: 'places.json を書き出しました',
      importedCount: (n) => `${n} 件のスポットを読み込みました`,
      resolvingLink: 'Google マップのリンクを解析中...',
    },
  };

  let currentLang = loadSavedLanguage();
  let places = [];
  let markerRecords = [];
  let previewMarker = null;
  let activePlace = null;
  let activeIsPreview = false;
  let toastTimer = null;
  let searchDebounceTimer = null;
  let searchAbortController = null;

  // Track original symbol text-fields so highway shields (ref) or house numbers stay intact
  const originalTextFields = new Map();

  // DOM Elements
  const searchInput = document.getElementById('search-input');
  const searchClearBtn = document.getElementById('search-clear');
  const searchResultsEl = document.getElementById('search-results');
  const langToggleEl = document.getElementById('lang-toggle');
  const langButtons = Array.from(langToggleEl.querySelectorAll('.lang-btn'));
  const placesToggleBtn = document.getElementById('places-toggle');
  const placesToggleLabel = document.getElementById('places-toggle-label');
  const placesCountEl = document.getElementById('places-count');
  const gmapsImportBtn = document.getElementById('gmaps-import-btn');
  const gmapsBtnLabel = document.getElementById('gmaps-btn-label');

  const placesDrawer = document.getElementById('places-drawer');
  const drawerTitle = document.getElementById('drawer-title');
  const drawerHint = document.getElementById('drawer-hint');
  const drawerCloseBtn = document.getElementById('drawer-close');
  const addPlaceBtn = document.getElementById('add-place-btn');
  const placesListEl = document.getElementById('places-list');
  const exportJsonBtn = document.getElementById('export-json-btn');
  const importJsonBtn = document.getElementById('import-json-btn');
  const importJsonFile = document.getElementById('import-json-file');

  const sheetBackdrop = document.getElementById('sheet-backdrop');
  const placeSheet = document.getElementById('place-sheet');
  const sheetCategory = document.getElementById('sheet-category');
  const sheetTitle = document.getElementById('sheet-title');
  const sheetSubtitle = document.getElementById('sheet-subtitle');
  const sheetNote = document.getElementById('sheet-note');
  const sheetCoords = document.getElementById('sheet-coords');
  const sheetSaveBtn = document.getElementById('sheet-save-btn');
  const sheetSaveLabel = document.getElementById('sheet-save-label');
  const sheetNavBtn = document.getElementById('sheet-nav-btn');
  const sheetNavLabel = document.getElementById('sheet-nav-label');
  const sheetManageActions = document.getElementById('sheet-manage-actions');
  const sheetEditBtn = document.getElementById('sheet-edit-btn');
  const sheetEditLabel = document.getElementById('sheet-edit-label');
  const sheetDeleteBtn = document.getElementById('sheet-delete-btn');
  const sheetDeleteLabel = document.getElementById('sheet-delete-label');
  const sheetCloseBtn = document.getElementById('sheet-close');

  const placeModalBackdrop = document.getElementById('place-modal-backdrop');
  const placeModalTitle = document.getElementById('place-modal-title');
  const placeModalClose = document.getElementById('place-modal-close');
  const placeModalCancel = document.getElementById('place-modal-cancel');
  const placeForm = document.getElementById('place-form');
  const placeIdInput = document.getElementById('place-id-input');
  const placeNameZhInput = document.getElementById('place-name-zh');
  const placeNameJaInput = document.getElementById('place-name-ja');
  const placeCategoryInput = document.getElementById('place-category');
  const placeLatInput = document.getElementById('place-lat');
  const placeLngInput = document.getElementById('place-lng');
  const placeNoteInput = document.getElementById('place-note');

  const gmapsModalBackdrop = document.getElementById('gmaps-modal-backdrop');
  const gmapsModalClose = document.getElementById('gmaps-modal-close');
  const gmapsModalCancel = document.getElementById('gmaps-modal-cancel');
  const gmapsForm = document.getElementById('gmaps-form');
  const gmapsInput = document.getElementById('gmaps-input');
  const gmapsPasteBtn = document.getElementById('gmaps-paste-btn');
  const gmapsSubmitBtn = document.getElementById('gmaps-submit-btn');

  const toastEl = document.getElementById('toast');

  function loadSavedLanguage() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_LANG);
      return saved === 'ja' ? 'ja' : 'zh';
    } catch {
      return 'zh';
    }
  }

  function saveLanguage(lang) {
    try {
      localStorage.setItem(STORAGE_KEY_LANG, lang);
    } catch {
      // Ignore storage quota or private-mode errors
    }
  }

  function loadStoredPlaces() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_PLACES);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? sanitizePlaces(parsed) : null;
    } catch {
      return null;
    }
  }

  function persistPlaces() {
    try {
      localStorage.setItem(STORAGE_KEY_PLACES, JSON.stringify(places));
    } catch (err) {
      console.warn('[storage] Failed to persist places:', err);
    }
  }

  function sanitizePlaces(list) {
    return list
      .filter(
        (item) =>
          item &&
          typeof Number(item.lat) === 'number' &&
          Number.isFinite(Number(item.lat)) &&
          typeof Number(item.lng) === 'number' &&
          Number.isFinite(Number(item.lng))
      )
      .map((item, idx) => ({
        id: String(item.id || `place-${Date.now()}-${idx}`),
        name_zh: String(item.name_zh || item.name_ja || '未命名景點').trim(),
        name_ja: String(item.name_ja || '').trim(),
        category: String(item.category || '景點').trim(),
        lat: Number(item.lat),
        lng: Number(item.lng),
        note: String(item.note || '').trim(),
      }));
  }

  function showToast(message, durationMs = 2400) {
    toastEl.textContent = message;
    toastEl.hidden = false;
    if (toastTimer) {
      clearTimeout(toastTimer);
    }
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, durationMs);
  }

  function getPlaceDisplayNames(place, lang) {
    const primary = lang === 'zh' ? (place.name_zh || place.name_ja) : (place.name_ja || place.name_zh);
    const secondary = lang === 'zh' ? place.name_ja : place.name_zh;
    return {
      primary: primary || '未命名景點',
      secondary: secondary && secondary !== primary ? secondary : '',
    };
  }

  function isNameTextField(textField) {
    if (!textField) return false;
    const serialized = typeof textField === 'string' ? textField : JSON.stringify(textField);
    return serialized.includes('name');
  }

  function applyMapLanguage(mapInstance, lang) {
    const style = mapInstance.getStyle();
    if (!style || !Array.isArray(style.layers)) return;

    const expression = TEXT_FIELD_EXPRESSIONS[lang] || TEXT_FIELD_EXPRESSIONS.zh;

    for (const layer of style.layers) {
      if (layer.type !== 'symbol' || !layer.layout || !layer.layout['text-field']) {
        continue;
      }

      if (!originalTextFields.has(layer.id)) {
        originalTextFields.set(layer.id, layer.layout['text-field']);
      }

      const originalField = originalTextFields.get(layer.id);
      if (!isNameTextField(originalField)) {
        continue;
      }

      try {
        mapInstance.setLayoutProperty(layer.id, 'text-field', expression);
      } catch (err) {
        console.warn(`[lang] Skipped layer "${layer.id}":`, err);
      }
    }
  }

  function updateLanguageUI(lang) {
    document.documentElement.lang = lang === 'zh' ? 'zh-Hant' : 'ja';

    langButtons.forEach((btn) => {
      const isActive = btn.dataset.lang === lang;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
    });

    const copy = UI_TEXT[lang] || UI_TEXT.zh;
    searchInput.placeholder = copy.searchPlaceholder;
    placesToggleLabel.textContent = copy.placesBtn;
    gmapsBtnLabel.textContent = copy.gmapsBtn;
    drawerTitle.textContent = copy.drawerTitle;
    drawerHint.textContent = copy.drawerHint;
    sheetNavLabel.textContent = copy.navBtn;
    sheetSaveLabel.textContent = copy.saveBtn;
    sheetEditLabel.textContent = copy.editBtn;
    sheetDeleteLabel.textContent = copy.deleteBtn;

    for (const record of markerRecords) {
      const { primary } = getPlaceDisplayNames(record.place, lang);
      record.labelEl.textContent = primary;
      record.el.setAttribute('aria-label', primary);
    }

    renderPlacesList();

    if (activePlace) {
      populateBottomSheet(activePlace, activeIsPreview);
    }
  }

  function setLanguage(mapInstance, lang, announce = false) {
    if (lang !== 'zh' && lang !== 'ja') return;
    currentLang = lang;
    saveLanguage(lang);
    updateLanguageUI(lang);
    if (mapInstance.isStyleLoaded()) {
      applyMapLanguage(mapInstance, lang);
    }
    if (announce) {
      showToast(UI_TEXT[lang].switched, 1600);
    }
  }

  function populateBottomSheet(place, isPreview = false) {
    const { primary, secondary } = getPlaceDisplayNames(place, currentLang);
    sheetCategory.textContent = place.category || (isPreview ? UI_TEXT[currentLang].previewCategory : '景點');
    sheetCategory.classList.toggle('preview', isPreview);
    sheetTitle.textContent = primary;
    sheetSubtitle.textContent = secondary;
    sheetSubtitle.hidden = !secondary;
    sheetNote.textContent = place.note || '';
    sheetNote.hidden = !place.note;
    sheetCoords.textContent = `${place.lat.toFixed(5)}, ${place.lng.toFixed(5)}`;

    const navUrl = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(place.lat)},${encodeURIComponent(place.lng)}`;
    sheetNavBtn.href = navUrl;

    sheetSaveBtn.hidden = !isPreview;
    sheetManageActions.hidden = isPreview;
  }

  function openPlaceSheet(place, isPreview = false) {
    activePlace = place;
    activeIsPreview = isPreview;
    populateBottomSheet(place, isPreview);

    for (const record of markerRecords) {
      record.el.classList.toggle('selected', !isPreview && record.place.id === place.id);
    }

    sheetBackdrop.hidden = false;
    placeSheet.classList.add('open');
    placeSheet.setAttribute('aria-hidden', 'false');
  }

  function closePlaceSheet() {
    activePlace = null;
    activeIsPreview = false;
    sheetBackdrop.hidden = true;
    placeSheet.classList.remove('open');
    placeSheet.setAttribute('aria-hidden', 'true');

    for (const record of markerRecords) {
      record.el.classList.remove('selected');
    }
  }

  function clearPreviewMarker() {
    if (previewMarker) {
      previewMarker.remove();
      previewMarker = null;
    }
  }

  function showPreviewPlace(place) {
    clearPreviewMarker();

    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'custom-marker preview selected';
    el.style.border = 'none';
    el.style.background = 'transparent';
    el.style.padding = '0';

    const pin = document.createElement('span');
    pin.className = 'marker-pin';
    pin.setAttribute('aria-hidden', 'true');

    const label = document.createElement('span');
    label.className = 'marker-label';
    const { primary } = getPlaceDisplayNames(place, currentLang);
    label.textContent = primary;
    el.setAttribute('aria-label', primary);

    el.appendChild(pin);
    el.appendChild(label);
    el.addEventListener('click', (event) => {
      event.stopPropagation();
      openPlaceSheet(place, true);
    });

    previewMarker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
      .setLngLat([place.lng, place.lat])
      .addTo(map);

    map.flyTo({
      center: [place.lng, place.lat],
      zoom: Math.max(map.getZoom(), 15),
      speed: 1.4,
      essential: true,
    });

    openPlaceSheet(place, true);
  }

  function setDrawerOpen(isOpen) {
    placesDrawer.hidden = !isOpen;
    placesToggleBtn.setAttribute('aria-expanded', String(isOpen));
  }

  function renderPlacesList() {
    placesCountEl.textContent = String(places.length);
    placesListEl.innerHTML = '';

    if (places.length === 0) {
      const emptyLi = document.createElement('li');
      emptyLi.className = 'place-list-meta';
      emptyLi.style.padding = '12px';
      emptyLi.textContent = UI_TEXT[currentLang].emptyPlaces;
      placesListEl.appendChild(emptyLi);
      return;
    }

    for (const place of places) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'place-list-item';

      const { primary, secondary } = getPlaceDisplayNames(place, currentLang);

      const nameSpan = document.createElement('span');
      nameSpan.className = 'place-list-name';
      nameSpan.textContent = primary;

      const metaSpan = document.createElement('span');
      metaSpan.className = 'place-list-meta';
      metaSpan.textContent = [place.category, secondary].filter(Boolean).join(' · ');

      btn.appendChild(nameSpan);
      btn.appendChild(metaSpan);

      btn.addEventListener('click', () => {
        setDrawerOpen(false);
        focusPlace(place);
      });

      li.appendChild(btn);
      placesListEl.appendChild(li);
    }
  }

  function focusPlace(place) {
    const targetZoom = Math.max(map.getZoom(), 14);
    map.flyTo({
      center: [place.lng, place.lat],
      zoom: targetZoom,
      speed: 1.4,
      essential: true,
    });
    openPlaceSheet(place, false);
  }

  function renderMarkers(mapInstance) {
    for (const record of markerRecords) {
      record.marker.remove();
    }
    markerRecords = [];

    for (const place of places) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'custom-marker';
      el.style.border = 'none';
      el.style.background = 'transparent';
      el.style.padding = '0';

      const pin = document.createElement('span');
      pin.className = 'marker-pin';
      pin.setAttribute('aria-hidden', 'true');

      const label = document.createElement('span');
      label.className = 'marker-label';
      const { primary } = getPlaceDisplayNames(place, currentLang);
      label.textContent = primary;
      el.setAttribute('aria-label', primary);

      el.appendChild(pin);
      el.appendChild(label);

      el.addEventListener('click', (event) => {
        event.stopPropagation();
        setDrawerOpen(false);
        hideSearchResults();
        focusPlace(place);
      });

      const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([place.lng, place.lat])
        .addTo(mapInstance);

      markerRecords.push({ place, marker, el, labelEl: label });
    }
  }

  async function loadPlaces(mapInstance) {
    const stored = loadStoredPlaces();
    if (stored !== null) {
      places = stored;
      renderMarkers(mapInstance);
      renderPlacesList();
      return;
    }

    try {
      const response = await fetch(PLACES_DATA_URL, { cache: 'no-cache' });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const data = await response.json();
      if (!Array.isArray(data)) {
        throw new Error('places.json must be a JSON array');
      }

      places = sanitizePlaces(data);
      persistPlaces();
      renderMarkers(mapInstance);
      renderPlacesList();
    } catch (err) {
      console.error('[places] Failed to load data/places.json:', err);
      places = [];
      renderPlacesList();
      showToast(UI_TEXT[currentLang].loadError, 3500);
    }
  }

  // --- CRUD Modal ---
  function openPlaceModal(mode, initial = {}) {
    placeModalTitle.textContent = mode === 'edit' ? '編輯自訂景點' : '新增自訂景點';
    placeIdInput.value = mode === 'edit' && initial.id ? initial.id : '';
    placeNameZhInput.value = initial.name_zh || '';
    placeNameJaInput.value = initial.name_ja || '';
    placeCategoryInput.value = initial.category || '景點';
    placeLatInput.value = typeof initial.lat === 'number' ? initial.lat.toFixed(6) : '';
    placeLngInput.value = typeof initial.lng === 'number' ? initial.lng.toFixed(6) : '';
    placeNoteInput.value = initial.note || '';

    placeModalBackdrop.hidden = false;
    placeNameZhInput.focus();
  }

  function closePlaceModal() {
    placeModalBackdrop.hidden = true;
    placeForm.reset();
  }

  function handleSavePlaceForm(event) {
    event.preventDefault();
    const lat = parseFloat(placeLatInput.value);
    const lng = parseFloat(placeLngInput.value);

    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      showToast('請輸入有效的緯度與經度座標');
      return;
    }

    const editId = placeIdInput.value.trim();
    const nextPlace = {
      id: editId || `custom-${Date.now()}`,
      name_zh: placeNameZhInput.value.trim() || placeNameJaInput.value.trim() || '未命名景點',
      name_ja: placeNameJaInput.value.trim(),
      category: placeCategoryInput.value.trim() || '景點',
      lat,
      lng,
      note: placeNoteInput.value.trim(),
    };

    if (editId) {
      const idx = places.findIndex((p) => p.id === editId);
      if (idx >= 0) {
        places[idx] = nextPlace;
      } else {
        places.unshift(nextPlace);
      }
    } else {
      places.unshift(nextPlace);
    }

    persistPlaces();
    clearPreviewMarker();
    renderMarkers(map);
    renderPlacesList();
    closePlaceModal();
    focusPlace(nextPlace);
    showToast(UI_TEXT[currentLang].placeSaved);
  }

  function handleDeleteActivePlace() {
    if (!activePlace || activeIsPreview) return;
    const { primary } = getPlaceDisplayNames(activePlace, currentLang);
    if (!window.confirm(`確定要刪除「${primary}」嗎？`)) {
      return;
    }

    places = places.filter((p) => p.id !== activePlace.id);
    persistPlaces();
    renderMarkers(map);
    renderPlacesList();
    closePlaceSheet();
    showToast(UI_TEXT[currentLang].placeDeleted);
  }

  function exportPlacesJson() {
    const blob = new Blob([JSON.stringify(places, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'places.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(UI_TEXT[currentLang].exported);
  }

  async function importPlacesJsonFile(file) {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed)) {
        throw new Error('JSON 根節點必須是陣列');
      }
      const cleaned = sanitizePlaces(parsed);
      if (cleaned.length === 0) {
        throw new Error('檔案內沒有有效的景點座標');
      }

      const byId = new Map(places.map((p) => [p.id, p]));
      for (const item of cleaned) {
        byId.set(item.id, item);
      }
      places = Array.from(byId.values());
      persistPlaces();
      renderMarkers(map);
      renderPlacesList();
      showToast(UI_TEXT[currentLang].importedCount(cleaned.length));
    } catch (err) {
      showToast(`匯入失敗：${err.message}`, 3200);
    } finally {
      importJsonFile.value = '';
    }
  }

  // --- Search (Local Custom Places + Photon/Nominatim OSM) ---
  function hideSearchResults() {
    searchResultsEl.hidden = true;
  }

  function renderSearchResults(localMatches, remoteMatches, statusMessage = '') {
    searchResultsEl.innerHTML = '';

    if (statusMessage && localMatches.length === 0 && remoteMatches.length === 0) {
      const row = document.createElement('div');
      row.className = 'search-status-row';
      row.textContent = statusMessage;
      searchResultsEl.appendChild(row);
      searchResultsEl.hidden = false;
      return;
    }

    const fragment = document.createDocumentFragment();

    for (const place of localMatches) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'search-result-item';

      const badge = document.createElement('span');
      badge.className = 'search-result-badge saved';
      badge.textContent = UI_TEXT[currentLang].savedBadge;

      const body = document.createElement('span');
      body.className = 'search-result-body';

      const { primary, secondary } = getPlaceDisplayNames(place, currentLang);
      const title = document.createElement('div');
      title.className = 'search-result-title';
      title.textContent = primary;

      const sub = document.createElement('div');
      sub.className = 'search-result-sub';
      sub.textContent = [place.category, secondary].filter(Boolean).join(' · ');

      body.appendChild(title);
      if (sub.textContent) body.appendChild(sub);
      btn.appendChild(badge);
      btn.appendChild(body);

      btn.addEventListener('click', () => {
        hideSearchResults();
        searchInput.blur();
        focusPlace(place);
      });

      fragment.appendChild(btn);
    }

    for (const item of remoteMatches) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'search-result-item';

      const badge = document.createElement('span');
      badge.className = 'search-result-badge';
      badge.textContent = UI_TEXT[currentLang].osmBadge;

      const body = document.createElement('span');
      body.className = 'search-result-body';

      const title = document.createElement('div');
      title.className = 'search-result-title';
      title.textContent = item.name;

      const sub = document.createElement('div');
      sub.className = 'search-result-sub';
      sub.textContent = item.subtitle;

      body.appendChild(title);
      if (item.subtitle) body.appendChild(sub);
      btn.appendChild(badge);
      btn.appendChild(body);

      btn.addEventListener('click', () => {
        hideSearchResults();
        searchInput.blur();
        showPreviewPlace({
          id: `preview-${Date.now()}`,
          name_zh: item.name,
          name_ja: item.name,
          category: item.category || UI_TEXT[currentLang].previewCategory,
          lat: item.lat,
          lng: item.lng,
          note: item.subtitle || '',
        });
      });

      fragment.appendChild(btn);
    }

    if (statusMessage && (localMatches.length > 0 || remoteMatches.length > 0)) {
      const row = document.createElement('div');
      row.className = 'search-status-row';
      row.textContent = statusMessage;
      fragment.appendChild(row);
    }

    if (fragment.childNodes.length === 0) {
      const row = document.createElement('div');
      row.className = 'search-status-row';
      row.textContent = UI_TEXT[currentLang].noResults;
      fragment.appendChild(row);
    }

    searchResultsEl.appendChild(fragment);
    searchResultsEl.hidden = false;
  }

  async function searchRemotePlaces(query, signal) {
    const center = map.getCenter();
    const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&lat=${center.lat.toFixed(4)}&lon=${center.lng.toFixed(4)}&limit=6`;

    try {
      const resp = await fetch(photonUrl, { signal });
      if (!resp.ok) throw new Error(`Photon HTTP ${resp.status}`);
      const data = await resp.json();
      const features = Array.isArray(data.features) ? data.features : [];
      return features
        .filter((f) => f && f.geometry && Array.isArray(f.geometry.coordinates))
        .map((f) => {
          const p = f.properties || {};
          const [lng, lat] = f.geometry.coordinates;
          const name = p.name || p.street || p.city || query;
          const subtitle = [p.state, p.city || p.county, p.district, p.country]
            .filter(Boolean)
            .join(' ');
          return {
            name,
            subtitle,
            category: p.osm_value || p.osm_key || '',
            lat: Number(lat),
            lng: Number(lng),
          };
        });
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      // Fallback to Nominatim
      const nomUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(query)}&countrycodes=jp&limit=6`;
      const resp = await fetch(nomUrl, {
        signal,
        headers: { 'accept-language': currentLang === 'zh' ? 'zh-TW,zh;q=0.9,ja;q=0.8' : 'ja,zh-TW;q=0.8' },
      });
      if (!resp.ok) throw new Error(`Nominatim HTTP ${resp.status}`);
      const items = await resp.json();
      return (Array.isArray(items) ? items : []).map((item) => ({
        name: item.name || item.display_name.split(',')[0],
        subtitle: item.display_name,
        category: item.type || '',
        lat: Number(item.lat),
        lng: Number(item.lon),
      }));
    }
  }

  async function runSearch(rawQuery) {
    const query = rawQuery.trim();
    searchClearBtn.hidden = query.length === 0;

    if (!query) {
      hideSearchResults();
      return;
    }

    const qLower = query.toLowerCase();
    const localMatches = places.filter((p) => {
      const haystack = `${p.name_zh} ${p.name_ja} ${p.category} ${p.note}`.toLowerCase();
      return haystack.includes(qLower);
    });

    renderSearchResults(localMatches, [], UI_TEXT[currentLang].searching);

    if (searchAbortController) {
      searchAbortController.abort();
    }
    searchAbortController = new AbortController();

    try {
      const remoteMatches = await searchRemotePlaces(query, searchAbortController.signal);
      renderSearchResults(localMatches, remoteMatches);
    } catch (err) {
      if (err.name === 'AbortError') return;
      console.warn('[search] Remote search failed:', err);
      renderSearchResults(localMatches, [], localMatches.length ? '' : '離線或搜尋服務暫時無法使用');
    }
  }

  // --- Google Maps Link Parsing & Share Target ---
  function extractUrlFromText(text) {
    const match = text.match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/i);
    return match ? match[0] : '';
  }

  function decodePlaceLabel(raw) {
    if (!raw) return '';
    let result = String(raw).replace(/\+/g, ' ');
    for (let pass = 0; pass < 2; pass++) {
      if (!/%[0-9A-Fa-f]{2}/.test(result)) break;
      try {
        const next = decodeURIComponent(result);
        if (next === result) break;
        result = next;
      } catch {
        break;
      }
    }
    // Decode HTML numeric/named entities if present
    if (result.includes('&')) {
      const textarea = document.createElement('textarea');
      textarea.innerHTML = result;
      result = textarea.value;
    }
    // Repair UTF-8 bytes misread as Latin-1
    let allLatin1 = true;
    let hasHighByte = false;
    for (let i = 0; i < result.length; i++) {
      const code = result.charCodeAt(i);
      if (code > 0xff) {
        allLatin1 = false;
        break;
      }
      if (code >= 0x80) hasHighByte = true;
    }
    if (allLatin1 && hasHighByte) {
      try {
        const bytes = new Uint8Array(result.length);
        for (let i = 0; i < result.length; i++) bytes[i] = result.charCodeAt(i);
        result = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        // keep original
      }
    }
    return result.trim();
  }

  function splitPlaceNameAndAddress(rawLabel) {
    const cleaned = decodePlaceLabel(rawLabel)
      .replace(/\s*[-–|]\s*Google\s*(Maps|地圖|マップ).*$/i, '')
      .trim();
    if (!cleaned) return { name: '', address: '' };

    const dotIdx = cleaned.indexOf(' · ');
    if (dotIdx > 0) {
      return {
        name: cleaned.slice(0, dotIdx).trim(),
        address: cleaned.slice(dotIdx + 3).trim(),
      };
    }

    const addrPatterns = [
      /\s+(〒\d{3}-\d{4}.*)$/,
      /\s+(日本[、,\s].*)$/,
      /\s+(\d+\s+Chome-.*)$/i,
      /\s+(\d+-\d+-\d+.*)$/,
      /\s+(\d+丁目.*)$/,
    ];
    for (const re of addrPatterns) {
      const m = cleaned.match(re);
      if (m && m.index > 0) {
        return {
          name: cleaned.slice(0, m.index).trim(),
          address: m[1].trim(),
        };
      }
    }

    return { name: cleaned, address: '' };
  }

  function parseDirectCoordsOrUrl(rawText) {
    const trimmed = rawText.trim();

    // Direct lat, lng input (e.g. "35.1709, 136.9094")
    const bareCoord = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (bareCoord) {
      const lat = parseFloat(bareCoord[1]);
      const lng = parseFloat(bareCoord[2]);
      if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
        return { lat, lng, name: '', address: '', isBareCoord: true };
      }
    }

    let lat = null;
    let lng = null;
    let name = '';
    let address = '';

    const pinMatch = trimmed.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
    if (pinMatch) {
      lat = parseFloat(pinMatch[1]);
      lng = parseFloat(pinMatch[2]);
    }

    if (lat === null || lng === null) {
      const atMatch = trimmed.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
      if (atMatch) {
        lat = parseFloat(atMatch[1]);
        lng = parseFloat(atMatch[2]);
      }
    }

    const urlStr = extractUrlFromText(trimmed) || trimmed;
    try {
      const parsed = new URL(urlStr);
      for (const key of ['q', 'll', 'query', 'destination', 'center']) {
        const val = parsed.searchParams.get(key);
        if (!val) continue;
        const m = val.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
        if (m && (lat === null || lng === null)) {
          lat = parseFloat(m[1]);
          lng = parseFloat(m[2]);
        } else if (!name && (key === 'q' || key === 'query') && !/^loc:/i.test(val)) {
          const split = splitPlaceNameAndAddress(val);
          if (split.name) {
            name = split.name;
            address = split.address;
          }
        }
      }
      const placeMatch = parsed.pathname.match(/\/maps\/place\/([^/]+)/);
      if (placeMatch && placeMatch[1]) {
        const split = splitPlaceNameAndAddress(placeMatch[1]);
        if (split.name && !/^-?\d+(\.\d+)?,\s*-?\d+(\.\d+)?$/.test(split.name)) {
          name = split.name;
          if (split.address) address = split.address;
        }
      }
    } catch {
      // Not a full URL
    }

    if (
      typeof lat === 'number' &&
      Number.isFinite(lat) &&
      lat >= -90 &&
      lat <= 90 &&
      typeof lng === 'number' &&
      Number.isFinite(lng) &&
      lng >= -180 &&
      lng <= 180
    ) {
      return { lat, lng, name, address, isBareCoord: false };
    }

    return null;
  }

  async function importGoogleMapsText(rawText, fallbackTitle = '') {
    const trimmed = rawText.trim();
    if (!trimmed) return;

    const direct = parseDirectCoordsOrUrl(trimmed);

    // 1. Bare coordinates ("35.1709, 136.9094") -> handle locally immediately
    if (direct && direct.isBareCoord) {
      const labelName = fallbackTitle || '自訂座標地點';
      showPreviewPlace({
        id: `gmaps-${Date.now()}`,
        name_zh: labelName,
        name_ja: '',
        category: UI_TEXT[currentLang].gmapsCategory,
        lat: direct.lat,
        lng: direct.lng,
        note: '點下方「加入自訂景點」即可永久收藏。',
      });
      closeGmapsModal();
      return;
    }

    // 2. For any Google Maps URL (both short maps.app.goo.gl and full google.com/maps),
    //    query Cloudflare Worker first so we get BOTH zh-TW & ja names + clean address.
    const urlStr = extractUrlFromText(trimmed);
    if (!urlStr) {
      showToast('找不到有效的 Google Maps 連結或座標', 3000);
      return;
    }

    showToast(UI_TEXT[currentLang].resolvingLink, 5000);
    gmapsSubmitBtn.disabled = true;
    gmapsPasteBtn.disabled = true;

    try {
      const resp = await fetch(`${RESOLVE_GMAPS_API}?url=${encodeURIComponent(urlStr)}`);
      const contentType = resp.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error('短網址解析需部署至 Cloudflare Workers 才會啟用');
      }
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || `解析失敗 (${resp.status})`);
      }

      const nameZh = decodePlaceLabel(data.name_zh || data.name || '') || fallbackTitle || 'Google Maps 地點';
      const nameJa = decodePlaceLabel(data.name_ja || '');
      const address = decodePlaceLabel(data.address || '');

      showPreviewPlace({
        id: `gmaps-${Date.now()}`,
        name_zh: nameZh,
        name_ja: nameJa,
        category: UI_TEXT[currentLang].gmapsCategory,
        lat: Number(data.lat),
        lng: Number(data.lng),
        note: address || '從 Google Maps 連結匯入，點下方「加入自訂景點」即可永久收藏。',
      });
      closeGmapsModal();
    } catch (err) {
      // Offline or local-server fallback if full URL already had coordinates
      if (direct) {
        const labelName = direct.name || fallbackTitle || 'Google Maps 地點';
        showPreviewPlace({
          id: `gmaps-${Date.now()}`,
          name_zh: labelName,
          name_ja: '',
          category: UI_TEXT[currentLang].gmapsCategory,
          lat: direct.lat,
          lng: direct.lng,
          note: direct.address || '從 Google Maps 連結匯入，點下方「加入自訂景點」即可永久收藏。',
        });
        closeGmapsModal();
      } else {
        showToast(err.message || '無法解析 Google Maps 連結', 4500);
      }
    } finally {
      gmapsSubmitBtn.disabled = false;
      gmapsPasteBtn.disabled = false;
    }
  }

  function openGmapsModal() {
    gmapsModalBackdrop.hidden = false;
    gmapsInput.focus();
  }

  function closeGmapsModal() {
    gmapsModalBackdrop.hidden = true;
    gmapsForm.reset();
  }

  function handleIncomingShareParams() {
    const params = new URLSearchParams(window.location.search);
    const sharedImport = params.get('import') || '';
    const sharedUrl = params.get('url') || '';
    const sharedText = params.get('text') || '';
    const sharedTitle = params.get('title') || '';

    const combined = [sharedImport, sharedUrl, sharedText].filter(Boolean).join(' ').trim();
    if (!combined) return;

    // Clean query string so reload won't re-import
    if (window.history && window.history.replaceState) {
      const cleanUrl = `${window.location.pathname}${window.location.hash}`;
      window.history.replaceState({}, document.title, cleanUrl);
    }

    // Extract title hint if Google Maps sent "Place Name https://maps.app.goo.gl/..."
    let titleHint = sharedTitle.trim();
    if (!titleHint && sharedText) {
      titleHint = sharedText.replace(/https?:\/\/\S+/gi, '').trim();
    }

    importGoogleMapsText(combined, titleHint);
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      let reloading = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (reloading) return;
        reloading = true;
        window.location.reload();
      });

      window.addEventListener('load', () => {
        navigator.serviceWorker
          .register('./sw.js', { updateViaCache: 'none' })
          .then((reg) => reg.update().catch(() => {}))
          .catch((err) => {
            console.warn('[sw] Registration failed:', err);
          });
      });
    }
  }

  // Initialize MapLibre GL JS
  const map = new maplibregl.Map({
    container: 'map',
    style: MAP_STYLE_URL,
    center: DEFAULT_CENTER,
    zoom: DEFAULT_ZOOM,
    attributionControl: true,
  });

  map.addControl(
    new maplibregl.GeolocateControl({
      positionOptions: { enableHighAccuracy: true },
      trackUserLocation: true,
      showUserHeading: true,
    }),
    'bottom-right'
  );

  map.addControl(
    new maplibregl.NavigationControl({
      showCompass: true,
      showZoom: true,
    }),
    'bottom-right'
  );

  map.on('load', async () => {
    applyMapLanguage(map, currentLang);
    await loadPlaces(map);
    handleIncomingShareParams();
  });

  map.on('click', () => {
    if (!placesDrawer.hidden) setDrawerOpen(false);
    hideSearchResults();
  });

  // Right-click (desktop) to add custom place
  map.on('contextmenu', (e) => {
    e.preventDefault();
    const { lat, lng } = e.lngLat;
    openPlaceModal('add', { lat, lng });
  });

  // Long-press (mobile touch) to add custom place
  let longPressTimer = null;
  let touchStartPoint = null;

  map.on('touchstart', (e) => {
    if (!e.originalEvent || e.originalEvent.touches.length !== 1) {
      clearTimeout(longPressTimer);
      return;
    }
    const touch = e.originalEvent.touches[0];
    touchStartPoint = { x: touch.clientX, y: touch.clientY };
    const lngLat = e.lngLat;

    clearTimeout(longPressTimer);
    longPressTimer = setTimeout(() => {
      longPressTimer = null;
      openPlaceModal('add', { lat: lngLat.lat, lng: lngLat.lng });
    }, 580);
  });

  map.on('touchmove', (e) => {
    if (!longPressTimer || !touchStartPoint || !e.originalEvent || !e.originalEvent.touches[0]) return;
    const touch = e.originalEvent.touches[0];
    const dist = Math.hypot(touch.clientX - touchStartPoint.x, touch.clientY - touchStartPoint.y);
    if (dist > 10) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  });

  map.on('touchend', () => {
    clearTimeout(longPressTimer);
    longPressTimer = null;
  });

  map.on('error', (e) => {
    console.warn('[map] MapLibre error:', e && e.error ? e.error : e);
  });

  // --- UI Event Listeners ---
  searchInput.addEventListener('input', () => {
    const val = searchInput.value;
    searchClearBtn.hidden = val.trim().length === 0;
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => runSearch(val), 350);
  });

  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      clearTimeout(searchDebounceTimer);
      runSearch(searchInput.value);
    }
  });

  searchClearBtn.addEventListener('click', () => {
    searchInput.value = '';
    searchClearBtn.hidden = true;
    hideSearchResults();
    searchInput.focus();
  });

  langToggleEl.addEventListener('click', (event) => {
    const btn = event.target.closest('.lang-btn');
    if (!btn) return;
    const nextLang = btn.dataset.lang;
    if (nextLang && nextLang !== currentLang) {
      setLanguage(map, nextLang, true);
    }
  });

  placesToggleBtn.addEventListener('click', () => {
    hideSearchResults();
    setDrawerOpen(placesDrawer.hidden);
  });

  drawerCloseBtn.addEventListener('click', () => setDrawerOpen(false));

  addPlaceBtn.addEventListener('click', () => {
    setDrawerOpen(false);
    const center = map.getCenter();
    openPlaceModal('add', { lat: center.lat, lng: center.lng });
  });

  exportJsonBtn.addEventListener('click', exportPlacesJson);
  importJsonBtn.addEventListener('click', () => importJsonFile.click());
  importJsonFile.addEventListener('change', (event) => {
    const file = event.target.files && event.target.files[0];
    if (file) importPlacesJsonFile(file);
  });

  gmapsImportBtn.addEventListener('click', () => {
    hideSearchResults();
    setDrawerOpen(false);
    openGmapsModal();
  });

  gmapsModalClose.addEventListener('click', closeGmapsModal);
  gmapsModalCancel.addEventListener('click', closeGmapsModal);
  gmapsModalBackdrop.addEventListener('click', (event) => {
    if (event.target === gmapsModalBackdrop) closeGmapsModal();
  });

  gmapsPasteBtn.addEventListener('click', async () => {
    if (!navigator.clipboard || !navigator.clipboard.readText) {
      showToast('此瀏覽器不支援自動讀取剪貼簿，請直接貼上到輸入框', 3000);
      gmapsInput.focus();
      return;
    }
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        showToast('剪貼簿目前是空的', 2200);
        return;
      }
      gmapsInput.value = text;
      await importGoogleMapsText(text);
    } catch {
      showToast('請允許剪貼簿權限，或直接長按貼上到輸入框', 3000);
      gmapsInput.focus();
    }
  });

  gmapsForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = gmapsInput.value.trim();
    if (!text) return;
    await importGoogleMapsText(text);
  });

  sheetCloseBtn.addEventListener('click', closePlaceSheet);
  sheetBackdrop.addEventListener('click', closePlaceSheet);

  sheetSaveBtn.addEventListener('click', () => {
    if (!activePlace) return;
    const toSave = { ...activePlace };
    closePlaceSheet();
    openPlaceModal('add', toSave);
  });

  sheetEditBtn.addEventListener('click', () => {
    if (!activePlace || activeIsPreview) return;
    const toEdit = { ...activePlace };
    closePlaceSheet();
    openPlaceModal('edit', toEdit);
  });

  sheetDeleteBtn.addEventListener('click', handleDeleteActivePlace);

  placeModalClose.addEventListener('click', closePlaceModal);
  placeModalCancel.addEventListener('click', closePlaceModal);
  placeModalBackdrop.addEventListener('click', (event) => {
    if (event.target === placeModalBackdrop) closePlaceModal();
  });
  placeForm.addEventListener('submit', handleSavePlaceForm);

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closePlaceSheet();
      closePlaceModal();
      closeGmapsModal();
      setDrawerOpen(false);
      hideSearchResults();
    }
  });

  // Apply initial UI state and register PWA service worker
  updateLanguageUI(currentLang);
  registerServiceWorker();
})();
