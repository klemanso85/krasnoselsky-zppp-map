# AGENTS.md — Инструкция для ИИ-агентов и разработчиков

Этот файл является единым источником правды для любого ИИ-агента (Antigravity, Claude Code, Codex, Cursor, GitHub Copilot) или разработчика, который продолжает работу над проектом.

---

## 1. О проекте

- **Название:** Карта ЗППП — Красносельский район Санкт-Петербурга
- **Предметная область:** **ЗППП** — заглублённые помещения подземного пространства (подвалы МКД, подземные паркинги, специализированные укрытия/ЗСГО и иные подземные помещения).
- **Задача:** Бесплатная интерактивная веб-карта, позволяющая жителям ввести адрес (или кликнуть по карте / использовать геолокацию), мгновенно найти **5 ближайших ЗППП**, увидеть пешеходный маршрут и открыть готовый маршрут в Яндекс.Картах или 2ГИС.
- **Публичный сайт (GitHub Pages):** `https://klemanso85.github.io/krasnoselsky-zppp-map/`
- **Репозиторий (ветка `main`, корень `/`):** `https://github.com/klemanso85/krasnoselsky-zppp-map`

Дополнительная документация:
- Архитектура и схемы данных: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- План развития и журнал решений: [`docs/ROADMAP.md`](docs/ROADMAP.md)

---

## 2. Стек и ключевые инварианты (НЕ НАРУШАТЬ)

1. **Zero-backend статика:** Весь фронтенд — чистые `index.html`, `styles.css`, `app.js` без сборщика (Vite/Webpack не нужен) и без бэкенда. Деплой идёт напрямую из ветки `main` на GitHub Pages (`.nojekyll` обязателен).
2. **Только бесплатные карты и роутинг:**
   - Карта: OpenStreetMap + локально вендоренные `Leaflet 1.9.4` и `Leaflet.markercluster 1.5.3` в `vendor/`.
   - **НЕ заменяйте** локальные файлы из `vendor/` на внешние CDN-ссылки (особенно без версионирования и SRI) — приложение должно работать автономно и без сторонних сбоев.
   - Никаких платных API-ключей Яндекс/Google/2ГИС. Переход в Яндекс.Карты и 2ГИС реализован через бесплатные deep-link URL (`yandex.ru/maps/?rtext=...&rtt=pd` и `2gis.ru/spb/directions/points/...`).
3. **Двойной формат данных (`.json` + `.js`):**
   - `data/shelters.json` дублируется в `data/shelters.js` (`window.SHELTERS_DATA = ...;`).
   - `data/addresses.json` дублируется в `data/addresses.js` (`window.ADDRESSES_DATA = ...;`).
   - Это необходимо, чтобы карта открывалась как по HTTPS, так и локально через `file://` (где `fetch()` к локальным JSON блокируется политикой CORS браузеров). При любом обновлении данных всегда обновляйте **оба** файла.
4. **Масштаб данных:** Приложение рассчитано на 1 000+ точек ЗППП в одном районе (кластеризация `MarkerCluster` + расчёт расстояний по Хаверсину в памяти браузера).

---

## 3. Карта файлов репозитория

| Путь | Назначение |
|---|---|
| `index.html` | Разметка приложения, форма поиска, фильтры со счётчиками, нативные диалоги (`info`, `author`, `print`, `editor`) |
| `styles.css` | Стили (тёмно-синяя шапка со слотом `#org-logo-slot`, SVG-маркеры, кластеры, мобильная шторка, `@media print` для QR-памятки) |
| `app.js` | Логика карты, SVG-иконок, «Мой дом», QR-печати, поиска адресов, маршрутизации, офлайн-SW и моста для `?editor=1` |
| `editor.js` | Визуальный редактор карты (загружается при `?editor=1`), перетаскивание пинов и публикация в GitHub API |
| `sw.js`, `manifest.webmanifest`, `assets/` | PWA-манифест, Service Worker для офлайн-работы, иконки `favicon.svg` / `icon-192.png` / `icon-512.png` |
| `vendor/leaflet/`, `vendor/markercluster/`, `vendor/qrcode/` | Локальные библиотеки `Leaflet`, `MarkerCluster`, `qrcode-generator` |
| `data/shelters.json`, `data/shelters.js` | Актуальная база укрытий Красносельского района из `ПланУкрытия` (6 категорий, закреплённые дома, без УК) |
| `data/addresses.json`, `data/addresses.js` | Полный локальный справочник зданий Красносельского района для мгновенного автодополнения |
| `data/shelters_template.csv` | Эталонный шаблон CSV (UTF-8 BOM, разделитель `;`) для российского Excel |
| `data/manual_coords.csv` | Постоянный справочник ручных координат для новостроек/переименований, отсутствующих в OSM (приоритет №1 при импорте) |
| `data/veteranov_131.csv` | Исходный CSV с 1 тестовой точкой `пр. Ветеранов, д. 131` |
| `scripts/import_plan_xlsx.py` | Импортёр Excel-книги `ПланУкрытия` (`.xlsx`) с тайловым Overpass-геокодированием и кэшированным Nominatim fallback |
| `scripts/sync_google_sheet.py` | Синхронизация с Google Таблицей (используется вручную или в `.github/workflows/sync-google-sheet.yml`) |
| `scripts/prepare_shelters.py` | Скрипт подготовки и геокодирования простых CSV/XLSX -> `data/shelters.json` + `.js` |
| `scripts/validate_data.py` | Валидатор целостности данных, 6-категорийных схем, отсутствия полей УК, границ района, синхронности `.json`/`.js` и `vendor/` |
| `docs/EDITING_GUIDE.md` | Пошаговая инструкция для сотрудников по обновлению адресов через Google Таблицы и `?editor=1` |
| `.nojekyll` | Отключает Jekyll на GitHub Pages |
| `.gitignore` | Исключает `scripts/__pycache__/`, `scripts/geocode_cache.json`, `scripts/osm_krasnoselsky_buildings.json`, `geocoding_report.csv`, `*.xlsx` |

