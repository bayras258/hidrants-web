console.log('app.js v7 loaded');

(function () {
  var CONFIG = window.CONFIG || {};
  var OWNER = String(CONFIG.GITHUB_OWNER || '').trim();
  var REPO = String(CONFIG.GITHUB_REPO || '').trim();
  var TOKEN = String(CONFIG.GITHUB_TOKEN || '').trim();
  var BRANCH = String(CONFIG.GITHUB_BRANCH || 'main').trim();
  var API_BASE = 'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents';

  var dataSha = null;
  var hydrants = [];
  var map = null;
  var markerRefs = {};
  var currentUser = null;
  var editing = null;
  var lastMarkerClick = 0;

  var statusConfig = {
    working: { label: 'Рабочий', color: '#16a34a' },
    repair: { label: 'Требует ремонта', color: '#f59e0b' },
    dismantled: { label: 'Демонтирован', color: '#6b7280' }
  };

  function $(id) { return document.getElementById(id); }

  function setVisible(el, visible, displayValue) {
    if (!el) return;
    if (visible) {
      el.classList.remove('hidden');
      el.style.display = displayValue || 'block';
    } else {
      el.classList.add('hidden');
      el.style.display = 'none';
    }
  }

  function showLoading(show, text) {
    var el = $('loading');
    if (!el) {
      el = document.createElement('div');
      el.id = 'loading';
      el.className = 'loading';
      document.body.appendChild(el);
    }
    if (show) {
      el.textContent = text || 'Загрузка...';
      el.style.display = 'flex';
      el.classList.remove('hidden');
      el.style.cursor = 'pointer';
      el.onclick = function () { showLoading(false); };
    } else {
      el.style.display = 'none';
      el.classList.add('hidden');
      el.onclick = null;
    }
  }

  function showError(msg) {
    console.error('[v7] ERROR:', msg);
    showLoading(true, 'ОШИБКА: ' + msg + ' (нажмите, чтобы скрыть)');
    setTimeout(function () { showLoading(false); }, 15000);
  }

  function escapeHtml(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      if (c === '&') return '&amp;';
      if (c === '<') return '&lt;';
      if (c === '>') return '&gt;';
      if (c === '"') return '&quot;';
      return '&#39;';
    });
  }

  function normalizeCode(code) {
    var d = String(code || '').replace(/\D/g, '');
    return d ? ('ПГ-' + parseInt(d, 10)) : String(code || '');
  }

  function codeNumber(code) {
    var d = String(code || '').replace(/\D/g, '');
    return d ? parseInt(d, 10) : null;
  }

  function fetchTimeout(url, options, ms) {
    ms = ms || 15000;
    var controller = new AbortController();
    var timer = setTimeout(function () {
      try { controller.abort(); } catch (e) {}
    }, ms);

    var opts = {};
    if (options) {
      for (var k in options) {
        if (Object.prototype.hasOwnProperty.call(options, k)) opts[k] = options[k];
      }
    }
    opts.signal = controller.signal;

    return fetch(url, opts).then(function (res) {
      clearTimeout(timer);
      return res;
    }, function (err) {
      clearTimeout(timer);
      if (err && err.name === 'AbortError') {
        throw new Error('Таймаут запроса 15 сек');
      }
      throw new Error(String(err && err.message ? err.message : err));
    });
  }

  function ghGet(path) {
    var url = API_BASE + '/' + path + '?t=' + Date.now();
    return fetchTimeout(url, {
      headers: {
        Authorization: 'Bearer ' + TOKEN,
        Accept: 'application/vnd.github+json'
      }
    }).then(function (res) {
      if (!res.ok) {
        return res.text().then(function (txt) {
          throw new Error('GET ' + path + ' -> ' + res.status + ' ' + txt);
        });
      }
      return res.json();
    });
  }

  function ghPut(path, contentBase64, message, sha) {
    var body = { message: message, content: contentBase64 };
    if (sha) body.sha = sha;

    return fetchTimeout(API_BASE + '/' + path, {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer ' + TOKEN,
        'Content-Type': 'application/json',
        Accept: 'application/vnd.github+json'
      },
      body: JSON.stringify(body)
    }).then(function (res) {
      if (!res.ok) {
        return res.text().then(function (txt) {
          throw new Error('PUT ' + path + ' -> ' + res.status + ' ' + txt);
        });
      }
      return res.json();
    });
  }

  function toBase64Utf8(str) {
    var bytes = new TextEncoder().encode(str);
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function fromBase64Utf8(b64) {
    var cleaned = String(b64 || '').replace(/\s/g, '');
    var bin = atob(cleaned);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  }

  function loadData() {
    return ghGet('data.json').then(function (file) {
      dataSha = file.sha || null;
      var text = fromBase64Utf8(file.content);
      var parsed = JSON.parse(text || '[]');
      hydrants = Array.isArray(parsed) ? parsed : [];
      console.log('[v7] loaded hydrants:', hydrants.length);
    }).catch(function (err) {
      hydrants = [];
      dataSha = null;
      console.warn('[v7] loadData warn:', err.message);
    });
  }

  function saveData(message) {
    var json = JSON.stringify(hydrants, null, 2);
    var b64 = toBase64Utf8(json);

    function getSha() {
      if (dataSha) return Promise.resolve();
      return ghGet('data.json').then(function (f) {
        dataSha = f.sha || null;
      }).catch(function () {
        dataSha = null;
      });
    }

    return getSha().then(function () {
      return ghPut('data.json', b64, message, dataSha);
    }).then(function (res) {
      if (res && res.content && res.content.sha) dataSha = res.content.sha;
      console.log('[v7] saved OK, sha:', dataSha);
      return true;
    });
  }

  function fileToBase64(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(reader.result); };
      reader.onerror = function () { reject(new Error('Ошибка чтения файла')); };
      reader.readAsDataURL(file);
    });
  }

  function fileToText(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(new Error('Ошибка чтения файла')); };
      reader.readAsText(file);
    });
  }

  function photoUrl(path) {
    return 'https://raw.githubusercontent.com/' + OWNER + '/' + REPO + '/' + BRANCH + '/' + path;
  }

  function suggestNextNumber() {
    var max = 0;
    for (var i = 0; i < hydrants.length; i++) {
      var n = codeNumber(hydrants[i].code);
      if (n && n > max) max = n;
    }
    return max + 1;
  }

  function makeMarkerElement(h) {
    var cfg = statusConfig[h.status] || statusConfig.working;
    var snowClass = h.snow_cleared ? 'cleared' : '';
    var dismantledClass = h.status === 'dismantled' ? 'status-dismantled' : '';
    var code = normalizeCode(h.code) || 'ПГ-?';
    var snowTitle = h.snow_cleared ? 'Почищен от снега' : 'Не почищен от снега';

    var root = document.createElement('div');
    root.style.width = '0px';
    root.style.height = '0px';
    root.style.overflow = 'visible';

    var wrap = document.createElement('div');
    wrap.className = 'marker-wrap';
    wrap.innerHTML =
      '<div class="marker-label">' + escapeHtml(code) + '</div>' +
      '<div class="marker-dot ' + dismantledClass + '" style="background:' + cfg.color + '">' +
        '<span class="snow-badge ' + snowClass + '" title="' + snowTitle + '"></span>' +
      '</div>';

    wrap.addEventListener('click', function (ev) {
      ev.stopPropagation();
      ev.preventDefault();
      lastMarkerClick = Date.now();
      openModal(h);
    });

    root.appendChild(wrap);
    return root;
  }

  function renderAllMarkers() {
    if (!map) return;
    for (var id in markerRefs) {
      if (Object.prototype.hasOwnProperty.call(markerRefs, id)) {
        try { map.removeChild(markerRefs[id]); } catch (e) {}
      }
    }
    markerRefs = {};

    for (var i = 0; i < hydrants.length; i++) {
      var h = hydrants[i];
      var el = makeMarkerElement(h);
      var marker = new ymaps3.YMapMarker({ coordinates: [h.lon, h.lat] }, el);
      map.addChild(marker);
      markerRefs[h.id] = marker;
    }
  }

  function fitMapToHydrants() {
    if (!map || !hydrants.length) return;
    var minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
    for (var i = 0; i < hydrants.length; i++) {
      var h = hydrants[i];
      if (h.lon < minLon) minLon = h.lon;
      if (h.lon > maxLon) maxLon = h.lon;
      if (h.lat < minLat) minLat = h.lat;
      if (h.lat > maxLat) maxLat = h.lat;
    }
    if (minLon === maxLon && minLat === maxLat) {
      map.setLocation({ center: [minLon, minLat], zoom: 15 });
    } else {
      map.setLocation({ bounds: [[minLon, minLat], [maxLon, maxLat]] });
    }
  }

  function renderList() {
    var list = $('list');
    if (!list) return;
    var searchInput = $('search-input');
    var query = (searchInput ? searchInput.value : '').trim().toLowerCase();

    var items = hydrants.slice();
    if (query) {
      items = items.filter(function (h) {
        return normalizeCode(h.code).toLowerCase().indexOf(query) !== -1 ||
               String(h.address || '').toLowerCase().indexOf(query) !== -1;
      });
    }

    items.sort(function (a, b) {
      return (codeNumber(a.code) || 999999) - (codeNumber(b.code) || 999999);
    });

    if (!items.length) {
      list.innerHTML = '<p style="color:#9ca3af;font-size:13px;">Ничего не найдено</p>';
      return;
    }

    var html = '';
    for (var i = 0; i < items.length; i++) {
      var h = items[i];
      var cfg = statusConfig[h.status] || statusConfig.working;
      var snowClass = h.snow_cleared ? 'cleared' : '';
      var code = normalizeCode(h.code);
      html +=
        '<div class="list-item" data-id="' + h.id + '">' +
          '<span class="dot" style="background:' + cfg.color + '"></span>' +
          '<div class="item-body">' +
            '<div class="item-top">' +
              '<span class="code">' + escapeHtml(code || 'Без номера') + '</span>' +
              '<span class="snow-badge ' + snowClass + '"></span>' +
            '</div>' +
            '<div class="status-text">' + cfg.label + '</div>' +
            (h.address ? '<div class="addr">' + escapeHtml(h.address) + '</div>' : '') +
            (h.comment ? '<div class="comment-preview">💬 ' + escapeHtml(h.comment) + '</div>' : '') +
          '</div>' +
        '</div>';
    }
    list.innerHTML = html;

    var els = list.querySelectorAll('.list-item');
    for (var j = 0; j < els.length; j++) {
      els[j].onclick = (function (el) {
        return function () {
          var id = parseInt(el.getAttribute('data-id'), 10);
          var found = null;
          for (var k = 0; k < hydrants.length; k++) {
            if (hydrants[k].id === id) { found = hydrants[k]; break; }
          }
          if (found && map) {
            map.setLocation({ center: [found.lon, found.lat], zoom: 17 });
            openModal(found);
          }
        };
      })(els[j]);
    }
  }

  function initMap() {
    if (typeof window.ymaps3 === 'undefined') {
      return Promise.reject(new Error('Яндекс.Карты не загрузились (проверьте ключ API в index.html)'));
    }

    var readyPromise = new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () {
        if (!done) reject(new Error('Таймаут Яндекс.Карт 15 сек'));
      }, 15000);

      Promise.resolve(window.ymaps3.ready).then(function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve();
      }, function (err) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(err);
      });
    });

    return readyPromise.then(function () {
      var YMap = ymaps3.YMap;
      var YMapDefaultSchemeLayer = ymaps3.YMapDefaultSchemeLayer;
      var YMapDefaultFeaturesLayer = ymaps3.YMapDefaultFeaturesLayer;

      var container = $('map');
      container.innerHTML = '';

      // Центр — Елабуга (Республика Татарстан)
      map = new YMap(container, {
        location: { center: [52.045, 55.763], zoom: 13 }
      });
      map.addChild(new YMapDefaultSchemeLayer({}));
      map.addChild(new YMapDefaultFeaturesLayer({}));

      // Правильный обработчик клика по карте для Yandex Maps v3
      if (ymaps3.YMapListener) {
        var listener = new ymaps3.YMapListener({
          layer: 'any',
          onClick: function (object, event) {
            if (Date.now() - lastMarkerClick < 400) return;
            var coords = event && event.coordinates ? event.coordinates : null;
            if (!coords && object && object.entity && object.entity.geometry && object.entity.geometry.coordinates) {
              coords = object.entity.geometry.coordinates;
            }
            if (!coords || coords.length < 2) return;
            openModal({
              lat: coords[1],
              lon: coords[0],
              code: 'ПГ-' + suggestNextNumber(),
              address: '',
              status: 'working',
              snow_cleared: false,
              comment: '',
              photo: null
            });
          }
        });
        map.addChild(listener);
      }

      console.log('[v7] Карта инициализирована (Елабуга)');
    });
  }

  function openModal(h) {
    editing = h;
    var num = codeNumber(h.code);
    $('modal-title').textContent = h.id ? ('Гидрант ' + normalizeCode(h.code)) : 'Новый гидрант';
    $('h-id').value = h.id || '';
    $('h-number').value = num || '';
    $('h-address').value = h.address || '';
    $('h-status').value = h.status || 'working';
    $('h-snow').checked = !!h.snow_cleared;

    var commentInput = $('h-comment');
    var commentCount = $('comment-count');
    commentInput.value = h.comment || '';
    if (commentCount) commentCount.textContent = commentInput.value.length;

    $('h-photo').value = '';

    var preview = $('h-photo-preview');
    if (h.photo) {
      preview.src = photoUrl(h.photo);
      setVisible(preview, true, 'block');
    } else {
      setVisible(preview, false);
    }

    $('delete-btn').style.display = h.id ? 'inline-block' : 'none';
    setVisible($('modal'), true, 'flex');
  }

  function closeModal() {
    setVisible($('modal'), false);
    editing = null;
  }

  function initApp() {
    if (!OWNER || !REPO || !TOKEN) {
      showError('В config.js пустые GITHUB_OWNER / GITHUB_REPO / GITHUB_TOKEN');
      return;
    }
    showLoading(true, 'Загрузка данных...');
    loadData().then(function () {
      showLoading(true, 'Загрузка карты...');
      return initMap();
    }).then(function () {
      renderList();
      renderAllMarkers();
      fitMapToHydrants();
      showLoading(false);
      console.log('[v7] initApp completed');
    }).catch(function (err) {
      showError(String(err && err.message ? err.message : err));
    });
  }

  function showApp() {
    setVisible($('login-screen'), false);
    setVisible($('app-screen'), true, 'flex');
    setVisible($('modal'), false);
    if (currentUser && currentUser.role === 'boss') {
      var snowBtn = $('snow-reset-btn');
      if (snowBtn) setVisible(snowBtn, true, 'inline-block');
      var importBtn = $('import-btn');
      if (importBtn) setVisible(importBtn, true, 'inline-block');
    }
    initApp();
  }

  // ===== Импорт KML / KMZ =====
  function getElsByLocalName(node, name) {
    if (!node) return [];
    if (node.getElementsByTagNameNS) {
      var res = node.getElementsByTagNameNS('*', name);
      if (res && res.length) return res;
    }
    return node.getElementsByTagName(name);
  }

  function getChildByLocalName(el, name) {
    if (!el) return null;
    var children = el.children || [];
    for (var i = 0; i < children.length; i++) {
      var ch = children[i];
      if (ch.localName === name || ch.nodeName === name) return ch;
    }
    return null;
  }

  function parseKmlText(text) {
    var parser = new DOMParser();
    var xml = parser.parseFromString(text, 'text/xml');
    if (!xml) return [];
    var placemarks = getElsByLocalName(xml, 'Placemark');
    var result = [];

    for (var i = 0; i < placemarks.length; i++) {
      var pm = placemarks[i];
      var nameEl = getChildByLocalName(pm, 'name') || getElsByLocalName(pm, 'name')[0];
      var descEl = getChildByLocalName(pm, 'description') || getElsByLocalName(pm, 'description')[0];
      var pointEl = getElsByLocalName(pm, 'Point')[0];
      if (!pointEl) continue;
      var coordEl = getElsByLocalName(pointEl, 'coordinates')[0];
      if (!coordEl) continue;

      var coordText = String(coordEl.textContent || '').trim();
      if (!coordText) continue;
      var firstTuple = coordText.split(/\s+/)[0];
      var parts = firstTuple.split(',');
      if (parts.length < 2) continue;

      var lon = parseFloat(parts[0]);
      var lat = parseFloat(parts[1]);
      if (isNaN(lat) || isNaN(lon)) continue;
      if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
        var tmp = lon; lon = lat; lat = tmp;
      }
      if (lat < -90 || lat > 90 || lon < -180 || lon > 180) continue;

      result.push({
        name: nameEl ? String(nameEl.textContent || '').trim() : '',
        desc: descEl ? String(descEl.textContent || '').trim() : '',
        lat: lat,
        lon: lon
      });
    }
    return result;
  }

  function loadJszip() {
    return new Promise(function (resolve, reject) {
      if (window.JSZip) { resolve(window.JSZip); return; }
      var urls = [
        'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
        'https://unpkg.com/jszip@3.10.1/dist/jszip.min.js'
      ];
      var idx = 0;
      function tryNext() {
        if (idx >= urls.length) {
          reject(new Error('Не удалось загрузить JSZip. Переименуйте .kmz в .zip, распакуйте и выберите doc.kml'));
          return;
        }
        var s = document.createElement('script');
        s.src = urls[idx++];
        s.onload = function () {
          if (window.JSZip) resolve(window.JSZip);
          else tryNext();
        };
        s.onerror = function () { tryNext(); };
        document.head.appendChild(s);
      }
      tryNext();
    });
  }

  function readKmzText(file) {
    return loadJszip().then(function (JSZip) {
      return file.arrayBuffer().then(function (buf) {
        return JSZip.loadAsync(buf);
      }).then(function (zip) {
        var kmlEntry = null;
        zip.forEach(function (path, entry) {
          if (!entry.dir && path.toLowerCase().indexOf('.kml') !== -1 && !kmlEntry) {
            kmlEntry = entry;
          }
        });
        if (!kmlEntry) throw new Error('Внутри KMZ не найден .kml файл');
        return kmlEntry.async('string');
      });
    });
  }

  function importPlacemarks(placemarks) {
    if (!placemarks.length) {
      showError('В файле не найдено меток с координатами');
      return;
    }
    showLoading(true, 'Импорт ' + placemarks.length + ' меток...');
    var backup = JSON.parse(JSON.stringify(hydrants));

    var maxId = 0;
    for (var i = 0; i < hydrants.length; i++) {
      var cid = parseInt(hydrants[i].id, 10) || 0;
      if (cid > maxId) maxId = cid;
    }

    var used = {};
    for (var u = 0; u < hydrants.length; u++) {
      used[normalizeCode(hydrants[u].code).toLowerCase()] = true;
    }

    var nextNum = suggestNextNumber();
    function nextFreeCode() {
      while (used[('пг-' + nextNum).toLowerCase()]) nextNum++;
      var c = 'ПГ-' + nextNum;
      used[c.toLowerCase()] = true;
      nextNum++;
      return c;
    }

    var now = new Date().toISOString();
    var added = 0;

    for (var j = 0; j < placemarks.length; j++) {
      var p = placemarks[j];
      var name = String(p.name || '').trim();
      var desc = String(p.desc || '').trim();
      var digits = name.match(/\d+/);
      var code = null;
      if (digits) {
        var n = parseInt(digits[0], 10);
        var candidate = 'ПГ-' + n;
        if (!used[candidate.toLowerCase()]) {
          code = candidate;
          used[code.toLowerCase()] = true;
          if (n >= nextNum) nextNum = n + 1;
        }
      }
      if (!code) code = nextFreeCode();

      var address = '';
      var comment = '';
      if (desc) comment = desc.slice(0, 100);
      if (name && name.toLowerCase().indexOf(code.toLowerCase()) === -1 && !/^\d+$/.test(name)) {
        address = name.slice(0, 255);
      }

      maxId++;
      hydrants.push({
        id: maxId,
        lat: p.lat,
        lon: p.lon,
        code: code,
        address: address,
        status: 'working',
        snow_cleared: false,
        comment: comment,
        updated_at: now,
        photo: null,
        user: currentUser ? currentUser.login : 'import',
        created_at: now
      });
      added++;
    }

    saveData('Импорт KML/KMZ (' + added + ')').then(function () {
      renderAllMarkers();
      renderList();
      fitMapToHydrants();
      showLoading(true, 'Импортировано: ' + added + ' гидрантов');
      setTimeout(function () { showLoading(false); }, 3000);
    }).catch(function (err) {
      hydrants = backup;
      showError(String(err && err.message ? err.message : err));
    });
  }

  function handleKmlFile(file) {
    if (!file) return;
    showLoading(true, 'Чтение файла...');
    var name = String(file.name || '').toLowerCase();
    var p;
    if (name.indexOf('.kmz') !== -1) {
      p = readKmzText(file);
    } else {
      p = fileToText(file);
    }
    p.then(function (text) {
      var placemarks = parseKmlText(text);
      importPlacemarks(placemarks);
    }).catch(function (err) {
      showError(String(err && err.message ? err.message : err));
    });
  }

  function bindEvents() {
    var loginForm = $('login-form');
    if (loginForm) {
      loginForm.onsubmit = function (e) {
        e.preventDefault();
        var login = ($('login-user').value || '').trim().toLowerCase();
        var password = $('login-password').value || '';
        var errBox = $('login-error');
        errBox.textContent = '';

        var users = CONFIG.USERS || {};
        var user = users[login];
        if (!user || user.password !== password) {
          errBox.textContent = 'Неверный логин или пароль';
          return;
        }
        currentUser = { login: login, role: user.role, name: user.name };
        try { localStorage.setItem('hydrants_user', JSON.stringify(currentUser)); } catch (e2) {}
        showApp();
      };
    }

    var logoutBtn = $('logout-btn');
    if (logoutBtn) {
      logoutBtn.onclick = function () {
        try { localStorage.removeItem('hydrants_user'); } catch (e) {}
        location.reload();
      };
    }

    var searchInput = $('search-input');
    if (searchInput) searchInput.addEventListener('input', renderList);

    var commentInput = $('h-comment');
    var commentCount = $('comment-count');
    if (commentInput && commentCount) {
      commentInput.addEventListener('input', function () {
        commentCount.textContent = commentInput.value.length;
      });
    }

    var photoInput = $('h-photo');
    if (photoInput) {
      photoInput.addEventListener('change', function (e) {
        var file = e.target.files && e.target.files[0];
        var preview = $('h-photo-preview');
        if (file && preview) {
          preview.src = URL.createObjectURL(file);
          setVisible(preview, true, 'block');
        }
      });
    }

    var closeBtn = document.querySelector('.close');
    if (closeBtn) closeBtn.onclick = closeModal;

    var modal = $('modal');
    if (modal) {
      modal.onclick = function (e) {
        if (e.target === modal) closeModal();
      };
    }

    var importBtn = $('import-btn');
    var kmlFile = $('kml-file');
    if (importBtn && kmlFile) {
      importBtn.onclick = function () {
        kmlFile.value = '';
        kmlFile.click();
      };
      kmlFile.onchange = function (e) {
        var f = e.target.files && e.target.files[0] ? e.target.files[0] : null;
        if (f) handleKmlFile(f);
      };
    }

    var form = $('hydrant-form');
    if (form) {
      form.onsubmit = function (e) {
        e.preventDefault();
        var numStr = ($('h-number').value || '').trim();
        if (!/^\d+$/.test(numStr)) {
          showError('Введите номер гидранта цифрами (например 155)');
          return;
        }
        var code = 'ПГ-' + parseInt(numStr, 10);
        var idStr = $('h-id').value;
        var id = idStr ? parseInt(idStr, 10) : null;

        var payload = {
          code: code,
          address: ($('h-address').value || '').trim(),
          status: $('h-status').value || 'working',
          snow_cleared: !!$('h-snow').checked,
          comment: ($('h-comment').value || '').trim().slice(0, 100),
          updated_at: new Date().toISOString()
        };

        showLoading(true, 'Сохранение...');
        var backup = JSON.parse(JSON.stringify(hydrants));
        var file = $('h-photo').files && $('h-photo').files[0] ? $('h-photo').files[0] : null;

        var photoPromise = Promise.resolve(null);
        if (file) {
          photoPromise = fileToBase64(file).then(function (dataUrl) {
            var parts = String(dataUrl).split(',');
            var b64 = parts.length > 1 ? parts[1] : '';
            var ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
            var fileName = Date.now() + '_' + Math.floor(Math.random() * 1000) + '.' + ext;
            var path = 'photos/' + fileName;
            return ghPut(path, b64, 'Add photo ' + fileName, null).then(function () {
              return path;
            });
          });
        }

        photoPromise.then(function (photoPath) {
          var h;
          if (id) {
            for (var k = 0; k < hydrants.length; k++) {
              if (hydrants[k].id === id) { h = hydrants[k]; break; }
            }
            if (!h) throw new Error('Гидрант не найден');
            h.code = payload.code;
            h.address = payload.address;
            h.status = payload.status;
            h.snow_cleared = payload.snow_cleared;
            h.comment = payload.comment;
            h.updated_at = payload.updated_at;
            if (photoPath) h.photo = photoPath;
          } else {
            var maxId = 0;
            for (var m = 0; m < hydrants.length; m++) {
              var cid = parseInt(hydrants[m].id, 10) || 0;
              if (cid > maxId) maxId = cid;
            }
            h = {
              id: maxId + 1,
              lat: editing.lat,
              lon: editing.lon,
              code: payload.code,
              address: payload.address,
              status: payload.status,
              snow_cleared: payload.snow_cleared,
              comment: payload.comment,
              updated_at: payload.updated_at,
              photo: photoPath || null,
              user: currentUser ? currentUser.login : 'unknown',
              created_at: new Date().toISOString()
            };
            hydrants.push(h);
          }
          return saveData('Update ' + code);
        }).then(function () {
          renderAllMarkers();
          renderList();
          closeModal();
          showLoading(false);
        }).catch(function (err) {
          hydrants = backup;
          showError(String(err && err.message ? err.message : err));
        });
      };
    }

    var deleteBtn = $('delete-btn');
    if (deleteBtn) {
      deleteBtn.onclick = function () {
        var id = parseInt($('h-id').value, 10);
        var found = null;
        for (var i = 0; i < hydrants.length; i++) {
          if (hydrants[i].id === id) { found = hydrants[i]; break; }
        }
        if (!found) return;
        var backup = JSON.parse(JSON.stringify(hydrants));
        hydrants = hydrants.filter(function (x) { return x.id !== id; });
        showLoading(true, 'Удаление...');
        saveData('Delete ' + id).then(function () {
          renderAllMarkers();
          renderList();
          closeModal();
          showLoading(false);
        }).catch(function (err) {
          hydrants = backup;
          showError(String(err && err.message ? err.message : err));
        });
      };
    }

    var snowBtn = $('snow-reset-btn');
    if (snowBtn) {
      snowBtn.onclick = function () {
        var backup = JSON.parse(JSON.stringify(hydrants));
        for (var i = 0; i < hydrants.length; i++) hydrants[i].snow_cleared = false;
        showLoading(true, 'Сброс снега...');
        saveData('Snow reset').then(function () {
          renderAllMarkers();
          renderList();
          showLoading(false);
        }).catch(function (err) {
          hydrants = backup;
          showError(String(err && err.message ? err.message : err));
        });
      };
    }
  }

  function boot() {
    bindEvents();
    setVisible($('modal'), false);

    var saved = null;
    try { saved = localStorage.getItem('hydrants_user'); } catch (e) {}

    if (saved) {
      try {
        var user = JSON.parse(saved);
        if (user && user.login && CONFIG.USERS && CONFIG.USERS[user.login]) {
          currentUser = user;
          showApp();
          return;
        }
      } catch (e2) {}
    }

    setVisible($('login-screen'), true, 'flex');
    setVisible($('app-screen'), false);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
