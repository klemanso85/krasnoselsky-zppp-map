(() => {
  'use strict';

  const bridge = window.ZPPP_MAP_BRIDGE;
  if (!bridge) return;

  const REPO_OWNER = 'klemanso85';
  const REPO_NAME = 'krasnoselsky-zppp-map';
  const REPO_BRANCH = 'main';
  const TOKEN_SESSION_KEY = 'zppp_editor_gh_pat_session';

  const editorBarEl = bridge.editorBarEl;
  const editorDialog = bridge.editorDialog;
  const editorDialogTitle = document.getElementById('editor-dialog-title');
  const editorDialogBody = document.getElementById('editor-dialog-body');

  let isAddMode = false;
  let changeCount = 0;
  const manualOverrides = new Map();

  function renderEditorToolbar() {
    editorBarEl.hidden = false;
    editorBarEl.textContent = '';

    const top = document.createElement('div');
    top.className = 'editor-bar-row';
    const title = document.createElement('strong');
    title.textContent = `Режим редактора (?editor=1) • Правок: ${changeCount}`;
    top.appendChild(title);
    editorBarEl.appendChild(top);

    const row = document.createElement('div');
    row.className = 'editor-bar-row';

    const btnAdd = document.createElement('button');
    btnAdd.type = 'button';
    btnAdd.className = isAddMode ? 'btn-primary' : 'btn-secondary';
    btnAdd.style.height = '28px';
    btnAdd.style.fontSize = '11.5px';
    btnAdd.textContent = isAddMode ? 'Кликните на карту (Отмена)' : '+ Добавить укрытие';
    btnAdd.addEventListener('click', () => {
      isAddMode = !isAddMode;
      renderEditorToolbar();
      bridge.showToast(
        isAddMode
          ? 'Нажмите на нужный дом/подъезд на карте, чтобы добавить укрытие.'
          : 'Режим добавления выключен.'
      );
    });
    row.appendChild(btnAdd);

    const btnDlJson = document.createElement('button');
    btnDlJson.type = 'button';
    btnDlJson.className = 'btn-mini';
    btnDlJson.textContent = 'Скачать JSON';
    btnDlJson.addEventListener('click', () => {
      const jsonText = JSON.stringify(bridge.getShelters(), null, 2);
      triggerDownload('shelters.json', jsonText, 'application/json;charset=utf-8');
    });
    row.appendChild(btnDlJson);

    const btnDlJs = document.createElement('button');
    btnDlJs.type = 'button';
    btnDlJs.className = 'btn-mini';
    btnDlJs.textContent = 'Скачать JS';
    btnDlJs.addEventListener('click', () => {
      const jsonText = JSON.stringify(bridge.getShelters(), null, 2);
      triggerDownload('shelters.js', `window.SHELTERS_DATA = ${jsonText};\n`, 'application/javascript;charset=utf-8');
    });
    row.appendChild(btnDlJs);

    const btnPublish = document.createElement('button');
    btnPublish.type = 'button';
    btnPublish.className = 'btn-primary';
    btnPublish.style.height = '28px';
    btnPublish.style.fontSize = '11.5px';
    btnPublish.textContent = 'Опубликовать на GitHub';
    btnPublish.addEventListener('click', openPublishModal);
    row.appendChild(btnPublish);

    editorBarEl.appendChild(row);
  }

  function triggerDownload(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function buildFormField(labelText, inputEl) {
    const wrap = document.createElement('div');
    wrap.className = 'editor-field';
    const label = document.createElement('label');
    label.textContent = labelText;
    wrap.appendChild(label);
    wrap.appendChild(inputEl);
    return wrap;
  }

  function openShelterForm(existingShelter, presetLat, presetLon) {
    const isNew = !existingShelter;
    editorDialogTitle.textContent = isNew ? 'Новое укрытие' : `Редактирование: ${existingShelter.id}`;
    editorDialogBody.textContent = '';

    const form = document.createElement('form');
    form.className = 'editor-form';

    const inpAddress = document.createElement('input');
    inpAddress.type = 'text';
    inpAddress.required = true;
    inpAddress.value = isNew ? '' : existingShelter.address || '';
    inpAddress.placeholder = 'Например: пр. Ветеранов, дом 140, литера А';
    form.appendChild(buildFormField('Адрес укрытия *', inpAddress));

    const row1 = document.createElement('div');
    row1.className = 'editor-row-2';

    const selType = document.createElement('select');
    const typeChoices = [
      ['group3_basement', '3 группа — Подвал'],
      ['group3_parking', '3 группа — Паркинг'],
      ['group2_parking', '2 группа — Паркинг'],
      ['group2_basement', '2 группа — Подвал'],
      ['pru', 'ПРУ (ЗС ГО)'],
      ['shelter', 'Убежище (ЗС ГО)'],
    ];
    for (const [val, lbl] of typeChoices) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = lbl;
      if (!isNew && existingShelter.type === val) opt.selected = true;
      selType.appendChild(opt);
    }
    row1.appendChild(buildFormField('Тип / группа *', selType));

    const inpPart = document.createElement('input');
    inpPart.type = 'text';
    inpPart.value = isNew ? 'Красносельский район' : existingShelter.districtPart || 'Красносельский район';
    row1.appendChild(buildFormField('Микрорайон / массив', inpPart));
    form.appendChild(row1);

    const row2 = document.createElement('div');
    row2.className = 'editor-row-2';

    const inpInv = document.createElement('input');
    inpInv.type = 'text';
    inpInv.value = isNew ? '' : existingShelter.inventoryNumber || '';
    inpInv.placeholder = 'Например: 5184-78';
    row2.appendChild(buildFormField('Инвентарный № ЗС ГО', inpInv));

    const inpCap = document.createElement('input');
    inpCap.type = 'number';
    inpCap.min = '0';
    inpCap.value = !isNew && existingShelter.capacity ? String(existingShelter.capacity) : '';
    row2.appendChild(buildFormField('Вместимость (чел.)', inpCap));
    form.appendChild(row2);

    const inpEntrances = document.createElement('input');
    inpEntrances.type = 'text';
    inpEntrances.value = isNew ? '' : existingShelter.entrances || '';
    inpEntrances.placeholder = 'Например: № 1, 2 и приямок со двора';
    form.appendChild(buildFormField('Парадные / входы', inpEntrances));

    const inpNote = document.createElement('input');
    inpNote.type = 'text';
    inpNote.value = isNew ? '' : existingShelter.note || '';
    form.appendChild(buildFormField('Примечание', inpNote));

    const rowCoords = document.createElement('div');
    rowCoords.className = 'editor-row-2';
    const inpLat = document.createElement('input');
    inpLat.type = 'number';
    inpLat.step = '0.000001';
    inpLat.required = true;
    inpLat.value = String((isNew ? presetLat : existingShelter.lat).toFixed(6));
    rowCoords.appendChild(buildFormField('Широта (lat) *', inpLat));

    const inpLon = document.createElement('input');
    inpLon.type = 'number';
    inpLon.step = '0.000001';
    inpLon.required = true;
    inpLon.value = String((isNew ? presetLon : existingShelter.lon).toFixed(6));
    rowCoords.appendChild(buildFormField('Долгота (lon) *', inpLon));
    form.appendChild(rowCoords);

    const actions = document.createElement('div');
    actions.className = 'editor-actions-row';

    if (!isNew) {
      const btnDel = document.createElement('button');
      btnDel.type = 'button';
      btnDel.className = 'btn-danger';
      btnDel.textContent = 'Удалить';
      btnDel.addEventListener('click', () => {
        const next = bridge.getShelters().filter((s) => s.id !== existingShelter.id);
        changeCount += 1;
        bridge.setShelters(next);
        renderEditorToolbar();
        editorDialog.close();
        bridge.showToast(`Укрытие ${existingShelter.id} удалено из списка.`);
      });
      actions.appendChild(btnDel);
    }

    const rightBtns = document.createElement('div');
    rightBtns.className = 'editor-bar-row';
    const btnCancel = document.createElement('button');
    btnCancel.type = 'button';
    btnCancel.className = 'btn-secondary';
    btnCancel.textContent = 'Отмена';
    btnCancel.addEventListener('click', () => editorDialog.close());
    rightBtns.appendChild(btnCancel);

    const btnSave = document.createElement('button');
    btnSave.type = 'submit';
    btnSave.className = 'btn-primary';
    btnSave.textContent = isNew ? 'Добавить на карту' : 'Сохранить';
    rightBtns.appendChild(btnSave);

    actions.appendChild(rightBtns);
    form.appendChild(actions);

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const address = inpAddress.value.trim();
      const lat = Number.parseFloat(inpLat.value);
      const lon = Number.parseFloat(inpLon.value);
      if (!address || !Number.isFinite(lat) || !Number.isFinite(lon)) {
        bridge.showToast('Укажите корректный адрес и координаты.');
        return;
      }

      const tCode = selType.value;
      const tMeta = bridge.TYPE_META[tCode] || bridge.TYPE_META.group3_basement;
      const cap = inpCap.value ? Number.parseInt(inpCap.value, 10) : 0;

      const groupMap = {
        shelter: ['Убежище', 'Убежище'],
        pru: ['ПРУ', 'ПРУ'],
        group2_parking: ['2', 'Паркинг'],
        group2_basement: ['2', 'Подвал'],
        group3_parking: ['3', 'Паркинг'],
        group3_basement: ['3', 'Подвал'],
      };
      const [grp, objKind] = groupMap[tCode] || ['3', 'Подвал'];

      const all = bridge.getShelters().slice();
      let savedId;

      if (isNew) {
        const nextNum = all.length + 1;
        savedId = `ZPPP-${String(nextNum).padStart(4, '0')}`;
        all.push({
          id: savedId,
          planNumber: String(nextNum),
          address,
          districtPart: inpPart.value.trim() || 'Красносельский район',
          group: grp,
          objectKind: objKind,
          type: tCode,
          typeLabel: tMeta.label,
          inventoryNumber: inpInv.value.trim(),
          entrances: inpEntrances.value.trim(),
          capacity: Number.isFinite(cap) ? cap : 0,
          note: inpNote.value.trim(),
          includedStructures: [],
          assignedHouses: [],
          hasShelter: tCode === 'shelter',
          hasPru: tCode === 'pru',
          hasBasement: tCode.includes('basement'),
          hasParking: tCode.includes('parking'),
          lat: Number(lat.toFixed(6)),
          lon: Number(lon.toFixed(6)),
          isDemo: false,
        });
      } else {
        savedId = existingShelter.id;
        const idx = all.findIndex((s) => s.id === savedId);
        if (idx >= 0) {
          all[idx] = {
            ...all[idx],
            address,
            districtPart: inpPart.value.trim() || all[idx].districtPart,
            group: grp,
            objectKind: objKind,
            type: tCode,
            typeLabel: tMeta.label,
            inventoryNumber: inpInv.value.trim(),
            entrances: inpEntrances.value.trim(),
            capacity: Number.isFinite(cap) ? cap : 0,
            note: inpNote.value.trim(),
            hasShelter: tCode === 'shelter',
            hasPru: tCode === 'pru',
            hasBasement: tCode.includes('basement'),
            hasParking: tCode.includes('parking'),
            lat: Number(lat.toFixed(6)),
            lon: Number(lon.toFixed(6)),
          };
        }
      }

      manualOverrides.set(address, {
        address,
        lat: Number(lat.toFixed(6)),
        lon: Number(lon.toFixed(6)),
        comment: 'Изменено в визуальном редакторе',
      });
      changeCount += 1;
      isAddMode = false;
      bridge.setShelters(all);
      bridge.selectShelter(savedId);
      renderEditorToolbar();
      editorDialog.close();
      bridge.showToast(isNew ? 'Укрытие добавлено!' : 'Изменения сохранены локально.');
    });

    editorDialogBody.appendChild(form);
    editorDialog.showModal();
  }

  function toBase64Utf8(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  async function githubGetFile(path, token) {
    const url = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/contents/${path}?ref=${REPO_BRANCH}`;
    const resp = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
      },
    });
    if (resp.status === 404) return null;
    if (!resp.ok) throw new Error(`GitHub GET ${path}: HTTP ${resp.status}`);
    return resp.json();
  }

  async function githubPutFile(path, contentText, message, token, sha) {
    const url = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/contents/${path}`;
    const body = {
      message,
      content: toBase64Utf8(contentText),
      branch: REPO_BRANCH,
    };
    if (sha) body.sha = sha;
    const resp = await fetch(url, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`GitHub PUT ${path}: HTTP ${resp.status} ${errText}`);
    }
    return resp.json();
  }

  function openPublishModal() {
    editorDialogTitle.textContent = 'Публикация изменений на GitHub';
    editorDialogBody.textContent = '';

    const note = document.createElement('p');
    note.className = 'muted-note';
    note.textContent =
      'Укажите персональный GitHub Token (Fine-grained PAT с правом Contents: Read & Write для репозитория krasnoselsky-zppp-map). ' +
      'Токен хранится только в текущей вкладке браузера (sessionStorage) и никуда кроме api.github.com не отправляется.';
    editorDialogBody.appendChild(note);

    const form = document.createElement('form');
    form.className = 'editor-form';

    const inpToken = document.createElement('input');
    inpToken.type = 'password';
    inpToken.required = true;
    inpToken.placeholder = 'github_pat_...';
    inpToken.value = sessionStorage.getItem(TOKEN_SESSION_KEY) || '';
    form.appendChild(buildFormField('GitHub Token (PAT) *', inpToken));

    const inpMsg = document.createElement('input');
    inpMsg.type = 'text';
    inpMsg.required = true;
    inpMsg.value = `Update shelters via map editor (${changeCount} changes)`;
    form.appendChild(buildFormField('Комментарий к обновлению', inpMsg));

    const statusP = document.createElement('p');
    statusP.className = 'csv-status';
    form.appendChild(statusP);

    const actions = document.createElement('div');
    actions.className = 'editor-actions-row';

    const btnCancel = document.createElement('button');
    btnCancel.type = 'button';
    btnCancel.className = 'btn-secondary';
    btnCancel.textContent = 'Отмена';
    btnCancel.addEventListener('click', () => editorDialog.close());

    const btnPush = document.createElement('button');
    btnPush.type = 'submit';
    btnPush.className = 'btn-primary';
    btnPush.textContent = 'Отправить на GitHub Pages';

    actions.appendChild(btnCancel);
    actions.appendChild(btnPush);
    form.appendChild(actions);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const token = inpToken.value.trim();
      if (!token) return;
      sessionStorage.setItem(TOKEN_SESSION_KEY, token);
      btnPush.disabled = true;
      statusP.textContent = 'Отправляем обновлённые файлы в GitHub...';

      try {
        const sheltersJson = JSON.stringify(bridge.getShelters(), null, 2);
        const sheltersJs = `window.SHELTERS_DATA = ${sheltersJson};\n`;
        const msg = inpMsg.value.trim() || 'Update shelters via map editor';

        const metaJson = await githubGetFile('data/shelters.json', token);
        await githubPutFile('data/shelters.json', sheltersJson, msg, token, metaJson ? metaJson.sha : undefined);

        const metaJs = await githubGetFile('data/shelters.js', token);
        await githubPutFile('data/shelters.js', sheltersJs, msg, token, metaJs ? metaJs.sha : undefined);

        changeCount = 0;
        renderEditorToolbar();
        statusP.textContent = 'Успешно опубликовано! Живая карта на GitHub Pages обновится через ~30–60 секунд.';
        bridge.showToast('Изменения отправлены на GitHub!');
      } catch (err) {
        statusP.textContent = `Ошибка публикации: ${err.message}`;
      } finally {
        btnPush.disabled = false;
      }
    });

    editorDialogBody.appendChild(form);
    editorDialog.showModal();
  }

  window.ZPPP_EDITOR_API = {
    handleMapClick(lat, lon) {
      if (!isAddMode) return false;
      openShelterForm(null, lat, lon);
      return true;
    },
    openEditModal(shelterId) {
      const target = bridge.getShelters().find((s) => s.id === shelterId);
      if (target) openShelterForm(target, target.lat, target.lon);
    },
    onMarkerDragged(shelterId, newLat, newLon) {
      const all = bridge.getShelters().slice();
      const idx = all.findIndex((s) => s.id === shelterId);
      if (idx < 0) return;
      all[idx] = {
        ...all[idx],
        lat: Number(newLat.toFixed(6)),
        lon: Number(newLon.toFixed(6)),
      };
      manualOverrides.set(all[idx].address, {
        address: all[idx].address,
        lat: all[idx].lat,
        lon: all[idx].lon,
        comment: 'Перемещено мышкой в редакторе',
      });
      changeCount += 1;
      bridge.setShelters(all);
      bridge.selectShelter(shelterId);
      renderEditorToolbar();
      bridge.showToast(`Координаты ${all[idx].address} обновлены.`);
    },
  };

  renderEditorToolbar();
  // Re-render markers so draggable=true takes effect
  bridge.setShelters(bridge.getShelters());
})();
