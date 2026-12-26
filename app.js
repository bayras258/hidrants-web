console.log('app.js v4 loaded');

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

  function $(id) {
    return document.getElementById(id);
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

  function showLoading(show) {
    var el = $('loading');
    if (!el) {
      el = document.createElement('div');
      el.id = 'loading';
      el.className = 'loading';
      el.textContent = 'Загрузка...';
      document.body.appendChild(el);
    }
    setVisible(el, !!show, 'flex');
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
    var digits = String(code || '').replace(/\D/g, '');
    return digits ? ('ПГ-' + parseInt(digits, 10)) : String(code || '');
  }

  function codeNumber(code) {
    var digits = String(code || '').replace(/\D/g, '');
    return digits ? parseInt(digits, 10) : null;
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
        throw new Error('Таймаут запроса (15 сек)');
      }
      throw err;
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
          throw new Error('GitHub GET ' + path + ': ' + res.status + ' ' + txt);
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
          throw new Error('GitHub PUT ' + path + ': ' + res.status + ' ' + txt);
        });
      }
      return res.json();
    });
  }

  function toBase64Utf8(str) {
    var bytes = new TextEncoder().encode(str);
    var bin = '';
    for (var i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin);
  }

  function fromBase64Utf8(b64) {
    var cleaned = String(b64 || '').replace(/\s/g, '');
    var bin = atob(cleaned);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new TextDecoder('utf-8').decode(bytes);
  }

  function loadData() {
    return ghGet('data.json').then(function (file) {
      dataSha = file.sha || null;
      var text = fromBase64Utf8(file.content);
      var parsed = JSON.parse(text || '[]');
      hydrants = Array.isArray(parsed) ? parsed : [];
      console.log('[v4] loaded hydrants:', hydrants.length);
    }).catch(function (err) {
      console.error('[v4] loadData error:', err);
      hydrants = [];
      dataSha = null;
      var msg = String(err && err.message ? err.message : err);
      if (msg.indexOf('404') !== -1) {
        console.warn('[v4] data.json не найден, начнём с пустого списка');
      } else {
        alert('Ошибка загрузки данных: ' + msg);
      }
    });
  }

  function saveData(message) {
    var json = JSON.stringify(hydrants, null, 2);
    var b64 = toBase64Utf8(json);

    function ensureShaIfNeeded() {
      if (dataSha) return Promise.resolve();
      return ghGet('data.json').then(function (f) {
        dataSha = f.sha || null;
      }).catch(function () {
        dataSha = null;
      });
    }

    return ensureShaIfNeeded().then(function () {
      var attempt = 0;

      function tryPut() {
        attempt++;
        return ghPut('data.json', b64, message, dataSha).then(function (res) {
          if (res && res.content && res.content.sha) dataSha = res.content.sha;
          console.log('[v4] saved, new sha:', dataSha);
          return true;
        }).catch(function (err) {
          var msg = String(err && err.message ? err.message : err);
          console.error('[v4] save attempt ' + attempt + ' failed:', err);
          if (attempt < 3 && (msg.indexOf('409') !== -1 || msg.indexOf('422') !== -1)) {
            return ghGet('data.json').then(function (f) {
              dataSha = f.sha || null;
              return tryPut();
            });
          }
          throw err;
        });
      }

      return tryPut();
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
        if (!done) reject(new Error('Таймаут инициализации Яндекс.Карт (15 сек)'));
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
        location: { center: [60.5975, 56.8389], zoom: 11 }
      });
      map.addChild(new YMapDefaultSchemeLayer({}));
      map.addChild(new YMapDefaultFeaturesLayer({}));

      map.events.add('click', function (event) {
        if (Date.now() - lastMarkerClick < 400) return;
        var coords = event && event.coordinates ? event.coordinates : null;
        if (!coords && event && event.entity && event.entity.geometry && event.entity.geometry.coordinates) {
          coords = event.entity.geometry.coordinates;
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
      });

      console.log('[v4] Яндекс.Карты инициализированы');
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

  function validateConfig() {
    if (!OWNER || !REPO || !TOKEN) {
      alert('В файле config.js не заполнены GITHUB_OWNER, GITHUB_REPO или GITHUB_TOKEN');
      return false;
    }
    return true;
  }

  function initApp() {
    if (!validateConfig()) return;
    showLoading(true);
    loadData().then(function () {
      return initMap();
    }).then(function () {
      renderList();
      renderAllMarkers();
      fitMapToHydrants();
    }).catch(function (err) {
      console.error('[v4] initApp error:', err);
      alert('Ошибка запуска приложения: ' + (err && err.message ? err.message : err));
    }).then(function () {
      showLoading(false);
    });
  }

  function showApp() {
    setVisible($('login-screen'), false);
    setVisible($('app-screen'), true, 'flex');
    if (currentUser && currentUser.role === 'boss') {
      var btn = $('snow-reset-btn');
      if (btn) setVisible(btn, true, 'inline-block');
    }
    initApp();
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
    if (searchInput) {
      searchInput.addEventListener('input', renderList);
    }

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

    var form = $('hydrant-form');
    if (form) {
      form.onsubmit = function (e) {
        e.preventDefault();

        var numStr = ($('h-number').value || '').trim();
        if (!/^\d+$/.test(numStr)) {
          alert('Введите номер гидранта цифрами (например, 155)');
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

        for (var i = 0; i < hydrants.length; i++) {
          if (hydrants[i].id !== id && normalizeCode(hydrants[i].code).toLowerCase() === code.toLowerCase()) {
            if (!confirm('Гидрант ' + code + ' уже есть. Всё равно сохранить?')) return;
            break;
          }
        }

        showLoading(true);
        var backup = JSON.parse(JSON.stringify(hydrants));
        var file = $('h-photo').files && $('h-photo').files[0] ? $('h-photo').files[0] : null;

        var photoPromise = Promise.resolve(null);
        if (file) {
          if (file.size > 8 * 1024 * 1024) {
            showLoading(false);
            alert('Файл фото больше 8 МБ. Выберите фото поменьше.');
            return;
          }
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
            if (!h) throw new Error('Гидрант не найден в списке');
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
          return saveData('Обновление гидранта ' + code);
        }).then(function () {
          renderAllMarkers();
          renderList();
          closeModal();
        }).catch(function (err) {
          hydrants = backup;
          console.error('[v4] save hydrant error:', err);
          alert('Ошибка сохранения: ' + (err && err.message ? err.message : err));
        }).then(function () {
          showLoading(false);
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
        var label = normalizeCode(found.code) || ('#' + id);
        if (!confirm('Удалить гидрант ' + label + '? Это действие необратимо.')) return;

        showLoading(true);
        var backup = JSON.parse(JSON.stringify(hydrants));
        hydrants = hydrants.filter(function (x) { return x.id !== id; });

        saveData('Удаление гидранта ' + label).then(function () {
          renderAllMarkers();
          renderList();
          closeModal();
        }).catch(function (err) {
          hydrants = backup;
          console.error('[v4] delete error:', err);
          alert('Ошибка удаления: ' + (err && err.message ? err.message : err));
        }).then(function () {
          showLoading(false);
        });
      };
    }

    var snowBtn = $('snow-reset-btn');
    if (snowBtn) {
      snowBtn.onclick = function () {
        if (!confirm('Выпал снег. Сбросить отметку «Почищен от снега» у ВСЕХ гидрантов?')) return;
        showLoading(true);
        var backup = JSON.parse(JSON.stringify(hydrants));
        for (var i = 0; i < hydrants.length; i++) {
          hydrants[i].snow_cleared = false;
        }
        saveData('Выпал снег: сброс отметок почищен').then(function () {
          renderAllMarkers();
          renderList();
          alert('Отметки «почищен» сброшены у всех гидрантов.');
        }).catch(function (err) {
          hydrants = backup;
          console.error('[v4] snow reset error:', err);
          alert('Ошибка сброса: ' + (err && err.message ? err.message : err));
        }).then(function () {
          showLoading(false);
        });
      };
    }
  }

  function boot() {
    bindEvents();

    var saved = null;
    try {
      saved = localStorage.getItem('hydrants_user');
    } catch (e) {}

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
