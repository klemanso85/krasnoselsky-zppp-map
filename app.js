(() => {
  'use strict';

  const KRASNOSELSKY_CENTER = [59.81, 30.145];
  const MAIN_BBOX = { latMin: 59.67, latMax: 59.90, lonMin: 30.00, lonMax: 30.29 };
  const KHVOYNY_BBOX = { latMin: 59.62, latMax: 59.68, lonMin: 29.95, lonMax: 30.10 };
  const NOMINATIM_VIEWBOX = '29.95,59.90,30.29,59.62';
  const WALKING_SPEED_M_PER_MIN = 75; // ~4.5 km/h
  const HOME_STORAGE_KEY = 'krasnoselsky_zppp_home_v1';
  const KIT_STORAGE_KEY = 'krasnoselsky_zppp_kit_v1';
  const PUBLIC_BASE_URL = 'https://klemanso85.github.io/krasnoselsky-zppp-map/';

  const KIT_ITEMS = [
    'Паспорт и документы (оригиналы + копии в герметичном пакете)',
    'Питьевая вода (1,5–2 л на человека в расчёте на 1–3 суток)',
    'Аптечка: бинт, антисептик, обезболивающее, личные лекарства',
    'Фонарик с запасными батарейками или ручной динамо-фонарь',
    'Заряженный пауэрбанк и кабель питания для телефона',
    'Наличные деньги мелкими купюрами на случай отключения терминалов',
    'Свисток (чтобы подать сигнал при завале без крика)',
    'Запас еды длительного хранения (батончики, галеты, консервы)',
    'Тёплая компактная одежда, дождевик или термоодеяло',
    'Бумажная карточка с телефонами родных, группой крови и адресом',
  ];

  const ZONES = {
    all: { center: [59.805, 30.14], zoom: 12 },
    southwest: { center: [59.855, 30.19], zoom: 14 },
    pearl: { center: [59.851, 30.145], zoom: 15 },
    sosnovaya: { center: [59.835, 30.155], zoom: 14 },
    gorelovo: { center: [59.788, 30.14], zoom: 14 },
    krasnoe: { center: [59.733, 30.086], zoom: 14 },
    khvoyny: { center: [59.67, 30.072], zoom: 15 },
  };

  const TYPE_META = {
    shelter: { label: 'Убежище (ЗС ГО)', color: '#dc2626', badgeClass: 'type-shelter', glyph: 'shelter' },
    pru: { label: 'ПРУ (ЗС ГО)', color: '#ea580c', badgeClass: 'type-pru', glyph: 'pru' },
    group2_parking: { label: '2 группа — Паркинг', color: '#7c3aed', badgeClass: 'type-g2p', glyph: 'parking' },
    group2_basement: { label: '2 группа — Подвал', color: '#0d9488', badgeClass: 'type-g2b', glyph: 'basement' },
    group3_parking: { label: '3 группа — Паркинг', color: '#0284c7', badgeClass: 'type-g3p', glyph: 'parking' },
    group3_basement: { label: '3 группа — Подвал', color: '#2563eb', badgeClass: 'type-g3b', glyph: 'basement' },
    basement: { label: 'Подвал МКД', color: '#2563eb', badgeClass: 'type-g3b', glyph: 'basement' },
    parking: { label: 'Подземный паркинг', color: '#7c3aed', badgeClass: 'type-g2p', glyph: 'parking' },
    other: { label: 'Иное ЗППП', color: '#0d9488', badgeClass: 'type-g2b', glyph: 'basement' },
  };

  // Static trusted SVG path strings (no dynamic/user data)
  const GLYPH_SVG = {
    shelter:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3z"/>' +
      '<path d="M8.5 13.5a3.5 3.5 0 0 1 7 0v2.5h-7v-2.5z" fill="currentColor" stroke="none"/>' +
      '</svg>',
    pru:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3z"/>' +
      '<circle cx="12" cy="11.5" r="2.2" fill="currentColor" stroke="none"/>' +
      '<path d="M12 7.2v1.6M8.4 13.7l1.4-.8M15.6 13.7l-1.4-.8"/>' +
      '</svg>',
    parking:
      '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
      '<path d="M8 5h5.2a4.6 4.6 0 0 1 0 9.2H10.8V19H8V5zm2.8 2.6v4h2.3a2 2 0 1 0 0-4h-2.3z"/>' +
      '</svg>',
    basement:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M3 10.5L12 4l9 6.5"/>' +
      '<path d="M6.5 11v7.5h11V11"/>' +
      '<path d="M12 10.5v5.5m0 0l-2.2-2.2M12 16l2.2-2.2"/>' +
      '</svg>',
  };

  // State
  let baseShelters = [];
  let activeShelters = [];
  let localAddresses = [];
  let activeFilter = 'all';
  let currentOrigin = null;
  let currentRouteResult = null;
  let selectedShelterId = null;
  let assignedShelterIds = new Set();
  let currentNearest = [];
  let markerById = new Map();
  let routeCache = new Map();
  let routeAbortController = null;
  let nominatimAbortController = null;
  let suggestDebounceTimer = null;
  let activeSuggestionIndex = -1;
  let currentSuggestions = [];
  let toastTimer = null;

  // DOM references
  const sidebarEl = document.getElementById('sidebar');
  const offlineBannerEl = document.getElementById('offline-banner');
  const demoBannerEl = document.getElementById('demo-banner');
  const addressForm = document.getElementById('address-form');
  const addressInput = document.getElementById('address-input');
  const suggestionsList = document.getElementById('suggestions');
  const btnGeolocate = document.getElementById('btn-geolocate');
  const btnMyHome = document.getElementById('btn-my-home');
  const btnShare = document.getElementById('btn-share');
  const btnMemo = document.getElementById('btn-memo');
  const btnSos = document.getElementById('btn-sos');
  const btnInfo = document.getElementById('btn-info');
  const btnInfoText = document.getElementById('btn-info-text');
  const btnAuthor = document.getElementById('btn-author');
  const btnOpenCsvInline = document.getElementById('btn-open-csv-inline');
  const btnSaveHome = document.getElementById('btn-save-home');
  const btnPrintOrigin = document.getElementById('btn-print-origin');
  const btnPrintExec = document.getElementById('btn-print-exec');
  const pointsCounterEl = document.getElementById('points-counter');
  const filterChips = Array.from(document.querySelectorAll('.chip[data-type]'));
  const zonePills = Array.from(document.querySelectorAll('.zone-pill[data-zone]'));
  const btnToggleSheet = document.getElementById('btn-toggle-sheet');
  const sheetToggleLabel = document.getElementById('sheet-toggle-label');
  const emptyStateEl = document.getElementById('empty-state');
  const selectedShelterCardEl = document.getElementById('selected-shelter-card');
  const originCardEl = document.getElementById('origin-card');
  const originLabelEl = document.getElementById('origin-label');
  const originWarningEl = document.getElementById('origin-warning');
  const routeSummaryEl = document.getElementById('route-summary');
  const nearestListEl = document.getElementById('nearest-list');
  const toastEl = document.getElementById('toast');
  const infoDialog = document.getElementById('info-dialog');
  const authorDialog = document.getElementById('author-dialog');
  const printDialog = document.getElementById('print-dialog');
  const memoDialog = document.getElementById('memo-dialog');
  const sosDialog = document.getElementById('sos-dialog');
  const sosDialogBody = document.getElementById('sos-dialog-body');
  const printSheetEl = document.getElementById('print-sheet');
  const memoTabs = Array.from(document.querySelectorAll('.memo-tab[data-memo-tab]'));
  const memoPanels = Array.from(document.querySelectorAll('.memo-panel'));
  const kitChecklistEl = document.getElementById('kit-checklist');
  const kitProgressEl = document.getElementById('kit-progress');
  const btnKitReset = document.getElementById('btn-kit-reset');
  const csvFileInput = document.getElementById('csv-file-input');
  const csvStatusEl = document.getElementById('csv-status');
  const btnResetDemo = document.getElementById('btn-reset-demo');

  // Map setup
  const map = L.map('map', {
    center: KRASNOSELSKY_CENTER,
    zoom: 12,
    zoomControl: true,
  });
  map.attributionControl.setPrefix(false);

  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);

  const clusterGroup = L.markerClusterGroup({
    chunkedLoading: true,
    maxClusterRadius: 46,
    disableClusteringAtZoom: 17,
    spiderfyOnMaxZoom: true,
    showCoverageOnHover: false,
    iconCreateFunction: (cluster) => {
      const count = cluster.getChildCount();
      let sizeClass = 'zppp-cluster-sm';
      let dim = 34;
      if (count >= 100) {
        sizeClass = 'zppp-cluster-lg';
        dim = 44;
      } else if (count >= 20) {
        sizeClass = 'zppp-cluster-md';
        dim = 38;
      }
      return L.divIcon({
        html: `<span>${count}</span>`,
        className: `zppp-cluster ${sizeClass}`,
        iconSize: [dim, dim],
      });
    },
  });
  map.addLayer(clusterGroup);

  const originLayer = L.layerGroup().addTo(map);
  const routeLayer = L.layerGroup().addTo(map);

  // Offline status indicator
  function syncOnlineBanner() {
    offlineBannerEl.hidden = navigator.onLine !== false;
  }
  window.addEventListener('online', syncOnlineBanner);
  window.addEventListener('offline', syncOnlineBanner);
  syncOnlineBanner();

  // Helpers
  function normalizeText(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeHouseMatchKey(str) {
    return normalizeText(str)
      .replace(/\([^)]*\)/g, ' ')
      .replace(/[,.;]/g, ' ')
      .replace(/(^|\s)(санкт-петербург|город|улица|ул|проспект|пр-т|пр|шоссе|ш|бульвар|б-р|переулок|пер|дом|д)(?=\s|$)/g, ' ')
      .replace(/(^|\s)(корпус|корп|к)\s*(\d+)/g, '$1к$3')
      .replace(/(^|\s)(строение|стр|с)\s*(\d+)/g, '$1с$3')
      .replace(/(^|\s)(литера|литер|лит)\s+[а-яa-z0-9]+(?=\s|$)/g, ' ')
      .replace(/\s+/g, '');
  }

  function isInDistrict(lat, lon) {
    const inMain =
      lat >= MAIN_BBOX.latMin &&
      lat <= MAIN_BBOX.latMax &&
      lon >= MAIN_BBOX.lonMin &&
      lon <= MAIN_BBOX.lonMax;
    const inKhvoyny =
      lat >= KHVOYNY_BBOX.latMin &&
      lat <= KHVOYNY_BBOX.latMax &&
      lon >= KHVOYNY_BBOX.lonMin &&
      lon <= KHVOYNY_BBOX.lonMax;
    return inMain || inKhvoyny;
  }

  function haversineMeters(lat1, lon1, lat2, lon2) {
    const toRad = (d) => (d * Math.PI) / 180;
    const R = 6371000;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function formatDistance(meters) {
    if (!Number.isFinite(meters)) return '—';
    if (meters < 1000) return `${Math.round(meters)} м`;
    return `${(meters / 1000).toFixed(2).replace('.', ',')} км`;
  }

  function formatWalkMinutes(meters) {
    const mins = Math.max(1, Math.round(meters / WALKING_SPEED_M_PER_MIN));
    return `~${mins} мин пешком`;
  }

  function buildYandexUrl(shelter, origin) {
    if (origin) {
      return `https://yandex.ru/maps/?rtext=${origin.lat},${origin.lon}~${shelter.lat},${shelter.lon}&rtt=pd`;
    }
    return `https://yandex.ru/maps/?pt=${shelter.lon},${shelter.lat}&z=17&l=map`;
  }

  function build2GisUrl(shelter, origin) {
    if (origin) {
      return `https://2gis.ru/spb/directions/points/${origin.lon},${origin.lat}%7C${shelter.lon},${shelter.lat}`;
    }
    return `https://2gis.ru/spb/geo/${shelter.lon},${shelter.lat}`;
  }

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, 3200);
  }

  function buildShareUrl(originOverride = currentOrigin, shelterIdOverride = selectedShelterId) {
    const base = window.location.protocol.startsWith('http')
      ? window.location.href.split('?')[0]
      : PUBLIC_BASE_URL;
    const url = new URL(base);
    if (originOverride) {
      url.searchParams.set('lat', originOverride.lat.toFixed(6));
      url.searchParams.set('lon', originOverride.lon.toFixed(6));
      if (originOverride.label) url.searchParams.set('label', originOverride.label);
    }
    if (shelterIdOverride) {
      url.searchParams.set('shelter', shelterIdOverride);
    }
    return url.toString();
  }

  function syncUrlState() {
    try {
      const url = new URL(window.location.href);
      if (currentOrigin) {
        url.searchParams.set('lat', currentOrigin.lat.toFixed(6));
        url.searchParams.set('lon', currentOrigin.lon.toFixed(6));
        if (currentOrigin.label) {
          url.searchParams.set('label', currentOrigin.label);
        } else {
          url.searchParams.delete('label');
        }
      } else {
        url.searchParams.delete('lat');
        url.searchParams.delete('lon');
        url.searchParams.delete('label');
      }
      if (selectedShelterId) {
        url.searchParams.set('shelter', selectedShelterId);
      } else {
        url.searchParams.delete('shelter');
      }
      window.history.replaceState(null, '', url.toString());
    } catch (_) {
      // Ignore if environment blocks replaceState
    }
  }

  function getTypeMeta(type) {
    return TYPE_META[type] || TYPE_META.group3_basement;
  }

  function matchesFilter(shelter, filter) {
    if (filter === 'all') return true;
    if (filter === 'shelter') return shelter.type === 'shelter' || Boolean(shelter.hasShelter);
    if (filter === 'pru') return shelter.type === 'pru' || Boolean(shelter.hasPru);
    if (filter === 'group3_basement') {
      return shelter.type === 'group3_basement' || (shelter.group === '3' && Boolean(shelter.hasBasement));
    }
    return shelter.type === filter;
  }

  function getFilteredShelters() {
    return activeShelters.filter((s) => matchesFilter(s, activeFilter));
  }

  function updateFilterChipCounts() {
    const keys = ['all', 'shelter', 'pru', 'group2_parking', 'group2_basement', 'group3_parking', 'group3_basement'];
    for (const k of keys) {
      const el = document.querySelector(`.chip-count[data-count-for="${k}"]`);
      if (el) {
        el.textContent = String(activeShelters.filter((s) => matchesFilter(s, k)).length);
      }
    }
  }

  // "Мой дом" (localStorage persistence)
  function loadSavedHome() {
    try {
      const raw = localStorage.getItem(HOME_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && Number.isFinite(parsed.lat) && Number.isFinite(parsed.lon)) {
        return parsed;
      }
    } catch (_) {
      // Ignore storage errors
    }
    return null;
  }

  function updateHomeButtonsUI() {
    const home = loadSavedHome();
    if (home) {
      btnMyHome.classList.add('is-saved');
      btnMyHome.textContent = 'Мой дом ★';
      btnMyHome.title = `Открыть сохранённый адрес: ${home.label}`;
    } else {
      btnMyHome.classList.remove('is-saved');
      btnMyHome.textContent = 'Мой дом';
      btnMyHome.title = 'Сначала найдите дом, чтобы запомнить его';
    }

    if (currentOrigin) {
      const isSameHome =
        home &&
        Math.abs(home.lat - currentOrigin.lat) < 0.0001 &&
        Math.abs(home.lon - currentOrigin.lon) < 0.0001;
      btnSaveHome.textContent = isSameHome ? 'Удалить из «Мой дом»' : 'Запомнить «Мой дом»';
    }
  }

  btnMyHome.addEventListener('click', () => {
    const home = loadSavedHome();
    if (!home) {
      showToast('Сначала выберите ваш дом на карте или через поиск, затем нажмите «Запомнить „Мой дом“».');
      addressInput.focus();
      return;
    }
    addressInput.value = home.label;
    setOrigin(home.lat, home.lon, home.label);
  });

  btnSaveHome.addEventListener('click', () => {
    if (!currentOrigin) return;
    const existing = loadSavedHome();
    const isSame =
      existing &&
      Math.abs(existing.lat - currentOrigin.lat) < 0.0001 &&
      Math.abs(existing.lon - currentOrigin.lon) < 0.0001;
    try {
      if (isSame) {
        localStorage.removeItem(HOME_STORAGE_KEY);
        showToast('Адрес удалён из «Мой дом».');
      } else {
        localStorage.setItem(
          HOME_STORAGE_KEY,
          JSON.stringify({
            lat: currentOrigin.lat,
            lon: currentOrigin.lon,
            label: currentOrigin.label,
          })
        );
        showToast('Адрес сохранён в «Мой дом»!');
      }
    } catch (_) {
      showToast('Не удалось сохранить в локальное хранилище браузера.');
    }
    updateHomeButtonsUI();
  });

  // Printable QR Notice Modal
  function createQrSvgElement(urlText) {
    if (typeof window.qrcode !== 'function') {
      const p = document.createElement('p');
      p.textContent = urlText;
      return p;
    }
    const qr = window.qrcode(0, 'M');
    qr.addData(urlText);
    qr.make();
    const count = qr.getModuleCount();
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${count} ${count}`);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'QR-код ссылки на карту укрытия');

    const bg = document.createElementNS(svgNS, 'rect');
    bg.setAttribute('width', String(count));
    bg.setAttribute('height', String(count));
    bg.setAttribute('fill', '#ffffff');
    svg.appendChild(bg);

    for (let r = 0; r < count; r += 1) {
      for (let c = 0; c < count; c += 1) {
        if (qr.isDark(r, c)) {
          const rect = document.createElementNS(svgNS, 'rect');
          rect.setAttribute('x', String(c));
          rect.setAttribute('y', String(r));
          rect.setAttribute('width', '1');
          rect.setAttribute('height', '1');
          rect.setAttribute('fill', '#0f172a');
          svg.appendChild(rect);
        }
      }
    }
    return svg;
  }

  function addPrintLine(container, label, value) {
    if (!value && value !== 0) return;
    const p = document.createElement('p');
    const strong = document.createElement('strong');
    strong.textContent = `${label}: `;
    p.appendChild(strong);
    p.appendChild(document.createTextNode(String(value)));
    container.appendChild(p);
  }

  function openPrintModal(shelter) {
    const targetShelter =
      shelter ||
      activeShelters.find((s) => s.id === selectedShelterId) ||
      (currentNearest[0] ? currentNearest[0].shelter : null);

    if (!targetShelter) {
      showToast('Выберите укрытие или адрес, чтобы сформировать памятку.');
      return;
    }

    const shareLink = buildShareUrl(currentOrigin, targetShelter.id);
    printSheetEl.textContent = '';

    const head = document.createElement('div');
    head.className = 'print-head';
    const kicker = document.createElement('p');
    kicker.className = 'print-kicker';
    kicker.textContent = 'Памятка жителям Красносельского района Санкт-Петербурга';
    head.appendChild(kicker);

    const title = document.createElement('h2');
    title.className = 'print-title';
    title.textContent = currentOrigin
      ? `Укрытие для адреса: ${currentOrigin.label}`
      : `Укрытие: ${targetShelter.address}`;
    head.appendChild(title);
    printSheetEl.appendChild(head);

    const body = document.createElement('div');
    body.className = 'print-body';

    const info = document.createElement('div');
    info.className = 'print-info';
    addPrintLine(info, 'Адрес укрытия', targetShelter.address);
    addPrintLine(info, 'Тип / группа', targetShelter.typeLabel);
    if (targetShelter.planNumber) addPrintLine(info, '№ по плану', targetShelter.planNumber);
    if (targetShelter.inventoryNumber) addPrintLine(info, 'Инвентарный № ЗС ГО', targetShelter.inventoryNumber);
    if (targetShelter.entrances) addPrintLine(info, 'Парадные / входы', targetShelter.entrances);
    if (targetShelter.capacity) addPrintLine(info, 'Вместимость', `${targetShelter.capacity} чел.`);
    if (Array.isArray(targetShelter.includedStructures) && targetShelter.includedStructures.length > 0) {
      addPrintLine(
        info,
        'Встроенные сооружения',
        targetShelter.includedStructures
          .map((i) => `${i.type}${i.inventoryNumber ? ` № ${i.inventoryNumber}` : ''}${i.entrances ? ` (входы: ${i.entrances})` : ''}`)
          .join('; ')
      );
    }
    if (currentOrigin) {
      const straight = haversineMeters(currentOrigin.lat, currentOrigin.lon, targetShelter.lat, targetShelter.lon);
      const dist = currentRouteResult ? currentRouteResult.distance : straight;
      addPrintLine(info, 'Расстояние пешком', `${formatDistance(dist)} (${formatWalkMinutes(dist)})`);
    }
    if (targetShelter.note) addPrintLine(info, 'Примечание', targetShelter.note);
    body.appendChild(info);

    const qrBox = document.createElement('div');
    qrBox.className = 'print-qr-box';
    qrBox.appendChild(createQrSvgElement(shareLink));
    const cap = document.createElement('p');
    cap.className = 'print-qr-caption';
    cap.textContent = 'Наведите камеру, чтобы открыть маршрут';
    qrBox.appendChild(cap);
    body.appendChild(qrBox);

    printSheetEl.appendChild(body);

    const foot = document.createElement('p');
    foot.className = 'print-foot';
    foot.textContent = `Карта: ${shareLink}`;
    printSheetEl.appendChild(foot);

    printDialog.showModal();
  }

  btnPrintOrigin.addEventListener('click', () => openPrintModal(null));
  btnPrintExec.addEventListener('click', () => window.print());

  // Selected shelter rich detail card (sidebar)
  function addDetailRow(gridEl, label, value) {
    if (!value && value !== 0) return;
    const k = document.createElement('div');
    k.className = 'detail-key';
    k.textContent = label;
    const v = document.createElement('div');
    v.className = 'detail-val';
    v.textContent = String(value);
    gridEl.appendChild(k);
    gridEl.appendChild(v);
  }

  function renderSelectedShelterDetail(shelter) {
    if (!shelter) {
      selectedShelterCardEl.hidden = true;
      selectedShelterCardEl.textContent = '';
      return;
    }

    const meta = getTypeMeta(shelter.type);
    selectedShelterCardEl.textContent = '';
    selectedShelterCardEl.hidden = false;
    emptyStateEl.hidden = true;

    const header = document.createElement('div');
    header.className = 'detail-header';

    const titleWrap = document.createElement('div');
    const kicker = document.createElement('p');
    kicker.className = 'detail-kicker';
    kicker.textContent = shelter.planNumber ? `Выбранное укрытие • № ${shelter.planNumber} по плану` : 'Выбранное укрытие';
    titleWrap.appendChild(kicker);

    const h2 = document.createElement('h2');
    h2.className = 'detail-title';
    h2.textContent = shelter.address;
    titleWrap.appendChild(h2);
    header.appendChild(titleWrap);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'detail-close';
    closeBtn.setAttribute('aria-label', 'Скрыть карточку укрытия');
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => {
      selectedShelterCardEl.hidden = true;
      if (!currentOrigin) {
        emptyStateEl.hidden = false;
      }
    });
    header.appendChild(closeBtn);
    selectedShelterCardEl.appendChild(header);

    const badges = document.createElement('div');
    badges.className = 'card-badges';

    const typeBadge = document.createElement('span');
    typeBadge.className = `type-badge ${meta.badgeClass}`;
    typeBadge.textContent = shelter.typeLabel || meta.label;
    badges.appendChild(typeBadge);

    if (shelter.districtPart) {
      const partChip = document.createElement('span');
      partChip.className = 'meta-chip';
      partChip.textContent = shelter.districtPart;
      badges.appendChild(partChip);
    }

    if (assignedShelterIds.has(shelter.id)) {
      const aChip = document.createElement('span');
      aChip.className = 'assigned-badge';
      aChip.textContent = 'Закреплено по плану';
      badges.appendChild(aChip);
    }
    selectedShelterCardEl.appendChild(badges);

    const grid = document.createElement('div');
    grid.className = 'detail-grid';
    addDetailRow(grid, 'Тип / группа:', shelter.group ? `${shelter.group}${shelter.objectKind && shelter.objectKind !== shelter.group ? ` (${shelter.objectKind})` : ''}` : shelter.objectKind || meta.label);
    addDetailRow(grid, 'Инв. номер:', shelter.inventoryNumber);
    addDetailRow(grid, 'Парадные / входы:', shelter.entrances);
    addDetailRow(grid, 'Укрываемых:', shelter.capacity ? `${shelter.capacity} чел.` : null);
    addDetailRow(grid, 'Примечание:', shelter.note);
    if (grid.children.length > 0) {
      selectedShelterCardEl.appendChild(grid);
    }

    if (Array.isArray(shelter.includedStructures) && shelter.includedStructures.length > 0) {
      const incBox = document.createElement('div');
      incBox.className = 'included-box';

      const incTitle = document.createElement('p');
      incTitle.className = 'included-title';
      incTitle.textContent = `Встроенные сооружения в здании (${shelter.includedStructures.length}):`;
      incBox.appendChild(incTitle);

      const ul = document.createElement('ul');
      ul.className = 'included-list';
      for (const inc of shelter.includedStructures) {
        const li = document.createElement('li');
        const parts = [inc.type];
        if (inc.inventoryNumber) parts.push(`инв. № ${inc.inventoryNumber}`);
        if (inc.room) parts.push(inc.room);
        if (inc.entrances) parts.push(`входы: ${inc.entrances}`);
        if (inc.capacity) parts.push(`${inc.capacity} чел.`);
        li.textContent = parts.join(' • ');
        ul.appendChild(li);
      }
      incBox.appendChild(ul);
      selectedShelterCardEl.appendChild(incBox);
    }

    if (Array.isArray(shelter.assignedHouses) && shelter.assignedHouses.length > 0) {
      const details = document.createElement('details');
      details.className = 'assigned-details';
      if (!currentOrigin || shelter.assignedHouses.length <= 5) {
        details.open = true;
      }

      const summary = document.createElement('summary');
      summary.textContent = `Закреплённые дома (${shelter.assignedHouses.length})`;
      details.appendChild(summary);

      const ul = document.createElement('ul');
      ul.className = 'assigned-list';
      for (const h of shelter.assignedHouses) {
        const li = document.createElement('li');
        const bits = [h.address];
        if (h.entrances) bits.push(`входы: ${h.entrances}`);
        if (h.count) bits.push(`${h.count} чел.`);
        li.textContent = bits.join(' — ');
        ul.appendChild(li);
      }
      details.appendChild(ul);
      selectedShelterCardEl.appendChild(details);
    }

    const actions = document.createElement('div');
    actions.className = 'card-actions';

    if (currentOrigin) {
      const btnRoute = document.createElement('button');
      btnRoute.type = 'button';
      btnRoute.className = 'btn-route-local';
      btnRoute.textContent = 'Построить маршрут';
      btnRoute.addEventListener('click', () => {
        drawPedestrianRoute(currentOrigin, shelter, true);
      });
      actions.appendChild(btnRoute);
    }

    const yandexLink = document.createElement('a');
    yandexLink.className = 'btn-yandex';
    yandexLink.href = buildYandexUrl(shelter, currentOrigin);
    yandexLink.target = '_blank';
    yandexLink.rel = 'noopener noreferrer';
    yandexLink.textContent = currentOrigin ? 'Яндекс.Карты' : 'На Яндекс.Картах';
    actions.appendChild(yandexLink);

    const gisLink = document.createElement('a');
    gisLink.className = 'btn-2gis';
    gisLink.href = build2GisUrl(shelter, currentOrigin);
    gisLink.target = '_blank';
    gisLink.rel = 'noopener noreferrer';
    gisLink.textContent = '2ГИС';
    actions.appendChild(gisLink);

    const btnPrint = document.createElement('button');
    btnPrint.type = 'button';
    btnPrint.className = 'btn-route-local';
    btnPrint.textContent = 'Памятка / QR';
    btnPrint.addEventListener('click', () => openPrintModal(shelter));
    actions.appendChild(btnPrint);

    selectedShelterCardEl.appendChild(actions);
  }

  // Custom SVG Marker rendering (safe DOM nodes)
  function createShelterIcon(type, isSelected) {
    const meta = getTypeMeta(type);
    const size = isSelected ? 34 : 26;
    const glyphSvg = GLYPH_SVG[meta.glyph] || GLYPH_SVG.basement;
    const html = `<div class="${isSelected ? 'zppp-svg-pin is-selected' : 'zppp-svg-pin'}" style="background-color:${meta.color}">${glyphSvg}</div>`;
    return L.divIcon({
      className: '',
      html,
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
      popupAnchor: [0, -size / 2],
    });
  }

  function appendPopupRow(ul, label, val) {
    if (!val && val !== 0) return;
    const li = document.createElement('li');
    const strong = document.createElement('strong');
    strong.textContent = `${label}: `;
    li.appendChild(strong);
    li.appendChild(document.createTextNode(String(val)));
    ul.appendChild(li);
  }

  function createPopupNode(shelter) {
    const meta = getTypeMeta(shelter.type);
    const wrap = document.createElement('div');
    wrap.className = 'popup-box';

    const title = document.createElement('p');
    title.className = 'popup-title';
    title.textContent = shelter.address;
    wrap.appendChild(title);

    const badges = document.createElement('div');
    badges.className = 'popup-badges';
    const typeBadge = document.createElement('span');
    typeBadge.className = `type-badge ${meta.badgeClass}`;
    typeBadge.textContent = shelter.typeLabel || meta.label;
    badges.appendChild(typeBadge);
    if (shelter.planNumber) {
      const pChip = document.createElement('span');
      pChip.className = 'meta-chip';
      pChip.textContent = `№ ${shelter.planNumber}`;
      badges.appendChild(pChip);
    }
    wrap.appendChild(badges);

    const ul = document.createElement('ul');
    ul.className = 'popup-rows';
    appendPopupRow(ul, 'Район / массив', shelter.districtPart);
    appendPopupRow(ul, 'Группа / вид', shelter.group ? `${shelter.group} (${shelter.objectKind || meta.label})` : shelter.objectKind);
    appendPopupRow(ul, 'Инв. номер', shelter.inventoryNumber);
    appendPopupRow(ul, 'Входы / парадные', shelter.entrances);
    appendPopupRow(ul, 'Вместимость', shelter.capacity ? `${shelter.capacity} чел.` : null);
    if (Array.isArray(shelter.includedStructures) && shelter.includedStructures.length > 0) {
      const summary = shelter.includedStructures
        .map((i) => `${i.type}${i.inventoryNumber ? ` № ${i.inventoryNumber}` : ''}`)
        .join(', ');
      appendPopupRow(ul, 'В том числе', summary);
    }
    if (Array.isArray(shelter.assignedHouses) && shelter.assignedHouses.length > 0) {
      appendPopupRow(ul, 'Закреплено домов', shelter.assignedHouses.length);
    }
    appendPopupRow(ul, 'Примечание', shelter.note);
    wrap.appendChild(ul);

    const linksDiv = document.createElement('div');
    linksDiv.className = 'popup-links';

    const yandexLink = document.createElement('a');
    yandexLink.className = 'btn-yandex';
    yandexLink.href = buildYandexUrl(shelter, currentOrigin);
    yandexLink.target = '_blank';
    yandexLink.rel = 'noopener noreferrer';
    yandexLink.textContent = currentOrigin ? 'Маршрут в Яндекс.Картах' : 'Яндекс.Карты';
    linksDiv.appendChild(yandexLink);

    const gisLink = document.createElement('a');
    gisLink.className = 'btn-2gis';
    gisLink.href = build2GisUrl(shelter, currentOrigin);
    gisLink.target = '_blank';
    gisLink.rel = 'noopener noreferrer';
    gisLink.textContent = '2ГИС';
    linksDiv.appendChild(gisLink);

    wrap.appendChild(linksDiv);
    return wrap;
  }

  function renderShelterMarkers() {
    clusterGroup.clearLayers();
    markerById.clear();

    const filtered = getFilteredShelters();
    const markers = [];

    for (const shelter of filtered) {
      const isSelected = shelter.id === selectedShelterId;
      const marker = L.marker([shelter.lat, shelter.lon], {
        icon: createShelterIcon(shelter.type, isSelected),
        title: shelter.address,
      });

      marker.bindPopup(() => createPopupNode(shelter), { maxWidth: 320 });
      marker.on('click', () => {
        selectedShelterId = shelter.id;
        updateMarkerSelectionVisuals();
        renderSelectedShelterDetail(shelter);
        if (window.innerWidth <= 768 && sidebarEl.classList.contains('is-collapsed')) {
          toggleMobileSheet(false);
        }
        if (currentOrigin) {
          selectShelterAndRoute(shelter.id, false);
        } else {
          syncUrlState();
        }
      });

      markerById.set(shelter.id, marker);
      markers.push(marker);
    }

    clusterGroup.addLayers(markers);
    updateFilterChipCounts();

    const totalCount = activeShelters.length;
    const shownCount = filtered.length;
    pointsCounterEl.textContent =
      activeFilter === 'all'
        ? `На карте объектов: ${totalCount}`
        : `Показано: ${shownCount} из ${totalCount}`;

    const hasDemo = activeShelters.some((s) => s.isDemo);
    demoBannerEl.hidden = !hasDemo;
  }

  function updateMarkerSelectionVisuals() {
    for (const shelter of getFilteredShelters()) {
      const marker = markerById.get(shelter.id);
      if (marker) {
        marker.setIcon(createShelterIcon(shelter.type, shelter.id === selectedShelterId));
      }
    }
  }

  // Find shelters whose assignedHouses list includes the searched address
  function findAssignedSheltersForLabel(label, originLat, originLon) {
    const matched = new Set();
    const key = normalizeHouseMatchKey(label);
    if (key.length < 4 || !/[а-яa-z]/.test(key)) return matched;

    for (const shelter of activeShelters) {
      if (!Array.isArray(shelter.assignedHouses)) continue;
      if (haversineMeters(originLat, originLon, shelter.lat, shelter.lon) > 3000) continue;
      for (const h of shelter.assignedHouses) {
        const hk = normalizeHouseMatchKey(h.address);
        if (hk && hk.length >= 4 && /[а-яa-z]/.test(hk) && hk === key) {
          matched.add(shelter.id);
          break;
        }
      }
    }
    return matched;
  }

  // Origin & Nearest-5 computation
  function setOrigin(lat, lon, label, options = {}) {
    const warning = !isInDistrict(lat, lon)
      ? 'Выбранная точка находится за пределами Красносельского района — показаны ближайшие объекты района.'
      : options.warning || '';

    currentOrigin = { lat, lon, label, warning };
    assignedShelterIds = findAssignedSheltersForLabel(label, lat, lon);
    if (!options.preferredShelterId) {
      selectedShelterId = null;
    }

    originLayer.clearLayers();
    const pinEl = document.createElement('div');
    pinEl.className = 'origin-pin';
    const originMarker = L.marker([lat, lon], {
      icon: L.divIcon({
        className: '',
        html: pinEl.outerHTML,
        iconSize: [20, 20],
        iconAnchor: [10, 10],
      }),
      zIndexOffset: 1000,
    });
    originMarker.bindTooltip(label || 'Точка отправления', { direction: 'top', offset: [0, -10] });
    originMarker.addTo(originLayer);

    emptyStateEl.hidden = true;
    originCardEl.hidden = false;
    originLabelEl.textContent = label || `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
    updateHomeButtonsUI();

    if (warning) {
      originWarningEl.textContent = warning;
      originWarningEl.hidden = false;
    } else {
      originWarningEl.hidden = true;
    }

    if (window.innerWidth <= 768 && sidebarEl.classList.contains('is-collapsed')) {
      toggleMobileSheet(false);
    }

    recomputeNearest(options.preferredShelterId || null);
  }

  function recomputeNearest(preferredShelterId = null) {
    if (!currentOrigin) return;

    const candidates = getFilteredShelters();
    if (candidates.length === 0) {
      currentNearest = [];
      selectedShelterId = null;
      currentRouteResult = null;
      routeLayer.clearLayers();
      renderSelectedShelterDetail(null);
      routeSummaryEl.hidden = false;
      routeSummaryEl.textContent = 'Нет укрытий в выбранной категории. Попробуйте фильтр «Все».';
      nearestListEl.textContent = '';
      return;
    }

    const withDist = candidates.map((s) => ({
      shelter: s,
      isAssigned: assignedShelterIds.has(s.id),
      straightMeters: haversineMeters(currentOrigin.lat, currentOrigin.lon, s.lat, s.lon),
    }));

    // Always sort strictly nearest-first so default route goes to the closest shelter
    withDist.sort((a, b) => a.straightMeters - b.straightMeters);

    currentNearest = withDist.slice(0, 5);

    let targetId = currentNearest[0].shelter.id;
    if (preferredShelterId && currentNearest.some((item) => item.shelter.id === preferredShelterId)) {
      targetId = preferredShelterId;
    } else if (selectedShelterId && currentNearest.some((item) => item.shelter.id === selectedShelterId)) {
      targetId = selectedShelterId;
    }

    renderNearestList();
    selectShelterAndRoute(targetId, true);
  }

  function renderNearestList() {
    nearestListEl.textContent = '';

    currentNearest.forEach((entry, index) => {
      const { shelter, straightMeters, isAssigned } = entry;
      const meta = getTypeMeta(shelter.type);
      const isSelected = shelter.id === selectedShelterId;

      const li = document.createElement('li');
      li.className = isSelected ? 'shelter-card is-selected' : 'shelter-card';
      li.dataset.shelterId = shelter.id;

      const topRow = document.createElement('div');
      topRow.className = 'card-top';

      const titleRow = document.createElement('div');
      titleRow.className = 'card-title-row';

      const rank = document.createElement('span');
      rank.className = 'rank-pill';
      rank.textContent = String(index + 1);
      titleRow.appendChild(rank);

      const addr = document.createElement('span');
      addr.className = 'card-address';
      addr.textContent = shelter.address;
      titleRow.appendChild(addr);

      const dist = document.createElement('span');
      dist.className = 'card-distance';
      dist.textContent = `~${formatDistance(straightMeters)}`;
      dist.title = 'Расстояние по прямой';

      topRow.appendChild(titleRow);
      topRow.appendChild(dist);
      li.appendChild(topRow);

      const badges = document.createElement('div');
      badges.className = 'card-badges';

      if (isAssigned) {
        const aBadge = document.createElement('span');
        aBadge.className = 'assigned-badge';
        aBadge.textContent = 'Закреплено по плану';
        badges.appendChild(aBadge);
      }

      const typeBadge = document.createElement('span');
      typeBadge.className = `type-badge ${meta.badgeClass}`;
      typeBadge.textContent = shelter.typeLabel || meta.label;
      badges.appendChild(typeBadge);

      if (shelter.inventoryNumber) {
        const invChip = document.createElement('span');
        invChip.className = 'meta-chip';
        invChip.textContent = `инв. ${shelter.inventoryNumber}`;
        badges.appendChild(invChip);
      }

      if (shelter.capacity) {
        const capChip = document.createElement('span');
        capChip.className = 'meta-chip';
        capChip.textContent = `${shelter.capacity} чел.`;
        badges.appendChild(capChip);
      }

      li.appendChild(badges);

      if (shelter.entrances || shelter.note) {
        const noteP = document.createElement('p');
        noteP.className = 'card-note';
        const parts = [];
        if (shelter.entrances) parts.push(`Входы: ${shelter.entrances}`);
        if (shelter.note) parts.push(shelter.note);
        noteP.textContent = parts.join(' • ');
        li.appendChild(noteP);
      }

      const actions = document.createElement('div');
      actions.className = 'card-actions';

      const btnRoute = document.createElement('button');
      btnRoute.type = 'button';
      btnRoute.className = 'btn-route-local';
      btnRoute.textContent = isSelected ? 'Маршрут на карте' : 'Показать маршрут';
      btnRoute.addEventListener('click', (e) => {
        e.stopPropagation();
        selectShelterAndRoute(shelter.id, true);
      });
      actions.appendChild(btnRoute);

      const yandexLink = document.createElement('a');
      yandexLink.className = 'btn-yandex';
      yandexLink.href = buildYandexUrl(shelter, currentOrigin);
      yandexLink.target = '_blank';
      yandexLink.rel = 'noopener noreferrer';
      yandexLink.textContent = 'Маршрут в Яндекс.Картах';
      yandexLink.addEventListener('click', (e) => e.stopPropagation());
      actions.appendChild(yandexLink);

      const gisLink = document.createElement('a');
      gisLink.className = 'btn-2gis';
      gisLink.href = build2GisUrl(shelter, currentOrigin);
      gisLink.target = '_blank';
      gisLink.rel = 'noopener noreferrer';
      gisLink.textContent = '2ГИС';
      gisLink.addEventListener('click', (e) => e.stopPropagation());
      actions.appendChild(gisLink);

      li.appendChild(actions);

      li.addEventListener('click', () => {
        selectShelterAndRoute(shelter.id, true);
      });

      nearestListEl.appendChild(li);
    });
  }

  async function selectShelterAndRoute(shelterId, fitMapBounds = true) {
    const shelter = activeShelters.find((s) => s.id === shelterId);
    if (!shelter) return;

    selectedShelterId = shelterId;
    updateMarkerSelectionVisuals();
    renderSelectedShelterDetail(shelter);
    renderNearestList();
    syncUrlState();

    if (!currentOrigin) return;

    await drawPedestrianRoute(currentOrigin, shelter, fitMapBounds);
  }

  async function fetchOsrmFootRoute(url, signal) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    const onParentAbort = () => controller.abort();
    signal.addEventListener('abort', onParentAbort, { once: true });

    try {
      const resp = await fetch(url, { signal: controller.signal, referrerPolicy: 'no-referrer' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      if (!data.routes || !data.routes.length || !data.routes[0].geometry) {
        throw new Error('No routes');
      }
      return {
        coords: data.routes[0].geometry.coordinates.map(([lon, lat]) => [lat, lon]),
        distance: data.routes[0].distance,
      };
    } finally {
      clearTimeout(timeoutId);
      signal.removeEventListener('abort', onParentAbort);
    }
  }

  async function drawPedestrianRoute(origin, shelter, fitMapBounds) {
    if (routeAbortController) {
      routeAbortController.abort();
    }
    routeAbortController = new AbortController();
    const { signal } = routeAbortController;

    const cacheKey = `${origin.lat.toFixed(5)},${origin.lon.toFixed(5)}->${shelter.id}`;
    routeSummaryEl.hidden = false;
    routeSummaryEl.textContent = `Строим пешеходный маршрут до: ${shelter.address}...`;

    let result = routeCache.get(cacheKey) || null;
    let sourceLabel = result ? result.sourceLabel : '';

    if (!result) {
      const endpoints = [
        {
          url: `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${origin.lon},${origin.lat};${shelter.lon},${shelter.lat}?overview=full&geometries=geojson`,
        },
        {
          url: `https://router.project-osrm.org/route/v1/foot/${origin.lon},${origin.lat};${shelter.lon},${shelter.lat}?overview=full&geometries=geojson`,
        },
      ];

      for (const ep of endpoints) {
        if (signal.aborted) return;
        try {
          const routed = await fetchOsrmFootRoute(ep.url, signal);
          result = {
            coords: routed.coords,
            distance: routed.distance,
            isFallback: false,
            sourceLabel: 'по пешеходным дорожкам OSM',
          };
          routeCache.set(cacheKey, result);
          break;
        } catch (err) {
          if (signal.aborted) return;
        }
      }
    }

    if (signal.aborted) return;

    routeLayer.clearLayers();

    if (!result) {
      const straight = haversineMeters(origin.lat, origin.lon, shelter.lat, shelter.lon);
      result = {
        coords: [
          [origin.lat, origin.lon],
          [shelter.lat, shelter.lon],
        ],
        distance: straight * 1.25,
        isFallback: true,
        sourceLabel: 'ориентировочно по прямой (офлайн / сервер маршрутов недоступен)',
      };
    }

    currentRouteResult = result;
    sourceLabel = result.sourceLabel;

    L.polyline(result.coords, {
      color: '#ffffff',
      weight: 8,
      opacity: 0.9,
      dashArray: result.isFallback ? '8 8' : null,
    }).addTo(routeLayer);

    const routeLine = L.polyline(result.coords, {
      color: result.isFallback ? '#dc2626' : '#1d4ed8',
      weight: 4.5,
      opacity: 0.95,
      dashArray: result.isFallback ? '8 8' : null,
    }).addTo(routeLayer);

    routeSummaryEl.textContent = '';
    const strongDist = document.createElement('strong');
    strongDist.textContent = `${formatDistance(result.distance)} (${formatWalkMinutes(result.distance)})`;
    routeSummaryEl.appendChild(strongDist);

    const tailText = document.createTextNode(` до «${shelter.address}» — ${sourceLabel}.`);
    routeSummaryEl.appendChild(tailText);

    if (fitMapBounds) {
      const bounds = routeLine.getBounds().extend([origin.lat, origin.lon]).extend([shelter.lat, shelter.lon]);
      map.fitBounds(bounds, { padding: [46, 46], maxZoom: 16 });
    }
  }

  // Address autocomplete & search
  function hideSuggestions() {
    suggestionsList.hidden = true;
    suggestionsList.textContent = '';
    addressInput.setAttribute('aria-expanded', 'false');
    activeSuggestionIndex = -1;
    currentSuggestions = [];
  }

  function normalizeSearchPhrase(str) {
    return normalizeText(str)
      .replace(/[,.;()]/g, ' ')
      .replace(/(^|\s)(дом|д)(?=\s|$)/g, ' ')
      .replace(/(^|\s)(корпус|корп|к)\s+(\d+)/g, '$1к$3')
      .replace(/(^|\s)(строение|стр|с)\s+(\d+)/g, '$1с$3')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function matchesAllTokens(hayNormalized, tokens) {
    return tokens.every((t) => {
      if (/^\d+$/.test(t)) {
        const re = new RegExp(`(^|[^\\d])${t}($|[^\\d])`);
        return re.test(hayNormalized);
      }
      return hayNormalized.includes(t);
    });
  }

  function findLocalSuggestions(query) {
    const q = normalizeSearchPhrase(query);
    if (q.length < 2) return [];

    const tokens = q.split(' ').filter(Boolean);
    const seen = new Set();
    const addrMatches = [];
    const shelterMatches = [];

    for (const a of localAddresses) {
      const hay = normalizeSearchPhrase(a.label);
      if (matchesAllTokens(hay, tokens)) {
        const key = `${a.lat.toFixed(4)}|${a.lon.toFixed(4)}`;
        if (!seen.has(key)) {
          seen.add(key);
          addrMatches.push({ label: a.label, sub: 'Адрес в районе', lat: a.lat, lon: a.lon });
          if (addrMatches.length >= 6) break;
        }
      }
    }

    for (const s of activeShelters) {
      const hay = normalizeSearchPhrase(`${s.address} ${s.typeLabel || ''} ${s.inventoryNumber || ''} ${s.districtPart || ''}`);
      if (matchesAllTokens(hay, tokens)) {
        const key = `${s.lat.toFixed(4)}|${s.lon.toFixed(4)}`;
        if (!seen.has(key)) {
          seen.add(key);
          shelterMatches.push({
            label: s.address,
            sub: `${s.typeLabel || 'Укрытие'}${s.inventoryNumber ? ` • № ${s.inventoryNumber}` : ''}`,
            lat: s.lat,
            lon: s.lon,
            shelterId: s.id,
          });
          if (shelterMatches.length >= 4) break;
        }
      }
    }

    return [...addrMatches, ...shelterMatches].slice(0, 8);
  }

  async function fetchNominatimSuggestions(query, signal) {
    const q = query.trim();
    const fullQuery = /петербург|спб/i.test(q) ? q : `${q}, Санкт-Петербург`;
    const params = new URLSearchParams({
      q: fullQuery,
      format: 'json',
      limit: '5',
      viewbox: NOMINATIM_VIEWBOX,
      bounded: '1',
      'accept-language': 'ru',
    });
    const resp = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {
      signal,
      referrerPolicy: 'no-referrer',
    });
    if (!resp.ok) return [];
    const arr = await resp.json();
    return arr.map((item) => ({
      label: item.display_name.split(',').slice(0, 3).join(', '),
      sub: 'Поиск OpenStreetMap',
      lat: Number(item.lat),
      lon: Number(item.lon),
    }));
  }

  function renderSuggestions(items) {
    currentSuggestions = items;
    activeSuggestionIndex = -1;
    suggestionsList.textContent = '';

    if (!items.length) {
      hideSuggestions();
      return;
    }

    items.forEach((item, idx) => {
      const li = document.createElement('li');
      li.className = 'suggestion-item';
      li.setAttribute('role', 'option');
      li.id = `suggestion-opt-${idx}`;

      const main = document.createElement('span');
      main.textContent = item.label;
      li.appendChild(main);

      if (item.sub) {
        const sub = document.createElement('span');
        sub.className = 'suggestion-sub';
        sub.textContent = item.sub;
        li.appendChild(sub);
      }

      li.addEventListener('mousedown', (e) => {
        e.preventDefault();
        chooseSuggestion(item);
      });

      suggestionsList.appendChild(li);
    });

    suggestionsList.hidden = false;
    addressInput.setAttribute('aria-expanded', 'true');
  }

  function chooseSuggestion(item) {
    addressInput.value = item.label;
    hideSuggestions();
    setOrigin(item.lat, item.lon, item.label, { preferredShelterId: item.shelterId || null });
  }

  async function handleAddressSearchInput() {
    const raw = addressInput.value;
    const local = findLocalSuggestions(raw);
    renderSuggestions(local);

    if (nominatimAbortController) {
      nominatimAbortController.abort();
    }
    clearTimeout(suggestDebounceTimer);

    const trimmed = raw.trim();
    if (trimmed.length < 4 || local.length >= 6) return;

    suggestDebounceTimer = setTimeout(async () => {
      nominatimAbortController = new AbortController();
      try {
        const remote = await fetchNominatimSuggestions(trimmed, nominatimAbortController.signal);
        if (addressInput.value.trim() !== trimmed) return;
        const merged = [...local];
        for (const r of remote) {
          if (!merged.some((m) => Math.abs(m.lat - r.lat) < 0.0002 && Math.abs(m.lon - r.lon) < 0.0002)) {
            merged.push(r);
          }
        }
        renderSuggestions(merged.slice(0, 8));
      } catch (_) {
        // Ignore abort / offline error
      }
    }, 400);
  }

  async function submitAddressForm() {
    const trimmed = addressInput.value.trim();
    if (!trimmed) {
      showToast('Введите адрес или кликните в нужную точку на карте.');
      return;
    }

    if (activeSuggestionIndex >= 0 && currentSuggestions[activeSuggestionIndex]) {
      chooseSuggestion(currentSuggestions[activeSuggestionIndex]);
      return;
    }

    const local = findLocalSuggestions(trimmed);
    if (local.length > 0) {
      chooseSuggestion(local[0]);
      return;
    }

    try {
      const controller = new AbortController();
      const remote = await fetchNominatimSuggestions(trimmed, controller.signal);
      if (remote.length > 0) {
        chooseSuggestion(remote[0]);
        return;
      }
    } catch (_) {
      // Fall through to toast
    }

    showToast('Адрес не найден в границах района. Уточните улицу/дом или кликните по карте.');
  }

  // Events: IME-safe Enter submit + keyboard list navigation
  addressInput.addEventListener('input', handleAddressSearchInput);

  addressInput.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' && currentSuggestions.length > 0) {
      event.preventDefault();
      activeSuggestionIndex = (activeSuggestionIndex + 1) % currentSuggestions.length;
      updateSuggestionHighlight();
      return;
    }
    if (event.key === 'ArrowUp' && currentSuggestions.length > 0) {
      event.preventDefault();
      activeSuggestionIndex = (activeSuggestionIndex - 1 + currentSuggestions.length) % currentSuggestions.length;
      updateSuggestionHighlight();
      return;
    }
    if (event.key === 'Escape') {
      hideSuggestions();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (event.isComposing || event.keyCode === 229) {
        return;
      }
      addressForm.requestSubmit();
    }
  });

  function updateSuggestionHighlight() {
    const children = Array.from(suggestionsList.children);
    children.forEach((el, idx) => {
      el.classList.toggle('is-highlighted', idx === activeSuggestionIndex);
    });
  }

  addressInput.addEventListener('blur', () => {
    setTimeout(hideSuggestions, 150);
  });

  addressForm.addEventListener('submit', (event) => {
    event.preventDefault();
    submitAddressForm();
  });

  // Map click -> set origin
  map.on('click', (e) => {
    const { lat, lng } = e.latlng;
    setOrigin(lat, lng, `Точка на карте (${lat.toFixed(5)}, ${lng.toFixed(5)})`);
  });

  // Neighborhood quick jump pills
  zonePills.forEach((pill) => {
    pill.addEventListener('click', () => {
      const zKey = pill.dataset.zone || 'all';
      const z = ZONES[zKey];
      if (!z) return;
      zonePills.forEach((p) => p.classList.toggle('is-active', p === pill));
      map.flyTo(z.center, z.zoom, { duration: 0.7 });
    });
  });

  // Geolocation (with GPS/EW interference guard)
  btnGeolocate.addEventListener('click', () => {
    if (!('geolocation' in navigator)) {
      showToast('Геолокация не поддерживается вашим браузером. Введите адрес или нажмите на карту.');
      return;
    }
    btnGeolocate.disabled = true;
    btnGeolocate.textContent = 'Определяем...';

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        btnGeolocate.disabled = false;
        btnGeolocate.textContent = 'Моё местоположение';
        const { latitude, longitude, accuracy } = pos.coords;

        if (!isInDistrict(latitude, longitude)) {
          showToast('GPS определил точку вне Красносельского района (возможны помехи). Введите адрес вручную или выберите «Мой дом».');
          if (!sosDialog.open) sosDialog.showModal();
          renderSosGpsWarning(
            'Координаты GPS оказались далеко за пределами Красносельского района — так часто бывает при работе помех связи / РЭБ.'
          );
          return;
        }

        let warning = '';
        if (accuracy > 1500) {
          warning = `Очень низкая точность GPS (~${Math.round(accuracy)} м) из-за возможных помех. Проверьте точку или введите адрес вручную.`;
        } else if (accuracy > 150) {
          warning = `Точность GPS низкая (~${Math.round(accuracy)} м). Если точка неточна, введите адрес вручную или нажмите на карту.`;
        }
        setOrigin(latitude, longitude, 'Моё местоположение', { warning });
      },
      () => {
        btnGeolocate.disabled = false;
        btnGeolocate.textContent = 'Моё местоположение';
        showToast('Не удалось определить геолокацию. Выберите адрес вручную или кликните по карте.');
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 }
    );
  });

  // Share button
  btnShare.addEventListener('click', async () => {
    syncUrlState();
    const shareUrl = window.location.href;
    let copied = false;

    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(shareUrl);
        copied = true;
      } catch (_) {
        copied = false;
      }
    }

    if (!copied) {
      const ta = document.createElement('textarea');
      ta.value = shareUrl;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        copied = document.execCommand('copy');
      } catch (_) {
        copied = false;
      }
      document.body.removeChild(ta);
    }

    showToast(
      copied
        ? 'Ссылка скопирована! Её можно отправить в чат или мессенджер.'
        : 'Скопируйте ссылку из адресной строки браузера.'
    );
  });

  // Filter chips
  filterChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      activeFilter = chip.dataset.type || 'all';
      filterChips.forEach((c) => c.classList.toggle('is-active', c === chip));
      renderShelterMarkers();
      if (currentOrigin) {
        recomputeNearest(selectedShelterId);
      }
    });
  });

  // Mobile sheet toggle
  function toggleMobileSheet(forceCollapsed) {
    const collapsed =
      typeof forceCollapsed === 'boolean'
        ? forceCollapsed
        : !sidebarEl.classList.contains('is-collapsed');
    sidebarEl.classList.toggle('is-collapsed', collapsed);
    btnToggleSheet.setAttribute('aria-expanded', String(!collapsed));
    sheetToggleLabel.textContent = collapsed
      ? 'Развернуть панель'
      : 'Свернуть список';
    setTimeout(() => map.invalidateSize(), 60);
  }

  btnToggleSheet.addEventListener('click', () => toggleMobileSheet());

  // Dialog setup (Invoker fallback + Safari closedby="any" fallback + returnValue reset)
  const allDialogs = [infoDialog, authorDialog, printDialog, memoDialog, sosDialog];
  if (!('commandForElement' in HTMLButtonElement.prototype)) {
    [btnInfo, btnInfoText].forEach((btn) => {
      btn.addEventListener('click', () => infoDialog.showModal());
    });
    btnAuthor.addEventListener('click', () => authorDialog.showModal());
    btnMemo.addEventListener('click', () => memoDialog.showModal());
  }
  btnOpenCsvInline.addEventListener('click', () => infoDialog.showModal());

  allDialogs.forEach((dlg) => {
    dlg.addEventListener('close', () => {
      dlg.returnValue = '';
    });
  });

  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dlg of allDialogs) {
      let pressedOutside = false;
      dlg.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e, dlg);
      });
      dlg.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e, dlg)) {
          dlg.close();
        }
      });
    }
  }

  // Browser CSV preview loader
  function parseCsvLines(text, delimiter) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      const next = text[i + 1];
      if (inQuotes) {
        if (ch === '"' && next === '"') {
          field += '"';
          i += 1;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        row.push(field.trim());
        field = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(field.trim());
        rows.push(row);
        row = [];
        field = '';
        i += 1;
      } else if (ch === '\n' || ch === '\r') {
        row.push(field.trim());
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
    if (field.length > 0 || row.length > 0) {
      row.push(field.trim());
      rows.push(row);
    }
    return rows.filter((r) => r.some((cell) => cell !== ''));
  }

  function detectTypeFromCsv(raw) {
    const v = normalizeText(raw);
    if (v.includes('убеж') || v === 'shelter') return ['shelter', TYPE_META.shelter.label];
    if (v.includes('пру') || v === 'pru') return ['pru', TYPE_META.pru.label];
    if (v.includes('парк') && v.includes('2')) return ['group2_parking', TYPE_META.group2_parking.label];
    if (v.includes('подвал') && v.includes('2')) return ['group2_basement', TYPE_META.group2_basement.label];
    if (v.includes('парк')) return ['group3_parking', TYPE_META.group3_parking.label];
    if (v.includes('подвал') || v.includes('мкд')) return ['group3_basement', TYPE_META.group3_basement.label];
    return ['group3_basement', raw ? raw.trim() : TYPE_META.group3_basement.label];
  }

  csvFileInput.addEventListener('change', async (event) => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;

    try {
      const buffer = await file.arrayBuffer();
      let text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
      if (text.includes('\uFFFD')) {
        text = new TextDecoder('windows-1251').decode(buffer);
      }
      text = text.replace(/^\uFEFF/, '');

      const sample = text.slice(0, 1500);
      const delimiter = (sample.match(/;/g) || []).length >= (sample.match(/,/g) || []).length ? ';' : ',';
      const rows = parseCsvLines(text, delimiter);
      if (rows.length < 2) {
        csvStatusEl.textContent = 'Файл пустой или не содержит строк данных.';
        return;
      }

      const headers = rows[0].map((h) => normalizeText(h));
      const findCol = (aliases) => headers.findIndex((h) => aliases.includes(h));

      const colAddr = findCol(['address', 'адрес', 'местоположение', 'адрес зппп']);
      const colLat = findCol(['lat', 'latitude', 'широта', 'y']);
      const colLon = findCol(['lon', 'lng', 'longitude', 'долгота', 'x']);
      const colType = findCol(['type', 'тип', 'тип зппп', 'вид']);
      const colPart = findCol(['districtpart', 'микрорайон', 'часть района', 'мо']);
      const colCap = findCol(['capacity', 'вместимость', 'мест']);
      const colNote = findCol(['note', 'примечание', 'комментарий', 'ориентир']);
      const colId = findCol(['id', 'номер', 'код', '№']);

      if (colAddr === -1 || colLat === -1 || colLon === -1) {
        csvStatusEl.textContent = 'Нужны колонки адреса и координат (например: адрес;широта;долгота).';
        return;
      }

      const loaded = [];
      let skipped = 0;
      for (let i = 1; i < rows.length; i += 1) {
        const r = rows[i];
        const address = (r[colAddr] || '').trim();
        const lat = Number.parseFloat((r[colLat] || '').replace(',', '.'));
        const lon = Number.parseFloat((r[colLon] || '').replace(',', '.'));
        if (!address || !Number.isFinite(lat) || !Number.isFinite(lon)) {
          skipped += 1;
          continue;
        }
        const [tCode, tLabel] = detectTypeFromCsv(colType >= 0 ? r[colType] : '');
        const capRaw = colCap >= 0 ? (r[colCap] || '').replace(/[^\d]/g, '') : '';
        loaded.push({
          id: colId >= 0 && r[colId] ? r[colId] : `CSV-${loaded.length + 1}`,
          address,
          districtPart: colPart >= 0 && r[colPart] ? r[colPart] : 'Красносельский район',
          type: tCode,
          typeLabel: tLabel,
          capacity: capRaw ? Number.parseInt(capRaw, 10) : null,
          note: colNote >= 0 ? r[colNote] || '' : '',
          lat,
          lon,
          isDemo: false,
        });
      }

      if (loaded.length === 0) {
        csvStatusEl.textContent = 'Не удалось загрузить ни одной строки с корректными координатами.';
        return;
      }

      activeShelters = loaded;
      routeCache.clear();
      renderShelterMarkers();
      if (currentOrigin) {
        recomputeNearest();
      } else {
        const groupBounds = L.featureGroup(Array.from(markerById.values())).getBounds();
        if (groupBounds.isValid()) {
          map.fitBounds(groupBounds, { padding: [30, 30] });
        }
      }

      btnResetDemo.hidden = false;
      csvStatusEl.textContent = `Загружено точек: ${loaded.length}${skipped ? ` (пропущено строк без координат: ${skipped})` : ''}.`;
      showToast(`Загружено точек из CSV: ${loaded.length}`);
    } catch (err) {
      csvStatusEl.textContent = `Ошибка чтения файла: ${err.message}`;
    } finally {
      csvFileInput.value = '';
    }
  });

  btnResetDemo.addEventListener('click', () => {
    activeShelters = baseShelters.slice();
    routeCache.clear();
    renderShelterMarkers();
    if (currentOrigin) {
      recomputeNearest();
    }
    btnResetDemo.hidden = true;
    csvStatusEl.textContent = 'Возвращены данные плана.';
  });

  // Data loading (HTTPS fetch with file:// global fallback)
  async function loadJsonWithFallback(url, fallbackGlobal) {
    try {
      const resp = await fetch(url);
      if (resp.ok) {
        return await resp.json();
      }
    } catch (_) {
      // file:// or offline fallback
    }
    return Array.isArray(fallbackGlobal) ? fallbackGlobal : [];
  }

  function registerOfflineServiceWorker() {
    if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Ignore registration error on unsupported environments
      });
    }
  }

  // Emergency Memo tabs + "Тревожный чемоданчик" checklist
  function switchMemoTab(tabKey) {
    memoTabs.forEach((tab) => {
      const active = tab.dataset.memoTab === tabKey;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    memoPanels.forEach((panel) => {
      panel.hidden = panel.id !== `memo-panel-${tabKey}`;
    });
  }

  memoTabs.forEach((tab, idx) => {
    tab.addEventListener('click', () => switchMemoTab(tab.dataset.memoTab));
    tab.addEventListener('keydown', (e) => {
      let nextIdx = idx;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % memoTabs.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + memoTabs.length) % memoTabs.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = memoTabs.length - 1;
      else return;
      e.preventDefault();
      switchMemoTab(memoTabs[nextIdx].dataset.memoTab);
      memoTabs[nextIdx].focus();
    });
  });

  function loadKitState() {
    try {
      const raw = localStorage.getItem(KIT_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? new Set(parsed) : new Set();
    } catch (_) {
      return new Set();
    }
  }

  function saveKitState(checkedSet) {
    try {
      localStorage.setItem(KIT_STORAGE_KEY, JSON.stringify(Array.from(checkedSet)));
    } catch (_) {
      // Ignore storage quota errors
    }
  }

  function renderKitChecklist() {
    if (!kitChecklistEl || !kitProgressEl) return;
    const checkedSet = loadKitState();
    kitChecklistEl.textContent = '';

    KIT_ITEMS.forEach((text, index) => {
      const isChecked = checkedSet.has(index);
      const li = document.createElement('li');
      li.className = `kit-item${isChecked ? ' is-checked' : ''}`;

      const label = document.createElement('label');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = isChecked;
      cb.addEventListener('change', () => {
        const next = loadKitState();
        if (cb.checked) next.add(index);
        else next.delete(index);
        saveKitState(next);
        renderKitChecklist();
      });

      const span = document.createElement('span');
      span.textContent = text;
      label.appendChild(cb);
      label.appendChild(span);
      li.appendChild(label);
      kitChecklistEl.appendChild(li);
    });

    const doneCount = KIT_ITEMS.filter((_, idx) => checkedSet.has(idx)).length;
    kitProgressEl.textContent = `Собрано ${doneCount} из ${KIT_ITEMS.length}`;
  }

  if (btnKitReset) {
    btnKitReset.addEventListener('click', () => {
      saveKitState(new Set());
      renderKitChecklist();
    });
  }

  // 1-tap Anti-Panic SOS Nearest Shelter Mode
  function findNearestShelterForCoords(lat, lon) {
    if (!activeShelters.length) return null;
    let best = null;
    let bestDist = Infinity;
    for (const shelter of activeShelters) {
      const d = haversineMeters(lat, lon, shelter.lat, shelter.lon);
      if (d < bestDist) {
        bestDist = d;
        best = { shelter, straightMeters: d };
      }
    }
    return best;
  }

  function buildSosFallbackRow(wrap) {
    const row = document.createElement('div');
    row.className = 'sos-gps-actions';

    const home = loadSavedHome();
    if (home) {
      const btnHome = document.createElement('button');
      btnHome.type = 'button';
      btnHome.className = 'btn-primary';
      btnHome.textContent = `Мой дом: ${home.label}`;
      btnHome.addEventListener('click', () => {
        const nearest = findNearestShelterForCoords(home.lat, home.lon);
        if (nearest) {
          renderSosResult({ lat: home.lat, lon: home.lon, label: home.label }, nearest, null);
        }
      });
      row.appendChild(btnHome);
    }

    if (currentOrigin) {
      const btnCur = document.createElement('button');
      btnCur.type = 'button';
      btnCur.className = 'btn-secondary';
      btnCur.textContent = `Выбранный адрес: ${currentOrigin.label}`;
      btnCur.addEventListener('click', () => {
        const nearest = findNearestShelterForCoords(currentOrigin.lat, currentOrigin.lon);
        if (nearest) {
          renderSosResult(currentOrigin, nearest, null);
        }
      });
      row.appendChild(btnCur);
    }

    const btnManual = document.createElement('button');
    btnManual.type = 'button';
    btnManual.className = 'btn-secondary';
    btnManual.textContent = 'Ввести адрес вручную';
    btnManual.addEventListener('click', () => {
      sosDialog.close();
      addressInput.focus();
    });
    row.appendChild(btnManual);

    wrap.appendChild(row);
  }

  function renderSosLoading() {
    sosDialogBody.textContent = '';
    const box = document.createElement('div');
    box.className = 'sos-box';

    const p = document.createElement('p');
    p.className = 'sos-status';
    p.textContent = 'Определяем ваше местоположение по GPS... Если сигнал задерживается, выберите вариант ниже:';
    box.appendChild(p);

    buildSosFallbackRow(box);
    sosDialogBody.appendChild(box);
  }

  function renderSosGpsWarning(reasonText) {
    sosDialogBody.textContent = '';
    const warn = document.createElement('div');
    warn.className = 'sos-gps-warn';

    const pTitle = document.createElement('strong');
    pTitle.textContent = 'GPS сейчас работает с помехами или недоступен';
    warn.appendChild(pTitle);

    const pReason = document.createElement('p');
    pReason.style.margin = '0';
    pReason.textContent = `${reasonText} Выберите сохранённый дом, текущую точку на карте или введите ближайшую улицу/дом вручную:`;
    warn.appendChild(pReason);

    buildSosFallbackRow(warn);
    sosDialogBody.appendChild(warn);
  }

  function renderSosResult(origin, nearestEntry, accuracy) {
    const { shelter, straightMeters } = nearestEntry;
    const meta = getTypeMeta(shelter.type);

    sosDialogBody.textContent = '';
    const box = document.createElement('div');
    box.className = 'sos-box';

    const status = document.createElement('p');
    status.className = 'sos-status';
    status.textContent = `Откуда: ${origin.label}${accuracy ? ` (точность GPS ~${Math.round(accuracy)} м)` : ''}`;
    box.appendChild(status);

    const addr = document.createElement('h2');
    addr.className = 'sos-address';
    addr.textContent = shelter.address;
    box.appendChild(addr);

    const metrics = document.createElement('div');
    metrics.className = 'sos-metrics';
    const badge = document.createElement('span');
    badge.className = `type-badge ${meta.badgeClass}`;
    badge.textContent = shelter.typeLabel || meta.label;
    metrics.appendChild(badge);
    metrics.appendChild(document.createTextNode(`${formatDistance(straightMeters)} • ${formatWalkMinutes(straightMeters)}`));
    box.appendChild(metrics);

    const advice = document.createElement('div');
    const isClose = straightMeters <= 250;
    advice.className = `sos-advice ${isClose ? 'is-ok' : 'is-warn'}`;
    advice.textContent = isClose
      ? 'Объект рядом (~1–3 минуты пешком). Спокойно и быстро проследуйте к укрытию.'
      : 'Если уже звучит сирена или слышны хлопки — не бегите далеко по открытой улице! Сначала укройтесь в здании по правилу двух стен (коридор/ванная без окон) и перейдите позже.';
    box.appendChild(advice);

    const details = document.createElement('div');
    details.className = 'sos-details';
    if (shelter.entrances) {
      const rowE = document.createElement('div');
      rowE.textContent = `Входы / парадные: ${shelter.entrances}`;
      details.appendChild(rowE);
    }
    if (shelter.capacity) {
      const rowC = document.createElement('div');
      rowC.textContent = `Вместимость: ${shelter.capacity} чел.`;
      details.appendChild(rowC);
    }
    if (shelter.note) {
      const rowN = document.createElement('div');
      rowN.textContent = `Примечание: ${shelter.note}`;
      details.appendChild(rowN);
    }
    if (details.childElementCount > 0) box.appendChild(details);

    const actions = document.createElement('div');
    actions.className = 'sos-actions';

    const yandex = document.createElement('a');
    yandex.className = 'btn-yandex';
    yandex.href = buildYandexUrl(shelter, origin);
    yandex.target = '_blank';
    yandex.rel = 'noopener noreferrer';
    yandex.textContent = 'Идти по маршруту в Яндекс.Картах';
    actions.appendChild(yandex);

    const secRow = document.createElement('div');
    secRow.className = 'sos-secondary-row';

    const gis = document.createElement('a');
    gis.className = 'btn-2gis';
    gis.href = build2GisUrl(shelter, origin);
    gis.target = '_blank';
    gis.rel = 'noopener noreferrer';
    gis.textContent = 'Открыть в 2ГИС';
    secRow.appendChild(gis);

    const btnMap = document.createElement('button');
    btnMap.type = 'button';
    btnMap.className = 'btn-secondary';
    btnMap.textContent = 'Показать маршрут на карте';
    btnMap.addEventListener('click', () => {
      sosDialog.close();
      setOrigin(origin.lat, origin.lon, origin.label, { preferredShelterId: shelter.id });
    });
    secRow.appendChild(btnMap);

    actions.appendChild(secRow);
    box.appendChild(actions);
    sosDialogBody.appendChild(box);
  }

  function openSosMode() {
    if (!sosDialog.open) sosDialog.showModal();

    if (!('geolocation' in navigator)) {
      renderSosGpsWarning('Браузер не поддерживает автоматическую геолокацию.');
      return;
    }

    renderSosLoading();
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!sosDialog.open) return;
        const { latitude, longitude, accuracy } = pos.coords;

        if (!isInDistrict(latitude, longitude)) {
          renderSosGpsWarning(
            'Координаты GPS определены вне Красносельского района (возможны помехи связи / РЭБ).'
          );
          return;
        }
        if (accuracy > 1500) {
          renderSosGpsWarning(
            `Погрешность GPS слишком высокая (~${Math.round(accuracy)} м) — точка может отличаться на километры.`
          );
          return;
        }

        const nearest = findNearestShelterForCoords(latitude, longitude);
        if (!nearest) {
          renderSosGpsWarning('База укрытий ещё загружается. Попробуйте через пару секунд.');
          return;
        }
        renderSosResult(
          { lat: latitude, lon: longitude, label: 'Моё местоположение (GPS)' },
          nearest,
          accuracy
        );
      },
      () => {
        if (!sosDialog.open) return;
        renderSosGpsWarning('Не удалось получить координаты GPS (возможно, отключена геолокация или действуют помехи).');
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 15000 }
    );
  }

  if (btnSos) {
    btnSos.addEventListener('click', openSosMode);
  }

  async function init() {
    registerOfflineServiceWorker();
    updateHomeButtonsUI();
    renderKitChecklist();

    const [shelters, addresses] = await Promise.all([
      loadJsonWithFallback('data/shelters.json', window.SHELTERS_DATA),
      loadJsonWithFallback('data/addresses.json', window.ADDRESSES_DATA),
    ]);

    baseShelters = shelters;
    activeShelters = shelters.slice();
    localAddresses = addresses;

    renderShelterMarkers();

    // Restore state from URL parameters if present
    const params = new URLSearchParams(window.location.search);
    const qLat = Number.parseFloat(params.get('lat') || '');
    const qLon = Number.parseFloat(params.get('lon') || '');
    const qLabel = params.get('label') || '';
    const qShelter = params.get('shelter') || '';

    if (Number.isFinite(qLat) && Number.isFinite(qLon)) {
      if (qLabel) addressInput.value = qLabel;
      setOrigin(qLat, qLon, qLabel || `Точка (${qLat.toFixed(5)}, ${qLon.toFixed(5)})`, {
        preferredShelterId: qShelter || null,
      });
    } else if (qShelter) {
      const target = activeShelters.find((s) => s.id === qShelter);
      if (target) {
        selectedShelterId = target.id;
        updateMarkerSelectionVisuals();
        renderSelectedShelterDetail(target);
        map.setView([target.lat, target.lon], 16);
        const marker = markerById.get(target.id);
        if (marker) {
          clusterGroup.zoomToShowLayer(marker, () => marker.openPopup());
        }
      }
    }
  }

  init();
})();
