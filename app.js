console.log('app.js v12 loaded');

(function () {
  var CONFIG = window.CONFIG || {};
  var OWNER = String(CONFIG.GITHUB_OWNER || '').trim();
  var REPO = String(CONFIG.GITHUB_REPO || '').trim();
  var TOKEN = String(CONFIG.GITHUB_TOKEN || '').trim();
  var YANDEX_KEY = String(CONFIG.YANDEX_MAPS_KEY || '').trim();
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

  function isBoss() {
    return !!(currentUser && currentUser.role === 'boss');
  }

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
    console.error('[v12] ERROR:', msg);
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

  function stripHtml(s) {
    return String(s || '')
      .replace(/<!\[CDATA\[|\]\]>/g, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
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
    var body = { message: message, content: contentBase64, branch: BRANCH };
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

  function ghDelete(path, message, sha) {
    var body = { message: message, sha: sha, branch: BRANCH };
    return fetchTimeout(API_BASE + '/' + path, {
      method: 'DELETE',
      headers: {
        Authorization: 'Bearer ' + TOKEN,
        'Content-Type': 'application/json',
        Accept: 'application/vnd.github+json'
      },
      body: JSON.stringify(body)
    }).then(function (res) {
      if (!res.ok && res.status !== 404) {
        return res.text().then(function (txt) {
          throw new Error('DELETE ' + path + ' -> ' + res.status + ' ' + txt);
        });
      }
      return true;
    });
  }

  function deletePhotoFile(path) {
    if (!path) return Promise.resolve();
    var cleanPath = String(path).replace(/^\/+/, '');
    return ghGet(cleanPath).then(function (file) {
      return ghDelete(cleanPath, 'Delete photo ' + cleanPath, file.sha);
    }).catch(function (err) {
      console.warn('[v12] deletePhotoFile warn:', err.message);
      return true;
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
      console.log('[v12] loaded hydrants:', hydrants.length);
    }).catch(function (err) {
      hydrants = [];
      dataSha = null;
      console.warn('[v12] loadData warn:', err.message);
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
      console.log('[v12] saved OK, sha:', dataSha);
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
      reader.readAsText(file, 'utf-8');
    });
  }

  function fileToArrayBuffer(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(reader.result); };
      reader.onerror = function () { reject(new Error('Ошибка чтения файла')); };
      reader.readAsArrayBuffer(file);
    });
  }

  function photoUrl(path) {
    if (!path) return '';
    if (/^https?:\/\//i.test(path)) return path;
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

  // ===== Геокодирование =====
  function reverseGeocode(lat, lon) {
    if (!YANDEX_KEY) return Promise.resolve('');
    var url = 'https://geocode-maps.yandex.ru/v1/?apikey=' + encodeURIComponent(YANDEX_KEY) +
              '&geocode=' + encodeURIComponent(lon + ',' + lat) +
              '&lang=ru_RU&format=json&results=1';
    return fetchTimeout(url, {}).then(function (res) {
      if (!res.ok) throw new Error('Geocoder HTTP ' + res.status);
      return res.json();
    }).then(function (json) {
      var members = json && json.response && json.response.GeoObjectCollection &&
                    json.response.GeoObjectCollection.featureMember;
      if (!members || !members.length) return '';
      var geoObj = members[0].GeoObject;
      return (geoObj && geoObj.metaDataProperty &&
              geoObj.metaDataProperty.GeocoderMetaData &&
              geoObj.metaDataProperty.GeocoderMetaData.text) || '';
    }).catch(function (err) {
      console.warn('[v12] reverseGeocode error:', err.message);
      return '';
    });
  }

  function forwardGeocode(address) {
    if (!YANDEX_KEY) return Promise.reject(new Error('Не задан YANDEX_MAPS_KEY'));
    var url = 'https://geocode-maps.yandex.ru/v1/?apikey=' + encodeURIComponent(YANDEX_KEY) +
              '&geocode=' + encodeURIComponent(address) +
              '&lang=ru_RU&format=json&results=1';
    return fetchTimeout(url, {}).then(function (res) {
      if (!res.ok) throw new Error('Geocoder HTTP ' + res.status);
      return res.json();
    }).then(function (json) {
      var members = json && json.response && json.response.GeoObjectCollection &&
                    json.response.GeoObjectCollection.featureMember;
      if (!members || !members.length) throw new Error('Адрес не найден');
      var geoObj = members[0].GeoObject;
      var parts = geoObj.Point.pos.split(' ');
      return {
        lon: parseFloat(parts[0]),
        lat: parseFloat(parts[1]),
        address: geoObj.metaDataProperty.GeocoderMetaData.text
      };
    });
  }

  // ===== Маркеры и список =====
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
              '<span class="code">' + escapeHtml(code || 'Без номера') + (h.photo ? ' 📷' : '') + '</span>' +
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
      return Promise.reject(new Error('Яндекс.Карты не загрузились (проверьте YANDEX_MAPS_KEY в config.js)'));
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

      map = new YMap(container, {
        location: { center: [52.045, 55.763], zoom: 13 }
      });
      map.addChild(new YMapDefaultSchemeLayer({}));
      map.addChild(new YMapDefaultFeaturesLayer({}));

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
            var lon = coords[0];
            var lat = coords[1];
            openModal({
              lat: lat,
              lon: lon,
              code: 'ПГ-' + suggestNextNumber(),
              address: '',
              status: 'working',
              snow_cleared: false,
              comment: '',
              photo: null
            });
            showLoading(true, 'Определение адреса...');
            reverseGeocode(lat, lon).then(function (addr) {
              showLoading(false);
              if (addr) {
                var addrInput = $('h-address');
                if (addrInput && !addrInput.value.trim()) addrInput.value = addr;
              }
            });
          }
        });
        map.addChild(listener);
      }

      console.log('[v12] Карта инициализирована (Елабуга)');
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
    var delPhotoBtn = $('delete-photo-btn');
    if (h.photo) {
      preview.src = photoUrl(h.photo);
      setVisible(preview, true, 'block');
      if (delPhotoBtn) {
        setVisible(delPhotoBtn, isBoss() && !!h.id, 'block');
      }
    } else {
      setVisible(preview, false);
      if (delPhotoBtn) setVisible(delPhotoBtn, false);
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
      console.log('[v12] initApp completed');
    }).catch(function (err) {
      showError(String(err && err.message ? err.message : err));
    });
  }

  function showApp() {
    setVisible($('login-screen'), false);
    setVisible($('app-screen'), true, 'flex');
    setVisible($('modal'), false);

    if (isBoss()) {
      var snowBtn = $('snow-reset-btn');
      if (snowBtn) setVisible(snowBtn, true, 'inline-block');
      var importBtn = $('import-btn');
      if (importBtn) setVisible(importBtn, true, 'inline-block');
      var bulkBtn = $('bulk-delete-photos-btn');
      if (bulkBtn) setVisible(bulkBtn, true, 'inline-block');
    }
    initApp();
  }

  // ===== ИМПОРТ KML / KMZ / CSV / JSON =====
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
      var coordEl = null;
      if (pointEl) coordEl = getElsByLocalName(pointEl, 'coordinates')[0];
      if (!coordEl) coordEl = getElsByLocalName(pm, 'coordinates')[0];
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
        name: nameEl ? stripHtml(nameEl.textContent) : '',
        desc: descEl ? stripHtml(descEl.textContent) : '',
        lat: lat,
        lon: lon
      });
    }
    return result;
  }

  function parseCsvText(text) {
    var lines = String(text || '').trim().split(/\r?\n/).filter(function (l) { return l.trim(); });
    if (lines.length < 2) return [];
    var header = lines[0].toLowerCase().split(',').map(function (s) { return s.trim(); });
    var codeIdx = header.findIndex(function (h) { return h.indexOf('code') !== -1 || h.indexOf('номер') !== -1; });
    var latIdx = header.findIndex(function (h) { return h.indexOf('lat') !== -1 || h.indexOf('широт') !== -1; });
    var lonIdx = header.findIndex(function (h) { return h.indexOf('lon') !== -1 || h.indexOf('lng') !== -1 || h.indexOf('долгот') !== -1; });
    var addrIdx = header.findIndex(function (h) { return h.indexOf('address') !== -1 || h.indexOf('адрес') !== -1; });
    if (latIdx === -1 || lonIdx === -1) return [];

    var out = [];
    for (var i = 1; i < lines.length; i++) {
      var cols = lines[i].split(',').map(function (s) { return s.trim().replace(/^"|"$/g, ''); });
      var lat = parseFloat(cols[latIdx]);
      var lon = parseFloat(cols[lonIdx]);
      if (isNaN(lat) || isNaN(lon)) continue;
      out.push({
        name: codeIdx !== -1 ? cols[codeIdx] : '',
        desc: addrIdx !== -1 ? cols[addrIdx] : '',
        lat: lat,
        lon: lon
      });
    }
    return out;
  }

  function parseJsonText(text) {
    try {
      var arr = JSON.parse(text);
      if (!Array.isArray(arr)) return [];
      var out = [];
      for (var i = 0; i < arr.length; i++) {
        var item = arr[i] || {};
        var lat = parseFloat(item.lat);
        var lon = parseFloat(item.lon);
        if (isNaN(lat) || isNaN(lon)) continue;
        out.push({
          name: item.code || '',
          desc: item.address || item.comment || '',
          lat: lat,
          lon: lon
        });
      }
      return out;
    } catch (e) {
      return [];
    }
  }

  function loadJszip() {
    return new Promise(function (resolve, reject) {
      if (window.JSZip) { resolve(window.JSZip); return; }
      var urls = [
        'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
        'https://unpkg.com/jszip@3.10.1/dist/jszip.min.js',
        'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js'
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
      return fileToArrayBuffer(file).then(function (buf) {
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
      var placemarks;
      if (name.indexOf('.json') !== -1) {
        placemarks = parseJsonText(text);
      } else if (name.indexOf('.csv') !== -1) {
        placemarks = parseCsvText(text);
      } else {
        placemarks = parseKmlText(text);
      }
      importPlacemarks(placemarks);
    }).catch(function (err) {
      showError(String(err && err.message ? err.message : err));
    });
  }

  // ===== УДАЛЕНИЕ ФОТО (БОСС) =====
  function handleDeletePhoto() {
    if (!isBoss() || !editing || !editing.id || !editing.photo) return;
    if (!confirm('Удалить фотографию этого гидранта?')) return;

    var h = editing;
    var oldPhoto = h.photo;
    showLoading(true, 'Удаление фото...');

    deletePhotoFile(oldPhoto).then(function () {
      h.photo = null;
      return saveData('Удалить фото ' + normalizeCode(h.code));
    }).then(function () {
      var preview = $('h-photo-preview');
      setVisible(preview, false);
      var delBtn = $('delete-photo-btn');
      if (delBtn) setVisible(delBtn, false);
      $('h-photo').value = '';
      renderList();
      renderAllMarkers();
      showLoading(true, 'Фото удалено');
      setTimeout(function () { showLoading(false); }, 2000);
    }).catch(function (err) {
      h.photo = oldPhoto;
      showError('Не удалось удалить фото: ' + (err && err.message ? err.message : err));
    });
  }

  function handleBulkDeletePhotos() {
    if (!isBoss()) return;
    var withPhoto = hydrants.filter(function (h) { return !!h.photo; });
    if (!withPhoto.length) {
      showLoading(true, 'Нет фотографий для удаления');
      setTimeout(function () { showLoading(false); }, 2000);
      return;
    }
    if (!confirm('Удалить ВСЕ фотографии (' + withPhoto.length + ' шт.) у всех гидрантов? Действие необратимо.')) return;

    showLoading(true, 'Удаление ' + withPhoto.length + ' фото...');
    var backup = JSON.parse(JSON.stringify(hydrants));
    var i = 0;

    function next() {
      if (i >= withPhoto.length) return Promise.resolve();
      var h = withPhoto[i++];
      var path = h.photo;
      return deletePhotoFile(path).then(function () {
        h.photo = null;
        return next();
      });
    }

    next().then(function () {
      return saveData('Удалить все фото (' + withPhoto.length + ')');
    }).then(function () {
      renderList();
      renderAllMarkers();
      showLoading(true, 'Удалено фото: ' + withPhoto.length);
      setTimeout(function () { showLoading(false); }, 2500);
    }).catch(function (err) {
      hydrants = backup;
      showError('Ошибка массового удаления фото: ' + (err && err.message ? err.message : err));
    });
  }

  // ===== СОБЫТИЯ =====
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

      if (window.innerWidth <= 768 && !$('floating-logout')) {
        var floatingLogout = document.createElement('button');
        floatingLogout.id = 'floating-logout';
        floatingLogout.textContent = '🚪';
        floatingLogout.title = 'Выйти';
        floatingLogout.style.cssText =
          'position:fixed;right:12px;bottom:12px;z-index:1500;' +
          'width:46px;height:46px;border-radius:50%;' +
          'background:rgba(31,41,55,0.92);color:#fff;font-size:20px;' +
          'border:1px solid rgba(255,255,255,0.2);' +
          'box-shadow:0 2px 10px rgba(0,0,0,0.5);cursor:pointer;' +
          'display:flex;align-items:center;justify-content:center;';
        floatingLogout.onclick = function () {
          try { localStorage.removeItem('hydrants_user'); } catch (e) {}
          location.reload();
        };
        document.body.appendChild(floatingLogout);
      }
    }

    (function addCollapseButton() {
      var sidebar = $('sidebar');
      if (!sidebar) return;
      var header = sidebar.querySelector('.sidebar-header');
      if (!header) return;

      var toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'sidebar-toggle';
      toggleBtn.title = 'Свернуть/развернуть список';

      function updateLabel() {
        toggleBtn.textContent = sidebar.classList.contains('collapsed') ? '▸ Список' : '▾ Свернуть';
      }

      toggleBtn.onclick = function () {
        sidebar.classList.toggle('collapsed');
        updateLabel();
      };
      header.appendChild(toggleBtn);

      if (window.innerWidth <= 768) {
        sidebar.classList.add('collapsed');
      }
      updateLabel();
    })();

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

    var bulkBtn = $('bulk-delete-photos-btn');
    if (bulkBtn) bulkBtn.onclick = handleBulkDeletePhotos;

    var deletePhotoBtn = $('delete-photo-btn');
    if (deletePhotoBtn) deletePhotoBtn.onclick = handleDeletePhoto;

    var findBtn = $('find-address-btn');
    var addrInput = $('h-address');
    if (findBtn && addrInput) {
      findBtn.onclick = function () {
        var addr = addrInput.value.trim();
        if (!addr) { showError('Введите адрес для поиска'); return; }
        showLoading(true, 'Поиск адреса...');
        forwardGeocode(addr).then(function (res) {
          showLoading(false);
          if (map) map.setLocation({ center: [res.lon, res.lat], zoom: 16 });
          if (editing && !editing.id) {
            editing.lat = res.lat;
            editing.lon = res.lon;
          }
          addrInput.value = res.address || addr;
        }).catch(function (err) {
          showError('Не удалось найти адрес: ' + err.message);
        });
      };
      addrInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          findBtn.click();
        }
      });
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

        var oldPhotoToDelete = null;
        if (id) {
          for (var k0 = 0; k0 < hydrants.length; k0++) {
            if (hydrants[k0].id === id && hydrants[k0].photo) {
              oldPhotoToDelete = hydrants[k0].photo;
              break;
            }
          }
        }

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

        var newPhotoPath = null;
        photoPromise.then(function (photoPath) {
          newPhotoPath = photoPath;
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
          if (newPhotoPath && oldPhotoToDelete && oldPhotoToDelete !== newPhotoPath) {
            return deletePhotoFile(oldPhotoToDelete);
          }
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
        if (!confirm('Удалить гидрант ' + normalizeCode(found.code) + '?')) return;

        var backup = JSON.parse(JSON.stringify(hydrants));
        var photoToDelete = found.photo;
        hydrants = hydrants.filter(function (x) { return x.id !== id; });
        showLoading(true, 'Удаление...');

        saveData('Delete ' + id).then(function () {
          if (photoToDelete) return deletePhotoFile(photoToDelete);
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

    var snowBtn = $('snow-reset-btn');
    if (snowBtn) {
      snowBtn.onclick = function () {
        if (!confirm('Выпал снег. Сбросить отметку «Почищен от снега» у всех?')) return;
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