---

## 4. Строгие инженерные правила и известные грабли

1. **Безопасность DOM (XSS):**
   - **НИКОГДА** не вставляйте строки из `shelters.json`, `addresses.json`, URL-параметров или загруженного пользователем CSV в `innerHTML`.
   - Все попапы, подсказки и карточки в `app.js` строятся исключительно через `document.createElement(...)` и `.textContent`.
2. **Особенность геокодирования СПб в Nominatim (КРИТИЧНО):**
   - **НЕ добавляйте** `"Красносельский район"` в строку запроса Nominatim (`q=...`). В OSM здания Санкт-Петербурга привязаны к муниципальным округам (`округ Сосновая поляна`, `округ Урицк` и т. д.), поэтому наличие слов `Красносельский район` в запросе даёт пустой результат `[]`.
   - Ограничение по району задавайте через `viewbox=30.00,59.90,30.29,59.67&bounded=1`, а к адресу дописывайте только `", Санкт-Петербург"` (или `", Санкт-Петербург, Россия"`).
3. **CSV из российского Excel:**
   - Excel в РФ сохраняет CSV с разделителем `;` и часто в кодировке `cp1251` или `utf-8-sig`. И `prepare_shelters.py`, и браузерный загрузчик в `app.js` обязаны поддерживать обе кодировки и оба разделителя (`;` и `,`).
4. **Веб-платформа и доступность (`modern-web-guidance`):**
   - `<dialog id="info-dialog" closedby="any">` — не добавлять `role="dialog"` / `aria-modal`, сбрасывать `dialog.returnValue = ''` при `close`, сохранять `overscroll-behavior: contain` на `dialog:modal` и `dialog::backdrop`, сохранять Safari fallback по `pointerdown`/`pointerup`.
   - Ввод в `#address-input` должен оставаться IME-безопасным (`if (event.isComposing || event.keyCode === 229) return;` при `Enter`).
   - На внешних `fetch()`-запросах (Nominatim, OSRM) передавать `referrerPolicy: 'no-referrer'`, в `<head>` сохранять `<meta name="referrer" content="strict-origin-when-cross-origin" />`.
5. **Окружение Windows PowerShell 5.1:**
   - Для цепочек команд используйте `;` и проверку `$LASTEXITCODE` (операторы `&&` и `||` не поддерживаются в PowerShell 5.1).
6. **Безопасность и приватность данных:**
   - **НЕ включайте** в `data/shelters.json` и не выводите в UI управляющую организацию (столбец `H` из Excel) и внутреннюю переписку (столбец `E` и комментарии ячеек). `scripts/validate_data.py` проверяет отсутствие запрещённых полей.
   - Не удаляйте из `.gitignore` кэши геокодирования, сырые `.xlsx` и отчёты (`geocode_cache.json`, `osm_krasnoselsky_buildings.json`, `geocoding_report.csv`, `*.xlsx`).
7. **Атрибуция карты Leaflet:**
   - В `app.js` обязательно сохранять `map.attributionControl.setPrefix(false);` (отключает стандартный префикс Leaflet с SVG-флагом в правом нижнем углу), при этом сохранять обязательную атрибуцию OpenStreetMap (`© OpenStreetMap`).
8. **Проверка перед каждым коммитом (ОБЯЗАТЕЛЬНО):**
   - Включает `scripts/import_plan_xlsx.py` в `py_compile`.

---

## 5. Стандартные команды

### Локальный запуск
```powershell
python -m http.server 8080 --bind 127.0.0.1
```

### Импорт новой таблицы ЗППП (до 1 000+ точек)
```powershell
python scripts\prepare_shelters.py --input путь\к\файлу.csv
```
*(Если координаты уже заполнены в таблице — добавьте `--skip-geocode`.)*

### Проверка перед каждым коммитом (ОБЯЗАТЕЛЬНО)
```powershell
python -m py_compile scripts\prepare_shelters.py scripts\validate_data.py; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
python scripts\validate_data.py; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
node --check app.js; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
```

### Публикация изменений на GitHub Pages
```powershell
git add -A
git commit -m "Описание изменений"
git push origin main
```
После `git push` сайт на `https://klemanso85.github.io/krasnoselsky-zppp-map/` обновляется автоматически в течение ~30–60 секунд.
