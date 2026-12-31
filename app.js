(() => {
  'use strict';

  const MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
  const PLACES_DATA_URL = './data/places.json';
  const STORAGE_KEY_LANG = 'jp_zh_map_lang';

  // Default center: Nagoya / Sakae
  const DEFAULT_CENTER = [136.9083, 35.1709];
  const DEFAULT_ZOOM = 12;

  const TEXT_FIELD_EXPRESSIONS = {
    zh: ['coalesce', ['get', 'name:zh-Hant'], ['get', 'name:zh'], ['get', 'name']],
    ja: ['get', 'name'],
  };

  const UI_TEXT = {
    zh: {
      placesBtn: '景點',
      drawerTitle: '自訂景點',
      navBtn: '用 Google Maps 導航',
      switched: '已切換為繁體中文地標',
      loadError: '無法讀取景點資料（data/places.json）',
      emptyPlaces: '目前沒有景點資料',
    },
    ja: {
      placesBtn: 'スポット',
      drawerTitle: '保存スポット',
      navBtn: 'Google マップでナビ',
      switched: '日本語表記に切り替えました',
      loadError: 'スポットデータを読み込めませんでした（data/places.json）',
      emptyPlaces: 'スポットデータがありません',
    },
  };

  let currentLang = loadSavedLanguage();
  let places = [];
  let markerRecords = [];
  let activePlace = null;
  let toastTimer = null;

  // Track which symbol layers are name-based so highway shields (ref) or house numbers stay intact
  const originalTextFields = new Map();

  // DOM Elements
  const langToggleEl = document.getElementById('lang-toggle');
  const langButtons = Array.from(langToggleEl.querySelectorAll('.lang-btn'));
  const placesToggleBtn = document.getElementById('places-toggle');
  const placesToggleLabel = document.getElementById('places-toggle-label');
  const placesCountEl = document.getElementById('places-count');
  const placesDrawer = document.getElementById('places-drawer');
  const drawerTitle = document.getElementById('drawer-title');
  const drawerCloseBtn = document.getElementById('drawer-close');
  const placesListEl = document.getElementById('places-list');
  const sheetBackdrop = document.getElementById('sheet-backdrop');
  const placeSheet = document.getElementById('place-sheet');
  const sheetCategory = document.getElementById('sheet-category');
  const sheetTitle = document.getElementById('sheet-title');
  const sheetSubtitle = document.getElementById('sheet-subtitle');
  const sheetNote = document.getElementById('sheet-note');
  const sheetNavBtn = document.getElementById('sheet-nav-btn');
  const sheetNavLabel = document.getElementById('sheet-nav-label');
  const sheetCloseBtn = document.getElementById('sheet-close');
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

  function showToast(message, durationMs = 2200) {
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

  /**
   * Dynamically switch all symbol layers with name-based text-field without reloading the map.
   */
  function applyMapLanguage(map, lang) {
    const style = map.getStyle();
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
        map.setLayoutProperty(layer.id, 'text-field', expression);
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
    placesToggleLabel.textContent = copy.placesBtn;
    drawerTitle.textContent = copy.drawerTitle;
    sheetNavLabel.textContent = copy.navBtn;

    // Update custom markers
    for (const record of markerRecords) {
      const { primary } = getPlaceDisplayNames(record.place, lang);
      record.labelEl.textContent = primary;
      record.el.setAttribute('aria-label', primary);
    }

    // Update places drawer list
    renderPlacesList();

    // Update bottom sheet if open
    if (activePlace) {
      populateBottomSheet(activePlace);
    }
  }

  function setLanguage(map, lang, announce = false) {
    if (lang !== 'zh' && lang !== 'ja') return;
    currentLang = lang;
    saveLanguage(lang);
    updateLanguageUI(lang);
    if (map.isStyleLoaded()) {
      applyMapLanguage(map, lang);
    }
    if (announce) {
      showToast(UI_TEXT[lang].switched, 1600);
    }
  }

  function populateBottomSheet(place) {
    const { primary, secondary } = getPlaceDisplayNames(place, currentLang);
    sheetCategory.textContent = place.category || '景點';
    sheetTitle.textContent = primary;
    sheetSubtitle.textContent = secondary;
    sheetSubtitle.hidden = !secondary;
    sheetNote.textContent = place.note || '';
    sheetNote.hidden = !place.note;

    const navUrl = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(place.lat)},${encodeURIComponent(place.lng)}`;
    sheetNavBtn.href = navUrl;
  }

  function openPlaceSheet(place) {
    activePlace = place;
    populateBottomSheet(place);

    for (const record of markerRecords) {
      record.el.classList.toggle('selected', record.place.id === place.id);
    }

    sheetBackdrop.hidden = false;
    placeSheet.classList.add('open');
    placeSheet.setAttribute('aria-hidden', 'false');
  }

  function closePlaceSheet() {
    activePlace = null;
    sheetBackdrop.hidden = true;
    placeSheet.classList.remove('open');
    placeSheet.setAttribute('aria-hidden', 'true');

    for (const record of markerRecords) {
      record.el.classList.remove('selected');
    }
  }

  function setDrawerOpen(isOpen) {
    placesDrawer.hidden = !isOpen;
    placesToggleBtn.setAttribute('aria-expanded', String(isOpen));
  }

  function renderPlacesList() {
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
    openPlaceSheet(place);
  }

  function renderMarkers(mapInstance) {
    // Clear existing markers if reloaded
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
        focusPlace(place);
      });

      const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([place.lng, place.lat])
        .addTo(mapInstance);

      markerRecords.push({ place, marker, el, labelEl: label });
    }
  }

  async function loadPlaces(mapInstance) {
    try {
      const response = await fetch(PLACES_DATA_URL, { cache: 'no-cache' });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const data = await response.json();
      if (!Array.isArray(data)) {
        throw new Error('places.json must be a JSON array');
      }

      places = data.filter(
        (item) =>
          item &&
          typeof item.lat === 'number' &&
          Number.isFinite(item.lat) &&
          typeof item.lng === 'number' &&
          Number.isFinite(item.lng)
      );

      placesCountEl.textContent = String(places.length);
      renderMarkers(mapInstance);
      renderPlacesList();
    } catch (err) {
      console.error('[places] Failed to load data/places.json:', err);
      places = [];
      placesCountEl.textContent = '0';
      renderPlacesList();
      showToast(UI_TEXT[currentLang].loadError, 3500);
    }
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch((err) => {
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

  // Mobile-friendly controls at bottom-right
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

  map.on('load', () => {
    applyMapLanguage(map, currentLang);
    loadPlaces(map);
  });

  map.on('click', () => {
    if (!placesDrawer.hidden) {
      setDrawerOpen(false);
    }
  });

  map.on('error', (e) => {
    console.warn('[map] MapLibre error:', e && e.error ? e.error : e);
  });

  // UI Event Listeners
  langToggleEl.addEventListener('click', (event) => {
    const btn = event.target.closest('.lang-btn');
    if (!btn) return;
    const nextLang = btn.dataset.lang;
    if (nextLang && nextLang !== currentLang) {
      setLanguage(map, nextLang, true);
    }
  });

  placesToggleBtn.addEventListener('click', () => {
    setDrawerOpen(placesDrawer.hidden);
  });

  drawerCloseBtn.addEventListener('click', () => {
    setDrawerOpen(false);
  });

  sheetCloseBtn.addEventListener('click', closePlaceSheet);
  sheetBackdrop.addEventListener('click', closePlaceSheet);

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closePlaceSheet();
      setDrawerOpen(false);
    }
  });

  // Apply initial UI state and register PWA service worker
  updateLanguageUI(currentLang);
  registerServiceWorker();
})();
