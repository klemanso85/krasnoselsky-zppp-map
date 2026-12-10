(() => {
  'use strict';

  const KRASNOSELSKY_CENTER = [59.81, 30.145];
  const KRASNOSELSKY_BBOX = {
    latMin: 59.67,
    latMax: 59.90,
    lonMin: 30.00,
    lonMax: 30.29,
  };
  const NOMINATIM_VIEWBOX = '30.00,59.90,30.29,59.67';
  const WALKING_SPEED_M_PER_MIN = 75; // ~4.5 km/h

  const TYPE_META = {
    basement: { label: 'Подвал МКД', color: '#2563eb', badgeClass: 'type-basement' },
    parking: { label: 'Подземный паркинг', color: '#0d9488', badgeClass: 'type-parking' },
    shelter: { label: 'Спец. укрытие / ЗСГО', color: '#dc2626', badgeClass: 'type-shelter' },
    other: { label: 'Иное ЗППП', color: '#7c3aed', badgeClass: 'type-other' },
  };

  // State
  let baseShelters = [];
  let activeShelters = [];
  let localAddresses = [];
  let activeFilter = 'all';
  let currentOrigin = null; // { lat, lon, label, warning? }
  let selectedShelterId = null;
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
  const demoBannerEl = document.getElementById('demo-banner');
  const addressForm = document.getElementById('address-form');
  const addressInput = document.getElementById('address-input');
  const suggestionsList = document.getElementById('suggestions');
  const btnGeolocate = document.getElementById('btn-geolocate');
  const btnShare = document.getElementById('btn-share');
  const btnInfo = document.getElementById('btn-info');
  const btnInfoText = document.getElementById('btn-info-text');
  const btnOpenCsvInline = document.getElementById('btn-open-csv-inline');
  const pointsCounterEl = document.getElementById('points-counter');
  const filterChips = Array.from(document.querySelectorAll('.chip[data-type]'));
  const btnToggleSheet = document.getElementById('btn-toggle-sheet');
  const sheetToggleLabel = document.getElementById('sheet-toggle-label');
  const emptyStateEl = document.getElementById('empty-state');
  const originCardEl = document.getElementById('origin-card');
  const originLabelEl = document.getElementById('origin-label');
  const originWarningEl = document.getElementById('origin-warning');
  const routeSummaryEl = document.getElementById('route-summary');
  const nearestListEl = document.getElementById('nearest-list');
  const toastEl = document.getElementById('toast');
  const infoDialog = document.getElementById('info-dialog');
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
    maxClusterRadius: 48,
    disableClusteringAtZoom: 17,
    spiderfyOnMaxZoom: true,
    showCoverageOnHover: false,
  });
  map.addLayer(clusterGroup);

  const originLayer = L.layerGroup().addTo(map);
  const routeLayer = L.layerGroup().addTo(map);

  // Helpers
  function normalizeText(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function isInDistrict(lat, lon) {
    return (
      lat >= KRASNOSELSKY_BBOX.latMin &&
      lat <= KRASNOSELSKY_BBOX.latMax &&
      lon >= KRASNOSELSKY_BBOX.lonMin &&
      lon <= KRASNOSELSKY_BBOX.lonMax
    );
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

  // Marker rendering (safe DOM nodes, no innerHTML with data)
  function createShelterIcon(type, isSelected) {
    const meta = TYPE_META[type] || TYPE_META.other;
    const size = isSelected ? 24 : 18;
    const el = document.createElement('div');
    el.className = isSelected ? 'zppp-pin is-selected' : 'zppp-pin';
    el.style.backgroundColor = meta.color;
    return L.divIcon({
      className: '',
      html: el.outerHTML,
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
      popupAnchor: [0, -size / 2],
    });
  }

  function createPopupNode(shelter) {
    const meta = TYPE_META[shelter.type] || TYPE_META.other;
    const wrap = document.createElement('div');
    wrap.className = 'popup-box';

    const title = document.createElement('p');
    title.className = 'popup-title';
    title.textContent = shelter.address;
    wrap.appendChild(title);

    const metaP = document.createElement('p');
    metaP.className = 'popup-meta';
    const parts = [shelter.typeLabel || meta.label];
    if (shelter.districtPart) parts.push(shelter.districtPart);
    if (shelter.capacity) parts.push(`до ${shelter.capacity} чел.`);
    metaP.textContent = parts.join(' • ');
    wrap.appendChild(metaP);

    if (shelter.note) {
      const noteP = document.createElement('p');
      noteP.className = 'popup-note';
      noteP.textContent = shelter.note;
      wrap.appendChild(noteP);
    }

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

  function getFilteredShelters() {
    if (activeFilter === 'all') return activeShelters;
    return activeShelters.filter((s) => s.type === activeFilter);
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

      marker.bindPopup(() => createPopupNode(shelter), { maxWidth: 290 });
      marker.on('click', () => {
        if (currentOrigin) {
          selectShelterAndRoute(shelter.id, false);
        } else {
          selectedShelterId = shelter.id;
          syncUrlState();
        }
      });

      markerById.set(shelter.id, marker);
      markers.push(marker);
    }

    clusterGroup.addLayers(markers);

    const totalCount = activeShelters.length;
    const shownCount = filtered.length;
    pointsCounterEl.textContent =
      activeFilter === 'all'
        ? `На карте объектов ЗППП: ${totalCount}`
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

  // Origin & Nearest-5 computation
  function setOrigin(lat, lon, label, options = {}) {
    const warning = !isInDistrict(lat, lon)
      ? 'Выбранная точка находится за пределами Красносельского района — показаны ближайшие объекты района.'
      : options.warning || '';

    currentOrigin = { lat, lon, label, warning };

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

    if (warning) {
      originWarningEl.textContent = warning;
      originWarningEl.hidden = false;
    } else {
      originWarningEl.hidden = true;
    }

    // Expand sheet on mobile when user picks a point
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
      routeLayer.clearLayers();
      routeSummaryEl.hidden = false;
      routeSummaryEl.textContent = 'Нет ЗППП в выбранной категории. Попробуйте фильтр «Все».';
      nearestListEl.textContent = '';
      return;
    }

    currentNearest = candidates
      .map((s) => ({
        shelter: s,
        straightMeters: haversineMeters(currentOrigin.lat, currentOrigin.lon, s.lat, s.lon),
      }))
      .sort((a, b) => a.straightMeters - b.straightMeters)
      .slice(0, 5);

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
      const { shelter, straightMeters } = entry;
      const meta = TYPE_META[shelter.type] || TYPE_META.other;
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
      dist.title = 'Расстояние по прямой (пешеходный маршрут считается при выборе)';

      topRow.appendChild(titleRow);
      topRow.appendChild(dist);
      li.appendChild(topRow);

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

      if (shelter.capacity) {
        const capChip = document.createElement('span');
        capChip.className = 'meta-chip';
        capChip.textContent = `до ${shelter.capacity} чел.`;
        badges.appendChild(capChip);
      }

      li.appendChild(badges);

      if (shelter.note) {
        const noteP = document.createElement('p');
        noteP.className = 'card-note';
        noteP.textContent = shelter.note;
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
          name: 'OSM Pedestrian (troтуарная сеть)',
          url: `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${origin.lon},${origin.lat};${shelter.lon},${shelter.lat}?overview=full&geometries=geojson`,
        },
        {
          name: 'OSRM Foot',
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
        sourceLabel: 'ориентировочно по прямой (сервер маршрутов временно недоступен — откройте Яндекс.Карты)',
      };
    }

    sourceLabel = result.sourceLabel;

    // Casing line for crisp contrast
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

  function findLocalSuggestions(query) {
    const q = normalizeText(query);
    if (q.length < 2) return [];

    const tokens = q.split(' ').filter(Boolean);
    const seen = new Set();
    const matches = [];

    const pool = [
      ...localAddresses.map((a) => ({ label: a.label, sub: 'Адрес в районе', lat: a.lat, lon: a.lon })),
      ...activeShelters.map((s) => ({
        label: s.address,
        sub: `${s.typeLabel || 'ЗППП'} • ${s.districtPart || 'Красносельский район'}`,
        lat: s.lat,
        lon: s.lon,
      })),
    ];

    for (const item of pool) {
      const hay = normalizeText(`${item.label} ${item.sub}`);
      if (tokens.every((t) => hay.includes(t))) {
        const key = `${item.label}|${item.lat.toFixed(4)}|${item.lon.toFixed(4)}`;
        if (!seen.has(key)) {
          seen.add(key);
          matches.push(item);
          if (matches.length >= 7) break;
        }
      }
    }
    return matches;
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
    setOrigin(item.lat, item.lon, item.label);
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
    if (trimmed.length < 4 || local.length >= 5) return;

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

  // Geolocation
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
        let warning = '';
        if (accuracy > 150) {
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
      ? 'Показать список ближайших'
      : 'Свернуть список ближайших';
    setTimeout(() => map.invalidateSize(), 60);
  }

  btnToggleSheet.addEventListener('click', () => toggleMobileSheet());

  // Dialog setup (Invoker fallback + Safari closedby="any" fallback + returnValue reset)
  if (!('commandForElement' in HTMLButtonElement.prototype)) {
    [btnInfo, btnInfoText].forEach((btn) => {
      btn.addEventListener('click', () => infoDialog.showModal());
    });
  }
  btnOpenCsvInline.addEventListener('click', () => infoDialog.showModal());

  infoDialog.addEventListener('close', () => {
    infoDialog.returnValue = '';
  });

  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    infoDialog.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e, infoDialog);
    });
    infoDialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e, infoDialog)) {
        infoDialog.close();
      }
    });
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
    if (v.includes('парк') || v.includes('parking')) return ['parking', TYPE_META.parking.label];
    if (v.includes('спец') || v.includes('зсго') || v.includes('убежищ') || v.includes('shelter')) {
      return ['shelter', TYPE_META.shelter.label];
    }
    if (v.includes('подвал') || v.includes('мкд') || v.includes('basement')) {
      return ['basement', TYPE_META.basement.label];
    }
    return ['other', raw ? raw.trim() : TYPE_META.other.label];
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
        csvStatusEl.textContent =
          'Нужны колонки адреса и координат (например: адрес;широта;долгота). Если координат ещё нет — прогоните файл через scripts/prepare_shelters.py.';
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
    csvStatusEl.textContent = 'Возвращены демо-данные.';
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

  async function init() {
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
